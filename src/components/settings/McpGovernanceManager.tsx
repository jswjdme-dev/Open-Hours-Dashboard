import React, { useEffect, useState } from 'react';
import {
  Shield,
  Copy,
  Check,
  RefreshCw,
  Ban,
  CheckCircle2,
  AlertTriangle,
  Activity,
  KeyRound,
} from 'lucide-react';
import { Role } from '../../types/index.ts';
import { normalizeRole } from '../../config/navigation.ts';
import { isSupabaseConfigured } from '../../lib/supabaseClient.ts';
import {
  fetchMcpGovernanceOverview,
  revokeMcpConnectedAppRemote,
} from '../../lib/workspacePersistence.ts';

interface McpGovernanceManagerProps {
  currentRole: Role;
}

export const McpGovernanceManager: React.FC<McpGovernanceManagerProps> = ({ currentRole }) => {
  const isAdmin = normalizeRole(currentRole) === 'Admin';
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connectedApps, setConnectedApps] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const supabaseUrl =
    (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_URL) || '';
  const mcpEndpointUrl = supabaseUrl
    ? `${String(supabaseUrl).replace(/\/+$/, '')}/functions/v1/mcp`
    : '<VITE_SUPABASE_URL>/functions/v1/mcp';
  const metadataUrl = `${mcpEndpointUrl}/.well-known/oauth-protected-resource`;

  const loadGovernance = async () => {
    if (!isSupabaseConfigured || !isAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchMcpGovernanceOverview();
      setConnectedApps(data.connectedApps);
      setAuditLogs(data.auditLogs);
    } catch (err: any) {
      setError(err?.message || 'Unable to load MCP governance logs.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadGovernance();
  }, [isAdmin]);

  if (!isAdmin) {
    return null;
  }

  const handleCopy = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    });
  };

  const handleRevoke = async (appId: string) => {
    setRevokingId(appId);
    setError(null);
    try {
      await revokeMcpConnectedAppRemote(appId);
      await loadGovernance();
    } catch (err: any) {
      setError(err?.message || 'Failed to revoke OAuth application.');
    } finally {
      setRevokingId(null);
    }
  };

  const filteredLogs = auditLogs.filter(
    (log) => statusFilter === 'all' || log.status === statusFilter
  );

  return (
    <div className="space-y-6">
      {/* Connector Endpoints & Setup Checklist */}
      <div className="bg-white rounded-[24px] p-6 border border-black/5 shadow-xs space-y-4">
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div>
            <h3 className="font-bold text-base text-[#111111] flex items-center gap-2">
              <Shield size={18} className="text-[#D92D50]" />
              <span>Remote MCP Server &amp; OAuth 2.1 Connector</span>
            </h3>
            <p className="text-xs text-[#6B6B6B] mt-0.5">
              Connect ChatGPT or an MCP client using OAuth 2.1 + PKCE with Supabase Auth. Every request runs under the signed-in user&apos;s PostgreSQL RLS policy.
            </p>
          </div>
          <button
            type="button"
            onClick={loadGovernance}
            disabled={!isSupabaseConfigured || loading}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#111111] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            <span>Refresh</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="p-3.5 rounded-2xl bg-[#F8F9FB] border border-black/5 space-y-1.5">
            <div className="font-bold text-[#111111]">Streamable HTTP MCP Endpoint</div>
            <div className="flex items-center gap-2">
              <code className="flex-1 truncate px-2.5 py-1.5 rounded-xl bg-white border border-black/10 text-[11px]">
                {mcpEndpointUrl}
              </code>
              <button
                type="button"
                onClick={() => handleCopy('mcp', mcpEndpointUrl)}
                className="px-2.5 py-1.5 rounded-xl bg-[#111111] text-white text-[11px] font-bold cursor-pointer"
              >
                {copiedKey === 'mcp' ? <Check size={12} /> : <Copy size={12} />}
              </button>
            </div>
          </div>

          <div className="p-3.5 rounded-2xl bg-[#F8F9FB] border border-black/5 space-y-1.5">
            <div className="font-bold text-[#111111]">RFC 9728 OAuth Protected Resource Metadata</div>
            <div className="flex items-center gap-2">
              <code className="flex-1 truncate px-2.5 py-1.5 rounded-xl bg-white border border-black/10 text-[11px]">
                {metadataUrl}
              </code>
              <button
                type="button"
                onClick={() => handleCopy('meta', metadataUrl)}
                className="px-2.5 py-1.5 rounded-xl bg-[#111111] text-white text-[11px] font-bold cursor-pointer"
              >
                {copiedKey === 'meta' ? <Check size={12} /> : <Copy size={12} />}
              </button>
            </div>
          </div>
        </div>

        {!isSupabaseConfigured && (
          <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center gap-2">
            <AlertTriangle size={15} />
            <span>Supabase environment variables are not configured in this browser session.</span>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-2xl bg-[#FCE9ED] border border-[#D92D50]/20 text-xs text-[#D92D50] font-semibold flex items-center gap-2">
            <AlertTriangle size={15} />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Connected OAuth Applications */}
      <div className="bg-white rounded-[24px] p-6 border border-black/5 shadow-xs space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound size={17} className="text-[#D92D50]" />
          <h4 className="font-bold text-sm text-[#111111]">Connected OAuth Applications</h4>
        </div>

        {connectedApps.length === 0 ? (
          <div className="text-xs text-[#6B6B6B] py-4 text-center bg-[#F8F7F7] rounded-2xl border border-black/5">
            No OAuth MCP client sessions recorded yet.
          </div>
        ) : (
          <div className="divide-y divide-black/5 border border-black/5 rounded-2xl text-xs">
            {connectedApps.map((app) => (
              <div key={app.id} className="p-3.5 flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <div className="font-bold text-[#111111] flex items-center gap-2">
                    <span>{app.client_name || app.client_id}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        app.status === 'active'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-[#FCE9ED] text-[#D92D50]'
                      }`}
                    >
                      {app.status}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#6B6B6B] mt-0.5">
                    Client ID: <code>{app.client_id}</code> · Scopes:{' '}
                    {Array.isArray(app.scopes) && app.scopes.length > 0 ? app.scopes.join(', ') : 'default'}
                    {app.last_used_at ? ` · Last used: ${new Date(app.last_used_at).toLocaleString()}` : ''}
                  </div>
                </div>
                {app.status === 'active' && (
                  <button
                    type="button"
                    disabled={revokingId === app.id}
                    onClick={() => handleRevoke(app.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#FCE9ED] hover:bg-[#D92D50] hover:text-white text-[#D92D50] text-xs font-bold transition-colors cursor-pointer"
                  >
                    <Ban size={13} />
                    <span>{revokingId === app.id ? 'Revoking...' : 'Revoke Access'}</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* MCP Tool Execution Audit Log */}
      <div className="bg-white rounded-[24px] p-6 border border-black/5 shadow-xs space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2">
            <Activity size={17} className="text-[#D92D50]" />
            <h4 className="font-bold text-sm text-[#111111]">
              MCP Tool Execution Audit Log
            </h4>
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="text-xs font-semibold px-3 py-1.5 rounded-xl border border-black/10 bg-[#F8F9FB] text-[#111111]"
          >
            <option value="all">All Statuses</option>
            <option value="success">Success</option>
            <option value="denied">Denied (RBAC)</option>
            <option value="validation_error">Validation Error</option>
            <option value="error">Execution Error</option>
          </select>
        </div>

        {filteredLogs.length === 0 ? (
          <div className="text-xs text-[#6B6B6B] py-4 text-center bg-[#F8F7F7] rounded-2xl border border-black/5">
            No MCP execution events logged yet.
          </div>
        ) : (
          <div className="max-h-96 overflow-y-auto divide-y divide-black/5 border border-black/5 rounded-2xl text-xs">
            {filteredLogs.map((log) => (
              <div key={log.id} className="p-3.5 space-y-1">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-[#111111]">{log.tool_name}</span>
                    <span className="px-2 py-0.5 rounded-full bg-[#F1EFEF] text-[#344054] text-[10px] font-semibold">
                      {log.action_type}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold inline-flex items-center gap-1 ${
                        log.status === 'success'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-[#FCE9ED] text-[#D92D50]'
                      }`}
                    >
                      {log.status === 'success' && <CheckCircle2 size={10} />}
                      <span>{log.status}</span>
                    </span>
                  </div>
                  <span className="text-[11px] text-[#6B6B6B]">
                    {log.actor_email || log.actor_user_id} ({log.actor_role}) ·{' '}
                    {new Date(log.created_at).toLocaleString()}
                  </span>
                </div>
                {log.error_message && (
                  <div className="text-[11px] text-[#D92D50] font-medium">{log.error_message}</div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
