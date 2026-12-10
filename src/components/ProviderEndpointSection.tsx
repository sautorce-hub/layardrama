import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, HelpCircle, Layers, Loader2, RotateCcw, X } from 'lucide-react';
import {
  ALL_PROVIDER_ADAPTERS,
  getProviderEndpoints,
  isAbortedOrTransientProviderError,
  sanitizeProviderErrorMessage,
  type ProviderEndpointSpec,
} from '../services/dramaProviders';
import {
  getPeekCachedHomeCatalog,
  peekSsrHomeBootstrap,
} from '../services/homeService';
import {
  getOfficialProviderLogoUrl,
  getProviderRouteSlug,
  getProxiedLogoUrl,
} from '../constants/providerLogos';
import { useDramaContext } from '../context/DramaContext';
import { DEFAULT_SITE_ORIGIN } from '../i18n/helpers';
import { buildProviderSeoLanding } from '../utils/programmaticSeo';
import { toBrowserPosterUrl } from '../utils/posterUrl';
import { syncProviderDocumentSeo } from '../utils/seo';
import { DramaCard } from './DramaCard';
import { SkeletonCard } from './SkeletonCard';
import type { DramaItem, LanguageCode, ProviderName } from '../types/drama';

function readProviderPageParam(): number {
  if (typeof window === 'undefined') return 1;
  try {
    const raw = new URLSearchParams(window.location.search || '').get('page');
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed >= 2 ? Math.floor(parsed) : 1;
  } catch {
    return 1;
  }
}

interface EndpointFeedState {
  items: DramaItem[];
  page: number;
  hasMore: boolean;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  interrupted?: boolean;
  loaded: boolean;
}

const INITIAL_ENDPOINT_STATE: EndpointFeedState = {
  items: [],
  page: 1,
  hasMore: false,
  loading: false,
  loadingMore: false,
  error: null,
  interrupted: false,
  loaded: false,
};

interface StoredEndpointCacheEntry {
  items: DramaItem[];
  page: number;
  hasMore: boolean;
  updatedAt: number;
  expiresAt: number;
  staleUntil: number;
}

const ENDPOINT_CACHE_TTL_MS = 5 * 60 * 1000;
const ENDPOINT_CACHE_SWR_MS = 30 * 60 * 1000;
const ENDPOINT_STORAGE_PREFIX = 'layar_drama_provider_ep_v1_';
const memoryEndpointCache = new Map<string, StoredEndpointCacheEntry>();

function readEndpointCache(
  key: string
): { state: EndpointFeedState; isStale: boolean } | null {
  const now = Date.now();
  let entry = memoryEndpointCache.get(key) ?? null;

  if (!entry && typeof window !== 'undefined') {
    try {
      const raw = window.sessionStorage.getItem(`${ENDPOINT_STORAGE_PREFIX}${key}`);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StoredEndpointCacheEntry>;
        if (Array.isArray(parsed.items) && parsed.items.length > 0) {
          entry = {
            items: parsed.items,
            page: Number(parsed.page) || 1,
            hasMore: Boolean(parsed.hasMore),
            updatedAt: Number(parsed.updatedAt) || now,
            expiresAt: Number(parsed.expiresAt) || now + ENDPOINT_CACHE_TTL_MS,
            staleUntil: Number(parsed.staleUntil) || now + ENDPOINT_CACHE_SWR_MS,
          };
          memoryEndpointCache.set(key, entry);
        }
      }
    } catch {
      // Ignore storage read errors
    }
  }

  if (!entry || entry.items.length === 0 || now > entry.staleUntil) {
    return null;
  }

  return {
    state: {
      items: entry.items,
      page: entry.page,
      hasMore: entry.hasMore,
      loading: false,
      loadingMore: false,
      error: null,
      loaded: true,
    },
    isStale: now > entry.expiresAt,
  };
}

