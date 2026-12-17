import React, { useState, useEffect } from 'react';
import {
  Search,
  ShieldCheck,
} from 'lucide-react';
import {
  getLeadActivities,
  getLeads,
  getMcpAuditLogs,
} from '../data/repo.ts';
import { Lead, LeadActivity } from '../types/index.ts';

interface AuditRow {
  id: string;
  createdAt: string;
  source: 'CRM activity' | 'MCP tool';
  entity: string;
  type: string;
  description: string;
  actor: string;
  status: string;
}

export const AuditLogPage: React.FC = () => {
  const [activities, setActivities] = useState<LeadActivity[]>([]);
  const [mcpAuditLogs, setMcpAuditLogs] = useState<any[]>([]);
  const [leads, setLeads] = useState<Record<string, Lead>>({});
  const [loading, setLoading] = useState(true);
  const [mcpAuditError, setMcpAuditError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    let cancelled = false;

    const loadAuditTrail = async () => {
      setLoading(true);
      const [activityResult, leadResult, mcpResult] = await Promise.allSettled([
        getLeadActivities(),
        getLeads(),
        getMcpAuditLogs(200),
      ]);

      if (cancelled) return;

      if (activityResult.status === 'fulfilled') {
        setActivities(activityResult.value);
      }
      if (leadResult.status === 'fulfilled') {
        const leadMap: Record<string, Lead> = {};
        leadResult.value.forEach((lead) => {
          leadMap[lead.id] = lead;
        });
        setLeads(leadMap);
      }
      if (mcpResult.status === 'fulfilled') {
        setMcpAuditLogs(mcpResult.value);
        setMcpAuditError(null);
      } else {
        setMcpAuditLogs([]);
        setMcpAuditError(
          mcpResult.reason instanceof Error
            ? mcpResult.reason.message
            : 'MCP tool history is unavailable for this account.'
        );
      }
      setLoading(false);
    };

    void loadAuditTrail();
    return () => {
      cancelled = true;
    };
  }, []);

  const auditRows: AuditRow[] = [
    ...activities.map((activity) => ({
      id: activity.id,
      createdAt: activity.createdAt,
      source: 'CRM activity' as const,
      entity: leads[activity.leadId]?.businessName || activity.leadId,
      type: activity.type,
      description: activity.text,
      actor: activity.createdBy,
      status: 'Recorded',
    })),
    ...mcpAuditLogs.map((entry) => ({
      id: `mcp:${entry.id}`,
      createdAt: entry.created_at,
      source: 'MCP tool' as const,
      entity: entry.resource_type
        ? `${entry.resource_type}${entry.resource_id ? ` · ${entry.resource_id}` : ''}`
        : 'Workspace',
      type: `${entry.tool_name} · ${entry.action_type}`,
      description: entry.error_message
        ? `Tool call ended with ${entry.status}: ${entry.error_message}`
        : `Tool call recorded with status: ${entry.status}.`,
      actor: `${entry.actor_email || 'Unknown user'}${entry.actor_role ? ` · ${entry.actor_role}` : ''}`,
      status: entry.status,
    })),
  ].sort((a, b) => {
    const timeA = new Date(a.createdAt).getTime();
    const timeB = new Date(b.createdAt).getTime();
    return (Number.isFinite(timeB) ? timeB : 0) - (Number.isFinite(timeA) ? timeA : 0);
  });

  const filteredRows = auditRows.filter((row) => {
    if (!searchQuery.trim()) return true;
    const query = searchQuery.toLowerCase();
    return (
      row.source.toLowerCase().includes(query) ||
      row.entity.toLowerCase().includes(query) ||
      row.type.toLowerCase().includes(query) ||
      row.description.toLowerCase().includes(query) ||
      row.actor.toLowerCase().includes(query) ||
      row.status.toLowerCase().includes(query)
    );
  });

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-black/5">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-[24px] font-semibold text-[#101828] leading-tight tracking-tight">
              Audit Trail
            </h1>
            <span className="px-2.5 py-0.5 rounded-full border border-black/10 text-[11px] font-medium text-[#6B6B6B] bg-white flex items-center gap-1">
              <ShieldCheck size={12} /> Compliance
            </span>
          </div>
          <p className="text-xs text-[#6B6B6B] mt-1">
            CRM activity and MCP tool invocation history, with actor attribution and outcome.
          </p>
        </div>
      </div>

      <div className="bg-white rounded-[24px] p-4 border border-black/5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#A8A5A5]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search actors, tools, entities, or events..."
            className="w-full bg-[#F4F2F2] rounded-full pl-9 pr-4 py-2 text-xs text-[#111111] placeholder-[#A8A5A5] focus:outline-none focus:ring-1 focus:ring-[#D92D50]"
          />
        </div>

        <div className="text-xs text-[#6B6B6B] text-right">
          <div>{filteredRows.length} visible audit entries</div>
          <div className="text-[10px]">Latest {mcpAuditLogs.length} MCP records available to this account</div>
        </div>
      </div>

      {mcpAuditError && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
          MCP tool audit history could not be loaded: {mcpAuditError}
        </div>
      )}

      <div className="bg-white rounded-[24px] border border-black/5 shadow-xs overflow-hidden">
        <div className="p-5 border-b border-black/5">
          <h2 className="text-sm font-bold text-[#111111]">Unified Activity Stream</h2>
          <p className="text-xs text-[#6B6B6B]">
            CRM events are shown alongside separately stored MCP tool audit records.
          </p>
        </div>

        {loading ? (
          <div className="p-12 text-center text-xs text-[#6B6B6B]">Loading audit stream...</div>
        ) : filteredRows.length === 0 ? (
          <div className="p-12 text-center text-xs text-[#6B6B6B]">No activity events found.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-black/5 bg-[#FAFAFA] text-[#6B6B6B] font-semibold">
                  <th className="py-3 px-5">Timestamp</th>
                  <th className="py-3 px-3">Source</th>
                  <th className="py-3 px-3">Entity / Resource</th>
                  <th className="py-3 px-3">Event / Tool</th>
                  <th className="py-3 px-3">Description</th>
                  <th className="py-3 px-3">Actor</th>
                  <th className="py-3 px-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5">
                {filteredRows.slice(0, 100).map((row) => (
                  <tr key={row.id} className="hover:bg-[#F9F9F9] transition-colors">
                    <td className="py-3.5 px-5 font-mono text-[11px] text-[#6B6B6B] whitespace-nowrap">
                      {Number.isFinite(new Date(row.createdAt).getTime())
                        ? new Date(row.createdAt).toLocaleString()
                        : row.createdAt}
                    </td>
                    <td className="py-3.5 px-3">
                      <span className="px-2 py-0.5 rounded-full bg-[#F4F2F2] font-semibold text-[10px] text-[#444444]">
                        {row.source}
                      </span>
                    </td>
                    <td className="py-3.5 px-3 font-semibold text-[#111111]">
                      {row.entity}
                    </td>
                    <td className="py-3.5 px-3 text-[#344054]">
                      {row.type}
                    </td>
                    <td className="py-3.5 px-3 text-[#111111] min-w-[240px]">
                      {row.description}
                    </td>
                    <td className="py-3.5 px-3 font-medium text-[#344054]">
                      {row.actor}
                    </td>
                    <td className="py-3.5 px-3 text-right">
                      <span className="text-[10px] font-semibold text-[#475467]">{row.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
