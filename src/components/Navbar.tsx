import React, { useState, useRef, useEffect } from 'react';
import {
  Search,
  X,
  Check,
  Menu,
  Palette,
  User,
  Flame,
  Home,
  Compass,
  Clock,
  Crown,
  Sparkles,
  Mic,
  Bookmark,
  LayoutDashboard,
  Layers,
  Clapperboard,
  ChevronDown,
  Tag,
  Gift,
} from 'lucide-react';
import { LayarDramaLogo } from './LayarDramaLogo';
import { PWAInstallButton } from './PWAInstallBanner';
import { LanguageSwitcher } from './LanguageSwitcher';
import { FreePassBadge } from './FreePassBadge';
import { useDramaContext } from '../context/DramaContext';
import { isTelegramMiniAppContext } from '../config/auth';
import { DEFAULT_SITE_ORIGIN, getLocalizedSubMenuLabel } from '../i18n/helpers';
import {
  KEYWORD_SUBMENU_PAGES,
  PRIMARY_SUBMENU_SLUG_SET,
} from '../utils/programmaticSeo';

const primarySubMenuPages = KEYWORD_SUBMENU_PAGES.filter((item) =>
  PRIMARY_SUBMENU_SLUG_SET.has(item.slug)
);
import type {
  AccentThemeId,
  LanguageCode,
  LanguagePreference,
  NavTab,
  ProviderId,
} from '../types/drama';

interface NavbarProps {
  activeTab: NavTab;
  activeSeoPath?: string;
  onSelectTab: (tab: NavTab) => void;
  languageLoading: boolean;
  onChangeLanguage: (lang: LanguageCode, pref?: LanguagePreference) => void;
  onOpenSearchModal: () => void;
}

interface DesktopSidebarProps {
  activeTab: NavTab;
  selectedProvider: ProviderId;
  hasActiveSubRoute: boolean;
  activeSeoPath?: string;
  onSelectTab: (tab: NavTab) => void;
  onOpenProviderHub: () => void;
}

const ACCENT_PRESETS: { id: AccentThemeId; name: string; color: string }[] = [
  { id: 'violet', name: 'Neon Violet', color: '#8B5CF6' },
  { id: 'fuchsia', name: 'Royal Fuchsia', color: '#D946EF' },
  { id: 'indigo', name: 'Deep Indigo', color: '#6366F1' },
  { id: 'emerald', name: 'Emerald Jade', color: '#10B981' },
];

function getNavTabPath(tab: NavTab): string {
  switch (tab) {
    case 'movies':
      return '/movies';
    case 'providers':
      return '/providers';
    case 'explore':
    case 'anime':
    case 'dubbing':
      return '/explore';
    case 'ranking':
      return '/trending';
    case 'terbaru':
      return '/latest';
    case 'vip':
      return '/vip';
    case 'mylist':
    case 'dashboard':
      return '/account';
    case 'tg':
      return '/tg';
    default:
      return '/';
  }
}

function isPlainLeftClick(e: React.MouseEvent): boolean {
  return !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0;
}

