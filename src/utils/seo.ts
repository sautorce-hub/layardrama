import type {
  DramaItem,
  EpisodeItem,
  LanguageCode,
  MediaProviderName,
  NavTab,
  ProviderName,
} from '../types/drama.ts';
import {
  getProviderRouteSlug,
  normalizeMediaProviderName,
  PROVIDER_SLUG_MAP,
} from '../constants/providerLogos.ts';
import {
  buildProviderSeoLanding,
  type ProgrammaticLandingConfig,
} from './programmaticSeo.ts';
import {
  buildOgImageEndpointUrl,
  DEFAULT_SITE_ORIGIN,
  detectContactInstruction,
  detectDirtyText,
  detectExplicitIrrelevantText,
  detectExternalPromotion,
  detectLanguageFromContent,
  detectLegacyBrand,
  detectTechnicalWrapperText,
  formatProviderDisplayName,
  generateMetadata,
  getHtmlLangTag,
  getOgLocaleTag,
  mapNavTabToMetadataPage,
  sanitizeMetaText,
  stripLeadingWatchPrefix,
  type DirtyTextDetectionResult,
  type DirtyTextReason,
  type GeneratedSeoMetadata,
} from '../i18n/helpers.ts';

export {
  detectContactInstruction,
  detectDirtyText,
  detectExplicitIrrelevantText,
  detectExternalPromotion,
  detectLegacyBrand,
  detectTechnicalWrapperText,
  generateMetadata,
  type DirtyTextDetectionResult,
  type DirtyTextReason,
  type GeneratedSeoMetadata,
};

export function getSeoOrigin(): string {
  return DEFAULT_SITE_ORIGIN;
}

function formatMovieDisplayTitle(title: string, year?: string): string {
  const cleanBase = stripLeadingWatchPrefix(title || '') || title || 'HD Movie';
  const cleanYear = (year || '').trim();
  if (!cleanYear) return cleanBase;
  const escapedYear = cleanYear.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`\\(${escapedYear}\\)`).test(cleanBase)) {
    return cleanBase;
  }
  return `${cleanBase} (${cleanYear})`;
}

export const DEFAULT_OG_IMAGE_PATH = '/og-image.jpg';
export const BRAND_LOGO_ICON_PATH = '/layardrama-icon.png';

export function normalizeSlug(rawInput: string, maxLength = 80): string {
  const safeMax = Math.max(8, Math.min(110, Math.floor(maxLength)));
  const slug = String(rawInput || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, safeMax)
    .replace(/-+$/g, '');
  return slug;
}

export function slugifyDramaTitle(title: string): string {
  return normalizeSlug(title, 80) || 'series';
}

export const RESERVED_DRAMA_SLUGS = new Set<string>([
  'series',
  'watch-drama',
  'hd-movie',
  'unknown',
  'null',
  'undefined',
  'none',
  'error',
  '404',
  'explore',
  'trending',
  'latest',
  'movies',
  'providers',
  'vip',
  'rewards',
  'account',
  'watchlist',
  'dashboard',
  'watch',
  'detail',
  'genre',
  'tag',
  'category',
  'provider',
  'api',
  'embed',
  'sitemaps',
  'sitemap',
  'robots',
  'ai-catalog',
  'admin',
  'login',
]);

const CANONICAL_PROVIDER_ROUTE_SLUGS = new Set<string>(
  Object.entries(PROVIDER_SLUG_MAP)
    .filter(([name]) => name !== 'LK21' && name !== 'LookSeries')
    .map(([, slug]) => slug.toLowerCase())
);

const _legacyTok = (...codes: number[]) => String.fromCharCode(...codes);
const _legacyBrandsPipe = [
  _legacyTok(109, 111, 108, 97, 116, 118),
  _legacyTok(107, 97, 110, 111, 100, 114, 97, 109, 97),
  _legacyTok(107, 97, 110, 111, 45, 100, 114, 97, 109, 97),
  _legacyTok(104, 111, 117, 115, 101, 100, 114, 97, 109, 97),
  _legacyTok(104, 111, 117, 115, 101, 45, 100, 114, 97, 109, 97),
].join('|');
const LEGACY_SLUGS_BRAND_RE = new RegExp(`(?:${_legacyBrandsPipe})`, 'i');

export function parseCanonicalProviderDisambiguatedSlug(
  rawSlug: string,
  expectedProvider?: MediaProviderName | string
): { basePart: string; providerSlug: string; idPart: string } | null {
  const clean = String(rawSlug || '').trim().toLowerCase();
  if (!clean || clean.length > 110 || LEGACY_SLUGS_BRAND_RE.test(clean)) return null;
  if (/[^a-z0-9-]/.test(clean) || /^-|-$|--/.test(clean)) return null;
  const parts = clean.split('-');
  if (parts.length < 3) return null;
  const idPart = parts[parts.length - 1];
  const providerSlug = parts[parts.length - 2];
  const basePart = parts.slice(0, -2).join('-');
  if (basePart.length < 2) return null;
  if (!CANONICAL_PROVIDER_ROUTE_SLUGS.has(providerSlug)) return null;
  if (expectedProvider) {
    const expectedProvSlug = getProviderRouteSlug(expectedProvider as MediaProviderName).toLowerCase();
    if (providerSlug !== expectedProvSlug) return null;
  }
  if (!/^[a-z0-9]{2,40}$/.test(idPart)) return null;
  return { basePart, providerSlug, idPart };
}

export function isCanonicalProviderDisambiguatedSlug(
  rawSlug: string,
  expectedProvider?: MediaProviderName | string
): boolean {
  return Boolean(parseCanonicalProviderDisambiguatedSlug(rawSlug, expectedProvider));
}

export function getStableDramaIdentity(record: {
  id?: string | number;
  dramaId?: string;
  provider?: string;
  title?: string;
  chapterCount?: number;
  dramaJson?: Record<string, unknown>;
  externalId?: string;
}): {
  identityKey: string;
  providerSlug: string;
  stableId: string;
  source: 'external_id' | 'provider_drama_id' | 'database_id' | 'title_provider_chapters';
} {
  const rawProv = String(record.provider || 'DramaBoxV2').trim() || 'DramaBoxV2';
  const provSlug = getProviderRouteSlug(rawProv as MediaProviderName).toLowerCase() || 'dramaboxv2';
  const json = record.dramaJson || {};
  const candidateExternal = [
    record.externalId,
    json.externalId,
    json.external_id,
    json.providerDramaId,
    json.bookId,
    json.book_id,
  ]
    .map((v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''))
    .find((v) => Boolean(v) && v !== 'undefined' && v !== 'null');

  const toStableToken = (rawVal: string): string => {
    const cleanAlnum = rawVal.toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (cleanAlnum.length >= 2 && cleanAlnum.length <= 28) {
      return cleanAlnum;
    }
    let h = 2166136261;
    for (let i = 0; i < rawVal.length; i += 1) {
      h ^= rawVal.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const hex = (h >>> 0).toString(36);
    const prefix = cleanAlnum.slice(0, 14) || 'id';
    return `${prefix}${hex}`;
  };

  if (candidateExternal) {
    const stableId = toStableToken(candidateExternal);
    return {
      identityKey: `${provSlug}:ext:${candidateExternal.toLowerCase()}`,
      providerSlug: provSlug,
      stableId,
      source: 'external_id',
    };
  }

  const dramaId = String(record.dramaId || '').trim();
  if (dramaId) {
    const stableId = toStableToken(dramaId);
    return {
      identityKey: `${provSlug}:id:${dramaId.toLowerCase()}`,
      providerSlug: provSlug,
      stableId,
      source: 'provider_drama_id',
    };
  }

  if (record.id !== undefined && record.id !== null && String(record.id).trim()) {
    const dbId = String(record.id).trim();
    return {
      identityKey: `${provSlug}:db:${dbId.toLowerCase()}`,
      providerSlug: provSlug,
      stableId: toStableToken(dbId),
      source: 'database_id',
    };
  }

  const normTitle = normalizeSlug(String(record.title || ''), 64) || 'series';
  const ch = Math.max(0, Math.floor(Number(record.chapterCount) || 0));
  const composite = `${normTitle}:${provSlug}:${ch}`;
  return {
    identityKey: composite,
    providerSlug: provSlug,
    stableId: toStableToken(composite),
    source: 'title_provider_chapters',
  };
}

const KNOWN_PROVIDER_ID_PREFIXES = new Set<string>([
  'dram', 'nets', 'anyr', 'melo', 'wetv', 'reel', 'shor', 'good', 'free',
  'flic', 'vigl', 'flex', 'flar', 'stor', 'vibe', 'cube', 'micr', 'fund',
  'toon', 'happ', 'pine', 'dotd', 'idra', 'peta', 'radr', 'kalo', 'star',
  'love', 'mydr', 'shot', 'mobo', 'blin', 'joyr', 'soda', 'bonu', 'iqiy',
  'audi', 'play', 'mome', 'mymu', 'huan', 'more', 'rela', 'sixt', 'snac',
  'sore', 'mini', 'velo', 'dyna', 'tall', 'qlax', 'luzi', 'zebr', 'drak',
  'drac', 'ansf', 'lupa', 'bsta', 'anic', 'dong', 'same', 'anim', 'wink',
  'db', 'ns', 'ar', 'ml',
]);

for (const [name, slug] of Object.entries(PROVIDER_SLUG_MAP)) {
  if (name === 'LK21' || name === 'LookSeries') continue;
  const a = name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 4);
  const b = slug.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 4);
  if (a.length >= 3) KNOWN_PROVIDER_ID_PREFIXES.add(a);
  if (b.length >= 3) KNOWN_PROVIDER_ID_PREFIXES.add(b);
}

const STRICT_NON_WORD_PROVIDER_PREFIXES = new Set<string>([
  'dram', 'nets', 'anyr', 'melo', 'wetv', 'reel', 'shor', 'flic', 'vigl',
  'flex', 'flar', 'stor', 'vibe', 'cube', 'micr', 'fund', 'toon', 'happ',
  'dotd', 'idra', 'peta', 'radr', 'kalo', 'mydr', 'mobo', 'blin', 'joyr',
  'bonu', 'iqiy', 'audi', 'mome', 'mymu', 'huan', 'rela', 'sixt', 'snac',
  'sore', 'velo', 'dyna', 'tall', 'qlax', 'luzi', 'zebr', 'drak', 'drac',
  'ansf', 'lupa', 'bsta', 'anic', 'dong', 'same', 'anim', 'wink',
]);

function isPlausibleTitleYear(token: string): boolean {
  if (!/^\d{4}$/.test(token)) return false;
  const n = Number(token);
  return n >= 1950 && n <= 2035;
}

export function isLikelyIdSuffixTail(
  tail: string,
  provider?: MediaProviderName | string,
  bookId?: string
): boolean {
  const cleanTail = tail.trim().toLowerCase();
  if (!cleanTail) return false;
  if (bookId) {
    const cleanId = slugifyDramaTitle(String(bookId));
    if (cleanId && cleanId !== 'series' && cleanTail === cleanId) return true;
    const rawIdAlnum = String(bookId).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (rawIdAlnum.length >= 4 && cleanTail.endsWith(rawIdAlnum.slice(-4))) {
      const prov4 = String(provider || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 4);
      if (prov4 && cleanTail === `${prov4}-${rawIdAlnum.slice(-4)}`) return true;
    }
  }
  const provIdMatch = cleanTail.match(/^([a-z]{3,6})-([a-z0-9]{3,8})$/);
  if (provIdMatch) {
    const [, prefix, idPart] = provIdMatch;
    if (
      KNOWN_PROVIDER_ID_PREFIXES.has(prefix) &&
      (/\d/.test(idPart) || STRICT_NON_WORD_PROVIDER_PREFIXES.has(prefix)) &&
      !isPlausibleTitleYear(idPart)
    ) {
      return true;
    }
  }
  if (/^[a-z]{1,4}-\d{2,6}$/.test(cleanTail) && !/^(ep|s|part|vol)-\d+$/.test(cleanTail)) {
    return true;
  }
  if (/^\d{5,}$/.test(cleanTail)) {
    return true;
  }
  return false;
}

export function hasStrictLegacyProviderIdSuffix(rawSlug: string): boolean {
  const clean = rawSlug.trim().toLowerCase();
  if (isCanonicalProviderDisambiguatedSlug(clean)) {
    return false;
  }
  const match = clean.match(/^(.+?)-([a-z]{3,6})-([a-z0-9]{3,8})$/);
  if (!match) return false;
  const [, base, prefix, idPart] = match;
  if (base.length < 2) return false;
  if (STRICT_NON_WORD_PROVIDER_PREFIXES.has(prefix) && idPart.length >= 3) {
    return true;
  }
  if (
    KNOWN_PROVIDER_ID_PREFIXES.has(prefix) &&
    (/\d/.test(idPart) && !isPlausibleTitleYear(idPart))
  ) {
    return true;
  }
  return false;
}

export function stripLegacyIdSuffixFromSlug(
  rawSlug: string,
  provider?: MediaProviderName | string,
  bookId?: string
): string {
  let clean = rawSlug.trim().toLowerCase();
  if (!clean) return '';

  if (bookId) {
    const idSlug = slugifyDramaTitle(String(bookId));
    if (idSlug && idSlug !== 'series' && clean.endsWith(`-${idSlug}`) && clean.length > idSlug.length + 2) {
      clean = clean.slice(0, -(idSlug.length + 1));
    }
    const prov4 = String(provider || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 4);
    const idTail4 = String(bookId).toLowerCase().replace(/[^a-z0-9]/g, '').slice(-4);
    if (prov4 && idTail4 && clean.endsWith(`-${prov4}-${idTail4}`) && clean.length > prov4.length + idTail4.length + 3) {
      clean = clean.slice(0, -(prov4.length + idTail4.length + 2));
    }
  }

  const provMatch = clean.match(/^(.+?)-([a-z]{3,6})-([a-z0-9]{3,8})$/);
  if (provMatch) {
    const [, base, prefix, idPart] = provMatch;
    if (
      base.length >= 2 &&
      KNOWN_PROVIDER_ID_PREFIXES.has(prefix) &&
      (STRICT_NON_WORD_PROVIDER_PREFIXES.has(prefix) ||
        (/\d/.test(idPart) && !isPlausibleTitleYear(idPart)))
    ) {
      return base;
    }
  }

  const shortIdMatch = clean.match(/^(.+?)-(?:[a-z]{1,4}-\d{2,6}|\d{5,})$/);
  if (shortIdMatch && shortIdMatch[1].length >= 3) {
    return shortIdMatch[1];
  }

  return clean;
}

export function extractLegacySlugLookupCandidates(
  rawSegment: string,
  provider?: MediaProviderName | string
): string[] {
  const clean = decodeURIComponent(rawSegment || '').trim().toLowerCase();
  if (!clean) return [];
  const out: string[] = [];
  const push = (val: string) => {
    const v = val.trim().toLowerCase();
    if (v && !out.includes(v)) out.push(v);
  };

  push(clean);
  if (isCanonicalProviderDisambiguatedSlug(clean)) {
    return out;
  }
  const stripped = stripLegacyIdSuffixFromSlug(clean, provider);
  if (stripped && stripped !== clean) {
    push(stripped);
  }

  // Handle legacy suffixes with multi-token bookId (e.g. -fast-db-101)
  const parts = clean.split('-').filter(Boolean);
  if (parts.length >= 4) {
    const last = parts[parts.length - 1];
    if (/\d/.test(last) && !isPlausibleTitleYear(last)) {
      push(parts.slice(0, -1).join('-'));
      push(parts.slice(0, -2).join('-'));
      if (parts.length >= 5) {
        push(parts.slice(0, -3).join('-'));
      }
    }
  }

  return out;
}

export function resolveCanonicalDramaSlug(input: {
  title?: string;
  slug?: string;
  bookId?: string;
  provider?: MediaProviderName | string;
}): string {
  const cleanTitle = (input.title || '').trim();
  const rawSlug = (input.slug || '').trim().toLowerCase();
  const baseSlug = cleanTitle ? slugifyDramaTitle(cleanTitle) : '';
  const isMovieProvider =
    input.provider === 'LK21' || input.provider === 'LookSeries';

  if (isMovieProvider) {
    if (rawSlug) return rawSlug;
    if (baseSlug && baseSlug !== 'series') return baseSlug;
    return input.bookId
      ? encodeURIComponent(String(input.bookId)).toLowerCase()
      : 'series';
  }

  if (baseSlug && baseSlug !== 'series') {
    if (!rawSlug || rawSlug === baseSlug) {
      return baseSlug;
    }
    const escapedBase = baseSlug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const truncatedBase = baseSlug.slice(0, 74).replace(/-+$/g, '');
    const escapedTruncBase = truncatedBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (
      new RegExp(`^${escapedBase}-([2-9]|[1-9]\\d{1,2})$`).test(rawSlug) ||
      (truncatedBase.length >= 8 &&
        new RegExp(`^${escapedTruncBase}-([2-9]|[1-9]\\d{1,2})$`).test(rawSlug))
    ) {
      return rawSlug;
    }
    const disambig = parseCanonicalProviderDisambiguatedSlug(rawSlug, input.provider);
    if (
      disambig &&
      (disambig.basePart === baseSlug ||
        disambig.basePart === 'series' ||
        (disambig.basePart.length >= 16 && baseSlug.startsWith(disambig.basePart)) ||
        (rawSlug.length >= 85 &&
          disambig.basePart.length >= 6 &&
          baseSlug.startsWith(disambig.basePart)))
    ) {
      return rawSlug;
    }
    return baseSlug;
  }

  if (rawSlug) {
    if (isCanonicalProviderDisambiguatedSlug(rawSlug, input.provider)) {
      return rawSlug;
    }
    return (
      stripLegacyIdSuffixFromSlug(rawSlug, input.provider, input.bookId) ||
      rawSlug
    );
  }

  return input.bookId
    ? encodeURIComponent(String(input.bookId)).toLowerCase()
    : 'series';
}

export function getDramaPath(
  bookId: string,
  title?: string,
  provider: MediaProviderName = 'DramaBoxV2',
  slug?: string
): string {
  const isMovie = provider === 'LK21' || provider === 'LookSeries';
  const cleanSlug = isMovie
    ? (
        (slug || '').trim() ||
        (title ? slugifyDramaTitle(title) : encodeURIComponent(bookId))
      ).toLowerCase()
    : resolveCanonicalDramaSlug({ title, slug, bookId, provider });
  const providerSlug = getProviderRouteSlug(provider);
  return `/${providerSlug}/detail/${encodeURIComponent(cleanSlug)}`;
}

export function getWatchPath(
  bookId: string,
  title?: string,
  provider: MediaProviderName = 'DramaBoxV2',
  slug?: string,
  episodeNumber = 1
): string {
  const isMovie = provider === 'LK21' || provider === 'LookSeries';
  const cleanSlug = isMovie
    ? (
        (slug || '').trim() ||
        (title ? slugifyDramaTitle(title) : encodeURIComponent(bookId))
      ).toLowerCase()
    : resolveCanonicalDramaSlug({ title, slug, bookId, provider });
  const providerSlug = getProviderRouteSlug(provider);
  const safeEp = Math.max(1, Math.floor(Number(episodeNumber) || 1));
  const basePath = `/${providerSlug}/watch/${encodeURIComponent(cleanSlug)}`;
  return safeEp > 1 ? `${basePath}?ep=${safeEp}` : basePath;
}

