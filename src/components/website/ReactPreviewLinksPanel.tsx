import React, { useState, useEffect, useCallback, useId } from 'react';
import {
  Link as LinkIcon,
  Copy,
  Check,
  RefreshCw,
  Ban,
  Trash2,
  AlertTriangle,
  AlertCircle,
  ExternalLink,
  Clock,
  Eye,
} from 'lucide-react';
import { Role, WebsitePreviewLink } from '../../types/index.ts';
import {
  getWebsiteStudioSettings,
  createWebsitePreviewLink,
  listWebsitePreviewLinksWithMeta,
  revokeWebsitePreviewLink,
  softDeleteWebsitePreviewLink,
} from '../../data/repo.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import { normalizeRole } from '../../config/navigation.ts';

interface ReactPreviewLinksPanelProps {
  projectId?: string;
  projectLabel: string;
  alternateLabels?: string[];
  templateKey: string;
  templatePreviewUrl: string;
  outboundConfig: Record<string, any>;
  currentRole?: Role;
  compact?: boolean;
  refreshKey?: number;
  onLinksChanged?: () => void;
  onNotify?: (msg: string) => void;
}

const SLUG_PRIVACY_NOTICE =
  'The address is based on the business name. Anyone who guesses it can view this page until it expires, so never put private data in the website content.';

function slugifyPreviewLabel(value: string): string {
  const slug = String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return slug.length >= 3 ? slug : 'website';
}

