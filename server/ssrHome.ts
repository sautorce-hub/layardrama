import React from 'react';
import { renderToString } from 'react-dom/server';
import {
  SsrHomeShell,
  type SsrHomeCardItem,
  type SsrHomeLinkItem,
  type SsrHomeShellProps,
} from '../src/components/SsrHomeShell.ts';
import {
  DEFAULT_SITE_ORIGIN,
  formatProviderDisplayName,
  getDictionary,
  getLocalizedSubMenuLabel,
} from '../src/i18n/helpers.ts';
import { getProviderRouteSlug } from '../src/constants/providerLogos.ts';
import {
  CURATED_PROGRAMMATIC_PAGES,
  KEYWORD_SUBMENU_PAGES,
} from '../src/utils/programmaticSeo.ts';
import {
  HOME_EDITORIAL_INTRO_ID,
  HOME_EDITORIAL_SPOTLIGHTS,
  cleanSeoDescription,
  findMatchingCatalogItem,
  resolveCanonicalDramaSlug,
} from '../src/utils/seo.ts';
import { toBrowserPosterUrl } from '../src/utils/posterUrl.ts';
import type { LanguageCode } from '../src/types/drama.ts';
import type {
  CachedDramaItem,
  HomeCatalogPayload,
  HomeLangCode,
} from './homeCache.ts';

export interface SsrHomeFeaturedInput {
  dramas: Array<{
    title: string;
    slug: string;
    provider: string;
    bookId?: string;
    cover?: string;
    description?: string;
    chapterCount?: number;
    tags?: string[];
    isVip?: boolean;
  }>;
  movies: Array<{
    title: string;
    slug: string;
    provider: string;
  }>;
  spotlightCandidates?: Array<{
    title: string;
    slug: string;
    provider: string;
  }>;
}

const HOME_COPY_MAP: Record<
  LanguageCode,
  {
    h1: string;
    home: string;
    explore: string;
    movies: string;
    providers: string;
    trending: string;
    latest: string;
    vip: string;
    allProviders: string;
    watchNow: string;
    details: string;
    popularProviders: string;
    curatedGenres: string;
    popularTitle: string;
    catalogTitle: string;
    trendingSectionTitle: string;
    episodesLabel: string;
    page2Label: string;
    searchLabel: string;
  }
