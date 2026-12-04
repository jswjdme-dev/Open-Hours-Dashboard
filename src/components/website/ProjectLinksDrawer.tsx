import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { Role } from '../../types/index.ts';
import { ReactPreviewLinksPanel } from './ReactPreviewLinksPanel.tsx';

interface ProjectLinksDrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  projectId: string;
  projectLabel: string;
  alternateLabels: string[];
  templateKey: string;
  templatePreviewUrl: string;
  outboundConfig: Record<string, any>;
  currentRole?: Role;
  refreshKey?: number;
  onLinksChanged?: () => void;
  onNotify?: (msg: string) => void;
}

export const ProjectLinksDrawer: React.FC<ProjectLinksDrawerProps> = ({
  open,
  onClose,
  title,
  subtitle,
  projectId,
  projectLabel,
  alternateLabels,
  templateKey,
  templatePreviewUrl,
  outboundConfig,
  currentRole,
  refreshKey,
  onLinksChanged,
  onNotify,
}) => {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[1px]">
      {/* Backdrop click closes drawer */}
      <div
        className="flex-1"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* 460 px right-side slide-over drawer */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Hosted preview links for ${title}`}
        className="w-full max-w-[460px] h-full bg-white border-l border-[#E5E7EB] shadow-2xl flex flex-col"
      >
        <div className="px-5 py-4 border-b border-[#E5E7EB] bg-[#F9FAFB] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-[#111827] truncate" title={title}>
              {title}
            </h3>
            {subtitle && (
              <p className="text-xs text-[#6B7280] truncate mt-0.5" title={subtitle}>
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close links drawer"
            className="p-1.5 rounded-lg text-[#6B7280] hover:text-[#111827] hover:bg-black/5 cursor-pointer shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 bg-white">
          <ReactPreviewLinksPanel
            projectId={projectId}
            projectLabel={projectLabel}
            alternateLabels={alternateLabels}
            templateKey={templateKey}
            templatePreviewUrl={templatePreviewUrl}
            outboundConfig={outboundConfig}
            currentRole={currentRole}
            refreshKey={refreshKey}
            onLinksChanged={onLinksChanged}
            onNotify={onNotify}
          />
        </div>
      </div>
    </div>
  );
};
