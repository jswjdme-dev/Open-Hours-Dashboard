import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ArrowLeft,
  Bell,
  CheckCheck,
  BarChart3,
  CheckSquare,
  ChevronDown,
  FolderOpen,
  HelpCircle,
  Home,
  LifeBuoy,
  LogOut,
  RotateCcw,
  TrendingUp,
} from 'lucide-react';
import { LogoMark } from '../common/LogoMark.tsx';
import { PortalTheme } from '../../lib/branding.ts';
import type { InAppNotification } from '../../types/index.ts';
import {
  PORTAL_NAV_ITEMS,
  PORTAL_SHELL_MOTION,
  PortalNavItemConfig,
  PortalTabId,
  getInitials,
} from '../../config/portalShell.ts';

export interface PortalShellProps {
  activeTab: PortalTabId;
  onSelectTab: (tab: PortalTabId) => void;
  visibleTabs: Record<PortalTabId, boolean>;
  attentionCount: number;
  businessName: string;
  ownerName?: string;
  locationLine?: string;
  theme: PortalTheme;
  isPreview: boolean;
  isSupabaseAuth: boolean;
  onReplayWelcome: () => void;
  onExitPreview: () => void;
  onSignOut: () => void;
  notifications?: InAppNotification[];
  canManageNotifications?: boolean;
  onMarkNotificationRead?: (id: string) => Promise<void>;
  onMarkAllNotificationsRead?: () => Promise<void>;
  disableTabAnimation?: boolean;
  children: React.ReactNode;
}

function TabIcon({ id, size = 18 }: { id: PortalTabId; size?: number }) {
  switch (id) {
    case 'home':
      return <Home size={size} aria-hidden="true" />;
    case 'progress':
      return <TrendingUp size={size} aria-hidden="true" />;
    case 'actions':
      return <CheckSquare size={size} aria-hidden="true" />;
    case 'reports':
      return <BarChart3 size={size} aria-hidden="true" />;
    case 'files_support':
      return <FolderOpen size={size} aria-hidden="true" />;
  }
}

