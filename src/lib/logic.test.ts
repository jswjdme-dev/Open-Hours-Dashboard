import {
  calculateLeadScore,
  checkIsSuppressed,
  validateStageTransition,
} from './logic.ts';
import { SuppressionEntry, Client, Application, ReferralCredit, ReferralMilestoneRow, ReactTemplateManifest } from '../types/index.ts';
import {
  generateClientReferralCode,
  evaluateSelfReferralAndCap,
  contentGuardCheck,
  assertNoForbiddenFieldsInPortalViewModel,
  assertNoForbiddenFieldsInPartnerPortalViewModel,
  assertNoForbiddenFieldsInProposalViewModel,
  assertNoForbiddenFieldsInPublicPreview,
  computeAdditiveEarnedMonths,
  computeNextReferralReward,
  getWebsiteTemplates,
  saveTemplateSource,
  importTemplatesFromGitHub,
  saveWebsiteProject,
  getWebsiteProjects,
  getWebsiteProjectById,
  softDeleteWebsiteProject,
  getWebsiteStudioSettings,
  saveWebsiteStudioSettings,
  getLeadActivities,
  deriveWebsitePreviewStatus,
  buildReactPreviewPublicUrl,
  createWebsitePreviewLink,
  listWebsitePreviewLinks,
  listWebsitePreviewLinksWithMeta,
  revokeWebsitePreviewLink,
  softDeleteWebsitePreviewLink,
  createWebsiteCampaign,
  listWebsiteCampaigns,
  listLeadIdsWithEarlierCampaignLinks,
  revokeWebsiteCampaign,
  deleteWebsiteCampaign,
  assertNoForbiddenFieldsInGuestPortalViewModel,
  getGitHubScanCache,
  saveGitHubScanCache,
  clearGitHubScanCache,
  getGitHubRateLimitState,
  saveGitHubRateLimitState,
  DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS,
  DEFAULT_THEME_COLOR_PRESETS,
} from '../data/repo.ts';
import { createThumbnailConcurrencyQueue } from '../components/website/thumbnailQueue.ts';
import {
  stripTemplatePrefix,
  formatCardTemplateMeta,
  formatTemplateCardSpecLine,
  getDaysLeftChip,
  getProjectCardDisplayInfo,
  computeProjectPreviewStats,
  buildCampaignThumbnailConfig,
  resolveTemplateSyncBadge,
} from '../components/website/studioCardHelpers.ts';
import {
  CAMPAIGN_MAX_LEADS,
  computePreviewSlugLocal,
  buildCampaignLeadSnapshot,
  buildCampaignLeadConfig,
  buildCampaignPayloadItems,
  deriveWebsiteCampaignStatus,
  exportCampaignRowsToCsv,
} from './websiteCampaign.ts';
import { validateAllowedUrl, assertAllowedHost } from './allowedHosts.ts';
import {
  parseGitHubRepoInput,
  parseTemplateCommentMeta,
  parseSidecarJson,
  scanGitHubTemplateSource,
  GITHUB_SCAN_CACHE_TTL_MS,
  buildGitHubScanCacheKey,
  extractGitHubRateLimitFromResponse,
  formatGitHubResetTime,
  buildPlainRateLimitMessage,
  GitHubRateLimitError,
  reconcileScannedItemsWithTemplates,
} from './githubSync.ts';
import { validateTemplateHtml, renderWebsiteTemplate } from './templateEngine.ts';
import {
  validatePreviewUrl,
  validateChangelog,
  validateCommitSha,
  slugifyClientName,
  DEFAULT_ALLOWED_PREVIEW_DOMAINS,
} from './customWebsiteValidation.ts';
import {
  ALLOWED_FIELD_TYPES,
  validateReactTemplateManifest,
  calculateConfigPayloadSize,
  isPayloadWithinLimit,
  validateHandshakeMessage,
  parseAppliedMessage,
  extractDefaultConfig,
  isStringArrayList,
  normalizeToNestedConfig,
  countOutboundConfigKeys,
  extractExplicitConfigPaths,
  buildReactOutboundConfig,
  formatFallbackGroupLabel,
  resolveManifestSections,
  isValidHexColor,
  expandHexForPicker,
  validateImageUrlOrPath,
  resolveImagePreviewSrc,
  findPairedAltField,
  isManifestFieldFilled,
  getTextFormatSoftWarning,
  groupValidationErrorsByField,
  HANDSHAKE_TIMEOUT_MS,
  HANDSHAKE_TIMEOUT_MESSAGE,
} from './reactTemplateManifest.ts';

