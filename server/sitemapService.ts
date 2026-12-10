import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import {
  getSitemapCatalogVersion,
  isDramaMarkedUnavailable,
  isMovieMarkedUnavailable,
  listMoviesForSitemapFromDb,
} from './db.ts';
import {
  getCachedDramasForSitemap,
  getCachedSitemapDetailEnrichment,
  type SitemapCachedDetailEnrichment,
} from './homeCache.ts';
import { getLk21Home } from './lk21Service.ts';
import { getLookSeriesFeed } from './lookseriesService.ts';
import {
  getProviderRouteSlug,
  PROVIDER_SLUG_MAP,
} from '../src/constants/providerLogos.ts';
import {
  DEFAULT_SITE_ORIGIN,
  withLanguageUrlPrefix,
} from '../src/i18n/helpers.ts';
import type { ProviderName } from '../src/types/drama.ts';
import { CURATED_PROGRAMMATIC_PAGES } from '../src/utils/programmaticSeo.ts';
import {
  cleanImageCaption,
  cleanSeoDescription,
  cleanSynopsis,
  classifyPosterUrl,
  hasStrictLegacyProviderIdSuffix,
  isCanonicalProviderDisambiguatedSlug,
  resolveCanonicalDramaSlug,
} from '../src/utils/seo.ts';

export const SITEMAP_STATIC_PATH = '/sitemaps/static.xml';
export const SITEMAP_EN_PATH = '/sitemaps/en.xml';
export const SITEMAP_EN_MAX_DETAIL_URLS = 10;
export const SITEMAP_ES_PATH = '/sitemaps/es.xml';
export const SITEMAP_ES_MAX_DETAIL_URLS = 10;
export const SITEMAP_PT_PATH = '/sitemaps/pt.xml';
export const SITEMAP_PT_MAX_DETAIL_URLS = 10;
export const SITEMAP_TH_PATH = '/sitemaps/th.xml';
export const SITEMAP_TH_MAX_DETAIL_URLS = 10;
export const SITEMAP_AR_PATH = '/sitemaps/ar.xml';
export const SITEMAP_AR_MAX_DETAIL_URLS = 10;
export const SITEMAP_TL_PATH = '/sitemaps/tl.xml';
export const SITEMAP_TL_MAX_DETAIL_URLS = 10;
export const SITEMAP_DRAMAS_PREFIX = '/sitemaps/dramas-';
export const SITEMAP_DRAMAS_PATHS = [
  '/sitemaps/dramas-1.xml',
  '/sitemaps/dramas-2.xml',
  '/sitemaps/dramas-3.xml',
  '/sitemaps/dramas-4.xml',
] as const;
export const SITEMAP_DRAMAS_MAX_URLS_PER_FILE = 1_000;
export const SITEMAP_MAX_CHILD_SITEMAPS = 5;
export const SITEMAP_MAX_DRAMA_FILES = SITEMAP_MAX_CHILD_SITEMAPS - 1; // 1 static.xml + up to 4 dramas-N.xml = 2..5 child sitemaps
export const SITEMAP_GOOGLE_PROTOCOL_MAX_URLS = 50_000;
export const SITEMAP_LEGACY_MAX_URLS_PER_FILE = 1_000;

const SITEMAP_CACHE_SCHEMA_VERSION = 12;
const SITEMAP_MAX_XML_BYTES = 45 * 1024 * 1024; // Safety margin below Google's 50 MB uncompressed cap
const SITEMAP_MAX_CACHED_PART_XMLS = 16;
const SITEMAP_DB_FETCH_LIMIT = 500_000;

const SITEMAP_CACHE_TTL_MS = 60 * 60 * 1000;
const SITEMAP_COLD_CACHE_TTL_MS = 30 * 1000;
// Disk snapshot: survives PM2 restarts (the in-memory cache does not)
// and lets a fresh process serve sitemaps instantly instead of
// paying a ~5s rebuild.
const SITEMAP_DISK_CACHE_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const SITEMAP_DISK_CACHE_DIR = path.join(process.cwd(), '.sitemap-cache');
const SITEMAP_DISK_CACHE_FILE = path.join(
  SITEMAP_DISK_CACHE_DIR,
  'sitemap-record.json'
);
// Never touch the disk snapshot from the test runner: tests build
// fixture records, and a fixture snapshot must never leak into (or
// be read by) a live server — or other tests.
const SITEMAP_DISK_CACHE_ENABLED =
  !process.env.NODE_TEST_CONTEXT &&
  !process.argv.some((arg) => arg.includes('.test.'));
const SITEMAP_STALE_TTL_MS = 60 * 60 * 1000;
const SITEMAP_DB_TIMEOUT_MS = 5_000;
const SITEMAP_UPSTREAM_TIMEOUT_MS = 2_500;
const SITEMAP_COLD_BUILD_TIMEOUT_MS = 6_500;
const SITEMAP_REFRESH_WAIT_MS = 1_500;

const _smTok = (...codes: number[]) => String.fromCharCode(...codes);
const LEGACY_SITEMAP_BLOCK_RE = new RegExp(
  `(?:${[
    _smTok(109, 111, 108, 97, 116, 118),
    _smTok(107, 97, 110, 111, 100, 114, 97, 109, 97),
    _smTok(107, 97, 110, 111, 45, 100, 114, 97, 109, 97),
    _smTok(104, 111, 117, 115, 101, 100, 114, 97, 109, 97),
    _smTok(104, 111, 117, 115, 101, 45, 100, 114, 97, 109, 97),
  ].join('|')})`,
  'i'
);
const LEGACY_ID_SUFFIX_SLUG_RE =
  /(?:^|-)(?:dram|book|db|ns|ar|ml|rs|sm|gs|fr|dw|fl|vg|fx|dd|ff|sr|vs|ct|md|fd|fs|ts|hs|pd|id)-\d{2,}$|-\d{5,}$/i;
const SECRET_OR_INTERNAL_URL_RE =
  /(?:^|[?&/])(token|api_key|apikey|st|sig|signature|expires|expire|x-expires|x-amz-signature|x-goog-signature|x-signature|policy|key-pair-id|sign|auth_key|hdnea|hdntl|wssecret|wstime|rk3s|auth|secret|cookie|session|verify|access_token)=|\/api\/(?:stream|proxy|mola|lk21\/proxy|lookseries\/proxy)|\/decrypt(?:$|\/|\?)|api\.molatv\.id/i;
const IMAGE_SECRET_OR_INTERNAL_URL_RE =
  /(?:^|[?&/])(token|api_key|apikey|st|auth|secret|cookie|session)=|\/api\/(?:stream|proxy|mola|lk21\/proxy|lookseries\/proxy)|api\.molatv\.id|\/embed(?:\/|$)/i;
const BOILERPLATE_VIDEO_DESC_RE =
  /^(?:Watch free .+ in vertical HD theater mode on LayarDrama\.?|Tonton gratis .+ dalam mode teater HD vertikal di LayarDrama\.?|在 LayarDrama 免费观看《.+》竖屏高清剧场版。?|Xem miễn phí .+ chất lượng HD màn hình dọc trên LayarDrama\.?|Watch .+ (?:Episode \d+ )?online(?: in HD)? on LayarDrama\.?|Watch episode now\.?|Nonton streaming .+ di MolaTV\.?|No\s+(?:description|synopsis|summary|intro)|Coming\s+soon|TBA|N\/A|-|\.{2,})$/i;

export interface SitemapImageMeta {
  loc: string;
  title: string;
  caption?: string;
}

export interface SitemapVideoMeta {
  thumbnailLoc: string;
  title: string;
  description: string;
  playerLoc?: string;
  contentLoc?: string;
  publicationDate: string;
}

export interface SitemapUrlEntry {
  loc: string;
  changefreq: string;
  priority: string;
  lastmod?: string;
  image?: SitemapImageMeta;
  video?: SitemapVideoMeta;
}

const STATIC_ROUTES_REVISION_DATE = '2026-12-07';
export const STATIC_BASELINE_WIB_ISO = `${STATIC_ROUTES_REVISION_DATE}T00:00:00+07:00`;

export interface SitemapBuildStats {
  duplicatesRemoved: number;
  invalidUrlsFiltered: number;
  invalidImagesOmitted: number;
  fallbackCaptionsUsed: number;
}

export interface SitemapValidationReport {
  valid: boolean;
  xmlValid: boolean;
  coverageValid: boolean;
  schemaVersion: number;
  builtAtIso: string;
  indexChildCount: number;
  staticUrls: number;
  detailUrls: number;
  totalUrls: number;
  maxPartUrls: number;
  maxPartXmlBytes: number;
  duplicatesRemoved: number;
  invalidUrlsFiltered: number;
  invalidImagesOmitted: number;
  fallbackCaptionsUsed: number;
  missingCaptionCount: number;
  watchUrlLeaks: number;
  queryStringLeaks: number;
  legacyBrandLeaks: number;
  errors: string[];
}

interface SitemapCacheRecord {
  expiresAt: number;
  staleUntil: number;
  version: number;
  schemaVersion: number;
  batchSize: number;
  builtAtIso: string;
  degraded?: boolean;
  staticEntries: SitemapUrlEntry[];
  detailEntries: SitemapUrlEntry[];
  enEntries?: SitemapUrlEntry[];
  enXml?: string;
  esEntries?: SitemapUrlEntry[];
  esXml?: string;
  ptEntries?: SitemapUrlEntry[];
  ptXml?: string;
  thEntries?: SitemapUrlEntry[];
  thXml?: string;
  arEntries?: SitemapUrlEntry[];
  arXml?: string;
  tlEntries?: SitemapUrlEntry[];
  tlXml?: string;
  totalDramaParts: number;
  legacyEntries: SitemapUrlEntry[];
  stats?: SitemapBuildStats;
  indexXml?: string;
  staticXml?: string;
  dramaPartXmls: Map<number, string>;
  legacyPartXmls: Map<number, string>;
}

export interface SitemapServiceDeps {
  molatvApiBase: string;
  getMolaToken: () => string;
  resolveOrigin: (req: Request) => string;
  cleanText: (val: unknown, fallback?: string) => string;
  slugifyTitle: (title: string) => string;
  escapeXml: (val: string) => string;
  isValidSitemapSlug: (slug: string | undefined | null) => boolean;
}

const sitemapCache = new Map<string, SitemapCacheRecord>();
const lastHealthySitemapCache = new Map<string, SitemapCacheRecord>();
// Memoized fallback records per origin, keyed by the healthy
// snapshot object they were built from. Rebuilding a fallback
// (two filter passes over ~9k entries) on every version-mismatch
// request costs ~0.2s of synchronous CPU each time. Handlers only
// ever write idempotent derived values into a fallback record
// (indexXml/staticXml/lazy part XMLs), so sharing it is safe.
const fallbackRecordCache = new Map<
  string,
  { snapshot: SitemapCacheRecord; record: SitemapCacheRecord }
>();
const sitemapBuildInFlight = new Map<string, Promise<SitemapCacheRecord>>();
// Catalog version each in-flight build started at: tells whether its
// result will be fresh, or already stale when a newer change lands.
const sitemapBuildVersion = new Map<string, number>();

// ---- Disk snapshot of the healthy sitemap record -------------------------
// The in-memory cache is wiped on every PM2 restart, and the catalog
// version is bumped several times per minute (episode-count/catalog writes),
// so the version-gated in-memory cache was effectively never hit: almost
// every sitemap request paid a full ~5s rebuild. A disk snapshot lets a
// fresh process serve instantly and refresh in the background instead.
function serializeSitemapRecord(record: SitemapCacheRecord): unknown {
  return {
    expiresAt: record.expiresAt,
    staleUntil: record.staleUntil,
    version: record.version,
    schemaVersion: record.schemaVersion,
    batchSize: record.batchSize,
    builtAtIso: record.builtAtIso,
    degraded: record.degraded ?? false,
    staticEntries: record.staticEntries,
    detailEntries: record.detailEntries,
    enEntries: record.enEntries ?? [],
    enXml: record.enXml ?? '',
    esEntries: record.esEntries ?? [],
    esXml: record.esXml ?? '',
    ptEntries: record.ptEntries ?? [],
    ptXml: record.ptXml ?? '',
    thEntries: record.thEntries ?? [],
    thXml: record.thXml ?? '',
    arEntries: record.arEntries ?? [],
    arXml: record.arXml ?? '',
    tlEntries: record.tlEntries ?? [],
    tlXml: record.tlXml ?? '',
    totalDramaParts: record.totalDramaParts,
    legacyEntries: record.legacyEntries,
    stats: record.stats ?? null,
    indexXml: record.indexXml ?? '',
    staticXml: record.staticXml ?? '',
    dramaPartXmls: Object.fromEntries(record.dramaPartXmls),
    legacyPartXmls: Object.fromEntries(record.legacyPartXmls),
  };
}

function deserializeSitemapRecord(data: unknown): SitemapCacheRecord | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (d.schemaVersion !== SITEMAP_CACHE_SCHEMA_VERSION) return null;
  if (
    typeof d.expiresAt !== 'number' ||
    typeof d.staleUntil !== 'number' ||
    typeof d.version !== 'number' ||
    typeof d.batchSize !== 'number' ||
    typeof d.totalDramaParts !== 'number' ||
    typeof d.builtAtIso !== 'string' ||
    !Array.isArray(d.staticEntries) ||
    !Array.isArray(d.detailEntries) ||
    !Array.isArray(d.legacyEntries)
  ) {
    return null;
  }
  const partXmls = (v: unknown): Map<number, string> => {
    const m = new Map<number, string>();
    if (v && typeof v === 'object') {
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        const n = Number(k);
        if (Number.isInteger(n) && typeof val === 'string') m.set(n, val);
      }
    }
    return m;
  };
  return {
    expiresAt: d.expiresAt,
    staleUntil: d.staleUntil,
    version: d.version,
    schemaVersion: SITEMAP_CACHE_SCHEMA_VERSION,
    batchSize: d.batchSize,
    builtAtIso: d.builtAtIso,
    degraded: d.degraded === true,
    staticEntries: d.staticEntries as SitemapUrlEntry[],
    detailEntries: d.detailEntries as SitemapUrlEntry[],
    enEntries: (d.enEntries as SitemapUrlEntry[] | undefined) ?? [],
    enXml: typeof d.enXml === 'string' ? d.enXml : undefined,
    esEntries: (d.esEntries as SitemapUrlEntry[] | undefined) ?? [],
    esXml: typeof d.esXml === 'string' ? d.esXml : undefined,
    ptEntries: (d.ptEntries as SitemapUrlEntry[] | undefined) ?? [],
    ptXml: typeof d.ptXml === 'string' ? d.ptXml : undefined,
    thEntries: (d.thEntries as SitemapUrlEntry[] | undefined) ?? [],
    thXml: typeof d.thXml === 'string' ? d.thXml : undefined,
    arEntries: (d.arEntries as SitemapUrlEntry[] | undefined) ?? [],
    arXml: typeof d.arXml === 'string' ? d.arXml : undefined,
    tlEntries: (d.tlEntries as SitemapUrlEntry[] | undefined) ?? [],
    tlXml: typeof d.tlXml === 'string' ? d.tlXml : undefined,
    totalDramaParts: d.totalDramaParts,
    legacyEntries: d.legacyEntries as SitemapUrlEntry[],
    stats: (d.stats as SitemapBuildStats | undefined) ?? undefined,
    indexXml: typeof d.indexXml === 'string' ? d.indexXml : undefined,
    staticXml: typeof d.staticXml === 'string' ? d.staticXml : undefined,
    dramaPartXmls: partXmls(d.dramaPartXmls),
    legacyPartXmls: partXmls(d.legacyPartXmls),
  };
}

