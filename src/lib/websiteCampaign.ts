import {
  CreateWebsiteCampaignItemInput,
  Lead,
  ReactTemplateManifest,
  WebsiteCampaignPreviewRow,
  WebsiteCampaignSnapshot,
  WebsiteCampaignStatus,
  WebsitePreviewLinkStatus,
} from '../types/index.ts';
import {
  buildReactOutboundConfig,
  setNestedValue,
} from './reactTemplateManifest.ts';

export const CAMPAIGN_MAX_LEADS = 200;
export const CAMPAIGN_SHARED_CONTENT_NOTICE =
  'Only use text that is true for every business in this list.';

/**
 * Local slug preview derived from business name (lowercase letters and digits only).
 * The server decides the final unique slug and appends -2, -3 for duplicates.
 */
export function computePreviewSlugLocal(businessName: string): string {
  const normalized = (businessName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  return normalized || 'preview';
}

export function interpolateCampaignPlaceholders(
  value: string,
  businessName: string,
  city: string
): string {
  return value
    .replace(/\{\{\s*businessName\s*\}\}/g, businessName)
    .replace(/\{\{\s*city\s*\}\}/g, city);
}

function isPlainObject(val: unknown): val is Record<string, any> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

/**
 * Removes empty string fields and empty objects from shared campaign config
 * so "Empty manifest fields are simply not sent."
 */
export function pruneEmptyCampaignValues(val: any): any {
  if (val === undefined || val === null) return undefined;
  if (typeof val === 'string') {
    return val.trim() === '' ? undefined : val;
  }
  if (typeof val === 'number' || typeof val === 'boolean') {
    return val;
  }
  if (Array.isArray(val)) {
    const cleaned = val
      .map((item) => pruneEmptyCampaignValues(item))
      .filter((item) => item !== undefined);
    return cleaned.length > 0 ? cleaned : undefined;
  }
  if (isPlainObject(val)) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      const pruned = pruneEmptyCampaignValues(v);
      if (pruned !== undefined) {
        out[k] = pruned;
      }
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }
  return val;
}

function interpolateConfigRecursive(
  val: any,
  businessName: string,
  city: string
): any {
  if (typeof val === 'string') {
    return interpolateCampaignPlaceholders(val, businessName, city);
  }
  if (Array.isArray(val)) {
    return val.map((item) => interpolateConfigRecursive(item, businessName, city));
  }
  if (isPlainObject(val)) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = interpolateConfigRecursive(v, businessName, city);
    }
    return out;
  }
  return val;
}

/**
 * Strictly constructs the minimal non-PII snapshot stored on Supabase:
 * { lead_id, business_name, city, niche } ONLY.
 * Never includes email, phone, owner/contact names, or notes.
 */
export function buildCampaignLeadSnapshot(
  lead: Pick<Lead, 'id' | 'businessName' | 'city' | 'niche' | 'specialty'>
): WebsiteCampaignSnapshot {
  return {
    lead_id: String(lead.id || '').trim(),
    business_name: String(lead.businessName || '').trim(),
    city: String(lead.city || '').trim(),
    niche: String(lead.niche || lead.specialty || '').trim(),
  };
}

/**
 * Builds the nested per-lead config from shared manifest fields + lead values:
 * - Never sends empty manifest fields.
 * - Replaces {{businessName}} and {{city}} in shared text values.
 * - Automatically sets details.businessName and details.logoText to the lead business name.
 * - Maps lead city ONLY if admin picked a manifest field in cityFieldKey.
 * - Never puts email, phone, person names, or notes into config.
 */
export function buildCampaignLeadConfig(
  manifest: ReactTemplateManifest | undefined,
  sharedFormConfig: Record<string, any>,
  sharedTouchedKeys: Set<string>,
  lead: Pick<Lead, 'businessName' | 'city'>,
  cityFieldKey?: string
): Record<string, any> {
  const cleanBusinessName = String(lead.businessName || '').trim();
  const cleanCity = String(lead.city || '').trim();

  const baseOutbound = buildReactOutboundConfig(
    manifest,
    sharedFormConfig,
    sharedTouchedKeys
  );
  const pruned = pruneEmptyCampaignValues(baseOutbound);
  let leadConfig: Record<string, any> = isPlainObject(pruned)
    ? interpolateConfigRecursive(pruned, cleanBusinessName, cleanCity)
    : {};

  leadConfig = setNestedValue(leadConfig, 'details.businessName', cleanBusinessName);
  leadConfig = setNestedValue(leadConfig, 'details.logoText', cleanBusinessName);

  const cleanCityKey = (cityFieldKey || '').trim();
  if (cleanCityKey && cleanCity) {
    leadConfig = setNestedValue(leadConfig, cleanCityKey, cleanCity);
  }

  return leadConfig;
}

