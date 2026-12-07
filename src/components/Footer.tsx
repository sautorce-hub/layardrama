import React, { useEffect, useState } from 'react';
import {
  X,
  Send,
  CheckCircle2,
  Mail,
  MessageCircle,
  Eye,
  Users,
  ChevronRight,
} from 'lucide-react';
import { LayarDramaLogo } from './LayarDramaLogo';
import { LanguageSwitcher } from './LanguageSwitcher';
import { PWAInstallButton } from './PWAInstallBanner';
import { useDramaContext } from '../context/DramaContext';
import { getTelegramMiniAppLink, isTelegramMiniAppContext } from '../config/auth';
import {
  DEFAULT_SITE_ORIGIN,
  getLanguageIntlLocale,
  getLocalizedSubMenuLabel,
} from '../i18n/helpers';
import {
  KEYWORD_SUBMENU_PAGES,
  PRIMARY_SUBMENU_SLUG_SET,
} from '../utils/programmaticSeo';
import type { LegalModalTopic } from '../types/drama';

const POPULAR_SUBMENUS = KEYWORD_SUBMENU_PAGES.filter((item) =>
  PRIMARY_SUBMENU_SLUG_SET.has(item.slug)
);

interface VisitorStats {
  online?: number;
  daily?: number;
  total?: number;
  onlineNow: number;
  todayVisitors: number;
  totalVisitors: number;
  totalViews: number;
}

function toSafeStatNumber(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.floor(num);
}

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function getSessionId(): string {
  try {
    let sid = sessionStorage.getItem('ld_session_id');
    if (!sid) {
      sid = createId('s');
    }
    sessionStorage.setItem('ld_session_id', sid);
    return sid;
  } catch {
    return createId('s');
  }
}

function getVisitorId(): string {
  try {
    let vid = localStorage.getItem('ld_visitor_id');
    if (!vid) {
      vid = createId('v');
    }
    localStorage.setItem('ld_visitor_id', vid);
    return vid;
  } catch {
    return getSessionId();
  }
}

const COLLECTION_PATHS = [
  { path: '/genre/ceo-romance', key: 'ceoRomance' as const },
  { path: '/genre/billionaire-revenge', key: 'billionaireRevenge' as const },
  { path: '/genre/hidden-identity-ceo', key: 'hiddenIdentity' as const },
  { path: '/genre/flash-marriage-romance', key: 'flashMarriage' as const },
  { path: '/genre/completed-ceo-romance', key: 'completedSeries' as const },
  { path: '/genre/rebirth-revenge', key: 'rebirthVengeance' as const },
  { path: '/genre/royal-palace-drama', key: 'royalPalace' as const },
  { path: '/genre/best-vertical-short-dramas', key: 'topShortDramas' as const },
];

const VISITOR_STATS_SNAPSHOT_KEY = 'ld_visitor_stats_snapshot_v1';

