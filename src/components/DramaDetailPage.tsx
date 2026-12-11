import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Check,
  ChevronRight,
  Clock,
  Crown,
  Film,
  Flame,
  Globe,
  Heart,
  Layers,
  Lock,
  Play,
  Plus,
  Send,
  Share2,
  Star,
  Tag,
  Tv,
  Users,
} from 'lucide-react';
import { buildTelegramDramaDeepLink } from '../config/auth';
import { useDramaContext } from '../context/DramaContext';
import { getProviderAdapter } from '../services/dramaProviders';
import {
  fetchLk21Detail,
  fetchLk21EpisodesAsEpisodeItems,
  fetchLookSeriesDetail,
  fetchLookSeriesEpisodesAsEpisodeItems,
  movieToDramaItem,
} from '../services/movieService';
import {
  buildDescriptivePosterAlt,
  buildUniqueEnglishDetailSummary,
  buildUniqueIndonesianDetailSummary,
  cleanSeoDescription,
  cleanSynopsis,
  detectDirtyText,
  getWatchPath,
  hasVerifiedSubIndoLabel,
  isPredominantlyEnglishDramaMetadata,
  saveDramaLookupCache,
  slugifyDramaTitle,
  syncDramaDocumentSeo,
} from '../utils/seo';
import {
  DEFAULT_SITE_ORIGIN,
  formatEpisodeNumberLabel,
  formatProviderDisplayName,
} from '../i18n/helpers';
import { buildPosterRecoveryUrl, toBrowserPosterUrl } from '../utils/posterUrl';
import { getProviderRouteSlug } from '../constants/providerLogos';
import { ProviderBadge } from './ProviderBadge';
import { FreePassBadge } from './FreePassBadge';
import { DramaCard } from './DramaCard';
import { DetailPageSkeleton } from './SkeletonCard';
import { ShareDramaModal } from './ShareDramaModal';
import type {
  DramaItem,
  EpisodeItem,
  MediaProviderName,
  ProviderName,
} from '../types/drama';

export interface DramaDetailPageProps {
  bookId: string;
  providerHint?: MediaProviderName;
  initialDrama?: DramaItem | null;
  initialEpisodes?: EpisodeItem[];
  initialNotFound?: boolean;
  relatedDramas?: DramaItem[];
  onBackHome: () => void;
  onSelectTag?: (tag: string) => void;
  onSelectDrama: (drama: DramaItem) => void;
  onPlayEpisode: (
    drama: DramaItem,
    episode?: number,
    episodesList?: EpisodeItem[],
    startAtSeconds?: number
  ) => void;
}