function writeEndpointCache(
  key: string,
  items: DramaItem[],
  page: number,
  hasMore: boolean
): void {
  if (items.length === 0) return;
  const now = Date.now();
  const entry: StoredEndpointCacheEntry = {
    items: items.slice(0, 80),
    page,
    hasMore,
    updatedAt: now,
    expiresAt: now + ENDPOINT_CACHE_TTL_MS,
    staleUntil: now + ENDPOINT_CACHE_SWR_MS,
  };
  memoryEndpointCache.set(key, entry);
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(
        `${ENDPOINT_STORAGE_PREFIX}${key}`,
        JSON.stringify(entry)
      );
    } catch {
      // Ignore sessionStorage quota errors
    }
  }
}

function getProviderFallbackItems(
  provider: ProviderName,
  language: LanguageCode
): DramaItem[] {
  const targetProv = provider.toLowerCase();
  const seen = new Set<string>();
  const collected: DramaItem[] = [];

  const pushIfMatch = (item: Partial<DramaItem> | null | undefined) => {
    if (!item || typeof item !== 'object') return;
    const itemProv = String(item.provider || '').trim();
    if (!itemProv || itemProv.toLowerCase() !== targetProv) return;
    const bookId = String(item.bookId || '').trim();
    const title = String(item.title || '').trim();
    if (!bookId || !title) return;
    const key = `${itemProv.toLowerCase()}:${bookId}`;
    if (seen.has(key)) return;
    seen.add(key);
    collected.push({
      bookId,
      title,
      slug: typeof item.slug === 'string' ? item.slug : undefined,
      cover: toBrowserPosterUrl(String(item.cover || ''), provider, { bookId }),
      description: String(item.description || ''),
      chapterCount: Math.max(1, Number(item.chapterCount) || 1),
      tags: Array.isArray(item.tags) ? item.tags : [],
      playCount: typeof item.playCount === 'string' ? item.playCount : undefined,
      protagonist: typeof item.protagonist === 'string' ? item.protagonist : undefined,
      isVip: Boolean(item.isVip),
      provider,
      mediaType: item.mediaType,
      updatedAt: item.updatedAt,
    });
  };

  if (typeof window !== 'undefined') {
    try {
      const ssrProv = (
        window as Window & {
          __INITIAL_PROVIDER__?: { provider?: string; items?: DramaItem[] };
        }
      ).__INITIAL_PROVIDER__;
      if (
        ssrProv &&
        String(ssrProv.provider || '').toLowerCase() === targetProv &&
        Array.isArray(ssrProv.items)
      ) {
        for (const item of ssrProv.items) {
          pushIfMatch(item);
        }
      }
    } catch {
      // Ignore malformed SSR provider bootstrap
    }
  }

  const homeSources = [
    getPeekCachedHomeCatalog(language, 'All'),
    peekSsrHomeBootstrap('All'),
  ];
  for (const home of homeSources) {
    if (!home) continue;
    for (const item of [
      ...(home.heroSpotlights || []),
      ...(home.trendingTop || []),
      ...(home.hotReleases || []),
      ...(home.catalogGrid || []),
    ]) {
      pushIfMatch(item);
    }
  }

  for (const [k, entry] of memoryEndpointCache.entries()) {
    if (k.toLowerCase().startsWith(`${targetProv}:`)) {
      for (const item of entry.items) {
        pushIfMatch(item);
      }
    }
  }

  return collected;
}

async function fetchProviderCatalogDbFallback(
  provider: ProviderName
): Promise<DramaItem[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(
        `/api/catalog/filter?provider=${encodeURIComponent(provider)}&sort=popular&limit=30&offset=0`,
        {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        }
      );
      if (!res.ok) return [];
      const data = (await res.json()) as { items?: DramaItem[] };
      if (!Array.isArray(data?.items)) return [];
      return data.items.filter(
        (d) =>
          d &&
          String(d.provider || '').toLowerCase() === provider.toLowerCase() &&
          Boolean(d.bookId) &&
          Boolean(d.title)
      );
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return [];
  }
}

