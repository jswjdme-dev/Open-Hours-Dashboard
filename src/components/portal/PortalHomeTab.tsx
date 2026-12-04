import React from 'react';
import {
  BarChart3,
  Calendar,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  FileCheck2,
  Mail,
  Monitor,
  Share2,
  Sparkles,
  Users,
  Video,
} from 'lucide-react';
import { ClientPortalViewModel, Request } from '../../types/index.ts';
import { extractClientFirstName } from '../../config/portalWelcomeFlow.ts';
import {
  PortalTabId,
  formatPortalHeaderDate,
  getInitials,
  getPlainStageName,
  getTimeBasedGreeting,
} from '../../config/portalShell.ts';
import { ReferralSavingsButton } from '../referral/ReferralSavingsButton.tsx';
import {
  CountUpNumber,
  EmptyState,
  PortalCard,
  ProgressRing,
  SectionHeader,
  StatTile,
  StatusChip,
  StatusTone,
} from './ui/index.ts';

export interface PortalHomeTabProps {
  data: ClientPortalViewModel;
  welcomeDismissedLocal: boolean;
  onDismissWelcomeMoment: () => void;
  checklistExpanded: boolean;
  onToggleChecklistExpanded: (expanded: boolean) => void;
  onSelectTab: (tab: PortalTabId) => void;
  onSelectRequest: (request: Request) => void;
  isProgressVisible: boolean;
  isActionsVisible: boolean;
  isReportsVisible: boolean;
  copiedReferralLink: boolean;
  onCopyReferralLink: (url: string) => void;
  onOpenExplainer: () => void;
  referralBtnRef: React.RefObject<HTMLButtonElement | null>;
}

interface TimelineUpdateItem {
  id: string;
  title: string;
  meta: string;
  tone: StatusTone;
  targetTab?: PortalTabId;
}

function formatTimelineDate(
  raw?: string | null,
  fallback = '',
  includeTime = false
): string {
  if (!raw) return fallback;
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime()) && /^\d{4}-\d{2}-\d{2}/.test(raw)) {
    const datePart = parsed.toLocaleDateString('en-IE', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
    if (includeTime && raw.includes('T')) {
      const timePart = parsed.toLocaleTimeString('en-IE', {
        hour: '2-digit',
        minute: '2-digit',
      });
      return `${datePart} at ${timePart}`;
    }
    return datePart;
  }
  return raw;
}

function buildRecentUpdates(data: ClientPortalViewModel): TimelineUpdateItem[] {
  const updates: TimelineUpdateItem[] = [];

  if (data.customWebsitePreview?.currentVersion) {
    const v = data.customWebsitePreview.currentVersion;
    updates.push({
      id: `custom-ver-${v.id}`,
      title: `Website preview v${v.versionNumber} (${v.status.toLowerCase()})`,
      meta: formatTimelineDate(v.decidedAt || v.sharedAt, 'Website build'),
      tone: v.status === 'Approved' ? 'success' : v.status === 'Changes requested' ? 'warning' : 'info',
      targetTab: 'progress',
    });
  } else if (data.websiteDemo) {
    const d = data.websiteDemo;
    updates.push({
      id: `demo-${d.id}`,
      title: `Website concept v${d.version} (${d.status.toLowerCase()})`,
      meta: formatTimelineDate(d.decidedAt || d.sharedAt, 'Design preview'),
      tone: d.status === 'Approved' ? 'success' : d.status === 'Changes requested' ? 'warning' : 'info',
      targetTab: 'progress',
    });
  }

  if (data.latestPublishedReport) {
    updates.push({
      id: `report-${data.latestPublishedReport.id}`,
      title: `${data.latestPublishedReport.monthLabel} report published`,
      meta: formatTimelineDate(data.latestPublishedReport.publishedAt, 'Monthly performance'),
      tone: 'success',
      targetTab: 'reports',
    });
  }

  if (data.weeklySnapshots && data.weeklySnapshots.length > 0) {
    const latestSnap = data.weeklySnapshots[0];
    updates.push({
      id: `snap-${latestSnap.id}`,
      title: `${latestSnap.weekLabel} snapshot shared`,
      meta: formatTimelineDate(latestSnap.publishedAt, 'Weekly metrics'),
      tone: 'info',
      targetTab: 'reports',
    });
  }

  if (data.visibleStages && data.visibleStages.length > 0) {
    const activeOrDone = [...data.visibleStages]
      .filter((s) => s.isInProgress || s.isDone)
      .sort((a, b) => b.order - a.order)
      .slice(0, 2);

    for (const st of activeOrDone) {
      updates.push({
        id: `stage-${st.id}`,
        title: `${getPlainStageName(st.key)} — ${st.isDone ? 'completed' : 'in progress'}`,
        meta: st.dueDate ? `Target: ${st.dueDate}` : 'Delivery stage',
        tone: st.isDone ? 'success' : 'info',
        targetTab: 'progress',
      });
    }
  }

  if (data.meetings && data.meetings.length > 0) {
    const m = data.meetings[0];
    updates.push({
      id: `meeting-${m.id}`,
      title: m.title,
      meta: formatTimelineDate(m.startsAt, m.startsAt, true),
      tone: 'neutral',
      targetTab: 'files_support',
    });
  }

  if (data.requests && data.requests.length > 0 && updates.length < 4) {
    const req = data.requests[0];
    updates.push({
      id: `req-${req.id}`,
      title: req.title,
      meta: `Action item · ${req.status}`,
      tone: req.status === 'Pending' || req.status === 'Needs Changes' ? 'warning' : 'neutral',
      targetTab: 'actions',
    });
  }

  return updates.slice(0, 5);
}

