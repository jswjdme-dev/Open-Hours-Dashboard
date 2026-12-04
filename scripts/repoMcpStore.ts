import {
  applyHydratedWorkspaceSnapshot,
  getFullWorkspaceSnapshotForSync,
} from '../src/data/repo.ts';
import { CAMPAIGN_MAX_LEADS, deriveWebsiteCampaignStatus } from '../src/lib/websiteCampaign.ts';
import type {
  AuditLogInput,
  ConfirmationRecord,
  IdempotencyRecord,
  McpActor,
  McpBackendStore,
} from '../supabase/functions/mcp/types.ts';
import { createMcpFetchHandler } from '../supabase/functions/mcp/mcpServer.ts';

const SETTING_DB_TO_STATE_KEY: Record<string, string> = {
  daily_send_limit: 'dailySendLimit',
  sequence_timezone_settings: 'sequenceTimezoneSettings',
  team_settings: 'teamSettings',
  application_settings: 'applicationSettings',
  portal_experience_config: 'portalExperienceConfig',
  portal_features_default: 'portalFeaturesDefault',
  referral_programme_config: 'referralProgrammeConfig',
  packages_settings: 'packagesSettings',
  website_studio_settings: 'websiteStudioSettings',
};

export interface TestGovernanceState {
  confirmations: ConfirmationRecord[];
  idempotency: IdempotencyRecord[];
  auditLogs: any[];
  connectedApps: Array<{
    id: string;
    user_id: string;
    client_id: string;
    client_name: string;
    scopes: string[];
    status: 'active' | 'revoked';
    last_used_at: string;
    revoked_at?: string | null;
    created_at: string;
  }>;
  backups: Array<{
    id: string;
    label: string;
    source: string;
    created_by: string;
    entity_counts: Record<string, number>;
    snapshot: Record<string, any>;
    created_at: string;
  }>;
  campaigns: any[];
  previews: any[];
}

export function createTestGovernanceState(): TestGovernanceState {
  return {
    confirmations: [],
    idempotency: [],
    auditLogs: [],
    connectedApps: [
      {
        id: 'app_chatgpt_admin',
        user_id: 'usr_admin',
        client_id: 'chatgpt-connector',
        client_name: 'ChatGPT Connector',
        scopes: ['openid', 'profile', 'email', 'mcp:read', 'mcp:write', 'mcp:admin'],
        status: 'active',
        last_used_at: new Date().toISOString(),
        revoked_at: null,
        created_at: new Date().toISOString(),
      },
      {
        id: 'app_chatgpt_dev',
        user_id: 'usr_dev',
        client_id: 'chatgpt-connector',
        client_name: 'ChatGPT Connector',
        scopes: ['openid', 'profile', 'mcp:read', 'mcp:write'],
        status: 'active',
        last_used_at: new Date().toISOString(),
        revoked_at: null,
        created_at: new Date().toISOString(),
      },
    ],
    backups: [],
    campaigns: [],
    previews: [],
  };
}

