import React, { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  BarChart3,
  Bell,
  Briefcase,
  Calendar,
  CheckCircle2,
  CheckSquare,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  Gauge,
  Globe,
  Hash,
  Layout,
  LifeBuoy,
  Mail,
  MessageSquare,
  Monitor,
  Paperclip,
  QrCode,
  Send,
  Share2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  TrendingUp,
  Users,
} from 'lucide-react';
import { LogoMark } from '../common/LogoMark.tsx';
import {
  OPEN_HOURS_LOGO_URL,
  PORTAL_WELCOME_LAYOUT,
  PORTAL_WELCOME_STEP5_COPY,
  PORTAL_WELCOME_TAB_PREVIEW_ROWS,
} from '../../config/portalWelcomeFlow.ts';

interface WelcomeLogoSquircleProps {
  size?: 'md' | 'lg';
  showOnlineDot?: boolean;
  glow?: boolean;
  reducedMotion?: boolean;
}

export const WelcomeLogoSquircle: React.FC<WelcomeLogoSquircleProps> = ({
  size = 'md',
  showOnlineDot = false,
  glow = true,
  reducedMotion = false,
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    if (typeof Image === 'undefined') return;
    const preloader = new Image();
    preloader.referrerPolicy = 'no-referrer';
    preloader.src = OPEN_HOURS_LOGO_URL;
  }, []);

  const boxSizeClass =
    size === 'lg' ? 'w-[74px] h-[74px] rounded-[20px]' : 'w-[66px] h-[66px] rounded-[18px]';
  const glowSizeClass = size === 'lg' ? 'w-32 h-32' : 'w-28 h-28';

  return (
    <div className="relative inline-flex items-center justify-center select-none">
      {glow && (
        <div
          aria-hidden="true"
          className={`oh-welcome-logo-glow absolute rounded-full ${glowSizeClass}`}
          style={
            reducedMotion
              ? { animation: 'none', opacity: 0.65, transform: 'none' }
              : undefined
          }
        />
      )}

      <div
        className={`relative z-10 ${boxSizeClass} ${
          imgFailed ? 'bg-[var(--accent)]' : 'bg-white'
        } border border-white/60 shadow-[var(--oh-welcome-card-shadow)] flex items-center justify-center overflow-hidden`}
      >
        {!imgFailed ? (
          <img
            src={OPEN_HOURS_LOGO_URL}
            alt="Open Hours"
            referrerPolicy="no-referrer"
            loading="eager"
            decoding="sync"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="text-white flex items-center justify-center w-full h-full">
            <LogoMark size={size === 'lg' ? 28 : 24} />
          </div>
        )}
      </div>

      {showOnlineDot && (
        <span
          aria-hidden="true"
          className="absolute -bottom-0.5 -right-0.5 z-20 w-3.5 h-3.5 rounded-full ring-[2.5px] ring-white"
          style={{ backgroundColor: 'var(--oh-welcome-online-dot)' }}
        />
      )}
    </div>
  );
};

interface StepArtProps {
  reducedMotion: boolean;
}