export const DramaDetailPage: React.FC<DramaDetailPageProps> = ({
  bookId,
  providerHint,
  initialDrama = null,
  initialEpisodes = [],
  initialNotFound = false,
  relatedDramas = [],
  onBackHome,
  onSelectTag,
  onSelectDrama,
  onPlayEpisode,
}) => {
  const {
    t,
    language,
    isDramaSaved,
    toggleMyList,
    isDramaLiked,
    toggleLikeDrama,
    getDramaLikesCount,
    refreshDramaStats,
    getDramaLiveStats,
    getResumePoint,
    getWatchedEpisodes,
    getDramaRating,
    setDramaRating,
    isEpisodeUnlocked,
    userReferralCode,
  } = useDramaContext();

  const [drama, setDrama] = useState<DramaItem | null>(initialDrama);
  const [episodes, setEpisodes] = useState<EpisodeItem[]>(initialEpisodes);
  const [loading, setLoading] = useState<boolean>(
    !initialDrama && !initialNotFound
  );
  const [episodesLoading, setEpisodesLoading] = useState<boolean>(
    initialEpisodes.length === 0 && !initialNotFound
  );
  const [notFound, setNotFound] = useState<boolean>(initialNotFound);
  const [imgFailed, setImgFailed] = useState<boolean>(false);
  const [shareOpen, setShareOpen] = useState<boolean>(false);
  const [hoverStar, setHoverStar] = useState<number>(0);
  const [fetchedRelated, setFetchedRelated] = useState<DramaItem[]>([]);

  const hilltopAdRef = useRef<HTMLDivElement | null>(null);
  const hilltopAdLoadedKeyRef = useRef<string>('');

  // HilltopAds (juvenilechoice) — hanya di halaman detail, setelah detail sebelum daftar episode.
  useEffect(() => {
    const key = `${drama?.bookId ?? bookId}|${drama?.provider ?? providerHint ?? ''}`;
    const container = hilltopAdRef.current;
    if (!container) return;
    if (hilltopAdLoadedKeyRef.current === key) return;
    hilltopAdLoadedKeyRef.current = key;
    container.innerHTML = '';
    const s = document.createElement('script');
    s.src =
      'https://juvenilechoice.com/bzXYV.sedOGTl/0OY/Wycj/-epm/9/uQZHU-l/kIPLTNcC3uMjTKYf5VNPDvEAtHNnzIcPx/Nxj/kR0LNYQo';
    s.async = true;
    s.referrerPolicy = 'no-referrer-when-downgrade';
    container.appendChild(s);
  }, [drama?.bookId, drama?.provider, bookId, providerHint]);


  const effectiveProvider: MediaProviderName =
    drama?.provider ?? providerHint ?? 'DramaBoxV2';
  const normalizedCover = toBrowserPosterUrl(
    drama?.cover || '',
    effectiveProvider,
    { bookId: drama?.bookId || bookId }
  );
  const [posterSrc, setPosterSrc] = useState<string>(normalizedCover);
  const isMovie =
    drama?.mediaType === 'movie' ||
    effectiveProvider === 'LK21' ||
    effectiveProvider === 'LookSeries';

  useEffect(() => {
    setPosterSrc(normalizedCover);
    setImgFailed(false);
  }, [normalizedCover]);

  useEffect(() => {
    setDrama(initialDrama);
    setEpisodes(initialEpisodes);
    setNotFound(initialNotFound);
    setImgFailed(false);
    setLoading(!initialDrama && !initialNotFound);
    setEpisodesLoading(initialEpisodes.length === 0 && !initialNotFound);
  }, [bookId, providerHint, initialDrama, initialEpisodes, initialNotFound]);

  useEffect(() => {
    if (initialNotFound) return;
    let cancelled = false;

    const loadDetailsAndEpisodes = async () => {
      if (!initialDrama) setLoading(true);
      if (initialEpisodes.length === 0) setEpisodesLoading(true);

      try {
        if (effectiveProvider === 'LK21') {
          const [detRes, epsRes] = await Promise.allSettled([
            fetchLk21Detail(bookId),
            initialEpisodes.length > 0
              ? Promise.resolve(initialEpisodes)
              : fetchLk21EpisodesAsEpisodeItems(bookId),
          ]);
          if (cancelled) return;
          const fetchedEps =
            epsRes.status === 'fulfilled' ? epsRes.value : initialEpisodes;
          if (detRes.status === 'fulfilled' && detRes.value) {
            const mapped = movieToDramaItem(
              detRes.value,
              fetchedEps.length || initialDrama?.chapterCount || 1
            );
            setDrama(mapped);
            setEpisodes(fetchedEps);
            setNotFound(false);
            saveDramaLookupCache(mapped);
          } else if (initialDrama) {
            setEpisodes(fetchedEps);
          } else {
            setNotFound(true);
          }
          return;
        }

        if (effectiveProvider === 'LookSeries') {
          const [detRes, epsRes] = await Promise.allSettled([
            fetchLookSeriesDetail(bookId),
            initialEpisodes.length > 0
              ? Promise.resolve(initialEpisodes)
              : fetchLookSeriesEpisodesAsEpisodeItems(bookId),
          ]);
          if (cancelled) return;
          const fetchedEps =
            epsRes.status === 'fulfilled' ? epsRes.value : initialEpisodes;
          if (detRes.status === 'fulfilled' && detRes.value) {
            const mapped = movieToDramaItem(
              detRes.value,
              fetchedEps.length || initialDrama?.chapterCount || 1
            );
            setDrama(mapped);
            setEpisodes(fetchedEps);
            setNotFound(false);
            saveDramaLookupCache(mapped);
          } else if (initialDrama) {
            setEpisodes(fetchedEps);
          } else {
            setNotFound(true);
          }
          return;
        }

        const adapter = getProviderAdapter(effectiveProvider as ProviderName);
        const [detRes, epsRes] = await Promise.allSettled([
          adapter.fetchDetail(bookId),
          initialEpisodes.length > 0
            ? Promise.resolve(initialEpisodes)
            : adapter.fetchAllEpisodes(bookId),
        ]);
        if (cancelled) return;

        const fetchedEps =
          epsRes.status === 'fulfilled' && Array.isArray(epsRes.value)
            ? epsRes.value
            : initialEpisodes;
        const fetchedDrama =
          detRes.status === 'fulfilled' ? detRes.value : null;

        if (fetchedDrama) {
          const cleanFetchedDesc = cleanSeoDescription(
            fetchedDrama.description ?? (fetchedDrama as { synopsis?: string }).synopsis
          );
          const cleanInitialDesc = cleanSeoDescription(
            initialDrama?.description ?? (initialDrama as { synopsis?: string } | null)?.synopsis
          );
          const merged: DramaItem = {
            ...(initialDrama ?? {}),
            ...fetchedDrama,
            bookId: fetchedDrama.bookId || bookId,
            provider: fetchedDrama.provider || effectiveProvider,
            description: cleanFetchedDesc || cleanInitialDesc || '',
            seoSummaryId:
              fetchedDrama.seoSummaryId || initialDrama?.seoSummaryId,
            seoDisambiguator:
              fetchedDrama.seoDisambiguator || initialDrama?.seoDisambiguator,
            hasSubIndo:
              typeof fetchedDrama.hasSubIndo === 'boolean'
                ? fetchedDrama.hasSubIndo
                : initialDrama?.hasSubIndo,
            duration: fetchedDrama.duration || initialDrama?.duration,
            chapterCount: Math.max(
              fetchedDrama.chapterCount || 0,
              fetchedEps.length || 0,
              initialDrama?.chapterCount || 0,
              1
            ),
          };
          setDrama(merged);
          setEpisodes(fetchedEps);
          setNotFound(false);
          saveDramaLookupCache(merged);
        } else if (initialDrama) {
          setDrama({
            ...initialDrama,
            chapterCount: Math.max(
              initialDrama.chapterCount || 0,
              fetchedEps.length || 0,
              1
            ),
          });
          setEpisodes(fetchedEps);
        } else {
          setNotFound(true);
        }
      } catch {
        if (!cancelled && !initialDrama) {
          setNotFound(true);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
          setEpisodesLoading(false);
        }
      }
    };

    void loadDetailsAndEpisodes();
    return () => {
      cancelled = true;
    };
  }, [bookId, effectiveProvider, initialDrama, initialEpisodes, initialNotFound]);

  useEffect(() => {
    if (!drama) return;
    syncDramaDocumentSeo(drama, episodes, language);
    void refreshDramaStats(drama.bookId, drama.provider);
  }, [drama, episodes, language, refreshDramaStats]);

  useEffect(() => {
    if (!drama || relatedDramas.length > 0) {
      setFetchedRelated([]);
      return;
    }
    let cancelled = false;
    const loadFallbackRelated = async () => {
      try {
        const params = new URLSearchParams({
          limit: '12',
          sort: 'popular',
          offset: '0',
        });
        if (drama.tags && drama.tags[0]) {
          params.set('genre', drama.tags[0]);
        }
        const res = await fetch(`/api/catalog/filter?${params.toString()}`);
        let items: DramaItem[] = [];
        if (res.ok) {
          const json = (await res.json()) as { items?: DramaItem[] };
          if (Array.isArray(json.items)) items = json.items;
        }
        if (items.length < 4 && drama.tags && drama.tags[0]) {
          const fallbackRes = await fetch('/api/catalog/filter?limit=12&sort=popular&offset=0');
          if (fallbackRes.ok) {
            const fallbackJson = (await fallbackRes.json()) as { items?: DramaItem[] };
            if (Array.isArray(fallbackJson.items)) {
              const seen = new Set(items.map((d) => `${d.provider}:${d.bookId}`));
              for (const cand of fallbackJson.items) {
                const key = `${cand.provider}:${cand.bookId}`;
                if (!seen.has(key)) {
                  seen.add(key);
                  items.push(cand);
                }
              }
            }
          }
        }
        if (!cancelled && items.length > 0) {
          setFetchedRelated(items);
        }
      } catch {
        // Ignore network errors on fallback related load
      }
    };
    void loadFallbackRelated();
    return () => {
      cancelled = true;
    };
  }, [drama, relatedDramas.length]);

  const effectiveEpisodes: EpisodeItem[] = useMemo(() => {
    if (episodes.length > 0) return episodes;
    const count = Math.max(1, drama?.chapterCount || 1);
    return Array.from({ length: count }, (_, idx) => ({
      chapterId: `${bookId}-ep-${idx + 1}`,
      episodeNumber: idx + 1,
      title:
        isMovie && count <= 1
          ? drama?.title || t.detail.hdMovie
          : formatEpisodeNumberLabel(idx + 1, t, language),
      isVipLocked: Boolean(drama?.isVip && idx >= 5),
    }));
  }, [episodes, drama?.chapterCount, drama?.isVip, drama?.title, bookId, isMovie, t, language]);

  const relatedItems = useMemo(() => {
    const ssrRelatedRaw =
      typeof window !== 'undefined' &&
      window.__INITIAL_DRAMA__ &&
      Array.isArray(window.__INITIAL_DRAMA__.related) &&
      (window.__INITIAL_DRAMA__.bookId === drama?.bookId ||
        window.__INITIAL_DRAMA__.drama?.bookId === drama?.bookId)
        ? window.__INITIAL_DRAMA__.related
        : [];
    const mergedPool = [...ssrRelatedRaw, ...relatedDramas, ...fetchedRelated];
    const dedupedSource: DramaItem[] = [];
    const seenKeys = new Set<string>();
    for (const item of mergedPool) {
      if (!item || !item.bookId) continue;
      const key = `${item.provider}:${item.bookId}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        dedupedSource.push(item);
      }
    }
    const sourceRelated = dedupedSource;
    if (!drama || sourceRelated.length === 0) return [];
    const targetTags = new Set(
      (drama.tags || []).map((tg) => tg.toLowerCase())
    );
    return sourceRelated
      .filter(
        (d) =>
          !(d.bookId === drama.bookId && d.provider === drama.provider) &&
          (isMovie
            ? d.mediaType === 'movie' ||
              d.provider === 'LK21' ||
              d.provider === 'LookSeries'
            : d.mediaType !== 'movie')
      )
      .sort((a, b) => {
        const aMatches = (a.tags || []).filter((tg) =>
          targetTags.has(tg.toLowerCase())
        ).length;
        const bMatches = (b.tags || []).filter((tg) =>
          targetTags.has(tg.toLowerCase())
        ).length;
        if (aMatches !== bMatches) return bMatches - aMatches;
        if (a.provider === drama.provider && b.provider !== drama.provider) {
          return -1;
        }
        if (b.provider === drama.provider && a.provider !== drama.provider) {
          return 1;
        }
        return 0;
      })
      .slice(0, 10);
  }, [drama, relatedDramas, fetchedRelated, isMovie]);

  if (loading && !drama) {
    return <DetailPageSkeleton />;
  }

  if (notFound || !drama) {
    return (
      <section className="max-w-[1440px] mx-auto px-4 sm:px-8 py-14">
        <div className="max-w-lg mx-auto rounded-3xl bg-[#120B24] border border-violet-500/20 p-8 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[var(--cd-accent-soft)] border border-[var(--cd-accent)]/30 flex items-center justify-center">
            <Film className="w-7 h-7 cd-accent-text" />
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white">
            {t.detail.notFoundTitle}
          </h1>
          <p className="ld-description text-sm text-[#C4C2D2]">
            {t.detail.notFoundDesc}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <a
              href={`${DEFAULT_SITE_ORIGIN}/`}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                onBackHome();
              }}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-full cd-accent-bg text-sm font-bold text-white shadow-lg"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{t.sections.backToHome}</span>
            </a>
            <a
              href={`${DEFAULT_SITE_ORIGIN}/trending`}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                window.dispatchEvent(
                  new CustomEvent('kd:navigate-path', { detail: { path: '/trending' } })
                );
              }}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-full bg-[#1A1033] border border-violet-500/25 hover:border-violet-400/50 text-sm font-semibold text-white transition-colors"
            >
              <Flame className="w-4 h-4 text-fuchsia-400" />
              <span>{language === 'id' ? 'Drama Populer' : t.nav.trending}</span>
            </a>
          </div>
        </div>
      </section>
    );
  }

  const saved = isDramaSaved(drama.bookId, drama.provider);
  const liked = isDramaLiked(drama.bookId, drama.provider);
  const likesCount = getDramaLikesCount(drama.bookId, drama.provider);
  const liveStats = getDramaLiveStats(drama.bookId, drama.provider);
  const resumePoint = getResumePoint(drama.bookId, drama.provider);
  const watchedSet = new Set(
    getWatchedEpisodes(drama.bookId, drama.provider)
  );
  const userRating = getDramaRating(drama.bookId, drama.provider);
  const totalEpisodes = Math.max(1, effectiveEpisodes.length, drama.chapterCount || 1);
  const isSingleMovie = isMovie && totalEpisodes <= 1;
  const primaryEpisode = resumePoint?.episode || 1;

  const viewsCount = Math.max(
    liveStats?.totalViews ?? 0,
    liveStats?.dailyViews ?? 0,
    drama.totalViews ?? 0,
    drama.dailyViews ?? 0
  );

  return (
    <section className="max-w-[1440px] mx-auto px-3 sm:px-8 pt-4 pb-20 space-y-5">
      {/* Visible Crawl-Friendly Breadcrumb */}
      <nav
        aria-label="Breadcrumb"
        className="flex flex-wrap items-center gap-1.5 text-xs text-[#A1A1AA]"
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
          {t.nav.home}
        </a>
        <ChevronRight className="w-3.5 h-3.5 opacity-60" />
        <a
          href={`${DEFAULT_SITE_ORIGIN}/provider/${getProviderRouteSlug(drama.provider)}`}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            window.dispatchEvent(
              new CustomEvent('kd:navigate-path', {
                detail: { path: `/provider/${getProviderRouteSlug(drama.provider)}` },
              })
            );
          }}
          className="text-violet-300 hover:underline transition-colors"
        >
          {formatProviderDisplayName(drama.provider)}
        </a>
        <ChevronRight className="w-3.5 h-3.5 opacity-60" />
        <span className="text-white font-medium truncate max-w-[260px] sm:max-w-md">
          {drama.title}
        </span>
      </nav>

      {/* Top Action Bar */}
      <div className="flex items-center justify-between gap-2.5">
        <a
          href={`${DEFAULT_SITE_ORIGIN}/explore`}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            onBackHome();
          }}
          className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2 rounded-full bg-[#120B24] hover:bg-[#1A1033] border border-violet-500/20 text-xs sm:text-sm font-semibold text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t.sections.backToBrowse}</span>
        </a>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => toggleLikeDrama(drama)}
            aria-label={liked ? t.player.liked : t.player.like}
            className={`inline-flex items-center gap-1.5 min-h-[42px] px-3.5 py-2 rounded-full border text-xs font-semibold transition-colors ${
              liked
                ? 'bg-fuchsia-500/20 border-fuchsia-400/60 text-fuchsia-200'
                : 'bg-[#120B24] hover:bg-[#1A1033] border-violet-500/20 text-[#E4E4E7]'
            }`}
          >
            <Heart className={`w-4 h-4 ${liked ? 'fill-current text-fuchsia-400' : ''}`} />
            <span className="tabular-nums">
              {likesCount > 0 ? likesCount.toLocaleString() : t.player.like}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShareOpen(true)}
            className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-full bg-[#120B24] hover:bg-[#1A1033] border border-violet-500/20 text-xs sm:text-sm font-semibold text-white transition-colors"
          >
            <Share2 className="w-4 h-4 cd-accent-text" />
            <span className="hidden sm:inline">
              {language === 'id' ? 'Bagikan Link Film' : t.engagement.shareDrama}
            </span>
          </button>
        </div>
      </div>

      {/* Hero Detail Card */}
      <div className="relative overflow-hidden rounded-2xl sm:rounded-3xl bg-[#0D071B] border border-violet-500/20 px-4 pt-7 pb-6 sm:px-8 sm:pt-10 sm:pb-9">
        {posterSrc && !imgFailed && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-20 blur-3xl scale-110"
            style={{
              backgroundImage: `url(${posterSrc})`,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
            }}
          />
        )}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#0D071B]/65 via-[#0D071B]/88 to-[#0D071B]"
        />

        <div className="relative z-10 max-w-3xl mx-auto flex flex-col items-center text-center">
          {/* Poster */}
          <div className="relative w-44 sm:w-52 md:w-56 aspect-[2/3] rounded-2xl overflow-hidden bg-[#120B24] ring-1 ring-violet-400/20 shadow-2xl mb-5 sm:mb-6">
            {posterSrc && !imgFailed ? (
              <img
                src={posterSrc}
                alt={buildDescriptivePosterAlt(drama.title, {
                  providerName: drama.provider,
                  isMovie,
                  genres: drama.tags,
                })}
                width={360}
                height={540}
                loading="eager"
                decoding="async"
                draggable={false}
                fetchPriority="high"
                referrerPolicy="no-referrer"
                onError={() => {
                  const retryUrl = buildPosterRecoveryUrl(
                    posterSrc,
                    effectiveProvider,
                    drama.bookId || bookId
                  );
                  if (retryUrl && retryUrl !== posterSrc) {
                    setPosterSrc(retryUrl);
                    return;
                  }
                  setImgFailed(true);
                }}
                className="w-full h-full object-cover object-top select-none"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-4 bg-gradient-to-br from-[#241342] to-[#080412]">
                <Film className="w-8 h-8 cd-accent-text opacity-70 mb-2" />
                <span className="text-xs font-semibold text-white line-clamp-3">
                  {drama.title}
                </span>
              </div>
            )}

            {drama.isVip && (
              <span className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-gradient-to-r from-violet-500 to-fuchsia-500 text-white text-[10px] font-extrabold shadow">
                <Crown className="w-3 h-3" />
                VIP
              </span>
            )}
          </div>

          {/* Badges */}
          <div className="flex flex-wrap items-center justify-center gap-2 mb-3">
            <ProviderBadge provider={drama.provider} size="sm" />
            <FreePassBadge />
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/10 border border-white/10 text-[11px] font-semibold text-[#E4E4E7] tabular-nums">
              <Layers className="w-3 h-3 text-violet-300" />
              {isSingleMovie
                ? drama.quality || t.detail.hdMovie
                : `${totalEpisodes} ${t.detail.episodeUnit}`}
            </span>
            {drama.status && (
              <span className="px-2.5 py-1 rounded-full bg-white/5 border border-white/10 text-[11px] font-medium text-[#D4D4D8]">
                {drama.status}
              </span>
            )}
            {viewsCount > 0 && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-violet-500/15 border border-violet-400/30 text-[11px] font-semibold text-violet-200 tabular-nums">
                <Flame className="w-3 h-3 text-fuchsia-400" />
                {viewsCount.toLocaleString()} {t.card.viewsUnit}
              </span>
            )}
          </div>

          {/* Title */}
          <h1 className="text-2xl sm:text-3xl md:text-4xl font-extrabold text-white tracking-tight leading-tight mb-3 select-none">
            {drama.title}
          </h1>

          {/* Genre & Topic Links */}
          <div className="flex flex-wrap justify-center gap-1.5 mb-4">
            {(drama.tags && drama.tags.length > 0
              ? drama.tags.slice(0, 8)
              : [t.detail.shortDramaTag]
            ).map((tag) => {
              const isFallbackTag = !(drama.tags && drama.tags.length > 0);
              const tagSlug = isFallbackTag ? 'drama' : slugifyDramaTitle(tag);
              return (
                <a
                  key={tag}
                  href={`${DEFAULT_SITE_ORIGIN}/genre/${encodeURIComponent(tagSlug)}`}
                  onClick={(e) => {
                    if (!onSelectTag) return;
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    onSelectTag(isFallbackTag ? 'drama' : tag);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white/5 hover:bg-white/15 border border-white/10 text-xs font-medium text-[#D4D4D8] hover:text-white transition-colors"
                >
                  <Tag className="w-3 h-3 text-violet-300" />
                  <span>{tag}</span>
                </a>
              );
            })}
          </div>

          {/* Metadata Strip */}
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-xs text-[#A1A1AA] mb-6">
            <span className="inline-flex items-center gap-1">
              <Tv className="w-3.5 h-3.5 text-violet-300" />
              {t.detail.providerLabel}:{' '}
              <a
                href={`${DEFAULT_SITE_ORIGIN}/provider/${getProviderRouteSlug(drama.provider)}`}
                className="text-white/90 hover:text-white underline-offset-4 hover:underline transition-colors"
              >
                {formatProviderDisplayName(drama.provider)}
              </a>
            </span>
            <span className="inline-flex items-center gap-1">
              <Globe className="w-3.5 h-3.5 text-violet-300" />
              {t.detail.languageLabel}:{' '}
              {hasVerifiedSubIndoLabel(drama)
                ? t.detail.subIndoLabel
                : drama.hasSubIndo === false
                  ? t.detail.originalAudio
                  : t.detail.subtitlesInPlayer}
            </span>
            <span className="inline-flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-violet-300" />
              {t.detail.durationLabel}:{' '}
              {drama.duration ||
                (isSingleMovie ? t.detail.hdMovie : t.detail.shortEpDuration)}
            </span>
            {drama.year && (
              <span className="inline-flex items-center gap-1 tabular-nums">
                <Calendar className="w-3.5 h-3.5 text-violet-300" />
                {drama.year}
              </span>
            )}
          </div>

          {/* Primary Actions */}
          <div className="w-full flex flex-col sm:flex-row sm:flex-wrap items-center justify-center gap-2.5 sm:gap-3 mb-6">
            <button
              type="button"
              onClick={() =>
                onPlayEpisode(
                  drama,
                  primaryEpisode,
                  effectiveEpisodes,
                  resumePoint?.currentTime
                )
              }
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[48px] px-7 py-3 rounded-full cd-accent-bg text-sm font-bold text-white shadow-xl hover:brightness-110 transition-all"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>
                {resumePoint && !isSingleMovie
                  ? `${t.sections.resumeEp} ${resumePoint.episode}`
                  : isSingleMovie
                    ? t.hero.playNow
                    : `${t.detail.watchPrefix} ${formatEpisodeNumberLabel(1, t, language)}`}
              </span>
            </button>

            {!isSingleMovie && totalEpisodes > primaryEpisode && (
              <a
                href={`${DEFAULT_SITE_ORIGIN}${getWatchPath(
                  drama.bookId,
                  drama.title,
                  drama.provider,
                  drama.slug,
                  primaryEpisode + 1
                )}`}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  onPlayEpisode(drama, primaryEpisode + 1, effectiveEpisodes);
                }}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[48px] px-5 py-3 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-xs sm:text-sm font-semibold text-white transition-colors"
              >
                <span>
                  {language === 'id'
                    ? `Episode Berikutnya: Ep ${primaryEpisode + 1}`
                    : `Next Episode: Ep ${primaryEpisode + 1}`}
                </span>
                <ChevronRight className="w-4 h-4 text-violet-300" />
              </a>
            )}

            <div className="grid grid-cols-2 gap-2.5 w-full sm:w-auto sm:flex">
              <button
                type="button"
                onClick={() => toggleMyList(drama)}
                className={`inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-3 rounded-full border text-xs sm:text-sm font-semibold transition-colors ${
                  saved
                    ? 'bg-violet-500/20 border-violet-400 text-violet-200'
                    : 'bg-white/10 hover:bg-white/15 border-white/15 text-white'
                }`}
              >
                {saved ? (
                  <Check className="w-4 h-4" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
                <span>{saved ? t.hero.inList : t.hero.addToList}</span>
              </button>

              <button
                type="button"
                onClick={() => setShareOpen(true)}
                className="inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-3 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-xs sm:text-sm font-semibold text-white transition-colors"
              >
                <Share2 className="w-4 h-4 text-violet-300" />
                <span>
                  {language === 'id' ? 'Bagikan Link Film' : t.engagement.shareDrama}
                </span>
              </button>
            </div>

            <a
              href={buildTelegramDramaDeepLink({
                bookId: drama.bookId || bookId,
                episodeNumber: primaryEpisode,
                referralCode: userReferralCode,
              })}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-3 rounded-full bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-xs sm:text-sm font-semibold text-sky-200 transition-colors"
            >
              <Send className="w-4 h-4 text-sky-300" />
              <span>
                {language === 'id'
                  ? 'Buka di Telegram Mini App'
                  : 'Open in Telegram Mini App'}
              </span>
            </a>
          </div>

          {/* Star Rating Row */}
          <div className="flex flex-wrap items-center justify-center gap-2 mb-6 text-xs text-[#A1A1AA]">
            <span>{t.engagement.rateTitle}:</span>
            <div className="flex items-center gap-1">
              {[1, 2, 3, 4, 5].map((star) => {
                const active = (hoverStar || userRating) >= star;
                return (
                  <button
                    key={star}
                    type="button"
                    onMouseEnter={() => setHoverStar(star)}
                    onMouseLeave={() => setHoverStar(0)}
                    onClick={() => setDramaRating(drama.bookId, drama.provider, star)}
                    aria-label={`${t.engagement.rateTitle}: ${star}/5`}
                    className="p-1 rounded hover:scale-110 transition-transform"
                  >
                    <Star
                      className={`w-4 h-4 ${
                        active
                          ? 'fill-violet-400 text-violet-400'
                          : 'text-[#52525B]'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
            <span className="text-[11px] text-violet-300 font-semibold">
              {userRating > 0 ? `${userRating}/5` : t.engagement.tapToRate}
            </span>
          </div>

          {/* Synopsis & Credits */}
          <div className="w-full rounded-2xl bg-[#120B24]/75 border border-violet-500/20 p-4 sm:p-6 space-y-3 text-left select-none">
            <h2 className="text-xs font-bold uppercase tracking-wider text-violet-300">
              {t.detail.synopsis}
            </h2>
          {(() => {
            const cleanedSynopsis = cleanSynopsis(drama.description);
            const castList =
              drama.actors && drama.actors.length > 0
                ? drama.actors
                : drama.protagonist
                  ? drama.protagonist
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean)
                  : undefined;
            const summaryInput = {
              title: drama.title,
              slug: drama.slug,
              providerName: drama.provider,
              description: cleanedSynopsis,
              genres: drama.tags,
              episodeCount: totalEpisodes,
              status: drama.status,
              year: drama.year,
              area: drama.area,
              director: drama.director,
              cast: castList,
              isMovie: isSingleMovie,
              hasVerifiedSubIndo: drama.hasSubIndo,
            };
            const isIndonesianMode = language === 'id';
            const persistedIdSummary =
              isIndonesianMode &&
              typeof drama.seoSummaryId === 'string' &&
              drama.seoSummaryId.trim().length > 0 &&
              !detectDirtyText(drama.seoSummaryId).dirty
                ? drama.seoSummaryId.trim()
                : '';
            const showIdSummary =
              isIndonesianMode &&
              (isPredominantlyEnglishDramaMetadata({
                title: drama.title,
                description: cleanedSynopsis,
                tags: drama.tags,
                protagonist: drama.protagonist,
                area: drama.area,
              }) ||
                (!cleanedSynopsis && Boolean(persistedIdSummary)));
            const generatedIdSummary = showIdSummary
              ? buildUniqueIndonesianDetailSummary(summaryInput)
              : null;
            const idSummary = showIdSummary
              ? persistedIdSummary
                ? {
                    heading:
                      generatedIdSummary?.heading ||
                      `Ringkasan & Info Drama ${drama.title}`,
                    paragraphs: persistedIdSummary
                      .split(/\n{2,}/)
                      .map((p) => p.trim())
                      .filter(Boolean),
                  }
                : generatedIdSummary
              : null;
            const nonIdSummary = !isIndonesianMode
              ? buildUniqueEnglishDetailSummary(summaryInput)
              : null;
            const contextualSummary = idSummary || nonIdSummary;
            return (
              <>
                <p className="ld-description text-[13.5px] sm:text-[15px] text-[#E4E4E7]">
                  {cleanedSynopsis ||
                    `${drama.title} (${formatProviderDisplayName(drama.provider)}) — ${t.detail.tapToStartEp1}`}
                </p>
                {contextualSummary && (
                  <section
                    className={`${isIndonesianMode ? 'kd-id-summary' : 'kd-context-summary'} pt-3 border-t border-white/10 space-y-2`}
                    aria-label={t.detail.contextualSummaryAria}
                  >
                    <h3 className="text-[13px] sm:text-sm font-bold text-violet-200 tracking-tight">
                      {contextualSummary.heading}
                    </h3>
                    {contextualSummary.paragraphs.map((p, idx) => (
                      <p
                        key={idx}
                        className="ld-description text-[13.5px] sm:text-[15px] text-[#D4D4E0]"
                      >
                        {p}
                      </p>
                    ))}
                  </section>
                )}
              </>
            );
          })()}

            {(drama.director ||
              drama.protagonist ||
              (drama.actors && drama.actors.length > 0)) && (
              <div className="pt-2.5 border-t border-white/10 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[13px] text-[#C4C2D2] leading-relaxed">
                {drama.director && (
                  <p>
                    <span className="text-white font-semibold">
                      {t.detail.director}:{' '}
                    </span>
                    {drama.director}
                  </p>
                )}
                {(drama.protagonist || (drama.actors && drama.actors.length > 0)) && (
                  <p className="inline-flex items-start gap-1">
                    <Users className="w-3.5 h-3.5 text-violet-300 shrink-0 mt-0.5" />
                    <span>
                      <span className="text-white font-semibold">
                        {t.detail.cast}:{' '}
                      </span>
                      {drama.actors && drama.actors.length > 0
                        ? drama.actors.slice(0, 6).join(', ')
                        : drama.protagonist}
                    </span>
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>



      {/* HilltopAds — setelah detail, sebelum daftar episode */}
      <div
        ref={hilltopAdRef}
        aria-label="Iklan"
        className="rounded-2xl sm:rounded-3xl bg-[#120B24] border border-white/10 overflow-hidden min-h-[90px] flex items-center justify-center"
      />

      {/* Episode List */}
      <div className="rounded-2xl sm:rounded-3xl bg-[#120B24] border border-violet-500/20 p-4 sm:p-8 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base sm:text-lg font-extrabold text-white flex items-center gap-2">
            <Layers className="w-4 h-4 cd-accent-text" />
            <span>
              {t.player.episodes} ({totalEpisodes})
            </span>
          </h2>
          {episodesLoading && (
            <span className="text-xs text-[#A1A1AA]">{t.sections.loading}</span>
          )}
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 gap-2.5">
          {effectiveEpisodes.map((ep) => {
            const isWatched = watchedSet.has(ep.episodeNumber);
            const isResume = resumePoint?.episode === ep.episodeNumber;
            const isLocked =
              Boolean(drama.isVip && ep.isVipLocked) &&
              !isEpisodeUnlocked(drama.bookId, drama.provider, ep.episodeNumber);

            return (
              <a
                key={ep.chapterId || ep.episodeNumber}
                href={`${DEFAULT_SITE_ORIGIN}${getWatchPath(
                  drama.bookId,
                  drama.title,
                  drama.provider,
                  drama.slug,
                  ep.episodeNumber
                )}`}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  onPlayEpisode(drama, ep.episodeNumber, effectiveEpisodes);
                }}
                className={`relative min-h-[54px] px-3 py-2 rounded-xl border text-xs font-bold flex flex-col items-center justify-center gap-0.5 transition-all ${
                  isResume
                    ? 'cd-accent-bg border-[var(--cd-accent)] text-white shadow-md'
                    : isWatched
                      ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-200 hover:border-emerald-400'
                      : 'bg-[#1A1033] border-violet-500/20 text-white hover:border-[var(--cd-accent)] hover:bg-[#241646]'
                }`}
              >
                <span className="tabular-nums">
                  {isSingleMovie
                    ? t.detail.hdMovie
                    : formatEpisodeNumberLabel(ep.episodeNumber, t, language)}
                </span>
                {isLocked && (
                  <span className="inline-flex items-center gap-0.5 text-[9px] text-fuchsia-300">
                    <Lock className="w-2.5 h-2.5" />
                    VIP
                  </span>
                )}
              </a>
            );
          })}
        </div>
      </div>

      {/* Related Dramas */}
      {relatedItems.length > 0 && (
        <div className="space-y-4 pt-2">
          <h2 className="text-base sm:text-xl font-extrabold text-white px-1">
            {t.detail.relatedDramasTitle}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-5">
            {relatedItems.map((item) => (
              <DramaCard
                key={`${item.provider}:${item.bookId}`}
                drama={item}
                fluid
                isSaved={isDramaSaved(item.bookId, item.provider)}
                onSelect={onSelectDrama}
                onQuickPlay={(d) => onPlayEpisode(d, 1)}
                onToggleMyList={toggleMyList}
              />
            ))}
          </div>
        </div>
      )}

      {/* Crawlable Catalog Navigation Strip */}
      <nav
        aria-label={t.detail.catalogNavAria}
        className="rounded-2xl bg-[#120B24] border border-violet-500/20 p-4 flex flex-wrap items-center gap-2 text-xs"
      >
        <span className="text-[#A1A1AA] font-semibold mr-1">
          {t.detail.explorePrefix}
        </span>
        {[
          { href: '/latest', label: t.sections.newReleases },
          { href: '/trending', label: t.nav.trending },
          { href: '/explore', label: t.nav.explore },
          { href: '/providers', label: t.nav.providers },
          {
            href: `/provider/${getProviderRouteSlug(drama.provider)}`,
            label: formatProviderDisplayName(drama.provider),
          },
        ].map((navLink) => (
          <a
            key={navLink.href}
            href={`${DEFAULT_SITE_ORIGIN}${navLink.href}`}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              window.dispatchEvent(
                new CustomEvent('kd:navigate-path', { detail: { path: navLink.href } })
              );
            }}
            className="px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/15 border border-white/10 text-[#E4E4E7] hover:text-white transition-colors"
          >
            {navLink.label}
          </a>
        ))}
      </nav>

      <ShareDramaModal
        open={shareOpen}
        drama={drama}
        episodeNumber={primaryEpisode}
        onClose={() => setShareOpen(false)}
      />
    </section>
  );
};