export function createRepoMcpStore(
  actor: McpActor,
  gov: TestGovernanceState
): McpBackendStore {
  return {
    mode: 'repo',

    async listCollection(collection: string): Promise<any[]> {
      const snap = getFullWorkspaceSnapshotForSync();
      const arr = snap[collection];
      return Array.isArray(arr) ? JSON.parse(JSON.stringify(arr)) : [];
    },

    async upsertRecord(collection: string, record: any): Promise<any> {
      const snap = getFullWorkspaceSnapshotForSync();
      const arr: any[] = Array.isArray(snap[collection]) ? [...snap[collection]] : [];
      const idx = arr.findIndex((r) => r.id === record.id);
      if (idx >= 0) {
        arr[idx] = JSON.parse(JSON.stringify(record));
      } else {
        arr.unshift(JSON.parse(JSON.stringify(record)));
      }
      applyHydratedWorkspaceSnapshot({ [collection]: arr }, 'replace');
      return record;
    },

    async upsertMany(collection: string, records: any[]): Promise<any[]> {
      if (records.length === 0) return [];
      const snap = getFullWorkspaceSnapshotForSync();
      const arr: any[] = Array.isArray(snap[collection]) ? [...snap[collection]] : [];
      for (const rec of records) {
        const idx = arr.findIndex((r) => r.id === rec.id);
        if (idx >= 0) {
          arr[idx] = JSON.parse(JSON.stringify(rec));
        } else {
          arr.unshift(JSON.parse(JSON.stringify(rec)));
        }
      }
      applyHydratedWorkspaceSnapshot({ [collection]: arr }, 'replace');
      return records;
    },

    async getSetting(key: string): Promise<any> {
      const snap = getFullWorkspaceSnapshotForSync();
      const stateKey = SETTING_DB_TO_STATE_KEY[key] || key;
      const val = snap[stateKey];
      if (key === 'daily_send_limit' && typeof val === 'number') {
        return { limit: val };
      }
      return val !== undefined ? JSON.parse(JSON.stringify(val)) : null;
    },

    async saveSetting(key: string, value: any): Promise<any> {
      const stateKey = SETTING_DB_TO_STATE_KEY[key] || key;
      if (key === 'daily_send_limit') {
        const num = typeof value === 'number' ? value : Number(value?.limit ?? 30);
        applyHydratedWorkspaceSnapshot({ [stateKey]: num }, 'merge');
        return { limit: num };
      }
      applyHydratedWorkspaceSnapshot({ [stateKey]: JSON.parse(JSON.stringify(value)) }, 'merge');
      return value;
    },

    async insertConfirmation(rec): Promise<ConfirmationRecord> {
      const full: ConfirmationRecord = {
        ...rec,
        id: `conf_${gov.confirmations.length + 1}_${Date.now().toString(36)}`,
        consumedAt: null,
        createdAt: new Date().toISOString(),
      };
      gov.confirmations.push(full);
      return { ...full };
    },

    async consumeConfirmation(params): Promise<ConfirmationRecord> {
      const found = gov.confirmations.find(
        (c) =>
          c.tokenHash === params.tokenHash &&
          c.actorUserId === params.actorUserId &&
          c.toolName === params.toolName &&
          c.payloadHash === params.payloadHash &&
          !c.consumedAt &&
          new Date(c.expiresAt).getTime() > Date.now()
      );
      if (!found) {
        const err = new Error(
          'Invalid, mismatched, already used, or expired confirmation token.'
        ) as Error & { statusCode?: number };
        err.statusCode = 403;
        throw err;
      }
      found.consumedAt = new Date().toISOString();
      return { ...found };
    },

    async getIdempotency(actorUserId: string, toolName: string, key: string): Promise<IdempotencyRecord | null> {
      return (
        gov.idempotency.find(
          (r) =>
            r.actorUserId === actorUserId &&
            r.toolName === toolName &&
            r.idempotencyKey === key
        ) || null
      );
    },

    async saveIdempotency(rec): Promise<void> {
      const idx = gov.idempotency.findIndex(
        (r) =>
          r.actorUserId === rec.actorUserId &&
          r.toolName === rec.toolName &&
          r.idempotencyKey === rec.idempotencyKey
      );
      const saved: IdempotencyRecord = { ...rec, createdAt: new Date().toISOString() };
      if (idx >= 0) gov.idempotency[idx] = saved;
      else gov.idempotency.push(saved);
    },

    async insertAuditLog(entry: AuditLogInput): Promise<void> {
      gov.auditLogs.unshift({
        id: `audit_${gov.auditLogs.length + 1}`,
        created_at: new Date().toISOString(),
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
      return gov.auditLogs.slice(0, limit);
    },

    async listConnectedApps(userId?: string): Promise<any[]> {
      if (actor.role === 'Admin') return [...gov.connectedApps];
      return gov.connectedApps.filter((a) => a.user_id === (userId || actor.userId));
    },

    async revokeConnectedApp(appId: string): Promise<boolean> {
      const app = gov.connectedApps.find((a) => a.id === appId);
      if (!app) return false;
      app.status = 'revoked';
      app.revoked_at = new Date().toISOString();
      return true;
    },

    async createWorkspaceBackup(label: string, source: string, actorUserId: string): Promise<any> {
      const rawSnap = getFullWorkspaceSnapshotForSync();
      // Defense-in-depth: never store credential hashes
      const sanitized: Record<string, any> = {};
      const counts: Record<string, number> = {};
      for (const [k, v] of Object.entries(rawSnap)) {
        if (k === 'userCredentials') continue;
        sanitized[k] = v;
        if (Array.isArray(v)) counts[k] = v.length;
      }
      const backup = {
        id: `bkp_${gov.backups.length + 1}_${Date.now().toString(36)}`,
        label,
        source,
        created_by: actorUserId,
        entity_counts: counts,
        snapshot: sanitized,
        created_at: new Date().toISOString(),
      };
      gov.backups.unshift(backup);
      return {
        id: backup.id,
        label: backup.label,
        source: backup.source,
        entity_counts: backup.entity_counts,
        created_at: backup.created_at,
      };
    },

    async listWorkspaceBackups(limit = 20): Promise<any[]> {
      return gov.backups.slice(0, limit).map((b) => ({
        id: b.id,
        label: b.label,
        source: b.source,
        created_by: b.created_by,
        entity_counts: b.entity_counts,
        created_at: b.created_at,
      }));
    },

    async getWorkspaceBackupById(backupId: string): Promise<any | null> {
      return gov.backups.find((b) => b.id === backupId) || null;
    },

    async restoreWorkspaceBackupSnapshot(snapshot: any): Promise<{ restoredCounts: Record<string, number> }> {
      const clean = { ...(snapshot || {}) };
      delete clean.userCredentials;
      applyHydratedWorkspaceSnapshot(clean, 'merge');
      const restoredCounts: Record<string, number> = {};
      for (const [k, v] of Object.entries(clean)) {
        if (Array.isArray(v)) restoredCounts[k] = v.length;
      }
      return { restoredCounts };
    },

    async createWebsiteCampaign(input: any): Promise<any> {
      if (!Array.isArray(input.items) || input.items.length === 0) {
        throw new Error('At least one lead is required for a website campaign.');
      }
      if (input.items.length > CAMPAIGN_MAX_LEADS) {
        throw new Error(`Campaign exceeds maximum batch size (${CAMPAIGN_MAX_LEADS}).`);
      }
      const campaignId = `camp_${gov.campaigns.length + 1}_${Date.now().toString(36)}`;
      const expiresAt = new Date(Date.now() + Number(input.days || 14) * 86400000).toISOString();
      const createdPreviews = input.items.map((item: any, idx: number) => {
        const preview = {
          id: `wpv_${gov.previews.length + idx + 1}`,
          campaign_id: campaignId,
          label: item.label || item.businessName || `Lead ${idx + 1}`,
          slug: `${String(item.label || item.businessName || 'lead').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${idx + 1}`,
          template_key: input.templateKey,
          expires_at: expiresAt,
          revoked_at: null,
          deleted_at: null,
          status: 'Active',
          view_count: 0,
          created_at: new Date().toISOString(),
        };
        gov.previews.push(preview);
        return preview;
      });
      const campaign = {
        id: campaignId,
        name: input.name,
        template_key: input.templateKey,
        deleted_at: null,
        created_at: new Date().toISOString(),
        items: createdPreviews,
        status: deriveWebsiteCampaignStatus(
          createdPreviews.map((p: any) => ({ status: p.status, expiresAt: p.expires_at })),
          expiresAt
        ),
      };
      gov.campaigns.unshift(campaign);
      return campaign;
    },

    async listWebsiteCampaigns(): Promise<any[]> {
      return gov.campaigns.filter((c) => !c.deleted_at);
    },

    async deleteWebsiteCampaign(campaignId: string): Promise<void> {
      const found = gov.campaigns.find((c) => c.id === campaignId);
      if (!found) throw new Error(`Campaign "${campaignId}" not found.`);
      found.deleted_at = new Date().toISOString();
    },
  };
}

export function createTestMcpEnvironment() {
  const gov = createTestGovernanceState();

  const actorsByToken: Record<string, McpActor> = {
    tok_admin: {
      userId: 'usr_admin',
      email: 'founder@openhours.ie',
      displayName: 'Founder Admin',
      role: 'Admin',
      isActive: true,
      oauthClientId: 'chatgpt-connector',
      scopes: ['openid', 'profile', 'email', 'mcp:read', 'mcp:write', 'mcp:admin'],
      accessToken: 'tok_admin',
    },
    tok_am: {
      userId: 'usr_am',
      email: 'sarah@openhours.ie',
      displayName: 'Sarah M.',
      role: 'Account Manager',
      isActive: true,
      oauthClientId: 'chatgpt-connector',
      scopes: ['openid', 'profile', 'mcp:read', 'mcp:write'],
      permissions: {
        navigationAccess: {},
        canSeeRevenuePayments: true,
        canSeeCostRates: false,
        canExportData: true,
        canSeeClientContactDetails: true,
      },
      accessToken: 'tok_am',
    },
    tok_dev: {
      userId: 'usr_dev',
      email: 'dev@openhours.ie',
      displayName: 'Dev Member',
      role: 'Developer',
      isActive: true,
      oauthClientId: 'chatgpt-connector',
      scopes: ['openid', 'profile', 'mcp:read', 'mcp:write'],
      permissions: {
        navigationAccess: {},
        canSeeRevenuePayments: false,
        canSeeCostRates: false,
        canExportData: false,
        canSeeClientContactDetails: false,
      },
      accessToken: 'tok_dev',
    },
    tok_ads: {
      userId: 'usr_ads',
      email: 'ads@openhours.ie',
      displayName: 'Ads Specialist',
      role: 'Ads Manager',
      isActive: true,
      oauthClientId: 'chatgpt-connector',
      scopes: ['openid', 'profile', 'mcp:read', 'mcp:write'],
      permissions: {
        navigationAccess: {},
        canSeeRevenuePayments: false,
        canSeeCostRates: false,
        canExportData: false,
        canSeeClientContactDetails: false,
      },
      accessToken: 'tok_ads',
    },
    tok_client_01: {
      userId: 'usr_client_01',
      email: 'liam@harbourdental.ie',
      displayName: 'Liam Murphy',
      role: 'Client',
      isActive: true,
      clientId: 'client_01',
      oauthClientId: 'chatgpt-connector',
      scopes: ['openid', 'profile', 'mcp:read', 'mcp:write'],
      accessToken: 'tok_client_01',
    },
    tok_partner_01: {
      userId: 'usr_partner_01',
      email: 'partner@medconsult.ie',
      displayName: 'Dr. Partner One',
      role: 'Partner',
      isActive: true,
      partnerId: 'part_01',
      oauthClientId: 'chatgpt-connector',
      scopes: ['openid', 'profile', 'mcp:read', 'mcp:write'],
      accessToken: 'tok_partner_01',
    },
    tok_inactive: {
      userId: 'usr_inactive',
      email: 'inactive@openhours.ie',
      displayName: 'Inactive User',
      role: 'Developer',
      isActive: false,
      oauthClientId: 'chatgpt-connector',
      scopes: ['openid'],
      accessToken: 'tok_inactive',
    },
  };

  const handler = createMcpFetchHandler({
    supabaseUrl: 'https://test-project.supabase.co',
    supabaseAnonKey: 'test-anon-key',
    publicResourceUrl: 'https://test-project.supabase.co',
    allowedOriginsEnv: 'https://chatgpt.com,https://chat.openai.com,https://open-hours-dashboard.onrender.com',
    customVerifier: async (token: string) => {
      const actor = actorsByToken[token];
      if (!actor) return null;
      // Fail closed if OAuth app was revoked
      const revoked = gov.connectedApps.find(
        (a) => a.user_id === actor.userId && a.client_id === actor.oauthClientId && a.status === 'revoked'
      );
      if (revoked) return null;
      return actor;
    },
    storeFactory: (actor) => createRepoMcpStore(actor, gov),
  });

  return {
    handler,
    governanceState: gov,
    actorsByToken,
  };
}
