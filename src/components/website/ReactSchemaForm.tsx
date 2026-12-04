import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Image as ImageIcon,
  Lock,
  Plus,
  Search,
  Shuffle,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import {
  applyClientRecordToConfig,
  findPairedAltField,
  getManifestFieldDefault,
  getNestedValue,
  getTextFormatSoftWarning,
  isManifestFieldFilled,
  isStringArrayList,
  normalizeToNestedConfig,
  resolveImagePreviewSrc,
  resolveManifestSections,
  setNestedValue,
  validateImageUrlOrPath,
} from '../../lib/reactTemplateManifest.ts';
import { calculateContrastRatio } from '../../lib/templateEngine.ts';
import { useAuth } from '../../context/AuthContext.tsx';
import { normalizeRole } from '../../config/navigation.ts';
import {
  Client,
  ManifestField,
  ManifestListField,
  ReactTemplateManifest,
  WebsiteProject,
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
  isAdmin?: boolean;
  presetColors?: string[];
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
  isAdmin: isAdminProp,
  presetColors,
}) => {
  const { profile } = useAuth();
  const isAdmin = isAdminProp ?? normalizeRole(profile?.role) === 'Admin';

  const [activeGroup, setActiveGroup] = useState<string>('all');
  const [copiedFromClient, setCopiedFromClient] = useState(false);
  const [lockedBrand, setLockedBrand] = useState(false);
  const [lockedSections, setLockedSections] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [expandedListItems, setExpandedListItems] = useState<Record<string, boolean>>({});
  const [showTechnicalKeys, setShowTechnicalKeys] = useState(false);
  const [brokenImages, setBrokenImages] = useState<Record<string, string>>({});

  // Resolve ordered manifest sections (top-level color fields excluded -> edited via Theme colours header button)
  const resolvedSections = useMemo(
    () => resolveManifestSections(manifest, { excludeColorFields: true }),
    [manifest]
  );

  // Total searchable fields count (excluding top-level colors edited in header)
  const totalDetailsFieldCount = useMemo(
    () =>
      resolvedSections.reduce(
        (acc, sec) => acc + sec.fields.length + sec.lists.length,
        0
      ),
    [resolvedSections]
  );

  // Filter sections by search query (label & help text; technical key only when Admin toggle ON)
  const filteredSections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return resolvedSections;

    return resolvedSections
      .map((sec) => {
        const groupMatches =
          sec.label.toLowerCase().includes(q) ||
          (sec.description ? sec.description.toLowerCase().includes(q) : false) ||
          (showTechnicalKeys && sec.id.toLowerCase().includes(q));

        if (groupMatches) return sec;

        const matchingFields = sec.fields.filter((f) => {
          const helpText = f.help || f.description || '';
          return (
            f.label.toLowerCase().includes(q) ||
            helpText.toLowerCase().includes(q) ||
            (showTechnicalKeys && f.key.toLowerCase().includes(q))
          );
        });

        // Also keep paired alt field if its parent image matched, or keep image if alt matched
        const fieldSet = new Set(matchingFields.map((f) => f.key));
        sec.fields.forEach((f) => {
          if (f.type === 'image') {
            const paired = findPairedAltField(f, sec.fields);
            if (paired) {
              if (fieldSet.has(f.key) && !fieldSet.has(paired.key)) {
                matchingFields.push(paired);
                fieldSet.add(paired.key);
              } else if (fieldSet.has(paired.key) && !fieldSet.has(f.key)) {
                matchingFields.push(f);
                fieldSet.add(f.key);
              }
            }
          }
        });

        const matchingLists = sec.lists.filter((lst) => {
          const listHelp = lst.help || lst.description || '';
          return (
            lst.label.toLowerCase().includes(q) ||
            listHelp.toLowerCase().includes(q) ||
            (showTechnicalKeys && lst.key.toLowerCase().includes(q)) ||
            lst.itemFields.some((sf) => {
              const sfHelp = sf.help || sf.description || '';
              return (
                sf.label.toLowerCase().includes(q) ||
                sfHelp.toLowerCase().includes(q) ||
                (showTechnicalKeys && sf.key.toLowerCase().includes(q))
              );
            })
          );
        });

        return {
          ...sec,
          fields: matchingFields,
          lists: matchingLists,
        };
      })
      .filter((sec) => sec.fields.length > 0 || sec.lists.length > 0);
  }, [resolvedSections, searchQuery, showTechnicalKeys]);

  const totalMatchingCount = useMemo(
    () =>
      filteredSections.reduce(
        (acc, sec) => acc + sec.fields.length + sec.lists.length,
        0
      ),
    [filteredSections]
  );

  // Collapsed state: collapsed by default except the first (index 0); expanded when searching or viewing single chip
  const isSectionCollapsed = (sectionId: string, index: number) => {
    if (searchQuery.trim() || activeGroup !== 'all') return false;
    if (collapsedSections[sectionId] !== undefined) {
      return collapsedSections[sectionId];
    }
    return index > 0;
  };

  const toggleSection = (sectionId: string, index: number) => {
    setCollapsedSections((prev) => ({
      ...prev,
      [sectionId]: !isSectionCollapsed(sectionId, index),
    }));
  };

  // List helpers
  const getInitialListValue = (lst: ManifestListField): any[] => {
    const existing = getNestedValue(config, lst.key);
    if (Array.isArray(existing)) return existing;
    if (manifest.defaultConfig) {
      const defList = getNestedValue(normalizeToNestedConfig(manifest.defaultConfig), lst.key);
      if (Array.isArray(defList)) return defList;
    }
    return [];
  };

  // Compute section filled indicator ("X of Y filled")
  const getSectionFilledCounts = (fields: ManifestField[], lists: ManifestListField[]) => {
    const total = fields.length + lists.length;
    let filled = 0;

    fields.forEach((field) => {
      const currentVal = getNestedValue(config, field.key);
      const manifestDef = getManifestFieldDefault(field, manifest);
      const effectiveVal = currentVal !== undefined ? currentVal : manifestDef;
      if (isManifestFieldFilled(field, effectiveVal)) {
        filled += 1;
      }
    });

    lists.forEach((lst) => {
      const items = getInitialListValue(lst);
      if (items.length > 0) {
        filled += 1;
      }
    });

    return { filled, total };
  };

  // Handle single field change
  const handleFieldChange = (key: string, value: any) => {
    const base = normalizeToNestedConfig(config);
    const updated = setNestedValue(base, key, value);
    onFieldTouched?.(key);
    onChange(updated);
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

  // Shuffle action on layout & configured preset colours (no hardcoded palette list)
  const handleShuffle = () => {
    let updated = normalizeToNestedConfig(config);

    if (!lockedBrand && Array.isArray(presetColors) && presetColors.length > 0) {
      const colorFields = (manifest.fields || []).filter((f) => f.type === 'color');
      colorFields.forEach((cf) => {
        const pick = presetColors[Math.floor(Math.random() * presetColors.length)];
        updated = setNestedValue(updated, cf.key, pick);
        onFieldTouched?.(cf.key);
      });
    }

    if (!lockedSections && manifest.variants) {
      manifest.variants.forEach((v: any) => {
        if (Array.isArray(v.options) && v.options.length > 0) {
          const opt = v.options[Math.floor(Math.random() * v.options.length)];
          updated = setNestedValue(updated, `layout.${v.group}`, opt);
          onFieldTouched?.(`layout.${v.group}`);
        }
      });
    }

    onChange(updated);
  };

  const handleAddListItem = (lst: ManifestListField, maxItems = 20) => {
    const listKey = lst.key;
    const currentList = getInitialListValue(lst);
    if (currentList.length >= maxItems) return;

    const base = normalizeToNestedConfig(config);

    if (isStringArrayList(lst)) {
      const defaultValue =
        lst.itemFields[0]?.defaultValue !== undefined ? String(lst.itemFields[0].defaultValue) : '';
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

    const newIndex = currentList.length;
    const updatedList = [...currentList, newItem];
    const updated = setNestedValue(base, listKey, updatedList);
    onFieldTouched?.(listKey);
    onChange(updated);
    setExpandedListItems((prev) => ({
      ...prev,
      [`${lst.key}::${newIndex}`]: true,
    }));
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
    const existingItem =
      currentList[itemIndex] && typeof currentList[itemIndex] === 'object'
        ? { ...currentList[itemIndex] }
        : {};
    currentList[itemIndex] = setNestedValue(existingItem, fieldKey, val);

    const base = normalizeToNestedConfig(config);
    const updated = setNestedValue(base, lst.key, currentList);
    onFieldTouched?.(lst.key);
    onChange(updated);
  };

  // Render an individual field input (image field supports paired alt-text directly underneath)
  const renderFieldInput = (
    field: ManifestField,
    value: any,
    onChangeVal: (val: any) => void,
    fallbackDefault?: any,
    pairedAltContext?: {
      altField: ManifestField;
      altValue: any;
      altDefault?: any;
      onChangeAlt: (val: any) => void;
    },
    imageInstanceKey?: string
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
                <span>
                  Low contrast on white background ({contrastRatio.toFixed(1)}:1, recommended &ge; 4.5:1)
                </span>
              </p>
            )}
          </div>
        );
      }

      case 'image': {
        const imgStr = typeof val === 'string' ? val : '';
        const validationError = validateImageUrlOrPath(imgStr);
        const previewSrc = resolveImagePreviewSrc(imgStr, manifest.previewUrl);
        const cacheKey = imageInstanceKey || field.key;
        const imageLoadFailed = Boolean(previewSrc && brokenImages[cacheKey] === previewSrc);

        const altField = pairedAltContext?.altField;
        const altValRaw =
          pairedAltContext?.altValue !== undefined
            ? pairedAltContext.altValue
            : pairedAltContext?.altDefault ?? altField?.defaultValue ?? '';
        const altHelp = altField ? altField.help || altField.description : undefined;

        return (
          <div className="space-y-2.5 p-3 rounded-xl bg-[#FAFBFD] border border-black/10">
            <div className="flex items-start gap-3">
              {/* Small live thumbnail with graceful fallback */}
              <div className="w-16 h-16 rounded-lg border border-black/10 bg-white overflow-hidden flex items-center justify-center shrink-0">
                {previewSrc && !imageLoadFailed ? (
                  <img
                    src={previewSrc}
                    alt={String(altValRaw || field.label)}
                    onError={() =>
                      setBrokenImages((prev) => ({
                        ...prev,
                        [cacheKey]: previewSrc,
                      }))
                    }
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <ImageIcon size={18} className="text-[#9CA3AF]" />
                )}
              </div>

              <div className="flex-1 min-w-0 space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={imgStr}
                    onChange={(e) => onChangeVal(e.target.value)}
                    placeholder={field.placeholder || 'https://... or /images/photo.jpg'}
                    className={`flex-1 px-3 py-2 bg-white rounded-xl border text-xs text-[#0A0A0A] focus:outline-none ${
                      validationError
                        ? 'border-[#B42318] focus:border-[#B42318]'
                        : 'border-black/15 focus:border-[#D92D50]'
                    }`}
                  />
                  {imgStr.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onChangeVal('')}
                      className="px-2.5 py-2 rounded-xl border border-black/15 bg-white hover:bg-black/5 text-[11px] font-semibold text-[#344054] shrink-0 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {validationError ? (
                  <p className="text-[11px] font-medium text-[#B42318]">{validationError}</p>
                ) : imageLoadFailed ? (
                  <p className="text-[11px] text-[#667085]">
                    Preview image could not be loaded in this view, but your link is kept.
                  </p>
                ) : null}

                <p className="text-[11px] text-[#667085]">
                  Upload from your computer is coming later; paste an image link for now.
                </p>
              </div>
            </div>

            {/* Paired alt-text field directly underneath */}
            {altField && pairedAltContext && (
              <div className="pt-2 border-t border-black/10 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-semibold text-[#0A0A0A]">
                    {altField.label}
                    {altField.required && <span className="text-[#D92D50] ml-1">*</span>}
                  </label>
                  {showTechnicalKeys && (
                    <span className="text-[10px] font-mono text-[#6B7280]">{altField.key}</span>
                  )}
                </div>
                {altHelp && <p className="text-[11px] text-[#667085] leading-snug">{altHelp}</p>}
                <div className="relative">
                  <input
                    type="text"
                    value={String(altValRaw)}
                    onChange={(e) => pairedAltContext.onChangeAlt(e.target.value)}
                    placeholder={altField.placeholder || 'Describe this image for visitors...'}
                    maxLength={altField.maxLength}
                    className="w-full px-3 py-1.5 pr-7 bg-white rounded-xl border border-black/15 text-xs text-[#0A0A0A] focus:outline-none focus:border-[#D92D50]"
                  />
                  {String(altValRaw).length > 0 && (
                    <button
                      type="button"
                      onClick={() => pairedAltContext.onChangeAlt('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-[#9CA3AF] hover:text-[#111827] cursor-pointer"
                      title="Clear field"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      }

      case 'email':
      case 'url':
      case 'tel':
      case 'text':
      default: {
        const inputType =
          field.type === 'email' || field.type === 'url' || field.type === 'tel'
            ? field.type
            : 'text';
        const softFormatWarning = getTextFormatSoftWarning(field.type, val);
        return (
          <div className="space-y-1">
            <div className="relative">
              <input
                type={inputType}
                value={String(val)}
                onChange={(e) => onChangeVal(e.target.value)}
                placeholder={field.placeholder}
                maxLength={field.maxLength}
                className={`w-full px-3 py-2 pr-7 bg-white rounded-xl border text-xs text-[#0A0A0A] focus:outline-none ${
                  softFormatWarning
                    ? 'border-amber-300 focus:border-amber-500'
                    : 'border-black/15 focus:border-[#D92D50]'
                }`}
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
            {softFormatWarning && (
              <p className="text-[11px] text-amber-700 flex items-center gap-1">
                <AlertTriangle size={11} className="shrink-0" />
                <span>{softFormatWarning}</span>
              </p>
            )}
          </div>
        );
      }
    }
  };

  // Render a dynamic list block inside its group section
  const renderListBlock = (lst: ManifestListField) => {
    const items = getInitialListValue(lst);
    const maxItems = lst.maxItems || 20;
    const minItems = lst.minItems || 0;
    const isStringArray = isStringArrayList(lst);
    const listHelp = lst.help || lst.description;

    // Pair image + alt-text inside object list itemFields
    const itemFieldPairs = new Map<string, ManifestField>();
    const pairedItemAltKeys = new Set<string>();
    if (!isStringArray) {
      lst.itemFields.forEach((sf) => {
        if (sf.type === 'image') {
          const alt = findPairedAltField(sf, lst.itemFields);
          if (alt && !pairedItemAltKeys.has(alt.key)) {
            itemFieldPairs.set(sf.key, alt);
            pairedItemAltKeys.add(alt.key);
          }
        }
      });
    }

    return (
      <div
        key={lst.key}
        className="bg-[#FAFBFD] p-4 rounded-2xl border border-black/10 space-y-3"
      >
        <div className="flex items-start justify-between gap-2 border-b border-black/10 pb-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="text-xs font-bold text-[#0A0A0A]">{lst.label}</h4>
              {showTechnicalKeys && (
                <span className="text-[10px] font-mono text-[#6B7280]">{lst.key}</span>
              )}
              {showTechnicalKeys && isStringArray && (
                <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-blue-50 text-blue-700 border border-blue-200">
                  string[]
                </span>
              )}
            </div>
            {listHelp && <p className="text-[11px] text-[#667085]">{listHelp}</p>}
            <p className="text-[11px] text-[#6B6B6B]">
              {items.length} of {maxItems} {items.length === 1 ? 'item' : 'items'} added
            </p>
          </div>

          <button
            type="button"
            onClick={() => handleAddListItem(lst, maxItems)}
            disabled={items.length >= maxItems}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0A0A0A] hover:bg-black/80 text-white text-xs font-bold transition-all disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0"
          >
            <Plus size={13} />
            <span>Add item</span>
          </button>
        </div>

        {items.length === 0 ? (
          <div className="p-5 rounded-xl border border-dashed border-black/15 bg-white text-center space-y-2.5">
            <p className="text-xs text-[#667085]">No items added yet.</p>
            <button
              type="button"
              onClick={() => handleAddListItem(lst, maxItems)}
              disabled={items.length >= maxItems}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-black/15 hover:bg-black/5 text-xs font-bold text-[#101828] cursor-pointer"
            >
              <Plus size={13} />
              <span>Add item</span>
            </button>
          </div>
        ) : isStringArray ? (
          <div className="space-y-2">
            {items.map((itemVal, idx) => {
              const strVal = typeof itemVal === 'string' ? itemVal : String(itemVal ?? '');
              const itemType = lst.itemFields[0]?.type;
              const htmlType =
                itemType === 'email' || itemType === 'url' || itemType === 'tel'
                  ? itemType
                  : 'text';
              const itemWarning = itemType
                ? getTextFormatSoftWarning(itemType, strVal)
                : null;
              return (
                <div
                  key={idx}
                  className="p-2 bg-white rounded-xl border border-black/10 space-y-1"
                >
                  <div className="flex items-center gap-2">
                    <input
                      type={htmlType}
                      value={strVal}
                      onChange={(e) => handleStringItemChange(lst, idx, e.target.value)}
                      placeholder={
                        lst.itemFields[0]?.placeholder ||
                        lst.itemFields[0]?.label ||
                        `Item ${idx + 1}`
                      }
                      className={`flex-1 px-3 py-1.5 bg-white rounded-lg border text-xs text-[#0A0A0A] focus:outline-none ${
                        itemWarning
                          ? 'border-amber-300 focus:border-amber-500'
                          : 'border-black/15 focus:border-[#D92D50]'
                      }`}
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
                        title="Remove item"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                  {itemWarning && (
                    <p className="text-[11px] text-amber-700 flex items-center gap-1 pl-1">
                      <AlertTriangle size={11} className="shrink-0" />
                      <span>{itemWarning}</span>
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="space-y-2.5">
            {items.map((item, idx) => {
              const itemStateKey = `${lst.key}::${idx}`;
              // Collapsed by default if multiple items exist except first, or user toggled it
              const isItemExpanded =
                expandedListItems[itemStateKey] !== undefined
                  ? expandedListItems[itemStateKey]
                  : idx === 0;

              const rawHeaderLabel =
                lst.itemLabelField && item && typeof item === 'object'
                  ? getNestedValue(item, lst.itemLabelField)
                  : undefined;
              const headerText =
                typeof rawHeaderLabel === 'string' && rawHeaderLabel.trim()
                  ? rawHeaderLabel.trim()
                  : typeof rawHeaderLabel === 'number'
                  ? String(rawHeaderLabel)
                  : `Item ${idx + 1}`;

              return (
                <div
                  key={idx}
                  className="bg-white rounded-xl border border-black/10 overflow-hidden"
                >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() =>
                      setExpandedListItems((prev) => ({
                        ...prev,
                        [itemStateKey]: !isItemExpanded,
                      }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setExpandedListItems((prev) => ({
                          ...prev,
                          [itemStateKey]: !isItemExpanded,
                        }));
                      }
                    }}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-[#F9FAFB] hover:bg-[#F3F4F6] cursor-pointer select-none"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {isItemExpanded ? (
                        <ChevronUp size={14} className="text-[#6B7280] shrink-0" />
                      ) : (
                        <ChevronDown size={14} className="text-[#6B7280] shrink-0" />
                      )}
                      <span className="text-xs font-bold text-[#101828] truncate">
                        {headerText}
                      </span>
                    </div>

                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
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
                        title="Remove item"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  {isItemExpanded && (
                    <div className="p-3.5 border-t border-black/5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {lst.itemFields.map((sf: ManifestField) => {
                        if (pairedItemAltKeys.has(sf.key)) return null;
                        const fieldVal = getNestedValue(item, sf.key);
                        const pairedAlt = itemFieldPairs.get(sf.key);
                        const sfHelp = sf.help || sf.description;
                        const spanFull = sf.type === 'image' || sf.type === 'textarea';

                        return (
                          <div
                            key={sf.key}
                            className={`space-y-1 ${spanFull ? 'sm:col-span-2' : ''}`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <label className="text-[11px] font-semibold text-[#0A0A0A]">
                                {sf.label}
                                {sf.required && <span className="text-[#D92D50] ml-1">*</span>}
                              </label>
                              {showTechnicalKeys && (
                                <span className="text-[10px] font-mono text-[#6B7280]">{sf.key}</span>
                              )}
                            </div>
                            {sfHelp && (
                              <p className="text-[11px] text-[#667085] leading-snug">{sfHelp}</p>
                            )}
                            {renderFieldInput(
                              sf,
                              fieldVal,
                              (val) => handleListFieldChange(lst, idx, sf.key, val),
                              sf.defaultValue,
                              pairedAlt
                                ? {
                                    altField: pairedAlt,
                                    altValue: getNestedValue(item, pairedAlt.key),
                                    altDefault: pairedAlt.defaultValue,
                                    onChangeAlt: (val) =>
                                      handleListFieldChange(lst, idx, pairedAlt.key, val),
                                  }
                                : undefined,
                              `${lst.key}[${idx}].${sf.key}`
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const visibleSections =
    activeGroup === 'all'
      ? filteredSections
      : filteredSections.filter((sec) => sec.id === activeGroup);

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
        <div className="flex items-center gap-2 flex-wrap">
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
            title="Randomize unlocked brand presets and layout variants"
          >
            <Shuffle size={13} />
            <span>Shuffle</span>
          </button>
        </div>

        {/* Right: Shuffle locks + Admin-only Technical Keys toggle */}
        <div className="flex items-center gap-3 text-[11px] flex-wrap">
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

          {isAdmin && (
            <label className="inline-flex items-center gap-1.5 cursor-pointer pl-2 border-l border-black/10 text-[#475467] hover:text-[#101828]">
              <input
                type="checkbox"
                checked={showTechnicalKeys}
                onChange={(e) => setShowTechnicalKeys(e.target.checked)}
                className="w-3.5 h-3.5 rounded accent-[#101828] cursor-pointer"
              />
              <span className="font-medium">Show technical keys</span>
            </label>
          )}
        </div>
      </div>

      {/* Search Filter Box (by label and help text) */}
      <div className="relative">
        <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6B7280]" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={`Search ${totalDetailsFieldCount} fields by label or help text...`}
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

      {/* Human-Label Group Navigation Chips */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-black/10">
        <button
          type="button"
          onClick={() => setActiveGroup('all')}
          className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
            activeGroup === 'all'
              ? 'bg-[#0A0A0A] text-white shadow-2xs'
              : 'text-[#4B5563] hover:text-[#0A0A0A] hover:bg-black/5'
          }`}
        >
          All fields ({totalMatchingCount})
        </button>

        {filteredSections.map((sec) => {
          const count = sec.fields.length + sec.lists.length;
          if (count === 0) return null;
          return (
            <button
              key={sec.id}
              type="button"
              onClick={() => {
                setActiveGroup(sec.id);
                setCollapsedSections((prev) => ({ ...prev, [sec.id]: false }));
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer whitespace-nowrap ${
                activeGroup === sec.id
                  ? 'bg-[#0A0A0A] text-white shadow-2xs'
                  : 'text-[#4B5563] hover:text-[#0A0A0A] hover:bg-black/5'
              }`}
            >
              {sec.label} ({count})
            </button>
          );
        })}
      </div>

      {/* Collapsible Group Accordions */}
      <div className="space-y-4">
        {visibleSections.length === 0 ? (
          <div className="p-8 text-center bg-white rounded-2xl border border-black/10 text-xs text-[#6B6B6B] space-y-2">
            <p>
              {searchQuery.trim()
                ? `No fields match "${searchQuery}".`
                : 'No editable fields found for this template.'}
            </p>
            {searchQuery.trim() && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="px-3 py-1 rounded-lg bg-black/5 hover:bg-black/10 text-xs font-semibold cursor-pointer"
              >
                Clear search
              </button>
            )}
          </div>
        ) : (
          visibleSections.map((section, sIdx) => {
            const collapsed = isSectionCollapsed(section.id, sIdx);
            const { filled, total } = getSectionFilledCounts(section.fields, section.lists);

            // Pair image fields with alt-text fields inside this section
            const fieldPairs = new Map<string, ManifestField>();
            const pairedAltKeys = new Set<string>();
            section.fields.forEach((f) => {
              if (f.type === 'image') {
                const alt = findPairedAltField(f, section.fields);
                if (alt && !pairedAltKeys.has(alt.key)) {
                  fieldPairs.set(f.key, alt);
                  pairedAltKeys.add(alt.key);
                }
              }
            });

            return (
              <div
                key={section.id}
                className="bg-white rounded-2xl border border-black/10 overflow-hidden shadow-2xs transition-all"
              >
                <button
                  type="button"
                  onClick={() => toggleSection(section.id, sIdx)}
                  className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#F9FAFB] transition-colors cursor-pointer select-none"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="text-xs font-bold text-[#0A0A0A]">
                        {section.label}
                      </span>
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded-lg bg-[#F3F4F6] text-[#4B5563]">
                        {filled} of {total} filled
                      </span>
                      {showTechnicalKeys && (
                        <span className="text-[10px] font-mono text-[#6B7280]">
                          {section.id}
                        </span>
                      )}
                    </div>
                    {section.description && (
                      <p className="text-[11px] text-[#667085] leading-snug">
                        {section.description}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 text-[#6B7280] shrink-0">
                    <span className="text-[11px] font-medium">
                      {collapsed ? 'Expand' : 'Collapse'}
                    </span>
                    {collapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
                  </div>
                </button>

                {!collapsed && (
                  <div className="p-5 pt-3 border-t border-black/5 space-y-5">
                    {section.fields.length > 0 && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {section.fields.map((field) => {
                          if (pairedAltKeys.has(field.key)) return null;

                          const currentVal = getNestedValue(config, field.key);
                          const manifestDef = getManifestFieldDefault(field, manifest);
                          const effectiveDisplay =
                            currentVal !== undefined ? currentVal : manifestDef;
                          const isRequiredMissing =
                            field.required &&
                            (effectiveDisplay === undefined || effectiveDisplay === '');
                          const isTouched = touchedKeys?.has(field.key);
                          const fieldHelp = field.help || field.description;

                          const pairedAlt = fieldPairs.get(field.key);
                          const spanFull = field.type === 'image' || field.type === 'textarea';

                          return (
                            <div
                              key={field.key}
                              className={`space-y-1.5 ${spanFull ? 'md:col-span-2' : ''}`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <label className="text-xs font-semibold text-[#0A0A0A]">
                                  {field.label}
                                  {field.required && <span className="text-[#D92D50] ml-1">*</span>}
                                </label>
                                <div className="flex items-center gap-1.5">
                                  {showTechnicalKeys && (
                                    <span className="text-[10px] font-mono text-[#6B7280]">
                                      {field.key}
                                    </span>
                                  )}
                                  {isTouched && currentVal === '' && (
                                    <span className="text-[10px] text-[#6B7280]">cleared</span>
                                  )}
                                  {field.maxLength && (
                                    <span className="text-[10px] text-[#6B6B6B]">
                                      Max {field.maxLength}
                                    </span>
                                  )}
                                </div>
                              </div>

                              {fieldHelp && (
                                <p className="text-[11px] text-[#6B6B6B] leading-tight">
                                  {fieldHelp}
                                </p>
                              )}

                              {renderFieldInput(
                                field,
                                currentVal,
                                (val) => handleFieldChange(field.key, val),
                                manifestDef,
                                pairedAlt
                                  ? {
                                      altField: pairedAlt,
                                      altValue: getNestedValue(config, pairedAlt.key),
                                      altDefault: getManifestFieldDefault(pairedAlt, manifest),
                                      onChangeAlt: (val) => handleFieldChange(pairedAlt.key, val),
                                    }
                                  : undefined,
                                field.key
                              )}

                              {isRequiredMissing && (
                                <p className="text-[10px] text-[#D92D50]">
                                  This field is required.
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {section.lists.length > 0 && (
                      <div className="space-y-4">
                        {section.lists.map((lst) => renderListBlock(lst))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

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