/* ========================================================================= */
/* STEP 1: LEARN ARTWORK — Centered Squircle + 5 Orbiting Floating Cards     */
/* ========================================================================= */
export const Step1LearnArt: React.FC<StepArtProps> = ({ reducedMotion }) => {
  const stagger = PORTAL_WELCOME_LAYOUT.stepOneCardStaggerSec;
  const initialScale = PORTAL_WELCOME_LAYOUT.stepOneCardInitialScale;

  const makeFloatAnim = (yRange: number, rotRange: number, durationSec: number, delaySec: number) =>
    reducedMotion
      ? undefined
      : {
          y: [0, -yRange, 0, yRange * 0.7, 0],
          rotate: [0, rotRange, 0, -rotRange * 0.7, 0],
          transition: {
            duration: durationSec,
            repeat: Infinity,
            ease: 'easeInOut' as const,
            delay: delaySec,
          },
        };

  return (
    <div
      className="relative mx-auto w-[320px] sm:w-[390px] h-[230px] sm:h-[250px] flex items-center justify-center select-none"
      aria-hidden="true"
    >
      {/* Center Open Hours Squircle */}
      <motion.div
        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
        animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
        transition={{ duration: 0.35, ease: 'easeOut' }}
      >
        <WelcomeLogoSquircle size="md" showOnlineDot glow reducedMotion={reducedMotion} />
      </motion.div>

      {/* 1. Top-left pill: #enquiries */}
      <motion.div
        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: initialScale }}
        animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
        transition={{ duration: 0.35, delay: stagger * 0, ease: 'easeOut' }}
        className="absolute top-3 left-7 sm:left-12"
      >
        <motion.div
          animate={makeFloatAnim(5, 1.4, 5.4, 0.1)}
          className="px-3.5 py-2 rounded-full bg-[var(--oh-welcome-card-bg)] border border-[var(--oh-welcome-card-border)] shadow-[var(--oh-welcome-card-shadow)] flex items-center gap-1.5"
        >
          <Hash size={13} className="text-[var(--oh-welcome-text-muted)]" />
          <span className="text-[12.5px] font-semibold text-[var(--oh-welcome-text-primary)] tracking-tight">
            enquiries
          </span>
        </motion.div>
      </motion.div>

      {/* 2. Top-right card: Files */}
      <motion.div
        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: initialScale }}
        animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
        transition={{ duration: 0.35, delay: stagger * 1, ease: 'easeOut' }}
        className="absolute top-2 right-8 sm:right-12"
      >
        <motion.div
          animate={makeFloatAnim(6, -1.6, 6.2, 0.5)}
          className="w-[54px] h-[52px] rounded-2xl bg-[var(--oh-welcome-card-bg)] border border-[var(--oh-welcome-card-border)] shadow-[var(--oh-welcome-card-shadow)] flex flex-col items-center justify-center gap-0.5"
        >
          <Folder size={17} className="text-[var(--accent)]" />
          <span className="text-[9.5px] font-semibold text-[var(--oh-welcome-text-secondary)]">
            Files
          </span>
        </motion.div>
      </motion.div>

      {/* 3. Middle-left card: Reports */}
      <motion.div
        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: initialScale }}
        animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
        transition={{ duration: 0.35, delay: stagger * 2, ease: 'easeOut' }}
        className="absolute top-[86px] left-1 sm:left-3"
      >
        <motion.div
          animate={makeFloatAnim(5, -1.3, 6.8, 0.9)}
          className="w-[66px] h-[64px] rounded-xl bg-[var(--oh-welcome-card-bg)] border border-[var(--oh-welcome-card-border)] shadow-[var(--oh-welcome-card-shadow)] p-2 flex flex-col justify-between"
        >
          <div className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[var(--accent)] shrink-0" />
            <span className="text-[8.5px] font-semibold text-[var(--oh-welcome-text-secondary)]">
              Reports
            </span>
          </div>
          <div className="space-y-1.5">
            <div className="h-1 w-full rounded-full bg-slate-200" />
            <div className="h-1 w-4/5 rounded-full bg-slate-200" />
            <div className="h-1 w-3/5 rounded-full bg-slate-100" />
          </div>
        </motion.div>
      </motion.div>

      {/* 4. Middle-right card: PDF doc */}
      <motion.div
        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: initialScale }}
        animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
        transition={{ duration: 0.35, delay: stagger * 3, ease: 'easeOut' }}
        className="absolute top-[74px] right-2 sm:right-5"
      >
        <motion.div
          animate={makeFloatAnim(6, 1.5, 5.8, 1.3)}
          className="relative w-[52px] h-[60px] rounded-xl bg-[var(--oh-welcome-card-bg)] border border-[var(--oh-welcome-card-border)] shadow-[var(--oh-welcome-card-shadow)] p-2 flex flex-col justify-start gap-1.5"
        >
          <div className="h-1 w-4/5 rounded-full bg-slate-200" />
          <div className="h-1 w-full rounded-full bg-slate-100" />
          <div className="h-1 w-3/4 rounded-full bg-slate-200" />
          <span
            className="absolute -bottom-1.5 -right-2 px-1.5 py-0.5 rounded-[5px] text-[8px] font-bold text-white tracking-wide shadow-2xs"
            style={{ backgroundColor: 'var(--oh-welcome-badge-pdf)' }}
          >
            PDF
          </span>
        </motion.div>
      </motion.div>

      {/* 5. Bottom spreadsheet card */}
      <motion.div
        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: initialScale }}
        animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
        transition={{ duration: 0.35, delay: stagger * 4, ease: 'easeOut' }}
        className="absolute bottom-2 right-12 sm:right-20"
      >
        <motion.div
          animate={makeFloatAnim(5, -1.2, 6.5, 1.8)}
          className="relative w-[56px] h-[52px] rounded-xl bg-[var(--oh-welcome-card-bg)] border border-[var(--oh-welcome-card-border)] shadow-[var(--oh-welcome-card-shadow)] p-2 grid grid-cols-3 gap-1"
        >
          <span className="rounded-[2px] bg-slate-100 h-2" />
          <span className="rounded-[2px] bg-slate-200/80 h-2" />
          <span className="rounded-[2px] bg-slate-100 h-2" />
          <span className="rounded-[2px] bg-slate-100 h-2" />
          <span className="rounded-[2px] bg-emerald-100 h-2" />
          <span className="rounded-[2px] bg-slate-100 h-2" />
          <span className="rounded-[2px] bg-slate-100 h-2" />
          <span className="rounded-[2px] bg-slate-100 h-2" />
          <span className="rounded-[2px] bg-slate-100 h-2" />
          <span
            className="absolute -bottom-1.5 -right-2 w-5 h-4 rounded-[5px] flex items-center justify-center text-white shadow-2xs"
            style={{ backgroundColor: 'var(--oh-welcome-badge-sheet)' }}
          >
            <FileSpreadsheet size={10} />
          </span>
        </motion.div>
      </motion.div>
    </div>
  );
};