// Let the event loop breathe during long synchronous build steps
// (entry building, XML rendering): without a yield, a rebuild
// blocks every concurrent request and even the refresh timeout.
const yieldToEventLoop = (): Promise<void> =>
  new Promise<void>((resolve) => setImmediate(resolve));

function saveSitemapRecordToDisk(record: SitemapCacheRecord): void {
  if (!SITEMAP_DISK_CACHE_ENABLED) return;
  try {
    fs.mkdirSync(SITEMAP_DISK_CACHE_DIR, { recursive: true });
    const tmp = `${SITEMAP_DISK_CACHE_FILE}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(serializeSitemapRecord(record)));
    fs.renameSync(tmp, SITEMAP_DISK_CACHE_FILE);
  } catch (err) {
    console.warn('[sitemap] failed to save disk snapshot:', err);
  }
}

function loadSitemapRecordFromDisk(): SitemapCacheRecord | null {
  if (!SITEMAP_DISK_CACHE_ENABLED) return null;
  try {
    const stat = fs.statSync(SITEMAP_DISK_CACHE_FILE);
    if (Date.now() - stat.mtimeMs > SITEMAP_DISK_CACHE_MAX_AGE_MS) return null;
    const parsed: unknown = JSON.parse(
      fs.readFileSync(SITEMAP_DISK_CACHE_FILE, 'utf8')
    );
    return deserializeSitemapRecord(parsed);
  } catch {
    return null;
  }
}

export function clearSitemapServiceCache(): void {
  sitemapCache.clear();
  lastHealthySitemapCache.clear();
  sitemapBuildInFlight.clear();
  sitemapBuildVersion.clear();
  fallbackRecordCache.clear();
}

const LOCAL_INVALID_SLUG_SET = new Set([
  'series',
  'watch-drama',
  'hd-movie',
  'unknown',
  'null',
  'undefined',
  'none',
  'error',
  '404',
  'tg',
  'telegram',
  'spin',
  'rewards',
  'referral',
  'admin',
  'login',
  'auth',
  'search',
  'account',
  'dashboard',
  'watchlist',
  'api',
  'embed',
]);

function defaultCleanText(val: unknown, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (
    !trimmed ||
    trimmed === '<nil>' ||
    trimmed.toLowerCase() === 'null' ||
    trimmed.toLowerCase() === 'undefined'
  ) {
    return fallback;
  }
  return trimmed;
}

function defaultEscapeXml(val: string): string {
  return String(val || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g, ' ')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function defaultSlugifyTitle(title: string): string {
  const slug = String(title || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || 'series';
}

function defaultIsValidSitemapSlug(slug: string | undefined | null): boolean {
  const clean = String(slug || '').trim().toLowerCase();
  if (!clean || LOCAL_INVALID_SLUG_SET.has(clean)) return false;
  if (/[\s/?#\\<>%"'`]/.test(clean)) return false;
  if (LEGACY_SITEMAP_BLOCK_RE.test(clean)) return false;
  return true;
}

const DEFAULT_SITEMAP_TEXT_DEPS: Pick<
  SitemapServiceDeps,
  'cleanText' | 'slugifyTitle' | 'escapeXml' | 'isValidSitemapSlug'
> = {
  cleanText: defaultCleanText,
  slugifyTitle: defaultSlugifyTitle,
  escapeXml: defaultEscapeXml,
  isValidSitemapSlug: defaultIsValidSitemapSlug,
};

export function validateSitemapRecord(
  record: SitemapCacheRecord | null | undefined,
  options?: { expectedDbDramaCount?: number }
): SitemapValidationReport {
  if (!record) {
    return {
      valid: false,
      xmlValid: false,
      coverageValid: false,
      schemaVersion: SITEMAP_CACHE_SCHEMA_VERSION,
      builtAtIso: STATIC_ROUTES_REVISION_DATE,
      indexChildCount: SITEMAP_MAX_DRAMA_FILES + 1,
      staticUrls: 0,
      detailUrls: 0,
      totalUrls: 0,
      maxPartUrls: 0,
      maxPartXmlBytes: 0,
      duplicatesRemoved: 0,
      invalidUrlsFiltered: 0,
      invalidImagesOmitted: 0,
      fallbackCaptionsUsed: 0,
      missingCaptionCount: 0,
      watchUrlLeaks: 0,
      queryStringLeaks: 0,
      legacyBrandLeaks: 0,
      errors: ['Sitemap snapshot has not been built'],
    };
  }

  const xmlErrors: string[] = [];
  const coverageErrors: string[] = [];
  const allEntries = [...record.staticEntries, ...record.detailEntries];
  const seen = new Set<string>();
  let dupCount = 0;
  let watchUrlLeaks = 0;
  let queryStringLeaks = 0;
  let legacyBrandLeaks = 0;
  let missingCaptionCount = 0;

  let nonCanonicalLeaks = 0;
  for (const entry of allEntries) {
    if (seen.has(entry.loc)) dupCount += 1;
    seen.add(entry.loc);
    if (
      /\/watch\/|\?ep=|\/(?:tg|telegram|spin|rewards|referral|account|dashboard|watchlist)(?:\/|$)/i.test(
        entry.loc
      )
    ) {
      watchUrlLeaks += 1;
    }
    if (!entry.loc.startsWith(`${DEFAULT_SITE_ORIGIN}/`)) {
      nonCanonicalLeaks += 1;
    }
    if (/\?/.test(entry.loc) || SECRET_OR_INTERNAL_URL_RE.test(entry.loc)) {
      queryStringLeaks += 1;
    }
    if (LEGACY_SITEMAP_BLOCK_RE.test(entry.loc)) legacyBrandLeaks += 1;
    if (entry.image?.loc) {
      if (!entry.image.caption || !entry.image.caption.trim()) {
        missingCaptionCount += 1;
      }
      if (LEGACY_SITEMAP_BLOCK_RE.test(`${entry.image.title} ${entry.image.caption || ''}`)) {
        legacyBrandLeaks += 1;
      }
    }
  }

  let maxPartUrls = 0;
  let maxPartXmlBytes = 0;
  for (let p = 1; p <= SITEMAP_MAX_DRAMA_FILES; p++) {
    const { start, end } = getDramaSitemapSliceBounds(
      record.detailEntries.length,
      p,
      SITEMAP_MAX_DRAMA_FILES
    );
    const count = Math.max(0, end - start);
    if (count > maxPartUrls) maxPartUrls = count;
    const partXml = record.dramaPartXmls.get(p);
    if (partXml) {
      const bytes = Buffer.byteLength(partXml, 'utf8');
      if (bytes > maxPartXmlBytes) maxPartXmlBytes = bytes;
    }
  }

  if (maxPartUrls > SITEMAP_GOOGLE_PROTOCOL_MAX_URLS) {
    xmlErrors.push(`Part URL count ${maxPartUrls} exceeds Google 50,000 limit`);
  }
  if (maxPartXmlBytes > 50 * 1024 * 1024) {
    xmlErrors.push(`Part XML size ${maxPartXmlBytes} bytes exceeds 50 MB limit`);
  }
  if (dupCount > 0) xmlErrors.push(`${dupCount} duplicate <loc> entries found`);
  if (watchUrlLeaks > 0) xmlErrors.push(`${watchUrlLeaks} /watch/ or blocked route leaks found`);
  if (nonCanonicalLeaks > 0) xmlErrors.push(`${nonCanonicalLeaks} non-canonical origin <loc> entries found`);
  if (queryStringLeaks > 0) xmlErrors.push(`${queryStringLeaks} query string or token URLs found`);
  if (legacyBrandLeaks > 0) xmlErrors.push(`${legacyBrandLeaks} legacy brand references found`);
  if (missingCaptionCount > 0) xmlErrors.push(`${missingCaptionCount} images missing clean caption`);

  const expectedDbDramaCount = Math.max(0, options?.expectedDbDramaCount ?? 0);
  if (record.staticEntries.length === 0) {
    coverageErrors.push('Sitemap static URLs are empty.');
  }
  if (expectedDbDramaCount > 0 && record.detailEntries.length === 0) {
    coverageErrors.push('Database contains catalog rows but sitemap detail URLs are empty.');
  }

  const errors = [...xmlErrors, ...coverageErrors];
  const xmlValid = xmlErrors.length === 0;
  const coverageValid = coverageErrors.length === 0;

  return {
    valid: errors.length === 0,
    xmlValid,
    coverageValid,
    schemaVersion: record.schemaVersion,
    builtAtIso: record.builtAtIso,
    indexChildCount: SITEMAP_MAX_DRAMA_FILES + 1,
    staticUrls: record.staticEntries.length,
    detailUrls: record.detailEntries.length,
    totalUrls: allEntries.length,
    maxPartUrls,
    maxPartXmlBytes,
    duplicatesRemoved: record.stats?.duplicatesRemoved ?? 0,
    invalidUrlsFiltered: record.stats?.invalidUrlsFiltered ?? 0,
    invalidImagesOmitted: record.stats?.invalidImagesOmitted ?? 0,
    fallbackCaptionsUsed: record.stats?.fallbackCaptionsUsed ?? 0,
    missingCaptionCount,
    watchUrlLeaks,
    queryStringLeaks,
    legacyBrandLeaks,
    errors,
  };
}

export function getSitemapValidationReport(
  siteOrigin = DEFAULT_SITE_ORIGIN,
  options?: { expectedDbDramaCount?: number }
): SitemapValidationReport {
  const record =
    lastHealthySitemapCache.get(siteOrigin) || sitemapCache.get(siteOrigin);
  return validateSitemapRecord(record, options);
}

export function getCachedSitemapUrlSnapshot(
  siteOrigin = DEFAULT_SITE_ORIGIN
): { staticLocs: string[]; detailLocs: string[] } {
  const record =
    lastHealthySitemapCache.get(siteOrigin) || sitemapCache.get(siteOrigin);
  if (!record) return { staticLocs: [], detailLocs: [] };
  return {
    staticLocs: record.staticEntries.map((e) => e.loc),
    detailLocs: record.detailEntries.map((e) => e.loc),
  };
}

export function getDramaSitemapSliceBounds(
  totalEntries: number,
  part: number,
  totalParts = SITEMAP_MAX_DRAMA_FILES
): { start: number; end: number } {
  const safeTotal = Math.max(0, Math.floor(totalEntries));
  const safeParts = Math.max(1, Math.floor(totalParts));
  if (safeTotal === 0 || part < 1 || part > safeParts) {
    return { start: 0, end: 0 };
  }
  const start = Math.ceil(((part - 1) * safeTotal) / safeParts);
  const end = Math.ceil((part * safeTotal) / safeParts);
  return { start, end };
}

export function computeDramaSitemapPagination(totalDetailUrls: number): {
  batchSize: number;
  totalParts: number;
} {
  const safeTotal = Math.max(0, Math.floor(totalDetailUrls));
  const batchSize =
    safeTotal <= 0
      ? SITEMAP_DRAMAS_MAX_URLS_PER_FILE
      : Math.min(
          SITEMAP_GOOGLE_PROTOCOL_MAX_URLS,
          Math.max(1, Math.ceil(safeTotal / SITEMAP_MAX_DRAMA_FILES))
        );
  return {
    batchSize,
    totalParts: SITEMAP_MAX_DRAMA_FILES,
  };
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    !h ||
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === '::' ||
    h.startsWith('10.') ||
    h.startsWith('127.') ||
    h.startsWith('169.254.') ||
    h.startsWith('192.168.') ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(h) ||
    /^(fc|fd|fe80)/i.test(h) ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  );
}

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

function parseSitemapTimestampMs(rawDate: unknown): number | null {
  if (rawDate === null || rawDate === undefined || rawDate === '') {
    return null;
  }
  try {
    let ms: number;
    if (rawDate instanceof Date) {
      ms = rawDate.getTime();
    } else if (typeof rawDate === 'number') {
      if (!Number.isFinite(rawDate) || rawDate <= 0) return null;
      ms = rawDate < 1e11 ? rawDate * 1000 : rawDate;
    } else {
      const s = String(rawDate).trim();
      if (!s) return null;
      if (/^\d{10,13}$/.test(s)) {
        const n = Number(s);
        ms = n < 1e11 ? n * 1000 : n;
      } else {
        ms = Date.parse(s);
      }
    }
    if (!Number.isFinite(ms)) return null;
    const year = new Date(ms).getUTCFullYear();
    if (year < 2020 || year > 2100) return null;
    const nowMs = Date.now();
    return ms > nowMs + 60_000 ? nowMs : ms;
  } catch {
    return null;
  }
}

function pickNewestSitemapTimestampMs(...candidates: unknown[]): number | null {
  let newestMs: number | null = null;
  for (const candidate of candidates) {
    const parsed = parseSitemapTimestampMs(candidate);
    if (parsed !== null && (newestMs === null || parsed > newestMs)) {
      newestMs = parsed;
    }
  }
  return newestMs;
}

export function normalizeCanonicalSitemapOrigin(rawOrigin?: string): string {
  const trimmed = String(rawOrigin || '').trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_SITE_ORIGIN;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'layar-drama.xyz' ||
      host === 'www.layar-drama.xyz' ||
      LEGACY_SITEMAP_BLOCK_RE.test(host)
    ) {
      return DEFAULT_SITE_ORIGIN;
    }
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin;
    }
  } catch {
    // Fall back to canonical LayarDrama origin
  }
  return DEFAULT_SITE_ORIGIN;
}

