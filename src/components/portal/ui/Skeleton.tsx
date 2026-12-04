import React from 'react';

export interface SkeletonBlockProps {
  className?: string;
  rounded?: 'sm' | 'md' | 'lg' | 'full';
}

const ROUNDED_MAP: Record<NonNullable<SkeletonBlockProps['rounded']>, string> = {
  sm: 'rounded-md',
  md: 'rounded-xl',
  lg: 'rounded-[18px]',
  full: 'rounded-full',
};

export const SkeletonBlock: React.FC<SkeletonBlockProps> = ({
  className = '',
  rounded = 'md',
}) => {
  return (
    <div
      aria-hidden="true"
      className={`oh-portal-skeleton-shimmer ${ROUNDED_MAP[rounded]} ${className}`.trim()}
    />
  );
};

export const PortalHomeSkeleton: React.FC = () => {
  return (
    <div
      className="space-y-6"
      role="status"
      aria-live="polite"
      aria-label="Loading client portal"
    >
      {/* Greeting header skeleton */}
      <div className="oh-portal-card p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-2.5 flex-1">
          <SkeletonBlock className="h-3.5 w-32" rounded="full" />
          <SkeletonBlock className="h-8 w-64 max-w-full" rounded="md" />
          <SkeletonBlock className="h-4 w-48 max-w-full" rounded="full" />
        </div>
        <SkeletonBlock className="h-10 w-36 shrink-0" rounded="md" />
      </div>

      {/* Hero status card skeleton */}
      <div className="oh-portal-card p-6 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center gap-6">
          <SkeletonBlock className="w-[88px] h-[88px] shrink-0" rounded="full" />
          <div className="flex-1 space-y-2.5">
            <div className="flex items-center gap-2">
              <SkeletonBlock className="h-5 w-24" rounded="full" />
              <SkeletonBlock className="h-4 w-32" rounded="full" />
            </div>
            <SkeletonBlock className="h-6 w-56 max-w-full" rounded="md" />
            <SkeletonBlock className="h-4 w-80 max-w-full" rounded="full" />
          </div>
          <SkeletonBlock className="h-9 w-32 shrink-0" rounded="md" />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
          <SkeletonBlock className="h-16 w-full" rounded="md" />
          <SkeletonBlock className="h-16 w-full" rounded="md" />
          <SkeletonBlock className="h-16 w-full" rounded="md" />
          <SkeletonBlock className="h-16 w-full" rounded="md" />
        </div>
      </div>

      {/* Bento 2-col row 1 skeleton */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 oh-portal-card p-6 space-y-4">
          <div className="flex items-center justify-between">
            <SkeletonBlock className="h-5 w-48" rounded="md" />
            <SkeletonBlock className="h-4 w-20" rounded="full" />
          </div>
          <SkeletonBlock className="h-16 w-full" rounded="md" />
          <SkeletonBlock className="h-16 w-full" rounded="md" />
        </div>
        <div className="lg:col-span-5 oh-portal-card p-6 space-y-4">
          <SkeletonBlock className="h-5 w-28" rounded="md" />
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <SkeletonBlock className="w-10 h-10 shrink-0" rounded="full" />
              <div className="flex-1 space-y-1.5">
                <SkeletonBlock className="h-4 w-28" rounded="full" />
                <SkeletonBlock className="h-3 w-36" rounded="full" />
              </div>
            </div>
            <div className="flex items-center gap-3">
              <SkeletonBlock className="w-10 h-10 shrink-0" rounded="full" />
              <div className="flex-1 space-y-1.5">
                <SkeletonBlock className="h-4 w-24" rounded="full" />
                <SkeletonBlock className="h-3 w-32" rounded="full" />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bento 2-col row 2 skeleton */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 oh-portal-card p-6 space-y-4">
          <SkeletonBlock className="h-5 w-36" rounded="md" />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <SkeletonBlock className="h-24 w-full" rounded="md" />
            <SkeletonBlock className="h-24 w-full" rounded="md" />
            <SkeletonBlock className="h-24 w-full" rounded="md" />
          </div>
        </div>
        <div className="lg:col-span-5 oh-portal-card p-6 space-y-4">
          <SkeletonBlock className="h-5 w-36" rounded="md" />
          <SkeletonBlock className="h-12 w-full" rounded="md" />
          <SkeletonBlock className="h-12 w-full" rounded="md" />
          <SkeletonBlock className="h-12 w-full" rounded="md" />
        </div>
      </div>
    </div>
  );
};