/* ========================================================================= */
/* STEP 2: UNIFIED ARTWORK — Centered Squircle + Concentric Lucide Tiles     */
/* ========================================================================= */
const UNIFIED_ICONS = [
  Globe,
  Mail,
  Calendar,
  BarChart3,
  FolderOpen,
  LifeBuoy,
  FileText,
  CheckCircle2,
  Users,
  Share2,
  MessageSquare,
  TrendingUp,
  Clock,
  ShieldCheck,
  Layout,
  Smartphone,
  Download,
  QrCode,
  Gauge,
  Send,
  Bell,
  Paperclip,
  Sparkles,
  Briefcase,
];

interface TileSlot {
  row: number;
  col: number;
  iconIdx: number;
  altIconIdx: number;
  toneClass: string;
}

const UNIFIED_COLS = 9;
const UNIFIED_ROWS = 4;
const CENTER_ROW = 1.5;
const CENTER_COL = 4;

function buildUnifiedTiles(): TileSlot[] {
  const tones = [
    'text-[var(--accent)]',
    'text-sky-600',
    'text-emerald-600',
    'text-amber-600',
    'text-slate-700',
    'text-rose-600',
  ];
  const slots: TileSlot[] = [];
  let cursor = 0;

  for (let r = 0; r < UNIFIED_ROWS; r++) {
    for (let c = 0; c < UNIFIED_COLS; c++) {
      // Reserve center 1x2 / 3x2 halo space for the Open Hours squircle
      const isCenterCutout = (r === 1 || r === 2) && (c === 3 || c === 4 || c === 5);
      if (isCenterCutout) continue;

      // Trim far corners slightly to create soft elliptical cloud silhouette matching screenshot 2
      const isOuterCorner =
        (r === 0 || r === UNIFIED_ROWS - 1) && (c === 0 || c === UNIFIED_COLS - 1);
      if (isOuterCorner) continue;

      const iconIdx = cursor % UNIFIED_ICONS.length;
      const altIconIdx = (cursor + 7) % UNIFIED_ICONS.length;
      slots.push({
        row: r,
        col: c,
        iconIdx,
        altIconIdx,
        toneClass: tones[cursor % tones.length],
      });
      cursor++;
    }
  }
  return slots;
}

