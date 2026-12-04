import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  PORTAL_PROGRESS_RING_DEFAULTS,
  PORTAL_SHELL_MOTION,
} from '../../../config/portalShell.ts';

export interface ProgressRingProps {
  percent: number;
  sizePx?: number;
  strokeWidthPx?: number;
  label?: string;
  centerLabel?: string;
  subLabel?: string;
  className?: string;
}

export const ProgressRing: React.FC<ProgressRingProps> = ({
  percent,
  sizePx = PORTAL_PROGRESS_RING_DEFAULTS.sizePx,
  strokeWidthPx = PORTAL_PROGRESS_RING_DEFAULTS.strokeWidthPx,
  label = 'Project completion',
  centerLabel,
  subLabel,
  className = '',
}) => {
  const prefersReduced = Boolean(useReducedMotion());
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const radius = (sizePx - strokeWidthPx) / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference - (clamped / 100) * circumference;

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={clamped}
      className={`relative inline-flex items-center justify-center shrink-0 ${className}`.trim()}
      style={{ width: sizePx, height: sizePx }}
    >
      <svg
        width={sizePx}
        height={sizePx}
        viewBox={`0 0 ${sizePx} ${sizePx}`}
        className="-rotate-90"
        aria-hidden="true"
      >
        <circle
          cx={sizePx / 2}
          cy={sizePx / 2}
          r={radius}
          fill="none"
          stroke="var(--oh-portal-ring-track)"
          strokeWidth={strokeWidthPx}
        />
        <motion.circle
          cx={sizePx / 2}
          cy={sizePx / 2}
          r={radius}
          fill="none"
          stroke="var(--accent)"
          strokeWidth={strokeWidthPx}
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={prefersReduced ? false : { strokeDashoffset: circumference }}
          animate={{ strokeDashoffset }}
          transition={
            prefersReduced
              ? { duration: 0 }
              : {
                  duration: PORTAL_SHELL_MOTION.ringTransitionDurationSec,
                  ease: [0.16, 1, 0.3, 1],
                }
          }
        />
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
        <span className="text-base font-semibold tracking-tight text-[var(--text-primary)] tabular-nums leading-none">
          {centerLabel ?? `${clamped}%`}
        </span>
        {subLabel && (
          <span
            className="mt-1 text-[var(--text-muted)] font-medium leading-none"
            style={{ fontSize: 'var(--oh-type-caption)' }}
          >
            {subLabel}
          </span>
        )}
      </div>
    </div>
  );
};
