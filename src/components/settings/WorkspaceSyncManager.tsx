import React, { useState, useEffect } from 'react';
import {
  Database,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  ShieldCheck,
  ArrowRightLeft,
  History,
} from 'lucide-react';
import { Role } from '../../types/index.ts';
import { normalizeRole } from '../../config/navigation.ts';
import { isSupabaseConfigured } from '../../lib/supabaseClient.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import {
  applyHydratedWorkspaceSnapshot,
  getFullWorkspaceSnapshotForSync,
} from '../../data/repo.ts';
import {
  ConflictStrategy,
  MigrationProgressEvent,
  WorkspaceSyncDiffReport,
  fetchMcpGovernanceOverview,
  getWorkspaceBackupSnapshotRemote,
  inspectWorkspaceSyncDiff,
  migrateWorkspaceToSupabase,
} from '../../lib/workspacePersistence.ts';

interface WorkspaceSyncManagerProps {
  currentRole: Role;
}

export const WorkspaceSyncManager: React.FC<WorkspaceSyncManagerProps> = ({ currentRole }) => {
  const { user } = useAuth();
  const isAdmin = normalizeRole(currentRole) === 'Admin';

  const [diffReport, setDiffReport] = useState<WorkspaceSyncDiffReport | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);

  const [strategy, setStrategy] = useState<ConflictStrategy>('prefer_newer');
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [progressMap, setProgressMap] = useState<Record<string, MigrationProgressEvent>>({});
  const [migrationResult, setMigrationResult] = useState<{
    backupId: string;
    migratedTotal: number;
    errors: Array<{ collection: string; message: string }>;
  } | null>(null);

  const [backups, setBackups] = useState<any[]>([]);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const refreshGovernance = async () => {
    if (!isSupabaseConfigured || !isAdmin) return;
    try {
      const gov = await fetchMcpGovernanceOverview();
      setBackups(gov.backups || []);
    } catch {
      // Ignore if migrations have not been pushed yet
    }
  };

  useEffect(() => {
    refreshGovernance();
  }, [isAdmin]);

  if (!isAdmin) {
    return null;
  }

  const handleInspectDiff = async () => {
    setInspecting(true);
    setInspectError(null);
    setStatusMessage(null);
    try {
      const snapshot = getFullWorkspaceSnapshotForSync();
      const report = await inspectWorkspaceSyncDiff(snapshot);
      setDiffReport(report);
    } catch (err: any) {
      setInspectError(err?.message || 'Unable to inspect workspace diff against Supabase.');
    } finally {
      setInspecting(false);
    }
  };

  const runMigration = async (collectionsToSync?: string[]) => {
    if (!confirmChecked && !collectionsToSync) return;
    setMigrating(true);
    setInspectError(null);
    setStatusMessage(null);

    try {
      const snapshot = getFullWorkspaceSnapshotForSync();
      const res = await migrateWorkspaceToSupabase({
        localSnapshot: snapshot,
        strategy,
        collectionsToSync,
        userId: user?.id,
        onProgress: (ev) => {
          setProgressMap((prev) => ({ ...prev, [ev.collection]: ev }));
        },
      });
      const migratedTotal = Object.values(res.migratedCounts).reduce((s, n) => s + n, 0);
      setMigrationResult({
        backupId: res.backupId,
        migratedTotal,
        errors: res.errors,
      });
      setStatusMessage(
        res.errors.length === 0
          ? `Migrated ${migratedTotal} record(s) to PostgreSQL. Pre-migration backup saved (${res.backupId}). Browser storage was preserved.`
          : `Migrated ${migratedTotal} record(s) with ${res.errors.length} collection error(s). You can retry failed collections below.`
      );
      await refreshGovernance();
      await handleInspectDiff();
    } catch (err: any) {
      setInspectError(err?.message || 'Workspace migration failed.');
    } finally {
      setMigrating(false);
    }
  };

  const handleRollbackBackup = async (backupId: string) => {
    setRollingBackId(backupId);
    setInspectError(null);
    setStatusMessage(null);
    try {
      const backup = await getWorkspaceBackupSnapshotRemote(backupId);
      if (!backup?.snapshot) {
        throw new Error('Backup snapshot payload was not found.');
      }
      applyHydratedWorkspaceSnapshot(backup.snapshot, 'replace');
      setStatusMessage(
        `Rolled back local workspace stores to backup "${backup.label}". Re-run migration if you want PostgreSQL tables updated to this snapshot.`
      );
      await handleInspectDiff();
    } catch (err: any) {
      setInspectError(err?.message || 'Rollback failed.');
    } finally {
      setRollingBackId(null);
    }
  };

  const failedCollections = migrationResult?.errors.map((e) => e.collection) || [];

  return (
    <div className="bg-white rounded-[24px] p-6 border border-black/5 shadow-xs space-y-5">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Database size={18} className="text-[#D92D50]" />
            <h3 className="font-bold text-base text-[#111111]">
              Workspace Data Migration &amp; Sync (PostgreSQL)
            </h3>
          </div>
          <p className="text-xs text-[#6B6B6B] max-w-2xl">
            Inspect browser storage against shared PostgreSQL tables, resolve conflicts by ID, create an automatic pre-migration snapshot, and migrate safely. Browser storage is never wiped automatically.
          </p>
        </div>

        <button
          type="button"
          onClick={handleInspectDiff}
          disabled={!isSupabaseConfigured || inspecting || migrating}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#111111] hover:bg-black text-white text-xs font-bold cursor-pointer disabled:opacity-50"
        >
          <RefreshCw size={14} className={inspecting ? 'animate-spin' : ''} />
          <span>{inspecting ? 'Inspecting...' : 'Inspect Local vs DB Diff'}</span>
        </button>
      </div>

      {!isSupabaseConfigured && (
        <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center gap-2">
          <AlertTriangle size={16} className="shrink-0" />
          <span>
            Supabase environment variables are not configured yet. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY and apply the SQL migrations to enable live PostgreSQL sync.
          </span>
        </div>
      )}

      {inspectError && (
        <div className="p-3.5 rounded-2xl bg-[#FCE9ED] border border-[#D92D50]/20 text-xs text-[#D92D50] font-semibold flex items-center gap-2">
          <AlertTriangle size={16} className="shrink-0" />
          <span>{inspectError}</span>
        </div>
      )}

      {statusMessage && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-semibold flex items-center gap-2">
          <CheckCircle2 size={16} className="shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {diffReport && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-2xl bg-[#F8F7F7] border border-black/5">
              <div className="text-[11px] text-[#6B6B6B] font-semibold">Local Records</div>
              <div className="text-lg font-bold text-[#111111] tabular-nums">{diffReport.totalLocalRecords}</div>
            </div>
            <div className="p-3 rounded-2xl bg-[#F8F7F7] border border-black/5">
              <div className="text-[11px] text-[#6B6B6B] font-semibold">PostgreSQL Records</div>
              <div className="text-lg font-bold text-[#111111] tabular-nums">{diffReport.totalRemoteRecords}</div>
            </div>
            <div className="p-3 rounded-2xl bg-[#F8F7F7] border border-black/5">
              <div className="text-[11px] text-[#6B6B6B] font-semibold">New to DB</div>
              <div className="text-lg font-bold text-emerald-700 tabular-nums">{diffReport.totalNewToRemote}</div>
            </div>
            <div className="p-3 rounded-2xl bg-[#F8F7F7] border border-black/5">
              <div className="text-[11px] text-[#6B6B6B] font-semibold">Diff / Conflicts</div>
              <div className="text-lg font-bold text-amber-700 tabular-nums">{diffReport.totalConflicts}</div>
            </div>
          </div>

          <div className="max-h-64 overflow-y-auto border border-black/10 rounded-2xl divide-y divide-black/5 text-xs">
            {diffReport.collections.map((c) => {
              const prog = progressMap[c.collection];
              return (
                <div key={c.collection} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <div className="font-bold text-[#111111]">{c.collection}</div>
                    <div className="text-[11px] text-[#6B6B6B]">
                      table: <code>{c.table}</code>
                      {c.error ? ` · error: ${c.error}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] tabular-nums">
                    <span>Local: {c.localCount}</span>
                    <span>DB: {c.remoteCount}</span>
                    <span className="text-emerald-700 font-semibold">+{c.newToRemoteCount} new</span>
                    {c.conflictCount > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold">
                        {c.conflictCount} diff
                      </span>
                    )}
                    {prog && (
                      <span className="px-2 py-0.5 rounded-full bg-[#F1EFEF] text-[#111111] font-semibold">
                        {prog.status === 'completed'
                          ? `Synced ${prog.processed}`
                          : prog.status === 'error'
                            ? 'Error'
                            : `${prog.processed}/${prog.total}`}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Conflict Policy + Explicit Confirmation */}
          <div className="p-4 rounded-2xl bg-[#F8F9FB] border border-black/5 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div>
                <div className="font-bold text-xs text-[#111111]">Conflict Resolution Policy</div>
                <div className="text-[11px] text-[#6B6B6B]">
                  Choose how matching record IDs are handled during sync.
                </div>
              </div>
              <select
                value={strategy}
                onChange={(e) => setStrategy(e.target.value as ConflictStrategy)}
                className="text-xs font-semibold px-3 py-2 rounded-xl border border-black/10 bg-white text-[#111111]"
              >
                <option value="prefer_newer">Prefer Newer Timestamp (Recommended)</option>
                <option value="merge_prefer_local">Prefer Local Storage Overwrites</option>
                <option value="skip_existing_remote">Skip Records Already in PostgreSQL</option>
              </select>
            </div>

            <label className="flex items-start gap-2.5 text-xs text-[#111111] cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={confirmChecked}
                onChange={(e) => setConfirmChecked(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-[#D92D50]"
              />
              <span>
                I confirm creating an automatic pre-migration snapshot backup and migrating non-credential workspace records to PostgreSQL. Browser localStorage remains intact.
              </span>
            </label>

            <div className="flex items-center gap-3 flex-wrap pt-1">
              <button
                type="button"
                disabled={!confirmChecked || migrating}
                onClick={() => runMigration()}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-[#D92D50] hover:bg-[#C42447] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                <ArrowRightLeft size={14} />
                <span>{migrating ? 'Migrating...' : 'Create Backup & Migrate to PostgreSQL'}</span>
              </button>

              {failedCollections.length > 0 && (
                <button
                  type="button"
                  disabled={migrating}
                  onClick={() => runMigration(failedCollections)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer"
                >
                  <RotateCcw size={14} />
                  <span>Retry {failedCollections.length} Failed Collection(s)</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Pre-migration Backups & Rollback */}
      {backups.length > 0 && (
        <div className="pt-4 border-t border-black/5 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-bold text-[#111111]">
            <History size={15} className="text-[#6B6B6B]" />
            <span>PostgreSQL Backup Snapshots &amp; Rollback</span>
          </div>
          <div className="divide-y divide-black/5 border border-black/5 rounded-2xl text-xs">
            {backups.slice(0, 6).map((b) => (
              <div key={b.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-[#111111]">{b.label}</div>
                  <div className="text-[11px] text-[#6B6B6B]">
                    {b.source} · {new Date(b.created_at).toLocaleString()}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={rollingBackId === b.id}
                  onClick={() => handleRollbackBackup(b.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-black/15 hover:border-black/30 text-[#111111] font-bold text-[11px] cursor-pointer"
                >
                  <ShieldCheck size={12} />
                  <span>{rollingBackId === b.id ? 'Restoring...' : 'Rollback'}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