export const Step2UnifiedArt: React.FC<StepArtProps> = ({ reducedMotion }) => {
  const tiles = useMemo(() => buildUnifiedTiles(), []);
  const [swapTick, setSwapTick] = useState(0);

  useEffect(() => {
    if (reducedMotion) return;
    const id = window.setInterval(() => {
      setSwapTick((prev) => prev + 1);
    }, PORTAL_WELCOME_LAYOUT.stepTwoIdleSwapMs);
    return () => window.clearInterval(id);
  }, [reducedMotion]);

  return (
    <div
      className="relative mx-auto w-full max-w-[540px] h-[230px] sm:h-[250px] flex items-center justify-center overflow-hidden select-none"
      aria-hidden="true"
    >
      {/* Background icon tile grid */}
      <div
        className="grid gap-2 sm:gap-2.5"
        style={{
          gridTemplateColumns: `repeat(${UNIFIED_COLS}, minmax(0, 42px))`,
          gridTemplateRows: `repeat(${UNIFIED_ROWS}, 42px)`,
        }}
      >
        {tiles.map((slot) => {
          const dx = slot.col - CENTER_COL;
          const dy = (slot.row - CENTER_ROW) * 1.15;
          const dist = Math.sqrt(dx * dx + dy * dy);
          const normDist = Math.min(1, dist / 4.2);

          // Inner tiles crisp, outer tiles progressively faded & subtly blurred
          const targetOpacity = Math.max(0.18, 1 - normDist * 0.78);
          const blurPx = normDist > 0.55 ? ((normDist - 0.55) * 2.8).toFixed(1) : '0';
          const delaySec = Number(
            Math.min(PORTAL_WELCOME_LAYOUT.stepTwoMaxStaggerDelaySec, normDist * 0.42).toFixed(3)
          );

          // Gently swap a subset of inner tiles on tick
          const slotHash = slot.row * 13 + slot.col * 7;
          const shouldSwap =
            !reducedMotion && swapTick > 0 && normDist < 0.75 && (slotHash + swapTick) % 9 === 0;

          const IconComp = UNIFIED_ICONS[shouldSwap ? slot.altIconIdx : slot.iconIdx];

          return (
            <motion.div
              key={`${slot.row}-${slot.col}`}
              style={{
                gridRowStart: slot.row + 1,
                gridColumnStart: slot.col + 1,
                filter: blurPx !== '0' ? `blur(${blurPx}px)` : undefined,
              }}
              initial={
                reducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.6 }
              }
              animate={
                reducedMotion
                  ? { opacity: targetOpacity }
                  : { opacity: targetOpacity, scale: shouldSwap ? [1, 1.07, 1] : 1 }
              }
              transition={{
                duration: 0.38,
                delay: delaySec,
                ease: 'easeOut',
              }}
              className="w-[40px] h-[40px] sm:w-[42px] sm:h-[42px] rounded-[12px] bg-[var(--oh-welcome-tile-bg)] border border-[var(--oh-welcome-tile-border)] shadow-2xs flex items-center justify-center"
            >
              <AnimatePresence mode="wait">
                <motion.span
                  key={shouldSwap ? 'alt' : 'base'}
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.8 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 0.8 }}
                  transition={{ duration: 0.2 }}
                  className={slot.toneClass}
                >
                  <IconComp size={17} strokeWidth={1.9} />
                </motion.span>
              </AnimatePresence>
            </motion.div>
          );
        })}
      </div>

      {/* Centered larger Open Hours squircle */}
      <motion.div
        initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
        animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
        transition={{ duration: 0.35, ease: 'easeOut' }}
        className="absolute inset-0 flex items-center justify-center pointer-events-none"
      >
        <WelcomeLogoSquircle size="lg" glow reducedMotion={reducedMotion} />
      </motion.div>
    </div>
  );
};

