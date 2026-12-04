import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { PORTAL_SHELL_MOTION } from '../../../config/portalShell.ts';

export interface PortalCardProps {
  children: React.ReactNode;
  className?: string;
  padding?: 'none' | 'compact' | 'default' | 'spacious';
  interactive?: boolean;
  staggerIndex?: number;
  as?: 'section' | 'div' | 'article';
  ariaLabel?: string;
}

const PADDING_CLASSES: Record<NonNullable<PortalCardProps['padding']>, string> = {
  none: '',
  compact: 'p-4 sm:p-5',
  default: 'p-6 sm:p-6',
  spacious: 'p-6 sm:p-8',
};

export const PortalCard: React.FC<PortalCardProps> = ({
  children,
  className = '',
  padding = 'default',
  interactive = false,
  staggerIndex,
  as = 'section',
  ariaLabel,
}) => {
  const prefersReduced = Boolean(useReducedMotion());
  const shouldStagger = typeof staggerIndex === 'number' && !prefersReduced;
  const MotionTag = as === 'article' ? motion.article : as === 'div' ? motion.div : motion.section;

  return (
    <MotionTag
      aria-label={ariaLabel}
      initial={shouldStagger ? { opacity: 0, y: PORTAL_SHELL_MOTION.tabTransitionYOffsetPx } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={
        shouldStagger
          ? {
              duration: PORTAL_SHELL_MOTION.cardEnterDurationSec,
              delay: staggerIndex * PORTAL_SHELL_MOTION.cardStaggerSec,
              ease: [0.16, 1, 0.3, 1],
            }
          : { duration: 0 }
      }
      className={`oh-portal-card ${PADDING_CLASSES[padding]} ${
        interactive ? 'cursor-pointer' : ''
      } ${className}`.trim()}
    >
      {children}
    </MotionTag>
  );
};