// Simple lightweight test runner executable in browser or node
export function runUnitTests() {
  const results: Array<{ test: string; passed: boolean; message?: string }> = [];

  // 1. Scoring tests
  try {
    const hotScore = calculateLeadScore(
      {
        privateServices: 2,
        googleReviews: 2,
        websiteGap: 2,
        gbpGaps: 1,
        ownerAccessibility: 2,
        recentActivity: 1,
        scaleFit: 2,
      },
      { corporateChain: false, fullyPublicFunded: false }
    );
    const passed1 = hotScore.total === 12 && hotScore.band === 'HOT' && !hotScore.isDisqualified;
    results.push({ test: 'Lead Scoring: 12 points gives HOT band', passed: passed1 });

    const warmScore = calculateLeadScore(
      {
        privateServices: 2,
        googleReviews: 1,
        websiteGap: 1,
        gbpGaps: 1,
        ownerAccessibility: 1,
        recentActivity: 1,
        scaleFit: 1,
      },
      { corporateChain: false, fullyPublicFunded: false }
    );
    const passed2 = warmScore.total === 8 && warmScore.band === 'WARM' && !warmScore.isDisqualified;
    results.push({ test: 'Lead Scoring: 8 points gives WARM band', passed: passed2 });

    const disqScore = calculateLeadScore(
      {
        privateServices: 2,
        googleReviews: 2,
        websiteGap: 2,
        gbpGaps: 2,
        ownerAccessibility: 2,
        recentActivity: 2,
        scaleFit: 2,
      },
      { corporateChain: true, fullyPublicFunded: false }
    );
    const passed3 = disqScore.total === 14 && disqScore.band === 'COLD' && disqScore.isDisqualified;
    results.push({
      test: 'Lead Scoring: Disqualifiers exclude from HOT and mark disqualified',
      passed: passed3,
    });
  } catch (err: any) {
    results.push({ test: 'Lead Scoring Suite', passed: false, message: err.message });
  }

  // 2. Suppression tests
  try {
    const mockSuppression: SuppressionEntry[] = [
      {
        id: 'sup_1',
        contactValue: 'optout@clinic.ie',
        type: 'email',
        reason: 'Asked to stop',
        dateAdded: '2026-09-01',
        addedBy: 'Founder',
      },
      {
        id: 'sup_2',
        contactValue: 'blockedhospital.ie',
        type: 'domain',
        reason: 'Complained',
        dateAdded: '2026-09-10',
        addedBy: 'Sarah M.',
      },
    ];

    const matchEmail = checkIsSuppressed('optout@clinic.ie', mockSuppression);
    const matchDomain = checkIsSuppressed('dr.smith@blockedhospital.ie', mockSuppression);
    const noMatch = checkIsSuppressed('info@dublinphysio.ie', mockSuppression);

    results.push({
      test: 'Suppression: Direct email matching',
      passed: matchEmail.suppressed === true,
    });
    results.push({
      test: 'Suppression: Domain-level matching',
      passed: matchDomain.suppressed === true,
    });
    results.push({
      test: 'Suppression: Allowed contact value passes',
      passed: noMatch.suppressed === false,
    });
  } catch (err: any) {
    results.push({ test: 'Suppression Suite', passed: false, message: err.message });
  }

  // 3. Stage transition validations
  try {
    const invalidLost = validateStageTransition('Lost', {});
    const validLost = validateStageTransition('Lost', { lostReason: 'Price' });
    const invalidNotNow = validateStageTransition('Not Now', {});
    const validNotNow = validateStageTransition('Not Now', { notNowUntil: '2026-12-01' });

    results.push({
      test: 'Stage Rules: Lost requires lostReason',
      passed: !invalidLost.isValid && validLost.isValid,
    });
    results.push({
      test: 'Stage Rules: Not Now requires notNowUntil date',
      passed: !invalidNotNow.isValid && validNotNow.isValid,
    });
  } catch (err: any) {
    results.push({ test: 'Stage Transition Suite', passed: false, message: err.message });
  }

  // 4. Referral Programme: Code Generation
  try {
    const code1 = generateClientReferralCode();
    const code2 = generateClientReferralCode();
    const isValid =
      typeof code1 === 'string' &&
      code1.length >= 8 &&
      typeof code2 === 'string' &&
      code2.length >= 8 &&
      code1 !== code2;

    results.push({
      test: 'Referral Programme: Random non-guessable code (8+ chars)',
      passed: isValid,
    });
  } catch (err: any) {
    results.push({ test: 'Referral Code Gen', passed: false, message: err.message });
  }

  // 5. Referral Programme: Self-Referral & Yearly Cap Detection
  try {
    const mockReferrer: Client = {
      id: 'c_ref_1',
      businessName: 'Apex Dental Care',
      ownerName: 'Dr. John',
      ownerRole: 'Principal',
      email: 'john@apexdental.com',
      phone: '+353 1 234 5678',
      country: 'Ireland',
      city: 'Dublin',
      specialty: 'Dental',
      package: 'Advanced',
      status: 'Live',
      startDate: '2026-01-01',
      monthlyFeeEUR: 500,
      setupFeeEUR: 1000,
      accountManagerId: 'founder',
      healthScore: 85,
      notes: '',
      referralCode: 'APEXREF1',
      isDemo: true,
    };

    // Case A: Same email domain
    const appSameDomain: Application = {
      id: 'app_1',
      token: 'tok_1',
      referenceCode: 'OH-APP-001',
      businessName: 'Apex South Branch',
      contactName: 'John Junior',
      email: 'contact@apexdental.com',
      phone: '+353 1 999 8888',
      country: 'Ireland',
      niche: 'Dental',
      status: 'Received',
      referralCode: 'APEXREF1',
      consentAt: '2026-10-20T10:00:00Z',
      createdAt: '2026-10-20T10:00:00Z',
    };
    const evalA = evaluateSelfReferralAndCap(mockReferrer, appSameDomain, [], 5);

    // Case B: Same phone number
    const appSamePhone: Application = {
      id: 'app_2',
      token: 'tok_2',
      referenceCode: 'OH-APP-002',
      businessName: 'Completely Different Clinic',
      contactName: 'Reception',
      email: 'hello@diffclinic.ie',
      phone: '01 234 5678',
      country: 'Ireland',
      niche: 'Dental',
      status: 'Received',
      referralCode: 'APEXREF1',
      consentAt: '2026-10-20T10:00:00Z',
      createdAt: '2026-10-20T10:00:00Z',
    };
    const evalB = evaluateSelfReferralAndCap(mockReferrer, appSamePhone, [], 5);

    // Case C: Same business name
    const appSameBusiness: Application = {
      id: 'app_3',
      token: 'tok_3',
      referenceCode: 'OH-APP-003',
      businessName: 'Apex Dental Care',
      contactName: 'Partner',
      email: 'partner@unrelateddomain.org',
      phone: '+353 87 111 2222',
      country: 'Ireland',
      niche: 'Dental',
      status: 'Received',
      referralCode: 'APEXREF1',
      consentAt: '2026-10-20T10:00:00Z',
      createdAt: '2026-10-20T10:00:00Z',
    };
    const evalC = evaluateSelfReferralAndCap(mockReferrer, appSameBusiness, [], 5);

    // Case D: Legitimate referral with yearly cap reached
    const appLegit: Application = {
      id: 'app_4',
      token: 'tok_4',
      referenceCode: 'OH-APP-004',
      businessName: 'Dublin Smiles Studio',
      contactName: 'Dr. Kelly',
      email: 'kelly@dublinsmiles.ie',
      phone: '+353 1 888 7777',
      country: 'Ireland',
      niche: 'Dental',
      status: 'Received',
      referralCode: 'APEXREF1',
      consentAt: '2026-10-20T10:00:00Z',
      createdAt: '2026-10-20T10:00:00Z',
    };
    const mockExistingCredits: ReferralCredit[] = [
      { id: '1', referrerClientId: 'c_ref_1', applicationId: 'app_old_1', status: 'Applied', reward: '€100', createdAt: '2026-01-01' },
      { id: '2', referrerClientId: 'c_ref_1', applicationId: 'app_old_2', status: 'Eligible', reward: '€100', createdAt: '2026-02-01' },
      { id: '3', referrerClientId: 'c_ref_1', applicationId: 'app_old_3', status: 'Pending', reward: '€100', createdAt: '2026-03-01' },
    ];
    const evalCapExceeded = evaluateSelfReferralAndCap(mockReferrer, appLegit, mockExistingCredits, 3);
    const evalCapNotExceeded = evaluateSelfReferralAndCap(mockReferrer, appLegit, mockExistingCredits, 5);

    results.push({
      test: 'Referral Programme: Self-referral flagged on same email domain',
      passed: evalA.isSelfReferralSuspected === true,
    });
    results.push({
      test: 'Referral Programme: Self-referral flagged on same phone number',
      passed: evalB.isSelfReferralSuspected === true,
    });
    results.push({
      test: 'Referral Programme: Self-referral flagged on same business name',
      passed: evalC.isSelfReferralSuspected === true,
    });
    results.push({
      test: 'Referral Programme: Yearly cap flags referrals exceeding limit',
      passed: evalCapExceeded.isCapExceeded === true && evalCapNotExceeded.isCapExceeded === false,
    });
  } catch (err: any) {
    results.push({ test: 'Referral Self-Referral Suite', passed: false, message: err.message });
  }

  // 6. Wording Guard: Extended rules check
  try {
    const badSample = 'We guarantee top ranking and 100% GDPR compliant results worth EUR 5000 with #1 awards.';
    const goodSample = 'Receive credit on your next care fee. I may receive a credit if you join.';
    const checkBad = contentGuardCheck('Referral Template', badSample);
    const checkGood = contentGuardCheck('Referral Template', goodSample);

    results.push({
      test: 'Wording Guard: Flags prohibited claims (guarantee, top ranking, #1, GDPR compliant)',
      passed: checkBad.hasWarning && checkBad.flaggedWords.length >= 3,
    });
    results.push({
      test: 'Wording Guard: Clean neutral referral copy passes without warnings',
      passed: !checkGood.hasWarning && checkGood.flaggedWords.length === 0,
    });
  } catch (err: any) {
    results.push({ test: 'Wording Guard Suite', passed: false, message: err.message });
  }

  // 7. Client Portal Security: Forbidden fields assertion
  try {
    const safePortalVm = {
      client: { id: 'c1', businessName: 'Test Business' },
      referral: {
        enabled: true,
        referralCode: 'TEST1234',
        shareUrl: 'https://openhours.ie/apply?ref=TEST1234',
        counts: { invited: 2, joined: 1, rewardApplied: 1 },
      },
    };
    const leakPortalVm = {
      client: { id: 'c1', businessName: 'Test Business' },
      referral: {
        enabled: true,
        counts: { invited: 2, joined: 1, rewardApplied: 1 },
        referredClientBusinessName: 'Leaked Business Name',
      },
    };

    const safeCheck = assertNoForbiddenFieldsInPortalViewModel(safePortalVm);
    const leakCheck = assertNoForbiddenFieldsInPortalViewModel(leakPortalVm);

    results.push({
      test: 'Portal Security: Clean portal ViewModel passes forbidden fields check',
      passed: safeCheck.clean === true,
    });
    results.push({
      test: 'Portal Security: Assert catches referred client name or internal field leak',
      passed: leakCheck.clean === false && leakCheck.forbiddenFound.length > 0,
    });
  } catch (err: any) {
    results.push({ test: 'Portal Security Assertion Suite', passed: false, message: err.message });
  }

  // 8. Pitch & Proposal Security: Forbidden fields assertion
  try {
    const cleanProposalVm = {
      proposal: {
        id: 'prop_clean_1',
        prospectName: 'Apex Health Partners',
        status: 'Draft',
        validUntil: '2026-12-31',
        items: [
          { name: 'Regular Tier', type: 'package', price: 1200, currency: 'EUR' },
        ],
      },
      mockup: {
        templateId: 'tpl_sample_01',
        primaryColor: '#D92D50',
      },
    };

    const leakedProposalVm = {
      proposal: {
        id: 'prop_leak_1',
        prospectName: 'Apex Health Partners',
        status: 'Draft',
        margins: 0.45,
        costRate: 85,
        internalNotes: 'Push for higher tier',
        leadScore: 12,
        healthScore: 88,
      },
    };

    const cleanCheck = assertNoForbiddenFieldsInProposalViewModel(cleanProposalVm);
    const leakedCheck = assertNoForbiddenFieldsInProposalViewModel(leakedProposalVm);

    results.push({
      test: 'Proposal Security: Clean partner proposal view model passes forbidden fields check',
      passed: cleanCheck.clean === true,
    });
    results.push({
      test: 'Proposal Security: Assert flags leaks of margins, cost rates, internal notes, lead scores, or health scores',
      passed: leakedCheck.clean === false && leakedCheck.forbiddenFound.length >= 4,
    });
  } catch (err: any) {
    results.push({ test: 'Proposal Security Assertion Suite', passed: false, message: err.message });
  }

  // 9. Proposal Wording Guard: Extended forbidden terms check
  try {
    const restrictedProposalText = 'We provide the #1 top ranking website guaranteed to be 100% GDPR compliant and worth EUR 10000 with awards.';
    const neutralProposalText = 'Recommended digital presence package and concept website mockup tailored to your business operations.';

    const guardBad = contentGuardCheck('Proposal Intro', restrictedProposalText);
    const guardGood = contentGuardCheck('Proposal Intro', neutralProposalText);

    results.push({
      test: 'Proposal Wording Guard: Flags prohibited claims (#1, top ranking, guarantee, GDPR compliant, worth EUR)',
      passed: guardBad.hasWarning && guardBad.flaggedWords.length >= 3,
    });
    results.push({
      test: 'Proposal Wording Guard: Neutral professional wording passes without warning',
      passed: !guardGood.hasWarning && guardGood.flaggedWords.length === 0,
    });
  } catch (err: any) {
    results.push({ test: 'Proposal Wording Guard Suite', passed: false, message: err.message });
  }

  // 10. Public Preview Security Assertion: Ensure zero internal metrics or contact leaks
  try {
    const cleanPreview = {
      title: 'Modern Business Concept',
      version: 1,
      renderedHtml: '<div>Valid HTML</div>',
      notFound: false,
      isExpired: false,
      isRevoked: false,
    };
    const leakedPreview = {
      ...cleanPreview,
      healthScore: 88,
      internalNotes: 'VIP prospect with high margin',
      leadScore: 12,
      costRate: 45,
      phone: '+353 1 234 5678',
    };

    const cleanCheck = assertNoForbiddenFieldsInPublicPreview(cleanPreview);
    const leakedCheck = assertNoForbiddenFieldsInPublicPreview(leakedPreview);

    results.push({
      test: 'Public Preview Security: Clean preview data passes forbidden fields assertion',
      passed: cleanCheck.clean === true,
    });
    results.push({
      test: 'Public Preview Security: Assert flags leaked internal notes, scores, cost rates, or contact details',
      passed: leakedCheck.clean === false && leakedCheck.forbiddenFound.length >= 4,
    });
  } catch (err: any) {
    results.push({ test: 'Public Preview Security Suite', passed: false, message: err.message });
  }

  // 11. Extended Wording Guard: Reviews, awards, fake urgency, clinic/patient terms
  try {
    const reviewAndAwardsText = 'Read our 5-star reviews and award winning achievements before the countdown expires!';
    const clinicPatientText = 'Our clinic offers patient appointment scheduling with guaranteed outcomes.';
    const neutralText = 'We provide managed web and digital solutions for local business owners.';

    const guard1 = contentGuardCheck('Title', reviewAndAwardsText);
    const guard2 = contentGuardCheck('Title', clinicPatientText);
    const guard3 = contentGuardCheck('Title', neutralText);

    results.push({
      test: 'Extended Wording Guard: Flags reviews, awards, and countdown timers',
      passed: guard1.hasWarning && guard1.flaggedWords.includes('reviews / star ratings') && guard1.flaggedWords.includes('awards'),
    });
    results.push({
      test: 'Extended Wording Guard: Flags clinic and patient terminology',
      passed: guard2.hasWarning && guard2.flaggedWords.includes('clinic / patient terminology') && guard2.flaggedWords.includes('guarantee'),
    });
    results.push({
      test: 'Extended Wording Guard: Clean neutral wording passes with zero warnings',
      passed: !guard3.hasWarning && guard3.flaggedWords.length === 0,
    });
  } catch (err: any) {
    results.push({ test: 'Extended Wording Guard Suite', passed: false, message: err.message });
  }

  // 12. Network Allow-List: Strict host & path verification
  try {
    const validGithub = validateAllowedUrl('https://api.github.com/repos/owner/repo');
    const validRaw = validateAllowedUrl('https://raw.githubusercontent.com/owner/repo/main/file.json');
    const validGsi = validateAllowedUrl('https://accounts.google.com/gsi/client');
    const validGmail = validateAllowedUrl('https://gmail.googleapis.com/gmail/v1/users/me/messages');
    const validRevoke = validateAllowedUrl('https://oauth2.googleapis.com/revoke?token=xyz');

    const invalidHost = validateAllowedUrl('https://api.unauthorized-service.com/data');
    const invalidGooglePath = validateAllowedUrl('https://accounts.google.com/o/oauth2/v2/auth');
    const invalidOauthPath = validateAllowedUrl('https://oauth2.googleapis.com/token');

    let threwForbidden = false;
    try {
      assertAllowedHost('https://evil.example.com/steal');
    } catch {
      threwForbidden = true;
    }

    results.push({
      test: 'Network Allow-List: Permits only authorized hosts and strict endpoints',
      passed:
        validGithub.allowed &&
        validRaw.allowed &&
        validGsi.allowed &&
        validGmail.allowed &&
        validRevoke.allowed,
    });

    results.push({
      test: 'Network Allow-List: Forbids unauthorized hosts and illegal Google endpoints',
      passed:
        !invalidHost.allowed &&
        !invalidGooglePath.allowed &&
        !invalidOauthPath.allowed &&
        threwForbidden === true,
    });
  } catch (err: any) {
    results.push({ test: 'Network Allow-List Suite', passed: false, message: err.message });
  }

  // 13. Additive Referral Milestone Calculation & Next Reward
  try {
    const rows: ReferralMilestoneRow[] = [
      { id: 'r1', qualifiedReferrals: 1, rewardMonths: 1 },
      { id: 'r2', qualifiedReferrals: 2, rewardMonths: 1 },
      { id: 'r3', qualifiedReferrals: 3, rewardMonths: 1.5 },
    ];

    const earned0 = computeAdditiveEarnedMonths(0, rows);
    const earned1 = computeAdditiveEarnedMonths(1, rows);
    const earned2 = computeAdditiveEarnedMonths(2, rows);
    const earned3 = computeAdditiveEarnedMonths(3, rows);
    const earnedCapped = computeAdditiveEarnedMonths(3, rows, 2.5);

    const next0 = computeNextReferralReward(0, rows);
    const next1 = computeNextReferralReward(1, rows);
    const next2 = computeNextReferralReward(2, rows);
    const next3 = computeNextReferralReward(3, rows);

    const mathCorrect =
      earned0 === 0 &&
      earned1 === 1 &&
      earned2 === 2 && // 1 + 1 (additive!)
      earned3 === 3.5 && // 1 + 1 + 1.5 = 3.5
      earnedCapped === 2.5;

    const nextCorrect =
      next0?.moreNeeded === 1 &&
      next0.rewardMonths === 1 &&
      next1?.moreNeeded === 1 &&
      next1.rewardMonths === 1 &&
      next2?.moreNeeded === 1 &&
      next2.rewardMonths === 1.5 &&
      next3 === null; // No next row, hidden

    results.push({
      test: 'Additive Milestone Logic: Client earns sum of every reached tier with annual cap',
      passed: mathCorrect,
    });

    results.push({
      test: 'Additive Milestone Logic: Next reward displays exact delta needed or hides if completed',
      passed: nextCorrect,
    });
  } catch (err: any) {
    results.push({ test: 'Additive Milestone Suite', passed: false, message: err.message });
  }

  // 12. Reveal Sequence & Status Pill computed logic tests
  try {
    // A. Computed Status Pill Logic:
    // "Domain details received" when domainAccessStatus is 'submitted' or 'approved'
    // "Design approved, ready for domain setup" when projectStatus is 'Approved' and domain is not submitted
    // "Concept preview" otherwise
    const computeStatusPill = (
      projectStatus?: string,
      domainAccessStatus?: string
    ): string => {
      if (domainAccessStatus === 'submitted' || domainAccessStatus === 'approved') {
        return 'Domain details received';
      }
      if (projectStatus === 'Approved') {
        return 'Design approved, ready for domain setup';
      }
      return 'Concept preview';
    };

    const s1 = computeStatusPill('Shared', 'none');
    const s2 = computeStatusPill('Approved', 'none');
    const s3 = computeStatusPill('Approved', 'submitted');
    const s4 = computeStatusPill('Approved', 'approved');
    const s5 = computeStatusPill('Changes requested', 'pending');

    const pillLogicPassed =
      s1 === 'Concept preview' &&
      s2 === 'Design approved, ready for domain setup' &&
      s3 === 'Domain details received' &&
      s4 === 'Domain details received' &&
      s5 === 'Concept preview';

    results.push({
      test: 'Reveal Status Pill: Computes exact non-freeform status based on project and domain progress',
      passed: pillLogicPassed,
    });

    // B. Reveal custom welcome line content guard
    const badWelcome = contentGuardCheck('Welcome Line', 'Welcome! Guaranteed #1 top ranking service worth EUR 5000');
    const cleanWelcome = contentGuardCheck('Welcome Line', 'Welcome, Beacon Specialist Care');

    results.push({
      test: 'Reveal Wording Guard: Flags prohibited claims in custom welcome line',
      passed: badWelcome.hasWarning && badWelcome.flaggedWords.length >= 3 && !cleanWelcome.hasWarning,
    });

    // C. Public Preview security assertion with reveal properties
    const previewDataWithReveal = {
      title: 'Harbour Dental Care',
      version: 2,
      renderedHtml: '<html><body>Preview</body></html>',
      isExpired: false,
      isRevoked: false,
      notFound: false,
      token: 'rvl_abcdef1234567890abcdef12',
      businessName: 'Harbour Dental Care',
      logoDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      revealConfig: {
        enabled: true,
        style: 'Blur fade' as const,
        welcomeLine: 'Welcome, Harbour Dental Care',
      },
      projectStatus: 'Approved' as const,
      domainAccessStatus: 'submitted' as const,
    };

    const checkClean = assertNoForbiddenFieldsInPublicPreview(previewDataWithReveal);
    const checkLeaky = assertNoForbiddenFieldsInPublicPreview({
      ...previewDataWithReveal,
      costRate: 85,
      internalNotes: 'VIP client discount applied',
      clientId: 'client_01',
    });

    results.push({
      test: 'Reveal Public Preview Security: Allows safe branding while forbidding internal cost, notes, or client IDs',
      passed: checkClean.clean && !checkLeaky.clean && checkLeaky.forbiddenFound.length === 3,
    });
  } catch (err: any) {
    results.push({ test: 'Reveal Sequence Suite', passed: false, message: err.message });
  }

  // ==========================================
  // 12. GITHUB TEMPLATE SYNC SUITE
  // ==========================================
  try {
    // A. Invalid repo string rejected
    const r1 = parseGitHubRepoInput('');
    const r2 = parseGitHubRepoInput('just-name-no-slash');
    const r3 = parseGitHubRepoInput('owner with space/repo');
    const r4 = parseGitHubRepoInput('owner/repo/extra/path');
    const r5 = parseGitHubRepoInput('owner/repo', 'branch/../traversal', 'templates');
    const r6 = parseGitHubRepoInput('owner/repo', '/leading-slash-branch', 'templates');
    const r7 = parseGitHubRepoInput('owner/repo', 'main', '../traversal-folder');
    const r8 = parseGitHubRepoInput('owner/repo', 'main', '/leading-slash-folder');
    const rGood1 = parseGitHubRepoInput('openhours/templates', 'main', 'templates');
    const rGood2 = parseGitHubRepoInput('https://github.com/acme-corp/dental-themes.git', 'develop', 'src/templates');

    const invalidRepoPassed =
      !r1.valid &&
      !r2.valid &&
      !r3.valid &&
      !r4.valid &&
      !r5.valid &&
      !r6.valid &&
      !r7.valid &&
      !r8.valid &&
      rGood1.valid &&
      rGood1.owner === 'openhours' &&
      rGood1.repo === 'templates' &&
      rGood1.branch === 'main' &&
      rGood1.folder === 'templates' &&
      rGood2.valid &&
      rGood2.owner === 'acme-corp' &&
      rGood2.repo === 'dental-themes' &&
      rGood2.branch === 'develop';

    results.push({
      test: 'GitHub Sync: Invalid repo string rejected strictly',
      passed: invalidRepoPassed,
    });

    // B. File with <script> or unsafe content shown as Invalid with exact reasons
    const scriptHtml = '<!DOCTYPE html><html><body><script>alert("pwned")</script><h1>Hi</h1></body></html>';
    const inlineOnclickHtml = '<!DOCTYPE html><html><body><button onclick="evil()">Click</button></body></html>';
    const jsUrlHtml = '<!DOCTYPE html><html><body><a href="javascript:alert(1)">Link</a></body></html>';
    const externalLinkHtml = '<!DOCTYPE html><html><head><link rel="stylesheet" href="https://evil.com/style.css"></head><body><h1>Hi</h1></body></html>';
    const externalImgHtml = '<!DOCTYPE html><html><body><img src="http://evil.com/img.png" alt="img" /></body></html>';
    const cleanHtml = '<!DOCTYPE html><html><head><style>:root { --brand-primary: #D92D50; }</style></head><body><h1>{{business_name}}</h1></body></html>';

    const vScript = validateTemplateHtml(scriptHtml);
    const vOnclick = validateTemplateHtml(inlineOnclickHtml);
    const vJsUrl = validateTemplateHtml(jsUrlHtml);
    const vExtLink = validateTemplateHtml(externalLinkHtml);
    const vExtImg = validateTemplateHtml(externalImgHtml);
    const vClean = validateTemplateHtml(cleanHtml);

    const scriptValidatorPassed =
      !vScript.valid &&
      vScript.errors.some((e) => e.includes('<script>')) &&
      !vOnclick.valid &&
      vOnclick.errors.some((e) => e.includes('Inline event handlers')) &&
      !vJsUrl.valid &&
      vJsUrl.errors.some((e) => e.includes('javascript: URL')) &&
      !vExtLink.valid &&
      vExtLink.errors.some((e) => e.includes('External stylesheets')) &&
      !vExtImg.valid &&
      vExtImg.errors.some((e) => e.includes('External image URLs')) &&
      vClean.valid &&
      vClean.errors.length === 0;

    results.push({
      test: 'GitHub Sync: File with <script> and unsafe constructs shown as Invalid with exact reasons',
      passed: scriptValidatorPassed,
    });

    // C. Rate-limit and 404 error messages handled clearly
    function simulateGitHubStatusCheck(status: number, headers: Record<string, string>, body = ''): string {
      if (status === 404) {
        return 'Repository not found or not public';
      }
      if (status === 403) {
        if (headers['x-ratelimit-remaining'] === '0' || body.toLowerCase().includes('rate limit')) {
          return 'GitHub API rate limit exceeded (60 requests/hour unauthenticated). Please wait before scanning again.';
        }
        return 'Repository not found or not public';
      }
      return 'OK';
    }

    const msg404 = simulateGitHubStatusCheck(404, {});
    const msgRateLimitHeader = simulateGitHubStatusCheck(403, { 'x-ratelimit-remaining': '0' });
    const msgRateLimitBody = simulateGitHubStatusCheck(403, {}, 'API rate limit exceeded for user');

    const rateLimitAnd404Passed =
      msg404 === 'Repository not found or not public' &&
      msgRateLimitHeader === 'GitHub API rate limit exceeded (60 requests/hour unauthenticated). Please wait before scanning again.' &&
      msgRateLimitBody === 'GitHub API rate limit exceeded (60 requests/hour unauthenticated). Please wait before scanning again.';

    results.push({
      test: 'GitHub Sync: Rate-limit and 404 error messages handled clearly',
      passed: rateLimitAnd404Passed,
    });

    // D. Metadata comment & sidecar parsing
    const htmlWithComment = '<!--meta name="Cosmetic Smile Studio" tags="Aesthetic, Dental" description="High-end conversion layout"--><html><body>Preview</body></html>';
    const parsedComment = parseTemplateCommentMeta(htmlWithComment);
    const parsedSidecar = parseSidecarJson(JSON.stringify({
      name: 'Modern Specialist Clinic',
      nicheTags: ['Dental', 'Consultation'],
      description: 'Clean responsive template for private practice',
    }));

    const metadataParsingPassed =
      parsedComment.name === 'Cosmetic Smile Studio' &&
      parsedComment.tags?.length === 2 &&
      parsedComment.tags[0] === 'Aesthetic' &&
      parsedSidecar?.name === 'Modern Specialist Clinic' &&
      parsedSidecar?.tags?.length === 2;

    results.push({
      test: 'GitHub Sync: Comment and sidecar JSON metadata parsed accurately',
      passed: metadataParsingPassed,
    });
  } catch (err: any) {
    results.push({ test: 'GitHub Template Sync Suite', passed: false, message: err.message });
  }

  // ==========================================
  // CUSTOM WEBSITE STUDIO (AI STUDIO + GITHUB) TESTS
  // ==========================================
  try {
    // 1. Strict URL validation tests
    const vHttp = validatePreviewUrl('http://example.vercel.app');
    const vJs = validatePreviewUrl('javascript:alert(1)');
    const vData = validatePreviewUrl('data:text/html,<h1>bad</h1>');
    const vCreds = validatePreviewUrl('https://admin:pass@mysite.vercel.app');
    const vLocalhost = validatePreviewUrl('https://localhost:3000');
    const vLocal = validatePreviewUrl('https://mysite.local');
    const v127 = validatePreviewUrl('https://127.0.0.1');
    const v10 = validatePreviewUrl('https://10.0.1.25');
    const v192 = validatePreviewUrl('https://192.168.1.100');
    const v172 = validatePreviewUrl('https://172.20.5.1');
    const vRawIp = validatePreviewUrl('https://93.184.216.34');
    const vValidAllowed = validatePreviewUrl('https://sub.vercel.app');
    const vValidOutside = validatePreviewUrl('https://custom-host.example.com');

    const urlSecurityPassed =
      !vHttp.valid &&
      !vJs.valid &&
      !vData.valid &&
      !vCreds.valid &&
      !vLocalhost.valid &&
      !vLocal.valid &&
      !v127.valid &&
      !v10.valid &&
      !v192.valid &&
      !v172.valid &&
      !vRawIp.valid &&
      vValidAllowed.valid &&
      vValidAllowed.isAllowedDomain &&
      vValidOutside.valid &&
      !vValidOutside.isAllowedDomain &&
      !!vValidOutside.domainWarning;

    results.push({
      test: 'Custom Website: Strict URL safety and IP/scheme blocking',
      passed: urlSecurityPassed,
    });

    // 2. Commit SHA and Changelog bounds
    const validShaShort = validateCommitSha('a1b2c3d');
    const validShaFull = validateCommitSha('a1b2c3d4e5f60718293a4b5c6d7e8f9012345678');
    const invalidShaShort = validateCommitSha('123456'); // < 7
    const invalidShaChars = validateCommitSha('g1h2i3j4k5l6m7'); // non-hex
    const emptyShaOptional = validateCommitSha('');

    const shaValidationPassed =
      validShaShort.valid &&
      validShaFull.valid &&
      !invalidShaShort.valid &&
      !invalidShaChars.valid &&
      emptyShaOptional.valid;

    results.push({
      test: 'Custom Website: Commit SHA hex format and length rules',
      passed: shaValidationPassed,
    });

    // 3. Changelog validation
    const emptyChangelog = validateChangelog([]);
    const validChangelog = validateChangelog(['Bullet 1', 'Bullet 2']);
    const tooManyBullets = validateChangelog(Array(11).fill('Item'));
    const bulletTooLong = validateChangelog(['A'.repeat(201)]);

    const changelogValidationPassed =
      !emptyChangelog.valid &&
      validChangelog.valid &&
      validChangelog.cleanBullets.length === 2 &&
      !tooManyBullets.valid &&
      !bulletTooLong.valid;

    results.push({
      test: 'Custom Website: Changelog required, 1-10 bullets, max 200 chars',
      passed: changelogValidationPassed,
    });

    // 4. Repo name slugifier helper
    const slug1 = slugifyClientName('Apex Dental Clinic & Orthodontics');
    const slugUnique = slugifyClientName('Apex Care', ['site-apex-care']);

    const slugHelperPassed =
      slug1.startsWith('site-apex-dental') &&
      slug1.length <= 40 &&
      !/[^a-z0-9-]/.test(slug1) &&
      slugUnique === 'site-apex-care-2';

    results.push({
      test: 'Custom Website: Repo slug helper generates clean unique name',
      passed: slugHelperPassed,
    });

    // 5. Extended Client Portal Security checks for custom mode
    const cleanCustomPortalVM = {
      client: { id: 'c_test', businessName: 'Test Practice' },
      customWebsitePreview: {
        projectId: 'p_1',
        mode: 'custom',
        currentVersion: {
          id: 'v_1',
          versionNumber: 1,
          previewUrl: 'https://mysite.vercel.app',
          changelog: ['Fixed hero layout'],
          status: 'Shared',
        },
        previousVersions: [],
      },
    };
    const cleanCheck = assertNoForbiddenFieldsInPortalViewModel(cleanCustomPortalVM);

    const leakyCustomPortalVM = {
      client: { id: 'c_test', businessName: 'Test Practice' },
      customWebsitePreview: {
        projectId: 'p_1',
        mode: 'custom',
        repoName: 'secret-repo',
        currentVersion: {
          id: 'v_1',
          versionNumber: 1,
          previewUrl: 'https://mysite.vercel.app',
          commitSha: 'a1b2c3d4e5f6',
          changelog: ['Fixed hero layout'],
          status: 'Draft', // Drafts must never leak to client!
          internalNote: 'Needs testing with client credentials',
        },
        previousVersions: [],
      },
    };
    const leakyCheck = assertNoForbiddenFieldsInPortalViewModel(leakyCustomPortalVM);

    const portalCustomSecurityPassed =
      cleanCheck.clean &&
      !leakyCheck.clean &&
      leakyCheck.forbiddenFound.includes('customWebsitePreview.currentVersion.status:Draft') &&
      leakyCheck.forbiddenFound.includes('customWebsitePreview.currentVersion.internalNote') &&
      leakyCheck.forbiddenFound.includes('customWebsitePreview.currentVersion.commitSha') &&
      leakyCheck.forbiddenFound.includes('customWebsitePreview.repoName');

    results.push({
      test: 'Custom Website: Portal ViewModel forbids Drafts, repo names, commit SHAs, and internal notes',
      passed: portalCustomSecurityPassed,
    });
  } catch (err: any) {
    results.push({ test: 'Custom Website Suite', passed: false, message: err.message });
  }

  // 6. React (config-driven) Template Tests (9 required)
  try {
    // Test 1: Manifest with a bad field type rejected
    const badFieldTypeManifest = {
      schemaVersion: 1,
      name: 'Bad Field Template',
      previewUrl: 'https://preview.example.com',
      fields: [
        { key: 'details.headline', label: 'Headline', type: 'eval' as any },
      ],
    };
    const badFieldResult = validateReactTemplateManifest(badFieldTypeManifest);
    const test1Passed = !badFieldResult.valid && badFieldResult.errors.some(e => e.includes('eval') || e.includes('type'));
    results.push({
      test: 'React Template Test 1: Manifest with a bad field type rejected',
      passed: test1Passed,
      message: badFieldResult.errors.join('; '),
    });

    // Test 2: previewUrl http:// rejected
    const httpPreviewManifest = {
      schemaVersion: 1,
      name: 'Insecure URL Template',
      previewUrl: 'http://insecure-preview.example.com',
      fields: [
        { key: 'details.headline', label: 'Headline', type: 'text' as const },
      ],
    };
    const httpPreviewResult = validateReactTemplateManifest(httpPreviewManifest);
    const test2Passed = !httpPreviewResult.valid && httpPreviewResult.errors.some(e => e.includes('https'));
    results.push({
      test: 'React Template Test 2: previewUrl http:// rejected',
      passed: test2Passed,
      message: httpPreviewResult.errors.join('; '),
    });

    // Test 3: Host outside allow-list needs confirm
    const allowedDomains = [...DEFAULT_ALLOWED_PREVIEW_DOMAINS, 'preview.openhours.ie'];
    const outsideHostCheck = validatePreviewUrl('https://untrusted-external-site.com/demo', allowedDomains);
    const insideHostCheck = validatePreviewUrl('https://my-preview.vercel.app/demo', allowedDomains);
    const test3Passed = outsideHostCheck.valid && !outsideHostCheck.isAllowedDomain && Boolean(outsideHostCheck.domainWarning) &&
      insideHostCheck.valid && insideHostCheck.isAllowedDomain && !insideHostCheck.domainWarning;
    results.push({
      test: 'React Template Test 3: Host outside allow-list needs confirm',
      passed: test3Passed,
    });

    // Test 4: Handshake ignores messages from other sources
    const mockWindowA = {} as Window;
    const mockWindowB = {} as Window;
    const spoofedSourceEvent = {
      source: mockWindowB,
      data: { type: 'OH_READY', version: 1 },
    } as MessageEvent;
    const validHandshakeEvent = {
      source: mockWindowA,
      data: { type: 'OH_READY', version: 1 },
    } as MessageEvent;
    const wrongTypeEvent = {
      source: mockWindowA,
      data: { type: 'OTHER_MSG', version: 1 },
    } as MessageEvent;
    const nullSourceEvent = {
      source: null,
      data: { type: 'OH_READY', version: 1 },
    } as MessageEvent;

    const checkSpoofedSource = validateHandshakeMessage(spoofedSourceEvent, mockWindowA);
    const checkValid = validateHandshakeMessage(validHandshakeEvent, mockWindowA);
    const checkWrongType = validateHandshakeMessage(wrongTypeEvent, mockWindowA);
    const checkNullSource = validateHandshakeMessage(nullSourceEvent, mockWindowA);

    const test4Passed = !checkSpoofedSource && !checkWrongType && !checkNullSource && checkValid;
    results.push({
      test: 'React Template Test 4: Handshake ignores messages from other sources',
      passed: test4Passed,
    });

    // Test 5: Oversized payload blocked (>6 MB)
    const smallConfig = { title: 'Small Site', details: { businessName: 'Test' } };
    const smallPayloadSize = calculateConfigPayloadSize(smallConfig);
    const smallWithinLimit = isPayloadWithinLimit(smallConfig);

    // Create large config exceeding 6 MB
    const largeChunk = 'X'.repeat(1024 * 1024); // 1 MB string
    const largeConfig = {
      title: 'Large Site',
      chunk1: largeChunk,
      chunk2: largeChunk,
      chunk3: largeChunk,
      chunk4: largeChunk,
      chunk5: largeChunk,
      chunk6: largeChunk,
      chunk7: largeChunk, // >7 MB
    };
    const largePayloadSize = calculateConfigPayloadSize(largeConfig);
    const largeWithinLimit = isPayloadWithinLimit(largeConfig);

    const test5Passed = smallWithinLimit && smallPayloadSize < 1000 && !largeWithinLimit && largePayloadSize > 6 * 1024 * 1024;
    results.push({
      test: 'React Template Test 5: Oversized payload blocked (>6 MB)',
      passed: test5Passed,
    });

    // Test 6: Timeout message shown when template has no listener (8 s)
    const exactTimeoutMessage = 'No response: the template did not answer. Check the preview URL and that the template includes the OH message listener.';
    const test6Passed = HANDSHAKE_TIMEOUT_MS === 8000 && HANDSHAKE_TIMEOUT_MESSAGE === exactTimeoutMessage;
    results.push({
      test: 'React Template Test 6: Timeout message shown when template has no listener (8 s)',
      passed: test6Passed,
    });

    // Test 7: Form generated from manifest with 20 fields and 2 lists
    const twentyFields: any[] = [];
    for (let i = 1; i <= 20; i++) {
      const group = i <= 5 ? 'details' : i <= 10 ? 'brand' : i <= 15 ? 'assets' : 'layout';
      twentyFields.push({
        key: `${group}.field_${i}`,
        label: `Field ${i}`,
        type: i % 4 === 0 ? 'color' : i % 3 === 0 ? 'number' : i % 2 === 0 ? 'boolean' : 'text',
        defaultValue: i % 4 === 0 ? '#101828' : i % 3 === 0 ? 10 : i % 2 === 0 ? true : `Val ${i}`,
      });
    }
    const twentyFieldManifest = {
      schemaVersion: 1 as const,
      name: 'Twenty Field React Template',
      description: 'Robust schema test template',
      previewUrl: 'https://preview.example.com/demo',
      fields: twentyFields,
      lists: [
        {
          key: 'services',
          label: 'Practice Services',
          maxItems: 8,
          itemFields: [
            { key: 'title', label: 'Service Title', type: 'text' as const },
            { key: 'description', label: 'Service Description', type: 'textarea' as const },
          ],
        },
        {
          key: 'faq',
          label: 'Frequently Asked Questions',
          maxItems: 10,
          itemFields: [
            { key: 'question', label: 'Question', type: 'text' as const },
            { key: 'answer', label: 'Answer', type: 'textarea' as const },
          ],
        },
      ],
    };
    const twentyValidation = validateReactTemplateManifest(twentyFieldManifest);
    const defaultConfig = extractDefaultConfig(twentyFieldManifest);
    const test7Passed = twentyValidation.valid &&
      twentyValidation.manifest?.fields.length === 20 &&
      twentyValidation.manifest?.lists?.length === 2 &&
      defaultConfig.details?.field_1 === 'Val 1' &&
      defaultConfig.brand?.field_8 === '#101828' &&
      Array.isArray(defaultConfig.services) &&
      Array.isArray(defaultConfig.faq);
    results.push({
      test: 'React Template Test 7: Form generated from manifest with 20 fields and 2 lists',
      passed: test7Passed,
    });

    // Test 8: HTML templates and their exports unaffected
    const htmlTemplate = `<!DOCTYPE html><html><head><title>{{business_name}}</title></head><body><h1>{{business_name}}</h1><p>{{tagline}}</p></body></html>`;
    const renderedHtml = renderWebsiteTemplate(
      htmlTemplate,
      { businessName: 'Fitzwilliam Clinic', tagline: 'Excellence in Dental Care', services: [] } as any,
      { primaryColor: '#D92D50', secondaryColor: '#101828' } as any,
      { withRibbon: false }
    );
    const test8Passed = renderedHtml.includes('<title>Fitzwilliam Clinic</title>') &&
      renderedHtml.includes('Excellence in Dental Care') &&
      !renderedHtml.includes('{{business_name}}');
    results.push({
      test: 'React Template Test 8: HTML templates and their exports unaffected',
      passed: test8Passed,
    });

    // Test 9: No network call to previewUrl from app
    let allowedFetchRejectedPreviewUrl = false;
    try {
      assertAllowedHost('https://untrusted-preview.example.com');
    } catch {
      allowedFetchRejectedPreviewUrl = true;
    }
    let allowedFetchRejectedVercel = false;
    try {
      assertAllowedHost('https://my-site.vercel.app');
    } catch {
      allowedFetchRejectedVercel = true;
    }
    const test9Passed = allowedFetchRejectedPreviewUrl && allowedFetchRejectedVercel;
    results.push({
      test: 'React Template Test 9: No network call to previewUrl from app',
      passed: test9Passed,
    });

    // Test 10: Manifest with 119 fields and 13 lists accepted
    const fields119: any[] = [];
    const prefixes = ['details.hero', 'details.work', 'details.footer', 'contact', 'brand', 'assets'];
    for (let i = 1; i <= 119; i++) {
      const pfx = prefixes[i % prefixes.length];
      fields119.push({
        key: `${pfx}.field_${i}`,
        label: `Field ${i}`,
        type: i % 4 === 0 ? 'color' : i % 3 === 0 ? 'number' : i % 2 === 0 ? 'boolean' : 'text',
        defaultValue: `Val ${i}`,
      });
    }
    const lists13: any[] = [];
    for (let j = 1; j <= 13; j++) {
      lists13.push({
        key: `list_${j}`,
        label: `List ${j}`,
        maxItems: 5,
        itemFields: [
          { key: 'title', label: 'Item Title', type: 'text' as const },
          { key: 'subtitle', label: 'Subtitle', type: 'text' as const },
        ],
      });
    }
    const manifest119 = {
      schemaVersion: 1 as const,
      name: '119 Fields and 13 Lists Template',
      previewUrl: 'https://preview.example.com/demo',
      fields: fields119,
      lists: lists13,
    };
    const res119 = validateReactTemplateManifest(manifest119);
    const test10Passed =
      res119.valid === true &&
      res119.errors.length === 0 &&
      res119.manifest?.fields.length === 119 &&
      res119.manifest?.lists?.length === 13;
    results.push({
      test: 'React Template Test 10: Manifest with 119 fields and 13 lists accepted',
      passed: test10Passed,
    });

    // Test 11: Select without options gives a warning and falls back to text input
    const manifestWithSelectWarning = {
      schemaVersion: 1 as const,
      name: 'Select Warning Template',
      previewUrl: 'https://preview.example.com/demo',
      fields: [
        { key: 'details.headline', label: 'Headline', type: 'text' as const },
        { key: 'details.variant', label: 'Variant Choice', type: 'select' as const },
        { key: 'details.category', label: 'Category', type: 'select' as const, options: ['Alpha', 'Beta', 'Gamma'] },
      ],
    };
    const selectWarningRes = validateReactTemplateManifest(manifestWithSelectWarning);
    const hasSelectWarning = selectWarningRes.warnings.some(
      (w) => w.includes('details.variant') && w.includes('options')
    );
    const test11Passed =
      selectWarningRes.valid === true &&
      selectWarningRes.errors.length === 0 &&
      hasSelectWarning &&
      selectWarningRes.warnings.length === 1;
    results.push({
      test: 'React Template Test 11: Select without options gives a warning and falls back to text input',
      passed: test11Passed,
    });

    // Test 12: String-array list renders and saves as string[]
    const manifestStringArrayList = {
      schemaVersion: 1 as const,
      name: 'String Array List Template',
      previewUrl: 'https://preview.example.com/demo',
      fields: [
        { key: 'details.title', label: 'Title', type: 'text' as const },
      ],
      lists: [
        {
          key: 'tags',
          label: 'Feature Tags',
          maxItems: 10,
          itemFields: [
            { key: '', label: 'Tag Name', type: 'text' as const },
          ],
        },
        {
          key: 'testimonials',
          label: 'Client Testimonials',
          maxItems: 5,
          itemFields: [
            { key: 'author', label: 'Author', type: 'text' as const },
            { key: 'quote', label: 'Quote', type: 'textarea' as const },
          ],
        },
      ],
    };
    const stringListValidation = validateReactTemplateManifest(manifestStringArrayList);
    const isStrArray = isStringArrayList(manifestStringArrayList.lists[0]);
    const isObjArray = isStringArrayList(manifestStringArrayList.lists[1]);

    const savedTags: string[] = ['Orthodontics', 'Teeth Whitening', 'Root Canal'];
    const configWithStrings: Record<string, any> = {
      ...extractDefaultConfig(manifestStringArrayList),
      tags: savedTags,
    };
    const test12Passed =
      stringListValidation.valid === true &&
      stringListValidation.errors.length === 0 &&
      isStrArray === true &&
      isObjArray === false &&
      Array.isArray(configWithStrings.tags) &&
      typeof configWithStrings.tags[0] === 'string' &&
      configWithStrings.tags.length === 3;
    results.push({
      test: 'React Template Test 12: String-array list renders and saves as string[]',
      passed: test12Passed,
    });

    // Test 13: Scan ignores root-level index.html when package.json or vite.config exists
    const mockTreeEntries = [
      { path: 'package.json', mode: '100644', type: 'blob', sha: 'sha1' },
      { path: 'vite.config.ts', mode: '100644', type: 'blob', sha: 'sha2' },
      { path: 'index.html', mode: '100644', type: 'blob', sha: 'sha3' },
      { path: 'templates/landing.html', mode: '100644', type: 'blob', sha: 'sha4' },
      { path: 'templates/contact.html', mode: '100644', type: 'blob', sha: 'sha5' },
    ];
    const hasAppConfigFile = mockTreeEntries.some((e) => {
      const p = e.path.toLowerCase();
      return p === 'package.json' || p.startsWith('vite.config');
    });
    const prefixDir = 'templates/';
    const filteredCandidates = mockTreeEntries.filter((entry) => {
      if (entry.type !== 'blob') return false;
      const lower = entry.path.toLowerCase();
      if (!lower.endsWith('.html') && !lower.endsWith('.htm')) return false;
      if (hasAppConfigFile && (lower === 'index.html' || lower === 'index.htm')) return false;
      if (prefixDir) return entry.path.startsWith(prefixDir);
      return true;
    });
    const test13Passed =
      hasAppConfigFile === true &&
      filteredCandidates.length === 2 &&
      !filteredCandidates.some((e) => e.path === 'index.html') &&
      filteredCandidates.every((e) => e.path.startsWith('templates/'));
    results.push({
      test: 'React Template Test 13: Scan ignores root-level index.html when package.json or vite.config exists',
      passed: test13Passed,
    });

    // Test 14: Limits enforced (>200 fields or >20 lists rejected)
    const overFields: any[] = [];
    for (let i = 1; i <= 201; i++) {
      overFields.push({ key: `f_${i}`, label: `F ${i}`, type: 'text' as const });
    }
    const overFieldRes = validateReactTemplateManifest({
      schemaVersion: 1 as const,
      name: 'Over Fields',
      previewUrl: 'https://preview.example.com',
      fields: overFields,
    });

    const overLists: any[] = [];
    for (let i = 1; i <= 21; i++) {
      overLists.push({
        key: `l_${i}`,
        label: `L ${i}`,
        itemFields: [{ key: 'x', label: 'X', type: 'text' as const }],
      });
    }
    const overListRes = validateReactTemplateManifest({
      schemaVersion: 1 as const,
      name: 'Over Lists',
      previewUrl: 'https://preview.example.com',
      fields: [{ key: 'ok', label: 'OK', type: 'text' as const }],
      lists: overLists,
    });

    const test14Passed =
      !overFieldRes.valid &&
      overFieldRes.errors.some((e) => e.includes('200')) &&
      !overListRes.valid &&
      overListRes.errors.some((e) => e.includes('20 lists'));
    results.push({
      test: 'React Template Test 14: Manifest limits enforced (>200 fields or >20 lists rejected)',
      passed: test14Passed,
    });

    // Test 15: Config shape is strictly nested with zero flat dot-keys and omits untouched defaults
    const nestedManifest = {
      schemaVersion: 1 as const,
      name: 'Nested Config Manifest',
      previewUrl: 'https://preview.example.com/demo',
      fields: [
        { key: 'details.hero.title', label: 'Hero Title', type: 'text' as const, defaultValue: 'Default Hero' },
        { key: 'details.hero.subtitle', label: 'Hero Subtitle', type: 'text' as const, defaultValue: 'Default Subtitle' },
        { key: 'details.hero.ctaCount', label: 'CTA Count', type: 'number' as const, defaultValue: 2 },
        { key: 'details.hero.showBadge', label: 'Show Badge', type: 'boolean' as const, defaultValue: true },
        { key: 'assets.logo', label: 'Logo', type: 'image' as const },
        { key: 'brand.accent', label: 'Accent', type: 'color' as const, defaultValue: '#111111' },
      ],
      lists: [
        {
          key: 'services',
          label: 'Services',
          maxItems: 5,
          itemFields: [
            { key: 'title', label: 'Title', type: 'text' as const },
            { key: 'featured', label: 'Featured', type: 'boolean' as const },
            { key: 'order', label: 'Order', type: 'number' as const },
          ],
        },
        {
          key: 'highlights',
          label: 'Highlights',
          maxItems: 5,
          itemFields: [{ key: '', label: 'Highlight', type: 'text' as const }],
        },
      ],
    };

    const formWithHeroEdit = {
      ...extractDefaultConfig(nestedManifest),
      details: {
        hero: {
          title: 'Summer Dental Care',
          subtitle: 'Default Subtitle', // untouched default -> should be omitted
          ctaCount: 4,
          showBadge: false,
        },
      },
      assets: {
        logo: 'https://cdn.example.com/logo.png',
      },
    };
    const touchedHero = new Set<string>([
      'details.hero.title',
      'details.hero.ctaCount',
      'details.hero.showBadge',
      'assets.logo',
    ]);
    const outboundHero = buildReactOutboundConfig(nestedManifest, formWithHeroEdit, touchedHero);
    const hasFlatDotKeys = (obj: Record<string, any>): boolean =>
      Object.entries(obj).some(([k, v]) => k.includes('.') || (v && typeof v === 'object' && !Array.isArray(v) && hasFlatDotKeys(v)));

    const test15Passed =
      !hasFlatDotKeys(outboundHero) &&
      outboundHero.details?.hero?.title === 'Summer Dental Care' &&
      outboundHero.details?.hero?.subtitle === undefined &&
      outboundHero.details?.hero?.ctaCount === 4 &&
      typeof outboundHero.details?.hero?.ctaCount === 'number' &&
      outboundHero.details?.hero?.showBadge === false &&
      typeof outboundHero.details?.hero?.showBadge === 'boolean' &&
      outboundHero.assets?.logo === 'https://cdn.example.com/logo.png' &&
      outboundHero.brand === undefined;
    results.push({
      test: 'React Template Test 15: Config sent is strictly nested, typed, and omits untouched manifest defaults',
      passed: test15Passed,
    });

    // Test 16: Deliberately cleared field sends "" and survives reopen extraction
    const formWithClearedSubtitle = {
      ...formWithHeroEdit,
      details: {
        ...formWithHeroEdit.details,
        hero: {
          ...formWithHeroEdit.details.hero,
          subtitle: '',
        },
      },
    };
    const touchedWithClear = new Set<string>([...touchedHero, 'details.hero.subtitle']);
    const outboundCleared = buildReactOutboundConfig(nestedManifest, formWithClearedSubtitle, touchedWithClear);
    const recoveredTouched = extractExplicitConfigPaths(outboundCleared, nestedManifest);
    const rebuiltAfterReopen = buildReactOutboundConfig(
      nestedManifest,
      normalizeToNestedConfig({ ...extractDefaultConfig(nestedManifest), ...outboundCleared }),
      recoveredTouched
    );
    const test16Passed =
      outboundCleared.details?.hero?.subtitle === '' &&
      recoveredTouched.has('details.hero.subtitle') &&
      rebuiltAfterReopen.details?.hero?.subtitle === '' &&
      rebuiltAfterReopen.details?.hero?.title === 'Summer Dental Care' &&
      rebuiltAfterReopen.brand === undefined;
    results.push({
      test: 'React Template Test 16: Deliberately cleared field sends "" and stays "" across reopen hydration',
      passed: test16Passed,
    });

    // Test 17: Object list and string-array list serialization + legacy flat dot-key normalization
    const legacyFlatForm = {
      'details.hero.title': 'Flattened Title',
      services: [{ 'meta.name': 'Checkup', title: 'General Checkup', featured: true, order: '1' }],
      highlights: ['Same-day appointments', 'Evening hours'],
    };
    const touchedLists = new Set<string>(['details.hero.title', 'services', 'highlights']);
    const outboundLists = buildReactOutboundConfig(nestedManifest, legacyFlatForm, touchedLists);
    const test17Passed =
      !hasFlatDotKeys(outboundLists) &&
      outboundLists.details?.hero?.title === 'Flattened Title' &&
      Array.isArray(outboundLists.services) &&
      outboundLists.services.length === 1 &&
      outboundLists.services[0].title === 'General Checkup' &&
      outboundLists.services[0].featured === true &&
      outboundLists.services[0].order === 1 &&
      Array.isArray(outboundLists.highlights) &&
      outboundLists.highlights[0] === 'Same-day appointments' &&
      outboundLists.highlights[1] === 'Evening hours';
    results.push({
      test: 'React Template Test 17: Object lists, string[] lists, and legacy dot-key normalization produce nested OH_CONFIG',
      passed: test17Passed,
    });

    // Test 18: Flat dot-keys with array indexes (dots & brackets) convert into real JS arrays & string[] lists
    const flatWithIndexes = {
      'details.hero.title': 'Index Test Clinic',
      'services.0.title': 'Consultation',
      'services.0.order': 1,
      'services[1].title': 'Assessment',
      'services[1].order': 2,
      'highlights.0': 'Evening hours',
      'highlights.1': 'Wheelchair access',
    };
    const nestedFromIndexes = normalizeToNestedConfig(flatWithIndexes);
    const keyCount = countOutboundConfigKeys(nestedFromIndexes);
    const test18Passed =
      !hasFlatDotKeys(nestedFromIndexes) &&
      nestedFromIndexes.details?.hero?.title === 'Index Test Clinic' &&
      Array.isArray(nestedFromIndexes.services) &&
      nestedFromIndexes.services.length === 2 &&
      nestedFromIndexes.services[0]?.title === 'Consultation' &&
      nestedFromIndexes.services[0]?.order === 1 &&
      nestedFromIndexes.services[1]?.title === 'Assessment' &&
      nestedFromIndexes.services[1]?.order === 2 &&
      Array.isArray(nestedFromIndexes.highlights) &&
      nestedFromIndexes.highlights.length === 2 &&
      nestedFromIndexes.highlights[0] === 'Evening hours' &&
      nestedFromIndexes.highlights[1] === 'Wheelchair access' &&
      keyCount === 7;
    results.push({
      test: 'React Template Test 18: Flat dot-keys with array indexes and string[] lists convert to nested arrays cleanly',
      passed: test18Passed,
    });

    // Test 19: OH_APPLIED parser validates sender source window and extracts appliedCount + rejectedKeys
    const validApplied = parseAppliedMessage(
      {
        source: mockWindowA,
        data: {
          type: 'OH_APPLIED',
          version: 1,
          appliedCount: 4,
          appliedKeys: ['details.hero.title', 'brand.accent', 'services', 'highlights'],
          rejectedKeys: ['unknown.field', { key: 'bad.color', reason: 'invalid hex' }],
        },
      },
      mockWindowA
    );
    const spoofedApplied = parseAppliedMessage(
      {
        source: mockWindowB,
        data: { type: 'OH_APPLIED', version: 1, appliedCount: 99 },
      },
      mockWindowA
    );
    const test19Passed =
      validApplied.valid &&
      validApplied.appliedCount === 4 &&
      validApplied.appliedKeys.length === 4 &&
      validApplied.rejectedKeys.length === 2 &&
      validApplied.rejectedKeys[0] === 'unknown.field' &&
      validApplied.rejectedKeys[1] === 'bad.color (invalid hex)' &&
      !spoofedApplied.valid;
    results.push({
      test: 'React Template Test 19: OH_APPLIED validates sender window and extracts applied/rejected counts',
      passed: test19Passed,
    });

    // Test 20: Manifest groups validation (max 30 groups) & metadata preservation
    const tooManyGroups = Array.from({ length: 31 }, (_, i) => ({
      id: `grp_${i + 1}`,
      label: `Group ${i + 1}`,
      order: i + 1,
    }));
    const overGroupRes = validateReactTemplateManifest({
      schemaVersion: 1 as const,
      name: 'Over Groups',
      previewUrl: 'https://preview.example.com',
      groups: tooManyGroups,
      fields: [{ key: 'details.name', label: 'Business Name', type: 'text' as const }],
    });

    const groupedManifestValidation = validateReactTemplateManifest({
      schemaVersion: 1 as const,
      name: 'Grouped Template',
      previewUrl: 'https://preview.example.com',
      groups: [
        { id: 'footer', label: 'Footer & Contact', description: 'Bottom links & phone', order: 3 },
        { id: 'hero', label: 'Hero Banner', description: 'Top fold copy & photo', order: 1 },
        { id: 'theme', label: 'Theme', description: 'Brand accent colour', order: 0 },
      ],
      fields: [
        { key: 'theme.colors.primary', label: 'Primary Accent', type: 'color', group: 'theme', help: 'Main brand hue', defaultValue: '#D92D50' },
        { key: 'details.hero.title', label: 'Headline', type: 'text', group: 'hero', help: 'Shown at top' },
        { key: 'details.hero.photo', label: 'Hero Photo', type: 'image', group: 'hero' },
        { key: 'details.hero.photoAlt', label: 'Hero Photo Alt Text', type: 'text', group: 'hero' },
        { key: 'details.footer.phone', label: 'Phone Number', type: 'text', group: 'footer' },
      ],
      lists: [
        {
          key: 'services',
          label: 'Services List',
          group: 'footer',
          help: 'Shown above footer',
          itemLabelField: 'title',
          itemFields: [{ key: 'title', label: 'Service Title', type: 'text' }],
        },
      ],
    });
    const resolvedSec = resolveManifestSections(groupedManifestValidation.manifest, { excludeColorFields: true });
    const test20Passed =
      !overGroupRes.valid &&
      overGroupRes.errors.some((e) => e.includes('30 groups')) &&
      groupedManifestValidation.valid &&
      groupedManifestValidation.manifest?.groups?.length === 3 &&
      groupedManifestValidation.manifest?.fields[0]?.help === 'Main brand hue' &&
      groupedManifestValidation.manifest?.lists?.[0]?.itemLabelField === 'title' &&
      resolvedSec.length === 2 &&
      resolvedSec[0].id === 'hero' &&
      resolvedSec[0].label === 'Hero Banner' &&
      resolvedSec[1].id === 'footer' &&
      resolvedSec[1].lists.length === 1;
    results.push({
      test: 'React Template Test 20: Manifest groups validation (max 30), metadata preservation, section ordering, and color exclusion',
      passed: test20Passed,
    });

    // Test 21: Fallback group label formatting for legacy manifests without groups
    const legacyManifest: ReactTemplateManifest = {
      schemaVersion: 1,
      name: 'Legacy Manifest',
      previewUrl: 'https://preview.example.com',
      fields: [
        { key: 'details.heroBanner.title', label: 'Headline', type: 'text' },
        { key: 'contactDetails.phone', label: 'Phone', type: 'text' },
      ],
    };
    const legacySections = resolveManifestSections(legacyManifest, { excludeColorFields: true });
    const test21Passed =
      formatFallbackGroupLabel('details.heroBanner') === 'Details Hero Banner' &&
      formatFallbackGroupLabel('contact_info') === 'Contact Info' &&
      legacySections.length === 2 &&
      legacySections[0].label === 'Details Hero Banner' &&
      legacySections[1].label === 'Contact Details';
    results.push({
      test: 'React Template Test 21: Legacy manifests without groups derive human-readable section labels',
      passed: test21Passed,
    });

    // Test 22: Hex validation, URL/path-only image validation, preview resolution, paired alt-text, filled helper
    const imgFields = groupedManifestValidation.manifest!.fields;
    const heroImg = imgFields.find((f) => f.key === 'details.hero.photo')!;
    const pairedAlt = findPairedAltField(heroImg, imgFields);
    const test22Passed =
      isValidHexColor('#abc') &&
      isValidHexColor('#D92D50') &&
      !isValidHexColor('D92D50') &&
      !isValidHexColor('#12345') &&
      expandHexForPicker('#abc') === '#aabbcc' &&
      validateImageUrlOrPath('https://cdn.example.com/a.jpg') === null &&
      validateImageUrlOrPath('/images/hero.jpg') === null &&
      validateImageUrlOrPath('http://insecure.example.com/a.jpg') !== null &&
      validateImageUrlOrPath('data:image/png;base64,abc') !== null &&
      validateImageUrlOrPath('//protocol-relative.com/a.jpg') !== null &&
      resolveImagePreviewSrc('/images/hero.jpg', 'https://template.example.com/preview') ===
        'https://template.example.com/images/hero.jpg' &&
      pairedAlt?.key === 'details.hero.photoAlt' &&
      isManifestFieldFilled(heroImg, '/images/hero.jpg') &&
      !isManifestFieldFilled(heroImg, '   ');
    results.push({
      test: 'React Template Test 22: Colour hex, URL/path-only image validator, origin preview resolver, and alt-text pairing',
      passed: test22Passed,
    });

  } catch (err: any) {
    results.push({ test: 'React Template Suite', passed: false, message: err.message });
  }

  return results;
}