function readCachedVisitorStats(): VisitorStats {
  try {
    const raw = sessionStorage.getItem(VISITOR_STATS_SNAPSHOT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<VisitorStats>;
      if (parsed && typeof parsed === 'object') {
        return {
          onlineNow: toSafeStatNumber(parsed.onlineNow),
          todayVisitors: toSafeStatNumber(parsed.todayVisitors),
          totalVisitors: toSafeStatNumber(parsed.totalVisitors),
          totalViews: toSafeStatNumber(parsed.totalViews),
        };
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return {
    onlineNow: 0,
    todayVisitors: 0,
    totalVisitors: 0,
    totalViews: 0,
  };
}

function writeCachedVisitorStats(next: VisitorStats): void {
  try {
    sessionStorage.setItem(VISITOR_STATS_SNAPSHOT_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors
  }
}

export const Footer: React.FC = () => {
  const { t, language, pushToast, setHelpModalOpen } = useDramaContext();
  const [activeModal, setActiveModal] = useState<LegalModalTopic | null>(null);
  const [stats, setStats] = useState<VisitorStats>(() => readCachedVisitorStats());

  // Contact form state
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactMsg, setContactMsg] = useState('');
  const [contactSent, setContactSent] = useState(false);

  // Sync realistic visitor & viewer stats directly with backend (starting from 0)
  useEffect(() => {
    const sid = getSessionId();
    const vid = getVisitorId();
    let mounted = true;
    let lastPingAt = 0;

    const sendHeartbeat = async (force = false) => {
      const now = Date.now();
      if (!force && now - lastPingAt < 15_000) return;
      lastPingAt = now;
      try {
        const res = await fetch('/api/visitors/heartbeat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sid, visitorId: vid }),
        });
        if (res.ok && mounted) {
          const data = (await res.json()) as Partial<VisitorStats>;
          const nextStats: VisitorStats = {
            onlineNow: toSafeStatNumber(data.onlineNow ?? data.online),
            todayVisitors: toSafeStatNumber(data.todayVisitors ?? data.daily),
            totalVisitors: toSafeStatNumber(data.totalVisitors ?? data.total),
            totalViews: toSafeStatNumber(data.totalViews),
          };
          setStats(nextStats);
          writeCachedVisitorStats(nextStats);
        }
      } catch {
        // Keep current DB-backed counts if temporarily offline
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void sendHeartbeat(false);
      }
    };

    const handlePageHide = () => {
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
          const blob = new Blob([JSON.stringify({ sessionId: sid })], {
            type: 'text/plain',
          });
          navigator.sendBeacon('/api/visitors/leave', blob);
        }
      } catch {
        // Ignore beacon errors during unload
      }
    };

    const handleViewRecorded = (evt: Event) => {
      const detail = (evt as CustomEvent<{ siteTotalViews?: number }>).detail;
      if (detail && typeof detail.siteTotalViews === 'number' && mounted) {
        const safeViews = toSafeStatNumber(detail.siteTotalViews);
        setStats((prev) => {
          const nextStats: VisitorStats = {
            ...prev,
            totalViews: Math.max(prev.totalViews, safeViews),
          };
          writeCachedVisitorStats(nextStats);
          return nextStats;
        });
      }
    };

    void sendHeartbeat(true);
    const interval = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        void sendHeartbeat(true);
      }
    }, 30_000);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('kd:view-recorded', handleViewRecorded);
    return () => {
      mounted = false;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('kd:view-recorded', handleViewRecorded);
    };
  }, []);

  useEffect(() => {
    if (!activeModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveModal(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeModal]);

  const legalLinks: { topic: LegalModalTopic; label: string }[] = [
    { topic: 'about', label: t.footer.about },
    { topic: 'privacy', label: t.footer.privacy },
    { topic: 'terms', label: t.footer.terms },
    { topic: 'dmca', label: t.footer.dmca },
    { topic: 'contact', label: t.footer.contact },
  ];

  const handleSendContact = (e: React.FormEvent) => {
    e.preventDefault();
    if (!contactName.trim() || !contactMsg.trim()) return;
    setContactSent(true);
    pushToast(t.contactForm.sentSuccess, 'purple');
    setContactName('');
    setContactEmail('');
    setContactMsg('');
  };

  return (
    <>
      <footer className="border-t border-violet-500/15 bg-[#080412] pt-12 sm:pt-14 pb-[calc(6.75rem+env(safe-area-inset-bottom))] md:pb-12">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-8">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-8 lg:gap-8">
            {/* Brand + Editorial Statement + Language Selector */}
            <div className="sm:col-span-2 lg:col-span-3 space-y-3.5">
              <LayarDramaLogo />
              <p className="ld-description text-[13px] sm:text-sm text-[#C4C2D2] max-w-xs">
                {t.footer.tagline}
              </p>
              <div className="pt-1 flex flex-wrap items-center gap-2">
                <LanguageSwitcher variant="footer" />
                <PWAInstallButton variant="footer" />
              </div>
            </div>

            {/* Curated Collections */}
            <nav
              aria-label={t.footer.collectionsTitle}
              className="lg:col-span-3 space-y-3"
            >
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#D4D4D8]">
                {t.footer.collectionsTitle}
              </h3>
              <ul className="grid grid-cols-2 gap-x-4 gap-y-0.5">
                {COLLECTION_PATHS.map((link) => (
                  <li key={link.path}>
                    <a
                      href={`${DEFAULT_SITE_ORIGIN}${link.path}`}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                        e.preventDefault();
                        window.dispatchEvent(
                          new CustomEvent('kd:navigate-path', {
                            detail: { path: link.path },
                          })
                        );
                      }}
                      className="ld-submenu-link inline-flex items-center min-h-[36px] text-[13px] text-[#B8B6C7] hover:text-white transition-colors"
                    >
                      {t.footerCollections[link.key]}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>

            {/* Legal & Information */}
            <nav
              aria-label={t.footer.linksTitle}
              className="lg:col-span-2 space-y-3"
            >
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#D4D4D8]">
                {t.footer.linksTitle}
              </h3>
              <ul className="grid grid-cols-2 lg:grid-cols-1 gap-x-4 gap-y-0.5">
                {legalLinks.map((item) => (
                  <li key={item.topic}>
                    <button
                      type="button"
                      onClick={() => {
                        setContactSent(false);
                        setActiveModal(item.topic);
                      }}
                      className="ld-submenu-link inline-flex items-center min-h-[36px] text-[13px] text-[#B8B6C7] hover:text-white transition-colors text-left"
                    >
                      {item.label}
                    </button>
                  </li>
                ))}
                <li>
                  <a
                    href={`${DEFAULT_SITE_ORIGIN}/providers`}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                      e.preventDefault();
                      window.dispatchEvent(
                        new CustomEvent('kd:navigate-path', {
                          detail: { path: '/providers' },
                        })
                      );
                    }}
                    className="ld-submenu-link inline-flex items-center min-h-[36px] text-[13px] text-[#B8B6C7] hover:text-white transition-colors"
                  >
                    {t.nav.providers}
                  </a>
                </li>
                <li>
                  <a
                    href={`${DEFAULT_SITE_ORIGIN}/movies`}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                      e.preventDefault();
                      window.dispatchEvent(
                        new CustomEvent('kd:navigate-path', {
                          detail: { path: '/movies' },
                        })
                      );
                    }}
                    className="ld-submenu-link inline-flex items-center min-h-[36px] text-[13px] text-[#B8B6C7] hover:text-white transition-colors"
                  >
                    {t.nav.movies}
                  </a>
                </li>
                <li>
                  <a
                    href={`${DEFAULT_SITE_ORIGIN}/explore`}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                      e.preventDefault();
                      window.dispatchEvent(
                        new CustomEvent('kd:navigate-path', {
                          detail: { path: '/explore' },
                        })
                      );
                    }}
                    className="ld-submenu-link inline-flex items-center min-h-[36px] text-[13px] text-[#B8B6C7] hover:text-white transition-colors"
                  >
                    {t.nav.explore}
                  </a>
                </li>
                <li>
                  <a
                    href={`${DEFAULT_SITE_ORIGIN}/trending`}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                      e.preventDefault();
                      window.dispatchEvent(
                        new CustomEvent('kd:navigate-path', {
                          detail: { path: '/trending' },
                        })
                      );
                    }}
                    className="ld-submenu-link inline-flex items-center min-h-[36px] text-[13px] text-[#B8B6C7] hover:text-white transition-colors"
                  >
                    {t.nav.trending}
                  </a>
                </li>
                {isTelegramMiniAppContext() && (
                  <li>
                    <a
                      href={`${DEFAULT_SITE_ORIGIN}/tg`}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                        e.preventDefault();
                        window.dispatchEvent(
                          new CustomEvent('kd:navigate-path', {
                            detail: { path: '/tg' },
                          })
                        );
                      }}
                      className="ld-submenu-link inline-flex items-center min-h-[36px] text-[13px] font-semibold text-violet-300 hover:text-violet-200 transition-colors"
                    >
                      {t.nav.tgMiniApp}
                    </a>
                  </li>
                )}
                <li>
                  <button
                    type="button"
                    onClick={() => setHelpModalOpen(true)}
                    className="ld-submenu-link inline-flex items-center min-h-[36px] text-[13px] text-[#B8B6C7] hover:text-white transition-colors text-left"
                  >
                    {t.footer.helpCenter}
                  </button>
                </li>
              </ul>
            </nav>

            {/* Audience Reach Widget */}
            <div className="sm:col-span-2 lg:col-span-4 space-y-3">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#D4D4D8]">
                {t.footer.communityTitle}
              </h3>
              <div className="rounded-2xl bg-[#120B24] border border-violet-500/20 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                    <span className="text-xs font-medium text-[#E4E4E7]">
                      {t.footer.onlineNow}
                    </span>
                  </div>
                  <span className="text-sm font-bold text-emerald-400 tabular-nums">
                    {stats.onlineNow.toLocaleString(getLanguageIntlLocale(language))}
                  </span>
                </div>

                <div className="grid grid-cols-1 min-[440px]:grid-cols-3 gap-2 pt-3 border-t border-violet-500/15">
                  <div className="rounded-xl bg-[#1A1033]/75 border border-violet-500/15 px-2.5 py-2 flex items-center justify-between gap-2 min-[440px]:block min-w-0">
                    <div className="flex items-start gap-1.5 text-[11px] leading-snug text-[#A1A1AA] min-w-0">
                      <Users className="w-3.5 h-3.5 text-violet-400 shrink-0 mt-0.5" />
                      <span className="break-words">{t.footer.todayVisitors}</span>
                    </div>
                    <p className="text-sm font-semibold text-white min-[440px]:mt-1 tabular-nums shrink-0">
                      {stats.todayVisitors.toLocaleString(getLanguageIntlLocale(language))}
                    </p>
                  </div>

                  <div className="rounded-xl bg-[#1A1033]/75 border border-violet-500/15 px-2.5 py-2 flex items-center justify-between gap-2 min-[440px]:block min-w-0">
                    <div className="flex items-start gap-1.5 text-[11px] leading-snug text-[#A1A1AA] min-w-0">
                      <Users className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      <span className="break-words">{t.footer.totalVisitors}</span>
                    </div>
                    <p className="text-sm font-semibold text-white min-[440px]:mt-1 tabular-nums shrink-0">
                      {stats.totalVisitors.toLocaleString(getLanguageIntlLocale(language))}
                    </p>
                  </div>

                  <div className="rounded-xl bg-[#1A1033]/75 border border-violet-500/15 px-2.5 py-2 flex items-center justify-between gap-2 min-[440px]:block min-w-0">
                    <div className="flex items-start gap-1.5 text-[11px] leading-snug text-[#A1A1AA] min-w-0">
                      <Eye className="w-3.5 h-3.5 text-fuchsia-400 shrink-0 mt-0.5" />
                      <span className="break-words">{t.footer.totalViews}</span>
                    </div>
                    <p className="text-sm font-semibold text-white min-[440px]:mt-1 tabular-nums shrink-0">
                      {stats.totalViews.toLocaleString(getLanguageIntlLocale(language))}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Keyword Sub-Menu Categories */}
          <nav
            aria-label={t.subMenu.popularTitle}
            className="mt-8 pt-6 border-t border-white/[0.06] space-y-3"
          >
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#D4D4D8]">
              {t.subMenu.popularTitle}
            </h3>
            <div className="grid grid-cols-1 min-[440px]:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {POPULAR_SUBMENUS.map((item) => {
                const targetPath = `/sub-menu/${item.slug}`;
                return (
                  <a
                    key={item.slug}
                    href={`${DEFAULT_SITE_ORIGIN}${targetPath}`}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                      e.preventDefault();
                      window.dispatchEvent(
                        new CustomEvent('kd:navigate-path', {
                          detail: { path: targetPath },
                        })
                      );
                    }}
                    className="group ld-submenu-link min-h-[42px] px-3.5 py-2.5 rounded-xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/10 hover:border-violet-400/40 text-[13px] text-[#D4D4E0] hover:text-white flex items-center justify-between gap-2 transition-colors"
                  >
                    <span className="truncate">
                      {getLocalizedSubMenuLabel(item.slug, t, item.label)}
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-[#8E8B9E] group-hover:text-violet-300 group-hover:translate-x-0.5 shrink-0 transition-all" />
                  </a>
                );
              })}
            </div>
          </nav>

          <div className="mt-8 pt-6 border-t border-white/[0.06] text-center">
            <p className="ld-description text-xs text-[#A1A1B5] tracking-wide">
              {t.footer.rights}
            </p>
          </div>
        </div>
      </footer>

      {/* Legal & Contact Modal Drawer */}
      {activeModal && (
        <div
          onClick={() => setActiveModal(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl bg-[#120B24] border border-violet-500/30 shadow-2xl overflow-hidden max-h-[88vh] flex flex-col"
          >
            <div className="px-6 py-4 border-b border-violet-500/20 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-white">
                  {t.legal[activeModal].title}
                </h2>
                <p className="text-[13px] text-violet-300 leading-snug">
                  {t.legal[activeModal].subtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                aria-label="Close modal"
                className="p-2 rounded-full bg-white/5 hover:bg-white/15 text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4">
              {t.legal[activeModal].paragraphs.map((p, idx) => (
                <p
                  key={idx}
                  className="ld-description text-sm text-[#E4E4E7]"
                >
                  {p}
                </p>
              ))}

              {activeModal === 'contact' && (
                <div className="pt-2 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <a
                      href="mailto:support@layar-drama.xyz"
                      className="flex items-center gap-2.5 p-3 rounded-xl bg-[#1A1033] border border-violet-500/20 hover:border-violet-400/60 text-white"
                    >
                      <Mail className="w-4 h-4 text-violet-400" />
                      <div>
                        <p className="text-[10px] text-[#A1A1AA]">
                          {t.contactForm.emailLabel}
                        </p>
                        <p className="font-semibold">support@layar-drama.xyz</p>
                      </div>
                    </a>
                    <a
                      href={getTelegramMiniAppLink()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2.5 p-3 rounded-xl bg-[#1A1033] border border-violet-500/20 hover:border-fuchsia-400/60 text-white"
                    >
                      <MessageCircle className="w-4 h-4 text-fuchsia-400" />
                      <div>
                        <p className="text-[10px] text-[#A1A1AA]">
                          {t.contactForm.telegramLabel}
                        </p>
                        <p className="font-semibold">@LayarDramaBot</p>
                      </div>
                    </a>
                  </div>

                  {contactSent ? (
                    <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center gap-3 text-xs text-emerald-300">
                      <CheckCircle2 className="w-5 h-5 shrink-0" />
                      <span>{t.contactForm.sentSuccess}</span>
                    </div>
                  ) : (
                    <form onSubmit={handleSendContact} className="space-y-3">
                      <input
                        type="text"
                        required
                        value={contactName}
                        onChange={(e) => setContactName(e.target.value)}
                        placeholder={t.contactForm.namePlaceholder}
                        className="w-full px-3.5 py-2.5 rounded-xl bg-[#080412] border border-violet-500/25 focus:border-violet-400 text-xs text-white focus:outline-none"
                      />
                      <input
                        type="email"
                        required
                        value={contactEmail}
                        onChange={(e) => setContactEmail(e.target.value)}
                        placeholder={t.contactForm.emailPlaceholder}
                        className="w-full px-3.5 py-2.5 rounded-xl bg-[#080412] border border-violet-500/25 focus:border-violet-400 text-xs text-white focus:outline-none"
                      />
                      <textarea
                        rows={3}
                        required
                        value={contactMsg}
                        onChange={(e) => setContactMsg(e.target.value)}
                        placeholder={t.contactForm.messagePlaceholder}
                        className="w-full px-3.5 py-2.5 rounded-xl bg-[#080412] border border-violet-500/25 focus:border-violet-400 text-xs text-white focus:outline-none resize-none"
                      />
                      <button
                        type="submit"
                        className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-full bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:brightness-110 text-white text-xs font-semibold transition-all"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{t.contactForm.send}</span>
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