export const DesktopSidebar: React.FC<DesktopSidebarProps> = ({
  activeTab,
  selectedProvider,
  hasActiveSubRoute,
  activeSeoPath = '',
  onSelectTab,
  onOpenProviderHub,
}) => {
  const { t, myListItems } = useDramaContext();
  const [subMenuExpanded, setSubMenuExpanded] = useState(true);
  const inTelegramApp = isTelegramMiniAppContext();

  const primaryItems: Array<{
    id: NavTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    { id: 'home', label: t.nav.home, icon: <Home className="w-4 h-4 shrink-0" /> },
    {
      id: 'explore',
      label: t.nav.explore,
      icon: <Compass className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'ranking',
      label: t.nav.trending,
      icon: <Flame className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'terbaru',
      label: t.nav.latest,
      icon: <Clock className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'vip',
      label: t.nav.vip,
      icon: <Crown className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'anime',
      label: t.nav.anime,
      icon: <Sparkles className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'dubbing',
      label: t.nav.dubbed,
      icon: <Mic className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'mylist',
      label: t.nav.watchlist,
      icon: <Bookmark className="w-4 h-4 shrink-0" />,
      badge: myListItems.length > 0 ? myListItems.length : undefined,
    },
    ...(inTelegramApp
      ? [
          {
            id: 'tg' as NavTab,
            label: t.nav.tgMiniApp,
            icon: <Gift className="w-4 h-4 shrink-0 text-fuchsia-400" />,
          },
        ]
      : []),
    {
      id: 'dashboard',
      label: t.nav.dashboard,
      icon: <LayoutDashboard className="w-4 h-4 shrink-0" />,
    },
  ];

  const isMoviesActive = !hasActiveSubRoute && activeTab === 'movies';

  return (
    <aside
      aria-label="Desktop Sidebar Navigation"
      className="hidden md:flex fixed left-0 top-14 sm:top-16 bottom-0 z-30 w-[72px] lg:w-[216px] flex-col justify-between bg-[var(--cd-bg)]/95 backdrop-blur-xl border-r border-white/10 p-2.5 lg:p-3.5"
    >
      <div className="flex-1 overflow-y-auto scrollbar-none space-y-1">
        {primaryItems.map((item) => {
          const isActive = !hasActiveSubRoute && activeTab === item.id;
          const itemPath = getNavTabPath(item.id);
          return (
            <a
              key={item.id}
              href={`${DEFAULT_SITE_ORIGIN}${itemPath}`}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                onSelectTab(item.id);
              }}
              title={item.label}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full min-h-[42px] px-2.5 lg:px-3 py-2 rounded-xl flex items-center justify-center lg:justify-between gap-2.5 text-xs font-medium transition-colors ${
                isActive
                  ? 'bg-[var(--cd-accent-soft)] border border-[var(--cd-accent)]/50 cd-accent-text font-semibold'
                  : 'border border-transparent text-[#A1A1AA] hover:text-white hover:bg-white/5'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                {item.icon}
                <span className="hidden lg:inline truncate">{item.label}</span>
              </span>
              {typeof item.badge === 'number' && (
                <span className="hidden lg:inline-flex px-1.5 py-0.5 rounded-full bg-white/10 text-[10px] font-bold tabular-nums text-white shrink-0">
                  {item.badge}
                </span>
              )}
            </a>
          );
        })}

        <a
          href={`${DEFAULT_SITE_ORIGIN}/providers`}
          onClick={(e) => {
            if (!isPlainLeftClick(e)) return;
            e.preventDefault();
            onOpenProviderHub();
          }}
          title={t.nav.providers}
          aria-current={!hasActiveSubRoute && activeTab === 'providers' ? 'page' : undefined}
          className={`w-full min-h-[42px] px-2.5 lg:px-3 py-2 rounded-xl flex items-center justify-center lg:justify-between gap-2.5 text-xs font-medium transition-colors ${
            !hasActiveSubRoute &&
            (activeTab === 'providers' || selectedProvider !== 'All')
              ? 'bg-white/10 border border-white/20 text-white font-semibold'
              : 'border border-transparent text-[#A1A1AA] hover:text-white hover:bg-white/5'
          }`}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <Layers className="w-4 h-4 shrink-0 text-violet-400" />
            <span className="hidden lg:inline truncate">{t.nav.providers}</span>
          </span>
          {selectedProvider !== 'All' && (
            <span className="hidden lg:inline text-[10px] font-semibold text-violet-300 truncate max-w-[68px]">
              {selectedProvider}
            </span>
          )}
        </a>

        {/* Keyword Sub-Menu Categories (Desktop lg+ collapsible list) */}
        <div className="hidden lg:block pt-3 mt-2 border-t border-white/10">
          <button
            type="button"
            onClick={() => setSubMenuExpanded((prev) => !prev)}
            aria-expanded={subMenuExpanded}
            className="w-full px-3 py-1.5 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#A1A1AA] hover:text-white transition-colors"
          >
            <span className="inline-flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 text-violet-400" />
              <span>{t.subMenu.categoryTitle}</span>
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform ${
                subMenuExpanded ? 'rotate-180' : ''
              }`}
            />
          </button>
          {subMenuExpanded && (
            <nav aria-label={t.subMenu.categoryTitle} className="mt-1.5 space-y-1">
              {primarySubMenuPages.map((item) => {
                const targetPath = `/sub-menu/${item.slug}`;
                const isSubActive = activeSeoPath === targetPath;
                return (
                  <a
                    key={item.slug}
                    href={`${DEFAULT_SITE_ORIGIN}${targetPath}`}
                    onClick={(e) => {
                      if (!isPlainLeftClick(e)) return;
                      e.preventDefault();
                      window.dispatchEvent(
                        new CustomEvent('kd:navigate-path', {
                          detail: { path: targetPath },
                        })
                      );
                    }}
                    aria-current={isSubActive ? 'page' : undefined}
                    className={`ld-submenu-link block px-3 py-2 rounded-xl text-[12.5px] transition-colors truncate ${
                      isSubActive
                        ? 'bg-[var(--cd-accent-soft)] border border-[var(--cd-accent)]/50 cd-accent-text font-semibold'
                        : 'text-[#C4C2D2] hover:text-white hover:bg-white/5 border border-transparent'
                    }`}
                  >
                    {getLocalizedSubMenuLabel(item.slug, t, item.label)}
                  </a>
                );
              })}
            </nav>
          )}
        </div>
      </div>

      {/* Bottom Anchored Movies Route Link */}
      <div className="pt-3 mt-2 border-t border-white/10 shrink-0">
        <a
          href={`${DEFAULT_SITE_ORIGIN}/movies`}
          onClick={(e) => {
            if (!isPlainLeftClick(e)) return;
            e.preventDefault();
            onSelectTab('movies');
          }}
          title={t.nav.movies}
          aria-current={isMoviesActive ? 'page' : undefined}
          className={`w-full min-h-[46px] px-2.5 lg:px-3.5 py-2.5 rounded-xl flex items-center justify-center lg:justify-start gap-2.5 text-xs font-bold transition-all border ${
            isMoviesActive
              ? 'cd-accent-bg border-[var(--cd-accent)] text-white shadow-lg'
              : 'bg-[var(--cd-surface)] border-white/10 text-white hover:border-[var(--cd-accent)] hover:bg-[var(--cd-accent-soft)]'
          }`}
        >
          <Clapperboard
            className={`w-4 h-4 shrink-0 ${
              isMoviesActive ? 'text-white' : 'cd-accent-text'
            }`}
          />
          <span className="hidden lg:inline truncate">{t.nav.movies}</span>
        </a>
      </div>
    </aside>
  );
};

export const SubMenuStrip: React.FC<{ activeSeoPath?: string }> = ({
  activeSeoPath = '',
}) => {
  const { t } = useDramaContext();
  return (
    <nav
      aria-label={t.subMenu.popularStripAria}
      className="xl:hidden border-b border-white/[0.06] bg-[var(--cd-bg)]/95 px-3 sm:px-6 py-2"
    >
      <div className="max-w-[1440px] mx-auto flex items-center gap-2 overflow-x-auto scrollbar-none">
        {primarySubMenuPages.map((item) => {
          const targetPath = `/sub-menu/${item.slug}`;
          const isActive = activeSeoPath === targetPath;
          return (
            <a
              key={item.slug}
              href={`${DEFAULT_SITE_ORIGIN}${targetPath}`}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                window.dispatchEvent(
                  new CustomEvent('kd:navigate-path', {
                    detail: { path: targetPath },
                  })
                );
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`ld-submenu-link px-3 py-1.5 rounded-lg text-[12.5px] sm:text-[13px] whitespace-nowrap shrink-0 border transition-colors ${
                isActive
                  ? 'bg-[var(--cd-accent-soft)] border-[var(--cd-accent)]/50 cd-accent-text font-semibold'
                  : 'bg-white/[0.03] border-white/10 text-[#D4D4E0] hover:text-white hover:bg-white/[0.07] hover:border-white/25'
              }`}
            >
              {getLocalizedSubMenuLabel(item.slug, t, item.label)}
            </a>
          );
        })}
      </div>
    </nav>
  );
};

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  activeSeoPath = '',
  onSelectTab,
  languageLoading,
  onChangeLanguage,
  onOpenSearchModal,
}) => {
  const {
    language,
    t,
    user,
    authLoading,
    streak,
    openAuthModal,
    myListItems,
    accentTheme,
    setAccentTheme,
    highContrast,
    setHighContrast,
  } = useDramaContext();
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [subMenuOpen, setSubMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [avatarBroken, setAvatarBroken] = useState(false);

  const rightRef = useRef<HTMLDivElement>(null);
  const subMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setAvatarBroken(false);
  }, [user?.photoURL]);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (rightRef.current && !rightRef.current.contains(e.target as Node)) {
        setThemeMenuOpen(false);
      }
      if (subMenuRef.current && !subMenuRef.current.contains(e.target as Node)) {
        setSubMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setThemeMenuOpen(false);
        setSubMenuOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onClickOutside);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  // Keep Movies at the very bottom of the navigation drawer
  const mobileDrawerTabs: { id: NavTab; label: string; icon?: React.ReactNode }[] = [
    { id: 'home', label: t.nav.home },
    { id: 'explore', label: t.nav.explore },
    { id: 'ranking', label: t.nav.trending },
    { id: 'terbaru', label: t.nav.latest },
    { id: 'vip', label: t.nav.vip },
    { id: 'anime', label: t.nav.anime },
    { id: 'dubbing', label: t.nav.dubbed },
    {
      id: 'providers',
      label: t.nav.providers,
      icon: <Layers className="w-4 h-4 text-violet-400" />,
    },
    { id: 'mylist', label: t.nav.watchlist },
    { id: 'dashboard', label: t.nav.dashboard },
    {
      id: 'movies',
      label: t.nav.movies,
      icon: <Clapperboard className="w-4 h-4 cd-accent-text" />,
    },
  ];

  const mobileGridTabs = mobileDrawerTabs.filter(
    (tab) => tab.id !== 'movies'
  );
  const mobileMoviesTab = mobileDrawerTabs.find((tab) => tab.id === 'movies');

  return (
    <header className="sticky top-0 z-40 bg-[var(--cd-bg)]/95 backdrop-blur-xl border-b border-white/5">
      <div className="max-w-[1600px] mx-auto px-2.5 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-1.5 sm:gap-4">
        {/* Left Zone: Brand Logo (never compressed or overlapped on mobile) */}
        <div className="flex items-center gap-3 shrink-0">
          <a
            href={`${DEFAULT_SITE_ORIGIN}/`}
            onClick={(e) => {
              if (!isPlainLeftClick(e)) return;
              e.preventDefault();
              onSelectTab('home');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            className="focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--cd-accent)] rounded-lg shrink-0 inline-flex"
            aria-label="LayarDrama Home"
          >
            <LayarDramaLogo />
          </a>
        </div>

        {/* Center Zone (Desktop xl+): Direct Top Sub-Menu Links */}
        <nav
          aria-label={t.subMenu.featuredAria}
          className="hidden xl:flex items-center gap-1.5 min-w-0"
        >
          {primarySubMenuPages.slice(0, 4).map((item) => {
            const targetPath = `/sub-menu/${item.slug}`;
            const isActive = activeSeoPath === targetPath;
            return (
              <a
                key={item.slug}
                href={`${DEFAULT_SITE_ORIGIN}${targetPath}`}
                onClick={(e) => {
                  if (!isPlainLeftClick(e)) return;
                  e.preventDefault();
                  window.dispatchEvent(
                    new CustomEvent('kd:navigate-path', {
                      detail: { path: targetPath },
                    })
                  );
                }}
                aria-current={isActive ? 'page' : undefined}
                className={`ld-submenu-link px-3 py-1.5 rounded-lg text-[13px] whitespace-nowrap transition-colors ${
                  isActive
                    ? 'bg-[var(--cd-accent-soft)] border border-[var(--cd-accent)]/50 cd-accent-text font-semibold'
                    : 'text-[#D4D4E0] hover:text-white hover:bg-white/[0.06]'
                }`}
              >
                {getLocalizedSubMenuLabel(item.slug, t, item.label)}
              </a>
            );
          })}
        </nav>

        {/* Right Zone: Sub-Menu, Theme, Language, Search, Account, and Mobile Menu */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0 min-w-0">
          {/* Desktop Sub-Menu Dropdown */}
          <div ref={subMenuRef} className="relative hidden md:block">
            <button
              type="button"
              onClick={() => {
                setSubMenuOpen((prev) => !prev);
                setThemeMenuOpen(false);
              }}
              aria-expanded={subMenuOpen}
              aria-label={t.subMenu.dramaCategoryTitle}
              className="ld-submenu-link inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--cd-surface)] border border-[var(--cd-border)] hover:border-[var(--cd-accent)] text-[13px] font-semibold text-[#FAFAFA] transition-colors whitespace-nowrap"
            >
              <Tag className="w-3.5 h-3.5 text-violet-400" />
              <span>{t.subMenu.buttonLabel}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[#A1A1AA] transition-transform ${
                  subMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>
            {subMenuOpen && (
              <nav
                aria-label={t.subMenu.dramaCategoryTitle}
                className="absolute right-0 top-full mt-2 w-64 rounded-2xl bg-[#120B24]/98 backdrop-blur-xl border border-violet-500/30 shadow-2xl p-2 z-50 space-y-1"
              >
                <p className="px-3 py-1.5 text-[11px] font-bold uppercase tracking-[0.12em] text-violet-300">
                  {t.subMenu.dramaCategoryTitle}
                </p>
                <div className="space-y-0.5">
                  {primarySubMenuPages.map((item) => {
                    const targetPath = `/sub-menu/${item.slug}`;
                    const isSubActive = activeSeoPath === targetPath;
                    return (
                      <a
                        key={item.slug}
                        href={`${DEFAULT_SITE_ORIGIN}${targetPath}`}
                        onClick={(e) => {
                          if (!isPlainLeftClick(e)) return;
                          e.preventDefault();
                          setSubMenuOpen(false);
                          window.dispatchEvent(
                            new CustomEvent('kd:navigate-path', {
                              detail: { path: targetPath },
                            })
                          );
                        }}
                        aria-current={isSubActive ? 'page' : undefined}
                        className={`ld-submenu-link block px-3 py-2 rounded-xl text-[13px] transition-colors ${
                          isSubActive
                            ? 'bg-[var(--cd-accent-soft)] border border-[var(--cd-accent)]/45 cd-accent-text font-semibold'
                            : 'text-[#E4E4E7] hover:text-white hover:bg-white/10'
                        }`}
                      >
                        {getLocalizedSubMenuLabel(item.slug, t, item.label)}
                      </a>
                    );
                  })}
                </div>
              </nav>
            )}
          </div>

          <PWAInstallButton variant="header" />

          {/* Accent Theme & Contrast Customizer */}
          <div ref={rightRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setThemeMenuOpen((prev) => !prev);
                setMobileMenuOpen(false);
              }}
              aria-label={t.engagement.themeTitle}
              aria-expanded={themeMenuOpen}
              className="p-1.5 sm:p-2 rounded-lg bg-[var(--cd-surface)] border border-[var(--cd-border)] hover:border-[var(--cd-accent)] text-[#FAFAFA] transition-colors"
            >
              <Palette className="w-4 h-4 cd-accent-text" />
            </button>

            {themeMenuOpen && (
              <div className="fixed inset-x-3 top-[3.75rem] sm:inset-auto sm:absolute sm:right-0 sm:top-full sm:mt-2 sm:w-56 rounded-2xl bg-[#120B24]/95 backdrop-blur-xl border border-violet-500/30 shadow-2xl p-3 z-50 space-y-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-violet-200/80">
                  {t.engagement.themeTitle}
                </p>
                <div className="space-y-1">
                  {ACCENT_PRESETS.map((preset) => {
                    const active = accentTheme === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => setAccentTheme(preset.id)}
                        className={`w-full px-2.5 py-2 rounded-xl text-left text-xs flex items-center justify-between transition-colors ${
                          active
                            ? 'bg-violet-500/20 text-white font-semibold'
                            : 'text-[#D4D4D8] hover:bg-white/5'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2">
                          <span
                            className="w-3.5 h-3.5 rounded-full border border-white/25"
                            style={{ backgroundColor: preset.color }}
                          />
                          <span>{preset.name}</span>
                        </span>
                        {active && <Check className="w-3.5 h-3.5 text-white" />}
                      </button>
                    );
                  })}
                </div>

                <div className="pt-2 border-t border-white/10 flex items-center justify-between">
                  <span className="text-xs text-[#A1A1AA]">
                    {t.engagement.contrastLabel}
                  </span>
                  <button
                    type="button"
                    onClick={() => setHighContrast(!highContrast)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                      highContrast
                        ? 'cd-accent-bg border-[var(--cd-accent)] text-white'
                        : 'bg-[#1A1033] border-violet-500/25 text-[#D4D4D8]'
                    }`}
                  >
                    {highContrast
                      ? t.engagement.highContrast
                      : t.engagement.standardContrast}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Free Pass aktif: badge + timer countdown */}
          <FreePassBadge />

          {/* Language Switcher */}
          <div>
            <LanguageSwitcher
              variant="header"
              loading={languageLoading}
              onChangeLanguage={onChangeLanguage}
            />
          </div>

          {/* Search Modal Button */}
          <button
            type="button"
            onClick={onOpenSearchModal}
            className="inline-flex items-center justify-center gap-1.5 p-1.5 sm:p-2 md:px-3 md:py-1.5 rounded-lg bg-[var(--cd-surface)] border border-[var(--cd-border)] hover:border-[var(--cd-accent)] text-xs text-[#FAFAFA] hover:text-white transition-colors shrink-0"
            aria-label={t.nav.search}
          >
            <Search className="w-4 h-4 md:w-3.5 md:h-3.5 cd-accent-text" />
            <span className="hidden lg:inline text-[#A1A1AA]">
              {t.nav.search}
            </span>
          </button>

          {/* Quick-access Telegram Mini App Spin Gram (Telegram Mini App only) */}
          {isTelegramMiniAppContext() && (
            <a
              href={`${DEFAULT_SITE_ORIGIN}/tg`}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                onSelectTab('tg');
              }}
              aria-label={t.nav.tgMiniApp}
              title={t.nav.tgMiniApp}
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'tg'
                  ? 'bg-gradient-to-r from-violet-600 to-fuchsia-600 border-fuchsia-400 text-white shadow'
                  : 'bg-violet-500/15 border-violet-400/40 hover:border-fuchsia-400 text-violet-200'
              }`}
            >
              <Gift className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden lg:inline">{t.nav.tgMiniApp}</span>
            </a>
          )}

          {/* Daily Watch Streak Pill (Desktop lg+) */}
          {user && streak.count > 0 && (
            <button
              type="button"
              onClick={() => openAuthModal()}
              title={t.retention.streakRule}
              className="hidden lg:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-orange-500/15 border border-orange-500/35 text-[11px] font-bold text-orange-300 whitespace-nowrap shrink-0"
            >
              <Flame className="w-3.5 h-3.5 text-orange-400 fill-orange-400" />
              <span className="tabular-nums">{streak.count}</span>
            </button>
          )}

          {/* Desktop Account / Google Sign-In Button */}
          {authLoading && !user ? (
            <div
              className="hidden md:inline-flex items-center gap-2 px-3 py-1.5 min-h-[34px] rounded-full bg-[var(--cd-surface)] border border-[var(--cd-border)] shrink-0"
              aria-hidden="true"
            >
              <span className="w-5 h-5 rounded-full skeleton-espresso shrink-0" />
              <span className="w-14 h-3 rounded skeleton-espresso" />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => openAuthModal()}
              aria-label={user ? t.nav.account : t.nav.login}
              className="hidden md:inline-flex items-center gap-2 px-2.5 py-1.5 rounded-full bg-[var(--cd-surface)] border border-[var(--cd-border)] hover:border-[var(--cd-accent)] text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
            >
              {user ? (
                <>
                  {user.photoURL && !avatarBroken ? (
                    <img
                      src={user.photoURL}
                      alt={user.displayName}
                      width={20}
                      height={20}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarBroken(true)}
                      className="w-5 h-5 rounded-full object-cover shrink-0 border border-white/25"
                    />
                  ) : (
                    <span
                      className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold text-white shrink-0"
                      style={{ backgroundColor: user.avatarColor }}
                    >
                      {user.avatarInitials}
                    </span>
                  )}
                  <span className="max-w-[90px] truncate">
                    {user.displayName.split(' ')[0]}
                  </span>
                </>
              ) : (
                <>
                  <User className="w-3.5 h-3.5 cd-accent-text" />
                  <span>{t.nav.login}</span>
                </>
              )}
            </button>
          )}

          {/* Mobile Drawer Trigger */}
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen((prev) => !prev);
              setThemeMenuOpen(false);
            }}
            className="md:hidden p-1.5 sm:p-2 rounded-lg bg-[var(--cd-surface)] border border-[var(--cd-border)] text-[#FAFAFA] hover:border-[var(--cd-accent)] transition-colors shrink-0"
            aria-label="Toggle navigation menu"
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? (
              <X className="w-4 h-4" />
            ) : (
              <Menu className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {/* Responsive Mobile Menu Drawer (Theme, Contrast, Language & Clean Navigation Grid) */}
      {mobileMenuOpen && (
        <div className="md:hidden border-t border-white/10 bg-[var(--cd-bg)]/98 backdrop-blur-xl max-h-[calc(100dvh-3.5rem)] overflow-y-auto overscroll-contain px-3.5 py-3.5 space-y-3.5 shadow-2xl">
          {/* Display Theme, Contrast & Language Controls (moved from cramped mobile top bar) */}
          <div className="rounded-2xl bg-[var(--cd-surface)] border border-white/10 p-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-white">
                <Palette className="w-3.5 h-3.5 cd-accent-text" />
                <span>{t.engagement.themeTitle}</span>
              </span>
              <button
                type="button"
                onClick={() => setHighContrast(!highContrast)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                  highContrast
                    ? 'cd-accent-bg border-[var(--cd-accent)] text-white'
                    : 'bg-black/30 border-white/10 text-[#D4D4D8]'
                }`}
              >
                {highContrast
                  ? t.engagement.highContrast
                  : t.engagement.standardContrast}
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {ACCENT_PRESETS.map((preset) => {
                const active = accentTheme === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setAccentTheme(preset.id)}
                    aria-label={preset.name}
                    aria-pressed={active}
                    className={`px-2 py-2 rounded-xl text-[11px] flex flex-col items-center justify-center gap-1 border transition-colors ${
                      active
                        ? 'bg-white/10 border-white/30 text-white font-semibold'
                        : 'bg-black/25 border-white/5 text-[#A1A1AA] hover:text-white'
                    }`}
                  >
                    <span
                      className="w-4 h-4 rounded-full border border-white/30 shrink-0"
                      style={{ backgroundColor: preset.color }}
                    />
                    <span className="truncate w-full text-center">
                      {preset.name.split(' ')[0]}
                    </span>
                  </button>
                );
              })}
            </div>

            <LanguageSwitcher
              variant="drawer"
              loading={languageLoading}
              onChangeLanguage={onChangeLanguage}
            />
          </div>

          {/* Primary Navigation Grid */}
          <div className="grid grid-cols-2 gap-1.5">
            {mobileGridTabs.map((tab) => {
              const isActive = activeTab === tab.id;
              const tabPath = getNavTabPath(tab.id);
              return (
                <a
                  key={tab.id}
                  href={`${DEFAULT_SITE_ORIGIN}${tabPath}`}
                  onClick={(e) => {
                    if (!isPlainLeftClick(e)) return;
                    e.preventDefault();
                    onSelectTab(tab.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-medium flex items-center justify-between gap-2 border transition-colors ${
                    isActive
                      ? 'bg-[var(--cd-accent-soft)] border-[var(--cd-accent)]/45 cd-accent-text font-semibold'
                      : 'bg-white/[0.03] border-white/5 text-[#FAFAFA] hover:bg-white/[0.07]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    {tab.icon}
                    <span className="truncate">{tab.label}</span>
                  </span>
                  {tab.id === 'mylist' && myListItems.length > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-white/10 text-[10px] font-bold tabular-nums shrink-0">
                      {myListItems.length}
                    </span>
                  )}
                </a>
              );
            })}
          </div>

          {/* Mobile Drawer Keyword Sub-Menu Grid */}
          <div className="pt-2.5 border-t border-white/10 space-y-2.5">
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-violet-300">
              {t.subMenu.dramaCategoryTitle}
            </p>
            <div className="grid grid-cols-2 gap-2">
              {primarySubMenuPages.map((item) => {
                const targetPath = `/sub-menu/${item.slug}`;
                const isSubActive = activeSeoPath === targetPath;
                return (
                  <a
                    key={item.slug}
                    href={`${DEFAULT_SITE_ORIGIN}${targetPath}`}
                    onClick={(e) => {
                      if (!isPlainLeftClick(e)) return;
                      e.preventDefault();
                      setMobileMenuOpen(false);
                      window.dispatchEvent(
                        new CustomEvent('kd:navigate-path', {
                          detail: { path: targetPath },
                        })
                      );
                    }}
                    aria-current={isSubActive ? 'page' : undefined}
                    className={`ld-submenu-link min-h-[42px] px-3 py-2 rounded-xl text-[12.5px] flex items-center border transition-colors ${
                      isSubActive
                        ? 'bg-[var(--cd-accent-soft)] border-[var(--cd-accent)]/45 cd-accent-text font-semibold'
                        : 'bg-white/[0.03] border-white/10 text-[#E4E4E7] hover:text-white hover:bg-white/[0.07]'
                    }`}
                  >
                    <span className="line-clamp-2">
                      {getLocalizedSubMenuLabel(item.slug, t, item.label)}
                    </span>
                  </a>
                );
              })}
            </div>
          </div>

          {/* Telegram Mini App Spin Gram Shortcut (Telegram Mini App only) */}
          {isTelegramMiniAppContext() && (
            <a
              href={`${DEFAULT_SITE_ORIGIN}/tg`}
              onClick={(e) => {
                if (!isPlainLeftClick(e)) return;
                e.preventDefault();
                onSelectTab('tg');
                setMobileMenuOpen(false);
              }}
              className={`w-full min-h-[42px] px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between gap-2 border transition-colors ${
                activeTab === 'tg'
                  ? 'bg-gradient-to-r from-violet-600 to-fuchsia-600 border-fuchsia-400 text-white'
                  : 'bg-violet-500/15 border-violet-400/35 text-violet-200'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <Gift className="w-4 h-4 shrink-0 text-fuchsia-400" />
                <span>{t.nav.tgMiniApp}</span>
              </span>
              <span className="text-[10px] font-semibold uppercase tracking-wider opacity-80">
                Telegram Mini App
              </span>
            </a>
          )}

          {/* Movies Anchored at Bottom */}
          {mobileMoviesTab && (
            <div className="pt-2 border-t border-white/10 flex items-center justify-between gap-2">
              <a
                href={`${DEFAULT_SITE_ORIGIN}/movies`}
                onClick={(e) => {
                  if (!isPlainLeftClick(e)) return;
                  e.preventDefault();
                  onSelectTab('movies');
                  setMobileMenuOpen(false);
                }}
                className={`flex-1 min-h-[42px] px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between border transition-colors ${
                  activeTab === 'movies'
                    ? 'cd-accent-bg border-[var(--cd-accent)] text-white'
                    : 'bg-white/[0.04] border-white/10 text-[#FAFAFA] hover:bg-white/[0.08]'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  {mobileMoviesTab.icon}
                  <span>{mobileMoviesTab.label}</span>
                </span>
              </a>
              <PWAInstallButton
                variant="menu"
                onAction={() => setMobileMenuOpen(false)}
              />
            </div>
          )}
        </div>
      )}
    </header>
  );
};