const DRAMA_LOOKUP_CACHE_KEY = 'layardrama_lookup_cache_v1';
const MAX_LOOKUP_CACHE_ENTRIES = 120;

export function saveDramaLookupCache(drama: DramaItem | null | undefined): void {
  if (typeof window === 'undefined' || !drama?.bookId || !drama?.title) return;
  try {
    const isMovie = drama.provider === 'LK21' || drama.provider === 'LookSeries';
    const slug = isMovie
      ? (drama.slug || slugifyDramaTitle(drama.title)).toLowerCase()
      : resolveCanonicalDramaSlug({
          title: drama.title,
          slug: drama.slug,
          bookId: drama.bookId,
          provider: drama.provider,
        });
    const raw = window.localStorage.getItem(DRAMA_LOOKUP_CACHE_KEY);
    const list: DramaItem[] = raw ? (JSON.parse(raw) as DramaItem[]) : [];
    const safeList = Array.isArray(list) ? list : [];
    const filtered = safeList.filter(
      (item) =>
        !(
          item?.bookId === drama.bookId &&
          item?.provider === drama.provider
        )
    );
    const next = [{ ...drama, slug }, ...filtered].slice(
      0,
      MAX_LOOKUP_CACHE_ENTRIES
    );
    window.localStorage.setItem(DRAMA_LOOKUP_CACHE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota or private mode failures
  }
}

export function findDramaInLookupCache(
  slugOrId: string,
  providerHint?: MediaProviderName
): DramaItem | null {
  if (typeof window === 'undefined') return null;
  const clean = decodeURIComponent(slugOrId || '').trim().toLowerCase();
  if (!clean) return null;
  const candidates = new Set(
    extractLegacySlugLookupCandidates(clean, providerHint)
  );
  try {
    const raw = window.localStorage.getItem(DRAMA_LOOKUP_CACHE_KEY);
    if (!raw) return null;
    const list = JSON.parse(raw) as DramaItem[];
    if (!Array.isArray(list)) return null;

    const matchesTarget = (d: DramaItem) => {
      const dSlug = resolveCanonicalDramaSlug({
        title: d.title,
        slug: d.slug,
        bookId: d.bookId,
        provider: d.provider,
      });
      const dId = String(d.bookId || '').toLowerCase();
      if (dId === clean || candidates.has(dSlug)) return true;
      if (clean.startsWith(`${dSlug}-`)) {
        const tail = clean.slice(dSlug.length + 1);
        return isLikelyIdSuffixTail(tail, d.provider, d.bookId);
      }
      return false;
    };

    if (providerHint) {
      const provMatch = list.find(
        (d) => d && d.provider === providerHint && matchesTarget(d)
      );
      if (provMatch) return provMatch;
    }

    return list.find((d) => d && matchesTarget(d)) ?? null;
  } catch {
    return null;
  }
}

export function toAbsoluteOgImage(
  rawImage: string | undefined,
  originUrl: string
): string {
  const cleanOrigin = originUrl.replace(/\/$/, '');
  const trimmed = (rawImage || '').trim();
  if (
    !trimmed ||
    /^(?:<nil>|nil|null|undefined|n\/a|na|none|-)$/i.test(trimmed) ||
    /^data:/i.test(trimmed)
  ) {
    return `${cleanOrigin}${DEFAULT_OG_IMAGE_PATH}`;
  }
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  if (trimmed.startsWith('/')) return `${cleanOrigin}${trimmed}`;
  return `${cleanOrigin}/${trimmed}`;
}

export function formatPlaybackClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

const INVALID_SEO_TEXT_VALUES = new Set([
  '<nil>',
  'nil',
  'null',
  'undefined',
  'n/a',
  'na',
  'none',
  '-',
]);

const _fallbackSitesPipe = [
  'LayarDrama',
  _legacyTok(77, 111, 108, 97, 84, 86),
  _legacyTok(75, 97, 110, 111, 68, 114, 97, 109, 97),
  _legacyTok(72, 111, 117, 115, 101, 68, 114, 97, 109, 97),
].join('|');
const GENERIC_FALLBACK_DESC_RE = new RegExp(
  `^(?:(?:Watch|Stream)(?:\\s+free)?\\s+.+\\s+(?:in\\s+(?:Full\\s+)?HD\\s+)?on\\s+(?:${_fallbackSitesPipe})\\.?|Nonton\\s+streaming\\s+.+\\s+di\\s+(?:${_fallbackSitesPipe})\\.?)$`,
  'i'
);

export function cleanSeoDescription(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const collapsed = sanitizeMetaText(raw);
  if (!collapsed) return '';
  if (INVALID_SEO_TEXT_VALUES.has(collapsed.toLowerCase())) return '';
  if (GENERIC_FALLBACK_DESC_RE.test(collapsed)) return '';
  return collapsed;
}

/**
 * Centralized synopsis sanitizer used across detail pages, cards, sitemaps,
 * structured data, and catalog caching. Preserves complete story sentences
 * without mid-sentence truncation.
 */
export function cleanSynopsis(raw: unknown): string {
  const cleaned = cleanSeoDescription(raw);
  if (!cleaned) return '';
  // Reject ultra-short non-narrative fragments left behind after stripping junk
  if (cleaned.length < 18 && !/[.!?]$/.test(cleaned)) {
    return '';
  }
  return cleaned;
}

/**
 * Truncates long synopses/descriptions cleanly at sentence boundaries (or word
 * boundary + period) so stored descriptions never cut off mid-sentence.
 */
export function truncateSynopsisAtSentenceBoundary(
  raw: string,
  maxLen = 1200
): string {
  const safeMax = Math.max(80, Math.floor(maxLen));
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.length <= safeMax) return trimmed;

  const slice = trimmed.slice(0, safeMax);
  const minSentenceCut = Math.min(120, Math.floor(safeMax * 0.4));
  const sentenceEnd = Math.max(
    slice.lastIndexOf('. '),
    slice.lastIndexOf('! '),
    slice.lastIndexOf('? ')
  );
  if (sentenceEnd >= minSentenceCut) {
    return slice.slice(0, sentenceEnd + 1).trim();
  }

  const wordEnd = slice.lastIndexOf(' ');
  const minWordCut = Math.min(80, Math.floor(safeMax * 0.4));
  if (wordEnd >= minWordCut) {
    const cut = slice.slice(0, wordEnd).replace(/[,:;.\-–—\s]+$/, '').trim();
    return cut ? `${cut}.` : slice.trim();
  }
  return slice.trim();
}

/**
 * Cleans poster captions / image:caption values without breaking mid-sentence.
 * Falls back to a clean factual poster description if raw text is unusable.
 */
export function cleanImageCaption(
  raw: unknown,
  title?: string,
  providerName?: string,
  isMovie?: boolean
): string {
  const cleaned = cleanSynopsis(raw);
  if (cleaned && cleaned.length >= 20) {
    if (cleaned.length <= 1200) return cleaned;
    const bounded = truncateSynopsisAtSentenceBoundary(cleaned, 1200);
    if (bounded && bounded.length >= 20) return bounded;
  }
  return buildDescriptivePosterAlt(title || '', { providerName, isMovie });
}

export type SynopsisQualityCategory =
  | 'validSynopsis'
  | 'shortSynopsis'
  | 'emptySynopsis'
  | 'dirtySynopsis'
  | 'unusableSynopsis';

export interface SynopsisClassificationResult {
  category: SynopsisQualityCategory;
  cleaned: string;
  needsManualReview: boolean;
  reasons: string[];
}

const PLACEHOLDER_ONLY_SYNOPSIS_RE =
  /^(?:<nil>|nil|null|undefined|n\/a|na|none|-+|\.{2,}|coming\s+soon|tba|tbd|no\s+(?:description|synopsis|summary|intro)|belum\s+ada\s+sinopsis|segera\s+hadir)$/i;

export function classifySynopsis(raw: unknown): SynopsisClassificationResult {
  if (typeof raw !== 'string') {
    return {
      category: 'emptySynopsis',
      cleaned: '',
      needsManualReview: true,
      reasons: ['non_string_or_missing'],
    };
  }
  const trimmed = raw.trim();
  if (!trimmed || PLACEHOLDER_ONLY_SYNOPSIS_RE.test(trimmed)) {
    return {
      category: 'emptySynopsis',
      cleaned: '',
      needsManualReview: true,
      reasons: ['empty_or_placeholder'],
    };
  }
  const dirtyReport = detectDirtyText(trimmed);
  const cleaned = cleanSynopsis(trimmed);

  if (!cleaned) {
    if (dirtyReport.dirty) {
      return {
        category: 'dirtySynopsis',
        cleaned: '',
        needsManualReview: true,
        reasons: dirtyReport.reasons,
      };
    }
    return {
      category: 'unusableSynopsis',
      cleaned: '',
      needsManualReview: true,
      reasons: ['boilerplate_or_unusable_fragment'],
    };
  }

  if (cleaned.length < 60) {
    return {
      category: 'shortSynopsis',
      cleaned,
      needsManualReview: cleaned.length < 25,
      reasons: dirtyReport.dirty ? ['short_after_sanitize', ...dirtyReport.reasons] : ['below_60_chars'],
    };
  }

  return {
    category: 'validSynopsis',
    cleaned,
    needsManualReview: false,
    reasons: dirtyReport.dirty ? ['sanitized_clean', ...dirtyReport.reasons] : [],
  };
}

export function resolveFactualSynopsisFallback(input: {
  title?: string;
  rawDescription?: unknown;
  providerName?: string;
  tags?: string[];
  episodeCount?: number;
  year?: string | number;
  area?: string;
  status?: string;
  isMovie?: boolean;
  lang?: LanguageCode;
}): {
  synopsis: string;
  source: 'cleaned_raw' | 'factual_fallback';
  needsManualReview: boolean;
  classification: SynopsisClassificationResult;
} {
  const classification = classifySynopsis(input.rawDescription);
  if (classification.category === 'validSynopsis') {
    return {
      synopsis: classification.cleaned,
      source: 'cleaned_raw',
      needsManualReview: false,
      classification,
    };
  }

  const cleanTitle = cleanSeoDescription(input.title || '');
  const cleanTags = (input.tags || []).map((t) => cleanSeoDescription(t)).filter(Boolean).slice(0, 3);
  const providerLabel = formatProviderDisplayName(input.providerName);
  const hasRealProvider = Boolean(providerLabel && providerLabel !== 'All Providers');
  const epCount =
    typeof input.episodeCount === 'number' && Number.isFinite(input.episodeCount) && input.episodeCount > 0
      ? Math.floor(input.episodeCount)
      : 0;
  const yearText = input.year ? cleanSeoDescription(String(input.year)) : '';
  const areaText = cleanSeoDescription(input.area || '');
  const statusClean = cleanSeoDescription(input.status || '').toLowerCase();
  const statusLabel =
    statusClean === 'completed' || statusClean === 'tamat'
      ? 'Tamat'
      : statusClean === 'ongoing'
        ? 'Ongoing'
        : '';

  const lang: LanguageCode = input.lang ?? 'id';
  const factualSignals = [hasRealProvider, cleanTags.length > 0, epCount > 0, Boolean(yearText), Boolean(areaText)].filter(Boolean).length;

  if (!cleanTitle || (factualSignals === 0 && !classification.cleaned)) {
    return {
      synopsis: classification.cleaned || (cleanTitle ? `${cleanTitle} tersedia di katalog LayarDrama.` : ''),
      source: 'factual_fallback',
      needsManualReview: true,
      classification,
    };
  }

  if (lang === 'id') {
    const facts: string[] = [];
    if (hasRealProvider) facts.push(`katalog ${providerLabel}`);
    if (epCount > 0) facts.push(`${epCount} episode`);
    if (cleanTags.length > 0) facts.push(`genre ${cleanTags.join(', ')}`);
    if (areaText) facts.push(`asal produksi ${areaText}`);
    if (yearText) facts.push(`rilis ${yearText}`);
    if (statusLabel) facts.push(`status ${statusLabel}`);
    const lead = classification.cleaned ? `${classification.cleaned.replace(/[.!?]+$/, '')}. ` : '';
    return {
      synopsis: `${lead}${cleanTitle} adalah ${input.isMovie ? 'film' : 'drama pendek'} yang tercatat dengan ${facts.join(', ')} di LayarDrama.`.trim(),
      source: 'factual_fallback',
      needsManualReview: factualSignals < 2 && !classification.cleaned,
      classification,
    };
  }

  const enFacts: string[] = [];
  if (hasRealProvider) enFacts.push(`from ${providerLabel}`);
  if (epCount > 0) enFacts.push(`${epCount} episodes`);
  if (cleanTags.length > 0) enFacts.push(`genres ${cleanTags.join(', ')}`);
  if (areaText) enFacts.push(`origin ${areaText}`);
  if (yearText) enFacts.push(`released ${yearText}`);
  const lead = classification.cleaned ? `${classification.cleaned.replace(/[.!?]+$/, '')}. ` : '';
  return {
    synopsis: `${lead}${cleanTitle} is listed with ${enFacts.join(', ')} on LayarDrama.`.trim(),
    source: 'factual_fallback',
    needsManualReview: factualSignals < 2 && !classification.cleaned,
    classification,
  };
}

export type PosterUrlCategory =
  | 'valid'
  | 'missing'
  | 'malformed'
  | 'tokenized'
  | 'api_proxy'
  | 'embed'
  | 'expired'
  | 'blocked'
  | 'inaccessible'
  | 'duplicate_poster';

const POSTER_BLOCKED_PATTERN_RE =
  /(?:molatv|\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+)(?:[:/]|$))/i;
const POSTER_PROXY_PATTERN_RE =
  /\/api\/(?:stream|proxy|og|mola|lk21\/proxy|lookseries\/proxy)|api\.molatv\.id/i;
const POSTER_TOKENIZED_PATTERN_RE =
  /(?:^|[?&])(token|api_key|apikey|st|auth|secret|cookie|session|access_token|auth_key|wssecret)=/i;
const POSTER_EMBED_PATTERN_RE = /\/embed(?:\/|$|\?)|[?&]embed=1/i;