> = {
  id: {
    h1: 'LayarDrama — Nonton Drama Pendek, Serial Asia & Film Sub Indo Gratis Tanpa Iklan',
    home: 'Beranda LayarDrama',
    explore: 'Jelajahi Semua Drama',
    movies: 'Film & Serial HD',
    providers: 'Direktori Provider',
    trending: 'Drama Trending',
    latest: 'Rilis Terbaru',
    vip: 'Koleksi VIP',
    allProviders: 'Semua',
    watchNow: 'Tonton Sekarang',
    details: 'Detail & Sinopsis',
    popularProviders: 'Platform & Provider Populer',
    curatedGenres: 'Streaming Drama Asia, Genre & Koleksi Pilihan',
    popularTitle: 'Nonton Drama Pendek Sub Indo & Film Populer di LayarDrama',
    catalogTitle: 'Katalog Pilihan LayarDrama',
    trendingSectionTitle: 'Trending Hari Ini',
    episodesLabel: 'Episode',
    page2Label: 'Halaman 2',
    searchLabel: 'Cari drama...',
  },
  en: {
    h1: 'LayarDrama — Watch Short Dramas, Asian Series & HD Movies Ad-Free',
    home: 'LayarDrama Home',
    explore: 'Explore All Dramas',
    movies: 'HD Movies & Cinema',
    providers: 'Providers Directory',
    trending: 'Trending Short Dramas',
    latest: 'Latest Releases',
    vip: 'VIP Selection',
    allProviders: 'All',
    watchNow: 'Watch Now',
    details: 'Details',
    popularProviders: 'Popular Drama Providers',
    curatedGenres: 'Curated Genres & Collections',
    popularTitle: 'Popular Short Dramas & Movies on LayarDrama',
    catalogTitle: 'Featured LayarDrama Catalog',
    trendingSectionTitle: 'Trending Today',
    episodesLabel: 'Episodes',
    page2Label: 'Page 2',
    searchLabel: 'Search dramas...',
  },
  cn: {
    h1: 'LayarDrama — 免费无广告高清观看热门竖屏短剧、亚洲剧集与院线电影',
    home: 'LayarDrama 首页',
    explore: '探索全部短剧',
    movies: '高清电影与剧集',
    providers: '片源平台大全',
    trending: '今日热播榜单',
    latest: '最新上线',
    vip: 'VIP 尊享专区',
    allProviders: '全部',
    watchNow: '立即观看',
    details: '剧集详情',
    popularProviders: '热门短剧片源平台',
    curatedGenres: '精选题材与合集',
    popularTitle: 'LayarDrama 热门短剧与电影推荐',
    catalogTitle: '精选短剧片库',
    trendingSectionTitle: '今日热播榜单',
    episodesLabel: '集',
    page2Label: '第2页',
    searchLabel: '搜索短剧...',
  },
  vi: {
    h1: 'LayarDrama — Xem Phim Ngắn Dọc, Phim Bộ Châu Á & Phim Lẻ HD Miễn Phí',
    home: 'Trang chủ LayarDrama',
    explore: 'Khám phá Tất cả Phim',
    movies: 'Phim Chiếu Rạp HD',
    providers: 'Danh bạ Nguồn phim',
    trending: 'Phim Ngắn Thịnh Hành',
    latest: 'Mới Phát Hành',
    vip: 'Tuyển chọn VIP',
    allProviders: 'Tất cả',
    watchNow: 'Xem Ngay',
    details: 'Chi tiết',
    popularProviders: 'Nền tảng Phim Ngắn Phổ biến',
    curatedGenres: 'Thể loại & Bộ sưu tập Chọn lọc',
    popularTitle: 'Phim Ngắn & Phim Lẻ Nổi Bật trên LayarDrama',
    catalogTitle: 'Danh mục Chọn lọc',
    trendingSectionTitle: 'Thịnh hành Hôm nay',
    episodesLabel: 'Tập',
    page2Label: 'Trang 2',
    searchLabel: 'Tìm phim...',
  },
  es: {
    h1: 'LayarDrama — Ver Dramas Cortos, Series Asiáticas y Películas HD Sin Anuncios',
    home: 'Inicio LayarDrama',
    explore: 'Explorar Todos los Dramas',
    movies: 'Películas y Cine HD',
    providers: 'Directorio de Plataformas',
    trending: 'Dramas en Tendencia',
    latest: 'Últimos Estrenos',
    vip: 'Selección VIP',
    allProviders: 'Todos',
    watchNow: 'Ver Ahora',
    details: 'Detalles',
    popularProviders: 'Plataformas Populares de Dramas',
    curatedGenres: 'Géneros y Colecciones Destacadas',
    popularTitle: 'Dramas Cortos y Películas Populares en LayarDrama',
    catalogTitle: 'Catálogo Destacado',
    trendingSectionTitle: 'Tendencias de Hoy',
    episodesLabel: 'Episodios',
    page2Label: 'Página 2',
    searchLabel: 'Buscar dramas...',
  },
  pt: {
    h1: 'LayarDrama — Assistir Dramas Curtos, Séries Asiáticas e Filmes em HD Grátis Sem Anúncios',
    home: 'Início LayarDrama',
    explore: 'Explorar Todos os Dramas',
    movies: 'Filmes e Cinema em HD',
    providers: 'Diretório de Plataformas',
    trending: 'Dramas em Alta',
    latest: 'Últimos Lançamentos',
    vip: 'Seleção VIP',
    allProviders: 'Todos',
    watchNow: 'Assistir Agora',
    details: 'Detalhes',
    popularProviders: 'Plataformas Populares de Dramas',
    curatedGenres: 'Gêneros e Coleções em Destaque',
    popularTitle: 'Dramas Curtos e Filmes Populares no LayarDrama',
    catalogTitle: 'Catálogo em Destaque',
    trendingSectionTitle: 'Em Alta Hoje',
    episodesLabel: 'Episódios',
    page2Label: 'Página 2',
    searchLabel: 'Buscar dramas...',
  },
  ko: {
    h1: 'LayarDrama — 숏드라마, 아시아 시리즈 및 HD 영화 광고 없이 무료 감상',
    home: 'LayarDrama 홈',
    explore: '전체 드라마 탐색',
    movies: 'HD 영화 & 시네마',
    providers: '플랫폼 디렉터리',
    trending: '인기 숏드라마',
    latest: '최신 공개작',
    vip: 'VIP 셀렉션',
    allProviders: '전체',
    watchNow: '지금 시청',
    details: '상세 정보',
    popularProviders: '인기 드라마 플랫폼',
    curatedGenres: '추천 장르 & 컬렉션',
    popularTitle: 'LayarDrama 인기 숏드라마 & 영화',
    catalogTitle: '추천 카탈로그',
    trendingSectionTitle: '오늘의 인기작',
    episodesLabel: '화',
    page2Label: '2페이지',
    searchLabel: '드라마 검색...',
  },
  ja: {
    h1: 'LayarDrama — ショートドラマ・アジアドラマ・HD映画を広告なしで無料視聴',
    home: 'LayarDrama ホーム',
    explore: 'すべてのドラマを探す',
    movies: 'HD映画＆シネマ',
    providers: '配信元一覧',
    trending: '人気ショートドラマ',
    latest: '新着リリース',
    vip: 'VIPセレクション',
    allProviders: 'すべて',
    watchNow: '今すぐ視聴',
    details: '作品詳細',
    popularProviders: '人気のドラマ配信元',
    curatedGenres: '注目ジャンル＆特集',
    popularTitle: 'LayarDrama 人気のショートドラマ＆映画',
    catalogTitle: '注目カタログ',
    trendingSectionTitle: '今日のトレンド',
    episodesLabel: '話',
    page2Label: '2ページ',
    searchLabel: 'ドラマを検索...',
  },
  th: {
    h1: 'LayarDrama — ดูมินิซีรีส์แนวตั้ง ซีรีส์เอเชีย และหนัง HD ฟรีไม่มีโฆษณา',
    home: 'หน้าแรก LayarDrama',
    explore: 'สำรวจซีรีส์ทั้งหมด',
    movies: 'ภาพยนตร์ HD',
    providers: 'รวมแพลตฟอร์ม',
    trending: 'มินิซีรีส์ยอดนิยม',
    latest: 'มาใหม่ล่าสุด',
    vip: 'คอลเลกชัน VIP',
    allProviders: 'ทั้งหมด',
    watchNow: 'ดูเลย',
    details: 'รายละเอียด',
    popularProviders: 'แพลตฟอร์มซีรีส์ยอดนิยม',
    curatedGenres: 'แนวเรื่องและคอลเลกชันแนะนำ',
    popularTitle: 'มินิซีรีส์และภาพยนตร์ยอดนิยมบน LayarDrama',
    catalogTitle: 'แคตตาล็อกแนะนำ',
    trendingSectionTitle: 'มาแรงวันนี้',
    episodesLabel: 'ตอน',
    page2Label: 'หน้า 2',
    searchLabel: 'ค้นหาซีรีส์...',
  },
  ar: {
    h1: 'LayarDrama — شاهد الدراما القصيرة العمودية والمسلسلات الآسيوية وأفلام HD مجانًا بدون إعلانات',
    home: 'الرئيسية LayarDrama',
    explore: 'استكشف كل الدراما',
    movies: 'أفلام HD',
    providers: 'كل المنصات',
    trending: 'الدراما القصيرة الرائجة',
    latest: 'أحدث الإصدارات',
    vip: 'مجموعة VIP',
    allProviders: 'الكل',
    watchNow: 'شاهد الآن',
    details: 'التفاصيل',
    popularProviders: 'منصات الدراما الرائجة',
    curatedGenres: 'الأنواع والمجموعات المختارة',
    popularTitle: 'الدراما القصيرة والأفلام الرائجة على LayarDrama',
    catalogTitle: 'الكتالوج المميز',
    trendingSectionTitle: 'رائج اليوم',
    episodesLabel: 'حلقة',
    page2Label: 'الصفحة 2',
    searchLabel: 'ابحث عن الدراما...',
  },
  ms: {
    h1: 'LayarDrama — Tonton Drama Pendek, Siri Asia & Filem HD Tanpa Iklan',
    home: 'Utama LayarDrama',
    explore: 'Teroka Semua Drama',
    movies: 'Filem & Pawagam HD',
    providers: 'Direktori Platform',
    trending: 'Drama Pendek Trending',
    latest: 'Keluaran Terkini',
    vip: 'Pilihan VIP',
    allProviders: 'Semua',
    watchNow: 'Tonton Sekarang',
    details: 'Butiran',
    popularProviders: 'Platform Drama Popular',
    curatedGenres: 'Genre & Koleksi Pilihan',
    popularTitle: 'Drama Pendek & Filem Popular di LayarDrama',
    catalogTitle: 'Katalog Pilihan',
    trendingSectionTitle: 'Trending Hari Ini',
    episodesLabel: 'Episod',
    page2Label: 'Halaman 2',
    searchLabel: 'Cari drama...',
  },
  tl: {
    h1: 'LayarDrama — Manood ng Short Dramas, Asian Series at HD Movies Nang Walang Ads',
    home: 'LayarDrama Home',
    explore: 'Mag-explore ng Lahat ng Drama',
    movies: 'HD Movies at Cinema',
    providers: 'Direktoryo ng Platform',
    trending: 'Trending Short Dramas',
    latest: 'Pinakabagong Labas',
    vip: 'VIP Selection',
    allProviders: 'Lahat',
    watchNow: 'Panoorin Ngayon',
    details: 'Detalye',
    popularProviders: 'Sikat na Drama Platforms',
    curatedGenres: 'Mga Piling Genre at Koleksyon',
    popularTitle: 'Sikat na Short Dramas at Pelikula sa LayarDrama',
    catalogTitle: 'Tampok na Katalogo',
    trendingSectionTitle: 'Trending Ngayon',
    episodesLabel: 'Episode',
    page2Label: 'Pahina 2',
    searchLabel: 'Maghanap ng drama...',
  },
};

