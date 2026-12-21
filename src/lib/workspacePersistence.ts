import { supabase, isSupabaseConfigured } from './supabaseClient.ts';
import {
  WORKSPACE_COLLECTION_MAP,
  hydrateRowFromDb,
  hydrateWorkspaceStorageRow,
  toWorkspaceStorageRows,
} from '../../supabase/functions/mcp/store.ts';

export const WORKSPACE_SETTING_KEYS: Array<{ dbKey: string; stateKey: string; label: string }> = [
  { dbKey: 'daily_send_limit', stateKey: 'dailySendLimit', label: 'Daily Send Limit' },
  { dbKey: 'sequence_timezone_settings', stateKey: 'sequenceTimezoneSettings', label: 'Sequence Timezone Settings' },
  { dbKey: 'team_settings', stateKey: 'teamSettings', label: 'Team Performance Settings' },
  { dbKey: 'application_settings', stateKey: 'applicationSettings', label: 'Application Page Settings' },
  { dbKey: 'portal_experience_config', stateKey: 'portalExperienceConfig', label: 'Portal Experience Config' },
  { dbKey: 'portal_features_default', stateKey: 'portalFeaturesDefault', label: 'Default Portal Features' },
  { dbKey: 'referral_programme_config', stateKey: 'referralProgrammeConfig', label: 'Referral Programme Defaults' },
  { dbKey: 'packages_settings', stateKey: 'packagesSettings', label: 'Service Packages Pricing' },
  { dbKey: 'website_studio_settings', stateKey: 'websiteStudioSettings', label: 'Website Studio Settings' },
];


async function readCollectionFromSupabase(collection: string): Promise<any[]> {
  if (!supabase) return [];
  if (collection === 'suppression') {
    const { data, error } = await supabase.from('suppression_list').select('*');
    if (error) throw error;
    return (data || []).map((row) => hydrateRowFromDb(collection, row));
  }
  const { data, error } = await supabase
    .from('mcp_workspace_records')
    .select('id,collection,record_id,data')
    .eq('collection', collection);
  if (error) throw error;
  const { data: privateRows, error: privateError } = await supabase
    .from('mcp_workspace_private_records')
    .select('collection,record_id,sensitivity,data')
    .eq('collection', collection);
  if (privateError) throw privateError;
  return (data || []).map((row) =>
    hydrateWorkspaceStorageRow(
      row,
      (privateRows || []).filter((entry) => entry.record_id === row.record_id)
    )
  );
}

async function writeCollectionToSupabase(collection: string, records: any[]): Promise<void> {
  if (!supabase || records.length === 0) return;
  const mapped = records.map((record) => toWorkspaceStorageRows(collection, record));
  if (collection === 'suppression') {
    const { error } = await supabase
      .from('suppression_list')
      .upsert(mapped.map((row) => row.workspaceRow), { onConflict: 'id' });
    if (error) throw error;
    return;
  }
  const { error } = await supabase
    .from('mcp_workspace_records')
    .upsert(mapped.map((row) => row.workspaceRow), { onConflict: 'collection,record_id' });
  if (error) throw error;
  const privateRows = mapped.flatMap((row) => row.privateRows);
  if (privateRows.length > 0) {
    const { error: privateError } = await supabase
      .from('mcp_workspace_private_records')
      .upsert(privateRows, { onConflict: 'collection,record_id,sensitivity' });
    if (privateError) throw privateError;
  }
}

export type ConflictStrategy = 'merge_prefer_local' | 'skip_existing_remote' | 'prefer_newer';

export interface CollectionDiffSummary {
  collection: string;
  table: string;
  localCount: number;
  remoteCount: number;
  newToRemoteCount: number;
  conflictCount: number;
  matchedCount: number;
  conflicts: Array<{
    id: string;
    label: string;
    localUpdated?: string;
    remoteUpdated?: string;
  }>;
  error?: string;
}

