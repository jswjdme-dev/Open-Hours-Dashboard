import React, { useState, useMemo } from 'react';
import {
  Sparkles,
  Copy,
  Plus,
  Trash2,
  ChevronUp,
  ChevronDown,
  Upload,
  Image as ImageIcon,
  AlertTriangle,
  Check,
  CheckCircle2,
  Shuffle,
  Lock,
  Unlock,
  Search,
  X,
} from 'lucide-react';
import {
  getNestedValue,
  setNestedValue,
  applyClientRecordToConfig,
  isStringArrayList,
  getManifestFieldDefault,
  normalizeToNestedConfig,
} from '../../lib/reactTemplateManifest.ts';
import { calculateContrastRatio } from '../../lib/templateEngine.ts';
import {
  Client,
  WebsiteProject,
  ReactTemplateManifest,
  ManifestField,
  ManifestListField,
} from '../../types/index.ts';

export interface ReactSchemaFormProps {
  manifest: ReactTemplateManifest;
  config: Record<string, any>;
  onChange: (newConfig: Record<string, any>) => void;
  touchedKeys?: Set<string>;
  onFieldTouched?: (key: string) => void;
  onSaveDraft?: () => void;
  onSaveAndUpdatePreview?: () => void;
  onNextStep?: () => void;
  saving?: boolean;
  client?: Client | null;
  onClientSelect?: (clientId: string) => void;
  allClients?: Client[];
  clients?: Client[];
  projectTitle?: string;
  onProjectTitleChange?: (title: string) => void;
  otherProjects?: WebsiteProject[];
  projects?: WebsiteProject[];
  currentProjectId?: string;
  currentTemplateId?: string;
}

/**
 * Extracts a prefix group key for grouping fields:
 * E.g. details.hero, details.work, details.footer, contact, brand, assets
 */
export function getFieldPrefixKey(key: string): string {
  const k = key.toLowerCase();
  const knownPrefixes = [
    'details.hero',
    'details.work',
    'details.footer',
    'details.about',
    'details.services',
    'details.pricing',
    'details.contact',
    'details.faq',
    'details.team',
    'contact',
    'brand',
    'assets',
    'layout',
  ];
  for (const p of knownPrefixes) {
    if (k.startsWith(p + '.') || k === p) {
      return p;
    }
  }
  const parts = key.split('.');
  if (parts.length > 2 && parts[0].toLowerCase() === 'details') {
    return `${parts[0]}.${parts[1]}`.toLowerCase();
  }
  if (parts.length > 1) {
    return parts[0].toLowerCase();
  }
  return 'general';
}

