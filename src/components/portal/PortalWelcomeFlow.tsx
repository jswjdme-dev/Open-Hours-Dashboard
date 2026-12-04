import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { ChevronRight, Lock, Mail, ShieldCheck, X } from 'lucide-react';
import { ClientPortalViewModel } from '../../types/index.ts';
import {
  DEFAULT_PORTAL_WELCOME_FLOW_CONFIG,
  PORTAL_WELCOME_LAYOUT,
  PORTAL_WELCOME_STEP5_COPY,
  extractClientFirstName,
  formatWelcomeReferralAmount,
  mergePortalWelcomeFlowConfig,
} from '../../config/portalWelcomeFlow.ts';
import {
  Step1LearnArt,
  Step2UnifiedArt,
  Step3DeliverArt,
  Step4ReadyRows,
  Step5BadgeArt,
} from './WelcomeFlowArt.tsx';

interface PortalWelcomeFlowProps {
  isOpen: boolean;
  data: ClientPortalViewModel;
  onComplete: () => void;
  onGoToSupport?: () => void;
}

export const PortalWelcomeFlow: React.FC<PortalWelcomeFlowProps> = ({
  isOpen,
  data,
  onComplete,
  onGoToSupport,
}) => {
  const prefersReduced = Boolean(useReducedMotion());

  const config = useMemo(
    () => mergePortalWelcomeFlowConfig(data.welcomeFlow || DEFAULT_PORTAL_WELCOME_FLOW_CONFIG),
    [data.welcomeFlow]
  );

  const enabledSteps = useMemo(
    () => config.steps.filter((s) => s.enabled),
    [config.steps]
  );

  const [stepIndex, setStepIndex] = useState(0);
  const [subModal, setSubModal] = useState<'privacy' | 'support' | null>(null);

  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const continueBtnRef = useRef<HTMLButtonElement | null>(null);
  const hasMountedOpenRef = useRef(false);
  const prevStepKeyRef = useRef<string | null>(null);

  // Lock background page scroll while full-screen welcome flow is open
  useEffect(() => {
    if (!isOpen || typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  // Reset step index cleanly when opened
  useEffect(() => {
    if (isOpen) {
      setStepIndex(0);
      setSubModal(null);
      hasMountedOpenRef.current = false;
      prevStepKeyRef.current = null;
    }
  }, [isOpen]);

  // Clamp index if enabledSteps length shrinks
  const safeIndex = enabledSteps.length > 0 ? Math.min(stepIndex, enabledSteps.length - 1) : 0;
  const activeStep = enabledSteps[safeIndex] || null;
  const isLastStep = safeIndex >= enabledSteps.length - 1;

  // Focus management: initial open -> Continue button; subsequent step transitions -> step heading
  useEffect(() => {
    if (!isOpen || !activeStep) return;

    const isInitial = !hasMountedOpenRef.current;
    const focusDelayMs = isInitial
      ? 60
      : Math.round(PORTAL_WELCOME_LAYOUT.stepExitDurationSec * 1000) + 80;

    const timer = window.setTimeout(() => {
      if (!hasMountedOpenRef.current) {
        hasMountedOpenRef.current = true;
        prevStepKeyRef.current = activeStep.key;
        continueBtnRef.current?.focus();
      } else if (prevStepKeyRef.current !== activeStep.key) {
        prevStepKeyRef.current = activeStep.key;
        headingRef.current?.focus();
      }
    }, focusDelayMs);

    return () => window.clearTimeout(timer);
  }, [isOpen, activeStep]);

  // Keyboard navigation (ArrowLeft / ArrowRight / Escape for sub-modals)
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (subModal) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setSubModal(null);
        }
        return;
      }

      // Avoid hijacking keys while focused inside inputs if any future input exists
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (isLastStep) {
          onComplete();
        } else {
          setStepIndex((prev) => Math.min(enabledSteps.length - 1, prev + 1));
        }
      } else if (e.key === 'ArrowLeft') {
        if (safeIndex > 0) {
          e.preventDefault();
          setStepIndex((prev) => Math.max(0, prev - 1));
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, subModal, isLastStep, safeIndex, enabledSteps.length, onComplete]);

  if (!isOpen || !activeStep) {
    return null;
  }

  const firstName = extractClientFirstName(data.client.ownerName, data.client.businessName);
  const referralAmount =
    data.referral?.enabled && data.referral.savingsPriceFormatted
      ? formatWelcomeReferralAmount(data.referral.savingsPriceFormatted)
      : null;

  const resolveHeadline = () => {
    const raw = activeStep.headline || '';
    if (activeStep.key === 'aboard') {
      const template = raw.trim() ? raw : PORTAL_WELCOME_STEP5_COPY.headlineTemplate;
      return template.replace(/\{firstName\}/g, firstName);
    }
    return raw;
  };

  const resolveSubline = () => {
    if (activeStep.key === 'aboard') {
      if (!referralAmount) {
        return PORTAL_WELCOME_STEP5_COPY.noReferralSubline;
      }
      const raw = (activeStep.subline || '').trim();
      const template = raw || PORTAL_WELCOME_STEP5_COPY.referralSublineTemplate;
      if (template.includes('{amount}')) {
        return template.replace(/\{amount\}/g, referralAmount);
      }
      return PORTAL_WELCOME_STEP5_COPY.referralSublineTemplate.replace(/\{amount\}/g, referralAmount);
    }
    return activeStep.subline || '';
  };

  const headlineText = resolveHeadline();
  const sublineText = resolveSubline();
  const isCenteredStep = activeStep.key === 'ready' || activeStep.key === 'aboard';

  const handlePrimaryAction = () => {
    if (isLastStep) {
      onComplete();
    } else {
      setStepIndex((prev) => Math.min(enabledSteps.length - 1, prev + 1));
    }
  };

  const textTransitionDuration =
    activeStep.key === 'learn'
      ? PORTAL_WELCOME_LAYOUT.stepOneTextDurationSec
      : PORTAL_WELCOME_LAYOUT.stepEnterDurationSec;

  const textStagger =
    activeStep.key === 'learn'
      ? PORTAL_WELCOME_LAYOUT.stepOneTextStaggerSec
      : 0.06;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="oh-welcome-heading"
      className="fixed inset-0 z-[70] bg-[var(--oh-welcome-bg)] text-[var(--oh-welcome-text-primary)] overflow-y-auto"
    >
      {/* Screen reader live step announcement */}
      <div className="sr-only" aria-live="polite">
        Step {safeIndex + 1} of {enabledSteps.length}: {headlineText}
      </div>

      <div className="min-h-full w-full flex flex-col items-center justify-center px-5 py-8 sm:py-12">
        <div
          className="w-full mx-auto flex flex-col items-center"
          style={{ maxWidth: `${PORTAL_WELCOME_LAYOUT.maxContentWidthPx}px` }}
        >
          <AnimatePresence mode="wait">
            <motion.div
              key={activeStep.key}
              initial={
                prefersReduced
                  ? { opacity: 0 }
                  : { opacity: 0, y: PORTAL_WELCOME_LAYOUT.stepEnterYOffsetPx }
              }
              animate={{ opacity: 1, y: 0 }}
              exit={
                prefersReduced
                  ? { opacity: 0 }
                  : { opacity: 0, y: PORTAL_WELCOME_LAYOUT.stepExitYOffsetPx }
              }
              transition={{
                duration: PORTAL_WELCOME_LAYOUT.stepExitDurationSec,
                ease: 'easeOut',
              }}
              className="w-full flex flex-col items-center"
            >
              {/* TOP ARTWORK (Steps 1, 2, 3, 5) */}
              {activeStep.key === 'learn' && (
                <div className="w-full mb-5 sm:mb-7">
                  <Step1LearnArt reducedMotion={prefersReduced} />
                </div>
              )}

              {activeStep.key === 'unified' && (
                <div className="w-full mb-5 sm:mb-7">
                  <Step2UnifiedArt reducedMotion={prefersReduced} />
                </div>
              )}

              {activeStep.key === 'deliver' && (
                <div className="w-full mb-5 sm:mb-7">
                  <Step3DeliverArt reducedMotion={prefersReduced} />
                </div>
              )}

              {activeStep.key === 'aboard' && (
                <div className="w-full mb-6 sm:mb-7">
                  <Step5BadgeArt
                    businessName={data.client.businessName}
                    reducedMotion={prefersReduced}
                  />
                </div>
              )}

              {/* COPY + PRIMARY PILL CTA */}
              <div
                className={`w-full mx-auto ${isCenteredStep ? 'text-center' : 'text-left'}`}
                style={{ maxWidth: `${PORTAL_WELCOME_LAYOUT.textColumnWidthPx}px` }}
              >
                <motion.h1
                  ref={headingRef}
                  tabIndex={-1}
                  id="oh-welcome-heading"
                  initial={
                    prefersReduced
                      ? { opacity: 0 }
                      : { opacity: 0, y: PORTAL_WELCOME_LAYOUT.stepEnterYOffsetPx }
                  }
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: textTransitionDuration,
                    ease: 'easeOut',
                    delay: 0,
                  }}
                  className="outline-none text-[28px] sm:text-[36px] font-bold leading-[1.15] tracking-[-0.025em] text-[var(--oh-welcome-text-primary)]"
                >
                  {headlineText}
                </motion.h1>

                {sublineText && (
                  <motion.p
                    initial={
                      prefersReduced
                        ? { opacity: 0 }
                        : { opacity: 0, y: PORTAL_WELCOME_LAYOUT.stepEnterYOffsetPx }
                    }
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: textTransitionDuration,
                      ease: 'easeOut',
                      delay: prefersReduced ? 0 : textStagger,
                    }}
                    className="mt-3 text-[15px] sm:text-[16px] leading-[1.5] text-[var(--oh-welcome-text-secondary)]"
                  >
                    {sublineText}
                  </motion.p>
                )}

                {activeStep.key === 'aboard' && referralAmount && (
                  <motion.p
                    initial={prefersReduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: textTransitionDuration,
                      ease: 'easeOut',
                      delay: prefersReduced ? 0 : textStagger * 1.5,
                    }}
                    className="mt-2 text-[12.5px] leading-snug text-[var(--oh-welcome-text-muted)]"
                  >
                    {PORTAL_WELCOME_STEP5_COPY.referralNote}
                  </motion.p>
                )}

                {/* STEP 4 FEATURE PREVIEW ROWS */}
                {activeStep.key === 'ready' && (
                  <Step4ReadyRows reducedMotion={prefersReduced} />
                )}

                {/* PRIMARY FULL-PILL BUTTON */}
                <motion.div
                  initial={
                    prefersReduced
                      ? { opacity: 0 }
                      : { opacity: 0, y: PORTAL_WELCOME_LAYOUT.stepEnterYOffsetPx }
                  }
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: textTransitionDuration,
                    ease: 'easeOut',
                    delay: prefersReduced ? 0 : textStagger * 2,
                  }}
                  className="mt-7 sm:mt-8"
                >
                  <button
                    ref={continueBtnRef}
                    type="button"
                    onClick={handlePrimaryAction}
                    className="w-full h-[52px] sm:h-[54px] rounded-full bg-[var(--oh-welcome-cta-bg)] hover:bg-[var(--oh-welcome-cta-hover)] text-[var(--oh-welcome-cta-text)] text-[15px] font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-xs focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-offset-4"
                  >
                    <span>
                      {isLastStep ? config.enterPortalLabel : config.continueLabel}
                    </span>
                    {!isLastStep && <ChevronRight size={17} strokeWidth={2.2} />}
                  </button>
                </motion.div>

                {/* STEP 4 REASSURANCE LINE */}
                {activeStep.key === 'ready' && config.reassuranceText && (
                  <p className="mt-4 text-[12.5px] text-[var(--oh-welcome-text-muted)] text-center">
                    {config.reassuranceText}
                  </p>
                )}

                {/* FOOTER LINKS */}
                <footer className="mt-6 flex items-center justify-center flex-wrap gap-x-5 gap-y-2 text-[12px] text-[var(--oh-welcome-text-muted)]">
                  <button
                    type="button"
                    onClick={() => setSubModal('privacy')}
                    className="oh-welcome-dotted-link hover:text-[var(--oh-welcome-text-primary)] transition-colors cursor-pointer"
                  >
                    {config.privacyLabel}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubModal('support')}
                    className="oh-welcome-dotted-link hover:text-[var(--oh-welcome-text-primary)] transition-colors cursor-pointer"
                  >
                    {config.supportLabel}
                  </button>
                  <button
                    type="button"
                    onClick={onComplete}
                    className="hover:text-[var(--oh-welcome-text-primary)] transition-colors cursor-pointer px-1"
                  >
                    {config.skipLabel}
                  </button>
                </footer>
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      {/* WORKING IN-OVERLAY PRIVACY / CONTACT SUPPORT DIALOGS */}
      {subModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="oh-welcome-submodal-title"
          className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSubModal(null);
          }}
        >
          <div className="w-full max-w-md rounded-2xl bg-white border border-[var(--color-card-border)] shadow-xl p-6 space-y-4 text-left">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl bg-slate-100 text-[var(--accent)] flex items-center justify-center shrink-0">
                  {subModal === 'privacy' ? <Lock size={17} /> : <Mail size={17} />}
                </span>
                <div>
                  <h2
                    id="oh-welcome-submodal-title"
                    className="text-base font-bold text-[var(--oh-welcome-text-primary)]"
                  >
                    {subModal === 'privacy' ? 'Portal Privacy & Security' : 'Contact Open Hours Support'}
                  </h2>
                  <p className="text-xs text-[var(--oh-welcome-text-muted)]">
                    {data.client.businessName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSubModal(null)}
                aria-label="Close dialog"
                className="p-1.5 rounded-lg text-[var(--oh-welcome-text-muted)] hover:text-[var(--oh-welcome-text-primary)] hover:bg-slate-100 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {subModal === 'privacy' ? (
              <div className="space-y-3 text-xs text-[var(--oh-welcome-text-secondary)] leading-relaxed">
                <p>
                  {config.reassuranceText ||
                    'Only you and your Open Hours team can see this portal.'}
                </p>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70 space-y-2">
                  <div className="flex items-center gap-2 text-[var(--oh-welcome-text-primary)] font-semibold">
                    <ShieldCheck size={14} className="text-emerald-600 shrink-0" />
                    <span>Portal data protection</span>
                  </div>
                  <ul className="space-y-1.5 text-[11.5px] text-[var(--oh-welcome-text-secondary)] pl-1">
                    <li>
                      • HTTPS encryption:{' '}
                      {data.securityBasics?.httpsEnabled?.verified ? 'Verified' : 'Standard'}
                    </li>
                    <li>
                      • Privacy policy notice:{' '}
                      {data.securityBasics?.privacyPolicyAdded?.verified ? 'Active' : 'Managed'}
                    </li>
                    <li>
                      • Cookie notice:{' '}
                      {data.securityBasics?.cookieNoticeAdded?.verified ? 'Configured' : 'Managed'}
                    </li>
                  </ul>
                </div>
              </div>
            ) : (
              <div className="space-y-3 text-xs text-[var(--oh-welcome-text-secondary)] leading-relaxed">
                <p>
                  Need help with your portal or website project? Reach out directly to your Open
                  Hours team anytime.
                </p>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70 space-y-2">
                  <div>
                    <span className="text-[11px] font-semibold text-[var(--oh-welcome-text-muted)] block">
                      Support email
                    </span>
                    <a
                      href={`mailto:${config.supportEmail}`}
                      className="text-xs font-semibold text-[var(--accent)] hover:underline"
                    >
                      {config.supportEmail}
                    </a>
                  </div>
                  {data.assignedTeam && data.assignedTeam.length > 0 && (
                    <div>
                      <span className="text-[11px] font-semibold text-[var(--oh-welcome-text-muted)] block">
                        Your contact
                      </span>
                      <span className="text-xs font-medium text-[var(--oh-welcome-text-primary)]">
                        {data.assignedTeam[0].firstName} · {data.assignedTeam[0].roleLabel}
                      </span>
                    </div>
                  )}
                </div>
                {onGoToSupport && (
                  <button
                    type="button"
                    onClick={() => {
                      setSubModal(null);
                      onGoToSupport();
                    }}
                    className="w-full py-2.5 px-4 rounded-full bg-[var(--oh-welcome-cta-bg)] hover:bg-[var(--oh-welcome-cta-hover)] text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Go to Files &amp; Support
                  </button>
                )}
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setSubModal(null)}
                className="px-4 py-2 rounded-full border border-slate-200 text-xs font-semibold text-[var(--oh-welcome-text-primary)] hover:bg-slate-50 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