export const PortalHomeTab: React.FC<PortalHomeTabProps> = ({
  data,
  welcomeDismissedLocal,
  onDismissWelcomeMoment,
  checklistExpanded,
  onToggleChecklistExpanded,
  onSelectTab,
  onSelectRequest,
  isProgressVisible,
  isActionsVisible,
  isReportsVisible,
  copiedReferralLink,
  onCopyReferralLink,
  onOpenExplainer,
  referralBtnRef,
}) => {
  const {
    client,
    rightNow,
    progressTracker,
    onboardingChecklist,
    attentionItems,
    latestPublishedReport,
    meetings,
    requests,
    assignedTeam,
  } = data;

  const firstName = extractClientFirstName(client.ownerName, client.businessName);
  const greeting = getTimeBasedGreeting();
  const formattedDate = formatPortalHeaderDate();

  // Compute progress percentage purely from real milestone/checklist view-model data
  const milestones = progressTracker?.milestones || [];
  const milestonePercent =
    milestones.length > 0
      ? Math.round(
          (milestones.reduce(
            (sum, m) => sum + (m.status === 'done' ? 1 : m.status === 'in_progress' ? 0.5 : 0),
            0
          ) /
            milestones.length) *
            100
        )
      : onboardingChecklist && onboardingChecklist.totalCount > 0
      ? Math.round((onboardingChecklist.doneCount / onboardingChecklist.totalCount) * 100)
      : 0;

  const hasHeroRoadmapData =
    milestones.length > 0 || Boolean(rightNow?.currentStageName) || Boolean(rightNow?.nextStep);

  const nextMilestoneText =
    rightNow?.nextStep ||
    onboardingChecklist?.primaryNextAction?.label ||
    '';

  const expectedLaunch = rightNow?.expectedLaunchDate || progressTracker?.expectedLaunchDate || '';
  const waitingOnClient = (rightNow?.ballInCourt || progressTracker?.ballInCourt) === 'Client';

  const recentUpdates = buildRecentUpdates(data);
  const teamMembers = assignedTeam || [];
  const showWelcomeNotice = !client.welcomeMomentDismissed && !welcomeDismissedLocal;

  const handleActionLink = (targetTab?: string, targetRequestId?: string) => {
    if (targetTab === 'actions') {
      if (targetRequestId) {
        const req = requests.find((r) => r.id === targetRequestId);
        if (req) onSelectRequest(req);
      }
      onSelectTab('actions');
    } else if (targetTab === 'progress' && isProgressVisible) {
      onSelectTab('progress');
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. GREETING HEADER WITH SUBTLE ANIMATED AURORA GRADIENT */}
      <PortalCard padding="spacious" staggerIndex={0} className="relative overflow-hidden">
        <div
          className="oh-portal-hero-aurora absolute inset-0"
          aria-hidden="true"
        />

        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div
              className="font-medium text-[var(--text-secondary)]"
              style={{ fontSize: 'var(--oh-type-caption)' }}
            >
              {formattedDate}
            </div>
            <h1
              className="font-semibold tracking-tight text-[var(--text-primary)]"
              style={{ fontSize: 'var(--oh-type-display)', lineHeight: 1.15 }}
            >
              {greeting}, {firstName}
            </h1>
            <p
              className="text-[var(--text-secondary)]"
              style={{ fontSize: 'var(--oh-type-body)' }}
            >
              {client.businessName}
              {client.city ? ` · ${client.city}` : ''}
              {client.country ? `, ${client.country}` : ''}
            </p>
          </div>

          {data.bookingLink && (
            <div className="shrink-0">
              <a
                href={data.bookingLink}
                target="_blank"
                rel="noopener noreferrer"
                className="console-btn-secondary min-h-[40px]"
              >
                <Calendar size={15} className="text-[var(--accent)]" aria-hidden="true" />
                <span>Book a meeting</span>
                <ExternalLink size={13} className="text-[var(--text-muted)]" aria-hidden="true" />
              </a>
            </div>
          )}
        </div>

        {/* Calm dismissible first-visit notice */}
        {showWelcomeNotice && (
          <div
            className="relative z-10 mt-5 pt-5 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            style={{ borderColor: 'var(--oh-portal-card-border)' }}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <Sparkles
                size={16}
                className="text-[var(--accent)] shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <p
                className="text-[var(--text-secondary)]"
                style={{ fontSize: 'var(--oh-type-body)', lineHeight: 1.5 }}
              >
                <strong className="font-semibold text-[var(--text-primary)]">
                  Welcome to your client portal.
                </strong>{' '}
                Track your project milestones, reply to requests, and view your reports in one place.
              </p>
            </div>
            <button
              type="button"
              onClick={onDismissWelcomeMoment}
              className="console-btn-secondary shrink-0 self-start sm:self-center"
            >
              Got it
            </button>
          </div>
        )}
      </PortalCard>

      {/* 2. HERO STATUS CARD (ProgressRing + Plain Stage + Waiting Chip + Segmented Milestones + Checklist) */}
      <PortalCard padding="spacious" staggerIndex={1} ariaLabel="Project status summary">
        {hasHeroRoadmapData ? (
          <div className="space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="flex items-start sm:items-center gap-5 min-w-0">
                <ProgressRing
                  percent={milestonePercent}
                  label="Overall project milestone progress"
                  subLabel="complete"
                />

                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusChip
                      label={waitingOnClient ? 'Waiting on you' : 'Waiting on us'}
                      tone={waitingOnClient ? 'warning' : 'success'}
                    />
                    {expectedLaunch && (
                      <span
                        className="text-[var(--text-secondary)] tabular-nums"
                        style={{ fontSize: 'var(--oh-type-caption)' }}
                      >
                        Expected launch:{' '}
                        <strong className="font-semibold text-[var(--text-primary)]">
                          {expectedLaunch}
                        </strong>
                      </span>
                    )}
                  </div>

                  <h2
                    className="font-semibold tracking-tight text-[var(--text-primary)]"
                    style={{ fontSize: 'var(--oh-type-title)', lineHeight: 1.3 }}
                  >
                    {getPlainStageName(rightNow?.currentStageName)}
                  </h2>

                  {nextMilestoneText && (
                    <p
                      className="text-[var(--text-secondary)]"
                      style={{ fontSize: 'var(--oh-type-body)', lineHeight: 1.5 }}
                    >
                      <span className="font-medium text-[var(--text-primary)]">Next milestone:</span>{' '}
                      {nextMilestoneText}
                    </p>
                  )}
                </div>
              </div>

              {isProgressVisible && (
                <button
                  type="button"
                  onClick={() => onSelectTab('progress')}
                  className="console-btn-secondary shrink-0 self-start md:self-center"
                >
                  <span>View progress</span>
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              )}
            </div>

            {/* Segmented Milestone Bar */}
            {milestones.length > 0 && (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {milestones.map((m, idx) => {
                    const isDone = m.status === 'done';
                    const isActive = m.status === 'in_progress';
                    return (
                      <div
                        key={m.id}
                        className="p-3.5 border transition-colors"
                        style={{
                          borderRadius: 'var(--oh-portal-card-radius-inner)',
                          backgroundColor: isActive
                            ? 'color-mix(in srgb, var(--accent) 5%, var(--oh-portal-card-bg))'
                            : 'var(--oh-portal-card-subtle-bg)',
                          borderColor: isActive
                            ? 'color-mix(in srgb, var(--accent) 35%, transparent)'
                            : 'var(--oh-portal-card-border)',
                        }}
                      >
                        <div className="flex items-center justify-between gap-2 mb-2">
                          <span
                            className="font-mono font-semibold text-[var(--text-muted)] tabular-nums"
                            style={{ fontSize: 'var(--oh-type-caption)' }}
                          >
                            0{idx + 1}
                          </span>
                          {isDone ? (
                            <CheckCircle2
                              size={15}
                              className="text-[var(--status-success)] shrink-0"
                              aria-hidden="true"
                            />
                          ) : isActive ? (
                            <Clock
                              size={15}
                              className="text-[var(--accent)] shrink-0"
                              aria-hidden="true"
                            />
                          ) : (
                            <span
                              className="w-2 h-2 rounded-full"
                              style={{ backgroundColor: 'var(--color-border-input)' }}
                              aria-hidden="true"
                            />
                          )}
                        </div>
                        <div
                          className={`font-medium leading-snug line-clamp-2 ${
                            isDone || isActive
                              ? 'text-[var(--text-primary)]'
                              : 'text-[var(--text-muted)]'
                          }`}
                          style={{ fontSize: 'var(--oh-type-caption)' }}
                        >
                          {m.label}
                        </div>
                        <div
                          className="mt-1.5 font-medium"
                          style={{
                            fontSize: '11px',
                            color: isDone
                              ? 'var(--status-success)'
                              : isActive
                              ? 'var(--accent)'
                              : 'var(--text-muted)',
                          }}
                        >
                          {isDone ? 'Completed' : isActive ? 'In progress' : 'Upcoming'}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Onboarding Checklist Section */}
            {onboardingChecklist && onboardingChecklist.totalCount > 0 && (
              <div
                className="pt-5 border-t space-y-4"
                style={{ borderColor: 'var(--oh-portal-card-border)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="font-semibold text-[var(--text-primary)]"
                      style={{ fontSize: 'var(--oh-type-body)' }}
                    >
                      Getting ready for launch
                    </span>
                    <StatusChip
                      label={`${onboardingChecklist.doneCount} of ${onboardingChecklist.totalCount} done`}
                      tone={onboardingChecklist.isAllDone ? 'success' : 'neutral'}
                    />
                  </div>

                  {onboardingChecklist.isAllDone && (
                    <button
                      type="button"
                      onClick={() => onToggleChecklistExpanded(!checklistExpanded)}
                      className="font-medium text-[var(--accent)] hover:underline cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] rounded"
                      style={{ fontSize: 'var(--oh-type-caption)' }}
                    >
                      {checklistExpanded ? 'Hide steps' : 'Show steps'}
                    </button>
                  )}
                </div>

                {(!onboardingChecklist.isAllDone || checklistExpanded) && (
                  <div className="space-y-3">
                    {onboardingChecklist.primaryNextAction && (
                      <div
                        className="p-3.5 border flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        style={{
                          borderRadius: 'var(--oh-portal-card-radius-inner)',
                          backgroundColor: 'var(--oh-portal-card-subtle-bg)',
                          borderColor: 'var(--oh-portal-card-border)',
                        }}
                      >
                        <div className="min-w-0">
                          <span
                            className="font-semibold text-[var(--accent)] mr-1.5"
                            style={{ fontSize: 'var(--oh-type-caption)' }}
                          >
                            Recommended next step:
                          </span>
                          <span
                            className="font-medium text-[var(--text-primary)]"
                            style={{ fontSize: 'var(--oh-type-body)' }}
                          >
                            {onboardingChecklist.primaryNextAction.label}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            handleActionLink(
                              onboardingChecklist.primaryNextAction?.targetTab,
                              onboardingChecklist.primaryNextAction?.targetRequestId
                            )
                          }
                          className="console-btn-primary shrink-0 self-start sm:self-center"
                        >
                          <span>Complete step</span>
                          <ChevronRight size={14} aria-hidden="true" />
                        </button>
                      </div>
                    )}

                    <div>
                      {onboardingChecklist.items.map((item, idx) => (
                        <div
                          key={item.id}
                          className={`py-3 flex items-center justify-between gap-4 ${
                            idx > 0 ? 'border-t' : ''
                          }`}
                          style={
                            idx > 0
                              ? { borderColor: 'var(--oh-portal-card-border)' }
                              : undefined
                          }
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {item.isDone ? (
                              <span
                                className="w-5 h-5 rounded-full flex items-center justify-center shrink-0 text-white"
                                style={{ backgroundColor: 'var(--status-success)' }}
                                aria-hidden="true"
                              >
                                <Check size={12} />
                              </span>
                            ) : (
                              <span
                                className="w-5 h-5 rounded-full border flex items-center justify-center shrink-0 font-mono text-[11px] font-medium text-[var(--text-muted)] tabular-nums"
                                style={{ borderColor: 'var(--oh-portal-card-border)' }}
                              >
                                {idx + 1}
                              </span>
                            )}
                            <div className="min-w-0">
                              <div
                                className={`font-medium truncate ${
                                  item.isDone
                                    ? 'line-through text-[var(--text-muted)]'
                                    : 'text-[var(--text-primary)]'
                                }`}
                                style={{ fontSize: 'var(--oh-type-body)' }}
                              >
                                {item.label}
                              </div>
                              {item.isWelcomeOffer && item.offerText && (
                                <div
                                  className="text-[var(--text-secondary)]"
                                  style={{ fontSize: 'var(--oh-type-caption)' }}
                                >
                                  {item.offerText}
                                </div>
                              )}
                            </div>
                          </div>

                          {item.isDone ? (
                            <StatusChip label="Done" tone="success" />
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleActionLink(item.targetTab, item.targetRequestId)}
                              className="font-medium text-[var(--accent)] hover:underline inline-flex items-center gap-1 shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] rounded"
                              style={{ fontSize: 'var(--oh-type-caption)' }}
                            >
                              <span>Open</span>
                              <ChevronRight size={13} aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <EmptyState
            icon={<Monitor size={18} />}
            title="Project roadmap preparing"
            description="Your project milestones and expected launch schedule will appear here once kickoff begins."
          />
        )}
      </PortalCard>

      {/* 3. BENTO ROW 1: WHAT NEEDS YOUR ATTENTION + YOUR TEAM */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* What needs your attention */}
        <PortalCard
          padding="default"
          staggerIndex={2}
          className="lg:col-span-7 space-y-4"
        >
          <SectionHeader
            title="What needs your attention"
            subtitle="Open items waiting for your reply or files."
            badge={
              <StatusChip
                label={attentionItems.length === 0 ? 'All caught up' : 'open'}
                tone={attentionItems.length > 0 ? 'warning' : 'success'}
                icon={
                  attentionItems.length > 0 ? (
                    <span className="font-semibold tabular-nums">
                      <CountUpNumber value={attentionItems.length} />
                    </span>
                  ) : undefined
                }
              />
            }
            action={
              isActionsVisible ? (
                <button
                  type="button"
                  onClick={() => onSelectTab('actions')}
                  className="font-medium text-[var(--accent)] hover:underline inline-flex items-center gap-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] rounded"
                  style={{ fontSize: 'var(--oh-type-caption)' }}
                >
                  <span>View all</span>
                  <ChevronRight size={13} aria-hidden="true" />
                </button>
              ) : undefined
            }
          />

          {attentionItems.length === 0 ? (
            <EmptyState
              compact
              icon={<CheckCircle2 size={18} />}
              title="All clear — nothing needs your attention right now."
              description="Whenever we need a document, decision, or review from you, it will appear right here."
            />
          ) : (
            <div className="space-y-2.5">
              {attentionItems.slice(0, 3).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelectRequest(item);
                    onSelectTab('actions');
                  }}
                  className="w-full text-left p-4 border flex items-center justify-between gap-4 transition-colors cursor-pointer group hover:bg-[var(--oh-portal-card-subtle-bg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                  style={{
                    borderColor: 'var(--oh-portal-card-border)',
                    borderRadius: 'var(--oh-portal-card-radius-inner)',
                  }}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusChip label={item.type} tone="neutral" />
                      <span
                        className="text-[var(--text-muted)] tabular-nums"
                        style={{ fontSize: 'var(--oh-type-caption)' }}
                      >
                        Due {item.deadline}
                      </span>
                    </div>
                    <div
                      className="font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent)] transition-colors truncate"
                      style={{ fontSize: 'var(--oh-type-body)' }}
                    >
                      {item.title}
                    </div>
                    <p
                      className="text-[var(--text-secondary)] line-clamp-1"
                      style={{ fontSize: 'var(--oh-type-caption)' }}
                    >
                      {item.description}
                    </p>
                  </div>

                  <span
                    className="shrink-0 inline-flex items-center gap-1 font-medium text-[var(--accent)]"
                    style={{ fontSize: 'var(--oh-type-caption)' }}
                  >
                    <span className="hidden sm:inline">Respond</span>
                    <ChevronRight size={15} aria-hidden="true" />
                  </span>
                </button>
              ))}
            </div>
          )}
        </PortalCard>

        {/* Your team */}
        <PortalCard padding="default" staggerIndex={3} className="lg:col-span-5 space-y-4">
          <SectionHeader
            title="Your team"
            subtitle="People looking after your account."
          />

          {teamMembers.length === 0 ? (
            <EmptyState
              compact
              icon={<Users size={18} />}
              title="Team details coming soon"
              description="Your assigned account contacts will appear here once your workspace is set up."
            />
          ) : (
            <div className="space-y-3">
              {teamMembers.map((member, index) => (
                <div
                  key={`${member.firstName}-${member.roleLabel}-${index}`}
                  className="p-3.5 border flex items-center justify-between gap-3"
                  style={{
                    backgroundColor: 'var(--oh-portal-card-subtle-bg)',
                    borderColor: 'var(--oh-portal-card-border)',
                    borderRadius: 'var(--oh-portal-card-radius-inner)',
                  }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-10 h-10 rounded-full flex items-center justify-center font-semibold shrink-0"
                      style={{
                        backgroundColor: 'var(--oh-portal-avatar-bg)',
                        color: 'var(--oh-portal-avatar-text)',
                        fontSize: 'var(--oh-type-caption)',
                      }}
                      aria-hidden="true"
                    >
                      {getInitials(member.firstName)}
                    </div>
                    <div className="min-w-0">
                      <div
                        className="font-semibold text-[var(--text-primary)] truncate"
                        style={{ fontSize: 'var(--oh-type-body)' }}
                      >
                        {member.firstName}
                      </div>
                      <div
                        className="text-[var(--text-secondary)] truncate"
                        style={{ fontSize: 'var(--oh-type-caption)' }}
                      >
                        {member.roleLabel}
                      </div>
                    </div>
                  </div>
                  {member.isLead && <StatusChip label="Lead" tone="info" />}
                </div>
              ))}
            </div>
          )}
        </PortalCard>
      </div>

      {/* 4. BENTO ROW 2: LATEST REPORT + RECENT UPDATES TIMELINE */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Latest Report */}
        <PortalCard padding="default" staggerIndex={4} className="lg:col-span-7 space-y-4">
          <SectionHeader
            title={latestPublishedReport ? latestPublishedReport.monthLabel : 'Latest report'}
            subtitle="Verified monthly performance metrics."
            action={
              isReportsVisible ? (
                <button
                  type="button"
                  onClick={() => onSelectTab('reports')}
                  className="font-medium text-[var(--accent)] hover:underline inline-flex items-center gap-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] rounded"
                  style={{ fontSize: 'var(--oh-type-caption)' }}
                >
                  <span>View full report</span>
                  <ChevronRight size={13} aria-hidden="true" />
                </button>
              ) : undefined
            }
          />

          {latestPublishedReport ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <StatTile
                label="Website Visitors"
                value={latestPublishedReport.visitors.value.toLocaleString()}
                meta={`Source: ${latestPublishedReport.visitors.source}`}
              />
              <StatTile
                label="Enquiries Received"
                value={latestPublishedReport.enquiries.value.toLocaleString()}
                meta={`Source: ${latestPublishedReport.enquiries.source}`}
              />
              <StatTile
                label="Profile Views"
                value={latestPublishedReport.profileViews.value.toLocaleString()}
                meta={`Source: ${latestPublishedReport.profileViews.source}`}
              />
            </div>
          ) : (
            <EmptyState
              compact
              icon={<BarChart3 size={18} />}
              title="No performance report published yet"
              description={
                client.nextReportDue
                  ? `Your first performance report arrives on ${client.nextReportDue}.`
                  : 'Monthly visitor and enquiry figures will appear here once published.'
              }
            />
          )}
        </PortalCard>

        {/* Recent Updates Timeline */}
        <PortalCard padding="default" staggerIndex={5} className="lg:col-span-5 space-y-4">
          <SectionHeader
            title="Recent updates"
            subtitle="Milestones, previews, and shared summaries."
          />

          {recentUpdates.length === 0 ? (
            <EmptyState
              compact
              icon={<Clock size={18} />}
              title="No recent updates yet"
              description="Progress milestones, website previews, and reports will show here as they happen."
            />
          ) : (
            <ol className="relative pl-5 space-y-4">
              {/* Soft vertical connector line */}
              <div
                aria-hidden="true"
                className="absolute left-[7px] top-2 bottom-2 w-px"
                style={{ backgroundColor: 'var(--oh-portal-timeline-line)' }}
              />

              {recentUpdates.map((upd) => (
                <li key={upd.id} className="relative flex items-start justify-between gap-3">
                  <span
                    aria-hidden="true"
                    className="absolute -left-5 top-1 w-3.5 h-3.5 rounded-full border-2"
                    style={{
                      backgroundColor: 'var(--oh-portal-card-bg)',
                      borderColor:
                        upd.tone === 'success'
                          ? 'var(--status-success)'
                          : upd.tone === 'warning'
                          ? 'var(--status-warning)'
                          : upd.tone === 'info'
                          ? 'var(--accent)'
                          : 'var(--text-muted)',
                    }}
                  />
                  <div className="min-w-0">
                    <div
                      className="font-medium text-[var(--text-primary)] leading-snug"
                      style={{ fontSize: 'var(--oh-type-body)' }}
                    >
                      {upd.title}
                    </div>
                    <div
                      className="text-[var(--text-muted)] mt-0.5 tabular-nums"
                      style={{ fontSize: 'var(--oh-type-caption)' }}
                    >
                      {upd.meta}
                    </div>
                  </div>
                  {upd.targetTab && (
                    <button
                      type="button"
                      onClick={() => onSelectTab(upd.targetTab!)}
                      className="shrink-0 font-medium text-[var(--accent)] hover:underline cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] rounded"
                      style={{ fontSize: 'var(--oh-type-caption)' }}
                    >
                      Open
                    </button>
                  )}
                </li>
              ))}
            </ol>
          )}
        </PortalCard>
      </div>

      {/* 5. UPCOMING MEETING / SCHEDULING CARD */}
      <PortalCard padding="default" staggerIndex={6} className="space-y-4">
        <SectionHeader
          title="Meetings & scheduling"
          subtitle="Upcoming review calls and direct scheduling."
          action={
            data.bookingLink ? (
              <a
                href={data.bookingLink}
                target="_blank"
                rel="noopener noreferrer"
                className="console-btn-secondary"
              >
                <Calendar size={14} className="text-[var(--accent)]" aria-hidden="true" />
                <span>Book a meeting</span>
                <ExternalLink size={12} className="text-[var(--text-muted)]" aria-hidden="true" />
              </a>
            ) : undefined
          }
        />

        {meetings.length > 0 ? (
          <div
            className="p-4 border flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            style={{
              backgroundColor: 'var(--oh-portal-card-subtle-bg)',
              borderColor: 'var(--oh-portal-card-border)',
              borderRadius: 'var(--oh-portal-card-radius-inner)',
            }}
          >
            <div className="flex items-start sm:items-center gap-3.5 min-w-0">
              <div
                className="w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 text-[var(--accent)]"
                style={{
                  backgroundColor: 'var(--oh-portal-card-bg)',
                  borderColor: 'var(--oh-portal-card-border)',
                }}
                aria-hidden="true"
              >
                <Video size={18} />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <StatusChip label={meetings[0].type} tone="info" />
                  <span
                    className="text-[var(--text-muted)] tabular-nums"
                    style={{ fontSize: 'var(--oh-type-caption)' }}
                  >
                    {meetings[0].durationMin} min
                  </span>
                </div>
                <div
                  className="font-semibold text-[var(--text-primary)] mt-1 truncate"
                  style={{ fontSize: 'var(--oh-type-body)' }}
                >
                  {meetings[0].title}
                </div>
                <div
                  className="text-[var(--text-secondary)] tabular-nums"
                  style={{ fontSize: 'var(--oh-type-caption)' }}
                >
                  {formatTimelineDate(meetings[0].startsAt, meetings[0].startsAt, true)}
                </div>
              </div>
            </div>

            {meetings[0].link && (
              <a
                href={meetings[0].link}
                target="_blank"
                rel="noopener noreferrer"
                className="console-btn-secondary shrink-0 self-start sm:self-center"
              >
                <span>Join call</span>
                <ExternalLink size={13} aria-hidden="true" />
              </a>
            )}
          </div>
        ) : (
          <EmptyState
            compact
            icon={<Calendar size={18} />}
            title="No upcoming meetings scheduled"
            description={
              data.bookingLink
                ? 'Use "Book a meeting" above whenever you would like to schedule a call.'
                : 'Your scheduled review sessions and call links will appear here.'
            }
          />
        )}
      </PortalCard>

      {/* 6. REFERRAL PROGRAMME CARD (keeps ReferralSavingsButton with animated conic-gradient glow) */}
      {data.referral?.enabled && (
        <PortalCard padding="spacious" staggerIndex={7} className="space-y-5">
          {data.referral.receivedFreeMonthsText && (
            <div
              className="p-3.5 border flex items-center gap-2.5 font-medium"
              style={{
                borderRadius: 'var(--oh-portal-card-radius-inner)',
                backgroundColor: 'var(--status-success-bg)',
                borderColor: 'var(--status-success-border)',
                color: 'var(--status-success)',
                fontSize: 'var(--oh-type-caption)',
              }}
            >
              <CheckCircle2 size={16} className="shrink-0" aria-hidden="true" />
              <span>{data.referral.receivedFreeMonthsText}</span>
            </div>
          )}

          <div
            className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b"
            style={{ borderColor: 'var(--oh-portal-card-border)' }}
          >
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <StatusChip label="Referral Programme" tone="info" />
                <span
                  className="font-mono text-[var(--text-secondary)] tabular-nums"
                  style={{ fontSize: 'var(--oh-type-caption)' }}
                >
                  Code:{' '}
                  <strong className="font-semibold text-[var(--text-primary)]">
                    {data.referral.referralCode}
                  </strong>
                </span>
              </div>
              <h2
                className="font-semibold tracking-tight text-[var(--text-primary)]"
                style={{ fontSize: 'var(--oh-type-title)' }}
              >
                Share with a friend
              </h2>
              <p
                className="text-[var(--text-secondary)]"
                style={{ fontSize: 'var(--oh-type-body)' }}
              >
                {data.referral.summaryText ||
                  'Invite a friend. When they join, you both get a free month.'}
              </p>
            </div>

            {data.referral.savingsPriceFormatted && (
              <div className="shrink-0 self-start md:self-center">
                <ReferralSavingsButton
                  savingsPriceFormatted={data.referral.savingsPriceFormatted}
                  onClick={onOpenExplainer}
                  buttonRef={referralBtnRef}
                />
              </div>
            )}
          </div>

          {/* Share Link + Direct Share */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
            <div className="lg:col-span-7 space-y-1.5">
              <label
                htmlFor="portal-referral-share-url"
                className="block font-medium text-[var(--text-primary)]"
                style={{ fontSize: 'var(--oh-type-caption)' }}
              >
                Your personal referral link
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="portal-referral-share-url"
                  type="text"
                  readOnly
                  value={data.referral.shareUrl}
                  className="console-input flex-1 min-w-0 font-mono text-xs select-all"
                />
                <button
                  type="button"
                  onClick={() => onCopyReferralLink(data.referral?.shareUrl || '')}
                  className="console-btn-secondary shrink-0 min-h-[40px]"
                >
                  {copiedReferralLink ? (
                    <Check size={14} className="text-[var(--status-success)]" aria-hidden="true" />
                  ) : (
                    <Copy size={14} aria-hidden="true" />
                  )}
                  <span>{copiedReferralLink ? 'Copied' : 'Copy link'}</span>
                </button>
              </div>
            </div>

            <div className="lg:col-span-5 flex flex-wrap items-center gap-2.5">
              <a
                href={`https://wa.me/?text=${encodeURIComponent(data.referral.shareText)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="console-btn-secondary min-h-[40px]"
              >
                <Share2 size={14} className="text-[var(--status-success)]" aria-hidden="true" />
                <span>WhatsApp</span>
              </a>
              <a
                href={`mailto:?subject=${encodeURIComponent(
                  'Recommendation: Digital systems with Open Hours'
                )}&body=${encodeURIComponent(data.referral.shareText)}`}
                className="console-btn-secondary min-h-[40px]"
              >
                <Mail size={14} className="text-[var(--text-secondary)]" aria-hidden="true" />
                <span>Email</span>
              </a>
            </div>
          </div>

          {/* Referral Counts */}
          <div
            className="pt-4 border-t space-y-3"
            style={{ borderColor: 'var(--oh-portal-card-border)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className="font-semibold text-[var(--text-primary)]"
                style={{ fontSize: 'var(--oh-type-body)' }}
              >
                Your referral activity
              </span>
              {data.referral.nextReward && (
                <span
                  className="text-[var(--text-secondary)] tabular-nums"
                  style={{ fontSize: 'var(--oh-type-caption)' }}
                >
                  Next reward:{' '}
                  <strong className="font-semibold text-[var(--text-primary)]">
                    {data.referral.nextReward.moreNeeded} more referral
                    {data.referral.nextReward.moreNeeded === 1 ? '' : 's'} ={' '}
                    {data.referral.nextReward.rewardMonths} months
                  </strong>
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <StatTile align="center" label="Waiting" value={data.referral.counts.waiting ?? 0} />
              <StatTile align="center" label="Approved" value={data.referral.counts.approved ?? 0} />
              <StatTile
                align="center"
                label="Earned months"
                value={data.referral.counts.earnedMonths ?? 0}
              />
              <StatTile align="center" label="Used" value={data.referral.counts.usedMonths ?? 0} />
              <StatTile
                align="center"
                accentValue
                label="Remaining"
                value={data.referral.counts.remainingMonths ?? 0}
              />
            </div>

            {data.referral.referralRows && data.referral.referralRows.length > 0 && (
              <div
                className="border overflow-hidden"
                style={{
                  borderColor: 'var(--oh-portal-card-border)',
                  borderRadius: 'var(--oh-portal-card-radius-inner)',
                }}
              >
                {data.referral.referralRows.map((row, rowIdx) => (
                  <div
                    key={row.id}
                    className={`px-3.5 py-2.5 flex items-center justify-between gap-3 ${
                      rowIdx > 0 ? 'border-t' : ''
                    }`}
                    style={{
                      backgroundColor: 'var(--oh-portal-card-subtle-bg)',
                      borderColor: 'var(--oh-portal-card-border)',
                    }}
                  >
                    <StatusChip
                      label={
                        row.status === 'Credited'
                          ? `Credited ${row.months ?? 1} month${
                              (row.months ?? 1) === 1 ? '' : 's'
                            }`
                          : row.status
                      }
                      tone={
                        row.status === 'Credited'
                          ? 'success'
                          : row.status === 'Approved'
                          ? 'info'
                          : 'warning'
                      }
                      icon={<FileCheck2 size={12} aria-hidden="true" />}
                    />
                    <span
                      className="font-mono text-[var(--text-muted)] tabular-nums"
                      style={{ fontSize: 'var(--oh-type-caption)' }}
                    >
                      {formatTimelineDate(row.date, 'Recent')}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <p
              className="text-[var(--text-muted)]"
              style={{ fontSize: 'var(--oh-type-caption)' }}
            >
              Rewards are applied after your friend becomes a paying client. The app never sends emails or messages automatically on your behalf.
            </p>
          </div>
        </PortalCard>
      )}
    </div>
  );
};