export interface WorkspaceSyncDiffReport {
  checkedAt: string;
  collections: CollectionDiffSummary[];
  totalLocalRecords: number;
  totalRemoteRecords: number;
  totalNewToRemote: number;
  totalConflicts: number;
}

export interface MigrationProgressEvent {
  collection: string;
  status: 'running' | 'completed' | 'error' | 'skipped';
  processed: number;
  total: number;
  error?: string;
}

export function sanitizeSnapshotForPersistence(snapshot: Record<string, any>): Record<string, any> {
  const clone: Record<string, any> = {};
  for (const [k, v] of Object.entries(snapshot || {})) {
    if (k === 'userCredentials') continue; // Never persist local credential hashes to DB/backups
    clone[k] = v;
  }
  return clone;
}

function getRecordLabel(rec: any): string {
  return (
    rec?.businessName ||
    rec?.name ||
    rec?.title ||
    rec?.invoiceNumber ||
    rec?.contactValue ||
    rec?.taskText ||
    rec?.id ||
    'Record'
  );
}

export async function inspectWorkspaceSyncDiff(
  localSnapshot: Record<string, any>
): Promise<WorkspaceSyncDiffReport> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase is not configured. Connect VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY first.');
  }

  const collections: CollectionDiffSummary[] = [];
  let totalLocalRecords = 0;
  let totalRemoteRecords = 0;
  let totalNewToRemote = 0;
  let totalConflicts = 0;

  for (const [collection, meta] of Object.entries(WORKSPACE_COLLECTION_MAP)) {
    const localRows: any[] = Array.isArray(localSnapshot?.[collection]) ? localSnapshot[collection] : [];
    totalLocalRecords += localRows.length;

    try {
      const remoteRows = await readCollectionFromSupabase(collection);
      totalRemoteRecords += remoteRows.length;

      const remoteMap = new Map<string, any>();
      remoteRows.forEach((r) => {
        if (r?.id) remoteMap.set(String(r.id), r);
      });

      let newToRemoteCount = 0;
      let matchedCount = 0;
      const conflicts: CollectionDiffSummary['conflicts'] = [];

      for (const localRec of localRows) {
        const id = String(localRec?.id || '');
        if (!id) continue;
        const remoteRec = remoteMap.get(id);
        if (!remoteRec) {
          newToRemoteCount += 1;
        } else if (JSON.stringify(localRec) === JSON.stringify(remoteRec)) {
          matchedCount += 1;
        } else {
          conflicts.push({
            id,
            label: getRecordLabel(localRec),
            localUpdated: localRec.updatedAt || localRec.lastActivityAt || localRec.createdAt,
            remoteUpdated: remoteRec.updatedAt || remoteRec.lastActivityAt || remoteRec.createdAt,
          });
        }
      }

      totalNewToRemote += newToRemoteCount;
      totalConflicts += conflicts.length;

      collections.push({
        collection,
        table: meta.table,
        localCount: localRows.length,
        remoteCount: remoteRows.length,
        newToRemoteCount,
        conflictCount: conflicts.length,
        matchedCount,
        conflicts: conflicts.slice(0, 25),
      });
    } catch (err: any) {
      collections.push({
        collection,
        table: meta.table,
        localCount: localRows.length,
        remoteCount: 0,
        newToRemoteCount: localRows.length,
        conflictCount: 0,
        matchedCount: 0,
        conflicts: [],
        error: err?.message || 'Query failed',
      });
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    collections,
    totalLocalRecords,
    totalRemoteRecords,
    totalNewToRemote,
    totalConflicts,
  };
}