export function classifyPosterUrl(
  rawUrl: unknown,
  options?: { duplicateCount?: number; statusCode?: number; nowEpochSec?: number }
): PosterUrlCategory {
  if (typeof rawUrl !== 'string') return 'missing';
  const trimmed = rawUrl.trim();
  if (!trimmed || PLACEHOLDER_ONLY_SYNOPSIS_RE.test(trimmed)) return 'missing';
  if (trimmed === '/og-image.jpg' || trimmed.endsWith('/og-image.jpg')) return 'missing';

  if (POSTER_PROXY_PATTERN_RE.test(trimmed)) return 'api_proxy';
  if (POSTER_EMBED_PATTERN_RE.test(trimmed)) return 'embed';
  if (POSTER_BLOCKED_PATTERN_RE.test(trimmed)) return 'blocked';

  if (
    trimmed.length <= 4 ||
    /^(?:data|blob|javascript):/i.test(trimmed) ||
    /[\s<>\\"]/.test(trimmed)
  ) {
    return 'malformed';
  }

  let normalized = trimmed;
  if (normalized.startsWith('//')) {
    normalized = `https:${normalized}`;
  } else if (normalized.startsWith('/')) {
    normalized = `${DEFAULT_SITE_ORIGIN}${normalized}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return 'malformed';
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return 'malformed';
  }
  if (POSTER_BLOCKED_PATTERN_RE.test(parsed.href)) return 'blocked';
  if (POSTER_EMBED_PATTERN_RE.test(parsed.pathname + parsed.search)) return 'embed';

  const nowSec = options?.nowEpochSec ?? Math.floor(Date.now() / 1000);
  const expParam =
    parsed.searchParams.get('x-expires') ||
    parsed.searchParams.get('expires') ||
    parsed.searchParams.get('exp');
  if (expParam && /^\d{10,13}$/.test(expParam)) {
    const expSec = expParam.length >= 13 ? Math.floor(Number(expParam) / 1000) : Number(expParam);
    if (Number.isFinite(expSec) && expSec > 0 && expSec < nowSec - 60) {
      return 'expired';
    }
  }
  if (options?.statusCode === 410) return 'expired';
  if (options?.statusCode && options.statusCode >= 400) return 'inaccessible';
  if (/\/(?:404|not[-_]?found|broken[-_]?image)(?:\.|\/|$)/i.test(parsed.pathname)) {
    return 'inaccessible';
  }

  if (POSTER_TOKENIZED_PATTERN_RE.test(parsed.search) || POSTER_TOKENIZED_PATTERN_RE.test(parsed.pathname)) {
    return 'tokenized';
  }

  if (options?.duplicateCount && options.duplicateCount > 1) {
    return 'duplicate_poster';
  }

  return 'valid';
}

const STRICT_POSTER_PRIVATE_HOST_RE =
  /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|::1|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+)$/i;
const STRICT_POSTER_172_HOST_RE = /^172\.(\d+)\.\d+\.\d+$/;
const STRICT_POSTER_PATH_SEGMENT_RE =
  /(?:^|\/)(?:token|session|sessionid|session_id|api_key|apikey|embed|proxy)(?:\/|$)/i;
const STRICT_POSTER_QUERY_KEY_RE =
  /^(?:token|session|sessionid|session_id|api_key|apikey|access_token|auth_key|wssecret|auth|secret|cookie|st|embed|proxy)$/i;
const STRICT_POSTER_INVALID_PROXY_PATH_RE =
  /\/api\/(?:stream|mola|lk21\/proxy|lookseries\/proxy)|api\.molatv\.id/i;

export function validateDramaPosterUrl(rawCover: unknown): string | null {
  if (typeof rawCover !== 'string') return null;
  let candidate = rawCover.trim();
  if (!candidate || PLACEHOLDER_ONLY_SYNOPSIS_RE.test(candidate)) return null;
  if (candidate === '/og-image.jpg' || candidate.endsWith('/og-image.jpg')) {
    return null;
  }
  if (STRICT_POSTER_INVALID_PROXY_PATH_RE.test(candidate)) {
    return null;
  }

  // Unwrap valid /api/proxy?url= or /api/og?url= wrappers; reject bare or broken proxies
  for (let depth = 0; depth < 2; depth += 1) {
    const looksLikeWrapper =
      candidate.startsWith('/api/proxy') ||
      candidate.startsWith('/api/og') ||
      /\/api\/(?:proxy|og)(?:[/?#]|$)/i.test(candidate) ||
      /(?:^|\/)proxy(?:[/?#]|$)/i.test(candidate);
    if (!looksLikeWrapper) break;
    try {
      const parsedWrapper = new URL(candidate, DEFAULT_SITE_ORIGIN);
      const isAllowedWrapper =
        parsedWrapper.pathname === '/api/proxy' ||
        parsedWrapper.pathname === '/api/og';
      if (!isAllowedWrapper) return null;
      const inner = parsedWrapper.searchParams.get('url')?.trim() || '';
      if (
        !inner ||
        inner === '/og-image.jpg' ||
        inner.endsWith('/og-image.jpg') ||
        STRICT_POSTER_INVALID_PROXY_PATH_RE.test(inner)
      ) {
        return null;
      }
      candidate = inner;
    } catch {
      return null;
    }
  }

  if (candidate.startsWith('//')) {
    candidate = `https:${candidate}`;
  } else if (candidate.startsWith('/')) {
    if (candidate.startsWith('/api/') || candidate.startsWith('/proxy')) {
      return null;
    }
    candidate = `${DEFAULT_SITE_ORIGIN}${candidate}`;
  }

  const category = classifyPosterUrl(candidate);
  if (category !== 'valid') {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    STRICT_POSTER_PRIVATE_HOST_RE.test(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    LEGACY_SLUGS_BRAND_RE.test(host)
  ) {
    return null;
  }
  const m172 = host.match(STRICT_POSTER_172_HOST_RE);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return null;
  }

  if (STRICT_POSTER_PATH_SEGMENT_RE.test(parsed.pathname)) {
    return null;
  }
  for (const key of parsed.searchParams.keys()) {
    if (STRICT_POSTER_QUERY_KEY_RE.test(key.trim())) {
      return null;
    }
  }

  if (parsed.protocol === 'http:') {
    return `${DEFAULT_SITE_ORIGIN}/api/og?url=${encodeURIComponent(parsed.toString())}`;
  }

  return parsed.toString();
}

export type DuplicateTitleCategory =
  | 'identical_duplicate'
  | 'distinct_same_title'
  | 'same_drama_diff_provider'
  | 'same_drama_diff_slug'
  | 'title_variant'
  | 'similar_title';

export interface DuplicateAuditRecordInput {
  dramaId: string;
  provider: string;
  title: string;
  slug: string;
  canonicalUrl?: string;
  chapterCount?: number;
  description?: string;
  cover?: string;
  popularityScore?: number;
}

export interface DuplicateAuditGroup {
  duplicateGroupId: string;
  category: DuplicateTitleCategory;
  normalizedTitle: string;
  primaryRecord: DuplicateAuditRecordInput;
  aliasRecords: DuplicateAuditRecordInput[];
  selectionReason: string;
  keptUrl: string;
  redirectedUrls: string[];
}

export interface DuplicateClassificationReport {
  totalGroups: number;
  excessDuplicates: number;
  byCategory: Record<DuplicateTitleCategory, number>;
  groups: DuplicateAuditGroup[];
}

function stripTitleVariantNoise(rawTitle: string): string {
  return cleanSeoDescription(rawTitle)
    .toLowerCase()
    .replace(/\((?:sub\s*indo|dub\s*indo|indo\s*sub|hd|4k|full\s*episode|season\s*\d+|part\s*\d+|s\d+|\d{4})\)/gi, ' ')
    .replace(/\[(?:sub\s*indo|dub\s*indo|hd|raw|completed|ongoing)\]/gi, ' ')
    .replace(/\b(?:season|part|bagian|babak|vol\.?)\s*\d+\b/gi, ' ')
    .replace(/\b(?:sub\s*indo|dub\s*indo|full\s*episode)\b/gi, ' ')
    .replace(/[^a-z0-9\u00c0-\u024f\u4e00-\u9fff\uac00-\ud7af]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreRecordRichness(rec: DuplicateAuditRecordInput): number {
  let score = 0;
  const cleanedDesc = cleanSynopsis(rec.description || '');
  if (cleanedDesc.length >= 60) score += 40;
  else if (cleanedDesc.length > 0) score += 15;
  if (classifyPosterUrl(rec.cover || '') === 'valid') score += 25;
  if (typeof rec.chapterCount === 'number' && rec.chapterCount > 0) {
    score += Math.min(20, Math.floor(rec.chapterCount / 5));
  }
  if (typeof rec.popularityScore === 'number' && rec.popularityScore > 0) {
    score += Math.min(15, Math.log10(rec.popularityScore + 1) * 3);
  }
  if (rec.slug && !/-\d+$/.test(rec.slug)) score += 5;
  return score;
}

export function classifyDuplicateTitles(
  records: DuplicateAuditRecordInput[],
  origin = DEFAULT_SITE_ORIGIN
): DuplicateClassificationReport {
  const byCategory: Record<DuplicateTitleCategory, number> = {
    identical_duplicate: 0,
    distinct_same_title: 0,
    same_drama_diff_provider: 0,
    same_drama_diff_slug: 0,
    title_variant: 0,
    similar_title: 0,
  };

  const toUrl = (r: DuplicateAuditRecordInput) =>
    r.canonicalUrl ||
    `${origin.replace(/\/+$/, '')}/${getProviderRouteSlug(r.provider)}/detail/${encodeURIComponent(
      resolveCanonicalDramaSlug({
        title: r.title,
        slug: r.slug,
        bookId: r.dramaId,
        provider: r.provider,
      })
    )}`;

  const exactBuckets = new Map<string, DuplicateAuditRecordInput[]>();
  const variantBuckets = new Map<string, DuplicateAuditRecordInput[]>();

  for (const rec of records) {
    const cleanTitle = (cleanSeoDescription(rec.title) || rec.title || '').trim();
    const normExact = cleanTitle.toLowerCase().replace(/\s+/g, ' ');
    if (!normExact) continue;
    const listExact = exactBuckets.get(normExact) || [];
    listExact.push(rec);
    exactBuckets.set(normExact, listExact);

    const normVariant = stripTitleVariantNoise(cleanTitle);
    if (normVariant && normVariant !== normExact) {
      const listVar = variantBuckets.get(normVariant) || [];
      listVar.push(rec);
      variantBuckets.set(normVariant, listVar);
    }
  }

  const groups: DuplicateAuditGroup[] = [];
  let groupSeq = 0;

  const buildGroup = (
    category: DuplicateTitleCategory,
    normalizedTitle: string,
    members: DuplicateAuditRecordInput[]
  ) => {
    groupSeq += 1;
    const sorted = [...members].sort((a, b) => scoreRecordRichness(b) - scoreRecordRichness(a));
    const primaryRecord = sorted[0];
    const aliasRecords = sorted.slice(1);
    const keptUrl = toUrl(primaryRecord);
    const redirectedUrls = Array.from(
      new Set(aliasRecords.map((a) => toUrl(a)).filter((u) => u && u !== keptUrl))
    );
    byCategory[category] += aliasRecords.length;
    groups.push({
      duplicateGroupId: `dup-grp-${groupSeq}`,
      category,
      normalizedTitle,
      primaryRecord,
      aliasRecords,
      selectionReason: 'highest_metadata_poster_episode_popularity_score',
      keptUrl,
      redirectedUrls,
    });
  };

  const exactClaimedVariantKeys = new Set<string>();
  for (const [normExact, members] of exactBuckets.entries()) {
    if (members.length < 2) continue;
    exactClaimedVariantKeys.add(stripTitleVariantNoise(normExact));
    const providers = new Set(members.map((m) => m.provider));
    const urls = new Set(members.map((m) => toUrl(m)));
    const ids = new Set(members.map((m) => m.dramaId));

    let category: DuplicateTitleCategory;
    if (urls.size < members.length || ids.size < members.length) {
      category = 'identical_duplicate';
    } else if (providers.size > 1) {
      category = 'same_drama_diff_provider';
    } else {
      const chapterCounts = new Set(members.map((m) => m.chapterCount || 0));
      const descNorms = new Set(
        members.map((m) => cleanSynopsis(m.description || '').slice(0, 60).toLowerCase()).filter(Boolean)
      );
      if (chapterCounts.size === 1 && descNorms.size <= 1) {
        category = 'same_drama_diff_slug';
      } else {
        category = 'distinct_same_title';
      }
    }
    buildGroup(category, normExact, members);
  }

  for (const [normVariant, varMembers] of variantBuckets.entries()) {
    const exactMatch = exactBuckets.get(normVariant) || [];
    const combined = [...exactMatch, ...varMembers];
    const uniqueKeys = new Set(combined.map((m) => `${m.provider}:${m.dramaId}:${m.slug}`));
    if (uniqueKeys.size < 2 || exactClaimedVariantKeys.has(normVariant)) continue;
    const dedupMembers = Array.from(
      new Map(combined.map((m) => [`${m.provider}:${m.dramaId}:${m.slug}`, m])).values()
    );
    if (dedupMembers.length >= 2) {
      buildGroup('title_variant', normVariant, dedupMembers);
    }
  }

  // Fast first-token bucketing to detect similar_title across distinct exact titles
  const SIMILAR_STOPWORDS = new Set(['the', 'and', 'for', 'dan', 'dari', 'yang', 'with']);
  const groupedTitleKeys = new Set(groups.map((g) => g.normalizedTitle));
  const tokenPrefixBuckets = new Map<string, Array<{ norm: string; tokens: Set<string>; rec: DuplicateAuditRecordInput }>>();
  for (const [normExact, members] of exactBuckets.entries()) {
    if (groupedTitleKeys.has(normExact)) continue;
    const tokens = normExact
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !SIMILAR_STOPWORDS.has(w));
    if (tokens.length < 3) continue;
    const anchor = [...tokens].sort((a, b) => b.length - a.length)[0];
    const list = tokenPrefixBuckets.get(anchor) || [];
    list.push({ norm: normExact, tokens: new Set(tokens), rec: members[0] });
    tokenPrefixBuckets.set(anchor, list);
  }

  const seenSimilarPairs = new Set<string>();
  for (const bucket of tokenPrefixBuckets.values()) {
    if (bucket.length < 2 || bucket.length > 40) continue;
    for (let i = 0; i < bucket.length; i++) {
      for (let j = i + 1; j < bucket.length; j++) {
        const a = bucket[i];
        const b = bucket[j];
        if (a.norm === b.norm) continue;
        let overlap = 0;
        for (const tok of a.tokens) {
          if (b.tokens.has(tok)) overlap += 1;
        }
        const union = a.tokens.size + b.tokens.size - overlap;
        const jaccard = union > 0 ? overlap / union : 0;
        if (jaccard >= 0.78 && overlap >= 3) {
          const pairKey = [a.norm, b.norm].sort().join('||');
          if (!seenSimilarPairs.has(pairKey)) {
            seenSimilarPairs.add(pairKey);
            buildGroup('similar_title', `${a.norm} ~ ${b.norm}`, [a.rec, b.rec]);
          }
        }
      }
    }
  }

  const excessDuplicates = groups.reduce((acc, g) => acc + g.aliasRecords.length, 0);
  return {
    totalGroups: groups.length,
    excessDuplicates,
    byCategory,
    groups,
  };
}

export function detectDuplicateOrWeakMetadata(
  items: Array<{ url: string; title: string; description: string }>
): {
  duplicateTitles: string[];
  duplicateDescriptions: string[];
  weakTitles: string[];
  weakDescriptions: string[];
} {
  const titleCounts = new Map<string, number>();
  const descCounts = new Map<string, number>();
  const weakTitles: string[] = [];
  const weakDescriptions: string[] = [];

  for (const item of items) {
    const t = cleanSeoDescription(item.title || '');
    const d = cleanSeoDescription(item.description || '');
    if (!t || t.length < 12) weakTitles.push(item.url);
    if (!d || d.length < 50 || PLACEHOLDER_ONLY_SYNOPSIS_RE.test(d)) {
      weakDescriptions.push(item.url);
    }
    if (t) titleCounts.set(t.toLowerCase(), (titleCounts.get(t.toLowerCase()) || 0) + 1);
    if (d) descCounts.set(d.toLowerCase(), (descCounts.get(d.toLowerCase()) || 0) + 1);
  }

  const duplicateTitles = Array.from(titleCounts.entries())
    .filter(([, cnt]) => cnt > 1)
    .map(([val]) => val);
  const duplicateDescriptions = Array.from(descCounts.entries())
    .filter(([, cnt]) => cnt > 1)
    .map(([val]) => val);

  return { duplicateTitles, duplicateDescriptions, weakTitles, weakDescriptions };
}

export function hasVerifiedSubIndoLabel(drama: {
  hasSubIndo?: boolean;
  subtitle?: string | boolean | null;
  subtitles?: string[] | string | null;
  title?: string;
  tags?: string[];
  genres?: string[];
  genre?: string[];
}): boolean {
  if (drama.hasSubIndo === false || drama.subtitle === false) return false;
  if (drama.hasSubIndo === true || drama.subtitle === true) return true;

  const negSubRe =
    /^(?:none|no|false|unknown|unverified|unavailable|belum\s+tersedia|n\/a|na|-)$/i;
  const posSubRe =
    /\b(?:sub\s*indo|subtitle\s*indonesia|indonesia(?:n)?|indo\s*sub|dub\s*indo|dubbing\s*indonesia|dubbed\s*indonesia)\b|^id$/i;

  if (typeof drama.subtitle === 'string') {
    const cleanSub = drama.subtitle.trim();
    if (!cleanSub || negSubRe.test(cleanSub)) return false;
    if (posSubRe.test(cleanSub)) return true;
  }

  if (Array.isArray(drama.subtitles)) {
    for (const entry of drama.subtitles) {
      const s = String(entry || '').trim();
      if (s && !negSubRe.test(s) && posSubRe.test(s)) return true;
    }
  } else if (typeof drama.subtitles === 'string') {
    const s = drama.subtitles.trim();
    if (s && !negSubRe.test(s) && posSubRe.test(s)) return true;
  }

  const cleanTitle = cleanSeoDescription(drama.title || '');
  if (
    /\b(?:sub\s*indo|subtitle\s*indonesia|indo\s*sub|dub\s*indo|dubbing\s*indonesia)\b/i.test(
      cleanTitle
    )
  ) {
    return true;
  }
  const allTags = [
    ...(drama.tags || []),
    ...(drama.genres || []),
    ...(drama.genre || []),
  ].join(' ');
  return /\b(?:sub\s*indo|subtitle\s*indonesia|indo\s*sub|dub\s*indo|dubbing\s*indonesia|dubbed\s*indonesia)\b/i.test(
    allTags
  );
}

export function resolveVerifiedSubtitleLabel(drama: {
  hasSubIndo?: boolean;
  subtitle?: string | boolean | null;
  subtitles?: string[] | string | null;
  title?: string;
  tags?: string[];
  genres?: string[];
  genre?: string[];
}): string | null {
  if (!hasVerifiedSubIndoLabel(drama)) return null;
  if (typeof drama.subtitle === 'string') {
    const clean = cleanSeoDescription(drama.subtitle);
    if (clean) return clean;
  }
  return 'Subtitle Indonesia';
}

export interface DramaMetaInput {
  bookId?: string;
  id?: string;
  title?: string;
  slug?: string;
  authoritativeSlug?: boolean;
  provider?: MediaProviderName | string;
  providerSlug?: string;
  cover?: string;
  poster?: string;
  coverHz?: string;
  description?: string | null;
  synopsis?: string | null;
  seoSummaryId?: string | null;
  seoDisambiguator?: string | null;
  tags?: string[];
  genres?: string[];
  genre?: string[];
  subtitle?: string | boolean | null;
  subtitles?: string[] | string | null;
  hasSubIndo?: boolean;
  status?: string;
  chapterCount?: number;
  episodeCount?: number;
  episodes?: Array<unknown>;
  year?: string | number;
  area?: string;
  director?: string;
  protagonist?: string;
  actors?: string[];
  mediaType?: 'drama' | 'movie';
  type?: 'movie' | 'series';
  app?: 'lk21' | 'lookseries';
  disambiguator?: string;
  lang?: LanguageCode;
}

export interface BuiltDramaMetaTags {
  title: string;
  description: string;
  canonicalUrl: string;
  imageUrl: string | null;
  imageAlt: string;
  provider: string;
  genre: string[];
  subtitle: string | null;
  episodeCount: number | null;
}

function cleanMetaTitleInput(rawTitle: unknown, fallback = 'Drama Pilihan'): string {
  const rawStr = typeof rawTitle === 'string' ? rawTitle : '';
  const cleaned = cleanSeoDescription(rawStr);
  const withoutBrand = cleaned
    .replace(
      /\s*\|\s*(?:Sinopsis dan Episode|Synopsis and Episodes)\s*\|\s*Layar\s?Drama\s*$/i,
      ''
    )
    .replace(/\s*\|\s*Layar\s?Drama\s*$/i, '')
    .trim();
  return withoutBrand || fallback;
}

export function generateUniqueTitle(
  drama: Omit<
    Partial<DramaItem>,
    'description' | 'seoSummaryId' | 'seoDisambiguator' | 'year' | 'provider' | 'status'
  > &
    Partial<DramaMetaInput> & {
      title: string;
    },
  lang?: LanguageCode,
  originUrl: string = DEFAULT_SITE_ORIGIN
): string {
  const isMovie =
    drama.mediaType === 'movie' ||
    drama.type === 'movie' ||
    drama.provider === 'LK21' ||
    drama.provider === 'LookSeries' ||
    drama.app === 'lk21' ||
    drama.app === 'lookseries';
  const cleanTitle = cleanMetaTitleInput(
    drama.title,
    isMovie ? 'Film Pilihan' : 'Drama Pilihan'
  );
  const epCount =
    typeof drama.chapterCount === 'number' &&
    Number.isFinite(drama.chapterCount) &&
    drama.chapterCount > 0
      ? Math.floor(drama.chapterCount)
      : 0;
  const effectiveLang: LanguageCode = lang ?? 'id';
  const rawDisambiguator = cleanSeoDescription(
    drama.disambiguator || drama.seoDisambiguator || ''
  );
  const baseDisplayTitle = isMovie
    ? formatMovieDisplayTitle(cleanTitle, drama.year ? String(drama.year) : undefined)
    : cleanTitle;
  const displayTitle =
    rawDisambiguator &&
    !baseDisplayTitle.toLowerCase().includes(rawDisambiguator.toLowerCase())
      ? `${baseDisplayTitle} (${rawDisambiguator})`
      : baseDisplayTitle;
  const normalizedProv = drama.provider
    ? normalizeMediaProviderName(drama.provider)
    : undefined;
  const path = drama.bookId
    ? getDramaPath(drama.bookId, cleanTitle, normalizedProv, drama.slug)
    : `/dramaboxv2/detail/${slugifyDramaTitle(cleanTitle)}`;
  const meta = generateMetadata({
    page: isMovie ? 'movie' : 'drama',
    lang: effectiveLang,
    origin: originUrl,
    pathname: path,
    title: displayTitle,
    providerName: drama.provider,
    episodeCount: epCount > 0 ? epCount : undefined,
    tags: drama.tags || drama.genres || drama.genre || [],
    hasVerifiedSubIndo: hasVerifiedSubIndoLabel(drama),
  });
  return meta.title;
}

export function generateUniqueMetaDescription(
  drama: Omit<
    Partial<DramaItem>,
    'description' | 'seoSummaryId' | 'seoDisambiguator' | 'year' | 'provider' | 'status'
  > &
    Partial<DramaMetaInput> & { title: string; disambiguator?: string },
  lang?: LanguageCode,
  originUrl: string = DEFAULT_SITE_ORIGIN
): string {
  const isMovie =
    drama.mediaType === 'movie' ||
    drama.type === 'movie' ||
    drama.provider === 'LK21' ||
    drama.provider === 'LookSeries' ||
    drama.app === 'lk21' ||
    drama.app === 'lookseries';
  const cleanTitle = cleanMetaTitleInput(
    drama.title,
    isMovie ? 'Film Pilihan' : 'Drama Pilihan'
  );
  const epCount =
    (Array.isArray(drama.episodes) && drama.episodes.length > 0
      ? drama.episodes.length
      : 0) ||
    (typeof drama.chapterCount === 'number' &&
    Number.isFinite(drama.chapterCount) &&
    drama.chapterCount > 0
      ? Math.floor(drama.chapterCount)
      : 0) ||
    (typeof drama.episodeCount === 'number' &&
    Number.isFinite(drama.episodeCount) &&
    drama.episodeCount > 0
      ? Math.floor(drama.episodeCount)
      : 0);
  const effectiveLang: LanguageCode = lang ?? 'id';
  const rawDisambiguator = cleanSeoDescription(
    drama.disambiguator || drama.seoDisambiguator || ''
  );
  const cleanedRawSynopsis = cleanSeoDescription(drama.description ?? drama.synopsis);
  const combinedTags = Array.from(
    new Set(
      [
        ...(drama.tags || []),
        ...(drama.genres || []),
        ...(drama.genre || []),
      ]
        .map((t) => cleanSeoDescription(String(t || '')))
        .filter(Boolean)
    )
  );
  const hasVerifiedSub = hasVerifiedSubIndoLabel({
    hasSubIndo: drama.hasSubIndo,
    subtitle: drama.subtitle,
    subtitles: drama.subtitles,
    title: cleanTitle,
    tags: combinedTags,
  });

  const normalizedProv = drama.provider
    ? normalizeMediaProviderName(drama.provider)
    : undefined;
  const path = drama.bookId
    ? getDramaPath(drama.bookId, cleanTitle, normalizedProv, drama.slug)
    : `/dramaboxv2/detail/${slugifyDramaTitle(cleanTitle)}`;
  const meta = generateMetadata({
    page: isMovie ? 'movie' : 'drama',
    lang: effectiveLang,
    origin: originUrl,
    pathname: path,
    title: isMovie
      ? formatMovieDisplayTitle(cleanTitle, drama.year ? String(drama.year) : undefined)
      : cleanTitle,
    description: cleanedRawSynopsis || undefined,
    status: cleanSeoDescription(drama.status || '') || undefined,
    providerName: drama.provider,
    episodeCount: epCount > 0 ? epCount : undefined,
    tags: combinedTags,
    hasVerifiedSubIndo: hasVerifiedSub,
    protagonist: drama.protagonist,
    actors: drama.actors,
    director: drama.director,
    year: drama.year ?? undefined,
    area: drama.area,
  });

  let finalDesc = meta.description;
  if (
    rawDisambiguator &&
    !finalDesc.toLowerCase().includes(rawDisambiguator.toLowerCase())
  ) {
    const disambigTag = ` (${rawDisambiguator})`;
    const budget = Math.max(40, 154 - disambigTag.length);
    let base = finalDesc.replace(/[.!?]+$/, '');
    if (base.length > budget) {
      const slice = base.slice(0, budget);
      const cutAt = slice.lastIndexOf(' ');
      base = (cutAt >= 30 ? slice.slice(0, cutAt) : slice).replace(
        /[,:;.\-–—\s]+$/,
        ''
      );
    }
    finalDesc = `${base}${disambigTag}.`;
  }
  return finalDesc;
}

export function buildDramaMetaTags(
  drama: DramaMetaInput,
  requestUrl: string = DEFAULT_SITE_ORIGIN
): BuiltDramaMetaTags {
  let reqProvSlug = '';
  let reqSlug = '';
  if (requestUrl && typeof requestUrl === 'string') {
    try {
      const parsedReq = new URL(requestUrl, DEFAULT_SITE_ORIGIN);
      const reqMatch = parsedReq.pathname.match(
        /^\/([^/]+)\/(?:detail|watch)\/([^/?#]+)/i
      );
      if (reqMatch) {
        reqProvSlug = decodeURIComponent(reqMatch[1]).trim().toLowerCase();
        reqSlug = decodeURIComponent(reqMatch[2]).trim().toLowerCase();
      }
    } catch {
      // Ignore malformed requestUrl
    }
  }

  const rawProv = String(
    drama.provider ||
      (drama.app === 'lookseries'
        ? 'LookSeries'
        : drama.app === 'lk21'
          ? 'LK21'
          : '') ||
      drama.providerSlug ||
      reqProvSlug ||
      'DramaBoxV2'
  ).trim();
  const isMovieProvider =
    rawProv.toUpperCase() === 'LK21' ||
    rawProv.toUpperCase() === 'LOOKSERIES' ||
    rawProv.toLowerCase() === 'movie' ||
    rawProv.toLowerCase() === 'movies' ||
    drama.mediaType === 'movie' ||
    drama.type === 'movie' ||
    drama.app === 'lk21' ||
    drama.app === 'lookseries';
  const normalizedProvider: MediaProviderName =
    rawProv.toLowerCase() === 'lookseries' ||
    drama.app === 'lookseries' ||
    (isMovieProvider && /^ls-/i.test(String(drama.slug || reqSlug)))
      ? 'LookSeries'
      : isMovieProvider
        ? 'LK21'
        : normalizeMediaProviderName(rawProv);
  const providerSlug = isMovieProvider
    ? 'movie'
    : getProviderRouteSlug(normalizedProvider);
  const providerDisplay = formatProviderDisplayName(normalizedProvider);

  const cleanTitle = cleanMetaTitleInput(
    drama.title,
    isMovieProvider ? 'Film Pilihan' : 'Drama Pilihan'
  );
  const rawSlug = String(drama.slug || reqSlug || '')
    .split(/[?#]/)[0]
    .trim()
    .toLowerCase();
  const hasValidAuthoritativeSlug =
    Boolean(drama.authoritativeSlug) &&
    Boolean(rawSlug) &&
    !RESERVED_DRAMA_SLUGS.has(rawSlug) &&
    !/[\s/?#\\<>%"'`]/.test(rawSlug) &&
    !LEGACY_SLUGS_BRAND_RE.test(rawSlug) &&
    !hasStrictLegacyProviderIdSuffix(rawSlug);
  const canonicalSlug = hasValidAuthoritativeSlug
    ? rawSlug
    : resolveCanonicalDramaSlug({
        title: cleanTitle,
        slug: rawSlug,
        bookId: drama.bookId || drama.id,
        provider: normalizedProvider,
      });
  // Phase 1 i18n: when the request URL carries a language prefix
  // (/en/, /es/, /pt/, /th/, /ar/ or /tl/), the canonical (server hint or client
  // window.location.href) is the prefixed URL.
  const requestLangPrefix = (() => {
    try {
      const parsedReq = new URL(requestUrl, DEFAULT_SITE_ORIGIN);
      const m = parsedReq.pathname.match(/^\/(en|es|pt|th|ar|tl)(?=\/|$)/i);
      return m ? `/${m[1].toLowerCase()}` : '';
    } catch {
      return '';
    }
  })();
  const canonicalUrl = `${DEFAULT_SITE_ORIGIN}${requestLangPrefix}/${providerSlug}/detail/${encodeURIComponent(canonicalSlug)}`;

  const imageUrl = validateDramaPosterUrl(
    drama.poster || drama.cover || drama.coverHz || ''
  );
  const imageAlt = imageUrl ? `Poster ${cleanTitle}` : '';

  const genre = Array.from(
    new Set(
      [
        ...(drama.tags || []),
        ...(drama.genres || []),
        ...(drama.genre || []),
      ]
        .map((g) => cleanSeoDescription(String(g || '')))
        .filter(Boolean)
    )
  );
  const subtitle = resolveVerifiedSubtitleLabel({
    hasSubIndo: drama.hasSubIndo,
    subtitle: drama.subtitle,
    subtitles: drama.subtitles,
    title: cleanTitle,
    tags: genre,
  });

  const rawEpCount =
    (Array.isArray(drama.episodes) && drama.episodes.length > 0
      ? drama.episodes.length
      : 0) ||
    (typeof drama.chapterCount === 'number' &&
    Number.isFinite(drama.chapterCount) &&
    drama.chapterCount > 0
      ? Math.floor(drama.chapterCount)
      : 0) ||
    (typeof drama.episodeCount === 'number' &&
    Number.isFinite(drama.episodeCount) &&
    drama.episodeCount > 0
      ? Math.floor(drama.episodeCount)
      : 0);
  const episodeCount = rawEpCount > 0 ? rawEpCount : null;

  const detectedLang: LanguageCode =
    drama.lang ||
    detectLanguageFromContent(
      {
        title: cleanTitle,
        description: String(drama.description ?? drama.synopsis ?? ''),
        tags: genre,
        area: drama.area,
        provider: normalizedProvider,
      },
      'id'
    );

  const title = generateUniqueTitle(
    {
      ...drama,
      title: cleanTitle,
      slug: canonicalSlug,
      bookId: drama.bookId || drama.id || canonicalSlug,
      provider: normalizedProvider,
      mediaType: isMovieProvider ? 'movie' : 'drama',
      chapterCount: episodeCount ?? undefined,
      tags: genre,
      hasSubIndo: Boolean(subtitle),
      disambiguator: undefined,
      seoDisambiguator: undefined,
    },
    detectedLang,
    DEFAULT_SITE_ORIGIN
  );

  const description = generateUniqueMetaDescription(
    {
      ...drama,
      title: cleanTitle,
      slug: canonicalSlug,
      bookId: drama.bookId || drama.id || canonicalSlug,
      provider: normalizedProvider,
      mediaType: isMovieProvider ? 'movie' : 'drama',
      description: drama.description ?? drama.synopsis ?? '',
      seoSummaryId: undefined,
      disambiguator: undefined,
      seoDisambiguator: undefined,
      chapterCount: episodeCount ?? undefined,
      tags: genre,
      hasVerifiedSubIndo: Boolean(subtitle),
      hasSubIndo: Boolean(subtitle),
    } as Parameters<typeof generateUniqueMetaDescription>[0] & { hasVerifiedSubIndo?: boolean },
    detectedLang,
    DEFAULT_SITE_ORIGIN
  );

  return {
    title,
    description,
    canonicalUrl,
    imageUrl,
    imageAlt,
    provider: providerDisplay,
    genre,
    subtitle,
    episodeCount,
  };
}

function isGenericEpisodeLabel(rawTitle: string, episodeNumber: number): boolean {
  const cleaned = cleanSeoDescription(rawTitle).toLowerCase();
  if (!cleaned) return true;
  if (cleaned === String(episodeNumber)) return true;
  return /^(?:ep|eps|episode|episodio|tập|ตอนที่|第)?\s*\d+(?:\s*[话集화])?$/i.test(
    cleaned
  );
}

export interface DramaSeoFallbackInput {
  title: string;
  providerName?: string;
  episodeNumber?: number;
  episodeCount?: number;
  episodeTitle?: string;
  isMovie?: boolean;
  lang?: LanguageCode;
  tags?: string[];
}

export function buildDramaFallbackDescription(
  input: DramaSeoFallbackInput
): string {
  const rawTitle = cleanSeoDescription(input.title) || 'Short Drama';
  const title = stripLeadingWatchPrefix(rawTitle) || rawTitle;
  const providerLabel = formatProviderDisplayName(input.providerName);
  const providerPhraseId = providerLabel ? ` di ${providerLabel}` : '';
  const providerPhraseEn = providerLabel ? ` on ${providerLabel}` : '';
  const providerPhrasePt = providerLabel ? ` na ${providerLabel}` : '';
  const epCount = Math.max(1, Math.floor(Number(input.episodeCount) || 1));
  const hasSpecificEpisode =
    typeof input.episodeNumber === 'number' &&
    Number.isFinite(input.episodeNumber) &&
    input.episodeNumber >= 1;
  const epNum = hasSpecificEpisode
    ? Math.max(1, Math.floor(input.episodeNumber!))
    : 1;
  const epTitle = cleanSeoDescription(input.episodeTitle);
  const epTitlePart =
    epTitle &&
    !isGenericEpisodeLabel(epTitle, epNum) &&
    epTitle.toLowerCase() !== title.toLowerCase()
      ? ` — ${epTitle}`
      : '';
  const cleanTags = (input.tags || [])
    .map((tg) => cleanSeoDescription(tg))
    .filter(Boolean)
    .slice(0, 2);
  const lang: LanguageCode = input.lang ?? 'en';
  const tagsSuffix =
    cleanTags.length > 0
      ? lang === 'cn'
        ? ` 类型：${cleanTags.join('、')}。`
        : ` Genre: ${cleanTags.join(', ')}.`
      : '';
  const epMetaId = [
    epCount > 1 ? `${epCount} Episode` : '',
    ...cleanTags,
  ]
    .filter(Boolean)
    .join(', ');
  const epMetaEn = [
    epCount > 1 ? `${epCount} Episodes` : '',
    ...cleanTags,
  ]
    .filter(Boolean)
    .join(', ');

  if (input.isMovie && epCount <= 1 && (!hasSpecificEpisode || epNum <= 1)) {
    const movieTemplates: Record<LanguageCode, string> = {
      id: `Tonton film ${title} HD di LayarDrama${providerPhraseId ? ` (${providerLabel})` : ''} dengan dukungan subtitle sesuai ketersediaan rilis.${tagsSuffix}`,
      en: `Watch ${title} in HD on LayarDrama with available subtitles.${tagsSuffix}`,
      cn: `在 LayarDrama 免费无广告高清在线观看电影《${title}》。${tagsSuffix}`,
      vi: `Xem miễn phí phim ${title} Full HD không quảng cáo với phụ đề tại LayarDrama.${tagsSuffix}`,
      es: `Ver gratis la película ${title} en Full HD sin anuncios en LayarDrama.${tagsSuffix}`,
      pt: `Assista ${title} em HD no LayarDrama${providerPhrasePt ? ` (${providerLabel})` : ''} com legendas disponíveis.${tagsSuffix}`,
      ko: `LayarDrama에서 영화 ${title}을(를) 광고 없이 Full HD로 무료 감상하세요.${tagsSuffix}`,
      ja: `LayarDramaで映画『${title}』を広告なしFull HD字幕付きで無料視聴。${tagsSuffix}`,
      th: `ดูฟรีภาพยนตร์ ${title} ความคมชัด Full HD ไม่มีโฆษณาที่ LayarDrama${tagsSuffix}`,
      ar: `شاهد فيلم ${title} مجانًا بجودة Full HD بدون إعلانات على LayarDrama${tagsSuffix}`,
      ms: `Tonton percuma filem ${title} dalam kualiti Full HD tanpa iklan di LayarDrama.${tagsSuffix}`,
      tl: `Panoorin nang libre at walang ads ang ${title} sa Full HD sa LayarDrama.${tagsSuffix}`,
    };
    return (movieTemplates[lang] || movieTemplates.en).trim();
  }

  if (hasSpecificEpisode) {
    const epTemplates: Record<LanguageCode, string> = {
      id: `Streaming ${title} Episode ${epNum}${epTitlePart} (${epCount} ep) HD${providerPhraseId} di LayarDrama dengan pilihan subtitle di pemutar.${tagsSuffix}`,
      en: `Stream ${title} Episode ${epNum}${epTitlePart} (${epCount} eps) in crisp HD${providerPhraseEn} with available subtitles on LayarDrama.${tagsSuffix}`,
      cn: `在 LayarDrama 免费无广告高清观看 ${title} 第${epNum}集${epTitlePart}（全${epCount}集）。${tagsSuffix}`,
      vi: `Xem miễn phí ${title} Tập ${epNum}${epTitlePart} (${epCount} tập) chất lượng HD tại LayarDrama.${tagsSuffix}`,
      es: `Ver gratis ${title} Episodio ${epNum}${epTitlePart} (${epCount} episodios) sin anuncios en HD en LayarDrama.${tagsSuffix}`,
      pt: `Assista ${title} Episódio ${epNum}${epTitlePart} (${epCount} eps) em HD nítido${providerPhrasePt} com legendas disponíveis no LayarDrama.${tagsSuffix}`,
      ko: `LayarDrama에서 ${title} ${epNum}화${epTitlePart} (총 ${epCount}부작)을 선명한 HD 화질로 무료 감상하세요.${tagsSuffix}`,
      ja: `LayarDramaで${title} 第${epNum}話${epTitlePart}（全${epCount}話）を高画質HDで無料視聴。${tagsSuffix}`,
      th: `ดูฟรี ${title} ตอนที่ ${epNum}${epTitlePart} (ทั้งหมด ${epCount} ตอน) คมชัดระดับ HD ได้ที่ LayarDrama${tagsSuffix}`,
      ar: `شاهد مجانًا ${title} الحلقة ${epNum}${epTitlePart} (إجمالي ${epCount} حلقة) بجودة HD على LayarDrama${tagsSuffix}`,
      ms: `Tonton percuma ${title} Episod ${epNum}${epTitlePart} (${epCount} episod) dalam kualiti HD di LayarDrama.${tagsSuffix}`,
      tl: `Panoorin nang libre ang ${title} Episode ${epNum}${epTitlePart} (${epCount} episodes) sa malinaw na HD sa LayarDrama.${tagsSuffix}`,
    };
    return (epTemplates[lang] || epTemplates.en).trim();
  }

  const seriesTemplates: Record<LanguageCode, string> = {
    id: `${title}${epMetaId ? ` (${epMetaId})` : ''} — Nonton drama pendek full episode online HD${providerPhraseId} gratis tanpa iklan di LayarDrama.`,
    en: `${title}${epMetaEn ? ` (${epMetaEn})` : ''} — Watch short drama full episodes online HD${providerPhraseEn} ad-free with available subtitles on LayarDrama.`,
    cn: `${title}（共${epCount}集）— 在 LayarDrama 免费无广告高清观看热门短剧全集。${tagsSuffix}`,
    vi: `${title} (${epCount} tập) — Xem miễn phí trọn bộ phim ngắn chất lượng HD tại LayarDrama.${tagsSuffix}`,
    es: `${title} (${epCount} episodios) — Ver gratis todos los episodios del drama corto en HD en LayarDrama.${tagsSuffix}`,
    pt: `${title} (${epCount} episódios) — Assista grátis a todos os episódios do drama curto em HD no LayarDrama.${tagsSuffix}`,
    ko: `${title} (총 ${epCount}부작) — LayarDrama에서 인기 숏드라마 전편을 선명한 HD로 무료 시청하세요.${tagsSuffix}`,
    ja: `${title}（全${epCount}話）— LayarDramaで話題のショートドラマ全話を高画質HDで無料視聴。${tagsSuffix}`,
    th: `${title} (${epCount} ตอน) — ดูฟรีมินิซีรีส์ครบทุกตอน คมชัดระดับ HD ที่ LayarDrama${tagsSuffix}`,
    ar: `${title} (${epCount} حلقة) — شاهد مجانًا كل حلقات الدراما القصيرة بجودة HD على LayarDrama${tagsSuffix}`,
    ms: `${title} (${epCount} episod) — Tonton percuma drama pendek episod penuh dalam kualiti HD di LayarDrama.${tagsSuffix}`,
    tl: `${title} (${epCount} episodes) — Panoorin nang libre ang buong episode ng short drama sa HD sa LayarDrama.${tagsSuffix}`,
  };
  return (seriesTemplates[lang] || seriesTemplates.en).trim();
}

export function resolveDramaSeoDescriptionFields(input: {
  title: string;
  providerName?: string;
  rawDescription?: string | null;
  episodeNumber?: number;
  episodeCount?: number;
  episodeTitle?: string;
  isMovie?: boolean;
  lang?: LanguageCode;
  tags?: string[];
}): {
  seriesDescription: string;
  episodeLabel: string;
  episodeDescription: string;
} {
  const cleanTitle = cleanSeoDescription(input.title) || 'Short Drama';
  const epCount = Math.max(1, Math.floor(Number(input.episodeCount) || 1));
  const safeEp = Math.max(1, Math.floor(Number(input.episodeNumber) || 1));
  const isSingleMovie = Boolean(input.isMovie) && epCount <= 1 && safeEp <= 1;
  const cleanRawDesc = cleanSeoDescription(input.rawDescription);
  const cleanEpTitle = cleanSeoDescription(input.episodeTitle);
  const hasDistinctEpTitle =
    Boolean(cleanEpTitle) &&
    !isGenericEpisodeLabel(cleanEpTitle, safeEp) &&
    cleanEpTitle.toLowerCase() !== cleanTitle.toLowerCase();

  const episodeLabel = isSingleMovie
    ? cleanTitle
    : hasDistinctEpTitle
    ? `${cleanTitle} - Episode ${safeEp}: ${cleanEpTitle}`
    : `${cleanTitle} - Episode ${safeEp}`;

  const seriesFallback = buildDramaFallbackDescription({
    title: cleanTitle,
    providerName: input.providerName,
    episodeCount: epCount,
    isMovie: isSingleMovie,
    lang: input.lang,
    tags: input.tags,
  });
  const seriesDescription = cleanRawDesc || seriesFallback;

  let episodeDescription = '';
  if (cleanRawDesc) {
    if (isSingleMovie) {
      episodeDescription = cleanRawDesc;
    } else {
      const epRegex = new RegExp(
        `(?:episode|episod|episodio|ep|tập|ตอนที่)\\s*0?${safeEp}\\b|第\\s*0?${safeEp}\\s*[话集]|\\b0?${safeEp}화`,
        'i'
      );
      if (epRegex.test(cleanRawDesc)) {
        episodeDescription = cleanRawDesc;
      } else {
        const epPrefix = hasDistinctEpTitle
          ? `${cleanTitle} Episode ${safeEp} (${cleanEpTitle})`
          : `${cleanTitle} Episode ${safeEp}`;
        episodeDescription = `${epPrefix} — ${cleanRawDesc}`;
      }
    }
  } else {
    episodeDescription = buildDramaFallbackDescription({
      title: cleanTitle,
      providerName: input.providerName,
      episodeNumber: safeEp,
      episodeCount: epCount,
      episodeTitle: cleanEpTitle,
      isMovie: isSingleMovie,
      lang: input.lang,
      tags: input.tags,
    });
  }

  return {
    seriesDescription:
      seriesDescription || `Watch ${cleanTitle} ad-free in HD on LayarDrama.`,
    episodeLabel,
    episodeDescription:
      episodeDescription ||
      `Watch ${episodeLabel} ad-free in HD on LayarDrama.`,
  };
}

export function buildDescriptivePosterAlt(
  title: string,
  options?: {
    providerName?: string;
    isMovie?: boolean;
    genres?: string[];
  }
): string {
  const sanitized = cleanSeoDescription(title);
  const mediaLabel = options?.isMovie ? 'film' : 'drama pendek';
  const isGenericPlaceholder =
    !sanitized || /^(?:poster|image|img|thumbnail|cover|banner|photo)$/i.test(sanitized);
  const cleanTitle = isGenericPlaceholder
    ? options?.isMovie
      ? 'Film Pilihan'
      : 'Serial Pendek'
    : sanitized;
  const rawProv = options?.providerName
    ? formatProviderDisplayName(options.providerName)
    : '';
  const providerPart = rawProv && rawProv !== 'All Providers' ? ` (${rawProv})` : '';
  const cleanGenres = (options?.genres || [])
    .map((g) => cleanSeoDescription(g))
    .filter(Boolean)
    .slice(0, 2);
  const genrePart = cleanGenres.length > 0 ? ` — ${cleanGenres.join(', ')}` : '';
  if (!isGenericPlaceholder && /^poster\b/i.test(cleanTitle)) {
    return cleanTitle.toLowerCase().includes('layardrama')
      ? cleanTitle
      : `${cleanTitle}${providerPart}${genrePart} di LayarDrama`;
  }
  return `Poster ${mediaLabel} ${cleanTitle}${providerPart}${genrePart} di LayarDrama`;
}

const INDONESIAN_DETAIL_MARKERS_RE =
  /\b(?:dan|yang|dengan|untuk|dari|pada|dalam|sebuah|seorang|kisah|cerita|perjuangan|cinta|kehidupan|rahasia|pewaris|keluarga|pernikahan|balas|dendam|setelah|karena|ketika|hingga|namun|tetapi|bersama|menjadi|kembali|menikah|takdir|putri|pendekar|tanpa|demi|saat|nonton|lengkap|sub indo)\b/gi;

const ENGLISH_DETAIL_MARKERS_RE =
  /\b(?:the|and|with|her|his|she|he|for|from|into|after|before|when|while|until|who|whose|secret|billionaire|contract|revenge|love|wife|husband|bride|boss|ceo|return|returns|hidden|empire|princess|prince|family|marriage|married|betrayal|heiress|heir|discover|discovers|uncovers|protects|protect|years|year|life|city|company|world|story|vow|agent|chronicles|penny|night|midnight|shadow|crown|heart|golden|broken|double|fake|true|rich|poor|master|royal|king|queen|lady|lord|girl|boy|man|woman|boxing|champ|mob|mafia|unexpected|tycoon|secretly|film|movie|series|episode|episodes)\b/gi;

const GENRE_TRANSLATION_ID_MAP: Record<string, string> = {
  romance: 'Romansa',
  romantic: 'Romansa',
  ceo: 'CEO & Korporat',
  billionaire: 'Miliarder',
  tycoon: 'Konglomerat',
  revenge: 'Balas Dendam',
  rebirth: 'Kelahiran Kembali',
  fantasy: 'Fantasi',
  historical: 'Sejarah & Kerajaan',
  costume: 'Kostum Klasik',
  action: 'Aksi',
  comedy: 'Komedi',
  drama: 'Drama',
  family: 'Drama Keluarga',
  thriller: 'Thriller',
  mystery: 'Misteri',
  crime: 'Kriminal',
  horror: 'Horor',
  'sci-fi': 'Fiksi Ilmiah',
  scifi: 'Fiksi Ilmiah',
  adventure: 'Petualangan',
  urban: 'Urban Modern',
  modern: 'Modern',
  marriage: 'Pernikahan Kontrak',
  'contract marriage': 'Pernikahan Kontrak',
  'flash marriage': 'Nikah Kilat',
  'hidden identity': 'Identitas Tersembunyi',
  'second chance': 'Kesempatan Kedua',
  anime: 'Anime',
  animation: 'Animasi',
  dubbed: 'Sulih Suara',
  supernatural: 'Supranatural',
  cultivation: 'Kultivasi',
  martial: 'Seni Bela Diri',
  'martial arts': 'Seni Bela Diri',
  suspense: 'Ketegangan',
  melodrama: 'Melodrama',
  youth: 'Remaja',
  school: 'Kehidupan Kampus',
};

export function mapGenreToIndonesian(tag: string): string {
  const clean = cleanSeoDescription(tag);
  if (!clean) return '';
  const mapped = GENRE_TRANSLATION_ID_MAP[clean.toLowerCase()];
  return mapped || clean;
}

export function isPredominantlyEnglishDramaMetadata(input: {
  title?: string;
  description?: string | null;
  tags?: string[];
  protagonist?: string;
  area?: string;
}): boolean {
  const title = cleanSeoDescription(input.title || '');
  const desc = cleanSeoDescription(input.description || '');
  const combined = `${title} ${desc}`.trim();
  if (!combined) return false;

  // Reject if non-Latin scripts dominate (CJK, Korean, Japanese, Thai, etc.) without English narrative prose
  const nonLatinCount = (
    combined.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\u0e00-\u0e7f]/g) || []
  ).length;
  const englishMatches = combined.match(ENGLISH_DETAIL_MARKERS_RE) || [];
  if (nonLatinCount > 4 && englishMatches.length < 2) {
    return false;
  }

  const idMatches = combined.match(INDONESIAN_DETAIL_MARKERS_RE) || [];
  if (idMatches.length >= 2) {
    return false;
  }
  if (idMatches.length === 1 && englishMatches.length < 3) {
    return false;
  }

  if (englishMatches.length >= 2) {
    return true;
  }

  // Short English title with no Indonesian description yet
  const latinWords = combined.match(/[a-zA-Z]{3,}/g) || [];
  if (latinWords.length >= 2 && idMatches.length === 0) {
    const tagText = (input.tags || []).join(' ');
    const tagEn = (tagText.match(ENGLISH_DETAIL_MARKERS_RE) || []).length;
    if (englishMatches.length >= 1 || tagEn >= 1 || !desc) {
      return true;
    }
  }
  return false;
}