interface ProviderEndpointSectionProps {
  provider: ProviderName;
  language: LanguageCode;
  myListIds: string[];
  isDedicatedPage?: boolean;
  onResetProvider: () => void;
  onSelectDrama: (drama: DramaItem) => void;
  onQuickPlay: (drama: DramaItem) => void;
  onToggleMyList: (drama: DramaItem) => void;
}

export const ProviderEndpointSection: React.FC<ProviderEndpointSectionProps> = ({
  provider,
  language,
  myListIds,
  isDedicatedPage = false,
  onResetProvider,
  onSelectDrama,
  onQuickPlay,
  onToggleMyList,
}) => {
  const { t } = useDramaContext();
  const endpoints = useMemo(() => getProviderEndpoints(provider), [provider]);
  const adapter = ALL_PROVIDER_ADAPTERS[provider];
  const providerSeo = useMemo(
    () => buildProviderSeoLanding(provider, language),
    [provider, language]
  );

  const [activeKey, setActiveKey] = useState<string>(
    () => endpoints[0]?.key ?? 'foryou'
  );
  const officialLogoUrl = getOfficialProviderLogoUrl(provider);
  const proxiedLogoUrl = getProxiedLogoUrl(officialLogoUrl);
  const [logoStage, setLogoStage] = useState<0 | 1 | 2>(
    officialLogoUrl ? 0 : 2
  );
  const [urlPage, setUrlPage] = useState<number>(() =>
    isDedicatedPage ? readProviderPageParam() : 1
  );
  const [feedMap, setFeedMap] = useState<Record<string, EndpointFeedState>>(() => {
    const firstKey = endpoints[0]?.key ?? 'foryou';
    const initialCacheKey = `${provider}:${language}:${firstKey}`;
    const cached = readEndpointCache(initialCacheKey);
    return cached && (!isDedicatedPage || readProviderPageParam() === 1)
      ? { [initialCacheKey]: cached.state }
      : {};
  });
  const feedMapRef = useRef<Record<string, EndpointFeedState>>(feedMap);
  feedMapRef.current = feedMap;
  const inFlightKeysRef = useRef<Set<string>>(new Set());
  const autoRetriedKeysRef = useRef<Set<string>>(new Set());
  const retryTimersRef = useRef<Map<string, number>>(new Map());
  const mountedRef = useRef(true);
  const activeKeyRef = useRef(activeKey);
  activeKeyRef.current = activeKey;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const timer of retryTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      retryTimersRef.current.clear();
    };
  }, []);

  // Reset active endpoint tab and logo state whenever provider changes
  useEffect(() => {
    const firstKey = endpoints[0]?.key ?? 'foryou';
    setActiveKey(firstKey);
    setLogoStage(officialLogoUrl ? 0 : 2);
    if (isDedicatedPage) {
      setUrlPage(readProviderPageParam());
    }
  }, [provider, endpoints, officialLogoUrl, isDedicatedPage]);

  useEffect(() => {
    if (!isDedicatedPage) return;
    const syncFromLocation = () => {
      setUrlPage(readProviderPageParam());
    };
    window.addEventListener('popstate', syncFromLocation);
    return () => window.removeEventListener('popstate', syncFromLocation);
  }, [isDedicatedPage]);

  const activeEndpoint: ProviderEndpointSpec | undefined = useMemo(
    () => endpoints.find((ep) => ep.key === activeKey) ?? endpoints[0],
    [endpoints, activeKey]
  );

  const cacheKey = activeEndpoint
    ? `${provider}:${language}:${activeEndpoint.key}`
    : '';
  const activeState =
    (cacheKey && (feedMap[cacheKey] ?? readEndpointCache(cacheKey)?.state)) ||
    INITIAL_ENDPOINT_STATE;

  const loadEndpointPage = useCallback(
    async (
      spec: ProviderEndpointSpec,
      pageNum: number,
      append: boolean,
      force = false,
      silentBackground = false
    ) => {
      const key = `${provider}:${language}:${spec.key}`;
      if (!append && !force && !silentBackground) {
        const existing = feedMapRef.current[key];
        if (existing?.loaded && existing.items.length > 0) return;

        const cached = readEndpointCache(key);
        if (cached) {
          setFeedMap((prev) => ({
            ...prev,
            [key]: cached.state,
          }));
          if (!cached.isStale) {
            return;
          }
          silentBackground = true;
        }
      }
      if (inFlightKeysRef.current.has(`${key}:${pageNum}`)) return;
      inFlightKeysRef.current.add(`${key}:${pageNum}`);

      if (!silentBackground) {
        setFeedMap((prev) => {
          const current = prev[key] ?? INITIAL_ENDPOINT_STATE;
          return {
            ...prev,
            [key]: {
              ...current,
              loading: !append && current.items.length === 0,
              loadingMore: append,
              error: null,
              interrupted: false,
            },
          };
        });
      }

      try {
        const res = await spec.fetch(pageNum);
        if (!mountedRef.current) return;
        setFeedMap((prev) => {
          const current = prev[key] ?? INITIAL_ENDPOINT_STATE;
          if (silentBackground && res.items.length === 0 && current.items.length > 0) {
            return prev;
          }
          const base = append ? current.items : [];
          const seen = new Set(base.map((d) => `${d.provider}:${d.bookId}`));
          const merged = [...base];
          for (const item of res.items) {
            const itemKey = `${item.provider}:${item.bookId}`;
            if (!seen.has(itemKey)) {
              seen.add(itemKey);
              merged.push(item);
            }
          }
          if (merged.length > 0) {
            writeEndpointCache(key, merged, pageNum, res.hasMore);
          }
          return {
            ...prev,
            [key]: {
              items: merged,
              page: pageNum,
              hasMore: res.hasMore,
              loading: false,
              loadingMore: false,
              error: null,
              interrupted: false,
              loaded: true,
            },
          };
        });
      } catch (err) {
        if (!mountedRef.current) return;
        if (silentBackground) {
          return;
        }
        const isTransientOrAbort = isAbortedOrTransientProviderError(err);

        // Try immediate local/SSR/Home fallback first before checking DB catalog
        let fallbackItems = !append ? getProviderFallbackItems(provider, language) : [];
        if (!append && fallbackItems.length === 0) {
          fallbackItems = await fetchProviderCatalogDbFallback(provider);
          if (!mountedRef.current) return;
        }

        if (fallbackItems.length > 0) {
          writeEndpointCache(key, fallbackItems, 1, false);
          setFeedMap((prev) => {
            const current = prev[key] ?? INITIAL_ENDPOINT_STATE;
            const merged = current.items.length > 0 ? current.items : fallbackItems;
            return {
              ...prev,
              [key]: {
                ...current,
                items: merged,
                loading: false,
                loadingMore: false,
                error: null,
                interrupted: false,
                loaded: true,
              },
            };
          });
          return;
        }

        // For 499 / AbortError / timeout on initial empty load, perform at most 1 bounded quiet retry
        if (
          isTransientOrAbort &&
          !append &&
          pageNum === 1 &&
          !autoRetriedKeysRef.current.has(key) &&
          activeKeyRef.current === spec.key
        ) {
          autoRetriedKeysRef.current.add(key);
          const existingTimer = retryTimersRef.current.get(key);
          if (existingTimer) window.clearTimeout(existingTimer);
          const retryTimer = window.setTimeout(() => {
            retryTimersRef.current.delete(key);
            if (!mountedRef.current || activeKeyRef.current !== spec.key) return;
            void loadEndpointPage(spec, 1, false, true);
          }, 1400);
          retryTimersRef.current.set(key, retryTimer);
        }

        const safeErrorMsg = isTransientOrAbort
          ? t.ui.catalogInterrupted
          : sanitizeProviderErrorMessage(
              err,
              `${t.ui.failedToLoadSection} ${spec.label}`
            );

        setFeedMap((prev) => {
          const current = prev[key] ?? INITIAL_ENDPOINT_STATE;
          if (current.items.length > 0) {
            return {
              ...prev,
              [key]: {
                ...current,
                loading: false,
                loadingMore: false,
                error: null,
                interrupted: false,
                loaded: true,
              },
            };
          }
          return {
            ...prev,
            [key]: {
              ...current,
              loading: false,
              loadingMore: false,
              error: safeErrorMsg,
              interrupted: isTransientOrAbort,
              loaded: true,
            },
          };
        });
      } finally {
        inFlightKeysRef.current.delete(`${key}:${pageNum}`);
      }
    },
    [provider, language, t.ui.catalogInterrupted, t.ui.failedToLoadSection]
  );

  // Automatically fetch or hydrate cached endpoint when provider, language, or selected endpoint changes
  useEffect(() => {
    if (!activeEndpoint) return;
    const targetPage = isDedicatedPage ? urlPage : 1;
    const key = `${provider}:${language}:${activeEndpoint.key}`;
    const existing = feedMapRef.current[key];
    if (targetPage > 1) {
      if (!existing || existing.page !== targetPage || !existing.loaded) {
        void loadEndpointPage(activeEndpoint, targetPage, false, true);
      }
      return;
    }
    if (!existing || (!existing.loaded && !existing.loading)) {
      void loadEndpointPage(activeEndpoint, 1, false);
    } else {
      const cached = readEndpointCache(key);
      if (cached?.isStale) {
        void loadEndpointPage(activeEndpoint, 1, false, false, true);
      }
    }
  }, [provider, language, activeEndpoint, isDedicatedPage, urlPage, loadEndpointPage]);

  useEffect(() => {
    if (!isDedicatedPage) return;
    const effectivePage = urlPage > 1 ? urlPage : Math.max(1, activeState.page || 1);
    syncProviderDocumentSeo(provider, language, effectivePage, activeState.hasMore);
  }, [isDedicatedPage, provider, language, urlPage, activeState.page, activeState.hasMore]);

  if (!activeEndpoint) return null;

  const provRouteSlug = getProviderRouteSlug(provider);
  const currentCatalogPage = Math.max(1, urlPage > 1 ? urlPage : activeState.page || 1);
  const buildProviderPageHref = (pageNum: number) =>
    pageNum <= 1
      ? `/provider/${provRouteSlug}`
      : `/provider/${provRouteSlug}?page=${pageNum}`;
  const navigateProviderPage = (targetPage: number) => {
    if (!activeEndpoint) return;
    const safePage = Math.max(1, Math.floor(targetPage));
    const nextPath = buildProviderPageHref(safePage);
    if (typeof window !== 'undefined') {
      const curr = `${window.location.pathname.replace(/^\/(en|es|pt|th|ar|tl)(?=\/|$)/i, '')}${window.location.search}`;
      if (curr !== nextPath) {
        window.history.pushState({ provider, page: safePage }, '', nextPath);
      }
    }
    setUrlPage(safePage);
    void loadEndpointPage(activeEndpoint, safePage, false, true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <section
      className="max-w-[1440px] mx-auto px-4 md:px-8 pt-4 pb-10"
      aria-label={`${adapter?.label ?? provider} Endpoints`}
    >
      {isDedicatedPage && (
        <nav
          aria-label="Breadcrumb"
          className="mb-3 flex flex-wrap items-center gap-1.5 text-xs text-[#A1A1AA]"
        >
          <a
            href={`${DEFAULT_SITE_ORIGIN}/`}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              window.dispatchEvent(new CustomEvent('kd:navigate-path', { detail: { path: '/' } }));
            }}
            className="hover:text-white transition-colors"
          >
            {language === 'id' ? 'Beranda' : 'Home'}
          </a>
          <span aria-hidden="true">/</span>
          <a
            href={`${DEFAULT_SITE_ORIGIN}/providers`}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              window.dispatchEvent(new CustomEvent('kd:navigate-path', { detail: { path: '/providers' } }));
            }}
            className="hover:text-white transition-colors"
          >
            {t.nav.providers}
          </a>
          <span aria-hidden="true">/</span>
          <span className="text-white font-medium" aria-current="page">
            {adapter?.label ?? provider}
          </span>
        </nav>
      )}

      {/* Provider Title & Reset */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          {logoStage < 2 && officialLogoUrl ? (
            <div className="w-8 h-8 rounded-lg bg-[#120B24] border border-violet-500/25 p-1 flex items-center justify-center shrink-0 overflow-hidden">
              <img
                src={logoStage === 0 ? officialLogoUrl : proxiedLogoUrl}
                alt={`${adapter?.label ?? provider} official logo`}
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain rounded"
                onError={() =>
                  setLogoStage((prev) => (prev === 0 && proxiedLogoUrl ? 1 : 2))
                }
              />
            </div>
          ) : (
            <Layers className="w-4 h-4 cd-accent-text shrink-0" />
          )}
          {isDedicatedPage ? (
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight truncate">
              {adapter?.label ?? provider}
            </h1>
          ) : (
            <h2 className="text-lg sm:text-xl font-bold text-white tracking-tight truncate">
              {adapter?.label ?? provider}
            </h2>
          )}
          <span className="text-xs text-[#A1A1AA] tabular-nums whitespace-nowrap">
            · {endpoints.length} {endpoints.length === 1 ? t.ui.endpointSingular : t.ui.endpointPlural}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isDedicatedPage && (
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
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[36px] rounded-full bg-[var(--cd-surface)] border border-[var(--cd-border)] hover:border-[var(--cd-accent)] text-xs font-medium text-violet-300 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <span>{t.nav.explore}</span>
            </a>
          )}
          <a
            href={`${DEFAULT_SITE_ORIGIN}/providers`}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              onResetProvider();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[36px] rounded-full bg-[var(--cd-surface)] border border-[var(--cd-border)] hover:border-white/30 text-xs font-medium text-[#E4E4E7] hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <X className="w-3.5 h-3.5" />
            <span>{t.providers.all}</span>
          </a>
        </div>
      </div>

      {isDedicatedPage && (
        <div className="mb-5 rounded-2xl bg-[#120B24] border border-violet-500/20 p-4 sm:p-5 space-y-2.5">
          <p className="text-xs sm:text-sm text-[#D4D4D8] leading-relaxed">
            {providerSeo.intro}
          </p>
          <p className="text-xs text-[#A1A1AA] leading-relaxed">
            {providerSeo.longDescription}
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
            {providerSeo.relatedGenres.map((item) => (
              <a
                key={item.path}
                href={`${DEFAULT_SITE_ORIGIN}${item.path}`}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  window.dispatchEvent(
                    new CustomEvent('kd:navigate-path', { detail: { path: item.path } })
                  );
                }}
                className="px-3 py-1 rounded-full bg-white/5 hover:bg-white/15 border border-white/10 text-[#E4E4E7] hover:text-white transition-colors"
              >
                {item.label}
              </a>
            ))}
          </div>
        </div>
      )}

      {/* Single Horizontal Row of ALL Unique Endpoints for this Provider (Never Wraps Vertically) */}
      <div
        className="overflow-x-auto flex flex-nowrap items-center gap-2 scrollbar-none pb-3 mb-4 border-b border-white/10"
        role="tablist"
        aria-label={`${adapter?.label ?? provider} endpoint categories`}
      >
        {endpoints.map((ep) => {
          const isActive = ep.key === activeEndpoint.key;
          return (
            <button
              key={ep.key}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => {
                setActiveKey(ep.key);
                void loadEndpointPage(ep, 1, false);
              }}
              className={`px-4 py-2 min-h-[44px] sm:min-h-[40px] rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition-all border ${
                isActive
                  ? 'cd-accent-bg border-[var(--cd-accent)] text-white shadow-sm'
                  : 'bg-[var(--cd-surface)] border-[var(--cd-border)] text-[#E4E4E7] hover:border-white/30 hover:text-white'
              }`}
            >
              {ep.label}
            </button>
          );
        })}
      </div>

      {/* Active Endpoint Results (Vertical 2-Column Grid with Subtle Right-Edge Peek Margin on Mobile) */}
      {activeState.loading && activeState.items.length === 0 ? (
        <div className="grid grid-cols-2 gap-3.5 pr-10 sm:pr-0 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 sm:gap-5">
          {Array.from({ length: 10 }).map((_, i) => (
            <SkeletonCard key={i} fluid />
          ))}
        </div>
      ) : activeState.error && activeState.items.length === 0 ? (
        <div
          className={`p-6 rounded-2xl bg-[var(--cd-surface)] flex flex-col sm:flex-row sm:items-center justify-between gap-4 border ${
            activeState.interrupted ? 'border-white/10' : 'border-white/15'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {activeState.interrupted ? (
              <Layers className="w-5 h-5 cd-accent-text shrink-0 mt-0.5 opacity-80" />
            ) : (
              <AlertCircle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            )}
            <div>
              <p className="text-sm font-semibold text-white">
                {adapter?.label ?? provider} · {activeEndpoint.label}
              </p>
              <p className="text-xs text-[#A1A1AA] mt-0.5">{activeState.error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadEndpointPage(activeEndpoint, 1, false, true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[44px] sm:min-h-[40px] rounded-full cd-accent-bg text-xs font-semibold text-white shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{t.ui.reloadCatalog}</span>
          </button>
        </div>
      ) : activeState.items.length === 0 ? (
        <div className="py-12 px-6 rounded-2xl bg-[var(--cd-surface)] border border-white/10 text-center space-y-3">
          <Layers className="w-8 h-8 cd-accent-text mx-auto opacity-70" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-white">
              {adapter?.label ?? provider} · {activeEndpoint.label}
            </p>
            <p className="text-xs text-[#A1A1AA]">{t.ui.unableToLoadCatalog}</p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => void loadEndpointPage(activeEndpoint, 1, false, true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{t.ui.reloadCatalog}</span>
            </button>
            <button
              type="button"
              onClick={onResetProvider}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-full cd-accent-bg text-xs font-semibold text-white transition-colors"
            >
              <span>{t.providers.all}</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3.5 pr-10 sm:pr-0 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 sm:gap-5">
            {activeState.items.map((drama, idx) => (
              <DramaCard
                key={`${activeEndpoint.key}-${drama.provider}-${drama.bookId}`}
                drama={drama}
                rank={activeEndpoint.ranked ? idx + 1 : undefined}
                badgeStyle={activeEndpoint.badgeStyle ?? 'none'}
                isSaved={myListIds.includes(`${drama.provider}:${drama.bookId}`)}
                fluid
                onSelect={onSelectDrama}
                onQuickPlay={onQuickPlay}
                onToggleMyList={onToggleMyList}
              />
            ))}
          </div>

          {(activeState.hasMore || (isDedicatedPage && currentCatalogPage > 1)) && (
            <div className="mt-8 flex flex-col items-center gap-4">
              {activeState.hasMore && (
                <button
                  type="button"
                  disabled={activeState.loadingMore}
                  onClick={() =>
                    void loadEndpointPage(activeEndpoint, activeState.page + 1, true)
                  }
                  className="inline-flex items-center gap-2 px-6 py-2.5 min-h-[44px] rounded-full bg-[var(--cd-surface)] border border-[var(--cd-accent)] hover:bg-[var(--cd-accent-soft)] text-xs sm:text-sm font-semibold cd-accent-text transition-colors disabled:opacity-50"
                >
                  {activeState.loadingMore && (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  )}
                  <span>
                    {activeState.loadingMore
                      ? t.sections.loading
                      : t.sections.loadMore}
                  </span>
                </button>
              )}

              {isDedicatedPage && (
                <nav
                  aria-label={language === 'id' ? 'Paginasi Katalog' : 'Catalog Pagination'}
                  className="flex flex-wrap items-center justify-center gap-2 text-xs"
                >
                  {currentCatalogPage > 1 && (
                    <a
                      rel="prev"
                      href={`${DEFAULT_SITE_ORIGIN}${buildProviderPageHref(currentCatalogPage - 1)}`}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                        e.preventDefault();
                        navigateProviderPage(currentCatalogPage - 1);
                      }}
                      className="px-3.5 py-2 rounded-full bg-[#1A1033] border border-violet-500/25 hover:border-[var(--cd-accent)] font-semibold text-white transition-colors"
                    >
                      {t.subMenu.prevPage}
                    </a>
                  )}
                  {Array.from(
                    { length: currentCatalogPage + (activeState.hasMore ? 1 : 0) },
                    (_, idx) => idx + 1
                  )
                    .slice(Math.max(0, currentCatalogPage - 3), currentCatalogPage + 2)
                    .map((pNum) =>
                      pNum === currentCatalogPage ? (
                        <span
                          key={pNum}
                          aria-current="page"
                          className="px-3 py-2 rounded-full bg-violet-600/30 border border-violet-400/50 font-semibold text-white tabular-nums"
                        >
                          {pNum}
                        </span>
                      ) : (
                        <a
                          key={pNum}
                          href={`${DEFAULT_SITE_ORIGIN}${buildProviderPageHref(pNum)}`}
                          onClick={(e) => {
                            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                            e.preventDefault();
                            navigateProviderPage(pNum);
                          }}
                          className="px-3 py-2 rounded-full bg-[#120B24] border border-white/10 hover:border-[var(--cd-accent)] font-medium text-[#E4E4E7] hover:text-white tabular-nums transition-colors"
                        >
                          {pNum}
                        </a>
                      )
                    )}
                  {activeState.hasMore && (
                    <a
                      rel="next"
                      href={`${DEFAULT_SITE_ORIGIN}${buildProviderPageHref(currentCatalogPage + 1)}`}
                      onClick={(e) => {
                        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                        e.preventDefault();
                        navigateProviderPage(currentCatalogPage + 1);
                      }}
                      className="px-3.5 py-2 rounded-full bg-[#1A1033] border border-violet-500/25 hover:border-[var(--cd-accent)] font-semibold text-white transition-colors"
                    >
                      {t.subMenu.nextPage}
                    </a>
                  )}
                </nav>
              )}
            </div>
          )}
        </>
      )}

      {isDedicatedPage && (
        <section
          aria-label="Frequently Asked Questions"
          className="mt-8 rounded-2xl bg-[#120B24] border border-violet-500/20 p-5 sm:p-6 space-y-3"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <HelpCircle className="w-4 h-4 text-violet-300" />
            <h2>
              {language === 'id'
                ? `Pertanyaan Umum Katalog ${providerSeo.displayName}`
                : `${providerSeo.displayName} Catalog FAQ`}
            </h2>
          </div>
          <dl className="divide-y divide-white/10">
            {providerSeo.faqs.map((faq) => (
              <div key={faq.q} className="py-3 first:pt-1 last:pb-0 space-y-1.5">
                <dt className="text-xs sm:text-sm font-semibold text-white">
                  {faq.q}
                </dt>
                <dd className="text-xs text-[#A1A1AA] leading-relaxed">
                  {faq.a}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </section>
  );
};

export default ProviderEndpointSection;
