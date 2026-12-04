import {
  Client,
  Partner,
  WebsiteCampaign,
  WebsitePreviewLink,
  WebsiteProject,
  WebsiteStudioSettings,
  WebsiteTemplate,
} from '../../types/index.ts';
import {
  buildReactOutboundConfig,
  extractDefaultConfig,
  extractExplicitConfigPaths,
  normalizeToNestedConfig,
  setNestedValue,
} from '../../lib/reactTemplateManifest.ts';
import { ScannedTemplateItem } from '../../lib/githubSync.ts';

export type StudioChipTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'dark';

export interface StudioChip {
  label: string;
  tone?: StudioChipTone;
}

const GENERIC_PROJECT_TITLES = new Set(['New Website Concept', 'Website Concept']);
const MS_PER_DAY = 1000 * 60 * 60 * 24;

export function stripTemplatePrefix(name: string): string {
  return (name || '').replace(/^react\s+template:\s*/i, '').trim();
}

export function formatCardTemplateMeta(
  template: WebsiteTemplate | undefined,
  templateVersion?: number,
  fallbackType?: string
): string {
  const version = templateVersion ?? template?.version ?? 1;
  if (!template) {
    if (fallbackType === 'react') return `React - v${version}`;
    if (fallbackType === 'html') return `HTML - v${version}`;
    return `Custom - v${version}`;
  }
  const cleanName = stripTemplatePrefix(template.name) || 'Template';
  const kindLabel = template.templateType === 'react' ? 'React' : 'HTML';
  return `${cleanName} - ${kindLabel} - v${version}`;
}

export function formatTemplateCardSpecLine(template: WebsiteTemplate): string {
  if (template.templateType === 'react') {
    const manifest = template.manifest;
    const explicitGroups = template.groups?.length || manifest?.groups?.length || 0;
    let sectionsCount = explicitGroups;
    if (sectionsCount === 0 && manifest?.fields) {
      const inferred = new Set<string>();
      manifest.fields.forEach((f) => {
        const legacySection = (f as { section?: string }).section;
        const g = (f.group || legacySection || '').trim();
        if (g) inferred.add(g);
        else if (f.key.includes('.')) inferred.add(f.key.split('.')[0]);
      });
      sectionsCount = inferred.size || (manifest.fields.length > 0 ? 1 : 0);
    }
    const fieldsCount =
      (manifest?.fields?.length || 0) + (manifest?.lists?.length || 0);
    return `${sectionsCount} ${sectionsCount === 1 ? 'section' : 'sections'} - ${fieldsCount} ${
      fieldsCount === 1 ? 'field' : 'fields'
    }`;
  }

  const sectionsCount = template.sections?.length || 0;
  const htmlBytes = template.html ? template.html.length : 0;
  const kbLabel = htmlBytes > 0 ? `${(htmlBytes / 1024).toFixed(1)} KB` : '0 KB';
  if (sectionsCount > 0) {
    return `${sectionsCount} ${sectionsCount === 1 ? 'section' : 'sections'} - ${kbLabel}`;
  }
  return kbLabel;
}

export function getTemplateAccentColor(
  template: WebsiteTemplate | undefined,
  fallbackColor: string
): string {
  const fields = template?.manifest?.fields || [];
  const primaryColorField =
    fields.find((f) => f.type === 'color' && /primary|brand|accent/i.test(f.key)) ||
    fields.find((f) => f.type === 'color');
  const defaultFromConfig =
    primaryColorField && template?.manifest?.defaultConfig
      ? getNestedDotValue(template.manifest.defaultConfig, primaryColorField.key)
      : undefined;
  const candidate =
    typeof primaryColorField?.defaultValue === 'string' && primaryColorField.defaultValue.trim()
      ? primaryColorField.defaultValue.trim()
      : typeof defaultFromConfig === 'string' && defaultFromConfig.trim()
      ? defaultFromConfig.trim()
      : '';
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(candidate) ? candidate : fallbackColor;
}

function getNestedDotValue(obj: any, path: string): unknown {
  if (!obj || typeof obj !== 'object' || !path) return undefined;
  return path.split('.').reduce((acc, part) => (acc && typeof acc === 'object' ? acc[part] : undefined), obj);
}