function hashDeterministicText(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function formatIndonesianList(items: string[]): string {
  const clean = items.map((s) => s.trim()).filter(Boolean);
  if (clean.length === 0) return '';
  if (clean.length === 1) return clean[0];
  if (clean.length === 2) return `${clean[0]} dan ${clean[1]}`;
  return `${clean.slice(0, -1).join(', ')}, serta ${clean[clean.length - 1]}`;
}

function buildIndonesianPremiseCue(
  title: string,
  description: string,
  mappedGenres: string[]
): string {
  const hay = `${title} ${description} ${mappedGenres.join(' ')}`.toLowerCase();
  const cues: string[] = [];

  if (/\b(mafia|mob|gang|underworld|cartel|syndicate)\b/i.test(hay)) {
    cues.push('bentrokan kekuasaan di dunia bawah tanah dan intrik loyalitas keluarga');
  }
  if (/\b(boxing|champ|champion|fighter|martial|ring|arena)\b/i.test(hay)) {
    cues.push('perjuangan seorang petarung berbakat yang menyembunyikan kekuatan aslinya');
  }
  if (/\b(bride|marriage|married|wedding|husband|wife|contract|fiance|fiancee)\b/i.test(hay)) {
    cues.push('ikatan pernikahan tak terduga yang perlahan menumbuhkan kepercayaan di tengah tekanan');
  }
  if (/\b(ceo|boss|billionaire|tycoon|company|corporate|empire|heir|heiress|foreclosure|bakery|cafe|business)\b/i.test(hay)) {
    cues.push('dinamika dunia bisnis, perebutan pengaruh, serta rahasia status tokoh utama');
  }
  if (/\b(revenge|betray|betrayal|rebirth|reborn|enemy|court|truth)\b/i.test(hay)) {
    cues.push('pengungkapan pengkhianatan masa lalu dan langkah balasan yang penuh kejutan');
  }
  if (/\b(hidden|secret|disguise|undercover|identity)\b/i.test(hay) && cues.length < 2) {
    cues.push('identitas tersembunyi yang mengubah arah hubungan para tokohnya');
  }
  if (/\b(palace|emperor|empress|king|queen|princess|prince|royal|dynasty|historical)\b/i.test(hay) && cues.length < 2) {
    cues.push('persaingan istana klasik dan strategi mempertahankan kehormatan keluarga');
  }

  if (cues.length === 0) {
    return 'konflik emosional antara ambisi pribadi, rahasia masa lalu, dan keteguhan pilihan hati tokoh utamanya';
  }
  return cues.slice(0, 2).join(' yang berpadu dengan ');
}

export function buildUniqueIndonesianDetailSummary(input: {
  title: string;
  slug?: string;
  providerName?: string;
  description?: string | null;
  genres?: string[];
  episodeCount?: number;
  status?: string;
  year?: string | number;
  area?: string;
  director?: string;
  cast?: string[];
  isMovie?: boolean;
  hasVerifiedSubIndo?: boolean;
}): { heading: string; paragraphs: string[] } {
  const cleanTitle = cleanSeoDescription(input.title) || 'Judul Pilihan';
  const cleanSourceDesc = cleanSeoDescription(input.description);
  const rawProv = input.providerName
    ? formatProviderDisplayName(input.providerName)
    : '';
  const providerDisplay =
    rawProv && rawProv !== 'All Providers' ? rawProv : 'LayarDrama';
  const mappedGenres = Array.from(
    new Set(
      (input.genres || [])
        .map((g) => mapGenreToIndonesian(g))
        .filter(Boolean)
    )
  ).slice(0, 4);
  const genrePhrase = formatIndonesianList(mappedGenres);
  const epCount =
    typeof input.episodeCount === 'number' && Number.isFinite(input.episodeCount)
      ? Math.max(0, Math.floor(input.episodeCount))
      : 0;
  const isSingleMovie = Boolean(input.isMovie) && epCount <= 1;
  const cleanStatus = cleanSeoDescription(input.status || '').toLowerCase();
  const statusPhrase =
    cleanStatus === 'completed' || cleanStatus === 'tamat'
      ? 'berstatus tamat sehingga seluruh rangkaian konfliknya dapat diikuti secara maraton sampai tuntas'
      : cleanStatus === 'ongoing'
        ? 'berstatus ongoing dengan pembaruan episode lanjutan yang terus bertambah secara berkala'
        : 'dirancang agar pemirsa bisa menikmati ketegangan konflik di setiap pergantian babak secara terstruktur';
  const yearText = input.year ? String(input.year).trim() : '';
  const areaText = cleanSeoDescription(input.area || '');
  const directorText = cleanSeoDescription(input.director || '');
  const castList = (input.cast || [])
    .map((c) => cleanSeoDescription(c))
    .filter(Boolean)
    .slice(0, 3);

  const premiseCue = buildIndonesianPremiseCue(
    cleanTitle,
    cleanSourceDesc,
    mappedGenres
  );

  const variant = hashDeterministicText(
    `${input.slug || cleanTitle}|${providerDisplay}`
  ) % 4;

  const headingVariants = [
    `Mengenal ${cleanTitle} dalam Bahasa Indonesia`,
    `Panduan Menonton & Latar Cerita ${cleanTitle}`,
    `Ringkasan Kontekstual: ${cleanTitle}`,
    `Catatan Penonton Indonesia untuk ${cleanTitle}`,
  ];

  const episodeFact = isSingleMovie
    ? 'hadir sebagai tayangan film penuh berdurasi lengkap tanpa terpotong episode terpisah'
    : epCount > 0
      ? `terdiri dari ${epCount} episode berdurasi ringkas dengan alur cepat yang mudah diikuti dari pembuka hingga klimaks`
      : 'tersusun dalam format episode vertikal berdurasi padat yang langsung mengarah pada inti permasalahan';

  const originFactParts = [
    yearText ? `rilis tahun ${yearText}` : '',
    areaText ? `berlatar produksi ${areaText}` : '',
    directorText ? `arahan sutradara ${directorText}` : '',
  ].filter(Boolean);
  const originSentence =
    originFactParts.length > 0
      ? ` Tayangan ini tercatat ${originFactParts.join(', ')} dengan pengemasan visual modern.`
      : ' Setiap pergantian adegannya menjaga tempo cerita tetap rapat serta fokus pada perkembangan karakter utama bagi penggemar serial pendek.';
  const castSentence =
    castList.length > 0
      ? ` Deretan pemeran utama yang turut memperkuat karakterisasi cerita meliputi ${formatIndonesianList(castList)}.`
      : '';

  let introParagraph = '';
  if (variant === 0) {
    introParagraph = `${cleanTitle} merupakan ${isSingleMovie ? 'film pilihan' : 'seri drama pendek'} dari penyedia ${providerDisplay} yang${
      genrePhrase ? ` memadukan unsur ${genrePhrase}` : ' mengangkat drama emosional'
    } lewat sorotan utama pada ${premiseCue}. Tayangan ini ${episodeFact}, sekaligus ${statusPhrase}.${originSentence}${castSentence}`;
  } else if (variant === 1) {
    introParagraph = `Bagi penonton setia katalog ${providerDisplay}, ${cleanTitle} menghadirkan suguhan cerita${
      genrePhrase ? ` bernuansa ${genrePhrase}` : ' dramatis'
    } yang berpusat pada ${premiseCue}. Serial ini ${episodeFact}, dan disajikan dengan alur ${statusPhrase}.${originSentence}${castSentence}`;
  } else if (variant === 2) {
    introParagraph = `Dihadirkan melalui layanan ${providerDisplay}, ${cleanTitle}${
      genrePhrase ? ` menonjolkan perpaduan tema ${genrePhrase}` : ' menawarkan ketegangan cerita'
    } dengan konflik seputar ${premiseCue}. Keseluruhan kisahnya ${episodeFact} serta ${statusPhrase}.${castSentence}${originSentence}`;
  } else {
    introParagraph = `Jika kamu mencari tontonan ${genrePhrase ? `bertema ${genrePhrase}` : 'drama pendek'} dari penyedia ${providerDisplay}, ${cleanTitle} layak masuk daftar simak karena menyoroti ${premiseCue}. Penayangannya ${episodeFact} dan ${statusPhrase}.${originSentence}${castSentence}`;
  }

  const subPhrase =
    input.hasVerifiedSubIndo === false
      ? 'pemutaran video berkualitas HD yang nyaman di layar ponsel maupun desktop'
      : 'pemutaran video berkualitas HD dengan pilihan subtitle di pemutar sesuai ketersediaan rilis';
  const guideVariants = [
    `Di LayarDrama, halaman detail ${cleanTitle} menyajikan informasi alur cerita dalam bahasa Indonesia, daftar urutan episode yang rapi, serta navigasi cepat ke halaman penyedia ${providerDisplay} dan kategori genre terkait. Pemirsa di Indonesia dapat langsung menikmati ${subPhrase} agar setiap dialog dan perkembangan karakter terasa jelas sejak episode perdana.`,
    `Penonton di Indonesia dapat menelusuri panduan sinopsis ${cleanTitle}, memeriksa jumlah episode yang tersedia, serta menindaklanjuti rekomendasi serial sejenis langsung dari halaman resmi LayarDrama. Layanan pemutaran mendukung tampilan layar penuh lewat ${subPhrase}, ditambah tautan balik ke katalog ${providerDisplay} serta arsip genre terkait untuk memperluas daftar tontonanmu.`,
    `Halaman detail ${cleanTitle} di LayarDrama membantu penonton Indonesia mengikuti garis besar konflik tanpa merusak kejutan alur aslinya, sekaligus memudahkan lompatan antar-episode secara berurutan. Kamu cukup memilih episode awal dengan ${subPhrase}, lalu menjelajahi tautan penyedia ${providerDisplay} serta genre serupa yang terhubung di bawahnya.`,
    `Melalui LayarDrama, seluruh navigasi episode ${cleanTitle} tersusun praktis agar penonton dapat memahami konteks cerita sebelum memulai maraton dari episode pertama hingga bagian akhir tayangan. Selain menghadirkan ${subPhrase}, halaman ini juga menghubungkan kamu ke daftar drama ${providerDisplay} lainnya beserta kategori genre yang paling relevan.`,
  ];

  return {
    heading: headingVariants[variant],
    paragraphs: [
      introParagraph.replace(/\s+/g, ' ').trim(),
      guideVariants[variant].replace(/\s+/g, ' ').trim(),
    ],
  };
}

export const generateSeoSummaryId = buildUniqueIndonesianDetailSummary;

function formatEnglishList(items: string[]): string {
  const clean = items.map((s) => s.trim()).filter(Boolean);
  if (clean.length === 0) return '';
  if (clean.length === 1) return clean[0];
  if (clean.length === 2) return `${clean[0]} and ${clean[1]}`;
  return `${clean.slice(0, -1).join(', ')}, and ${clean[clean.length - 1]}`;
}

function buildEnglishPremiseCue(
  title: string,
  description: string,
  genres: string[]
): string {
  const hay = `${title} ${description} ${genres.join(' ')}`.toLowerCase();
  const cues: string[] = [];

  if (/\b(mafia|mob|gang|underworld|cartel|syndicate)\b/i.test(hay)) {
    cues.push('power struggles in the criminal underworld and shifting family loyalties');
  }
  if (/\b(boxing|champ|champion|fighter|martial|ring|arena)\b/i.test(hay)) {
    cues.push('the journey of a skilled fighter concealing their true strength');
  }
  if (/\b(bride|marriage|married|wedding|husband|wife|contract|fiance|fiancee)\b/i.test(hay)) {
    cues.push('an unexpected marriage arrangement that grows into genuine trust under pressure');
  }
  if (/\b(ceo|boss|billionaire|tycoon|company|corporate|empire|heir|heiress|foreclosure|bakery|cafe|business)\b/i.test(hay)) {
    cues.push('high-stakes boardroom rivalry, hidden status, and corporate ambition');
  }
  if (/\b(revenge|betray|betrayal|rebirth|reborn|enemy|court|truth)\b/i.test(hay)) {
    cues.push('uncovering past betrayals and orchestrating calculated countermoves');
  }
  if (/\b(hidden|secret|disguise|undercover|identity)\b/i.test(hay) && cues.length < 2) {
    cues.push('concealed identities that reshape every relationship in the story');
  }
  if (/\b(palace|emperor|empress|king|queen|princess|prince|royal|dynasty|historical)\b/i.test(hay) && cues.length < 2) {
    cues.push('court intrigue and strategic battles to protect royal honor');
  }

  if (cues.length === 0) {
    return 'emotional conflict shaped by personal ambition, buried secrets, and decisive turning points';
  }
  return cues.slice(0, 2).join(' combined with ');
}

export function buildUniqueEnglishDetailSummary(input: {
  title: string;
  slug?: string;
  providerName?: string;
  description?: string | null;
  genres?: string[];
  episodeCount?: number;
  status?: string;
  year?: string | number;
  area?: string;
  director?: string;
  cast?: string[];
  isMovie?: boolean;
  hasVerifiedSubIndo?: boolean;
}): { heading: string; paragraphs: string[] } {
  const cleanTitle = cleanSeoDescription(input.title) || 'Featured Title';
  const cleanSourceDesc = cleanSeoDescription(input.description);
  const rawProv = input.providerName
    ? formatProviderDisplayName(input.providerName)
    : '';
  const providerDisplay =
    rawProv && rawProv !== 'All Providers' ? rawProv : 'LayarDrama';
  const cleanGenres = Array.from(
    new Set(
      (input.genres || [])
        .map((g) => cleanSeoDescription(g))
        .filter(Boolean)
    )
  ).slice(0, 4);
  const genrePhrase = formatEnglishList(cleanGenres);
  const epCount =
    typeof input.episodeCount === 'number' && Number.isFinite(input.episodeCount)
      ? Math.max(0, Math.floor(input.episodeCount))
      : 0;
  const isSingleMovie = Boolean(input.isMovie) && epCount <= 1;
  const cleanStatus = cleanSeoDescription(input.status || '').toLowerCase();
  const statusPhrase =
    cleanStatus === 'completed' || cleanStatus === 'tamat'
      ? 'completed so viewers can binge the full storyline from opening scene to finale'
      : cleanStatus === 'ongoing'
        ? 'ongoing with regular episode updates added to the catalog'
        : 'structured to keep tension moving cleanly across every story arc';
  const yearText = input.year ? String(input.year).trim() : '';
  const areaText = cleanSeoDescription(input.area || '');
  const directorText = cleanSeoDescription(input.director || '');
  const castList = (input.cast || [])
    .map((c) => cleanSeoDescription(c))
    .filter(Boolean)
    .slice(0, 3);

  const premiseCue = buildEnglishPremiseCue(
    cleanTitle,
    cleanSourceDesc,
    cleanGenres
  );

  const variant = hashDeterministicText(
    `${input.slug || cleanTitle}|${providerDisplay}`
  ) % 4;

  const headingVariants = [
    `Contextual Summary: ${cleanTitle}`,
    `Story Overview & Watch Guide: ${cleanTitle}`,
    `About ${cleanTitle} on LayarDrama`,
    `Series Context & Episode Guide: ${cleanTitle}`,
  ];

  const episodeFact = isSingleMovie
    ? 'presented as a full-length feature film for uninterrupted viewing'
    : epCount > 0
      ? `told across ${epCount} compact episodes built for brisk pacing from start to climax`
      : 'delivered in a fast-paced vertical episode format focused directly on the core conflict';

  const originFactParts = [
    yearText ? `released in ${yearText}` : '',
    areaText ? `set in ${areaText}` : '',
    directorText ? `directed by ${directorText}` : '',
  ].filter(Boolean);
  const originSentence =
    originFactParts.length > 0
      ? ` This title is listed as ${originFactParts.join(', ')} with crisp modern staging.`
      : ' Each chapter keeps the narrative momentum tight and centered on character dynamics.';
  const castSentence =
    castList.length > 0
      ? ` Key cast members featured in the series include ${formatEnglishList(castList)}.`
      : '';

  let introParagraph = '';
  if (variant === 0) {
    introParagraph = `${cleanTitle} is a ${isSingleMovie ? 'featured movie' : 'short drama series'} from ${providerDisplay} that${
      genrePhrase ? ` blends ${genrePhrase}` : ' explores emotional drama'
    } around ${premiseCue}. The release is ${episodeFact}, and it is ${statusPhrase}.${originSentence}${castSentence}`;
  } else if (variant === 1) {
    introParagraph = `From the ${providerDisplay} catalog, ${cleanTitle} delivers a${
      genrePhrase ? ` ${genrePhrase}` : ' dramatic'
    } storyline centered on ${premiseCue}. It is ${episodeFact} and ${statusPhrase}.${originSentence}${castSentence}`;
  } else if (variant === 2) {
    introParagraph = `Available via ${providerDisplay}, ${cleanTitle}${
      genrePhrase ? ` highlights themes of ${genrePhrase}` : ' brings sharp dramatic tension'
    } through ${premiseCue}. The story is ${episodeFact}, while remaining ${statusPhrase}.${castSentence}${originSentence}`;
  } else {
    introParagraph = `For viewers browsing ${genrePhrase ? `${genrePhrase} titles` : 'short dramas'} on ${providerDisplay}, ${cleanTitle} stands out with a focus on ${premiseCue}. It is ${episodeFact} and ${statusPhrase}.${originSentence}${castSentence}`;
  }

  const subPhrase =
    input.hasVerifiedSubIndo === false
      ? 'adaptive HD streaming tailored for mobile and desktop screens'
      : 'adaptive HD playback with selectable in-player subtitles where available';
  const guideVariants = [
    `On LayarDrama, the ${cleanTitle} detail page organizes episode order, provider metadata, and quick links to the ${providerDisplay} hub alongside related genres. Viewers can start streaming immediately with ${subPhrase} and follow every turning point seamlessly.`,
    `Audiences on LayarDrama can review the ${cleanTitle} overview, check the full episode index, and jump into matching recommendations right from this page. Playback supports ${subPhrase}, plus direct navigation back to ${providerDisplay} and similar genre collections.`,
    `This ${cleanTitle} overview on LayarDrama outlines the central premise without spoiling late-series twists while keeping every episode accessible in sequence. Select any chapter to launch ${subPhrase}, or explore related ${providerDisplay} titles linked below.`,
    `Through LayarDrama, all episode links for ${cleanTitle} stay clearly structured so you can pick up from Episode 1 or resume your latest chapter anytime. Enjoy ${subPhrase} and browse connected ${providerDisplay} series and topic pages across the catalog.`,
  ];

  return {
    heading: headingVariants[variant],
    paragraphs: [
      introParagraph.replace(/\s+/g, ' ').trim(),
      guideVariants[variant].replace(/\s+/g, ' ').trim(),
    ],
  };
}

export function buildDramaSeoMetadata(
  drama: DramaItem,
  originUrl: string = DEFAULT_SITE_ORIGIN,
  lang?: LanguageCode
) {
  const effectiveLang: LanguageCode = lang ?? 'id';
  const built = buildDramaMetaTags(drama, originUrl);
  const isMovie =
    drama.mediaType === 'movie' ||
    drama.provider === 'LK21' ||
    drama.provider === 'LookSeries';
  const cleanTitle = cleanMetaTitleInput(
    drama.title,
    isMovie ? 'Film Pilihan' : 'Drama Pilihan'
  );
  const baseDisplayTitle = isMovie
    ? formatMovieDisplayTitle(cleanTitle, drama.year)
    : cleanTitle;
  const path = built.canonicalUrl.replace(/^https?:\/\/[^/]+/, '');
  const hasVerifiedSub = Boolean(built.subtitle);
  const cleanOrigin = (originUrl || DEFAULT_SITE_ORIGIN).replace(/\/+$/, '');
  const rawDescription =
    cleanSeoDescription(
      drama.description ?? (drama as DramaMetaInput).synopsis
    ) || undefined;
  const meta = generateMetadata({
    page: isMovie ? 'movie' : 'drama',
    lang: effectiveLang,
    origin: cleanOrigin,
    pathname: path,
    title: baseDisplayTitle,
    description: rawDescription,
    status: cleanSeoDescription(drama.status || '') || undefined,
    providerName: drama.provider,
    episodeCount: built.episodeCount ?? undefined,
    tags: built.genre,
    hasVerifiedSubIndo: hasVerifiedSub,
    protagonist: drama.protagonist,
    actors: drama.actors,
    director: drama.director,
    year: drama.year,
    area: drama.area,
    image: built.imageUrl || undefined,
    imageAlt: built.imageAlt || undefined,
    directImageUrl: true,
    keywords: [
      cleanTitle,
      ...(hasVerifiedSub
        ? [`Nonton ${cleanTitle} Sub Indo`, `Streaming ${cleanTitle} Subtitle Indonesia`]
        : [`Sinopsis ${cleanTitle}`, `Nonton ${cleanTitle} HD`]),
      'LayarDrama',
      built.provider,
      ...built.genre,
      ...(drama.year ? [String(drama.year)] : []),
      ...(drama.area ? [drama.area] : []),
      ...(drama.director ? [drama.director] : []),
      ...(drama.protagonist
        ? drama.protagonist.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 2)
        : []),
    ],
  });

  return {
    title: meta.title,
    description: meta.description,
    keywords: meta.keywords,
    canonicalUrl: built.canonicalUrl,
    image: built.imageUrl || '',
    imageAlt: built.imageAlt,
    openGraph: meta.openGraph,
    twitter: meta.twitter,
  };
}