export async function createPreMigrationBackupInSupabase(
  label: string,
  localSnapshot: Record<string, any>,
  userId?: string
): Promise<{ id: string; created_at: string }> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase is not configured.');
  }

  const sanitized = sanitizeSnapshotForPersistence(localSnapshot);
  const entityCounts: Record<string, number> = {};
  for (const key of Object.keys(WORKSPACE_COLLECTION_MAP)) {
    entityCounts[key] = Array.isArray(sanitized[key]) ? sanitized[key].length : 0;
  }

  const { data, error } = await supabase
    .from('workspace_backups')
    .insert({
      label,
      source: 'pre_migration_admin',
      created_by: userId || null,
      entity_counts: entityCounts,
      snapshot: sanitized,
    })
    .select('id, created_at')
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Failed to save pre-migration backup snapshot.');
  }
  return data;
}

export async function migrateWorkspaceToSupabase(params: {
  localSnapshot: Record<string, any>;
  strategy: ConflictStrategy;
  collectionsToSync?: string[];
  userId?: string;
  onProgress?: (ev: MigrationProgressEvent) => void;
}): Promise<{
  runId: string | null;
  backupId: string;
  migratedCounts: Record<string, number>;
  errors: Array<{ collection: string; message: string }>;
}> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase is not configured.');
  }

  const sanitized = sanitizeSnapshotForPersistence(params.localSnapshot);
  const backup = await createPreMigrationBackupInSupabase(
    `Pre-migration snapshot (${new Date().toISOString()})`,
    sanitized,
    params.userId
  );

  let runId: string | null = null;
  try {
    const { data: runRow } = await supabase
      .from('workspace_sync_runs')
      .insert({
        started_by: params.userId || null,
        mode: params.strategy,
        status: 'running',
        backup_id: backup.id,
      })
      .select('id')
      .single();
    runId = runRow?.id || null;
  } catch {
    // Non-fatal if run tracker table hasn't been migrated yet
  }

  const targetCollections = params.collectionsToSync?.length
    ? params.collectionsToSync
    : Object.keys(WORKSPACE_COLLECTION_MAP);

  const migratedCounts: Record<string, number> = {};
  const errors: Array<{ collection: string; message: string }> = [];

  for (const collection of targetCollections) {
    const meta = WORKSPACE_COLLECTION_MAP[collection];
    if (!meta) continue;

    const rawRows: any[] = Array.isArray(sanitized[collection]) ? sanitized[collection] : [];
    if (rawRows.length === 0) {
      migratedCounts[collection] = 0;
      params.onProgress?.({ collection, status: 'skipped', processed: 0, total: 0 });
      continue;
    }

    params.onProgress?.({ collection, status: 'running', processed: 0, total: rawRows.length });

    try {
      let rowsToPush = rawRows;
      if (params.strategy === 'skip_existing_remote' || params.strategy === 'prefer_newer') {
        const existingRemote = await readCollectionFromSupabase(collection);
        const remoteById = new Map<string, any>();
        existingRemote.forEach((record: any) => remoteById.set(String(record.id), record));

        rowsToPush = rawRows.filter((loc) => {
          const rem = remoteById.get(String(loc.id));
          if (!rem) return true;
          if (params.strategy === 'skip_existing_remote') return false;
          const locTs = new Date(loc.updatedAt || loc.lastActivityAt || loc.createdAt || 0).getTime();
          const remTs = new Date(rem.updatedAt || rem.lastActivityAt || rem.createdAt || 0).getTime();
          return locTs >= remTs;
        });
      }

      const CHUNK_SIZE = 75;
      let processed = 0;
      for (let i = 0; i < rowsToPush.length; i += CHUNK_SIZE) {
        const chunk = rowsToPush.slice(i, i + CHUNK_SIZE);
        await writeCollectionToSupabase(collection, chunk);
        processed += chunk.length;
        params.onProgress?.({
          collection,
          status: 'running',
          processed,
          total: rowsToPush.length,
        });
      }

      migratedCounts[collection] = rowsToPush.length;
      params.onProgress?.({
        collection,
        status: 'completed',
        processed: rowsToPush.length,
        total: rowsToPush.length,
      });
    } catch (err: any) {
      const message = err?.message || 'Batch upsert failed';
      errors.push({ collection, message });
      params.onProgress?.({
        collection,
        status: 'error',
        processed: 0,
        total: rawRows.length,
        error: message,
      });
    }
  }

  // Sync singleton workspace settings
  for (const sMeta of WORKSPACE_SETTING_KEYS) {
    if (sanitized[sMeta.stateKey] !== undefined) {
      try {
        await supabase.from('workspace_settings').upsert(
          {
            key: sMeta.dbKey,
            updated_by: params.userId || null,
            updated_at: new Date().toISOString(),
            data: sMeta.dbKey === 'daily_send_limit'
              ? { limit: sanitized[sMeta.stateKey] }
              : sanitized[sMeta.stateKey],
          },
          { onConflict: 'key' }
        );
      } catch (err: any) {
        errors.push({ collection: sMeta.dbKey, message: err?.message || 'Settings sync failed' });
      }
    }
  }

  if (runId) {
    await supabase
      .from('workspace_sync_runs')
      .update({
        status: errors.length === 0 ? 'completed' : 'completed_with_errors',
        entity_counts: migratedCounts,
        errors,
        completed_at: new Date().toISOString(),
      })
      .eq('id', runId);
  }

  return {
    runId,
    backupId: backup.id,
    migratedCounts,
    errors,
  };
}

