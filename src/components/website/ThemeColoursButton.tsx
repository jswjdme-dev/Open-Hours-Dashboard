import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { ManifestField, ReactTemplateManifest } from '../../types/index.ts';
import {
  expandHexForPicker,
  getManifestFieldDefault,
  getNestedValue,
  isValidHexColor,
} from '../../lib/reactTemplateManifest.ts';

export interface ThemeColoursButtonProps {
  manifest: ReactTemplateManifest;
  config: Record<string, any>;
  presetColors: string[];
  onChangeColor: (fieldKey: string, hexValue: string) => void;
  onResetColor?: (fieldKey: string, defaultHex: string) => void;
  align?: 'left' | 'right';
}

export const ThemeColoursButton: React.FC<ThemeColoursButtonProps> = ({
  manifest,
  config,
  presetColors,
  onChangeColor,
  onResetColor,
  align = 'left',
}) => {
  const [open, setOpen] = useState(false);
  const [activeFieldKey, setActiveFieldKey] = useState<string | null>(null);
  const [draftHexes, setDraftHexes] = useState<Record<string, string>>({});
  const [hexErrors, setHexErrors] = useState<Record<string, string>>({});
  const containerRef = useRef<HTMLDivElement | null>(null);

  const colorFields: ManifestField[] = useMemo(
    () => (manifest.fields || []).filter((f) => f.type === 'color'),
    [manifest.fields]
  );

  // If the manifest has no color fields, keep the button subtle or hidden?
  // Always render if manifest exists so user knows where theme controls live; show clear empty message inside if none.
  const effectiveActiveKey =
    activeFieldKey && colorFields.some((f) => f.key === activeFieldKey)
      ? activeFieldKey
      : colorFields[0]?.key || null;

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const resolveFieldCurrentHex = (field: ManifestField): string => {
    const fromCfg = getNestedValue(config, field.key);
    if (typeof fromCfg === 'string' && fromCfg.trim()) {
      return fromCfg.trim();
    }
    const def = getManifestFieldDefault(field, manifest);
    if (typeof def === 'string' && def.trim()) {
      return def.trim();
    }
    return '#111111';
  };

  const handleHexTextChange = (field: ManifestField, rawInput: string) => {
    setDraftHexes((prev) => ({ ...prev, [field.key]: rawInput }));
    const trimmed = rawInput.trim();
    if (isValidHexColor(trimmed)) {
      setHexErrors((prev) => {
        if (!prev[field.key]) return prev;
        const next = { ...prev };
        delete next[field.key];
        return next;
      });
      onChangeColor(field.key, trimmed);
    } else {
      setHexErrors((prev) => ({
        ...prev,
        [field.key]: 'Enter a valid hex code (#rgb or #rrggbb).',
      }));
    }
  };

  const handlePickerChange = (field: ManifestField, pickedHex: string) => {
    setDraftHexes((prev) => ({ ...prev, [field.key]: pickedHex }));
    setHexErrors((prev) => {
      if (!prev[field.key]) return prev;
      const next = { ...prev };
      delete next[field.key];
      return next;
    });
    onChangeColor(field.key, pickedHex);
  };

  const handleReset = (field: ManifestField) => {
    const rawDef = getManifestFieldDefault(field, manifest);
    const defaultHex =
      typeof rawDef === 'string' && isValidHexColor(rawDef) ? rawDef.trim() : '#111111';
    setDraftHexes((prev) => ({ ...prev, [field.key]: defaultHex }));
    setHexErrors((prev) => {
      if (!prev[field.key]) return prev;
      const next = { ...prev };
      delete next[field.key];
      return next;
    });
    if (onResetColor) {
      onResetColor(field.key, defaultHex);
    } else {
      onChangeColor(field.key, defaultHex);
    }
  };

  const handleApplyPreset = (presetHex: string) => {
    if (!effectiveActiveKey) return;
    const targetField = colorFields.find((f) => f.key === effectiveActiveKey);
    if (!targetField) return;
    handlePickerChange(targetField, presetHex);
  };

  const primarySwatchHex = colorFields[0]
    ? expandHexForPicker(resolveFieldCurrentHex(colorFields[0]), '#D92D50')
    : '#D92D50';

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold transition-all cursor-pointer shadow-2xs ${
          open
            ? 'bg-[#101828] text-white border-[#101828]'
            : 'bg-white text-[#101828] border-black/15 hover:bg-black/5'
        }`}
      >
        <span className="relative inline-flex items-center justify-center w-4 h-4 shrink-0">
          {/* Circular colour-wheel SVG icon */}
          <svg viewBox="0 0 24 24" className="w-4 h-4" aria-hidden="true">
            <path d="M12 2 A10 10 0 0 1 20.66 7 L12 12 Z" fill="#EF4444" />
            <path d="M20.66 7 A10 10 0 0 1 20.66 17 L12 12 Z" fill="#F59E0B" />
            <path d="M20.66 17 A10 10 0 0 1 12 22 L12 12 Z" fill="#10B981" />
            <path d="M12 22 A10 10 0 0 1 3.34 17 L12 12 Z" fill="#06B6D4" />
            <path d="M3.34 17 A10 10 0 0 1 3.34 7 L12 12 Z" fill="#3B82F6" />
            <path d="M3.34 7 A10 10 0 0 1 12 2 L12 12 Z" fill="#8B5CF6" />
            <circle cx="12" cy="12" r="4" fill={primarySwatchHex} stroke="#FFFFFF" strokeWidth="1.5" />
          </svg>
          <span
            className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#101828] text-white text-[8px] font-bold leading-none flex items-center justify-center border border-white"
            aria-hidden="true"
          >
            +
          </span>
        </span>
        <span>Theme colours</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Theme colours"
          className={`absolute top-full mt-2 z-50 w-80 sm:w-96 bg-white rounded-2xl border border-black/15 shadow-xl p-4 space-y-4 ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          <div className="flex items-start justify-between gap-2 border-b border-black/10 pb-2.5">
            <div>
              <h4 className="text-xs font-bold text-[#101828]">Theme colours</h4>
              <p className="text-[11px] text-[#667085] mt-0.5">
                Only the brand colour changes. Section background colours stay as designed.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-1 rounded-lg text-[#667085] hover:text-[#101828] hover:bg-black/5 cursor-pointer"
              aria-label="Close theme colours"
            >
              <X size={14} />
            </button>
          </div>

          {colorFields.length === 0 ? (
            <div className="p-4 rounded-xl bg-[#FAFBFD] border border-black/10 text-center text-xs text-[#667085]">
              No editable theme colour fields are defined for this template.
            </div>
          ) : (
            <div className="space-y-3 max-h-72 overflow-y-auto pr-0.5">
              {colorFields.map((field) => {
                const currentHex = resolveFieldCurrentHex(field);
                const displayedText =
                  draftHexes[field.key] !== undefined ? draftHexes[field.key] : currentHex;
                const pickerHex = expandHexForPicker(currentHex, '#111111');
                const fieldErr = hexErrors[field.key];
                const isSelectedTarget = effectiveActiveKey === field.key;
                const helpCopy = field.help || field.description;

                return (
                  <div
                    key={field.key}
                    onClick={() => setActiveFieldKey(field.key)}
                    className={`p-3 rounded-xl border transition-colors space-y-2 ${
                      colorFields.length > 1 && isSelectedTarget
                        ? 'bg-[#FAFBFD] border-[#101828]/30'
                        : 'bg-[#FAFBFD] border-black/10'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-[#101828] flex items-center gap-1.5">
                          <span>{field.label}</span>
                          {colorFields.length > 1 && isSelectedTarget && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-[#101828] text-white">
                              Active
                            </span>
                          )}
                        </div>
                        {helpCopy && (
                          <p className="text-[11px] text-[#667085] mt-0.5 leading-snug">
                            {helpCopy}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleReset(field);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#667085] hover:text-[#101828] shrink-0 cursor-pointer"
                        title="Reset to default colour"
                      >
                        <RotateCcw size={11} />
                        <span>Reset to default</span>
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        className="w-7 h-7 rounded-lg border border-black/15 shrink-0 shadow-2xs"
                        style={{ backgroundColor: pickerHex }}
                        title={currentHex}
                      />
                      <input
                        type="color"
                        value={pickerHex}
                        onChange={(e) => handlePickerChange(field, e.target.value)}
                        aria-label={`Pick ${field.label}`}
                        className="w-9 h-8 p-0.5 rounded-lg border border-black/15 bg-white cursor-pointer shrink-0"
                      />
                      <input
                        type="text"
                        value={displayedText}
                        onChange={(e) => handleHexTextChange(field, e.target.value)}
                        placeholder="#D92D50"
                        maxLength={7}
                        aria-label={`${field.label} hex code`}
                        className={`flex-1 px-2.5 py-1.5 rounded-lg border text-xs font-mono bg-white text-[#101828] focus:outline-none ${
                          fieldErr
                            ? 'border-[#B42318] focus:border-[#B42318]'
                            : 'border-black/15 focus:border-[#D92D50]'
                        }`}
                      />
                    </div>

                    {fieldErr && (
                      <p className="text-[11px] font-medium text-[#B42318]">{fieldErr}</p>
                    )}
                  </div>
                );
              })}

              {/* Preset swatches from Website Studio Settings */}
              <div className="pt-2 border-t border-black/10 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-bold text-[#344054]">Preset swatches</span>
                  {colorFields.length > 1 && effectiveActiveKey && (
                    <span className="text-[#667085]">
                      Applies to: {colorFields.find((f) => f.key === effectiveActiveKey)?.label}
                    </span>
                  )}
                </div>

                {presetColors.length === 0 ? (
                  <p className="text-[11px] text-[#667085]">
                    No preset colours configured in Settings &gt; Website Studio.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {presetColors.map((hex) => {
                      const activeField = colorFields.find((f) => f.key === effectiveActiveKey);
                      const currentActiveHex = activeField
                        ? resolveFieldCurrentHex(activeField).toLowerCase()
                        : '';
                      const isCurrent =
                        expandHexForPicker(currentActiveHex, '').toLowerCase() ===
                        expandHexForPicker(hex, '').toLowerCase();

                      return (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => handleApplyPreset(hex)}
                          title={hex}
                          aria-label={`Apply preset colour ${hex}`}
                          className={`w-7 h-7 rounded-full border transition-transform cursor-pointer hover:scale-110 ${
                            isCurrent
                              ? 'ring-2 ring-offset-2 ring-[#101828] border-black/20'
                              : 'border-black/20'
                          }`}
                          style={{ backgroundColor: hex }}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