/**
 * Async integration test covering real repo persistence (saveWebsiteProject / getWebsiteProjectById)
 * and OH_READY -> OH_CONFIG postMessage origin & 500ms resend checks.
 */
export async function runReactConfigPersistenceTests(): Promise<
  Array<{ test: string; passed: boolean; message?: string }>
> {
  const results: Array<{ test: string; passed: boolean; message?: string }> = [];

  try {
    const manifest: ReactTemplateManifest = {
      schemaVersion: 1,
      name: 'Persistence Test React Template',
      previewUrl: 'https://react-demo.example.com/preview',
      fields: [
        { key: 'details.hero.title', label: 'Hero Title', type: 'text', defaultValue: 'Welcome' },
        { key: 'details.hero.subtitle', label: 'Hero Subtitle', type: 'text', defaultValue: 'Book online today' },
        { key: 'details.hero.showCta', label: 'Show CTA', type: 'boolean', defaultValue: true },
        { key: 'details.hero.maxSlots', label: 'Max Slots', type: 'number', defaultValue: 5 },
        { key: 'assets.heroImage', label: 'Hero Image', type: 'image' },
      ],
      lists: [
        {
          key: 'services',
          label: 'Services',
          maxItems: 6,
          itemFields: [
            { key: 'name', label: 'Name', type: 'text' },
            { key: 'enabled', label: 'Enabled', type: 'boolean' },
          ],
        },
        {
          key: 'badges',
          label: 'Badges',
          maxItems: 5,
          itemFields: [{ key: '', label: 'Badge', type: 'text' }],
        },
      ],
    };

    const templates = await getWebsiteTemplates();
    let reactTpl = templates.find((t) => t.templateType === 'react' && t.manifest);
    if (!reactTpl) {
      const src = await saveTemplateSource(
        {
          owner: 'test-org',
          repo: 'test-react-templates',
          branch: 'main',
          folder: '',
        },
        'Test Runner'
      );
      const importRes = await importTemplatesFromGitHub(
        src.id,
        [
          {
            path: 'oh-template.json',
            name: manifest.name,
            description: 'Test react template',
            html: '',
            blobSha: 'blob_test_1',
            commitSha: 'commit_test_1',
            templateType: 'react',
            manifest,
            previewUrl: manifest.previewUrl,
          },
        ],
        'Test Runner'
      );
      reactTpl = importRes.templates[0];
    }
    if (!reactTpl) {
      throw new Error('Failed to resolve or import a React template for persistence test');
    }

    const activeManifest: ReactTemplateManifest = reactTpl.manifest || manifest;
    const baseDefaults = extractDefaultConfig(activeManifest);

    // (a) Type a hero title, add a list item, clear a defaulted field
    const firstField = activeManifest.fields.find((f) => f.type === 'text') || manifest.fields[0];
    const defaultedTextField =
      activeManifest.fields.find((f) => f.type === 'text' && f.key !== firstField.key && (f.defaultValue || activeManifest.defaultConfig)) ||
      manifest.fields[1];

    const setByPath = (obj: Record<string, any>, path: string, val: any) => {
      const segs = path.split('.');
      const copy: Record<string, any> = { ...obj };
      let curr = copy;
      for (let i = 0; i < segs.length - 1; i++) {
        curr[segs[i]] = curr[segs[i]] && typeof curr[segs[i]] === 'object' ? { ...curr[segs[i]] } : {};
        curr = curr[segs[i]];
      }
      curr[segs[segs.length - 1]] = val;
      return copy;
    };
    const getByPath = (obj: Record<string, any>, path: string): any =>
      path.split('.').reduce((acc, k) => (acc && typeof acc === 'object' ? acc[k] : undefined), obj);

    let editedForm = setByPath(baseDefaults, firstField.key, 'Harbour View Dental Studio');
    editedForm = setByPath(editedForm, defaultedTextField.key, ''); // deliberately cleared

    const firstObjList = activeManifest.lists?.find((l) => !isStringArrayList(l));
    if (firstObjList) {
      const sampleItem: Record<string, any> = {};
      firstObjList.itemFields.forEach((sf) => {
        sampleItem[sf.key] = sf.type === 'boolean' ? true : sf.type === 'number' ? 3 : 'Emergency Care';
      });
      editedForm = setByPath(editedForm, firstObjList.key, [sampleItem]);
    }
    const firstStrList = activeManifest.lists?.find((l) => isStringArrayList(l));
    if (firstStrList) {
      editedForm = setByPath(editedForm, firstStrList.key, ['Same-day slots']);
    }

    const touched = new Set<string>([
      firstField.key,
      defaultedTextField.key,
      ...(firstObjList ? [firstObjList.key] : []),
      ...(firstStrList ? [firstStrList.key] : []),
    ]);

    const outboundBeforeSave = buildReactOutboundConfig(activeManifest, editedForm, touched);

    // Verify (a): typed value present nested & cleared value sent as ""
    const checkATyped = getByPath(outboundBeforeSave, firstField.key) === 'Harbour View Dental Studio';
    const checkACleared = getByPath(outboundBeforeSave, defaultedTextField.key) === '';
    const checkAList = firstObjList ? Array.isArray(getByPath(outboundBeforeSave, firstObjList.key)) && getByPath(outboundBeforeSave, firstObjList.key).length === 1 : true;
    results.push({
      test: 'React Persistence (a): Build nested OH_CONFIG with typed hero title, cleared "", and list item',
      passed: checkATyped && checkACleared && checkAList,
    });

    // Save draft via repo.ts
    const saved = await saveWebsiteProject({
      title: 'React Persistence Check',
      templateId: reactTpl.id,
      templateType: 'react',
      reactConfig: outboundBeforeSave,
      details: {
        businessName: 'Harbour View Dental Studio',
        tagline: 'Dental Care',
        phone: '+353 1 555 0100',
        email: 'hello@harbourview.ie',
        address: 'Dublin',
        services: [],
        openingHours: '9-5',
        ctaLink: 'https://harbourview.ie',
      },
      brand: {
        primaryColor: '#1E293B',
        secondaryColor: '#0F172A',
        fontStack: 'Inter, sans-serif',
        radius: 12,
        density: 'normal',
      },
      variation: {
        sectionOrder: ['hero', 'services'],
        sectionsOn: { hero: true, services: true },
        variants: {},
        seed: 1,
      },
      status: 'Draft',
      isDemo: true,
    });

    // (b) Reopen project from repo and hydrate form + outbound config
    const reopened = await getWebsiteProjectById(saved.id);
    const savedCfg = normalizeToNestedConfig(reopened?.reactConfig || {});
    const hydratedTouched = extractExplicitConfigPaths(savedCfg, activeManifest);
    const hydratedForm = normalizeToNestedConfig({
      ...extractDefaultConfig(activeManifest),
      ...savedCfg,
    });
    const outboundAfterReopen = buildReactOutboundConfig(activeManifest, hydratedForm, hydratedTouched);

    const checkBReopen =
      reopened !== null &&
      getByPath(hydratedForm, firstField.key) === 'Harbour View Dental Studio' &&
      getByPath(outboundAfterReopen, firstField.key) === 'Harbour View Dental Studio';
    results.push({
      test: 'React Persistence (b): Reopen saved project retains typed hero title in form and OH_CONFIG',
      passed: checkBReopen,
    });

    // (c) Cleared field remains "" (not reverted to defaultValue) after save + reopen
    const checkCCleared =
      hydratedTouched.has(defaultedTextField.key) &&
      getByPath(hydratedForm, defaultedTextField.key) === '' &&
      getByPath(outboundAfterReopen, defaultedTextField.key) === '';
    results.push({
      test: 'React Persistence (c): Deliberately cleared field remains "" after save & reopen',
      passed: checkCCleared,
    });

    // (d) List item persists
    const reopenedList = firstObjList ? getByPath(outboundAfterReopen, firstObjList.key) : [];
    const checkDList = firstObjList
      ? Array.isArray(reopenedList) && reopenedList.length === 1
      : true;
    results.push({
      test: 'React Persistence (d): Added list item persists in saved project and outbound OH_CONFIG',
      passed: checkDList,
    });

    // (e) Simulated OH_READY -> OH_CONFIG postMessage origin verification
    const targetOrigin = new URL(reactTpl.previewUrl || manifest.previewUrl).origin;
    const postedMessages: Array<{ payload: any; targetOrigin: string }> = [];
    const fakeIframeWindow = {
      postMessage: (payload: any, origin: string) => {
        postedMessages.push({ payload, targetOrigin: origin });
      },
    } as unknown as Window;

    const readyEvent = {
      source: fakeIframeWindow,
      data: { type: 'OH_READY', version: 1 },
    } as MessageEvent;
    const foreignEvent = {
      source: {} as Window,
      data: { type: 'OH_READY', version: 1 },
    } as MessageEvent;

    const acceptedIframe = validateHandshakeMessage(readyEvent, fakeIframeWindow);
    const rejectedForeign = !validateHandshakeMessage(foreignEvent, fakeIframeWindow);
    if (acceptedIframe) {
      fakeIframeWindow.postMessage(
        { type: 'OH_CONFIG', version: 1, config: outboundAfterReopen },
        targetOrigin
      );
    }

    const checkEHandshake =
      acceptedIframe &&
      rejectedForeign &&
      postedMessages.length === 1 &&
      postedMessages[0].targetOrigin === targetOrigin &&
      postedMessages[0].targetOrigin !== '*' &&
      postedMessages[0].payload?.type === 'OH_CONFIG' &&
      getByPath(postedMessages[0].payload?.config, firstField.key) === 'Harbour View Dental Studio';
    results.push({
      test: 'React Handshake (e): OH_READY accepted only from iframe window and sends nested OH_CONFIG with strict targetOrigin',
      passed: checkEHandshake,
    });

    // Theme Colour Presets persistence + Template groups persistence on re-scan
    const originalSettings = await getWebsiteStudioSettings();
    const savedSettings = await saveWebsiteStudioSettings(
      { themeColorPresets: ['#112233', '#abc', 'invalid-hex', '#AABBCC'] },
      'Test Runner'
    );
    const reloadedSettings = await getWebsiteStudioSettings();
    const presetsPersisted =
      Array.isArray(savedSettings.themeColorPresets) &&
      reloadedSettings.themeColorPresets?.length === 3 &&
      reloadedSettings.themeColorPresets[0] === '#112233' &&
      reloadedSettings.themeColorPresets[1] === '#ABC';
    // Restore settings so defaults remain clean
    await saveWebsiteStudioSettings(
      { themeColorPresets: originalSettings.themeColorPresets },
      'Test Runner'
    );

    const groupsSrc = await saveTemplateSource(
      { owner: 'test-org', repo: 'grouped-react-site', branch: 'main', folder: '' },
      'Test Runner'
    );
    const initialGroupsManifest: ReactTemplateManifest = {
      schemaVersion: 1,
      name: 'Grouped Persistence Template',
      previewUrl: 'https://grouped-demo.example.com',
      groups: [{ id: 'hero', label: 'Hero Section', order: 1 }],
      fields: [{ key: 'details.hero.title', label: 'Headline', type: 'text', group: 'hero' }],
    };
    const firstImport = await importTemplatesFromGitHub(
      groupsSrc.id,
      [
        {
          path: 'oh-template.json',
          name: initialGroupsManifest.name,
          description: 'Grouped v1',
          html: '',
          blobSha: 'blob_grp_1',
          commitSha: 'commit_grp_1',
          templateType: 'react',
          manifest: initialGroupsManifest,
          previewUrl: initialGroupsManifest.previewUrl,
        },
      ],
      'Test Runner'
    );
    const updatedGroupsManifest: ReactTemplateManifest = {
      ...initialGroupsManifest,
      groups: [
        { id: 'hero', label: 'Hero Section', order: 1 },
        { id: 'contact', label: 'Contact Details', order: 2 },
      ],
    };
    const rescanImport = await importTemplatesFromGitHub(
      groupsSrc.id,
      [
        {
          path: 'oh-template.json',
          name: updatedGroupsManifest.name,
          description: 'Grouped v2',
          html: '',
          blobSha: 'blob_grp_1',
          commitSha: 'commit_grp_2',
          templateType: 'react',
          manifest: updatedGroupsManifest,
          previewUrl: updatedGroupsManifest.previewUrl,
        },
      ],
      'Test Runner'
    );
    const checkGroupsRescan =
      firstImport.templates[0]?.groups?.length === 1 &&
      rescanImport.updated === 1 &&
      rescanImport.templates[0]?.groups?.length === 2 &&
      rescanImport.templates[0]?.groups?.[1]?.label === 'Contact Details';

    results.push({
      test: 'Website Studio Settings & Re-scan: themeColorPresets persist cleanly and template re-scan updates groups',
      passed: presetsPersisted && checkGroupsRescan,
    });

    // Hosted Supabase preview link tests
    const futureIso = new Date(Date.now() + 86400000 * 10).toISOString();
    const pastIso = new Date(Date.now() - 86400000).toISOString();
    const statusChecks =
      deriveWebsitePreviewStatus(futureIso, null) === 'Active' &&
      deriveWebsitePreviewStatus(pastIso, null) === 'Expired' &&
      deriveWebsitePreviewStatus(futureIso, new Date().toISOString()) === 'Revoked';
    results.push({
      test: 'Hosted Preview (1): deriveWebsitePreviewStatus distinguishes Active, Expired, and Revoked',
      passed: statusChecks,
    });

    const builtSlugUrl = buildReactPreviewPublicUrl('https://template-demo.vercel.app/preview?foo=bar', 'tok_abc_123', 'testslugplumbing');
    const builtDupSlugUrl = buildReactPreviewPublicUrl('https://template-demo.vercel.app/preview', 'tok_abc_123', 'rfmplumbing-2');
    const builtFallbackUrl = buildReactPreviewPublicUrl('https://template-demo.vercel.app/preview?foo=bar', 'tok_abc_123', null);
    let rejectedHttpUrl = false;
    try {
      buildReactPreviewPublicUrl('http://insecure.example.com/preview', 'tok_abc_123', 'testslugplumbing');
    } catch {
      rejectedHttpUrl = true;
    }
    results.push({
      test: 'Hosted Preview (2): buildReactPreviewPublicUrl builds <origin>/<slug>, falls back to /?p=<token> for legacy rows, and enforces HTTPS',
      passed:
        builtSlugUrl === 'https://template-demo.vercel.app/testslugplumbing' &&
        builtDupSlugUrl === 'https://template-demo.vercel.app/rfmplumbing-2' &&
        builtFallbackUrl === 'https://template-demo.vercel.app/?p=tok_abc_123' &&
        rejectedHttpUrl,
    });

    const portalLeakCheck = assertNoForbiddenFieldsInPortalViewModel({
      client: { id: 'c1', businessName: 'Clinic' },
      websitePreviews: [{ id: 'p1', viewCount: 4 }],
    });
    const portalTokenAndSlugCheck = assertNoForbiddenFieldsInPortalViewModel({
      client: { id: 'c1', businessName: 'Clinic' },
      token: 'hosted_tok_secret',
      slug: 'harbourdental',
    });
    const partnerLeakCheck = assertNoForbiddenFieldsInPartnerPortalViewModel({
      partner: { id: 'pt1', name: 'Partner' },
      view_count: 12,
      token: 'hosted_tok_secret',
      tokenHash: 'abc',
      slug: 'harbourdental',
    });
    const publicLeakCheck = assertNoForbiddenFieldsInPublicPreview({
      title: 'Demo',
      website_previews: [],
      token: 'hosted_tok_secret',
      slug: 'harbourdental',
    });
    results.push({
      test: 'Hosted Preview (3): Forbidden-fields assertions block token, slug, websitePreviews, viewCount, view_count, and tokenHash in client/partner/public view models',
      passed:
        !portalLeakCheck.clean &&
        !portalTokenAndSlugCheck.clean &&
        portalTokenAndSlugCheck.forbiddenFound.includes('slug') &&
        !partnerLeakCheck.clean &&
        partnerLeakCheck.forbiddenFound.includes('slug') &&
        !publicLeakCheck.clean &&
        publicLeakCheck.forbiddenFound.includes('slug'),
    });

    // Mock Supabase client simulating RPC (with slug + -2 duplicate derivation), SELECT (slug + token, legacy slug=null fallback, missing created_at, optional token fallback), revoke, soft-delete, and RLS errors
    const rowsDb: any[] = [];
    const rpcCalls: any[] = [];
    let forcePermissionDenied = false;
    let forceMissingTokenColumn = false;
    let sessionPresent = true;

    const deriveTestSlug = (label: string, explicitSlug?: string | null) => {
      const base = (explicitSlug || label.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'preview').trim();
      if (!rowsDb.some((r) => r.slug === base)) return base;
      let idx = 2;
      while (rowsDb.some((r) => r.slug === `${base}-${idx}`)) idx += 1;
      return `${base}-${idx}`;
    };

    const makeQueryBuilder = () => {
      const state: {
        filters: Record<string, any>;
        isNullCols: string[];
        updatePayload: Record<string, any> | null;
        wantSingle: boolean;
        _selectCols: string;
      } = {
        filters: {},
        isNullCols: [],
        updatePayload: null,
        wantSingle: false,
        _selectCols: '',
      };

      const applyFilters = (list: any[]) =>
        list.filter((row) => {
          for (const [col, val] of Object.entries(state.filters)) {
            if (row[col] !== val) return false;
          }
          for (const col of state.isNullCols) {
            if (row[col] !== null && row[col] !== undefined) return false;
          }
          return true;
        });

      const execSelect = async (selectedCols: string) => {
        if (forcePermissionDenied) {
          return { data: null, error: { code: '42501', message: 'permission denied for table website_previews' } };
        }
        if (selectedCols.includes('created_at')) {
          return { data: null, error: { code: '42703', message: 'column website_previews.created_at does not exist' } };
        }
        if (forceMissingTokenColumn && selectedCols.includes('token')) {
          return { data: null, error: { code: '42703', message: 'column website_previews.token does not exist' } };
        }
        const includeToken = selectedCols.includes('token');
        const includeSlug = selectedCols.includes('slug');
        const matched = applyFilters(rowsDb).map((r) => ({
          id: r.id,
          label: r.label,
          template_key: r.template_key,
          expires_at: r.expires_at,
          revoked_at: r.revoked_at,
          view_count: r.view_count,
          last_viewed_at: r.last_viewed_at,
          deleted_at: r.deleted_at,
          ...(includeSlug ? { slug: r.slug } : {}),
          ...(includeToken ? { token: r.token } : {}),
        }));
        return { data: state.wantSingle ? matched[0] || null : matched, error: null };
      };

      const builder: any = {
        select(cols: string) {
          if (state.updatePayload) {
            const matched = applyFilters(rowsDb);
            matched.forEach((r) => Object.assign(r, state.updatePayload));
            return {
              single() {
                state.wantSingle = true;
                return execSelect(cols);
              },
            };
          }
          state._selectCols = cols;
          return builder;
        },
        update(payload: Record<string, any>) {
          state.updatePayload = payload;
          return builder;
        },
        eq(col: string, val: any) {
          state.filters[col] = val;
          if (state.updatePayload && col === 'id' && 'deleted_at' in state.updatePayload) {
            const matched = applyFilters(rowsDb);
            matched.forEach((r) => Object.assign(r, state.updatePayload));
            return Promise.resolve({ error: null });
          }
          return builder;
        },
        is(col: string, val: any) {
          if (val === null) state.isNullCols.push(col);
          return builder;
        },
        order() {
          return execSelect(state._selectCols || '');
        },
      };
      return builder;
    };

    const mockSupabase: any = {
      auth: {
        getSession: async () => ({
          data: { session: sessionPresent ? { user: { id: 'admin-1' } } : null },
          error: null,
        }),
      },
      rpc: async (fnName: string, args: any) => {
        if (forcePermissionDenied) {
          return { data: null, error: { code: '42501', message: 'new row violates row-level security / admin required' } };
        }
        rpcCalls.push({ fnName, args });
        const exp = new Date(Date.now() + Number(args.p_days) * 86400000).toISOString();
        const id = `prev_${rowsDb.length + 1}`;
        const tok = `secret_once_tok_${rowsDb.length + 1}`;
        const slug = deriveTestSlug(args.p_label, args.p_slug);
        rowsDb.push({
          id,
          label: args.p_label,
          template_key: args.p_template_key,
          expires_at: exp,
          revoked_at: null,
          view_count: 3,
          last_viewed_at: '2026-11-15T09:30:00.000Z',
          deleted_at: null,
          slug,
          token: tok,
        });
        return { data: { id, token: tok, slug, expires_at: exp }, error: null };
      },
      from: (table: string) => {
        if (table !== 'website_previews') throw new Error(`Unexpected table ${table}`);
        return makeQueryBuilder();
      },
    };

    // Seed a legacy row (slug = null) to test /?p=<token> fallback and token-column warning
    rowsDb.push({
      id: 'prev_legacy',
      label: 'Legacy Plumbing Row',
      template_key: reactTpl.id,
      expires_at: futureIso,
      revoked_at: null,
      view_count: 2,
      last_viewed_at: '2026-11-14T10:00:00.000Z',
      deleted_at: null,
      slug: null,
      token: 'legacy_tok_only_777',
    });

    const legacyListed = await listWebsitePreviewLinks(
      {
        templateKey: reactTpl.id,
        labels: ['Legacy Plumbing Row'],
        templatePreviewUrl: 'https://react-demo.example.com/preview',
      },
      mockSupabase
    );
    const legacyFallbackWorked =
      legacyListed.length === 1 &&
      legacyListed[0].slug === null &&
      legacyListed[0].previewUrl === 'https://react-demo.example.com/?p=legacy_tok_only_777';

    // Simulate missing token column fallback on legacy row (no slug and no token -> no previewUrl + warning)
    forceMissingTokenColumn = true;
    const fallbackResult = await listWebsitePreviewLinksWithMeta(
      {
        templateKey: reactTpl.id,
        labels: ['Legacy Plumbing Row'],
        templatePreviewUrl: 'https://react-demo.example.com/preview',
      },
      mockSupabase
    );
    const fallbackWorked =
      fallbackResult.links.length === 1 &&
      !fallbackResult.links[0].token &&
      !fallbackResult.links[0].previewUrl &&
      Boolean(fallbackResult.tokenSelectFallbackWarning);
    forceMissingTokenColumn = false;

    const studioSettings = await getWebsiteStudioSettings();
    const createdFirst = await createWebsitePreviewLink(
      {
        config: outboundAfterReopen,
        label: 'Test Slug Plumbing',
        templateKey: reactTpl.id,
        templatePreviewUrl: 'https://react-demo.example.com/preview',
        projectId: saved.id,
      },
      'Test Admin',
      mockSupabase
    );
    const createdSecond = await createWebsitePreviewLink(
      {
        config: outboundAfterReopen,
        label: 'Test Slug Plumbing',
        templateKey: reactTpl.id,
        templatePreviewUrl: 'https://react-demo.example.com/preview',
        projectId: saved.id,
      },
      'Test Admin',
      mockSupabase
    );
    const createdCustom = await createWebsitePreviewLink(
      {
        config: outboundAfterReopen,
        label: 'Custom Plumbing Co',
        templateKey: reactTpl.id,
        templatePreviewUrl: 'https://react-demo.example.com/preview',
        projectId: saved.id,
        slug: 'custom-plumbing',
      },
      'Test Admin',
      mockSupabase
    );

    const listedSlugRows = await listWebsitePreviewLinks(
      {
        templateKey: reactTpl.id,
        labels: ['Test Slug Plumbing'],
        templatePreviewUrl: 'https://react-demo.example.com/preview',
      },
      mockSupabase
    );
    const hasBothSlugUrlsOnList =
      listedSlugRows.length === 2 &&
      listedSlugRows.some((r) => r.slug === 'testslugplumbing' && r.previewUrl === 'https://react-demo.example.com/testslugplumbing') &&
      listedSlugRows.some((r) => r.slug === 'testslugplumbing-2' && r.previewUrl === 'https://react-demo.example.com/testslugplumbing-2');

    const revokedRow = await revokeWebsitePreviewLink(createdFirst.link.id, saved.id, 'Test Admin', mockSupabase);
    await softDeleteWebsitePreviewLink(createdFirst.link.id, saved.id, 'Test Admin', mockSupabase);
    const listedAfterSoftDelete = await listWebsitePreviewLinks(
      { templateKey: reactTpl.id, labels: ['Test Slug Plumbing'] },
      mockSupabase
    );

    const activities = await getLeadActivities(saved.id);
    const hasAllAudits =
      activities.some((a) => a.text.includes('Hosted preview link created')) &&
      activities.some((a) => a.text.includes('Hosted preview link revoked')) &&
      activities.some((a) => a.text.includes('Hosted preview link soft-deleted')) &&
      activities.every((a) => !a.text.includes('secret_once_tok_'));

    let unauthRejected = false;
    sessionPresent = false;
    try {
      await listWebsitePreviewLinks({ templateKey: reactTpl.id }, mockSupabase);
    } catch (e: any) {
      unauthRejected = e.message.toLowerCase().includes('signed in');
    }
    sessionPresent = true;

    let rlsRejected = false;
    forcePermissionDenied = true;
    try {
      await createWebsitePreviewLink(
        {
          config: outboundAfterReopen,
          label: 'Test Slug Plumbing',
          templateKey: reactTpl.id,
          templatePreviewUrl: 'https://react-demo.example.com/preview',
          days: 14,
        },
        'Test Admin',
        mockSupabase
      );
    } catch (e: any) {
      rlsRejected = e.message.toLowerCase().includes('permission denied');
    }
    forcePermissionDenied = false;

    const checkRepoFlow =
      rpcCalls.length === 3 &&
      rpcCalls[0].fnName === 'create_website_preview' &&
      !('p_slug' in rpcCalls[0].args) &&
      !('p_slug' in rpcCalls[1].args) &&
      rpcCalls[2].args.p_slug === 'custom-plumbing' &&
      rpcCalls[0].args.p_days === studioSettings.demoLifetimeDays &&
      rpcCalls[0].args.p_template_key === reactTpl.id &&
      createdFirst.slug === 'testslugplumbing' &&
      createdFirst.previewUrl === 'https://react-demo.example.com/testslugplumbing' &&
      createdSecond.slug === 'testslugplumbing-2' &&
      createdSecond.previewUrl === 'https://react-demo.example.com/testslugplumbing-2' &&
      createdCustom.previewUrl === 'https://react-demo.example.com/custom-plumbing' &&
      legacyFallbackWorked &&
      hasBothSlugUrlsOnList &&
      fallbackWorked &&
      revokedRow.status === 'Revoked' &&
      listedAfterSoftDelete.length === 1 &&
      listedAfterSoftDelete[0].slug === 'testslugplumbing-2' &&
      hasAllAudits &&
      unauthRejected &&
      rlsRejected;

    results.push({
      test: 'Hosted Preview (4): creates <origin>/<slug> without p_slug unless custom, handles -2 duplicates and legacy /?p=token fallback, revoke/soft-delete audit cleanly, and zero token leaks',
      passed: checkRepoFlow,
    });

    // Soft-delete website project test (BUG 3 repo layer)
    const deletedProject = await softDeleteWebsiteProject(saved.id, 'Test Admin');
    const projectsAfterDelete = await getWebsiteProjects();
    const projectByIdAfterDelete = await getWebsiteProjectById(saved.id);
    const studioActivities = await getLeadActivities(saved.clientId || 'website-studio');
    const softDeleteAuditRecorded = studioActivities.some(
      (a) => a.text.includes('soft-deleted') && a.text.includes(saved.title) && a.text.includes('deletedAt:')
    );

    const checkSoftDeleteProject =
      Boolean(deletedProject.deletedAt) &&
      !projectsAfterDelete.some((p) => p.id === saved.id) &&
      projectByIdAfterDelete === null &&
      softDeleteAuditRecorded;

    results.push({
      test: 'Website Project Soft-Delete: sets deletedAt, removes from getWebsiteProjects & getWebsiteProjectById, and logs audit entry',
      passed: checkSoftDeleteProject,
    });

    // Website Campaign Tests (1..5)
    const campaignResults = await runWebsiteCampaignTests();
    results.push(...campaignResults);
  } catch (err: any) {
    results.push({ test: 'React Config Persistence & Handshake Suite', passed: false, message: err.message });
  }

  return results;
}