export async function loadWorkspaceFromSupabase(): Promise<{
  connected: boolean;
  snapshot: Record<string, any> | null;
  loadedCollections: number;
  errors: string[];
}> {
  if (!isSupabaseConfigured || !supabase) {
    return { connected: false, snapshot: null, loadedCollections: 0, errors: [] };
  }

  const snapshot: Record<string, any> = {};
  const errors: string[] = [];
  let loadedCollections = 0;

  await Promise.all(
    Object.entries(WORKSPACE_COLLECTION_MAP).map(async ([collection, meta]) => {
      try {
        const rows = await readCollectionFromSupabase(collection);
        if (rows.length > 0) {
          snapshot[collection] = rows;
          loadedCollections += 1;
        }
      } catch (err: any) {
        errors.push(`${collection}: ${err?.message || 'Load failed'}`);
      }
    })
  );

  try {
    const { data: settingsRows } = await supabase.from('workspace_settings').select('key, data');
    if (Array.isArray(settingsRows)) {
      for (const row of settingsRows) {
        const match = WORKSPACE_SETTING_KEYS.find((k) => k.dbKey === row.key);
        if (match && row.data !== undefined && row.data !== null) {
          snapshot[match.stateKey] =
            row.key === 'daily_send_limit' && typeof row.data?.limit === 'number'
              ? row.data.limit
              : row.data;
        }
      }
    }
  } catch (err: any) {
    errors.push(`workspace_settings: ${err?.message || 'Load failed'}`);
  }

  return {
    connected: true,
    snapshot,
    loadedCollections,
    errors,
  };
}