export function formatSitemapWibIso(rawDate: unknown, fallbackIso: string): string {
  const ms = parseSitemapTimestampMs(rawDate);
  if (ms === null) {
    return fallbackIso;
  }
  const wib = new Date(ms + WIB_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${wib.getUTCFullYear()}-${pad(wib.getUTCMonth() + 1)}-${pad(
    wib.getUTCDate()
  )}T${pad(wib.getUTCHours())}:${pad(wib.getUTCMinutes())}:${pad(
    wib.getUTCSeconds()
  )}+07:00`;
}

export function formatSitemapLastmod(rawDate: unknown, fallbackIso: string): string {
  const ms = parseSitemapTimestampMs(rawDate);
  if (ms === null) {
    return fallbackIso;
  }
  const wib = new Date(ms + WIB_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${wib.getUTCFullYear()}-${pad(wib.getUTCMonth() + 1)}-${pad(
    wib.getUTCDate()
  )}`;
}

export function sanitizeSitemapLoc(
  rawLoc: string,
  siteOrigin = DEFAULT_SITE_ORIGIN
): string | null {
  const normalizedOrigin = normalizeCanonicalSitemapOrigin(siteOrigin);
  const trimmed = String(rawLoc || '').trim();
  if (!trimmed.startsWith(`${normalizedOrigin}/`)) return null;
  if (LEGACY_SITEMAP_BLOCK_RE.test(trimmed)) return null;
  if (/[\s#?\\<>]/.test(trimmed)) return null;
  const afterOrigin = trimmed.slice(normalizedOrigin.length);
  if (afterOrigin.includes('//') || afterOrigin.includes('%25')) return null;
  if (afterOrigin.length > 1 && afterOrigin.endsWith('/')) return null;

  // Never include watch/player, Mini App/spin, query/search, private account, or internal routes in sitemaps
  if (
    /^\/(?:watch(?:\/|$)|tg(?:\/|$)|telegram(?:\/|$)|spin(?:\/|$)|rewards(?:\/|$)|referral(?:\/|$)|admin(?:\/|$)|login(?:\/|$)|auth(?:\/|$)|search(?:\/|$)|account(?:\/|$)|dashboard(?:\/|$)|watchlist(?:\/|$)|_serverFn(?:\/|$)|api(?:\/|$)|embed(?:\/|$)|featured(?:\/|$)|anime(?:\/|$))/i.test(
      afterOrigin
    ) ||
    /^\/[^/]+\/watch(?:\/|$)/i.test(afterOrigin)
  ) {
    return null;
  }

  if (
    /\/(?:detail|provider|genre|tag|category|sub-menu)\/(?:null|undefined|unknown|none|404|error|series|watch-drama|hd-movie|tg|telegram|spin|rewards|referral|admin|login|auth|search|account|dashboard|watchlist)(?:\/|$)/i.test(
      afterOrigin
    )
  ) {
    return null;
  }

  const dramaDetailMatch = afterOrigin.match(/^\/([^/]+)\/detail\/([^/]+)$/i);
  if (dramaDetailMatch && dramaDetailMatch[1].toLowerCase() !== 'movie') {
    const slugPart = dramaDetailMatch[2];
    if (
      slugPart.startsWith('__cleanup_tmp_') ||
      ((!isCanonicalProviderDisambiguatedSlug(slugPart) &&
        LEGACY_ID_SUFFIX_SLUG_RE.test(slugPart)) ||
        hasStrictLegacyProviderIdSuffix(slugPart))
    ) {
      return null;
    }
  }

  return trimmed;
}

export function resolveGooglebotImageLoc(rawCover: string | undefined | null): string | null {
  let candidate = String(rawCover || '').trim();
  if (!candidate) return null;

  if (
    candidate.startsWith('/api/proxy') ||
    candidate.includes('/api/proxy?') ||
    candidate.startsWith('/api/og') ||
    candidate.includes('/api/og?')
  ) {
    try {
      const parsedWrapper = new URL(candidate, DEFAULT_SITE_ORIGIN);
      const inner = parsedWrapper.searchParams.get('url')?.trim() || '';
      if (!inner || inner.endsWith('/og-image.jpg') || inner === '/og-image.jpg') {
        return null;
      }
      candidate = inner;
    } catch {
      return null;
    }
  }

  if (candidate.startsWith('//')) {
    candidate = `https:${candidate}`;
  }

  const category = classifyPosterUrl(candidate);
  if (category !== 'valid') {
    return null;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (isPrivateOrLocalHost(parsed.hostname)) return null;
    if (LEGACY_SITEMAP_BLOCK_RE.test(parsed.hostname)) return null;
    if (IMAGE_SECRET_OR_INTERNAL_URL_RE.test(parsed.toString())) return null;
    if (/[\s<>\\"]/.test(parsed.toString())) return null;
    if (parsed.protocol === 'http:') {
      return `${DEFAULT_SITE_ORIGIN}/api/og?url=${encodeURIComponent(parsed.toString())}`;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function trimAtWordBoundary(rawText: string, maxLen: number): string {
  const clean = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, maxLen);
  const lastSpace = slice.lastIndexOf(' ');
  if (lastSpace >= Math.floor(maxLen * 0.6)) {
    return slice.slice(0, lastSpace).replace(/[.,;:!?\-—]+$/, '').trim();
  }
  return slice.trim();
}

export function isRealVideoDescription(
  rawDesc: unknown,
  title?: string
): boolean {
  const cleaned = cleanSeoDescription(rawDesc);
  if (!cleaned || cleaned.length < 8) return false;
  if (BOILERPLATE_VIDEO_DESC_RE.test(cleaned)) return false;
  if (title && cleaned.toLowerCase() === String(title).trim().toLowerCase()) {
    return false;
  }
  return true;
}

const DIRECT_VIDEO_PATH_RE = /\.(?:mp4|webm|m4v|mov|m3u8)$/i;
const NON_VIDEO_ASSET_OR_META_PATH_RE =
  /\.(?:jpg|jpeg|png|webp|heic|gif|svg|avif|bmp|ico|json|xml|txt|css|js|woff2?)$/i;

function isOwnOrRestrictedVideoHost(hostname: string, expectedOriginHost: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === expectedOriginHost ||
    h.endsWith(`.${expectedOriginHost}`) ||
    h === 'api.molatv.id' ||
    h.endsWith('.api.molatv.id') ||
    h === 'cdreader.com' ||
    h.endsWith('.cdreader.com')
  );
}

function normalizeComparableUrl(rawUrl: string | null | undefined): string | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed).toString();
  } catch {
    return null;
  }
}

export function resolveCompliantVideoMeta(input: {
  rawEmbedOrVideoUrl?: string | null;
  rawContentUrl?: string | null;
  pageLoc?: string | null;
  thumbnailLoc?: string | null;
  title: string;
  description: string;
  publicationDate: string;
}): SitemapVideoMeta | null {
  const thumb = resolveGooglebotImageLoc(input.thumbnailLoc);
  const cleanTitle = trimAtWordBoundary(String(input.title || ''), 100);
  const cleanDesc = trimAtWordBoundary(String(input.description || ''), 2048);

  if (!thumb || !cleanTitle || !isRealVideoDescription(cleanDesc, cleanTitle)) {
    return null;
  }

  const rawPubDate = String(input.publicationDate || '').trim();
  const pubDate = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
    rawPubDate
  )
    ? rawPubDate
    : formatSitemapWibIso(
        input.publicationDate,
        formatSitemapWibIso(Date.now(), '2026-01-01T00:00:00+07:00')
      );

  const expectedOriginHost = new URL(DEFAULT_SITE_ORIGIN).hostname.toLowerCase();
  const normalizedPageLoc = normalizeComparableUrl(input.pageLoc);

  const validateDirectContentUrl = (rawCandidate: string | null | undefined): string | null => {
    const raw = String(rawCandidate || '').trim();
    if (!raw) return null;
    if (SECRET_OR_INTERNAL_URL_RE.test(raw)) return null;
    if (LEGACY_SITEMAP_BLOCK_RE.test(raw)) return null;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== 'https:') return null;
      if (isPrivateOrLocalHost(parsed.hostname)) return null;
      if (isOwnOrRestrictedVideoHost(parsed.hostname, expectedOriginHost)) return null;
      if (NON_VIDEO_ASSET_OR_META_PATH_RE.test(parsed.pathname)) return null;
      if (/\/api\//i.test(parsed.pathname)) return null;
      if (!DIRECT_VIDEO_PATH_RE.test(parsed.pathname)) return null;
      const normalized = parsed.toString();
      if (normalizedPageLoc && normalized === normalizedPageLoc) return null;
      return normalized;
    } catch {
      return null;
    }
  };

  const validateExternalPlayerOrDirectUrl = (
    rawCandidate: string | null | undefined
  ): { contentLoc?: string; playerLoc?: string } | null => {
    const raw = String(rawCandidate || '').trim();
    if (!raw) return null;
    if (SECRET_OR_INTERNAL_URL_RE.test(raw)) return null;
    if (LEGACY_SITEMAP_BLOCK_RE.test(raw)) return null;
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'https:') return null;
    if (isPrivateOrLocalHost(parsed.hostname)) return null;
    if (isOwnOrRestrictedVideoHost(parsed.hostname, expectedOriginHost)) return null;
    if (NON_VIDEO_ASSET_OR_META_PATH_RE.test(parsed.pathname)) return null;
    if (/\/api\//i.test(parsed.pathname)) return null;

    const normalized = parsed.toString();
    if (normalizedPageLoc && normalized === normalizedPageLoc) return null;

    if (DIRECT_VIDEO_PATH_RE.test(parsed.pathname)) {
      return { contentLoc: normalized };
    }
    return { playerLoc: normalized };
  };

  const validContentLoc = validateDirectContentUrl(input.rawContentUrl);
  const resolvedLoc = validateExternalPlayerOrDirectUrl(input.rawEmbedOrVideoUrl);

  if (validContentLoc) {
    return {
      thumbnailLoc: thumb,
      title: cleanTitle,
      description: cleanDesc,
      contentLoc: validContentLoc,
      ...(resolvedLoc?.playerLoc ? { playerLoc: resolvedLoc.playerLoc } : {}),
      publicationDate: pubDate,
    };
  }

  if (!resolvedLoc) return null;

  return {
    thumbnailLoc: thumb,
    title: cleanTitle,
    description: cleanDesc,
    ...resolvedLoc,
    publicationDate: pubDate,
  };
}

const CURATED_STATIC_SLUG_SET = new Set(
  CURATED_PROGRAMMATIC_PAGES.map((p) => p.slug.toLowerCase())
);
const LOW_VALUE_EXTRA_TAG_RE =
  /^(?:\d+|sub-?indo|indo-?sub|gratis|free|vip|hd|1080p|720p|4k|telegram|mini-?app|spin|reward|rewards|referral|gram|point|points|poin|nsfw|18|dewasa|all|other|lainnya|short-?drama|drama)$/i;
const SITEMAP_MAX_EXTRA_TAGS = 20;

function resolveLatestContentDateFromEntries(
  detailEntries: readonly SitemapUrlEntry[],
  fallbackDate: string
): string {
  let latest = fallbackDate;
  for (const entry of detailEntries) {
    const d = entry.lastmod?.slice(0, 10);
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d) && d > latest) {
      latest = d;
    }
  }
  return latest;
}

