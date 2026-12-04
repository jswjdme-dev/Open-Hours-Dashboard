import React from 'react';
import { CheckCircle2, Clock, AlertCircle, Info, Circle } from 'lucide-react';

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

export interface StatusChipProps {
  label: string;
  tone?: StatusTone;
  icon?: React.ReactNode;
  className?: string;
}

const TONE_STYLES: Record<StatusTone, React.CSSProperties> = {
  success: {
    backgroundColor: 'var(--status-success-bg)',
    color: 'color-mix(in srgb, var(--status-success) 74%, var(--text-primary))',
    borderColor: 'var(--status-success-border)',
  },
  warning: {
    backgroundColor: 'var(--status-warning-bg)',
    color: 'color-mix(in srgb, var(--status-warning) 72%, var(--text-primary))',
    borderColor: 'var(--status-warning-border)',
  },
  danger: {
    backgroundColor: 'var(--status-danger-bg)',
    color: 'color-mix(in srgb, var(--status-danger) 82%, var(--text-primary))',
    borderColor: 'var(--status-danger-border)',
  },
  info: {
    backgroundColor: 'var(--status-info-bg)',
    color: 'color-mix(in srgb, var(--status-info) 82%, var(--text-primary))',
    borderColor: 'var(--status-info-border)',
  },
  neutral: {
    backgroundColor: 'var(--status-neutral-bg)',
    color: 'var(--text-secondary)',
    borderColor: 'var(--oh-portal-card-border)',
  },
};

function DefaultToneIcon({ tone }: { tone: StatusTone }) {
  switch (tone) {
    case 'success':
      return <CheckCircle2 size={13} aria-hidden="true" className="shrink-0" />;
    case 'warning':
      return <Clock size={13} aria-hidden="true" className="shrink-0" />;
    case 'danger':
      return <AlertCircle size={13} aria-hidden="true" className="shrink-0" />;
    case 'info':
      return <Info size={13} aria-hidden="true" className="shrink-0" />;
    default:
      return <Circle size={11} aria-hidden="true" className="shrink-0" />;
  }
}

export const StatusChip: React.FC<StatusChipProps> = ({
  label,
  tone = 'neutral',
  icon,
  className = '',
}) => {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 border font-medium leading-none whitespace-nowrap ${className}`.trim()}
      style={{
        ...TONE_STYLES[tone],
        borderRadius: 'var(--radius-pill)',
        fontSize: 'var(--oh-type-caption)',
      }}
    >
      {icon ?? <DefaultToneIcon tone={tone} />}
      <span>{label}</span>
    </span>
  );
};