const SCHEMA_PLACEHOLDER_RE = /^(?:unknown|n\/?a|none|null|undefined|-+|tba|tbd)$/i;

function cleanFactualSchemaText(value: unknown): string {
  const cleaned = cleanSeoDescription(
    typeof value === 'string' ? value : String(value ?? '')
  );
  if (!cleaned || SCHEMA_PLACEHOLDER_RE.test(cleaned)) return '';
  return cleaned;
}

function normalizeFactualSchemaDate(rawYearOrDate: unknown): string | null {
  if (rawYearOrDate === null || rawYearOrDate === undefined) return null;
  const raw = String(rawYearOrDate).trim();
  if (!raw || SCHEMA_PLACEHOLDER_RE.test(raw)) return null;
  if (/^(19\d{2}|20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(raw)) {
    return raw;
  }
  const yearMatch = raw.match(/\b(19\d{2}|20\d{2})\b/);
  if (yearMatch) {
    const yr = Number(yearMatch[1]);
    const maxYear = new Date().getUTCFullYear() + 1;
    if (yr >= 1900 && yr <= maxYear) {
      return String(yr);
    }
  }
  return null;
}

export function serializeSafeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

export function buildDramaJsonLd(
  drama: DramaItem | DramaMetaInput,
  episodes: EpisodeItem[],
  _originUrl: string,
  episodeNumber = 1,
  lang: LanguageCode = 'id'
) {
  const brandOrigin = DEFAULT_SITE_ORIGIN;
  const safeEpisodeNumber = Math.max(1, Math.floor(Number(episodeNumber) || 1));
  const metaInput = drama as DramaMetaInput;
  const built = buildDramaMetaTags(metaInput, brandOrigin);
  const dramaUrl = built.canonicalUrl;
  const dramaTitle = cleanMetaTitleInput(metaInput.title, 'Drama Pilihan');
  const rawSlug = dramaUrl.split('/detail/')[1] || slugifyDramaTitle(dramaTitle);
  const provSlug = getProviderRouteSlug(
    (metaInput.provider as MediaProviderName) || 'DramaBoxV2'
  );
  const epWatchUrl = `${brandOrigin}/${provSlug}/watch/${rawSlug}${safeEpisodeNumber > 1 ? `?ep=${safeEpisodeNumber}` : ''}`;

  const factualEpCount =
    episodes.length > 0
      ? episodes.length
      : built.episodeCount && built.episodeCount > 0
        ? built.episodeCount
        : 0;

  const isMovie =
    metaInput.mediaType === 'movie' ||
    metaInput.type === 'movie' ||
    metaInput.provider === 'LK21' ||
    metaInput.provider === 'LookSeries' ||
    metaInput.app === 'lk21' ||
    metaInput.app === 'lookseries';
  const isSingleMovie =
    isMovie &&
    metaInput.type !== 'series' &&
    factualEpCount <= 1 &&
    safeEpisodeNumber <= 1;

  const validatedCoverImage = built.imageUrl;
  const factualSynopsis = cleanSynopsis(
    metaInput.description ?? metaInput.synopsis
  );

  const rawProtagonist =
    typeof metaInput.protagonist === 'string' && metaInput.protagonist.trim()
      ? metaInput.protagonist
          .split(',')
          .map((s) => cleanFactualSchemaText(s))
          .filter(Boolean)
      : Array.isArray(metaInput.actors)
        ? metaInput.actors
            .map((s) => cleanFactualSchemaText(s))
            .filter(Boolean)
        : [];
  const actorList = rawProtagonist.map((name) => ({
    '@type': 'Person',
    name,
  }));

  const cleanedGenres = built.genre.filter(
    (g) => g && !SCHEMA_PLACEHOLDER_RE.test(g)
  );
  const directorName = cleanFactualSchemaText(drama.director);
  const countryName = cleanFactualSchemaText(drama.area);
  const factualReleaseDate = normalizeFactualSchemaDate(drama.year);

  const isId = lang === 'id';
  const breadcrumbItems: Array<Record<string, unknown>> = [
    {
      '@type': 'ListItem',
      position: 1,
      name: isId ? 'Beranda' : 'Home',
      item: `${brandOrigin}/`,
    },
    {
      '@type': 'ListItem',
      position: 2,
      name: isMovie
        ? isId
          ? 'Film HD'
          : 'Movies'
        : built.provider || formatProviderDisplayName(drama.provider),
      item: `${brandOrigin}/${isMovie ? 'movies' : `provider/${provSlug}`}`,
    },
    { '@type': 'ListItem', position: 3, name: dramaTitle, item: dramaUrl },
  ];

  if (!isSingleMovie && safeEpisodeNumber > 1) {
    breadcrumbItems.push({
      '@type': 'ListItem',
      position: 4,
      name: `Episode ${safeEpisodeNumber}`,
      item: epWatchUrl,
    });
  }

  const seriesId = `${dramaUrl}#${isSingleMovie ? 'movie' : 'tvseries'}`;
  const imageId = `${dramaUrl}#primaryimage`;
  const breadcrumbId = `${dramaUrl}#breadcrumb`;
  const webPageId = `${dramaUrl}#webpage`;
  const posterCaption = validatedCoverImage
    ? cleanImageCaption(
        factualSynopsis || built.description,
        dramaTitle,
        drama.provider,
        isSingleMovie
      )
    : '';

  const verifiedEpisodeNodes =
    !isSingleMovie && episodes.length > 0
      ? episodes
          .filter(
            (ep) =>
              ep &&
              Number.isFinite(Number(ep.episodeNumber)) &&
              Number(ep.episodeNumber) >= 1
          )
          .slice(0, 50)
          .map((ep) => {
            const epNum = Math.floor(Number(ep.episodeNumber));
            const rawEpTitle = cleanSeoDescription(ep.title);
            const hasDistinctName =
              rawEpTitle && !isGenericEpisodeLabel(rawEpTitle, epNum);
            return {
              '@type': 'Episode',
              episodeNumber: epNum,
              name: hasDistinctName
                ? `${dramaTitle} - Episode ${epNum}: ${rawEpTitle}`
                : `${dramaTitle} - Episode ${epNum}`,
              url: `${brandOrigin}/${provSlug}/watch/${rawSlug}${epNum > 1 ? `?ep=${epNum}` : ''}`,
              partOfSeries: {
                '@id': seriesId,
              },
            };
          })
      : [];

  const graphNodes: Array<Record<string, unknown>> = [
    {
      '@type': 'WebPage',
      '@id': webPageId,
      url: dramaUrl,
      mainEntityOfPage: dramaUrl,
      name: built.title,
      description: built.description,
      inLanguage: getHtmlLangTag(lang),
      ...(validatedCoverImage
        ? {
            primaryImageOfPage: {
              '@id': imageId,
            },
          }
        : {}),
      mainEntity: {
        '@id': seriesId,
      },
      breadcrumb: {
        '@id': breadcrumbId,
      },
      isPartOf: {
        '@type': 'WebSite',
        name: 'LayarDrama',
        url: `${brandOrigin}/`,
      },
    },
  ];

  if (validatedCoverImage) {
    graphNodes.push({
      '@type': 'ImageObject',
      '@id': imageId,
      url: validatedCoverImage,
      contentUrl: validatedCoverImage,
      caption: posterCaption || built.imageAlt,
      representativeOfPage: true,
    });
  }

  graphNodes.push({
    '@type': isSingleMovie ? 'Movie' : 'TVSeries',
    '@id': seriesId,
    name: dramaTitle,
    ...(factualSynopsis ? { description: factualSynopsis } : {}),
    ...(validatedCoverImage ? { image: validatedCoverImage } : {}),
    url: dramaUrl,
    mainEntityOfPage: dramaUrl,
    inLanguage: getHtmlLangTag(lang),
    ...(!isSingleMovie && factualEpCount > 0
      ? { numberOfEpisodes: factualEpCount }
      : {}),
    ...(cleanedGenres.length > 0 ? { genre: cleanedGenres } : {}),
    ...(directorName
      ? { director: { '@type': 'Person', name: directorName } }
      : {}),
    ...(isSingleMovie && countryName
      ? { countryOfOrigin: { '@type': 'Country', name: countryName } }
      : {}),
    ...(actorList.length > 0 ? { actor: actorList } : {}),
    ...(factualReleaseDate
      ? isSingleMovie
        ? { dateCreated: factualReleaseDate }
        : { datePublished: factualReleaseDate }
      : {}),
    ...(verifiedEpisodeNodes.length > 0
      ? { episode: verifiedEpisodeNodes }
      : {}),
    potentialAction: {
      '@type': 'WatchAction',
      target: epWatchUrl,
    },
  });

  graphNodes.push({
    '@type': 'BreadcrumbList',
    '@id': breadcrumbId,
    itemListElement: breadcrumbItems,
  });

  return {
    '@context': 'https://schema.org',
    '@graph': graphNodes,
  };
}

function removeMetaTag(selectorAttr: 'name' | 'property', attrValue: string) {
  document.head
    .querySelectorAll(`meta[${selectorAttr}="${attrValue}"]`)
    .forEach((el) => el.remove());
}

function upsertMetaTag(
  selectorAttr: 'name' | 'property',
  attrValue: string,
  content: string
) {
  const existing = Array.from(
    document.head.querySelectorAll<HTMLMetaElement>(
      `meta[${selectorAttr}="${attrValue}"]`
    )
  );
  let el = existing[0] ?? null;
  if (existing.length > 1) {
    existing.slice(1).forEach((dup) => dup.remove());
  }
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(selectorAttr, attrValue);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonicalLink(href: string) {
  const existing = Array.from(
    document.head.querySelectorAll<HTMLLinkElement>('link[rel="canonical"]')
  );
  let el = existing[0] ?? null;
  if (existing.length > 1) {
    existing.slice(1).forEach((dup) => dup.remove());
  }
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'canonical');
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

function upsertHreflangLinks(_href: string) {
  document.head
    .querySelectorAll('link[rel="alternate"][hreflang]')
    .forEach((el) => el.remove());
}

function upsertJsonLdScript(data: Record<string, unknown>) {
  document.head
    .querySelectorAll('script[type="application/ld+json"]')
    .forEach((el) => {
      if (el.id !== 'layar-drama-jsonld') el.remove();
    });
  let script = document.head.querySelector<HTMLScriptElement>(
    'script#layar-drama-jsonld[type="application/ld+json"]'
  );
  if (!script) {
    script = document.createElement('script');
    script.type = 'application/ld+json';
    script.id = 'layar-drama-jsonld';
    document.head.appendChild(script);
  }
  script.id = 'layar-drama-jsonld';
  script.textContent = serializeSafeJsonLd(data);
}

const CLIENT_NOINDEX_QUERY_KEYS = [
  'q',
  'filter',
  'sort',
  'status',
  'genre',
  'tag',
  'provider',
  'category',
] as const;

export function hasNoindexClientRouteOrParams(): boolean {
  if (typeof window === 'undefined') return false;
  const pathname = (window.location.pathname || '/').replace(/\/{2,}/g, '/');
  if (
    /^\/(?:search|login|auth|admin|rewards|account|dashboard|watchlist|tg|telegram|spin|referral|watch)(?:\/|$)/i.test(
      pathname
    ) ||
    /^\/[^/]+\/watch(?:\/|$)/i.test(pathname)
  ) {
    return true;
  }
  const search = window.location.search || '';
  if (!search) return false;
  try {
    const params = new URLSearchParams(search);
    const hasBookId = Boolean(
      (
        params.get('book_id') ||
        params.get('bookId') ||
        params.get('drama') ||
        params.get('id') ||
        ''
      ).trim()
    );
    for (const key of CLIENT_NOINDEX_QUERY_KEYS) {
      const val = (params.get(key) || '').trim();
      if (!val) continue;
      if (key === 'provider' && hasBookId) continue;
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function upsertHeadPaginationLink(rel: 'prev' | 'next', href: string | null) {
  if (typeof document === 'undefined') return;
  const existing = Array.from(
    document.head.querySelectorAll<HTMLLinkElement>(`link[rel="${rel}"]`)
  );
  if (!href) {
    existing.forEach((el) => el.remove());
    return;
  }
  let el = existing[0] ?? null;
  if (existing.length > 1) {
    existing.slice(1).forEach((dup) => dup.remove());
  }
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', rel);
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

function syncHeadPrevNextLinks(
  origin: string,
  basePath: string | null,
  page: number,
  hasMore = false
) {
  if (!basePath || typeof document === 'undefined') {
    upsertHeadPaginationLink('prev', null);
    upsertHeadPaginationLink('next', null);
    return;
  }
  const cleanBase = basePath.startsWith('/') ? basePath : `/${basePath}`;
  const cleanOrigin = origin.replace(/\/+$/, '');
  const safePage = Number.isFinite(page) && page > 1 ? Math.floor(page) : 1;
  if (safePage > 1) {
    const prevPath = safePage === 2 ? cleanBase : `${cleanBase}?page=${safePage - 1}`;
    upsertHeadPaginationLink('prev', `${cleanOrigin}${prevPath}`);
  } else {
    upsertHeadPaginationLink('prev', null);
  }
  if (hasMore) {
    upsertHeadPaginationLink('next', `${cleanOrigin}${cleanBase}?page=${safePage + 1}`);
  } else {
    upsertHeadPaginationLink('next', null);
  }
}

function readClientPageParam(): number {
  if (typeof window === 'undefined') return 1;
  try {
    const raw = new URLSearchParams(window.location.search || '').get('page');
    const num = Number(raw);
    return Number.isFinite(num) && num >= 2 ? Math.floor(num) : 1;
  } catch {
    return 1;
  }
}

function buildClientPaginatedTitle(
  baseTitle: string,
  page: number,
  lang: LanguageCode
): string {
  const safePage = Number.isFinite(page) && page > 1 ? Math.floor(page) : 1;
  if (safePage <= 1) return baseTitle;
  const brandSuffix = ' | LayarDrama';
  const stripped = baseTitle.replace(/\s*\|\s*Layar\s?Drama\s*$/i, '').trim();
  const pageTag = lang === 'id' ? ` - Halaman ${safePage}` : ` - Page ${safePage}`;
  if (/\b(?:Halaman|Page)\s+\d+/i.test(stripped)) {
    return `${stripped}${brandSuffix}`;
  }
  const maxCoreLen = Math.max(12, 60 - brandSuffix.length - pageTag.length);
  const core =
    stripped.length > maxCoreLen
      ? stripped.slice(0, maxCoreLen).replace(/[,:;.\-–—\s]+$/, '').trim()
      : stripped;
  return `${core || stripped.slice(0, maxCoreLen).trim()}${pageTag}${brandSuffix}`;
}

function applyMetadataToDocument(
  meta: GeneratedSeoMetadata,
  noIndex = false,
  options?: { omitKeywords?: boolean }
) {
  if (typeof document === 'undefined') return;
  syncHeadPrevNextLinks(DEFAULT_SITE_ORIGIN, null, 1, false);
  const effectiveNoIndex = noIndex || hasNoindexClientRouteOrParams();
  const primaryImg = meta.openGraph.images[0];
  const resolvedImgUrl = primaryImg?.url || meta.openGraph.image || '';
  document.documentElement.lang = meta.htmlLang;
  document.documentElement.dir = meta.htmlLang === 'ar' ? 'rtl' : 'ltr';
  document.title = meta.title;
  upsertMetaTag('name', 'description', meta.description);
  if (options?.omitKeywords) {
    removeMetaTag('name', 'keywords');
  } else {
    upsertMetaTag('name', 'keywords', meta.keywords);
  }
  upsertMetaTag(
    'name',
    'robots',
    effectiveNoIndex ? 'noindex, nofollow' : 'index, follow, max-image-preview:large'
  );
  upsertMetaTag('property', 'og:site_name', meta.openGraph.siteName);
  upsertMetaTag('property', 'og:locale', meta.openGraph.locale);
  upsertMetaTag('property', 'og:title', meta.openGraph.title);
  upsertMetaTag('property', 'og:description', meta.openGraph.description);
  upsertMetaTag('property', 'og:type', meta.openGraph.type);
  upsertMetaTag('property', 'og:url', meta.openGraph.url);
  if (resolvedImgUrl) {
    upsertMetaTag('property', 'og:image', resolvedImgUrl);
    upsertMetaTag(
      'property',
      'og:image:secure_url',
      primaryImg?.secureUrl || resolvedImgUrl
    );
    upsertMetaTag('property', 'og:image:type', primaryImg?.type || 'image/jpeg');
    if (primaryImg?.width) {
      upsertMetaTag('property', 'og:image:width', String(primaryImg.width));
    } else {
      removeMetaTag('property', 'og:image:width');
    }
    if (primaryImg?.height) {
      upsertMetaTag('property', 'og:image:height', String(primaryImg.height));
    } else {
      removeMetaTag('property', 'og:image:height');
    }
    upsertMetaTag('property', 'og:image:alt', primaryImg?.alt || meta.openGraph.title);
  } else {
    removeMetaTag('property', 'og:image');
    removeMetaTag('property', 'og:image:secure_url');
    removeMetaTag('property', 'og:image:type');
    removeMetaTag('property', 'og:image:width');
    removeMetaTag('property', 'og:image:height');
    removeMetaTag('property', 'og:image:alt');
  }
  upsertMetaTag('name', 'twitter:card', meta.twitter.card);
  upsertMetaTag('name', 'twitter:title', meta.twitter.title);
  upsertMetaTag('name', 'twitter:description', meta.twitter.description);
  if (resolvedImgUrl && meta.twitter.image) {
    upsertMetaTag('name', 'twitter:image', meta.twitter.image);
  } else {
    removeMetaTag('name', 'twitter:image');
  }
  upsertMetaTag('name', 'twitter:url', meta.openGraph.url);
  upsertCanonicalLink(meta.canonicalUrl);
  upsertHreflangLinks(meta.canonicalUrl);
}

export function syncHomeDocumentSeo(lang: LanguageCode = 'id') {
  const origin = getSeoOrigin();
  const brandOrigin = DEFAULT_SITE_ORIGIN;
  const meta = generateMetadata({
    page: 'home',
    lang,
    origin,
    pathname: '/',
  });
  applyMetadataToDocument(meta, false, { omitKeywords: true });
  upsertJsonLdScript({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${brandOrigin}/#organization`,
        name: 'LayarDrama',
        alternateName: 'Layar Drama',
        url: `${brandOrigin}/`,
        logo: {
          '@type': 'ImageObject',
          url: `${brandOrigin}${BRAND_LOGO_ICON_PATH}`,
          width: 512,
          height: 512,
        },
        description: meta.description,
        sameAs: ['https://t.me/LayarDramaBot'],
      },
      {
        '@type': 'WebSite',
        '@id': `${brandOrigin}/#website`,
        name: 'LayarDrama',
        inLanguage: meta.inLanguage,
        url: `${brandOrigin}/`,
        publisher: {
          '@id': `${brandOrigin}/#organization`,
        },
        description: meta.description,
        potentialAction: {
          '@type': 'SearchAction',
          target: {
            '@type': 'EntryPoint',
            urlTemplate: `${brandOrigin}/?q={search_term_string}`,
          },
          'query-input': 'required name=search_term_string',
        },
      },
    ],
  });
}

const SECTION_CANONICAL_BASE_PATH: Partial<Record<NavTab, string>> = {
  movies: '/movies',
  explore: '/explore',
  providers: '/providers',
  ranking: '/trending',
  terbaru: '/latest',
  vip: '/vip',
};

export function syncSectionDocumentSeo(
  section: NavTab,
  lang: LanguageCode = 'id',
  page?: number,
  hasMore = false
) {
  if (section === 'home') {
    syncHomeDocumentSeo(lang);
    return;
  }
  const origin = getSeoOrigin();
  if (section === 'tg') {
    const isId = lang === 'id';
    const tgTitle = isId
      ? 'LayarDrama Mini App Telegram — Putar Spin & Token GRAM'
      : 'LayarDrama Telegram Mini App — Putar Spin & GRAM Tokens';
    const tgDesc = isId
      ? 'Putar spin mode Grid & Roda di Telegram Mini App LayarDrama, undang teman nonton minimal 15 menit (+1 Spin), verifikasi Channel Telegram, dan tarik Token GRAM.'
      : 'Play Putar Grid & Wheel spin in LayarDrama Telegram Mini App, invite friends to watch 15+ min (+1 Spin), verify Telegram Channel, and withdraw GRAM tokens.';
    const tgUrl = `${origin}/tg`;
    const tgOgImage = `${origin}${DEFAULT_OG_IMAGE_PATH}`;
    syncHeadPrevNextLinks(origin, null, 1, false);
    document.documentElement.lang = isId ? 'id' : 'en';
    document.title = tgTitle;
    removeMetaTag('name', 'keywords');
    upsertMetaTag('name', 'description', tgDesc);
    upsertMetaTag('name', 'robots', 'noindex, nofollow');
    upsertMetaTag('property', 'og:site_name', 'LayarDrama');
    upsertMetaTag('property', 'og:locale', isId ? 'id_ID' : 'en_US');
    upsertMetaTag('property', 'og:type', 'website');
    upsertMetaTag('property', 'og:title', tgTitle);
    upsertMetaTag('property', 'og:description', tgDesc);
    upsertMetaTag('property', 'og:url', tgUrl);
    upsertMetaTag('property', 'og:image', tgOgImage);
    upsertMetaTag('property', 'og:image:secure_url', tgOgImage);
    upsertMetaTag('property', 'og:image:type', 'image/jpeg');
    upsertMetaTag('property', 'og:image:width', '1200');
    upsertMetaTag('property', 'og:image:height', '630');
    upsertMetaTag('property', 'og:image:alt', tgTitle);
    upsertMetaTag('name', 'twitter:card', 'summary_large_image');
    upsertMetaTag('name', 'twitter:title', tgTitle);
    upsertMetaTag('name', 'twitter:description', tgDesc);
    upsertMetaTag('name', 'twitter:image', tgOgImage);
    upsertMetaTag('name', 'twitter:url', tgUrl);
    upsertCanonicalLink(tgUrl);
    upsertHreflangLinks(tgUrl);
    return;
  }
  const pageKey = mapNavTabToMetadataPage(section);
  const basePath = SECTION_CANONICAL_BASE_PATH[section] || null;
  const resolvedPage =
    basePath && section !== 'providers'
      ? page !== undefined
        ? Math.max(1, Math.floor(page))
        : readClientPageParam()
      : 1;
  const effectivePathname =
    basePath && resolvedPage > 1
      ? `${basePath}?page=${resolvedPage}`
      : basePath || undefined;
  const rawMeta = generateMetadata({
    page: pageKey,
    lang,
    origin,
    ...(effectivePathname ? { pathname: effectivePathname } : {}),
  });
  const paginatedTitle = buildClientPaginatedTitle(rawMeta.title, resolvedPage, lang);
  const meta: GeneratedSeoMetadata =
    resolvedPage > 1
      ? {
          ...rawMeta,
          title: paginatedTitle,
          openGraph: { ...rawMeta.openGraph, title: paginatedTitle },
          twitter: { ...rawMeta.twitter, title: paginatedTitle },
        }
      : rawMeta;
  const isPrivatePage = pageKey === 'watchlist' || pageKey === 'dashboard';
  applyMetadataToDocument(meta, isPrivatePage);
  if (!isPrivatePage && basePath) {
    syncHeadPrevNextLinks(origin, basePath, resolvedPage, hasMore);
  }
  const isCollection =
    pageKey === 'movies' ||
    pageKey === 'explore' ||
    pageKey === 'providers' ||
    pageKey === 'trending' ||
    pageKey === 'latest' ||
    pageKey === 'vip' ||
    pageKey === 'anime' ||
    pageKey === 'dubbing';
  const isId = lang === 'id';
  const sectionLabelMap: Record<string, string> = isId
    ? {
        movies: 'Film HD',
        explore: 'Jelajahi',
        providers: 'Daftar Provider',
        trending: 'Trending',
        latest: 'Rilis Terbaru',
        vip: 'Koleksi VIP',
        anime: 'Anime & Donghua',
        dubbing: 'Serial Dubbing Indonesia',
        watchlist: 'Akun Saya',
        dashboard: 'Akun Saya',
      }
    : {
        movies: 'Movies',
        explore: 'Explore',
        providers: 'Providers',
        trending: 'Trending',
        latest: 'Latest Releases',
        vip: 'VIP Originals',
        anime: 'Anime & Donghua',
        dubbing: 'Dubbed Series',
        watchlist: 'My Account',
        dashboard: 'My Account',
      };
  const sectionLabel = sectionLabelMap[pageKey] || (isId ? 'Jelajahi' : 'Browse');
  const graph: Array<Record<string, unknown>> = [
    {
      '@type': isCollection ? 'CollectionPage' : 'WebPage',
      name: meta.title,
      description: meta.description,
      url: meta.canonicalUrl,
      inLanguage: meta.inLanguage,
      isPartOf: {
        '@type': 'WebSite',
        name: 'LayarDrama',
        url: `${origin}/`,
      },
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: isId ? 'Beranda' : 'Home', item: `${origin}/` },
        { '@type': 'ListItem', position: 2, name: sectionLabel, item: meta.canonicalUrl },
      ],
    },
  ];
  upsertJsonLdScript({
    '@context': 'https://schema.org',
    '@graph': graph,
  });
}

export function syncProviderDocumentSeo(
  provider: ProviderName,
  lang: LanguageCode = 'id',
  page?: number,
  hasMore = false
) {
  const origin = getSeoOrigin();
  const provSlug = getProviderRouteSlug(provider);
  const displayProvider = formatProviderDisplayName(provider);
  const isId = lang === 'id';
  const resolvedPage =
    page !== undefined ? Math.max(1, Math.floor(page)) : readClientPageParam();
  const basePath = `/provider/${provSlug}`;
  const rawMeta = generateMetadata({
    page: 'provider',
    lang,
    origin,
    pathname: resolvedPage > 1 ? `${basePath}?page=${resolvedPage}` : basePath,
    providerName: provider,
    keywords: [
      displayProvider,
      isId ? `Nonton Drama ${displayProvider}` : `${displayProvider} Short Drama`,
      isId ? `Streaming Drama ${displayProvider} Sub Indo` : 'Watch Vertical Drama Online',
      'LayarDrama',
      'layar-drama.xyz',
    ],
  });
  const paginatedTitle = buildClientPaginatedTitle(rawMeta.title, resolvedPage, lang);
  const meta: GeneratedSeoMetadata =
    resolvedPage > 1
      ? {
          ...rawMeta,
          title: paginatedTitle,
          openGraph: { ...rawMeta.openGraph, title: paginatedTitle },
          twitter: { ...rawMeta.twitter, title: paginatedTitle },
        }
      : rawMeta;
  applyMetadataToDocument(meta, false);
  syncHeadPrevNextLinks(origin, basePath, resolvedPage, hasMore);
  const providerLanding = buildProviderSeoLanding(provider, lang);
  upsertJsonLdScript({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        name: meta.title,
        description: meta.description,
        url: meta.canonicalUrl,
        inLanguage: meta.inLanguage,
        isPartOf: {
          '@type': 'WebSite',
          name: 'LayarDrama',
          url: `${origin}/`,
        },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: isId ? 'Beranda' : 'Home', item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: isId ? 'Daftar Provider' : 'Providers', item: `${origin}/providers` },
          { '@type': 'ListItem', position: 3, name: displayProvider, item: meta.canonicalUrl },
        ],
      },
      {
        '@type': 'FAQPage',
        mainEntity: providerLanding.faqs.map((faq) => ({
          '@type': 'Question',
          name: faq.q,
          acceptedAnswer: {
            '@type': 'Answer',
            text: faq.a,
          },
        })),
      },
    ],
  });
}

