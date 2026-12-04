import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Ban,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Layers,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  Lead,
  WebsiteCampaign,
  WebsiteCampaignPreviewRow,
} from '../../types/index.ts';
import {
  deleteWebsiteCampaign,
  revokeWebsiteCampaign,
  revokeWebsitePreviewLink,
  softDeleteWebsitePreviewLink,
} from '../../data/repo.ts';
import { exportCampaignRowsToCsv } from '../../lib/websiteCampaign.ts';
import { useAuth } from '../../context/AuthContext.tsx';

interface CampaignDetailModalProps {
  campaign: WebsiteCampaign;
  templateName: string;
  leads: Lead[];
  canManage: boolean;
  onClose: () => void;
  onCampaignMutated: () => Promise<void>;
  onCampaignDeleted: (campaignId: string) => Promise<void> | void;
  onNotify?: (msg: string) => void;
}

export const CampaignDetailModal: React.FC<CampaignDetailModalProps> = ({
  campaign,
  templateName,
  leads,
  canManage,
  onClose,
  onCampaignMutated,
  onCampaignDeleted,
  onNotify,
}) => {
  const { profile } = useAuth();
  const actorName = profile?.display_name || (profile as any)?.name || 'Admin';

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'Active' | 'Expired' | 'Revoked'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyRowId, setBusyRowId] = useState<string | null>(null);
  const [confirmRowDeleteId, setConfirmRowDeleteId] = useState<string | null>(null);

  const [confirmAction, setConfirmAction] = useState<'revoke_all' | 'delete_campaign' | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return campaign.items.filter((row) => {
      if (statusFilter !== 'all' && row.status !== statusFilter) return false;
      if (q) {
        const bName = (row.leadSnapshot?.business_name || row.label || '').toLowerCase();
        const city = (row.leadSnapshot?.city || '').toLowerCase();
        const niche = (row.leadSnapshot?.niche || '').toLowerCase();
        const slug = (row.slug || '').toLowerCase();
        if (!bName.includes(q) && !city.includes(q) && !niche.includes(q) && !slug.includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [campaign.items, searchQuery, statusFilter]);

  const formatDate = (iso?: string | null) => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleDateString();
  };

  const formatDateTime = (iso?: string | null) => {
    if (!iso) return 'Never';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return 'Never';
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const handleCopyLink = async (url: string, id: string) => {
    if (!url) return;
    setActionError(null);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((prev) => (prev === id ? null : prev));
      }, 2200);
      onNotify?.('Preview link copied to clipboard.');
    } catch {
      setActionError('Clipboard copy failed. Copy the link address directly.');
    }
  };

  const handleExportCsv = () => {
    setActionError(null);
    const csvContent = exportCampaignRowsToCsv(campaign.items, leads);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const safeName =
      campaign.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'website-campaign';
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify?.(`Exported ${campaign.items.length} row${campaign.items.length === 1 ? '' : 's'} to CSV.`);
  };

  const handleRevokeRow = async (row: WebsiteCampaignPreviewRow) => {
    if (!canManage) return;
    setActionError(null);
    setBusyRowId(row.id);
    try {
      await revokeWebsitePreviewLink(row.id, undefined, actorName);
      await onCampaignMutated();
      onNotify?.(`Revoked preview link for "${row.leadSnapshot?.business_name || row.label}".`);
    } catch (err: any) {
      setActionError(err?.message || 'Failed to revoke preview link.');
    } finally {
      setBusyRowId(null);
    }
  };

  const handleDeleteRow = async (row: WebsiteCampaignPreviewRow) => {
    if (!canManage) return;
    setActionError(null);
    setBusyRowId(row.id);
    try {
      await softDeleteWebsitePreviewLink(row.id, undefined, actorName);
      setConfirmRowDeleteId(null);
      await onCampaignMutated();
      onNotify?.(`Deleted preview link for "${row.leadSnapshot?.business_name || row.label}".`);
    } catch (err: any) {
      setActionError(err?.message || 'Failed to delete preview link.');
    } finally {
      setBusyRowId(null);
    }
  };

  const handleConfirmRevokeAll = async () => {
    if (!canManage) return;
    setActionError(null);
    setActionSuccess(null);
    setBulkBusy(true);
    try {
      const revokedCount = await revokeWebsiteCampaign(campaign.id, actorName);
      setConfirmAction(null);
      await onCampaignMutated();
      const countLabel = `${revokedCount} ${revokedCount === 1 ? 'link' : 'links'} revoked`;
      setActionSuccess(countLabel);
      onNotify?.(countLabel);
    } catch (err: any) {
      setActionError(err?.message || 'Failed to revoke campaign.');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleConfirmDeleteCampaign = async () => {
    if (!canManage) return;
    setActionError(null);
    setActionSuccess(null);
    setBulkBusy(true);
    try {
      await deleteWebsiteCampaign(campaign.id, actorName);
      setConfirmAction(null);
      await onCampaignDeleted(campaign.id);
      onNotify?.(`Deleted campaign "${campaign.name}".`);
    } catch (err: any) {
      setActionError(err?.message || 'Failed to delete campaign.');
    } finally {
      setBulkBusy(false);
    }
  };

  const statusBadgeClass =
    campaign.status === 'Revoked'
      ? 'bg-red-100 text-red-800 border-red-200'
      : campaign.status === 'Partly revoked'
      ? 'bg-amber-100 text-amber-800 border-amber-200'
      : campaign.status === 'Expired'
      ? 'bg-gray-100 text-gray-700 border-gray-200'
      : 'bg-emerald-100 text-emerald-800 border-emerald-200';

  const hasRevocableLinks = campaign.items.some((r) => r.status !== 'Revoked');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-white rounded-2xl w-full max-w-6xl h-[90vh] flex flex-col shadow-2xl overflow-hidden border border-black/10">
        {/* Header */}
        <div className="px-6 py-4 border-b border-black/10 bg-[#FAFBFD] flex items-start justify-between gap-4 flex-wrap">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Layers size={18} className="text-[#D92D50]" />
              <h3 className="text-base font-bold text-[#101828]">{campaign.name}</h3>
              {campaign.isDemo && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                  Test
                </span>
              )}
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusBadgeClass}`}>
                {campaign.status}
              </span>
            </div>
            <div className="text-xs text-[#667085] flex items-center gap-2 flex-wrap">
              <span>Template: <strong className="text-[#101828]">{templateName}</strong></span>
              <span>&middot;</span>
              <span>{campaign.itemCount} website{campaign.itemCount === 1 ? '' : 's'}</span>
              <span>&middot;</span>
              <span>Created {formatDate(campaign.createdAt)}</span>
              <span>&middot;</span>
              <span>Expires {formatDate(campaign.expiresAt)}</span>
              <span>&middot;</span>
              <span className="inline-flex items-center gap-1">
                <Eye size={12} />
                <span>{campaign.totalViews} total views</span>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={campaign.items.length === 0}
              className="px-3 py-1.5 rounded-lg bg-[#101828] hover:bg-black text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Download size={13} />
              <span>Export CSV</span>
            </button>

            {canManage && hasRevocableLinks && (
              <button
                type="button"
                onClick={() => {
                  setActionError(null);
                  setActionSuccess(null);
                  setConfirmAction('revoke_all');
                }}
                disabled={bulkBusy}
                className="px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Ban size={13} />
                <span>Revoke all</span>
              </button>
            )}

            {canManage && (
              <button
                type="button"
                onClick={() => {
                  setActionError(null);
                  setActionSuccess(null);
                  setConfirmAction('delete_campaign');
                }}
                disabled={bulkBusy}
                className="px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Trash2 size={13} />
                <span>Delete campaign</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-black/5 text-[#667085] hover:text-[#101828] cursor-pointer"
              aria-label="Close campaign detail"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* In-app Confirmation Bar (never window.confirm) */}
        {confirmAction && (
          <div className="px-6 py-3 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-3 flex-wrap">
            <div className="text-xs text-amber-950 font-semibold">
              {confirmAction === 'revoke_all'
                ? `Revoke all active preview links in "${campaign.name}"? Visitors will no longer be able to open any site in this campaign.`
                : `Soft-delete campaign "${campaign.name}" and all of its preview links? It will be removed from the Projects list.`}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => setConfirmAction(null)}
                className="px-3 py-1.5 rounded-lg border border-black/15 bg-white text-xs font-semibold text-[#344054] hover:bg-black/5 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                onClick={
                  confirmAction === 'revoke_all'
                    ? handleConfirmRevokeAll
                    : handleConfirmDeleteCampaign
                }
                className="px-3 py-1.5 rounded-lg bg-[#D92D50] hover:bg-[#C42447] text-white text-xs font-bold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {bulkBusy && <RefreshCw size={12} className="animate-spin" />}
                <span>
                  {confirmAction === 'revoke_all' ? 'Confirm revoke all' : 'Confirm delete campaign'}
                </span>
              </button>
            </div>
          </div>
        )}

        {actionSuccess && (
          <div className="mx-6 mt-4 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold">
              <Check size={14} className="text-emerald-700 shrink-0" />
              <span>{actionSuccess}</span>
            </div>
            <button
              type="button"
              onClick={() => setActionSuccess(null)}
              className="text-emerald-700 hover:text-emerald-900 p-0.5 rounded cursor-pointer"
              aria-label="Dismiss status message"
            >
              <X size={13} />
            </button>
          </div>
        )}

        {actionError && (
          <div className="mx-6 mt-4 p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-start gap-2">
            <AlertCircle size={14} className="text-red-600 shrink-0 mt-0.5" />
            <span>{actionError}</span>
          </div>
        )}

        {/* Filter Bar */}
        <div className="px-6 py-3 border-b border-black/5 flex items-center justify-between gap-3 flex-wrap bg-white">
          <div className="flex items-center gap-2.5 flex-1 min-w-[240px]">
            <div className="relative flex-1 max-w-sm">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#667085]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search business, city, or slug..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-black/10 text-xs text-[#101828] focus:border-[#D92D50] focus:outline-none"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="px-3 py-1.5 rounded-lg border border-black/10 bg-white text-xs text-[#101828] focus:border-[#D92D50] focus:outline-none"
            >
              <option value="all">All statuses ({campaign.items.length})</option>
              <option value="Active">Active ({campaign.activeCount})</option>
              <option value="Expired">Expired ({campaign.expiredCount})</option>
              <option value="Revoked">Revoked ({campaign.revokedCount})</option>
            </select>
          </div>

          <span className="text-[11px] text-[#667085]">
            Showing {filteredItems.length} of {campaign.items.length} website{campaign.items.length === 1 ? '' : 's'}
          </span>
        </div>

        {/* Table */}
        <div className="flex-1 overflow-auto p-6 bg-white">
          {campaign.items.length === 0 ? (
            <div className="p-12 rounded-2xl border border-dashed border-black/10 bg-[#FAFBFD] text-center space-y-2">
              <Layers size={28} className="mx-auto text-[#98A2B3]" />
              <div className="text-xs font-bold text-[#101828]">No websites in this campaign</div>
              <p className="text-[11px] text-[#667085]">
                All preview links in this campaign have been deleted or none were returned.
              </p>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="p-12 rounded-2xl border border-dashed border-black/10 bg-[#FAFBFD] text-center space-y-2">
              <Search size={24} className="mx-auto text-[#98A2B3]" />
              <div className="text-xs font-bold text-[#101828]">No matching websites</div>
              <p className="text-[11px] text-[#667085]">
                Clear your search or status filter to view all generated sites.
              </p>
            </div>
          ) : (
            <div className="border border-black/10 rounded-xl overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#FAFBFD] border-b border-black/10 text-[11px] text-[#667085]">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Business Name</th>
                    <th className="px-4 py-2.5 font-semibold">City</th>
                    <th className="px-4 py-2.5 font-semibold">Link</th>
                    <th className="px-4 py-2.5 font-semibold">Views</th>
                    <th className="px-4 py-2.5 font-semibold">Last Viewed</th>
                    <th className="px-4 py-2.5 font-semibold">Status</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/5">
                  {filteredItems.map((row) => {
                    const businessName = row.leadSnapshot?.business_name || row.label || 'Untitled';
                    const city = row.leadSnapshot?.city || '—';
                    const niche = row.leadSnapshot?.niche || '';
                    const isBusy = busyRowId === row.id;
                    const isRevoked = row.status === 'Revoked';
                    const isConfirmDelete = confirmRowDeleteId === row.id;

                    const rowStatusCls =
                      row.status === 'Revoked'
                        ? 'bg-red-100 text-red-800'
                        : row.status === 'Expired'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-emerald-100 text-emerald-800';

                    return (
                      <tr key={row.id} className="hover:bg-[#FAFBFD]">
                        <td className="px-4 py-2.5">
                          <div className="font-bold text-[#101828]">{businessName}</div>
                          {niche && <div className="text-[11px] text-[#667085]">{niche}</div>}
                        </td>
                        <td className="px-4 py-2.5 text-[#475467]">{city}</td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="px-2 py-0.5 rounded bg-[#FAFBFD] border border-black/10 font-mono text-[11px] text-[#101828]">
                              {row.slug ? `/${row.slug}` : '—'}
                            </span>
                            {row.previewUrl && !isRevoked && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleCopyLink(row.previewUrl!, row.id)}
                                  className={`px-2 py-0.5 rounded border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                                    copiedId === row.id
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                                      : 'bg-white text-[#344054] border-black/10 hover:bg-black/5'
                                  }`}
                                >
                                  {copiedId === row.id ? <Check size={11} /> : <Copy size={11} />}
                                  <span>{copiedId === row.id ? 'Copied' : 'Copy link'}</span>
                                </button>
                                <a
                                  href={row.previewUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="px-2 py-0.5 rounded border border-black/10 bg-white hover:bg-black/5 text-[11px] font-semibold text-[#344054] inline-flex items-center gap-1"
                                >
                                  <ExternalLink size={11} />
                                  <span>Open</span>
                                </a>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[#101828]">{row.viewCount}</td>
                        <td className="px-4 py-2.5 text-[#475467] whitespace-nowrap">
                          {formatDateTime(row.lastViewedAt)}
                        </td>
                        <td className="px-4 py-2.5">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${rowStatusCls}`}>
                            {row.status}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          {canManage && (
                            <div className="inline-flex items-center gap-1.5">
                              {!isRevoked && !isConfirmDelete && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleRevokeRow(row)}
                                  className="px-2 py-1 rounded-lg border border-black/10 bg-white text-[11px] font-semibold text-[#344054] hover:text-amber-800 hover:bg-amber-50 hover:border-amber-200 cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                                >
                                  <Ban size={11} />
                                  <span>Revoke</span>
                                </button>
                              )}

                              {isConfirmDelete ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => setConfirmRowDeleteId(null)}
                                    className="px-2 py-1 rounded border border-black/10 bg-white text-[11px] font-semibold text-[#475467] cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleDeleteRow(row)}
                                    className="px-2 py-1 rounded bg-[#D92D50] text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                  >
                                    Confirm
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setConfirmRowDeleteId(row.id)}
                                  title="Soft delete preview link"
                                  className="p-1.5 rounded-lg text-[#667085] hover:text-red-600 hover:bg-red-50 cursor-pointer disabled:opacity-50"
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
