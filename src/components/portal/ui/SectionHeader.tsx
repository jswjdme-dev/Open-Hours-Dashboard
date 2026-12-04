import React from 'react';

export interface SectionHeaderProps {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  badge?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

export const SectionHeader: React.FC<SectionHeaderProps> = ({
  title,
  subtitle,
  eyebrow,
  badge,
  action,
  className = '',
}) => {
  return (
    <div className={`flex flex-wrap items-start justify-between gap-4 ${className}`.trim()}>
      <div className="min-w-0 space-y-1">
        {eyebrow && (
          <div
            className="font-medium uppercase tracking-wider text-[var(--accent)]"
            style={{ fontSize: 'var(--oh-type-caption)' }}
          >
            {eyebrow}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2.5">
          <h2
            className="font-semibold tracking-tight text-[var(--text-primary)]"
            style={{ fontSize: 'var(--oh-type-title)', lineHeight: 1.3 }}
          >
            {title}
          </h2>
          {badge}
        </div>
        {subtitle && (
          <p
            className="text-[var(--text-secondary)]"
            style={{ fontSize: 'var(--oh-type-body)', lineHeight: 1.5 }}
          >
            {subtitle}
          </p>
        )}
      </div>
      {action && <div className="shrink-0 flex items-center gap-2">{action}</div>}
    </div>
  );
};