export async function pushSnapshotToSupabaseBackground(
  snapshot: Record<string, any>,
  collectionsToSync?: string[]
): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;

  try {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    const user = sessionData?.session?.user;
    if (!user) return;

    // Match background writes to the same collection boundaries enforced by RLS.
    // The previous whole-workspace loop started with internal collections such as
    // "leads"; a Client was denied there, which aborted the loop before its
    // permitted requests/tickets could be written.
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle();
    if (profileError) throw profileError;
    const role = String(profile?.role || '').toLowerCase();

    let allowedCollections: Set<string>;
    if (role === 'admin' || role === 'account_manager') {
      // Account Manager finance/proposal restrictions remain enforced by RLS.
      // Per-collection error handling below lets other allowed collections sync.
      allowedCollections = new Set(Object.keys(WORKSPACE_COLLECTION_MAP));
    } else if (role === 'developer') {
      allowedCollections = new Set([
        'websiteTemplates',
        'templateSources',
        'websiteProjects',
        'demoSites',
        'demoPins',
        'revealTokens',
        'customVersions',
      ]);
    } else if (role === 'client') {
      // Client RLS allows writes only to records owned by this linked Client.
      allowedCollections = new Set(['requests', 'tickets']);
    } else {
      // Partner, Ads Manager, unknown, and unmapped roles have no
      // mcp_workspace_records write policy. Fail closed.
      allowedCollections = new Set();
    }

    const sanitized = sanitizeSnapshotForPersistence(snapshot);
    const targetCollections = collectionsToSync?.length
      ? collectionsToSync
      : Object.keys(WORKSPACE_COLLECTION_MAP);

    for (const collection of targetCollections) {
      if (!WORKSPACE_COLLECTION_MAP[collection] || !allowedCollections.has(collection)) continue;
      const list = sanitized[collection];
      if (!Array.isArray(list) || list.length === 0) continue;

      // Keep a failure in one restricted collection from blocking later
      // collections that this authenticated role is allowed to write.
      const rows = list.slice(0, 200);
      try {
        await writeCollectionToSupabase(collection, rows);
      } catch (error: any) {
        console.warn(
          `Workspace sync skipped collection "${collection}" for role "${role}":`,
          error?.message || error
        );
      }
    }
  } catch (error: any) {
    console.warn(
      'Workspace background sync could not determine the authenticated write scope:',
      error?.message || error
    );
  }
}

/**
 * Persists one singleton workspace setting to the shared Supabase settings table.
 * Returns false only when Supabase is not configured (local-only development).
 */
export async function saveWorkspaceSettingToSupabase(
  settingKey: string,
  value: unknown
): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;

  const setting = WORKSPACE_SETTING_KEYS.find(
    (item) => item.dbKey === settingKey || item.stateKey === settingKey
  );
  if (!setting) {
    throw new Error(`Unknown workspace setting "${settingKey}".`);
  }

  const { data: sess, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  if (!sess?.session?.user) {
    throw new Error('An authenticated Supabase session is required to save workspace settings.');
  }

  const { error } = await supabase.from('workspace_settings').upsert(
    {
      key: setting.dbKey,
      updated_by: sess.session.user.id,
      updated_at: new Date().toISOString(),
      data: setting.dbKey === 'daily_send_limit' ? { limit: value } : value,
    },
    { onConflict: 'key' }
  );
  if (error) {
    throw new Error(`Unable to save ${setting.label}: ${error.message}`);
  }
  return true;
}

export async function fetchMcpGovernanceOverview(): Promise<{
  connectedApps: any[];
  auditLogs: any[];
  backups: any[];
  syncRuns: any[];
}> {
  if (!isSupabaseConfigured || !supabase) {
    return { connectedApps: [], auditLogs: [], backups: [], syncRuns: [] };
  }

  const [appsRes, auditRes, backupsRes, runsRes] = await Promise.all([
    supabase.from('mcp_connected_apps').select('*').order('created_at', { ascending: false }).limit(50),
    supabase.from('mcp_audit_logs').select('*').order('created_at', { ascending: false }).limit(100),
    supabase
      .from('workspace_backups')
      .select('id, label, source, created_by, entity_counts, created_at')
      .order('created_at', { ascending: false })
      .limit(20),
    supabase.from('workspace_sync_runs').select('*').order('created_at', { ascending: false }).limit(20),
  ]);

  return {
    connectedApps: appsRes.data || [],
    auditLogs: auditRes.data || [],
    backups: backupsRes.data || [],
    syncRuns: runsRes.data || [],
  };
}

export async function revokeMcpConnectedAppRemote(appId: string): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase is not configured.');
  }
  const { data, error } = await supabase.rpc('revoke_mcp_connected_app', { p_app_id: appId });
  if (error) throw new Error(error.message);
  return Boolean(data);
}

export async function getWorkspaceBackupSnapshotRemote(backupId: string): Promise<any | null> {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase is not configured.');
  }
  const { data, error } = await supabase
    .from('workspace_backups')
    .select('*')
    .eq('id', backupId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}
