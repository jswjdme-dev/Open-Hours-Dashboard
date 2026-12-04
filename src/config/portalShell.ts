export type PortalTabId = 'home' | 'progress' | 'actions' | 'reports' | 'files_support';

export interface PortalNavItemConfig {
  id: PortalTabId;
  label: string;
  mobileLabel: string;
}

export const PORTAL_NAV_ITEMS: readonly PortalNavItemConfig[] = [
  { id: 'home', label: 'Home', mobileLabel: 'Home' },
  { id: 'progress', label: 'Progress', mobileLabel: 'Progress' },
  { id: 'actions', label: 'Action Items', mobileLabel: 'Actions' },
  { id: 'reports', label: 'Reports', mobileLabel: 'Reports' },
  { id: 'files_support', label: 'Files & Support', mobileLabel: 'Support' },
] as const;

export const PORTAL_SHELL_MOTION = {
  tabTransitionDurationSec: 0.25,
  tabExitDurationSec: 0.14,
  tabTransitionYOffsetPx: 8,
  cardStaggerSec: 0.05,
  cardEnterDurationSec: 0.28,
  cardHoverMs: 180,
  countUpDurationMs: 520,
  ringTransitionDurationSec: 0.55,
  scrollThresholdPx: 4,
} as const;

export const PORTAL_PROGRESS_RING_DEFAULTS = {
  sizePx: 88,
  strokeWidthPx: 7,
} as const;

export const PORTAL_STAGE_PLAIN_LABELS: Record<string, string> = {
  Kickoff: 'Kickoff & onboarding',
  'Content Collection': 'Content & asset collection',
  Branding: 'Brand materials & styling',
  Concept: 'Website concept design',
  Design: 'Design & concept creation',
  'Client Review': 'Ready for your review',
  Review: 'Ready for your review',
  Development: 'Website build & setup',
  QA: 'Quality & pre-launch checks',
  SEO: 'Search setup & optimisation',
  Security: 'Security & domain checks',
  Domain: 'Domain connection',
  Launch: 'Preparing for launch',
  '30-Day Optimisation': 'Post-launch optimisation',
  Care: 'Ongoing care & updates',
  Completed: 'Live & launched',
};

export function getPlainStageName(stageKey?: string | null): string {
  if (!stageKey) return 'Project getting started';
  return PORTAL_STAGE_PLAIN_LABELS[stageKey] || stageKey;
}

export function getTimeBasedGreeting(date: Date = new Date()): string {
  const hour = date.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function formatPortalHeaderDate(date: Date = new Date()): string {
  return date.toLocaleDateString('en-IE', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function getInitials(name?: string | null): string {
  const cleaned = (name || '').trim();
  if (!cleaned) return 'OH';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[parts.length - 1][0] || ''}`.toUpperCase();
}