/* ========================================================================= */
/* STEP 3: DELIVER ARTWORK — Overlapping Squircle + Slow Horizontal Marquee  */
/* ========================================================================= */
const DeliverableMarqueeCards: React.FC = () => (
  <>
    {/* Card 1: Enquiries Trend Skeleton + Green Sheet Badge */}
    <div className="relative w-[166px] sm:w-[178px] h-[116px] sm:h-[126px] rounded-[16px] bg-[var(--oh-welcome-card-bg)] border border-[var(--oh-welcome-card-border)] shadow-[var(--oh-welcome-card-shadow)] p-3.5 flex flex-col justify-between shrink-0">
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <div className="text-[11px] font-semibold text-[var(--oh-welcome-text-primary)]">
            Enquiries
          </div>
          <div className="h-1.5 w-14 rounded-full bg-slate-200" />
        </div>
        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[9px] font-semibold text-[var(--oh-welcome-text-muted)]">
          Sample
        </span>
      </div>
      <svg viewBox="0 0 140 44" className="w-full h-11 overflow-visible">
        <path
          d="M4 38 C 28 34, 48 26, 70 28 C 94 30, 112 16, 136 6"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <circle cx="136" cy="6" r="3" fill="var(--accent)" />
      </svg>
      <span
        className="absolute -bottom-2 -right-2 w-7 h-7 rounded-[9px] text-white flex items-center justify-center shadow-sm"
        style={{ backgroundColor: 'var(--oh-welcome-badge-sheet)' }}
      >
        <FileSpreadsheet size={14} />
      </span>
    </div>

    {/* Card 2: Monthly Report Skeleton + Red PDF Badge */}
    <div className="relative w-[124px] sm:w-[134px] h-[116px] sm:h-[126px] rounded-[16px] bg-[var(--oh-welcome-card-bg)] border border-[var(--oh-welcome-card-border)] shadow-[var(--oh-welcome-card-shadow)] p-3.5 flex flex-col justify-between shrink-0">
      <div className="flex items-start justify-between gap-1">
        <div className="space-y-1">
          <div className="text-[11px] font-semibold text-[var(--oh-welcome-text-primary)] leading-tight">
            Monthly
            <br />
            report
          </div>
        </div>
        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[9px] font-semibold text-[var(--oh-welcome-text-muted)]">
          Sample
        </span>
      </div>
      <div className="space-y-1.5">
        <div className="h-1.5 w-full rounded-full bg-slate-200" />
        <div className="h-1.5 w-3/4 rounded-full bg-slate-100" />
      </div>
      <div className="flex items-center gap-2">
        <span className="w-6 h-6 rounded-full border-[3px] border-[var(--accent)] border-t-emerald-500 border-r-amber-400 shrink-0" />
        <div className="flex-1 space-y-1">
          <div className="h-1 w-full rounded-full bg-slate-200" />
          <div className="h-1 w-2/3 rounded-full bg-slate-200" />
        </div>
      </div>
      <span
        className="absolute -bottom-2 -right-2 px-2 py-1 rounded-[8px] text-[9.5px] font-bold text-white tracking-wide shadow-sm"
        style={{ backgroundColor: 'var(--oh-welcome-badge-pdf)' }}
      >
        PDF
      </span>
    </div>

    {/* Card 3: Website Preview Card + Amber Screen Badge */}
    <div className="relative w-[174px] sm:w-[190px] h-[116px] sm:h-[126px] rounded-[16px] border border-[var(--oh-welcome-card-border)] shadow-[var(--oh-welcome-card-shadow)] overflow-hidden shrink-0">
      <div
        className="w-full h-full p-4 flex flex-col justify-between text-white"
        style={{
          background:
            'linear-gradient(135deg, var(--accent) 0%, #1F2937 100%)',
        }}
      >
        <div className="flex items-center justify-between">
          <span className="h-1.5 w-10 rounded-full bg-white/40" />
          <span className="px-1.5 py-0.5 rounded bg-white/15 text-[9px] font-semibold text-white">
            Sample
          </span>
        </div>
        <div className="space-y-1.5">
          <div className="text-[14px] font-bold leading-tight tracking-tight">
            Website
            <br />
            preview
          </div>
          <div className="h-1.5 w-20 rounded-full bg-white/35" />
        </div>
      </div>
      <span
        className="absolute -bottom-2 -right-2 w-7 h-7 rounded-[9px] text-white flex items-center justify-center shadow-sm"
        style={{ backgroundColor: 'var(--oh-welcome-badge-slides)' }}
      >
        <Monitor size={14} />
      </span>
    </div>
  </>
);

export const Step3DeliverArt: React.FC<StepArtProps> = ({ reducedMotion }) => (
  <div
    className="relative mx-auto w-full max-w-[560px] h-[220px] sm:h-[240px] flex flex-col items-center justify-end pb-4 select-none"
    aria-hidden="true"
  >
    {/* Top Open Hours Squircle slightly behind/overlapping marquee */}
    <motion.div
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
      animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
      transition={{ duration: 0.35, ease: 'easeOut' }}
      className="relative z-10 -mb-6"
    >
      <WelcomeLogoSquircle size="md" glow reducedMotion={reducedMotion} />
    </motion.div>

    {/* Faded marquee viewport */}
    <motion.div
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 12 }}
      animate={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: 0.08, ease: 'easeOut' }}
      className="relative z-20 w-full overflow-hidden oh-welcome-marquee-mask py-3"
    >
      <div
        className="oh-welcome-marquee-track items-center gap-4 px-2"
        style={
          reducedMotion
            ? { animation: 'none', transform: 'none', justifyContent: 'center', width: '100%' }
            : {
                animationDuration: `${PORTAL_WELCOME_LAYOUT.stepThreeMarqueeDurationSec}s`,
              }
        }
      >
        <div className="flex items-center gap-4 shrink-0">
          <DeliverableMarqueeCards />
        </div>
        {!reducedMotion && (
          <div className="flex items-center gap-4 shrink-0" aria-hidden="true">
            <DeliverableMarqueeCards />
          </div>
        )}
      </div>
    </motion.div>
  </div>
);

