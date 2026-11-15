import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Monitor,
  Tablet,
  Smartphone,
  ExternalLink,
  AlertTriangle,
  RefreshCw,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  Send,
  Terminal,
  CheckCircle2,
} from 'lucide-react';
import {
  calculateConfigPayloadSize,
  validateHandshakeMessage,
  parseAppliedMessage,
  normalizeToNestedConfig,
  countOutboundConfigKeys,
  MAX_PAYLOAD_BYTES,
  HANDSHAKE_TIMEOUT_MS,
  HANDSHAKE_TIMEOUT_MESSAGE,
} from '../../lib/reactTemplateManifest.ts';

export interface ReactTemplatePreviewProps {
  previewUrl: string;
  config: Record<string, any>;
  devicePreset?: 'desktop' | 'tablet' | 'mobile';
  onDevicePresetChange?: (preset: 'desktop' | 'tablet' | 'mobile') => void;
  withRibbon?: boolean;
  ribbonText?: string;
  title?: string;
  className?: string;
  isAdmin?: boolean;
  warnings?: string[];
  forceSendTrigger?: number;
}

interface AppliedState {
  appliedCount: number;
  appliedKeys: string[];
  rejectedKeys: string[];
  receivedAt: string;
}

export const ReactTemplatePreview: React.FC<ReactTemplatePreviewProps> = ({
  previewUrl,
  config,
  devicePreset = 'desktop',
  onDevicePresetChange,
  withRibbon = false,
  ribbonText = 'Concept Preview Only',
  title = 'React Website Preview',
  className = '',
  isAdmin = false,
  warnings = [],
  forceSendTrigger = 0,
}) => {
  const [localDevice, setLocalDevice] = useState<'desktop' | 'tablet' | 'mobile'>(devicePreset);
  const currentDevice = onDevicePresetChange ? devicePreset : localDevice;
  const setDevice = onDevicePresetChange || setLocalDevice;

  const [connectionState, setConnectionState] = useState<'connecting' | 'connected' | 'applied' | 'timeout'>('connecting');
  const [handshakeDone, setHandshakeDone] = useState<boolean>(false);
  const [iframeLoaded, setIframeLoaded] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [connectedAt, setConnectedAt] = useState<string | null>(null);
  const [lastSentAt, setLastSentAt] = useState<string | null>(null);
  const [lastSentKeyCount, setLastSentKeyCount] = useState<number>(0);
  const [sendCount, setSendCount] = useState<number>(0);
  const [lastApplied, setLastApplied] = useState<AppliedState | null>(null);
  const [debugOpen, setDebugOpen] = useState<boolean>(false);
  const [iframeReloadKey, setIframeReloadKey] = useState<number>(0);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const handshakeTimerRef = useRef<any>(null);
  const retryAfterReadyTimerRef = useRef<any>(null);
  const debounceTimerRef = useRef<any>(null);
  const isHandshakeCompleteRef = useRef<boolean>(false);
  const prevSerializedConfigRef = useRef<string>('');

  // Guarantee strictly nested config (converting any flat dot-keys & array indexes)
  const outboundConfig = useMemo(() => {
    return normalizeToNestedConfig(config);
  }, [config]);

  const outboundKeyCount = useMemo(() => {
    return countOutboundConfigKeys(outboundConfig);
  }, [outboundConfig]);

  const serializedConfigOnly = useMemo(() => {
    try {
      return JSON.stringify(outboundConfig);
    } catch {
      return '';
    }
  }, [outboundConfig]);

  const serializedPayloadJson = useMemo(() => {
    try {
      return JSON.stringify({ type: 'OH_CONFIG', version: 1, config: outboundConfig }, null, 2);
    } catch {
      return '{}';
    }
  }, [outboundConfig]);

  // Compute target origin safely (never '*')
  const targetOrigin = useMemo(() => {
    try {
      return new URL(previewUrl).origin;
    } catch {
      return '';
    }
  }, [previewUrl]);

  // Payload size calculation
  const payloadBytes = useMemo(() => {
    return calculateConfigPayloadSize(outboundConfig);
  }, [outboundConfig]);

  const isOversized = payloadBytes > MAX_PAYLOAD_BYTES;
  const formattedSize = useMemo(() => {
    if (payloadBytes < 1024) return `${payloadBytes} B`;
    if (payloadBytes < 1024 * 1024) return `${(payloadBytes / 1024).toFixed(1)} KB`;
    return `${(payloadBytes / (1024 * 1024)).toFixed(2)} MB`;
  }, [payloadBytes]);

  // Combine manifest warnings with any runtime delivery warnings
  const allWarnings = useMemo(() => {
    const list = [...warnings];
    if (isOversized) {
      list.push(`Payload size (${formattedSize}) exceeds 6 MB postMessage limit.`);
    }
    if (!targetOrigin || targetOrigin === 'null') {
      list.push('Invalid previewUrl targetOrigin; postMessage blocked.');
    }
    if (lastApplied && lastApplied.rejectedKeys.length > 0) {
      list.push(`Template rejected keys: ${lastApplied.rejectedKeys.join(', ')}`);
    }
    return list;
  }, [warnings, isOversized, formattedSize, targetOrigin, lastApplied]);

  // Keep refs updated for stable callbacks and timers
  const outboundConfigRef = useRef(outboundConfig);
  outboundConfigRef.current = outboundConfig;

  const outboundKeyCountRef = useRef(outboundKeyCount);
  outboundKeyCountRef.current = outboundKeyCount;

  const serializedConfigRef = useRef(serializedConfigOnly);
  serializedConfigRef.current = serializedConfigOnly;

  const targetOriginRef = useRef(targetOrigin);
  targetOriginRef.current = targetOrigin;

  const isOversizedRef = useRef(isOversized);
  isOversizedRef.current = isOversized;

  // Helper to start/restart the 8-second handshake timeout timer
  const startHandshakeTimeout = useCallback(() => {
    if (handshakeTimerRef.current) clearTimeout(handshakeTimerRef.current);
    handshakeTimerRef.current = setTimeout(() => {
      if (!isHandshakeCompleteRef.current) {
        setConnectionState('timeout');
        setErrorMessage(HANDSHAKE_TIMEOUT_MESSAGE);
      }
    }, HANDSHAKE_TIMEOUT_MS);
  }, []);

  // Stable function to post OH_CONFIG strictly AFTER OH_READY with strict targetOrigin
  const sendConfigToIframe = useCallback(() => {
    if (!isHandshakeCompleteRef.current) return false;
    if (!iframeRef.current || !iframeRef.current.contentWindow) return false;
    const origin = targetOriginRef.current;
    if (!origin || origin === 'null') return false;
    if (isOversizedRef.current) return false;

    try {
      iframeRef.current.contentWindow.postMessage(
        {
          type: 'OH_CONFIG',
          version: 1,
          config: outboundConfigRef.current,
        },
        origin
      );
      const nowTime = new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      prevSerializedConfigRef.current = serializedConfigRef.current;
      setLastSentAt(nowTime);
      setLastSentKeyCount(outboundKeyCountRef.current);
      setSendCount((c) => c + 1);
      return true;
    } catch (err: any) {
      console.error('Failed to postMessage to template iframe:', err);
      return false;
    }
  }, []);

  // Reset and restart handshake when previewUrl or manual reload key changes
  useEffect(() => {
    setConnectionState('connecting');
    setHandshakeDone(false);
    setIframeLoaded(false);
    setErrorMessage(null);
    setConnectedAt(null);
    setLastApplied(null);
    isHandshakeCompleteRef.current = false;
    prevSerializedConfigRef.current = '';

    if (retryAfterReadyTimerRef.current) clearTimeout(retryAfterReadyTimerRef.current);
    startHandshakeTimeout();

    return () => {
      if (handshakeTimerRef.current) clearTimeout(handshakeTimerRef.current);
      if (retryAfterReadyTimerRef.current) clearTimeout(retryAfterReadyTimerRef.current);
    };
  }, [previewUrl, iframeReloadKey, startHandshakeTimeout]);

  // When iframe finishes loading, give the site a full 8s to send OH_READY if not already ready
  const handleIframeLoad = useCallback(() => {
    setIframeLoaded(true);
    if (!isHandshakeCompleteRef.current) {
      setConnectionState('connecting');
      setErrorMessage(null);
      startHandshakeTimeout();
    }
  }, [startHandshakeTimeout]);

  // Stable window message listener for OH_READY and OH_APPLIED
  useEffect(() => {
    const handleWindowMessage = (event: MessageEvent) => {
      const contentWin = iframeRef.current?.contentWindow;
      if (!contentWin) return;

      // 1. Handle OH_READY (accept ONLY from this iframe's contentWindow)
      if (validateHandshakeMessage(event, contentWin)) {
        isHandshakeCompleteRef.current = true;
        setHandshakeDone(true);
        if (handshakeTimerRef.current) clearTimeout(handshakeTimerRef.current);
        if (retryAfterReadyTimerRef.current) clearTimeout(retryAfterReadyTimerRef.current);

        const nowTime = new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        setConnectionState((prev) => (prev === 'applied' ? 'applied' : 'connected'));
        setConnectedAt(nowTime);
        setErrorMessage(null);

        // Immediately transmit active nested config after OH_READY
        sendConfigToIframe();

        // Re-send once 500 ms after OH_READY
        retryAfterReadyTimerRef.current = setTimeout(() => {
          if (isHandshakeCompleteRef.current) {
            sendConfigToIframe();
          }
        }, 500);
        return;
      }

      // 2. Handle OH_APPLIED reply from this iframe's contentWindow
      const appliedParsed = parseAppliedMessage(event, contentWin);
      if (appliedParsed.valid) {
        const nowTime = new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        setLastApplied({
          appliedCount: appliedParsed.appliedCount,
          appliedKeys: appliedParsed.appliedKeys,
          rejectedKeys: appliedParsed.rejectedKeys,
          receivedAt: nowTime,
        });
        setConnectionState('applied');
      }
    };

    window.addEventListener('message', handleWindowMessage);
    return () => {
      window.removeEventListener('message', handleWindowMessage);
    };
  }, [sendConfigToIframe]);

  // Debounced transmission on form/config changes (200 ms) once OH_READY is complete
  useEffect(() => {
    if (!handshakeDone || isOversized) return;
    if (prevSerializedConfigRef.current === serializedConfigOnly) return;

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(() => {
      sendConfigToIframe();
    }, 200);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [serializedConfigOnly, handshakeDone, isOversized, sendConfigToIframe]);

  // Respond to explicit external forceSendTrigger (only after OH_READY)
  useEffect(() => {
    if (forceSendTrigger > 0 && handshakeDone && !isOversized) {
      sendConfigToIframe();
    }
  }, [forceSendTrigger, handshakeDone, isOversized, sendConfigToIframe]);

  const handleManualReload = () => {
    setIframeReloadKey((k) => k + 1);
  };

  const displayTime = lastSentAt || connectedAt;

  return (
    <div className={`flex flex-col h-full bg-[#F3F3F5] rounded-2xl overflow-hidden border border-black/10 ${className}`}>
      {/* Top Controls Bar */}
      <div className="flex items-center justify-between px-4 py-2.5 bg-white border-b border-black/10 gap-3 flex-wrap">
        {/* Device Switcher */}
        <div className="flex items-center gap-1 bg-[#F3F3F5] p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setDevice('desktop')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              currentDevice === 'desktop'
                ? 'bg-white text-[#0A0A0A] shadow-xs'
                : 'text-[#6B6B6B] hover:text-[#0A0A0A]'
            }`}
          >
            <Monitor size={14} />
            <span className="hidden sm:inline">Desktop</span>
          </button>
          <button
            type="button"
            onClick={() => setDevice('tablet')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              currentDevice === 'tablet'
                ? 'bg-white text-[#0A0A0A] shadow-xs'
                : 'text-[#6B6B6B] hover:text-[#0A0A0A]'
            }`}
          >
            <Tablet size={14} />
            <span className="hidden sm:inline">Tablet</span>
          </button>
          <button
            type="button"
            onClick={() => setDevice('mobile')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
              currentDevice === 'mobile'
                ? 'bg-white text-[#0A0A0A] shadow-xs'
                : 'text-[#6B6B6B] hover:text-[#0A0A0A]'
            }`}
          >
            <Smartphone size={14} />
            <span className="hidden sm:inline">Mobile</span>
          </button>
        </div>

        {/* Preview Status Pill & Actions */}
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="flex items-center gap-1.5 text-xs font-medium">
            {connectionState === 'applied' && lastApplied && (
              <span
                className="inline-flex items-center gap-1.5 text-emerald-800 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-300 font-semibold"
                title={`OH_APPLIED received at ${lastApplied.receivedAt}`}
              >
                <CheckCircle2 size={12} className="text-emerald-600" />
                <span>Applied ({lastApplied.appliedCount} keys)</span>
              </span>
            )}
            {connectionState === 'connected' && (
              <span
                className="inline-flex items-center gap-1.5 text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-200"
                title="OH_READY handshake complete"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse" />
                <span>
                  Connected{displayTime ? ` (${displayTime}, ${formattedSize})` : ` (${formattedSize})`}
                </span>
              </span>
            )}
            {connectionState === 'connecting' && (
              <span className="inline-flex items-center gap-1.5 text-amber-700 bg-amber-50 px-2.5 py-1 rounded-full border border-amber-200">
                <RefreshCw size={12} className="animate-spin text-amber-600" />
                <span>Connecting</span>
              </span>
            )}
            {connectionState === 'timeout' && (
              <span className="inline-flex items-center gap-1.5 text-amber-800 bg-amber-100 px-2.5 py-1 rounded-full border border-amber-300">
                <AlertTriangle size={12} className="text-amber-700" />
                <span>No handshake</span>
              </span>
            )}
          </div>

          {isOversized && (
            <span className="text-xs px-2.5 py-1 rounded-full font-mono bg-red-100 text-red-800 border border-red-300 font-bold">
              {formattedSize} / 6 MB
            </span>
          )}

          <button
            type="button"
            onClick={handleManualReload}
            className="p-1.5 text-[#6B6B6B] hover:text-[#0A0A0A] hover:bg-black/5 rounded-lg transition-colors cursor-pointer"
            title="Reload preview"
          >
            <RefreshCw size={14} />
          </button>

          <a
            href={previewUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-black/15 bg-white hover:bg-black/5 text-[#0A0A0A] text-xs font-bold transition-all shadow-2xs"
            title="Open in new tab (shows the template's default dummy content)"
          >
            <ExternalLink size={13} />
            <span>Open in new tab</span>
          </a>
        </div>
      </div>

      {/* Warnings & Notices */}
      {isOversized && (
        <div className="px-4 py-2.5 bg-red-50 border-b border-red-200 text-xs text-red-900 flex items-center gap-2">
          <ShieldAlert size={16} className="text-red-600 shrink-0" />
          <span>
            <strong>Oversized Payload Blocked:</strong> Configuration payload is {formattedSize}, exceeding the 6 MB postMessage limit. Reduce image sizes or remove list items.
          </span>
        </div>
      )}

      {lastApplied && lastApplied.rejectedKeys.length > 0 && (
        <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 text-xs text-amber-900 flex items-start gap-2">
          <AlertTriangle size={15} className="text-amber-600 shrink-0 mt-0.5" />
          <div className="flex-1">
            <span className="font-semibold">
              Rejected keys reported by template ({lastApplied.rejectedKeys.length}):
            </span>{' '}
            <span className="font-mono text-[11px]">{lastApplied.rejectedKeys.join(', ')}</span>
          </div>
        </div>
      )}

      {connectionState === 'timeout' && errorMessage && (
        <div className="px-4 py-3 bg-amber-50 border-b border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
          <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-semibold">
              No handshake{iframeLoaded ? ' after iframe load (8 s)' : ''}: {errorMessage}
            </p>
            <p className="text-[11px] text-amber-800 mt-0.5">
              Ensure your React application has loaded and dispatched <code className="bg-amber-100 px-1 py-0.5 rounded">window.parent.postMessage({'{'}type: 'OH_READY', version: 1{'}'}, '*')</code>.
            </p>
          </div>
          <button
            type="button"
            onClick={handleManualReload}
            className="px-3 py-1 bg-amber-700 text-white font-bold rounded-lg text-[11px] hover:bg-amber-800 transition-colors shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Central Viewport Area */}
      <div className="flex-1 overflow-auto p-4 flex items-center justify-center relative min-h-[420px]">
        <div
          className="bg-white rounded-xl shadow-md overflow-hidden border border-black/10 transition-all duration-300 w-full flex flex-col relative"
          style={{
            maxWidth:
              currentDevice === 'mobile'
                ? '375px'
                : currentDevice === 'tablet'
                ? '768px'
                : '100%',
            height: '100%',
            minHeight: '480px',
          }}
        >
          {/* Optional Ribbon Banner */}
          {withRibbon && (
            <div className="bg-[#D92D50] text-white text-[11px] font-bold text-center py-1 tracking-wider uppercase shadow-xs z-10">
              {ribbonText}
            </div>
          )}

          {/* Sandboxed React Template Iframe (allow-same-origin required so cross-origin postMessage targetOrigin matches template URL origin instead of opaque 'null') */}
          <iframe
            key={iframeReloadKey}
            ref={iframeRef}
            src={previewUrl}
            onLoad={handleIframeLoad}
            sandbox="allow-scripts allow-forms allow-popups allow-same-origin"
            referrerPolicy="no-referrer"
            className="w-full flex-1 border-none"
            title={title}
          />
        </div>
      </div>

      {/* Admin-Only Debug Strip + Collapsible JSON Inspector under preview */}
      {isAdmin && (
        <div className="bg-white border-t border-black/10 text-xs">
          <div className="px-4 py-2 flex items-center justify-between gap-3 bg-[#F8F9FA] flex-wrap">
            <div className="flex items-center gap-3 flex-wrap text-[11px] text-[#344054]">
              <button
                type="button"
                onClick={() => setDebugOpen((o) => !o)}
                className="inline-flex items-center gap-1.5 font-bold text-[#101828] hover:text-[#D92D50] cursor-pointer"
              >
                <Terminal size={13} />
                <span>Debug</span>
                {debugOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </button>

              <span className="font-mono">
                Last sent: <strong className="text-[#101828]">{lastSentAt || 'Never'}</strong>
              </span>
              <span className="font-mono">
                Keys sent: <strong className="text-[#101828]">{lastSentAt ? lastSentKeyCount : 0}</strong>
              </span>
              <span className="font-mono">
                OH_APPLIED:{' '}
                <strong className="text-[#101828]">
                  {lastApplied
                    ? `${lastApplied.appliedCount} applied, ${lastApplied.rejectedKeys.length} rejected`
                    : 'None'}
                </strong>
              </span>
              {allWarnings.length > 0 && (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                  {allWarnings.length} {allWarnings.length === 1 ? 'warning' : 'warnings'}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => sendConfigToIframe()}
              disabled={!handshakeDone || isOversized || !targetOrigin}
              title={!handshakeDone ? 'Waiting for OH_READY handshake from template' : 'Post OH_CONFIG again'}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#101828] hover:bg-black text-white text-[11px] font-bold transition-colors disabled:opacity-40 cursor-pointer shrink-0"
            >
              <Send size={11} />
              <span>Send again</span>
            </button>
          </div>

          {lastApplied && lastApplied.rejectedKeys.length > 0 && (
            <div className="px-4 py-1.5 bg-amber-50 border-t border-amber-200 text-[11px] text-amber-900 font-mono">
              Rejected keys: {lastApplied.rejectedKeys.join(', ')}
            </div>
          )}

          {debugOpen && (
            <div className="p-4 border-t border-black/10 space-y-3 bg-[#FAFBFD] max-h-[260px] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                <div className="p-2 rounded-lg bg-white border border-black/10">
                  <span className="font-bold text-[#475467] block">Preview URL</span>
                  <span className="font-mono text-[#101828] break-all">{previewUrl || '(none)'}</span>
                </div>
                <div className="p-2 rounded-lg bg-white border border-black/10">
                  <span className="font-bold text-[#475467] block">Target Origin</span>
                  <span className="font-mono text-[#101828]">{targetOrigin || 'restricted'}</span>
                </div>
                <div className="p-2 rounded-lg bg-white border border-black/10">
                  <span className="font-bold text-[#475467] block">Handshake State</span>
                  <span className="font-mono text-[#101828]">
                    {connectionState}
                    {connectedAt ? ` (OH_READY at ${connectedAt})` : ''}
                  </span>
                </div>
                <div className="p-2 rounded-lg bg-white border border-black/10">
                  <span className="font-bold text-[#475467] block">Transmissions</span>
                  <span className="font-mono text-[#101828]">
                    {lastSentAt
                      ? `${lastSentAt} (${sendCount} sent, ${lastSentKeyCount} keys)`
                      : `Not sent yet (${outboundKeyCount} keys ready)`}
                  </span>
                </div>
              </div>

              {allWarnings.length > 0 && (
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900 space-y-1">
                  <span className="font-bold block">Warnings ({allWarnings.length})</span>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {allWarnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-bold text-[#475467]">
                    Exact JSON Being Sent ({formattedSize} / {payloadBytes} bytes / {outboundKeyCount} keys)
                  </span>
                  <button
                    type="button"
                    onClick={() => sendConfigToIframe()}
                    disabled={!handshakeDone || isOversized || !targetOrigin}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-black/15 hover:bg-black/5 text-[#101828] font-semibold cursor-pointer disabled:opacity-40"
                  >
                    <Send size={10} />
                    <span>Send again</span>
                  </button>
                </div>
                <pre className="p-2.5 rounded-lg bg-[#101828] text-[#F9FAFB] font-mono text-[10px] leading-relaxed overflow-x-auto max-h-[150px] select-all">
                  {serializedPayloadJson}
                </pre>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Bottom Privacy & Architecture Note */}
      <div className="px-4 py-2 bg-white border-t border-black/10 flex items-center justify-between text-[11px] text-[#6B6B6B] flex-wrap gap-2">
        <span>
          The preview link is public and holds no client data; the client's data travels only by postMessage inside the browser.
        </span>
        <span className="font-mono text-[10px]">
          Target Origin: {targetOrigin || 'restricted'}
        </span>
      </div>
    </div>
  );
};