const TOP_PROVIDERS = [
  { name: 'DramaBox V2', slug: 'dramaboxv2' },
  { name: 'NetShort', slug: 'netshort' },
  { name: 'MeloLo V2', slug: 'melolov2' },
  { name: 'AnyReel', slug: 'anyreel' },
  { name: 'ReelShort V2', slug: 'reelshortv2' },
  { name: 'GoodShort', slug: 'goodshort' },
  { name: 'DramaWave', slug: 'dramawave' },
  { name: 'FreeReels', slug: 'freereels' },
  { name: 'AnimeX', slug: 'animex' },
  { name: 'FlickReels', slug: 'flickreels' },
  { name: 'ShortMax', slug: 'shortmax' },
  { name: 'FlexTV', slug: 'flextv' },
];

function cleanStr(val: unknown, fallback = ''): string {
  return typeof val === 'string' && val.trim() ? val.trim() : fallback;
}

function toHomeFeedLang(lang: LanguageCode): HomeLangCode {
  if (lang === 'id' || lang === 'cn' || lang === 'vi') return lang;
  return 'en';
}

function normalizeCandidateToCachedDrama(
  raw: Record<string, unknown>,
  rank?: number
): CachedDramaItem | null {
  const title = cleanStr(raw.title ?? raw.bookName);
  const bookId = cleanStr(raw.bookId ?? raw.drama_id ?? raw.id);
  const provider = cleanStr(raw.provider, 'DramaBoxV2');
  if (!title || !bookId) return null;

  const slug = resolveCanonicalDramaSlug({
    title,
    slug: cleanStr(raw.slug),
    bookId,
    provider,
  });
  const rawCover = cleanStr(raw.cover ?? raw.poster ?? raw.coverHz);
  const cover = rawCover
    ? toBrowserPosterUrl(rawCover, provider, { bookId })
    : '';
  const description = cleanSeoDescription(
    cleanStr(raw.description ?? raw.synopsis)
  );
  const chapterCount = Math.max(
    1,
    Number(raw.chapterCount ?? raw.chapter_count ?? raw.episodes) || 1
  );
  const tags = Array.isArray(raw.tags)
    ? raw.tags.map((t) => cleanStr(t)).filter(Boolean)
    : Array.isArray(raw.genres)
      ? raw.genres.map((t) => cleanStr(t)).filter(Boolean)
      : [];

  return {
    id: bookId,
    bookId,
    title,
    slug,
    cover,
    description,
    chapterCount,
    episodes: chapterCount,
    tags,
    isVip: Boolean(raw.isVip ?? raw.is_vip),
    provider,
    ...(typeof rank === 'number' ? { rank } : {}),
  };
}