export function syncTagDocumentSeo(tag: string, lang: LanguageCode = 'id') {
  const origin = getSeoOrigin();
  const slug = slugifyDramaTitle(tag);
  const isId = lang === 'id';
  const meta = generateMetadata({
    page: 'tag',
    lang,
    origin,
    pathname: `/tag/${slug}`,
    tag,
  });
  applyMetadataToDocument(meta);
  upsertJsonLdScript({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        name: meta.title,
        description: meta.description,
        url: meta.canonicalUrl,
        inLanguage: meta.inLanguage,
        isPartOf: {
          '@type': 'WebSite',
          name: 'LayarDrama',
          url: `${origin}/`,
        },
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: isId ? 'Beranda' : 'Home', item: `${origin}/` },
          { '@type': 'ListItem', position: 2, name: isId ? 'Jelajahi' : 'Explore', item: `${origin}/explore` },
          { '@type': 'ListItem', position: 3, name: tag, item: meta.canonicalUrl },
        ],
      },
    ],
  });
}

export function syncProgrammaticLandingSeo(
  landing: ProgrammaticLandingConfig,
  items: DramaItem[] = [],
  lang: LanguageCode = 'id',
  page = 1
) {
  const origin = getSeoOrigin();
  const ogImage = buildOgImageEndpointUrl(DEFAULT_OG_IMAGE_PATH, origin, landing.title);
  const ogSecureUrl = ogImage.replace(/^http:\/\//i, 'https://');
  const safePage = Number.isFinite(page) && page > 1 ? Math.floor(page) : 1;
  const canonicalUrl =
    safePage > 1
      ? `${origin}${landing.canonicalPath}?page=${safePage}`
      : `${origin}${landing.canonicalPath}`;
  document.documentElement.lang = getHtmlLangTag(lang);
  document.title = landing.title;
  upsertMetaTag('name', 'description', landing.description);
  upsertMetaTag('name', 'keywords', landing.keywords);
  upsertMetaTag(
    'name',
    'robots',
    hasNoindexClientRouteOrParams()
      ? 'noindex, nofollow'
      : 'index, follow, max-image-preview:large'
  );
  upsertMetaTag('property', 'og:site_name', 'LayarDrama');
  upsertMetaTag('property', 'og:locale', getOgLocaleTag(lang));
  upsertMetaTag('property', 'og:title', landing.title);
  upsertMetaTag('property', 'og:description', landing.description);
  upsertMetaTag('property', 'og:type', 'website');
  upsertMetaTag('property', 'og:url', canonicalUrl);
  upsertMetaTag('property', 'og:image', ogImage);
  upsertMetaTag('property', 'og:image:secure_url', ogSecureUrl);
  upsertMetaTag('property', 'og:image:type', 'image/jpeg');
  upsertMetaTag('property', 'og:image:width', '1200');
  upsertMetaTag('property', 'og:image:height', '630');
  upsertMetaTag('property', 'og:image:alt', landing.title);
  upsertMetaTag('name', 'twitter:card', 'summary_large_image');
  upsertMetaTag('name', 'twitter:title', landing.title);
  upsertMetaTag('name', 'twitter:description', landing.description);
  upsertMetaTag('name', 'twitter:image', ogImage);
  upsertMetaTag('name', 'twitter:url', canonicalUrl);
  upsertCanonicalLink(canonicalUrl);
  upsertHreflangLinks(canonicalUrl);
  upsertJsonLdScript({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        name: landing.title,
        description: landing.description,
        url: canonicalUrl,
        inLanguage: getHtmlLangTag(lang),
        isPartOf: {
          '@type': 'WebSite',
          name: 'LayarDrama',
          url: `${origin}/`,
        },
        ...(items.length > 0
          ? {
              mainEntity: {
                '@type': 'ItemList',
                numberOfItems: Math.min(12, items.length),
                itemListElement: items.slice(0, 12).map((d, idx) => ({
                  '@type': 'ListItem',
                  position: idx + 1,
                  name: d.title,
                  url: `${origin}${getDramaPath(d.bookId, d.title, d.provider, d.slug)}`,
                })),
              },
            }
          : {}),
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: lang === 'id' ? 'Beranda' : 'Home', item: `${origin}/` },
          {
            '@type': 'ListItem',
            position: 2,
            name:
              landing.basePath === 'tag'
                ? lang === 'id'
                  ? 'Topik & Tag'
                  : 'Tags'
                : landing.basePath === 'category'
                  ? lang === 'id'
                    ? 'Kategori'
                    : 'Categories'
                  : lang === 'id'
                    ? 'Genre'
                    : 'Genres',
            item: `${origin}/explore`,
          },
          { '@type': 'ListItem', position: 3, name: landing.h1, item: canonicalUrl },
        ],
      },
      {
        '@type': 'FAQPage',
        mainEntity: landing.faqs.map((f) => ({
          '@type': 'Question',
          name: f.q,
          acceptedAnswer: {
            '@type': 'Answer',
            text: f.a,
          },
        })),
      },
    ],
  });
}