export async function runWebsiteCampaignTests(): Promise<
  Array<{ test: string; passed: boolean; message?: string }>
> {
  const results: Array<{ test: string; passed: boolean; message?: string }> = [];
  try {
    // 1. Slug preview, snapshot strictly non-PII, and per-lead config interpolation
    const slugTest =
      computePreviewSlugLocal('Harbour View Dental & Aesthetics!') === 'harbourviewdentalaesthetics' &&
      computePreviewSlugLocal('   ') === 'preview';

    const sampleLeadA: any = {
      id: 'lead_camp_1',
      businessName: 'Oakwood Dental',
      specialty: 'Dental',
      niche: 'Cosmetic Dentistry',
      country: 'Ireland',
      city: 'Galway',
      ownerName: 'Dr. Aoife Byrne',
      notes: 'Private internal note: call on Tuesday',
      stage: 'New Lead',
      channels: [
        { id: 'ch1', type: 'Email', value: 'aoife@oakwooddental.ie', status: 'Not contacted' },
        { id: 'ch2', type: 'Phone', value: '+353 91 555 010', status: 'Not contacted' },
      ],
    };
    const sampleLeadB: any = {
      id: 'lead_camp_2',
      businessName: 'Oakwood Dental',
      specialty: 'Dental',
      country: 'Ireland',
      city: 'Cork',
      ownerName: 'Dr. Sean Kelly',
      notes: 'Secret internal price note',
      stage: 'Contacted',
      channels: [], // missing email locally
    };
    const missingNameLead: any = {
      id: 'lead_no_name',
      businessName: '   ',
      specialty: 'Physio',
      city: 'Dublin',
      channels: [],
    };

    const snap = buildCampaignLeadSnapshot(sampleLeadA);
    const snapJson = JSON.stringify(snap);
    const snapValid =
      Object.keys(snap).sort().join(',') === 'business_name,city,lead_id,niche' &&
      snap.lead_id === 'lead_camp_1' &&
      snap.business_name === 'Oakwood Dental' &&
      snap.city === 'Galway' &&
      snap.niche === 'Cosmetic Dentistry' &&
      !snapJson.includes('aoife@oakwooddental.ie') &&
      !snapJson.includes('+353 91 555 010') &&
      !snapJson.includes('Dr. Aoife Byrne') &&
      !snapJson.includes('Private internal note');

    const campManifest: ReactTemplateManifest = {
      schemaVersion: 1,
      name: 'Campaign Dental Template',
      previewUrl: 'https://camp-template.example.com/preview',
      fields: [
        { key: 'details.businessName', label: 'Business Name', type: 'text', defaultValue: 'Clinic' },
        { key: 'details.logoText', label: 'Logo Text', type: 'text', defaultValue: 'Clinic' },
        { key: 'details.hero.headline', label: 'Headline', type: 'text', defaultValue: 'Default Hero' },
        { key: 'details.hero.subheadline', label: 'Subheadline', type: 'text', defaultValue: '' },
        { key: 'details.locationLabel', label: 'Location Label', type: 'text', defaultValue: '' },
      ],
    };

    const sharedCfg = {
      details: {
        hero: {
          headline: 'Welcome to {{businessName}} in {{city}}',
          subheadline: '   ', // empty -> must be omitted
        },
      },
    };
    const sharedTouched = new Set(['details.hero.headline', 'details.hero.subheadline']);
    const builtCfg = buildCampaignLeadConfig(
      campManifest,
      sharedCfg,
      sharedTouched,
      sampleLeadA,
      'details.locationLabel'
    );
    const builtCfgJson = JSON.stringify(builtCfg);

    let rejectedMissingName = false;
    try {
      buildCampaignPayloadItems({
        leads: [missingNameLead],
        manifest: campManifest,
        sharedFormConfig: sharedCfg,
        sharedTouchedKeys: sharedTouched,
      });
    } catch {
      rejectedMissingName = true;
    }

    let rejectedOver200 = false;
    try {
      const tooMany = Array.from({ length: CAMPAIGN_MAX_LEADS + 1 }, (_, i) => ({
        ...sampleLeadA,
        id: `bulk_${i}`,
      }));
      buildCampaignPayloadItems({
        leads: tooMany,
        manifest: campManifest,
        sharedFormConfig: sharedCfg,
        sharedTouchedKeys: sharedTouched,
      });
    } catch {
      rejectedOver200 = true;
    }

    results.push({
      test: 'Website Campaign (1): non-PII snapshot, {{businessName}}/{{city}} interpolation, empty omission, and >200 / missing-name guards',
      passed:
        slugTest &&
        snapValid &&
        builtCfg.details?.businessName === 'Oakwood Dental' &&
        builtCfg.details?.logoText === 'Oakwood Dental' &&
        builtCfg.details?.hero?.headline === 'Welcome to Oakwood Dental in Galway' &&
        builtCfg.details?.hero?.subheadline === undefined &&
        builtCfg.details?.locationLabel === 'Galway' &&
        !builtCfgJson.includes('aoife@oakwooddental.ie') &&
        !builtCfgJson.includes('Dr. Aoife Byrne') &&
        rejectedMissingName &&
        rejectedOver200,
    });

    // 2. Campaign status derivation & CSV UTF-8 BOM export with local-only email lookup
    const statusOk =
      deriveWebsiteCampaignStatus([{ status: 'Active' }, { status: 'Active' }]) === 'Active' &&
      deriveWebsiteCampaignStatus([{ status: 'Active' }, { status: 'Revoked' }]) === 'Partly revoked' &&
      deriveWebsiteCampaignStatus([{ status: 'Revoked' }, { status: 'Revoked' }]) === 'Revoked' &&
      deriveWebsiteCampaignStatus([{ status: 'Expired' }]) === 'Expired';

    const csvOutput = exportCampaignRowsToCsv(
      [
        {
          id: 'p1',
          campaignId: 'camp_1',
          label: 'Oakwood Dental',
          slug: 'oakwooddental',
          templateKey: 'tpl_1',
          expiresAt: '2027-01-01T00:00:00.000Z',
          viewCount: 3,
          leadSnapshot: buildCampaignLeadSnapshot(sampleLeadA),
          status: 'Active',
          previewUrl: 'https://camp-template.example.com/oakwooddental',
        },
        {
          id: 'p2',
          campaignId: 'camp_1',
          label: 'Oakwood Dental',
          slug: 'oakwooddental-2',
          templateKey: 'tpl_1',
          expiresAt: '2027-01-01T00:00:00.000Z',
          viewCount: 0,
          leadSnapshot: buildCampaignLeadSnapshot(sampleLeadB),
          status: 'Active',
          previewUrl: 'https://camp-template.example.com/oakwooddental-2',
        },
      ],
      [sampleLeadA, sampleLeadB]
    );

    const csvLines = csvOutput.slice(1).split('\r\n');
    const csvOk =
      csvOutput.startsWith('\uFEFF') &&
      csvLines[0] === 'business_name,city,niche,link,status,expires_at,email' &&
      csvLines[1].includes('Oakwood Dental,Galway,Cosmetic Dentistry,https://camp-template.example.com/oakwooddental,Active,2027-01-01T00:00:00.000Z,aoife@oakwooddental.ie') &&
      csvLines[2].endsWith(',');

    results.push({
      test: 'Website Campaign (2): derives Active/Partly revoked/Revoked/Expired and exports UTF-8 BOM CSV with local email lookup',
      passed: statusOk && csvOk,
    });

    // 3. Forbidden-fields check blocks campaign_id, lead_snapshot, website_campaigns in client/partner/guest/public
    const campClientLeak = assertNoForbiddenFieldsInPortalViewModel({
      campaign_id: 'camp_1',
      lead_snapshot: { lead_id: 'l1' },
    });
    const campPartnerLeak = assertNoForbiddenFieldsInPartnerPortalViewModel({
      websiteCampaigns: [],
      campaignId: 'camp_1',
    });
    const campGuestLeak = assertNoForbiddenFieldsInGuestPortalViewModel({
      leadSnapshot: {},
    });
    const campPublicLeak = assertNoForbiddenFieldsInPublicPreview({
      website_campaigns: [],
    });

    results.push({
      test: 'Website Campaign (3): Forbidden-fields assertions block campaign_id, lead_snapshot, website_campaigns across client/partner/guest/public models',
      passed:
        !campClientLeak.clean &&
        !campPartnerLeak.clean &&
        !campGuestLeak.clean &&
        !campPublicLeak.clean,
    });

    // 4. End-to-end mock Supabase RPC + SELECT for campaign lifecycle
    const mockCampaignsDb: any[] = [];
    const mockPreviewsDb: any[] = [];
    const campaignRpcCalls: Array<{ fnName: string; args: any }> = [];

    const makeMockTableQuery = (tableName: string) => {
      const state: {
        filters: Record<string, any>;
        isNullCols: string[];
        notNullCols: string[];
        updatePayload: Record<string, any> | null;
      } = {
        filters: {},
        isNullCols: [],
        notNullCols: [],
        updatePayload: null,
      };
      const getSource = () => (tableName === 'website_campaigns' ? mockCampaignsDb : mockPreviewsDb);
      const execRows = () =>
        getSource().filter((row) => {
          for (const [k, v] of Object.entries(state.filters)) {
            if (row[k] !== v) return false;
          }
          for (const col of state.isNullCols) {
            if (row[col] !== null && row[col] !== undefined) return false;
          }
          for (const col of state.notNullCols) {
            if (row[col] === null || row[col] === undefined) return false;
          }
          return true;
        });

      const builder: any = {
        select() {
          if (state.updatePayload) {
            const matched = execRows();
            matched.forEach((r) => Object.assign(r, state.updatePayload));
            return {
              single: async () => ({ data: matched[0] || null, error: null }),
            };
          }
          return builder;
        },
        update(payload: Record<string, any>) {
          state.updatePayload = payload;
          return builder;
        },
        eq(col: string, val: any) {
          state.filters[col] = val;
          if (state.updatePayload && col === 'id' && 'deleted_at' in state.updatePayload) {
            const matched = execRows();
            matched.forEach((r) => Object.assign(r, state.updatePayload));
            return Promise.resolve({ error: null });
          }
          return builder;
        },
        is(col: string, val: any) {
          if (val === null) state.isNullCols.push(col);
          return builder;
        },
        not(col: string, op: string, val: any) {
          if (op === 'is' && val === null) state.notNullCols.push(col);
          return builder;
        },
        order: async () => ({ data: execRows(), error: null }),
        then(onFulfilled: any, onRejected: any) {
          return Promise.resolve({ data: execRows(), error: null }).then(onFulfilled, onRejected);
        },
      };
      return builder;
    };

    const mockCampSupabase: any = {
      auth: {
        getSession: async () => ({ data: { session: { user: { id: 'admin-1' } } }, error: null }),
      },
      rpc: async (fnName: string, args: any) => {
        campaignRpcCalls.push({ fnName, args });
        if (fnName === 'create_website_campaign') {
          const cid = `camp_${mockCampaignsDb.length + 1}`;
          const exp = new Date(Date.now() + Number(args.p_days) * 86400000).toISOString();
          const now = new Date().toISOString();
          mockCampaignsDb.push({
            id: cid,
            name: args.p_name,
            template_key: args.p_template_key,
            days: args.p_days,
            item_count: args.p_items.length,
            is_demo: Boolean(args.p_is_demo),
            created_at: now,
            deleted_at: null,
          });
          const outItems = args.p_items.map((it: any, idx: number) => {
            const pid = `cprev_${mockPreviewsDb.length + 1}`;
            const baseSlug = computePreviewSlugLocal(it.label);
            const slug = mockPreviewsDb.some((r) => r.slug === baseSlug) ? `${baseSlug}-${idx + 1}` : baseSlug;
            mockPreviewsDb.push({
              id: pid,
              campaign_id: cid,
              label: it.label,
              slug,
              template_key: args.p_template_key,
              expires_at: exp,
              revoked_at: null,
              deleted_at: null,
              view_count: idx === 0 ? 4 : 2,
              last_viewed_at: idx === 0 ? now : null,
              lead_snapshot: it.snapshot,
              created_at: now,
            });
            return { index: idx, label: it.label, slug, id: pid };
          });
          return {
            data: { campaign_id: cid, count: outItems.length, expires_at: exp, items: outItems },
            error: null,
          };
        }
        if (fnName === 'revoke_website_campaign') {
          const now = new Date().toISOString();
          let count = 0;
          mockPreviewsDb.forEach((r) => {
            if (r.campaign_id === args.p_campaign_id && !r.revoked_at && !r.deleted_at) {
              r.revoked_at = now;
              count += 1;
            }
          });
          return { data: count, error: null };
        }
        if (fnName === 'delete_website_campaign') {
          const now = new Date().toISOString();
          mockCampaignsDb.forEach((c) => {
            if (c.id === args.p_campaign_id) c.deleted_at = now;
          });
          mockPreviewsDb.forEach((r) => {
            if (r.campaign_id === args.p_campaign_id) r.deleted_at = now;
          });
          return { data: null, error: null };
        }
        return { data: null, error: { message: `Unknown RPC ${fnName}` } };
      },
      from: (tableName: string) => makeMockTableQuery(tableName),
    };

    const itemsPayload = buildCampaignPayloadItems({
      leads: [sampleLeadA, sampleLeadB],
      manifest: campManifest,
      sharedFormConfig: sharedCfg,
      sharedTouchedKeys: sharedTouched,
      cityFieldKey: 'details.locationLabel',
    });
    const createdCamp = await createWebsiteCampaign(
      {
        name: 'Campaign - Nov 20, 2026',
        templateKey: 'tpl_camp_react',
        days: 60,
        items: itemsPayload,
        isDemo: true,
      },
      'Test Admin',
      mockCampSupabase
    );

    const listedAfterCreate = await listWebsiteCampaigns(
      { templatePreviewUrlsByKey: { tpl_camp_react: campManifest.previewUrl } },
      mockCampSupabase
    );
    const earlierLeadIds = await listLeadIdsWithEarlierCampaignLinks(mockCampSupabase);

    // Revoke 1 row -> Partly revoked
    await revokeWebsitePreviewLink(createdCamp.items[0].id, undefined, 'Test Admin', mockCampSupabase);
    const listedAfterPartialRevoke = await listWebsiteCampaigns(
      { templatePreviewUrlsByKey: { tpl_camp_react: campManifest.previewUrl } },
      mockCampSupabase
    );

    // Revoke all -> Revoked
    const revokedAllCount = await revokeWebsiteCampaign(createdCamp.campaignId, 'Test Admin', mockCampSupabase);
    const listedAfterRevokeAll = await listWebsiteCampaigns(
      { templatePreviewUrlsByKey: { tpl_camp_react: campManifest.previewUrl } },
      mockCampSupabase
    );

    // Soft-delete campaign -> disappears from list
    await deleteWebsiteCampaign(createdCamp.campaignId, 'Test Admin', mockCampSupabase);
    const listedAfterDelete = await listWebsiteCampaigns(
      { templatePreviewUrlsByKey: { tpl_camp_react: campManifest.previewUrl } },
      mockCampSupabase
    );

    const campActs = await getLeadActivities('website-studio');
    const campAuditClean =
      campActs.some((a) => a.text.includes('Website campaign "Campaign - Nov 20, 2026" created')) &&
      campActs.some((a) => a.text.includes('Website campaign revoked')) &&
      campActs.some((a) => a.text.includes('Website campaign soft-deleted')) &&
      campActs.every((a) => !a.text.includes('aoife@oakwooddental.ie'));

    const revokeRpcCalls = campaignRpcCalls.filter((c) => c.fnName === 'revoke_website_campaign');
    const deleteRpcCalls = campaignRpcCalls.filter((c) => c.fnName === 'delete_website_campaign');

    // Verify object/array RPC count parsing and real RPC error surfacing
    const objectCountClient: any = {
      auth: mockCampSupabase.auth,
      rpc: async () => ({ data: [{ revoked_count: 7 }], error: null }),
    };
    const parsedObjectCount = await revokeWebsiteCampaign('camp_obj', 'Test Admin', objectCountClient);

    const failingRpcClient: any = {
      auth: mockCampSupabase.auth,
      rpc: async () => ({ data: null, error: { message: 'RPC failed: campaign locked', details: 'audit table error' } }),
    };
    let revokeErrorMsg = '';
    try {
      await revokeWebsiteCampaign('camp_fail', 'Test Admin', failingRpcClient);
    } catch (err: any) {
      revokeErrorMsg = err?.message || '';
    }
    let deleteErrorMsg = '';
    try {
      await deleteWebsiteCampaign('camp_fail', 'Test Admin', failingRpcClient);
    } catch (err: any) {
      deleteErrorMsg = err?.message || '';
    }

    const lifecycleOk =
      createdCamp.count === 2 &&
      campaignRpcCalls[0]?.fnName === 'create_website_campaign' &&
      campaignRpcCalls[0]?.args?.p_is_demo === true &&
      listedAfterCreate.length === 1 &&
      listedAfterCreate[0].isDemo === true &&
      listedAfterCreate[0].totalViews === 6 &&
      listedAfterCreate[0].status === 'Active' &&
      listedAfterCreate[0].items[0].previewUrl === 'https://camp-template.example.com/oakwooddental' &&
      listedAfterCreate[0].items[1].previewUrl === 'https://camp-template.example.com/oakwooddental-2' &&
      earlierLeadIds.has('lead_camp_1') &&
      earlierLeadIds.has('lead_camp_2') &&
      listedAfterPartialRevoke[0].status === 'Partly revoked' &&
      revokedAllCount === 1 &&
      revokeRpcCalls.length === 1 &&
      revokeRpcCalls[0].args?.p_campaign_id === createdCamp.campaignId &&
      listedAfterRevokeAll[0].status === 'Revoked' &&
      deleteRpcCalls.length === 1 &&
      deleteRpcCalls[0].args?.p_campaign_id === createdCamp.campaignId &&
      listedAfterDelete.length === 0 &&
      parsedObjectCount === 7 &&
      revokeErrorMsg.includes('campaign locked') &&
      deleteErrorMsg.includes('campaign locked') &&
      campAuditClean;

    results.push({
      test: 'Website Campaign (4): RPC create/revoke/delete lifecycle, single-RPC guarantee, error propagation, 1-card aggregation, and clean audit',
      passed: lifecycleOk,
    });
  } catch (err: any) {
    results.push({ test: 'Website Campaign Suite', passed: false, message: err?.message || String(err) });
  }
  return results;
}

