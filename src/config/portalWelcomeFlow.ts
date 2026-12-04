import { PortalWelcomeFlowConfig } from '../types/index.ts';

export const OPEN_HOURS_LOGO_URL = 'https://i.ibb.co.com/5hYyQrmd/Screenshot-2026-12-01-234839.png';

export const PORTAL_WELCOME_STORAGE_KEY_PREFIX = 'openhours_welcome_seen_';

export const PORTAL_WELCOME_LAYOUT = {
  maxContentWidthPx: 580,
  textColumnWidthPx: 440,
  stepExitYOffsetPx: -8,
  stepExitDurationSec: 0.2,
  stepEnterYOffsetPx: 12,
  stepEnterDurationSec: 0.35,
  stepOneTextDurationSec: 0.45,
  stepOneTextStaggerSec: 0.1,
  stepOneCardStaggerSec: 0.08,
  stepOneCardInitialScale: 0.85,
  glowBreathDurationSec: 4,
  stepTwoMaxStaggerDelaySec: 0.45,
  stepTwoIdleSwapMs: 2400,
  stepThreeMarqueeDurationSec: 40,
  badgeDropYOffsetPx: -44,
  badgeSwayDurationSec: 5.5,
} as const;

export const PORTAL_WELCOME_TAB_PREVIEW_ROWS = [
  {
    key: 'progress',
    title: 'Progress',
    description: 'Follow live milestones, delivery stages, and your website preview.',
  },
  {
    key: 'actions',
    title: 'Action Items',
    description: 'Respond to requests and upload brand materials in one place.',
  },
  {
    key: 'reports',
    title: 'Reports',
    description: 'Review monthly performance reports and weekly updates.',
  },
  {
    key: 'files_support',
    title: 'Files & Support',
    description: 'Access shared deliverables, scheduled calls, and support.',
  },
] as const;

export const PORTAL_WELCOME_STEP5_COPY = {
  headlineTemplate: 'Welcome aboard, {firstName}!',
  fallbackFirstName: 'there',
  badgeRoleLabel: 'Client',
  referralSublineTemplate: 'Refer a business and save up to {amount} in credit.',
  referralNote: "Credit applies after a referred business's first payment.",
  noReferralSubline: 'We are glad to have you.',
} as const;

export const DEFAULT_PORTAL_WELCOME_FLOW_CONFIG: PortalWelcomeFlowConfig = {
  enabled: true,
  steps: [
    {
      key: 'learn',
      enabled: true,
      headline: 'Open Hours learns how your business works',
      subline: 'From your enquiries, goals and feedback. No repeating yourself.',
    },
    {
      key: 'unified',
      enabled: true,
      headline: 'Everything in one place',
      subline: 'Your website, enquiries, reports and files, together.',
    },
    {
      key: 'deliver',
      enabled: true,
      headline: "Open Hours doesn't just advise. We build and deliver.",
      subline: 'Real outcomes, full projects.',
    },
    {
      key: 'ready',
      enabled: true,
      headline: 'Your portal is ready',
      subline: 'Everything we do for you, in one private place.',
    },
    {
      key: 'aboard',
      enabled: true,
      headline: 'Welcome aboard, {firstName}!',
      subline: 'Refer a business and save up to {amount} in credit.',
    },
  ],
  reassuranceText: 'Only you and your Open Hours team can see this portal.',
  privacyLabel: 'Privacy',
  supportLabel: 'Contact support',
  skipLabel: 'Skip',
  supportEmail: 'support@openhours.ie',
  continueLabel: 'Continue',
  enterPortalLabel: 'Enter your portal',
};

export function mergePortalWelcomeFlowConfig(
  incoming?: Partial<PortalWelcomeFlowConfig> | null
): PortalWelcomeFlowConfig {
  const defaultSteps = DEFAULT_PORTAL_WELCOME_FLOW_CONFIG.steps;
  const incomingSteps = Array.isArray(incoming?.steps) ? incoming!.steps : [];

  const mergedSteps = defaultSteps.map((defStep) => {
    const match = incomingSteps.find((s) => s.key === defStep.key);
    return {
      key: defStep.key,
      enabled: match?.enabled ?? defStep.enabled,
      headline: match?.headline !== undefined ? match.headline : defStep.headline,
      subline: match?.subline !== undefined ? match.subline : defStep.subline,
    };
  });

  return {
    enabled: incoming?.enabled ?? DEFAULT_PORTAL_WELCOME_FLOW_CONFIG.enabled,
    steps: mergedSteps,
    reassuranceText:
      incoming?.reassuranceText !== undefined
        ? incoming.reassuranceText
        : DEFAULT_PORTAL_WELCOME_FLOW_CONFIG.reassuranceText,
    privacyLabel: incoming?.privacyLabel || DEFAULT_PORTAL_WELCOME_FLOW_CONFIG.privacyLabel,
    supportLabel: incoming?.supportLabel || DEFAULT_PORTAL_WELCOME_FLOW_CONFIG.supportLabel,
    skipLabel: incoming?.skipLabel || DEFAULT_PORTAL_WELCOME_FLOW_CONFIG.skipLabel,
    supportEmail: incoming?.supportEmail || DEFAULT_PORTAL_WELCOME_FLOW_CONFIG.supportEmail,
    continueLabel: incoming?.continueLabel || DEFAULT_PORTAL_WELCOME_FLOW_CONFIG.continueLabel,
    enterPortalLabel: incoming?.enterPortalLabel || DEFAULT_PORTAL_WELCOME_FLOW_CONFIG.enterPortalLabel,
  };
}

export function extractClientFirstName(ownerName?: string, businessName?: string): string {
  const cleanedOwner = (ownerName || '').trim();
  if (cleanedOwner) {
    // Handle honorifics like "Dr. Sarah Jenkins" gracefully
    const tokens = cleanedOwner.split(/\s+/).filter(Boolean);
    const firstNonHonorific = tokens.find((t) => !/^(dr|mr|mrs|ms|prof)\.?$/i.test(t));
    if (firstNonHonorific) return firstNonHonorific;
    if (tokens[0]) return tokens[0];
  }
  const cleanedBiz = (businessName || '').trim();
  if (cleanedBiz) {
    return cleanedBiz.split(/\s+/)[0] || PORTAL_WELCOME_STEP5_COPY.fallbackFirstName;
  }
  return PORTAL_WELCOME_STEP5_COPY.fallbackFirstName;
}

export function formatWelcomeReferralAmount(savingsPriceFormatted?: string): string | null {
  if (!savingsPriceFormatted || typeof savingsPriceFormatted !== 'string') return null;
  const trimmed = savingsPriceFormatted.trim();
  if (!trimmed) return null;
  const amountOnly = trimmed.split(' / ')[0]?.trim();
  return amountOnly || trimmed;
}
