import React, { useState, useEffect, useRef } from 'react';
import {
  WebsiteTemplate,
  TemplateSource,
  DemoSiteDetails,
  DemoSiteBrand,
  GitHubRateLimitInfo,
  WebsiteStudioSettings,
} from '../types/index.ts';
import {
  getWebsiteTemplates,
  duplicateWebsiteTemplate,
  archiveWebsiteTemplate,
  updateWebsiteTemplateMetadata,
  getTemplateSources,
  saveTemplateSource,
  archiveTemplateSource,
  importTemplatesFromGitHub,
  getGitHubScanCache,
  saveGitHubScanCache,
  getGitHubRateLimitState,
  saveGitHubRateLimitState,
  getWebsiteStudioSettings,
  DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS,
  DEFAULT_THEME_COLOR_PRESETS,
} from '../data/repo.ts';
import { renderWebsiteTemplate } from '../lib/templateEngine.ts';
import {
  parseGitHubRepoInput,
  scanGitHubTemplateSource,
  fetchGitHubRepoDetails,
  ScannedTemplateItem,
  GitHubScanResult,
  GITHUB_SCAN_CACHE_TTL_MS,
  GITHUB_UNAUTH_HOURLY_LIMIT,
  buildGitHubScanCacheKey,
  formatGitHubResetTime,
  buildPlainRateLimitMessage,
  GitHubRateLimitError,
  reconcileScannedItemsWithTemplates,
} from '../lib/githubSync.ts';
import {
  extractDefaultConfig,
  groupValidationErrorsByField,
} from '../lib/reactTemplateManifest.ts';
import { ReactTemplatePreview } from '../components/website/ReactTemplatePreview.tsx';
import { StudioCard, StudioCardGrid, StudioCardMenuItem } from '../components/website/StudioCard.tsx';
import {
  stripTemplatePrefix,
  formatTemplateCardSpecLine,
  getTemplateAccentColor,
  resolveTemplateSyncBadge,
  StudioChip,
} from '../components/website/studioCardHelpers.ts';
import {
  Plus,
  Search,
  Eye,
  Copy,
  Edit2,
  Trash2,
  Layout,
  Smartphone,
  Tablet,
  Monitor,
  AlertCircle,
  CheckCircle2,
  X,
  Tag,
  Info,
  Layers,
  Check,
  RefreshCw,
  GitBranch,
  FolderGit2,
  ArrowRight,
  ShieldAlert,
  HelpCircle,
  FileCode,
  Sparkles,
  Activity,
  CheckCircle,
  ExternalLink,
} from 'lucide-react';

const RATE_LIMIT_COUNTDOWN_TICK_MS = 15000;
const MS_PER_MINUTE = 60000;

const DUMMY_DETAILS: DemoSiteDetails = {
  businessName: 'Fitzwilliam Practice',
  tagline: 'Specialist consultation and modern health services',
  about: 'Providing personalized, evidence-based care with modern facilities and dedicated clinicians.',
  services: [
    { title: 'Comprehensive Consultation', text: 'Detailed diagnostic assessment and tailored treatment planning.' },
    { title: 'Routine Assessments', text: 'Health monitoring and personalized guidance.' },
    { title: 'Specialist Procedures', text: 'Advanced clinical care delivered by accredited specialists.' },
  ],
  phone: '+353 1 234 5678',
  email: 'hello@fitzwilliam.example',
  address: '22 Fitzwilliam Square, Dublin 2, Ireland',
  openingHours: 'Mon - Fri: 08:30 - 18:00',
  ctaText: 'Book an Appointment',
  ctaLink: 'https://fitzwilliam.example/booking',
};

const DUMMY_BRAND: DemoSiteBrand = {
  primaryColor: '#D92D50',
  secondaryColor: '#101828',
  fontStack: 'system-ui, -apple-system, sans-serif',
};

export interface WebsiteTemplatesPageProps {
  onUseTemplate?: (templateId: string) => void;
}