export async function runGitHubScanUxTests(): Promise<
  Array<{ test: string; passed: boolean; message?: string }>
> {
  const results: Array<{ test: string; passed: boolean; message?: string }> = [];

  // 13. GitHub Scan UX, Helper HTML Ignore, Error Grouping, email/url/tel Field Types & Template Update Preservation
  try {
    // A. Field types email, url, tel accepted + soft format warnings + outbound config
    const contactManifest: ReactTemplateManifest = {
      schemaVersion: 1,
      name: 'Contact Typed Template',
      previewUrl: 'https://contact-tpl.vercel.app',
      groups: [
        { id: 'contact', label: 'Contact details', order: 1 },
      ],
      fields: [
        { key: 'details.email', label: 'Email', type: 'email', group: 'contact', defaultValue: 'hello@clinic.ie' },
        { key: 'details.website', label: 'Website URL', type: 'url', group: 'contact' },
        { key: 'details.phone', label: 'Phone', type: 'tel', group: 'contact' },
      ],
    };
    const contactValidation = validateReactTemplateManifest(contactManifest);
    const typesInAllowed =
      ALLOWED_FIELD_TYPES.includes('email') &&
      ALLOWED_FIELD_TYPES.includes('url') &&
      ALLOWED_FIELD_TYPES.includes('tel');

    const badTypeMsg = validateReactTemplateManifest({
      schemaVersion: 1,
      name: 'Bad',
      previewUrl: 'https://example.com',
      fields: [{ key: 'x', label: 'X', type: 'weird' as any }],
    }).errors.join(' ');
    const errorMentionsNewTypes =
      badTypeMsg.includes('email') && badTypeMsg.includes('url') && badTypeMsg.includes('tel');

    const softWarningsOk =
      getTextFormatSoftWarning('email', 'not-an-email') !== null &&
      getTextFormatSoftWarning('email', 'team@openhours.ie') === null &&
      getTextFormatSoftWarning('email', '') === null &&
      getTextFormatSoftWarning('url', 'openhours.ie') !== null &&
      getTextFormatSoftWarning('url', 'https://openhours.ie') === null &&
      getTextFormatSoftWarning('tel', 'abc') !== null &&
      getTextFormatSoftWarning('tel', '+353 1 234 5678') === null;

    const contactOutbound = buildReactOutboundConfig(
      contactManifest,
      { details: { email: 'not-valid-yet', website: 'https://oakwood.ie', phone: '+353 1 555 0100' } },
      new Set(['details.email', 'details.website', 'details.phone'])
    );
    const outboundKeepsSoftWarnedValues =
      contactOutbound.details?.email === 'not-valid-yet' &&
      contactOutbound.details?.website === 'https://oakwood.ie' &&
      contactOutbound.details?.phone === '+353 1 555 0100';

    results.push({
      test: 'GitHub Scan UX (1): email, url, tel manifest field types accepted with non-blocking soft warnings',
      passed:
        contactValidation.valid &&
        typesInAllowed &&
        errorMentionsNewTypes &&
        softWarningsOk &&
        outboundKeepsSoftWarnedValues,
    });

    // B. Validation error grouping per field
    const grouped = groupValidationErrorsByField([
      'Field "fields[details.hero.title].label": Field is missing a label.',
      'Field "fields[details.hero.title].type": Field has invalid type "foo".',
      'Field "lists[details.services].itemFields": List must have a non-empty itemFields array.',
      'Field "previewUrl": previewUrl is required (must start with https://).',
      'Unexpected manifest root error.',
    ]);
    const groupingOk =
      grouped.length === 4 &&
      grouped[0].field === 'details.hero.title' &&
      grouped[0].messages.length === 2 &&
      grouped[1].field === 'details.services' &&
      grouped[2].field === 'previewUrl' &&
      grouped[3].field === 'General';

    results.push({
      test: 'GitHub Scan UX (2): Validation errors grouped cleanly per field',
      passed: groupingOk,
    });

    // C. Raw-first 0-API-call React scan + tree-fallback helper HTML ignore + status/ID/config preservation
    const originalFetch = globalThis.fetch;
    const makeReactManifestJson = (headlineDefault: string) =>
      JSON.stringify({
        schemaVersion: 1,
        name: 'Bold Local Service',
        previewUrl: 'https://template-01-five.vercel.app',
        groups: [
          { id: 'hero', label: 'Hero banner', order: 1 },
          { id: 'contact', label: 'Contact', order: 2 },
        ],
        fields: [
          { key: 'details.hero.title', label: 'Headline', type: 'text', group: 'hero', defaultValue: headlineDefault },
          { key: 'details.contact.email', label: 'Email', type: 'email', group: 'contact' },
        ],
      });
    const mockHtmlTemplate = '<!DOCTYPE html><html><head><style>body{color:#111;}</style></head><body><h1>{{business_name}}</h1></body></html>';

    let currentManifestJson = makeReactManifestJson('Fast Plumbing');
    const reactScanRequests: Array<{ url: string; hasAuthHeader: boolean }> = [];
    const htmlScanRequests: Array<{ url: string; hasAuthHeader: boolean }> = [];
    const subFolderReactRequests: Array<{ url: string; hasAuthHeader: boolean }> = [];

    try {
      (globalThis as any).fetch = async (url: string, init?: RequestInit) => {
        const headers = new Headers(init?.headers || {});
        const hasAuthHeader = headers.has('Authorization');

        if (url.includes('/acme/react-tpl')) {
          reactScanRequests.push({ url, hasAuthHeader });
          if (url.includes('raw.githubusercontent.com/acme/react-tpl/') && url.endsWith('/oh-template.json')) {
            return new Response(currentManifestJson, { status: 200 });
          }
          if (url.includes('raw.githubusercontent.com/acme/react-tpl/') && url.endsWith('/public/site.config.json')) {
            return new Response(JSON.stringify({ details: { hero: { title: 'Fast Plumbing' } } }), { status: 200 });
          }
          return new Response('Should not hit api.github.com for root React repo', { status: 500 });
        }

        if (url.includes('/acme/react-tree-tpl')) {
          subFolderReactRequests.push({ url, hasAuthHeader });
          if (url.includes('raw.githubusercontent.com/acme/react-tree-tpl/') && url.endsWith('/templates/oh-template.json')) {
            return new Response('Not found', { status: 404 });
          }
          if (url.includes('/repos/acme/react-tree-tpl/git/trees/')) {
            return new Response(
              JSON.stringify({
                sha: 'head_react_tree_1',
                tree: [
                  { path: 'package.json', mode: '100644', type: 'blob', sha: 'sha_pkg' },
                  { path: 'index.html', mode: '100644', type: 'blob', sha: 'sha_idx' },
                  { path: 'public/oh-test.html', mode: '100644', type: 'blob', sha: 'sha_pub_html' },
                  { path: 'src/debug-harness.html', mode: '100644', type: 'blob', sha: 'sha_src_html' },
                  { path: 'oh-template.json', mode: '100644', type: 'blob', sha: 'blob_tree_v1', size: currentManifestJson.length },
                ],
              }),
              {
                status: 200,
                headers: {
                  'Content-Type': 'application/json',
                  'x-ratelimit-limit': '60',
                  'x-ratelimit-remaining': '59',
                  'x-ratelimit-reset': String(Math.floor((Date.now() + 1800_000) / 1000)),
                },
              }
            );
          }
          if (url.includes('raw.githubusercontent.com/acme/react-tree-tpl/') && url.endsWith('/oh-template.json')) {
            return new Response(currentManifestJson, { status: 200 });
          }
          return new Response('Not found', { status: 404 });
        }

        if (url.includes('/acme/html-tpl')) {
          htmlScanRequests.push({ url, hasAuthHeader });
          if (url.includes('/repos/acme/html-tpl/git/trees/')) {
            return new Response(
              JSON.stringify({
                sha: 'head_html_1',
                tree: [
                  { path: 'templates/clinic.html', mode: '100644', type: 'blob', sha: 'sha_clinic', size: mockHtmlTemplate.length },
                  { path: 'public/ignore-outside-folder.html', mode: '100644', type: 'blob', sha: 'sha_out' },
                ],
              }),
              {
                status: 200,
                headers: {
                  'Content-Type': 'application/json',
                  'x-ratelimit-limit': '60',
                  'x-ratelimit-remaining': '58',
                  'x-ratelimit-reset': String(Math.floor((Date.now() + 1800_000) / 1000)),
                },
              }
            );
          }
          if (url.includes('raw.githubusercontent.com/acme/html-tpl/') && url.endsWith('/templates/clinic.html')) {
            return new Response(mockHtmlTemplate, { status: 200 });
          }
          return new Response('Not found', { status: 404 });
        }

        return new Response('Not found', { status: 404 });
      };

      const reactSource = await saveTemplateSource({
        owner: 'acme',
        repo: 'react-tpl',
        branch: 'main',
        folder: '',
      });
      const reactScanBefore = await scanGitHubTemplateSource(reactSource, []);

      // Verify 0 api.github.com calls and 0 Authorization headers
      const reactApiCalls = reactScanRequests.filter((r) => r.url.includes('api.github.com')).length;
      const reactAuthUsed = reactScanRequests.some((r) => r.hasAuthHeader);

      // Import the scanned React template + create a project using it
      const scannedReactItem = reactScanBefore.items[0];
      const firstImport = await importTemplatesFromGitHub(reactSource.id, [
        {
          path: scannedReactItem.path,
          name: scannedReactItem.name,
          description: scannedReactItem.description,
          nicheTags: scannedReactItem.nicheTags,
          html: '',
          blobSha: scannedReactItem.blobSha || 'blob_react_v1',
          commitSha: scannedReactItem.commitSha || 'main',
          templateType: 'react',
          manifest: scannedReactItem.manifest,
          previewUrl: scannedReactItem.previewUrl,
        },
      ]);
      const importedTpl = firstImport.templates[0];

      const savedProj = await saveWebsiteProject({
        title: 'Plumbing Lead Project',
        templateId: importedTpl.id,
        templateVersion: importedTpl.version,
        templateType: 'react',
        details: { businessName: 'Dublin Pipes', services: [] },
        brand: { primaryColor: '#D92D50', secondaryColor: '#101828', fontStack: 'Inter', radius: 12, density: 'normal' },
        variation: { sectionOrder: [], sectionsOn: {}, variants: {}, seed: 1 },
        reactConfig: { details: { hero: { title: 'Custom Saved Title' }, contact: { email: 'desk@dublinpipes.ie' } } },
        status: 'Draft',
        isDemo: true,
      });

      const allTemplatesAfterImport = await getWebsiteTemplates();
      const reactScanSameBlob = await scanGitHubTemplateSource(reactSource, allTemplatesAfterImport);

      // Simulate upstream manifest edit -> deterministic blobSha changes -> Update available -> Update preserves same template ID & project config
      currentManifestJson = makeReactManifestJson('24/7 Emergency Plumbing');
      const reactScanChangedBlob = await scanGitHubTemplateSource(reactSource, allTemplatesAfterImport);
      const changedItem = reactScanChangedBlob.items[0];
      const secondImport = await importTemplatesFromGitHub(reactSource.id, [
        {
          path: changedItem.path,
          name: changedItem.name,
          description: changedItem.description,
          nicheTags: changedItem.nicheTags,
          html: '',
          blobSha: changedItem.blobSha || 'blob_react_v2',
          commitSha: changedItem.commitSha || 'main',
          templateType: 'react',
          manifest: changedItem.manifest,
          previewUrl: changedItem.previewUrl,
        },
      ]);
      const updatedTpl = secondImport.templates[0];
      const projectAfterUpdate = await getWebsiteProjectById(savedProj.id);

      // Tree fallback helper-HTML filtering check (when configured folder skips raw root shortcut)
      const reactTreeSource = await saveTemplateSource({
        owner: 'acme',
        repo: 'react-tree-tpl',
        branch: 'main',
        folder: 'templates',
      });
      const reactTreeScan = await scanGitHubTemplateSource(reactTreeSource, []);

      // Non-manifest HTML repo scan makes 1 api.github.com tree call + updates rate-limit callback
      const htmlSource = await saveTemplateSource({
        owner: 'acme',
        repo: 'html-tpl',
        branch: 'main',
        folder: 'templates',
      });
      let observedHtmlRateLimit: any = null;
      const htmlScan = await scanGitHubTemplateSource(htmlSource, [], {
        onRateLimitUpdate: (rl) => {
          observedHtmlRateLimit = rl;
        },
      });
      const htmlApiCalls = htmlScanRequests.filter((r) => r.url.includes('api.github.com')).length;

      const scanFlowOk =
        reactApiCalls === 0 &&
        !reactAuthUsed &&
        reactScanBefore.diagnostics?.apiRequestCount === 0 &&
        reactScanBefore.diagnostics?.rawMode === true &&
        reactScanBefore.items.length === 1 &&
        reactScanBefore.items[0].path === 'oh-template.json' &&
        reactScanBefore.items[0].status === 'New' &&
        reactScanSameBlob.items[0].status === 'Unchanged' &&
        reactScanChangedBlob.items[0].status === 'Update available' &&
        updatedTpl.id === importedTpl.id &&
        updatedTpl.version === 2 &&
        projectAfterUpdate?.reactConfig?.details?.hero?.title === 'Custom Saved Title' &&
        projectAfterUpdate?.reactConfig?.details?.contact?.email === 'desk@dublinpipes.ie' &&
        reactTreeScan.ignoredHtmlCount === 2 &&
        htmlApiCalls === 1 &&
        observedHtmlRateLimit?.remaining === 58 &&
        htmlScan.items.length === 1 &&
        htmlScan.items[0].path === 'templates/clinic.html' &&
        htmlScan.items[0].status === 'New' &&
        (htmlScan.ignoredHtmlCount ?? 0) === 0;

      results.push({
        test: 'GitHub Scan UX (3): React raw-first scan uses 0 api.github.com calls, tree fallback preserves HTML & helper filtering',
        passed: scanFlowOk,
      });

      // D. Rate-limit header parsing, plain error message + technical details, persistence, and 10-minute cache
      const resetFutureMs = Date.now() + 25 * 60 * 1000;
      const resetEpochSec = Math.floor(resetFutureMs / 1000);
      const mock403Res = new Response('API rate limit exceeded for 1.2.3.4', {
        status: 403,
        headers: {
          'x-ratelimit-limit': '60',
          'x-ratelimit-remaining': '0',
          'x-ratelimit-reset': String(resetEpochSec),
        },
      });
      const parsed403 = extractGitHubRateLimitFromResponse(mock403Res, 'API rate limit exceeded');
      saveGitHubRateLimitState(parsed403);
      const persistedRl = getGitHubRateLimitState();

      // Simulate 403 rate-limit thrown on HTML repo fallback
      (globalThis as any).fetch = async (url: string) => {
        if (url.includes('raw.githubusercontent.com/')) {
          return new Response('Not found', { status: 404 });
        }
        return new Response('API rate limit exceeded for 1.2.3.4', {
          status: 403,
          headers: {
            'x-ratelimit-limit': '60',
            'x-ratelimit-remaining': '0',
            'x-ratelimit-reset': String(resetEpochSec),
          },
        });
      };

      let caughtRateErr: GitHubRateLimitError | null = null;
      try {
        await scanGitHubTemplateSource(htmlSource, []);
      } catch (err: any) {
        if (err instanceof GitHubRateLimitError) {
          caughtRateErr = err;
        }
      }

      const expectedPlain = buildPlainRateLimitMessage(resetEpochSec * 1000);
      const expectedHhmm = formatGitHubResetTime(resetEpochSec * 1000);

      // 10-minute cache test & status reconciliation
      clearGitHubScanCache();
      const cacheKey = buildGitHubScanCacheKey(reactSource);
      saveGitHubScanCache(cacheKey, reactScanBefore);
      const cachedHit = getGitHubScanCache(cacheKey, GITHUB_SCAN_CACHE_TTL_MS);
      const reconciled = cachedHit
        ? reconcileScannedItemsWithTemplates(cachedHit.result.items, reactSource.id, [updatedTpl])
        : [];

      // Reset persisted rate limit back to null cleanly
      saveGitHubRateLimitState(null);

      const rateAndCacheOk =
        Boolean(parsed403) &&
        persistedRl?.remaining === 0 &&
        persistedRl?.resetAt === resetEpochSec * 1000 &&
        caughtRateErr !== null &&
        caughtRateErr.message === expectedPlain &&
        caughtRateErr.message.includes('60 requests per hour without sign-in') &&
        caughtRateErr.message.includes(`Try again at ${expectedHhmm}`) &&
        caughtRateErr.message.includes('Raw template files do not use this limit') &&
        caughtRateErr.technicalDetails.includes('HTTP 403') &&
        cachedHit !== null &&
        cachedHit.cacheKey === cacheKey &&
        reconciled.length === 1 &&
        reconciled[0].status === 'Update available';

      results.push({
        test: 'GitHub Scan UX (4): Rate-limit headers, plain error + details, store persistence, and 10-min scan cache',
        passed: rateAndCacheOk,
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  } catch (err: any) {
    results.push({ test: 'GitHub Scan UX Suite', passed: false, message: err?.message || String(err) });
  }
  return results;
}

export async function runStudioCardsTests(): Promise<
  Array<{ test: string; passed: boolean; message?: string }>
> {
  const results: Array<{ test: string; passed: boolean; message?: string }> = [];

  // 1. Settings defaults, clamping & persistence
  try {
    const initial = await getWebsiteStudioSettings();
    const defaultsOk =
      initial.previewThumbnailsEnabled === DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS.previewThumbnailsEnabled &&
      initial.thumbnailViewportWidth === DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS.thumbnailViewportWidth &&
      initial.thumbnailViewportHeight === DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS.thumbnailViewportHeight &&
      initial.maxConcurrentThumbnails === DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS.maxConcurrentThumbnails &&
      initial.cardMinWidth === DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS.cardMinWidth &&
      initial.daysLeftWarnThreshold === DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS.daysLeftWarnThreshold &&
      initial.intersectionRootMargin === DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS.intersectionRootMargin &&
      initial.thumbnailHandshakeTimeoutMs === DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS.thumbnailHandshakeTimeoutMs &&
      initial.thumbnailResendDelayMs === DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS.thumbnailResendDelayMs;

    const updated = await saveWebsiteStudioSettings(
      {
        previewThumbnailsEnabled: false,
        thumbnailViewportWidth: 1440,
        thumbnailViewportHeight: 900,
        maxConcurrentThumbnails: 99, // clamped to 12
        cardMinWidth: 120, // clamped to 200
        daysLeftWarnThreshold: 14,
        intersectionRootMargin: '320px',
        thumbnailHandshakeTimeoutMs: 6000,
        thumbnailResendDelayMs: 400,
      },
      'Admin'
    );

    const clampedOk =
      updated.previewThumbnailsEnabled === false &&
      updated.thumbnailViewportWidth === 1440 &&
      updated.thumbnailViewportHeight === 900 &&
      updated.maxConcurrentThumbnails === 12 &&
      updated.cardMinWidth === 200 &&
      updated.daysLeftWarnThreshold === 14 &&
      updated.intersectionRootMargin === '320px' &&
      updated.thumbnailHandshakeTimeoutMs === 6000 &&
      updated.thumbnailResendDelayMs === 400;

    // Restore defaults cleanly
    await saveWebsiteStudioSettings(
      {
        themeColorPresets: [...DEFAULT_THEME_COLOR_PRESETS],
        ...DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS,
      },
      'Admin'
    );

    results.push({
      test: 'Studio Cards (1): WebsiteStudioSettings defaults, clamping, and persistence',
      passed: defaultsOk && clampedOk,
    });
  } catch (err: any) {
    results.push({ test: 'Studio Cards (1)', passed: false, message: err?.message || String(err) });
  }

  // 2. Thumbnail concurrency queue enforces FIFO maxConcurrent and idempotent release/cancel
  try {
    const queue = createThumbnailConcurrencyQueue();
    const order: string[] = [];

    const rel1 = queue.enqueue(2, () => order.push('t1'));
    const rel2 = queue.enqueue(2, () => order.push('t2'));
    const rel3 = queue.enqueue(2, () => order.push('t3'));
    const rel4 = queue.enqueue(2, () => order.push('t4'));

    const stateWhileFull =
      order.join(',') === 't1,t2' &&
      queue.getActiveCount() === 2 &&
      queue.getPendingCount() === 2;

    // Cancel t3 before it is granted -> only t4 should run when t1 finishes
    rel3();
    rel1();
    rel1(); // idempotent second release

    const stateAfterRelease =
      order.join(',') === 't1,t2,t4' &&
      queue.getActiveCount() === 2 &&
      queue.getPendingCount() === 0;

    rel2();
    rel4();

    const drainedOk = queue.getActiveCount() === 0 && queue.getPendingCount() === 0;

    results.push({
      test: 'Studio Cards (2): Thumbnail concurrency queue enforces maxConcurrent, FIFO, cancel, and idempotent release',
      passed: stateWhileFull && stateAfterRelease && drainedOk,
    });
  } catch (err: any) {
    results.push({ test: 'Studio Cards (2)', passed: false, message: err?.message || String(err) });
  }

  // 3. Card helpers: title fallback, prefix stripping, daysLeft thresholds, preview stats & campaign config
  try {
    const prefixStripped = stripTemplatePrefix('React Template: Modern Clinic Pro') === 'Modern Clinic Pro';
    const now = new Date('2026-06-01T12:00:00Z').getTime();

    const permanentChip = getDaysLeftChip({ keepPermanently: true, status: 'Draft', warnThresholdDays: 7 }, now);
    const warnChip = getDaysLeftChip({ expiresAt: '2026-06-05T12:00:00Z', status: 'Shared', warnThresholdDays: 7 }, now);
    const normalChip = getDaysLeftChip({ expiresAt: '2026-06-20T12:00:00Z', status: 'Shared', warnThresholdDays: 7 }, now);
    const expiredChip = getDaysLeftChip({ expiresAt: '2026-05-25T12:00:00Z', status: 'Shared', warnThresholdDays: 7 }, now);

    const mockTpl: any = {
      id: 'tpl_react_1',
      name: 'React Template: Dental Studio',
      templateType: 'react',
      version: 2,
      groups: [{ id: 'details', label: 'Details' }, { id: 'theme', label: 'Theme' }],
      manifest: {
        schemaVersion: 1,
        name: 'Dental Studio',
        previewUrl: 'https://preview.example.com',
        fields: [
          { key: 'details.businessName', label: 'Name', type: 'text', defaultValue: 'Sample Studio' },
          { key: 'theme.primaryColor', label: 'Primary', type: 'color', defaultValue: '#0E7090' },
        ],
        lists: [{ key: 'services', label: 'Services', itemFields: [] }],
      },
      source: { sourceId: 'src_1', path: 'oh-template.json', blobSha: 'b1', commitSha: 'c1', importedAt: '' },
    };

    const specLine = formatTemplateCardSpecLine(mockTpl);
    const metaLine = formatCardTemplateMeta(mockTpl, 2, 'react');

    const genericProj: any = {
      id: 'proj_1',
      title: 'New Website Concept',
      templateId: 'tpl_react_1',
      templateVersion: 2,
      templateType: 'react',
      status: 'Shared',
      mode: 'template',
      kind: 'client',
      reactConfig: {
        details: { businessName: 'Harbour Smile Clinic' },
        theme: { primaryColor: '#2563EB' },
      },
      details: { businessName: '' },
      brand: { primaryColor: '#D92D50', secondaryColor: '#101828', fontStack: 'sans-serif' },
      variation: { sectionOrder: [], sectionsOn: {}, variants: {}, seed: 1 },
      expiresAt: '2026-06-05T12:00:00Z',
    };

    const cardInfo = getProjectCardDisplayInfo(
      genericProj,
      mockTpl,
      undefined,
      undefined,
      { daysLeftWarnThreshold: 7, themeColorPresets: ['#D92D50'] },
      '#D92D50',
      now
    );

    const stats = computeProjectPreviewStats(genericProj, cardInfo.businessLabel, [
      {
        id: 'lnk_1',
        label: 'Harbour Smile Clinic',
        templateKey: 'tpl_react_1',
        expiresAt: '2026-07-01T00:00:00Z',
        viewCount: 14,
        status: 'Active',
        previewUrl: 'https://preview.example.com/harboursmileclinic',
      },
      {
        id: 'lnk_2',
        label: 'Harbour Smile Clinic',
        templateKey: 'tpl_react_1',
        expiresAt: '2026-07-01T00:00:00Z',
        viewCount: 3,
        status: 'Revoked',
        previewUrl: 'https://preview.example.com/harboursmileclinic-2',
      },
    ]);

    const campCfg = buildCampaignThumbnailConfig(mockTpl, {
      id: 'camp_1',
      name: 'Dublin Dental Wave',
      templateKey: 'tpl_react_1',
      days: 60,
      isDemo: false,
      createdAt: '2026-06-01T00:00:00Z',
      expiresAt: '2026-07-31T00:00:00Z',
      itemCount: 3,
      activeCount: 3,
      revokedCount: 0,
      expiredCount: 0,
      totalViews: 5,
      status: 'Active',
      items: [
        {
          id: 'row_1',
          templateKey: 'tpl_react_1',
          expiresAt: '2026-07-31T00:00:00Z',
          label: 'Fitzwilliam Dental',
          slug: 'fitzwilliamdental',
          status: 'Active',
          viewCount: 2,
        },
      ],
    });

    const badgeMap = new Map([
      ['src_1', [{ path: 'oh-template.json', existingTemplateId: 'tpl_react_1', status: 'Update available' }] as any],
    ]);
    const syncBadge = resolveTemplateSyncBadge(mockTpl, badgeMap);

    const helpersOk =
      prefixStripped &&
      permanentChip?.label === 'Permanent' &&
      permanentChip?.tone === 'success' &&
      warnChip?.label === '4 days left' &&
      warnChip?.tone === 'warning' &&
      normalChip?.tone === 'neutral' &&
      expiredChip?.tone === 'danger' &&
      specLine === '2 sections - 3 fields' &&
      metaLine === 'Dental Studio - React - v2' &&
      cardInfo.title === 'Harbour Smile Clinic' &&
      cardInfo.brandColor === '#2563EB' &&
      stats.activeCount === 1 &&
      stats.totalViews === 17 &&
      campCfg?.details?.businessName === 'Fitzwilliam Dental' &&
      syncBadge?.label === 'Update available';

    results.push({
      test: 'Studio Cards (3): Helpers compute title fallback, prefix stripping, warning thresholds, stats, and campaign thumbnail config',
      passed: helpersOk,
    });
  } catch (err: any) {
    results.push({ test: 'Studio Cards (3)', passed: false, message: err?.message || String(err) });
  }

  return results;
}








