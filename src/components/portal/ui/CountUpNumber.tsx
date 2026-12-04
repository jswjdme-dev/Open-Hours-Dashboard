import React, { useEffect, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { PORTAL_SHELL_MOTION } from '../../../config/portalShell.ts';

export interface CountUpNumberProps {
  value: number;
  durationMs?: number;
  className?: string;
}

export const CountUpNumber: React.FC<CountUpNumberProps> = ({
  value,
  durationMs = PORTAL_SHELL_MOTION.countUpDurationMs,
  className = '',
}) => {
  const prefersReduced = Boolean(useReducedMotion());
  const target = Math.max(0, Math.round(value));
  const [display, setDisplay] = useState<number>(() => (prefersReduced ? target : 0));

  useEffect(() => {
    if (prefersReduced || durationMs <= 0 || target === 0) {
      setDisplay(target);
      return;
    }

    let rafId = 0;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(target * eased));
      if (progress < 1) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [target, durationMs, prefersReduced]);

  return <span className={`tabular-nums ${className}`.trim()}>{display.toLocaleString()}</span>;
};
