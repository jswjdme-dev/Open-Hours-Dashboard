import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import {
  normalizeToNestedConfig,
  validateHandshakeMessage,
} from '../../lib/reactTemplateManifest.ts';
import { sharedThumbnailQueue } from './thumbnailQueue.ts';

export interface StudioThumbnailProps {
  mode: 'react' | 'html';
  previewUrl?: string;
  config?: Record<string, any>;
  html?: string;
  templateName: string;
  accentColor: string;
  enabled: boolean;
  viewportWidth: number;
  viewportHeight: number;
  maxConcurrent: number;
  rootMargin: string;
  handshakeTimeoutMs: number;
  resendDelayMs: number;
}

type ThumbnailLoadStatus = 'idle' | 'queued' | 'loading' | 'ready' | 'error';

export const StudioThumbnail: React.FC<StudioThumbnailProps> = ({
  mode,
  previewUrl,
  config,
  html,
  templateName,
  accentColor,
  enabled,
  viewportWidth,
  viewportHeight,
  maxConcurrent,
  rootMargin,
  handshakeTimeoutMs,
  resendDelayMs,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const releaseSlotRef = useRef<(() => void) | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resendRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handshakeDoneRef = useRef<boolean>(false);

  const [containerWidth, setContainerWidth] = useState<number>(260);
  const [isNearViewport, setIsNearViewport] = useState<boolean>(false);
  const [loadStatus, setLoadStatus] = useState<ThumbnailLoadStatus>('idle');
  const [retryCount, setRetryCount] = useState<number>(0);

  const targetOrigin = useMemo(() => {
    if (mode !== 'react' || !previewUrl) return '';
    try {
      const parsed = new URL(previewUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
      return parsed.origin && parsed.origin !== 'null' ? parsed.origin : '';
    } catch {
      return '';
    }
  }, [mode, previewUrl]);

  const hasValidSource =
    mode === 'react'
      ? Boolean(previewUrl && targetOrigin)
      : Boolean(html && html.trim().length > 0);

  const outboundConfig = useMemo(
    () => normalizeToNestedConfig(config || {}),
    [config]
  );
  const outboundConfigRef = useRef(outboundConfig);
  outboundConfigRef.current = outboundConfig;

  const targetOriginRef = useRef(targetOrigin);
  targetOriginRef.current = targetOrigin;

  const releaseActiveSlot = () => {
    if (releaseSlotRef.current) {
      const fn = releaseSlotRef.current;
      releaseSlotRef.current = null;
      fn();
    }
  };

  const clearTimers = () => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (resendRef.current) {
      clearTimeout(resendRef.current);
      resendRef.current = null;
    }
  };

  // Smoothly scale the virtual viewport to match the rendered card container width
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateWidth = () => {
      const w = el.clientWidth;
      if (w > 0) setContainerWidth(w);
    };
    updateWidth();
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry && entry.contentRect.width > 0) {
        setContainerWidth(entry.contentRect.width);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Mount iframe only when near viewport; unmount & release when scrolled far away
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !enabled || !hasValidSource) {
      setIsNearViewport(false);
      return;
    }
    if (typeof IntersectionObserver === 'undefined') {
      setIsNearViewport(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        setIsNearViewport(Boolean(entry?.isIntersecting));
      },
      { rootMargin }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [enabled, hasValidSource, rootMargin]);

  // Queue + mount lifecycle
  useEffect(() => {
    clearTimers();
    releaseActiveSlot();
    handshakeDoneRef.current = false;

    if (!enabled || !hasValidSource || !isNearViewport) {
      setLoadStatus('idle');
      return;
    }

    let cancelled = false;
    setLoadStatus('queued');

    releaseSlotRef.current = sharedThumbnailQueue.enqueue(maxConcurrent, () => {
      if (cancelled) return;
      setLoadStatus('loading');
      timeoutRef.current = setTimeout(() => {
        if (cancelled || handshakeDoneRef.current) return;
        setLoadStatus('error');
        releaseActiveSlot();
      }, handshakeTimeoutMs);
    });

    return () => {
      cancelled = true;
      clearTimers();
      releaseActiveSlot();
    };
  }, [
    enabled,
    hasValidSource,
    isNearViewport,
    maxConcurrent,
    handshakeTimeoutMs,
    mode,
    previewUrl,
    retryCount,
  ]);

  // React iframe OH_READY -> OH_CONFIG handshake (immediate + delayed resend)
  useEffect(() => {
    if (mode !== 'react' || loadStatus !== 'loading') return;

    const sendConfig = () => {
      const win = iframeRef.current?.contentWindow;
      const origin = targetOriginRef.current;
      if (!win || !origin || origin === 'null') return;
      try {
        win.postMessage(
          {
            type: 'OH_CONFIG',
            version: 1,
            config: outboundConfigRef.current,
          },
          origin
        );
      } catch {
        // Ignore postMessage exceptions on torn-down iframes
      }
    };

    const handleMessage = (event: MessageEvent) => {
      const contentWin = iframeRef.current?.contentWindow;
      if (!contentWin || !validateHandshakeMessage(event, contentWin)) {
        return;
      }
      if (handshakeDoneRef.current) return;
      handshakeDoneRef.current = true;
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      sendConfig();
      resendRef.current = setTimeout(() => {
        sendConfig();
      }, resendDelayMs);
      setLoadStatus('ready');
      releaseActiveSlot();
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, [mode, loadStatus, resendDelayMs]);

  const handleHtmlLoad = () => {
    if (mode !== 'html') return;
    handshakeDoneRef.current = true;
    clearTimers();
    setLoadStatus('ready');
    releaseActiveSlot();
  };

  const handleRetry = (e: React.MouseEvent) => {
    e.stopPropagation();
    setRetryCount((c) => c + 1);
  };

  const scale = containerWidth > 0 ? containerWidth / viewportWidth : 0.2;
  const shouldMountIframe =
    enabled &&
    hasValidSource &&
    isNearViewport &&
    (loadStatus === 'loading' || loadStatus === 'ready');

  return (
    <div
      ref={containerRef}
      data-thumbnail-status={!enabled ? 'disabled' : !hasValidSource ? 'empty' : loadStatus}
      className="aspect-[16/10] w-full relative overflow-hidden border-t border-[#E5E7EB] bg-[#F9FAFB] select-none"
    >
      {/* Disabled thumbnails state */}
      {!enabled && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-3 text-center bg-[#F9FAFB]">
          <span
            className="w-2.5 h-2.5 rounded-full border border-black/10"
            style={{ backgroundColor: accentColor }}
          />
          <span className="text-[11px] font-medium text-[#6B7280] truncate max-w-full">
            {templateName}
          </span>
        </div>
      )}

      {/* Missing source state */}
      {enabled && !hasValidSource && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 px-3 text-center bg-[#F9FAFB]">
          <span className="text-[11px] font-medium text-[#6B7280]">Preview unavailable</span>
        </div>
      )}

      {/* Scaled iframe viewport (strictly pointer-events-none so card click always wins) */}
      {shouldMountIframe && (
        <div
          className="absolute top-0 left-0 pointer-events-none overflow-hidden bg-white"
          style={{
            width: `${viewportWidth}px`,
            height: `${viewportHeight}px`,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
            opacity: loadStatus === 'ready' ? 1 : 0,
            transition: 'opacity 180ms ease-out',
          }}
        >
          {mode === 'react' && previewUrl ? (
            <iframe
              key={`${previewUrl}::${retryCount}`}
              ref={iframeRef}
              src={previewUrl}
              sandbox="allow-scripts allow-forms"
              referrerPolicy="no-referrer"
              tabIndex={-1}
              aria-hidden="true"
              loading="lazy"
              className="w-full h-full border-none pointer-events-none"
              title={`${templateName} live thumbnail`}
            />
          ) : (
            <iframe
              key={`html::${retryCount}`}
              ref={iframeRef}
              srcDoc={html || ''}
              sandbox=""
              onLoad={handleHtmlLoad}
              tabIndex={-1}
              aria-hidden="true"
              className="w-full h-full border-none pointer-events-none"
              title={`${templateName} HTML thumbnail`}
            />
          )}
        </div>
      )}

      {/* Brand-tinted loading shimmer until OH_READY / HTML load completes */}
      {enabled && hasValidSource && (loadStatus === 'idle' || loadStatus === 'queued' || loadStatus === 'loading') && (
        <div
          className="absolute inset-0 pointer-events-none studio-shimmer"
          style={{
            backgroundImage: `linear-gradient(110deg, #F3F4F6 25%, color-mix(in srgb, ${accentColor} 12%, #FFFFFF) 45%, #F3F4F6 65%)`,
          }}
        >
          <div className="absolute inset-x-3 bottom-2 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-white/80 text-[10px] font-medium text-[#6B7280] border border-[#E5E7EB]">
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: accentColor }}
              />
              <span>{loadStatus === 'queued' ? 'Queued' : 'Loading preview'}</span>
            </span>
          </div>
        </div>
      )}

      {/* Timeout / error fallback with clickable Retry button */}
      {enabled && hasValidSource && loadStatus === 'error' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-3 text-center bg-[#F9FAFB]">
          <span className="text-[11px] font-medium text-[#6B7280]">Preview unavailable</span>
          <button
            type="button"
            onClick={handleRetry}
            className="pointer-events-auto inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold text-[#111827] bg-white border border-[#E5E7EB] hover:bg-[#F3F4F6] cursor-pointer"
          >
            <RotateCw size={11} />
            <span>Retry</span>
          </button>
        </div>
      )}
    </div>
  );
};