export function buildCampaignPayloadItems(params: {
  leads: Lead[];
  manifest: ReactTemplateManifest | undefined;
  sharedFormConfig: Record<string, any>;
  sharedTouchedKeys: Set<string>;
  cityFieldKey?: string;
}): CreateWebsiteCampaignItemInput[] {
  const { leads, manifest, sharedFormConfig, sharedTouchedKeys, cityFieldKey } = params;
  if (!Array.isArray(leads) || leads.length === 0) {
    throw new Error('Select at least one lead before creating a campaign.');
  }
  if (leads.length > CAMPAIGN_MAX_LEADS) {
    throw new Error(`A campaign cannot contain more than ${CAMPAIGN_MAX_LEADS} leads.`);
  }

  return leads.map((lead) => {
    const cleanBusinessName = String(lead.businessName || '').trim();
    if (!cleanBusinessName) {
      throw new Error(`Lead "${lead.id}" is missing a business name.`);
    }
    return {
      label: cleanBusinessName,
      config: buildCampaignLeadConfig(
        manifest,
        sharedFormConfig,
        sharedTouchedKeys,
        lead,
        cityFieldKey
      ),
      snapshot: buildCampaignLeadSnapshot(lead),
    };
  });
}

export function deriveWebsiteCampaignStatus(
  items: Array<{ status: WebsitePreviewLinkStatus }>,
  expiresAtIso?: string | null,
  nowMs = Date.now()
): WebsiteCampaignStatus {
  if (!items || items.length === 0) {
    if (expiresAtIso) {
      const expMs = new Date(expiresAtIso).getTime();
      if (!isNaN(expMs) && expMs <= nowMs) return 'Expired';
    }
    return 'Active';
  }

  let activeCount = 0;
  let revokedCount = 0;
  let expiredCount = 0;

  for (const item of items) {
    if (item.status === 'Revoked') revokedCount += 1;
    else if (item.status === 'Expired') expiredCount += 1;
    else activeCount += 1;
  }

  if (revokedCount === items.length) return 'Revoked';
  if (revokedCount > 0 && activeCount > 0) return 'Partly revoked';
  if (activeCount > 0) return 'Active';
  if (revokedCount > 0 && expiredCount > 0) return 'Partly revoked';
  return 'Expired';
}

function escapeCsvCell(value: string): string {
  const str = value == null ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates UTF-8 CSV with BOM so Excel opens international characters properly.
 * Columns: business_name, city, niche, link, status, expires_at, email.
 * Email is resolved strictly from the LOCAL leads store by lead_id (never from Supabase).
 */
export function exportCampaignRowsToCsv(
  items: WebsiteCampaignPreviewRow[],
  leads: Lead[]
): string {
  const leadById = new Map<string, Lead>();
  for (const lead of leads) {
    leadById.set(lead.id, lead);
  }

  const header = ['business_name', 'city', 'niche', 'link', 'status', 'expires_at', 'email'];
  const lines: string[] = [header.join(',')];

  for (const item of items) {
    const snap = item.leadSnapshot;
    const leadId = snap?.lead_id || '';
    const localLead = leadId ? leadById.get(leadId) : undefined;
    const localEmail =
      localLead?.channels?.find((ch) => ch.type === 'Email')?.value?.trim() || '';

    const businessName = snap?.business_name || item.label || '';
    const city = snap?.city || localLead?.city || '';
    const niche = snap?.niche || localLead?.niche || localLead?.specialty || '';
    const link = item.previewUrl || (item.slug ? `/${item.slug}` : '');
    const status = item.status || '';
    const expiresAt = item.expiresAt || '';

    lines.push(
      [businessName, city, niche, link, status, expiresAt, localEmail]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  return `\uFEFF${lines.join('\r\n')}`;
}