export function syncDramaDocumentSeo(
  drama: DramaItem,
  episodes: EpisodeItem[],
  lang?: LanguageCode
) {
  const origin = getSeoOrigin();
  const isMovie =
    drama.mediaType === 'movie' ||
    drama.provider === 'LK21' ||
    drama.provider === 'LookSeries';
  const effectiveLang = lang ?? 'id';
  const built = buildDramaMetaTags(
    {
      ...drama,
      episodes,
    },
    typeof window !== 'undefined' ? window.location.href : origin
  );
  const path = built.canonicalUrl.replace(/^https?:\/\/[^/]+/, '');
  const hasVerifiedSub = Boolean(built.subtitle);
  const cleanTitle = cleanMetaTitleInput(
    drama.title,
    isMovie ? 'Film Pilihan' : 'Drama Pilihan'
  );
  const baseDisplayTitle = isMovie
    ? formatMovieDisplayTitle(cleanTitle, drama.year)
    : cleanTitle;
  const rawDescription =
    cleanSeoDescription(
      drama.description ?? (drama as DramaMetaInput).synopsis
    ) || undefined;

  const meta = generateMetadata({
    page: isMovie ? 'movie' : 'drama',
    lang: effectiveLang,
    origin,
    pathname: path,
    title: baseDisplayTitle,
    description: rawDescription,
    status: cleanSeoDescription(drama.status || '') || undefined,
    providerName: drama.provider,
    episodeCount: built.episodeCount ?? undefined,
    tags: built.genre,
    hasVerifiedSubIndo: hasVerifiedSub,
    protagonist: drama.protagonist,
    actors: drama.actors,
    director: drama.director,
    year: drama.year,
    area: drama.area,
    image: built.imageUrl || undefined,
    imageAlt: built.imageAlt || undefined,
    directImageUrl: true,
    keywords: [
      cleanTitle,
      ...(hasVerifiedSub
        ? [`Nonton ${cleanTitle} Sub Indo`, `Streaming ${cleanTitle} Subtitle Indonesia`]
        : [`Sinopsis ${cleanTitle}`, `Nonton ${cleanTitle} HD`]),
      'LayarDrama',
      built.provider,
      ...built.genre,
      ...(drama.year ? [String(drama.year)] : []),
      ...(drama.area ? [drama.area] : []),
      ...(drama.director ? [drama.director] : []),
      ...(drama.protagonist
        ? drama.protagonist.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 2)
        : []),
    ],
  });
  applyMetadataToDocument(meta);
  upsertJsonLdScript(
    buildDramaJsonLd(
      { ...drama, episodes } as DramaItem & DramaMetaInput,
      episodes,
      origin,
      1,
      effectiveLang
    )
  );
}