export const ReactSchemaForm: React.FC<ReactSchemaFormProps> = ({
  manifest,
  config,
  onChange,
  touchedKeys,
  onFieldTouched,
  onSaveDraft,
  onSaveAndUpdatePreview,
  onNextStep,
  saving = false,
  client,
  projectTitle,
  onProjectTitleChange,
}) => {
  const [activeGroup, setActiveGroup] = useState<string>('all');
  const [copiedFromClient, setCopiedFromClient] = useState(false);
  const [lockedBrand, setLockedBrand] = useState(false);
  const [lockedSections, setLockedSections] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});

  // Filter fields by label (and key)
  const filteredFields = useMemo(() => {
    if (!searchQuery.trim()) return manifest.fields;
    const q = searchQuery.toLowerCase().trim();
    return manifest.fields.filter(
      (f) =>
        f.label.toLowerCase().includes(q) ||
        f.key.toLowerCase().includes(q) ||
        (f.description && f.description.toLowerCase().includes(q))
    );
  }, [manifest.fields, searchQuery]);

  // Filter dynamic lists when searching
  const filteredLists = useMemo(() => {
    const lists = manifest.lists || [];
    if (!searchQuery.trim()) return lists;
    const q = searchQuery.toLowerCase().trim();
    return lists.filter(
      (lst) =>
        lst.label.toLowerCase().includes(q) ||
        lst.key.toLowerCase().includes(q) ||
        lst.itemFields.some(
          (f) => f.label.toLowerCase().includes(q) || f.key.toLowerCase().includes(q)
        )
    );
  }, [manifest.lists, searchQuery]);

  // Group fields into collapsible sections by key prefix
  const prefixSections = useMemo(() => {
    const map = new Map<string, ManifestField[]>();
    filteredFields.forEach((field: ManifestField) => {
      const groupKey = getFieldPrefixKey(field.key);
      if (!map.has(groupKey)) {
        map.set(groupKey, []);
      }
      map.get(groupKey)!.push(field);
    });
    return Array.from(map.entries());
  }, [filteredFields]);

  // Collapsed state: collapsed by default except the first (index 0)
  const isSectionCollapsed = (sectionKey: string, index: number) => {
    if (searchQuery.trim()) return false; // Expand all matching during search
    if (collapsedSections[sectionKey] !== undefined) {
      return collapsedSections[sectionKey];
    }
    return index > 0;
  };

  const toggleSection = (sectionKey: string, index: number) => {
    setCollapsedSections((prev) => ({
      ...prev,
      [sectionKey]: !isSectionCollapsed(sectionKey, index),
    }));
  };

  // Handle single field change
  const handleFieldChange = (key: string, value: any) => {
    const base = normalizeToNestedConfig(config);
    const updated = setNestedValue(base, key, value);
    onFieldTouched?.(key);
    onChange(updated);
  };

  // Handle image upload and resize to max 1600px, writing to caller's onChangeVal callback
  const handleImageUpload = (
    file: File,
    onChangeVal: (val: any) => void,
    maxSizeBytes = 2 * 1024 * 1024
  ) => {
    const validTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
    if (!validTypes.includes(file.type)) {
      alert('Please upload a valid PNG, JPG, or WebP image file.');
      return;
    }

    if (file.size > maxSizeBytes * 2) {
      alert(`File is too large. Maximum raw file size is ${(maxSizeBytes * 2 / (1024 * 1024)).toFixed(1)} MB.`);
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      const dataUrl = e.target?.result as string;
      const img = new Image();
      img.onload = () => {
        const MAX_DIM = 1600;
        let width = img.width;
        let height = img.height;

        if (width > MAX_DIM || height > MAX_DIM) {
          if (width > height) {
            height = Math.round((height * MAX_DIM) / width);
            width = MAX_DIM;
          } else {
            width = Math.round((width * MAX_DIM) / height);
            height = MAX_DIM;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
          const resizedDataUrl = canvas.toDataURL(mime, 0.88);
          onChangeVal(resizedDataUrl);
        } else {
          onChangeVal(dataUrl);
        }
      };
      img.onerror = () => {
        onChangeVal(dataUrl);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  // Copy values from client record
  const handleCopyFromClient = () => {
    if (!client) return;
    const updated = applyClientRecordToConfig(config, client);
    ['details.businessName', 'details.phone', 'details.email', 'details.address', 'assets.logo'].forEach(
      (k) => {
        if (getNestedValue(updated, k) !== undefined) {
          onFieldTouched?.(k);
        }
      }
    );
    onChange(updated);
    setCopiedFromClient(true);
    setTimeout(() => setCopiedFromClient(false), 2000);
  };

  // Shuffle action on layout & brand values
  const handleShuffle = () => {
    let updated = normalizeToNestedConfig(config);

    if (!lockedBrand) {
      const palettes = [
        { primary: '#D92D50', secondary: '#101828' },
        { primary: '#0E7090', secondary: '#0F172A' },
        { primary: '#15803D', secondary: '#1C1917' },
        { primary: '#6366F1', secondary: '#09090B' },
        { primary: '#B45309', secondary: '#18181B' },
        { primary: '#2563EB', secondary: '#0F172A' },
      ];
      const pick = palettes[Math.floor(Math.random() * palettes.length)];
      updated = setNestedValue(updated, 'brand.primaryColor', pick.primary);
      updated = setNestedValue(updated, 'brand.secondaryColor', pick.secondary);
      onFieldTouched?.('brand.primaryColor');
      onFieldTouched?.('brand.secondaryColor');
    }

    if (!lockedSections && manifest.variants) {
      manifest.variants.forEach((v: any) => {
        if (v.options.length > 0) {
          const opt = v.options[Math.floor(Math.random() * v.options.length)];
          updated = setNestedValue(updated, `layout.${v.group}`, opt);
          onFieldTouched?.(`layout.${v.group}`);
        }
      });
    }

    onChange(updated);
  };

  // List management helpers
  const getInitialListValue = (lst: ManifestListField): any[] => {
    const existing = getNestedValue(config, lst.key);
    if (Array.isArray(existing)) return existing;
    if (manifest.defaultConfig) {
      const defList = getNestedValue(normalizeToNestedConfig(manifest.defaultConfig), lst.key);
      if (Array.isArray(defList)) return defList;
    }
    return [];
  };

  const handleAddListItem = (lst: ManifestListField, maxItems = 20) => {
    const listKey = lst.key;
    const currentList = getInitialListValue(lst);
    if (currentList.length >= maxItems) return;

    const base = normalizeToNestedConfig(config);

    if (isStringArrayList(lst)) {
      const defaultValue = lst.itemFields[0]?.defaultValue !== undefined ? String(lst.itemFields[0].defaultValue) : '';
      const updatedList = [...currentList, defaultValue];
      const updated = setNestedValue(base, listKey, updatedList);
      onFieldTouched?.(listKey);
      onChange(updated);
      return;
    }

    let newItem: Record<string, any> = {};
    lst.itemFields.forEach((f) => {
      let itemDefault: any = f.defaultValue;
      if (itemDefault === undefined) {
        if (f.type === 'boolean') itemDefault = false;
        else if (f.type === 'number') itemDefault = 0;
        else if (f.type === 'color') itemDefault = '#111111';
        else if (f.type === 'select' && Array.isArray(f.options) && f.options.length > 0) {
          const first = f.options[0] as any;
          itemDefault = typeof first === 'string' ? first : first?.value ?? first?.label ?? '';
        } else {
          itemDefault = '';
        }
      }
      newItem = setNestedValue(newItem, f.key, itemDefault);
    });

    const updatedList = [...currentList, newItem];
    const updated = setNestedValue(base, listKey, updatedList);
    onFieldTouched?.(listKey);
    onChange(updated);
  };

  const handleStringItemChange = (lst: ManifestListField, index: number, val: string) => {
    const currentList = [...getInitialListValue(lst)];
    currentList[index] = val;
    const base = normalizeToNestedConfig(config);
    const updated = setNestedValue(base, lst.key, currentList);
    onFieldTouched?.(lst.key);
    onChange(updated);
  };

  const handleRemoveListItem = (lst: ManifestListField, index: number, minItems = 0) => {
    const currentList = getInitialListValue(lst);
    if (currentList.length <= minItems) return;

    const updatedList = currentList.filter((_, i) => i !== index);
    const base = normalizeToNestedConfig(config);
    const updated = setNestedValue(base, lst.key, updatedList);
    onFieldTouched?.(lst.key);
    onChange(updated);
  };

  const handleMoveListItem = (lst: ManifestListField, index: number, direction: 'up' | 'down') => {
    const currentList = [...getInitialListValue(lst)];
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= currentList.length) return;

    const temp = currentList[index];
    currentList[index] = currentList[targetIdx];
    currentList[targetIdx] = temp;

    const base = normalizeToNestedConfig(config);
    const updated = setNestedValue(base, lst.key, currentList);
    onFieldTouched?.(lst.key);
    onChange(updated);
  };

  const handleListFieldChange = (
    lst: ManifestListField,
    itemIndex: number,
    fieldKey: string,
    val: any
  ) => {
    const currentList = [...getInitialListValue(lst)];
    const existingItem = currentList[itemIndex] && typeof currentList[itemIndex] === 'object'
      ? { ...currentList[itemIndex] }
      : {};
    currentList[itemIndex] = setNestedValue(existingItem, fieldKey, val);

    const base = normalizeToNestedConfig(config);
    const updated = setNestedValue(base, lst.key, currentList);
    onFieldTouched?.(lst.key);
    onChange(updated);
  };

  // Render a field input
  const renderFieldInput = (
    field: ManifestField,
    value: any,
    onChangeVal: (val: any) => void,
    fallbackDefault?: any
  ) => {
    const resolvedDefault = fallbackDefault !== undefined ? fallbackDefault : field.defaultValue;
    const val = value !== undefined ? value : resolvedDefault !== undefined ? resolvedDefault : '';

    switch (field.type) {
      case 'textarea':
        return (
          <div className="relative">
            <textarea
              value={String(val)}
              onChange={(e) => onChangeVal(e.target.value)}
              rows={3}
              placeholder={field.placeholder}
              maxLength={field.maxLength}
              className="w-full px-3 py-2 pr-7 bg-white rounded-xl border border-black/15 text-xs text-[#0A0A0A] focus:outline-none focus:border-[#D92D50]"
            />
            {String(val).length > 0 && (
              <button
                type="button"
                onClick={() => onChangeVal('')}
                className="absolute right-2 top-2 p-0.5 text-[#9CA3AF] hover:text-[#111827] cursor-pointer"
                title="Clear field"
              >
                <X size={12} />
              </button>
            )}
          </div>
        );

      case 'number':
        return (
          <input
            type="number"
            value={val === undefined || val === null ? '' : val}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === '') {
                onChangeVal('');
              } else {
                const parsed = parseFloat(raw);
                onChangeVal(Number.isNaN(parsed) ? '' : parsed);
              }
            }}
            placeholder={field.placeholder}
            className="w-full px-3 py-2 bg-white rounded-xl border border-black/15 text-xs text-[#0A0A0A] focus:outline-none focus:border-[#D92D50]"
          />
        );

      case 'boolean':
        return (
          <label className="flex items-center gap-2 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={Boolean(val)}
              onChange={(e) => onChangeVal(e.target.checked)}
              className="w-4 h-4 rounded text-[#D92D50] focus:ring-[#D92D50]"
            />
            <span className="text-xs text-[#4B5563]">{Boolean(val) ? 'Enabled' : 'Disabled'}</span>
          </label>
        );

      case 'select': {
        const optionsList = Array.isArray(field.options) ? field.options : [];
        if (optionsList.length === 0) {
          // Warning fallback: render text input when options is missing
          return (
            <div className="relative">
              <input
                type="text"
                value={String(val)}
                onChange={(e) => onChangeVal(e.target.value)}
                placeholder={field.placeholder || 'Enter value...'}
                className="w-full px-3 py-2 pr-7 bg-white rounded-xl border border-black/15 text-xs text-[#0A0A0A] focus:outline-none focus:border-[#D92D50]"
              />
              {String(val).length > 0 && (
                <button
                  type="button"
                  onClick={() => onChangeVal('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-[#9CA3AF] hover:text-[#111827] cursor-pointer"
                  title="Clear field"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          );
        }

        const normalizedOpts = optionsList.map((opt: any) => ({
          val: typeof opt === 'string' ? opt : String(opt.value ?? opt.label ?? opt),
          label: typeof opt === 'string' ? opt : String(opt.label ?? opt.value ?? opt),
        }));
        const hasEmptyOpt = normalizedOpts.some((o) => o.val === '');

        return (
          <select
            value={String(val)}
            onChange={(e) => onChangeVal(e.target.value)}
            className="w-full px-3 py-2 bg-white rounded-xl border border-black/15 text-xs text-[#0A0A0A] focus:outline-none focus:border-[#D92D50]"
          >
            {!hasEmptyOpt && <option value="">-- Select --</option>}
            {normalizedOpts.map((opt) => (
              <option key={opt.val} value={opt.val}>
                {opt.label}
              </option>
            ))}
          </select>
        );
      }

      case 'color': {
        const rawColorStr = val !== undefined && val !== null ? String(val) : '';
        const pickerHex = /^#[0-9A-Fa-f]{6}$/.test(rawColorStr) ? rawColorStr : '#111111';
        const contrastRatio = calculateContrastRatio(pickerHex, '#FFFFFF');
        const lowContrast = rawColorStr !== '' && contrastRatio < 4.5;

        return (
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <input
                type="color"
                value={pickerHex}
                onChange={(e) => onChangeVal(e.target.value)}
                className="w-9 h-9 p-0.5 rounded-lg border border-black/15 cursor-pointer bg-white"
              />
              <input
                type="text"
                value={rawColorStr}
                onChange={(e) => onChangeVal(e.target.value)}
                placeholder="#000000"
                maxLength={7}
                className="w-28 px-3 py-2 bg-white rounded-xl border border-black/15 text-xs font-mono text-[#0A0A0A] focus:outline-none focus:border-[#D92D50]"
              />
              <span className="text-[11px] text-[#6B6B6B]">
                Contrast: {contrastRatio.toFixed(1)}:1
              </span>
            </div>
            {lowContrast && (
              <p className="text-[10px] text-amber-700 flex items-center gap-1">
                <AlertTriangle size={11} />
                <span>Low contrast on white background ({contrastRatio.toFixed(1)}:1, recommended &ge; 4.5:1)</span>
              </p>
            )}
          </div>
        );
      }

      case 'image': {
        const imgStr = typeof val === 'string' ? val : '';
        const isDataUrl = imgStr.startsWith('data:image/');

        return (
          <div className="space-y-2">
            {imgStr && (
              <div className="relative inline-block border border-black/15 rounded-xl overflow-hidden bg-black/5 max-w-[200px] max-h-[120px]">
                <img
                  src={imgStr}
                  alt={field.label}
                  className="max-h-[120px] w-auto object-contain"
                />
                <button
                  type="button"
                  onClick={() => onChangeVal('')}
                  className="absolute top-1 right-1 p-1 bg-black/70 hover:bg-black text-white rounded-full transition-colors cursor-pointer"
                  title="Remove image"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            )}
            <div className="flex items-center gap-2 flex-wrap">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0A0A0A] hover:bg-black/80 text-white text-xs font-bold transition-all cursor-pointer shadow-2xs">
                <Upload size={13} />
                <span>{imgStr ? 'Replace Image' : 'Upload Image'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleImageUpload(file, onChangeVal, field.maxSizeBytes);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>
              <span className="text-[10px] text-[#6B6B6B]">
                Max {((field.maxSizeBytes || 2 * 1024 * 1024) / (1024 * 1024)).toFixed(0)} MB
              </span>
            </div>
            {!isDataUrl && (
              <div className="relative">
                <input
                  type="text"
                  value={imgStr}
                  onChange={(e) => onChangeVal(e.target.value)}
                  placeholder="Or paste https:// image URL..."
                  className="w-full px-3 py-1.5 pr-7 bg-white rounded-xl border border-black/15 text-[11px] text-[#0A0A0A] focus:outline-none focus:border-[#D92D50]"
                />
                {imgStr.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onChangeVal('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-[#9CA3AF] hover:text-[#111827] cursor-pointer"
                    title="Clear image URL"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            )}
          </div>
        );
      }

      case 'text':
      default:
        return (
          <div className="relative">
            <input
              type="text"
              value={String(val)}
              onChange={(e) => onChangeVal(e.target.value)}
              placeholder={field.placeholder}
              maxLength={field.maxLength}
              className="w-full px-3 py-2 pr-7 bg-white rounded-xl border border-black/15 text-xs text-[#0A0A0A] focus:outline-none focus:border-[#D92D50]"
            />
            {String(val).length > 0 && (
              <button
                type="button"
                onClick={() => onChangeVal('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-[#9CA3AF] hover:text-[#111827] cursor-pointer"
                title="Clear field"
              >
                <X size={12} />
              </button>
            )}
          </div>
        );
    }
  };

  return (
    <div className="space-y-5">
      {/* Optional Project Title bar */}
      {onProjectTitleChange && (
        <div className="space-y-1 text-xs">
          <label className="font-bold text-[#101828]">Project Title</label>
          <input
            type="text"
            value={projectTitle || ''}
            onChange={(e) => onProjectTitleChange(e.target.value)}
            placeholder="e.g. Harbour Dental Concept"
            className="w-full px-3 py-2 bg-white rounded-xl border border-black/15 text-xs text-[#0A0A0A] focus:outline-none focus:border-[#D92D50]"
          />
        </div>
      )}

      {/* Top Action Ribbon */}
      <div className="flex items-center justify-between flex-wrap gap-2 text-xs text-[#6B6B6B] border-b border-black/10 pb-3">
        {/* Left: Copy from client button */}
        <div className="flex items-center gap-2">
          {client ? (
            <button
              type="button"
              onClick={handleCopyFromClient}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-black/15 hover:bg-[#FAFBFD] text-[#0A0A0A] font-bold transition-all cursor-pointer shadow-2xs"
            >
              {copiedFromClient ? (
                <>
                  <Check size={13} className="text-emerald-600" />
                  <span className="text-emerald-700">Copied!</span>
                </>
              ) : (
                <>
                  <Copy size={13} />
                  <span>Copy from client</span>
                </>
              )}
            </button>
          ) : (
            <span className="text-[11px] text-[#6B6B6B] italic">
              No client linked to prefill
            </span>
          )}

          <button
            type="button"
            onClick={handleShuffle}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-black/15 hover:bg-[#FAFBFD] text-[#0A0A0A] font-bold transition-all cursor-pointer shadow-2xs"
            title="Randomize unlocked brand and layout variants"
          >
            <Shuffle size={13} />
            <span>Shuffle</span>
          </button>
        </div>

        {/* Right: Locks for Shuffle */}
        <div className="flex items-center gap-3 text-[11px]">
          <button
            type="button"
            onClick={() => setLockedBrand(!lockedBrand)}
            className={`inline-flex items-center gap-1 cursor-pointer transition-colors ${
              lockedBrand ? 'text-[#D92D50] font-bold' : 'hover:text-[#0A0A0A]'
            }`}
          >
            {lockedBrand ? <Lock size={12} /> : <Unlock size={12} />}
            <span>Lock Brand</span>
          </button>
          <button
            type="button"
            onClick={() => setLockedSections(!lockedSections)}
            className={`inline-flex items-center gap-1 cursor-pointer transition-colors ${
              lockedSections ? 'text-[#D92D50] font-bold' : 'hover:text-[#0A0A0A]'
            }`}
          >
            {lockedSections ? <Lock size={12} /> : <Unlock size={12} />}
            <span>Lock Layout</span>
          </button>
        </div>
      </div>

      {/* Search Filter Box */}
      <div className="relative">
        <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6B7280]" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={`Search ${manifest.fields.length} fields by label or key...`}
          className="w-full pl-9 pr-8 py-2 bg-white rounded-xl border border-black/15 text-xs text-[#0A0A0A] placeholder-[#9CA3AF] focus:outline-none focus:border-[#D92D50] shadow-2xs"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#111827] cursor-pointer"
            title="Clear search"
          >
            <X size={14} />
          </button>
        )}
      </div>

      {/* Group Navigation Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-black/10">
        <button
          type="button"
          onClick={() => setActiveGroup('all')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
            activeGroup === 'all'
              ? 'bg-[#0A0A0A] text-white shadow-2xs'
              : 'text-[#6B6B6B] hover:text-[#0A0A0A]'
          }`}
        >
          All Fields ({filteredFields.length})
        </button>
        {prefixSections.map(([grpKey, fields]) => {
          if (fields.length === 0) return null;
          return (
            <button
              key={grpKey}
              type="button"
              onClick={() => setActiveGroup(grpKey)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold font-mono transition-all cursor-pointer whitespace-nowrap ${
                activeGroup === grpKey
                  ? 'bg-[#0A0A0A] text-white shadow-2xs'
                  : 'text-[#6B6B6B] hover:text-[#0A0A0A]'
              }`}
            >
              {grpKey} ({fields.length})
            </button>
          );
        })}
        {manifest.lists && manifest.lists.length > 0 && (
          <button
            type="button"
            onClick={() => setActiveGroup('lists')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
              activeGroup === 'lists'
                ? 'bg-[#0A0A0A] text-white shadow-2xs'
                : 'text-[#6B6B6B] hover:text-[#0A0A0A]'
            }`}
          >
            Dynamic Lists ({filteredLists.length})
          </button>
        )}
      </div>

      {/* Render Schema Fields in Collapsible Prefix Sections */}
      {activeGroup !== 'lists' && (
        <div className="space-y-4">
          {prefixSections.length === 0 && filteredLists.length === 0 ? (
            <div className="p-8 text-center bg-white rounded-2xl border border-black/10 text-xs text-[#6B6B6B] space-y-2">
              <p>No fields match "{searchQuery}".</p>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="px-3 py-1 rounded-lg bg-black/5 hover:bg-black/10 text-xs font-semibold cursor-pointer"
              >
                Clear Search
              </button>
            </div>
          ) : (
            prefixSections.map(([grpKey, fields], sIdx) => {
              if (fields.length === 0) return null;
              if (activeGroup !== 'all' && activeGroup !== grpKey) return null;

              const collapsed = isSectionCollapsed(grpKey, sIdx);

              return (
                <div
                  key={grpKey}
                  className="bg-white rounded-2xl border border-black/10 overflow-hidden shadow-2xs transition-all"
                >
                  <button
                    type="button"
                    onClick={() => toggleSection(grpKey, sIdx)}
                    className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-[#F9FAFB] transition-colors cursor-pointer select-none"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="text-xs font-bold font-mono text-[#0A0A0A]">
                        {grpKey}
                      </span>
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#F3F4F6] text-[#4B5563]">
                        {fields.length} {fields.length === 1 ? 'field' : 'fields'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[#6B7280]">
                      <span className="text-[11px] font-medium">
                        {collapsed ? 'Expand' : 'Collapse'}
                      </span>
                      {collapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
                    </div>
                  </button>

                  {!collapsed && (
                    <div className="p-5 pt-2 border-t border-black/5 space-y-4">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {fields.map((field) => {
                          const currentVal = getNestedValue(config, field.key);
                          const manifestDef = getManifestFieldDefault(field, manifest);
                          const effectiveDisplay = currentVal !== undefined ? currentVal : manifestDef;
                          const isRequiredMissing =
                            field.required &&
                            (effectiveDisplay === undefined || effectiveDisplay === '');
                          const isTouched = touchedKeys?.has(field.key);

                          return (
                            <div key={field.key} className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <label className="text-xs font-semibold text-[#0A0A0A]">
                                  {field.label}
                                  {field.required && <span className="text-[#D92D50] ml-1">*</span>}
                                </label>
                                <div className="flex items-center gap-1.5">
                                  {isTouched && currentVal === '' && (
                                    <span className="text-[10px] text-[#6B7280] font-mono">
                                      cleared
                                    </span>
                                  )}
                                  {field.maxLength && (
                                    <span className="text-[10px] text-[#6B6B6B]">
                                      Max {field.maxLength}
                                    </span>
                                  )}
                                </div>
                              </div>
                              {field.description && (
                                <p className="text-[11px] text-[#6B6B6B] leading-tight">
                                  {field.description}
                                </p>
                              )}
                              {renderFieldInput(
                                field,
                                currentVal,
                                (val) => handleFieldChange(field.key, val),
                                manifestDef
                              )}
                              {isRequiredMissing && (
                                <p className="text-[10px] text-[#D92D50]">This field is required.</p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Dynamic List Editors */}
      {filteredLists.length > 0 && (activeGroup === 'all' || activeGroup === 'lists') && (
        <div className="space-y-4">
          {filteredLists.map((lst: ManifestListField) => {
            const items = getInitialListValue(lst);
            const maxItems = lst.maxItems || 20;
            const minItems = lst.minItems || 0;
            const isStringArray = isStringArrayList(lst);

            return (
              <div key={lst.key} className="bg-white p-5 rounded-2xl border border-black/10 space-y-4 shadow-2xs">
                <div className="flex items-center justify-between border-b border-black/10 pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-xs font-bold text-[#0A0A0A]">
                        {lst.label}
                      </h3>
                      {isStringArray && (
                        <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-blue-50 text-blue-700 border border-blue-200">
                          string[]
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#6B6B6B]">
                      {items.length} of {maxItems} items configured
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAddListItem(lst, maxItems)}
                    disabled={items.length >= maxItems}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0A0A0A] hover:bg-black/80 text-white text-xs font-bold transition-all disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Plus size={13} />
                    <span>Add Item</span>
                  </button>
                </div>

                {items.length === 0 ? (
                  <p className="text-xs text-[#6B6B6B] py-3 text-center italic">
                    No items in list. Click "Add Item" to add an entry.
                  </p>
                ) : isStringArray ? (
                  <div className="space-y-2">
                    {items.map((itemVal, idx) => {
                      const strVal = typeof itemVal === 'string' ? itemVal : String(itemVal ?? '');
                      return (
                        <div
                          key={idx}
                          className="flex items-center gap-2 p-2 bg-[#F9FAFB] rounded-xl border border-black/10"
                        >
                          <input
                            type="text"
                            value={strVal}
                            onChange={(e) => handleStringItemChange(lst, idx, e.target.value)}
                            placeholder={lst.itemFields[0]?.placeholder || lst.itemFields[0]?.label || `Item #${idx + 1}`}
                            className="flex-1 px-3 py-1.5 bg-white rounded-lg border border-black/15 text-xs text-[#0A0A0A] focus:outline-none focus:border-[#D92D50]"
                          />
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleMoveListItem(lst, idx, 'up')}
                              disabled={idx === 0}
                              className="p-1 text-[#6B6B6B] hover:text-[#0A0A0A] disabled:opacity-30 cursor-pointer"
                              title="Move up"
                            >
                              <ChevronUp size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveListItem(lst, idx, 'down')}
                              disabled={idx === items.length - 1}
                              className="p-1 text-[#6B6B6B] hover:text-[#0A0A0A] disabled:opacity-30 cursor-pointer"
                              title="Move down"
                            >
                              <ChevronDown size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveListItem(lst, idx, minItems)}
                              disabled={items.length <= minItems}
                              className="p-1 text-red-600 hover:text-red-700 disabled:opacity-30 cursor-pointer"
                              title="Delete item"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {items.map((item, idx) => (
                      <div
                        key={idx}
                        className="p-3.5 bg-[#F3F3F5] rounded-xl border border-black/10 space-y-3"
                      >
                        <div className="flex items-center justify-between border-b border-black/10 pb-2">
                          <span className="text-xs font-bold text-[#0A0A0A]">
                            Item #{idx + 1}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleMoveListItem(lst, idx, 'up')}
                              disabled={idx === 0}
                              className="p-1 text-[#6B6B6B] hover:text-[#0A0A0A] disabled:opacity-30 cursor-pointer"
                              title="Move up"
                            >
                              <ChevronUp size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveListItem(lst, idx, 'down')}
                              disabled={idx === items.length - 1}
                              className="p-1 text-[#6B6B6B] hover:text-[#0A0A0A] disabled:opacity-30 cursor-pointer"
                              title="Move down"
                            >
                              <ChevronDown size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveListItem(lst, idx, minItems)}
                              disabled={items.length <= minItems}
                              className="p-1 text-red-600 hover:text-red-700 disabled:opacity-30 cursor-pointer"
                              title="Delete item"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          {lst.itemFields.map((f: ManifestField) => {
                            const fieldVal = getNestedValue(item, f.key);

                            return (
                              <div key={f.key} className="space-y-1">
                                <label className="text-[11px] font-semibold text-[#0A0A0A]">
                                  {f.label}
                                </label>
                                {renderFieldInput(f, fieldVal, (val) =>
                                  handleListFieldChange(lst, idx, f.key, val)
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Bottom Action Bar */}
      {(onSaveDraft || onSaveAndUpdatePreview || onNextStep) && (
        <div className="pt-4 border-t border-black/10 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            {onSaveDraft && (
              <button
                type="button"
                onClick={onSaveDraft}
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-white border border-black/15 hover:bg-black/5 text-[#101828] text-xs font-bold transition-all shadow-2xs disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Saving...' : 'Save draft'}
              </button>
            )}
            {onSaveAndUpdatePreview && (
              <button
                type="button"
                onClick={onSaveAndUpdatePreview}
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-[#D92D50] hover:bg-[#C42447] text-white text-xs font-bold transition-all shadow-xs disabled:opacity-50 cursor-pointer inline-flex items-center gap-1.5"
              >
                <CheckCircle2 size={14} />
                <span>{saving ? 'Saving...' : 'Save and update preview'}</span>
              </button>
            )}
          </div>
          {onNextStep && (
            <button
              type="button"
              onClick={onNextStep}
              className="px-4 py-2 bg-[#101828] text-white text-xs font-bold rounded-xl hover:bg-black transition-all cursor-pointer inline-flex items-center gap-1.5"
            >
              <span>Next: Select Template</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
