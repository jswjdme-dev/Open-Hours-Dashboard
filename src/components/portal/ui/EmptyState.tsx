import React from 'react';
import { Sparkles } from 'lucide-react';

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  compact?: boolean;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  action,
  compact = false,
  className = '',
}) => {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center border ${
        compact ? 'px-5 py-6' : 'px-6 py-8'
      } ${className}`.trim()}
      style={{
        backgroundColor: 'var(--oh-portal-card-subtle-bg)',
        borderColor: 'var(--oh-portal-card-border)',
        borderRadius: 'var(--oh-portal-card-radius-inner)',
      }}
    >
      <div className="relative mb-3.5 inline-flex items-center justify-center" aria-hidden="true">
        <span
          className="absolute -inset-2 rounded-full opacity-80"
          style={{
            background:
              'radial-gradient(circle, var(--oh-portal-hero-glow-a) 0%, transparent 72%)',
          }}
        />
        <div
          className="relative w-11 h-11 rounded-2xl border flex items-center justify-center text-[var(--accent)]"
          style={{
            backgroundColor: 'var(--oh-portal-card-bg)',
            borderColor: 'var(--oh-portal-card-border)',
            boxShadow: 'var(--oh-portal-card-shadow)',
          }}
        >
          {icon || <Sparkles size={18} />}
        </div>
      </div>
      <div
        className="font-semibold text-[var(--text-primary)]"
        style={{ fontSize: 'var(--oh-type-body)' }}
      >
        {title}
      </div>
      {description && (
        <p
          className="mt-1 max-w-sm text-[var(--text-secondary)]"
          style={{ fontSize: 'var(--oh-type-caption)', lineHeight: 1.5 }}
        >
          {description}
        </p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
};