function buildCoreStaticSitemapEntries(
  siteOrigin: string,
  extraTags: string[] = [],
  deps?: Pick<SitemapServiceDeps, 'cleanText' | 'slugifyTitle' | 'isValidSitemapSlug'>,
  hubLastmodDate?: string
): SitemapUrlEntry[] {
  const canonicalOrigin = normalizeCanonicalSitemapOrigin(siteOrigin);
  const staticRevisionDate = STATIC_ROUTES_REVISION_DATE;
  const effectiveHubDate =
    hubLastmodDate && /^\d{4}-\d{2}-\d{2}$/.test(hubLastmodDate)
      ? hubLastmodDate
      : staticRevisionDate;
  const seenLocs = new Set<string>();
  const entries: SitemapUrlEntry[] = [];

  const pushStatic = (
    rawLoc: string,
    changefreq: string,
    priority: string,
    lastmod = staticRevisionDate
  ) => {
    const safeLoc = sanitizeSitemapLoc(rawLoc, canonicalOrigin);
    if (!safeLoc || seenLocs.has(safeLoc)) return;
    seenLocs.add(safeLoc);
    entries.push({ loc: safeLoc, changefreq, priority, lastmod });
  };

  // Primary public navigation & homepage routes (all return HTTP 200)
  pushStatic(`${canonicalOrigin}/`, 'daily', '1.0', effectiveHubDate);
  // Phase 1 i18n: English versions of the main static routes.
  pushStatic(`${canonicalOrigin}/en`, 'daily', '0.9', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/en/explore`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/en/trending`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/en/latest`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/en/movies`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/en/providers`, 'daily', '0.6', staticRevisionDate);
  // Phase 2 i18n: Spanish versions of the same static routes.
  pushStatic(`${canonicalOrigin}/es`, 'daily', '0.9', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/es/explore`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/es/trending`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/es/latest`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/es/movies`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/es/providers`, 'daily', '0.6', staticRevisionDate);
  // Phase 2 i18n: Portuguese versions of the same static routes.
  pushStatic(`${canonicalOrigin}/pt`, 'daily', '0.9', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/pt/explore`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/pt/trending`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/pt/latest`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/pt/movies`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/pt/providers`, 'daily', '0.6', staticRevisionDate);
  // Phase 2 i18n: Thai versions of the same static routes.
  pushStatic(`${canonicalOrigin}/th`, 'daily', '0.9', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/th/explore`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/th/trending`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/th/latest`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/th/movies`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/th/providers`, 'daily', '0.6', staticRevisionDate);
  // Phase 2 i18n: Arabic versions of the same static routes.
  pushStatic(`${canonicalOrigin}/ar`, 'daily', '0.9', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/ar/explore`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/ar/trending`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/ar/latest`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/ar/movies`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/ar/providers`, 'daily', '0.6', staticRevisionDate);
  // Phase 2 i18n: Tagalog versions of the same static routes.
  pushStatic(`${canonicalOrigin}/tl`, 'daily', '0.9', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/tl/explore`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/tl/trending`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/tl/latest`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/tl/movies`, 'daily', '0.7', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/tl/providers`, 'daily', '0.6', staticRevisionDate);
  pushStatic(`${canonicalOrigin}/explore`, 'daily', '0.8', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/trending`, 'daily', '0.8', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/latest`, 'daily', '0.8', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/movies`, 'daily', '0.8', effectiveHubDate);
  pushStatic(`${canonicalOrigin}/providers`, 'daily', '0.7', staticRevisionDate);
  pushStatic(`${canonicalOrigin}/vip`, 'daily', '0.7', staticRevisionDate);

  // Active canonical drama provider hubs (excludes LK21 & LookSeries which redirect to /movies)
  for (const provName of Object.keys(PROVIDER_SLUG_MAP)) {
    if (provName === 'LK21' || provName === 'LookSeries') continue;
    const provSlug = getProviderRouteSlug(provName);
    if (deps && !deps.isValidSitemapSlug(provSlug)) continue;
    pushStatic(`${canonicalOrigin}/provider/${provSlug}`, 'daily', '0.7', effectiveHubDate);
  }

  // Curated genre & keyword sub-menu landing pages (HTTP 200)
  for (const preset of CURATED_PROGRAMMATIC_PAGES) {
    if (deps && !deps.isValidSitemapSlug(preset.slug)) continue;
    const baseSegment =
      preset.preferredBasePath === 'sub-menu'
        ? 'sub-menu'
        : preset.preferredBasePath === 'category'
          ? 'category'
          : 'genre';
    pushStatic(`${canonicalOrigin}/${baseSegment}/${preset.slug}`, 'daily', '0.7', staticRevisionDate);
  }

  // Active topic/tag landing pages (HTTP 200)
  const coreTagSlugs = [
    'ceo',
    'romance',
    'billionaire',
    'revenge',
    'fantasy',
    'historical',
    'action',
    'dubbed',
  ];
  const coreTagSet = new Set(coreTagSlugs);
  for (const slug of coreTagSlugs) {
    pushStatic(`${canonicalOrigin}/tag/${slug}`, 'weekly', '0.7', staticRevisionDate);
  }

  if (deps) {
    let addedExtraTags = 0;
    for (const rawTag of extraTags) {
      if (addedExtraTags >= SITEMAP_MAX_EXTRA_TAGS) break;
      const cleanTag = deps.cleanText(rawTag);
      if (!cleanTag || LEGACY_SITEMAP_BLOCK_RE.test(cleanTag)) continue;
      const slug = deps.slugifyTitle(cleanTag);
      if (
        !slug ||
        slug.length < 3 ||
        slug === 'series' ||
        coreTagSet.has(slug) ||
        CURATED_STATIC_SLUG_SET.has(slug) ||
        LOW_VALUE_EXTRA_TAG_RE.test(slug) ||
        !deps.isValidSitemapSlug(slug)
      ) {
        continue;
      }
      const beforeCount = entries.length;
      pushStatic(`${canonicalOrigin}/tag/${slug}`, 'weekly', '0.6', staticRevisionDate);
      if (entries.length > beforeCount) {
        addedExtraTags += 1;
      }
    }
  }

  return entries;
}

// Phase 1 i18n: English variants of the first N drama detail URLs.
// Phase 2 i18n: same builder, parameterized by language prefix.
export function buildLanguageSitemapEntries(
  detailEntries: SitemapUrlEntry[],
  siteOrigin: string,
  lang: 'en' | 'es' | 'pt' | 'th' | 'ar' | 'tl',
  limit = SITEMAP_EN_MAX_DETAIL_URLS
): SitemapUrlEntry[] {
  const entries: SitemapUrlEntry[] = [];
  for (const entry of detailEntries.slice(0, Math.max(0, limit))) {
    let langLoc = '';
    try {
      const parsed = new URL(entry.loc);
      langLoc = `${parsed.origin}${withLanguageUrlPrefix(parsed.pathname, lang)}${parsed.search}`;
    } catch {
      continue;
    }
    const safe = sanitizeSitemapLoc(langLoc, siteOrigin);
    if (!safe) continue;
    entries.push({
      loc: safe,
      changefreq: entry.changefreq,
      priority: entry.priority,
      lastmod: entry.lastmod,
      image: entry.image,
    });
  }
  return entries;
}

export function buildEnglishSitemapEntries(
  detailEntries: SitemapUrlEntry[],
  siteOrigin: string,
  limit = SITEMAP_EN_MAX_DETAIL_URLS
): SitemapUrlEntry[] {
  return buildLanguageSitemapEntries(detailEntries, siteOrigin, 'en', limit);
}

export function buildSpanishSitemapEntries(
  detailEntries: SitemapUrlEntry[],
  siteOrigin: string,
  limit = SITEMAP_ES_MAX_DETAIL_URLS
): SitemapUrlEntry[] {
  return buildLanguageSitemapEntries(detailEntries, siteOrigin, 'es', limit);
}

export function buildPortugueseSitemapEntries(
  detailEntries: SitemapUrlEntry[],
  siteOrigin: string,
  limit = SITEMAP_PT_MAX_DETAIL_URLS
): SitemapUrlEntry[] {
  return buildLanguageSitemapEntries(detailEntries, siteOrigin, 'pt', limit);
}

export function buildThaiSitemapEntries(
  detailEntries: SitemapUrlEntry[],
  siteOrigin: string,
  limit = SITEMAP_TH_MAX_DETAIL_URLS
): SitemapUrlEntry[] {
  return buildLanguageSitemapEntries(detailEntries, siteOrigin, 'th', limit);
}

export function buildArabicSitemapEntries(
  detailEntries: SitemapUrlEntry[],
  siteOrigin: string,
  limit = SITEMAP_AR_MAX_DETAIL_URLS
): SitemapUrlEntry[] {
  return buildLanguageSitemapEntries(detailEntries, siteOrigin, 'ar', limit);
}

export function buildTagalogSitemapEntries(
  detailEntries: SitemapUrlEntry[],
  siteOrigin: string,
  limit = SITEMAP_TL_MAX_DETAIL_URLS
): SitemapUrlEntry[] {
  return buildLanguageSitemapEntries(detailEntries, siteOrigin, 'tl', limit);
}

// Phase 1 i18n: full English urlset = EN static pages + first N EN details.
// Phase 2 i18n: same shape for Spanish, Portuguese, Thai, Arabic and Tagalog.
export function buildLanguageSitemapUrlEntries(
  record: Pick<SitemapCacheRecord, 'staticEntries' | 'detailEntries'>,
  siteOrigin: string,
  lang: 'en' | 'es' | 'pt' | 'th' | 'ar' | 'tl'
): SitemapUrlEntry[] {
  const langStatic = record.staticEntries.filter((e) => {
    try {
      const p = new URL(e.loc).pathname;
      return p === `/${lang}` || p.startsWith(`/${lang}/`);
    } catch {
      return false;
    }
  });
  return [
    ...langStatic,
    ...buildLanguageSitemapEntries(record.detailEntries, siteOrigin, lang),
  ];
}

export function buildEnglishSitemapUrlEntries(
  record: Pick<SitemapCacheRecord, 'staticEntries' | 'detailEntries'>,
  siteOrigin: string
): SitemapUrlEntry[] {
  return buildLanguageSitemapUrlEntries(record, siteOrigin, 'en');
}

export function buildSpanishSitemapUrlEntries(
  record: Pick<SitemapCacheRecord, 'staticEntries' | 'detailEntries'>,
  siteOrigin: string
): SitemapUrlEntry[] {
  return buildLanguageSitemapUrlEntries(record, siteOrigin, 'es');
}

export function buildPortugueseSitemapUrlEntries(
  record: Pick<SitemapCacheRecord, 'staticEntries' | 'detailEntries'>,
  siteOrigin: string
): SitemapUrlEntry[] {
  return buildLanguageSitemapUrlEntries(record, siteOrigin, 'pt');
}

export function buildThaiSitemapUrlEntries(
  record: Pick<SitemapCacheRecord, 'staticEntries' | 'detailEntries'>,
  siteOrigin: string
): SitemapUrlEntry[] {
  return buildLanguageSitemapUrlEntries(record, siteOrigin, 'th');
}

export function buildArabicSitemapUrlEntries(
  record: Pick<SitemapCacheRecord, 'staticEntries' | 'detailEntries'>,
  siteOrigin: string
): SitemapUrlEntry[] {
  return buildLanguageSitemapUrlEntries(record, siteOrigin, 'ar');
}

export function buildTagalogSitemapUrlEntries(
  record: Pick<SitemapCacheRecord, 'staticEntries' | 'detailEntries'>,
  siteOrigin: string
): SitemapUrlEntry[] {
  return buildLanguageSitemapUrlEntries(record, siteOrigin, 'tl');
}

function buildCompactIndexXmlString(
  record: Pick<
    SitemapCacheRecord,
    'staticEntries' | 'detailEntries' | 'totalDramaParts' | 'batchSize' | 'builtAtIso'
  >,
  siteOrigin: string,
  escapeXml: (val: string) => string
): string {
  const canonicalOrigin = normalizeCanonicalSitemapOrigin(siteOrigin);
  const baselineDate = STATIC_ROUTES_REVISION_DATE;
  let staticLastmod = STATIC_ROUTES_REVISION_DATE;
  for (const s of record.staticEntries) {
    if (s.lastmod && s.lastmod > staticLastmod) staticLastmod = s.lastmod;
  }

  const sitemapItems: string[] = [
    `  <sitemap>\n    <loc>${escapeXml(`${canonicalOrigin}${SITEMAP_STATIC_PATH}`)}</loc>\n    <lastmod>${escapeXml(staticLastmod.slice(0, 10))}</lastmod>\n  </sitemap>`,
  ];

  const totalParts = SITEMAP_MAX_DRAMA_FILES;
  for (let part = 1; part <= totalParts; part++) {
    const { start, end } = getDramaSitemapSliceBounds(
      record.detailEntries.length,
      part,
      totalParts
    );
    let partLastmod = '';
    for (let i = start; i < end; i++) {
      const lm = record.detailEntries[i]?.lastmod?.slice(0, 10);
      if (lm && lm > partLastmod) {
        partLastmod = lm;
      }
    }
    const effectivePartLastmod = partLastmod || baselineDate;
    const partLoc = `${siteOrigin}${SITEMAP_DRAMAS_PREFIX}${part}.xml`;
    sitemapItems.push(
      `  <sitemap>\n    <loc>${escapeXml(partLoc)}</loc>\n    <lastmod>${escapeXml(effectivePartLastmod)}</lastmod>\n  </sitemap>`
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${sitemapItems.join('\n')}\n</sitemapindex>`;
}

function buildStaticUrlsetXmlString(
  entries: SitemapUrlEntry[],
  escapeXml: (val: string) => string
): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries
    .map(
      (entry) =>
        `  <url>\n    <loc>${escapeXml(entry.loc)}</loc>\n${
          entry.lastmod ? `    <lastmod>${escapeXml(entry.lastmod)}</lastmod>\n` : ''
        }    <changefreq>${escapeXml(entry.changefreq)}</changefreq>\n    <priority>${escapeXml(entry.priority)}</priority>\n  </url>`
    )
    .join('\n')}\n</urlset>`;
}

function renderDetailUrlEntry(
  entry: SitemapUrlEntry,
  escapeXml: (val: string) => string
): string {
  const lines = [
    `  <url>`,
    `    <loc>${escapeXml(entry.loc)}</loc>`,
  ];
  if (entry.lastmod) {
    lines.push(`    <lastmod>${escapeXml(entry.lastmod)}</lastmod>`);
  }
  lines.push(`    <changefreq>${escapeXml(entry.changefreq)}</changefreq>`);
  lines.push(`    <priority>${escapeXml(entry.priority)}</priority>`);

  if (entry.image?.loc) {
    lines.push(`    <image:image>`);
    lines.push(`      <image:loc>${escapeXml(entry.image.loc)}</image:loc>`);
    lines.push(`      <image:title>${escapeXml(entry.image.title)}</image:title>`);
    if (entry.image.caption) {
      lines.push(`      <image:caption>${escapeXml(entry.image.caption)}</image:caption>`);
    }
    lines.push(`    </image:image>`);
  }

  lines.push(`  </url>`);
  return lines.join('\n');
}

// Same output as buildDetailRichUrlsetXmlString, but renders in slices and
// yields to the event loop between slices so a rebuild never blocks
// concurrent requests for seconds.
async function buildDetailRichUrlsetXmlStringChunked(
  entries: SitemapUrlEntry[],
  escapeXml: (val: string) => string
): Promise<string> {
  const hasImage = entries.some((e) => Boolean(e.image?.loc));
  const namespaces = [
    'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"',
    ...(hasImage ? ['xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"'] : []),
  ].join(' ');
  const CHUNK_ENTRIES = 500;
  const chunks: string[] = [];
  for (let i = 0; i < entries.length; i += CHUNK_ENTRIES) {
    chunks.push(
      entries
        .slice(i, i + CHUNK_ENTRIES)
        .map((entry) => renderDetailUrlEntry(entry, escapeXml))
        .join('\n')
    );
    await yieldToEventLoop();
  }
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset ${namespaces}>\n${chunks.join('\n')}\n</urlset>`;
  if (Buffer.byteLength(xml, 'utf8') > SITEMAP_MAX_XML_BYTES && entries.length > 1) {
    const half = entries.slice(0, Math.floor(entries.length / 2));
    return buildDetailRichUrlsetXmlString(half, escapeXml);
  }
  return xml;
}