export function getProjectAccentColor(
  project: WebsiteProject,
  template: WebsiteTemplate | undefined,
  fallbackColor: string
): string {
  if (project.templateType === 'react' || template?.templateType === 'react') {
    const norm = normalizeToNestedConfig(project.reactConfig || {});
    const fields = template?.manifest?.fields || [];
    const primaryField =
      fields.find((f) => f.type === 'color' && /primary|brand|accent/i.test(f.key)) ||
      fields.find((f) => f.type === 'color');
    const configured = primaryField ? getNestedDotValue(norm, primaryField.key) : undefined;
    if (typeof configured === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(configured.trim())) {
      return configured.trim();
    }
    if (template) {
      return getTemplateAccentColor(template, project.brand?.primaryColor || fallbackColor);
    }
  }
  if (project.brand?.primaryColor) {
    return project.brand.primaryColor;
  }
  return fallbackColor;
}

export function getDaysLeftChip(
  opts: {
    expiresAt?: string | null;
    keepPermanently?: boolean;
    status?: string;
    warnThresholdDays: number;
  },
  nowMs = Date.now()
): StudioChip | null {
  if (opts.keepPermanently || opts.status === 'Approved') {
    return { label: 'Permanent', tone: 'success' };
  }
  if (opts.status === 'Expired') {
    return { label: 'Expired', tone: 'danger' };
  }
  if (!opts.expiresAt) return null;
  const expMs = new Date(opts.expiresAt).getTime();
  if (isNaN(expMs)) return null;
  const days = Math.ceil((expMs - nowMs) / MS_PER_DAY);
  if (days <= 0) {
    return { label: days < 0 ? 'Expired' : 'Expires today', tone: 'danger' };
  }
  if (days < opts.warnThresholdDays) {
    return { label: `${days} ${days === 1 ? 'day' : 'days'} left`, tone: 'warning' };
  }
  return { label: `${days} days left`, tone: 'neutral' };
}

export function getStatusChipTone(status: string): StudioChipTone {
  switch (status) {
    case 'Approved':
    case 'Active':
    case 'Up to date':
      return 'success';
    case 'Shared':
      return 'info';
    case 'Changes requested':
    case 'Partly revoked':
    case 'Update available':
      return 'warning';
    case 'Revoked':
    case 'Expired':
      return 'danger';
    case 'Exported':
      return 'dark';
    default:
      return 'neutral';
  }
}

export function getProjectCardDisplayInfo(
  project: WebsiteProject,
  template: WebsiteTemplate | undefined,
  client: Client | undefined,
  partner: Partner | undefined,
  settings: Pick<WebsiteStudioSettings, 'daysLeftWarnThreshold' | 'themeColorPresets'>,
  fallbackColor: string,
  nowMs = Date.now()
): {
  title: string;
  businessLabel: string;
  brandColor: string;
  statusChip: StudioChip;
  chips: StudioChip[];
  mutedLine: string;
  isReact: boolean;
  reactOutboundConfig: Record<string, any>;
} {
  const rawBiz =
    (typeof project.reactConfig?.details?.businessName === 'string' && project.reactConfig.details.businessName.trim()) ||
    (typeof project.reactConfig?.details?.logoText === 'string' && project.reactConfig.details.logoText.trim()) ||
    (typeof project.details?.businessName === 'string' && project.details.businessName.trim()) ||
    '';

  const rawTitle = (project.title || '').trim();
  const isGenericTitle = !rawTitle || GENERIC_PROJECT_TITLES.has(rawTitle);
  const title = isGenericTitle && rawBiz ? rawBiz : rawTitle || rawBiz || 'Website Concept';
  const businessLabel = rawBiz || rawTitle || 'Website Concept';

  const typeLabel =
    project.mode === 'custom'
      ? 'Custom'
      : project.kind === 'pitch'
      ? 'Pitch Mockup'
      : 'Website';

  const chips: StudioChip[] = [{ label: typeLabel, tone: project.mode === 'custom' ? 'dark' : 'neutral' }];

  const warnThreshold = settings.daysLeftWarnThreshold ?? 7;
  const daysChip = getDaysLeftChip(
    {
      expiresAt: project.expiresAt,
      keepPermanently: project.keepPermanently,
      status: project.status,
      warnThresholdDays: warnThreshold,
    },
    nowMs
  );
  if (daysChip) {
    chips.push(daysChip);
  }

  if (template && template.version > project.templateVersion) {
    chips.push({ label: `v${template.version} available`, tone: 'warning' });
  }

  const targetText = client
    ? client.businessName
    : project.prospectName
    ? `Prospect: ${project.prospectName}`
    : isGenericTitle && rawBiz
    ? rawTitle
    : partner
    ? `Partner: ${partner.name}`
    : 'Unlinked';

  const templateMeta =
    project.mode === 'custom'
      ? 'Custom Build'
      : formatCardTemplateMeta(template, project.templateVersion, project.templateType);

  const mutedLine = `${targetText} · ${templateMeta}`;

  const isReact =
    project.mode !== 'custom' &&
    (template?.templateType === 'react' || project.templateType === 'react');

  const normConfig = normalizeToNestedConfig(project.reactConfig || {});
  const reactOutboundConfig =
    isReact && template?.manifest
      ? buildReactOutboundConfig(
          template.manifest,
          normConfig,
          extractExplicitConfigPaths(normConfig, template.manifest)
        )
      : normConfig;

  const brandColor = getProjectAccentColor(
    project,
    template,
    settings.themeColorPresets?.[0] || fallbackColor
  );

  return {
    title,
    businessLabel,
    brandColor,
    statusChip: { label: project.status, tone: getStatusChipTone(project.status) },
    chips,
    mutedLine,
    isReact,
    reactOutboundConfig,
  };
}

