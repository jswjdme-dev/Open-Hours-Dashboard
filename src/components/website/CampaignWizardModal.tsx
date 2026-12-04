import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Layers,
  Search,
  Users,
  X,
} from 'lucide-react';
import {
  CreateWebsiteCampaignResult,
  Lead,
  WebsiteTemplate,
} from '../../types/index.ts';
import {
  createWebsiteCampaign,
  getLeads,
  getWebsiteStudioSettings,
  listLeadIdsWithEarlierCampaignLinks,
} from '../../data/repo.ts';
import {
  CAMPAIGN_MAX_LEADS,
  CAMPAIGN_SHARED_CONTENT_NOTICE,
  buildCampaignLeadConfig,
  buildCampaignLeadSnapshot,
  buildCampaignPayloadItems,
  computePreviewSlugLocal,
} from '../../lib/websiteCampaign.ts';
import { ReactSchemaForm } from './ReactSchemaForm.tsx';
import { ThemeColoursButton } from './ThemeColoursButton.tsx';
import {
  normalizeToNestedConfig,
  setNestedValue,
} from '../../lib/reactTemplateManifest.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import { normalizeRole } from '../../config/navigation.ts';

interface CampaignWizardModalProps {
  templates: WebsiteTemplate[];
  onClose: () => void;
  onCreated: (result: CreateWebsiteCampaignResult) => void;
  onNotify?: (msg: string) => void;
}

function buildDefaultCampaignName(): string {
  const formatted = new Date().toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  return `Campaign - ${formatted}`;
}

