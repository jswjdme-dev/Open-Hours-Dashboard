import React, { useEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { StudioChip, StudioChipTone } from './studioCardHelpers.ts';
import { StudioThumbnail, StudioThumbnailProps } from './StudioThumbnail.tsx';

export interface StudioCardMenuItem {
  label: string;
  onClick?: () => void;
  href?: string;
  disabled?: boolean;
  destructive?: boolean;
  icon?: React.ReactNode;
}

export interface StudioCardProps {
  title: string;
  brandColor: string;
  statusChip: StudioChip;
  chips: StudioChip[];
  mutedLine: string;
  menuItems?: StudioCardMenuItem[];
  onOpen: () => void;
  highlighted?: boolean;
  footerActionRow?: React.ReactNode;
  thumbnail: StudioThumbnailProps;
  dataAttributes?: Record<string, string>;
}

const CHIP_TONE_CLASSES: Record<StudioChipTone, string> = {
  neutral: 'bg-[#F3F4F6] text-[#4B5563] border-[#E5E7EB]',
  info: 'bg-[#EFF6FF] text-[#2563EB] border-[#BFDBFE]',
  success: 'bg-[#F0FDF4] text-[#16A34A] border-[#BBF7D0]',
  warning: 'bg-[#FFFBEB] text-[#D97706] border-[#FDE68A]',
  danger: 'bg-[#FEF2F2] text-[#DC2626] border-[#FECACA]',
  dark: 'bg-[#111827] text-white border-[#111827]',
};

export interface StudioCardGridProps {
  minCardWidth: number;
  children: React.ReactNode;
}

export const StudioCardGrid: React.FC<StudioCardGridProps> = ({ minCardWidth, children }) => {
  return (
    <div
      className="grid gap-4"
      style={{
        gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${minCardWidth}px), 1fr))`,
      }}
    >
      {children}
    </div>
  );
};

export const StudioCard: React.FC<StudioCardProps> = ({
  title,
  brandColor,
  statusChip,
  chips,
  mutedLine,
  menuItems = [],
  onOpen,
  highlighted = false,
  footerActionRow,
  thumbnail,
  dataAttributes = {},
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (ev: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(ev.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const handleCardKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpen();
    }
  };

  return (
    <div
      {...dataAttributes}
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={handleCardKeyDown}
      className={`group bg-white rounded-[12px] border overflow-hidden shadow-[0_1px_2px_rgba(15,23,42,0.05)] hover:shadow-[0_4px_12px_rgba(15,23,42,0.08)] motion-safe:hover:-translate-y-px transition-all duration-150 flex flex-col justify-between cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
        highlighted
          ? 'border-[#D92D50] ring-2 ring-[#D92D50]'
          : 'border-[#E5E7EB] hover:border-[#D1D5DB]'
      }`}
    >
      {/* Top 3-Row Compact Header & Metadata */}
      <div className="p-3 space-y-1.5">
        {/* Row 1: Brand dot + single-line title + status chip + "..." menu */}
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <span
              className="w-2 h-2 rounded-full shrink-0 border border-black/10"
              style={{ backgroundColor: brandColor }}
              aria-hidden="true"
            />
            <span
              title={title}
              className="text-[13px] font-semibold text-[#111827] truncate leading-tight"
            >
              {title}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <span
              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-[6px] border whitespace-nowrap leading-none ${
                CHIP_TONE_CLASSES[statusChip.tone || 'neutral']
              }`}
            >
              {statusChip.label}
            </span>

            {menuItems.length > 0 && (
              <div ref={menuRef} className="relative">
                <button
                  type="button"
                  aria-label={`Actions for ${title}`}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenuOpen((prev) => !prev);
                  }}
                  className="p-1 rounded-[6px] text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6] transition-colors cursor-pointer"
                >
                  <MoreHorizontal size={14} />
                </button>

                {menuOpen && (
                  <div
                    role="menu"
                    onClick={(e) => e.stopPropagation()}
                    className="absolute right-0 top-full mt-1 w-48 bg-white rounded-[10px] border border-[#E5E7EB] shadow-[0_8px_20px_rgba(15,23,42,0.12)] py-1 z-30"
                  >
                    {menuItems.map((item, idx) =>
                      item.href ? (
                        <a
                          key={`${item.label}-${idx}`}
                          href={item.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          role="menuitem"
                          onClick={(e) => {
                            e.stopPropagation();
                            setMenuOpen(false);
                          }}
                          className="w-full px-3 py-1.5 text-left text-xs flex items-center gap-2 transition-colors cursor-pointer text-[#111827] hover:bg-[#F9FAFB]"
                        >
                          {item.icon && <span className="shrink-0">{item.icon}</span>}
                          <span className="truncate font-medium">{item.label}</span>
                        </a>
                      ) : (
                        <button
                          key={`${item.label}-${idx}`}
                          type="button"
                          role="menuitem"
                          disabled={item.disabled}
                          onClick={(e) => {
                            e.stopPropagation();
                            setMenuOpen(false);
                            item.onClick?.();
                          }}
                          className={`w-full px-3 py-1.5 text-left text-xs flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                            item.destructive
                              ? 'text-[#DC2626] hover:bg-[#FEF2F2]'
                              : 'text-[#111827] hover:bg-[#F9FAFB]'
                          }`}
                        >
                          {item.icon && <span className="shrink-0">{item.icon}</span>}
                          <span className="truncate font-medium">{item.label}</span>
                        </button>
                      )
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Row 2: Single-line compact chips */}
        <div className="flex items-center gap-1 overflow-hidden whitespace-nowrap">
          {chips.map((chip, idx) => (
            <span
              key={`${chip.label}-${idx}`}
              className={`text-[10px] font-medium px-1.5 py-0.5 rounded-[5px] border leading-none truncate ${
                CHIP_TONE_CLASSES[chip.tone || 'neutral']
              }`}
            >
              {chip.label}
            </span>
          ))}
        </div>

        {/* Row 3: Single muted line */}
        <div
          title={mutedLine}
          className="text-[11px] text-[#6B7280] truncate leading-tight"
        >
          {mutedLine}
        </div>
      </div>

      {/* Bottom section: optional slim action/badge strip + 16:10 Live Preview */}
      <div>
        {footerActionRow && (
          <div className="px-3 py-1.5 bg-[#F9FAFB] border-t border-[#F3F4F6] flex items-center justify-between gap-2 text-[11px]">
            {footerActionRow}
          </div>
        )}

        <StudioThumbnail {...thumbnail} />
      </div>
    </div>
  );
};
