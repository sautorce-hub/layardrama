import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronRight,
  Compass,
  Film,
  Flame,
  HelpCircle,
  Loader2,
  Sparkles,
  Tag,
} from 'lucide-react';
import { DramaCard } from './DramaCard';
import { SkeletonCard } from './SkeletonCard';
import { useDramaContext } from '../context/DramaContext';
import {
  DEFAULT_SITE_ORIGIN,
  formatCanonicalDate,
  getLocalizedSubMenuLabel,
} from '../i18n/helpers';
import {
  ansflixProvider,
  drachinRebornProvider,
  drakorIdProvider,
  dramaBoxV2Provider,
  dramaQueenProvider,
  iqiyiProvider,
  joyReelsProvider,
  lupaCineProvider,
  luziCineProvider,
  meloLoV2Provider,
  netShortProvider,
  searchAllProviders,
  viglooProvider,
  weTvProvider,
} from '../services/dramaProviders';
import {
  CURATED_PROGRAMMATIC_PAGES,
  PRIMARY_SUBMENU_PAGES,
  PRIMARY_SUBMENU_SLUG_SET,
  filterAndSortLandingItems,
  resolveProgrammaticLanding,
  sortLandingItems,
} from '../utils/programmaticSeo';
import { getDramaPath, syncProgrammaticLandingSeo } from '../utils/seo';
import type { DramaItem } from '../types/drama';

interface SeoLandingPageProps {
  basePath: 'genre' | 'tag' | 'category' | 'sub-menu';
  slug: string;
  modifier?: string;
  localPool: DramaItem[];
  myListIds: string[];
  onBackHome: () => void;
  onNavigateLanding: (path: string) => void;
  onSelectDrama: (drama: DramaItem) => void;
  onQuickPlay: (drama: DramaItem) => void;
  onToggleMyList: (drama: DramaItem) => void;
}

function withCategoryTags(items: DramaItem[], extraTags: string[]): DramaItem[] {
  if (extraTags.length === 0) return items;
  return items.map((item) => {
    const existing = Array.isArray(item.tags) ? item.tags : [];
    const existingLower = new Set(existing.map((tag) => tag.toLowerCase()));
    const additions = extraTags.filter((tag) => !existingLower.has(tag.toLowerCase()));
    if (additions.length === 0) return item;
    return {
      ...item,
      tags: [...existing, ...additions],
    };
  });
}