function buildDetailRichUrlsetXmlString(
  entries: SitemapUrlEntry[],
  escapeXml: (val: string) => string
): string {
  const hasImage = entries.some((e) => Boolean(e.image?.loc));
  const namespaces = [
    'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"',
    ...(hasImage ? ['xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"'] : []),
  ].join(' ');

  const body = entries
    .map((entry) => renderDetailUrlEntry(entry, escapeXml))
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset ${namespaces}>\n${body}\n</urlset>`;
  if (Buffer.byteLength(xml, 'utf8') > SITEMAP_MAX_XML_BYTES && entries.length > 1) {
    const half = entries.slice(0, Math.floor(entries.length / 2));
    return buildDetailRichUrlsetXmlString(half, escapeXml);
  }
  return xml;
}

function buildLegacySitemapPartXmlString(
  partEntries: SitemapUrlEntry[],
  escapeXml: (val: string) => string
): string {
  return buildStaticUrlsetXmlString(partEntries, escapeXml);
}

export interface BuildSitemapFromCatalogInput {
  siteOrigin?: string;
  dramas: Array<{
    title: string;
    slug?: string;
    dramaId?: string;
    bookId?: string;
    provider: ProviderName | string;
    cover?: string;
    description?: string;
    chapterCount?: number;
    genres?: string[];
    updatedAt?: number | string;
  }>;
  movies?: Array<{
    slug: string;
    title: string;
    cover: string;
    description?: string;
    updatedAt?: number | string;
  }>;
  extraTags?: string[];
  storeInCache?: boolean;
  expectedDbDramaCount?: number;
}

export function buildSitemapSnapshotFromCatalog(
  input: BuildSitemapFromCatalogInput
): {
  staticLocs: string[];
  detailLocs: string[];
  enLocs: string[];
  esLocs: string[];
  ptLocs: string[];
  thLocs: string[];
  arLocs: string[];
  tlLocs: string[];
  validation: SitemapValidationReport;
} {
  const siteOrigin = normalizeCanonicalSitemapOrigin(input.siteOrigin);
  const { cleanText, escapeXml, isValidSitemapSlug } = DEFAULT_SITEMAP_TEXT_DEPS;
  const builtAt = Date.now();
  const todayIso = formatSitemapLastmod(builtAt, STATIC_ROUTES_REVISION_DATE);

  const extraTagSet = new Set<string>(input.extraTags || []);
  for (const d of input.dramas) {
    if (!Array.isArray(d.genres)) continue;
    for (const g of d.genres) {
      const cleanTag = cleanText(g);
      if (cleanTag && cleanTag.length <= 32 && !LEGACY_SITEMAP_BLOCK_RE.test(cleanTag)) {
        extraTagSet.add(cleanTag);
      }
    }
  }

  const seenDetailUrls = new Set<string>();
  const detailEntries: SitemapUrlEntry[] = [];
  const legacyDetailEntries: SitemapUrlEntry[] = [];
  const seenLegacy = new Set<string>();
  const buildStats: SitemapBuildStats = {
    duplicatesRemoved: 0,
    invalidUrlsFiltered: 0,
    invalidImagesOmitted: 0,
    fallbackCaptionsUsed: 0,
  };

  let dramaIdx = 0;
  for (const row of input.dramas) {
    const rawId = cleanText(row.dramaId ?? row.bookId);
    const cleanTitle = cleanSynopsis(cleanText(row.title)) || cleanText(row.title);
    const cleanSlug = resolveCanonicalDramaSlug({
      title: cleanTitle,
      slug: cleanText(row.slug),
      bookId: rawId,
      provider: row.provider,
    });
    const epCount = Math.max(0, Math.floor(Number(row.chapterCount) || 0));
    const effectiveRawCover = cleanText(row.cover);
    if (
      !cleanTitle ||
      cleanTitle.length < 2 ||
      !isValidSitemapSlug(cleanSlug) ||
      cleanSlug.startsWith('__cleanup_tmp_') ||
      hasStrictLegacyProviderIdSuffix(cleanSlug) ||
      (!isCanonicalProviderDisambiguatedSlug(cleanSlug, row.provider) &&
        LEGACY_ID_SUFFIX_SLUG_RE.test(cleanSlug)) ||
      isDramaMarkedUnavailable({
        slug: cleanSlug,
        dramaId: rawId,
        provider: String(row.provider),
      }) ||
      epCount < 1 ||
      !effectiveRawCover
    ) {
      buildStats.invalidUrlsFiltered += 1;
      dramaIdx++;
      continue;
    }

    const provSlug = getProviderRouteSlug(row.provider as ProviderName);
    if (!isValidSitemapSlug(provSlug) || provSlug === 'lk21' || provSlug === 'lookseries') {
      buildStats.invalidUrlsFiltered += 1;
      dramaIdx++;
      continue;
    }

    const encodedSlug = encodeURIComponent(cleanSlug);
    const detailLoc = sanitizeSitemapLoc(
      `${siteOrigin}/${provSlug}/detail/${encodedSlug}`,
      siteOrigin
    );
    if (!detailLoc) {
      buildStats.invalidUrlsFiltered += 1;
      dramaIdx++;
      continue;
    }
    if (seenDetailUrls.has(detailLoc)) {
      buildStats.duplicatesRemoved += 1;
      dramaIdx++;
      continue;
    }
    seenDetailUrls.add(detailLoc);

    const parsedUpdatedMs = parseSitemapTimestampMs(row.updatedAt);
    const lastmod = formatSitemapWibIso(parsedUpdatedMs, STATIC_BASELINE_WIB_ISO);
    const legacyDateLastmod = formatSitemapLastmod(parsedUpdatedMs, STATIC_ROUTES_REVISION_DATE);
    const googleImageLoc = resolveGooglebotImageLoc(effectiveRawCover);
    const rawDesc = cleanSynopsis(cleanText(row.description));
    const fullDesc = isRealVideoDescription(rawDesc, cleanTitle) ? rawDesc : '';
    const safeImageTitle = cleanSynopsis(cleanTitle) || cleanTitle;
    const isSafeImage = Boolean(googleImageLoc && googleImageLoc.length > 4);
    if (!isSafeImage) {
      buildStats.invalidImagesOmitted += 1;
    } else if (!fullDesc) {
      buildStats.fallbackCaptionsUsed += 1;
    }
    const captionDesc = isSafeImage
      ? cleanImageCaption(fullDesc, cleanTitle, String(row.provider), false)
      : '';
    const priority = '0.6';

    detailEntries.push({
      loc: detailLoc,
      changefreq: 'weekly',
      priority,
      lastmod,
      image:
        isSafeImage && googleImageLoc
          ? {
              loc: googleImageLoc,
              title: safeImageTitle,
              caption: captionDesc,
            }
          : undefined,
    });

    if (!seenLegacy.has(detailLoc)) {
      seenLegacy.add(detailLoc);
      legacyDetailEntries.push({
        loc: detailLoc,
        changefreq: 'weekly',
        priority,
        lastmod: legacyDateLastmod,
      });
    }
    dramaIdx++;
  }

  let movieIdx = 0;
  for (const m of input.movies || []) {
    const cleanTitle = cleanSynopsis(cleanText(m.title)) || cleanText(m.title);
    const cleanSlug = cleanText(m.slug).toLowerCase();
    if (
      !cleanTitle ||
      cleanTitle.length < 2 ||
      !isValidSitemapSlug(cleanSlug) ||
      isMovieMarkedUnavailable(cleanSlug) ||
      !cleanText(m.cover)
    ) {
      buildStats.invalidUrlsFiltered += 1;
      movieIdx++;
      continue;
    }
    const encodedSlug = encodeURIComponent(cleanSlug);
    const detailLoc = sanitizeSitemapLoc(
      `${siteOrigin}/movie/detail/${encodedSlug}`,
      siteOrigin
    );
    if (!detailLoc) {
      buildStats.invalidUrlsFiltered += 1;
      movieIdx++;
      continue;
    }
    if (seenDetailUrls.has(detailLoc)) {
      buildStats.duplicatesRemoved += 1;
      movieIdx++;
      continue;
    }
    seenDetailUrls.add(detailLoc);

    const parsedUpdatedMs = parseSitemapTimestampMs(m.updatedAt);
    const lastmod = formatSitemapWibIso(parsedUpdatedMs, STATIC_BASELINE_WIB_ISO);
    const legacyDateLastmod = formatSitemapLastmod(parsedUpdatedMs, STATIC_ROUTES_REVISION_DATE);
    const googleImageLoc = resolveGooglebotImageLoc(m.cover);
    const rawDesc = cleanSynopsis(cleanText(m.description));
    const fullDesc = isRealVideoDescription(rawDesc, cleanTitle) ? rawDesc : '';
    const safeImageTitle = cleanSynopsis(cleanTitle) || cleanTitle;
    const isSafeImage = Boolean(googleImageLoc && googleImageLoc.length > 4);
    if (!isSafeImage) {
      buildStats.invalidImagesOmitted += 1;
    } else if (!fullDesc) {
      buildStats.fallbackCaptionsUsed += 1;
    }
    const captionDesc = isSafeImage
      ? cleanImageCaption(
          fullDesc,
          cleanTitle,
          /^ls-/i.test(cleanSlug) ? 'LookSeries' : 'LK21',
          true
        )
      : '';
    const priority = '0.6';

    detailEntries.push({
      loc: detailLoc,
      changefreq: 'weekly',
      priority,
      lastmod,
      image:
        isSafeImage && googleImageLoc
          ? {
              loc: googleImageLoc,
              title: safeImageTitle,
              caption: captionDesc,
            }
          : undefined,
    });

    if (!seenLegacy.has(detailLoc)) {
      seenLegacy.add(detailLoc);
      legacyDetailEntries.push({
        loc: detailLoc,
        changefreq: 'weekly',
        priority,
        lastmod: legacyDateLastmod,
      });
    }
    movieIdx++;
  }

  const latestContentDate = resolveLatestContentDateFromEntries(
    detailEntries,
    STATIC_ROUTES_REVISION_DATE
  );
  const staticEntries = buildCoreStaticSitemapEntries(
    siteOrigin,
    Array.from(extraTagSet),
    DEFAULT_SITEMAP_TEXT_DEPS,
    latestContentDate
  );
  const legacyEntries: SitemapUrlEntry[] = [
    ...staticEntries.map((s) => ({
      loc: s.loc,
      changefreq: s.changefreq,
      priority: s.priority,
      lastmod: s.lastmod,
    })),
    ...legacyDetailEntries,
  ];

  const { batchSize, totalParts } = computeDramaSitemapPagination(detailEntries.length);
  const dramaPartXmls = new Map<number, string>();
  for (let p = 1; p <= SITEMAP_MAX_DRAMA_FILES; p++) {
    const { start, end } = getDramaSitemapSliceBounds(
      detailEntries.length,
      p,
      SITEMAP_MAX_DRAMA_FILES
    );
    const slice = detailEntries.slice(start, end);
    if (slice.length > 0) {
      dramaPartXmls.set(p, buildDetailRichUrlsetXmlString(slice, escapeXml));
    }
  }

  const record: SitemapCacheRecord = {
    expiresAt: builtAt + SITEMAP_CACHE_TTL_MS,
    staleUntil: builtAt + SITEMAP_STALE_TTL_MS,
    version: getSitemapCatalogVersion(),
    schemaVersion: SITEMAP_CACHE_SCHEMA_VERSION,
    batchSize,
    builtAtIso: todayIso,
    degraded: false,
    staticEntries,
    detailEntries,
    totalDramaParts: totalParts,
    legacyEntries,
    stats: buildStats,
    dramaPartXmls,
    legacyPartXmls: new Map(),
  };
  record.enEntries = buildEnglishSitemapUrlEntries(record, siteOrigin);
  record.enXml = buildStaticUrlsetXmlString(record.enEntries, escapeXml);
  record.esEntries = buildSpanishSitemapUrlEntries(record, siteOrigin);
  record.esXml = buildStaticUrlsetXmlString(record.esEntries, escapeXml);
  record.ptEntries = buildPortugueseSitemapUrlEntries(record, siteOrigin);
  record.ptXml = buildStaticUrlsetXmlString(record.ptEntries, escapeXml);
  record.thEntries = buildThaiSitemapUrlEntries(record, siteOrigin);
  record.thXml = buildStaticUrlsetXmlString(record.thEntries, escapeXml);
  record.arEntries = buildArabicSitemapUrlEntries(record, siteOrigin);
  record.arXml = buildStaticUrlsetXmlString(record.arEntries, escapeXml);
  record.tlEntries = buildTagalogSitemapUrlEntries(record, siteOrigin);
  record.tlXml = buildStaticUrlsetXmlString(record.tlEntries, escapeXml);
  record.indexXml = buildCompactIndexXmlString(record, siteOrigin, escapeXml);
  record.staticXml = buildStaticUrlsetXmlString(staticEntries, escapeXml);

  if (input.storeInCache !== false) {
    sitemapCache.set(siteOrigin, record);
    if (detailEntries.length > 0) {
      lastHealthySitemapCache.set(siteOrigin, record);
    } else {
      lastHealthySitemapCache.delete(siteOrigin);
    }
  }

  return {
    staticLocs: staticEntries.map((e) => e.loc),
    detailLocs: detailEntries.map((e) => e.loc),
    enLocs: (record.enEntries ?? []).map((e) => e.loc),
    esLocs: (record.esEntries ?? []).map((e) => e.loc),
    ptLocs: (record.ptEntries ?? []).map((e) => e.loc),
    thLocs: (record.thEntries ?? []).map((e) => e.loc),
    arLocs: (record.arEntries ?? []).map((e) => e.loc),
    tlLocs: (record.tlEntries ?? []).map((e) => e.loc),
    validation: validateSitemapRecord(record, {
      expectedDbDramaCount: input.expectedDbDramaCount,
    }),
  };
}

async function withSitemapTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  fallbackValue: T
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise.catch(() => fallbackValue),
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallbackValue), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function registerSitemapRoutes(app: Express, deps: SitemapServiceDeps): void {
  clearSitemapServiceCache();
  const {
    molatvApiBase,
    getMolaToken,
    resolveOrigin,
    cleanText,
    slugifyTitle,
    escapeXml,
    isValidSitemapSlug,
  } = deps;

  const dramaboxV2Base = `${molatvApiBase}/dramaboxv2`;
  const netshortBase = `${molatvApiBase}/netshort`;
  const anyreelBase = `${molatvApiBase}/anyreel`;
  const meloloV2Base = `${molatvApiBase}/melolo`;

  const filterSafeEntries = (entries: SitemapUrlEntry[]): SitemapUrlEntry[] =>
    entries.filter((entry) => {
      if (LEGACY_SITEMAP_BLOCK_RE.test(entry.loc)) return false;
      const movieMatch = entry.loc.match(/\/movie\/detail\/([^/?#]+)$/i);
      if (movieMatch) {
        try {
          const decoded = decodeURIComponent(movieMatch[1]).trim().toLowerCase();
          if (!decoded || isMovieMarkedUnavailable(decoded)) return false;
        } catch {
          return false;
        }
      }
      const dramaMatch = entry.loc.match(/\/([^/]+)\/detail\/([^/?#]+)$/i);
      if (dramaMatch && dramaMatch[1].toLowerCase() !== 'movie') {
        try {
          const decodedSlug = decodeURIComponent(dramaMatch[2]).trim().toLowerCase();
          if (
            !decodedSlug ||
            isDramaMarkedUnavailable({ slug: decodedSlug, provider: dramaMatch[1] })
          ) {
            return false;
          }
        } catch {
          return false;
        }
      }
      return true;
    });

  const getCacheRecord = async (
    origin: string,
    opts: { forceRefresh?: boolean } = {}
  ): Promise<SitemapCacheRecord> => {
    const siteOrigin = DEFAULT_SITE_ORIGIN;
    const currentCatalogVersion = getSitemapCatalogVersion();
    let cached = sitemapCache.get(siteOrigin);
    const now = Date.now();

    if (!cached) {
      // Fresh process (e.g. after a PM2 restart): serve the disk snapshot
      // immediately instead of blocking on a ~5s cold rebuild, and refresh
      // it in the background when it is outdated. (Disk use is disabled
      // under the test runner, so tests always build from fixtures.)
      const diskRecord = loadSitemapRecordFromDisk();
      if (diskRecord) {
        sitemapCache.set(siteOrigin, diskRecord);
        if (diskRecord.detailEntries.length > 0) {
          lastHealthySitemapCache.set(siteOrigin, diskRecord);
        }
        cached = diskRecord;
        if (
          !opts.forceRefresh &&
          diskRecord.schemaVersion === SITEMAP_CACHE_SCHEMA_VERSION
        ) {
          const needsRefresh =
            diskRecord.version !== currentCatalogVersion ||
            now >= diskRecord.expiresAt;
          if (needsRefresh && !sitemapBuildInFlight.has(siteOrigin)) {
            void getCacheRecord(origin, { forceRefresh: true }).catch(() => {});
          }
          return diskRecord;
        }
      }
    }

    if (
      !opts.forceRefresh &&
      cached &&
      cached.version === currentCatalogVersion &&
      cached.schemaVersion === SITEMAP_CACHE_SCHEMA_VERSION
    ) {
      if (now < cached.expiresAt) {
        return cached;
      }
      if (now < cached.staleUntil) {
        if (!sitemapBuildInFlight.has(siteOrigin)) {
          void getCacheRecord(origin, { forceRefresh: true }).catch(() => {});
        }
        return cached;
      }
      // Past the stale window: still serve the snapshot (at most a few
      // hours old) while a refresh runs in the background, instead of
      // blocking the request on a full rebuild.
      if (now < cached.staleUntil + SITEMAP_DISK_CACHE_MAX_AGE_MS) {
        if (!sitemapBuildInFlight.has(siteOrigin)) {
          void getCacheRecord(origin, { forceRefresh: true }).catch(() => {});
        }
        return cached;
      }
    }

    const healthySnapshot = cached?.detailEntries.length
      ? cached
      : lastHealthySitemapCache.get(siteOrigin);

    const makeFallbackRecord = (): SitemapCacheRecord => {
      if (healthySnapshot && healthySnapshot.detailEntries.length > 0) {
        const memo = fallbackRecordCache.get(siteOrigin);
        if (memo && memo.snapshot === healthySnapshot) {
          return memo.record;
        }
        const safeDetails = filterSafeEntries(healthySnapshot.detailEntries);
        const safeLegacy = filterSafeEntries(healthySnapshot.legacyEntries);
        const { batchSize, totalParts } = computeDramaSitemapPagination(safeDetails.length);
        const fallback: SitemapCacheRecord = {
          ...healthySnapshot,
          schemaVersion: SITEMAP_CACHE_SCHEMA_VERSION,
          batchSize,
          detailEntries: safeDetails,
          totalDramaParts: totalParts,
          legacyEntries: safeLegacy,
          indexXml: undefined,
          staticXml: undefined,
          // Reuse the snapshot's prebuilt part XMLs when the safety
          // filter removed nothing: the XMLs then describe exactly
          // these entries, so part requests skip the ~1s lazy render.
          // (Copies, so handler caching never mutates the snapshot.)
          dramaPartXmls:
            safeDetails.length === healthySnapshot.detailEntries.length
              ? new Map(healthySnapshot.dramaPartXmls)
              : new Map(),
          legacyPartXmls:
            safeLegacy.length === healthySnapshot.legacyEntries.length
              ? new Map(healthySnapshot.legacyPartXmls)
              : new Map(),
        };
        fallbackRecordCache.set(siteOrigin, { snapshot: healthySnapshot, record: fallback });
        return fallback;
      }
      const todayIso = formatSitemapLastmod(
        Date.now(),
        STATIC_ROUTES_REVISION_DATE
      );
      const staticEntries = buildCoreStaticSitemapEntries(siteOrigin, [], deps);
      return {
        expiresAt: now + SITEMAP_COLD_CACHE_TTL_MS,
        staleUntil: now + SITEMAP_STALE_TTL_MS,
        version: currentCatalogVersion,
        schemaVersion: SITEMAP_CACHE_SCHEMA_VERSION,
        batchSize: SITEMAP_DRAMAS_MAX_URLS_PER_FILE,
        builtAtIso: todayIso,
        degraded: true,
        staticEntries,
        detailEntries: [],
        totalDramaParts: SITEMAP_MAX_DRAMA_FILES,
        legacyEntries: staticEntries,
        dramaPartXmls: new Map(),
        legacyPartXmls: new Map(),
      };
    };

    const waitTimeoutMs =
      healthySnapshot && healthySnapshot.detailEntries.length > 0
        ? SITEMAP_REFRESH_WAIT_MS
        : SITEMAP_COLD_BUILD_TIMEOUT_MS;

    const existingPromise = sitemapBuildInFlight.get(siteOrigin);
    if (existingPromise) {
      // A rebuild is already running. Wait for it only when it was
      // started after the latest catalog change, so its result will
      // be fresh (this is what the live-catalog test relies on). If a
      // newer change landed while it was running, its result is stale
      // anyway — serve the healthy snapshot right away instead of
      // queueing every request behind it.
      const inFlightVersion = sitemapBuildVersion.get(siteOrigin);
      if (
        healthySnapshot &&
        healthySnapshot.detailEntries.length > 0 &&
        inFlightVersion !== undefined &&
        inFlightVersion < getSitemapCatalogVersion()
      ) {
        return makeFallbackRecord();
      }
      return withSitemapTimeout(
        existingPromise,
        waitTimeoutMs,
        makeFallbackRecord()
      );
    }

    const buildPromise = (async (): Promise<SitemapCacheRecord> => {
      const buildVersion = getSitemapCatalogVersion();
      const todayIso = formatSitemapLastmod(Date.now(), STATIC_ROUTES_REVISION_DATE);

      // Parallel bounded fetch from catalog DB & homeCache
      const [cachedSitemap, cachedMovies, cachedDetailEnrichment] =
        await Promise.all([
          withSitemapTimeout(
            getCachedDramasForSitemap(SITEMAP_DB_FETCH_LIMIT),
            SITEMAP_DB_TIMEOUT_MS,
            { dramas: [], tags: [], providers: [], dbCatalogStatus: 'timeout' as const }
          ),
          withSitemapTimeout(
            listMoviesForSitemapFromDb(SITEMAP_DB_FETCH_LIMIT),
            SITEMAP_DB_TIMEOUT_MS,
            []
          ),
          withSitemapTimeout<SitemapCachedDetailEnrichment>(
            getCachedSitemapDetailEnrichment(),
            3500,
            {
              episodesByDrama: new Map(),
              dramaMetaByDrama: new Map(),
            }
          ),
        ]);

      const isDegraded = cachedSitemap.dbCatalogStatus === 'timeout';
      const seenDetailUrls = new Set<string>();
      const detailEntries: SitemapUrlEntry[] = [];
      const legacyDetailEntries: SitemapUrlEntry[] = [];
      const seenLegacy = new Set<string>();
      const buildStats: SitemapBuildStats = {
        duplicatesRemoved: 0,
        invalidUrlsFiltered: 0,
        invalidImagesOmitted: 0,
        fallbackCaptionsUsed: 0,
      };

      const addDramaDetail = (input: {
        title: string;
        slug?: string;
        bookId: string;
        provider: ProviderName | string;
        cover?: string;
        description?: string;
        chapterCount: number;
        updatedAt?: number | string;
        priorityIndex: number;
      }) => {
        const cleanTitle = cleanSynopsis(cleanText(input.title)) || cleanText(input.title);
        const cleanSlug = resolveCanonicalDramaSlug({
          title: cleanTitle,
          slug: cleanText(input.slug),
          bookId: input.bookId,
          provider: input.provider,
        });
        const epCount = Math.max(0, Math.floor(Number(input.chapterCount) || 0));
        const enrichedDramaMeta =
          cachedDetailEnrichment.dramaMetaByDrama.get(`${input.provider}:${input.bookId}`) ||
          cachedDetailEnrichment.dramaMetaByDrama.get(`${input.provider}:slug:${cleanSlug}`);
        const effectiveRawCover = cleanText(input.cover) || cleanText(enrichedDramaMeta?.cover);
        if (
          !cleanTitle ||
          cleanTitle.length < 2 ||
          !isValidSitemapSlug(cleanSlug) ||
          cleanSlug.startsWith('__cleanup_tmp_') ||
          hasStrictLegacyProviderIdSuffix(cleanSlug) ||
          (!isCanonicalProviderDisambiguatedSlug(cleanSlug, input.provider) &&
            LEGACY_ID_SUFFIX_SLUG_RE.test(cleanSlug)) ||
          isDramaMarkedUnavailable({
            slug: cleanSlug,
            dramaId: input.bookId,
            provider: String(input.provider),
          }) ||
          epCount < 1 ||
          !effectiveRawCover
        ) {
          buildStats.invalidUrlsFiltered += 1;
          return;
        }
        const provSlug = getProviderRouteSlug(input.provider as ProviderName);
        if (!isValidSitemapSlug(provSlug) || provSlug === 'lk21' || provSlug === 'lookseries') {
          buildStats.invalidUrlsFiltered += 1;
          return;
        }

        const encodedSlug = encodeURIComponent(cleanSlug);
        const detailLoc = sanitizeSitemapLoc(
          `${siteOrigin}/${provSlug}/detail/${encodedSlug}`,
          siteOrigin
        );
        if (!detailLoc) {
          buildStats.invalidUrlsFiltered += 1;
          return;
        }
        if (seenDetailUrls.has(detailLoc)) {
          buildStats.duplicatesRemoved += 1;
          return;
        }
        seenDetailUrls.add(detailLoc);

        const ep1UpdatedAt = cachedDetailEnrichment.episodesByDrama
          .get(`${input.provider}:${input.bookId}`)
          ?.get(1)?.updatedAt;
        const parsedUpdatedMs = pickNewestSitemapTimestampMs(
          ep1UpdatedAt,
          enrichedDramaMeta?.updatedAt,
          input.updatedAt
        );
        const lastmod = formatSitemapWibIso(parsedUpdatedMs, STATIC_BASELINE_WIB_ISO);
        const legacyDateLastmod = formatSitemapLastmod(parsedUpdatedMs, STATIC_ROUTES_REVISION_DATE);
        const googleImageLoc = resolveGooglebotImageLoc(effectiveRawCover);
        const rawInputDesc = cleanSynopsis(cleanText(input.description));
        const rawEnrichedDesc = cleanSynopsis(cleanText(enrichedDramaMeta?.description));
        const fullDesc = isRealVideoDescription(rawInputDesc, cleanTitle)
          ? rawInputDesc
          : isRealVideoDescription(rawEnrichedDesc, cleanTitle)
          ? rawEnrichedDesc
          : '';
        const safeImageTitle = cleanSynopsis(cleanTitle) || cleanTitle;
        const isSafeImage = Boolean(googleImageLoc && googleImageLoc.length > 4);
        if (!isSafeImage) {
          buildStats.invalidImagesOmitted += 1;
        } else if (!fullDesc) {
          buildStats.fallbackCaptionsUsed += 1;
        }
        const captionDesc = isSafeImage
          ? cleanImageCaption(fullDesc, cleanTitle, String(input.provider), false)
          : '';
        const priority = '0.6';

        detailEntries.push({
          loc: detailLoc,
          changefreq: 'weekly',
          priority,
          lastmod,
          image: isSafeImage && googleImageLoc
            ? {
                loc: googleImageLoc,
                title: safeImageTitle,
                caption: captionDesc,
              }
            : undefined,
        });

        if (!seenLegacy.has(detailLoc)) {
          seenLegacy.add(detailLoc);
          legacyDetailEntries.push({
            loc: detailLoc,
            changefreq: 'weekly',
            priority,
            lastmod: legacyDateLastmod,
          });
        }
      };

      let validDramaIndex = 0;
      for (const item of cachedSitemap.dramas) {
        addDramaDetail({
          title: item.title,
          slug: item.slug,
          bookId: item.bookId,
          provider: item.provider,
          cover: item.cover,
          description: item.description,
          chapterCount: item.chapterCount ?? 0,
          updatedAt: item.updatedAt,
          priorityIndex: validDramaIndex,
        });
        validDramaIndex++;
        if (validDramaIndex % 500 === 0) {
          await yieldToEventLoop();
        }
      }

      const addMovieDetail = (input: {
        slug: string;
        title: string;
        cover: string;
        description?: string;
        updatedAt?: number | string;
        priorityIndex: number;
      }) => {
        const cleanTitle = cleanSynopsis(cleanText(input.title)) || cleanText(input.title);
        const cleanSlug = cleanText(input.slug).toLowerCase();
        if (
          !cleanTitle ||
          cleanTitle.length < 2 ||
          !isValidSitemapSlug(cleanSlug) ||
          isMovieMarkedUnavailable(cleanSlug) ||
          !cleanText(input.cover)
        ) {
          buildStats.invalidUrlsFiltered += 1;
          return;
        }
        const encodedSlug = encodeURIComponent(cleanSlug);
        const detailLoc = sanitizeSitemapLoc(
          `${siteOrigin}/movie/detail/${encodedSlug}`,
          siteOrigin
        );
        if (!detailLoc) {
          buildStats.invalidUrlsFiltered += 1;
          return;
        }
        if (seenDetailUrls.has(detailLoc)) {
          buildStats.duplicatesRemoved += 1;
          return;
        }
        seenDetailUrls.add(detailLoc);

        const parsedUpdatedMs = parseSitemapTimestampMs(input.updatedAt);
        const lastmod = formatSitemapWibIso(parsedUpdatedMs, STATIC_BASELINE_WIB_ISO);
        const legacyDateLastmod = formatSitemapLastmod(parsedUpdatedMs, STATIC_ROUTES_REVISION_DATE);
        const googleImageLoc = resolveGooglebotImageLoc(input.cover);
        const rawDesc = cleanSynopsis(cleanText(input.description));
        const fullDesc = isRealVideoDescription(rawDesc, cleanTitle) ? rawDesc : '';
        const safeImageTitle = cleanSynopsis(cleanTitle) || cleanTitle;
        const isSafeImage = Boolean(googleImageLoc && googleImageLoc.length > 4);
        if (!isSafeImage) {
          buildStats.invalidImagesOmitted += 1;
        } else if (!fullDesc) {
          buildStats.fallbackCaptionsUsed += 1;
        }
        const captionDesc = isSafeImage
          ? cleanImageCaption(
              fullDesc,
              cleanTitle,
              /^ls-/i.test(cleanSlug) ? 'LookSeries' : 'LK21',
              true
            )
          : '';
        const priority = '0.6';

        detailEntries.push({
          loc: detailLoc,
          changefreq: 'weekly',
          priority,
          lastmod,
          image: isSafeImage && googleImageLoc
            ? {
                loc: googleImageLoc,
                title: safeImageTitle,
                caption: captionDesc,
              }
            : undefined,
        });

        if (!seenLegacy.has(detailLoc)) {
          seenLegacy.add(detailLoc);
          legacyDetailEntries.push({
            loc: detailLoc,
            changefreq: 'weekly',
            priority,
            lastmod: legacyDateLastmod,
          });
        }
      };

      let validMovieIndex = 0;
      for (const m of cachedMovies) {
        addMovieDetail({
          slug: m.slug,
          title: m.title,
          cover: m.cover,
          description: m.description,
          updatedAt: m.updatedAt,
          priorityIndex: validMovieIndex,
        });
        validMovieIndex++;
        if (validMovieIndex % 500 === 0) {
          await yieldToEventLoop();
        }
      }

      // Cold-boot upstream fallbacks ONLY when DB/cache are empty (bounded timeout, never leaks token)
      const coldTasks: Promise<void>[] = [];
      if (cachedMovies.length === 0) {
        coldTasks.push(
          (async () => {
            try {
              const [lkHome, lsFeed] = await withSitemapTimeout(
                Promise.all([
                  getLk21Home(getMolaToken, origin).catch(() => null),
                  getLookSeriesFeed(getMolaToken, 'foryou', 1).catch(() => null),
                ]),
                SITEMAP_UPSTREAM_TIMEOUT_MS,
                [null, null]
              );
              const flatMovies = [
                ...(lkHome?.rows || []).flatMap((r) => r.items || []),
                ...(lsFeed?.items || []),
              ];
              for (const m of flatMovies) {
                addMovieDetail({
                  slug: m.slug,
                  title: m.title,
                  cover: m.cover || m.coverHz || m.coverVt,
                  description: m.description,
                  updatedAt: undefined,
                  priorityIndex: validMovieIndex++,
                });
              }
            } catch {
              // Ignore cold movie sitemap fallback errors
            }
          })()
        );
      }

      if (cachedSitemap.dramas.length === 0) {
        coldTasks.push(
          (async () => {
            try {
              const token = getMolaToken();
              if (!token) return;
              const settled = await withSitemapTimeout<
                PromiseSettledResult<globalThis.Response>[]
              >(
                Promise.allSettled([
                  fetch(
                    `${dramaboxV2Base}/ranking?page=1&lang=en&token=${token}`,
                    { signal: AbortSignal.timeout(SITEMAP_UPSTREAM_TIMEOUT_MS) }
                  ),
                  fetch(
                    `${dramaboxV2Base}/terbaru?page=1&lang=en&token=${token}`,
                    { signal: AbortSignal.timeout(SITEMAP_UPSTREAM_TIMEOUT_MS) }
                  ),
                  fetch(
                    `${netshortBase}/trending?page=1&lang=en_US&token=${token}`,
                    { signal: AbortSignal.timeout(SITEMAP_UPSTREAM_TIMEOUT_MS) }
                  ),
                  fetch(
                    `${netshortBase}/all?page=1&lang=en_US&token=${token}`,
                    { signal: AbortSignal.timeout(SITEMAP_UPSTREAM_TIMEOUT_MS) }
                  ),
                  fetch(
                    `${anyreelBase}/foryou?page=1&lang=en&token=${token}`,
                    { signal: AbortSignal.timeout(SITEMAP_UPSTREAM_TIMEOUT_MS) }
                  ),
                  fetch(
                    `${meloloV2Base}/rank?page=1&page_size=18&token=${token}`,
                    { signal: AbortSignal.timeout(SITEMAP_UPSTREAM_TIMEOUT_MS) }
                  ),
                ]),
                SITEMAP_UPSTREAM_TIMEOUT_MS + 300,
                []
              );
              const providers: ProviderName[] = [
                'DramaBoxV2',
                'DramaBoxV2',
                'NetShort',
                'NetShort',
                'AnyReel',
                'MeloLoV2',
              ];
              const processResult = async (
                r: PromiseSettledResult<globalThis.Response>,
                provider: ProviderName
              ) => {
                if (r.status !== 'fulfilled' || !r.value.ok) return;
                const json = (await r.value.json()) as Record<string, unknown>;
                const list = Array.isArray(json.books)
                  ? (json.books as Record<string, unknown>[])
                  : Array.isArray(json.data) &&
                    Array.isArray((json.data[0] as Record<string, unknown>)?.books)
                  ? ((json.data[0] as Record<string, unknown>).books as Record<
                      string,
                      unknown
                    >[])
                  : Array.isArray(json.data)
                  ? (json.data as Record<string, unknown>[])
                  : [];
                for (const item of list) {
                  addDramaDetail({
                    title: cleanText(item.bookName ?? item.title ?? item.book_name ?? item.name),
                    bookId: cleanText(
                      item.bookId ?? item.book_id ?? item.playlet_id ?? item.drama_id ?? item.id
                    ),
                    provider,
                    cover: cleanText(
                      item.cover ??
                        item.coverUrl ??
                        item.bookCover ??
                        item.book_cover ??
                        item.coverWap ??
                        item.vertical_poster_url ??
                        item.poster
                    ),
                    description: cleanText(
                      item.introduction ??
                        item.description ??
                        item.synopsis ??
                        item.intro ??
                        item.summary ??
                        item.brief ??
                        item.desc ??
                        item.abstract ??
                        item.shortPlayIntroduce ??
                        item.introduce
                    ),
                    chapterCount:
                      Number(
                        item.chapterCount ??
                          item.totalEpisodes ??
                          item.episodeCount ??
                          item.episode_count ??
                          1
                      ) || 1,
                    updatedAt: (item.updateTime ??
                      item.updatedAt ??
                      item.publishTime ??
                      item.publishedAt ??
                      item.shelfTime ??
                      item.createTime ??
                      item.createdAt) as number | string | undefined,
                    priorityIndex: validDramaIndex++,
                  });
                }
              };
              await Promise.all(
                settled.map((resItem, idx) =>
                  processResult(resItem, providers[idx] || 'DramaBoxV2')
                )
              );
            } catch {
              // Fallback safely to static entries
            }
          })()
        );
      }

      if (coldTasks.length > 0) {
        await Promise.all(coldTasks);
      }

      const snapshotToPreserve =
        cached?.detailEntries.length
          ? cached
          : lastHealthySitemapCache.get(siteOrigin);
      if (
        isDegraded &&
        snapshotToPreserve &&
        snapshotToPreserve.detailEntries.length > detailEntries.length
      ) {
        const sameSchema =
          snapshotToPreserve.schemaVersion === SITEMAP_CACHE_SCHEMA_VERSION;
        const { batchSize, totalParts } = computeDramaSitemapPagination(
          snapshotToPreserve.detailEntries.length
        );
        const preserved: SitemapCacheRecord = {
          ...snapshotToPreserve,
          schemaVersion: SITEMAP_CACHE_SCHEMA_VERSION,
          batchSize,
          totalDramaParts: totalParts,
          degraded: false,
          indexXml:
            sameSchema && snapshotToPreserve.batchSize === batchSize
              ? snapshotToPreserve.indexXml
              : undefined,
          dramaPartXmls:
            sameSchema && snapshotToPreserve.batchSize === batchSize
              ? snapshotToPreserve.dramaPartXmls
              : new Map(),
          expiresAt: Date.now() + SITEMAP_COLD_CACHE_TTL_MS,
          staleUntil: Date.now() + SITEMAP_STALE_TTL_MS,
        };
        if (!preserved.indexXml) {
          preserved.indexXml = buildCompactIndexXmlString(preserved, siteOrigin, escapeXml);
        }
        sitemapCache.set(siteOrigin, preserved);
        lastHealthySitemapCache.set(siteOrigin, preserved);
        return preserved;
      }

      const latestContentDate = resolveLatestContentDateFromEntries(
        detailEntries,
        STATIC_ROUTES_REVISION_DATE
      );
      const staticEntries = buildCoreStaticSitemapEntries(
        siteOrigin,
        cachedSitemap.tags,
        deps,
        latestContentDate
      );
      const legacyEntries: SitemapUrlEntry[] = [
        ...staticEntries.map((s) => ({
          loc: s.loc,
          changefreq: s.changefreq,
          priority: s.priority,
          lastmod: s.lastmod,
        })),
        ...legacyDetailEntries,
      ];

      const { batchSize, totalParts } = computeDramaSitemapPagination(detailEntries.length);
      const builtAt = Date.now();
      const ttl =
        !isDegraded && detailEntries.length > 0
          ? SITEMAP_CACHE_TTL_MS
          : SITEMAP_COLD_CACHE_TTL_MS;

      const record: SitemapCacheRecord = {
        expiresAt: builtAt + ttl,
        staleUntil: builtAt + SITEMAP_STALE_TTL_MS,
        version: buildVersion,
        schemaVersion: SITEMAP_CACHE_SCHEMA_VERSION,
        batchSize,
        builtAtIso: todayIso,
        degraded: isDegraded,
        staticEntries,
        detailEntries,
        totalDramaParts: totalParts,
        legacyEntries,
        stats: buildStats,
        dramaPartXmls: new Map(),
        legacyPartXmls: new Map(),
      };
      record.enEntries = buildEnglishSitemapUrlEntries(record, siteOrigin);
      record.enXml = buildStaticUrlsetXmlString(record.enEntries, escapeXml);
      record.esEntries = buildSpanishSitemapUrlEntries(record, siteOrigin);
      record.esXml = buildStaticUrlsetXmlString(record.esEntries, escapeXml);
      record.ptEntries = buildPortugueseSitemapUrlEntries(record, siteOrigin);
      record.ptXml = buildStaticUrlsetXmlString(record.ptEntries, escapeXml);
      record.thEntries = buildThaiSitemapUrlEntries(record, siteOrigin);
      record.thXml = buildStaticUrlsetXmlString(record.thEntries, escapeXml);
      record.arEntries = buildArabicSitemapUrlEntries(record, siteOrigin);
      record.arXml = buildStaticUrlsetXmlString(record.arEntries, escapeXml);
      record.tlEntries = buildTagalogSitemapUrlEntries(record, siteOrigin);
      record.tlXml = buildStaticUrlsetXmlString(record.tlEntries, escapeXml);
      record.indexXml = buildCompactIndexXmlString(record, siteOrigin, escapeXml);
      record.staticXml = buildStaticUrlsetXmlString(staticEntries, escapeXml);
      // Pre-render every drama part now (this build already runs in the
      // background) so the first request for /sitemaps/dramas-N.xml is
      // served from memory instead of paying a ~3s lazy build per part.
      for (let p = 1; p <= SITEMAP_MAX_DRAMA_FILES; p++) {
        const { start, end } = getDramaSitemapSliceBounds(
          detailEntries.length,
          p,
          SITEMAP_MAX_DRAMA_FILES
        );
        const slice = detailEntries.slice(start, end);
        if (slice.length > 0) {
          record.dramaPartXmls.set(
            p,
            await buildDetailRichUrlsetXmlStringChunked(slice, escapeXml)
          );
        }
      }
      sitemapCache.set(siteOrigin, record);
      if (!isDegraded && detailEntries.length > 0) {
        lastHealthySitemapCache.set(siteOrigin, record);
        // Persist the healthy record so a fresh process (PM2 restart) can
        // serve sitemaps instantly from disk instead of rebuilding.
        // Deferred past the build promise resolution: JSON.stringify of
        // a ~24MB record blocks the event loop ~0.5s, which would stall
        // waiting requests and even the refresh timer. A crash in that
        // tick only loses one snapshot generation.
        setImmediate(() => {
          try {
            saveSitemapRecordToDisk(record);
          } catch {
            // Disk snapshot is best-effort; the in-memory record is live.
          }
        });
      }

      return record;
    })().finally(() => {
      sitemapBuildInFlight.delete(siteOrigin);
      sitemapBuildVersion.delete(siteOrigin);
    });

    sitemapBuildVersion.set(siteOrigin, getSitemapCatalogVersion());
    sitemapBuildInFlight.set(siteOrigin, buildPromise);

    return withSitemapTimeout(
      buildPromise,
      waitTimeoutMs,
      makeFallbackRecord()
    );
  };

  const sendXmlSuccess = (
    res: Response,
    xml: string,
    cacheControl: string,
    batchSize = SITEMAP_DRAMAS_MAX_URLS_PER_FILE
  ) => {
    const hash = crypto
      .createHash('sha1')
      .update(xml)
      .digest('hex')
      .slice(0, 16);
    res
      .status(200)
      .setHeader('Content-Type', 'application/xml; charset=utf-8')
      .setHeader('X-Content-Type-Options', 'nosniff')
      .setHeader('Cache-Control', cacheControl)
      .setHeader(
        'ETag',
        `"sm-v${SITEMAP_CACHE_SCHEMA_VERSION}-${batchSize}-${hash}"`
      )
      .setHeader('Vary', 'Accept-Encoding')
      .send(xml);
  };

  const sendXml404 = (res: Response, message: string) => {
    res
      .status(404)
      .setHeader('Content-Type', 'application/xml; charset=utf-8')
      .setHeader('X-Content-Type-Options', 'nosniff')
      .setHeader('X-Robots-Tag', 'noindex, nofollow')
      .setHeader('Cache-Control', 'no-store')
      .send(`<?xml version="1.0" encoding="UTF-8"?>\n<error>${escapeXml(message)}</error>`);
  };

  const sendXml503 = (res: Response, message: string) => {
    res
      .status(503)
      .setHeader('Content-Type', 'application/xml; charset=utf-8')
      .setHeader('X-Content-Type-Options', 'nosniff')
      .setHeader('X-Robots-Tag', 'noindex, nofollow')
      .setHeader('Retry-After', '30')
      .setHeader('Cache-Control', 'no-store')
      .send(`<?xml version="1.0" encoding="UTF-8"?>\n<error>${escapeXml(message)}</error>`);
  };

  const CACHE_CONTROL_PUBLIC =
    'public, max-age=60, s-maxage=60, must-revalidate';
  const CACHE_CONTROL_DEGRADED =
    'public, max-age=15, s-maxage=15, must-revalidate';
  const EMPTY_URLSET_XML =
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>';

  const handleSitemapIndexXml = async (req: Request, res: Response) => {
    const siteOrigin = DEFAULT_SITE_ORIGIN;
    try {
      const origin = resolveOrigin(req);
      const record = await getCacheRecord(origin);
      const healthy =
        record.detailEntries.length > 0
          ? record
          : lastHealthySitemapCache.get(siteOrigin) ||
            sitemapCache.get(siteOrigin) ||
            record;
      const xml =
        healthy.indexXml || buildCompactIndexXmlString(healthy, siteOrigin, escapeXml);
      healthy.indexXml = xml;
      sendXmlSuccess(
        res,
        xml,
        healthy.degraded ? CACHE_CONTROL_DEGRADED : CACHE_CONTROL_PUBLIC,
        healthy.batchSize
      );
    } catch {
      const stale =
        lastHealthySitemapCache.get(siteOrigin) || sitemapCache.get(siteOrigin);
      if (stale) {
        const xml =
          stale.indexXml || buildCompactIndexXmlString(stale, siteOrigin, escapeXml);
        sendXmlSuccess(res, xml, CACHE_CONTROL_PUBLIC, stale.batchSize);
        return;
      }
      const fallbackStatic = buildCoreStaticSitemapEntries(siteOrigin, [], deps);
      const fallbackXml = buildCompactIndexXmlString(
        {
          staticEntries: fallbackStatic,
          detailEntries: [],
          totalDramaParts: SITEMAP_MAX_DRAMA_FILES,
          batchSize: SITEMAP_DRAMAS_MAX_URLS_PER_FILE,
          builtAtIso: formatSitemapLastmod(Date.now(), STATIC_ROUTES_REVISION_DATE),
        },
        siteOrigin,
        escapeXml
      );
      sendXmlSuccess(res, fallbackXml, CACHE_CONTROL_DEGRADED);
    }
  };

  const handleStaticSitemapXml = async (req: Request, res: Response) => {
    const siteOrigin = DEFAULT_SITE_ORIGIN;
    try {
      const origin = resolveOrigin(req);
      const record = await getCacheRecord(origin);
      const xml =
        record.staticXml ||
        buildStaticUrlsetXmlString(record.staticEntries, escapeXml);
      record.staticXml = xml;
      sendXmlSuccess(res, xml, CACHE_CONTROL_PUBLIC, record.batchSize);
    } catch {
      const fallbackStatic = buildCoreStaticSitemapEntries(siteOrigin, [], deps);
      sendXmlSuccess(
        res,
        buildStaticUrlsetXmlString(fallbackStatic, escapeXml),
        CACHE_CONTROL_PUBLIC
      );
    }
  };

  const handleEnglishSitemapXml = async (req: Request, res: Response) => {
    const siteOrigin = DEFAULT_SITE_ORIGIN;
    try {
      const origin = resolveOrigin(req);
      const record = await getCacheRecord(origin);
      const xml =
        record.enXml ||
        buildStaticUrlsetXmlString(
          buildEnglishSitemapUrlEntries(record, siteOrigin),
          escapeXml
        );
      record.enXml = xml;
      sendXmlSuccess(res, xml, CACHE_CONTROL_PUBLIC, record.batchSize);
    } catch {
      const fallbackStatic = buildCoreStaticSitemapEntries(siteOrigin, [], deps);
      const fallbackEntries = fallbackStatic.filter((e) => {
        try {
          return new URL(e.loc).pathname.startsWith('/en/');
        } catch {
          return false;
        }
      });
      sendXmlSuccess(
        res,
        buildStaticUrlsetXmlString(fallbackEntries, escapeXml),
        CACHE_CONTROL_PUBLIC
      );
    }
  };

  const handleDramasSitemapXml = async (req: Request, res: Response) => {
    const siteOrigin = DEFAULT_SITE_ORIGIN;
    const pageRaw = req.params[0] ?? req.params.page ?? '';
    if (!/^[1-9]\d*$/.test(pageRaw)) {
      sendXml404(res, 'Invalid dramas sitemap page');
      return;
    }

    const page = Number(pageRaw);
    if (page < 1 || page > SITEMAP_MAX_DRAMA_FILES) {
      sendXml404(res, 'Dramas sitemap page not found');
      return;
    }

    try {
      const origin = resolveOrigin(req);
      const record = await getCacheRecord(origin);
      const effectiveRecord =
        record.detailEntries.length > 0
          ? record
          : lastHealthySitemapCache.get(siteOrigin) ||
            sitemapCache.get(siteOrigin) ||
            record;

      if (effectiveRecord.detailEntries.length === 0) {
        sendXmlSuccess(
          res,
          EMPTY_URLSET_XML,
          CACHE_CONTROL_DEGRADED,
          effectiveRecord.batchSize
        );
        return;
      }

      let xml = effectiveRecord.dramaPartXmls.get(page);
      if (!xml) {
        const { start, end } = getDramaSitemapSliceBounds(
          effectiveRecord.detailEntries.length,
          page,
          SITEMAP_MAX_DRAMA_FILES
        );
        const partEntries = effectiveRecord.detailEntries.slice(start, end);
        xml =
          partEntries.length > 0
            ? await buildDetailRichUrlsetXmlStringChunked(partEntries, escapeXml)
            : EMPTY_URLSET_XML;
        if (effectiveRecord.dramaPartXmls.size >= SITEMAP_MAX_CACHED_PART_XMLS) {
          const oldestKey = effectiveRecord.dramaPartXmls.keys().next().value;
          if (oldestKey !== undefined) {
            effectiveRecord.dramaPartXmls.delete(oldestKey);
          }
        }
        effectiveRecord.dramaPartXmls.set(page, xml);
      }

      sendXmlSuccess(
        res,
        xml,
        effectiveRecord.degraded ? CACHE_CONTROL_DEGRADED : CACHE_CONTROL_PUBLIC,
        effectiveRecord.batchSize
      );
    } catch {
      const stale =
        lastHealthySitemapCache.get(siteOrigin) || sitemapCache.get(siteOrigin);
      if (stale && stale.detailEntries.length > 0) {
        const { start, end } = getDramaSitemapSliceBounds(
          stale.detailEntries.length,
          page,
          SITEMAP_MAX_DRAMA_FILES
        );
        const staleSlice = stale.detailEntries.slice(start, end);
        const staleXml =
          stale.dramaPartXmls.get(page) ||
          (staleSlice.length > 0
            ? buildDetailRichUrlsetXmlString(staleSlice, escapeXml)
            : EMPTY_URLSET_XML);
        sendXmlSuccess(res, staleXml, CACHE_CONTROL_PUBLIC, stale.batchSize);
        return;
      }
      sendXmlSuccess(res, EMPTY_URLSET_XML, CACHE_CONTROL_DEGRADED);
    }
  };

  // Legacy compatibility (/sitemap-part-N.xml and /sitemaps/pages-N.xml) - detail + static URLs only
  const handleLegacySitemapPartXml = async (req: Request, res: Response) => {
    const siteOrigin = DEFAULT_SITE_ORIGIN;
    const pageRaw = req.params[0] ?? req.params.page ?? '';
    if (!/^[1-9]\d*$/.test(pageRaw)) {
      sendXml404(res, 'Invalid sitemap page');
      return;
    }

    const page = Number(pageRaw);
    try {
      const origin = resolveOrigin(req);
      const record = await getCacheRecord(origin);
      const totalParts = Math.max(
        1,
        Math.ceil(record.legacyEntries.length / SITEMAP_LEGACY_MAX_URLS_PER_FILE)
      );

      if (page < 1 || page > totalParts) {
        sendXml404(res, 'Sitemap part not found');
        return;
      }

      let xml = record.legacyPartXmls.get(page);
      if (!xml) {
        const start = (page - 1) * SITEMAP_LEGACY_MAX_URLS_PER_FILE;
        const partEntries = record.legacyEntries.slice(
          start,
          start + SITEMAP_LEGACY_MAX_URLS_PER_FILE
        );
        xml = buildLegacySitemapPartXmlString(partEntries, escapeXml);
        record.legacyPartXmls.set(page, xml);
      }

      sendXmlSuccess(res, xml, CACHE_CONTROL_PUBLIC, record.batchSize);
    } catch {
      const stale = sitemapCache.get(siteOrigin);
      const fallbackEntries = stale
        ? filterSafeEntries(stale.legacyEntries)
        : buildCoreStaticSitemapEntries(siteOrigin, [], deps);
      const totalParts = Math.max(
        1,
        Math.ceil(fallbackEntries.length / SITEMAP_LEGACY_MAX_URLS_PER_FILE)
      );
      if (page < 1 || page > totalParts) {
        sendXml404(res, 'Sitemap part not found');
        return;
      }
      const start = (page - 1) * SITEMAP_LEGACY_MAX_URLS_PER_FILE;
      const fallbackXml = buildLegacySitemapPartXmlString(
        fallbackEntries.slice(start, start + SITEMAP_LEGACY_MAX_URLS_PER_FILE),
        escapeXml
      );
      sendXmlSuccess(res, fallbackXml, CACHE_CONTROL_PUBLIC);
    }
  };

  app.get(
    ['/index.xml', '/sitemap.xml', '/sitemap_index.xml'],
    handleSitemapIndexXml
  );
  app.get([SITEMAP_STATIC_PATH, `${SITEMAP_STATIC_PATH}/`], handleStaticSitemapXml);

  // Phase 2 i18n: Spanish sitemap, mirroring the English one. Deliberately
  // NOT added to the sitemap index (same 5-child design limit as en.xml);
  // it is declared in robots.txt and submitted separately in Search Console.
  // Portuguese, Thai, Arabic and Tagalog sitemaps below follow the same pattern.
  const handleSpanishSitemapXml = async (req: Request, res: Response) => {
    const siteOrigin = DEFAULT_SITE_ORIGIN;
    try {
      const origin = resolveOrigin(req);
      const record = await getCacheRecord(origin);
      const xml =
        record.esXml ||
        buildStaticUrlsetXmlString(
          buildSpanishSitemapUrlEntries(record, siteOrigin),
          escapeXml
        );
      record.esXml = xml;
      sendXmlSuccess(res, xml, CACHE_CONTROL_PUBLIC, record.batchSize);
    } catch {
      const fallbackStatic = buildCoreStaticSitemapEntries(siteOrigin, [], deps);
      const fallbackEntries = fallbackStatic.filter((e) => {
        try {
          const p = new URL(e.loc).pathname;
          return p === '/es' || p.startsWith('/es/');
        } catch {
          return false;
        }
      });
      sendXmlSuccess(
        res,
        buildStaticUrlsetXmlString(fallbackEntries, escapeXml),
        CACHE_CONTROL_PUBLIC
      );
    }
  };

  const handlePortugueseSitemapXml = async (req: Request, res: Response) => {
    const siteOrigin = DEFAULT_SITE_ORIGIN;
    try {
      const origin = resolveOrigin(req);
      const record = await getCacheRecord(origin);
      const xml =
        record.ptXml ||
        buildStaticUrlsetXmlString(
          buildPortugueseSitemapUrlEntries(record, siteOrigin),
          escapeXml
        );
      record.ptXml = xml;
      sendXmlSuccess(res, xml, CACHE_CONTROL_PUBLIC, record.batchSize);
    } catch {
      const fallbackStatic = buildCoreStaticSitemapEntries(siteOrigin, [], deps);
      const fallbackEntries = fallbackStatic.filter((e) => {
        try {
          const p = new URL(e.loc).pathname;
          return p === '/pt' || p.startsWith('/pt/');
        } catch {
          return false;
        }
      });
      sendXmlSuccess(
        res,
        buildStaticUrlsetXmlString(fallbackEntries, escapeXml),
        CACHE_CONTROL_PUBLIC
      );
    }
  };

  const handleThaiSitemapXml = async (req: Request, res: Response) => {
    const siteOrigin = DEFAULT_SITE_ORIGIN;
    try {
      const origin = resolveOrigin(req);
      const record = await getCacheRecord(origin);
      const xml =
        record.thXml ||
        buildStaticUrlsetXmlString(
          buildThaiSitemapUrlEntries(record, siteOrigin),
          escapeXml
        );
      record.thXml = xml;
      sendXmlSuccess(res, xml, CACHE_CONTROL_PUBLIC, record.batchSize);
    } catch {
      const fallbackStatic = buildCoreStaticSitemapEntries(siteOrigin, [], deps);
      const fallbackEntries = fallbackStatic.filter((e) => {
        try {
          const p = new URL(e.loc).pathname;
          return p === '/th' || p.startsWith('/th/');
        } catch {
          return false;
        }
      });
      sendXmlSuccess(
        res,
        buildStaticUrlsetXmlString(fallbackEntries, escapeXml),
        CACHE_CONTROL_PUBLIC
      );
    }
  };

  const handleTagalogSitemapXml = async (req: Request, res: Response) => {
    const siteOrigin = DEFAULT_SITE_ORIGIN;
    try {
      const origin = resolveOrigin(req);
      const record = await getCacheRecord(origin);
      const xml =
        record.tlXml ||
        buildStaticUrlsetXmlString(
          buildTagalogSitemapUrlEntries(record, siteOrigin),
          escapeXml
        );
      record.tlXml = xml;
      sendXmlSuccess(res, xml, CACHE_CONTROL_PUBLIC, record.batchSize);
    } catch {
      const fallbackStatic = buildCoreStaticSitemapEntries(siteOrigin, [], deps);
      const fallbackEntries = fallbackStatic.filter((e) => {
        try {
          const p = new URL(e.loc).pathname;
          return p === '/tl' || p.startsWith('/tl/');
        } catch {
          return false;
        }
      });
      sendXmlSuccess(
        res,
        buildStaticUrlsetXmlString(fallbackEntries, escapeXml),
        CACHE_CONTROL_PUBLIC
      );
    }
  };

  const handleArabicSitemapXml = async (req: Request, res: Response) => {
    const siteOrigin = DEFAULT_SITE_ORIGIN;
    try {
      const origin = resolveOrigin(req);
      const record = await getCacheRecord(origin);
      const xml =
        record.arXml ||
        buildStaticUrlsetXmlString(
          buildArabicSitemapUrlEntries(record, siteOrigin),
          escapeXml
        );
      record.arXml = xml;
      sendXmlSuccess(res, xml, CACHE_CONTROL_PUBLIC, record.batchSize);
    } catch {
      const fallbackStatic = buildCoreStaticSitemapEntries(siteOrigin, [], deps);
      const fallbackEntries = fallbackStatic.filter((e) => {
        try {
          const p = new URL(e.loc).pathname;
          return p === '/ar' || p.startsWith('/ar/');
        } catch {
          return false;
        }
      });
      sendXmlSuccess(
        res,
        buildStaticUrlsetXmlString(fallbackEntries, escapeXml),
        CACHE_CONTROL_PUBLIC
      );
    }
  };

  app.get([SITEMAP_EN_PATH, `${SITEMAP_EN_PATH}/`], handleEnglishSitemapXml);
  app.get([SITEMAP_ES_PATH, `${SITEMAP_ES_PATH}/`], handleSpanishSitemapXml);
  app.get([SITEMAP_PT_PATH, `${SITEMAP_PT_PATH}/`], handlePortugueseSitemapXml);
  app.get([SITEMAP_TH_PATH, `${SITEMAP_TH_PATH}/`], handleThaiSitemapXml);
  app.get([SITEMAP_AR_PATH, `${SITEMAP_AR_PATH}/`], handleArabicSitemapXml);
  app.get([SITEMAP_TL_PATH, `${SITEMAP_TL_PATH}/`], handleTagalogSitemapXml);
  for (let idx = 0; idx < SITEMAP_DRAMAS_PATHS.length; idx++) {
    const fixedPage = String(idx + 1);
    const fixedPath = SITEMAP_DRAMAS_PATHS[idx];
    app.get([fixedPath, `${fixedPath}/`], (req: Request, res: Response) => {
      req.params.page = fixedPage;
      return handleDramasSitemapXml(req, res);
    });
  }
  app.get(
    /^\/sitemaps\/dramas-([a-zA-Z0-9_-]+)\.xml\/?$/,
    handleDramasSitemapXml
  );
  // Legacy /sitemaps/v2/* routes cleanly return 404 XML + noindex so GSC drops fragmented episode sitemaps
  app.use(['/sitemaps/v2', '/sitemaps/v2.xml'], (_req: Request, res: Response) => {
    sendXml404(res, 'Deprecated sitemap endpoint removed');
  });
  // Legacy compatibility endpoints (detail + static URLs only, zero watch URLs)
  app.get(
    /^\/(?:sitemap-part-|sitemaps\/pages-)([a-zA-Z0-9_-]+)\.xml\/?$/,
    handleLegacySitemapPartXml
  );

  app.locals.warmSitemapCache = () =>
    getCacheRecord(DEFAULT_SITE_ORIGIN).catch(() => null);
}