export function computeProjectPreviewStats(
  project: WebsiteProject,
  resolvedBusinessLabel: string,
  allPreviewLinks: WebsitePreviewLink[]
): { activeCount: number; totalViews: number } {
  if (!allPreviewLinks || allPreviewLinks.length === 0) {
    return { activeCount: 0, totalViews: 0 };
  }
  const labelSet = new Set(
    [
      resolvedBusinessLabel,
      project.title || '',
      project.details?.businessName || '',
      typeof project.reactConfig?.details?.businessName === 'string'
        ? project.reactConfig.details.businessName
        : '',
      typeof project.reactConfig?.details?.logoText === 'string'
        ? project.reactConfig.details.logoText
        : '',
    ]
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );

  let activeCount = 0;
  let totalViews = 0;
  for (const link of allPreviewLinks) {
    if (project.templateId && link.templateKey && link.templateKey !== project.templateId) {
      continue;
    }
    if (labelSet.size > 0 && !labelSet.has((link.label || '').trim().toLowerCase())) {
      continue;
    }
    if (link.status === 'Active') {
      activeCount += 1;
    }
    totalViews += Number(link.viewCount) || 0;
  }
  return { activeCount, totalViews };
}

export function buildCampaignThumbnailConfig(
  template: WebsiteTemplate | undefined,
  campaign: WebsiteCampaign
): Record<string, any> {
  let config: Record<string, any> = template?.manifest
    ? extractDefaultConfig(template.manifest)
    : {};
  const firstRow = campaign.items?.[0];
  const firstBusinessName = (
    firstRow?.leadSnapshot?.business_name ||
    firstRow?.label ||
    ''
  ).trim();
  if (firstBusinessName) {
    config = setNestedValue(config, 'details.businessName', firstBusinessName);
    config = setNestedValue(config, 'details.logoText', firstBusinessName);
  }
  return config;
}

export function resolveTemplateSyncBadge(
  template: WebsiteTemplate,
  cachedItemsBySourceId: Map<string, ScannedTemplateItem[]>
): StudioChip | null {
  if (!template.source) return null;
  const cached = cachedItemsBySourceId.get(template.source.sourceId);
  if (!cached || cached.length === 0) return null;
  const match = cached.find(
    (item) =>
      item.existingTemplateId === template.id ||
      item.path === template.source?.path
  );
  if (!match) return null;
  if (match.status === 'Update available') {
    return { label: 'Update available', tone: 'warning' };
  }
  if (match.status === 'Unchanged') {
    return { label: 'Up to date', tone: 'success' };
  }
  return null;
}