export const WebsiteTemplatesPage: React.FC<WebsiteTemplatesPageProps> = ({
  onUseTemplate,
}) => {
  const [activeTab, setActiveTab] = useState<'templates' | 'sources'>('templates');

  // Templates list
  const [templates, setTemplates] = useState<WebsiteTemplate[]>([]);
  const [sources, setSources] = useState<TemplateSource[]>([]);
  const [studioSettings, setStudioSettings] = useState<WebsiteStudioSettings>(() => ({
    allowedPreviewDomains: [],
    themeColorPresets: [...DEFAULT_THEME_COLOR_PRESETS],
    ...DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS,
  }));
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState<string>('all');
  const [archiveTarget, setArchiveTarget] = useState<WebsiteTemplate | null>(null);
  const [archivingTemplate, setArchivingTemplate] = useState(false);

  // Preview state
  const [previewTemplate, setPreviewTemplate] = useState<WebsiteTemplate | null>(null);
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');

  // Metadata Edit Modal (NO HTML editing - source is frozen and strictly non-editable)
  const [metadataModalOpen, setMetadataModalOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<WebsiteTemplate | null>(null);
  const [metaName, setMetaName] = useState('');
  const [metaDescription, setMetaDescription] = useState('');
  const [metaTags, setMetaTags] = useState('');
  const [savingMeta, setSavingMeta] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);

  // GitHub Source Modal state
  const [addSourceModalOpen, setAddSourceModalOpen] = useState(false);
  const [sourceRepoInput, setSourceRepoInput] = useState('');
  const [sourceBranch, setSourceBranch] = useState('main');
  const [sourceFolder, setSourceFolder] = useState('');
  const [savingSource, setSavingSource] = useState(false);
  const [detectingBranch, setDetectingBranch] = useState(false);
  const [sourceFormError, setSourceFormError] = useState<string | null>(null);

  // Scan & Import state
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const scanningRef = useRef(false);
  const [scanResult, setScanResult] = useState<GitHubScanResult | null>(null);
  const [scanError, setScanError] = useState<{ message: string; details?: string } | null>(null);
  const [showScanErrorDetails, setShowScanErrorDetails] = useState(false);
  const [scanCacheMeta, setScanCacheMeta] = useState<{ cachedAt: number; fromCache: boolean } | null>(null);
  const [confirmForceRescan, setConfirmForceRescan] = useState(false);
  const [rateLimitInfo, setRateLimitInfo] = useState<GitHubRateLimitInfo | null>(() =>
    getGitHubRateLimitState()
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [confirmedDomains, setConfirmedDomains] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const [importingPath, setImportingPath] = useState<string | null>(null);
  const [importedPaths, setImportedPaths] = useState<Record<string, string>>({});
  const [expandedErrorRows, setExpandedErrorRows] = useState<Set<string>>(new Set());
  const [highlightedTemplateId, setHighlightedTemplateId] = useState<string | null>(null);
  const [rescanningTemplateId, setRescanningTemplateId] = useState<string | null>(null);

  const handleRateLimitUpdate = (info: GitHubRateLimitInfo) => {
    const saved = saveGitHubRateLimitState(info);
    setRateLimitInfo(saved);
    setNowMs(Date.now());
  };

  const isRateLimited = Boolean(
    rateLimitInfo && rateLimitInfo.remaining <= 0 && nowMs < rateLimitInfo.resetAt
  );
  const resetCountdownMinutes =
    rateLimitInfo && isRateLimited
      ? Math.max(1, Math.ceil((rateLimitInfo.resetAt - nowMs) / MS_PER_MINUTE))
      : 0;

  // Keep countdown & cache age updated and clear exhausted state once reset time passes
  useEffect(() => {
    if (!rateLimitInfo && !scanCacheMeta?.fromCache) return;
    const tick = () => {
      const current = Date.now();
      setNowMs(current);
      if (rateLimitInfo && rateLimitInfo.remaining <= 0 && current >= rateLimitInfo.resetAt) {
        const cleared = saveGitHubRateLimitState(null);
        setRateLimitInfo(cleared);
      }
    };
    tick();
    const timer = setInterval(tick, RATE_LIMIT_COUNTDOWN_TICK_MS);
    return () => clearInterval(timer);
  }, [rateLimitInfo?.remaining, rateLimitInfo?.resetAt, scanCacheMeta?.fromCache]);

  // Health check probe state
  const [testingHealthId, setTestingHealthId] = useState<string | null>(null);
  const [healthResults, setHealthResults] = useState<
    Record<string, { status: 'testing' | 'healthy' | 'timeout'; message: string }>
  >({});
  const healthTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Syntax & layout guide toggles
  const [showGuide, setShowGuide] = useState(false);
  const [showRepoHelp, setShowRepoHelp] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Toast
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastLink, setToastLink] = useState<{ label: string; action: () => void } | null>(null);
  const showToast = (msg: string) => {
    setToastMessage(msg);
    setToastLink(null);
    setTimeout(() => {
      setToastMessage(null);
      setToastLink(null);
    }, 3500);
  };
  const showToastWithLink = (msg: string, linkText: string, onLinkClick: () => void) => {
    setToastMessage(msg);
    setToastLink({ label: linkText, action: onLinkClick });
    setTimeout(() => {
      setToastMessage(null);
      setToastLink(null);
    }, 5500);
  };

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const hydrateCachedScanForSource = (
    src: TemplateSource | undefined,
    latestTemplates: WebsiteTemplate[]
  ) => {
    if (!src) {
      setScanResult(null);
      setScanCacheMeta(null);
      return;
    }
    const cached = getGitHubScanCache(
      buildGitHubScanCacheKey(src),
      GITHUB_SCAN_CACHE_TTL_MS
    );
    if (cached && cached.result) {
      const reconciledItems = reconcileScannedItemsWithTemplates(
        cached.result.items || [],
        src.id,
        latestTemplates
      );
      setScanResult({ ...cached.result, items: reconciledItems });
      setScanCacheMeta({ cachedAt: cached.cachedAt, fromCache: true });
      const preselected = new Set<string>();
      reconciledItems.forEach((item) => {
        if (item.status === 'New' || item.status === 'Update available') {
          preselected.add(item.path);
        }
      });
      setSelectedPaths(preselected);
    } else {
      setScanResult(null);
      setScanCacheMeta(null);
      setSelectedPaths(new Set());
    }
  };

  const loadData = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [tplList, srcList, settingsObj] = await Promise.all([
        getWebsiteTemplates(),
        getTemplateSources(),
        getWebsiteStudioSettings().catch(() => null),
      ]);
      setTemplates(tplList);
      setSources(srcList);
      if (settingsObj) {
        setStudioSettings(settingsObj);
      }
      if (srcList.length > 0 && !selectedSourceId) {
        setSelectedSourceId(srcList[0].id);
        hydrateCachedScanForSource(srcList[0], tplList);
      }
    } catch (err: any) {
      console.error('Failed to load templates or sources:', err);
      setLoadError(err?.message || 'Unable to load website templates.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const cachedItemsBySourceId = React.useMemo(() => {
    const map = new Map<string, ScannedTemplateItem[]>();
    sources.forEach((src) => {
      const cached = getGitHubScanCache(
        buildGitHubScanCacheKey(src),
        GITHUB_SCAN_CACHE_TTL_MS
      );
      if (cached && cached.result?.items) {
        map.set(
          src.id,
          reconcileScannedItemsWithTemplates(cached.result.items, src.id, templates)
        );
      }
    });
    return map;
  }, [sources, templates, scanResult]);

  const allTags = Array.from(
    new Set(templates.flatMap((t) => t.nicheTags || []))
  );

  const filteredTemplates = templates.filter((t) => {
    const matchesSearch =
      t.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      t.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
      t.nicheTags.some((tag) => tag.toLowerCase().includes(searchQuery.toLowerCase()));
    const matchesTag = selectedTag === 'all' || t.nicheTags.includes(selectedTag);
    return matchesSearch && matchesTag;
  });

  // Open Edit Metadata modal (Name, description, tags only - HTML source is non-editable)
  const handleOpenEditMetadata = (t: WebsiteTemplate) => {
    setEditingTemplate(t);
    setMetaName(t.name);
    setMetaDescription(t.description || '');
    setMetaTags((t.nicheTags || []).join(', '));
    setMetaError(null);
    setMetadataModalOpen(true);
  };

  const handleSaveMetadata = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTemplate) return;
    if (!metaName.trim()) {
      setMetaError('Template name is required.');
      return;
    }

    setSavingMeta(true);
    setMetaError(null);
    try {
      const tags = metaTags
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);

      await updateWebsiteTemplateMetadata(editingTemplate.id, {
        name: metaName.trim(),
        description: metaDescription.trim(),
        nicheTags: tags,
      });

      showToast(`Updated metadata for "${metaName}".`);
      setMetadataModalOpen(false);
      loadData();
    } catch (err: any) {
      setMetaError(err.message || 'Failed to save metadata.');
    } finally {
      setSavingMeta(false);
    }
  };

  // Duplicate metadata
  const handleDuplicate = async (t: WebsiteTemplate) => {
    if (templates.length >= 30) {
      showToast('Maximum limit of 30 templates reached. Please archive unused templates.');
      return;
    }
    try {
      await duplicateWebsiteTemplate(t.id);
      showToast(`Duplicated "${t.name}" metadata successfully.`);
      loadData();
    } catch (err: any) {
      showToast(err.message || 'Failed to duplicate template.');
    }
  };

  // Archive template (in-app modal confirmation)
  const handleConfirmArchive = async () => {
    if (!archiveTarget) return;
    const target = archiveTarget;
    setArchivingTemplate(true);
    try {
      await archiveWebsiteTemplate(target.id);
      setArchiveTarget(null);
      showToast(`Archived "${target.name}".`);
      loadData();
      if (previewTemplate?.id === target.id) {
        setPreviewTemplate(null);
      }
    } catch (err: any) {
      showToast(err.message || 'Failed to archive template.');
    } finally {
      setArchivingTemplate(false);
    }
  };

  // Window message listener for template health check probe
  useEffect(() => {
    const handleProbeMessage = (event: MessageEvent) => {
      if (!testingHealthId) return;
      if (
        event.data &&
        typeof event.data === 'object' &&
        event.data.type === 'OH_READY' &&
        event.data.version === 1
      ) {
        if (healthTimerRef.current) clearTimeout(healthTimerRef.current);
        setHealthResults((prev) => ({
          ...prev,
          [testingHealthId]: {
            status: 'healthy',
            message: 'Template listens for config',
          },
        }));
        setTestingHealthId(null);
      }
    };

    window.addEventListener('message', handleProbeMessage);
    return () => {
      window.removeEventListener('message', handleProbeMessage);
      if (healthTimerRef.current) clearTimeout(healthTimerRef.current);
    };
  }, [testingHealthId]);

  // One-click health check runner
  const handleCheckHealth = (t: WebsiteTemplate) => {
    if (!t.previewUrl) return;
    if (healthTimerRef.current) clearTimeout(healthTimerRef.current);

    setTestingHealthId(t.id);
    setHealthResults((prev) => ({
      ...prev,
      [t.id]: { status: 'testing', message: 'Testing iframe OH_READY handshake (<=8s)...' },
    }));

    healthTimerRef.current = setTimeout(() => {
      setHealthResults((prev) => ({
        ...prev,
        [t.id]: {
          status: 'timeout',
          message: 'No response: the template did not answer. Check the preview URL and message listener.',
        },
      }));
      setTestingHealthId(null);
    }, 8000);
  };

  // Detect branch from GitHub (explicit button click only)
  const handleDetectBranch = async (repoInputToUse?: string) => {
    if (isRateLimited) {
      setSourceFormError(
        buildPlainRateLimitMessage(rateLimitInfo!.resetAt)
      );
      return;
    }
    const input = repoInputToUse || sourceRepoInput;
    const parsed = parseGitHubRepoInput(input, sourceBranch, sourceFolder);
    if (!parsed.valid || !parsed.owner || !parsed.repo) {
      return;
    }
    setDetectingBranch(true);
    setSourceFormError(null);
    try {
      const details = await fetchGitHubRepoDetails(parsed.owner, parsed.repo, {
        onRateLimitUpdate: handleRateLimitUpdate,
      });
      if (details.defaultBranch) {
        setSourceBranch(details.defaultBranch);
      }
    } catch (err: any) {
      if (err instanceof GitHubRateLimitError) {
        handleRateLimitUpdate(err.rateLimit);
      }
      setSourceFormError(err.message || 'Failed to detect branch from repository.');
    } finally {
      setDetectingBranch(false);
    }
  };

  // Handle adding new GitHub source (never auto-scans)
  const handleAddSource = async (e: React.FormEvent) => {
    e.preventDefault();
    setSourceFormError(null);

    const parsed = parseGitHubRepoInput(sourceRepoInput, sourceBranch, sourceFolder);
    if (!parsed.valid || !parsed.owner || !parsed.repo) {
      setSourceFormError(parsed.error || 'Invalid repository format.');
      return;
    }

    setSavingSource(true);
    try {
      let effectiveBranch = sourceBranch.trim() || 'main';
      if (!isRateLimited) {
        const details = await fetchGitHubRepoDetails(parsed.owner, parsed.repo, {
          onRateLimitUpdate: handleRateLimitUpdate,
        });
        effectiveBranch = sourceBranch.trim() || details.defaultBranch || 'main';
      }

      const created = await saveTemplateSource({
        owner: parsed.owner,
        repo: parsed.repo,
        branch: effectiveBranch,
        folder: parsed.folder || '',
      });

      showToast(`Added GitHub source ${created.owner}/${created.repo}. Click "Scan Repository" when ready.`);
      setAddSourceModalOpen(false);
      setSourceRepoInput('');
      setSourceBranch('main');
      setSourceFolder('');
      await loadData();
      setSelectedSourceId(created.id);
      setScanResult(null);
      setScanCacheMeta(null);
      setScanError(null);
    } catch (err: any) {
      if (err instanceof GitHubRateLimitError) {
        handleRateLimitUpdate(err.rateLimit);
      }
      setSourceFormError(err.message || 'Failed to save GitHub source.');
    } finally {
      setSavingSource(false);
    }
  };

  // Select active source without scanning
  const handleSelectSource = (src: TemplateSource) => {
    setSelectedSourceId(src.id);
    setScanError(null);
    setShowScanErrorDetails(false);
    setConfirmForceRescan(false);
    setConfirmedDomains(new Set());
    setImportedPaths({});
    setExpandedErrorRows(new Set());
    hydrateCachedScanForSource(src, templates);
  };

  // Run scan for a single active source (one scan at a time, 10-minute cache unless force)
  const runScan = async (
    sourceToScan?: TemplateSource,
    options?: { force?: boolean }
  ) => {
    if (scanningRef.current) {
      return;
    }

    const targetSource =
      sourceToScan || sources.find((s) => s.id === selectedSourceId);
    if (!targetSource) {
      showToast('No GitHub source selected to scan.');
      return;
    }

    const currentRateLimit = rateLimitInfo || getGitHubRateLimitState();
    if (
      currentRateLimit &&
      currentRateLimit.remaining <= 0 &&
      Date.now() < currentRateLimit.resetAt
    ) {
      setRateLimitInfo(currentRateLimit);
      setNowMs(Date.now());
      setScanError({
        message: buildPlainRateLimitMessage(currentRateLimit.resetAt),
      });
      return;
    }

    const cacheKey = buildGitHubScanCacheKey(targetSource);
    if (!options?.force) {
      const cached = getGitHubScanCache(cacheKey, GITHUB_SCAN_CACHE_TTL_MS);
      if (cached && cached.result) {
        const latestTemplates = await getWebsiteTemplates();
        setTemplates(latestTemplates);
        const reconciledItems = reconcileScannedItemsWithTemplates(
          cached.result.items || [],
          targetSource.id,
          latestTemplates
        );
        const hydratedResult: GitHubScanResult = {
          ...cached.result,
          items: reconciledItems,
        };
        setScanError(null);
        setShowScanErrorDetails(false);
        setConfirmForceRescan(false);
        setScanResult(hydratedResult);
        setScanCacheMeta({ cachedAt: cached.cachedAt, fromCache: true });
        setNowMs(Date.now());

        const preselected = new Set<string>();
        reconciledItems.forEach((item) => {
          if (item.status === 'New' || item.status === 'Update available') {
            preselected.add(item.path);
          }
        });
        setSelectedPaths(preselected);
        return;
      }
    }

    scanningRef.current = true;
    setScanning(true);
    setScanError(null);
    setShowScanErrorDetails(false);
    setConfirmForceRescan(false);
    setScanResult(null);
    setScanCacheMeta(null);
    setSelectedPaths(new Set());
    setConfirmedDomains(new Set());
    setImportedPaths({});
    setExpandedErrorRows(new Set());

    try {
      const latestTemplates = await getWebsiteTemplates();
      setTemplates(latestTemplates);
      const result = await scanGitHubTemplateSource(targetSource, latestTemplates, {
        onRateLimitUpdate: handleRateLimitUpdate,
      });
      const cachedEntry = saveGitHubScanCache(cacheKey, result);
      setScanResult(result);
      setScanCacheMeta({ cachedAt: cachedEntry.cachedAt, fromCache: false });
      setNowMs(Date.now());

      const preselected = new Set<string>();
      result.items.forEach((item) => {
        if (item.status === 'New' || item.status === 'Update available') {
          preselected.add(item.path);
        }
      });
      setSelectedPaths(preselected);

      if (result.items.length === 0) {
        showToast('Scan complete: No templates found. See diagnostics below.');
      } else {
        showToast(`Scan complete: Found ${result.items.length} templates (${result.validCount} valid).`);
      }
    } catch (err: any) {
      if (err instanceof GitHubRateLimitError) {
        handleRateLimitUpdate(err.rateLimit);
        setScanError({
          message: err.message,
          details: err.technicalDetails,
        });
      } else {
        setScanError({
          message: err?.message || 'Scan failed.',
        });
      }
    } finally {
      scanningRef.current = false;
      setScanning(false);
    }
  };

  // Archive a source
  const handleArchiveSource = async (srcId: string) => {
    const src = sources.find((s) => s.id === srcId);
    if (!src) return;
    if (!window.confirm(`Remove GitHub source "${src.owner}/${src.repo}"? Existing imported templates will be kept.`)) {
      return;
    }
    try {
      await archiveTemplateSource(srcId);
      showToast(`Removed source "${src.owner}/${src.repo}".`);
      if (selectedSourceId === srcId) {
        setSelectedSourceId(null);
        setScanResult(null);
      }
      loadData();
    } catch (err: any) {
      showToast(err.message || 'Failed to remove source.');
    }
  };

  // Toggle selection for import
  const togglePathSelection = (path: string) => {
    const next = new Set(selectedPaths);
    if (next.has(path)) {
      next.delete(path);
    } else {
      next.add(path);
    }
    setSelectedPaths(next);
  };

  const isRowSelectable = (item: ScannedTemplateItem) =>
    (item.status === 'New' || item.status === 'Update available') && !importedPaths[item.path];

  // Select all valid items needing import/update
  const toggleSelectAllValid = () => {
    if (!scanResult) return;
    const validItems = scanResult.items.filter(isRowSelectable);
    if (validItems.length === 0) {
      setSelectedPaths(new Set());
      return;
    }
    const allSelected = validItems.every((i) => selectedPaths.has(i.path));
    if (allSelected) {
      setSelectedPaths(new Set());
    } else {
      setSelectedPaths(new Set(validItems.map((i) => i.path)));
    }
  };

  const buildImportPayloadItem = (i: ScannedTemplateItem, headSha: string) => ({
    path: i.path,
    name: i.name,
    description: i.description,
    nicheTags: i.nicheTags,
    html: i.html || '',
    blobSha: i.blobSha || 'blob',
    commitSha: i.commitSha || headSha,
    thumbnailDataUrl: i.thumbnailDataUrl,
    templateType: i.templateType || 'html',
    manifest: i.manifest,
    previewUrl: i.previewUrl,
  });

  const handleOpenImportedTemplate = (templateId?: string) => {
    setSearchQuery('');
    setSelectedTag('all');
    setActiveTab('templates');
    if (templateId) {
      setHighlightedTemplateId(templateId);
      setTimeout(() => {
        const el = document.querySelector(`[data-template-id="${templateId}"]`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 60);
      setTimeout(() => {
        setHighlightedTemplateId((cur) => (cur === templateId ? null : cur));
      }, 4500);
    }
  };

  // Per-row immediate Import / Update action (uses same importTemplatesFromGitHub function as "Import selected")
  const handleImportSingleRow = async (item: ScannedTemplateItem) => {
    const activeSource = sources.find((s) => s.id === selectedSourceId);
    if (!activeSource || !scanResult) return;

    const isImportable =
      (item.status === 'New' || item.status === 'Update available') &&
      (item.templateType === 'react' ? !!item.manifest : !!item.html);
    if (!isImportable) return;

    if (item.requiresDomainConfirmation && !confirmedDomains.has(item.path)) {
      showToast(
        `Please confirm external preview host "${item.previewHost || 'external'}" before importing.`
      );
      return;
    }

    setImportingPath(item.path);
    try {
      const res = await importTemplatesFromGitHub(activeSource.id, [
        buildImportPayloadItem(item, scanResult.headSha),
      ]);
      const latestTemplates = await getWebsiteTemplates();
      setTemplates(latestTemplates);

      const affectedTpl = res.templates[0];
      const importedId = affectedTpl?.id || item.existingTemplateId || '';
      setImportedPaths((prev) => ({ ...prev, [item.path]: importedId }));
      setSelectedPaths((prev) => {
        const next = new Set(prev);
        next.delete(item.path);
        return next;
      });
      setScanResult((prev) => {
        if (!prev) return prev;
        const nextResult: GitHubScanResult = {
          ...prev,
          items: reconcileScannedItemsWithTemplates(
            prev.items.map((row) =>
              row.path === item.path && affectedTpl
                ? {
                    ...row,
                    existingTemplateId: affectedTpl.id,
                    existingVersion: affectedTpl.version,
                  }
                : row
            ),
            activeSource.id,
            latestTemplates
          ),
        };
        saveGitHubScanCache(buildGitHubScanCacheKey(activeSource), nextResult);
        return nextResult;
      });

      showToastWithLink(
        res.updated > 0
          ? `Updated "${affectedTpl?.name || item.name}" to v${affectedTpl?.version || 1}.`
          : `Imported "${affectedTpl?.name || item.name}".`,
        'Open template',
        () => handleOpenImportedTemplate(importedId)
      );
    } catch (err: any) {
      showToast(`Import failed: ${err.message || 'Unknown error'}`);
    } finally {
      setImportingPath(null);
    }
  };

  // Import selected files
  const handleImportSelected = async () => {
    const activeSource = sources.find((s) => s.id === selectedSourceId);
    if (!activeSource || !scanResult) return;

    const itemsToImport = scanResult.items.filter(
      (item) =>
        selectedPaths.has(item.path) &&
        isRowSelectable(item) &&
        (item.templateType === 'react' ? !!item.manifest : !!item.html)
    );

    if (itemsToImport.length === 0) {
      showToast('No valid templates selected for import.');
      return;
    }

    // Verify external domain confirmation for React templates
    const unconfirmed = itemsToImport.find(
      (item) => item.requiresDomainConfirmation && !confirmedDomains.has(item.path)
    );
    if (unconfirmed) {
      showToast(
        `Please confirm external preview host "${unconfirmed.previewHost || 'external'}" before importing.`
      );
      return;
    }

    setImporting(true);
    try {
      const payload = itemsToImport.map((i) => buildImportPayloadItem(i, scanResult.headSha));

      const res = await importTemplatesFromGitHub(activeSource.id, payload);
      const latestTemplates = await getWebsiteTemplates();
      setTemplates(latestTemplates);
      const sourcesList = await getTemplateSources();
      setSources(sourcesList);

      const newImportedMap: Record<string, string> = {};
      itemsToImport.forEach((it, idx) => {
        const matched = res.templates[idx] || res.templates.find((t) => t.source?.path === it.path);
        if (matched) newImportedMap[it.path] = matched.id;
      });
      setImportedPaths((prev) => ({ ...prev, ...newImportedMap }));
      setSelectedPaths(new Set());

      setScanResult((prev) => {
        if (!prev) return prev;
        const nextResult: GitHubScanResult = {
          ...prev,
          items: reconcileScannedItemsWithTemplates(prev.items, activeSource.id, latestTemplates),
        };
        saveGitHubScanCache(buildGitHubScanCacheKey(activeSource), nextResult);
        return nextResult;
      });

      // Show success toast with clickable link to view the templates
      showToastWithLink(
        `Imported ${res.imported} new template${res.imported === 1 ? '' : 's'}, updated ${res.updated}.`,
        'View in Templates',
        () => setActiveTab('templates')
      );
    } catch (err: any) {
      showToast(`Import failed: ${err.message || 'Unknown error'}`);
    } finally {
      setImporting(false);
    }
  };

  // Re-scan single template directly from its GitHub source to refresh manifest & groups
  const handleRescanTemplate = async (t: WebsiteTemplate) => {
    if (!t.source) return;
    const src = sources.find((s) => s.id === t.source?.sourceId);
    if (!src) {
      showToast('Original GitHub source not found. Check the GitHub Sync tab.');
      return;
    }
    if (isRateLimited) {
      showToast(buildPlainRateLimitMessage(rateLimitInfo!.resetAt));
      return;
    }
    setRescanningTemplateId(t.id);
    try {
      const result = await scanGitHubTemplateSource(src, templates, {
        onRateLimitUpdate: handleRateLimitUpdate,
      });
      saveGitHubScanCache(buildGitHubScanCacheKey(src), result);
      const matched =
        result.items.find((i) => i.path === t.source?.path) ||
        (t.templateType === 'react'
          ? result.items.find((i) => i.templateType === 'react')
          : undefined);

      if (!matched || matched.status === 'Invalid' || matched.status === 'Missing in repo') {
        setSelectedSourceId(src.id);
        setScanResult(result);
        setScanCacheMeta({ cachedAt: Date.now(), fromCache: false });
        setActiveTab('sources');
        showToast(matched?.validatorReason || 'Re-scan found issues; review details in GitHub Sync.');
        return;
      }

      if (matched.requiresDomainConfirmation) {
        setSelectedSourceId(src.id);
        setScanResult(result);
        setScanCacheMeta({ cachedAt: Date.now(), fromCache: false });
        setActiveTab('sources');
        showToast(`Confirm external preview host "${matched.previewHost || 'external'}" in GitHub Sync.`);
        return;
      }

      if (matched.status === 'Unchanged') {
        showToast(`"${t.name}" is already up to date with GitHub.`);
        return;
      }

      await importTemplatesFromGitHub(src.id, [
        {
          path: matched.path,
          name: matched.name,
          description: matched.description,
          nicheTags: matched.nicheTags,
          html: matched.html || '',
          blobSha: matched.blobSha || 'blob',
          commitSha: matched.commitSha || result.headSha,
          thumbnailDataUrl: matched.thumbnailDataUrl,
          templateType: matched.templateType || 'html',
          manifest: matched.manifest,
          previewUrl: matched.previewUrl,
        },
      ]);
      await loadData();
      showToast(`Re-scanned "${t.name}" and updated template metadata & groups.`);
    } catch (err: any) {
      if (err instanceof GitHubRateLimitError) {
        handleRateLimitUpdate(err.rateLimit);
      }
      showToast(err?.message || 'Failed to re-scan template.');
    } finally {
      setRescanningTemplateId(null);
    }
  };

  const activeSource = sources.find((s) => s.id === selectedSourceId);

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 bg-[#0A0A0A] text-white text-xs font-semibold px-4 py-2.5 rounded-xl shadow-lg border border-white/10 flex items-center gap-3 animate-in slide-in-from-bottom-2">
          <CheckCircle2 size={15} className="text-[#12B76A]" />
          <span>{toastMessage}</span>
          {toastLink && (
            <button
              type="button"
              onClick={toastLink.action}
              className="px-2 py-0.5 rounded bg-white/20 hover:bg-white/30 text-white font-bold text-[11px] underline cursor-pointer"
            >
              {toastLink.label}
            </button>
          )}
        </div>
      )}

      {/* Hidden health probe iframe for live OH_READY handshake testing */}
      {testingHealthId && (
        <iframe
          key={testingHealthId}
          src={templates.find((t) => t.id === testingHealthId)?.previewUrl}
          sandbox="allow-scripts allow-same-origin"
          className="w-0 h-0 opacity-0 pointer-events-none absolute"
          title="Health Check Probe"
        />
      )}

      {/* Header & Sub-Navigation */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-2 border-b border-black/5">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-bold tracking-tight text-[#0A0A0A]">Website Templates</h1>
            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-black/5 text-[#475467]">
              {templates.length}/30 Active
            </span>
          </div>
          <p className="text-xs text-[#667085] mt-1">
            Single-file HTML designs synced directly from verified public GitHub repositories.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* Sub-Tabs Switcher */}
          <div className="inline-flex items-center p-1 rounded-xl bg-[#E9E9EC] text-xs font-semibold">
            <button
              type="button"
              onClick={() => setActiveTab('templates')}
              className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                activeTab === 'templates'
                  ? 'bg-white text-[#0A0A0A] shadow-xs'
                  : 'text-[#667085] hover:text-[#0A0A0A]'
              }`}
            >
              Templates ({templates.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('sources')}
              className={`px-3 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${
                activeTab === 'sources'
                  ? 'bg-white text-[#0A0A0A] shadow-xs'
                  : 'text-[#667085] hover:text-[#0A0A0A]'
              }`}
            >
              <FolderGit2 size={13} className="text-[#D92D50]" />
              <span>GitHub Sync</span>
            </button>
          </div>

          {activeTab === 'sources' ? (
            <button
              type="button"
              onClick={() => {
                setSourceFormError(null);
                setAddSourceModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#D92D50] hover:bg-[#C42447] text-white text-xs font-bold transition-all shadow-xs cursor-pointer"
            >
              <Plus size={14} />
              <span>Add GitHub Source</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setActiveTab('sources')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#D92D50] hover:bg-[#C42447] text-white text-xs font-bold transition-all shadow-xs cursor-pointer"
            >
              <FolderGit2 size={14} />
              <span>Sync from GitHub</span>
            </button>
          )}
        </div>
      </div>

      {/* ============================================================== */}
      {/* TAB 1: TEMPLATES BROWSER & CARDS                               */}
      {/* ============================================================== */}
      {activeTab === 'templates' && (
        <div className="space-y-5">
          {/* Search & Tag Filter Bar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white p-3 rounded-2xl border border-black/5 shadow-2xs">
            <div className="relative flex-1 max-w-md">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#667085]" />
              <input
                type="text"
                placeholder="Search templates by name, niche, or description..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-black/10 focus:border-[#D92D50] focus:ring-1 focus:ring-[#D92D50] focus:outline-none"
              />
            </div>

            {/* Tag Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
              <button
                type="button"
                onClick={() => setSelectedTag('all')}
                className={`text-xs px-2.5 py-1 rounded-full font-medium transition-all cursor-pointer whitespace-nowrap ${
                  selectedTag === 'all'
                    ? 'bg-[#101828] text-white'
                    : 'bg-[#F2F4F7] text-[#475467] hover:bg-[#EAECF0]'
                }`}
              >
                All ({templates.length})
              </button>
              {allTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setSelectedTag(tag)}
                  className={`text-xs px-2.5 py-1 rounded-full font-medium transition-all cursor-pointer whitespace-nowrap ${
                    selectedTag === tag
                      ? 'bg-[#101828] text-white'
                      : 'bg-[#F2F4F7] text-[#475467] hover:bg-[#EAECF0]'
                  }`}
                >
                  {tag}
                </button>
              ))}
            </div>
          </div>

          {/* Templates Grid */}
          {loading ? (
            <StudioCardGrid
              minCardWidth={studioSettings.cardMinWidth ?? DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS.cardMinWidth}
            >
              {Array.from({
                length:
                  studioSettings.maxConcurrentThumbnails ??
                  DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS.maxConcurrentThumbnails,
              }).map((_, idx) => (
                <div
                  key={`tpl-skel-${idx}`}
                  className="bg-white rounded-[12px] border border-[#E5E7EB] overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.05)]"
                >
                  <div className="p-3 space-y-2">
                    <div className="h-3.5 w-2/3 rounded bg-[#F3F4F6] studio-shimmer" />
                    <div className="h-3 w-1/2 rounded bg-[#F3F4F6] studio-shimmer" />
                    <div className="h-2.5 w-3/4 rounded bg-[#F3F4F6] studio-shimmer" />
                  </div>
                  <div className="aspect-[16/10] w-full border-t border-[#E5E7EB] bg-[#F3F4F6] studio-shimmer" />
                </div>
              ))}
            </StudioCardGrid>
          ) : loadError ? (
            <div className="p-10 text-center bg-white rounded-2xl border border-[#FECACA] space-y-3">
              <AlertCircle size={32} className="mx-auto text-[#DC2626]" />
              <div className="text-sm font-bold text-[#101828]">Could not load website templates</div>
              <p className="text-xs text-[#667085] max-w-sm mx-auto">{loadError}</p>
              <button
                type="button"
                onClick={loadData}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#101828] hover:bg-black text-white text-xs font-semibold cursor-pointer"
              >
                <RefreshCw size={13} />
                <span>Retry</span>
              </button>
            </div>
          ) : filteredTemplates.length === 0 ? (
            <div className="p-12 text-center bg-white rounded-2xl border border-black/5 space-y-3">
              <Layout size={32} className="mx-auto text-[#667085]" />
              <div className="text-sm font-bold text-[#101828]">No templates found</div>
              <p className="text-xs text-[#667085] max-w-sm mx-auto">
                {searchQuery || selectedTag !== 'all'
                  ? 'No templates match the current filter criteria.'
                  : 'Connect a public GitHub repository under "GitHub Sync" to scan and import templates.'}
              </p>
              {searchQuery || selectedTag !== 'all' ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedTag('all');
                  }}
                  className="text-xs font-bold text-[#D92D50] hover:underline cursor-pointer"
                >
                  Reset Filters
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setActiveTab('sources')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#D92D50] text-white text-xs font-bold cursor-pointer"
                >
                  <FolderGit2 size={13} />
                  <span>Configure GitHub Sync</span>
                </button>
              )}
            </div>
          ) : (
            <StudioCardGrid
              minCardWidth={
                studioSettings.cardMinWidth ?? DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS.cardMinWidth
              }
            >
              {(() => {
                const thumbEnabled =
                  studioSettings.previewThumbnailsEnabled ??
                  DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS.previewThumbnailsEnabled;
                const thumbVpW =
                  studioSettings.thumbnailViewportWidth ??
                  DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS.thumbnailViewportWidth;
                const thumbVpH =
                  studioSettings.thumbnailViewportHeight ??
                  DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS.thumbnailViewportHeight;
                const maxConc =
                  studioSettings.maxConcurrentThumbnails ??
                  DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS.maxConcurrentThumbnails;
                const rootMargin =
                  studioSettings.intersectionRootMargin ??
                  DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS.intersectionRootMargin;
                const timeoutMs =
                  studioSettings.thumbnailHandshakeTimeoutMs ??
                  DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS.thumbnailHandshakeTimeoutMs;
                const resendMs =
                  studioSettings.thumbnailResendDelayMs ??
                  DEFAULT_WEBSITE_STUDIO_CARD_SETTINGS.thumbnailResendDelayMs;
                const fallbackAccent =
                  studioSettings.themeColorPresets?.[0] || DEFAULT_THEME_COLOR_PRESETS[0];

                return filteredTemplates.map((t) => {
                  const isReact = t.templateType === 'react';
                  const cleanName = stripTemplatePrefix(t.name) || t.name;
                  const accentColor = getTemplateAccentColor(t, fallbackAccent);
                  const syncBadge = resolveTemplateSyncBadge(t, cachedItemsBySourceId);
                  const health = healthResults[t.id];

                  const statusChip: StudioChip = syncBadge
                    ? syncBadge
                    : t.source
                    ? { label: 'GitHub', tone: 'info' }
                    : { label: 'Local', tone: 'neutral' };

                  const chips: StudioChip[] = [
                    { label: isReact ? 'React' : 'HTML', tone: isReact ? 'success' : 'neutral' },
                    { label: `v${t.version}`, tone: 'neutral' },
                  ];
                  if (health) {
                    chips.push({
                      label:
                        health.status === 'healthy'
                          ? 'Healthy'
                          : health.status === 'testing'
                          ? 'Checking...'
                          : 'Unreachable',
                      tone:
                        health.status === 'healthy'
                          ? 'success'
                          : health.status === 'testing'
                          ? 'warning'
                          : 'danger',
                    });
                  }

                  const srcRecord = t.source
                    ? sources.find((s) => s.id === t.source?.sourceId)
                    : undefined;
                  const githubUrl =
                    srcRecord && t.source?.path
                      ? `https://github.com/${srcRecord.owner}/${srcRecord.repo}/blob/${srcRecord.branch}/${t.source.path}`
                      : undefined;

                  const menuItems: StudioCardMenuItem[] = [
                    {
                      label: 'Edit metadata',
                      icon: <Edit2 size={13} />,
                      onClick: () => handleOpenEditMetadata(t),
                    },
                  ];
                  if (t.source) {
                    menuItems.push({
                      label: rescanningTemplateId === t.id ? 'Re-scanning...' : 'Re-scan',
                      icon: (
                        <RefreshCw
                          size={13}
                          className={rescanningTemplateId === t.id ? 'animate-spin' : ''}
                        />
                      ),
                      disabled: rescanningTemplateId === t.id,
                      onClick: () => handleRescanTemplate(t),
                    });
                  }
                  if (isReact && t.previewUrl) {
                    menuItems.push({
                      label: health?.status === 'testing' ? 'Checking health...' : 'Check health',
                      icon: <Activity size={13} />,
                      disabled: health?.status === 'testing',
                      onClick: () => handleCheckHealth(t),
                    });
                  }
                  menuItems.push({
                    label: 'Duplicate',
                    icon: <Copy size={13} />,
                    onClick: () => handleDuplicate(t),
                  });
                  if (githubUrl) {
                    menuItems.push({
                      label: 'Open source on GitHub',
                      icon: <ExternalLink size={13} />,
                      href: githubUrl,
                    });
                  }
                  menuItems.push({
                    label: 'Remove',
                    icon: <Trash2 size={13} />,
                    destructive: true,
                    onClick: () => setArchiveTarget(t),
                  });

                  const tagsPreview =
                    (t.nicheTags || []).slice(0, 2).join(' · ') ||
                    (t.source ? t.source.path.split('/').pop() || 'Template' : 'Template');

                  const htmlPreview = !isReact
                    ? renderWebsiteTemplate(t.html, DUMMY_DETAILS, DUMMY_BRAND, {
                        withRibbon: false,
                      })
                    : undefined;

                  return (
                    <StudioCard
                      key={t.id}
                      dataAttributes={{ 'data-studio-card': 'template', 'data-template-id': t.id }}
                      title={cleanName}
                      brandColor={accentColor}
                      statusChip={statusChip}
                      chips={chips}
                      mutedLine={formatTemplateCardSpecLine(t)}
                      highlighted={highlightedTemplateId === t.id}
                      menuItems={menuItems}
                      onOpen={() => setPreviewTemplate(t)}
                      footerActionRow={
                        <>
                          <span className="text-[#6B7280] truncate" title={tagsPreview}>
                            {tagsPreview}
                          </span>
                          {onUseTemplate ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onUseTemplate(t.id);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-[#D92D50] hover:bg-[#C42447] text-white font-semibold cursor-pointer shrink-0"
                            >
                              <span>Use template</span>
                            </button>
                          ) : (
                            <span className="text-[11px] font-semibold text-[#111827] shrink-0">
                              Preview
                            </span>
                          )}
                        </>
                      }
                      thumbnail={{
                        mode: isReact ? 'react' : 'html',
                        previewUrl: t.previewUrl || t.manifest?.previewUrl || '',
                        config: isReact && t.manifest ? extractDefaultConfig(t.manifest) : undefined,
                        html: htmlPreview,
                        templateName: cleanName,
                        accentColor,
                        enabled: thumbEnabled,
                        viewportWidth: thumbVpW,
                        viewportHeight: thumbVpH,
                        maxConcurrent: maxConc,
                        rootMargin,
                        handshakeTimeoutMs: timeoutMs,
                        resendDelayMs: resendMs,
                      }}
                    />
                  );
                });
              })()}
            </StudioCardGrid>
          )}
        </div>
      )}

      {/* ============================================================== */}
      {/* TAB 2: GITHUB SYNC (SOURCES, SCAN & IMPORT)                    */}
      {/* ============================================================== */}
      {activeTab === 'sources' && (
        <div className="space-y-6">
          {/* Sources Selector & Actions */}
          <div className="bg-white p-5 rounded-2xl border border-black/10 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-[#0A0A0A] flex items-center gap-2">
                  <FolderGit2 size={16} className="text-[#D92D50]" />
                  <span>Configured GitHub Repositories</span>
                </h2>
                <p className="text-xs text-[#667085] mt-0.5">
                  Public repositories containing a React template (oh-template.json at the repo root) or single-file HTML templates in the configured folder.
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSourceFormError(null);
                  setAddSourceModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-black/5 hover:bg-black/10 text-[#0A0A0A] text-xs font-bold transition-all cursor-pointer self-start sm:self-auto"
              >
                <Plus size={14} />
                <span>Add Source</span>
              </button>
            </div>

            {sources.length === 0 ? (
              <div className="p-6 text-center bg-[#FAFBFD] rounded-xl border border-dashed border-black/15 space-y-2">
                <FolderGit2 size={24} className="mx-auto text-[#667085]" />
                <div className="text-xs font-bold text-[#101828]">No GitHub sources configured</div>
                <p className="text-xs text-[#667085] max-w-sm mx-auto">
                  Click "Add Source" to connect a public GitHub repository (e.g. <code>owner/repo</code>).
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {sources.map((src) => {
                    const isSelected = src.id === selectedSourceId;
                    return (
                      <div
                        key={src.id}
                        onClick={() => handleSelectSource(src)}
                        className={`p-3.5 rounded-xl border transition-all cursor-pointer flex flex-col justify-between gap-2 ${
                          isSelected
                            ? 'bg-white border-[#D92D50] ring-1 ring-[#D92D50] shadow-xs'
                            : 'bg-[#FAFBFD] border-black/10 hover:border-black/20'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-xs text-[#0A0A0A] truncate">
                              {src.owner}/{src.repo}
                            </span>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-black/5 text-[#475467]">
                              {src.branch}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#667085] flex items-center gap-1.5">
                            <GitBranch size={11} />
                            <span>Folder: <code>{src.folder || '(repo root)'}</code></span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-black/5 text-[10px] text-[#667085]">
                          <span>
                            {src.lastScanAt
                              ? `Scanned ${new Date(src.lastScanAt).toLocaleDateString()}`
                              : 'Not yet scanned'}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleArchiveSource(src.id);
                            }}
                            className="text-[#98A2B3] hover:text-[#D92D50] cursor-pointer"
                            title="Remove source"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Scan Action Bar */}
                {activeSource && (
                  <div className="pt-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-t border-black/5">
                    <div className="text-xs text-[#475467]">
                      Active source: <strong>{activeSource.owner}/{activeSource.repo}</strong> (branch: <code>{activeSource.branch}</code>, folder: <code>{activeSource.folder || '(repo root)'}</code>)
                    </div>

                    <div className="flex flex-col sm:items-end gap-1.5">
                      <button
                        type="button"
                        disabled={scanning || isRateLimited}
                        onClick={() => runScan(activeSource, { force: true })}
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#D92D50] hover:bg-[#C42447] text-white text-xs font-bold transition-all shadow-xs disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                      >
                        <RefreshCw size={14} className={scanning ? 'animate-spin' : ''} />
                        <span>
                          {scanning
                            ? 'Scanning Repository...'
                            : isRateLimited
                            ? `Rate limited (${resetCountdownMinutes} min)`
                            : 'Scan Repository'}
                        </span>
                      </button>

                      <div className="text-[11px] text-[#667085] text-right">
                        {rateLimitInfo ? (
                          <span>
                            GitHub requests left this hour: {rateLimitInfo.remaining} (resets at{' '}
                            {formatGitHubResetTime(rateLimitInfo.resetAt)})
                          </span>
                        ) : (
                          <span>
                            GitHub requests left this hour: {GITHUB_UNAUTH_HOURLY_LIMIT} (React templates use 0 API requests)
                          </span>
                        )}
                      </div>
                      {isRateLimited && rateLimitInfo && (
                        <div className="text-[11px] font-medium text-[#B42318]">
                          Scan locked until reset ({resetCountdownMinutes} min remaining)
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Scan Errors */}
          {scanError && (
            <div className="p-4 rounded-xl bg-[#FEECEB] border border-[#FECDCA] text-[#D92D50] text-xs flex items-start gap-2.5">
              <ShieldAlert size={16} className="shrink-0 mt-0.5" />
              <div className="flex-1 space-y-1.5">
                <div className="font-bold">Scan Failed</div>
                <div className="text-xs text-[#912018]">{scanError.message}</div>
                {scanError.details && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setShowScanErrorDetails((prev) => !prev)}
                      className="text-[11px] font-semibold text-[#912018] underline hover:text-[#7A271A] cursor-pointer"
                    >
                      {showScanErrorDetails ? 'Hide details' : 'Show details'}
                    </button>
                    {showScanErrorDetails && (
                      <div className="mt-1.5 p-2 rounded bg-white/70 border border-[#FECDCA] font-mono text-[11px] text-[#7A271A] break-all">
                        {scanError.details}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Scan Results Table */}
          {scanResult && (
            <div className="bg-white rounded-2xl border border-black/10 overflow-hidden shadow-2xs space-y-4 p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-black/5">
                <div>
                  <h3 className="text-sm font-bold text-[#0A0A0A] flex items-center gap-2 flex-wrap">
                    <span>Scan Results</span>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-black/5 text-[#475467]">
                      Head: {scanResult.headSha.slice(0, 7)}
                    </span>
                  </h3>
                  <div className="flex items-center gap-2.5 flex-wrap text-xs text-[#667085] mt-0.5">
                    <span>
                      {scanResult.items.length} files found. Nothing is imported until you click "Import selected".
                    </span>
                    {scanCacheMeta?.fromCache && (
                      <span className="inline-flex items-center gap-2 text-[11px] text-[#475467]">
                        <span>
                          · Scanned {Math.max(0, Math.floor((nowMs - scanCacheMeta.cachedAt) / MS_PER_MINUTE))} min ago (cached)
                        </span>
                        {!confirmForceRescan ? (
                          <button
                            type="button"
                            disabled={scanning || isRateLimited}
                            onClick={() => setConfirmForceRescan(true)}
                            className="font-semibold text-[#D92D50] hover:underline disabled:opacity-40 cursor-pointer"
                          >
                            Force rescan
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1.5">
                            <span className="text-[#344054] font-medium">Rescan now?</span>
                            <button
                              type="button"
                              disabled={scanning || isRateLimited}
                              onClick={() => runScan(activeSource, { force: true })}
                              className="font-bold text-[#D92D50] hover:underline cursor-pointer"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmForceRescan(false)}
                              className="text-[#667085] hover:underline cursor-pointer"
                            >
                              Cancel
                            </button>
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={toggleSelectAllValid}
                    className="px-3 py-1.5 rounded-lg border border-black/10 text-xs font-semibold text-[#344054] hover:bg-black/5 transition-all cursor-pointer"
                  >
                    Select All Valid
                  </button>

                  {(() => {
                    const activeSelectedCount = scanResult.items.filter(
                      (item) => selectedPaths.has(item.path) && isRowSelectable(item)
                    ).length;
                    return (
                      <button
                        type="button"
                        disabled={importing || activeSelectedCount === 0}
                        onClick={handleImportSelected}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#D92D50] hover:bg-[#C42447] text-white text-xs font-bold transition-all shadow-xs disabled:opacity-50 cursor-pointer"
                      >
                        <span>
                          {importing ? 'Importing...' : `Import selected (${activeSelectedCount})`}
                        </span>
                        <ArrowRight size={13} />
                      </button>
                    );
                  })()}
                </div>
              </div>

              {(scanResult.ignoredHtmlCount ?? 0) > 0 && (
                <p className="text-[11px] text-[#667085]">
                  Ignored {scanResult.ignoredHtmlCount} HTML helper{' '}
                  {scanResult.ignoredHtmlCount === 1 ? 'file' : 'files'} (test pages)
                </p>
              )}

              {scanResult.items.length === 0 ? (
                <div className="p-6 bg-[#FAFBFD] rounded-xl border border-black/10 space-y-4">
                  <div className="flex items-start gap-3">
                    <ShieldAlert size={20} className="text-[#B54708] shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <h4 className="text-xs font-bold text-[#101828]">No templates found in repository scan</h4>
                      <p className="text-xs text-[#667085]">
                        Scan inspected repository branch and folder paths, but did not find any valid HTML templates or React template manifest.
                      </p>
                    </div>
                  </div>

                  {/* DIAGNOSTIC PANEL */}
                  {scanResult.diagnostics && (
                    <div className="p-4 bg-white rounded-xl border border-black/10 space-y-3">
                      <div className="text-[11px] font-bold text-[#101828] uppercase tracking-wider">
                        Scan Diagnostic Details
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                        <div className="p-2.5 rounded-lg bg-[#FAFBFD] border border-black/5">
                          <span className="text-[10px] text-[#667085] block">Branch</span>
                          <span className="font-mono font-semibold text-[#101828]">{scanResult.diagnostics.branch}</span>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#FAFBFD] border border-black/5">
                          <span className="text-[10px] text-[#667085] block">Folder Inspected</span>
                          <span className="font-mono font-semibold text-[#101828]">
                            {scanResult.diagnostics.folder || '(repo root)'}
                          </span>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#FAFBFD] border border-black/5">
                          <span className="text-[10px] text-[#667085] block">Files in Tree</span>
                          <span className="font-mono font-semibold text-[#101828]">{scanResult.diagnostics.totalTreeFiles}</span>
                        </div>
                        <div className="p-2.5 rounded-lg bg-[#FAFBFD] border border-black/5">
                          <span className="text-[10px] text-[#667085] block">package.json</span>
                          <span className={`font-semibold ${scanResult.diagnostics.hasPackageJson ? 'text-[#12B76A]' : 'text-[#667085]'}`}>
                            {scanResult.diagnostics.hasPackageJson ? 'Found' : 'Not found'}
                          </span>
                        </div>
                      </div>

                      <div className="p-3 rounded-lg bg-[#FEF0C7] border border-[#FEDF89] text-xs text-[#B54708] flex items-start gap-2">
                        <Info size={15} className="shrink-0 mt-0.5" />
                        <div className="space-y-0.5">
                          <div className="font-bold">Scan Diagnostics &amp; Hint:</div>
                          <p className="text-[11px] leading-relaxed">{scanResult.diagnostics.hint}</p>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-black/10 text-[#667085] text-[11px] uppercase tracking-wider bg-[#FAFBFD]">
                        <th className="py-2.5 px-3 w-10 text-center">Select</th>
                        <th className="py-2.5 px-3 w-20">Type</th>
                        <th className="py-2.5 px-3">File / Template</th>
                        <th className="py-2.5 px-3">Size</th>
                        <th className="py-2.5 px-3">Detected Name &amp; Tags</th>
                        <th className="py-2.5 px-3">Status &amp; Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-black/5">
                      {scanResult.items.map((item) => {
                        const justImportedId = importedPaths[item.path];
                        const isJustImported = justImportedId !== undefined;
                        const isSelectable = isRowSelectable(item);
                        const isChecked = isSelectable && selectedPaths.has(item.path);
                        const isRowImporting = importingPath === item.path;

                        const rawErrors =
                          item.errors && item.errors.length > 0
                            ? item.errors
                            : item.validatorReason
                            ? item.validatorReason.split('; ')
                            : [];
                        const groupedErrors = groupValidationErrorsByField(rawErrors);
                        const isErrorExpanded = expandedErrorRows.has(item.path);
                        const maxVisibleErrors = 5;
                        const totalGroupedCount =
                          groupedErrors.length > 1
                            ? groupedErrors.length
                            : groupedErrors[0]?.messages.length || 0;
                        const visibleErrorGroups =
                          groupedErrors.length > 1
                            ? isErrorExpanded
                              ? groupedErrors
                              : groupedErrors.slice(0, maxVisibleErrors)
                            : groupedErrors.map((g) => ({
                                ...g,
                                messages: isErrorExpanded
                                  ? g.messages
                                  : g.messages.slice(0, maxVisibleErrors),
                              }));
                        const hasOverflowErrors = totalGroupedCount > maxVisibleErrors;
                        const fullErrorsPlainText = groupedErrors
                          .map((g) => `${g.field}: ${g.messages.join(' | ')}`)
                          .join('\n');

                        let statusLabel: React.ReactNode = null;
                        if (isJustImported) {
                          statusLabel = (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#12B76A]">
                              <CheckCircle2 size={12} />
                              <span>Imported</span>
                            </span>
                          );
                        } else if (item.status === 'New') {
                          statusLabel = (
                            <span className="text-[11px] font-semibold text-[#12B76A]">
                              Valid (New)
                            </span>
                          );
                        } else if (item.status === 'Update available') {
                          statusLabel = (
                            <span className="text-[11px] font-semibold text-[#B54708]">
                              Update available (v{item.existingVersion} → v{(item.existingVersion || 1) + 1})
                            </span>
                          );
                        } else if (item.status === 'Unchanged') {
                          statusLabel = (
                            <span className="text-[11px] font-medium text-[#475467]">
                              Up to date{item.existingVersion ? ` (v${item.existingVersion})` : ''}
                            </span>
                          );
                        } else if (item.status === 'Missing in repo') {
                          statusLabel = (
                            <span className="text-[11px] font-medium text-[#667085]">
                              Missing in repo
                            </span>
                          );
                        } else if (item.status === 'Invalid') {
                          statusLabel = (
                            <span className="text-[11px] font-semibold text-[#D92D50]">
                              Invalid
                            </span>
                          );
                        }

                        return (
                          <tr
                            key={item.path}
                            className={`hover:bg-[#FAFBFD] transition-colors ${
                              isChecked ? 'bg-[#FAFBFD]' : ''
                            }`}
                          >
                            <td className="py-2.5 px-3 text-center">
                              <input
                                type="checkbox"
                                disabled={!isSelectable}
                                checked={isChecked}
                                onChange={() => togglePathSelection(item.path)}
                                className="rounded text-[#D92D50] focus:ring-[#D92D50] cursor-pointer disabled:opacity-30"
                              />
                            </td>
                            <td className="py-2.5 px-3">
                              {item.templateType === 'react' ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#F0FDF4] text-[#16A34A] border border-[#BBF7D0]">
                                  <FileCode size={11} />
                                  <span>React</span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-black/5 text-[#475467]">
                                  <span>HTML</span>
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-mono text-[11px] font-semibold text-[#101828]">
                                {item.path}
                              </div>
                              <div className="text-[10px] text-[#667085]">
                                {item.blobSha ? `blob ${item.blobSha.slice(0, 7)}` : ''}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-[#667085] whitespace-nowrap">
                              {item.sizeBytes > 0
                                ? `${(item.sizeBytes / 1024).toFixed(1)} KB`
                                : '-'}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-medium text-[#101828]">{item.name}</div>
                              {item.nicheTags.length > 0 && (
                                <div className="text-[10px] text-[#667085] mt-0.5">
                                  {item.nicheTags.join(' · ')}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2 flex-wrap">
                                  <div>{statusLabel}</div>

                                  {isJustImported ? (
                                    <button
                                      type="button"
                                      onClick={() => handleOpenImportedTemplate(justImportedId)}
                                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#D92D50] hover:underline cursor-pointer"
                                    >
                                      <span>Open template</span>
                                      <ArrowRight size={11} />
                                    </button>
                                  ) : item.status === 'New' ? (
                                    <button
                                      type="button"
                                      disabled={importing || isRowImporting}
                                      onClick={() => handleImportSingleRow(item)}
                                      className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#D92D50] hover:bg-[#C42447] text-white text-[11px] font-bold transition-all shadow-2xs disabled:opacity-50 cursor-pointer"
                                    >
                                      <span>{isRowImporting ? 'Importing...' : 'Import'}</span>
                                    </button>
                                  ) : item.status === 'Update available' ? (
                                    <button
                                      type="button"
                                      disabled={importing || isRowImporting}
                                      onClick={() => handleImportSingleRow(item)}
                                      className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-[#D92D50] hover:bg-[#C42447] text-white text-[11px] font-bold transition-all shadow-2xs disabled:opacity-50 cursor-pointer"
                                    >
                                      <span>{isRowImporting ? 'Updating...' : 'Update'}</span>
                                    </button>
                                  ) : null}
                                </div>

                                {groupedErrors.length > 0 && (
                                  <div className="rounded-lg bg-[#FEECEB]/60 border border-[#FECDCA] p-2 space-y-1.5">
                                    <div className="space-y-1">
                                      {visibleErrorGroups.map((group) => (
                                        <div key={group.field} className="text-[11px] leading-snug">
                                          <span className="font-mono font-semibold text-[#912018]">
                                            {group.field}
                                          </span>
                                          <span className="text-[#B42318]">
                                            {': '}
                                            {group.messages.join(' • ')}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                    <div className="flex items-center gap-3 pt-1 border-t border-[#FECDCA]/70">
                                      {hasOverflowErrors && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setExpandedErrorRows((prev) => {
                                              const next = new Set(prev);
                                              if (next.has(item.path)) next.delete(item.path);
                                              else next.add(item.path);
                                              return next;
                                            });
                                          }}
                                          className="text-[10px] font-semibold text-[#912018] hover:underline cursor-pointer"
                                        >
                                          {isErrorExpanded ? 'Show fewer' : `Show all (${totalGroupedCount})`}
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => copyToClipboard(fullErrorsPlainText, `err:${item.path}`)}
                                        className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#475467] hover:text-[#101828] cursor-pointer"
                                      >
                                        {copiedKey === `err:${item.path}` ? (
                                          <>
                                            <Check size={10} className="text-[#12B76A]" />
                                            <span className="text-[#12B76A]">Copied</span>
                                          </>
                                        ) : (
                                          <>
                                            <Copy size={10} />
                                            <span>Copy errors</span>
                                          </>
                                        )}
                                      </button>
                                    </div>
                                  </div>
                                )}

                                {item.warnings && item.warnings.length > 0 && (
                                  <div className="text-[10px] text-amber-800 bg-amber-50 p-1.5 rounded border border-amber-200 leading-snug space-y-0.5 mt-1">
                                    {item.warnings.map((w, wIdx) => (
                                      <div key={wIdx} className="flex items-start gap-1">
                                        <span className="font-semibold shrink-0">Warning:</span>
                                        <span>{w}</span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {item.requiresDomainConfirmation && item.previewHost && !isJustImported && (
                                  <label className="flex items-center gap-1.5 text-[10px] text-[#B54708] bg-[#FEF0C7] p-1.5 rounded border border-[#FEDF89] mt-1 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={confirmedDomains.has(item.path)}
                                      onChange={() => {
                                        const next = new Set(confirmedDomains);
                                        if (next.has(item.path)) next.delete(item.path);
                                        else next.add(item.path);
                                        setConfirmedDomains(next);
                                      }}
                                      className="rounded text-[#D92D50] focus:ring-[#D92D50] cursor-pointer"
                                    />
                                    <span>Confirm external preview host: <strong>{item.previewHost}</strong></span>
                                  </label>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Help Panel: Expected Layout & Manifest Example */}
          <div className="bg-[#FAFBFD] border border-black/10 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-[#101828] uppercase tracking-wider flex items-center gap-2">
                <Info size={14} className="text-[#D92D50]" />
                <span>GitHub Template Requirements</span>
              </h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* React Layout */}
              <div className="bg-white p-4 rounded-xl border border-black/10 space-y-2">
                <div className="flex items-center gap-1.5 font-bold text-xs text-[#101828]">
                  <FileCode size={14} className="text-[#16A34A]" />
                  <span>React Template Layout (Repo Root)</span>
                </div>
                <pre className="p-2.5 bg-[#FAFBFD] rounded-lg border border-black/5 font-mono text-[11px] text-[#344054] overflow-x-auto leading-relaxed">
{`your-react-template/
├── oh-template.json       (Required: schemaVersion: 1)
├── public/
│   └── site.config.json   (Default site config)
├── src/
│   ├── siteConfig.ts      (Config schema & postMessage)
│   └── App.tsx            (Listens for OH_CONFIG)
└── package.json`}
                </pre>
                <p className="text-[11px] text-[#667085]">
                  React templates must have <code>oh-template.json</code> at root (up to 200 fields, 20 lists, 30 groups). The preview URL must respond with <code>OH_READY</code> via postMessage.
                </p>
              </div>

              {/* HTML Layout */}
              <div className="bg-white p-4 rounded-xl border border-black/10 space-y-2">
                <div className="flex items-center gap-1.5 font-bold text-xs text-[#101828]">
                  <Layout size={14} className="text-[#D92D50]" />
                  <span>HTML Template Layout (Folder)</span>
                </div>
                <pre className="p-2.5 bg-[#FAFBFD] rounded-lg border border-black/5 font-mono text-[11px] text-[#344054] overflow-x-auto leading-relaxed">
{`your-html-repo/
└── templates/
    ├── clinic-modern.html (Required: single-file HTML)
    ├── clinic-modern.json (Optional sidecar metadata)
    └── clinic-modern.png  (Optional thumbnail)`}
                </pre>
                <p className="text-[11px] text-[#667085]">
                  Place single-file HTML templates inside a folder (e.g. <code>templates</code>) with CSS in <code>&lt;style&gt;</code> tags.
                </p>
              </div>
            </div>

            {/* Example Manifest */}
            <div className="bg-white p-4 rounded-xl border border-black/10 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-xs text-[#101828]">
                  Example <code>oh-template.json</code> Manifest
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const sample = JSON.stringify(
                      {
                        schemaVersion: 1,
                        name: 'Modern Clinic Pro',
                        description: 'Clean medical and healthcare landing page with dynamic theme controls.',
                        category: 'Medical',
                        nicheTags: ['medical', 'clinic', 'dentist'],
                        previewUrl: 'https://preview-clinic.pages.dev',
                        fields: [
                          {
                            key: 'businessName',
                            label: 'Clinic Name',
                            type: 'text',
                            section: 'General',
                            defaultValue: 'Fitzwilliam Practice',
                            required: true,
                          },
                          {
                            key: 'primaryColor',
                            label: 'Primary Accent Color',
                            type: 'color',
                            section: 'Theme',
                            defaultValue: '#D92D50',
                          },
                          {
                            key: 'enableOnlineBooking',
                            label: 'Enable Online Booking',
                            type: 'boolean',
                            section: 'Features',
                            defaultValue: true,
                          },
                        ],
                      },
                      null,
                      2
                    );
                    navigator.clipboard.writeText(sample);
                    setCopiedKey('sample-manifest');
                    setTimeout(() => setCopiedKey(null), 2500);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#FAFBFD] hover:bg-black/5 text-[#344054] text-[11px] font-semibold border border-black/10 cursor-pointer"
                >
                  {copiedKey === 'sample-manifest' ? (
                    <>
                      <Check size={12} className="text-[#12B76A]" />
                      <span>Copied!</span>
                    </>
                  ) : (
                    <>
                      <Copy size={12} />
                      <span>Copy Manifest JSON</span>
                    </>
                  )}
                </button>
              </div>
              <pre className="p-3 bg-[#FAFBFD] rounded-lg border border-black/5 font-mono text-[11px] text-[#344054] overflow-x-auto leading-relaxed max-h-48">
{`{
  "schemaVersion": 1,
  "name": "Modern Clinic Pro",
  "description": "Clean medical and healthcare landing page with dynamic theme controls.",
  "category": "Medical",
  "nicheTags": ["medical", "clinic", "dentist"],
  "previewUrl": "https://preview-clinic.pages.dev",
  "fields": [
    {
      "key": "businessName",
      "label": "Clinic Name",
      "type": "text",
      "section": "General",
      "defaultValue": "Fitzwilliam Practice",
      "required": true
    },
    {
      "key": "primaryColor",
      "label": "Primary Accent Color",
      "type": "color",
      "section": "Theme",
      "defaultValue": "#D92D50"
    },
    {
      "key": "enableOnlineBooking",
      "label": "Enable Online Booking",
      "type": "boolean",
      "section": "Features",
      "defaultValue": true
    }
  ]
}`}
              </pre>
            </div>

            <div className="p-3 rounded-xl bg-white border border-black/5 text-xs text-[#344054] space-y-1">
              <div className="font-bold text-[#0A0A0A]">Important Policy:</div>
              <p className="text-[11px] text-[#475467]">
                Do not put client data in this repo. The app only reads from GitHub; it never writes to it.
              </p>
              <p className="text-[11px] text-[#667085] pt-0.5">
                Public repositories only. GitHub API rate limits (60 unauthenticated requests/hour) apply.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL: ADD GITHUB SOURCE                                       */}
      {/* ============================================================== */}
      {addSourceModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden border border-black/10">
            <div className="px-6 py-4 border-b border-black/10 flex items-center justify-between bg-[#FAFBFD]">
              <div>
                <h3 className="text-sm font-bold text-[#101828]">Add GitHub Template Source</h3>
                <span className="text-xs text-[#667085]">
                  Public repositories only. Tokens are never stored.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setAddSourceModalOpen(false)}
                className="p-1 rounded-lg hover:bg-black/5 text-[#667085] hover:text-[#101828] cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleAddSource} className="p-6 space-y-4 text-xs">
              {sourceFormError && (
                <div className="p-3 rounded-xl bg-[#FEECEB] border border-[#FECDCA] text-[#D92D50] text-xs">
                  {sourceFormError}
                </div>
              )}

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-[#101828]">Repository *</label>
                  {detectingBranch && (
                    <span className="text-[10px] text-[#D92D50] flex items-center gap-1 font-medium">
                      <RefreshCw size={10} className="animate-spin" /> Detecting default branch...
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    placeholder="e.g. openhours/templates or https://github.com/owner/repo"
                    value={sourceRepoInput}
                    onChange={(e) => setSourceRepoInput(e.target.value)}
                    className="flex-1 px-3 py-2 text-xs rounded-lg border border-black/10 focus:border-[#D92D50] focus:ring-1 focus:ring-[#D92D50] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={detectingBranch || isRateLimited || !sourceRepoInput.trim()}
                    onClick={() => handleDetectBranch(sourceRepoInput)}
                    className="px-2.5 py-1.5 rounded-lg border border-black/10 hover:bg-black/5 text-xs text-[#344054] font-medium disabled:opacity-40 cursor-pointer shrink-0"
                    title="Detect default branch"
                  >
                    Detect
                  </button>
                </div>
                <span className="text-[10px] text-[#667085] block">
                  Format: <code>owner/repo</code> or full github.com URL. Must be a public repository.
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-[#101828]">Branch</label>
                  <input
                    type="text"
                    required
                    placeholder="main"
                    value={sourceBranch}
                    onChange={(e) => setSourceBranch(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-black/10 focus:border-[#D92D50] focus:ring-1 focus:ring-[#D92D50] focus:outline-none font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-[#101828]">Folder Path</label>
                  <input
                    type="text"
                    placeholder="Leave empty for React (manifest at root)"
                    value={sourceFolder}
                    onChange={(e) => setSourceFolder(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-black/10 focus:border-[#D92D50] focus:ring-1 focus:ring-[#D92D50] focus:outline-none font-mono"
                  />
                  <span className="text-[10px] text-[#667085] block leading-tight">
                    Leave empty for React templates (manifest at repo root). Use a folder only for HTML templates.
                  </span>
                </div>
              </div>

              <div className="p-3 bg-[#FAFBFD] rounded-xl border border-black/5 text-[11px] text-[#667085]">
                Note: Branch and folder reject <code>..</code> path traversals and leading slashes.
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-black/5">
                <button
                  type="button"
                  onClick={() => setAddSourceModalOpen(false)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-[#475467] hover:bg-black/5 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSource}
                  className="px-4 py-2 rounded-lg bg-[#D92D50] hover:bg-[#C42447] text-white text-xs font-bold transition-all shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  {savingSource ? 'Connecting...' : 'Connect Source'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL: EDIT METADATA ONLY (SOURCE NOT EDITABLE)                */}
      {/* ============================================================== */}
      {metadataModalOpen && editingTemplate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden border border-black/10">
            <div className="px-6 py-4 border-b border-black/10 flex items-center justify-between bg-[#FAFBFD]">
              <div>
                <h3 className="text-sm font-bold text-[#101828]">Edit Template Metadata</h3>
                <span className="text-xs text-[#667085]">
                  Source code is immutable. Only presentation metadata can be updated.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMetadataModalOpen(false)}
                className="p-1 rounded-lg hover:bg-black/5 text-[#667085] hover:text-[#101828] cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSaveMetadata} className="p-6 space-y-4 text-xs">
              {metaError && (
                <div className="p-3 rounded-xl bg-[#FEECEB] border border-[#FECDCA] text-[#D92D50] text-xs">
                  {metaError}
                </div>
              )}

              <div className="space-y-1">
                <label className="font-bold text-[#101828]">Template Name *</label>
                <input
                  type="text"
                  required
                  value={metaName}
                  onChange={(e) => setMetaName(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-black/10 focus:border-[#D92D50] focus:ring-1 focus:ring-[#D92D50] focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-[#101828]">Description</label>
                <textarea
                  rows={3}
                  value={metaDescription}
                  onChange={(e) => setMetaDescription(e.target.value)}
                  placeholder="Summary of layout, ideal use case..."
                  className="w-full p-2.5 text-xs rounded-lg border border-black/10 focus:border-[#D92D50] focus:ring-1 focus:ring-[#D92D50] focus:outline-none resize-none"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-[#101828]">Niche Tags (comma-separated)</label>
                <input
                  type="text"
                  value={metaTags}
                  onChange={(e) => setMetaTags(e.target.value)}
                  placeholder="Medical, Dental, Single-Page"
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-black/10 focus:border-[#D92D50] focus:ring-1 focus:ring-[#D92D50] focus:outline-none"
                />
              </div>

              <div className="p-3 bg-[#FAFBFD] rounded-xl border border-black/5 text-[11px] text-[#667085] space-y-1">
                <div className="font-bold text-[#101828]">Template Provenance:</div>
                <div>
                  {editingTemplate.source ? (
                    <span>GitHub: {editingTemplate.source.path} @ {editingTemplate.source.commitSha.slice(0, 7)}</span>
                  ) : (
                    <span>Local (legacy) template</span>
                  )}
                </div>
                <div className="text-[10px] text-[#475467]">
                  To update template HTML, push the new code to GitHub and run "Scan Repository".
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-black/5">
                <button
                  type="button"
                  onClick={() => setMetadataModalOpen(false)}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-[#475467] hover:bg-black/5 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingMeta}
                  className="px-4 py-2 rounded-lg bg-[#D92D50] hover:bg-[#C42447] text-white text-xs font-bold transition-all shadow-xs disabled:opacity-50 cursor-pointer"
                >
                  {savingMeta ? 'Saving...' : 'Update Metadata'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL: SANDBOXED IFRAME PREVIEW                                */}
      {/* ============================================================== */}
      {previewTemplate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl w-full max-w-5xl h-[90vh] flex flex-col shadow-2xl overflow-hidden border border-black/10">
            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-black/10 flex items-center justify-between bg-[#FAFBFD]">
              <div className="flex items-center gap-3">
                <Layout size={18} className="text-[#D92D50]" />
                <div>
                  <h3 className="text-sm font-bold text-[#101828] flex items-center gap-2">
                    <span>{previewTemplate.name}</span>
                    <span className="text-[10px] font-normal text-[#667085]">
                      (Rendered in sandboxed iframe with sample data)
                    </span>
                  </h3>
                </div>
              </div>

              {/* Device Selector */}
              <div className="flex items-center gap-1 bg-white p-1 rounded-lg border border-black/10">
                <button
                  type="button"
                  onClick={() => setPreviewDevice('desktop')}
                  className={`p-1.5 rounded transition-all cursor-pointer ${
                    previewDevice === 'desktop' ? 'bg-[#101828] text-white' : 'text-[#667085] hover:text-[#101828]'
                  }`}
                  title="Desktop (100%)"
                >
                  <Monitor size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewDevice('tablet')}
                  className={`p-1.5 rounded transition-all cursor-pointer ${
                    previewDevice === 'tablet' ? 'bg-[#101828] text-white' : 'text-[#667085] hover:text-[#101828]'
                  }`}
                  title="Tablet (768px)"
                >
                  <Tablet size={14} />
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewDevice('mobile')}
                  className={`p-1.5 rounded transition-all cursor-pointer ${
                    previewDevice === 'mobile' ? 'bg-[#101828] text-white' : 'text-[#667085] hover:text-[#101828]'
                  }`}
                  title="Mobile (375px)"
                >
                  <Smartphone size={14} />
                </button>
              </div>

              <div className="flex items-center gap-2">
                {onUseTemplate && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = previewTemplate.id;
                      setPreviewTemplate(null);
                      onUseTemplate(targetId);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#D92D50] hover:bg-[#C42447] text-white text-xs font-bold cursor-pointer"
                  >
                    Use template
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPreviewTemplate(null)}
                  className="p-1 rounded-lg hover:bg-black/5 text-[#667085] hover:text-[#101828] transition-all cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Sandboxed iframe container */}
            <div className="flex-1 bg-[#EEF2F6] flex items-center justify-center p-4 overflow-auto">
              <div
                className={`bg-white rounded-xl shadow-lg overflow-hidden transition-all duration-200 border border-black/10 flex flex-col ${
                  previewDevice === 'desktop'
                    ? 'w-full h-full'
                    : previewDevice === 'tablet'
                    ? 'w-[768px] h-full max-h-[800px]'
                    : 'w-[375px] h-full max-h-[720px]'
                }`}
              >
                {previewTemplate.templateType === 'react' && previewTemplate.previewUrl ? (
                  <ReactTemplatePreview
                    previewUrl={previewTemplate.previewUrl}
                    config={previewTemplate.manifest ? extractDefaultConfig(previewTemplate.manifest) : {}}
                    devicePreset={previewDevice}
                    onDevicePresetChange={setPreviewDevice}
                  />
                ) : (
                  <iframe
                    title="Template Preview"
                    srcDoc={renderWebsiteTemplate(previewTemplate.html, DUMMY_DETAILS, DUMMY_BRAND, { withRibbon: true })}
                    sandbox=""
                    className="w-full h-full border-none"
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* MODAL: CONFIRM REMOVE / ARCHIVE TEMPLATE                       */}
      {/* ============================================================== */}
      {archiveTarget && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden border border-black/10 p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#101828]">
                  Remove &ldquo;{stripTemplatePrefix(archiveTarget.name) || archiveTarget.name}&rdquo;?
                </h3>
                <p className="text-xs text-[#667085] mt-1">
                  This archives the template so it no longer appears in Website Studio. Existing projects created from it remain intact.
                </p>
              </div>
              <button
                type="button"
                disabled={archivingTemplate}
                onClick={() => setArchiveTarget(null)}
                className="p-1 text-gray-400 hover:text-black rounded-lg cursor-pointer"
                aria-label="Close remove dialog"
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-black/5">
              <button
                type="button"
                disabled={archivingTemplate}
                onClick={() => setArchiveTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold border border-black/10 text-[#344054] hover:bg-black/5 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={archivingTemplate}
                onClick={handleConfirmArchive}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-[#D92D50] hover:bg-[#C42447] text-white cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                <Trash2 size={13} />
                <span>{archivingTemplate ? 'Removing...' : 'Remove template'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