export function syncEpisodePlayerSeo(
  drama: DramaItem,
  episodeNumber: number,
  episodes: EpisodeItem[] = [],
  lang?: LanguageCode
) {
  const origin = getSeoOrigin();
  const safeEpisodeNumber = Math.max(1, Math.floor(Number(episodeNumber) || 1));
  const isMovie =
    drama.mediaType === 'movie' ||
    drama.provider === 'LK21' ||
    drama.provider === 'LookSeries';
  const effectiveLang = lang ?? detectLanguageFromContent(drama, 'id');
  const detailPath = getDramaPath(
    drama.bookId,
    drama.title,
    drama.provider,
    drama.slug
  );
  const epCount = Math.max(1, episodes.length, drama.chapterCount || 1);
  const activeEp = episodes.find(
    (ep) => Number(ep.episodeNumber) === safeEpisodeNumber
  );
  const { episodeDescription } = resolveDramaSeoDescriptionFields({
    title: drama.title,
    providerName: drama.provider,
    rawDescription: drama.description,
    episodeNumber: safeEpisodeNumber,
    episodeCount: epCount,
    episodeTitle: activeEp?.title,
    isMovie,
    lang: effectiveLang,
    tags: drama.tags,
  });
  const disambig = cleanSeoDescription(drama.seoDisambiguator || '');
  const baseDisplayTitle = isMovie
    ? formatMovieDisplayTitle(drama.title, drama.year)
    : drama.title;
  const displayTitle =
    disambig && !baseDisplayTitle.toLowerCase().includes(disambig.toLowerCase())
      ? `${baseDisplayTitle} (${disambig})`
      : baseDisplayTitle;
  const validatedCover = validateDramaPosterUrl(drama.cover || '');
  const hasVerifiedSub = hasVerifiedSubIndoLabel(drama);
  const meta = generateMetadata({
    page: isMovie ? 'movie' : 'drama',
    lang: effectiveLang,
    origin,
    pathname: detailPath,
    title: displayTitle,
    description: episodeDescription,
    providerName: drama.provider,
    episodeCount: epCount,
    episodeNumber: isMovie && epCount <= 1 && safeEpisodeNumber <= 1 ? undefined : safeEpisodeNumber,
    episodeTitle: activeEp?.title,
    tags: drama.tags,
    hasVerifiedSubIndo: hasVerifiedSub,
    image: validatedCover || undefined,
    imageAlt: validatedCover ? `Poster ${cleanMetaTitleInput(drama.title)}` : undefined,
    directImageUrl: Boolean(validatedCover),
    keywords: [
      drama.title,
      ...(hasVerifiedSub
        ? [`Nonton ${drama.title} Sub Indo`]
        : [`Nonton ${drama.title} HD`]),
      'LayarDrama',
      formatProviderDisplayName(drama.provider),
      ...drama.tags,
      ...(drama.year ? [String(drama.year)] : []),
      ...(drama.area ? [drama.area] : []),
      ...(drama.director ? [drama.director] : []),
    ],
  });

  const primaryImg = meta.openGraph.images[0];
  document.documentElement.lang = meta.htmlLang;
  document.documentElement.dir = meta.htmlLang === 'ar' ? 'rtl' : 'ltr';
  document.title = meta.title;
  upsertMetaTag('name', 'description', meta.description);
  upsertMetaTag('name', 'keywords', meta.keywords);
  upsertMetaTag('name', 'robots', 'noindex, nofollow');
  upsertMetaTag('property', 'og:site_name', 'LayarDrama');
  upsertMetaTag('property', 'og:locale', meta.ogLocale);
  upsertMetaTag('property', 'og:title', meta.title);
  upsertMetaTag('property', 'og:description', meta.description);
  upsertMetaTag('property', 'og:type', 'video.episode');
  upsertMetaTag('property', 'og:url', meta.canonicalUrl);
  const resolvedCoverImg = primaryImg?.url || `${origin}${DEFAULT_OG_IMAGE_PATH}`;
  upsertMetaTag('property', 'og:image', resolvedCoverImg);
  upsertMetaTag(
    'property',
    'og:image:secure_url',
    primaryImg?.secureUrl || resolvedCoverImg.replace(/^http:\/\//i, 'https://')
  );
  upsertMetaTag('property', 'og:image:type', primaryImg?.type || 'image/jpeg');
  upsertMetaTag('property', 'og:image:alt', primaryImg?.alt || meta.title);
  if (primaryImg?.width) {
    upsertMetaTag('property', 'og:image:width', String(primaryImg.width));
  } else {
    removeMetaTag('property', 'og:image:width');
  }
  if (primaryImg?.height) {
    upsertMetaTag('property', 'og:image:height', String(primaryImg.height));
  } else {
    removeMetaTag('property', 'og:image:height');
  }
  upsertMetaTag('name', 'twitter:image', resolvedCoverImg);
  upsertMetaTag('name', 'twitter:card', meta.twitter.card);
  upsertMetaTag('name', 'twitter:title', meta.title);
  upsertMetaTag('name', 'twitter:description', meta.description);
  upsertMetaTag('name', 'twitter:url', meta.canonicalUrl);
  upsertCanonicalLink(meta.canonicalUrl);
  upsertHreflangLinks(meta.canonicalUrl);
  upsertJsonLdScript(
    buildDramaJsonLd(drama, episodes, origin, safeEpisodeNumber, effectiveLang)
  );
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function generateSitemapXml(
  items: DramaItem[],
  originUrl: string
): string {
  const base = originUrl.replace(/\/$/, '');
  const seen = new Set<string>([`${base}/`]);
  const entries: { loc: string; changefreq: string; priority: string }[] = [
    { loc: `${base}/`, changefreq: 'daily', priority: '1.0' },
  ];

  for (const item of items) {
    const loc = `${base}${getDramaPath(
      item.bookId,
      item.title,
      item.provider,
      item.slug
    )}`;
    if (!seen.has(loc)) {
      seen.add(loc);
      entries.push({ loc, changefreq: 'weekly', priority: '0.6' });
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries
    .map(
      (entry) =>
        `  <url><loc>${escapeXml(entry.loc)}</loc><changefreq>${entry.changefreq}</changefreq><priority>${entry.priority}</priority></url>`
    )
    .join('\n')}\n</urlset>`;
}

export interface HomeEditorialSpotlightItem {
  title: string;
  description: string;
}

export const HOME_EDITORIAL_INTRO_ID = {
  heading: 'Akulah yang Tentukan Kemenangan',
  subheading:
    'Nonton Drama Pendek & Streaming Drama Asia — Pilihan Drama Pendek Sub Indo HD',
  description:
    'Temukan kisah penuh intrik, romansa, aksi, dan kejutan untuk nonton serial pendek HD di LayarDrama. Jelajahi pilihan untuk nonton drama pendek, menikmati drama pendek sub indo, dan mengikuti streaming drama asia episode lengkap dalam pengalaman menonton yang praktis.',
} as const;

export const HOME_EDITORIAL_SPOTLIGHTS: readonly HomeEditorialSpotlightItem[] = [
  {
    title: 'Akulah yang Tentukan Kemenangan',
    description:
      'Kurosawa Souma menyembunyikan identitasnya sebagai CEO konglomerat. Ia bertemu Midou Ayano, pengusaha yang dibantunya melalui investasi besar. Meski direndahkan mantan tunangan dan para elite, Souma tetap tenang hingga akhirnya mengungkap jati dirinya di sebuah pesta.',
  },
  {
    title: '(Sulih Suara) Ayah Pendiam, Dewa Kematian',
    description:
      'Kisah tentang sosok ayah pendiam dengan rahasia dan kemampuan yang mengejutkan. Saksikan dalam mode teater HD vertikal di LayarDrama.',
  },
  {
    title: 'Surga Kejam Obsesi Gelap',
    description:
      'Drama tentang cinta terlarang dan dunia mafia, menghadirkan hubungan penuh ketegangan serta pilihan yang berisiko.',
  },
  {
    title: 'Hotel di Tengah Kiamat 1',
    description:
      'Di kota yang dipenuhi zombie, Xia Yan membuka hotel yang lama tak memiliki tamu. Kedatangan Feng Bei yang mencari perlindungan mengawali rangkaian peristiwa yang mengungkap kekuatan Xia Yan dan misteri dunia baru.',
  },
  {
    title: 'Mendadak Jadi Istri Miliuner',
    description:
      'Luciana Bridge mengetahui perselingkuhan suaminya saat hendak menyampaikan kabar kehamilannya. Setelah mengetahui bahwa anaknya berasal dari sperma David Carlson, seorang miliarder, Luciana tinggal di rumah David. Kedekatan mereka segera berkembang menjadi hubungan yang lebih rumit.',
  },
  {
    title: 'Kejutan Putri yang Bodoh (Sulih Suara)',
    description:
      'Jenny Sanjaya tampak seperti putri bungsu yang tidak berbakat, tetapi sebenarnya ia menyembunyikan kecerdasan dan keahlian sebagai pengacara. Ancaman terhadap keluarganya membuat Jenny harus bertindak.',
  },
];

export function stripDubbingMarkerForLookup(rawTitle: string): string {
  return String(rawTitle || '')
    .replace(/(?:\(|\[)\s*(?:sulih\s*suara|dubbing|dubbed|sub\s*indo|indo\s*sub)\s*(?:\)|\])/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function findMatchingCatalogItem<
  T extends { title?: string; slug?: string },
>(spotlightTitle: string, candidates: readonly T[]): T | null {
  if (!spotlightTitle || !Array.isArray(candidates) || candidates.length === 0) {
    return null;
  }
  const norm = (s?: string) =>
    String(s || '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  const exactNorm = norm(spotlightTitle);
  const strippedNorm = norm(stripDubbingMarkerForLookup(spotlightTitle));
  const exactSlug = slugifyDramaTitle(spotlightTitle);
  const strippedSlug = slugifyDramaTitle(strippedNorm);

  for (const item of candidates) {
    if (norm(item.title) === exactNorm) return item;
  }
  for (const item of candidates) {
    const itemStripped = norm(stripDubbingMarkerForLookup(item.title || ''));
    if (strippedNorm && itemStripped === strippedNorm) return item;
  }
  for (const item of candidates) {
    const candSlug = String(item.slug || '').trim().toLowerCase();
    const titleSlug = slugifyDramaTitle(item.title || '');
    const strippedTitleSlug = slugifyDramaTitle(
      stripDubbingMarkerForLookup(item.title || '')
    );
    if (
      (exactSlug && (candSlug === exactSlug || titleSlug === exactSlug)) ||
      (strippedSlug &&
        (candSlug === strippedSlug || strippedTitleSlug === strippedSlug))
    ) {
      return item;
    }
  }
  return null;
}

