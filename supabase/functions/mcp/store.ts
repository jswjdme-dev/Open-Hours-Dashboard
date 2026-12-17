import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  AuditLogInput,
  ConfirmationRecord,
  IdempotencyRecord,
  McpActor,
  McpBackendStore,
} from './types.ts';
import type { TeamMemberProfile } from './_shared/types.ts';
import { deriveWebsiteCampaignStatus } from './_shared/websiteCampaign.ts';

/**
 * Shared table/row serialization mapping between TypeScript domain objects (PersistedState)
 * and PostgreSQL workspace tables. Preserves full fidelity via indexed columns + `data jsonb`.
 */
export interface CollectionTableMeta {
  table: string;
  toColumns: (rec: any) => Record<string, any>;
}

const isoOrNull = (val: any): string | null => {
  if (!val) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

export const WORKSPACE_COLLECTION_MAP: Record<string, CollectionTableMeta> = {
  leads: {
    table: 'leads',
    toColumns: (r) => ({
      id: r.id,
      business_name: r.businessName || '',
      specialty: r.specialty || 'Other',
      country: r.country || '',
      city: r.city || '',
      stage: r.stage || 'New Lead',
      source: r.source || 'Other',
      source_partner_id: r.sourcePartnerId || null,
      assigned_to: r.assignedTo || '',
      score_total: Number(r.score?.total ?? 0),
      score_band: r.score?.band || 'COLD',
      client_id: r.clientId || null,
      archived_at: isoOrNull(r.archivedAt),
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  leadCustomFields: {
    table: 'lead_custom_fields',
    toColumns: (r) => ({
      id: r.id,
      field_key: r.key || r.id,
      label: r.label || r.key || '',
      field_type: r.type || 'text',
      archived: Boolean(r.archived),
      archived_at: isoOrNull(r.archivedAt),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  leadActivities: {
    table: 'lead_activities',
    toColumns: (r) => ({
      id: r.id,
      lead_id: r.leadId || '',
      activity_type: r.type || 'note',
      created_by: r.createdBy || 'System',
      data: r,
    }),
  },
  tasks: {
    table: 'follow_up_tasks',
    toColumns: (r) => ({
      id: r.id,
      lead_id: r.leadId || '',
      status: r.status || 'Pending',
      priority: r.priority || 'Normal',
      due_date: r.dueDate || '',
      assigned_to: r.assignedTo || null,
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  outreachChannels: {
    table: 'outreach_channels',
    toColumns: (r) => ({
      id: r.id,
      name: r.name || '',
      active: r.active !== false,
      is_archived: Boolean(r.isArchived),
      archived_at: isoOrNull(r.archivedAt),
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  channelStages: {
    table: 'channel_stages',
    toColumns: (r) => ({
      id: r.id,
      channel_id: r.channelId || '',
      name: r.name || '',
      stage_type: r.type || 'Open',
      sort_order: Number(r.order ?? 0),
      is_archived: Boolean(r.isArchived),
      archived_at: isoOrNull(r.archivedAt),
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  channelSequences: {
    table: 'channel_sequences',
    toColumns: (r) => ({
      id: r.id,
      channel_id: r.channelId || '',
      stage_id: r.stageId || '',
      version_number: Number(r.versionNumber ?? 1),
      is_active: r.isActive !== false,
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  templates: {
    table: 'message_templates',
    toColumns: (r) => ({
      id: r.id,
      title: r.title || '',
      channel: r.channel || 'Email',
      version: Number(r.version ?? 1),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  sequenceVersions: {
    table: 'sequence_versions',
    toColumns: (r) => ({
      id: r.id,
      version_number: Number(r.versionNumber ?? 1),
      name: r.name || '',
      is_active: Boolean(r.isActive),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  outreachLogs: {
    table: 'outreach_logs',
    toColumns: (r) => ({
      id: r.id,
      lead_id: r.leadId || '',
      channel: r.channel || 'Email',
      status: r.status || 'Sent',
      sent_at: isoOrNull(r.sentAt) || new Date().toISOString(),
      sent_by: r.sentBy || 'System',
      data: r,
    }),
  },
  suppression: {
    table: 'suppression_list',
    toColumns: (r) => ({
      id: r.id,
      contact_value: r.contactValue || '',
      type: r.type || 'email',
      reason: r.reason || 'Other',
      date_added: r.dateAdded || new Date().toISOString().split('T')[0],
      added_by: r.addedBy || null,
      notes: r.notes || null,
      archived_at: isoOrNull(r.archivedAt),
      is_demo: Boolean(r.isDemo),
    }),
  },
  partners: {
    table: 'partners',
    toColumns: (r) => ({
      id: r.id,
      name: r.name || '',
      organisation: r.organisation || '',
      stage: r.stage || 'Identified',
      portal_login_email: r.portalLoginEmail || null,
      archived_at: isoOrNull(r.archivedAt),
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  partnerActivities: {
    table: 'partner_activities',
    toColumns: (r) => ({
      id: r.id,
      partner_id: r.partnerId || '',
      activity_type: r.type || 'note',
      created_by: r.createdBy || 'System',
      data: r,
    }),
  },
  proposals: {
    table: 'proposals',
    toColumns: (r) => ({
      id: r.id,
      title: r.title || '',
      lead_id: r.leadId || null,
      partner_id: r.partnerId || null,
      client_id: r.clientId || null,
      status: r.status || 'Draft',
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  clients: {
    table: 'clients',
    toColumns: (r) => ({
      id: r.id,
      business_name: r.businessName || '',
      specialty: r.specialty || 'Other',
      package: r.package || 'Regular',
      status: r.status || 'Onboarding',
      account_manager_id: r.accountManagerId || null,
      source_partner_id: r.sourcePartnerId || null,
      portal_user_email: r.portalUserEmail || null,
      referral_code: r.referralCode || null,
      monthly_fee_eur: Number(r.monthlyFeeEUR ?? 0),
      setup_fee_eur: Number(r.setupFeeEUR ?? 0),
      archived_at: isoOrNull(r.archivedAt),
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  projects: {
    table: 'projects',
    toColumns: (r) => ({
      id: r.id,
      client_id: r.clientId || '',
      current_stage_key: r.currentStageKey || 'Kickoff',
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  requests: {
    table: 'project_requests',
    toColumns: (r) => ({
      id: r.id,
      client_id: r.clientId || '',
      status: r.status || 'Pending',
      request_type: r.type || 'Information',
      assigned_to: r.assignedToClient ? 'client' : 'team',
      archived_at: isoOrNull(r.archivedAt),
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  files: {
    table: 'client_files',
    toColumns: (r) => ({
      id: r.id,
      client_id: r.clientId || '',
      folder: r.folder || 'Client Uploads',
      visible_to_client: r.visibleToClient !== false,
      archived_at: isoOrNull(r.archivedAt),
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  meetings: {
    table: 'meetings',
    toColumns: (r) => ({
      id: r.id,
      client_id: r.clientId || '',
      meeting_type: r.type || 'Check-in',
      scheduled_at: r.date || r.scheduledAt || null,
      archived_at: isoOrNull(r.archivedAt),
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  tickets: {
    table: 'tickets',
    toColumns: (r) => ({
      id: r.id,
      client_id: r.clientId || '',
      status: r.status || 'Open',
      priority: r.priority || 'Medium',
      assigned_to: r.assignedTo || null,
      archived_at: isoOrNull(r.archivedAt),
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  portals: {
    table: 'client_portals',
    toColumns: (r) => ({
      id: r.id,
      client_id: r.clientId || '',
      portal_enabled: r.portalEnabled !== false,
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  monthlyReports: {
    table: 'monthly_reports',
    toColumns: (r) => ({
      id: r.id,
      client_id: r.clientId || '',
      month_key: r.month || r.monthKey || '',
      status: r.status || 'Draft',
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  weeklySnapshots: {
    table: 'weekly_snapshots',
    toColumns: (r) => ({
      id: r.id,
      client_id: r.clientId || '',
      week_start: r.weekStartDate || r.weekStart || '',
      status: r.status || 'Draft',
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  suggestionTemplates: {
    table: 'suggestion_templates',
    toColumns: (r) => ({
      id: r.id,
      title: r.title || '',
      category: r.category || null,
      archived_at: isoOrNull(r.archivedAt),
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  clientSuggestions: {
    table: 'client_suggestions',
    toColumns: (r) => ({
      id: r.id,
      client_id: r.clientId || '',
      status: r.status || 'Draft',
      archived_at: isoOrNull(r.archivedAt),
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  applications: {
    table: 'applications',
    toColumns: (r) => ({
      id: r.id,
      business_name: r.businessName || '',
      email: r.email || null,
      status: r.status || 'New',
      converted_client_id: r.convertedClientId || null,
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  portalPresets: {
    table: 'portal_presets',
    toColumns: (r) => ({
      id: r.id,
      name: r.name || '',
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  referralCredits: {
    table: 'referral_credits',
    toColumns: (r) => ({
      id: r.id,
      client_id: r.referrerClientId || r.clientId || '',
      referred_client_id: r.referredClientId || null,
      status: r.status || 'Pending',
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  referralLedger: {
    table: 'referral_ledger',
    toColumns: (r) => ({
      id: r.id,
      client_id: r.clientId || '',
      month_key: r.monthKey || '',
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  websiteTemplates: {
    table: 'website_templates',
    toColumns: (r) => ({
      id: r.id,
      name: r.name || '',
      template_key: r.templateKey || null,
      template_type: r.templateType || 'html',
      archived_at: isoOrNull(r.archivedAt),
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  templateSources: {
    table: 'template_sources',
    toColumns: (r) => ({
      id: r.id,
      name: r.name || '',
      repo_url: r.repoUrl || '',
      archived_at: isoOrNull(r.archivedAt),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  websiteProjects: {
    table: 'website_projects',
    toColumns: (r) => ({
      id: r.id,
      title: r.title || r.businessName || '',
      lead_id: r.leadId || null,
      client_id: r.clientId || null,
      mode: r.mode || 'html',
      status: r.status || 'Draft',
      deleted_at: isoOrNull(r.deletedAt),
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  demoSites: {
    table: 'demo_sites',
    toColumns: (r) => ({
      id: r.id,
      lead_id: r.leadId || null,
      client_id: r.clientId || null,
      status: r.status || 'Draft',
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  demoPins: {
    table: 'demo_pins',
    toColumns: (r) => ({
      id: r.id,
      project_id: r.projectId || '',
      status: r.status || 'Open',
      author_role: r.authorRole || 'Internal',
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  revealTokens: {
    table: 'reveal_tokens',
    toColumns: (r) => ({
      id: r.id,
      project_id: r.projectId || '',
      revoked_at: isoOrNull(r.revokedAt),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  customVersions: {
    table: 'custom_versions',
    toColumns: (r) => ({
      id: r.id,
      project_id: r.projectId || '',
      status: r.status || 'Draft',
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  teamMembers: {
    table: 'team_members',
    toColumns: (r) => ({
      id: r.id,
      name: r.name || '',
      email: r.email || '',
      role: r.role || 'Account Manager',
      status: r.status || 'Active',
      deactivated_at: isoOrNull(r.deactivatedAt),
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  subTeams: {
    table: 'sub_teams',
    toColumns: (r) => ({
      id: r.id,
      name: r.name || '',
      archived_at: isoOrNull(r.archivedAt),
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  subTeamMembers: {
    table: 'sub_team_members',
    toColumns: (r) => ({
      id: r.id || `${r.subTeamId || ''}:${r.memberId || ''}`,
      sub_team_id: r.subTeamId || '',
      member_id: r.memberId || '',
      role_label: r.roleLabel || '',
      data: r,
    }),
  },
  subTeamClients: {
    table: 'sub_team_clients',
    toColumns: (r) => ({
      id: r.id || `${r.subTeamId || ''}:${r.clientId || ''}`,
      sub_team_id: r.subTeamId || '',
      client_id: r.clientId || '',
      data: r,
    }),
  },
  teamRequests: {
    table: 'team_requests',
    toColumns: (r) => ({
      id: r.id,
      member_id: r.memberId || null,
      client_id: r.clientId || null,
      status: r.status || 'Open',
      priority: r.priority || 'Normal',
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  timeEntries: {
    table: 'time_entries',
    toColumns: (r) => ({
      id: r.id,
      member_id: r.memberId || '',
      client_id: r.clientId || null,
      task_id: r.taskId || null,
      source: r.source || 'timer',
      duration_minutes: Number(r.durationMinutes ?? 0),
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  notifications: {
    table: 'in_app_notifications',
    toColumns: (r) => ({
      id: r.id,
      target_role: r.targetRole || null,
      target_member_id: r.targetMemberId || null,
      is_read: Boolean(r.read),
      data: r,
    }),
  },
  payments: {
    table: 'payments',
    toColumns: (r) => ({
      id: r.id,
      client_id: r.clientId || '',
      invoice_id: r.invoiceId || null,
      status: r.status || 'Pending',
      amount_eur: Number(r.amountEUR ?? 0),
      paid_at: r.paidAt || null,
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
  invoices: {
    table: 'invoices',
    toColumns: (r) => ({
      id: r.id,
      client_id: r.clientId || '',
      invoice_number: r.number || r.invoiceNumber || r.id,
      status: r.status || 'Draft',
      total_eur: Number(r.total ?? r.amountEUR ?? r.totalEUR ?? 0),
      due_date: r.dueDate || null,
      is_demo: Boolean(r.isDemo),
      updated_at: new Date().toISOString(),
      data: r,
    }),
  },
};

for (const [collection, meta] of Object.entries(WORKSPACE_COLLECTION_MAP)) {
  if (collection !== 'suppression') meta.table = 'mcp_workspace_records';
}

export interface WorkspaceStorageRows {
  workspaceRow: Record<string, any>;
  privateRows: Record<string, any>[];
}

const WORKSPACE_PRIVATE_KEYS: Record<string, Record<string, string[]>> = {
  clients: {
    finance: ['monthlyFeeEUR', 'setupFeeEUR', 'monthlyRetainer', 'claimedPrice', 'setupFee', 'price'],
    contact: ['email', 'phone', 'portalUserEmail', 'ownerName', 'ownerRole'],
  },
  partners: {
    finance: ['feesOwed', 'feesPaid', 'referralTerms', 'dealTerms', 'dealHistory'],
    contact: ['email', 'contactChannels', 'notes', 'owner'],
  },
  leads: {
    contact: ['channels', 'ownerName', 'ownerRole'],
  },
  teamMembers: {
    contact: ['email'],
    cost: ['costRatePerHour', 'costCurrency'],
  },
  payments: { finance: ['*'] },
  invoices: { finance: ['*'] },
  referralCredits: { finance: ['*'] },
  referralLedger: { finance: ['*'] },
};

export function toWorkspaceStorageRows(collection: string, record: any): WorkspaceStorageRows {
  if (collection === 'suppression') {
    return { workspaceRow: WORKSPACE_COLLECTION_MAP.suppression.toColumns(record), privateRows: [] };
  }
  if (!record || typeof record !== 'object') {
    throw new Error(`Invalid ${collection} workspace record.`);
  }
  const indexedColumns = WORKSPACE_COLLECTION_MAP[collection].toColumns(record);
  const resolvedId = typeof record.id === 'string' && record.id ? record.id : String(indexedColumns.id || '');
  if (!resolvedId) {
    throw new Error(`Invalid ${collection} workspace record: a string id is required.`);
  }

  const clean: Record<string, any> = { ...record, id: resolvedId };
  const privateRows: Record<string, any>[] = [];
  const privateMap = WORKSPACE_PRIVATE_KEYS[collection] || {};

  for (const [sensitivity, keys] of Object.entries(privateMap)) {
    let privateData: Record<string, any> = {};
    if (keys.includes('*')) {
      privateData = { ...clean };
      for (const key of Object.keys(clean)) if (key !== 'id') delete clean[key];
    } else {
      for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(clean, key)) {
          privateData[key] = clean[key];
          delete clean[key];
        }
      }
    }
    if (Object.keys(privateData).length > 0) {
      privateRows.push({
        id: `${collection}:${resolvedId}:${sensitivity}`,
        collection,
        record_id: resolvedId,
        sensitivity,
        data: privateData,
      });
    }
  }

  const workspaceRow = {
    id: `${collection}:${resolvedId}`,
    collection,
    record_id: resolvedId,
    data: clean,
  };
  return { workspaceRow, privateRows };
}

export function hydrateWorkspaceStorageRow(row: any, privateRows: any[] = []): any {
  const hydrated = { ...(row?.data || {}) };
  for (const privateRow of privateRows) {
    if (privateRow.collection === row.collection && privateRow.record_id === row.record_id && privateRow.data) {
      Object.assign(hydrated, privateRow.data);
    }
  }
  return hydrated;
}

export function hydrateRowFromDb(collection: string, row: any): any {
  if (!row) return row;
  if (collection === 'suppression') {
    const isUuid =
      typeof row.added_by === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.added_by.trim());
    return {
      id: String(row.id),
      contactValue: row.contact_value,
      type: row.type,
      reason: row.reason,
      dateAdded: row.date_added || (row.created_at ? String(row.created_at).split('T')[0] : ''),
      addedBy: isUuid ? 'Founder' : (row.added_by || 'Admin'),
      notes: row.notes || undefined,
      archivedAt: row.archived_at || null,
      isDemo: Boolean(row.is_demo),
    };
  }
  if (row.data && typeof row.data === 'object') {
    return { ...row.data };
  }
  return row;
}

const TEAM_ROLE_LABELS: Record<string, string> = {
  admin: 'Admin',
  founder: 'Admin',
  account_manager: 'Account Manager',
  'account manager': 'Account Manager',
  developer: 'Developer',
  ads_manager: 'Ads Manager',
  'ads manager': 'Ads Manager',
};

const TEAM_ROLE_VALUES: Record<string, string> = {
  Admin: 'admin',
  'Account Manager': 'account_manager',
  Developer: 'developer',
  'Ads Manager': 'ads_manager',
};

function normalizeTeamRole(raw: unknown): string {
  const key = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return TEAM_ROLE_LABELS[key] || TEAM_ROLE_LABELS[key.replace(/_/g, ' ')] || String(raw || 'Account Manager');
}

function normalizeTeamStatus(raw: unknown, profileIsActive?: boolean): 'Active' | 'Invited' | 'Deactivated' {
  const status = String(raw || '').trim().toLowerCase();
  if (status === 'deactivated') return 'Deactivated';
  if (status === 'invited') return 'Invited';
  if (profileIsActive === false) return 'Deactivated';
  return 'Active';
}

function dbTeamStatus(raw: unknown): 'active' | 'invited' | 'deactivated' {
  const status = String(raw || '').trim().toLowerCase();
  if (status === 'deactivated') return 'deactivated';
  if (status === 'invited') return 'invited';
  return 'active';
}

function initialsForTeamMember(name: string): string {
  return name.split(/\s+/).filter(Boolean).map((part) => part[0]).join('').toUpperCase().slice(0, 2) || 'TM';
}

/**
 * Canonical team directory reader. Authentication roles and active flags come
 * from profiles; operational directory fields come from team_members.
 * Optional cost fields are hydrated from the existing restricted workspace
 * metadata so they remain subject to the existing private-record RLS policy.
 */
export async function listCanonicalTeamMembers(userClient: SupabaseClient): Promise<TeamMemberProfile[]> {
  const [memberResult, workspaceResult, privateResult] = await Promise.all([
    userClient
      .from('team_members')
      .select('id,user_id,name,email,job_title,status,weekly_capacity_hours,start_date,avatar_initials,permissions,invited_at,deactivated_at,is_demo,created_at'),
    userClient
      .from('mcp_workspace_records')
      .select('record_id,data')
      .eq('collection', 'teamMembers'),
    userClient
      .from('mcp_workspace_private_records')
      .select('record_id,sensitivity,data')
      .eq('collection', 'teamMembers'),
  ]);

  if (memberResult.error) throw new Error('Failed to load team members: ' + memberResult.error.message);
  if (workspaceResult.error) throw new Error('Failed to load team member metadata: ' + workspaceResult.error.message);
  if (privateResult.error) throw new Error('Failed to load restricted team member metadata: ' + privateResult.error.message);

  const memberRows = memberResult.data || [];
  const userIds = memberRows.map((row: any) => row.user_id).filter((id: any): id is string => Boolean(id));
  let profileRows: any[] = [];
  if (userIds.length > 0) {
    const profileResult = await userClient
      .from('profiles')
      .select('id,display_name,role,is_active,permissions')
      .in('id', userIds);
    if (profileResult.error) throw new Error('Failed to load team member access profiles: ' + profileResult.error.message);
    profileRows = profileResult.data || [];
  }

  const profileById = new Map(profileRows.map((profile: any) => [profile.id, profile]));
  const privateRows = privateResult.data || [];
  const legacyById = new Map<string, any>();
  for (const row of workspaceResult.data || []) {
    legacyById.set(
      row.record_id,
      hydrateWorkspaceStorageRow(
        { collection: 'teamMembers', record_id: row.record_id, data: row.data },
        privateRows.filter((entry: any) => entry.record_id === row.record_id)
      )
    );
  }

  return memberRows.map((row: any) => {
    const profile = row.user_id ? profileById.get(row.user_id) : undefined;
    const legacy = legacyById.get(row.id) || {};
    const role = normalizeTeamRole(profile?.role || row.job_title || legacy.role);
    const status = normalizeTeamStatus(row.status, profile?.is_active);
    const permissions =
      profile?.permissions && Object.keys(profile.permissions).length > 0
        ? profile.permissions
        : row.permissions || legacy.permissions || {};

    return {
      ...legacy,
      id: String(row.id),
      authUserId: row.user_id || null,
      name: row.name || profile?.display_name || legacy.name || 'Team member',
      email: row.email || legacy.email || '',
      role,
      status,
      costRatePerHour: Number.isFinite(Number(legacy.costRatePerHour)) ? Number(legacy.costRatePerHour) : 0,
      costCurrency: legacy.costCurrency === 'BDT' ? 'BDT' : 'EUR',
      weeklyCapacityHours: Number(row.weekly_capacity_hours ?? legacy.weeklyCapacityHours ?? 40),
      startDate: row.start_date || legacy.startDate || String(row.created_at || new Date().toISOString()).slice(0, 10),
      avatarInitials: row.avatar_initials || legacy.avatarInitials || initialsForTeamMember(row.name || 'Team member'),
      permissions,
      invitedAt: row.invited_at || legacy.invitedAt,
      deactivatedAt: row.deactivated_at || legacy.deactivatedAt || null,
      hideFromClients: Boolean(legacy.hideFromClients),
      createdAt: row.created_at || legacy.createdAt || new Date().toISOString(),
      isDemo: Boolean(row.is_demo),
    } as TeamMemberProfile;
  });
}

/**
 * Writes a team directory record and its linked auth profile (when present).
 * Auth-user creation/invitation is deliberately separate from this operation.
 */
export async function upsertCanonicalTeamMember(
  userClient: SupabaseClient,
  record: TeamMemberProfile
): Promise<TeamMemberProfile> {
  if (!record?.id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(record.id)) {
    throw new Error('A valid Supabase team member UUID is required.');
  }

  const currentResult = await userClient
    .from('team_members')
    .select('user_id,invited_at,permissions,job_title')
    .eq('id', record.id)
    .maybeSingle();
  if (currentResult.error) throw new Error('Failed to read team member before update: ' + currentResult.error.message);

  const now = new Date().toISOString();
  const status = dbTeamStatus(record.status);
  const role = normalizeTeamRole(record.role || currentResult.data?.job_title);
  const roleValue = TEAM_ROLE_VALUES[role] || 'account_manager';
  const initials = record.avatarInitials || initialsForTeamMember(record.name || 'Team member');

  const memberPayload = {
    id: record.id,
    user_id: currentResult.data?.user_id || null,
    name: record.name || '',
    email: record.email || '',
    job_title: role,
    status,
    weekly_capacity_hours: Number(record.weeklyCapacityHours ?? 40),
    start_date: record.startDate || null,
    avatar_initials: initials,
    permissions: record.permissions || currentResult.data?.permissions || {},
    invited_at: record.invitedAt || currentResult.data?.invited_at || (status === 'invited' ? now : null),
    deactivated_at: status === 'deactivated' ? (record.deactivatedAt || now) : null,
    is_demo: Boolean(record.isDemo),
  };

  const savedResult = await userClient
    .from('team_members')
    .upsert(memberPayload, { onConflict: 'id' })
    .select('user_id')
    .single();
  if (savedResult.error) throw new Error('Failed to save team directory record: ' + savedResult.error.message);

  if (savedResult.data?.user_id) {
    const profilePatch: Record<string, any> = {
      role: roleValue,
      // Invited accounts remain active in profiles so they can sign in after
      // the admin shares the credentials; only deactivation blocks access.
      is_active: status !== 'deactivated',
      permissions: record.permissions || {},
    };
    const profileResult = await userClient
      .from('profiles')
      .update(profilePatch)
      .eq('id', savedResult.data.user_id);
    if (profileResult.error) throw new Error('Team record saved, but auth profile update failed: ' + profileResult.error.message);
  }

  // Preserve optional governance metadata, including restricted hourly cost rates.
  const { authUserId: _authUserId, ...recordMetadata } = record as TeamMemberProfile & { authUserId?: string | null };
  const metadata = { ...recordMetadata, role, status: status === 'active' ? 'Active' : status === 'invited' ? 'Invited' : 'Deactivated' };
  const { workspaceRow, privateRows: restrictedRows } = toWorkspaceStorageRows('teamMembers', metadata);
  const workspaceSave = await userClient
    .from('mcp_workspace_records')
    .upsert(workspaceRow, { onConflict: 'collection,record_id' });
  if (workspaceSave.error) throw new Error('Team record saved, but metadata sync failed: ' + workspaceSave.error.message);
  if (restrictedRows.length > 0) {
    const privateSave = await userClient
      .from('mcp_workspace_private_records')
      .upsert(restrictedRows, { onConflict: 'collection,record_id,sensitivity' });
    if (privateSave.error) throw new Error('Team record saved, but restricted metadata sync failed: ' + privateSave.error.message);
  }

  return { ...record, role, status: metadata.status as any };
}

export function createSupabaseMcpStore(userClient: SupabaseClient, actor: McpActor): McpBackendStore {
  return {
    mode: 'supabase',

    async listCollection(collection: string): Promise<any[]> {
      const meta = WORKSPACE_COLLECTION_MAP[collection];
      if (!meta) throw new Error(`Unknown workspace collection "${collection}".`);
      if (collection === 'teamMembers') {
        return listCanonicalTeamMembers(userClient);
      }
      if (collection === 'suppression') {
        const { data, error } = await userClient.from('suppression_list').select('*');
        if (error) throw new Error(`Failed to load ${collection}: ${error.message}`);
        return (data || []).map((row: any) => hydrateRowFromDb(collection, row));
      }

      const { data, error } = await userClient
        .from('mcp_workspace_records')
        .select('id,collection,record_id,data')
        .eq('collection', collection);
      if (error) throw new Error(`Failed to load ${collection}: ${error.message}`);

      const { data: privateData, error: privateError } = await userClient
        .from('mcp_workspace_private_records')
        .select('collection,record_id,sensitivity,data')
        .eq('collection', collection);
      if (privateError) throw new Error(`Failed to load restricted ${collection} fields: ${privateError.message}`);

      return (data || []).map((row: any) =>
        hydrateWorkspaceStorageRow(
          row,
          (privateData || []).filter((item: any) => item.record_id === row.record_id)
        )
      );
    },

    async upsertRecord(collection: string, record: any): Promise<any> {
      const meta = WORKSPACE_COLLECTION_MAP[collection];
      if (!meta) throw new Error(`Unknown workspace collection "${collection}".`);
      if (collection === 'teamMembers') {
        return upsertCanonicalTeamMember(userClient, record as TeamMemberProfile);
      }
      // suppression_list uses auth.users UUID for added_by; keep the display
      // name in the tool result, but persist the authenticated actor UUID.
      const storageRecord = collection === 'suppression'
        ? { ...record, addedBy: actor.userId }
        : record;
      const { workspaceRow, privateRows } = toWorkspaceStorageRows(collection, storageRecord);
      const table = collection === 'suppression' ? 'suppression_list' : 'mcp_workspace_records';
      const conflict = collection === 'suppression' ? 'id' : 'collection,record_id';
      const { error } = await userClient.from(table).upsert(workspaceRow, { onConflict: conflict });
      if (error) throw new Error(`Failed to save ${collection} record: ${error.message}`);
      if (privateRows.length > 0) {
        const { error: privateError } = await userClient
          .from('mcp_workspace_private_records')
          .upsert(privateRows, { onConflict: 'collection,record_id,sensitivity' });
        if (privateError) throw new Error(`Failed to save restricted ${collection} fields: ${privateError.message}`);
      }
      return record;
    },

    async upsertMany(collection: string, records: any[]): Promise<any[]> {
      const meta = WORKSPACE_COLLECTION_MAP[collection];
      if (!meta) throw new Error(`Unknown workspace collection "${collection}".`);
      if (records.length === 0) return [];
      if (collection === 'teamMembers') {
        const saved: TeamMemberProfile[] = [];
        for (const record of records) {
          saved.push(await upsertCanonicalTeamMember(userClient, record as TeamMemberProfile));
        }
        return saved;
      }
      const rows = records.map((r) =>
        toWorkspaceStorageRows(
          collection,
          collection === 'suppression' ? { ...r, addedBy: actor.userId } : r
        )
      );
      const table = collection === 'suppression' ? 'suppression_list' : 'mcp_workspace_records';
      const workspaceRows = rows.map((row) => row.workspaceRow);
      const conflict = collection === 'suppression' ? 'id' : 'collection,record_id';
      const { error } = await userClient.from(table).upsert(workspaceRows, { onConflict: conflict });
      if (error) throw new Error(`Failed to save ${collection} batch: ${error.message}`);
      const privateRows = rows.flatMap((row) => row.privateRows);
      if (privateRows.length > 0) {
        const { error: privateError } = await userClient
          .from('mcp_workspace_private_records')
          .upsert(privateRows, { onConflict: 'collection,record_id,sensitivity' });
        if (privateError) throw new Error(`Failed to save restricted ${collection} batch: ${privateError.message}`);
      }
      return records;
    },

    async getSetting(key: string): Promise<any> {
      const { data, error } = await userClient
        .from('workspace_settings')
        .select('data')
        .eq('key', key)
        .maybeSingle();
      if (error) throw new Error(`Failed to load setting "${key}": ${error.message}`);
      return data?.data ?? null;
    },

    async saveSetting(key: string, value: any, actorUserId?: string): Promise<any> {
      const { error } = await userClient.from('workspace_settings').upsert(
        {
          key,
          updated_by: actorUserId || actor.userId,
          updated_at: new Date().toISOString(),
          data: value,
        },
        { onConflict: 'key' }
      );
      if (error) throw new Error(`Failed to save setting "${key}": ${error.message}`);
      return value;
    },

    async insertConfirmation(rec): Promise<ConfirmationRecord> {
      const { data, error } = await userClient
        .from('mcp_confirmations')
        .insert({
          token_hash: rec.tokenHash,
          actor_user_id: rec.actorUserId,
          actor_role: rec.actorRole,
          tool_name: rec.toolName,
          payload_hash: rec.payloadHash,
          preview_summary: rec.previewSummary,
          expires_at: rec.expiresAt,
        })
        .select('*')
        .single();
      if (error || !data) {
        throw new Error(`Failed to create confirmation challenge: ${error?.message || 'unknown error'}`);
      }
      return {
        id: data.id,
        tokenHash: data.token_hash,
        actorUserId: data.actor_user_id,
        actorRole: data.actor_role,
        toolName: data.tool_name,
        payloadHash: data.payload_hash,
        previewSummary: data.preview_summary,
        expiresAt: data.expires_at,
        consumedAt: data.consumed_at,
        createdAt: data.created_at,
      };
    },

    async consumeConfirmation(params): Promise<ConfirmationRecord> {
      const { data, error } = await userClient.rpc('consume_mcp_confirmation', {
        p_token_hash: params.tokenHash,
        p_tool_name: params.toolName,
        p_payload_hash: params.payloadHash,
      });
      if (error || !data) {
        const err = new Error(
          error?.message || 'Invalid, mismatched, already used, or expired confirmation token.'
        ) as Error & { statusCode?: number };
        err.statusCode = 403;
        throw err;
      }
      return {
        id: data.id,
        tokenHash: data.token_hash,
        actorUserId: data.actor_user_id,
        actorRole: data.actor_role,
        toolName: data.tool_name,
        payloadHash: data.payload_hash,
        previewSummary: data.preview_summary,
        expiresAt: data.expires_at,
        consumedAt: data.consumed_at,
        createdAt: data.created_at,
      };
    },

    async getIdempotency(actorUserId: string, toolName: string, key: string): Promise<IdempotencyRecord | null> {
      const { data, error } = await userClient
        .from('mcp_idempotency_records')
        .select('*')
        .eq('actor_user_id', actorUserId)
        .eq('tool_name', toolName)
        .eq('idempotency_key', key)
        .maybeSingle();
      if (error || !data) return null;
      return {
        actorUserId: data.actor_user_id,
        toolName: data.tool_name,
        idempotencyKey: data.idempotency_key,
        requestHash: data.request_hash,
        responseJson: data.response_json,
        createdAt: data.created_at,
      };
    },

    async saveIdempotency(rec): Promise<void> {
      await userClient.from('mcp_idempotency_records').upsert(
        {
          actor_user_id: rec.actorUserId,
          tool_name: rec.toolName,
          idempotency_key: rec.idempotencyKey,
          request_hash: rec.requestHash,
          response_json: rec.responseJson,
        },
        { onConflict: 'actor_user_id,tool_name,idempotency_key' }
      );
    },

    async insertAuditLog(entry: AuditLogInput): Promise<void> {
      await userClient.from('mcp_audit_logs').insert({
        actor_user_id: entry.actorUserId || actor.userId,
        actor_email: entry.actorEmail || actor.email,
        actor_role: entry.actorRole || actor.role,
        oauth_client_id: entry.oauthClientId || null,
        tool_name: entry.toolName,
        action_type: entry.actionType,
        resource_type: entry.resourceType || null,
        resource_id: entry.resourceId || null,
        status: entry.status,
        request_summary: entry.requestSummary,
        result_summary: entry.resultSummary,
        confirmation_id: entry.confirmationId || null,
        idempotency_key: entry.idempotencyKey || null,
        error_message: entry.errorMessage || null,
      });
    },

    async listAuditLogs(limit = 50): Promise<any[]> {
      const { data, error } = await userClient
        .from('mcp_audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw new Error(error.message);
      return data || [];
    },

    async listNotificationReadReceiptIds(readerUserId: string, notificationIds: string[]): Promise<string[]> {
      if (notificationIds.length === 0) return [];
      const { data, error } = await userClient
        .from('notification_read_receipts')
        .select('notification_id')
        .eq('reader_user_id', readerUserId)
        .in('notification_id', notificationIds);
      if (error) throw new Error(error.message);
      return (data || []).map((row: any) => String(row.notification_id));
    },

    async saveNotificationReadReceipt(notificationId: string, readerUserId: string): Promise<void> {
      const { error } = await userClient
        .from('notification_read_receipts')
        .upsert(
          {
            notification_id: notificationId,
            reader_user_id: readerUserId,
            read_at: new Date().toISOString(),
          },
          { onConflict: 'notification_id,reader_user_id' }
        );
      if (error) throw new Error(error.message);
    },

    async listConnectedApps(userId?: string): Promise<any[]> {
      let query = userClient
        .from('mcp_connected_apps')
        .select('*')
        .order('created_at', { ascending: false });
      if (userId && actor.role !== 'Admin') {
        query = query.eq('user_id', userId);
      }
      const { data, error } = await query;
      if (error) throw new Error(error.message);
      return data || [];
    },

    async revokeConnectedApp(appId: string): Promise<boolean> {
      const { data, error } = await userClient.rpc('revoke_mcp_connected_app', {
        p_app_id: appId,
      });
      if (error) throw new Error(error.message);
      return Boolean(data);
    },

    async createWorkspaceBackup(label: string, source: string, actorUserId: string): Promise<any> {
      const snapshot: Record<string, any> = {
        version: 3,
        updatedAt: new Date().toISOString(),
      };
      const entityCounts: Record<string, number> = {};
      for (const collection of Object.keys(WORKSPACE_COLLECTION_MAP)) {
        const items = await this.listCollection(collection);
        snapshot[collection] = items;
        entityCounts[collection] = items.length;
      }
      const { data: settingsRows } = await userClient.from('workspace_settings').select('key, data');
      if (Array.isArray(settingsRows)) {
        for (const s of settingsRows) {
          snapshot[s.key] = s.data;
        }
      }

      const { data, error } = await userClient
        .from('workspace_backups')
        .insert({
          label,
          source,
          created_by: actorUserId,
          entity_counts: entityCounts,
          snapshot,
        })
        .select('id, label, source, entity_counts, created_at')
        .single();
      if (error) throw new Error(error.message);
      return data;
    },

    async listWorkspaceBackups(limit = 20): Promise<any[]> {
      const { data, error } = await userClient
        .from('workspace_backups')
        .select('id, label, source, created_by, entity_counts, created_at')
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) throw new Error(error.message);
      return data || [];
    },

    async getWorkspaceBackupById(backupId: string): Promise<any | null> {
      const { data, error } = await userClient
        .from('workspace_backups')
        .select('*')
        .eq('id', backupId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      return data || null;
    },

    async restoreWorkspaceBackupSnapshot(snapshot: any, actorUserId: string): Promise<{ restoredCounts: Record<string, number> }> {
      const restoredCounts: Record<string, number> = {};
      for (const collection of Object.keys(WORKSPACE_COLLECTION_MAP)) {
        if (Array.isArray(snapshot?.[collection]) && snapshot[collection].length > 0) {
          await this.upsertMany(collection, snapshot[collection]);
          restoredCounts[collection] = snapshot[collection].length;
        }
      }
      const settingKeys = [
        'daily_send_limit',
        'sequence_timezone_settings',
        'team_settings',
        'application_settings',
        'portal_experience_config',
        'portal_features_default',
        'referral_programme_config',
        'packages_settings',
        'website_studio_settings',
      ];
      for (const sKey of settingKeys) {
        if (snapshot?.[sKey] !== undefined) {
          await this.saveSetting(sKey, snapshot[sKey], actorUserId);
        }
      }
      return { restoredCounts };
    },

    // Existing Supabase Website Previews & Campaigns RPC wrappers
    async createWebsitePreviewLink(input: any): Promise<any> {
      const { data, error } = await userClient.rpc('create_website_preview', {
        p_config: input.config ?? input.payload ?? {},
        p_template_key: input.templateKey,
        p_label: input.label,
        p_days: input.days,
        ...(input.slug ? { p_slug: input.slug } : {}),
      });
      if (error) throw new Error(error.message);
      return data;
    },

    async listWebsitePreviewLinks(): Promise<any[]> {
      const { data, error } = await userClient
        .from('website_previews')
        .select('id, campaign_id, label, slug, template_key, lead_snapshot, expires_at, revoked_at, deleted_at, view_count, last_viewed_at, created_at')
        .is('deleted_at', null)
        .order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      return data || [];
    },

    async revokeWebsitePreviewLink(previewId: string): Promise<void> {
      const { error } = await userClient
        .from('website_previews')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', previewId);
      if (error) throw new Error(error.message);
    },

    async softDeleteWebsitePreviewLink(previewId: string): Promise<void> {
      const { error } = await userClient
        .from('website_previews')
        .update({ deleted_at: new Date().toISOString() })
        .eq('id', previewId);
      if (error) throw new Error(error.message);
    },

    async createWebsiteCampaign(input: any): Promise<any> {
      const { data, error } = await userClient.rpc('create_website_campaign', {
        p_name: input.name,
        p_template_key: input.templateKey,
        p_days: input.days,
        p_is_demo: Boolean(input.isDemo),
        p_items: input.items,
      });
      if (error) throw new Error(error.message);
      return data;
    },

    async listWebsiteCampaigns(): Promise<any[]> {
      const { data: campaigns, error } = await userClient
        .from('website_campaigns')
        .select('*')
        .is('deleted_at', null)
        .order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      const { data: previews } = await userClient
        .from('website_previews')
        .select('id, campaign_id, label, slug, template_key, expires_at, revoked_at, deleted_at, view_count, last_viewed_at, created_at, lead_snapshot')
        .not('campaign_id', 'is', null)
        .is('deleted_at', null);

      const byCid = new Map<string, any[]>();
      for (const p of previews || []) {
        const list = byCid.get(p.campaign_id) || [];
        const status = p.revoked_at
          ? 'Revoked'
          : p.expires_at && new Date(p.expires_at).getTime() <= Date.now()
            ? 'Expired'
            : 'Active';
        list.push({
          ...p,
          status,
        });
        byCid.set(p.campaign_id, list);
      }

      return (campaigns || []).map((c: any) => {
        const items = byCid.get(c.id) || [];
        const expiresAt = items[0]?.expires_at || '';
        return {
          ...c,
          items,
          status: deriveWebsiteCampaignStatus(
            items.map((it) => ({
              status: it.status,
              expiresAt: it.expires_at,
              revokedAt: it.revoked_at,
            })) as any,
            expiresAt
          ),
        };
      });
    },

    async revokeWebsiteCampaign(campaignId: string): Promise<number> {
      const { data, error } = await userClient.rpc('revoke_website_campaign', {
        p_campaign_id: campaignId,
      });
      if (error) throw new Error(error.message);
      return Number(data ?? 0);
    },

    async deleteWebsiteCampaign(campaignId: string): Promise<void> {
      const { error } = await userClient.rpc('delete_website_campaign', {
        p_campaign_id: campaignId,
      });
      if (error) throw new Error(error.message);
    },
  };
}