export function buildFallbackInitialHomePayload(
  ssrLang: LanguageCode,
  candidates: Array<Record<string, unknown>>
): HomeCatalogPayload | null {
  const deduped: CachedDramaItem[] = [];
  const seen = new Set<string>();
  for (const raw of candidates) {
    const item = normalizeCandidateToCachedDrama(raw);
    if (!item) continue;
    const key = `${item.provider}:${item.bookId}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
    if (deduped.length >= 40) break;
  }

  if (deduped.length === 0) return null;

  const withCovers = deduped.filter((d) => Boolean(d.cover));
  const spotlightPool = withCovers.length > 0 ? withCovers : deduped;
  const heroSpotlights = spotlightPool.slice(0, 6);
  const trendingTop = deduped.slice(0, 12).map((d, idx) => ({
    ...d,
    rank: idx + 1,
  }));
  const hotReleases = deduped.slice(0, 14);
  const catalogGrid = deduped.slice(0, 28);
  const providerCounts: Record<string, number> = {};
  for (const d of deduped) {
    providerCounts[d.provider] = (providerCounts[d.provider] || 0) + 1;
  }

  const now = Date.now();
  return {
    lang: toHomeFeedLang(ssrLang),
    provider: 'All',
    heroSpotlights,
    trendingTop,
    hotReleases,
    catalogGrid,
    providerCounts,
    updatedAt: now,
    expiresAt: now + 60_000,
    cached: true,
    stale: true,
    source: 'database-cache',
    storage: 'memory',
  };
}

function toShellCardItem(
  raw: {
    title?: string;
    slug?: string;
    provider?: string;
    bookId?: string;
    cover?: string;
    description?: string;
    chapterCount?: number;
    tags?: string[];
    isVip?: boolean;
    rank?: number;
  },
  siteOrigin: string
): SsrHomeCardItem | null {
  const title = cleanStr(raw.title);
  if (!title) return null;
  const provider = cleanStr(raw.provider, 'DramaBoxV2');
  const slug = resolveCanonicalDramaSlug({
    title,
    slug: cleanStr(raw.slug),
    bookId: cleanStr(raw.bookId),
    provider,
  });
  const provSlug = getProviderRouteSlug(provider);
  const encodedSlug = encodeURIComponent(slug);
  const cover = raw.cover
    ? toBrowserPosterUrl(raw.cover, provider, { bookId: raw.bookId })
    : '';
  return {
    title,
    href: `${siteOrigin}/${provSlug}/detail/${encodedSlug}`,
    watchHref: `${siteOrigin}/${provSlug}/watch/${encodedSlug}?ep=1`,
    cover,
    description: cleanSeoDescription(cleanStr(raw.description)).slice(0, 140),
    providerLabel: formatProviderDisplayName(provider),
    chapterCount: Math.max(0, Number(raw.chapterCount) || 0),
    tags: Array.isArray(raw.tags) ? raw.tags.slice(0, 3) : [],
    isVip: Boolean(raw.isVip),
    ...(typeof raw.rank === 'number' ? { rank: raw.rank } : {}),
  };
}

export function buildSsrHomeShellProps(
  ssrLang: LanguageCode,
  description: string,
  featured?: SsrHomeFeaturedInput,
  initialHome?: HomeCatalogPayload | null
): SsrHomeShellProps {
  const siteOrigin = DEFAULT_SITE_ORIGIN;
  const copy = HOME_COPY_MAP[ssrLang] || HOME_COPY_MAP.en;
  const ssrDict = getDictionary(ssrLang);

  const heroSource =
    initialHome?.heroSpotlights?.[0] ||
    initialHome?.trendingTop?.[0] ||
    featured?.dramas?.find((d) => Boolean(d.cover)) ||
    featured?.dramas?.[0] ||
    null;

  const heroItem = heroSource ? toShellCardItem(heroSource, siteOrigin) : null;

  const trendingSource =
    (initialHome?.trendingTop?.length ?? 0) > 0
      ? initialHome!.trendingTop
      : (featured?.dramas ?? []).slice(0, 12);
  const trendingItems: SsrHomeCardItem[] = [];
  const seenTrending = new Set<string>();
  for (let i = 0; i < trendingSource.length; i += 1) {
    const card = toShellCardItem(
      { ...trendingSource[i], rank: i + 1 },
      siteOrigin
    );
    if (!card || seenTrending.has(card.href)) continue;
    seenTrending.add(card.href);
    trendingItems.push(card);
  }

  const catalogSource =
    (initialHome?.catalogGrid?.length ?? 0) > 0
      ? initialHome!.catalogGrid
      : (initialHome?.hotReleases?.length ?? 0) > 0
        ? initialHome!.hotReleases
        : (featured?.dramas ?? []).slice(0, 20);
  const catalogItems: SsrHomeCardItem[] = [];
  const seenCatalog = new Set<string>();
  for (const raw of catalogSource) {
    const card = toShellCardItem(raw, siteOrigin);
    if (!card || seenCatalog.has(card.href)) continue;
    seenCatalog.add(card.href);
    catalogItems.push(card);
    if (catalogItems.length >= 20) break;
  }

  const dramaLinks: SsrHomeLinkItem[] = (featured?.dramas ?? [])
    .slice(0, 72)
    .map((d) => ({
      title: cleanStr(d.title),
      href: `${siteOrigin}/${getProviderRouteSlug(d.provider)}/detail/${encodeURIComponent(d.slug)}`,
      providerLabel: formatProviderDisplayName(d.provider),
    }))
    .filter((d) => Boolean(d.title));

  const movieLinks: SsrHomeLinkItem[] = (featured?.movies ?? [])
    .slice(0, 12)
    .map((m) => ({
      title: cleanStr(m.title),
      href: `${siteOrigin}/movie/detail/${encodeURIComponent(m.slug)}`,
      providerLabel: m.provider,
    }))
    .filter((m) => Boolean(m.title));

  const genreLinks = CURATED_PROGRAMMATIC_PAGES.slice(0, 8).map((g) => ({
    slug: g.slug,
    label: getLocalizedSubMenuLabel(g.slug, ssrDict, g.label),
  }));

  const subMenuLinks = KEYWORD_SUBMENU_PAGES.map((k) => ({
    slug: k.slug,
    label: getLocalizedSubMenuLabel(k.slug, ssrDict, k.label),
  }));

  const spotlightPool = [
    ...(featured?.dramas ?? []),
    ...(featured?.spotlightCandidates ?? []),
  ];
  const editorialHeading =
    ssrLang === 'id'
      ? {
          heading: HOME_EDITORIAL_INTRO_ID.heading,
          subheading: HOME_EDITORIAL_INTRO_ID.subheading,
          description: HOME_EDITORIAL_INTRO_ID.description,
        }
      : null;

  const editorialSpotlights =
    ssrLang === 'id'
      ? HOME_EDITORIAL_SPOTLIGHTS.map((item) => {
          const matched = findMatchingCatalogItem(item.title, spotlightPool);
          const href = matched
            ? `${siteOrigin}/${getProviderRouteSlug(matched.provider)}/detail/${encodeURIComponent(matched.slug)}`
            : `${siteOrigin}/explore?q=${encodeURIComponent(item.title)}`;
          return {
            title: item.title,
            description: item.description,
            href,
          };
        })
      : [];

  return {
    lang: ssrLang,
    siteOrigin,
    h1: copy.h1,
    description: cleanStr(description),
    labels: {
      home: copy.home,
      explore: copy.explore,
      movies: copy.movies,
      providers: copy.providers,
      trending: copy.trending,
      latest: copy.latest,
      vip: copy.vip,
      allProviders: copy.allProviders,
      watchNow: copy.watchNow,
      details: copy.details,
      popularProviders: copy.popularProviders,
      curatedGenres: copy.curatedGenres,
      subMenuTitle:
        ssrLang === 'id'
          ? 'Sub-Menu Kategori Nonton Drama Pendek & Drama Pendek Sub Indo'
          : ssrDict.subMenu.popularTitle,
      popularTitle: copy.popularTitle,
      catalogTitle: copy.catalogTitle,
      trendingSectionTitle: copy.trendingSectionTitle,
      episodesLabel: copy.episodesLabel,
      page2Label: copy.page2Label,
      searchLabel: copy.searchLabel,
    },
    heroItem,
    trendingItems,
    catalogItems,
    dramaLinks,
    movieLinks,
    providerLinks: TOP_PROVIDERS,
    genreLinks,
    subMenuLinks,
    editorialHeading,
    editorialSpotlights,
  };
}

export function renderSsrHomeShellMarkup(props: SsrHomeShellProps): string {
  return renderToString(React.createElement(SsrHomeShell, props));
}

export function injectHomePreloadsIntoHtml(html: string): string {
  const preloads: string[] = [];
  const cssMatch = html.match(
    /<link\b([^>]*rel=["']stylesheet["'][^>]*)href=["']([^"']*\/assets\/[^"']+\.css)["']([^>]*)>/i
  );
  if (cssMatch?.[2] && !html.includes(`rel="preload" as="style"`)) {
    const hasCrossOrigin = /\bcrossorigin\b/i.test(`${cssMatch[1] || ''} ${cssMatch[3] || ''}`);
    preloads.push(
      `<link rel="preload" as="style"${hasCrossOrigin ? ' crossorigin' : ''} href="${cssMatch[2]}" />`
    );
  }
  const entryJsMatch = html.match(
    /<script\b[^>]*type=["']module["'][^>]*src=["']([^"']*\/assets\/[^"']+\.js)["'][^>]*>/i
  );
  if (
    entryJsMatch?.[1] &&
    !html.includes(`rel="modulepreload" crossorigin href="${entryJsMatch[1]}"`) &&
    !html.includes(`rel="modulepreload" href="${entryJsMatch[1]}"`)
  ) {
    preloads.push(`<link rel="modulepreload" crossorigin href="${entryJsMatch[1]}" />`);
  }
  if (preloads.length === 0) return html;
  return html.replace('</head>', `    ${preloads.join('\n    ')}\n  </head>`);
}