export const CampaignWizardModal: React.FC<CampaignWizardModalProps> = ({
  templates,
  onClose,
  onCreated,
  onNotify,
}) => {
  const { profile } = useAuth();
  const actorName = profile?.name || 'Admin';

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [loadingInit, setLoadingInit] = useState<boolean>(true);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [existingCampaignLeadIds, setExistingCampaignLeadIds] = useState<Set<string>>(new Set());

  // Step 1 state: Select leads
  const [searchQuery, setSearchQuery] = useState('');
  const [nicheFilter, setNicheFilter] = useState('all');
  const [cityFilter, setCityFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedLeadIds, setSelectedLeadIds] = useState<Set<string>>(new Set());
  const [limitNotice, setLimitNotice] = useState<string | null>(null);

  // Step 2 state: Select template & campaign settings
  const reactTemplates = useMemo(
    () => templates.filter((t) => t.templateType === 'react' && Boolean(t.manifest)),
    [templates]
  );
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [campaignName, setCampaignName] = useState<string>(buildDefaultCampaignName);
  const [daysInput, setDaysInput] = useState<string>('60');
  const [isDemoCampaign, setIsDemoCampaign] = useState<boolean>(true);

  // Step 3 state: Shared content
  const [sharedConfig, setSharedConfig] = useState<Record<string, any>>({});
  const [sharedTouchedKeys, setSharedTouchedKeys] = useState<Set<string>>(new Set());
  const [cityFieldKey, setCityFieldKey] = useState<string>('');
  const [themeColorPresets, setThemeColorPresets] = useState<string[]>([]);

  // Step 4 state: Review & submit
  const [firstLeadConfigExpanded, setFirstLeadConfigExpanded] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const submitLockRef = useRef<boolean>(false);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoadingInit(true);
      try {
        const [allLeads, settings, earlierIds] = await Promise.all([
          getLeads(),
          getWebsiteStudioSettings(),
          listLeadIdsWithEarlierCampaignLinks().catch(() => new Set<string>()),
        ]);
        if (!active) return;
        setLeads(allLeads.filter((l) => !l.archivedAt));
        setExistingCampaignLeadIds(earlierIds);
        if (typeof settings.demoLifetimeDays === 'number' && !isNaN(settings.demoLifetimeDays)) {
          setDaysInput(String(settings.demoLifetimeDays));
        }
        if (Array.isArray(settings.themeColorPresets)) {
          setThemeColorPresets(settings.themeColorPresets);
        }
      } catch {
        // Keep safe defaults
      } finally {
        if (active) setLoadingInit(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedTemplateId && reactTemplates.length > 0) {
      setSelectedTemplateId(reactTemplates[0].id);
    }
  }, [reactTemplates, selectedTemplateId]);

  const selectedTemplate = useMemo(
    () => reactTemplates.find((t) => t.id === selectedTemplateId) || reactTemplates[0] || null,
    [reactTemplates, selectedTemplateId]
  );

  // Dynamic filter options from leads store
  const nicheOptions = useMemo(() => {
    const vals = new Set<string>();
    leads.forEach((l) => {
      const n = (l.niche || l.specialty || '').trim();
      if (n) vals.add(n);
    });
    return Array.from(vals).sort((a, b) => a.localeCompare(b));
  }, [leads]);

  const cityOptions = useMemo(() => {
    const vals = new Set<string>();
    leads.forEach((l) => {
      const c = (l.city || '').trim();
      if (c) vals.add(c);
    });
    return Array.from(vals).sort((a, b) => a.localeCompare(b));
  }, [leads]);

  const stageOptions = useMemo(() => {
    const vals = new Set<string>();
    leads.forEach((l) => {
      if (l.stage) vals.add(l.stage);
    });
    return Array.from(vals);
  }, [leads]);

  const filteredLeads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return leads.filter((l) => {
      const leadNiche = (l.niche || l.specialty || '').trim();
      if (nicheFilter !== 'all' && leadNiche !== nicheFilter) return false;
      if (cityFilter !== 'all' && (l.city || '').trim() !== cityFilter) return false;
      if (statusFilter !== 'all' && l.stage !== statusFilter) return false;
      if (q) {
        const hay = `${l.businessName || ''} ${l.city || ''} ${leadNiche} ${l.stage || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [leads, searchQuery, nicheFilter, cityFilter, statusFilter]);

  const selectedLeads = useMemo(
    () => leads.filter((l) => selectedLeadIds.has(l.id) && Boolean((l.businessName || '').trim())),
    [leads, selectedLeadIds]
  );

  const cityDropdownFields = useMemo(() => {
    const fields = selectedTemplate?.manifest?.fields || [];
    return fields.filter((f) => f.type === 'text' || f.type === 'textarea');
  }, [selectedTemplate]);

  const toggleLeadSelection = (lead: Lead) => {
    const hasBusinessName = Boolean((lead.businessName || '').trim());
    if (!hasBusinessName) return;

    setLimitNotice(null);
    setSelectedLeadIds((prev) => {
      const next = new Set(prev);
      if (next.has(lead.id)) {
        next.delete(lead.id);
        return next;
      }
      if (next.size >= CAMPAIGN_MAX_LEADS) {
        setLimitNotice(`Selection capped at ${CAMPAIGN_MAX_LEADS} leads per campaign.`);
        return prev;
      }
      next.add(lead.id);
      return next;
    });
  };

  const handleSelectAllMatching = () => {
    setLimitNotice(null);
    const validMatching = filteredLeads.filter((l) => Boolean((l.businessName || '').trim()));
    if (validMatching.length === 0) return;

    setSelectedLeadIds((prev) => {
      const next = new Set(prev);
      let truncated = false;
      for (const l of validMatching) {
        if (next.has(l.id)) continue;
        if (next.size >= CAMPAIGN_MAX_LEADS) {
          truncated = true;
          break;
        }
        next.add(l.id);
      }
      if (truncated) {
        setLimitNotice(`Selected up to the maximum limit of ${CAMPAIGN_MAX_LEADS} leads.`);
      }
      return next;
    });
  };

  const handleClearSelection = () => {
    setLimitNotice(null);
    setSelectedLeadIds(new Set());
  };

  const parsedDays = parseInt(daysInput, 10);
  const step2Valid =
    Boolean(campaignName.trim()) &&
    Boolean(selectedTemplate?.id) &&
    Number.isFinite(parsedDays) &&
    parsedDays >= 1 &&
    parsedDays <= 365;

  const firstLeadPreview = useMemo(() => {
    if (selectedLeads.length === 0 || !selectedTemplate?.manifest) return null;
    const first = selectedLeads[0];
    return {
      label: first.businessName.trim(),
      slugPreview: computePreviewSlugLocal(first.businessName),
      config: buildCampaignLeadConfig(
        selectedTemplate.manifest,
        sharedConfig,
        sharedTouchedKeys,
        first,
        cityFieldKey
      ),
      snapshot: buildCampaignLeadSnapshot(first),
    };
  }, [selectedLeads, selectedTemplate, sharedConfig, sharedTouchedKeys, cityFieldKey]);

  const handleCreateCampaign = async () => {
    if (submitLockRef.current || submitting) return;
    if (!selectedTemplate || !selectedTemplate.manifest) {
      setSubmitError('Please select a React template with a valid manifest.');
      return;
    }
    if (selectedLeads.length === 0) {
      setSubmitError('Select at least one lead before creating websites.');
      return;
    }
    if (!step2Valid) {
      setSubmitError('Check campaign name, template selection, and link validity (1-365 days).');
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    setSubmitError(null);

    try {
      const payloadItems = buildCampaignPayloadItems({
        leads: selectedLeads,
        manifest: selectedTemplate.manifest,
        sharedFormConfig: sharedConfig,
        sharedTouchedKeys,
        cityFieldKey,
      });

      const result = await createWebsiteCampaign(
        {
          name: campaignName.trim(),
          templateKey: selectedTemplate.id,
          days: parsedDays,
          items: payloadItems,
          isDemo: isDemoCampaign,
        },
        actorName
      );

      onNotify?.(`Created ${result.count} website${result.count === 1 ? '' : 's'} in "${campaignName.trim()}".`);
      onCreated(result);
    } catch (err: any) {
      setSubmitError(err?.message || 'Unable to create website campaign.');
    } finally {
      setSubmitting(false);
      submitLockRef.current = false;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
      <div className="bg-white rounded-2xl w-full max-w-5xl h-[92vh] flex flex-col shadow-2xl overflow-hidden border border-black/10">
        {/* Header */}
        <div className="px-6 py-3.5 border-b border-black/10 bg-[#FAFBFD] flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <Layers size={18} className="text-[#D92D50]" />
            <div>
              <h3 className="text-sm font-bold text-[#101828]">
                Create Websites for a Lead List
              </h3>
              <p className="text-[11px] text-[#667085]">
                Generate one campaign card containing hosted React preview sites for multiple leads.
              </p>
            </div>
          </div>

          {/* Step indicators */}
          <div className="flex items-center bg-[#F2F4F7] p-1 rounded-full text-[11px] font-semibold gap-1">
            {[
              { s: 1 as const, label: '1. Select leads' },
              { s: 2 as const, label: '2. Template' },
              { s: 3 as const, label: '3. Shared content' },
              { s: 4 as const, label: '4. Review' },
            ].map((item) => (
              <span
                key={item.s}
                className={`px-2.5 py-1 rounded-full transition-all ${
                  step === item.s
                    ? 'bg-[#101828] text-white shadow-2xs'
                    : step > item.s
                    ? 'bg-white text-[#101828]'
                    : 'text-[#667085]'
                }`}
              >
                {item.label}
              </span>
            ))}
          </div>

          <button
            type="button"
            onClick={() => !submitting && onClose()}
            className="p-1.5 rounded-lg hover:bg-black/5 text-[#667085] hover:text-[#101828] cursor-pointer"
            aria-label="Close campaign wizard"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5 bg-white">
          {/* STEP 1: SELECT LEADS */}
          {step === 1 && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <h4 className="text-sm font-bold text-[#101828]">Step 1: Select Leads</h4>
                  <p className="text-xs text-[#667085]">
                    Choose up to {CAMPAIGN_MAX_LEADS} leads to generate websites for. Leads without a business name cannot be selected.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-bold border ${
                      selectedLeads.length >= CAMPAIGN_MAX_LEADS
                        ? 'bg-amber-50 text-amber-900 border-amber-300'
                        : 'bg-[#FAFBFD] text-[#101828] border-black/10'
                    }`}
                  >
                    Selected: {selectedLeads.length} / {CAMPAIGN_MAX_LEADS}
                  </span>
                </div>
              </div>

              {/* Filters */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 p-3 rounded-xl bg-[#FAFBFD] border border-black/10">
                <div className="relative">
                  <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#667085]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search business, city, niche..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-black/10 bg-white text-xs text-[#101828] focus:border-[#D92D50] focus:outline-none"
                  />
                </div>

                <select
                  value={nicheFilter}
                  onChange={(e) => setNicheFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-black/10 bg-white text-xs text-[#101828] focus:border-[#D92D50] focus:outline-none"
                >
                  <option value="all">All niches</option>
                  {nicheOptions.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>

                <select
                  value={cityFilter}
                  onChange={(e) => setCityFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-black/10 bg-white text-xs text-[#101828] focus:border-[#D92D50] focus:outline-none"
                >
                  <option value="all">All cities</option>
                  {cityOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>

                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-black/10 bg-white text-xs text-[#101828] focus:border-[#D92D50] focus:outline-none"
                >
                  <option value="all">All statuses</option>
                  {stageOptions.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>

              {/* Bulk Selection Bar */}
              <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                <span className="text-[#667085]">
                  Showing {filteredLeads.length} of {leads.length} active lead{leads.length === 1 ? '' : 's'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSelectAllMatching}
                    disabled={filteredLeads.length === 0}
                    className="px-3 py-1.5 rounded-lg border border-black/10 bg-white hover:bg-black/5 text-[#101828] font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Select all matching
                  </button>
                  <button
                    type="button"
                    onClick={handleClearSelection}
                    disabled={selectedLeadIds.size === 0}
                    className="px-3 py-1.5 rounded-lg border border-black/10 bg-white hover:bg-black/5 text-[#475467] font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Clear
                  </button>
                </div>
              </div>

              {limitNotice && (
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-2">
                  <AlertTriangle size={14} className="text-amber-700 shrink-0" />
                  <span>{limitNotice}</span>
                </div>
              )}

              {/* Leads Table */}
              {loadingInit ? (
                <div className="py-12 text-center text-xs text-[#667085]">Loading leads...</div>
              ) : filteredLeads.length === 0 ? (
                <div className="p-10 rounded-2xl border border-dashed border-black/10 bg-[#FAFBFD] text-center space-y-2">
                  <Users size={28} className="mx-auto text-[#98A2B3]" />
                  <div className="text-xs font-bold text-[#101828]">No leads match your filters</div>
                  <p className="text-[11px] text-[#667085]">
                    Adjust search or filter criteria, or add leads in the Leads directory first.
                  </p>
                </div>
              ) : (
                <div className="border border-black/10 rounded-xl overflow-hidden">
                  <div className="max-h-[46vh] overflow-y-auto divide-y divide-black/5">
                    {filteredLeads.map((lead) => {
                      const cleanName = (lead.businessName || '').trim();
                      const missingName = !cleanName;
                      const isChecked = !missingName && selectedLeadIds.has(lead.id);
                      const hasEarlierLink = existingCampaignLeadIds.has(lead.id);
                      const nicheLabel = (lead.niche || lead.specialty || '').trim();

                      return (
                        <label
                          key={lead.id}
                          className={`flex items-center justify-between gap-3 px-4 py-2.5 text-xs transition-colors ${
                            missingName
                              ? 'bg-[#FAFAFA] opacity-60 cursor-not-allowed'
                              : isChecked
                              ? 'bg-[#FFF5F6] cursor-pointer'
                              : 'bg-white hover:bg-[#FAFBFD] cursor-pointer'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              disabled={missingName}
                              onChange={() => toggleLeadSelection(lead)}
                              className="w-4 h-4 accent-[#D92D50] rounded shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-bold text-[#101828] truncate">
                                  {cleanName || 'Unnamed Lead'}
                                </span>
                                {missingName && (
                                  <span className="px-2 py-0.5 rounded bg-red-50 text-red-700 border border-red-200 text-[10px] font-semibold">
                                    Missing business name
                                  </span>
                                )}
                                {hasEarlierLink && (
                                  <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold inline-flex items-center gap-1">
                                    <AlertTriangle size={10} />
                                    <span>Already in an earlier campaign</span>
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-[#667085] flex items-center gap-2 flex-wrap">
                                <span>{lead.city || 'No city'}</span>
                                <span>&middot;</span>
                                <span>{nicheLabel || 'General'}</span>
                                <span>&middot;</span>
                                <span>{lead.stage}</span>
                              </div>
                            </div>
                          </div>

                          <span className="text-[11px] font-mono text-[#667085] shrink-0">
                            /{missingName ? '—' : computePreviewSlugLocal(cleanName)}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 2: SELECT TEMPLATE */}
          {step === 2 && (
            <div className="space-y-5">
              <div>
                <h4 className="text-sm font-bold text-[#101828]">Step 2: Select Template &amp; Campaign Settings</h4>
                <p className="text-xs text-[#667085]">
                  Choose the React template and configure link lifetime and campaign metadata.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[#101828] block">
                    Campaign name *
                  </label>
                  <input
                    type="text"
                    value={campaignName}
                    onChange={(e) => setCampaignName(e.target.value)}
                    placeholder="Campaign - Date"
                    className="w-full px-3 py-2 rounded-xl border border-black/10 text-xs text-[#101828] focus:border-[#D92D50] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[#101828] block">
                    Link valid for (days) *
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={daysInput}
                    onChange={(e) => setDaysInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-black/10 text-xs text-[#101828] focus:border-[#D92D50] focus:outline-none"
                  />
                  <span className="text-[11px] text-[#667085] block">
                    Allowed range: 1 to 365 days. Initialized from Website Studio settings.
                  </span>
                </div>
              </div>

              <label className="p-3.5 rounded-xl bg-[#FAFBFD] border border-black/10 flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isDemoCampaign}
                  onChange={(e) => setIsDemoCampaign(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#D92D50] rounded"
                />
                <div className="text-xs">
                  <span className="font-bold text-[#101828] block">Test campaign (dummy data)</span>
                  <span className="text-[11px] text-[#667085]">
                    Marks the campaign card with a "Test" badge so dummy outreach batches are clearly separated.
                  </span>
                </div>
              </label>

              <div className="space-y-2">
                <label className="text-xs font-bold text-[#101828] block">
                  Available React Templates ({reactTemplates.length})
                </label>

                {reactTemplates.length === 0 ? (
                  <div className="p-8 rounded-2xl border border-dashed border-black/10 bg-[#FAFBFD] text-center space-y-2">
                    <AlertTriangle size={24} className="mx-auto text-amber-600" />
                    <div className="text-xs font-bold text-[#101828]">No React templates available</div>
                    <p className="text-[11px] text-[#667085]">
                      Import at least one React template with an oh-template.json manifest in Website Studio &rarr; Templates.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {reactTemplates.map((tpl) => {
                      const isSel = selectedTemplate?.id === tpl.id;
                      const previewUrl = tpl.previewUrl || tpl.manifest?.previewUrl || '';
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => {
                            if (tpl.id !== selectedTemplateId) {
                              setSelectedTemplateId(tpl.id);
                              setSharedConfig({});
                              setSharedTouchedKeys(new Set());
                              setCityFieldKey('');
                            }
                          }}
                          className={`p-4 rounded-xl border text-left transition-all cursor-pointer ${
                            isSel
                              ? 'border-[#D92D50] bg-[#FFF5F6] ring-1 ring-[#D92D50]'
                              : 'border-black/10 bg-white hover:border-black/25'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <span className="text-xs font-bold text-[#101828]">{tpl.name}</span>
                            {isSel && (
                              <span className="px-2 py-0.5 rounded-full bg-[#D92D50] text-white text-[10px] font-bold">
                                Selected
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#667085] line-clamp-2 mb-2">
                            {tpl.description || 'React template'}
                          </p>
                          <div className="flex items-center gap-2 text-[10px] text-[#475467] flex-wrap">
                            <span>{tpl.manifest?.fields?.length || 0} fields</span>
                            <span>&middot;</span>
                            <span>{tpl.manifest?.lists?.length || 0} lists</span>
                            {previewUrl && (
                              <>
                                <span>&middot;</span>
                                <span className="font-mono truncate max-w-[200px]">{previewUrl}</span>
                              </>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STEP 3: SHARED CONTENT */}
          {step === 3 && (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <h4 className="text-sm font-bold text-[#101828]">Step 3: Shared Content</h4>
                  <p className="text-xs text-[#667085]">
                    Fill in the shared template fields once for all {selectedLeads.length} selected businesses.
                  </p>
                </div>

                {selectedTemplate?.manifest && (
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[11px] font-medium text-[#667085]">
                      Template: <strong className="text-[#101828]">{selectedTemplate.name}</strong>
                    </span>
                    <ThemeColoursButton
                      align="right"
                      manifest={selectedTemplate.manifest}
                      config={sharedConfig}
                      presetColors={themeColorPresets}
                      onChangeColor={(fieldKey, hexValue) => {
                        setSharedConfig((prev) =>
                          setNestedValue(normalizeToNestedConfig(prev), fieldKey, hexValue)
                        );
                        setSharedTouchedKeys((prev) => {
                          if (prev.has(fieldKey)) return prev;
                          const next = new Set(prev);
                          next.add(fieldKey);
                          return next;
                        });
                      }}
                      onResetColor={(fieldKey, defaultHex) => {
                        setSharedConfig((prev) =>
                          setNestedValue(normalizeToNestedConfig(prev), fieldKey, defaultHex)
                        );
                        setSharedTouchedKeys((prev) => {
                          if (prev.has(fieldKey)) return prev;
                          const next = new Set(prev);
                          next.add(fieldKey);
                          return next;
                        });
                      }}
                    />
                  </div>
                )}
              </div>

              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-xs space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <AlertTriangle size={14} className="text-amber-700 shrink-0" />
                  <span>{CAMPAIGN_SHARED_CONTENT_NOTICE}</span>
                </div>
                <p className="text-[11px] text-amber-900">
                  Text fields support <code className="px-1 py-0.5 rounded bg-white border border-amber-200 font-mono">{'{{businessName}}'}</code> and <code className="px-1 py-0.5 rounded bg-white border border-amber-200 font-mono">{'{{city}}'}</code>. Each website automatically sets its business name and logo text from the lead&apos;s business name. Empty manifest fields are omitted.
                </p>
              </div>

              {/* Optional City Field Dropdown */}
              <div className="p-3.5 rounded-xl bg-[#FAFBFD] border border-black/10 space-y-1.5">
                <label className="text-xs font-bold text-[#101828] block">
                  Map lead city to a template field (optional)
                </label>
                <select
                  value={cityFieldKey}
                  onChange={(e) => setCityFieldKey(e.target.value)}
                  className="w-full sm:max-w-md px-3 py-1.5 rounded-lg border border-black/10 bg-white text-xs text-[#101828] focus:border-[#D92D50] focus:outline-none"
                >
                  <option value="">None (only use {'{{city}}'} placeholders if typed)</option>
                  {cityDropdownFields.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>

              {selectedTemplate?.manifest ? (
                <div className="p-4 rounded-xl border border-black/10 bg-[#FAFBFD]">
                  <ReactSchemaForm
                    manifest={selectedTemplate.manifest}
                    config={sharedConfig}
                    onChange={setSharedConfig}
                    touchedKeys={sharedTouchedKeys}
                    isAdmin={normalizeRole(profile?.role) === 'Admin'}
                    presetColors={themeColorPresets}
                    onFieldTouched={(key) => {
                      setSharedTouchedKeys((prev) => {
                        if (prev.has(key)) return prev;
                        const next = new Set(prev);
                        next.add(key);
                        return next;
                      });
                    }}
                  />
                </div>
              ) : (
                <div className="p-6 rounded-xl border border-black/10 text-xs text-[#667085] text-center">
                  Select a React template in Step 2 first.
                </div>
              )}
            </div>
          )}

          {/* STEP 4: REVIEW */}
          {step === 4 && (
            <div className="space-y-4">
              <div>
                <h4 className="text-sm font-bold text-[#101828]">Step 4: Review &amp; Create Websites</h4>
                <p className="text-xs text-[#667085]">
                  Verify every business, slug preview, and the generated config before creating all {selectedLeads.length} hosted sites.
                </p>
              </div>

              {/* Campaign summary cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-[#FAFBFD] border border-black/10">
                  <span className="text-[10px] font-bold uppercase text-[#667085] block">Campaign</span>
                  <span className="font-bold text-[#101828] line-clamp-1">{campaignName.trim()}</span>
                </div>
                <div className="p-3 rounded-xl bg-[#FAFBFD] border border-black/10">
                  <span className="text-[10px] font-bold uppercase text-[#667085] block">Template</span>
                  <span className="font-bold text-[#101828] line-clamp-1">{selectedTemplate?.name || '—'}</span>
                </div>
                <div className="p-3 rounded-xl bg-[#FAFBFD] border border-black/10">
                  <span className="text-[10px] font-bold uppercase text-[#667085] block">Websites</span>
                  <span className="font-bold text-[#101828]">{selectedLeads.length} sites</span>
                </div>
                <div className="p-3 rounded-xl bg-[#FAFBFD] border border-black/10">
                  <span className="text-[10px] font-bold uppercase text-[#667085] block">Expires / Mode</span>
                  <span className="font-bold text-[#101828]">
                    {parsedDays} days &middot; {isDemoCampaign ? 'Test' : 'Live'}
                  </span>
                </div>
              </div>

              {submitError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-start gap-2">
                  <AlertCircle size={15} className="text-red-600 shrink-0 mt-0.5" />
                  <div>
                    <strong className="block">Campaign creation failed</strong>
                    <span>{submitError}</span>
                  </div>
                </div>
              )}

              {/* Leads + Slug Preview Table */}
              <div className="border border-black/10 rounded-xl overflow-hidden">
                <div className="px-4 py-2 bg-[#FAFBFD] border-b border-black/10 flex items-center justify-between text-[11px] font-bold text-[#475467]">
                  <span>Selected Businesses ({selectedLeads.length})</span>
                  <span>Duplicate slugs automatically get -2, -3 suffixes on the server</span>
                </div>
                <div className="max-h-60 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#FAFBFD] border-b border-black/5 text-[11px] text-[#667085] sticky top-0">
                      <tr>
                        <th className="px-4 py-2 font-semibold">#</th>
                        <th className="px-4 py-2 font-semibold">Business Name</th>
                        <th className="px-4 py-2 font-semibold">City</th>
                        <th className="px-4 py-2 font-semibold">Niche</th>
                        <th className="px-4 py-2 font-semibold">Slug Preview</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/5">
                      {selectedLeads.map((lead, idx) => (
                        <tr key={lead.id} className="hover:bg-[#FAFBFD]">
                          <td className="px-4 py-2 text-[#667085] font-mono">{idx + 1}</td>
                          <td className="px-4 py-2 font-bold text-[#101828]">
                            <span>{lead.businessName}</span>
                            {existingCampaignLeadIds.has(lead.id) && (
                              <span className="ml-2 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                                Earlier campaign
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2 text-[#475467]">{lead.city || '—'}</td>
                          <td className="px-4 py-2 text-[#475467]">{lead.niche || lead.specialty || '—'}</td>
                          <td className="px-4 py-2 font-mono text-[#101828]">
                            /{computePreviewSlugLocal(lead.businessName)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Collapsible First Lead Config Preview */}
              {firstLeadPreview && (
                <div className="border border-black/10 rounded-xl overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setFirstLeadConfigExpanded((v) => !v)}
                    className="w-full px-4 py-2.5 bg-[#FAFBFD] flex items-center justify-between text-xs font-bold text-[#101828] hover:bg-black/5 cursor-pointer"
                  >
                    <span>
                      Inspect first lead&apos;s generated config ({firstLeadPreview.label})
                    </span>
                    {firstLeadConfigExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                  </button>
                  {firstLeadConfigExpanded && (
                    <div className="p-4 bg-[#0F172A] text-[#E2E8F0] text-[11px] font-mono overflow-x-auto max-h-64 overflow-y-auto space-y-2">
                      <div className="text-[#94A3B8]">
                        // Snapshot sent (non-PII only) &amp; resulting nested config:
                      </div>
                      <pre className="whitespace-pre-wrap break-words">
                        {JSON.stringify(
                          {
                            label: firstLeadPreview.label,
                            snapshot: firstLeadPreview.snapshot,
                            config: firstLeadPreview.config,
                          },
                          null,
                          2
                        )}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-black/10 bg-[#FAFBFD] flex items-center justify-between gap-2 flex-wrap">
          <div>
            {step === 1 ? (
              <button
                type="button"
                onClick={onClose}
                disabled={submitting}
                className="px-4 py-2 rounded-xl border border-black/10 bg-white text-xs font-semibold text-[#344054] hover:bg-black/5 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4) : 1))}
                disabled={submitting}
                className="px-4 py-2 rounded-xl border border-black/10 bg-white text-xs font-semibold text-[#344054] hover:bg-black/5 cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
              >
                <ChevronLeft size={14} />
                <span>Back</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {step === 1 && (
              <button
                type="button"
                disabled={selectedLeads.length === 0}
                onClick={() => setStep(2)}
                className="px-4 py-2 rounded-xl bg-[#101828] hover:bg-black text-white text-xs font-bold transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
              >
                <span>Next: Select template ({selectedLeads.length})</span>
                <ChevronRight size={14} />
              </button>
            )}

            {step === 2 && (
              <button
                type="button"
                disabled={!step2Valid}
                onClick={() => setStep(3)}
                className="px-4 py-2 rounded-xl bg-[#101828] hover:bg-black text-white text-xs font-bold transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
              >
                <span>Next: Shared content</span>
                <ChevronRight size={14} />
              </button>
            )}

            {step === 3 && (
              <button
                type="button"
                onClick={() => setStep(4)}
                className="px-4 py-2 rounded-xl bg-[#101828] hover:bg-black text-white text-xs font-bold transition-all cursor-pointer inline-flex items-center gap-1.5"
              >
                <span>Next: Review</span>
                <ChevronRight size={14} />
              </button>
            )}

            {step === 4 && (
              <button
                type="button"
                onClick={handleCreateCampaign}
                disabled={submitting || selectedLeads.length === 0 || !step2Valid}
                className="px-5 py-2 rounded-xl bg-[#D92D50] hover:bg-[#C42447] text-white text-xs font-bold transition-all shadow-xs cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
              >
                {submitting ? (
                  <>
                    <CheckCircle2 size={14} className="animate-pulse" />
                    <span>Creating {selectedLeads.length} websites...</span>
                  </>
                ) : (
                  <>
                    <Check size={14} />
                    <span>
                      Create {selectedLeads.length} website{selectedLeads.length === 1 ? '' : 's'}
                    </span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