export const PortalShell: React.FC<PortalShellProps> = ({
  activeTab,
  onSelectTab,
  visibleTabs,
  attentionCount,
  businessName,
  ownerName,
  locationLine,
  theme,
  isPreview,
  isSupabaseAuth,
  onReplayWelcome,
  onExitPreview,
  onSignOut,
  notifications = [],
  canManageNotifications = false,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  disableTabAnimation = false,
  children,
}) => {
  const prefersReduced = Boolean(useReducedMotion());
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const notificationsRef = useRef<HTMLDivElement | null>(null);
  const unreadNotificationCount = notifications.filter((notification) => !notification.read).length;

  const navItems: PortalNavItemConfig[] = PORTAL_NAV_ITEMS.filter(
    (item) => visibleTabs[item.id]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onScroll = () => {
      setScrolled(window.scrollY > PORTAL_SHELL_MOTION.scrollThresholdPx);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!menuOpen || typeof window === 'undefined') return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!notificationsOpen || typeof window === 'undefined') return;
    const handleOutside = (event: MouseEvent) => {
      if (notificationsRef.current && !notificationsRef.current.contains(event.target as Node)) {
        setNotificationsOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNotificationsOpen(false);
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [notificationsOpen]);

  const initials = getInitials(ownerName || businessName);
  const displayName = ownerName?.trim() || businessName;

  return (
    <div
      className="oh-portal-canvas min-h-screen flex flex-col font-sans antialiased text-[var(--text-primary)]"
      style={{ '--accent': theme.accentColor || '#1F5FA8' } as React.CSSProperties}
    >
      {/* Skip to main content link for keyboard users */}
      <a
        href="#portal-main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-4 focus:py-2 focus:rounded-lg focus:bg-[var(--accent)] focus:text-white focus:text-xs focus:font-medium"
      >
        Skip to content
      </a>

      {/* Admin Preview Strip (non-sticky so mobile fixed chrome stays compact) */}
      {isPreview && (
        <aside
          aria-label="Admin preview controls"
          className="text-[var(--text-inverse)] px-4 sm:px-6 py-2 flex items-center justify-between gap-3 border-b"
          style={{
            backgroundColor: 'var(--navy-sidebar)',
            borderColor: 'var(--navy-divider)',
            fontSize: 'var(--oh-type-caption)',
          }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-medium truncate">
              Previewing as <strong className="font-semibold text-white">{businessName}</strong>
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onReplayWelcome}
              className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white font-medium transition-colors cursor-pointer inline-flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              style={{ fontSize: 'var(--oh-type-caption)' }}
            >
              <RotateCcw size={12} aria-hidden="true" />
              <span>Replay welcome</span>
            </button>

            <button
              type="button"
              onClick={onExitPreview}
              className="px-2.5 py-1 rounded-lg bg-[var(--accent)] hover:opacity-90 text-white font-medium transition-colors cursor-pointer inline-flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              style={{ fontSize: 'var(--oh-type-caption)' }}
            >
              <ArrowLeft size={12} aria-hidden="true" />
              <span>Exit Preview</span>
            </button>
          </div>
        </aside>
      )}

      {/* Refined Frosted Top Bar */}
      <header
        data-scrolled={scrolled ? 'true' : 'false'}
        className="sticky top-0 z-40 h-14 sm:h-16 backdrop-blur-md transition-[border-color,box-shadow,background-color] duration-200"
        style={{
          backgroundColor: 'var(--oh-portal-topbar-bg)',
          borderBottom: scrolled
            ? '1px solid var(--oh-portal-topbar-border)'
            : '1px solid transparent',
          boxShadow: scrolled ? '0 1px 12px -4px rgba(15, 23, 42, 0.06)' : 'none',
        }}
      >
        <div className="max-w-[1200px] h-full mx-auto px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          {/* Left: Brand Logo */}
          <button
            type="button"
            onClick={() => onSelectTab('home')}
            className="flex items-center gap-2.5 text-left rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] cursor-pointer shrink-0"
            aria-label={`${theme.brandName} Home`}
          >
            {theme.isBranded && theme.logoUrl ? (
              <img
                src={theme.logoUrl}
                alt={theme.brandName}
                className="h-7 max-w-[128px] object-contain rounded-md"
              />
            ) : (
              <div
                className="w-8 h-8 rounded-[10px] flex items-center justify-center text-white shrink-0"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                <LogoMark size={15} />
              </div>
            )}
            <span
              className="font-semibold tracking-tight text-[var(--text-primary)]"
              style={{ fontSize: 'var(--oh-type-body)' }}
            >
              {theme.brandName}
            </span>
          </button>

          {/* Right: Business Name + Avatar Menu */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="hidden md:flex flex-col items-end text-right min-w-0">
              <span
                className="font-medium text-[var(--text-primary)] truncate max-w-[220px]"
                style={{ fontSize: 'var(--oh-type-body)', lineHeight: 1.25 }}
              >
                {businessName}
              </span>
              {locationLine && (
                <span
                  className="text-[var(--text-muted)] truncate max-w-[220px]"
                  style={{ fontSize: 'var(--oh-type-caption)', lineHeight: 1.25 }}
                >
                  {locationLine}
                </span>
              )}
            </div>

            <div className="relative shrink-0" ref={notificationsRef}>
              <button
                type="button"
                onClick={() => setNotificationsOpen((previous) => !previous)}
                aria-label={unreadNotificationCount > 0
                  ? `Notifications, ${unreadNotificationCount} unread`
                  : 'Notifications'}
                aria-expanded={notificationsOpen}
                aria-haspopup="dialog"
                className="relative w-10 h-10 rounded-full border flex items-center justify-center transition-colors hover:bg-[var(--oh-portal-card-subtle-bg)] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                style={{
                  backgroundColor: 'var(--oh-portal-card-bg)',
                  borderColor: 'var(--oh-portal-card-border)',
                  color: 'var(--text-primary)',
                }}
              >
                <Bell size={17} aria-hidden="true" />
                {unreadNotificationCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full flex items-center justify-center text-[10px] font-bold text-white border-2 border-[var(--oh-portal-topbar-bg)]" style={{ backgroundColor: 'var(--status-danger)' }}>
                    {unreadNotificationCount > 9 ? '9+' : unreadNotificationCount}
                  </span>
                )}
              </button>

              {notificationsOpen && (
                <section
                  role="dialog"
                  aria-label="Client portal notifications"
                  className="absolute right-0 mt-2 w-[min(92vw,380px)] border rounded-2xl z-50 overflow-hidden"
                  style={{
                    backgroundColor: 'var(--oh-portal-card-bg)',
                    borderColor: 'var(--oh-portal-card-border)',
                    boxShadow: 'var(--oh-portal-card-shadow-hover)',
                  }}
                >
                  <div className="px-4 py-3 border-b flex items-center justify-between gap-3" style={{ borderColor: 'var(--oh-portal-card-border)' }}>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[var(--text-primary)]">Notifications</div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {unreadNotificationCount > 0 ? `${unreadNotificationCount} unread` : 'You are all caught up'}
                      </div>
                    </div>
                    {canManageNotifications && unreadNotificationCount > 0 && onMarkAllNotificationsRead && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await onMarkAllNotificationsRead();
                          } catch {
                            // Preserve the inbox if persistence fails; the parent refreshes on next focus.
                          }
                        }}
                        className="shrink-0 inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--accent)] hover:underline cursor-pointer"
                      >
                        <CheckCheck size={13} aria-hidden="true" />
                        Mark all read
                      </button>
                    )}
                  </div>

                  <div className="max-h-[min(65vh,420px)] overflow-y-auto">
                    {notifications.length === 0 ? (
                      <div className="px-5 py-9 text-center">
                        <Bell size={20} className="mx-auto mb-2 text-[var(--text-muted)]" aria-hidden="true" />
                        <p className="text-xs font-medium text-[var(--text-primary)]">No notifications yet</p>
                        <p className="text-[11px] text-[var(--text-muted)] mt-1">Updates from your Open Hours team will appear here.</p>
                      </div>
                    ) : (
                      notifications.slice(0, 50).map((notification) => (
                        <div
                          key={notification.id}
                          className="px-4 py-3 border-b last:border-b-0 flex items-start gap-2.5"
                          style={{
                            borderColor: 'var(--oh-portal-card-border)',
                            backgroundColor: notification.read ? 'transparent' : 'var(--oh-portal-card-subtle-bg)',
                          }}
                        >
                          <span
                            className="mt-1.5 w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: notification.read ? 'transparent' : 'var(--accent)' }}
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-[var(--text-primary)] leading-snug">{notification.title}</div>
                            <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed mt-1 break-words">{notification.message}</p>
                            <time className="block text-[10px] text-[var(--text-muted)] mt-1.5">{notification.createdAt}</time>
                          </div>
                          {canManageNotifications && !notification.read && onMarkNotificationRead && (
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await onMarkNotificationRead(notification.id);
                                } catch {
                                  // Keep current state until the next successful refresh.
                                }
                              }}
                              className="shrink-0 text-[10px] font-semibold text-[var(--accent)] hover:underline cursor-pointer"
                            >
                              Mark read
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                  {!canManageNotifications && isPreview && (
                    <div className="px-4 py-2 border-t text-[10px] text-[var(--text-muted)]" style={{ borderColor: 'var(--oh-portal-card-border)' }}>
                      Preview mode — notification actions are disabled.
                    </div>
                  )}
                </section>
              )}
            </div>

            <div className="relative shrink-0" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                aria-label="Account menu"
                className="min-h-[40px] pl-1.5 pr-2.5 py-1 rounded-full border flex items-center gap-2 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                style={{
                  backgroundColor: 'var(--oh-portal-card-bg)',
                  borderColor: 'var(--oh-portal-card-border)',
                }}
              >
                <span
                  className="w-7 h-7 rounded-full flex items-center justify-center font-semibold tracking-tight shrink-0"
                  style={{
                    backgroundColor: 'var(--oh-portal-avatar-bg)',
                    color: 'var(--oh-portal-avatar-text)',
                    fontSize: 'var(--oh-type-caption)',
                  }}
                >
                  {initials}
                </span>
                <span
                  className="hidden sm:inline md:hidden font-medium text-[var(--text-primary)] max-w-[120px] truncate"
                  style={{ fontSize: 'var(--oh-type-caption)' }}
                >
                  {businessName}
                </span>
                <ChevronDown
                  size={14}
                  aria-hidden="true"
                  className={`text-[var(--text-muted)] transition-transform duration-150 ${
                    menuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  aria-label="Portal account actions"
                  className="absolute right-0 mt-2 w-56 border py-1.5 z-50 text-left"
                  style={{
                    backgroundColor: 'var(--oh-portal-card-bg)',
                    borderColor: 'var(--oh-portal-card-border)',
                    borderRadius: 'var(--oh-portal-card-radius-inner)',
                    boxShadow: 'var(--oh-portal-card-shadow-hover)',
                  }}
                >
                  <div
                    className="px-3.5 py-2.5 border-b"
                    style={{ borderColor: 'var(--oh-portal-card-border)' }}
                  >
                    <div
                      className="font-semibold text-[var(--text-primary)] truncate"
                      style={{ fontSize: 'var(--oh-type-body)' }}
                    >
                      {displayName}
                    </div>
                    <div
                      className="text-[var(--text-muted)] truncate"
                      style={{ fontSize: 'var(--oh-type-caption)' }}
                    >
                      {businessName}
                    </div>
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onReplayWelcome();
                    }}
                    className="w-full px-3.5 py-2.5 text-left font-medium text-[var(--text-primary)] hover:bg-[var(--oh-portal-card-subtle-bg)] flex items-center gap-2.5 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[var(--accent)]"
                    style={{ fontSize: 'var(--oh-type-body)' }}
                  >
                    <RotateCcw size={15} className="text-[var(--accent)]" aria-hidden="true" />
                    <span>Replay welcome</span>
                  </button>

                  {visibleTabs.files_support && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onSelectTab('files_support');
                      }}
                      className="w-full px-3.5 py-2.5 text-left font-medium text-[var(--text-primary)] hover:bg-[var(--oh-portal-card-subtle-bg)] flex items-center gap-2.5 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[var(--accent)]"
                      style={{ fontSize: 'var(--oh-type-body)' }}
                    >
                      <LifeBuoy size={15} className="text-[var(--text-secondary)]" aria-hidden="true" />
                      <span>Files &amp; Support</span>
                    </button>
                  )}

                  {(isSupabaseAuth || isPreview) && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        if (isSupabaseAuth) {
                          onSignOut();
                        } else {
                          onExitPreview();
                        }
                      }}
                      className="w-full px-3.5 py-2.5 text-left font-medium text-[var(--status-danger)] hover:bg-[var(--status-danger-bg)] flex items-center gap-2.5 cursor-pointer transition-colors border-t mt-1 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[var(--accent)]"
                      style={{
                        borderColor: 'var(--oh-portal-card-border)',
                        fontSize: 'var(--oh-type-body)',
                      }}
                    >
                      <LogOut size={15} aria-hidden="true" />
                      <span>{isSupabaseAuth ? 'Sign out' : 'Exit preview'}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Responsive Shell: Left Rail (Desktop lg+) + Content */}
      <div className="flex-1 w-full max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-24 lg:pb-12 flex items-start gap-8">
        {/* Desktop Left Rail */}
        <aside
          aria-label="Client portal navigation"
          className="hidden lg:flex flex-col w-[224px] shrink-0 sticky top-[88px] self-start gap-4"
        >
          <nav
            aria-label="Primary tabs"
            className="p-2 border backdrop-blur-sm space-y-1"
            style={{
              backgroundColor: 'var(--oh-portal-rail-bg)',
              borderColor: 'var(--oh-portal-rail-border)',
              borderRadius: 'var(--oh-portal-card-radius)',
              boxShadow: 'var(--oh-portal-card-shadow)',
            }}
          >
            {navItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative w-full min-h-[42px] px-3.5 py-2 rounded-xl flex items-center justify-between gap-2.5 text-left font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${
                    isActive
                      ? 'text-[var(--oh-portal-rail-active-text)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                  style={{ fontSize: 'var(--oh-type-body)' }}
                >
                  {isActive && (
                    <motion.span
                      layoutId="oh-portal-rail-active"
                      transition={
                        prefersReduced
                          ? { duration: 0 }
                          : { type: 'spring', stiffness: 420, damping: 34 }
                      }
                      className="absolute inset-0 rounded-xl"
                      style={{
                        backgroundColor: 'var(--oh-portal-rail-active-bg)',
                      }}
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10 flex items-center gap-2.5 min-w-0">
                    <TabIcon id={item.id} size={17} />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.id === 'actions' && attentionCount > 0 && (
                    <span
                      className="relative z-10 min-w-[20px] h-5 px-1.5 rounded-full bg-[var(--accent)] text-white font-semibold inline-flex items-center justify-center tabular-nums"
                      style={{ fontSize: 'var(--oh-type-caption)' }}
                    >
                      {attentionCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {visibleTabs.files_support && (
            <button
              type="button"
              onClick={() => onSelectTab('files_support')}
              className="w-full px-4 py-3 border flex items-center gap-2.5 text-left text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
              style={{
                backgroundColor: 'var(--oh-portal-rail-bg)',
                borderColor: 'var(--oh-portal-rail-border)',
                borderRadius: 'var(--oh-portal-card-radius-inner)',
                fontSize: 'var(--oh-type-caption)',
              }}
            >
              <HelpCircle size={15} className="text-[var(--accent)] shrink-0" aria-hidden="true" />
              <span className="font-medium">Need help or support?</span>
            </button>
          )}
        </aside>

        {/* Main Tab Content Area */}
        <main id="portal-main-content" className="flex-1 min-w-0">
          {disableTabAnimation ? (
            children
          ) : (
            <AnimatePresence mode="wait">
              <motion.div
                key={activeTab}
                initial={
                  prefersReduced
                    ? { opacity: 1 }
                    : { opacity: 0, y: PORTAL_SHELL_MOTION.tabTransitionYOffsetPx }
                }
                animate={{ opacity: 1, y: 0 }}
                exit={
                  prefersReduced
                    ? { opacity: 1 }
                    : { opacity: 0, y: -PORTAL_SHELL_MOTION.tabTransitionYOffsetPx / 2 }
                }
                transition={
                  prefersReduced
                    ? { duration: 0 }
                    : {
                        duration: PORTAL_SHELL_MOTION.tabTransitionDurationSec,
                        ease: [0.16, 1, 0.3, 1],
                      }
                }
              >
                {children}
              </motion.div>
            </AnimatePresence>
          )}
        </main>
      </div>

      {/* Powered by Open Hours Footer */}
      {theme.poweredByOpenHours && (
        <footer
          className="mt-auto border-t py-5 px-6 pb-24 lg:pb-6 text-center"
          style={{ borderColor: 'var(--oh-portal-card-border)' }}
        >
          <div
            className="inline-flex items-center gap-2 px-3 py-1 rounded-full border font-medium text-[var(--text-secondary)]"
            style={{
              backgroundColor: 'var(--oh-portal-card-bg)',
              borderColor: 'var(--oh-portal-card-border)',
              fontSize: 'var(--oh-type-caption)',
            }}
          >
            <LogoMark size={13} />
            <span>Powered by {theme.brandName}</span>
          </div>
        </footer>
      )}

      {/* Mobile Floating Bottom Bar (<lg) */}
      <nav
        aria-label="Client portal mobile navigation"
        className="lg:hidden fixed bottom-2.5 inset-x-3 z-40 border backdrop-blur-md px-1.5 pt-1.5"
        style={{
          backgroundColor: 'var(--oh-portal-dock-bg)',
          borderColor: 'var(--oh-portal-card-border)',
          boxShadow: 'var(--oh-portal-dock-shadow)',
          borderRadius: '20px',
          paddingBottom: 'max(6px, env(safe-area-inset-bottom))',
        }}
      >
        <div
          className="grid gap-1"
          style={{
            gridTemplateColumns: `repeat(${Math.max(1, navItems.length)}, minmax(0, 1fr))`,
          }}
        >
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative min-h-[44px] py-1.5 px-1 rounded-[14px] flex flex-col items-center justify-center gap-0.5 font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${
                  isActive
                    ? 'text-[var(--oh-portal-rail-active-text)]'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                {isActive && (
                  <motion.span
                    layoutId="oh-portal-dock-active"
                    transition={
                      prefersReduced
                        ? { duration: 0 }
                        : { type: 'spring', stiffness: 420, damping: 34 }
                    }
                    className="absolute inset-0 rounded-[14px]"
                    style={{ backgroundColor: 'var(--oh-portal-rail-active-bg)' }}
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10 flex items-center justify-center">
                  <TabIcon id={item.id} size={17} />
                  {item.id === 'actions' && attentionCount > 0 && (
                    <span className="ml-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[var(--accent)] text-white text-[10px] font-semibold inline-flex items-center justify-center tabular-nums">
                      {attentionCount}
                    </span>
                  )}
                </span>
                <span className="relative z-10 text-[10.5px] leading-tight truncate max-w-full">
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
};
