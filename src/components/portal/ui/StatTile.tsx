import React from 'react';

export interface StatTileProps {
  label: string;
  value: React.ReactNode;
  meta?: string;
  accentValue?: boolean;
  align?: 'left' | 'center';
  className?: string;
}

export const StatTile: React.FC<StatTileProps> = ({
  label,
  value,
  meta,
  accentValue = false,
  align = 'left',
  className = '',
}) => {
  return (
    <div
      className={`p-4 border transition-colors ${
        align === 'center' ? 'text-center' : 'text-left'
      } ${className}`.trim()}
      style={{
        backgroundColor: 'var(--oh-portal-card-subtle-bg)',
        borderColor: 'var(--oh-portal-card-border)',
        borderRadius: 'var(--oh-portal-card-radius-inner)',
      }}
    >
      <div
        className="font-medium text-[var(--text-secondary)] truncate"
        style={{ fontSize: 'var(--oh-type-caption)' }}
      >
        {label}
      </div>
      <div
        className={`mt-1.5 text-2xl font-semibold tracking-tight tabular-nums ${
          accentValue ? 'text-[var(--accent)]' : 'text-[var(--text-primary)]'
        }`}
      >
        {value}
      </div>
      {meta && (
        <div
          className="mt-1 text-[var(--text-muted)] truncate"
          style={{ fontSize: 'var(--oh-type-caption)' }}
        >
          {meta}
        </div>
      )}
    </div>
  );
};