export const ReactPreviewLinksPanel: React.FC<ReactPreviewLinksPanelProps> = ({
  projectId,
  projectLabel,
  alternateLabels = [],
  templateKey,
  templatePreviewUrl,
  outboundConfig,
  currentRole,
  compact = false,
  refreshKey = 0,
  onLinksChanged,
  onNotify,
}) => {
  const daysInputId = useId();
  const customSlugInputId = useId();
  const { profile } = useAuth();
  const resolvedRole = normalizeRole(currentRole ?? profile?.role ?? 'Admin');
  const suggestedSlug = slugifyPreviewLabel(
    String(
      outboundConfig?.details?.businessName ||
      outboundConfig?.details?.logoText ||
      outboundConfig?.details?.hero?.title ||
      outboundConfig?.businessName ||
      projectLabel ||
      ''
    )
  );
  const canManageFullLink = resolvedRole === 'Admin' || resolvedRole === 'Account Manager';

  const [daysInput, setDaysInput] = useState<string>('');
  const [customSlugInput, setCustomSlugInput] = useState<string>('');
  const [defaultDaysLoaded, setDefaultDaysLoaded] = useState<boolean>(false);

  const [links, setLinks] = useState<WebsitePreviewLink[]>([]);
  const [loadingList, setLoadingList] = useState<boolean>(false);
  const [listError, setListError] = useState<string | null>(null);
  const [tokenFallbackWarning, setTokenFallbackWarning] = useState<string | null>(null);

  const [creating, setCreating] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

  // Memory-only fallback URLs for links created during this session if SELECT omits token column
  const [sessionUrlsById, setSessionUrlsById] = useState<Record<string, string>>({});
  const [justCreated, setJustCreated] = useState<{
    id: string;
    url: string;
    slug?: string | null;
    expiresAt: string;
  } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Load default lifetime days from Website Studio Settings (never hardcoded)
  useEffect(() => {
    let active = true;
    getWebsiteStudioSettings()
      .then((settings) => {
        if (!active) return;
        if (typeof settings.demoLifetimeDays === 'number' && !isNaN(settings.demoLifetimeDays)) {
          setDaysInput(String(settings.demoLifetimeDays));
        }
        setDefaultDaysLoaded(true);
      })
      .catch(() => {
        if (active) setDefaultDaysLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const loadLinks = useCallback(async () => {
    if (!templateKey) {
      setLinks([]);
      setTokenFallbackWarning(null);
      return;
    }
    setLoadingList(true);
    setListError(null);
    setTokenFallbackWarning(null);
    try {
      const labels = Array.from(
        new Set(
          [projectLabel, ...alternateLabels]
            .map((l) => (l || '').trim())
            .filter(Boolean)
        )
      );
      const res = await listWebsitePreviewLinksWithMeta({
        templateKey,
        labels: labels.length > 0 ? labels : undefined,
        templatePreviewUrl,
      });
      setLinks(res.links);
      if (res.tokenSelectFallbackWarning) {
        setTokenFallbackWarning(res.tokenSelectFallbackWarning);
      }
    } catch (err: any) {
      setListError(err?.message || 'Unable to load hosted preview links.');
      setLinks([]);
    } finally {
      setLoadingList(false);
    }
  }, [templateKey, projectLabel, templatePreviewUrl, alternateLabels.join('|')]);

  useEffect(() => {
    loadLinks();
  }, [loadLinks, refreshKey]);

  const handleCopyUrl = async (url: string, keyId: string) => {
    if (!canManageFullLink || !url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(keyId);
      setTimeout(() => {
        setCopiedId((prev) => (prev === keyId ? null : prev));
      }, 2200);
      onNotify?.('Preview link copied to clipboard.');
    } catch {
      setActionError('Clipboard access failed. Try copying the link from the field directly.');
    }
  };

  const handleCreatePreviewLink = async () => {
    if (!canManageFullLink) return;
    setActionError(null);

    const parsedDays = parseInt(daysInput, 10);
    if (!daysInput.trim() || isNaN(parsedDays) || parsedDays < 1 || parsedDays > 365) {
      setActionError('Enter a link lifetime between 1 and 365 days.');
      return;
    }

    const effectiveLabel = (projectLabel || '').trim() || 'Website Concept';
    const trimmedCustomSlug = customSlugInput.trim().toLowerCase();

    setCreating(true);
    try {
      const result = await createWebsitePreviewLink({
        config: outboundConfig,
        label: effectiveLabel,
        templateKey,
        templatePreviewUrl,
        days: parsedDays,
        projectId,
        slug: trimmedCustomSlug || suggestedSlug,
      });

      // Keep URL in memory only (never localStorage/audit log)
      setSessionUrlsById((prev) => ({
        ...prev,
        [result.link.id]: result.previewUrl,
      }));
      setJustCreated({
        id: result.link.id,
        url: result.previewUrl,
        slug: result.slug ?? result.link.slug ?? null,
        expiresAt: result.expiresAt,
      });
      setCustomSlugInput('');

      setLinks((prev) => [
        result.link,
        ...prev.filter((item) => item.id !== result.link.id),
      ]);
      setListError(null);
      onNotify?.('Hosted preview link created.');
      onLinksChanged?.();

      // Refresh rows from Supabase (including token) cleanly
      try {
        const labels = Array.from(
          new Set(
            [effectiveLabel, projectLabel, ...alternateLabels]
              .map((l) => (l || '').trim())
              .filter(Boolean)
          )
        );
        const refreshed = await listWebsitePreviewLinksWithMeta({
          templateKey,
          labels: labels.length > 0 ? labels : undefined,
          templatePreviewUrl,
        });
        if (refreshed.links.length > 0) {
          setLinks(refreshed.links);
        }
        if (refreshed.tokenSelectFallbackWarning) {
          setTokenFallbackWarning(refreshed.tokenSelectFallbackWarning);
        }
      } catch {
        // Keep created row in state if refresh encounters transient error
      }
    } catch (err: any) {
      setActionError(err?.message || 'Failed to create hosted preview link.');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (linkId: string) => {
    if (!canManageFullLink) return;
    setActionError(null);
    setActionBusyId(linkId);
    try {
      const updated = await revokeWebsitePreviewLink(linkId, projectId);
      setLinks((prev) => prev.map((item) => (item.id === linkId ? updated : item)));
      if (justCreated?.id === linkId) {
        setJustCreated(null);
      }
      onNotify?.('Hosted preview link revoked.');
      onLinksChanged?.();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to revoke hosted preview link.');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleDelete = async (linkId: string) => {
    if (!canManageFullLink) return;
    setActionError(null);
    setActionBusyId(linkId);
    try {
      await softDeleteWebsitePreviewLink(linkId, projectId);
      setLinks((prev) => prev.filter((item) => item.id !== linkId));
      setSessionUrlsById((prev) => {
        const next = { ...prev };
        delete next[linkId];
        return next;
      });
      if (justCreated?.id === linkId) {
        setJustCreated(null);
      }
      onNotify?.('Hosted preview link deleted.');
      onLinksChanged?.();
    } catch (err: any) {
      setActionError(err?.message || 'Failed to delete hosted preview link.');
    } finally {
      setActionBusyId(null);
    }
  };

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

  return (
    <div className={`${compact ? 'p-3 space-y-3' : 'p-4 space-y-4'} bg-white rounded-xl border border-black/10`}>
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div>
          <h5 className="text-xs font-bold text-[#101828] flex items-center gap-1.5">
            <LinkIcon size={14} className="text-[#D92D50]" />
            <span>Hosted Preview Links (Supabase)</span>
          </h5>
          {!compact && (
            <p className="text-[11px] text-[#667085] mt-0.5">
              {canManageFullLink
                ? 'Create a shareable live URL from your current React template configuration.'
                : 'View hosted preview link status and view activity for this project.'}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={loadLinks}
          disabled={loadingList}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-black/10 text-[11px] font-semibold text-[#344054] hover:bg-black/5 transition-all cursor-pointer disabled:opacity-50"
          title="Refresh preview links"
        >
          <RefreshCw size={11} className={loadingList ? 'animate-spin' : ''} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Create Action Row (Admin & Account Manager only) */}
      {canManageFullLink && (
        <div className={`${compact ? 'p-2.5 gap-2' : 'p-3 gap-3'} bg-[#FAFBFD] rounded-xl border border-black/10 flex items-end flex-wrap`}>
          <div className={`${compact ? 'w-20' : 'w-28'} space-y-1`}>
            <label
              htmlFor={daysInputId}
              className="text-[11px] font-bold text-[#344054] block"
            >
              Expires (days)
            </label>
            <input
              id={daysInputId}
              type="number"
              min={1}
              max={365}
              value={daysInput}
              onChange={(e) => setDaysInput(e.target.value)}
              disabled={!defaultDaysLoaded || creating}
              placeholder="Days"
              className="w-full px-2.5 py-1.5 rounded-lg border border-black/10 bg-white text-xs text-[#101828] focus:border-[#D92D50] focus:outline-none"
            />
          </div>

          <div className={`${compact ? 'min-w-[130px] flex-1' : 'min-w-[160px] flex-1'} space-y-1`}>
            <label
              htmlFor={customSlugInputId}
              className="text-[11px] font-bold text-[#344054] block"
            >
              Custom slug (optional)
            </label>
            <input
              id={customSlugInputId}
              type="text"
              value={customSlugInput}
              onChange={(e) => setCustomSlugInput(e.target.value)}
              disabled={creating}
              placeholder={suggestedSlug}
              className="w-full px-2.5 py-1.5 rounded-lg border border-black/10 bg-white text-xs font-mono text-[#101828] placeholder:font-sans focus:border-[#D92D50] focus:outline-none"
            />
            <p className="text-[10px] text-[#667085]">
              Suggested slug: <span className="font-mono font-semibold">/{suggestedSlug}</span> (created when you click the button)
            </p>
          </div>

          <button
            type="button"
            onClick={handleCreatePreviewLink}
            disabled={creating || !defaultDaysLoaded || !templatePreviewUrl}
            className="flex-1 min-w-[150px] py-2 px-3 rounded-xl bg-[#D92D50] hover:bg-[#C42447] text-white text-xs font-bold transition-all shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
          >
            <LinkIcon size={13} />
            <span>{creating ? 'Creating...' : 'Create preview link'}</span>
          </button>
        </div>
      )}

      {!templatePreviewUrl && canManageFullLink && (
        <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] flex items-start gap-2">
          <AlertTriangle size={14} className="text-amber-700 shrink-0 mt-0.5" />
          <span>Template preview URL is not configured on this template.</span>
        </div>
      )}

      {tokenFallbackWarning && (
        <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] flex items-start gap-2">
          <AlertTriangle size={14} className="text-amber-700 shrink-0 mt-0.5" />
          <span>{tokenFallbackWarning}</span>
        </div>
      )}

      {actionError && (
        <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-[11px] flex items-start gap-2">
          <AlertCircle size={14} className="text-red-600 shrink-0 mt-0.5" />
          <span>{actionError}</span>
        </div>
      )}

      {/* Newly Created Link Banner (full URL, Copy, Open shown only to Admin & Account Manager) */}
      {justCreated && canManageFullLink && (
        <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold text-emerald-900">
                Preview link ready
              </span>
              {justCreated.slug && (
                <span className="px-2 py-0.5 rounded bg-white border border-emerald-200 font-mono text-[10px] font-semibold text-emerald-900">
                  /{justCreated.slug}
                </span>
              )}
            </div>
            <span className="text-[11px] font-medium text-emerald-800 inline-flex items-center gap-1">
              <Clock size={12} />
              <span>Expires {formatDate(justCreated.expiresAt)}</span>
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
            <input
              type="text"
              readOnly
              value={justCreated.url}
              onFocus={(e) => e.currentTarget.select()}
              aria-label="Created hosted preview URL"
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-white font-mono text-[11px] text-[#101828] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => handleCopyUrl(justCreated.url, 'just-created')}
              className="px-3 py-1.5 rounded-lg bg-[#101828] hover:bg-black text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              {copiedId === 'just-created' ? <Check size={13} /> : <Copy size={13} />}
              <span>{copiedId === 'just-created' ? 'Copied' : 'Copy'}</span>
            </button>
            <a
              href={justCreated.url}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-lg border border-emerald-300 bg-white text-[#101828] hover:bg-emerald-100 text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
              title="Open preview in new tab"
            >
              <ExternalLink size={13} />
              <span>Open</span>
            </a>
          </div>

          <p className="text-[11px] text-amber-950 leading-snug">
            {SLUG_PRIVACY_NOTICE}
          </p>
        </div>
      )}

      {/* Existing Links List */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold text-[#667085] uppercase tracking-wider">
            Project Preview Links ({links.length})
          </span>
        </div>

        {listError ? (
          <div className="p-3 rounded-xl bg-[#FAFBFD] border border-black/10 text-xs text-[#475467] flex items-start gap-2">
            <AlertTriangle size={14} className="text-amber-600 shrink-0 mt-0.5" />
            <span>{listError}</span>
          </div>
        ) : loadingList && links.length === 0 ? (
          <div className="p-4 rounded-xl bg-[#FAFBFD] border border-black/5 text-center text-xs text-[#667085]">
            Loading hosted preview links...
          </div>
        ) : links.length === 0 ? (
          <div className="p-4 rounded-xl bg-[#FAFBFD] border border-black/5 text-center text-xs text-[#667085]">
            No hosted preview links created for this project yet.
          </div>
        ) : (
          <div className="space-y-2">
            {links.map((item) => {
              const rowUrl = item.previewUrl || sessionUrlsById[item.id] || '';
              const isBusy = actionBusyId === item.id;
              const isActive = item.status === 'Active';
              const isRevoked = item.status === 'Revoked';

              const statusClasses =
                item.status === 'Revoked'
                  ? 'bg-red-100 text-red-800'
                  : item.status === 'Expired'
                  ? 'bg-amber-100 text-amber-800'
                  : 'bg-emerald-100 text-emerald-800';

              return (
                <div
                  key={item.id}
                  className="p-3 rounded-xl bg-[#FAFBFD] border border-black/10 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-[#101828] truncate max-w-[200px]">
                          {item.label || 'Untitled Preview'}
                        </span>
                        {item.slug ? (
                          <span
                            className="px-2 py-0.5 rounded bg-white border border-black/10 font-mono text-[10px] font-semibold text-[#344054]"
                            title={`Slug: ${item.slug}`}
                          >
                            {item.slug}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-black/5 font-mono text-[10px] text-[#667085]">
                            token link
                          </span>
                        )}
                        <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${statusClasses}`}>
                          {item.status}
                        </span>
                      </div>

                      {canManageFullLink ? (
                        <div className="text-[11px] text-[#667085] flex items-center gap-2 flex-wrap">
                          <span>Created: {item.createdAt ? formatDate(item.createdAt) : '—'}</span>
                          <span>&middot;</span>
                          <span>Expires: {formatDate(item.expiresAt)}</span>
                          <span>&middot;</span>
                          <span className="inline-flex items-center gap-1">
                            <Eye size={11} />
                            <span>{item.viewCount} views</span>
                          </span>
                          <span>&middot;</span>
                          <span>Last viewed: {formatDateTime(item.lastViewedAt)}</span>
                        </div>
                      ) : (
                        <div className="text-[11px] text-[#667085] flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1">
                            <Eye size={11} />
                            <span>{item.viewCount} views</span>
                          </span>
                        </div>
                      )}
                    </div>

                    {canManageFullLink && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {!isRevoked && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRevoke(item.id)}
                            title="Revoke preview link"
                            className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white border border-black/10 text-[#344054] hover:text-amber-700 hover:bg-amber-50 hover:border-amber-200 transition-all cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                          >
                            <Ban size={12} />
                            <span>Revoke</span>
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleDelete(item.id)}
                          title="Delete preview link"
                          className="p-1.5 rounded-lg text-[#667085] hover:text-red-600 hover:bg-red-50 transition-all cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    )}
                  </div>

                  {canManageFullLink && isActive && rowUrl && (
                    <div className="space-y-1.5 pt-1 border-t border-black/5">
                      <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap">
                        <input
                          type="text"
                          readOnly
                          value={rowUrl}
                          onFocus={(e) => e.currentTarget.select()}
                          aria-label={`Hosted preview link for ${item.slug || item.label}`}
                          className="flex-1 min-w-0 px-2.5 py-1 rounded-lg border border-black/10 bg-white font-mono text-[11px] text-[#101828] focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleCopyUrl(rowUrl, item.id)}
                          title="Copy hosted preview link"
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 border transition-all cursor-pointer disabled:opacity-50 shrink-0 ${
                            copiedId === item.id
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                              : 'bg-white text-[#344054] border-black/10 hover:bg-black/5'
                          }`}
                        >
                          {copiedId === item.id ? <Check size={12} /> : <Copy size={12} />}
                          <span>{copiedId === item.id ? 'Copied' : 'Copy'}</span>
                        </button>

                        <a
                          href={rowUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Open preview in new tab"
                          className="px-2.5 py-1 rounded-lg bg-white border border-black/10 text-[#344054] hover:bg-black/5 text-[11px] font-semibold inline-flex items-center gap-1 transition-all shrink-0"
                        >
                          <ExternalLink size={12} />
                          <span>Open</span>
                        </a>
                      </div>

                      <p className="text-[10px] text-[#667085] leading-snug">
                        {SLUG_PRIVACY_NOTICE}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