async function settleProviderItems(
  requests: Promise<{ items: DramaItem[] }>[],
  extraTags: string[] = []
): Promise<DramaItem[]> {
  const settled = await Promise.allSettled(requests);
  const out: DramaItem[] = [];
  const seen = new Set<string>();
  for (const result of settled) {
    if (result.status !== 'fulfilled') continue;
    const tagged = withCategoryTags(result.value.items || [], extraTags);
    for (const item of tagged) {
      if (!item?.bookId || !item?.title) continue;
      const key = `${item.provider}:${item.bookId}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

export const SeoLandingPage: React.FC<SeoLandingPageProps> = ({
  basePath,
  slug,
  modifier,
  localPool,
  myListIds,
  onBackHome,
  onNavigateLanding,
  onSelectDrama,
  onQuickPlay,
  onToggleMyList,
}) => {
  const { language, t } = useDramaContext();
  const landing = useMemo(
    () => resolveProgrammaticLanding(slug, basePath, modifier, language),
    [slug, basePath, modifier, language]
  );

  const [statusFilter, setStatusFilter] = useState<'all' | 'Completed' | 'Ongoing'>(
    landing.filter.status || 'all'
  );
  const [sortBy, setSortBy] = useState<'popular' | 'rating' | 'newest'>(
    landing.filter.sort || 'popular'
  );
  const [dbItems, setDbItems] = useState<DramaItem[]>([]);
  const [totalItems, setTotalItems] = useState<number>(0);
  const [page, setPage] = useState<number>(() => {
    if (typeof window === 'undefined') return 1;
    const raw = Number(new URLSearchParams(window.location.search).get('page'));
    return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 1;
  });
  const [liveFallbackItems, setLiveFallbackItems] = useState<DramaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [openFaqIndices, setOpenFaqIndices] = useState<Set<number>>(
    () => new Set((Array.isArray(landing.faqs) ? landing.faqs : []).map((_, idx) => idx))
  );
  const pageSize = 36;

  useEffect(() => {
    setStatusFilter(landing.filter.status || 'all');
    setSortBy(landing.filter.sort || 'popular');
    setOpenFaqIndices(
      new Set((Array.isArray(landing.faqs) ? landing.faqs : []).map((_, idx) => idx))
    );
    const raw =
      typeof window !== 'undefined'
        ? Number(new URLSearchParams(window.location.search).get('page'))
        : 1;
    setPage(Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 1);
    // Reset filters/pagination only when navigating to a different landing route
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, basePath, modifier]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLiveFallbackItems([]);

    const fetchCatalogFilterFallback = async (): Promise<DramaItem[]> => {
      try {
        const filterQs = new URLSearchParams({
          limit: '36',
          status: statusFilter,
          sort: sortBy,
        });
        if (landing.filter.genre) {
          filterQs.set('genre', landing.filter.genre);
        }
        const cr = await fetch(`/api/catalog/filter?${filterQs.toString()}`);
        if (!cr.ok) return [];
        const cdata = (await cr.json()) as { ok?: boolean; items?: DramaItem[] } | null;
        return Array.isArray(cdata?.items) ? cdata.items : [];
      } catch {
        return [];
      }
    };

    const fetchClientCategoryFallback = async (): Promise<DramaItem[]> => {
      const kind = landing.filter.specialFeedKind;

      if (kind === 'korean') {
        const koreanItems = await settleProviderItems(
          [
            drakorIdProvider.fetchNewReleases(1),
            drakorIdProvider.fetchRanking(1),
            drakorIdProvider.fetchForYou(1),
            viglooProvider.fetchRanking(1),
            viglooProvider.fetchForYou(1),
            dramaQueenProvider.fetchNewReleases(1),
            dramaQueenProvider.fetchRanking(1),
            iqiyiProvider.fetchKdrama(1),
          ],
          ['K-Drama', 'Korea']
        );
        if (koreanItems.length > 0) {
          return koreanItems;
        }
        const filteredCatalog = await fetchCatalogFilterFallback();
        return filterAndSortLandingItems(filteredCatalog, landing, {
          status: 'all',
          sort: sortBy,
          strictCategory: true,
        });
      }

      if (kind === 'film') {
        const filmItems = await settleProviderItems(
          [
            iqiyiProvider.fetchFilm(1),
            joyReelsProvider.fetchFilm(1),
            lupaCineProvider.fetchForYou(1),
            luziCineProvider.fetchForYou(1),
            ansflixProvider.fetchForYou(1),
          ],
          ['Short Film', 'Film']
        );
        if (filmItems.length > 0) {
          return filmItems;
        }
      }

      if (kind === 'chinese') {
        const chineseItems = await settleProviderItems(
          [
            drachinRebornProvider.fetchNewReleases(1),
            drachinRebornProvider.fetchRanking(1),
            dramaBoxV2Provider.fetchNewReleases(1),
            meloLoV2Provider.fetchNewReleases(1),
            netShortProvider.fetchNewReleases(1),
            weTvProvider.fetchNewReleases(1),
          ],
          ['C-Drama', 'China']
        );
        if (chineseItems.length > 0) {
          return chineseItems;
        }
      }

      try {
        const res = await searchAllProviders(landing.searchFallbackQuery, 1, 'All');
        if (res.items.length > 0) {
          return res.items;
        }
      } catch {
        // fall through to catalog endpoint
      }

      return fetchCatalogFilterFallback();
    };

    const qs = new URLSearchParams({
      slug,
      basePath,
      status: statusFilter,
      sort: sortBy,
      limit: String(pageSize),
      page: String(page),
      lang: language,
    });
    if (modifier) qs.set('modifier', modifier);

    fetch(`/api/seo/landing?${qs.toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { ok?: boolean; items?: DramaItem[]; total?: number } | null) => {
        if (cancelled) return;
        const rows = Array.isArray(data?.items) ? data.items : [];
        setDbItems(rows);
        setTotalItems(
          typeof data?.total === 'number' && data.total >= rows.length
            ? data.total
            : rows.length
        );

        if (page === 1 && rows.length < 8) {
          void fetchClientCategoryFallback().then((fallback) => {
            if (!cancelled && fallback.length > 0) {
              setLiveFallbackItems(fallback);
            }
          });
        }
      })
      .catch(() => {
        if (cancelled) return;
        void fetchClientCategoryFallback().then((fallback) => {
          if (!cancelled && fallback.length > 0) {
            setLiveFallbackItems(fallback);
          }
        });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [slug, modifier, basePath, statusFilter, sortBy, page, language, landing]);

  const combinedItems = useMemo(() => {
    if (page > 1) {
      return dbItems;
    }

    const merged: DramaItem[] = [];
    const seenIds = new Set<string>();
    const seenPaths = new Set<string>();
    const pushList = (list: DramaItem[]) => {
      for (const item of list) {
        if (!item?.bookId || !item?.title) continue;
        const idKey = `${item.provider}:${item.bookId}`.toLowerCase();
        const canonicalPath = getDramaPath(
          item.bookId,
          item.title,
          item.provider,
          item.slug
        ).toLowerCase();
        if (!seenIds.has(idKey) && !seenPaths.has(canonicalPath)) {
          seenIds.add(idKey);
          seenPaths.add(canonicalPath);
          merged.push(item);
        }
      }
    };

    pushList(dbItems);
    pushList(liveFallbackItems);
    pushList(localPool);

    const filtered = filterAndSortLandingItems(merged, landing, {
      status: statusFilter,
      sort: sortBy,
    });

    if (
      filtered.length === 0 &&
      statusFilter === 'all' &&
      landing.filter.specialFeedKind !== 'korean' &&
      landing.filter.specialFeedKind !== 'chinese' &&
      !landing.filter.genre
    ) {
      const excludeSet = new Set(
        (landing.filter.excludeProviders || []).map((p) => p.toLowerCase())
      );
      const emergencyPool = localPool
        .filter((d) => !excludeSet.has(String(d.provider || '').toLowerCase()))
        .slice(0, 24);
      return sortLandingItems(emergencyPool, sortBy, landing);
    }

    return filtered;
  }, [dbItems, liveFallbackItems, localPool, landing, statusFilter, sortBy, page]);

  const totalPages = Math.max(1, Math.ceil(Math.max(totalItems, combinedItems.length) / pageSize));
  const buildPagePath = (targetPage: number) =>
    targetPage <= 1
      ? landing.canonicalPath
      : `${landing.canonicalPath}?page=${targetPage}`;
  const goToPage = (targetPage: number) => {
    const safeTarget = Math.max(1, Math.min(totalPages, targetPage));
    setPage(safeTarget);
    onNavigateLanding(buildPagePath(safeTarget));
  };

  useEffect(() => {
    if (typeof document === 'undefined') return;
    syncProgrammaticLandingSeo(landing, combinedItems, language, page);
  }, [landing, combinedItems, language, page]);

  return (
    <div className="flex-1 pb-24 md:pb-14">
      <section className="max-w-[1440px] mx-auto px-4 md:px-8 pt-6 space-y-6">
        {/* Crawl-Friendly Breadcrumb Bar */}
        <nav
          aria-label="Breadcrumb"
          className="flex flex-wrap items-center gap-1.5 text-xs text-[#A1A1AA]"
        >
          <a
            href={`${DEFAULT_SITE_ORIGIN}/`}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              onBackHome();
            }}
            className="hover:text-white transition-colors"
          >
            {t.nav.home}
          </a>
          <ChevronRight className="w-3.5 h-3.5 opacity-60" />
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
            className="text-violet-300 font-medium hover:underline"
          >
            {landing.routeKindLabel}
          </a>
          <ChevronRight className="w-3.5 h-3.5 opacity-60" />
          <span className="text-white font-semibold truncate">{landing.h1}</span>
        </nav>

        {/* Programmatic Editorial Header */}
        <header className="rounded-2xl bg-gradient-to-br from-[#1E113A] via-[#120B24] to-[#080412] border border-violet-500/20 p-5 sm:p-7 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2 max-w-3xl">
              <div className="inline-flex flex-wrap items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-violet-300">
                <Tag className="w-3.5 h-3.5" />
                <span>{landing.routeKindLabel}</span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1.5 tabular-nums text-[#A1A1AA]">
                  {combinedItems.length} {t.subMenu.seriesAvailable}
                  {loading && <Loader2 className="w-3 h-3 animate-spin text-violet-300" />}
                </span>
                <span aria-hidden="true">·</span>
                <time
                  dateTime={new Date().toISOString()}
                  className="text-[#A1A1AA] font-medium normal-case tracking-normal"
                >
                  {t.subMenu.updatedLabel}:{' '}
                  {formatCanonicalDate(Date.now(), language)}
                </time>
              </div>
              <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold text-white tracking-tight leading-tight">
                {landing.h1}
              </h1>
              <h2 className="text-sm sm:text-base font-semibold text-violet-200 tracking-tight">
                {getLocalizedSubMenuLabel(slug, t, landing.label)} — {landing.routeKindLabel}
              </h2>
              <p className="ld-description text-sm sm:text-[15px] text-[#E4E4E7] select-none">
                {landing.intro}
              </p>
              <p className="ld-description text-[13px] sm:text-sm text-[#C6C4D4] select-none">
                {landing.longDescription}
              </p>
            </div>

            <button
              type="button"
              onClick={onBackHome}
              className="px-4 py-2 min-h-[40px] rounded-full bg-[var(--cd-surface)] border border-[var(--cd-border)] hover:border-[var(--cd-accent)] text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors"
            >
              {t.sections.backToHome}
            </button>
          </div>

          {/* Interactive Status & Sort Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/10">
            <div className="flex flex-nowrap items-center gap-2 overflow-x-auto scrollbar-none">
              {(
                [
                  { id: 'all', label: t.subMenu.allReleases },
                  {
                    id: 'Completed',
                    label: t.subMenu.completedSeasons,
                  },
                  {
                    id: 'Ongoing',
                    label: t.subMenu.ongoingUpdates,
                  },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  aria-pressed={statusFilter === st.id}
                  onClick={() => {
                    setStatusFilter(st.id);
                    setPage(1);
                  }}
                  className={`px-3.5 py-1.5 min-h-[36px] rounded-full text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                    statusFilter === st.id
                      ? 'cd-accent-bg border-[var(--cd-accent)] text-white'
                      : 'bg-[#1A1033] border-violet-500/20 text-[#D4D4D8] hover:border-violet-400/45'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>

            <div className="flex flex-nowrap items-center gap-2 overflow-x-auto scrollbar-none">
              {(
                [
                  {
                    id: 'popular',
                    label: t.subMenu.mostPopular,
                    icon: Flame,
                  },
                  {
                    id: 'rating',
                    label: t.subMenu.highestRated,
                    icon: Sparkles,
                  },
                  {
                    id: 'newest',
                    label: t.subMenu.newestFirst,
                    icon: Compass,
                  },
                ] as const
              ).map((s) => {
                const Icon = s.icon;
                const active = sortBy === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setSortBy(s.id);
                      setPage(1);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[36px] rounded-full text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                      active
                        ? 'bg-violet-500/20 border-violet-400 text-violet-100'
                        : 'bg-[#1A1033] border-violet-500/20 text-[#A1A1AA] hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{s.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </header>

        {/* Cross-Linked Programmatic SEO Collections (Curated Compact Strip) */}
        <div className="space-y-2.5">
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#B8B6C7]">
            {basePath === 'tag'
              ? t.subMenu.exploreTopicsTitle
              : basePath === 'sub-menu'
                ? t.subMenu.otherSubMenusTitle
                : t.subMenu.exploreGenresTitle}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {(basePath === 'sub-menu'
              ? [
                  ...PRIMARY_SUBMENU_PAGES,
                  ...CURATED_PROGRAMMATIC_PAGES.filter(
                    (p) => p.preferredBasePath !== 'sub-menu'
                  ).slice(0, 4),
                ]
              : CURATED_PROGRAMMATIC_PAGES.filter(
                  (p) =>
                    p.preferredBasePath !== 'sub-menu' ||
                    PRIMARY_SUBMENU_SLUG_SET.has(p.slug)
                ).slice(0, 10)
            ).map((preset) => {
              const effectiveBase =
                basePath === 'tag'
                  ? 'tag'
                  : preset.preferredBasePath === 'sub-menu'
                    ? 'sub-menu'
                    : preset.preferredBasePath === 'category'
                      ? 'category'
                      : 'genre';
              const targetPath = `/${effectiveBase}/${preset.slug}`;
              const isCurrent = landing.canonicalPath === targetPath;
              const displayLabel = getLocalizedSubMenuLabel(
                preset.slug,
                t,
                preset.label
              );
              return (
                <a
                  key={preset.slug}
                  href={`${DEFAULT_SITE_ORIGIN}${targetPath}`}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    onNavigateLanding(targetPath);
                  }}
                  aria-current={isCurrent ? 'page' : undefined}
                  className={`ld-submenu-link px-3.5 py-2 rounded-xl text-[12.5px] sm:text-[13px] whitespace-nowrap border transition-colors ${
                    isCurrent
                      ? 'cd-accent-bg border-[var(--cd-accent)] text-white font-semibold'
                      : 'bg-[var(--cd-surface)] border-[var(--cd-border)] text-[#E4E4E7] hover:text-white hover:border-[var(--cd-accent)]'
                  }`}
                >
                  {basePath === 'tag' ? `#${displayLabel}` : displayLabel}
                </a>
              );
            })}
          </div>
        </div>

        {/* Catalog Grid (2.5-Card Slider on Mobile / 5-Column Grid on Desktop) */}
        {loading && combinedItems.length === 0 ? (
          <div className="flex flex-nowrap gap-2.5 overflow-x-auto snap-x snap-mandatory scrollbar-none -mx-4 px-4 sm:mx-0 sm:px-0 sm:grid sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 sm:gap-5 sm:overflow-visible">
            {Array.from({ length: 10 }).map((_, idx) => (
              <SkeletonCard key={idx} responsiveGrid />
            ))}
          </div>
        ) : combinedItems.length === 0 ? (
          <div className="my-10 p-10 rounded-2xl bg-[var(--cd-surface)] border border-white/10 text-center max-w-lg mx-auto space-y-3">
            <Film className="w-8 h-8 cd-accent-text mx-auto opacity-75" />
            <h2 className="text-lg font-bold text-white">
              {statusFilter !== 'all'
                ? t.exploreFilters.noFilterMatches
                : t.ui.unableToLoadCatalog}
            </h2>
            <p className="ld-description text-sm text-[#C6C4D4]">{landing.intro}</p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              {(statusFilter !== 'all' || sortBy !== 'popular') && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('all');
                    setSortBy('popular');
                    setPage(1);
                  }}
                  className="px-4 py-2 min-h-[40px] rounded-full cd-accent-bg text-xs font-semibold text-white transition-colors"
                >
                  {t.exploreFilters.resetFilters}
                </button>
              )}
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
                className="px-4 py-2 min-h-[40px] rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white inline-flex items-center"
              >
                {t.nav.explore}
              </a>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            <div
              className={`flex flex-nowrap gap-2.5 overflow-x-auto snap-x snap-mandatory scrollbar-none scroll-smooth overscroll-x-contain -mx-4 px-4 sm:mx-0 sm:px-0 sm:grid sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 sm:gap-5 sm:overflow-visible transition-opacity duration-200 ${
                loading ? 'opacity-70' : 'opacity-100'
              }`}
            >
              {combinedItems.map((drama) => (
                <DramaCard
                  key={`${drama.provider}:${drama.bookId}`}
                  drama={drama}
                  isSaved={myListIds.includes(`${drama.provider}:${drama.bookId}`)}
                  responsiveGrid
                  onSelect={onSelectDrama}
                  onQuickPlay={onQuickPlay}
                  onToggleMyList={onToggleMyList}
                />
              ))}
            </div>

            {totalPages > 1 && (
              <nav
                aria-label="Pagination"
                className="flex flex-wrap items-center justify-center gap-2 pt-2"
              >
                {page > 1 && (
                  <a
                    href={`${DEFAULT_SITE_ORIGIN}${buildPagePath(page - 1)}`}
                    rel="prev"
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                      e.preventDefault();
                      goToPage(page - 1);
                    }}
                    className="px-3.5 py-2 rounded-full bg-[#1A1033] border border-violet-500/25 hover:border-[var(--cd-accent)] text-xs font-semibold text-white transition-colors"
                  >
                    {t.subMenu.prevPage}
                  </a>
                )}
                <span className="px-3 py-2 text-xs text-[#A1A1AA] tabular-nums">
                  {t.subMenu.pageLabel} {page} / {totalPages}
                </span>
                {page < totalPages && (
                  <a
                    href={`${DEFAULT_SITE_ORIGIN}${buildPagePath(page + 1)}`}
                    rel="next"
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                      e.preventDefault();
                      goToPage(page + 1);
                    }}
                    className="px-3.5 py-2 rounded-full bg-[#1A1033] border border-violet-500/25 hover:border-[var(--cd-accent)] text-xs font-semibold text-white transition-colors"
                  >
                    {t.subMenu.nextPage}
                  </a>
                )}
              </nav>
            )}
          </div>
        )}

        {/* Related Discovery & Provider Internal Navigation */}
        <nav
          aria-label={t.detail.catalogNavAria}
          className="rounded-2xl bg-[#120B24] border border-violet-500/20 p-4 flex flex-wrap items-center gap-2"
        >
          <span className="text-xs text-[#B8B6C7] font-semibold mr-1">
            {t.detail.popularHubsPrefix}
          </span>
          {[
            { path: '/latest', label: t.sections.newReleases },
            { path: '/trending', label: t.nav.trending },
            { path: '/providers', label: t.nav.providers },
            { path: '/provider/dramaboxv2', label: 'DramaBox V2' },
            { path: '/provider/melolov2', label: 'Melolo V2' },
            { path: '/provider/netshort', label: 'NetShort' },
            ...PRIMARY_SUBMENU_PAGES.slice(0, 4).map((p) => ({
              path: `/sub-menu/${p.slug}`,
              label: getLocalizedSubMenuLabel(p.slug, t, p.label),
            })),
          ].map((navLink) => (
            <a
              key={navLink.path}
              href={`${DEFAULT_SITE_ORIGIN}${navLink.path}`}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                window.dispatchEvent(
                  new CustomEvent('kd:navigate-path', {
                    detail: { path: navLink.path },
                  })
                );
              }}
              className="ld-submenu-link px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/12 border border-white/10 hover:border-violet-400/40 text-[12.5px] text-[#E4E4E7] hover:text-white transition-colors"
            >
              {navLink.label}
            </a>
          ))}
        </nav>

        {/* SEO FAQ Section (Aligned 1:1 with JSON-LD FAQPage Schema) */}
        <section
          aria-label={t.subMenu.faqTitle}
          className="rounded-2xl bg-[#120B24] border border-violet-500/20 p-5 sm:p-6 space-y-3"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <HelpCircle className="w-4 h-4 text-violet-300" />
            <h2>{t.subMenu.faqTitle}</h2>
          </div>
          <dl className="divide-y divide-white/10">
            {(Array.isArray(landing.faqs) ? landing.faqs : []).map((faq, idx) => {
              const isOpen = openFaqIndices.has(idx);
              return (
                <div key={faq.q} className="py-3 first:pt-1 last:pb-0">
                  <dt>
                    <button
                      type="button"
                      onClick={() =>
                        setOpenFaqIndices((prev) => {
                          const next = new Set(prev);
                          if (next.has(idx)) {
                            next.delete(idx);
                          } else {
                            next.add(idx);
                          }
                          return next;
                        })
                      }
                      className="w-full flex items-center justify-between gap-3 text-left text-xs sm:text-sm font-semibold text-white hover:text-violet-300 transition-colors"
                      aria-expanded={isOpen}
                    >
                      <span>{faq.q}</span>
                      <ChevronRight
                        className={`w-4 h-4 shrink-0 transition-transform ${
                          isOpen ? 'rotate-90 text-violet-300' : 'text-[#71717A]'
                        }`}
                      />
                    </button>
                  </dt>
                  {isOpen && (
                    <dd className="ld-description mt-2 text-[13px] sm:text-sm text-[#D4D4E0]">
                      {faq.a}
                    </dd>
                  )}
                </div>
              );
            })}
          </dl>
        </section>
      </section>
    </div>
  );
};
