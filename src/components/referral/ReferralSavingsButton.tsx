import React, { useEffect, useRef, useState } from 'react';

interface ReferralSavingsButtonProps {
  savingsPriceFormatted: string;
  onClick: () => void;
  buttonRef?: React.RefObject<HTMLButtonElement | null>;
}

export const ReferralSavingsButton: React.FC<ReferralSavingsButtonProps> = ({
  savingsPriceFormatted,
  onClick,
  buttonRef,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const [isTabHidden, setIsTabHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false
  );
  const [isOffScreen, setIsOffScreen] = useState<boolean>(false);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibilityChange = () => {
      setIsTabHidden(document.visibilityState === 'hidden');
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    const node = wrapperRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setIsOffScreen(!entry.isIntersecting);
        }
      },
      { threshold: 0.05 }
    );

    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, []);

  const isPaused = isTabHidden || isOffScreen;

  return (
    <div
      ref={wrapperRef}
      className="oh-referral-glow-wrap inline-flex w-full sm:w-auto sm:shrink-0 max-w-full rounded-full"
      data-glow-paused={isPaused ? 'true' : 'false'}
    >
      <span className="oh-referral-glow-halo" aria-hidden="true" />
      <span className="oh-referral-glow-ring" aria-hidden="true" />
      <button
        ref={buttonRef}
        type="button"
        onClick={onClick}
        className="oh-referral-btn w-full sm:w-auto px-4 py-2 rounded-full text-xs font-semibold transition-colors cursor-pointer text-center leading-snug"
      >
        See how a referral can save you {savingsPriceFormatted}
      </button>
    </div>
  );
};