/* ========================================================================= */
/* STEP 4: READY FEATURE ROWS — Read-only 4 Tab Summary Cards                */
/* ========================================================================= */
const TAB_ROW_ICONS = {
  progress: TrendingUp,
  actions: CheckSquare,
  reports: BarChart3,
  files_support: FolderOpen,
} as const;

export const Step4ReadyRows: React.FC<StepArtProps> = ({ reducedMotion }) => (
  <div className="w-full space-y-2.5 text-left mt-6">
    {PORTAL_WELCOME_TAB_PREVIEW_ROWS.map((row, idx) => {
      const IconComp = TAB_ROW_ICONS[row.key];
      return (
        <motion.div
          key={row.key}
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
          animate={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
          transition={{ duration: 0.28, delay: 0.05 + idx * 0.05, ease: 'easeOut' }}
          className="w-full rounded-[20px] sm:rounded-full bg-[var(--oh-welcome-card-bg)] border border-[var(--oh-welcome-card-border)] px-5 py-3.5 shadow-2xs flex items-center gap-3.5"
        >
          <span className="w-8 h-8 rounded-full bg-slate-100 text-[var(--accent)] flex items-center justify-center shrink-0">
            <IconComp size={16} strokeWidth={2} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[13.5px] font-semibold text-[var(--oh-welcome-text-primary)] leading-snug">
              {row.title}
            </div>
            <p className="text-[12px] text-[var(--oh-welcome-text-secondary)] leading-snug">
              {row.description}
            </p>
          </div>
        </motion.div>
      );
    })}
  </div>
);

/* ========================================================================= */
/* STEP 5: ABOARD ARTWORK — Hanging ID Badge with Damped Pendulum Swing      */
/* ========================================================================= */
interface Step5BadgeArtProps {
  businessName: string;
  reducedMotion: boolean;
}

export const Step5BadgeArt: React.FC<Step5BadgeArtProps> = ({
  businessName,
  reducedMotion,
}) => (
  <div
    className="relative mx-auto flex items-center justify-center py-3 select-none"
    aria-hidden="true"
  >
    {/* Soft accent glow behind ID badge */}
    <div className="oh-welcome-badge-glow absolute w-64 h-72 rounded-full blur-2xl" />

    <motion.div
      style={{ transformOrigin: 'top center' }}
      initial={
        reducedMotion
          ? { opacity: 0 }
          : { opacity: 0, y: PORTAL_WELCOME_LAYOUT.badgeDropYOffsetPx, rotate: -6 }
      }
      animate={
        reducedMotion
          ? { opacity: 1 }
          : {
              opacity: 1,
              y: 0,
              rotate: [-6, 4.5, -2.5, 1.2, 0],
            }
      }
      transition={
        reducedMotion
          ? { duration: 0.25 }
          : {
              opacity: { duration: 0.25 },
              y: { type: 'spring', stiffness: 170, damping: 16 },
              rotate: { duration: 1.5, ease: 'easeOut' },
            }
      }
      className="relative z-10"
    >
      <motion.div
        animate={
          reducedMotion
            ? undefined
            : {
                rotate: [-0.9, 0.9, -0.9],
                transition: {
                  duration: PORTAL_WELCOME_LAYOUT.badgeSwayDurationSec,
                  repeat: Infinity,
                  ease: 'easeInOut',
                  delay: 1.6,
                },
              }
        }
        style={{ transformOrigin: 'top center' }}
        className="w-[214px] sm:w-[230px] h-[270px] sm:h-[286px] rounded-[24px] bg-[var(--oh-welcome-card-bg)] border border-[var(--oh-welcome-card-border)] shadow-[var(--oh-welcome-card-shadow)] p-5 flex flex-col items-center justify-between text-center"
      >
        {/* Top slot cutout */}
        <div className="w-11 h-2 rounded-full bg-slate-200/80 border border-slate-300/60" />

        {/* Logo + Business Name + Role */}
        <div className="flex flex-col items-center justify-center flex-1 gap-3.5 px-2">
          <WelcomeLogoSquircle size="lg" glow={false} reducedMotion={reducedMotion} />

          <div className="space-y-1">
            <div className="text-[19px] sm:text-[21px] font-bold tracking-tight text-[var(--oh-welcome-text-primary)] leading-snug break-words">
              {businessName}
            </div>
            <div className="text-[13.5px] font-medium text-[var(--oh-welcome-text-muted)]">
              {PORTAL_WELCOME_STEP5_COPY.badgeRoleLabel}
            </div>
          </div>
        </div>

        <div className="h-2" />
      </motion.div>
    </motion.div>
  </div>
);
