import { config as loadDotenv } from 'dotenv';
import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // Ignore on runtimes that disallow changing DNS result order
}

const IS_TEST_RUNTIME =
  process.env.KD_SKIP_DOTENV === '1' ||
  process.env.NODE_ENV === 'test' ||
  Boolean(process.env.NODE_TEST_CONTEXT) ||
  process.argv.some((arg) => arg.includes('.test.'));

if (!IS_TEST_RUNTIME) {
  loadDotenv();
  try {
    const serverDir = path.dirname(fileURLToPath(import.meta.url));
    const projectEnvPath = path.resolve(serverDir, '.env');
    if (fs.existsSync(projectEnvPath)) {
      loadDotenv({ path: projectEnvPath, override: false });
    }
  } catch {
    // Ignore fallback .env load errors
  }
}
import { Readable } from 'node:stream';
import { spawn } from 'node:child_process';
import express, { type Request, type Response } from 'express';
import type { ViteDevServer } from 'vite';
import {
  buildPublicSsrPageCacheKey,
  createBrotliAndGzipMiddlewares,
  createStaticAssetMiddlewares,
  getCachedPublicSsrPage,
  isCacheablePublicSsrRequest,
  readCachedHtmlTemplate,
  setCachedPublicSsrPage,
} from './server/perfCache.ts';
import {
  ACTIVE_VISITOR_TTL_SECONDS,
  DatabaseUnavailableError,
  authenticateEmailAccountInDb,
  bindReferralForUserInDb,
  buildGmailAccountKey,
  buildReferralCodeForUser,
  createCommentInDb,
  deleteWatchHistoryInDb,
  ensureDatabaseReady,
  filterCatalogFromDb,
  getDramaStatsFromDb,
  getJakartaDateKey,
  getAdUnlockStatusForActor,
  getEpisodeAdBlockStartServer,
  getMostWatchedVideosFromDb,
  getPayoutRuntimeConfig,
  getSitemapCatalogVersion,
  getSiteVisitorStatsFromDb,
  getTopDailyStatsFromDb,
  getTrendingStatsMapFromDb,
  getUniqueGmailLoginCountFromDb,
  getUserFromDb,
  getUserReferralSummaryFromDb,
  hasBlockingAntiCheatRiskFlag,
  isDatabaseEnabled,
  isDramaMarkedDeleted,
  isDramaMarkedUnavailable,
  isMovieMarkedUnavailable,
  listAdminGramClaimsFromDb,
  listCatalogForSitemapFromDb,
  listCommentsFromDb,
  listFavoritesFromDb,
  listLikesFromDb,
  listLivePayoutFeedFromDb,
  listMoviesForSitemapFromDb,
  listMoviesPaginatedFromDb,
  listTelegramDigestLogsFromDb,
  listUserCommentsFromDb,
  listUserGramClaimsFromDb,
  listWatchHistoryFromDb,
  MANDATORY_AD_URLS,
  pingDb,
  recordAdBlockUnlock,
  recordGmailLoginInDb,
  recordUserSecuritySignalInDb,
  recordVideoViewInDb,
  recordVisitorHeartbeatInDb,
  recordWatchHeartbeatInDb,
  registerEmailAccountInDb,
  removeActiveVisitorSessionInDb,
  resolveDramaBySlugFromDb,
  sanitizeDbErrorMessage,
  startWatchSessionInDb,
  syncUserWithStatusInDb,
  toggleFavoriteInDb,
  toggleLikeInDb,
  updateAdminGramClaimStatusInDb,
  updateCatalogEpisodeCountIfHigherInDb,
  updateFavoriteFolderInDb,
  updateUserProfileInDb,
  upsertWatchHistoryInDb,
} from './server/db.ts';
import {
  API_DETAIL_CACHE_TTL_MS,
  attachLiveBadgesToItems,
  type CachedDramaItem,
  type HomeCatalogPayload,
  clearHomeCatalogCache,
  fetchSpecializedCategoryFeed,
  findDramaBySlugInHomeCache,
  findDramaBySlugInApiCache,
  getCachedDramasForSitemap,
  getCachedHomeData,
  getCachedMolaApiResponse,
  getHomeCacheStatus,
  indexMolaPayloadToCatalog,
  isCacheableMolaDetailOrEpisodePath,
  isCacheableMolaListPath,
  markApiRevalidating,
  peekCachedHomeDataForSsr,
  searchUpstreamDramaBySlug,
  seedCatalogFromExistingCacheIfEmpty,
  setCachedMolaApiResponse,
  startHomeCacheWorker,
  triggerAsyncHomeRevalidate,
} from './server/homeCache.ts';
import {
  getGoogleIndexingStatus,
  notifyCatalogAdditionsToGoogle,
  notifyGoogleIndexingUrls,
} from './server/googleIndexing.ts';
import {
  clearSitemapServiceCache,
  registerSitemapRoutes,
  resolveGooglebotImageLoc,
} from './server/sitemapService.ts';
import {
  buildBoundedPaginatedTitle,
  buildPopularDramas404Section,
  buildPrivateRouteSsrHtml,
  computeSingleHopCanonicalRedirect,
  hasSearchOrFilterQueryParams,
  injectGoogleSiteVerificationMeta,
  injectNoindexRobotsMeta,
  isPrivateNoindexRoute,
  type Popular404Link,
} from './server/tahap1Seo.ts';
import { getIndexNowStatus, notifyIndexNowUrls } from './server/indexNow.ts';
import {
  buildInternalSeoStatusReport,
  renderInternalSeoStatusHtml,
} from './server/seoStatus.ts';
import { runCatalogSeoAudit, SeoAuditDatabaseError } from './server/seoAudit.ts';
import {
  getLk21Detail,
  getLk21Episodes,
  getLk21Home,
  getLk21Stream,
  startLk21Prewarm,
  type Lk21DetailPayload,
  type Lk21EpisodePayloadItem,
} from './server/lk21Service.ts';
import { createLk21Router } from './server/lk21Router.ts';
import {
  extractLookSeriesBookId,
  getLookSeriesDetail,
  getLookSeriesEpisodes,
  getLookSeriesFeed,
  getLookSeriesStream,
  type LookSeriesDetailPayload,
} from './server/lookseriesService.ts';
import { createLookSeriesRouter } from './server/lookseriesRouter.ts';
import {
  buildProviderSeoLanding,
  CURATED_PROGRAMMATIC_PAGES,
  filterAndSortLandingItems,
  KEYWORD_SUBMENU_PAGES,
  KEYWORD_SUBMENU_SLUG_SET,
  type ProgrammaticLandingConfig,
  resolveProgrammaticLanding,
  type SortableLandingCandidate,
} from './src/utils/programmaticSeo.ts';
import {
  MOLA_PLATFORM_ORIGIN,
  PROVIDER_LOGO_PATHS,
  PROVIDER_SLUG_MAP,
  getProviderRouteSlug,
  isKnownProviderRouteSlug,
  parseProviderFromRouteSlug,
} from './src/constants/providerLogos.ts';
import {
  buildOgImageEndpointUrl,
  DEFAULT_SITE_ORIGIN,
  formatCanonicalDate,
  formatProviderDisplayName,
  generateMetadata,
  getDictionary,
  buildLanguageAlternateUrls,
  getHtmlDirTag,
  getHtmlLangTag,
  getLocalizedSubMenuLabel,
  getOgLocaleTag,
  normalizeLanguageCode,
  parseCookieHeaderLanguage,
  stripLanguageUrlPrefix,
  stripLeadingWatchPrefix,
} from './src/i18n/helpers.ts';
import {
  BRAND_LOGO_ICON_PATH,
  HOME_EDITORIAL_INTRO_ID,
  HOME_EDITORIAL_SPOTLIGHTS,
  buildDescriptivePosterAlt,
  buildDramaJsonLd,
  buildDramaMetaTags,
  buildUniqueEnglishDetailSummary,
  buildUniqueIndonesianDetailSummary,
  cleanSeoDescription,
  cleanSynopsis,
  detectDirtyText,
  findMatchingCatalogItem,
  hasStrictLegacyProviderIdSuffix,
  isPredominantlyEnglishDramaMetadata,
  resolveCanonicalDramaSlug,
  resolveDramaSeoDescriptionFields,
  resolveFactualSynopsisFallback,
  resolveVerifiedSubtitleLabel,
  serializeSafeJsonLd,
  stripLegacyIdSuffixFromSlug,
  type DramaMetaInput,
} from './src/utils/seo.ts';
import {
  isExpiredSignedPosterUrl,
  toBrowserPosterUrl,
  unwrapProxiedPosterUrl,
} from './src/utils/posterUrl.ts';
import {
  getAdminPayoutSecret,
  getAllowedGoogleClientIds,
  getAuthSessionSecret,
  getConfiguredSiteUrl,
  getCronSecret,
  getGoogleClientSecret,
  getGoogleSiteVerificationToken,
  getGoogleVerificationFile,
  getIndexNowKey,
  getMinClaimGramMicros,
  getMinGramWithdraw,
  getMolaApiToken,
  getPrimaryGoogleClientId,
  getStreamSigningSecret,
  getTelegramBotToken,
  getTelegramBotUsername,
  getTelegramChannelUrl,
  getTelegramChannelUsername,
  resolveServerPort,
} from './server/config.ts';
import {
  ALLOWED_GRAM_CLAIM_METHODS,
  claimDailyActiveWatchSpin,
  claimDailyDramaCheckinSpin,
  claimDailyReferralShareSpin,
  claimFreePass,
  claimReferralMilestoneSpin,
  createGramClaim,
  executeLuckySpin,
  getFreePassStatus,
  getTelegramLeaderboard,
  getTelegramWalletSummary,
  parseTelegramStartParam,
  REFERRAL_MILESTONE_TARGET,
  toPublicSpinSegments,
  upsertTelegramUserAccount,
  verifyTelegramChannelMembership,
  verifyTelegramWebAppInitData,
} from './server/tgMiniApp.ts';
import {
  notifyAdminTelegramCriticalError,
  notifyAdminTelegramGramClaim,
  notifyAdminTelegramNewUser,
  notifyAdminTelegramReferralQualified,
} from './server/telegramNotify.ts';
import { runTelegramDailyDigest } from './server/telegramDigest.ts';
import {
  ensureTelegramBotWebhook,
  getTelegramBotWebhookInfo,
  handleTelegramBotUpdate,
  startTelegramBotRuntime,
  verifyTelegramWebhookSecretHeader,
} from './server/telegramBot.ts';
import {
  buildFallbackInitialHomePayload,
  buildSsrHomeShellProps,
  injectHomePreloadsIntoHtml,
  renderSsrHomeShellMarkup,
} from './server/ssrHome.ts';
import type {
  LanguageCode,
  LanguagePreference,
  ProviderName,
} from './src/types/drama.ts';

const PORT = resolveServerPort();
const IS_PROD = process.env.NODE_ENV === 'production';
const MOLATV_API_BASE = 'https://api.molatv.id/api';
const DRAMABOX_V2_BASE_URL = `${MOLATV_API_BASE}/dramaboxv2`;
const NETSHORT_BASE_URL = `${MOLATV_API_BASE}/netshort`;
const ANYREEL_BASE_URL = `${MOLATV_API_BASE}/anyreel`;
const MELOLO_V2_BASE_URL = `${MOLATV_API_BASE}/melolo`;
const DEFAULT_OG_IMAGE_PATH = '/og-image.jpg';

function getMolaToken(): string {
  return getMolaApiToken();
}

type SsrProviderName = ProviderName;

interface SsrDrama {
  bookId: string;
  title: string;
  slug?: string;
  authoritativeSlug?: boolean;
  cover: string;
  description: string;
  chapterCount: number;
  tags: string[];
  playCount?: string;
  protagonist?: string;
  status?: string;
  year?: string | number;
  area?: string;
  director?: string;
  duration?: string;
  seoSummaryId?: string;
  seoDisambiguator?: string;
  hasSubIndo?: boolean;
  subtitle?: string | boolean | null;
  subtitles?: string[] | string | null;
  rating?: number;
  isVip: boolean;
  provider: SsrProviderName;
  updatedAt?: number | string;
}

function extractVerifiedSsrFields(cached: Record<string, unknown>): {
  status?: string;
  year?: string | number;
  area?: string;
  director?: string;
  duration?: string;
  seoSummaryId?: string;
  seoDisambiguator?: string;
  hasSubIndo?: boolean;
  subtitle?: string | boolean | null;
  subtitles?: string[] | string | null;
  rating?: number;
} {
  const yearVal = cached.year ?? cached.releaseYear ?? cached.release_year;
  const rawSummary = typeof cached.seoSummaryId === 'string' ? cached.seoSummaryId.trim() : '';
  const seoSummaryId =
    rawSummary && !detectDirtyText(rawSummary).dirty ? rawSummary : undefined;
  const rawRating = typeof cached.rating === 'number' ? cached.rating : undefined;
  const rawSubtitle = cached.subtitle;
  const subtitle =
    typeof rawSubtitle === 'boolean' || typeof rawSubtitle === 'string'
      ? rawSubtitle
      : undefined;
  const rawSubtitles = cached.subtitles;
  const subtitles = Array.isArray(rawSubtitles)
    ? rawSubtitles.map((s) => String(s)).filter(Boolean)
    : typeof rawSubtitles === 'string'
      ? rawSubtitles
      : undefined;
  return {
    status: cleanText(cached.status) || undefined,
    year:
      typeof yearVal === 'number' || typeof yearVal === 'string'
        ? yearVal
        : undefined,
    area: cleanText(cached.area ?? cached.country) || undefined,
    director: cleanText(cached.director) || undefined,
    duration: cleanText(cached.duration) || undefined,
    seoSummaryId,
    seoDisambiguator: cleanText(cached.seoDisambiguator) || undefined,
    hasSubIndo: typeof cached.hasSubIndo === 'boolean' ? cached.hasSubIndo : undefined,
    subtitle,
    subtitles,
    rating:
      rawRating !== undefined && Number.isFinite(rawRating) && rawRating > 0
        ? rawRating
        : undefined,
  };
}

interface SsrEpisode {
  chapterId: string;
  episodeNumber: number;
  title: string;
  isVipLocked: boolean;
}

const SSR_CACHE_FRESH_TTL_MS = 10 * 60 * 1000;
const SSR_CACHE_STALE_TTL_MS = 60 * 60 * 1000;

const ssrCache = new Map<
  string,
  {
    staleAt: number;
    expiresAt: number;
    drama: SsrDrama | null;
    episodes: SsrEpisode[];
  }
>();
const ssrDramaInFlight = new Map<
  string,
  Promise<{ drama: SsrDrama | null; episodes: SsrEpisode[] }>
>();

// In-memory fallback with local disk snapshot when PostgreSQL is unavailable (starts strictly from 0)
const ACTIVE_SESSION_TTL_MS = ACTIVE_VISITOR_TTL_SECONDS * 1000;
const VISITOR_VIEW_COOLDOWN_MS = 30 * 60 * 1000;
const MAX_MEMORY_VISITOR_SET_SIZE = 50_000;
const VISITOR_FALLBACK_CACHE_PATH = path.resolve(
  process.cwd(),
  '.cache',
  'visitor-stats.json'
);

const activeSessions = new Map<string, { visitorId: string; lastSeen: number }>();
let currentDayKey = getJakartaDateKey();
let todayUniqueVisitors = 0;
let cumulativeVisitors = 0;
let cumulativeViews = 0;
const countedTodayVisitors = new Set<string>();
const countedAllTimeVisitors = new Set<string>();
const countedSessionViews = new Set<string>();
const visitorLastViewAt = new Map<string, number>();
const GMAIL_FALLBACK_CACHE_PATH = path.resolve(
  process.cwd(),
  '.cache',
  'gmail-logins.json'
);
const memoryGmailAccountCounts = new Map<string, number>();
let memoryGmailTotalLogins = 0;

function loadFallbackGmailLoginsFromDisk(): void {
  try {
    if (!fs.existsSync(GMAIL_FALLBACK_CACHE_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(GMAIL_FALLBACK_CACHE_PATH, 'utf-8')) as {
      totalLogins?: number;
      accountCounts?: Record<string, number>;
    };
    let accountSum = 0;
    if (raw.accountCounts && typeof raw.accountCounts === 'object') {
      for (const [k, v] of Object.entries(raw.accountCounts)) {
        const cleanKey = String(k || '').trim();
        const safeVal = toSafeVisitorInt(v);
        if (cleanKey && safeVal > 0) {
          memoryGmailAccountCounts.set(cleanKey, safeVal);
          accountSum += safeVal;
        }
      }
    }
    memoryGmailTotalLogins = Math.max(toSafeVisitorInt(raw.totalLogins), accountSum);
  } catch {
    // Start cleanly if fallback cache file is absent or malformed
  }
}

function saveFallbackGmailLoginsToDisk(): void {
  try {
    const dir = path.dirname(GMAIL_FALLBACK_CACHE_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const accountCounts: Record<string, number> = {};
    for (const [k, v] of memoryGmailAccountCounts.entries()) {
      accountCounts[k] = v;
    }
    const tmpPath = `${GMAIL_FALLBACK_CACHE_PATH}.tmp`;
    fs.writeFileSync(
      tmpPath,
      JSON.stringify({
        totalLogins: memoryGmailTotalLogins,
        accountCounts,
        updatedAt: Date.now(),
      }),
      'utf-8'
    );
    fs.renameSync(tmpPath, GMAIL_FALLBACK_CACHE_PATH);
  } catch {
    // Non-fatal fallback persistence error
  }
}

loadFallbackGmailLoginsFromDisk();

function toSafeVisitorInt(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.floor(num);
}

function addBoundedSetItem(set: Set<string>, value: string): void {
  if (set.size >= MAX_MEMORY_VISITOR_SET_SIZE) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) set.delete(oldest);
  }
  set.add(value);
}

function loadFallbackVisitorStatsFromDisk(): void {
  try {
    if (!fs.existsSync(VISITOR_FALLBACK_CACHE_PATH)) return;
    const raw = JSON.parse(fs.readFileSync(VISITOR_FALLBACK_CACHE_PATH, 'utf-8')) as {
      dayKey?: string;
      todayUniqueVisitors?: number;
      cumulativeVisitors?: number;
      cumulativeViews?: number;
      todayIds?: string[];
      allTimeIds?: string[];
    };
    const wibToday = getJakartaDateKey();
    cumulativeVisitors = toSafeVisitorInt(raw.cumulativeVisitors);
    cumulativeViews = toSafeVisitorInt(raw.cumulativeViews);
    if (Array.isArray(raw.allTimeIds)) {
      for (const id of raw.allTimeIds.slice(-MAX_MEMORY_VISITOR_SET_SIZE)) {
        if (typeof id === 'string' && id) countedAllTimeVisitors.add(id);
      }
    }
    if (raw.dayKey === wibToday) {
      currentDayKey = wibToday;
      todayUniqueVisitors = toSafeVisitorInt(raw.todayUniqueVisitors);
      if (Array.isArray(raw.todayIds)) {
        for (const id of raw.todayIds.slice(-MAX_MEMORY_VISITOR_SET_SIZE)) {
          if (typeof id === 'string' && id) countedTodayVisitors.add(id);
        }
      }
    } else {
      currentDayKey = wibToday;
      todayUniqueVisitors = 0;
      countedTodayVisitors.clear();
    }
  } catch {
    // Start cleanly if fallback cache file is absent or malformed
  }
}

let visitorDiskSaveTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleFallbackVisitorStatsSave(): void {
  if (IS_TEST_RUNTIME || process.env.KD_DISABLE_DISK_CACHE === '1') return;
  if (visitorDiskSaveTimer) return;
  visitorDiskSaveTimer = setTimeout(() => {
    visitorDiskSaveTimer = null;
    try {
      const dir = path.dirname(VISITOR_FALLBACK_CACHE_PATH);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const payload = {
        dayKey: currentDayKey,
        todayUniqueVisitors,
        cumulativeVisitors,
        cumulativeViews,
        todayIds: Array.from(countedTodayVisitors).slice(-10_000),
        allTimeIds: Array.from(countedAllTimeVisitors).slice(-20_000),
        updatedAt: Date.now(),
      };
      const tmpPath = `${VISITOR_FALLBACK_CACHE_PATH}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf-8');
      fs.renameSync(tmpPath, VISITOR_FALLBACK_CACHE_PATH);
    } catch {
      // Non-fatal fallback persistence error
    }
  }, 1500);
  visitorDiskSaveTimer.unref?.();
}

if (!IS_TEST_RUNTIME && process.env.KD_DISABLE_DISK_CACHE !== '1') {
  loadFallbackVisitorStatsFromDisk();
}

const BOT_USER_AGENT_REGEX =
  /bot\b|crawler|spider|slurp|mediapartners|adsbot|bingpreview|googlebot|google-inspectiontool|storebot-google|chrome-lighthouse|screaming|bingbot|yandex|baiduspider|duckduckbot|sogou|exabot|facebookexternalhit|facebot|twitterbot|whatsapp|telegrambot|slackbot|discordbot|linkedinbot|applebot|pinterest|vkshare|semrush|ahrefs|mj12bot|dotbot|petalbot|bytespider|gptbot|oai-searchbot|chatgpt-user|claudebot|anthropic-ai|perplexitybot|ccbot|headlesschrome|phantomjs|puppeteer|playwright|selenium|webdriver|curl\/|wget\/|python-requests|python-urllib|httpx|aiohttp|axios\/|node-fetch|undici|go-http-client|java\/|okhttp|postman|insomnia|uptimerobot|pingdom|statuscake|datadog|newrelic|healthcheck|kube-probe/i;

function isBotOrAutomatedRequest(req: Request): boolean {
  const ua = (req.get('user-agent') || '').trim();
  if (!ua || ua.length < 12) return true;
  if (BOT_USER_AGENT_REGEX.test(ua)) return true;
  const purpose = (
    (req.headers['purpose'] as string | undefined) ||
    (req.headers['sec-purpose'] as string | undefined) ||
    (req.headers['x-purpose'] as string | undefined) ||
    ''
  ).toLowerCase();
  if (purpose.includes('prefetch') || purpose.includes('preview')) return true;
  return false;
}

function normalizeVisitorStatsResponse(input: {
  onlineNow: unknown;
  todayVisitors: unknown;
  totalVisitors: unknown;
  totalViews: unknown;
  dayKey?: string;
  botFiltered?: boolean;
}) {
  const onlineNow = toSafeVisitorInt(input.onlineNow);
  const todayVisitors = toSafeVisitorInt(input.todayVisitors);
  const totalVisitors = toSafeVisitorInt(input.totalVisitors);
  const totalViews = toSafeVisitorInt(input.totalViews);
  return {
    online: onlineNow,
    daily: todayVisitors,
    total: totalVisitors,
    onlineNow,
    todayVisitors,
    totalVisitors,
    totalViews,
    dayKey: input.dayKey || currentDayKey,
    timezone: 'Asia/Jakarta',
    ...(input.botFiltered ? { botFiltered: true } : {}),
  };
}

function resolveAllowedGoogleClientIds(): Set<string> {
  return getAllowedGoogleClientIds();
}

let googleCertsCache: {
  certs: Record<string, string>;
  expiresAt: number;
} | null = null;

async function getGooglePublicCerts(
  forceRefresh = false
): Promise<Record<string, string> | null> {
  const now = Date.now();
  if (!forceRefresh && googleCertsCache && now < googleCertsCache.expiresAt) {
    return googleCertsCache.certs;
  }
  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v1/certs', {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const certs = (await res.json()) as Record<string, string>;
    const cc = res.headers.get('cache-control') || '';
    const maxAgeMatch = cc.match(/max-age=(\d+)/i);
    const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600_000;
    googleCertsCache = {
      certs,
      expiresAt: now + Math.max(60_000, maxAgeMs),
    };
    return certs;
  } catch {
    return null;
  }
}

interface VerifiedGoogleClaims {
  status: 'verified' | 'invalid' | 'unavailable';
  sub?: string;
  email?: string;
  emailVerified?: boolean;
  name?: string;
  picture?: string | null;
}

async function verifyGoogleIdToken(idToken: string): Promise<VerifiedGoogleClaims> {
  const allowedClientIds = resolveAllowedGoogleClientIds();
  if (allowedClientIds.size === 0) {
    return { status: 'unavailable' };
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    return { status: 'invalid' };
  }
  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    azp?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf-8'));
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8'));
  } catch {
    return { status: 'invalid' };
  }

  if (header.alg !== 'RS256' || !header.kid) {
    return { status: 'invalid' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const issValid =
    payload.iss === 'https://accounts.google.com' ||
    payload.iss === 'accounts.google.com';
  if (
    !issValid ||
    typeof payload.aud !== 'string' ||
    !allowedClientIds.has(payload.aud) ||
    !payload.sub ||
    typeof payload.exp !== 'number' ||
    payload.exp + 60 <= nowSec
  ) {
    return { status: 'invalid' };
  }

  let certs = await getGooglePublicCerts();
  if (!certs) {
    return { status: 'unavailable' };
  }
  let certPem = certs[header.kid];
  if (!certPem) {
    certs = await getGooglePublicCerts(true);
    if (!certs) return { status: 'unavailable' };
    certPem = certs[header.kid];
  }
  if (!certPem) {
    return { status: 'invalid' };
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  const sigBuf = Buffer.from(parts[2], 'base64url');
  if (!verifier.verify(certPem, sigBuf)) {
    return { status: 'invalid' };
  }

  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const emailVerified = payload.email_verified === true;
  if (!email || !emailVerified) {
    return { status: 'invalid' };
  }

  return {
    status: 'verified',
    sub: payload.sub,
    email,
    emailVerified,
    name: typeof payload.name === 'string' ? payload.name.trim() : '',
    picture: typeof payload.picture === 'string' ? payload.picture.trim() : null,
  };
}

async function verifyGoogleAccessToken(
  accessToken: string
): Promise<VerifiedGoogleClaims> {
  const allowedClientIds = resolveAllowedGoogleClientIds();
  if (allowedClientIds.size === 0) {
    return { status: 'unavailable' };
  }
  const cleanToken = accessToken.trim();
  if (!cleanToken) {
    return { status: 'invalid' };
  }

  try {
    const tokenInfoRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(cleanToken)}`,
      { signal: AbortSignal.timeout(6000) }
    );
    if (!tokenInfoRes.ok) {
      return { status: 'invalid' };
    }
    const tokenInfo = (await tokenInfoRes.json()) as {
      aud?: string;
      azp?: string;
      sub?: string;
      email?: string;
      email_verified?: string | boolean;
      expires_in?: string | number;
    };

    const audMatched =
      (typeof tokenInfo.aud === 'string' && allowedClientIds.has(tokenInfo.aud)) ||
      (typeof tokenInfo.azp === 'string' && allowedClientIds.has(tokenInfo.azp));
    const expiresIn = Number(tokenInfo.expires_in || 0);
    if (!audMatched || !Number.isFinite(expiresIn) || expiresIn <= 0) {
      return { status: 'invalid' };
    }

    const userInfoRes = await fetch(
      'https://www.googleapis.com/oauth2/v3/userinfo',
      {
        headers: { Authorization: `Bearer ${cleanToken}` },
        signal: AbortSignal.timeout(6000),
      }
    );
    if (!userInfoRes.ok) {
      return { status: 'invalid' };
    }
    const userInfo = (await userInfoRes.json()) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };

    const sub = cleanText(userInfo.sub || tokenInfo.sub);
    const email = cleanText(userInfo.email || tokenInfo.email).toLowerCase();
    const emailVerified =
      userInfo.email_verified === true ||
      tokenInfo.email_verified === true ||
      tokenInfo.email_verified === 'true';
    if (!sub || !email || !emailVerified) {
      return { status: 'invalid' };
    }

    return {
      status: 'verified',
      sub,
      email,
      emailVerified: true,
      name: cleanText(userInfo.name),
      picture: cleanText(userInfo.picture) || null,
    };
  } catch {
    return { status: 'unavailable' };
  }
}

const SESSION_COOKIE_NAME = 'ld_session';
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

interface SessionTokenPayload {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  tgMiniApp?: boolean;
  telegramId?: number | null;
  iat: number;
  exp: number;
}

export function signAuthSessionToken(claims: {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  tgMiniApp?: boolean;
  telegramId?: number | null;
}): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: SessionTokenPayload = {
    uid: claims.uid,
    email: claims.email,
    displayName: claims.displayName,
    photoURL: claims.photoURL,
    ...(claims.tgMiniApp ? { tgMiniApp: true } : {}),
    ...(claims.telegramId ? { telegramId: claims.telegramId } : {}),
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SECONDS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getAuthSessionSecret())
    .update(encodedPayload)
    .digest('base64url');
  return `v1.${encodedPayload}.${sig}`;
}

function verifyAuthSessionToken(token: string): SessionTokenPayload | null {
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const [, encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getAuthSessionSecret())
    .update(encodedPayload)
    .digest('base64url');
  const a = Buffer.from(providedSig, 'utf-8');
  const b = Buffer.from(expectedSig, 'utf-8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf-8')
    ) as SessionTokenPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      !parsed ||
      typeof parsed.uid !== 'string' ||
      !parsed.uid ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= nowSec
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function parseCookiesMap(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(rawVal);
    } catch {
      out[name] = rawVal;
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = (req.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

function setAuthSessionCookie(req: Request, res: Response, token: string): void {
  const secure = isHttpsRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${SESSION_TTL_SECONDS}`,
    'HttpOnly',
    ...(secure ? ['Secure', 'SameSite=None', 'Partitioned'] : ['SameSite=Lax']),
  ];
  res.append('Set-Cookie', attrs.join('; '));
}

function clearAuthSessionCookie(req: Request, res: Response): void {
  const secure = isHttpsRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    ...(secure ? ['Secure', 'SameSite=None', 'Partitioned'] : ['SameSite=Lax']),
  ];
  res.append('Set-Cookie', attrs.join('; '));
}

function extractAuthSessionFromRequest(req: Request): {
  session: SessionTokenPayload | null;
  viaCookie: boolean;
} {
  const authHeader = req.get('authorization') || '';
  const bearerToken = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : '';
  if (bearerToken) {
    const verified = verifyAuthSessionToken(bearerToken);
    if (verified) return { session: verified, viaCookie: false };
  }
  const cookies = parseCookiesMap(req.get('cookie'));
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    const verified = verifyAuthSessionToken(cookieToken);
    if (verified) return { session: verified, viaCookie: true };
  }
  return { session: null, viaCookie: false };
}

function isTrustedSameOriginMutation(req: Request): boolean {
  if (req.get('x-requested-with') === 'LayarDrama') {
    return true;
  }
  const hostHeader = (req.get('x-forwarded-host') || req.get('host') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const originHeader = (req.get('origin') || '').trim();
  const refererHeader = (req.get('referer') || '').trim();
  const candidate = originHeader || refererHeader;
  if (!candidate) return false;
  try {
    const parsedHost = new URL(candidate).host.toLowerCase();
    const canonicalHost = new URL(DEFAULT_SITE_ORIGIN).host.toLowerCase();
    return Boolean(
      (hostHeader && parsedHost === hostHeader) || parsedHost === canonicalHost
    );
  } catch {
    return false;
  }
}

function buildAvatarInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'LD';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

const SESSION_AVATAR_COLORS = ['#8B5CF6', '#A855F7', '#D946EF', '#10B981', '#6366F1'];
function pickAvatarColor(seed: string): string {
  const hash = seed.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return SESSION_AVATAR_COLORS[Math.abs(hash) % SESSION_AVATAR_COLORS.length];
}

function signOAuthStateToken(origin: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      origin,
      nonce: crypto.randomBytes(8).toString('hex'),
      exp: Math.floor(Date.now() / 1000) + 600,
    }),
    'utf-8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getAuthSessionSecret())
    .update(`oauth_state:${payload}`)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifyOAuthStateToken(stateRaw: string): { origin: string } | null {
  const dot = stateRaw.indexOf('.');
  if (dot <= 0) return null;
  const payload = stateRaw.slice(0, dot);
  const sig = stateRaw.slice(dot + 1);
  const expected = crypto
    .createHmac('sha256', getAuthSessionSecret())
    .update(`oauth_state:${payload}`)
    .digest('base64url');
  const a = Buffer.from(sig, 'utf-8');
  const b = Buffer.from(expected, 'utf-8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf-8')
    ) as { origin?: string; exp?: number };
    if (
      !parsed ||
      typeof parsed.exp !== 'number' ||
      parsed.exp < Math.floor(Date.now() / 1000) ||
      typeof parsed.origin !== 'string'
    ) {
      return null;
    }
    return { origin: parsed.origin };
  } catch {
    return null;
  }
}

function sha256SecurityDigest(value: string): string {
  if (!value) return '';
  return crypto
    .createHash('sha256')
    .update(`kd-sec-v1:${value}`)
    .digest('hex')
    .slice(0, 64);
}

function extractClientIpNormalized(req: Request): string {
  const cfIp = (req.get('cf-connecting-ip') || '').trim();
  const trueClientIp = (req.get('true-client-ip') || '').trim();
  const xff = (req.get('x-forwarded-for') || '').split(',')[0].trim();
  const realIp = (req.get('x-real-ip') || '').trim();
  const raw = cfIp || trueClientIp || xff || realIp || req.ip || req.socket.remoteAddress || '';
  return raw.replace(/^::ffff:/i, '').trim();
}

function computeIpSubnetPrefix(ip: string): string {
  if (!ip) return '';
  if (ip.includes('.')) {
    const parts = ip.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
    }
  }
  if (ip.includes(':')) {
    const groups = ip.split(':').filter(Boolean);
    return `${groups.slice(0, 3).join(':')}::/48`;
  }
  return ip;
}

function extractClientSecurityHashes(
  req: Request,
  explicitDeviceFp?: string
): {
  ipHash: string;
  subnetHash: string;
  uaHash: string;
  deviceHash: string;
} {
  const ip = extractClientIpNormalized(req);
  const subnet = computeIpSubnetPrefix(ip);
  const ua = (req.get('user-agent') || '').trim().slice(0, 320);
  const rawDevice = (
    explicitDeviceFp ||
    req.get('x-device-fingerprint') ||
    (typeof req.body?.deviceFingerprint === 'string'
      ? req.body.deviceFingerprint
      : '') ||
    ''
  )
    .trim()
    .slice(0, 128);

  return {
    ipHash: sha256SecurityDigest(ip),
    subnetHash: sha256SecurityDigest(subnet),
    uaHash: sha256SecurityDigest(ua),
    deviceHash: sha256SecurityDigest(rawDevice),
  };
}

function extractUserTimeZone(req: Request): string | undefined {
  const fromHeader = req.get('x-user-timezone');
  const fromBody =
    typeof req.body?.timeZone === 'string'
      ? req.body.timeZone
      : typeof req.body?.timezone === 'string'
      ? req.body.timezone
      : undefined;
  const fromQuery = typeof req.query.tz === 'string' ? req.query.tz : undefined;
  const raw = (fromHeader || fromBody || fromQuery || '').trim().slice(0, 64);
  return raw || undefined;
}

function isIndonesianRequest(req: Request): boolean {
  const explicitTz = (req.get('x-user-timezone') || '').trim().toLowerCase();
  if (explicitTz === 'utc' || explicitTz === 'etc/utc' || explicitTz === 'gmt') {
    return false;
  }
  if (
    explicitTz === 'asia/jakarta' ||
    explicitTz === 'asia/pontianak' ||
    explicitTz === 'asia/makassar' ||
    explicitTz === 'asia/jayapura'
  ) {
    return true;
  }
  const queryLang = normalizeLanguageCode(
    typeof req.query.lang === 'string' ? req.query.lang : null
  );
  if (queryLang) return queryLang === 'id';
  const bodyLang = normalizeLanguageCode(
    typeof req.body?.lang === 'string' ? req.body.lang : null
  );
  if (bodyLang) return bodyLang === 'id';
  return resolveRequestLanguage(req).lang === 'id';
}

const endpointRateWindows = new Map<string, number[]>();
function isEndpointRateLimited(
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): boolean {
  const now = Date.now();
  const cutoff = now - windowMs;
  const existing = (endpointRateWindows.get(bucketKey) || []).filter(
    (ts) => ts > cutoff
  );
  if (existing.length >= maxRequests) {
    endpointRateWindows.set(bucketKey, existing);
    return true;
  }
  existing.push(now);
  endpointRateWindows.set(bucketKey, existing);
  if (endpointRateWindows.size > 5000) {
    for (const [k, list] of endpointRateWindows.entries()) {
      if (list.length === 0 || list[list.length - 1] <= cutoff) {
        endpointRateWindows.delete(k);
      }
    }
  }
  return false;
}

async function recordGmailAccountAndSync(input: {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  visitDate?: string;
  isLoginEvent: boolean;
}) {
  const avatarInitials = buildAvatarInitials(input.displayName);
  const avatarColor = pickAvatarColor(input.email || input.uid);

  const { user: synced, isNewUser } = await syncUserWithStatusInDb({
    uid: input.uid,
    email: input.email,
    displayName: input.displayName,
    photoURL: input.photoURL,
    avatarInitials,
    avatarColor,
    visitDate: input.visitDate || getJakartaDateKey(),
  });

  const isGoogleAccount = input.uid.startsWith('google_');
  if (!isGoogleAccount) {
    const dbCount = await getUniqueGmailLoginCountFromDb().catch(() => null);
    const gmailLoginCount =
      dbCount !== null
        ? Math.max(dbCount, memoryGmailTotalLogins)
        : memoryGmailTotalLogins;
    return { synced, gmailLoginCount, isNewUser };
  }

  const accountKey = buildGmailAccountKey(input.uid, input.email);
  const emailVerified = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email);
  const dbCount = await recordGmailLoginInDb({
    uid: input.uid,
    email: input.email,
    emailVerified,
    isLoginEvent: input.isLoginEvent,
  });

  if (accountKey) {
    const prevAccountCount = memoryGmailAccountCounts.get(accountKey) || 0;
    if (input.isLoginEvent) {
      memoryGmailAccountCounts.set(accountKey, prevAccountCount + 1);
      memoryGmailTotalLogins =
        dbCount !== null
          ? Math.max(dbCount, memoryGmailTotalLogins + 1)
          : memoryGmailTotalLogins + 1;
    } else if (!memoryGmailAccountCounts.has(accountKey)) {
      memoryGmailAccountCounts.set(accountKey, 1);
      memoryGmailTotalLogins =
        dbCount !== null
          ? Math.max(dbCount, memoryGmailTotalLogins + 1)
          : memoryGmailTotalLogins + 1;
    } else if (dbCount !== null && dbCount > memoryGmailTotalLogins) {
      memoryGmailTotalLogins = dbCount;
    }
    saveFallbackGmailLoginsToDisk();
  } else if (dbCount !== null && dbCount > memoryGmailTotalLogins) {
    memoryGmailTotalLogins = dbCount;
    saveFallbackGmailLoginsToDisk();
  }

  const gmailLoginCount =
    dbCount !== null
      ? Math.max(dbCount, memoryGmailTotalLogins)
      : memoryGmailTotalLogins;

  return { synced, gmailLoginCount, isNewUser };
}

function syncJakartaDayRollover(now = Date.now()): string {
  const wibDay = getJakartaDateKey(new Date(now));
  if (wibDay !== currentDayKey) {
    currentDayKey = wibDay;
    todayUniqueVisitors = 0;
    countedTodayVisitors.clear();
    scheduleFallbackVisitorStatsSave();
  }
  for (const [key, entry] of activeSessions.entries()) {
    if (now - entry.lastSeen > ACTIVE_SESSION_TTL_MS) {
      activeSessions.delete(key);
    }
  }
  for (const [vid, ts] of visitorLastViewAt.entries()) {
    if (now - ts > VISITOR_VIEW_COOLDOWN_MS) {
      visitorLastViewAt.delete(vid);
    }
  }
  return wibDay;
}

function cleanText(val: unknown, fallback = ''): string {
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

function trimDescriptionAtWordBoundary(val: unknown, maxLen = 160): string {
  const cleaned = cleanText(val).replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.length <= maxLen) return cleaned;
  const sliced = cleaned.slice(0, maxLen).replace(/\s+\S*$/, '').trim();
  return `${sliced || cleaned.slice(0, maxLen).trim()}...`;
}

function pipeWebStreamToExpress(
  body: unknown,
  req: Request,
  res: Response,
  fallbackError = 'Upstream stream error'
): void {
  const nodeStream = Readable.fromWeb(
    body as unknown as import('node:stream/web').ReadableStream
  );
  const cleanup = () => {
    if (!nodeStream.destroyed) {
      nodeStream.destroy();
    }
  };
  nodeStream.on('error', () => {
    cleanup();
    if (!res.headersSent) {
      res.status(502).json({ ok: false, error: fallbackError });
    } else {
      res.end();
    }
  });
  req.on('close', cleanup);
  res.on('error', cleanup);
  nodeStream.pipe(res);
}

function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function stripIllegalXmlChars(val: string): string {
  // Remove XML 1.0 invalid control characters and lone UTF-16 surrogates
  return String(val || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/g, ' ')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/g, '');
}

function escapeXml(val: string): string {
  return stripIllegalXmlChars(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function slugifyTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || 'series';
}

function resolveOrigin(req: Request): string {
  const forwardedHost = (
    req.headers['x-forwarded-host'] as string | undefined
  )
    ?.split(',')[0]
    ?.trim();
  const host = (forwardedHost || req.get('host') || `localhost:${PORT}`).split(':')[0];
  if (/^(www\.)?layar-drama\.xyz$/i.test(host)) {
    return DEFAULT_SITE_ORIGIN;
  }
  const configured = getConfiguredSiteUrl();
  if (configured) {
    if (/^https?:\/\/(www\.)?layar-drama\.xyz$/i.test(configured)) {
      return DEFAULT_SITE_ORIGIN;
    }
    const isLocalConfigured = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(
      configured
    );
    return isLocalConfigured ? configured : configured.replace(/^http:\/\//i, 'https://');
  }
  const rawHostWithPort = forwardedHost || req.get('host') || `localhost:${PORT}`;
  const isLocalHost = /^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(rawHostWithPort);
  const forwardedProto = (
    req.headers['x-forwarded-proto'] as string | undefined
  )
    ?.split(',')[0]
    ?.trim();
  const proto = isLocalHost
    ? forwardedProto || req.protocol || 'http'
    : 'https';
  return `${proto}://${rawHostWithPort}`;
}

function isLocalRequestHost(req: Request): boolean {
  const rawHost = (
    (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim() ||
    req.get('host') ||
    ''
  )
    .trim()
    .toLowerCase();
  if (!rawHost) return true;
  return /^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(rawHost);
}

function buildCanonicalRedirectUrl(req: Request, targetPath: string): string {
  const raw = targetPath.startsWith('/') ? targetPath : `/${targetPath}`;
  const qIdx = raw.indexOf('?');
  const pathPart = (qIdx >= 0 ? raw.slice(0, qIdx) : raw).replace(/\/{2,}/g, '/') || '/';
  const normalizedPath = pathPart.length > 1 ? pathPart.replace(/\/+$/, '') || '/' : pathPart;
  const queryPart = qIdx >= 0 ? raw.slice(qIdx) : '';
  const cleanTarget = `${normalizedPath}${queryPart}`;
  if (isLocalRequestHost(req)) {
    return cleanTarget;
  }
  return `${DEFAULT_SITE_ORIGIN}${cleanTarget}`;
}

function toAbsoluteImageUrl(rawUrl: string, origin: string): string {
  const clean = (rawUrl || '').trim();
  if (
    !clean ||
    /^(?:<nil>|nil|null|undefined|n\/a|na|none|-)$/i.test(clean) ||
    /^data:/i.test(clean)
  ) {
    return `${origin}${DEFAULT_OG_IMAGE_PATH}`;
  }
  if (clean.startsWith('//')) return `https:${clean}`;
  if (clean.startsWith('https://') || clean.startsWith('http://')) return clean;
  if (clean.startsWith('/')) return `${origin}${clean}`;
  return `${origin}/${clean}`;
}

function isSafePublicHttpUrl(parsed: URL): boolean {
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.startsWith('::ffff:') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return false;
  }
  if (/^(?:\d+|0x[0-9a-f]+)$/i.test(host)) {
    return false;
  }
  if (
    /^10\./.test(host) ||
    /^127\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ||
    /^(fc|fd|fe80)/i.test(host)
  ) {
    return false;
  }
  const match172 = host.match(/^172\.(\d+)\./);
  if (match172) {
    const secondOctet = Number(match172[1]);
    if (secondOctet >= 16 && secondOctet <= 31) return false;
  }
  return true;
}

async function fetchWithValidatedRedirects(
  initialUrl: URL,
  buildInit: (targetUrl: URL) => RequestInit,
  validateInitialUrl: (candidateUrl: URL) => boolean,
  validateRedirectUrl: (candidateUrl: URL) => boolean = isSafePublicHttpUrl,
  maxRedirects = 5
): Promise<{ response: globalThis.Response; finalUrl: URL }> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const ok = hop === 0 ? validateInitialUrl(currentUrl) : validateRedirectUrl(currentUrl);
    if (!ok) {
      throw new Error('Target URL is not permitted');
    }
    const init = buildInit(currentUrl);
    if (hop > 0 && currentUrl.hostname.toLowerCase() !== initialUrl.hostname.toLowerCase() && init.headers) {
      const sanitizedHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
        if (k.toLowerCase() === 'authorization' && !currentUrl.hostname.toLowerCase().endsWith('molatv.id')) {
          continue;
        }
        sanitizedHeaders[k] = v;
      }
      init.headers = sanitizedHeaders;
    }
    const response = await fetch(currentUrl.toString(), {
      ...init,
      redirect: 'manual',
    });
    if (
      response.status >= 300 &&
      response.status < 400 &&
      response.headers.get('location')
    ) {
      const locationRaw = response.headers.get('location')!;
      await response.body?.cancel().catch(() => {});
      let nextUrl: URL;
      try {
        nextUrl = new URL(locationRaw, currentUrl);
      } catch {
        throw new Error('Invalid redirect location');
      }
      if (!validateRedirectUrl(nextUrl)) {
        throw new Error('Redirect target host is not permitted');
      }
      currentUrl = nextUrl;
      continue;
    }
    return { response, finalUrl: currentUrl };
  }
  throw new Error('Too many redirects');
}

const heicCache = new Map<
  string,
  { buf: Buffer; contentType: string; expiresAt: number }
>();
const ogImageCache = new Map<
  string,
  { buf: Buffer; contentType: string; expiresAt: number }
>();
let cachedDefaultOgResult: { buf: Buffer; contentType: string } | null = null;

function detectImageMimeType(
  buf: Buffer
): 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif' | null {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  const head = buf.subarray(0, 6).toString('ascii');
  if (head === 'GIF87a' || head === 'GIF89a') {
    return 'image/gif';
  }
  return null;
}

function isHeicMagicBuffer(buf: Buffer): boolean {
  if (!buf || buf.length < 16) return false;
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii').toLowerCase();
    return ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand);
  }
  return false;
}

function isSupportedImageOrHeicBuffer(buf: Buffer): boolean {
  if (detectImageMimeType(buf)) return true;
  if (isHeicMagicBuffer(buf)) return true;
  if (buf.length >= 16 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii').toLowerCase();
    return brand === 'avif';
  }
  return false;
}

function runHeicCliConvert(
  binary: 'convert' | 'magick',
  input: Buffer
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const args =
      binary === 'magick'
        ? ['convert', 'heic:-', '-quality', '84', 'webp:-']
        : ['heic:-', '-quality', '84', 'webp:-'];
    const child = spawn(binary, args);
    const chunks: Buffer[] = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        reject(new Error(`${binary} HEIC conversion timeout`));
      }
    }, 8000);

    child.stdin.on('error', () => {});
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('error', (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      const out = Buffer.concat(chunks);
      if (code === 0 && out.length > 0 && detectImageMimeType(out) === 'image/webp') {
        resolve(out);
      } else {
        reject(new Error(`${binary} exited with code ${code}`));
      }
    });

    child.stdin.write(input);
    child.stdin.end();
  });
}

async function convertHeicWithPureJs(input: Buffer): Promise<Buffer> {
  const mod = (await import('heic-convert')) as unknown as {
    default?: (opts: {
      buffer: Buffer;
      format: 'JPEG' | 'PNG';
      quality?: number;
    }) => Promise<Uint8Array | ArrayBuffer | Buffer>;
  };
  const fn =
    typeof mod.default === 'function'
      ? mod.default
      : (mod as unknown as (opts: {
          buffer: Buffer;
          format: 'JPEG' | 'PNG';
          quality?: number;
        }) => Promise<Uint8Array | ArrayBuffer | Buffer>);
  const raw = await fn({
    buffer: input,
    format: 'JPEG',
    quality: 0.85,
  });
  const out = Buffer.isBuffer(raw)
    ? raw
    : raw instanceof ArrayBuffer
      ? Buffer.from(raw)
      : Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  if (!out.length || detectImageMimeType(out) !== 'image/jpeg') {
    throw new Error('heic-convert returned empty or invalid JPEG output');
  }
  return out;
}

async function convertHeicForBrowser(
  input: Buffer
): Promise<{ buf: Buffer; contentType: string }> {
  try {
    const webp = await runHeicCliConvert('convert', input);
    return { buf: webp, contentType: 'image/webp' };
  } catch {
    try {
      const webp = await runHeicCliConvert('magick', input);
      return { buf: webp, contentType: 'image/webp' };
    } catch {
      const jpeg = await convertHeicWithPureJs(input);
      return { buf: jpeg, contentType: 'image/jpeg' };
    }
  }
}

function runConvertCommand(input: Buffer, args: string[], timeoutMs = 4500): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn('convert', args);
    const chunks: Buffer[] = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill('SIGKILL');
        reject(new Error('OG JPEG conversion timeout'));
      }
    }, timeoutMs);

    child.stdin.on('error', () => {});
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('error', (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      if (code === 0 && chunks.length > 0) {
        const out = Buffer.concat(chunks);
        if (detectImageMimeType(out) === 'image/jpeg') {
          resolve(out);
          return;
        }
      }
      reject(new Error(`OG convert exited with code ${code}`));
    });

    child.stdin.write(input);
    child.stdin.end();
  });
}

async function convertImageBufferToOgJpeg(input: Buffer): Promise<Buffer> {
  try {
    // Render crisp 1200x630 JPEG canvas (dark blurred poster backdrop + centered full poster)
    return await runConvertCommand(input, [
      '-[0]',
      '-auto-orient',
      '(',
      '-clone',
      '0',
      '-resize',
      '1200x630^',
      '-gravity',
      'center',
      '-extent',
      '1200x630',
      '-blur',
      '0x18',
      '-modulate',
      '45,110,100',
      ')',
      '(',
      '-clone',
      '0',
      '-resize',
      '1160x600',
      ')',
      '-delete',
      '0',
      '-gravity',
      'center',
      '-composite',
      '-background',
      '#080412',
      '-flatten',
      '-strip',
      '-quality',
      '86',
      'jpeg:-',
    ]);
  } catch {
    // Simpler single-pass resize fallback
    try {
      return await runConvertCommand(input, [
        '-[0]',
        '-auto-orient',
        '-resize',
        '1200x630^',
        '-gravity',
        'center',
        '-extent',
        '1200x630',
        '-background',
        '#080412',
        '-flatten',
        '-strip',
        '-quality',
        '84',
        'jpeg:-',
      ]);
    } catch (err) {
      if (isHeicMagicBuffer(input)) {
        return convertHeicWithPureJs(input);
      }
      throw err;
    }
  }
}

function parseSsrProviderName(raw: string | undefined | null): SsrProviderName {
  const norm = (raw || '').trim().toLowerCase();
  const map: Record<string, SsrProviderName> = {
    dramabox: 'DramaBoxV2',
    dramaboxv2: 'DramaBoxV2',
    dramabox_v2: 'DramaBoxV2',
    netshort: 'NetShort',
    anyreel: 'AnyReel',
    melolo: 'MeloLoV2',
    melolov2: 'MeloLoV2',
    melolo_v2: 'MeloLoV2',
    dramaora: 'DramaOra',
    meloshort: 'MeloShort',
    petadrama: 'PetaDrama',
    radreels: 'RadReels',
    dramaverse: 'DramaVerse',
    kalostv: 'KalosTV',
    stardusttv: 'StardustTV',
    stardust: 'StardustTV',
    starshort: 'StarShort',
    dramabite: 'DramaBite',
    loveshots: 'LoveShots',
    mydrama: 'MyDrama',
    shotshort: 'ShotShort',
    moboreels: 'MoboReels',
    blinkdrama: 'BlinkDrama',
    wetv: 'WeTV',
    cubetv: 'CubeTV',
    microdrama: 'MicroDrama',
    flareflow: 'FlareFlow',
    fundrama: 'FunDrama',
    freeshort: 'FreeShort',
    toonshort: 'ToonShort',
    happyshort: 'HappyShort',
    dramadash: 'DramaDash',
    storyreel: 'StoryReelV2',
    storyreelv2: 'StoryReelV2',
    storyreel_v2: 'StoryReelV2',
    vibeshort: 'VibeShortV2',
    vibeshortv2: 'VibeShortV2',
    vibeshort_v2: 'VibeShortV2',
    flickreels: 'FlickReels',
    dramawave: 'DramaWave',
    freereels: 'FreeReels',
    pinedrama: 'PineDrama',
    shortmax: 'ShortMaxV2',
    shortmaxv2: 'ShortMaxV2',
    shortmax_v2: 'ShortMaxV2',
    flextv: 'FlexTV',
    vigloo: 'Vigloo',
    dotdrama: 'DotDrama',
    idrama: 'iDramaV2',
    idramav2: 'iDramaV2',
    idrama_v2: 'iDramaV2',
    goodshort: 'GoodShort',
    reelshort: 'ReelShortV2',
    reelshortv2: 'ReelShortV2',
    reelshort_v2: 'ReelShortV2',
    joyreels: 'JoyReels',
    sodareels: 'SodaReels',
    bonustv: 'BonusTV',
    iqiyi: 'iQIYI',
    audiotoon: 'AudioToon',
    playlet: 'Playlet',
    momeshort: 'MomeShort',
    storeel: 'StoReel',
    mymuse: 'MyMuse',
    huangdou: 'HuangDou',
    moreshort: 'MoreShort',
    dramarush: 'DramaRush',
    shortswave: 'Shortswave',
    relala: 'Relala',
    sixthshort: 'SixthShort',
    snackshort: 'SnackShort',
    soreel: 'Soreel',
    stareel: 'StarReel',
    starreel: 'StarReel',
    storygo: 'StoryGo',
    minishort: 'MiniShort',
    shorten: 'Shorten',
    velolo: 'Velolo',
    reelpine: 'ReelPine',
    dynastyshorts: 'DynastyShorts',
    dynasty_shorts: 'DynastyShorts',
    dramashorts: 'DramaShorts',
    tallflix: 'TallFlix',
    qlax: 'Qlax',
    shortical: 'Shortical',
    luzicine: 'LuziCine',
    zebrashort: 'ZebraShort',
    drakorid: 'DrakorID',
    drachinreborn: 'DrachinReborn',
    dramaqueen: 'DramaQueen',
    ansflix: 'Ansflix',
    lupacine: 'LupaCine',
    reellife: 'ReelLife',
    bstation: 'Bstation',
    anichin: 'Anichin',
    donghuaqueen: 'DonghuaQueen',
    samehadaku: 'Samehadaku',
    animex: 'AnimeX',
    winknovel: 'WinkNovel',
  };
  return map[norm] ?? 'DramaBoxV2';
}

function getProviderConfigForSsr(providerHint: SsrProviderName): {
  baseUrl: string;
  langParam: string | null;
  idParam: string;
  epPath?: string;
} {
  const canonicalHint = parseSsrProviderName(providerHint);
  switch (canonicalHint) {
    case 'NetShort':
      return { baseUrl: NETSHORT_BASE_URL, langParam: 'en_US', idParam: 'book_id' };
    case 'AnyReel':
      return { baseUrl: ANYREEL_BASE_URL, langParam: 'en', idParam: 'book_id' };
    case 'DramaOra':
      return { baseUrl: `${MOLATV_API_BASE}/dramaora`, langParam: 'en-us', idParam: 'vid' };
    case 'MeloShort':
      return { baseUrl: `${MOLATV_API_BASE}/meloshort`, langParam: 'en', idParam: 'book_id' };
    case 'PetaDrama':
      return { baseUrl: `${MOLATV_API_BASE}/petadrama`, langParam: null, idParam: 'id' };
    case 'RadReels':
      return { baseUrl: `${MOLATV_API_BASE}/radreels`, langParam: '3', idParam: 'book_id' };
    case 'DramaVerse':
      return { baseUrl: `${MOLATV_API_BASE}/dramaverse`, langParam: 'en', idParam: 'book_id' };
    case 'KalosTV':
      return { baseUrl: `${MOLATV_API_BASE}/kalostv`, langParam: 'en', idParam: 'book_id' };
    case 'StardustTV':
      return { baseUrl: `${MOLATV_API_BASE}/stardust`, langParam: 'en_US', idParam: 'book_id' };
    case 'StarShort':
      return { baseUrl: `${MOLATV_API_BASE}/starshort`, langParam: '1', idParam: 'bookId' };
    case 'DramaBite':
      return { baseUrl: `${MOLATV_API_BASE}/dramabite`, langParam: 'en', idParam: 'book_id' };
    case 'LoveShots':
      return { baseUrl: `${MOLATV_API_BASE}/loveshots`, langParam: 'en', idParam: 'drama_id' };
    case 'MyDrama':
      return { baseUrl: `${MOLATV_API_BASE}/mydrama`, langParam: 'en', idParam: 'book_id' };
    case 'ShotShort':
      return { baseUrl: `${MOLATV_API_BASE}/shotshort`, langParam: 'en', idParam: 'book_id' };
    case 'MoboReels':
      return { baseUrl: `${MOLATV_API_BASE}/moboreels`, langParam: 'en', idParam: 'book_id' };
    case 'BlinkDrama':
      return { baseUrl: `${MOLATV_API_BASE}/blinkdrama`, langParam: 'en', idParam: 'drama_id' };
    case 'WeTV':
      return { baseUrl: `${MOLATV_API_BASE}/wetv`, langParam: 'en', idParam: 'book_id' };
    case 'CubeTV':
      return { baseUrl: `${MOLATV_API_BASE}/cubetv`, langParam: '1', idParam: 'book_id' };
    case 'MicroDrama':
      return { baseUrl: `${MOLATV_API_BASE}/microdrama`, langParam: 'en', idParam: 'book_id' };
    case 'FlareFlow':
      return { baseUrl: `${MOLATV_API_BASE}/flareflow`, langParam: 'en', idParam: 'drama_id' };
    case 'FunDrama':
      return { baseUrl: `${MOLATV_API_BASE}/fundrama`, langParam: 'en', idParam: 'book_id' };
    case 'FreeShort':
      return { baseUrl: `${MOLATV_API_BASE}/freeshort`, langParam: 'en', idParam: 'book_id' };
    case 'ToonShort':
      return { baseUrl: `${MOLATV_API_BASE}/toonshort`, langParam: 'en', idParam: 'book_id' };
    case 'HappyShort':
      return { baseUrl: `${MOLATV_API_BASE}/happyshort`, langParam: 'en', idParam: 'book_id' };
    case 'DramaDash':
      return { baseUrl: `${MOLATV_API_BASE}/dramadash`, langParam: 'en', idParam: 'bookId' };
    case 'StoryReelV2':
      return { baseUrl: `${MOLATV_API_BASE}/storyreel_v2`, langParam: 'en', idParam: 'book_id' };
    case 'VibeShortV2':
      return { baseUrl: `${MOLATV_API_BASE}/vibeshort_v2`, langParam: 'en', idParam: 'book_id' };
    case 'FlickReels':
      return { baseUrl: `${MOLATV_API_BASE}/flickreels`, langParam: '1', idParam: 'book_id' };
    case 'DramaWave':
      return { baseUrl: `${MOLATV_API_BASE}/dramawave`, langParam: 'en-US', idParam: 'book_id' };
    case 'FreeReels':
      return { baseUrl: `${MOLATV_API_BASE}/freereels`, langParam: 'en-US', idParam: 'book_id' };
    case 'PineDrama':
      return { baseUrl: `${MOLATV_API_BASE}/pinedrama`, langParam: 'en', idParam: 'book_id' };
    case 'ShortMaxV2':
      return { baseUrl: `${MOLATV_API_BASE}/shortmax_v2`, langParam: 'en', idParam: 'book_id' };
    case 'FlexTV':
      return { baseUrl: `${MOLATV_API_BASE}/flextv`, langParam: 'en', idParam: 'book_id' };
    case 'Vigloo':
      return { baseUrl: `${MOLATV_API_BASE}/vigloo`, langParam: 'en', idParam: 'book_id' };
    case 'DotDrama':
      return { baseUrl: `${MOLATV_API_BASE}/dotdrama`, langParam: 'en', idParam: 'book_id' };
    case 'iDramaV2':
      return { baseUrl: `${MOLATV_API_BASE}/idramav2`, langParam: 'id', idParam: 'book_id', epPath: '/detail' };
    case 'GoodShort':
      return { baseUrl: `${MOLATV_API_BASE}/goodshort`, langParam: 'en', idParam: 'book_id' };
    case 'ReelShortV2':
      return { baseUrl: `${MOLATV_API_BASE}/reelshortv2`, langParam: 'in', idParam: 'book_id' };
    case 'JoyReels':
      return { baseUrl: `${MOLATV_API_BASE}/joyreels`, langParam: 'id', idParam: 'playlet_id', epPath: '/detail' };
    case 'SodaReels':
      return { baseUrl: `${MOLATV_API_BASE}/sodareels`, langParam: 'en', idParam: 'book_id' };
    case 'BonusTV':
      return { baseUrl: `${MOLATV_API_BASE}/bonustv`, langParam: 'en', idParam: 'book_id' };
    case 'iQIYI':
      return { baseUrl: `${MOLATV_API_BASE}/iqiyi`, langParam: 'en', idParam: 'album_id' };
    case 'DramaBoxV2':
      return { baseUrl: DRAMABOX_V2_BASE_URL, langParam: 'en', idParam: 'book_id' };
    case 'MeloLoV2':
      return { baseUrl: MELOLO_V2_BASE_URL, langParam: 'in', idParam: 'book_id' };
    case 'Ansflix':
      return { baseUrl: `${MOLATV_API_BASE}/ansflix`, langParam: 'id', idParam: 'book_id' };
    case 'StarReel':
      return { baseUrl: `${MOLATV_API_BASE}/stareel`, langParam: 'en', idParam: 'book_id' };
    default:
      return {
        baseUrl: `${MOLATV_API_BASE}/${getProviderRouteSlug(canonicalHint)}`,
        langParam: 'en',
        idParam: 'book_id',
      };
  }
}

function writeSsrDramaCache(
  cacheKey: string,
  drama: SsrDrama | null,
  episodes: SsrEpisode[]
): void {
  const now = Date.now();
  if (ssrCache.size > 600) {
    const firstKey = ssrCache.keys().next().value;
    if (firstKey) ssrCache.delete(firstKey);
  }
  const hasPayload = Boolean(drama || episodes.length > 0);
  ssrCache.set(cacheKey, {
    staleAt: now + (hasPayload ? SSR_CACHE_FRESH_TTL_MS : 60_000),
    expiresAt: now + (hasPayload ? SSR_CACHE_STALE_TTL_MS : 90_000),
    drama,
    episodes,
  });
  if (hasPayload && drama) {
    setCachedMolaApiResponse(
      `ssr:drama:${cacheKey}`,
      200,
      JSON.stringify({ drama, episodes }),
      SSR_CACHE_FRESH_TTL_MS
    );
  }
}

async function fetchDramaForSsr(
  bookId: string,
  providerHint: SsrProviderName = 'DramaBoxV2'
): Promise<{
  drama: SsrDrama | null;
  episodes: SsrEpisode[];
}> {
  const canonicalProvider = parseSsrProviderName(providerHint);
  const cacheKey = `${canonicalProvider}:${bookId}`;
  const now = Date.now();

  const refreshFromUpstream = async (): Promise<{
    drama: SsrDrama | null;
    episodes: SsrEpisode[];
  }> => {
    const existing = ssrDramaInFlight.get(cacheKey);
    if (existing) return existing;

    const promise = (async (): Promise<{
      drama: SsrDrama | null;
      episodes: SsrEpisode[];
    }> => {
      const token = getMolaToken();
      if (!token) {
        return { drama: null, episodes: [] };
      }

      let drama: SsrDrama | null = null;
      let episodes: SsrEpisode[] = [];

      const { baseUrl, langParam, idParam, epPath } =
        getProviderConfigForSsr(canonicalProvider);
      const langSuffix = langParam ? `&lang=${encodeURIComponent(langParam)}` : '';

      try {
        const parseEpisodesArray = (
          jsonObj: Record<string, unknown>,
          rawObj?: Record<string, unknown>
        ): SsrEpisode[] => {
          const dataObj =
            jsonObj.data &&
            !Array.isArray(jsonObj.data) &&
            typeof jsonObj.data === 'object'
              ? (jsonObj.data as Record<string, unknown>)
              : null;
          const rawEps = Array.isArray(jsonObj.episodes)
            ? (jsonObj.episodes as Record<string, unknown>[])
            : Array.isArray(jsonObj.chapterList)
            ? (jsonObj.chapterList as Record<string, unknown>[])
            : Array.isArray(jsonObj.video_list)
            ? (jsonObj.video_list as Record<string, unknown>[])
            : Array.isArray(jsonObj.videos)
            ? (jsonObj.videos as Record<string, unknown>[])
            : Array.isArray(dataObj?.chapterList)
            ? (dataObj.chapterList as Record<string, unknown>[])
            : Array.isArray(dataObj?.episodes)
            ? (dataObj.episodes as Record<string, unknown>[])
            : Array.isArray(dataObj?.video_list)
            ? (dataObj.video_list as Record<string, unknown>[])
            : Array.isArray(dataObj?.videos)
            ? (dataObj.videos as Record<string, unknown>[])
            : Array.isArray(dataObj?.data)
            ? (dataObj.data as Record<string, unknown>[])
            : Array.isArray(jsonObj.data)
            ? (jsonObj.data as Record<string, unknown>[])
            : rawObj && Array.isArray(rawObj.episodes)
            ? (rawObj.episodes as Record<string, unknown>[])
            : rawObj && Array.isArray(rawObj.chapterList)
            ? (rawObj.chapterList as Record<string, unknown>[])
            : rawObj && Array.isArray(rawObj.video_list)
            ? (rawObj.video_list as Record<string, unknown>[])
            : [];
          if (rawEps.length === 0) return [];

          const rawIndices = rawEps
            .map((ep) => {
              const rawVal = ep.chapterIndex ?? ep.episodeIndex ?? ep.episode;
              if (rawVal === null || rawVal === undefined || rawVal === '') return -1;
              const n = Number(rawVal);
              return Number.isFinite(n) && n >= 0 ? Math.floor(n) : -1;
            })
            .filter((n) => n >= 0);
          const hasZeroBased = rawIndices.length > 0 && Math.min(...rawIndices) === 0;
          const seenNums = new Set<number>();

          return rawEps
            .map((ep, idx) => {
              const rawVal = ep.chapterIndex ?? ep.episodeIndex ?? ep.episode;
              const parsedVal =
                rawVal !== null && rawVal !== undefined && rawVal !== ''
                  ? Number(rawVal)
                  : NaN;
              let num =
                Number.isFinite(parsedVal) && parsedVal >= 0
                  ? hasZeroBased
                    ? Math.floor(parsedVal) + 1
                    : Math.max(1, Math.floor(parsedVal))
                  : idx + 1;
              while (seenNums.has(num)) num += 1;
              seenNums.add(num);
              return {
                chapterId: cleanText(
                  String(
                    ep.chapterId ??
                      ep.episodeId ??
                      ep.episode_id ??
                      ep.chapter_id ??
                      `ep-${num}`
                  )
                ),
                episodeNumber: num,
                title: cleanText(ep.chapterName ?? ep.title, `EP ${num}`),
                isVipLocked: false,
              };
            })
            .sort((a, b) => a.episodeNumber - b.episodeNumber);
        };

        const idCandidates = Array.from(
          new Set([idParam, 'book_id', 'drama_id', 'playlet_id', 'id'])
        ).slice(0, 2);
        const primaryDetailPath = canonicalProvider === 'iQIYI' ? '/allepisode' : '/detail';
        const primaryEpPath = epPath || '/allepisode';

        for (const candidateIdParam of idCandidates) {
          const detailUrl = `${baseUrl}${primaryDetailPath}?${candidateIdParam}=${encodeURIComponent(bookId)}${langSuffix}&token=${token}`;
          const epUrl = `${baseUrl}${primaryEpPath}?${candidateIdParam}=${encodeURIComponent(bookId)}${langSuffix}&token=${token}`;
          const [detailRes, epRes] = await Promise.allSettled([
            fetch(detailUrl, { signal: AbortSignal.timeout(2800) }),
            epUrl === detailUrl
              ? Promise.resolve(null)
              : fetch(epUrl, { signal: AbortSignal.timeout(2800) }),
          ]);

          if (detailRes.status === 'fulfilled' && detailRes.value.ok) {
            const json = (await detailRes.value.json()) as Record<string, unknown>;
            const raw =
              json?.data && typeof json.data === 'object'
                ? (json.data as Record<string, unknown>)
                : json;
            const title = cleanText(
              raw.bookName ?? raw.title ?? raw.name ?? raw.dramaName ?? raw.book_name
            );
            if (title) {
              const tags = Array.isArray(raw.tags)
                ? raw.tags
                    .map((t) => cleanText(t))
                    .filter((t): t is string => Boolean(t))
                : [];
              const rawCover = cleanText(
                raw.cover ??
                  raw.coverUrl ??
                  raw.bookCover ??
                  raw.book_cover ??
                  raw.coverWap ??
                  raw.poster ??
                  raw.image
              );
              const normalizedCover = rawCover
                ? toBrowserPosterUrl(rawCover, canonicalProvider, { bookId })
                : '';
              const rawUpdatedAt =
                raw.updatedAt ?? raw.updateTime ?? raw.utime ?? raw.createdAt;
              const rawUpstreamDesc = cleanText(
                raw.description ??
                  raw.introduction ??
                  raw.synopsis ??
                  raw.intro ??
                  raw.summary
              );
              const rawYearVal = raw.year ?? raw.releaseYear ?? raw.release_year;
              drama = {
                bookId,
                title,
                cover: normalizedCover,
                description: cleanSeoDescription(rawUpstreamDesc) || rawUpstreamDesc,
                chapterCount:
                  Number(
                    raw.chapterCount ?? raw.totalEpisodes ?? raw.episodeCount ?? 1
                  ) || 1,
                tags,
                playCount: cleanText(raw.playCount) || undefined,
                protagonist: cleanText(raw.protagonist) || undefined,
                status: cleanText(raw.status ?? raw.dramaStatus) || undefined,
                year:
                  typeof rawYearVal === 'number' || typeof rawYearVal === 'string'
                    ? rawYearVal
                    : undefined,
                area: cleanText(raw.area ?? raw.country ?? raw.region) || undefined,
                director: cleanText(raw.director) || undefined,
                isVip: Boolean(raw.isVip),
                provider: canonicalProvider,
                updatedAt:
                  typeof rawUpdatedAt === 'number' ||
                  typeof rawUpdatedAt === 'string'
                    ? rawUpdatedAt
                    : undefined,
              };
            }
            if (epUrl === detailUrl) {
              episodes = parseEpisodesArray(json, raw);
            }
          }

          if (epRes.status === 'fulfilled' && epRes.value && epRes.value.ok) {
            const json = (await epRes.value.json()) as Record<string, unknown>;
            const parsedEps = parseEpisodesArray(json);
            if (parsedEps.length > 0) {
              episodes = parsedEps;
            }
          }

          if (drama && episodes.length === 0) {
            const altPaths = ['/episodes', '/allepisode', '/detail'].filter(
              (p) => p !== primaryEpPath
            );
            const altResults = await Promise.allSettled(
              altPaths.map((altEpPath) =>
                fetch(
                  `${baseUrl}${altEpPath}?${candidateIdParam}=${encodeURIComponent(bookId)}${langSuffix}&token=${token}`,
                  { signal: AbortSignal.timeout(2200) }
                ).then(async (r) => (r.ok ? ((await r.json()) as Record<string, unknown>) : null))
              )
            );
            for (const resItem of altResults) {
              if (resItem.status === 'fulfilled' && resItem.value) {
                const parsedEps = parseEpisodesArray(resItem.value);
                if (parsedEps.length > 0) {
                  episodes = parsedEps;
                  break;
                }
              }
            }
          }

          if (drama || episodes.length > 0) break;
          const detailStatus =
            detailRes.status === 'fulfilled' ? detailRes.value.status : 0;
          if (
            detailStatus === 401 ||
            detailStatus === 403 ||
            detailStatus === 404 ||
            detailStatus === 503
          ) {
            break;
          }
        }
      } catch {
        // Graceful SSR fallback
      }

      writeSsrDramaCache(cacheKey, drama, episodes);
      return { drama, episodes };
    })().finally(() => {
      ssrDramaInFlight.delete(cacheKey);
    });

    ssrDramaInFlight.set(cacheKey, promise);
    return promise;
  };

  // L1 memory SSR cache (fresh or stale-while-revalidate)
  const memCached = ssrCache.get(cacheKey);
  if (memCached && now < memCached.expiresAt) {
    if (now >= memCached.staleAt) {
      void refreshFromUpstream().catch(() => {});
    }
    return { drama: memCached.drama, episodes: memCached.episodes };
  }

  // L2 persistent DB/API cache (`api_response_cache`)
  const dbCached = await getCachedMolaApiResponse(`ssr:drama:${cacheKey}`).catch(
    () => null
  );
  if (dbCached && dbCached.statusCode === 200) {
    try {
      const parsed = JSON.parse(dbCached.payloadJson) as {
        drama?: SsrDrama | null;
        episodes?: SsrEpisode[];
      };
      if (parsed?.drama) {
        const eps = Array.isArray(parsed.episodes) ? parsed.episodes : [];
        ssrCache.set(cacheKey, {
          staleAt: now + (dbCached.stale ? 0 : SSR_CACHE_FRESH_TTL_MS),
          expiresAt: now + SSR_CACHE_STALE_TTL_MS,
          drama: parsed.drama,
          episodes: eps,
        });
        if (dbCached.stale) {
          void refreshFromUpstream().catch(() => {});
        }
        return { drama: parsed.drama, episodes: eps };
      }
    } catch {
      // Ignore malformed cache payload
    }
  }

  if (!getMolaToken()) {
    return { drama: null, episodes: [] };
  }

  return refreshFromUpstream();
}

const IP_COUNTRY_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const IP_COUNTRY_MISS_TTL_MS = 5 * 60 * 1000;
const ipCountryCache = new Map<
  string,
  { countryCode: string | null; expiresAt: number }
>();

function extractProxyCountryCode(req: Request): string | null {
  const headerNames = [
    'cf-ipcountry',
    'x-vercel-ip-country',
    'x-appengine-country',
    'cloudfront-viewer-country',
    'x-country-code',
    'fly-client-country',
  ];
  for (const name of headerNames) {
    const raw = (req.get(name) || '').trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(raw) && raw !== 'XX' && raw !== 'T1' && raw !== 'ZZ') {
      return raw;
    }
  }
  return null;
}

function isPrivateOrLocalIp(ip: string): boolean {
  const clean = (ip || '').trim().toLowerCase();
  if (!clean) return true;
  if (
    clean === '127.0.0.1' ||
    clean === '::1' ||
    clean === '0.0.0.0' ||
    clean === 'localhost'
  ) {
    return true;
  }
  if (clean.startsWith('10.') || clean.startsWith('192.168.') || clean.startsWith('169.254.')) {
    return true;
  }
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(clean)) {
    return true;
  }
  if (clean.startsWith('fe80:') || clean.startsWith('fc') || clean.startsWith('fd')) {
    return true;
  }
  return false;
}

function mapCountryCodeToLanguage(countryCode: string | null | undefined): LanguageCode {
  return (countryCode || '').trim().toUpperCase() === 'ID' ? 'id' : 'en';
}

function setIpCountryCache(ip: string, countryCode: string | null): void {
  if (!ip) return;
  if (ipCountryCache.size >= 5000) {
    const oldest = ipCountryCache.keys().next().value;
    if (oldest) ipCountryCache.delete(oldest);
  }
  ipCountryCache.set(ip, {
    countryCode,
    expiresAt: Date.now() + (countryCode ? IP_COUNTRY_CACHE_TTL_MS : IP_COUNTRY_MISS_TTL_MS),
  });
}

async function lookupPublicIpCountryCode(ip: string): Promise<string | null> {
  if (!ip || isPrivateOrLocalIp(ip)) return null;
  const cached = ipCountryCache.get(ip);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.countryCode;
  }
  if (
    process.env.KD_DISABLE_AUTO_LISTEN === '1' ||
    Boolean(process.env.NODE_TEST_CONTEXT) ||
    process.argv.some((arg) => arg.includes('.test.'))
  ) {
    return null;
  }

  let detected: string | null = null;
  try {
    const res = await fetch(`https://api.country.is/${encodeURIComponent(ip)}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(650),
    });
    if (res.ok) {
      const data = (await res.json()) as { country?: string };
      const cc = (data?.country || '').trim().toUpperCase();
      if (/^[A-Z]{2}$/.test(cc)) {
        detected = cc;
      }
    }
  } catch {
    // Try secondary geo endpoint below
  }

  if (!detected) {
    try {
      const res = await fetch(
        `https://ipwho.is/${encodeURIComponent(ip)}?fields=success,country_code`,
        {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(650),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          success?: boolean;
          country_code?: string;
        };
        const cc = (data?.country_code || '').trim().toUpperCase();
        if (data?.success !== false && /^[A-Z]{2}$/.test(cc)) {
          detected = cc;
        }
      }
    } catch {
      // Ignore transient geo lookup timeout
    }
  }

  setIpCountryCache(ip, detected);
  return detected;
}

function detectIpGeoSync(req: Request): {
  lang: LanguageCode;
  countryCode: string | null;
  source: string;
  isLocalIp: boolean;
} {
  const proxyCountry = extractProxyCountryCode(req);
  if (proxyCountry) {
    return {
      lang: mapCountryCodeToLanguage(proxyCountry),
      countryCode: proxyCountry,
      source: 'proxy-header',
      isLocalIp: false,
    };
  }
  const ip = extractClientIpNormalized(req);
  const localIp = isPrivateOrLocalIp(ip);
  if (!localIp) {
    const cached = ipCountryCache.get(ip);
    if (cached && cached.expiresAt > Date.now() && cached.countryCode) {
      return {
        lang: mapCountryCodeToLanguage(cached.countryCode),
        countryCode: cached.countryCode,
        source: 'ip-cache',
        isLocalIp: false,
      };
    }
  }
  return {
    lang: 'id',
    countryCode: null,
    source: localIp ? 'local-fallback' : 'default-fallback',
    isLocalIp: localIp,
  };
}

async function detectIpGeoForRequest(req: Request): Promise<{
  lang: LanguageCode;
  countryCode: string | null;
  source: string;
  isLocalIp: boolean;
}> {
  const syncGeo = detectIpGeoSync(req);
  if (syncGeo.countryCode) {
    return syncGeo;
  }
  const ip = extractClientIpNormalized(req);
  if (isPrivateOrLocalIp(ip)) {
    return syncGeo;
  }
  // Never block HTML SSR for up to 1.3s on external IP geo providers:
  // race a 120ms budget while warming ipCountryCache in the background.
  const lookedUp = await Promise.race([
    lookupPublicIpCountryCode(ip),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 120)),
  ]);
  if (lookedUp) {
    return {
      lang: mapCountryCodeToLanguage(lookedUp),
      countryCode: lookedUp,
      source: 'ip-lookup',
      isLocalIp: false,
    };
  }
  return syncGeo;
}

function resolveRequestLanguage(req: Request): {
  lang: LanguageCode;
  pref: LanguagePreference;
  queryLang: LanguageCode | null;
} {
  const queryLang = normalizeLanguageCode(
    typeof req.query.lang === 'string' ? req.query.lang : null
  );
  if (queryLang) {
    return { lang: queryLang, pref: queryLang, queryLang };
  }

  const cookieData = parseCookieHeaderLanguage(req.headers.cookie);
  if (cookieData.lang && cookieData.pref !== 'auto') {
    return {
      lang: cookieData.lang,
      pref: cookieData.pref ?? cookieData.lang,
      queryLang: null,
    };
  }

  if (isBotOrAutomatedRequest(req)) {
    return {
      lang: 'id',
      pref: 'id',
      queryLang: null,
    };
  }

  if (cookieData.pref === 'auto') {
    const geo = detectIpGeoSync(req);
    return {
      lang: geo.lang,
      pref: 'auto',
      queryLang: null,
    };
  }

  return {
    lang: 'id',
    pref: 'id',
    queryLang: null,
  };
}

async function resolveRequestLanguageWithGeo(req: Request): Promise<{
  lang: LanguageCode;
  pref: LanguagePreference;
  queryLang: LanguageCode | null;
  countryCode: string | null;
  geoSource: string;
}> {
  const queryLang = normalizeLanguageCode(
    typeof req.query.lang === 'string' ? req.query.lang : null
  );
  if (queryLang) {
    return {
      lang: queryLang,
      pref: queryLang,
      queryLang,
      countryCode: null,
      geoSource: 'query',
    };
  }

  const cookieData = parseCookieHeaderLanguage(req.headers.cookie);
  if (cookieData.lang && cookieData.pref !== 'auto') {
    return {
      lang: cookieData.lang,
      pref: cookieData.pref ?? cookieData.lang,
      queryLang: null,
      countryCode: null,
      geoSource: 'cookie',
    };
  }

  if (isBotOrAutomatedRequest(req)) {
    return {
      lang: 'id',
      pref: 'id',
      queryLang: null,
      countryCode: null,
      geoSource: 'bot-default-id',
    };
  }

  if (cookieData.pref === 'auto') {
    const geo = await detectIpGeoForRequest(req);
    return {
      lang: geo.lang,
      pref: 'auto',
      queryLang: null,
      countryCode: geo.countryCode,
      geoSource: geo.source,
    };
  }

  return {
    lang: 'id',
    pref: 'id',
    queryLang: null,
    countryCode: null,
    geoSource: 'default-id',
  };
}

function applyHtmlLangTag(html: string, lang: LanguageCode): string {
  const htmlLang = getHtmlLangTag(lang);
  const htmlDir = getHtmlDirTag(lang);
  // Arabic is RTL: keep dir="rtl" on the <html> tag so the whole page
  // (including the SSR shell before React hydrates) lays out right-to-left.
  // Other languages get no dir attribute (browser default LTR).
  const applyDir = (tagHtml: string): string => {
    const withoutDir = tagHtml.replace(/\sdir="[^"]*"/i, '');
    return htmlDir === 'rtl'
      ? withoutDir.replace(/<html\b/i, '<html dir="rtl"')
      : withoutDir;
  };
  if (/<html\b[^>]*\blang="[^"]*"/i.test(html)) {
    return applyDir(
      html.replace(
        /(<html\b[^>]*\blang=")[^"]*(")/i,
        `$1${escapeHtmlAttr(htmlLang)}$2`
      )
    );
  }
  return applyDir(html.replace(/<html\b/i, `<html lang="${escapeHtmlAttr(htmlLang)}"`));
}

function buildHreflangLinksHtml(canonicalUrl: string): string {
  if (!canonicalUrl) return '';
  try {
    const alternates = buildLanguageAlternateUrls(canonicalUrl);
    return [
      `<link rel="alternate" hreflang="id" href="${escapeHtmlAttr(alternates.id)}" />`,
      `<link rel="alternate" hreflang="en" href="${escapeHtmlAttr(alternates.en)}" />`,
      `<link rel="alternate" hreflang="es" href="${escapeHtmlAttr(alternates.es)}" />`,
      `<link rel="alternate" hreflang="pt" href="${escapeHtmlAttr(alternates.pt)}" />`,
      `<link rel="alternate" hreflang="th" href="${escapeHtmlAttr(alternates.th)}" />`,
      `<link rel="alternate" hreflang="ar" href="${escapeHtmlAttr(alternates.ar)}" />`,
      `<link rel="alternate" hreflang="tl" href="${escapeHtmlAttr(alternates.tl)}" />`,
      `<link rel="alternate" hreflang="x-default" href="${escapeHtmlAttr(alternates['x-default'])}" />`,
    ].join('\n    ');
  } catch {
    return '';
  }
}

// Phase 1 i18n: rewrite same-origin <a href> links on prefixed-language
// pages to their /en/ or /es/ equivalents so visitors stay in that language
// version while browsing. Phase 2 adds /pt/, /th/, /ar/ and /tl/ the same way.
function localizeLanguageAnchorHrefs(html: string, lang: 'en' | 'es' | 'pt' | 'th' | 'ar' | 'tl'): string {
  const blockedFirstSegments = new Set([
    'api', 'watch', 'tg', 'telegram', 'spin', 'referral', 'search', 'login',
    'auth', 'admin', 'account', 'dashboard', 'watchlist', 'embed',
    '_serverFn', 'sitemaps', 'en', 'es', 'pt', 'th', 'ar', 'tl',
  ]);
  return html.replace(
    /(<a\b[^>]*?\bhref=")([^"]+)("[^>]*>)/gi,
    (whole, pre: string, href: string, post: string) => {
      if (!href.startsWith('/') && !href.startsWith('https://layar-drama.xyz')) {
        return whole;
      }
      let url: URL;
      try {
        url = new URL(href, DEFAULT_SITE_ORIGIN);
      } catch {
        return whole;
      }
      if (url.origin !== DEFAULT_SITE_ORIGIN) return whole;
      const path = url.pathname;
      if (!path || path === '/') return `${pre}/${lang}/${url.search}${url.hash}${post}`;
      const first = path.split('/').filter(Boolean)[0]?.toLowerCase() ?? '';
      if (blockedFirstSegments.has(first)) return whole;
      const last = path.split('/').filter(Boolean).pop() ?? '';
      if (/\.[a-z0-9]+$/i.test(last)) return whole;
      return `${pre}/${lang}${path}${url.search}${url.hash}${post}`;
    }
  );
}

function stripStaticSeoHeadTags(html: string): string {
  return html
    .replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, '')
    .replace(
      /<meta\b[^>]*\bname=["'](?:robots|description|keywords|twitter:[^"']+)["'][^>]*>/gi,
      ''
    )
    .replace(/<meta\b[^>]*\bproperty=["']og:[^"']+["'][^>]*>/gi, '')
    .replace(/<link\b[^>]*\brel=["']canonical["'][^>]*>/gi, '')
    .replace(
      /<link\b[^>]*\brel=["']alternate["'][^>]*\bhreflang=["'][^"']+["'][^>]*>/gi,
      ''
    )
    .replace(
      /<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi,
      ''
    );
}

const INVALID_SSR_PLACEHOLDER_SLUGS = new Set([
  'watch-drama',
  'series',
  'drama',
  'short-drama',
  'hd-movie',
  'movie',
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
  'seo-status',
]);

const LEGACY_SITEMAP_SLUG_BRAND_RE = new RegExp(
  [
    ['mo', 'la', 'tv'].join(''),
    ['ka', 'no', 'dra', 'ma'].join(''),
    ['ka', 'no', '-dra', 'ma'].join(''),
    ['hou', 'se', 'dra', 'ma'].join(''),
    ['hou', 'se', '-dra', 'ma'].join(''),
  ].join('|'),
  'i'
);

function isValidSitemapSlug(slug: string | undefined | null): boolean {
  const clean = String(slug || '').trim().toLowerCase();
  if (!clean || INVALID_SSR_PLACEHOLDER_SLUGS.has(clean)) return false;
  if (/[\s/?#\\<>%"'`]/.test(clean)) return false;
  if (
    clean.startsWith('__cleanup_tmp_') ||
    LEGACY_SITEMAP_SLUG_BRAND_RE.test(clean)
  ) {
    return false;
  }
  return true;
}

function isValidSsrDrama(
  drama: SsrDrama | null | undefined,
  episodes: SsrEpisode[] = []
): drama is SsrDrama {
  if (!drama) return false;
  const title = cleanText(drama.title);
  const bookId = cleanText(drama.bookId);
  if (!title || title.length < 2 || !bookId) return false;
  const resolvedSlug = resolveCanonicalDramaSlug({
    title,
    slug: cleanText(drama.slug),
    bookId,
    provider: drama.provider,
  });
  if (!isValidSitemapSlug(resolvedSlug)) return false;
  const hasEpisodes =
    episodes.length > 0 || (Number(drama.chapterCount) || 0) >= 1;
  const hasCoverOrDesc = Boolean(
    cleanText(drama.cover) ||
      cleanText(drama.description) ||
      cleanText(drama.seoSummaryId)
  );
  return hasEpisodes && hasCoverOrDesc;
}

function isValidSsrMovie(
  movie: Lk21DetailPayload | LookSeriesDetailPayload | null | undefined
): movie is Lk21DetailPayload | LookSeriesDetailPayload {
  if (!movie) return false;
  const title = cleanText(movie.title);
  const slug = cleanText(movie.slug);
  if (!title || title.length < 2 || !isValidSitemapSlug(slug)) return false;
  const hasImage = Boolean(
    cleanText(movie.poster || movie.cover || movie.coverHz)
  );
  if (hasImage) return true;
  const syn = cleanText(movie.synopsis || movie.description);
  if (!syn || /^Nonton streaming .+ di MolaTV\.?$/i.test(syn)) return false;
  return Array.isArray(movie.providers) && movie.providers.length > 0;
}

const ROOT_CONTAINER_RE =
  /<div\s+id=["']root["']\s*>[\s\S]*?<\/div>(?=\s*(?:<script\b|<\/body>|<!--))/i;

function injectRootSsrMarkup(html: string, innerHtml: string): string {
  if (!innerHtml) return html;
  if (ROOT_CONTAINER_RE.test(html)) {
    return html.replace(ROOT_CONTAINER_RE, `<div id="root">${innerHtml}</div>`);
  }
  return html.replace(
    /<div\s+id=["']root["']\s*>\s*<\/div>/i,
    `<div id="root">${innerHtml}</div>`
  );
}


interface SsrRelatedLink {
  title: string;
  slug: string;
  provider: string;
  bookId?: string;
  cover?: string;
  description?: string;
  chapterCount?: number;
  tags?: string[];
  isVip?: boolean;
}

const SSR_CATALOG_PAGE_SIZE = 72;

function parseSsrPageParam(rawPage: unknown): number {
  const parsed = Math.floor(Number(rawPage));
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return Math.min(500, parsed);
}

function buildSsrPageHref(baseUrlPath: string, page: number): string {
  const cleanBase = baseUrlPath.startsWith('/') ? baseUrlPath : `/${baseUrlPath}`;
  return page <= 1
    ? `${DEFAULT_SITE_ORIGIN}${cleanBase}`
    : `${DEFAULT_SITE_ORIGIN}${cleanBase}?page=${page}`;
}

function buildHeadPrevNextLinks(
  baseUrlPath: string,
  currentPage: number,
  totalItems: number,
  pageSize: number
): string {
  const totalPages = Math.max(1, Math.ceil(totalItems / Math.max(1, pageSize)));
  const links: string[] = [];
  if (currentPage > 1) {
    links.push(
      `    <link rel="prev" href="${escapeHtmlAttr(buildSsrPageHref(baseUrlPath, currentPage - 1))}" />`
    );
  }
  if (currentPage < totalPages) {
    links.push(
      `    <link rel="next" href="${escapeHtmlAttr(buildSsrPageHref(baseUrlPath, currentPage + 1))}" />`
    );
  }
  return links.join('\n');
}

function buildSsrPaginationHtml(
  baseUrlPath: string,
  currentPage: number,
  totalItems: number,
  pageSize: number,
  ssrLang: LanguageCode
): string {
  const totalPages = Math.max(1, Math.ceil(totalItems / Math.max(1, pageSize)));
  if (totalPages <= 1 && currentPage <= 1) return '';
  const isId = ssrLang === 'id';
  const prevLabel = isId ? 'Halaman Sebelumnya' : 'Previous Page';
  const nextLabel = isId ? 'Halaman Berikutnya' : 'Next Page';
  const navLabel = isId ? 'Paginasi Katalog' : 'Catalog Pagination';
  const pageLabel = (p: number) => (isId ? `Halaman ${p}` : `Page ${p}`);

  const parts: string[] = [];
  if (currentPage > 1) {
    parts.push(
      `<a rel="prev" href="${escapeHtmlAttr(buildSsrPageHref(baseUrlPath, currentPage - 1))}">${escapeHtmlAttr(prevLabel)}</a>`
    );
  }
  const pageNumbers = new Set<number>([1]);
  for (
    let p = Math.max(1, currentPage - 2);
    p <= Math.min(totalPages, currentPage + 2);
    p++
  ) {
    pageNumbers.add(p);
  }
  if (totalPages > 1) pageNumbers.add(totalPages);
  const sortedPages = Array.from(pageNumbers).sort((a, b) => a - b);
  for (const p of sortedPages) {
    if (p === currentPage) {
      parts.push(`<span aria-current="page">${escapeHtmlAttr(pageLabel(p))}</span>`);
    } else {
      parts.push(
        `<a href="${escapeHtmlAttr(buildSsrPageHref(baseUrlPath, p))}">${escapeHtmlAttr(pageLabel(p))}</a>`
      );
    }
  }
  if (currentPage < totalPages) {
    parts.push(
      `<a rel="next" href="${escapeHtmlAttr(buildSsrPageHref(baseUrlPath, currentPage + 1))}">${escapeHtmlAttr(nextLabel)}</a>`
    );
  }
  return `<nav aria-label="${escapeHtmlAttr(navLabel)}">${parts.join(' · ')}</nav>`;
}

function injectDramaSeoIntoHtml(
  html: string,
  origin: string,
  bookId: string,
  drama: SsrDrama,
  episodes: SsrEpisode[],
  _ssrLang: LanguageCode = 'id',
  _pref: LanguagePreference = 'auto',
  episodeNumber = 1,
  explicitQueryLang: LanguageCode | null = null,
  isWatchRoute = false,
  relatedItems: SsrRelatedLink[] = []
): string {
  const brandOrigin = DEFAULT_SITE_ORIGIN;
  const safeEp = Math.max(1, Math.floor(Number(episodeNumber) || 1));
  const rawDramaSlug = cleanText(drama.slug).toLowerCase();
  const slug =
    drama.authoritativeSlug &&
    rawDramaSlug &&
    isValidSitemapSlug(rawDramaSlug) &&
    !hasStrictLegacyProviderIdSuffix(rawDramaSlug)
      ? rawDramaSlug
      : resolveCanonicalDramaSlug({
          title: drama.title,
          slug: cleanText(drama.slug),
          bookId: drama.bookId || bookId,
          provider: drama.provider,
        });
  const encodedSlug = encodeURIComponent(slug);
  const provSlug = getProviderRouteSlug(drama.provider);
  const effectiveLangEarly = explicitQueryLang ?? _ssrLang;
  const canonicalPath = `${effectiveLangEarly === 'id' ? '' : `/${effectiveLangEarly}`}/${provSlug}/detail/${encodedSlug}`;
  const canonicalUrlHint = `${brandOrigin}${canonicalPath}`;
  const watchPath = `/${provSlug}/watch/${encodedSlug}${safeEp > 1 ? `?ep=${safeEp}` : ''}`;
  const verifiedEpCount =
    episodes.length > 0
      ? episodes.length
      : typeof drama.chapterCount === 'number' &&
          Number.isFinite(drama.chapterCount) &&
          drama.chapterCount > 0
        ? Math.floor(drama.chapterCount)
        : 0;
  const effectiveLang = explicitQueryLang ?? _ssrLang;
  const isId = effectiveLang === 'id';
  const activeEpisode = episodes.find((ep) => Number(ep.episodeNumber) === safeEp);
  const cleanedSummary = cleanSynopsis(drama.seoSummaryId);
  const cleanedRawSynopsis = cleanSynopsis(drama.description);
  const sanitizedRawDescription = cleanSeoDescription(drama.description);

  const dramaMetaInput: DramaMetaInput = {
    bookId: drama.bookId || bookId,
    title: drama.title,
    slug,
    authoritativeSlug: drama.authoritativeSlug,
    provider: drama.provider,
    cover: drama.cover,
    description: cleanedRawSynopsis || drama.description,
    seoSummaryId: cleanedSummary || drama.seoSummaryId,
    seoDisambiguator: drama.seoDisambiguator,
    tags: drama.tags,
    subtitle: drama.subtitle,
    subtitles: drama.subtitles,
    hasSubIndo: drama.hasSubIndo,
    status: drama.status,
    chapterCount: verifiedEpCount > 0 ? verifiedEpCount : undefined,
    episodes,
    year: drama.year,
    area: drama.area,
    director: drama.director,
    protagonist: drama.protagonist,
    mediaType: 'drama',
    lang: effectiveLang,
  };

  const built = buildDramaMetaTags(dramaMetaInput, canonicalUrlHint);
  const pageCanonicalUrl = built.canonicalUrl;
  const pageCanonicalPath = pageCanonicalUrl.replace(/^https?:\/\/[^/]+/, '');
  const hasVerifiedSub = Boolean(built.subtitle);
  const validatedPosterUrl = built.imageUrl;

  const { seriesDescription, episodeDescription } =
    resolveDramaSeoDescriptionFields({
      title: drama.title,
      providerName: drama.provider,
      rawDescription: cleanedRawSynopsis || cleanedSummary || built.description,
      episodeNumber: safeEp,
      episodeCount: Math.max(1, verifiedEpCount),
      episodeTitle: activeEpisode?.title,
      isMovie: false,
      lang: effectiveLang,
      tags: built.genre,
    });
  const disambiguator = cleanSeoDescription(drama.seoDisambiguator || '');
  const titleWithDisambig =
    disambiguator &&
    !drama.title.toLowerCase().includes(disambiguator.toLowerCase())
      ? `${drama.title} (${disambiguator})`
      : drama.title;
  const browserPosterUrl =
    toBrowserPosterUrl(drama.cover || '', drama.provider, {
      bookId: drama.bookId || bookId,
    }) ||
    validatedPosterUrl ||
    '';
  const normalizedDrama: SsrDrama = {
    ...drama,
    slug,
    cover: browserPosterUrl,
    description: cleanedRawSynopsis || built.description,
    ...(typeof drama.rating === 'number' && drama.rating > 0
      ? { rating: drama.rating }
      : { rating: undefined }),
  };

  const isWatchOrEpisodeView = isWatchRoute || safeEp > 1;
  const keywordsList = [
    drama.title,
    ...(hasVerifiedSub
      ? [
          isId ? `Nonton ${drama.title} Sub Indo` : `${drama.title} Sub Indo`,
          isId ? `Streaming ${drama.title} Subtitle Indonesia` : `Watch ${drama.title} with Indonesian Subtitles`,
        ]
      : [
          isId ? `Sinopsis ${drama.title}` : `${drama.title} Synopsis`,
          isId ? `Nonton ${drama.title} HD` : `Watch ${drama.title} Online`,
        ]),
    'LayarDrama',
    built.provider,
    ...built.genre,
    ...(drama.protagonist
      ? drama.protagonist.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 2)
      : []),
  ].filter(Boolean);

  const meta = generateMetadata({
    page: 'drama',
    lang: effectiveLang,
    origin: brandOrigin,
    pathname: pageCanonicalPath,
    title: isWatchOrEpisodeView ? titleWithDisambig : drama.title,
    description: isWatchOrEpisodeView
      ? episodeDescription
      : sanitizedRawDescription || undefined,
    status: drama.status,
    providerName: drama.provider,
    episodeCount: built.episodeCount ?? undefined,
    episodeNumber: isWatchOrEpisodeView ? safeEp : undefined,
    episodeTitle: isWatchOrEpisodeView ? activeEpisode?.title : undefined,
    tags: built.genre,
    hasVerifiedSubIndo: hasVerifiedSub,
    protagonist: drama.protagonist,
    director: drama.director,
    year: drama.year,
    area: drama.area,
    keywords: keywordsList,
    image: validatedPosterUrl || undefined,
    imageAlt: built.imageAlt || undefined,
    directImageUrl: Boolean(validatedPosterUrl),
  });

  const pageTitle = meta.title;
  const desc = meta.description;
  const keywords = meta.keywords;

  const jsonLd = buildDramaJsonLd(
    dramaMetaInput,
    episodes,
    brandOrigin,
    isWatchOrEpisodeView ? safeEp : 1,
    effectiveLang
  );

  const ogType = isWatchOrEpisodeView ? 'video.episode' : 'video.other';
  const fallbackSocialImg = `${brandOrigin}${DEFAULT_OG_IMAGE_PATH}`;
  const effectiveOgImageUrl = validatedPosterUrl || fallbackSocialImg;
  const effectiveOgAlt = built.imageAlt || `Poster ${drama.title} | LayarDrama`;
  const imageHeadBlock = `
    <meta property="og:image" content="${escapeHtmlAttr(effectiveOgImageUrl)}" />
    <meta property="og:image:secure_url" content="${escapeHtmlAttr(effectiveOgImageUrl.replace(/^http:\/\//i, 'https://'))}" />
    <meta property="og:image:type" content="image/jpeg" />${
      validatedPosterUrl
        ? ''
        : `
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />`
    }
    <meta property="og:image:alt" content="${escapeHtmlAttr(effectiveOgAlt)}" />`;
  const twitterImageHeadLine = `\n    <meta name="twitter:image" content="${escapeHtmlAttr(effectiveOgImageUrl)}" />`;

  const seoHeadBlock = `
    <title>${escapeHtmlAttr(pageTitle)}</title>
    <meta name="description" content="${escapeHtmlAttr(desc)}" />
    <meta name="keywords" content="${escapeHtmlAttr(keywords)}" />
    <meta name="robots" content="${isWatchRoute ? 'noindex, nofollow' : 'index, follow, max-image-preview:large'}" />
    <link rel="canonical" href="${escapeHtmlAttr(pageCanonicalUrl)}" />
${isWatchRoute ? '' : buildHreflangLinksHtml(pageCanonicalUrl)}
    <meta property="og:type" content="${ogType}" />
    <meta property="og:site_name" content="LayarDrama" />
    <meta property="og:locale" content="${escapeHtmlAttr(meta.ogLocale)}" />
    <meta property="og:title" content="${escapeHtmlAttr(pageTitle)}" />
    <meta property="og:description" content="${escapeHtmlAttr(desc)}" />
    <meta property="og:url" content="${escapeHtmlAttr(pageCanonicalUrl)}" />${imageHeadBlock}
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtmlAttr(pageTitle)}" />
    <meta name="twitter:description" content="${escapeHtmlAttr(desc)}" />
    <meta name="twitter:url" content="${escapeHtmlAttr(pageCanonicalUrl)}" />${twitterImageHeadLine}
    <script type="application/ld+json" id="layar-drama-jsonld">${serializeSafeJsonLd(
      jsonLd
    )}</script>
    <script>window.__INITIAL_DRAMA__=${JSON.stringify({
      bookId,
      drama: normalizedDrama,
      episodes,
      related: relatedItems,
    }).replace(/<\/script>/gi, '<\\/script>')};</script>
  `;

  const dramaSsrLabels: Record<
    LanguageCode,
    {
      home: string;
      related: string;
      episodesUnit: string;
      epDuration: string;
      cast: string;
      genres: string;
      synopsisHeading: string;
      watchEp: string;
      episodesTitle: string;
      explore: string;
      providers: string;
      movies: string;
    }
  > = {
    id: {
      home: 'Beranda',
      related: 'Rekomendasi Drama & Film Terkait',
      episodesUnit: 'Episode',
      epDuration: '~1-2 mnt/ep',
      cast: 'Pemeran',
      genres: 'Genre',
      synopsisHeading: 'Sinopsis & Informasi Episode',
      watchEp: `Tonton Episode ${safeEp}`,
      episodesTitle: 'Daftar Episode',
      explore: 'Jelajahi Drama',
      providers: 'Direktori Provider',
      movies: 'Film HD',
    },
    en: {
      home: 'Home',
      related: 'Related Dramas & Movies',
      episodesUnit: 'Episodes',
      epDuration: '~1-2 min/ep',
      cast: 'Cast',
      genres: 'Genres',
      synopsisHeading: 'Synopsis & Episodes',
      watchEp: `Watch Episode ${safeEp}`,
      episodesTitle: 'Episodes',
      explore: 'Explore Dramas',
      providers: 'All Providers',
      movies: 'HD Movies',
    },
    cn: {
      home: '首页',
      related: '相关推荐短剧与电影',
      episodesUnit: '集',
      epDuration: '~1-2 分钟/集',
      cast: '主演',
      genres: '类型',
      synopsisHeading: '剧情简介',
      watchEp: `观看第 ${safeEp} 集`,
      episodesTitle: '剧集列表',
      explore: '探索短剧',
      providers: '片源平台',
      movies: '高清电影',
    },
    vi: {
      home: 'Trang chủ',
      related: 'Phim & Phim ngắn Liên quan',
      episodesUnit: 'Tập',
      epDuration: '~1-2 phút/tập',
      cast: 'Diễn viên',
      genres: 'Thể loại',
      synopsisHeading: 'Tóm tắt nội dung',
      watchEp: `Xem Tập ${safeEp}`,
      episodesTitle: 'Danh sách Tập',
      explore: 'Khám phá Phim',
      providers: 'Tất cả Nguồn phim',
      movies: 'Phim Lẻ HD',
    },
    es: {
      home: 'Inicio',
      related: 'Dramas y Películas Relacionadas',
      episodesUnit: 'Episodios',
      epDuration: '~1-2 min/ep',
      cast: 'Reparto',
      genres: 'Géneros',
      synopsisHeading: 'Sinopsis',
      watchEp: `Ver Episodio ${safeEp}`,
      episodesTitle: 'Episodios',
      explore: 'Explorar Dramas',
      providers: 'Todas las Plataformas',
      movies: 'Películas HD',
    },
    pt: {
      home: 'Início',
      related: 'Dramas e Filmes Relacionados',
      episodesUnit: 'Episódios',
      epDuration: '~1-2 min/ep',
      cast: 'Elenco',
      genres: 'Gêneros',
      synopsisHeading: 'Sinopse',
      watchEp: `Assistir Episódio ${safeEp}`,
      episodesTitle: 'Episódios',
      explore: 'Explorar Dramas',
      providers: 'Todas as Plataformas',
      movies: 'Filmes HD',
    },
    ko: {
      home: '홈',
      related: '관련 숏드라마 및 영화',
      episodesUnit: '화',
      epDuration: '~1-2분/화',
      cast: '출연',
      genres: '장르',
      synopsisHeading: '줄거리',
      watchEp: `${safeEp}화 시청`,
      episodesTitle: '에피소드 목록',
      explore: '드라마 탐색',
      providers: '전체 플랫폼',
      movies: 'HD 영화',
    },
    ja: {
      home: 'ホーム',
      related: '関連ショートドラマ＆映画',
      episodesUnit: '話',
      epDuration: '約1〜2分/話',
      cast: '出演',
      genres: 'ジャンル',
      synopsisHeading: 'あらすじ',
      watchEp: `第${safeEp}話を視聴`,
      episodesTitle: 'エピソード一覧',
      explore: 'ドラマを探す',
      providers: '配信元一覧',
      movies: 'HD映画',
    },
    th: {
      home: 'หน้าแรก',
      related: 'ซีรีส์และภาพยนตร์ที่เกี่ยวข้อง',
      episodesUnit: 'ตอน',
      epDuration: '~1-2 นาที/ตอน',
      cast: 'นักแสดง',
      genres: 'แนวเรื่อง',
      synopsisHeading: 'เรื่องย่อ',
      watchEp: `ดูตอนที่ ${safeEp}`,
      episodesTitle: 'รายการตอน',
      explore: 'สำรวจซีรีส์',
      providers: 'แพลตฟอร์มทั้งหมด',
      movies: 'หนัง HD',
    },
    ar: {
      home: 'الرئيسية',
      related: 'درامات وأفلام ذات صلة',
      episodesUnit: 'حلقة',
      epDuration: '~1-2 دقيقة/الحلقة',
      cast: 'طاقم التمثيل',
      genres: 'الأنواع',
      synopsisHeading: 'الملخص',
      watchEp: `شاهد الحلقة ${safeEp}`,
      episodesTitle: 'قائمة الحلقات',
      explore: 'استكشف الدراما',
      providers: 'كل المنصات',
      movies: 'أفلام HD',
    },
    ms: {
      home: 'Utama',
      related: 'Drama & Filem Berkaitan',
      episodesUnit: 'Episod',
      epDuration: '~1-2 min/ep',
      cast: 'Pelakon',
      genres: 'Genre',
      synopsisHeading: 'Sinopsis',
      watchEp: `Tonton Episod ${safeEp}`,
      episodesTitle: 'Senarai Episod',
      explore: 'Teroka Drama',
      providers: 'Semua Platform',
      movies: 'Filem HD',
    },
    tl: {
      home: 'Tahanan',
      related: 'Kaugnay na Dramas at Pelikula',
      episodesUnit: 'Episodes',
      epDuration: '~1-2 min/ep',
      cast: 'Mga Artista',
      genres: 'Mga Genre',
      synopsisHeading: 'Buod',
      watchEp: `Panoorin Episode ${safeEp}`,
      episodesTitle: 'Mga Episode',
      explore: 'Mag-explore ng Drama',
      providers: 'Lahat ng Platform',
      movies: 'HD Pelikula',
    },
  };
  const dLabels = dramaSsrLabels[effectiveLang] || dramaSsrLabels.en;

  const ssrTagLinks = (
    built.genre.length > 0 ? built.genre.slice(0, 8) : []
  )
    .map((tg) => {
      const tSlug = slugifyTitle(tg);
      if (!tSlug) return '';
      return `<a href="${brandOrigin}/genre/${encodeURIComponent(tSlug)}">${escapeHtmlAttr(tg)}</a>`;
    })
    .filter(Boolean)
    .join(' · ');

  const summaryCast = drama.protagonist
    ? drama.protagonist
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined;
  const dramaSummaryInput = {
    title: drama.title,
    slug,
    providerName: drama.provider,
    description: cleanedRawSynopsis,
    genres: built.genre,
    episodeCount: verifiedEpCount > 0 ? verifiedEpCount : undefined,
    status: drama.status,
    year: drama.year,
    area: drama.area,
    director: drama.director,
    cast: summaryCast,
    isMovie: false,
    hasVerifiedSubIndo: hasVerifiedSub,
  };
  const needsIdContextSummary =
    isId &&
    (isPredominantlyEnglishDramaMetadata({
      title: drama.title,
      description: cleanedRawSynopsis,
      tags: built.genre,
      protagonist: drama.protagonist,
      area: drama.area,
    }) ||
      (!cleanedRawSynopsis && Boolean(cleanedSummary)));
  const generatedIdSummary = needsIdContextSummary
    ? buildUniqueIndonesianDetailSummary(dramaSummaryInput)
    : null;
  const idContextSummary = needsIdContextSummary
    ? cleanedSummary
      ? {
          heading:
            generatedIdSummary?.heading ||
            `Ringkasan & Info Drama ${drama.title}`,
          paragraphs: cleanedSummary
            .split(/\n{2,}/)
            .map((p) => p.trim())
            .filter(Boolean),
        }
      : generatedIdSummary
    : null;
  const enContextSummary = !isId
    ? buildUniqueEnglishDetailSummary(dramaSummaryInput)
    : null;
  const ssrIdSummaryHtml = idContextSummary
    ? `<section class="kd-id-summary" aria-label="Ringkasan Bahasa Indonesia"><h2>${escapeHtmlAttr(
        idContextSummary.heading
      )}</h2>${idContextSummary.paragraphs
        .map((p) => `<p>${escapeHtmlAttr(p)}</p>`)
        .join('')}</section>`
    : enContextSummary
      ? `<section class="kd-context-summary" aria-label="Contextual Summary"><h2>${escapeHtmlAttr(
          enContextSummary.heading
        )}</h2>${enContextSummary.paragraphs
          .map((p) => `<p>${escapeHtmlAttr(p)}</p>`)
          .join('')}</section>`
      : '';
  const ssrEpisodeNumbers =
    episodes.length > 0
      ? episodes.slice(0, 100).map((ep) => ({
          num: Number(ep.episodeNumber) || 1,
          label: ep.title || `Episode ${Number(ep.episodeNumber) || 1}`,
        }))
      : verifiedEpCount > 0
        ? Array.from({ length: Math.min(100, verifiedEpCount) }, (_, idx) => ({
            num: idx + 1,
            label: `Episode ${idx + 1}`,
          }))
        : [];
  const ssrEpisodeLinks = ssrEpisodeNumbers
    .map(
      (ep) =>
        `<li><a href="${brandOrigin}/${provSlug}/watch/${encodedSlug}?ep=${ep.num}">${escapeHtmlAttr(ep.label)}</a></li>`
    )
    .join('');
  const ssrRelatedLinksHtml =
    relatedItems.length > 0
      ? `<section aria-label="${escapeHtmlAttr(dLabels.related)}"><h2>${escapeHtmlAttr(dLabels.related)}</h2><ul>${relatedItems
          .map((item) => {
            const rProvSlug = getProviderRouteSlug(item.provider);
            const rSlug = encodeURIComponent(item.slug);
            return `<li><a href="${brandOrigin}/${rProvSlug}/detail/${rSlug}">${escapeHtmlAttr(item.title)}</a></li>`;
          })
          .join('')}</ul></section>`
      : '';

  const ssrMetaDuration = cleanText(drama.duration);
  const ssrMetaLine = [
    `<a href="${brandOrigin}/provider/${provSlug}">${escapeHtmlAttr(drama.provider)}</a>`,
    ...(verifiedEpCount > 0 ? [`${verifiedEpCount} ${escapeHtmlAttr(dLabels.episodesUnit)}`] : []),
    ...(drama.status ? [escapeHtmlAttr(drama.status)] : []),
    ...(ssrMetaDuration ? [escapeHtmlAttr(ssrMetaDuration)] : []),
    ...(built.subtitle ? [escapeHtmlAttr(built.subtitle)] : []),
  ].join(' · ');

  const ssrPosterAlt = buildDescriptivePosterAlt(drama.title, {
    providerName: drama.provider,
    isMovie: false,
  });
  const ssrPosterSrc = browserPosterUrl || validatedPosterUrl || '';
  const ssrPosterHtml = ssrPosterSrc
    ? `<img itemprop="image" src="${escapeHtmlAttr(ssrPosterSrc)}" alt="${escapeHtmlAttr(ssrPosterAlt)}" width="360" height="540" />`
    : '';
  const ssrEpisodesSectionHtml =
    ssrEpisodeLinks
      ? `<section aria-label="${escapeHtmlAttr(dLabels.episodesTitle)}">
        <h2>${escapeHtmlAttr(dLabels.episodesTitle)}${verifiedEpCount > 0 ? ` (${verifiedEpCount})` : ''}</h2>
        <ul>${ssrEpisodeLinks}</ul>
      </section>`
      : '';

  const ssrDramaRootHtml = `<main class="max-w-5xl mx-auto px-4 py-8 text-[#FAFAFA]">
    <nav aria-label="Breadcrumb"><a href="${brandOrigin}/">${escapeHtmlAttr(dLabels.home)}</a> / <a href="${brandOrigin}/provider/${provSlug}">${escapeHtmlAttr(formatProviderDisplayName(drama.provider))}</a> / <span>${escapeHtmlAttr(drama.title)}</span></nav>
    <article itemscope itemtype="https://schema.org/TVSeries">
      ${ssrPosterHtml}
      <h1 itemprop="name">${escapeHtmlAttr(drama.title)}</h1>
      <p>${ssrMetaLine}</p>
      ${drama.protagonist ? `<p>${escapeHtmlAttr(dLabels.cast)}: ${escapeHtmlAttr(drama.protagonist)}</p>` : ''}
      ${ssrTagLinks ? `<p>${escapeHtmlAttr(dLabels.genres)}: ${ssrTagLinks}</p>` : ''}
      <h2>${escapeHtmlAttr(dLabels.synopsisHeading)}</h2>
      <p itemprop="description">${escapeHtmlAttr(cleanedRawSynopsis || seriesDescription)}</p>
      ${ssrIdSummaryHtml}
      <p><a href="${brandOrigin}${escapeHtmlAttr(watchPath)}">${escapeHtmlAttr(dLabels.watchEp)}</a>${
        verifiedEpCount > safeEp
          ? ` · <a href="${brandOrigin}/${provSlug}/watch/${encodedSlug}?ep=${safeEp + 1}">${
              isId
                ? `Episode Berikutnya: Episode ${safeEp + 1}`
                : `Next Episode: Episode ${safeEp + 1}`
            }</a>`
          : ''
      }</p>
      ${ssrEpisodesSectionHtml}
      ${ssrRelatedLinksHtml}
      <nav aria-label="Catalog Navigation"><a href="${brandOrigin}/latest">${isId ? 'Rilis Terbaru' : 'Latest Releases'}</a> · <a href="${brandOrigin}/explore">${escapeHtmlAttr(dLabels.explore)}</a> · <a href="${brandOrigin}/trending">Trending</a> · <a href="${brandOrigin}/providers">${escapeHtmlAttr(dLabels.providers)}</a> · <a href="${brandOrigin}/provider/${provSlug}">${escapeHtmlAttr(drama.provider)}</a> · <a href="${brandOrigin}/movies">${escapeHtmlAttr(dLabels.movies)}</a></nav>
    </article>
  </main>`;

  const withHead = applyHtmlLangTag(stripStaticSeoHeadTags(html), effectiveLang).replace(
    '</head>',
    `${seoHeadBlock}\n  </head>`
  );
  return injectRootSsrMarkup(withHead, ssrDramaRootHtml);
}

function injectNotFoundSeoIntoHtml(
  html: string,
  _origin: string,
  pathname: string,
  kind: 'drama' | 'movie' | 'provider' = 'drama',
  ssrLang: LanguageCode = 'id',
  popularDramas: Popular404Link[] = []
): string {
  const notFoundCopy: Record<
    LanguageCode,
    {
      movieHeading: string;
      providerHeading: string;
      dramaHeading: string;
      providerMsg: string;
      titleMsg: string;
      home: string;
      explore: string;
      providers: string;
      movies: string;
    }
  > = {
    id: {
      movieHeading: 'Film atau Serial Tidak Ditemukan',
      providerHeading: 'Provider Tidak Ditemukan',
      dramaHeading: 'Drama Tidak Ditemukan',
      providerMsg: 'Maaf, halaman provider yang Anda cari tidak tersedia di katalog LayarDrama.',
      titleMsg: 'Maaf, judul yang Anda cari tidak tersedia atau datanya kosong di katalog LayarDrama.',
      home: 'Beranda',
      explore: 'Jelajahi Drama',
      providers: 'Daftar Provider',
      movies: 'Daftar Film',
    },
    en: {
      movieHeading: 'Movie or Series Not Found',
      providerHeading: 'Provider Not Found',
      dramaHeading: 'Drama Not Found',
      providerMsg: 'Sorry, the requested provider page could not be found in the LayarDrama directory.',
      titleMsg: 'Sorry, the requested title could not be found or is no longer available in the LayarDrama catalog.',
      home: 'Home',
      explore: 'Explore Dramas',
      providers: 'All Providers',
      movies: 'Browse Movies',
    },
    cn: {
      movieHeading: '未找到电影或剧集',
      providerHeading: '未找到片源平台',
      dramaHeading: '未找到短剧',
      providerMsg: '抱歉，LayarDrama 目录中未找到您请求的片源平台页面。',
      titleMsg: '抱歉，您查找的作品在 LayarDrama 片库中不存在或已下线。',
      home: '首页',
      explore: '探索短剧',
      providers: '片源平台',
      movies: '高清电影',
    },
    vi: {
      movieHeading: 'Không tìm thấy phim hoặc series',
      providerHeading: 'Không tìm thấy nhà cung cấp',
      dramaHeading: 'Không tìm thấy phim ngắn',
      providerMsg: 'Rất tiếc, trang nhà cung cấp bạn yêu cầu không tồn tại trên LayarDrama.',
      titleMsg: 'Rất tiếc, tác phẩm bạn tìm kiếm hiện không có trong danh mục LayarDrama.',
      home: 'Trang chủ',
      explore: 'Khám phá Phim',
      providers: 'Tất cả Nguồn',
      movies: 'Xem Phim Lẻ',
    },
    es: {
      movieHeading: 'Película o Serie No Encontrada',
      providerHeading: 'Plataforma No Encontrada',
      dramaHeading: 'Drama No Encontrado',
      providerMsg: 'Lo sentimos, la plataforma solicitada no se encontró en el directorio de LayarDrama.',
      titleMsg: 'Lo sentimos, el título solicitado no está disponible en el catálogo de LayarDrama.',
      home: 'Inicio',
      explore: 'Explorar Dramas',
      providers: 'Plataformas',
      movies: 'Ver Películas',
    },
    pt: {
      movieHeading: 'Filme ou Série Não Encontrado',
      providerHeading: 'Plataforma Não Encontrada',
      dramaHeading: 'Drama Não Encontrado',
      providerMsg: 'Desculpe, a página da plataforma solicitada não foi encontrada no diretório do LayarDrama.',
      titleMsg: 'Desculpe, o título solicitado não está disponível no catálogo do LayarDrama.',
      home: 'Início',
      explore: 'Explorar Dramas',
      providers: 'Plataformas',
      movies: 'Ver Filmes',
    },
    ko: {
      movieHeading: '영화 또는 시리즈를 찾을 수 없습니다',
      providerHeading: '플랫폼을 찾을 수 없습니다',
      dramaHeading: '드라마를 찾을 수 없습니다',
      providerMsg: '요청하신 플랫폼 페이지를 LayarDrama 디렉터리에서 찾을 수 없습니다.',
      titleMsg: '요청하신 작품을 LayarDrama 카탈로그에서 찾을 수 없습니다.',
      home: '홈',
      explore: '드라마 탐색',
      providers: '전체 플랫폼',
      movies: '영화 보기',
    },
    ja: {
      movieHeading: '映画またはシリーズが見つかりません',
      providerHeading: '配信元が見つかりません',
      dramaHeading: 'ドラマが見つかりません',
      providerMsg: 'お探しの配信元ページは LayarDrama ディレクトリに見つかりませんでした。',
      titleMsg: 'お探しの作品は LayarDrama カタログに存在しないか終了しました。',
      home: 'ホーム',
      explore: 'ドラマを探す',
      providers: '配信元一覧',
      movies: '映画を見る',
    },
    th: {
      movieHeading: 'ไม่พบภาพยนตร์หรือซีรีส์',
      providerHeading: 'ไม่พบแพลตฟอร์ม',
      dramaHeading: 'ไม่พบมินิซีรีส์',
      providerMsg: 'ขออภัย ไม่พบหน้าแพลตฟอร์มที่คุณต้องการในระบบของ LayarDrama',
      titleMsg: 'ขออภัย ไม่พบเรื่องที่คุณค้นหาหรือข้อมูลไม่พร้อมใช้งานบน LayarDrama',
      home: 'หน้าแรก',
      explore: 'สำรวจซีรีส์',
      providers: 'แพลตฟอร์มทั้งหมด',
      movies: 'ดูภาพยนตร์',
    },
    ar: {
      movieHeading: 'الفيلم أو المسلسل غير موجود',
      providerHeading: 'المنصة غير موجودة',
      dramaHeading: 'الدراما القصيرة غير موجودة',
      providerMsg: 'عذرًا، صفحة المنصة المطلوبة غير موجودة في دليل LayarDrama',
      titleMsg: 'عذرًا، العمل الذي تبحث عنه غير موجود أو بياناته غير متاحة على LayarDrama',
      home: 'الرئيسية',
      explore: 'استكشف الدراما',
      providers: 'كل المنصات',
      movies: 'شاهد الأفلام',
    },
    ms: {
      movieHeading: 'Filem atau Siri Tidak Ditemui',
      providerHeading: 'Platform Tidak Ditemui',
      dramaHeading: 'Drama Tidak Ditemui',
      providerMsg: 'Maaf, halaman platform yang diminta tidak ditemui dalam direktori LayarDrama.',
      titleMsg: 'Maaf, tajuk yang diminta tidak ditemui dalam katalog LayarDrama.',
      home: 'Utama',
      explore: 'Teroka Drama',
      providers: 'Semua Platform',
      movies: 'Layari Filem',
    },
    tl: {
      movieHeading: 'Hindi Nahanap ang Pelikula o Serye',
      providerHeading: 'Hindi Nahanap ang Platform',
      dramaHeading: 'Hindi Nahanap ang Drama',
      providerMsg: 'Paumanhin, hindi nahanap ang hiniling na platform sa direktoryo ng LayarDrama.',
      titleMsg: 'Paumanhin, hindi nahanap ang pamagat sa katalogo ng LayarDrama.',
      home: 'Tahanan',
      explore: 'Mag-explore',
      providers: 'Lahat ng Platform',
      movies: 'Mga Pelikula',
    },
  };
  const nf = notFoundCopy[ssrLang] || notFoundCopy.id;
  const heading =
    kind === 'movie'
      ? nf.movieHeading
      : kind === 'provider'
      ? nf.providerHeading
      : nf.dramaHeading;
  const message = kind === 'provider' ? nf.providerMsg : nf.titleMsg;
  const pageTitle = `404 — ${heading} | LayarDrama`;
  const cleanPath = pathname.startsWith('/') ? pathname : `/${pathname}`;

  const nfOgImage = `${DEFAULT_SITE_ORIGIN}${DEFAULT_OG_IMAGE_PATH}`;
  const seoHeadBlock = `
    <title>${escapeHtmlAttr(pageTitle)}</title>
    <meta name="description" content="${escapeHtmlAttr(message)}" />
    <meta name="robots" content="noindex, nofollow" />
    <meta property="og:site_name" content="LayarDrama" />
    <meta property="og:locale" content="${escapeHtmlAttr(getOgLocaleTag(ssrLang))}" />
    <meta property="og:type" content="website" />
    <meta property="og:title" content="${escapeHtmlAttr(pageTitle)}" />
    <meta property="og:description" content="${escapeHtmlAttr(message)}" />
    <meta property="og:image" content="${escapeHtmlAttr(nfOgImage)}" />
    <meta property="og:image:secure_url" content="${escapeHtmlAttr(nfOgImage)}" />
    <meta property="og:image:type" content="image/jpeg" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${escapeHtmlAttr(pageTitle)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtmlAttr(pageTitle)}" />
    <meta name="twitter:description" content="${escapeHtmlAttr(message)}" />
    <meta name="twitter:image" content="${escapeHtmlAttr(nfOgImage)}" />
    <script>window.__INITIAL_NOT_FOUND__=${JSON.stringify({
      pathname: cleanPath,
      kind,
    }).replace(/<\/script>/gi, '<\\/script>')};</script>
  `;

  const popular404Section = buildPopularDramas404Section(
    popularDramas,
    ssrLang,
    DEFAULT_SITE_ORIGIN
  );
  const notFoundBodyHtml = `<main class="max-w-3xl mx-auto px-4 py-16 text-center text-[#FAFAFA]">
    <h1>404 — ${escapeHtmlAttr(heading)}</h1>
    <p>${escapeHtmlAttr(message)}</p>
    <nav aria-label="404 Navigation">
      <a href="/">${escapeHtmlAttr(nf.home)}</a> ·
      <a href="/trending">${ssrLang === 'id' ? 'Drama Populer' : 'Popular Dramas'}</a> ·
      <a href="/explore">${escapeHtmlAttr(nf.explore)}</a> ·
      <a href="/providers">${escapeHtmlAttr(nf.providers)}</a> ·
      <a href="/movies">${escapeHtmlAttr(nf.movies)}</a>
    </nav>
    ${popular404Section}
  </main>`;

  const withHead = applyHtmlLangTag(stripStaticSeoHeadTags(html), ssrLang).replace(
    '</head>',
    `${seoHeadBlock}\n  </head>`
  );
  return injectRootSsrMarkup(withHead, notFoundBodyHtml);
}

function injectMovieSeoIntoHtml(
  html: string,
  origin: string,
  movie: Lk21DetailPayload | LookSeriesDetailPayload,
  episodes: Lk21EpisodePayloadItem[],
  _ssrLang: LanguageCode = 'id',
  _pref: LanguagePreference = 'auto',
  episodeNumber = 1,
  explicitQueryLang: LanguageCode | null = null,
  isWatchRoute = false,
  relatedItems: SsrRelatedLink[] = []
): string {
  const brandOrigin = DEFAULT_SITE_ORIGIN;
  const safeEp = Math.max(1, Math.floor(Number(episodeNumber) || 1));
  const movieSlug = (cleanText(movie.slug) || slugifyTitle(movie.title))
    .trim()
    .toLowerCase();
  const encodedMovieSlug = encodeURIComponent(movieSlug);
  const effectiveLangEarly = explicitQueryLang ?? _ssrLang;
  const canonicalPath = `${effectiveLangEarly === 'id' ? '' : `/${effectiveLangEarly}`}/movie/detail/${encodedMovieSlug}`;
  const canonicalUrlHint = `${brandOrigin}${canonicalPath}`;
  const isSeries = movie.type === 'series' && episodes.length > 1;
  const isSingleFilm = movie.type !== 'series' && episodes.length <= 1;
  const watchPath = `/movie/watch/${encodedMovieSlug}${isSeries && safeEp > 1 ? `?ep=${safeEp}` : ''}`;
  const yearTag = movie.year ? ` (${movie.year})` : '';
  const rawDesc = cleanSynopsis(movie.synopsis || movie.description || '');
  const movieProviderLabel = movie.app === 'lookseries' ? 'LookSeries' : 'LK21';
  const effectiveLang = explicitQueryLang ?? _ssrLang;
  const isId = effectiveLang === 'id';
  const cleanMovieBaseTitle =
    stripLeadingWatchPrefix(movie.title || '') || movie.title || 'Film Pilihan';
  const hasYearInTitle = Boolean(
    movie.year &&
      new RegExp(
        `\\(${String(movie.year).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)`
      ).test(cleanMovieBaseTitle)
  );
  const displayMovieTitle =
    yearTag && !hasYearInTitle
      ? `${cleanMovieBaseTitle}${yearTag}`
      : cleanMovieBaseTitle;
  const activeMovieEp = episodes.find(
    (ep) => Number(ep.order) === safeEp || Number(ep.episode) === safeEp
  );

  const mappedMovieEpisodes = episodes.map((ep, idx) => ({
    chapterId: String(ep.id || idx + 1),
    episodeNumber: Number(ep.order) || Number(ep.episode) || idx + 1,
    title: ep.title || '',
    isVipLocked: false,
  }));

  const rawMovieSubFields = movie as unknown as {
    hasSubIndo?: boolean;
    subtitle?: string | boolean | null;
    subtitles?: string[] | string | null;
  };
  const verifiedSubLabel = resolveVerifiedSubtitleLabel({
    hasSubIndo: rawMovieSubFields.hasSubIndo,
    subtitle: rawMovieSubFields.subtitle,
    subtitles: rawMovieSubFields.subtitles,
    title: cleanMovieBaseTitle,
    genres: movie.genres,
  });

  const movieMetaInput: DramaMetaInput = {
    bookId: movieSlug,
    title: displayMovieTitle,
    slug: movieSlug,
    authoritativeSlug: true,
    provider: movieProviderLabel,
    poster: movie.poster,
    cover: movie.cover,
    coverHz: movie.coverHz,
    synopsis: rawDesc,
    genres: movie.genres,
    hasSubIndo: Boolean(verifiedSubLabel),
    subtitle: rawMovieSubFields.subtitle,
    subtitles: rawMovieSubFields.subtitles,
    type: movie.type,
    app: movie.app,
    mediaType: isSingleFilm ? 'movie' : 'drama',
    episodes: mappedMovieEpisodes,
    chapterCount:
      episodes.length > 0 ? episodes.length : isSingleFilm ? 1 : undefined,
    year: movie.year,
    area: movie.area,
    director: movie.director,
    actors: movie.actors,
    lang: effectiveLang,
  };

  const built = buildDramaMetaTags(movieMetaInput, canonicalUrlHint);
  const pageCanonicalUrl = built.canonicalUrl;
  const pageCanonicalPath = pageCanonicalUrl.replace(/^https?:\/\/[^/]+/, '');
  const validatedPosterUrl = built.imageUrl;
  const hasVerifiedSub = Boolean(built.subtitle);

  const { seriesDescription, episodeDescription } =
    resolveDramaSeoDescriptionFields({
      title: displayMovieTitle,
      providerName: movieProviderLabel,
      rawDescription: rawDesc || built.description,
      episodeNumber: safeEp,
      episodeCount: Math.max(1, episodes.length),
      episodeTitle: activeMovieEp?.title,
      isMovie: isSingleFilm,
      lang: effectiveLang,
      tags: built.genre,
    });

  const isWatchOrEpisodeView = isWatchRoute || (isSeries && safeEp > 1);
  const keywordsList = [
    cleanMovieBaseTitle,
    ...(hasVerifiedSub
      ? [
          isId
            ? `Nonton ${cleanMovieBaseTitle} Sub Indo`
            : `${cleanMovieBaseTitle} Indonesian Subtitles`,
          isId
            ? `Streaming ${cleanMovieBaseTitle} Subtitle Indonesia`
            : `Watch ${cleanMovieBaseTitle} Online`,
        ]
      : [
          isId
            ? `Sinopsis ${cleanMovieBaseTitle}`
            : `${cleanMovieBaseTitle} Synopsis`,
          isId
            ? `Nonton ${cleanMovieBaseTitle} HD`
            : `Watch ${cleanMovieBaseTitle} HD`,
        ]),
    'LayarDrama',
    movieProviderLabel,
    ...built.genre,
    movie.area,
    movie.year,
    movie.director,
  ].filter(Boolean);

  const meta = generateMetadata({
    page: 'movie',
    lang: effectiveLang,
    origin: brandOrigin,
    pathname: pageCanonicalPath,
    title: displayMovieTitle,
    description: isWatchOrEpisodeView
      ? episodeDescription
      : rawDesc || undefined,
    providerName: movieProviderLabel,
    episodeCount: built.episodeCount ?? undefined,
    episodeNumber: isSeries && isWatchOrEpisodeView ? safeEp : undefined,
    episodeTitle:
      isSeries && isWatchOrEpisodeView ? activeMovieEp?.title : undefined,
    tags: built.genre,
    hasVerifiedSubIndo: hasVerifiedSub,
    actors: movie.actors,
    director: movie.director,
    year: movie.year,
    area: movie.area,
    keywords: keywordsList,
    image: validatedPosterUrl || undefined,
    imageAlt: built.imageAlt || undefined,
    directImageUrl: Boolean(validatedPosterUrl),
  });

  const pageTitle = meta.title;
  const desc = meta.description;
  const keywords = meta.keywords;

  const jsonLd = buildDramaJsonLd(
    movieMetaInput,
    mappedMovieEpisodes,
    brandOrigin,
    isSeries && isWatchOrEpisodeView ? safeEp : 1,
    effectiveLang
  );

  const ogType = isSeries && isWatchOrEpisodeView ? 'video.episode' : 'video.other';
  const fallbackSocialImg = `${brandOrigin}${DEFAULT_OG_IMAGE_PATH}`;
  const effectiveOgImageUrl = validatedPosterUrl || fallbackSocialImg;
  const effectiveOgAlt = built.imageAlt || `Poster ${cleanMovieBaseTitle} | LayarDrama`;
  const imageHeadBlock = `
    <meta property="og:image" content="${escapeHtmlAttr(effectiveOgImageUrl)}" />
    <meta property="og:image:secure_url" content="${escapeHtmlAttr(effectiveOgImageUrl.replace(/^http:\/\//i, 'https://'))}" />
    <meta property="og:image:type" content="image/jpeg" />${
      validatedPosterUrl
        ? ''
        : `
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />`
    }
    <meta property="og:image:alt" content="${escapeHtmlAttr(effectiveOgAlt)}" />`;
  const twitterImageHeadLine = `\n    <meta name="twitter:image" content="${escapeHtmlAttr(effectiveOgImageUrl)}" />`;

  const seoHeadBlock = `
    <title>${escapeHtmlAttr(pageTitle)}</title>
    <meta name="description" content="${escapeHtmlAttr(desc)}" />
    <meta name="keywords" content="${escapeHtmlAttr(keywords)}" />
    <meta name="robots" content="${isWatchRoute ? 'noindex, nofollow' : 'index, follow, max-image-preview:large'}" />
    <link rel="canonical" href="${escapeHtmlAttr(pageCanonicalUrl)}" />
${isWatchRoute ? '' : buildHreflangLinksHtml(pageCanonicalUrl)}
    <meta property="og:type" content="${ogType}" />
    <meta property="og:site_name" content="LayarDrama" />
    <meta property="og:locale" content="${escapeHtmlAttr(meta.ogLocale)}" />
    <meta property="og:title" content="${escapeHtmlAttr(pageTitle)}" />
    <meta property="og:description" content="${escapeHtmlAttr(desc)}" />
    <meta property="og:url" content="${escapeHtmlAttr(pageCanonicalUrl)}" />${imageHeadBlock}
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtmlAttr(pageTitle)}" />
    <meta name="twitter:description" content="${escapeHtmlAttr(desc)}" />
    <meta name="twitter:url" content="${escapeHtmlAttr(pageCanonicalUrl)}" />${twitterImageHeadLine}
    <script type="application/ld+json" id="layar-drama-jsonld">${serializeSafeJsonLd(
      jsonLd
    )}</script>
    <script>window.__INITIAL_MOVIE__=${JSON.stringify({
      movie: { ...movie, slug: movieSlug },
      episodes,
    }).replace(/<\/script>/gi, '<\\/script>')};</script>
  `;

  const movieSsrLabels: Record<
    LanguageCode,
    {
      home: string;
      movies: string;
      related: string;
      genres: string;
      director: string;
      cast: string;
      synopsisHeading: string;
      watchNow: string;
      allMovies: string;
      explore: string;
      providers: string;
    }
  > = {
    id: {
      home: 'Beranda',
      movies: 'Film',
      related: 'Rekomendasi Film & Drama Terkait',
      genres: 'Genre',
      director: 'Sutradara',
      cast: 'Pemeran',
      synopsisHeading: 'Sinopsis & Informasi Tayangan',
      watchNow: 'Tonton Sekarang',
      allMovies: 'Semua Film HD',
      explore: 'Jelajahi Drama',
      providers: 'Direktori Provider',
    },
    en: {
      home: 'Home',
      movies: 'Movies',
      related: 'Related Movies & Dramas',
      genres: 'Genres',
      director: 'Director',
      cast: 'Cast',
      synopsisHeading: 'Synopsis',
      watchNow: 'Watch Now',
      allMovies: 'All HD Movies',
      explore: 'Explore Dramas',
      providers: 'All Providers',
    },
    cn: {
      home: '首页',
      movies: '电影',
      related: '相关推荐电影与短剧',
      genres: '类型',
      director: '导演',
      cast: '主演',
      synopsisHeading: '剧情简介',
      watchNow: '立即观看',
      allMovies: '全部高清电影',
      explore: '探索短剧',
      providers: '片源平台',
    },
    vi: {
      home: 'Trang chủ',
      movies: 'Phim Lẻ',
      related: 'Phim & Phim ngắn Liên quan',
      genres: 'Thể loại',
      director: 'Đạo diễn',
      cast: 'Diễn viên',
      synopsisHeading: 'Tóm tắt nội dung',
      watchNow: 'Xem Ngay',
      allMovies: 'Tất cả Phim HD',
      explore: 'Khám phá Phim',
      providers: 'Tất cả Nguồn phim',
    },
    es: {
      home: 'Inicio',
      movies: 'Películas',
      related: 'Películas y Dramas Relacionados',
      genres: 'Géneros',
      director: 'Director',
      cast: 'Reparto',
      synopsisHeading: 'Sinopsis',
      watchNow: 'Ver Ahora',
      allMovies: 'Todas las Películas HD',
      explore: 'Explorar Dramas',
      providers: 'Todas las Plataformas',
    },
    pt: {
      home: 'Início',
      movies: 'Filmes',
      related: 'Filmes e Dramas Relacionados',
      genres: 'Gêneros',
      director: 'Diretor',
      cast: 'Elenco',
      synopsisHeading: 'Sinopse',
      watchNow: 'Assistir Agora',
      allMovies: 'Todos os Filmes em HD',
      explore: 'Explorar Dramas',
      providers: 'Todas as Plataformas',
    },
    ko: {
      home: '홈',
      movies: '영화',
      related: '관련 영화 및 숏드라마',
      genres: '장르',
      director: '감독',
      cast: '출연',
      synopsisHeading: '줄거리',
      watchNow: '지금 시청',
      allMovies: '전체 HD 영화',
      explore: '드라마 탐색',
      providers: '전체 플랫폼',
    },
    ja: {
      home: 'ホーム',
      movies: '映画',
      related: '関連映画＆ショートドラマ',
      genres: 'ジャンル',
      director: '監督',
      cast: '出演',
      synopsisHeading: 'あらすじ',
      watchNow: '今すぐ視聴',
      allMovies: 'すべてのHD映画',
      explore: 'ドラマを探す',
      providers: '配信元一覧',
    },
    th: {
      home: 'หน้าแรก',
      movies: 'ภาพยนตร์',
      related: 'ภาพยนตร์และซีรีส์ที่เกี่ยวข้อง',
      genres: 'แนวเรื่อง',
      director: 'ผู้กำกับ',
      cast: 'นักแสดง',
      synopsisHeading: 'เรื่องย่อ',
      watchNow: 'ดูตอนนี้',
      allMovies: 'หนัง HD ทั้งหมด',
      explore: 'สำรวจซีรีส์',
      providers: 'แพลตฟอร์มทั้งหมด',
    },
    ar: {
      home: 'الرئيسية',
      movies: 'الأفلام',
      related: 'أفلام ومسلسلات ذات صلة',
      genres: 'الأنواع',
      director: 'المخرج',
      cast: 'طاقم التمثيل',
      synopsisHeading: 'الملخص',
      watchNow: 'شاهد الآن',
      allMovies: 'كل أفلام HD',
      explore: 'استكشف الدراما',
      providers: 'كل المنصات',
    },
    ms: {
      home: 'Utama',
      movies: 'Filem',
      related: 'Filem & Drama Berkaitan',
      genres: 'Genre',
      director: 'Pengarah',
      cast: 'Pelakon',
      synopsisHeading: 'Sinopsis',
      watchNow: 'Tonton Sekarang',
      allMovies: 'Semua Filem HD',
      explore: 'Teroka Drama',
      providers: 'Semua Platform',
    },
    tl: {
      home: 'Tahanan',
      movies: 'Mga Pelikula',
      related: 'Kaugnay na Pelikula at Drama',
      genres: 'Mga Genre',
      director: 'Direktor',
      cast: 'Mga Artista',
      synopsisHeading: 'Buod',
      watchNow: 'Panoorin Ngayon',
      allMovies: 'Lahat ng HD Pelikula',
      explore: 'Mag-explore ng Drama',
      providers: 'Lahat ng Platform',
    },
  };
  const mLabels = movieSsrLabels[effectiveLang] || movieSsrLabels.en;

  const movieEpLinks =
    isSeries && episodes.length > 0
      ? `<section aria-label="${isId ? 'Daftar Episode' : 'Episodes'}"><h2>${isId ? 'Daftar Episode' : 'Episodes'} (${episodes.length})</h2><ul>${episodes
          .slice(0, 100)
          .map((ep, idx) => {
            const epNum = Number(ep.order) || Number(ep.episode) || idx + 1;
            const epTitle = ep.title || `Episode ${epNum}`;
            return `<li><a href="${brandOrigin}/movie/watch/${encodedMovieSlug}?ep=${epNum}">${escapeHtmlAttr(epTitle)}</a></li>`;
          })
          .join('')}</ul></section>`
      : '';
  const movieGenreLinks = (
    built.genre.length > 0 ? built.genre.slice(0, 6) : []
  )
    .map((g) => {
      const gSlug = slugifyTitle(g);
      return gSlug
        ? `<a href="${brandOrigin}/genre/${encodeURIComponent(gSlug)}">${escapeHtmlAttr(g)}</a>`
        : escapeHtmlAttr(g);
    })
    .join(' · ');
  const movieSummaryInput = {
    title: displayMovieTitle,
    slug: movieSlug,
    providerName: movieProviderLabel,
    description: rawDesc,
    genres: built.genre,
    episodeCount: isSeries ? episodes.length : 1,
    year: movie.year,
    area: movie.area,
    director: movie.director,
    cast: movie.actors,
    isMovie: isSingleFilm,
    hasVerifiedSubIndo: hasVerifiedSub,
  };
  const needsMovieIdSummary =
    isId &&
    isPredominantlyEnglishDramaMetadata({
      title: cleanMovieBaseTitle,
      description: rawDesc,
      tags: built.genre,
      area: movie.area,
    });
  const movieIdSummary = needsMovieIdSummary
    ? buildUniqueIndonesianDetailSummary(movieSummaryInput)
    : null;
  const movieEnSummary = !isId
    ? buildUniqueEnglishDetailSummary(movieSummaryInput)
    : null;
  const ssrMovieIdSummaryHtml = movieIdSummary
    ? `<section class="kd-id-summary" aria-label="Ringkasan Bahasa Indonesia"><h2>${escapeHtmlAttr(
        movieIdSummary.heading
      )}</h2>${movieIdSummary.paragraphs
        .map((p) => `<p>${escapeHtmlAttr(p)}</p>`)
        .join('')}</section>`
    : movieEnSummary
      ? `<section class="kd-context-summary" aria-label="Contextual Summary"><h2>${escapeHtmlAttr(
          movieEnSummary.heading
        )}</h2>${movieEnSummary.paragraphs
          .map((p) => `<p>${escapeHtmlAttr(p)}</p>`)
          .join('')}</section>`
      : '';
  const ssrRelatedMovieHtml =
    relatedItems.length > 0
      ? `<section aria-label="${escapeHtmlAttr(mLabels.related)}"><h2>${escapeHtmlAttr(mLabels.related)}</h2><ul>${relatedItems
          .map(
            (item) =>
              `<li><a href="${brandOrigin}/${getProviderRouteSlug(item.provider)}/detail/${encodeURIComponent(item.slug)}">${escapeHtmlAttr(item.title)}</a></li>`
          )
          .join('')}</ul></section>`
      : '';
  const ssrMoviePosterAlt = buildDescriptivePosterAlt(displayMovieTitle, {
    providerName: movieProviderLabel,
    isMovie: isSingleFilm,
  });
  const ssrMoviePosterHtml = validatedPosterUrl
    ? `<img itemprop="image" src="${escapeHtmlAttr(validatedPosterUrl)}" alt="${escapeHtmlAttr(ssrMoviePosterAlt)}" width="360" height="540" />`
    : '';
  const ssrMovieMetaLine = [
    movieProviderLabel,
    movie.quality || '',
    'duration' in movie && typeof movie.duration === 'string' ? movie.duration : '',
    movie.year,
    movie.area,
    built.subtitle || '',
  ]
    .filter((v): v is string => Boolean(v))
    .map((v) => escapeHtmlAttr(v))
    .join(' · ');
  const ssrMovieRootHtml = `<main class="max-w-5xl mx-auto px-4 py-8 text-[#FAFAFA]">
    <nav aria-label="Breadcrumb"><a href="${brandOrigin}/">${escapeHtmlAttr(mLabels.home)}</a> / <a href="${brandOrigin}/movies">${escapeHtmlAttr(mLabels.movies)}</a> / <span>${escapeHtmlAttr(displayMovieTitle)}</span></nav>
    <article itemscope itemtype="${isSingleFilm ? 'https://schema.org/Movie' : 'https://schema.org/TVSeries'}">
      ${ssrMoviePosterHtml}
      <h1 itemprop="name">${escapeHtmlAttr(displayMovieTitle)}</h1>
      <p>${ssrMovieMetaLine}</p>
      ${movieGenreLinks ? `<p>${escapeHtmlAttr(mLabels.genres)}: ${movieGenreLinks}</p>` : ''}
      ${movie.director ? `<p>${escapeHtmlAttr(mLabels.director)}: ${escapeHtmlAttr(movie.director)}</p>` : ''}
      ${movie.actors?.length ? `<p>${escapeHtmlAttr(mLabels.cast)}: ${escapeHtmlAttr(movie.actors.slice(0, 8).join(', '))}</p>` : ''}
      <h2>${escapeHtmlAttr(mLabels.synopsisHeading)}</h2>
      <p itemprop="description">${escapeHtmlAttr(rawDesc || seriesDescription)}</p>
      ${ssrMovieIdSummaryHtml}
      <p><a href="${brandOrigin}${escapeHtmlAttr(watchPath)}">${escapeHtmlAttr(mLabels.watchNow)}</a>${
        isSeries && episodes.length > safeEp
          ? ` · <a href="${brandOrigin}/movie/watch/${encodedMovieSlug}?ep=${safeEp + 1}">${
              isId
                ? `Episode Berikutnya: Episode ${safeEp + 1}`
                : `Next Episode: Episode ${safeEp + 1}`
            }</a>`
          : ''
      }</p>
      ${movieEpLinks}
      ${ssrRelatedMovieHtml}
      <nav aria-label="Catalog Navigation"><a href="${brandOrigin}/latest">${isId ? 'Rilis Terbaru' : 'Latest Releases'}</a> · <a href="${brandOrigin}/trending">Trending</a> · <a href="${brandOrigin}/movies">${escapeHtmlAttr(mLabels.allMovies)}</a> · <a href="${brandOrigin}/explore">${escapeHtmlAttr(mLabels.explore)}</a> · <a href="${brandOrigin}/providers">${escapeHtmlAttr(mLabels.providers)}</a></nav>
    </article>
  </main>`;

  const withHead = applyHtmlLangTag(stripStaticSeoHeadTags(html), effectiveLang).replace(
    '</head>',
    `${seoHeadBlock}\n  </head>`
  );
  return injectRootSsrMarkup(withHead, ssrMovieRootHtml);
}

async function resolveLandingCacheFallbackItems(
  landing: ProgrammaticLandingConfig,
  limit: number,
  offset: number,
  lang: LanguageCode = 'id',
  options?: {
    status?: string;
    sort?: string;
    specializedItems?: CachedDramaItem[];
  }
): Promise<{ items: Array<Record<string, unknown>>; total: number }> {
  const status = options?.status || landing.filter.status || 'all';
  const sort = options?.sort || landing.filter.sort || 'popular';
  const kind = landing.filter.specialFeedKind;
  const specialized =
    options?.specializedItems ??
    (kind === 'korean' || kind === 'chinese' || kind === 'film'
      ? await fetchSpecializedCategoryFeed(kind, getMolaToken(), lang).catch(() => [])
      : []);

  const peekHome =
    (await peekCachedHomeDataForSsr(lang, 'All').catch(() => null)) ||
    (await peekCachedHomeDataForSsr(lang === 'id' ? 'en' : 'id', 'All').catch(() => null));
  const sitemapDramas = await getCachedDramasForSitemap(300).catch(() => ({ dramas: [] }));
  const rawPool: Array<Record<string, unknown>> = [
    ...(specialized as unknown as Array<Record<string, unknown>>),
    ...((peekHome?.catalogGrid ?? []) as unknown as Array<Record<string, unknown>>),
    ...((peekHome?.trendingTop ?? []) as unknown as Array<Record<string, unknown>>),
    ...((peekHome?.hotReleases ?? []) as unknown as Array<Record<string, unknown>>),
    ...((peekHome?.heroSpotlights ?? []) as unknown as Array<Record<string, unknown>>),
    ...(sitemapDramas.dramas as unknown as Array<Record<string, unknown>>),
  ];

  const deduped: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  for (const item of rawPool) {
    const title = cleanText(item.title ?? item.bookName);
    const prov = cleanText(item.provider, 'DramaBoxV2');
    const id = cleanText(item.bookId ?? item.drama_id ?? item.id);
    if (!title) continue;
    const key = id ? `${prov}:${id}`.toLowerCase() : title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  const strictCategory = Boolean(
    kind === 'korean' ||
      kind === 'chinese' ||
      landing.filter.genre ||
      (landing.filter.providers && landing.filter.providers.length > 0 && kind !== 'film')
  );

  const filteredAndSorted = filterAndSortLandingItems(
    deduped as unknown as SortableLandingCandidate[],
    landing,
    {
      status,
      sort,
      strictCategory,
    }
  ) as unknown as Array<Record<string, unknown>>;

  const safeOffset = Math.max(0, Math.min(offset, Math.max(0, filteredAndSorted.length - 1)));
  return {
    items: filteredAndSorted.slice(safeOffset, safeOffset + limit),
    total: filteredAndSorted.length,
  };
}

async function resolveLandingCatalogForRequest(
  landing: ProgrammaticLandingConfig,
  options: {
    status: string;
    sort: string;
    limit: number;
    offset: number;
    page: number;
    lang: LanguageCode;
    isDefaultTagOrder?: boolean;
  }
): Promise<{ items: Array<Record<string, unknown>>; total: number }> {
  const { status, sort, limit, offset, page, lang, isDefaultTagOrder } = options;
  const kind = landing.filter.specialFeedKind;
  const matchMode = kind === 'korean' ? 'provider_or_keywords' : 'and';

  let result = await filterCatalogFromDb({
    genre: landing.filter.genre,
    status,
    sort,
    providers: landing.filter.providers,
    excludeProviders: landing.filter.excludeProviders,
    keywordsAny: landing.filter.keywordsAny,
    matchMode,
    requireSynopsis: landing.filter.requireSynopsis,
    q: landing.filter.q,
    limit,
    offset,
  });

  let specializedItems: CachedDramaItem[] | undefined;
  if (
    page === 1 &&
    (kind === 'korean' || kind === 'chinese' || kind === 'film') &&
    result.items.length < 8
  ) {
    specializedItems = await fetchSpecializedCategoryFeed(kind, getMolaToken(), lang).catch(
      () => []
    );
    if (specializedItems.length > 0) {
      result = await filterCatalogFromDb({
        genre: landing.filter.genre,
        status,
        sort,
        providers: landing.filter.providers,
        excludeProviders: landing.filter.excludeProviders,
        keywordsAny: landing.filter.keywordsAny,
        matchMode,
        requireSynopsis: landing.filter.requireSynopsis,
        q: landing.filter.q,
        limit,
        offset,
      });
    }
  }

  if (page === 1 && result.items.length === 0 && landing.filter.q) {
    result = await filterCatalogFromDb({
      genre: landing.filter.genre,
      status,
      sort,
      providers: landing.filter.providers,
      excludeProviders: landing.filter.excludeProviders,
      keywordsAny: landing.filter.keywordsAny,
      matchMode,
      requireSynopsis: landing.filter.requireSynopsis,
      limit,
      offset: 0,
    });
  }

  if (page === 1 && result.items.length === 0 && kind !== 'korean' && kind !== 'chinese') {
    const keywordTokens = landing.searchFallbackQuery
      .split(/\s+/)
      .map((w) => w.trim())
      .filter((w) => w.length >= 4);
    for (const tok of keywordTokens) {
      const tokRes = await filterCatalogFromDb({
        status,
        sort,
        excludeProviders: landing.filter.excludeProviders,
        q: tok,
        limit,
        offset: 0,
      });
      if (tokRes.items.length > 0) {
        result = tokRes;
        break;
      }
    }
  }

  if (
    page === 1 &&
    (result.total === 0 || result.items.length === 0) &&
    kind !== 'korean' &&
    kind !== 'chinese' &&
    !landing.filter.genre
  ) {
    await seedCatalogFromExistingCacheIfEmpty();
    result = await filterCatalogFromDb({
      status,
      sort,
      excludeProviders: landing.filter.excludeProviders,
      limit,
      offset: 0,
    });
  }

  if (result.items.length === 0) {
    const cacheFallback = await resolveLandingCacheFallbackItems(
      landing,
      limit,
      offset,
      lang,
      { status, sort, specializedItems }
    );
    if (cacheFallback.items.length > 0) {
      result = cacheFallback;
    }
  }

  if (page === 1 && isDefaultTagOrder && result.items.length > 1) {
    result = { ...result, items: [...result.items].reverse() };
  }

  return result;
}

function injectProgrammaticSeoIntoHtml(
  html: string,
  origin: string,
  landing: ProgrammaticLandingConfig,
  items: Array<Record<string, unknown>>,
  ssrLang: LanguageCode = 'id',
  page = 1,
  totalCount = items.length
): string {
  const brandOrigin = DEFAULT_SITE_ORIGIN;
  const safePage = Math.max(1, Math.floor(page));
  const safeTotal = Math.max(items.length, Math.floor(totalCount));
  const pageSuffix =
    safePage > 1
      ? ssrLang === 'id'
        ? ` — Halaman ${safePage}`
        : ` — Page ${safePage}`
      : '';
  const pageTitleText = buildBoundedPaginatedTitle(landing.title, safePage, ssrLang);
  const pageH1Text = `${landing.h1}${pageSuffix}`;
  const canonicalUrl = buildSsrPageHref(landing.canonicalPath, safePage);
  const prevNextHead = buildHeadPrevNextLinks(
    landing.canonicalPath,
    safePage,
    safeTotal,
    SSR_CATALOG_PAGE_SIZE
  );
  const ogImage = buildOgImageEndpointUrl(DEFAULT_OG_IMAGE_PATH, brandOrigin, pageTitleText);
  const ogSecureUrl = ogImage.replace(/^http:\/\//i, 'https://');
  const htmlLang = getHtmlLangTag(ssrLang);
  const ogLocale = getOgLocaleTag(ssrLang);

  const ssrProgCards: Array<{
    position: number;
    name: string;
    url: string;
    cover: string;
    providerName: string;
  }> = [];
  const seenProgUrls = new Set<string>();
  const seenProgIds = new Set<string>();
  const seenProgTitles = new Set<string>();
  for (const item of items) {
    if (ssrProgCards.length >= SSR_CATALOG_PAGE_SIZE) break;
    const title = cleanText(item.title ?? item.bookName, 'Short Drama');
    const provName = cleanText(item.provider, 'DramaBoxV2');
    const rawId = cleanText(item.bookId ?? item.drama_id ?? item.id);
    const slug = resolveCanonicalDramaSlug({
      title,
      slug: cleanText(item.slug),
      bookId: rawId,
      provider: provName,
    });
    const provSlug = getProviderRouteSlug(provName);
    const url = `${brandOrigin}/${provSlug}/detail/${encodeURIComponent(slug)}`;
    const idKey = rawId ? `${provName}:${rawId}`.toLowerCase() : '';
    const normTitle = title.toLowerCase().replace(/\s+/g, ' ');
    if (
      seenProgUrls.has(url) ||
      (idKey && seenProgIds.has(idKey)) ||
      (normTitle && seenProgTitles.has(normTitle))
    ) {
      continue;
    }
    seenProgUrls.add(url);
    if (idKey) seenProgIds.add(idKey);
    if (normTitle) seenProgTitles.add(normTitle);
    ssrProgCards.push({
      position: (safePage - 1) * SSR_CATALOG_PAGE_SIZE + ssrProgCards.length + 1,
      name: title,
      url,
      cover: cleanText(item.cover ?? item.coverWap),
      providerName: provName,
    });
  }

  const itemListElements = ssrProgCards.map((card) => ({
    '@type': 'ListItem',
    position: card.position,
    name: card.name,
    url: card.url,
  }));

  const sampleTitles = itemListElements
    .slice(0, 2)
    .map((el) => el.name)
    .filter(Boolean)
    .join(', ');
  const isId = ssrLang === 'id';
  const enrichedDescription = (() => {
    if (!sampleTitles) return landing.description;
    const prefix =
      landing.basePath === 'tag'
        ? isId
          ? `Tema & trope #${landing.label} (${itemListElements.length}+ pilihan: ${sampleTitles}). `
          : `#${landing.label} trope picks (${itemListElements.length}+ titles: ${sampleTitles}). `
        : landing.basePath === 'sub-menu'
        ? isId
          ? `Sub-Menu ${landing.label} (${itemListElements.length}+ judul: ${sampleTitles}). `
          : `${landing.label} sub-menu (${itemListElements.length}+ titles: ${sampleTitles}). `
        : landing.basePath === 'category'
        ? isId
          ? `Kategori ${landing.label} (${itemListElements.length}+ judul: ${sampleTitles}). `
          : `${landing.label} category (${itemListElements.length}+ titles: ${sampleTitles}). `
        : isId
        ? `Katalog genre ${landing.label} (${itemListElements.length}+ seri: ${sampleTitles}). `
        : `${landing.label} genre catalog (${itemListElements.length}+ series: ${sampleTitles}). `;
    const combined = `${prefix}${landing.description}`.replace(/\s+/g, ' ').trim();
    if (combined.length <= 155) return combined;
    const slice = combined.slice(0, 152);
    const lastSpace = slice.lastIndexOf(' ');
    const cut = lastSpace >= 95 ? slice.slice(0, lastSpace) : slice;
    return `${cut.replace(/[,:;.\-–—\s]+$/, '').trim()}...`;
  })();

  const programmaticLabels: Record<
    LanguageCode,
    { home: string; tags: string; genres: string; categories: string; explore: string }
  > = {
    id: { home: 'Beranda', tags: 'Topik & Tag', genres: 'Genre', categories: 'Kategori', explore: 'Jelajahi' },
    en: { home: 'Home', tags: 'Topic & Tags', genres: 'Genres', categories: 'Categories', explore: 'Explore' },
    cn: { home: '首页', tags: '标签话题', genres: '类型', categories: '分类', explore: '探索' },
    vi: { home: 'Trang chủ', tags: 'Chủ đề & Thẻ', genres: 'Thể loại', categories: 'Danh mục', explore: 'Khám phá' },
    es: { home: 'Inicio', tags: 'Temas y Etiquetas', genres: 'Géneros', categories: 'Categorías', explore: 'Explorar' },
    pt: { home: 'Início', tags: 'Temas e Tags', genres: 'Gêneros', categories: 'Categorias', explore: 'Explorar' },
    ko: { home: '홈', tags: '토픽 & 태그', genres: '장르', categories: '카테고리', explore: '탐색' },
    ja: { home: 'ホーム', tags: 'トピック＆タグ', genres: 'ジャンル', categories: 'カテゴリー', explore: '探す' },
    th: { home: 'หน้าแรก', tags: 'หัวข้อและแท็ก', genres: 'หมวดหมู่', categories: 'ประเภท', explore: 'สำรวจ' },
    ar: { home: 'الرئيسية', tags: 'المواضيع والوسوم', genres: 'الأنواع', categories: 'التصنيفات', explore: 'استكشف' },
    ms: { home: 'Utama', tags: 'Topik & Tag', genres: 'Genre', categories: 'Kategori', explore: 'Teroka' },
    tl: { home: 'Tahanan', tags: 'Paksa at Tag', genres: 'Mga Genre', categories: 'Kategorya', explore: 'Mag-explore' },
  };
  const progLabels = programmaticLabels[ssrLang] || programmaticLabels.en;
  const progSectionName =
    landing.basePath === 'tag'
      ? progLabels.tags
      : landing.basePath === 'category'
        ? progLabels.categories
        : progLabels.genres;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        name: pageTitleText,
        description: enrichedDescription,
        url: canonicalUrl,
        inLanguage: htmlLang,
        isPartOf: {
          '@type': 'WebSite',
          name: 'LayarDrama',
          url: `${brandOrigin}/`,
        },
        ...(itemListElements.length > 0
          ? {
              mainEntity: {
                '@type': 'ItemList',
                numberOfItems: itemListElements.length,
                itemListElement: itemListElements,
              },
            }
          : {}),
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: progLabels.home, item: `${brandOrigin}/` },
          {
            '@type': 'ListItem',
            position: 2,
            name: progSectionName,
            item: `${brandOrigin}/explore`,
          },
          { '@type': 'ListItem', position: 3, name: pageH1Text, item: canonicalUrl },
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
  };

  const seoHeadBlock = `
    <title>${escapeHtmlAttr(pageTitleText)}</title>
    <meta name="description" content="${escapeHtmlAttr(enrichedDescription)}" />
    <meta name="keywords" content="${escapeHtmlAttr(landing.keywords)}" />
    <meta name="robots" content="index, follow, max-image-preview:large" />
    <link rel="canonical" href="${escapeHtmlAttr(canonicalUrl)}" />
${prevNextHead ? `${prevNextHead}\n` : ''}${buildHreflangLinksHtml(canonicalUrl)}
    <meta property="og:site_name" content="LayarDrama" />
    <meta property="og:locale" content="${escapeHtmlAttr(ogLocale)}" />
    <meta property="og:type" content="website" />
    <meta property="og:title" content="${escapeHtmlAttr(pageTitleText)}" />
    <meta property="og:description" content="${escapeHtmlAttr(enrichedDescription)}" />
    <meta property="og:url" content="${escapeHtmlAttr(canonicalUrl)}" />
    <meta property="og:image" content="${escapeHtmlAttr(ogImage)}" />
    <meta property="og:image:secure_url" content="${escapeHtmlAttr(ogSecureUrl)}" />
    <meta property="og:image:type" content="image/jpeg" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${escapeHtmlAttr(pageTitleText)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtmlAttr(pageTitleText)}" />
    <meta name="twitter:description" content="${escapeHtmlAttr(enrichedDescription)}" />
    <meta name="twitter:image" content="${escapeHtmlAttr(ogImage)}" />
    <meta name="twitter:url" content="${escapeHtmlAttr(canonicalUrl)}" />
    <script type="application/ld+json" id="layar-drama-jsonld">${serializeSafeJsonLd(
      jsonLd
    )}</script>
  `;

  const ssrLinksHtml =
    ssrProgCards.length > 0
      ? `<ul>${ssrProgCards
          .map((card) => {
            const imgAlt = buildDescriptivePosterAlt(card.name, {
              providerName: card.providerName,
            });
            const imgHtml = card.cover
              ? `<img src="${escapeHtmlAttr(toAbsoluteImageUrl(card.cover, brandOrigin))}" alt="${escapeHtmlAttr(imgAlt)}" width="180" height="270" loading="lazy" /> `
              : '';
            return `<li><a href="${escapeHtmlAttr(card.url)}">${imgHtml}${escapeHtmlAttr(card.name)}</a></li>`;
          })
          .join('')}</ul>`
      : '';
  const paginationHtml = buildSsrPaginationHtml(
    landing.canonicalPath,
    safePage,
    safeTotal,
    SSR_CATALOG_PAGE_SIZE,
    ssrLang
  );
  const relatedLinksSeen = new Set<string>();
  const relatedLinksArr: string[] = [];
  const pushRelatedLink = (pathValue: string, labelText: string) => {
    const normalized = pathValue.startsWith('/') ? pathValue : `/${pathValue}`;
    if (relatedLinksSeen.has(normalized)) return;
    relatedLinksSeen.add(normalized);
    relatedLinksArr.push(
      `<a href="${brandOrigin}${escapeHtmlAttr(normalized)}">${escapeHtmlAttr(labelText)}</a>`
    );
  };
  const ssrDict = getDictionary(ssrLang);
  for (const r of landing.relatedSlugs) {
    const rSlug = r.path.split('/').filter(Boolean).pop() || '';
    pushRelatedLink(r.path, getLocalizedSubMenuLabel(rSlug, ssrDict, r.label));
  }
  for (const kwPreset of KEYWORD_SUBMENU_PAGES) {
    pushRelatedLink(
      `/sub-menu/${kwPreset.slug}`,
      getLocalizedSubMenuLabel(kwPreset.slug, ssrDict, kwPreset.label)
    );
  }
  pushRelatedLink('/latest', ssrDict.sections.newReleases);
  pushRelatedLink('/trending', ssrDict.nav.trending);
  pushRelatedLink('/providers', ssrDict.nav.providers);
  pushRelatedLink('/provider/dramaboxv2', 'DramaBox V2');
  pushRelatedLink('/provider/melolov2', 'Melolo V2');
  pushRelatedLink('/provider/netshort', 'NetShort');
  const relatedStripHtml = relatedLinksArr.join(' · ');
  const ssrUpdatedStamp = formatCanonicalDate(Date.now(), ssrLang);
  const ssrUpdatedLabel = ssrDict.subMenu.updatedLabel;
  const ssrFaqHtml =
    landing.faqs.length > 0
      ? `<section aria-label="Frequently Asked Questions"><h2>${escapeHtmlAttr(ssrDict.subMenu.faqTitle)}</h2><dl>${landing.faqs
          .map(
            (faq) =>
              `<div><dt>${escapeHtmlAttr(faq.q)}</dt><dd>${escapeHtmlAttr(faq.a)}</dd></div>`
          )
          .join('')}</dl></section>`
      : '';
  const localizedHeadingLabel =
    ssrLang === 'id' && landing.basePath === 'sub-menu'
      ? landing.label
      : getLocalizedSubMenuLabel(landing.slug, ssrDict, landing.label);
  const ssrLandingHtml = `<main class="max-w-5xl mx-auto px-4 py-8 text-[#FAFAFA]">
    <nav aria-label="Breadcrumb"><a href="${brandOrigin}/">${escapeHtmlAttr(progLabels.home)}</a> / <a href="${brandOrigin}/explore">${escapeHtmlAttr(progSectionName)}</a> / <span>${escapeHtmlAttr(pageH1Text)}</span></nav>
    <h1>${escapeHtmlAttr(pageH1Text)}</h1>
    <h2>${escapeHtmlAttr(localizedHeadingLabel)} — ${escapeHtmlAttr(landing.routeKindLabel)}</h2>
    <p><time datetime="${new Date().toISOString()}">${escapeHtmlAttr(ssrUpdatedLabel)}: ${escapeHtmlAttr(ssrUpdatedStamp)}</time></p>
    <p><strong>${escapeHtmlAttr(landing.routeKindLabel)}</strong> — ${escapeHtmlAttr(landing.intro)}</p>
    ${landing.longDescription ? `<p>${escapeHtmlAttr(landing.longDescription)}</p>` : ''}
    ${ssrLinksHtml}
    ${paginationHtml}
    ${ssrFaqHtml}
    <nav aria-label="${escapeHtmlAttr(landing.routeKindLabel)}">${relatedStripHtml}</nav>
  </main>`;

  const withHead = applyHtmlLangTag(stripStaticSeoHeadTags(html), ssrLang).replace(
    '</head>',
    `${seoHeadBlock}\n  </head>`
  );
  return injectRootSsrMarkup(withHead, ssrLandingHtml);
}

interface HomeSsrFeaturedData {
  dramas: SsrRelatedLink[];
  movies: SsrRelatedLink[];
  spotlightCandidates?: SsrRelatedLink[];
}

interface SsrSectionCatalogItem {
  title: string;
  url: string;
  cover?: string;
  description?: string;
  providerLabel?: string;
  episodeCount?: number;
  genres?: string[];
  status?: string;
}

function serializeInlineScriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function buildSsrHomeRootHtml(
  ssrLang: LanguageCode,
  description: string,
  featured?: HomeSsrFeaturedData,
  initialHome?: HomeCatalogPayload | null
): { html: string; shellProps: ReturnType<typeof buildSsrHomeShellProps> } {
  const shellProps = buildSsrHomeShellProps(
    ssrLang,
    description,
    featured,
    initialHome
  );
  return {
    html: renderSsrHomeShellMarkup(shellProps),
    shellProps,
  };
}

interface SsrPaginationMeta {
  page: number;
  total: number;
  pageSize: number;
  basePath: string;
}

function injectPageMetadataIntoHtml(
  html: string,
  origin: string,
  page:
    | 'home'
    | 'movies'
    | 'explore'
    | 'providers'
    | 'trending'
    | 'latest'
    | 'vip'
    | 'watchlist'
    | 'dashboard',
  pathname: string,
  ssrLang: LanguageCode,
  homeFeatured?: HomeSsrFeaturedData,
  sectionItems?: SsrSectionCatalogItem[],
  pagination?: SsrPaginationMeta,
  initialHome?: HomeCatalogPayload | null
): string {
  const brandOrigin = DEFAULT_SITE_ORIGIN;
  const ogImage = `${brandOrigin}${DEFAULT_OG_IMAGE_PATH}`;
  const maxTotalPages = pagination
    ? Math.max(
        1,
        Math.ceil(
          Math.max(sectionItems?.length || 0, pagination.total) /
            Math.max(1, pagination.pageSize)
        )
      )
    : 1;
  const safePage = pagination
    ? Math.min(maxTotalPages, Math.max(1, Math.floor(pagination.page || 1)))
    : 1;
  const effectivePathname =
    pagination && safePage > 1
      ? `${pagination.basePath}?page=${safePage}`
      : pathname;
  const meta = generateMetadata({
    page,
    lang: ssrLang,
    origin: brandOrigin,
    pathname: effectivePathname,
    image: ogImage,
  });
  const pageSuffix =
    pagination && safePage > 1
      ? ssrLang === 'id'
        ? ` — Halaman ${safePage}`
        : ` — Page ${safePage}`
      : '';
  const pageMetaTitle = buildBoundedPaginatedTitle(meta.title, safePage, ssrLang);
  const prevNextHead = pagination
    ? buildHeadPrevNextLinks(
        pagination.basePath,
        safePage,
        Math.max(sectionItems?.length || 0, pagination.total),
        pagination.pageSize
      )
    : '';

  const localizedSectionLabels: Record<LanguageCode, Record<string, string>> = {
    id: {
      home: 'Beranda',
      movies: 'Film HD',
      explore: 'Jelajahi',
      providers: 'Provider',
      trending: 'Trending',
      latest: 'Terbaru',
      vip: 'Koleksi VIP',
      watchlist: 'Akun Saya',
      dashboard: 'Akun Saya',
    },
    en: {
      home: 'Home',
      movies: 'Movies',
      explore: 'Explore',
      providers: 'Providers',
      trending: 'Trending',
      latest: 'Latest Releases',
      vip: 'VIP Originals',
      watchlist: 'My Account',
      dashboard: 'My Account',
    },
    cn: {
      home: '首页',
      movies: '电影',
      explore: '探索',
      providers: '片源平台',
      trending: '热门榜',
      latest: '最新上线',
      vip: 'VIP 专区',
      watchlist: '我的账户',
      dashboard: '我的账户',
    },
    vi: {
      home: 'Trang chủ',
      movies: 'Phim Lẻ',
      explore: 'Khám phá',
      providers: 'Nguồn phim',
      trending: 'Thịnh hành',
      latest: 'Mới nhất',
      vip: 'VIP',
      watchlist: 'Tài khoản',
      dashboard: 'Tài khoản',
    },
    es: {
      home: 'Inicio',
      movies: 'Películas',
      explore: 'Explorar',
      providers: 'Plataformas',
      trending: 'Tendencias',
      latest: 'Estrenos',
      vip: 'VIP',
      watchlist: 'Mi Cuenta',
      dashboard: 'Mi Cuenta',
    },
    pt: {
      home: 'Início',
      movies: 'Filmes',
      explore: 'Explorar',
      providers: 'Plataformas',
      trending: 'Em Alta',
      latest: 'Lançamentos',
      vip: 'VIP',
      watchlist: 'Minha Conta',
      dashboard: 'Minha Conta',
    },
    ko: {
      home: '홈',
      movies: '영화',
      explore: '탐색',
      providers: '플랫폼',
      trending: '인기',
      latest: '최신',
      vip: 'VIP',
      watchlist: '내 계정',
      dashboard: '내 계정',
    },
    ja: {
      home: 'ホーム',
      movies: '映画',
      explore: '探す',
      providers: '配信元',
      trending: '人気',
      latest: '新着',
      vip: 'VIP',
      watchlist: 'アカウント',
      dashboard: 'アカウント',
    },
    th: {
      home: 'หน้าแรก',
      movies: 'ภาพยนตร์',
      explore: 'สำรวจ',
      providers: 'แพลตฟอร์ม',
      trending: 'ยอดนิยม',
      latest: 'มาใหม่',
      vip: 'VIP',
      watchlist: 'บัญชีของฉัน',
      dashboard: 'บัญชีของฉัน',
    },
    ar: {
      home: 'الرئيسية',
      movies: 'الأفلام',
      explore: 'استكشاف',
      providers: 'المنصات',
      trending: 'الرائج',
      latest: 'الأحدث',
      vip: 'VIP',
      watchlist: 'حسابي',
      dashboard: 'حسابي',
    },
    ms: {
      home: 'Utama',
      movies: 'Filem',
      explore: 'Teroka',
      providers: 'Platform',
      trending: 'Trending',
      latest: 'Terkini',
      vip: 'VIP',
      watchlist: 'Akaun Saya',
      dashboard: 'Akaun Saya',
    },
    tl: {
      home: 'Tahanan',
      movies: 'Mga Pelikula',
      explore: 'Mag-explore',
      providers: 'Mga Platform',
      trending: 'Trending',
      latest: 'Pinakabago',
      vip: 'VIP',
      watchlist: 'Account Ko',
      dashboard: 'Account Ko',
    },
  };
  const sectionLabelMap: Record<string, string> =
    localizedSectionLabels[ssrLang] || localizedSectionLabels.en;
  const isCollectionPage =
    page === 'movies' ||
    page === 'explore' ||
    page === 'providers' ||
    page === 'trending' ||
    page === 'latest' ||
    page === 'vip';

  const collectionItemListGraph =
    isCollectionPage && Array.isArray(sectionItems) && sectionItems.length > 0
      ? [
          {
            '@type': 'ItemList',
            name: pageMetaTitle,
            numberOfItems: Math.min(sectionItems.length, SSR_CATALOG_PAGE_SIZE),
            itemListElement: sectionItems
              .slice(0, SSR_CATALOG_PAGE_SIZE)
              .map((item, idx) => ({
                '@type': 'ListItem',
                position: (safePage - 1) * SSR_CATALOG_PAGE_SIZE + idx + 1,
                name: item.title,
                url: item.url,
              })),
          },
        ]
      : [];

  const jsonLd =
    page === 'home'
      ? {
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
              sameAs: [`https://t.me/${getTelegramBotUsername()}`],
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
        }
      : {
          '@context': 'https://schema.org',
          '@graph': [
            {
              '@type': isCollectionPage ? 'CollectionPage' : 'WebPage',
              name: pageMetaTitle,
              description: meta.description,
              url: meta.canonicalUrl,
              inLanguage: meta.inLanguage,
              isPartOf: {
                '@type': 'WebSite',
                name: 'LayarDrama',
                url: `${brandOrigin}/`,
              },
            },
            {
              '@type': 'BreadcrumbList',
              itemListElement: [
                { '@type': 'ListItem', position: 1, name: sectionLabelMap.home || 'Home', item: `${brandOrigin}/` },
                {
                  '@type': 'ListItem',
                  position: 2,
                  name: sectionLabelMap[page] || 'Browse',
                  item: meta.canonicalUrl,
                },
              ],
            },
            ...collectionItemListGraph,
          ],
        };

  const primaryImg = meta.openGraph.images[0];
  const resolvedOgImg = buildOgImageEndpointUrl(DEFAULT_OG_IMAGE_PATH, brandOrigin, meta.openGraph.title);
  const ogImgUrl = resolvedOgImg || primaryImg?.url || meta.openGraph.image;
  const ogSecureUrl = ogImgUrl.replace(/^http:\/\//i, 'https://');
  const ogImgAlt = primaryImg?.alt || meta.openGraph.title;

  const isPrivatePage = page === 'watchlist' || page === 'dashboard';
  const seoHeadBlock = `
    <title>${escapeHtmlAttr(pageMetaTitle)}</title>
    <meta name="description" content="${escapeHtmlAttr(meta.description)}" />${
      page === 'home'
        ? ''
        : `\n    <meta name="keywords" content="${escapeHtmlAttr(meta.keywords)}" />`
    }
    <meta name="robots" content="${isPrivatePage ? 'noindex, nofollow' : 'index, follow, max-image-preview:large'}" />
    <link rel="canonical" href="${escapeHtmlAttr(meta.canonicalUrl)}" />
${prevNextHead ? `${prevNextHead}\n` : ''}${isPrivatePage ? '' : buildHreflangLinksHtml(meta.canonicalUrl)}
    <meta property="og:site_name" content="LayarDrama" />
    <meta property="og:locale" content="${escapeHtmlAttr(meta.ogLocale)}" />
    <meta property="og:type" content="${meta.openGraph.type}" />
    <meta property="og:title" content="${escapeHtmlAttr(pageMetaTitle)}" />
    <meta property="og:description" content="${escapeHtmlAttr(meta.openGraph.description)}" />
    <meta property="og:url" content="${escapeHtmlAttr(meta.openGraph.url)}" />
    <meta property="og:image" content="${escapeHtmlAttr(ogImgUrl)}" />
    <meta property="og:image:secure_url" content="${escapeHtmlAttr(ogSecureUrl)}" />
    <meta property="og:image:type" content="image/jpeg" />
    <meta property="og:image:width" content="${primaryImg?.width ?? 1200}" />
    <meta property="og:image:height" content="${primaryImg?.height ?? 630}" />
    <meta property="og:image:alt" content="${escapeHtmlAttr(ogImgAlt)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtmlAttr(pageMetaTitle)}" />
    <meta name="twitter:description" content="${escapeHtmlAttr(meta.twitter.description)}" />
    <meta name="twitter:image" content="${escapeHtmlAttr(ogImgUrl)}" />
    <meta name="twitter:url" content="${escapeHtmlAttr(meta.openGraph.url)}" />
    <script type="application/ld+json" id="layar-drama-jsonld">${serializeSafeJsonLd(
      jsonLd
    )}</script>
  `;

  const withHead = applyHtmlLangTag(stripStaticSeoHeadTags(html), ssrLang).replace(
    '</head>',
    `${seoHeadBlock}\n  </head>`
  );

  if (page === 'home') {
    const { html: homeRootHtml, shellProps } = buildSsrHomeRootHtml(
      ssrLang,
      meta.description,
      homeFeatured,
      initialHome
    );
    const shellScript = `<script>window.__INITIAL_SSR_SHELL__=${serializeInlineScriptJson(
      shellProps
    )};</script>`;
    const withShellHead = withHead.replace('</head>', `${shellScript}\n  </head>`);
    return injectRootSsrMarkup(withShellHead, homeRootHtml);
  }
  if (!isPrivatePage) {
    const renderedSectionList =
      Array.isArray(sectionItems) && sectionItems.length > 0
        ? `<section aria-label="${escapeHtmlAttr(sectionLabelMap[page] || 'Catalog')}">
      <h2>${escapeHtmlAttr(sectionLabelMap[page] || 'Catalog')} (${sectionItems.length})</h2>
      <ul>${sectionItems
        .slice(0, SSR_CATALOG_PAGE_SIZE)
        .map((item) => {
          const itemAlt = buildDescriptivePosterAlt(item.title, {
            providerName: item.providerLabel,
            isMovie: page === 'movies',
          });
          const imgHtml = item.cover
            ? `<img src="${escapeHtmlAttr(toAbsoluteImageUrl(item.cover, brandOrigin))}" alt="${escapeHtmlAttr(itemAlt)}" width="180" height="270" loading="lazy" /> `
            : '';
          const metaParts = [
            item.providerLabel ? escapeHtmlAttr(item.providerLabel) : '',
            item.episodeCount && item.episodeCount > 0 ? `${item.episodeCount} Episodes` : '',
            item.status ? escapeHtmlAttr(item.status) : '',
            item.genres && item.genres.length > 0
              ? item.genres.slice(0, 3).map((g) => escapeHtmlAttr(g)).join(', ')
              : '',
          ].filter(Boolean);
          const metaHtml = metaParts.length > 0 ? ` <span>(${metaParts.join(' · ')})</span>` : '';
          const descHtml = item.description
            ? `<p>${escapeHtmlAttr(trimDescriptionAtWordBoundary(item.description, 155))}</p>`
            : '';
          return `<li><a href="${escapeHtmlAttr(item.url)}">${imgHtml}${escapeHtmlAttr(item.title)}</a>${metaHtml}${descHtml}</li>`;
        })
        .join('')}</ul>
    </section>`
        : '';

    const sectionPaginationHtml = pagination
      ? buildSsrPaginationHtml(
          pagination.basePath,
          safePage,
          Math.max(sectionItems?.length || 0, pagination.total),
          pagination.pageSize,
          ssrLang
        )
      : '';

    const sectionEditorialLead =
      page === 'latest'
        ? ssrLang === 'id'
          ? 'Daftar drama pendek rilis terbaru lintas penyedia di LayarDrama. Setiap entri disaring tanpa duplikasi, menampilkan nama penyedia, jumlah episode, genre, serta tautan langsung ke halaman detail.'
          : 'Browse newly indexed vertical short drama releases across LayarDrama providers, deduplicated cleanly with provider names, episode counts, genres, and direct detail links.'
        : page === 'trending'
          ? ssrLang === 'id'
            ? 'Kumpulan serial pendek paling populer yang paling banyak ditonton saat ini di LayarDrama, lengkap dengan metadata penyedia dan tautan langsung ke detail episode.'
            : 'Discover the most popular trending short series currently watched on LayarDrama with clean metadata and direct episode navigation.'
          : meta.description;

    const ssrSectionRootHtml = `<main class="max-w-5xl mx-auto px-4 py-8 text-[#FAFAFA]">
      <nav aria-label="Breadcrumb"><a href="${brandOrigin}/">${escapeHtmlAttr(sectionLabelMap.home)}</a> / <span>${escapeHtmlAttr(sectionLabelMap[page] || 'Browse')}</span></nav>
      <h1>${escapeHtmlAttr(pageMetaTitle)}</h1>
      <p>${escapeHtmlAttr(sectionEditorialLead)}</p>
      ${renderedSectionList}
      ${sectionPaginationHtml}
      <nav aria-label="Navigation"><a href="${brandOrigin}/">${escapeHtmlAttr(sectionLabelMap.home)}</a> · <a href="${brandOrigin}/explore">${escapeHtmlAttr(sectionLabelMap.explore)}</a> · <a href="${brandOrigin}/trending">${escapeHtmlAttr(sectionLabelMap.trending)}</a> · <a href="${brandOrigin}/latest">${escapeHtmlAttr(sectionLabelMap.latest)}</a> · <a href="${brandOrigin}/vip">${escapeHtmlAttr(sectionLabelMap.vip)}</a> · <a href="${brandOrigin}/movies">${escapeHtmlAttr(sectionLabelMap.movies)}</a> · <a href="${brandOrigin}/providers">${escapeHtmlAttr(sectionLabelMap.providers)}</a> · <a href="${brandOrigin}/genre/ceo-romance">CEO Romance</a> · <a href="${brandOrigin}/provider/dramaboxv2">DramaBox V2</a> · <a href="${brandOrigin}/provider/melolov2">MeloLo V2</a> · <a href="${brandOrigin}/provider/netshort">NetShort</a> · <a href="${brandOrigin}/provider/animex">AnimeX</a></nav>
    </main>`;
    return injectRootSsrMarkup(withHead, ssrSectionRootHtml);
  }
  return withHead;
}

function injectProviderSeoIntoHtml(
  html: string,
  origin: string,
  provider: SsrProviderName,
  pathname: string,
  ssrLang: LanguageCode,
  items: Array<Record<string, unknown>> = [],
  page = 1,
  totalCount = items.length
): string {
  const brandOrigin = DEFAULT_SITE_ORIGIN;
  const ogImage = `${brandOrigin}${DEFAULT_OG_IMAGE_PATH}`;
  const provSlug = getProviderRouteSlug(provider);
  const canonicalPath = `/provider/${provSlug}`;
  const safePage = Math.max(1, Math.floor(page));
  const safeTotal = Math.max(items.length, Math.floor(totalCount));
  const effectivePathname =
    safePage > 1 ? `${canonicalPath}?page=${safePage}` : pathname || canonicalPath;
  const meta = generateMetadata({
    page: 'provider',
    lang: ssrLang,
    origin: brandOrigin,
    pathname: effectivePathname,
    providerName: provider,
    image: ogImage,
    keywords: [
      provider,
      `${provider} Short Drama`,
      'LayarDrama',
      'layar-drama.xyz',
      'Watch Free Vertical Drama Online',
    ],
  });
  const pageSuffix =
    safePage > 1
      ? ssrLang === 'id'
        ? ` — Halaman ${safePage}`
        : ` — Page ${safePage}`
      : '';
  const pageTitleText = buildBoundedPaginatedTitle(meta.title, safePage, ssrLang);
  const prevNextHead = buildHeadPrevNextLinks(
    canonicalPath,
    safePage,
    safeTotal,
    SSR_CATALOG_PAGE_SIZE
  );

  const ssrProviderCards: Array<{
    position: number;
    name: string;
    url: string;
    cover: string;
    providerName: string;
  }> = [];
  const seenProviderUrls = new Set<string>();
  const seenProviderIds = new Set<string>();
  const seenProviderTitles = new Set<string>();
  for (const item of items) {
    if (ssrProviderCards.length >= SSR_CATALOG_PAGE_SIZE) break;
    const title = cleanText(item.title ?? item.bookName, 'Short Drama');
    const itemProvName = cleanText(item.provider, provider);
    const rawId = cleanText(item.bookId ?? item.drama_id ?? item.id);
    const slug = resolveCanonicalDramaSlug({
      title,
      slug: cleanText(item.slug),
      bookId: rawId,
      provider: itemProvName,
    });
    const itemProvSlug = getProviderRouteSlug(itemProvName);
    const url = `${brandOrigin}/${itemProvSlug}/detail/${encodeURIComponent(slug)}`;
    const idKey = rawId ? `${itemProvName}:${rawId}`.toLowerCase() : '';
    const normTitle = title.toLowerCase().replace(/\s+/g, ' ');
    if (
      seenProviderUrls.has(url) ||
      (idKey && seenProviderIds.has(idKey)) ||
      (normTitle && seenProviderTitles.has(normTitle))
    ) {
      continue;
    }
    seenProviderUrls.add(url);
    if (idKey) seenProviderIds.add(idKey);
    if (normTitle) seenProviderTitles.add(normTitle);
    ssrProviderCards.push({
      position: (safePage - 1) * SSR_CATALOG_PAGE_SIZE + ssrProviderCards.length + 1,
      name: title,
      url,
      cover: cleanText(item.cover ?? item.coverWap),
      providerName: itemProvName,
    });
  }

  const itemListElements = ssrProviderCards.map((card) => ({
    '@type': 'ListItem',
    position: card.position,
    name: card.name,
    url: card.url,
  }));

  const providerSsrLabels: Record<
    LanguageCode,
    {
      home: string;
      providers: string;
      allProviders: string;
      exploreDramas: string;
      hdMovies: string;
      catalogHeading: string;
    }
  > = {
    id: {
      home: 'Beranda',
      providers: 'Provider',
      allProviders: 'Semua Provider',
      exploreDramas: 'Jelajahi Drama',
      hdMovies: 'Film HD',
      catalogHeading: 'Daftar Judul Drama',
    },
    en: {
      home: 'Home',
      providers: 'Providers',
      allProviders: 'All Providers',
      exploreDramas: 'Explore Dramas',
      hdMovies: 'HD Movies',
      catalogHeading: 'Drama Catalog',
    },
    cn: {
      home: '首页',
      providers: '片源平台',
      allProviders: '全部平台',
      exploreDramas: '探索短剧',
      hdMovies: '高清电影',
      catalogHeading: '剧集目录',
    },
    vi: {
      home: 'Trang chủ',
      providers: 'Nguồn phim',
      allProviders: 'Tất cả nguồn',
      exploreDramas: 'Khám phá phim',
      hdMovies: 'Phim HD',
      catalogHeading: 'Danh mục phim',
    },
    es: {
      home: 'Inicio',
      providers: 'Plataformas',
      allProviders: 'Todas las Plataformas',
      exploreDramas: 'Explorar Dramas',
      hdMovies: 'Películas HD',
      catalogHeading: 'Catálogo de Dramas',
    },
    pt: {
      home: 'Início',
      providers: 'Plataformas',
      allProviders: 'Todas as Plataformas',
      exploreDramas: 'Explorar Dramas',
      hdMovies: 'Filmes HD',
      catalogHeading: 'Catálogo de Dramas',
    },
    ko: {
      home: '홈',
      providers: '플랫폼',
      allProviders: '전체 플랫폼',
      exploreDramas: '드라마 탐색',
      hdMovies: 'HD 영화',
      catalogHeading: '드라마 카탈로그',
    },
    ja: {
      home: 'ホーム',
      providers: '配信元',
      allProviders: 'すべての配信元',
      exploreDramas: 'ドラマを探す',
      hdMovies: 'HD映画',
      catalogHeading: 'ドラマカタログ',
    },
    th: {
      home: 'หน้าแรก',
      providers: 'แพลตฟอร์ม',
      allProviders: 'แพลตฟอร์มทั้งหมด',
      exploreDramas: 'สำรวจซีรีส์',
      hdMovies: 'หนัง HD',
      catalogHeading: 'รายการซีรีส์',
    },
    ar: {
      home: 'الرئيسية',
      providers: 'المنصات',
      allProviders: 'كل المنصات',
      exploreDramas: 'استكشف الدراما',
      hdMovies: 'أفلام HD',
      catalogHeading: 'قائمة الدراما',
    },
    ms: {
      home: 'Utama',
      providers: 'Platform',
      allProviders: 'Semua Platform',
      exploreDramas: 'Teroka Drama',
      hdMovies: 'Filem HD',
      catalogHeading: 'Katalog Drama',
    },
    tl: {
      home: 'Tahanan',
      providers: 'Mga Platform',
      allProviders: 'Lahat ng Platform',
      exploreDramas: 'Mag-explore ng Drama',
      hdMovies: 'Mga HD Pelikula',
      catalogHeading: 'Katalogo ng Drama',
    },
  };
  const pLabels = providerSsrLabels[ssrLang] || providerSsrLabels.id;
  const providerSeo = buildProviderSeoLanding(provider, ssrLang);

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        name: pageTitleText,
        description: meta.description,
        url: meta.canonicalUrl,
        inLanguage: meta.inLanguage,
        isPartOf: {
          '@type': 'WebSite',
          name: 'LayarDrama',
          url: `${brandOrigin}/`,
        },
        ...(itemListElements.length > 0
          ? {
              mainEntity: {
                '@type': 'ItemList',
                numberOfItems: itemListElements.length,
                itemListElement: itemListElements,
              },
            }
          : {}),
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: pLabels.home, item: `${brandOrigin}/` },
          { '@type': 'ListItem', position: 2, name: pLabels.providers, item: `${brandOrigin}/providers` },
          { '@type': 'ListItem', position: 3, name: formatProviderDisplayName(provider), item: meta.canonicalUrl },
        ],
      },
      {
        '@type': 'FAQPage',
        mainEntity: providerSeo.faqs.map((faq) => ({
          '@type': 'Question',
          name: faq.q,
          acceptedAnswer: {
            '@type': 'Answer',
            text: faq.a,
          },
        })),
      },
    ],
  };

  const primaryImg = meta.openGraph.images[0];
  const resolvedOgImg = buildOgImageEndpointUrl(DEFAULT_OG_IMAGE_PATH, brandOrigin, meta.openGraph.title);
  const ogImgUrl = resolvedOgImg || primaryImg?.url || meta.openGraph.image;
  const ogSecureUrl = ogImgUrl.replace(/^http:\/\//i, 'https://');
  const ogImgAlt = primaryImg?.alt || meta.openGraph.title;

  const seoHeadBlock = `
    <title>${escapeHtmlAttr(pageTitleText)}</title>
    <meta name="description" content="${escapeHtmlAttr(meta.description)}" />
    <meta name="keywords" content="${escapeHtmlAttr(meta.keywords)}" />
    <meta name="robots" content="index, follow, max-image-preview:large" />
    <link rel="canonical" href="${escapeHtmlAttr(meta.canonicalUrl)}" />
${prevNextHead ? `${prevNextHead}\n` : ''}${buildHreflangLinksHtml(meta.canonicalUrl)}
    <meta property="og:site_name" content="LayarDrama" />
    <meta property="og:locale" content="${escapeHtmlAttr(meta.ogLocale)}" />
    <meta property="og:type" content="${meta.openGraph.type}" />
    <meta property="og:title" content="${escapeHtmlAttr(pageTitleText)}" />
    <meta property="og:description" content="${escapeHtmlAttr(meta.openGraph.description)}" />
    <meta property="og:url" content="${escapeHtmlAttr(meta.openGraph.url)}" />
    <meta property="og:image" content="${escapeHtmlAttr(ogImgUrl)}" />
    <meta property="og:image:secure_url" content="${escapeHtmlAttr(ogSecureUrl)}" />
    <meta property="og:image:type" content="image/jpeg" />
    <meta property="og:image:width" content="${primaryImg?.width ?? 1200}" />
    <meta property="og:image:height" content="${primaryImg?.height ?? 630}" />
    <meta property="og:image:alt" content="${escapeHtmlAttr(ogImgAlt)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtmlAttr(pageTitleText)}" />
    <meta name="twitter:description" content="${escapeHtmlAttr(meta.twitter.description)}" />
    <meta name="twitter:image" content="${escapeHtmlAttr(ogImgUrl)}" />
    <meta name="twitter:url" content="${escapeHtmlAttr(meta.openGraph.url)}" />
    <script type="application/ld+json" id="layar-drama-jsonld">${serializeSafeJsonLd(
      jsonLd
    )}</script>
  `;

  const providerDisplay = formatProviderDisplayName(provider);
  const ssrItemsHtml =
    ssrProviderCards.length > 0
      ? `<section aria-label="${escapeHtmlAttr(pLabels.catalogHeading)}"><h2>${escapeHtmlAttr(pLabels.catalogHeading)} ${escapeHtmlAttr(providerDisplay)} (${ssrProviderCards.length})</h2><ul>${ssrProviderCards
          .map((card) => {
            const imgAlt = buildDescriptivePosterAlt(card.name, {
              providerName: card.providerName,
            });
            const imgHtml = card.cover
              ? `<img src="${escapeHtmlAttr(toAbsoluteImageUrl(card.cover, brandOrigin))}" alt="${escapeHtmlAttr(imgAlt)}" width="180" height="270" loading="lazy" /> `
              : '';
            return `<li><a href="${escapeHtmlAttr(card.url)}">${imgHtml}${escapeHtmlAttr(card.name)}</a></li>`;
          })
          .join('')}</ul></section>`
      : '';
  const paginationHtml = buildSsrPaginationHtml(
    canonicalPath,
    safePage,
    safeTotal,
    SSR_CATALOG_PAGE_SIZE,
    ssrLang
  );

  const providerHeadingByLang: Record<LanguageCode, string> = {
    id: `Nonton Drama Pendek ${escapeHtmlAttr(providerDisplay)} Sub Indo HD di LayarDrama`,
    en: `Watch ${escapeHtmlAttr(providerDisplay)} Short Dramas Free in HD on LayarDrama`,
    cn: `在 LayarDrama 免费观看 ${escapeHtmlAttr(providerDisplay)} 高清短剧`,
    vi: `Xem Phim Ngắn ${escapeHtmlAttr(providerDisplay)} Vietsub HD Miễn Phí trên LayarDrama`,
    es: `Ver Dramas Cortos de ${escapeHtmlAttr(providerDisplay)} Gratis en HD en LayarDrama`,
    pt: `Assista Dramas Curtos de ${escapeHtmlAttr(providerDisplay)} Grátis em HD no LayarDrama`,
    ko: `LayarDrama에서 ${escapeHtmlAttr(providerDisplay)} 숏드라마 무료 HD 시청`,
    ja: `LayarDramaで ${escapeHtmlAttr(providerDisplay)} ショートドラマをHD無料視聴`,
    th: `ดูซีรีส์สั้น ${escapeHtmlAttr(providerDisplay)} ซับไทย HD ฟรีที่ LayarDrama`,
    ar: `شاهد الدراما القصيرة من ${escapeHtmlAttr(providerDisplay)} مجانًا بجودة HD على LayarDrama`,
    ms: `Tonton Drama Pendek ${escapeHtmlAttr(providerDisplay)} HD Percuma di LayarDrama`,
    tl: `Manood ng ${escapeHtmlAttr(providerDisplay)} Short Dramas nang Libre sa HD sa LayarDrama`,
  };
  const ssrProviderFaqsHtml = `<section aria-label="Frequently Asked Questions"><h2>${ssrLang === 'id' ? `Pertanyaan Umum Katalog ${escapeHtmlAttr(providerDisplay)}` : `${escapeHtmlAttr(providerDisplay)} Catalog FAQ`}</h2><dl>${providerSeo.faqs
    .map((faq) => `<div><dt>${escapeHtmlAttr(faq.q)}</dt><dd>${escapeHtmlAttr(faq.a)}</dd></div>`)
    .join('')}</dl></section>`;
  const ssrProviderBodyHtml = `<main class="max-w-5xl mx-auto px-4 py-8 text-[#FAFAFA]">
    <nav aria-label="Breadcrumb"><a href="${brandOrigin}/">${escapeHtmlAttr(pLabels.home)}</a> / <a href="${brandOrigin}/providers">${escapeHtmlAttr(pLabels.providers)}</a> / <span>${escapeHtmlAttr(providerDisplay)}</span></nav>
    <h1>${providerHeadingByLang[ssrLang] || providerHeadingByLang.en}${escapeHtmlAttr(pageSuffix)}</h1>
    <p>${escapeHtmlAttr(providerSeo.intro)}</p>
    <p>${escapeHtmlAttr(providerSeo.longDescription)}</p>
    ${ssrItemsHtml}
    ${paginationHtml}
    ${ssrProviderFaqsHtml}
    <nav aria-label="Provider Navigation"><a href="${brandOrigin}/latest">${ssrLang === 'id' ? 'Rilis Terbaru' : 'Latest Releases'}</a> · <a href="${brandOrigin}/trending">Trending</a> · <a href="${brandOrigin}/genre/ceo-romance">CEO Romance</a> · <a href="${brandOrigin}/providers">${escapeHtmlAttr(pLabels.allProviders)}</a> · <a href="${brandOrigin}/explore">${escapeHtmlAttr(pLabels.exploreDramas)}</a> · <a href="${brandOrigin}/movies">${escapeHtmlAttr(pLabels.hdMovies)}</a></nav>
  </main>`;

  const withHead = applyHtmlLangTag(stripStaticSeoHeadTags(html), ssrLang).replace(
    '</head>',
    `${seoHeadBlock}\n  </head>`
  );
  return injectRootSsrMarkup(withHead, ssrProviderBodyHtml);
}

export async function createServerApp(options?: { enableVite?: boolean }) {
  const enableVite = options?.enableVite ?? !IS_PROD;
  const app = express();
  app.set('trust proxy', 1);
  for (const compressionMw of createBrotliAndGzipMiddlewares()) {
    app.use(compressionMw);
  }
  app.use(express.json({ limit: '256kb' }));
  app.use(
    (
      err: unknown,
      req: Request,
      res: Response,
      next: (err?: unknown) => void
    ) => {
      if (!err) {
        next();
        return;
      }
      if (res.headersSent || res.writableEnded) {
        next(err);
        return;
      }
      const errObj = err as {
        type?: string;
        status?: number;
        statusCode?: number;
        message?: string;
      };
      const isJsonSyntaxError =
        err instanceof SyntaxError &&
        (errObj.type === 'entity.parse.failed' ||
          errObj.status === 400 ||
          errObj.statusCode === 400);
      const isPayloadTooLarge =
        errObj.type === 'entity.too.large' ||
        errObj.status === 413 ||
        errObj.statusCode === 413;

      if (req.path.startsWith('/api') || isJsonSyntaxError || isPayloadTooLarge) {
        if (isPayloadTooLarge) {
          res.status(413).json({
            ok: false,
            error: 'Request payload too large (max 256kb)',
          });
          return;
        }
        if (isJsonSyntaxError) {
          res.status(400).json({
            ok: false,
            error: 'Malformed JSON request body',
          });
          return;
        }
        const status =
          typeof errObj.status === 'number' && errObj.status >= 400 && errObj.status < 600
            ? errObj.status
            : 500;
        res.status(status).json({
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'Internal API middleware error',
        });
        return;
      }
      next(err);
    }
  );
  const rootDir = process.cwd();
  const distDir = path.resolve(rootDir, 'dist');

  app.use((req: Request, res: Response, next) => {
    if (
      req.path === '/sw.js' ||
      req.path === '/pwa-sw-v2.js' ||
      req.path === '/dev-sw.js' ||
      req.path === '/manifest.json' ||
      req.path === '/manifest.webmanifest'
    ) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
    next();
  });

  // Direct crawler-safe serving for /og-image.jpg (WhatsApp, Telegram, Facebook, X)
  app.get('/og-image.jpg', (req: Request, res: Response) => {
    const candidates = [
      path.resolve(distDir, 'og-image.jpg'),
      path.resolve(rootDir, 'public', 'og-image.jpg'),
    ];
    for (const filePath of candidates) {
      if (!fs.existsSync(filePath)) continue;
      const buf = fs.readFileSync(filePath);
      if (buf.length === 0) continue;
      res.status(200);
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Content-Length', String(buf.length));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader(
        'Cache-Control',
        'public, max-age=86400, stale-while-revalidate=604800'
      );
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.send(buf);
      return;
    }
    res.status(404).type('text/plain').send('OG image not found');
  });

  // Google Search Console HTML file verification (configured via GOOGLE_VERIFICATION_FILE)
  app.get(/^\/(google[a-z0-9_-]{4,120}\.html)$/i, (req: Request, res: Response, next) => {
    const configured = getGoogleVerificationFile();
    const requestedFile = req.path.replace(/^\/+/, '').trim();
    if (
      configured &&
      requestedFile.toLowerCase() === configured.filename.toLowerCase()
    ) {
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.status(200).type('text/html; charset=utf-8').send(configured.content);
      return;
    }
    next();
  });

  // IndexNow root verification key file (configured via INDEXNOW_KEY)
  app.get(/^\/([A-Za-z0-9-]{8,128})\.txt$/, (req: Request, res: Response, next) => {
    const configuredKey = getIndexNowKey();
    const requestedKey = req.path.replace(/^\/+/, '').replace(/\.txt$/i, '').trim();
    if (
      configuredKey &&
      requestedKey.toLowerCase() !== 'robots' &&
      requestedKey.toLowerCase() !== 'llms' &&
      requestedKey === configuredKey
    ) {
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.status(200).type('text/plain; charset=utf-8').send(configuredKey);
      return;
    }
    next();
  });

  // Single-hop 301 canonical host/protocol/slash/lowercase/legacy redirect on non-API GET/HEAD requests
  app.use((req: Request, res: Response, next) => {
    const redirect = computeSingleHopCanonicalRedirect(
      req,
      KEYWORD_SUBMENU_SLUG_SET,
      DEFAULT_SITE_ORIGIN
    );
    if (redirect) {
      res.setHeader('Cache-Control', redirect.cacheControl);
      res.redirect(301, redirect.redirectUrl);
      return;
    }
    next();
  });

  app.get('/llms.txt', (_req: Request, res: Response) => {
    const siteOrigin = DEFAULT_SITE_ORIGIN;
    const curatedLinks = CURATED_PROGRAMMATIC_PAGES.slice(0, 12).map(
      (p) => `- [${p.label}](${siteOrigin}/genre/${encodeURIComponent(p.slug)}): ${p.description}`
    );

    const markdown = [
      '# LayarDrama',
      '',
      `> LayarDrama (${siteOrigin}) adalah platform streaming drama pendek (short drama), serial Asia, drama China dan Korea, serta film gratis dengan dukungan subtitle Bahasa Indonesia (Sub Indo) maupun pilihan bahasa lainnya.`,
      `> LayarDrama (${siteOrigin}) is a free streaming platform for vertical short dramas, Asian series, Chinese & Korean dramas, and full-length movies with Indonesian subtitles (Sub Indo) and multilingual options.`,
      '',
      '## Primary Sections',
      `- [Home](${siteOrigin}/): Beranda LayarDrama — streaming drama pendek, serial Asia, drama China/Korea, dan film gratis Sub Indo.`,
      `- [Explore Catalog](${siteOrigin}/explore): Browse and watch free from the full multi-provider short drama catalog.`,
      `- [Providers Directory](${siteOrigin}/providers): Full directory of 82+ short drama providers including DramaBox V2, NetShort, MeloLo V2, AnyReel, ReelShort V2, GoodShort, and DramaWave.`,
      `- [Trending Series](${siteOrigin}/trending): Watch free daily most-watched and top-ranked short dramas.`,
      `- [Latest Releases](${siteOrigin}/latest): Watch free newly added episodes and recent drama premieres.`,
      `- [VIP Selection](${siteOrigin}/vip): Watch free premium vertical drama series and complete boxsets.`,
      `- [Movies](${siteOrigin}/movies): Watch free full-length Asian & international movies online in HD with Indonesian and English subtitles.`,
      `- [My Account](${siteOrigin}/account): User profile, saved watchlist, watch history, comments, and referral progress.`,
      '',
      '## Canonical Route Patterns',
      `- Detail Page: ${siteOrigin}/<provider>/detail/<slug>`,
      `- Episode Player: ${siteOrigin}/<provider>/watch/<slug>`,
      `- Provider Hub: ${siteOrigin}/provider/<provider-slug>`,
      `- Movie Detail: ${siteOrigin}/movie/detail/<slug>`,
      `- Movie Player: ${siteOrigin}/movie/watch/<slug>`,
      '',
      '## Providers & Curated Collections',
      `- [Multi-Provider Hub](${siteOrigin}/providers): Streaming aggregation across ${Object.keys(PROVIDER_LOGO_PATHS).length}+ short drama & movie providers including DramaBox V2, NetShort, MeloLo V2, AnyReel, ReelShort V2, GoodShort, DramaWave, LK21 Movies, and LookSeries Movies.`,
      ...curatedLinks,
      '',
      '## Machine-Readable Catalog & Site Info',
      `- [AI Catalog JSON](${siteOrigin}/ai-catalog.json): Structured JSON metadata, collections, providers, and featured catalog index.`,
      `- [XML Sitemap](${siteOrigin}/sitemap.xml): Standard sitemap index for homepage, categories, providers, dramas, and movies.`,
      `- [Robots Policy](${siteOrigin}/robots.txt): Crawler access rules and sitemap declarations.`,
      '',
    ].join('\n');

    res
      .status(200)
      .setHeader('Content-Type', 'text/markdown; charset=utf-8')
      .setHeader('Cache-Control', 'public, max-age=3600')
      .send(markdown);
  });

  app.get('/ai-catalog.json', async (req: Request, res: Response) => {
    const origin = resolveOrigin(req);
    const siteOrigin = DEFAULT_SITE_ORIGIN;
    let featuredItems: Array<{
      id: string;
      title: string;
      provider: string;
      url: string;
      cover?: string;
      chapterCount?: number;
      description?: string;
    }> = [];

    try {
      const [cached, cachedMovies] = await Promise.all([
        getCachedDramasForSitemap(18),
        listMoviesForSitemapFromDb(6).catch(() => []),
      ]);
      const dramaEntries = cached.dramas.slice(0, 18).map((item) => {
        const safeImageLoc = resolveGooglebotImageLoc(item.cover);
        const cleanedDesc = cleanSynopsis(item.description);
        const effectiveDesc =
          cleanedDesc ||
          resolveFactualSynopsisFallback({
            title: item.title,
            rawDescription: item.description,
            providerName: item.provider,
            episodeCount: item.chapterCount,
            lang: 'id',
          }).synopsis;
        return {
          id: item.bookId,
          title: item.title,
          provider: item.provider,
          url: `${siteOrigin}/${getProviderRouteSlug(item.provider)}/detail/${encodeURIComponent(item.slug)}`,
          cover: safeImageLoc
            ? buildOgImageEndpointUrl(safeImageLoc, siteOrigin, item.title)
            : undefined,
          chapterCount: item.chapterCount,
          description: effectiveDesc || undefined,
        };
      });
      let movieEntries = cachedMovies.slice(0, 6).map((m) => {
        const safeImageLoc = resolveGooglebotImageLoc(m.cover);
        return {
          id: m.slug,
          title: m.title,
          provider: /^ls-/i.test(m.slug) ? 'LookSeries' : 'LK21',
          url: `${siteOrigin}/movie/detail/${encodeURIComponent(m.slug)}`,
          ...(safeImageLoc
            ? { cover: buildOgImageEndpointUrl(safeImageLoc, siteOrigin, m.title) }
            : {}),
          chapterCount: 1,
        };
      });
      if (movieEntries.length === 0) {
        const homeMovies = await getLk21Home(getMolaToken, origin).catch(() => null);
        const flat = (homeMovies?.rows || []).flatMap((r) => r.items || []);
        const seenSlug = new Set<string>();
        for (const item of flat) {
          const slug = cleanText(item.slug).toLowerCase();
          const title = cleanText(item.title);
          const hasCover = Boolean(cleanText(item.cover || item.coverHz || item.coverVt));
          if (
            !slug ||
            !title ||
            !hasCover ||
            isMovieMarkedUnavailable(slug) ||
            seenSlug.has(slug)
          ) {
            continue;
          }
          seenSlug.add(slug);
          movieEntries.push({
            id: slug,
            title,
            provider: 'LK21',
            url: `${siteOrigin}/movie/detail/${encodeURIComponent(slug)}`,
            chapterCount: 1,
          });
          if (movieEntries.length >= 6) break;
        }
      }
      featuredItems = [...dramaEntries, ...movieEntries].slice(0, 24);
    } catch {
      featuredItems = [];
    }

    const seenProvSlugs = new Set<string>();
    const providerDirectory = Object.keys(PROVIDER_SLUG_MAP)
      .filter((name) => name !== 'LK21' && name !== 'LookSeries')
      .map((name) => ({
        name,
        slug: getProviderRouteSlug(name),
      }))
      .filter((entry) => {
        if (seenProvSlugs.has(entry.slug)) return false;
        seenProvSlugs.add(entry.slug);
        return true;
      })
      .map((entry) => ({
        ...entry,
        url: `${siteOrigin}/provider/${entry.slug}`,
      }));

    const payload = {
      schemaVersion: '1.0',
      name: 'LayarDrama',
      url: siteOrigin,
      description:
        `LayarDrama (${siteOrigin}) is a free streaming platform for short dramas (drama pendek), Asian series, Chinese & Korean dramas, and HD movies with Indonesian subtitles (Sub Indo) and multilingual options.`,
      language: 'id, en',
      supportedLanguages: ['id', 'en'],
      generatedAt: new Date().toISOString(),
      endpoints: {
        home: `${siteOrigin}/`,
        explore: `${siteOrigin}/explore`,
        providersHub: `${siteOrigin}/providers`,
        trending: `${siteOrigin}/trending`,
        latest: `${siteOrigin}/latest`,
        vip: `${siteOrigin}/vip`,
        movies: `${siteOrigin}/movies`,
        account: `${siteOrigin}/account`,
        detailPattern: `${siteOrigin}/<provider>/detail/<slug>`,
        watchPattern: `${siteOrigin}/<provider>/watch/<slug>`,
        providerPattern: `${siteOrigin}/provider/<slug>`,
        lookseriesForYouApi: `${siteOrigin}/api/lookseries/foryou`,
        llmsTxt: `${siteOrigin}/llms.txt`,
        homeCatalogApi: `${siteOrigin}/api/home`,
        catalogFilterApi: `${siteOrigin}/api/catalog/filter`,
        sitemap: `${siteOrigin}/sitemap.xml`,
        robotsTxt: `${siteOrigin}/robots.txt`,
      },
      providers: Object.keys(PROVIDER_LOGO_PATHS),
      providerDirectory,
      collections: CURATED_PROGRAMMATIC_PAGES.map((p) => ({
        slug: p.slug,
        title: p.label,
        description: p.description,
        url: `${siteOrigin}/genre/${encodeURIComponent(p.slug)}`,
      })),
      featuredItems,
    };

    res
      .status(200)
      .setHeader('Content-Type', 'application/json; charset=utf-8')
      .setHeader('Cache-Control', 'public, max-age=1800')
      .send(JSON.stringify(payload, null, 2));
  });

  app.get('/robots.txt', (_req: Request, res: Response) => {
    const siteOrigin = DEFAULT_SITE_ORIGIN;
    res
      .status(200)
      .type('text/plain; charset=utf-8')
      .setHeader('Cache-Control', 'public, max-age=3600')
      .send(
        [
          'User-agent: *',
          'Allow: /',
          'Allow: /assets/',
          'Allow: /*.css',
          'Allow: /*.js',
          'Allow: /*.css?*',
          'Allow: /*.js?*',
          'Allow: /explore',
          'Allow: /trending',
          'Allow: /latest',
          'Allow: /movies',
          'Allow: /providers',
          'Allow: /provider/',
          'Allow: /*/detail/',
          'Allow: /genre/',
          'Allow: /category/',
          'Allow: /sub-menu/',
          'Allow: /tag/',
          'Allow: /vip',
          'Allow: /llms.txt',
          'Allow: /ai-catalog.json',
          'Allow: /og-image.jpg',
          'Allow: /sitemap.xml',
          'Allow: /sitemaps/',
          'Allow: /api/og',
          'Allow: /api/og?*',
          'Disallow: /*/watch/',
          'Disallow: /watch/',
          'Disallow: /search',
          'Disallow: /tg',
          'Disallow: /telegram',
          'Disallow: /spin',
          'Disallow: /rewards',
          'Disallow: /referral',
          'Disallow: /admin',
          'Disallow: /login',
          'Disallow: /auth',
          'Disallow: /account',
          'Disallow: /dashboard',
          'Disallow: /watchlist',
          'Disallow: /seo-status',
          'Disallow: /_serverFn/',
          'Disallow: /api/',
          'Disallow: /*.m3u8',
          'Disallow: /*.m3u8?*',
          'Disallow: /*?token=*',
          'Disallow: /*&token=*',
          'Disallow: /*?st=*',
          'Disallow: /*&st=*',
          'Disallow: /*?ref=*',
          'Disallow: /*&ref=*',
          'Disallow: /*?ep=*',
          'Disallow: /*&ep=*',
          'Disallow: /*?q=*',
          'Disallow: /*&q=*',
          '',
          `Sitemap: ${siteOrigin}/sitemaps/en.xml`,
          `Sitemap: ${siteOrigin}/sitemaps/es.xml`,
          `Sitemap: ${siteOrigin}/sitemaps/pt.xml`,
          `Sitemap: ${siteOrigin}/sitemaps/th.xml`,
          `Sitemap: ${siteOrigin}/sitemaps/ar.xml`,
          `Sitemap: ${siteOrigin}/sitemaps/tl.xml`,
          `Sitemap: ${siteOrigin}/sitemap.xml`,
          '',
        ].join('\n')
      );
  });

  // Register XML sitemap routes BEFORE Vite / static file handlers so /sitemaps/*.xml is never intercepted
  registerSitemapRoutes(app, {
    molatvApiBase: MOLATV_API_BASE,
    getMolaToken,
    resolveOrigin,
    cleanText,
    slugifyTitle,
    escapeXml,
    isValidSitemapSlug,
  });

  // Deprecated video sitemap cleanly returns 404 + noindex
  app.get('/video-sitemap.xml', (_req: Request, res: Response) => {
    res.status(404);
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
    res.type('text/plain; charset=utf-8').send('Not found');
  });

  let vite: ViteDevServer | null = null;
  if (!IS_PROD && enableVite) {
    const { createServer: createViteServer } = await import('vite');
    vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'custom',
    });
    app.get('/@vite/client', async (_req: Request, res: Response, next) => {
      try {
        const result = await vite!.transformRequest('/@vite/client');
        if (!result?.code) {
          if (!res.headersSent && !res.writableEnded) {
            next();
          }
          return;
        }
        const patched = result.code
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR/WS disabled in middlewareMode */'
          )
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;'
          )
          .replace(
            'else throw new SendBeforeConnectError("invoke was called before connect");',
            'else return undefined;'
          );
        if (res.headersSent || res.writableEnded) return;
        res
          .type('application/javascript')
          .set('Cache-Control', 'no-cache')
          .send(patched);
        return;
      } catch {
        if (!res.headersSent && !res.writableEnded) {
          next();
        }
      }
    });
    app.use(vite.middlewares);
  } else {
    const publicDir = path.resolve(rootDir, 'public');
    for (const staticMw of createStaticAssetMiddlewares(distDir, publicDir)) {
      app.use(staticMw);
    }
  }

  app.get('/api/health', async (_req: Request, res: Response) => {
    try {
      const db = await pingDb();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, service: 'layar-drama-ssr', db });
    } catch (err) {
      res.status(503).json({
        ok: false,
        service: 'layar-drama-ssr',
        db: { ok: false, latencyMs: 0, engine: 'error' },
        error: err instanceof Error ? err.message : 'Health check failed',
      });
    }
  });

  app.get('/api/geo/language', async (req: Request, res: Response) => {
    try {
      const geo = await detectIpGeoForRequest(req);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        countryCode: geo.countryCode,
        language: geo.lang,
        source: geo.source,
        isLocalIp: geo.isLocalIp,
      });
    } catch {
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        countryCode: null,
        language: 'id',
        source: 'error-fallback',
        isLocalIp: false,
      });
    }
  });

  // Database-cached Home endpoint (reads cache first, stale-while-revalidate async refresh)
  app.get('/api/home', async (req: Request, res: Response) => {
    const lang = typeof req.query.lang === 'string' ? req.query.lang : 'id';
    const provider =
      typeof req.query.provider === 'string' ? req.query.provider : 'All';
    const forceRefresh =
      req.query.refresh === '1' ||
      req.query.refresh === 'true' ||
      req.query.force === '1';
    try {
      const data = await getCachedHomeData(
        getMolaToken(),
        lang,
        provider,
        forceRefresh
      );
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.setHeader(
        'Cache-Control',
        'public, max-age=120, stale-while-revalidate=900'
      );
      res.setHeader(
        'X-Home-Cache',
        data.cached ? (data.stale ? 'STALE' : 'HIT') : 'MISS'
      );
      res.setHeader('X-Home-Storage', data.storage);
      res.json(data);
    } catch {
      const now = Date.now();
      res.status(200).json({
        lang,
        provider,
        heroSpotlights: [],
        trendingTop: [],
        hotReleases: [],
        catalogGrid: [],
        providerCounts: {},
        updatedAt: now,
        expiresAt: now + 30_000,
        cached: false,
        stale: false,
        source: 'empty-fallback',
        storage: 'memory',
      });
    }
  });

  // Manual async revalidation trigger for Home cache
  app.post('/api/home/revalidate', async (req: Request, res: Response) => {
    try {
      const { ipHash } = extractClientSecurityHashes(req);
      if (!isNodeTestRunner && getAdminPayoutSecret()) {
        if (!verifyAdminPayoutAuth(req, res)) return;
      } else if (isEndpointRateLimited(`home_reval:${ipHash || 'anon'}`, 12, 60_000)) {
        res.status(429).json({ ok: false, error: 'Too many revalidation requests' });
        return;
      }
      const lang =
        typeof req.query.lang === 'string'
          ? req.query.lang
          : typeof req.body?.lang === 'string'
          ? req.body.lang
          : 'en';
      const provider =
        typeof req.query.provider === 'string'
          ? req.query.provider
          : typeof req.body?.provider === 'string'
          ? req.body.provider
          : 'All';
      const shouldClear =
        req.query.clear === '1' ||
        req.query.clear === 'true' ||
        req.body?.clear === true;
      if (shouldClear) {
        await clearHomeCatalogCache({ lang, provider });
        clearSitemapServiceCache();
      }
      const result = triggerAsyncHomeRevalidate(getMolaToken(), lang, provider);
      res.status(result.started ? 202 : 200).json({
        ok: true,
        cleared: shouldClear,
        revalidating: result.started,
        cacheKey: result.cacheKey,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error:
          err instanceof Error ? err.message : 'Failed to trigger home revalidation',
      });
    }
  });

  app.post('/api/home/cache-clear', async (req: Request, res: Response) => {
    try {
      const { ipHash } = extractClientSecurityHashes(req);
      if (!isNodeTestRunner && getAdminPayoutSecret()) {
        if (!verifyAdminPayoutAuth(req, res)) return;
      } else if (isEndpointRateLimited(`home_clear:${ipHash || 'anon'}`, 12, 60_000)) {
        res.status(429).json({ ok: false, error: 'Too many cache clear requests' });
        return;
      }
      const lang =
        typeof req.query.lang === 'string'
          ? req.query.lang
          : typeof req.body?.lang === 'string'
          ? req.body.lang
          : undefined;
      const provider =
        typeof req.query.provider === 'string'
          ? req.query.provider
          : typeof req.body?.provider === 'string'
          ? req.body.provider
          : undefined;
      const includeApiFeedCache =
        req.query.all === '1' || req.body?.includeApiFeedCache === true;
      const result = await clearHomeCatalogCache({
        lang,
        provider,
        includeApiFeedCache,
      });
      clearSitemapServiceCache();
      const shouldWarm =
        req.query.warm !== '0' && req.body?.warm !== false && Boolean(getMolaToken());
      if (shouldWarm) {
        triggerAsyncHomeRevalidate(getMolaToken(), lang ?? 'en', provider ?? 'All');
      }
      res.json({
        ok: true,
        ...result,
        warming: shouldWarm,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error:
          err instanceof Error ? err.message : 'Failed to clear home cache',
      });
    }
  });

  app.get('/api/home/cache-status', async (_req: Request, res: Response) => {
    try {
      res.json(await getHomeCacheStatus());
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to inspect cache status',
      });
    }
  });

  let cachedPlatformsPayload: {
    expiresAt: number;
    platforms: Array<{
      id: string;
      slug: string;
      name: string;
      logo: string;
      icon: string;
    }>;
  } | null = null;

  app.get('/api/platforms', async (_req: Request, res: Response) => {
    try {
      const now = Date.now();
      if (cachedPlatformsPayload && now < cachedPlatformsPayload.expiresAt) {
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.json({
          ok: true,
          source: `${MOLA_PLATFORM_ORIGIN}/#platforms`,
          cached: true,
          platforms: cachedPlatformsPayload.platforms,
        });
        return;
      }

      const liveSlugLogos = new Map<string, { name?: string; logo: string }>();
      const skipLivePlatformFetch =
        IS_TEST_RUNTIME || process.env.KD_SKIP_EXTERNAL_FETCH === '1';
      if (!skipLivePlatformFetch) {
        try {
          const upstream = await fetch(`${MOLA_PLATFORM_ORIGIN}/`, {
            method: 'GET',
            headers: {
              Accept: 'text/html',
              'User-Agent': 'LayarDrama/2.0 (+https://layar-drama.xyz)',
            },
            signal: AbortSignal.timeout(5000),
          });
          if (upstream.ok) {
            const html = await upstream.text();
            const cards = html.matchAll(/<a[^>]*class="plat-card"[^>]*>([\s\S]*?)<\/a>/gi);
            for (const match of cards) {
              const cardHtml = match[0];
              const slug = (cardHtml.match(/data-slug="([^"]+)"/i) || [])[1]?.trim().toLowerCase();
              const imgPath = (cardHtml.match(/src="([^"]+)"/i) || [])[1]?.trim();
              const label = (cardHtml.match(/class="plat-name"[^>]*>([^<]+)</i) || [])[1]?.trim();
              if (slug && imgPath) {
                const absLogo = imgPath.startsWith('http')
                  ? imgPath
                  : `${MOLA_PLATFORM_ORIGIN}${imgPath.startsWith('/') ? '' : '/'}${imgPath}`;
                liveSlugLogos.set(slug, { name: label, logo: absLogo });
              }
            }
          }
        } catch {
          // Fallback safely to static verified mapping below
        }
      }

      const platforms = Object.entries(PROVIDER_LOGO_PATHS).map(([id, fallbackPath]) => {
        const slug =
          PROVIDER_SLUG_MAP[id as keyof typeof PROVIDER_SLUG_MAP] || id.toLowerCase();
        const liveEntry = liveSlugLogos.get(slug);
        const officialLogo =
          liveEntry?.logo || `${MOLA_PLATFORM_ORIGIN}${fallbackPath}`;
        return {
          id,
          slug,
          name: liveEntry?.name || id,
          logo: officialLogo,
          icon: officialLogo,
        };
      });

      cachedPlatformsPayload = {
        expiresAt: now + 6 * 60 * 60 * 1000,
        platforms,
      };

      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.json({
        ok: true,
        source: `${MOLA_PLATFORM_ORIGIN}/#platforms`,
        cached: false,
        platforms,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load platforms',
      });
    }
  });

  function sanitizeMolaUrlString(str: string): string {
    if (!str.startsWith('https://api.molatv.id/api') && !str.startsWith('http://api.molatv.id/api')) {
      return str;
    }
    try {
      const parsed = new URL(str);
      parsed.searchParams.delete('token');
      const subPath = parsed.pathname.replace(/^\/api/, '');
      const qs = parsed.searchParams.toString();
      return `/api/mola${subPath}${qs ? `?${qs}` : ''}`;
    } catch {
      return str;
    }
  }

  function sanitizeMolaPayload(val: unknown): unknown {
    if (typeof val === 'string') return sanitizeMolaUrlString(val);
    if (Array.isArray(val)) return val.map(sanitizeMolaPayload);
    if (val && typeof val === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        out[k] = sanitizeMolaPayload(v);
      }
      return out;
    }
    return val;
  }

  // --- Dedicated LK21 & LookSeries Movies API Routers ---
  // MOLA_API_TOKEN is injected strictly inside server services and never sent to the client.
  app.use(
    '/api/lk21',
    createLk21Router({
      getToken: getMolaToken,
      resolveOrigin,
    })
  );
  app.use(
    '/api/lookseries',
    createLookSeriesRouter({
      getToken: getMolaToken,
      resolveOrigin,
    })
  );

  // Mandatory server-side gateway for all https://api.molatv.id/api/* requests.
  // Injects MOLA_API_TOKEN exclusively on the server and strips embedded tokens from responses.
  app.use('/api/mola', async (req: Request, res: Response) => {
    if (res.headersSent || res.writableEnded) return;
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const rawPath = req.url || '/';
    if (rawPath === '/' || rawPath.startsWith('/?')) {
      res.status(400).json({
        ok: false,
        success: false,
        error: 'Missing Mola provider endpoint path',
      });
      return;
    }
    if (rawPath.includes('..') || rawPath.includes('@') || !rawPath.startsWith('/')) {
      res.status(400).json({ ok: false, success: false, error: 'Invalid API gateway path' });
      return;
    }
    if (
      /^\/(dramabox|storyreel|vibeshort|shortmax|idrama|reelshort)(?:\/|$|\?)/i.test(
        rawPath
      )
    ) {
      res.status(410).json({
        ok: false,
        success: false,
        error: 'Legacy v1 provider endpoint is disabled; use canonical v2.',
      });
      return;
    }

    const canonicalGatewayPath = rawPath
      .replace(/^\/melolov2(?=\/|\?|$)/i, '/melolo')
      .replace(/^\/idrama_v2(?=\/|\?|$)/i, '/idramav2')
      .replace(/^\/reelshort_v2(?=\/|\?|$)/i, '/reelshortv2');

    const token = getMolaToken();
    if (!token) {
      res.status(503).json({
        success: false,
        error: 'Server MOLA_API_TOKEN is not configured.',
      });
      return;
    }

    let upstreamUrl: URL;
    try {
      upstreamUrl = new URL(`${MOLATV_API_BASE}${canonicalGatewayPath}`);
      if (upstreamUrl.origin !== 'https://api.molatv.id') {
        res.status(403).json({ success: false, error: 'Forbidden upstream origin' });
        return;
      }
      upstreamUrl.searchParams.set('token', token);
    } catch {
      res.status(400).json({ success: false, error: 'Malformed upstream API URL' });
      return;
    }

    const cacheableListGet =
      req.method === 'GET' && isCacheableMolaListPath(rawPath);
    const cacheableDetailGet =
      req.method === 'GET' && isCacheableMolaDetailOrEpisodePath(rawPath);
    const isCacheableGet = cacheableListGet || cacheableDetailGet;
    const molaCacheKey = `mola:${rawPath}`;
    const cacheTtlMs = cacheableDetailGet ? API_DETAIL_CACHE_TTL_MS : undefined;

    if (isCacheableGet) {
      const cached = await getCachedMolaApiResponse(molaCacheKey);
      if (cached) {
        if (cached.stale) {
          markApiRevalidating(molaCacheKey, async () => {
            try {
              const refreshRes = await fetch(upstreamUrl.toString(), {
                method: 'GET',
                headers: { Accept: 'application/json' },
                signal: AbortSignal.timeout(8000),
              });
              if (refreshRes.ok) {
                const refreshText = await refreshRes.text();
                const parsed = JSON.parse(refreshText);
                const sanitized = JSON.stringify(sanitizeMolaPayload(parsed));
                setCachedMolaApiResponse(
                  molaCacheKey,
                  refreshRes.status,
                  sanitized,
                  cacheTtlMs
                );
              }
            } catch {
              // Preserve existing cache on background refresh failure
            }
          });
        }
        if (res.headersSent || res.writableEnded) return;
        res.status(cached.statusCode);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('X-Mola-Cache', cached.stale ? 'STALE' : 'HIT');
        res.send(cached.payloadJson);
        return;
      }
    }

    const isDecryptRoute = upstreamUrl.pathname.toLowerCase().endsWith('/decrypt');
    const upstreamAbort = new AbortController();
    let clientClosed = false;
    const markClientClosed = () => {
      if (res.writableFinished) return;
      clientClosed = true;
      upstreamAbort.abort();
    };
    res.once('close', markClientClosed);
    req.once('aborted', markClientClosed);
    const upstreamTimer = setTimeout(
      () => upstreamAbort.abort(),
      isDecryptRoute ? 15000 : 8000
    );

    try {
      if (clientClosed || res.destroyed || res.writableEnded) {
        return;
      }

      const upstreamHeaders: Record<string, string> = {
        Accept: req.get('accept') || '*/*',
      };
      const rangeHeader = req.get('range');
      if (rangeHeader) {
        upstreamHeaders.Range = rangeHeader;
      }

      const upstream = await fetch(upstreamUrl.toString(), {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        headers: upstreamHeaders,
        signal: upstreamAbort.signal,
      });

      if (clientClosed || res.destroyed || res.writableEnded) {
        return;
      }

      const contentType =
        upstream.headers.get('content-type') || 'application/octet-stream';
      const lowerCt = contentType.toLowerCase();

      if (lowerCt.includes('application/json') || lowerCt.includes('text/json')) {
        const text = await upstream.text();
        if (clientClosed || res.destroyed || res.writableEnded) {
          return;
        }
        try {
          const parsed = JSON.parse(text);
          const acceptHeader = (req.get('accept') || '').toLowerCase();
          if (
            upstream.ok &&
            isDecryptRoute &&
            !acceptHeader.includes('application/json')
          ) {
            const pObj =
              parsed && typeof parsed === 'object'
                ? (parsed as Record<string, unknown>)
                : null;
            const dObj =
              pObj?.data && typeof pObj.data === 'object'
                ? (pObj.data as Record<string, unknown>)
                : pObj;
            const resolvedMediaUrl = cleanText(
              dObj?.url ??
                dObj?.videoUrl ??
                dObj?.video_url ??
                dObj?.streamUrl ??
                dObj?.stream_url ??
                pObj?.url ??
                pObj?.videoUrl
            );
            if (resolvedMediaUrl && /^https?:\/\//i.test(resolvedMediaUrl)) {
              const targetHeaders: Record<string, string> = {
                Accept: req.get('accept') || '*/*',
              };
              if (rangeHeader) {
                targetHeaders.Range = rangeHeader;
              }
              const { response: mediaRes } = await fetchWithValidatedRedirects(
                new URL(resolvedMediaUrl),
                () => ({
                  method: req.method === 'HEAD' ? 'HEAD' : 'GET',
                  headers: targetHeaders,
                  signal: upstreamAbort.signal,
                }),
                isSafePublicHttpUrl,
                isSafePublicHttpUrl
              );
              if (clientClosed || res.destroyed || res.writableEnded) {
                return;
              }
              const mediaCt =
                mediaRes.headers.get('content-type') || 'video/mp4';
              res.status(mediaRes.status);
              res.setHeader('Content-Type', mediaCt);
              res.setHeader('Access-Control-Allow-Origin', '*');
              const mediaRange = mediaRes.headers.get('content-range');
              const mediaAcceptRanges = mediaRes.headers.get('accept-ranges');
              const mediaLen = mediaRes.headers.get('content-length');
              if (mediaRange) res.setHeader('Content-Range', mediaRange);
              if (mediaAcceptRanges) {
                res.setHeader('Accept-Ranges', mediaAcceptRanges);
              }
              if (mediaLen) res.setHeader('Content-Length', mediaLen);
              if (mediaRes.body) {
                pipeWebStreamToExpress(
                  mediaRes.body,
                  req,
                  res,
                  'Decrypted media stream interrupted'
                );
              } else {
                res.send(Buffer.from(await mediaRes.arrayBuffer()));
              }
              return;
            }
          }

          if (clientClosed || res.destroyed || res.writableEnded) {
            return;
          }
          res.status(upstream.status);
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          const sanitized = JSON.stringify(sanitizeMolaPayload(parsed));
          if (isCacheableGet && upstream.ok) {
            setCachedMolaApiResponse(
              molaCacheKey,
              upstream.status,
              sanitized,
              cacheTtlMs
            );
            res.setHeader('X-Mola-Cache', 'MISS');
          } else if (
            upstream.ok &&
            /\/(search|cari|detail|list|rank|hot|new|recommend|foryou|drama|populer|terbaru|anime|asia)/i.test(
              upstreamUrl.pathname
            )
          ) {
            indexMolaPayloadToCatalog(rawPath, sanitized);
          }
          // Auto-detect new episodes returned on episode-list API calls & trigger Google Indexing API
          if (
            upstream.ok &&
            /(allepisode|episodes|chapter)/i.test(upstreamUrl.pathname)
          ) {
            const bookIdCand = cleanText(
              upstreamUrl.searchParams.get('book_id') ??
                upstreamUrl.searchParams.get('drama_id') ??
                upstreamUrl.searchParams.get('playlet_id') ??
                upstreamUrl.searchParams.get('album_id') ??
                upstreamUrl.searchParams.get('vid') ??
                upstreamUrl.searchParams.get('bookId') ??
                upstreamUrl.searchParams.get('dramaId') ??
                upstreamUrl.searchParams.get('id')
            );
            const seg = (upstreamUrl.pathname.match(/\/api\/([^/?]+)/i)?.[1] || '').toLowerCase();
            const parsedObj = parsed as Record<string, unknown> | unknown[];
            const epList = Array.isArray(parsedObj)
              ? parsedObj
              : Array.isArray((parsedObj as Record<string, unknown>)?.data)
              ? ((parsedObj as Record<string, unknown>).data as unknown[])
              : Array.isArray((parsedObj as Record<string, unknown>)?.episodes)
              ? ((parsedObj as Record<string, unknown>).episodes as unknown[])
              : [];
            if (bookIdCand && epList.length > 0) {
              const provName = parseSsrProviderName(seg);
              void updateCatalogEpisodeCountIfHigherInDb(
                bookIdCand,
                provName,
                epList.length
              )
                .then((updated) => {
                  if (updated && updated.increased) {
                    return notifyCatalogAdditionsToGoogle(
                      [
                        {
                          dramaId: bookIdCand,
                          provider: provName,
                          slug: updated.slug,
                          chapterCount: updated.chapterCount,
                          reason: 'new_episode',
                        },
                      ],
                      resolveOrigin(req)
                    );
                  }
                  return [];
                })
                .catch(() => {});
            }
          }
          res.send(sanitized);
        } catch {
          if (clientClosed || res.destroyed || res.writableEnded) {
            return;
          }
          res.status(upstream.status);
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.send(text);
        }
        return;
      }

      if (
        lowerCt.includes('mpegurl') ||
        upstreamUrl.pathname.toLowerCase().endsWith('.m3u8')
      ) {
        const playlist = await upstream.text();
        if (clientClosed || res.destroyed || res.writableEnded) {
          return;
        }
        const wrapPlaylistTarget = (target: string) => {
          try {
            const abs = new URL(target, upstreamUrl.toString()).toString();
            if (abs.startsWith(MOLATV_API_BASE)) {
              return sanitizeMolaUrlString(abs);
            }
            return `/api/proxy?url=${encodeURIComponent(abs)}`;
          } catch {
            return target;
          }
        };
        const rewritten = playlist
          .split('\n')
          .map((line) => {
            const trimmed = line.trim();
            if (!trimmed) return line;
            if (trimmed.startsWith('#')) {
              return line.replace(/URI="([^"]+)"/gi, (_m, uri) => {
                return `URI="${wrapPlaylistTarget(uri)}"`;
              });
            }
            return wrapPlaylistTarget(trimmed);
          })
          .join('\n');
        res.status(upstream.status);
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.send(rewritten);
        return;
      }

      if (clientClosed || res.destroyed || res.writableEnded) {
        return;
      }
      res.status(upstream.status);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Access-Control-Allow-Origin', '*');
      const contentRange = upstream.headers.get('content-range');
      const acceptRanges = upstream.headers.get('accept-ranges');
      const contentLength = upstream.headers.get('content-length');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      if (contentLength) res.setHeader('Content-Length', contentLength);

      if (upstream.body) {
        pipeWebStreamToExpress(
          upstream.body,
          req,
          res,
          'Upstream API gateway stream interrupted'
        );
        return;
      } else {
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (!clientClosed && !res.destroyed && !res.headersSent && !res.writableEnded) {
          res.send(buf);
        }
        return;
      }
    } catch (err) {
      if (clientClosed || res.destroyed || res.writableEnded) {
        return;
      }
      if (cacheableListGet) {
        const staleFallback = await getCachedMolaApiResponse(molaCacheKey).catch(
          () => null
        );
        if (staleFallback && !res.headersSent && !clientClosed) {
          res.status(staleFallback.statusCode);
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('X-Mola-Cache', 'STALE-FALLBACK');
          res.send(staleFallback.payloadJson);
          return;
        }
      }
      if (!res.headersSent && !clientClosed) {
        const message =
          err instanceof Error ? err.message : 'Upstream API gateway error';
        res.status(502).json({ success: false, error: message });
      }
    } finally {
      clearTimeout(upstreamTimer);
      res.off('close', markClientClosed);
      req.off('aborted', markClientClosed);
    }
  });

  const ALLOWED_PROXY_HOSTS =
    /(^|\.)(molatv\.id|assetsy\.de|playcdn\.de|videonode\.de|netshort\.com|dramaboxdb\.com|dramabox\.com|hwztchapter\.com|anyreel\.app|fizzopic\.org|fizzopic\.net|melolostatic\.com|melolo\.com|melolo\.net|vidivo\.me|shortswave\.com|meloshort\.com|petadrama\.com|wolftv\.online|ibyteimg\.com|bytedrama\.com|bytedance\.com|byteoversea\.com|ibytedtos\.com|byteimg\.com|pstatp\.com|bytecdn\.cn|bytegoofy\.com|ttwstatic\.com|bytegecko\.com|byteeffecttos\.com|toutiaovod\.com|snssdk\.com|kalostv\.com|stardusttv\.cc|stardust-tv\.com|miniepisode\.media|aliyuncs\.com|aliyundrive\.com|ydstatic\.com|cloudfront\.net|my-drama\.tv|kjcdn\.com|drt768\.com|cdreader\.com|blinkdrama\.life|shorttv\.live|wetvinfo\.com|cubetv\.cc|janzhoutec\.com|flareflow\.tv|nsstorage\.space|freeshort\.xyz|toonshort\.com|tqshort\.com|dramadash\.app|cloudflarestream\.com|storyreel\.life|vibeshort\.live|farsunpteltd\.com|mydramawave\.com|tiktokcdn\.com|flextv\.cc|vigloo\.com|idrama\.video|goodshort\.com|crazymaplestudios\.com|joyreels\.com|jinchuanlingyun\.com|cloudonward\.net|iqiyipic\.com|iqiyi\.com|akamaized\.net|b-cdn\.net|bunnycdn\.com|fastly\.net|vimeocdn\.com|googleapis\.com)$/i;
  const ALLOWED_HTTP_HOSTS =
    /(^|\.)(bytedrama\.com|bytedance\.com|iqiyipic\.com|iqiyi\.com|fizzopic\.org|melolostatic\.com|ibyteimg\.com|byteoversea\.com)$/i;
  const MAX_PROXY_IMAGE_BYTES = 15 * 1024 * 1024;

  const isPrivateOrBlockedProxyHost = (hostname: string): boolean => {
    const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
    if (!h) return true;
    if (
      h === 'localhost' ||
      h === '::1' ||
      h === '::' ||
      h.startsWith('::ffff:') ||
      h.endsWith('.local') ||
      h.endsWith('.internal') ||
      /^(?:\d+|0x[0-9a-f]+)$/i.test(h) ||
      h.startsWith('127.') ||
      h.startsWith('10.') ||
      h.startsWith('192.168.') ||
      h.startsWith('169.254.') ||
      /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h) ||
      /^(fc|fd|fe80)/i.test(h) ||
      h === '0.0.0.0'
    ) {
      return true;
    }
    const ipv4Match = h.match(/^172\.(\d{1,3})\./);
    if (ipv4Match) {
      const second = Number(ipv4Match[1]);
      if (second >= 16 && second <= 31) return true;
    }
    return false;
  };

  const isPermittedProxyUrl = (candidateUrl: URL): boolean => {
    const isAllowedProto =
      candidateUrl.protocol === 'https:' ||
      (candidateUrl.protocol === 'http:' &&
        ALLOWED_HTTP_HOSTS.test(candidateUrl.hostname));
    return (
      isAllowedProto &&
      !isPrivateOrBlockedProxyHost(candidateUrl.hostname) &&
      ALLOWED_PROXY_HOSTS.test(candidateUrl.hostname)
    );
  };

  const buildProxyUpstreamHeaders = (
    targetUrl: URL,
    req: Request
  ): Record<string, string> => {
    const isPlaylistOrVideo = /\.(?:m3u8|mp4|webm|ts|m4s)(?:$|\?)/i.test(
      targetUrl.pathname
    );
    const headers: Record<string, string> = {
      Accept: isPlaylistOrVideo
        ? req.get('accept') || '*/*'
        : 'image/webp,image/png,image/jpeg,image/avif,image/*;q=0.8,*/*;q=0.5',
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    };
    const rangeHeader = req.get('range');
    if (rangeHeader) {
      headers.Range = rangeHeader;
    }
    if (targetUrl.hostname.endsWith('cdreader.com')) {
      headers.Referer = 'https://www.moboreels.com/';
      headers.Origin = 'https://www.moboreels.com';
    }
    return headers;
  };

  const sendCachedProxyImage = (
    res: Response,
    buf: Buffer,
    contentType: string
  ) => {
    if (res.headersSent || res.writableEnded) return;
    res.status(200);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(buf);
    return;
  };

  const storeProxyHeicCache = (
    cacheKey: string,
    buf: Buffer,
    contentType: string,
    ttlMs = 30 * 60 * 1000
  ) => {
    if (heicCache.size >= 150) {
      const firstKey = heicCache.keys().next().value;
      if (firstKey) heicCache.delete(firstKey);
    }
    heicCache.set(cacheKey, {
      buf,
      contentType,
      expiresAt: Date.now() + ttlMs,
    });
  };

  app.get('/api/proxy', async (req: Request, res: Response) => {
    if (res.headersSent || res.writableEnded) return;
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Missing url query parameter' });
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).json({ error: 'Invalid target URL' });
      return;
    }

    if (!isPermittedProxyUrl(parsed)) {
      res.status(403).json({ error: 'Target host is not permitted' });
      return;
    }

    const rawProviderParam =
      typeof req.query.provider === 'string' ? req.query.provider.trim() : '';
    const rawBookIdParam =
      typeof req.query.bookId === 'string' ? req.query.bookId.trim() : '';
    const safeBookIdParam = /^[a-zA-Z0-9_-]{1,128}$/.test(rawBookIdParam)
      ? rawBookIdParam
      : '';
    const shouldRefreshCover =
      req.query.refresh === '1' &&
      Boolean(rawProviderParam) &&
      Boolean(safeBookIdParam);

    const cacheHit = heicCache.get(parsed.toString());
    if (cacheHit && Date.now() < cacheHit.expiresAt) {
      sendCachedProxyImage(res, cacheHit.buf, cacheHit.contentType);
      return;
    }

    const fetchAndMaybeConvertImage = async (
      targetUrl: URL
    ): Promise<{
      upstream: globalThis.Response;
      finalUrl: URL;
      contentType: string;
      isM3u8: boolean;
    }> => {
      const { response: upstream, finalUrl } = await fetchWithValidatedRedirects(
        targetUrl,
        (hopUrl) => ({
          method: 'GET',
          headers: buildProxyUpstreamHeaders(hopUrl, req),
          signal: AbortSignal.timeout(15000),
        }),
        isPermittedProxyUrl,
        isSafePublicHttpUrl
      );
      const contentType =
        upstream.headers.get('content-type') || 'application/octet-stream';
      const isM3u8 =
        finalUrl.pathname.toLowerCase().endsWith('.m3u8') ||
        contentType.toLowerCase().includes('mpegurl');
      return { upstream, finalUrl, contentType, isM3u8 };
    };

    const resolveRecoveredCoverUrl = async (): Promise<URL | null> => {
      if (!rawProviderParam || !safeBookIdParam) return null;
      try {
        const ssrProv = parseSsrProviderName(rawProviderParam);
        const refreshed = await fetchDramaForSsr(safeBookIdParam, ssrProv);
        const freshRaw = unwrapProxiedPosterUrl(refreshed.drama?.cover || '');
        if (!freshRaw || freshRaw === parsed.toString()) return null;
        const freshUrl = new URL(freshRaw);
        return isPermittedProxyUrl(freshUrl) ? freshUrl : null;
      } catch {
        return null;
      }
    };

    try {
      let activeUrl = parsed;
      const preExpired =
        shouldRefreshCover && isExpiredSignedPosterUrl(parsed.toString());
      if (preExpired) {
        const recovered = await resolveRecoveredCoverUrl();
        if (recovered) activeUrl = recovered;
      }

      let fetched: {
        upstream: globalThis.Response;
        finalUrl: URL;
        contentType: string;
        isM3u8: boolean;
      };
      try {
        fetched = await fetchAndMaybeConvertImage(activeUrl);
      } catch (firstErr) {
        if (rawProviderParam && safeBookIdParam) {
          const recovered = await resolveRecoveredCoverUrl();
          if (recovered) {
            activeUrl = recovered;
            fetched = await fetchAndMaybeConvertImage(activeUrl);
          } else {
            throw firstErr;
          }
        } else {
          throw firstErr;
        }
      }

      if (
        !fetched.upstream.ok &&
        rawProviderParam &&
        safeBookIdParam &&
        activeUrl.toString() === parsed.toString()
      ) {
        const recovered = await resolveRecoveredCoverUrl();
        if (recovered) {
          const retried = await fetchAndMaybeConvertImage(recovered);
          if (retried.upstream.ok) {
            activeUrl = recovered;
            fetched = retried;
          }
        }
      }

      const { upstream, finalUrl, contentType, isM3u8 } = fetched;
      activeUrl = finalUrl;

      if (upstream.ok && isM3u8) {
        const rawPlaylist = await upstream.text();
        if (rawPlaylist.length > 0) {
          const wrapProxy = (target: string) => {
            try {
              const abs = new URL(target, activeUrl.toString()).toString();
              return `/api/proxy?url=${encodeURIComponent(abs)}`;
            } catch {
              return target;
            }
          };
          const rewritten = rawPlaylist
            .split('\n')
            .map((line) => {
              const trimmed = line.trim();
              if (!trimmed) return line;
              if (trimmed.startsWith('#')) {
                return line.replace(/URI="([^"]+)"/gi, (_m, uri) => {
                  return `URI="${wrapProxy(uri)}"`;
                });
              }
              return wrapProxy(trimmed);
            })
            .join('\n');
          res.status(200);
          res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
          res.setHeader('Access-Control-Allow-Origin', '*');
          res.setHeader('Cache-Control', 'public, max-age=60');
          res.send(rewritten);
          return;
        }
      }

      const lowerCt = contentType.toLowerCase();
      const lowerPath = activeUrl.pathname.toLowerCase();
      const maybeHeicOrImageBuffer =
        lowerCt.includes('image/heic') ||
        lowerCt.includes('image/heif') ||
        lowerPath.endsWith('.heic') ||
        lowerPath.endsWith('.heif') ||
        (upstream.ok &&
          (lowerCt.includes('octet-stream') ||
            lowerCt.startsWith('image/') ||
            activeUrl.hostname.toLowerCase().includes('fizzopic') ||
            activeUrl.hostname.toLowerCase().includes('ibyteimg') ||
            activeUrl.hostname.toLowerCase().includes('melolo')));

      const contentLenHeader = Number(upstream.headers.get('content-length') || 0);
      if (
        upstream.ok &&
        maybeHeicOrImageBuffer &&
        (!contentLenHeader || contentLenHeader <= MAX_PROXY_IMAGE_BYTES)
      ) {
        const bodyBuffer = Buffer.from(await upstream.arrayBuffer());
        if (bodyBuffer.length > 0) {
          const isHeicPayload =
            lowerCt.includes('image/heic') ||
            lowerCt.includes('image/heif') ||
            lowerPath.endsWith('.heic') ||
            lowerPath.endsWith('.heif') ||
            isHeicMagicBuffer(bodyBuffer);

          if (isHeicPayload) {
            try {
              const converted = await convertHeicForBrowser(bodyBuffer);
              storeProxyHeicCache(activeUrl.toString(), converted.buf, converted.contentType);
              if (activeUrl.toString() !== parsed.toString()) {
                storeProxyHeicCache(
                  parsed.toString(),
                  converted.buf,
                  converted.contentType,
                  10 * 60 * 1000
                );
              }
              sendCachedProxyImage(res, converted.buf, converted.contentType);
              return;
            } catch {
              const fallbackMime = detectImageMimeType(bodyBuffer);
              if (fallbackMime) {
                sendCachedProxyImage(res, bodyBuffer, fallbackMime);
                return;
              }
              res.status(502).json({ error: 'Failed to decode HEIC image for browser' });
              return;
            }
          }

          const sniffedMime = detectImageMimeType(bodyBuffer) || contentType;
          sendCachedProxyImage(res, bodyBuffer, sniffedMime);
          return;
        }
      }

      if (res.headersSent || res.writableEnded) return;
      res.status(upstream.status);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Access-Control-Allow-Origin', '*');
      const contentRange = upstream.headers.get('content-range');
      const acceptRanges = upstream.headers.get('accept-ranges');
      const contentLength = upstream.headers.get('content-length');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      if (contentLength) res.setHeader('Content-Length', contentLength);
      if (contentType.startsWith('image/')) {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=120');
      }

      if (upstream.body) {
        pipeWebStreamToExpress(
          upstream.body,
          req,
          res,
          'Upstream proxy stream interrupted'
        );
        return;
      } else {
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (!res.headersSent && !res.writableEnded) {
          res.send(buf);
        }
        return;
      }
    } catch (err) {
      if (!res.headersSent) {
        const message =
          err instanceof Error ? err.message : 'Upstream proxy request failed';
        res.status(502).json({ error: message });
      }
    }
  });

  const getDefaultOgBuffer = async (): Promise<{
    buf: Buffer;
    contentType: string;
  }> => {
    if (cachedDefaultOgResult) return cachedDefaultOgResult;
    const directJpegCandidates = [
      path.resolve(rootDir, 'public', 'og-image.jpg'),
      path.resolve(distDir, 'og-image.jpg'),
    ];
    for (const jpegPath of directJpegCandidates) {
      if (!fs.existsSync(jpegPath)) continue;
      const rawBuf = fs.readFileSync(jpegPath);
      if (rawBuf.length > 0 && detectImageMimeType(rawBuf) === 'image/jpeg') {
        cachedDefaultOgResult = { buf: rawBuf, contentType: 'image/jpeg' };
        return cachedDefaultOgResult;
      }
    }
    const candidatePaths = [
      path.resolve(rootDir, 'public', 'layardrama-spin-hero.jpg'),
      path.resolve(rootDir, 'public', 'layardrama-icon.png'),
    ];
    for (const candidatePath of candidatePaths) {
      if (!fs.existsSync(candidatePath)) continue;
      const rawBuf = fs.readFileSync(candidatePath);
      if (rawBuf.length === 0) continue;
      try {
        const jpegBuf = await convertImageBufferToOgJpeg(rawBuf);
        cachedDefaultOgResult = { buf: jpegBuf, contentType: 'image/jpeg' };
        return cachedDefaultOgResult;
      } catch {
        const detected = detectImageMimeType(rawBuf);
        if (detected) {
          cachedDefaultOgResult = { buf: rawBuf, contentType: detected };
          return cachedDefaultOgResult;
        }
      }
    }
    return { buf: Buffer.alloc(0), contentType: 'image/jpeg' };
  };

  // Pre-warm default OG 1200x630 JPEG in background so first crawler hit is instant
  void getDefaultOgBuffer().catch(() => {});

  // Dedicated OpenGraph 1200x630 JPEG Endpoint (/api/og) for WhatsApp, Facebook & X link previews
  app.get('/api/og', async (req: Request, res: Response) => {
    const sendOgImage = (buf: Buffer, contentType: string) => {
      if (res.headersSent || res.writableEnded) return;
      const actualMime = detectImageMimeType(buf) || contentType || 'image/jpeg';
      res.status(200);
      res.setHeader('Content-Type', actualMime);
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader(
        'Cache-Control',
        'public, max-age=86400, stale-while-revalidate=604800'
      );
      res.setHeader('Content-Length', String(buf.length));
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.send(buf);
      return;
    };

    const unwrapOgTargetUrl = (rawInput: string): string => {
      let current = (rawInput || '').trim();
      for (let depth = 0; depth < 3; depth += 1) {
        if (!current) return '';
        if (current.startsWith('//')) {
          current = `https:${current}`;
          continue;
        }
        if (current.startsWith('/api/proxy?') || current.startsWith('/api/og?')) {
          try {
            const parsed = new URL(current, DEFAULT_SITE_ORIGIN);
            const inner = parsed.searchParams.get('url');
            if (inner) {
              current = inner.trim();
              continue;
            }
          } catch {
            return current;
          }
        }
        if (current.startsWith('http://') || current.startsWith('https://')) {
          try {
            const parsed = new URL(current);
            if (
              (parsed.pathname === '/api/proxy' || parsed.pathname === '/api/og') &&
              parsed.searchParams.get('url')
            ) {
              current = parsed.searchParams.get('url')!.trim();
              continue;
            }
          } catch {
            return current;
          }
        }
        break;
      }
      return current;
    };

    const reqHost = (
      (req.headers['x-forwarded-host'] as string | undefined)
        ?.split(',')[0]
        ?.trim() ||
      req.get('host') ||
      ''
    )
      .split(':')[0]
      .toLowerCase();

    let targetUrl = unwrapOgTargetUrl(
      typeof req.query.url === 'string' ? req.query.url : ''
    );

    // If URL points to our own static public assets, resolve directly to local path (skip self-HTTP fetch)
    if (targetUrl.startsWith('http://') || targetUrl.startsWith('https://')) {
      try {
        const parsedSelf = new URL(targetUrl);
        const host = parsedSelf.hostname.toLowerCase();
        const isOwnHost =
          host === 'layar-drama.xyz' ||
          host === 'www.layar-drama.xyz' ||
          (reqHost && host === reqHost);
        if (isOwnHost && parsedSelf.pathname.startsWith('/')) {
          targetUrl = parsedSelf.pathname;
        }
      } catch {
        // ignore
      }
    }

    const cacheKey = targetUrl || '__default_og__';
    const cached = ogImageCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      sendOgImage(cached.buf, cached.contentType);
      return;
    }

    const readLocalPublicAsset = (relPath: string): Buffer | null => {
      const publicDir = path.resolve(rootDir, 'public');
      const normalizedRel = decodeURIComponent(relPath.split('?')[0] || '').replace(
        /^\/+/,
        ''
      );
      if (!normalizedRel) return null;
      const candidatePath = path.resolve(publicDir, normalizedRel);
      if (
        candidatePath.startsWith(publicDir + path.sep) &&
        fs.existsSync(candidatePath) &&
        fs.statSync(candidatePath).isFile()
      ) {
        return fs.readFileSync(candidatePath);
      }
      return null;
    };

    const fetchRemotePosterBuffer = async (parsed: URL): Promise<Buffer | null> => {
      const buildHeaders = (referer?: string): Record<string, string> => {
        const headers: Record<string, string> = {
          Accept: 'image/avif,image/webp,image/apng,image/jpeg,image/png,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        };
        if (referer) {
          headers.Referer = referer;
        }
        return headers;
      };

      const defaultReferer = parsed.hostname.endsWith('cdreader.com')
        ? 'https://www.moboreels.com/'
        : parsed.hostname.includes('iqiyi')
        ? 'https://www.iq.com/'
        : undefined;

      const attemptFetch = async (referer?: string): Promise<Buffer | null> => {
        const { response: upstream } = await fetchWithValidatedRedirects(
          parsed,
          () => ({
            method: 'GET',
            headers: buildHeaders(referer),
            signal: AbortSignal.timeout(4500),
          }),
          isSafePublicHttpUrl,
          isSafePublicHttpUrl
        );
        if (!upstream.ok) return null;
        const ct = (upstream.headers.get('content-type') || '').toLowerCase();
        if (
          ct.includes('text/html') ||
          ct.includes('application/json') ||
          ct.includes('application/xml') ||
          ct.includes('image/svg+xml')
        ) {
          return null;
        }
        const arr = await upstream.arrayBuffer();
        if (arr.byteLength === 0 || arr.byteLength > 10 * 1024 * 1024) {
          return null;
        }
        const buf = Buffer.from(arr);
        return isSupportedImageOrHeicBuffer(buf) ? buf : null;
      };

      const first = await attemptFetch(defaultReferer).catch(() => null);
      if (first) return first;

      // Retry once with target origin referer or without referer if hotlink blocked
      const fallbackReferer = defaultReferer ? undefined : `${parsed.origin}/`;
      return attemptFetch(fallbackReferer).catch(() => null);
    };

    try {
      let sourceBuf: Buffer | null = null;

      if (targetUrl && targetUrl.startsWith('/')) {
        sourceBuf = readLocalPublicAsset(targetUrl);
      } else if (targetUrl) {
        try {
          const parsed = new URL(targetUrl);
          if (isSafePublicHttpUrl(parsed)) {
            sourceBuf = await fetchRemotePosterBuffer(parsed);
          }
        } catch {
          sourceBuf = null;
        }
      }

      if (sourceBuf && sourceBuf.length > 0) {
        let outBuf: Buffer | null = null;
        let outMime = 'image/jpeg';
        try {
          outBuf = await convertImageBufferToOgJpeg(sourceBuf);
        } catch {
          const detected = detectImageMimeType(sourceBuf);
          if (detected === 'image/jpeg' || detected === 'image/png' || detected === 'image/webp') {
            outBuf = sourceBuf;
            outMime = detected;
          }
        }

        if (outBuf && outBuf.length > 0) {
          if (ogImageCache.size >= 250) {
            const oldest = ogImageCache.keys().next().value;
            if (oldest) ogImageCache.delete(oldest);
          }
          ogImageCache.set(cacheKey, {
            buf: outBuf,
            contentType: outMime,
            expiresAt: Date.now() + 6 * 60 * 60 * 1000,
          });
          sendOgImage(outBuf, outMime);
          return;
        }
      }
    } catch {
      // Fall through cleanly to default brand OG JPEG
    }

    if (res.headersSent || res.writableEnded) return;

    const isStrictPosterOnly =
      req.query.strict === '1' || req.query.strict === 'true';

    if (isStrictPosterOnly) {
      res.status(404).end();
      return;
    }

    const fallback = await getDefaultOgBuffer();
    if (res.headersSent || res.writableEnded) return;
    if (fallback.buf.length > 0) {
      sendOgImage(fallback.buf, fallback.contentType);
      return;
    }
    res.status(404).end();
    return;
  });

  // --- HMAC-SHA256 Signed Video Stream Security ---

  const streamSigningSecret = getStreamSigningSecret();

  const signStreamToken = (targetUrl: string, uid: string, ttlMs = 2 * 60 * 60 * 1000) => {
    const exp = Date.now() + ttlMs;
    const payloadJson = JSON.stringify({ u: targetUrl, e: exp, a: uid.slice(0, 64) });
    const payloadB64 = Buffer.from(payloadJson, 'utf-8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', streamSigningSecret)
      .update(payloadB64)
      .digest('base64url');
    return { token: `${payloadB64}.${sig}`, exp };
  };

  const verifyStreamToken = (
    rawToken: string
  ): { url: string; exp: number; actor: string } | null => {
    const parts = rawToken.split('.');
    if (parts.length !== 2) return null;
    const [payloadB64, providedSig] = parts;
    if (!payloadB64 || !providedSig) return null;
    const expectedSig = crypto
      .createHmac('sha256', streamSigningSecret)
      .update(payloadB64)
      .digest('base64url');
    const bufA = Buffer.from(providedSig, 'utf-8');
    const bufB = Buffer.from(expectedSig, 'utf-8');
    if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
      return null;
    }
    try {
      const parsed = JSON.parse(
        Buffer.from(payloadB64, 'base64url').toString('utf-8')
      ) as { u?: string; e?: number; a?: string };
      if (!parsed.u || !parsed.e || Date.now() > parsed.e) {
        return null;
      }
      return { url: parsed.u, exp: parsed.e, actor: parsed.a || 'guest' };
    } catch {
      return null;
    }
  };

  const signAdActorId = (actorId: string): string => {
    const sig = crypto
      .createHmac('sha256', streamSigningSecret)
      .update(`ad_actor:${actorId}`)
      .digest('base64url');
    return `${actorId}.${sig}`;
  };

  const verifySignedAdActorToken = (rawToken: string): string | null => {
    const parts = (rawToken || '').trim().split('.');
    if (parts.length !== 2) return null;
    const [actorId, providedSig] = parts;
    if (!/^anon_[a-zA-Z0-9_-]{8,48}$/.test(actorId) || !providedSig) return null;
    const expectedSig = crypto
      .createHmac('sha256', streamSigningSecret)
      .update(`ad_actor:${actorId}`)
      .digest('base64url');
    const a = Buffer.from(providedSig, 'utf-8');
    const b = Buffer.from(expectedSig, 'utf-8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    return actorId;
  };

  const resolveAdGateActor = (
    req: Request,
    res: Response
  ): { actorKey: string; actorToken?: string; viaCookie: boolean } => {
    const { session, viaCookie } = extractAuthSessionFromRequest(req);
    if (session?.uid) {
      return { actorKey: `user:${session.uid}`, viaCookie };
    }
    const cookies = parseCookiesMap(req.get('cookie'));
    const cookieToken = cookies.ld_ad_actor || '';
    const headerToken = (req.get('x-ld-ad-token') || '').trim();
    const verifiedCookieActor = verifySignedAdActorToken(cookieToken);
    const verifiedHeaderActor = !verifiedCookieActor
      ? verifySignedAdActorToken(headerToken)
      : null;

    if (verifiedCookieActor) {
      return {
        actorKey: verifiedCookieActor,
        actorToken: cookieToken,
        viaCookie: true,
      };
    }
    if (verifiedHeaderActor) {
      return {
        actorKey: verifiedHeaderActor,
        actorToken: headerToken,
        viaCookie: false,
      };
    }

    const freshActorId = `anon_${crypto.randomBytes(12).toString('hex')}`;
    const signedToken = signAdActorId(freshActorId);
    const secure = isHttpsRequest(req);
    const cookieFlags = secure
      ? 'Secure; SameSite=None; Partitioned'
      : 'SameSite=Lax';
    res.setHeader(
      'Set-Cookie',
      `ld_ad_actor=${encodeURIComponent(signedToken)}; Path=/; Max-Age=${7 * 86400}; HttpOnly; ${cookieFlags}`
    );
    return {
      actorKey: freshActorId,
      actorToken: signedToken,
      viaCookie: false,
    };
  };

  const AD_URL_WHITELIST = new Set<string>(MANDATORY_AD_URLS);

  app.get('/api/ads/unlock-status', async (req: Request, res: Response) => {
    try {
      const secHashes = extractClientSecurityHashes(req);
      if (isEndpointRateLimited(`ads-status:${secHashes.ipHash || 'anon'}`, 120, 60_000)) {
        res.status(429).json({ ok: false, error: 'Too many requests' });
        return;
      }
      const mediaKey = cleanText(
        typeof req.query.mediaKey === 'string' ? req.query.mediaKey : ''
      ).slice(0, 160);
      if (!mediaKey) {
        res.status(400).json({ ok: false, error: 'Missing mediaKey' });
        return;
      }
      const epNum = Math.max(1, Math.floor(Number(req.query.ep) || 1));
      const { actorKey, actorToken } = resolveAdGateActor(req, res);
      const status = await getAdUnlockStatusForActor(actorKey, mediaKey, epNum);

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        mediaKey,
        unlockedBlocks: status.unlockedBlocks,
        blockStart: status.blockStart,
        blockEnd: status.blockEnd,
        adsCompleted: status.adsCompleted,
        allowed: status.allowed,
        adUrls: status.adUrls,
        lastAdUrl: status.lastAdUrl,
        freePassActive: Boolean(status.freePassActive),
        freePassUntil: status.freePassUntil ?? null,
        ...(actorToken ? { actorToken } : {}),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to inspect ad unlock status',
      });
    }
  });

  app.post('/api/ads/unlock', async (req: Request, res: Response) => {
    try {
      const secHashes = extractClientSecurityHashes(req);
      if (isEndpointRateLimited(`ads-unlock:${secHashes.ipHash || 'anon'}`, 45, 60_000)) {
        res.status(429).json({ ok: false, error: 'Too many unlock requests' });
        return;
      }
      const { actorKey, actorToken, viaCookie } = resolveAdGateActor(req, res);
      if (viaCookie && !isTrustedSameOriginMutation(req)) {
        res.status(403).json({ ok: false, error: 'Untrusted origin' });
        return;
      }
      if (isEndpointRateLimited(`ads-unlock-actor:${actorKey}`, 25, 60_000)) {
        res.status(429).json({ ok: false, error: 'Rate limit exceeded' });
        return;
      }

      const mediaKey = cleanText(req.body?.mediaKey).slice(0, 160);
      const episodeNumber = Math.floor(Number(req.body?.episodeNumber) || 0);
      const adUrl = cleanText(req.body?.adUrl);
      const rawStep = req.body?.adStep;
      const adStep =
        rawStep === undefined || rawStep === null ? 0 : Math.floor(Number(rawStep));

      if (!mediaKey || episodeNumber < 1) {
        res.status(400).json({ ok: false, error: 'Invalid mediaKey or episodeNumber' });
        return;
      }
      if (episodeNumber >= 2) {
        if (adStep !== 1 && adStep !== 2) {
          res.status(400).json({
            ok: false,
            reason: 'invalid_ad_step',
            error: 'adStep must be 1 or 2',
          });
          return;
        }
        if (!AD_URL_WHITELIST.has(adUrl)) {
          res.status(400).json({
            ok: false,
            reason: 'invalid_ad_url',
            error: 'Unrecognized sponsor ad URL',
          });
          return;
        }
      }

      const committed = await recordAdBlockUnlock({
        actorKey,
        mediaKey,
        episodeNumber,
        adUrl,
        adStep,
        ipHash: secHashes.ipHash,
      });

      res.setHeader('Cache-Control', 'no-store');
      if (!committed.ok) {
        const errorMessageMap: Record<string, string> = {
          invalid_ad_url: 'Invalid sponsor ad URL',
          invalid_ad_step: 'Invalid ad step (expected 1 or 2)',
          step1_required: 'Ad 1 must be verified before Ad 2',
          duplicate_ad_url: 'Ad 2 must use a different sponsor URL than Ad 1',
          invalid_input: 'Invalid request payload',
        };
        res.status(400).json({
          ok: false,
          reason: committed.reason,
          error: (committed.reason && errorMessageMap[committed.reason]) || 'Unlock failed',
          blockStart: committed.blockStart,
          blockEnd: committed.blockEnd,
          adsCompleted: committed.adsCompleted,
          allowed: false,
          adUrls: committed.adUrls,
          lastAdUrl: committed.lastAdUrl,
          unlockedBlocks: committed.unlockedBlocks,
        });
        return;
      }
      res.json({
        ok: true,
        mediaKey,
        blockStart: committed.blockStart,
        blockEnd: committed.blockEnd,
        adsCompleted: committed.adsCompleted,
        allowed: committed.allowed,
        adUrls: committed.adUrls,
        lastAdUrl: committed.lastAdUrl,
        unlockedBlocks: committed.unlockedBlocks,
        ...(actorToken ? { actorToken } : {}),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to unlock episode block',
      });
    }
  });

  app.post('/api/stream/sign', (req: Request, res: Response) => {
    try {
      const secHashes = extractClientSecurityHashes(req);
      if (isEndpointRateLimited(`stream-sign:${secHashes.ipHash || 'anon'}`, 90, 60_000)) {
        res.status(429).json({ ok: false, error: 'Too many stream sign requests' });
        return;
      }
      const rawUrl = cleanText(req.body?.url);
      const uid = cleanText(req.body?.uid, 'guest');
      if (!rawUrl) {
        res.status(400).json({ ok: false, error: 'Missing stream url' });
        return;
      }
      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        res.status(400).json({ ok: false, error: 'Invalid stream url' });
        return;
      }
      const isAllowedProto =
        parsed.protocol === 'https:' ||
        (parsed.protocol === 'http:' && ALLOWED_HTTP_HOSTS.test(parsed.hostname));
      if (!isAllowedProto || !ALLOWED_PROXY_HOSTS.test(parsed.hostname)) {
        res.status(403).json({ ok: false, error: 'Target stream host not permitted' });
        return;
      }
      const { token, exp } = signStreamToken(parsed.toString(), uid);
      res.json({
        ok: true,
        signedUrl: `/api/stream?st=${encodeURIComponent(token)}`,
        expiresAt: exp,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to sign stream url',
      });
    }
  });

  app.options('/api/stream', (_req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type, Accept');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Length, Content-Range, Accept-Ranges'
    );
    res.status(204).end();
  });

  app.get('/api/stream', async (req: Request, res: Response) => {
    if (res.headersSent || res.writableEnded) return;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Length, Content-Range, Accept-Ranges'
    );
    const rawToken = typeof req.query.st === 'string' ? req.query.st.trim() : '';
    if (!rawToken) {
      res.status(401).json({ error: 'Missing signed stream token' });
      return;
    }
    const verified = verifyStreamToken(rawToken);
    if (!verified) {
      res.status(403).json({ error: 'Invalid or expired stream token' });
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(verified.url);
    } catch {
      res.status(400).json({ error: 'Malformed target stream URL' });
      return;
    }
    const isAllowedProto =
      parsed.protocol === 'https:' ||
      (parsed.protocol === 'http:' && ALLOWED_HTTP_HOSTS.test(parsed.hostname));
    if (!isAllowedProto || !ALLOWED_PROXY_HOSTS.test(parsed.hostname)) {
      res.status(403).json({ error: 'Target host is not permitted' });
      return;
    }

    try {
      const rangeHeader = req.get('range');
      const { response: upstream, finalUrl: streamFinalUrl } =
        await fetchWithValidatedRedirects(
          parsed,
          (hopUrl) => {
            const hopHeaders: Record<string, string> = {
              Accept: req.get('accept') || '*/*',
            };
            if (rangeHeader) {
              hopHeaders.Range = rangeHeader;
            }
            if (hopUrl.hostname.endsWith('cdreader.com')) {
              hopHeaders.Referer = 'https://www.moboreels.com/';
              hopHeaders.Origin = 'https://www.moboreels.com';
            }
            return {
              method: 'GET',
              headers: hopHeaders,
              signal: AbortSignal.timeout(15000),
            };
          },
          isPermittedProxyUrl,
          isSafePublicHttpUrl
        );

      const contentType =
        upstream.headers.get('content-type') || 'application/octet-stream';

      if (res.headersSent || res.writableEnded || res.destroyed) return;
      res.setHeader('Cache-Control', 'private, no-store, max-age=0');
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader(
        'Access-Control-Expose-Headers',
        'Content-Length, Content-Range, Accept-Ranges'
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');

      const isM3u8 =
        streamFinalUrl.pathname.toLowerCase().endsWith('.m3u8') ||
        contentType.toLowerCase().includes('mpegurl');

      if (upstream.ok && isM3u8) {
        const rawPlaylist = await upstream.text();
        if (rawPlaylist.length > 0) {
          const wrapSigned = (target: string) => {
            try {
              const abs = new URL(target, streamFinalUrl.toString()).toString();
              const { token } = signStreamToken(abs, verified.actor);
              return `/api/stream?st=${encodeURIComponent(token)}`;
            } catch {
              return target;
            }
          };
          const rewritten = rawPlaylist
            .split('\n')
            .map((line) => {
              const trimmed = line.trim();
              if (!trimmed) return line;
              if (trimmed.startsWith('#')) {
                return line.replace(/URI="([^"]+)"/gi, (_m, uri) => {
                  return `URI="${wrapSigned(uri)}"`;
                });
              }
              return wrapSigned(trimmed);
            })
            .join('\n');
          res.status(200);
          res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
          res.send(rewritten);
          return;
        }
      }

      if (res.headersSent || res.writableEnded || res.destroyed) return;
      res.status(upstream.status);
      res.setHeader('Content-Type', contentType);
      const contentRange = upstream.headers.get('content-range');
      const acceptRanges = upstream.headers.get('accept-ranges');
      const contentLength = upstream.headers.get('content-length');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      if (contentLength) res.setHeader('Content-Length', contentLength);

      if (upstream.body) {
        pipeWebStreamToExpress(
          upstream.body,
          req,
          res,
          'Signed stream connection interrupted'
        );
        return;
      } else {
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (!res.headersSent && !res.writableEnded) {
          res.send(buf);
        }
        return;
      }
    } catch (err) {
      if (!res.headersSent) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Signed stream proxy failed',
        });
      }
    }
  });

  // --- PostgreSQL Persistent User, Community & Analytics Endpoints ---

  app.get('/api/auth/gmail-stats', async (_req: Request, res: Response) => {
    try {
      const dbCount = await getUniqueGmailLoginCountFromDb();
      const uniqueGmailLogins =
        dbCount !== null
          ? Math.max(dbCount, memoryGmailTotalLogins)
          : memoryGmailTotalLogins;
      if (dbCount !== null && dbCount > memoryGmailTotalLogins) {
        memoryGmailTotalLogins = dbCount;
        saveFallbackGmailLoginsToDisk();
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        uniqueGmailLogins,
        source: dbCount !== null ? 'postgresql' : 'memory',
      });
    } catch (err) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        uniqueGmailLogins: memoryGmailTotalLogins,
        source: 'memory',
        fallbackReason:
          err instanceof Error ? err.message : 'Database stats unavailable',
      });
    }
  });

  app.get('/api/auth/config', (_req: Request, res: Response) => {
    try {
      const googleClientId = getPrimaryGoogleClientId();
      const hasOAuthCodeFlow = Boolean(googleClientId && getGoogleClientSecret());
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        googleClientId,
        hasOAuthCodeFlow,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to read auth config',
      });
    }
  });

  app.get('/api/auth/session', async (req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const { session } = extractAuthSessionFromRequest(req);
      const dbCount = await getUniqueGmailLoginCountFromDb().catch(() => null);
      const gmailLoginCount =
        dbCount !== null
          ? Math.max(dbCount, memoryGmailTotalLogins)
          : memoryGmailTotalLogins;
      if (!session) {
        res.json({
          ok: true,
          authenticated: false,
          gmailLoginCount,
          user: null,
        });
        return;
      }

      const dbUser = await getUserFromDb(session.uid).catch(() => null);

      res.json({
        ok: true,
        authenticated: true,
        gmailLoginCount,
        user: {
          uid: session.uid,
          email: dbUser?.email || session.email,
          displayName: dbUser?.displayName || session.displayName,
          photoURL: dbUser?.photoURL ?? session.photoURL,
          bio: dbUser?.bio || '',
          preferredLanguage: dbUser?.preferredLanguage || 'en',
          preferences: dbUser?.preferences || {},
          streakCount: dbUser?.streakCount || 1,
          lastVisitDate: dbUser?.lastVisitDate || getJakartaDateKey(),
          isVip: Boolean(dbUser?.isVip),
          referralCode: buildReferralCodeForUser(session.uid),
        },
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to inspect auth session',
      });
    }
  });

  app.post('/api/auth/google', async (req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const googleClientId = getPrimaryGoogleClientId();
      if (!googleClientId) {
        res.status(503).json({
          ok: false,
          error:
            'Google Sign-In is not configured on the server. Set GOOGLE_CLIENT_ID in .env.',
        });
        return;
      }

      const credential = cleanText(req.body?.credential);
      const accessToken = cleanText(req.body?.accessToken);
      if (!credential && !accessToken) {
        res.status(400).json({
          ok: false,
          error: 'Missing Google credential or access token.',
        });
        return;
      }

      const verified = credential
        ? await verifyGoogleIdToken(credential)
        : await verifyGoogleAccessToken(accessToken);

      if (verified.status === 'unavailable') {
        res.status(503).json({
          ok: false,
          error: 'Google verification service is temporarily unavailable.',
        });
        return;
      }
      if (verified.status !== 'verified' || !verified.sub || !verified.email) {
        res.status(401).json({
          ok: false,
          error: 'Invalid or unverified Google account credential.',
        });
        return;
      }

      const uid = `google_${verified.sub}`;
      const email = verified.email;
      const displayName =
        cleanText(verified.name) || email.split('@')[0] || 'Layar Viewer';
      const photoURL = verified.picture || null;

      const { synced, gmailLoginCount, isNewUser } = await recordGmailAccountAndSync({
        uid,
        email,
        displayName,
        photoURL,
        isLoginEvent: true,
      });

      const secHashes = extractClientSecurityHashes(req);
      const secSignal = await recordUserSecuritySignalInDb({
        userId: uid,
        ...secHashes,
        displayName: synced?.displayName || displayName,
      }).catch(() => null);
      const antiCheatBlocked = Boolean(
        secSignal && hasBlockingAntiCheatRiskFlag(secSignal.riskFlag)
      );

      const rawPendingRefCode = cleanText(req.body?.referralCode);
      const parsedPendingRef = parseTelegramStartParam(rawPendingRefCode).referralCode ||
        rawPendingRefCode.toUpperCase().replace(/^REF_/i, '');
      const referralBindResult = parsedPendingRef
        ? await bindReferralForUserInDb({
            refereeUid: uid,
            referralCode: parsedPendingRef,
            ...secHashes,
            displayName: synced?.displayName || displayName,
          }).catch((err) => {
            console.warn(
              '[ReferralBind] google auth bind failed:',
              err instanceof Error ? err.message : String(err)
            );
            return { bound: false as const, reason: 'db_unavailable' as const };
          })
        : null;

      if (isNewUser) {
        void notifyAdminTelegramNewUser({
          userId: uid,
          email,
          displayName: synced?.displayName || displayName,
          authMethod: 'Google',
          referralCodeApplied: parsedPendingRef || undefined,
          referralBound: Boolean(referralBindResult?.bound),
          referralBindReason: referralBindResult?.reason,
        }).catch(() => {});
      }

      const sessionToken = signAuthSessionToken({
        uid,
        email,
        displayName: synced?.displayName || displayName,
        photoURL: synced?.photoURL ?? photoURL,
      });
      setAuthSessionCookie(req, res, sessionToken);

      res.json({
        ok: true,
        sessionToken,
        gmailLoginCount,
        antiCheatBlocked,
        ...(antiCheatBlocked && secSignal?.suspiciousReason
          ? { antiCheatReason: secSignal.suspiciousReason }
          : {}),
        ...(referralBindResult
          ? {
              referralBindResult: {
                bound: referralBindResult.bound,
                status: 'status' in referralBindResult ? referralBindResult.status : undefined,
                reason: referralBindResult.reason,
              },
            }
          : {}),
        user: {
          uid,
          email,
          displayName: synced?.displayName || displayName,
          photoURL: synced?.photoURL ?? photoURL,
          bio: synced?.bio || '',
          preferredLanguage: synced?.preferredLanguage || 'en',
          preferences: synced?.preferences || {},
          streakCount: synced?.streakCount || 1,
          lastVisitDate: synced?.lastVisitDate || getJakartaDateKey(),
          isVip: Boolean(synced?.isVip),
          referralCode: buildReferralCodeForUser(uid),
        },
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Google authentication failed.',
      });
    }
  });

  app.post('/api/auth/email/register', async (req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const secHashes = extractClientSecurityHashes(req);
      if (isEndpointRateLimited(`email-reg:${secHashes.ipHash || 'anon'}`, 10, 10 * 60_000)) {
        res.status(429).json({
          ok: false,
          error: 'Too many registration attempts. Please try again in a few minutes.',
        });
        return;
      }

      const rawEmail = cleanText(req.body?.email).toLowerCase();
      const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';
      const rawDisplayName = cleanText(req.body?.displayName);

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(rawEmail)) {
        res.status(400).json({
          ok: false,
          error: 'Please enter a valid email address.',
        });
        return;
      }
      if (rawPassword.length < 6 || rawPassword.length > 128) {
        res.status(400).json({
          ok: false,
          error: 'Password must be between 6 and 128 characters.',
        });
        return;
      }

      const resolvedName = rawDisplayName || rawEmail.split('@')[0] || 'Layar Viewer';
      const regResult = await registerEmailAccountInDb({
        email: rawEmail,
        password: rawPassword,
        displayName: resolvedName,
        avatarInitials: buildAvatarInitials(resolvedName),
        avatarColor: pickAvatarColor(rawEmail),
        visitDate: getJakartaDateKey(),
      });

      if (!regResult.ok) {
        if (regResult.reason === 'email_exists') {
          res.status(409).json({
            ok: false,
            error: 'This email is already registered. Please sign in instead.',
          });
          return;
        }
        res.status(400).json({
          ok: false,
          error: 'Invalid email or password format.',
        });
        return;
      }

      const dbUser = regResult.user;
      const secSignal = await recordUserSecuritySignalInDb({
        userId: dbUser.uid,
        ...secHashes,
        displayName: dbUser.displayName,
      }).catch(() => null);
      const antiCheatBlocked = Boolean(
        secSignal && hasBlockingAntiCheatRiskFlag(secSignal.riskFlag)
      );

      const rawPendingRefCode = cleanText(req.body?.referralCode);
      const parsedPendingRef = parseTelegramStartParam(rawPendingRefCode).referralCode ||
        rawPendingRefCode.toUpperCase().replace(/^REF_/i, '');
      const referralBindResult = parsedPendingRef
        ? await bindReferralForUserInDb({
            refereeUid: dbUser.uid,
            referralCode: parsedPendingRef,
            ...secHashes,
            displayName: dbUser.displayName,
          }).catch((err) => {
            console.warn(
              '[ReferralBind] email register bind failed:',
              err instanceof Error ? err.message : String(err)
            );
            return { bound: false as const, reason: 'db_unavailable' as const };
          })
        : null;

      const dbCount = await getUniqueGmailLoginCountFromDb().catch(() => null);
      const gmailLoginCount =
        dbCount !== null ? Math.max(dbCount, memoryGmailTotalLogins) : memoryGmailTotalLogins;

      void notifyAdminTelegramNewUser({
        userId: dbUser.uid,
        email: dbUser.email,
        displayName: dbUser.displayName,
        authMethod: 'Email',
        referralCodeApplied: parsedPendingRef || undefined,
        referralBound: Boolean(referralBindResult?.bound),
        referralBindReason: referralBindResult?.reason,
      }).catch(() => {});

      const sessionToken = signAuthSessionToken({
        uid: dbUser.uid,
        email: dbUser.email,
        displayName: dbUser.displayName,
        photoURL: dbUser.photoURL,
      });
      setAuthSessionCookie(req, res, sessionToken);

      res.status(201).json({
        ok: true,
        sessionToken,
        gmailLoginCount,
        antiCheatBlocked,
        ...(antiCheatBlocked && secSignal?.suspiciousReason
          ? { antiCheatReason: secSignal.suspiciousReason }
          : {}),
        ...(referralBindResult
          ? {
              referralBindResult: {
                bound: referralBindResult.bound,
                status: 'status' in referralBindResult ? referralBindResult.status : undefined,
                reason: referralBindResult.reason,
              },
            }
          : {}),
        user: {
          uid: dbUser.uid,
          email: dbUser.email,
          displayName: dbUser.displayName,
          photoURL: dbUser.photoURL,
          bio: dbUser.bio,
          preferredLanguage: dbUser.preferredLanguage || 'en',
          preferences: dbUser.preferences || {},
          streakCount: dbUser.streakCount || 1,
          lastVisitDate: dbUser.lastVisitDate || getJakartaDateKey(),
          isVip: Boolean(dbUser.isVip),
          referralCode: buildReferralCodeForUser(dbUser.uid),
        },
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Email registration failed.',
      });
    }
  });

  app.post('/api/auth/email/login', async (req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const secHashes = extractClientSecurityHashes(req);
      if (isEndpointRateLimited(`email-login:${secHashes.ipHash || 'anon'}`, 15, 10 * 60_000)) {
        res.status(429).json({
          ok: false,
          error: 'Too many sign-in attempts. Please wait a few minutes and try again.',
        });
        return;
      }

      const rawEmail = cleanText(req.body?.email).toLowerCase();
      const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(rawEmail) || !rawPassword) {
        res.status(400).json({
          ok: false,
          error: 'Please enter a valid email and password.',
        });
        return;
      }

      const fallbackName = rawEmail.split('@')[0] || 'Layar Viewer';
      const authResult = await authenticateEmailAccountInDb({
        email: rawEmail,
        password: rawPassword,
        avatarInitials: buildAvatarInitials(fallbackName),
        avatarColor: pickAvatarColor(rawEmail),
        visitDate: getJakartaDateKey(),
      });

      if (!authResult.ok) {
        res.status(401).json({
          ok: false,
          error: 'Incorrect email or password.',
        });
        return;
      }

      const dbUser = authResult.user;
      const secSignal = await recordUserSecuritySignalInDb({
        userId: dbUser.uid,
        ...secHashes,
        displayName: dbUser.displayName,
      }).catch(() => null);
      const antiCheatBlocked = Boolean(
        secSignal && hasBlockingAntiCheatRiskFlag(secSignal.riskFlag)
      );

      const rawPendingRefCode = cleanText(req.body?.referralCode);
      const parsedPendingRef = parseTelegramStartParam(rawPendingRefCode).referralCode ||
        rawPendingRefCode.toUpperCase().replace(/^REF_/i, '');
      const referralBindResult = parsedPendingRef
        ? await bindReferralForUserInDb({
            refereeUid: dbUser.uid,
            referralCode: parsedPendingRef,
            ...secHashes,
            displayName: dbUser.displayName,
          }).catch((err) => {
            console.warn(
              '[ReferralBind] email login bind failed:',
              err instanceof Error ? err.message : String(err)
            );
            return { bound: false as const, reason: 'db_unavailable' as const };
          })
        : null;

      const dbCount = await getUniqueGmailLoginCountFromDb().catch(() => null);
      const gmailLoginCount =
        dbCount !== null ? Math.max(dbCount, memoryGmailTotalLogins) : memoryGmailTotalLogins;

      const sessionToken = signAuthSessionToken({
        uid: dbUser.uid,
        email: dbUser.email,
        displayName: dbUser.displayName,
        photoURL: dbUser.photoURL,
      });
      setAuthSessionCookie(req, res, sessionToken);

      res.json({
        ok: true,
        sessionToken,
        gmailLoginCount,
        antiCheatBlocked,
        ...(antiCheatBlocked && secSignal?.suspiciousReason
          ? { antiCheatReason: secSignal.suspiciousReason }
          : {}),
        ...(referralBindResult
          ? {
              referralBindResult: {
                bound: referralBindResult.bound,
                status: 'status' in referralBindResult ? referralBindResult.status : undefined,
                reason: referralBindResult.reason,
              },
            }
          : {}),
        user: {
          uid: dbUser.uid,
          email: dbUser.email,
          displayName: dbUser.displayName,
          photoURL: dbUser.photoURL,
          bio: dbUser.bio,
          preferredLanguage: dbUser.preferredLanguage || 'en',
          preferences: dbUser.preferences || {},
          streakCount: dbUser.streakCount || 1,
          lastVisitDate: dbUser.lastVisitDate || getJakartaDateKey(),
          isVip: Boolean(dbUser.isVip),
          referralCode: buildReferralCodeForUser(dbUser.uid),
        },
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Email sign-in failed.',
      });
    }
  });

  app.get('/api/auth/google/url', (req: Request, res: Response) => {
    try {
      const clientId = getPrimaryGoogleClientId();
      const clientSecret = getGoogleClientSecret();
      if (!clientId || !clientSecret) {
        res.status(503).json({
          ok: false,
          error: 'Google OAuth code flow is not configured.',
        });
        return;
      }
      const baseOrigin = (getConfiguredSiteUrl() || resolveOrigin(req))
        .trim()
        .replace(/\/+$/, '');
      const redirectUri = `${baseOrigin}/api/auth/google/callback`;
      const state = signOAuthStateToken(baseOrigin);
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        prompt: 'select_account',
        access_type: 'online',
        state,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to generate Google OAuth URL',
      });
    }
  });

  app.get(
    ['/api/auth/google/callback', '/api/auth/google/callback/'],
    async (req: Request, res: Response) => {
      const code = cleanText(req.query.code);
      const stateRaw = cleanText(req.query.state);
      const parsedState = verifyOAuthStateToken(stateRaw);
      const clientId = getPrimaryGoogleClientId();
      const clientSecret = getGoogleClientSecret();

      if (!code || !parsedState || !clientId || !clientSecret) {
        res
          .status(400)
          .type('text/html; charset=utf-8')
          .send('<p>Google sign-in request was invalid or expired.</p>');
        return;
      }

      try {
        const redirectUri = `${parsedState.origin}/api/auth/google/callback`;
        const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code,
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uri: redirectUri,
            grant_type: 'authorization_code',
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (!tokenRes.ok) {
          res
            .status(401)
            .type('text/html; charset=utf-8')
            .send('<p>Failed to exchange Google OAuth authorization code.</p>');
          return;
        }
        const tokenJson = (await tokenRes.json()) as {
          id_token?: string;
          access_token?: string;
        };
        const verified = tokenJson.id_token
          ? await verifyGoogleIdToken(tokenJson.id_token)
          : tokenJson.access_token
          ? await verifyGoogleAccessToken(tokenJson.access_token)
          : { status: 'invalid' as const };

        if (verified.status !== 'verified' || !verified.sub || !verified.email) {
          res
            .status(401)
            .type('text/html; charset=utf-8')
            .send('<p>Google account could not be verified.</p>');
          return;
        }

        const uid = `google_${verified.sub}`;
        const email = verified.email;
        const displayName =
          cleanText(verified.name) || email.split('@')[0] || 'Layar Viewer';
        const photoURL = verified.picture || null;

        const { synced, gmailLoginCount, isNewUser } = await recordGmailAccountAndSync({
          uid,
          email,
          displayName,
          photoURL,
          isLoginEvent: true,
        });

        const secHashes = extractClientSecurityHashes(req);
        const secSignal = await recordUserSecuritySignalInDb({
          userId: uid,
          ...secHashes,
          displayName: synced?.displayName || displayName,
        }).catch(() => null);
        const antiCheatBlocked = Boolean(
          secSignal && hasBlockingAntiCheatRiskFlag(secSignal.riskFlag)
        );

        if (isNewUser) {
          void notifyAdminTelegramNewUser({
            userId: uid,
            email,
            displayName: synced?.displayName || displayName,
            authMethod: 'Google',
          }).catch(() => {});
        }

        const sessionToken = signAuthSessionToken({
          uid,
          email,
          displayName: synced?.displayName || displayName,
          photoURL: synced?.photoURL ?? photoURL,
        });
        setAuthSessionCookie(req, res, sessionToken);

        const safePayload = JSON.stringify({
          type: 'KD_GOOGLE_AUTH_SUCCESS',
          sessionToken,
          gmailLoginCount,
          antiCheatBlocked,
          ...(antiCheatBlocked && secSignal?.suspiciousReason
            ? { antiCheatReason: secSignal.suspiciousReason }
            : {}),
          user: {
            uid,
            email,
            displayName: synced?.displayName || displayName,
            photoURL: synced?.photoURL ?? photoURL,
            bio: synced?.bio || '',
            preferredLanguage: synced?.preferredLanguage || 'en',
            preferences: synced?.preferences || {},
            streakCount: synced?.streakCount || 1,
            lastVisitDate: synced?.lastVisitDate || getJakartaDateKey(),
            isVip: Boolean(synced?.isVip),
          },
        }).replace(/</g, '\\u003c');

        res.setHeader('Cache-Control', 'no-store');
        res.type('text/html; charset=utf-8').send(
          `<!doctype html><html><body><script>
            if (window.opener) {
              window.opener.postMessage(${safePayload}, ${JSON.stringify(parsedState.origin)});
              window.close();
            } else {
              window.location.replace('/account');
            }
          </script><p>Authentication complete. You can close this window.</p></body></html>`
        );
      } catch {
        res
          .status(500)
          .type('text/html; charset=utf-8')
          .send('<p>Google sign-in encountered an unexpected error.</p>');
      }
    }
  );

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    try {
      const { viaCookie } = extractAuthSessionFromRequest(req);
      if (viaCookie && !isTrustedSameOriginMutation(req)) {
        res.status(403).json({ ok: false, error: 'Cross-origin logout rejected' });
        return;
      }
      clearAuthSessionCookie(req, res);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to log out',
      });
    }
  });

  app.post('/api/users/sync', async (req: Request, res: Response) => {
    try {
      const { session, viaCookie } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      if (viaCookie && !isTrustedSameOriginMutation(req)) {
        res.status(403).json({ ok: false, error: 'Untrusted origin' });
        return;
      }

      const uid = session.uid;
      const email = session.email;
      const isLoginEvent = Boolean(req.body?.isLoginEvent);
      const displayName = cleanText(
        req.body?.displayName,
        session.displayName || 'Layar Viewer'
      );
      const { synced, gmailLoginCount, isNewUser } = await recordGmailAccountAndSync({
        uid,
        email,
        displayName,
        photoURL: cleanText(req.body?.photoURL) || session.photoURL || null,
        visitDate: cleanText(req.body?.visitDate) || undefined,
        isLoginEvent,
      });

      const secHashes = extractClientSecurityHashes(req);
      const secSignal = await recordUserSecuritySignalInDb({
        userId: uid,
        ...secHashes,
        displayName: synced?.displayName || displayName,
      }).catch(() => null);
      const antiCheatBlocked = Boolean(
        secSignal && hasBlockingAntiCheatRiskFlag(secSignal.riskFlag)
      );

      const rawPendingRefCode = cleanText(req.body?.referralCode);
      const parsedPendingRef = parseTelegramStartParam(rawPendingRefCode).referralCode ||
        rawPendingRefCode.toUpperCase().replace(/^REF_/i, '');
      const referralBindResult = parsedPendingRef
        ? await bindReferralForUserInDb({
            refereeUid: uid,
            referralCode: parsedPendingRef,
            ...secHashes,
            displayName: synced?.displayName || displayName,
          }).catch((err) => {
            console.warn(
              '[ReferralBind] users/sync bind failed:',
              err instanceof Error ? err.message : String(err)
            );
            return { bound: false as const, reason: 'db_unavailable' as const };
          })
        : null;

      if (isNewUser) {
        void notifyAdminTelegramNewUser({
          userId: uid,
          email,
          displayName: synced?.displayName || displayName,
          authMethod: uid.startsWith('google_') ? 'Google' : 'Email',
          referralCodeApplied: parsedPendingRef || undefined,
          referralBound: Boolean(referralBindResult?.bound),
          referralBindReason: referralBindResult?.reason,
        }).catch(() => {});
      }

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        user: synced,
        gmailLoginCount,
        antiCheatBlocked,
        ...(antiCheatBlocked && secSignal?.suspiciousReason
          ? { antiCheatReason: secSignal.suspiciousReason }
          : {}),
        ...(referralBindResult
          ? {
              referralBindResult: {
                bound: referralBindResult.bound,
                status: 'status' in referralBindResult ? referralBindResult.status : undefined,
                reason: referralBindResult.reason,
              },
            }
          : {}),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to sync user',
      });
    }
  });

  app.patch('/api/users/profile', async (req: Request, res: Response) => {
    try {
      const { session, viaCookie } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      if (viaCookie && !isTrustedSameOriginMutation(req)) {
        res.status(403).json({ ok: false, error: 'Untrusted origin' });
        return;
      }
      const requestedUid = cleanText(req.body?.uid);
      if (requestedUid && requestedUid !== session.uid) {
        res.status(403).json({ ok: false, error: 'Forbidden' });
        return;
      }

      const updated = await updateUserProfileInDb({
        uid: session.uid,
        displayName:
          typeof req.body?.displayName === 'string' ? req.body.displayName : undefined,
        bio: typeof req.body?.bio === 'string' ? req.body.bio : undefined,
        preferredLanguage:
          typeof req.body?.preferredLanguage === 'string'
            ? req.body.preferredLanguage
            : undefined,
        preferences:
          req.body?.preferences && typeof req.body.preferences === 'object'
            ? (req.body.preferences as Record<string, unknown>)
            : undefined,
      });
      res.json({ ok: true, user: updated });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to update profile',
      });
    }
  });

  app.get('/api/users/:uid', async (req: Request, res: Response) => {
    try {
      const { session } = extractAuthSessionFromRequest(req);
      const uid = cleanText(String(req.params.uid || ''));
      if (!uid) {
        res.status(400).json({ ok: false, error: 'Missing uid' });
        return;
      }
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      if (session.uid !== uid) {
        res.status(403).json({ ok: false, error: 'Forbidden' });
        return;
      }
      const user = await getUserFromDb(uid);
      if (!user) {
        res.status(404).json({ ok: false, error: 'User not found' });
        return;
      }
      res.json({ ok: true, user });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load user',
      });
    }
  });

  // --- Points, Rewards & Telegram GRAM Claims ---

  function handlePointsDbError(res: Response, err: unknown, fallbackMessage: string) {
    if (err instanceof DatabaseUnavailableError) {
      if (isDatabaseEnabled()) {
        void notifyAdminTelegramCriticalError({
          scope: 'postgres',
          message: err.message,
          statusCode: 503,
        }).catch(() => {});
      }
      res.setHeader('Cache-Control', 'no-store');
      res.status(503).json({
        ok: false,
        code: err.code,
        error: err.message,
        requiredConfig: err.requiredConfig,
      });
      return;
    }
    const errMessage = err instanceof Error ? err.message : fallbackMessage;
    void notifyAdminTelegramCriticalError({
      scope: 'points_api',
      message: errMessage,
      statusCode: 500,
    }).catch(() => {});
    res.status(500).json({
      ok: false,
      error: errMessage,
    });
  }

  // Legacy bank/ewallet/USDT destination validation removed; withdrawals are exclusively GRAM token via Telegram Wallet / TON Wallet.

  function verifyAdminPayoutAuth(req: Request, res: Response): boolean {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');

    const configuredSecret = getAdminPayoutSecret();
    if (!configuredSecret) {
      res.status(503).json({
        ok: false,
        error: 'Admin payout secret is not configured on the server',
      });
      return false;
    }

    const { ipHash } = extractClientSecurityHashes(req);
    const headerSecret = cleanText(req.headers['x-admin-secret']);
    const authHeader = cleanText(req.headers.authorization);
    const bearerSecret = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';
    const candidate = headerSecret || bearerSecret;

    if (!candidate) {
      if (ipHash && isEndpointRateLimited(`admin_auth_fail:${ipHash}`, 30, 60_000)) {
        res.status(429).json({ ok: false, error: 'Too many unauthorized admin attempts' });
        return false;
      }
      res.status(401).json({ ok: false, error: 'Missing admin authorization' });
      return false;
    }

    const expectedDigest = crypto
      .createHash('sha256')
      .update(configuredSecret)
      .digest();
    const candidateDigest = crypto
      .createHash('sha256')
      .update(candidate)
      .digest();

    if (!crypto.timingSafeEqual(expectedDigest, candidateDigest)) {
      if (ipHash && isEndpointRateLimited(`admin_auth_fail:${ipHash}`, 30, 60_000)) {
        res.status(429).json({ ok: false, error: 'Too many unauthorized admin attempts' });
        return false;
      }
      res.status(401).json({ ok: false, error: 'Invalid admin secret' });
      return false;
    }
    return true;
  }

  function verifyCronOrAdminAuth(req: Request, res: Response): boolean {
    if (res.headersSent) return false;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');

    const cronSecret = getCronSecret();
    const adminSecret = getAdminPayoutSecret();
    const configuredSecrets = [cronSecret, adminSecret].filter(Boolean);
    if (configuredSecrets.length === 0) {
      res.status(503).json({
        ok: false,
        error: 'Cron or admin secret is not configured on the server',
      });
      return false;
    }

    const { ipHash } = extractClientSecurityHashes(req);
    const headerCronSecret = cleanText(req.headers['x-cron-secret']);
    const headerAdminSecret = cleanText(req.headers['x-admin-secret']);
    const authHeader = cleanText(req.headers.authorization);
    const bearerSecret = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';
    const candidate = headerCronSecret || headerAdminSecret || bearerSecret;

    if (!candidate) {
      if (ipHash && isEndpointRateLimited(`cron_auth_fail:${ipHash}`, 30, 60_000)) {
        res.status(429).json({ ok: false, error: 'Too many unauthorized cron attempts' });
        return false;
      }
      res.status(401).json({ ok: false, error: 'Missing cron or admin authorization' });
      return false;
    }

    const candidateDigest = crypto
      .createHash('sha256')
      .update(candidate)
      .digest();
    const matched = configuredSecrets.some((sec) => {
      const expectedDigest = crypto
        .createHash('sha256')
        .update(sec)
        .digest();
      return crypto.timingSafeEqual(expectedDigest, candidateDigest);
    });

    if (!matched) {
      if (ipHash && isEndpointRateLimited(`cron_auth_fail:${ipHash}`, 30, 60_000)) {
        res.status(429).json({ ok: false, error: 'Too many unauthorized cron attempts' });
        return false;
      }
      res.status(401).json({ ok: false, error: 'Invalid cron or admin secret' });
      return false;
    }

    return true;
  }

  app.get('/api/payouts/live', async (req: Request, res: Response) => {
    try {
      const limit = Math.min(30, Math.max(1, Number(req.query.limit) || 12));
      const items = await listLivePayoutFeedFromDb(limit);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, items });
    } catch (err) {
      handlePointsDbError(res, err, 'Failed to load live payouts');
    }
  });

  // --- Referral Program (15-Min Verified Active Watch = +1 Spin) & Watch Heartbeat ---

  app.get('/api/referrals/me', async (req: Request, res: Response) => {
    try {
      const { session } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      const config = getPayoutRuntimeConfig();
      const referralSummary = await getUserReferralSummaryFromDb(
        session.uid,
        extractUserTimeZone(req)
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, referralSummary, config });
    } catch (err) {
      handlePointsDbError(res, err, 'Failed to load referral summary');
    }
  });

  app.post('/api/referrals/bind', async (req: Request, res: Response) => {
    try {
      const { session, viaCookie } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      if (viaCookie && !isTrustedSameOriginMutation(req)) {
        res.status(403).json({ ok: false, error: 'Untrusted origin' });
        return;
      }

      if (isEndpointRateLimited(`refbind:${session.uid}`, 10, 60_000)) {
        res.status(429).json({
          ok: false,
          error: 'Too many referral bind attempts. Please wait a minute.',
        });
        return;
      }

      const rawReferralCode = cleanText(req.body?.referralCode);
      const normalizedRefCode =
        parseTelegramStartParam(rawReferralCode).referralCode ||
        rawReferralCode.toUpperCase().replace(/^REF_/i, '');
      if (!normalizedRefCode) {
        res.status(400).json({ ok: false, error: 'Referral code is required' });
        return;
      }

      const secHashes = extractClientSecurityHashes(req);
      await recordUserSecuritySignalInDb({
        userId: session.uid,
        ...secHashes,
        displayName: session.displayName,
      }).catch(() => null);

      const result = await bindReferralForUserInDb({
        refereeUid: session.uid,
        referralCode: normalizedRefCode,
        ...secHashes,
        displayName: session.displayName,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: result.bound,
        bound: result.bound,
        status: result.status,
        reason: result.reason,
      });
    } catch (err) {
      handlePointsDbError(res, err, 'Failed to bind referral');
    }
  });

  app.post('/api/watch/session', async (req: Request, res: Response) => {
    try {
      const { session, viaCookie } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      if (viaCookie && !isTrustedSameOriginMutation(req)) {
        res.status(403).json({ ok: false, error: 'Untrusted origin' });
        return;
      }
      if (isEndpointRateLimited(`wsess:${session.uid}`, 30, 60_000)) {
        res.status(429).json({
          ok: false,
          error: 'Too many watch session starts. Please wait a moment.',
        });
        return;
      }

      const dramaId = cleanText(req.body?.dramaId).slice(0, 80);
      const provider = cleanText(req.body?.provider, 'DramaBoxV2').slice(0, 40);
      const episodeNumber = Math.max(
        1,
        Math.min(5000, Math.floor(Number(req.body?.episodeNumber) || 1))
      );
      if (!dramaId) {
        res.status(400).json({
          ok: false,
          error: 'dramaId is required',
        });
        return;
      }

      const previousSessionToken = cleanText(req.body?.previousSessionToken).slice(0, 128);
      const mediaKey = `${provider}:${dramaId}:ep${episodeNumber}`;
      const secHashes = extractClientSecurityHashes(req);
      const started = await startWatchSessionInDb({
        userId: session.uid,
        mediaKey,
        provider,
        dramaId,
        episodeNumber,
        deviceHash: secHashes.deviceHash,
        previousSessionToken: previousSessionToken || undefined,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json(started);
    } catch (err) {
      handlePointsDbError(res, err, 'Failed to initialize watch session');
    }
  });

  app.post('/api/watch/heartbeat', async (req: Request, res: Response) => {
    try {
      const { session, viaCookie } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      if (viaCookie && !isTrustedSameOriginMutation(req)) {
        res.status(403).json({ ok: false, error: 'Untrusted origin' });
        return;
      }

      if (isEndpointRateLimited(`hb:${session.uid}`, 18, 60_000)) {
        res.status(429).json({
          ok: false,
          reason: 'heartbeat_too_fast',
          error: 'Watch heartbeat rate limit exceeded',
        });
        return;
      }

      const sessionToken = cleanText(
        req.body?.sessionToken ?? req.body?.streamSessionId
      ).slice(0, 128);
      const dramaId = cleanText(req.body?.dramaId).slice(0, 80);
      const provider = cleanText(req.body?.provider, 'DramaBoxV2').slice(0, 40);
      const episodeNumber = Math.max(
        1,
        Math.min(5000, Math.floor(Number(req.body?.episodeNumber) || 1))
      );
      if (!sessionToken || !dramaId) {
        res.status(400).json({
          ok: false,
          reason: 'invalid_session',
          error: 'sessionToken and dramaId are required',
        });
        return;
      }

      const seq = Math.floor(Number(req.body?.seq) || 0);
      if (seq < 1) {
        res.status(400).json({
          ok: false,
          reason: 'replay_blocked',
          error: 'Valid monotonic heartbeat seq is required',
        });
        return;
      }

      const mediaKey = `${provider}:${dramaId}:ep${episodeNumber}`;
      const currentTimeSec = Math.max(0, Number(req.body?.currentTimeSec) || 0);
      const isPlaying = Boolean(req.body?.isPlaying);
      const isBuffering = Boolean(req.body?.isBuffering);
      const tabVisible = Boolean(req.body?.tabVisible);
      const playbackRate = Number(req.body?.playbackRate) || 1;
      const secHashes = extractClientSecurityHashes(req);

      const hbRes = await recordWatchHeartbeatInDb({
        userId: session.uid,
        streamSessionId: sessionToken,
        seq,
        mediaKey,
        currentTimeSec,
        isPlaying,
        isBuffering,
        tabVisible,
        playbackRate,
        ...secHashes,
        displayName: session.displayName,
        timeZone: extractUserTimeZone(req),
      });

      res.setHeader('Cache-Control', 'no-store');
      if (!hbRes.ok && hbRes.reason === 'anti_cheat_blocked') {
        const isId = isIndonesianRequest(req);
        res.status(403).json({
          ...hbRes,
          error: isId
            ? 'Akun ini dibatasi karena 1 perangkat hanya mendukung 1 akun utama.'
            : 'Watch rewards restricted: only 1 primary account is allowed per device.',
        });
        return;
      }
      if (
        !hbRes.ok &&
        (hbRes.reason === 'concurrent_stream_detected' ||
          hbRes.reason === 'heartbeat_too_fast')
      ) {
        res.status(429).json({
          ...hbRes,
          error:
            hbRes.reason === 'concurrent_stream_detected'
              ? 'Only one active playback stream per account is allowed'
              : 'Heartbeat frequency is too fast',
        });
        return;
      }
      if (
        !hbRes.ok &&
        (hbRes.reason === 'replay_blocked' || hbRes.reason === 'invalid_session')
      ) {
        res.status(hbRes.reason === 'replay_blocked' ? 409 : 401).json({
          ...hbRes,
          error:
            hbRes.reason === 'replay_blocked'
              ? 'Duplicate or out-of-order watch heartbeat detected'
              : 'Invalid or expired watch session',
        });
        return;
      }

      if (hbRes.ok && hbRes.referralSpinAwarded) {
        void notifyAdminTelegramReferralQualified({
          refereeUid: session.uid,
          refereeDisplayName: session.displayName,
          referrerUid: hbRes.referralReferrerUid,
          verifiedWatchSeconds: hbRes.verifiedWatchSeconds,
          spinsAwarded: 1,
        }).catch(() => {});
      }

      res.json(hbRes);
    } catch (err) {
      handlePointsDbError(res, err, 'Failed to record watch heartbeat');
    }
  });

  type AdminAllowedPayoutStatus =
    | 'processing'
    | 'approved'
    | 'paid'
    | 'completed'
    | 'rejected'
    | 'failed';

  const ADMIN_ALLOWED_STATUSES: ReadonlySet<AdminAllowedPayoutStatus> = new Set([
    'processing',
    'approved',
    'paid',
    'completed',
    'rejected',
    'failed',
  ]);

  async function handleAdminPayoutStatusUpdate(
    req: Request,
    res: Response,
    options?: {
      defaultStatus?: AdminAllowedPayoutStatus;
      allowedStatuses?: ReadonlySet<AdminAllowedPayoutStatus>;
    }
  ): Promise<void> {
    if (!verifyAdminPayoutAuth(req, res)) return;
    try {
      const payoutId = cleanText(String(req.params.id || ''));
      if (!payoutId) {
        res.status(400).json({ ok: false, error: 'Missing payout id' });
        return;
      }

      const requestedStatus = cleanText(
        req.body?.status,
        options?.defaultStatus || ''
      ).toLowerCase() as AdminAllowedPayoutStatus;
      const allowedSet = options?.allowedStatuses || ADMIN_ALLOWED_STATUSES;
      if (!allowedSet.has(requestedStatus)) {
        res.status(400).json({
          ok: false,
          error: `status must be one of: ${Array.from(allowedSet).join(', ')}`,
        });
        return;
      }

      const adminNote =
        typeof req.body?.adminNote === 'string'
          ? req.body.adminNote
          : typeof req.body?.admin_note === 'string'
          ? req.body.admin_note
          : typeof req.body?.reason === 'string'
          ? req.body.reason
          : '';

      const result = await updateAdminGramClaimStatusInDb({
        claimId: payoutId,
        status: requestedStatus,
        adminNote,
      });

      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      if (!result.ok) {
        const statusCode =
          result.reason === 'not_found'
            ? 404
            : result.reason === 'already_finalized' || result.reason === 'invalid_transition'
            ? 409
            : 400;
        res.status(statusCode).json({
          ok: false,
          reason: result.reason,
          payout: result.payout,
          error:
            result.reason === 'not_found'
              ? 'GRAM claim request not found'
              : result.reason === 'already_finalized'
              ? 'GRAM claim request is already finalized (completed, paid, rejected, or failed)'
              : result.reason === 'invalid_transition'
              ? 'Invalid GRAM claim status transition'
              : 'Unable to update GRAM claim request',
        });
        return;
      }

      res.json({
        ok: true,
        payout: result.payout,
        refunded: Boolean(result.refunded),
        idempotent: Boolean(result.idempotent),
      });
    } catch (err) {
      handlePointsDbError(res, err, 'Failed to update GRAM claim status');
    }
  }

  app.get('/api/admin/payouts', async (req: Request, res: Response) => {
    if (!verifyAdminPayoutAuth(req, res)) return;
    try {
      const status = cleanText(req.query.status, 'all').toLowerCase();
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const data = await listAdminGramClaimsFromDb({ status, limit, offset });
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.json({ ok: true, items: data.items, total: data.total });
    } catch (err) {
      handlePointsDbError(res, err, 'Failed to list GRAM claim requests');
    }
  });

  app.get('/api/admin/gram-claims', async (req: Request, res: Response) => {
    if (!verifyAdminPayoutAuth(req, res)) return;
    try {
      const status = cleanText(req.query.status, 'all').toLowerCase();
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const data = await listAdminGramClaimsFromDb({ status, limit, offset });
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.json({ ok: true, items: data.items, total: data.total });
    } catch (err) {
      handlePointsDbError(res, err, 'Failed to list GRAM claim requests');
    }
  });

  app.patch('/api/admin/payouts/:id', async (req: Request, res: Response) => {
    await handleAdminPayoutStatusUpdate(req, res);
  });

  app.patch('/api/admin/gram-claims/:id', async (req: Request, res: Response) => {
    await handleAdminPayoutStatusUpdate(req, res);
  });

  app.post('/api/admin/payouts/:id/approve', async (req: Request, res: Response) => {
    await handleAdminPayoutStatusUpdate(req, res, {
      defaultStatus: 'approved',
      allowedStatuses: new Set<AdminAllowedPayoutStatus>(['approved', 'paid', 'completed']),
    });
  });

  app.post('/api/admin/payouts/:id/reject', async (req: Request, res: Response) => {
    await handleAdminPayoutStatusUpdate(req, res, {
      defaultStatus: 'rejected',
      allowedStatuses: new Set<AdminAllowedPayoutStatus>(['rejected', 'failed']),
    });
  });

  // --- Telegram Mini App & Lucky Spin (Gram Rewards) ---

  app.get('/api/tg/config', (_req: Request, res: Response) => {
    const botUsername = getTelegramBotUsername();
    const payoutCfg = getPayoutRuntimeConfig();
    const telegramChannelUsername = getTelegramChannelUsername();
    const telegramChannelUrl = getTelegramChannelUrl();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      botUsername,
      webAppUrl: `https://t.me/${botUsername}/app`,
      telegramChannelUsername,
      telegramChannelUrl,
      minClaimGramMicros: getMinClaimGramMicros(),
      minClaimGram: Number((getMinClaimGramMicros() / 1_000_000).toFixed(4)),
      minGramWithdraw: getMinGramWithdraw(),
      gramClaimMethods: Array.from(ALLOWED_GRAM_CLAIM_METHODS),
      referralSpinQualifySeconds: payoutCfg.referralSpinQualifySeconds,
      dailyWatchRequiredSeconds: payoutCfg.dailyWatchRequiredSeconds,
      referralMilestoneTarget: REFERRAL_MILESTONE_TARGET,
      segments: toPublicSpinSegments(),
      botTokenConfigured: Boolean(getTelegramBotToken()),
      dbConnected: isDatabaseEnabled(),
    });
  });

  app.post('/api/tg/auth', async (req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const secHashes = extractClientSecurityHashes(req);
      if (isEndpointRateLimited(`tg-auth:${secHashes.ipHash || 'anon'}`, 30, 60_000)) {
        res.status(429).json({
          ok: false,
          error: 'Too many Telegram Mini App authentication attempts.',
        });
        return;
      }

      const initData = typeof req.body?.initData === 'string' ? req.body.initData : '';
      const verification = verifyTelegramWebAppInitData(initData);
      if (!verification.valid) {
        const status = verification.reason === 'bot_token_not_configured' ? 503 : 401;
        res.status(status).json({
          ok: false,
          reason: verification.reason,
          error:
            verification.reason === 'bot_token_not_configured'
              ? 'TELEGRAM_BOT_TOKEN belum dikonfigurasi di server.'
              : 'Verifikasi initData Telegram tidak valid atau kedaluwarsa.',
        });
        return;
      }

      const { session: existingWebSession } = extractAuthSessionFromRequest(req);
      const tgAccount = await upsertTelegramUserAccount({
        tgUser: verification.user,
        linkToUid: existingWebSession?.uid || null,
      });

      await recordUserSecuritySignalInDb({
        userId: tgAccount.uid,
        ...secHashes,
        displayName: tgAccount.displayName,
      }).catch(() => null);

      const parsedStart = parseTelegramStartParam(verification.startParam);
      const rawBodyRef = cleanText(req.body?.referralCode);
      const parsedBodyRef =
        parseTelegramStartParam(rawBodyRef).referralCode ||
        rawBodyRef.toUpperCase().replace(/^REF_/i, '');
      const explicitRefCode = /^(?:LD|KD)[A-F0-9]{6,12}$/.test(parsedBodyRef)
        ? parsedBodyRef
        : '';
      const candidateRefCode = parsedStart.referralCode || explicitRefCode || '';
      const selfRefCode = buildReferralCodeForUser(tgAccount.uid);
      const referralBindResult = /^(?:LD|KD)[A-F0-9]{6,12}$/.test(candidateRefCode)
        ? candidateRefCode === selfRefCode
          ? { bound: false as const, reason: 'self_referral' as const }
          : await bindReferralForUserInDb({
              refereeUid: tgAccount.uid,
              referralCode: candidateRefCode,
              ...secHashes,
              displayName: tgAccount.displayName,
            }).catch((err) => {
              console.warn(
                '[ReferralBind] tg/auth bind failed:',
                err instanceof Error ? err.message : String(err)
              );
              return { bound: false as const, reason: 'db_unavailable' as const };
            })
        : null;

      if (tgAccount.isNewUser) {
        void notifyAdminTelegramNewUser({
          userId: tgAccount.uid,
          displayName: tgAccount.displayName,
          authMethod: 'Telegram',
          referralCodeApplied: candidateRefCode || undefined,
          referralBound: Boolean(referralBindResult?.bound),
          referralBindReason: referralBindResult?.reason,
        }).catch(() => {});
      }

      const sessionToken = signAuthSessionToken({
        uid: tgAccount.uid,
        email: '',
        displayName: tgAccount.displayName,
        photoURL: tgAccount.photoURL,
        tgMiniApp: true,
        telegramId: tgAccount.telegramId,
      });
      setAuthSessionCookie(req, res, sessionToken);

      const wallet = await getTelegramWalletSummary(tgAccount.uid, {
        displayName: tgAccount.displayName,
        photoURL: tgAccount.photoURL,
        timeZone: extractUserTimeZone(req),
      });

      res.json({
        ok: true,
        sessionToken,
        startContext: parsedStart,
        referralBindResult: referralBindResult
          ? {
              bound: referralBindResult.bound,
              status: 'status' in referralBindResult ? referralBindResult.status : undefined,
              reason: referralBindResult.reason,
            }
          : null,
        user: {
          uid: tgAccount.uid,
          email: '',
          displayName: tgAccount.displayName,
          photoURL: tgAccount.photoURL,
          telegramId: tgAccount.telegramId,
          telegramUsername: tgAccount.telegramUsername,
          referralCode: wallet.referralCode,
        },
        wallet,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Telegram Mini App authentication failed.',
      });
    }
  });

  function sendMiniAppRequiredError(req: Request, res: Response): void {
    const isId = isIndonesianRequest(req);
    res.setHeader('Cache-Control', 'no-store');
    res.status(403).json({
      ok: false,
      reason: 'telegram_mini_app_required',
      error: isId
        ? 'Fitur Spin & Token GRAM hanya aktif di dalam Telegram Mini App terverifikasi.'
        : 'Spin & GRAM rewards are only available inside the verified Telegram Mini App.',
    });
  }

  app.get('/api/tg/wallet', async (req: Request, res: Response) => {
    try {
      const { session } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      if (!session.tgMiniApp) {
        sendMiniAppRequiredError(req, res);
        return;
      }
      const wallet = await getTelegramWalletSummary(session.uid, {
        displayName: session.displayName,
        photoURL: session.photoURL,
        timeZone: extractUserTimeZone(req),
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, wallet });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load Mini App wallet',
      });
    }
  });

  app.get('/api/tg/leaderboard', async (req: Request, res: Response) => {
    try {
      const { session } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      if (!session.tgMiniApp) {
        sendMiniAppRequiredError(req, res);
        return;
      }
      if (isEndpointRateLimited(`tg-lb:${session.uid}`, 45, 60_000)) {
        res.status(429).json({
          ok: false,
          error: 'Terlalu sering memuat papan peringkat. Tunggu sebentar.',
        });
        return;
      }
      const period = typeof req.query.period === 'string' ? req.query.period : 'all';
      const leaderboard = await getTelegramLeaderboard({
        userId: session.uid,
        period,
        isIndonesian: isIndonesianRequest(req),
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json(leaderboard);
    } catch (err) {
      handlePointsDbError(res, err, 'Failed to load leaderboard');
    }
  });

  app.post('/api/tg/verify-channel', async (req: Request, res: Response) => {
    try {
      const { session, viaCookie } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      if (!session.tgMiniApp) {
        sendMiniAppRequiredError(req, res);
        return;
      }
      if (viaCookie && !isTrustedSameOriginMutation(req)) {
        res.status(403).json({ ok: false, error: 'Untrusted origin' });
        return;
      }
      if (isEndpointRateLimited(`tg-ch:${session.uid}`, 15, 60_000)) {
        res.status(429).json({
          ok: false,
          error: 'Terlalu sering memeriksa keanggotaan channel. Tunggu sebentar.',
        });
        return;
      }

      const result = await verifyTelegramChannelMembership({ userId: session.uid });
      res.setHeader('Cache-Control', 'no-store');
      if (!result.ok) {
        const status =
          result.reason === 'bot_token_not_configured' ||
          result.reason === 'channel_not_configured'
            ? 503
            : 400;
        res.status(status).json({
          ok: false,
          joined: false,
          reason: result.reason,
          channelUsername: result.channelUsername,
          channelUrl: result.channelUrl,
          error: result.error || 'Gagal memverifikasi keanggotaan channel Telegram.',
        });
        return;
      }

      const wallet = await getTelegramWalletSummary(session.uid, {
        displayName: session.displayName,
        photoURL: session.photoURL,
        timeZone: extractUserTimeZone(req),
      });

      res.json({
        ok: true,
        joined: result.joined,
        status: result.status,
        channelUsername: result.channelUsername,
        channelUrl: result.channelUrl,
        spinAwarded: result.spinAwarded,
        wallet,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to verify Telegram channel membership',
      });
    }
  });

  app.get('/api/tg/free-pass', async (req: Request, res: Response) => {
    try {
      const { session } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      if (!session.tgMiniApp) {
        sendMiniAppRequiredError(req, res);
        return;
      }
      const status = await getFreePassStatus({ userId: session.uid });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        claimed: status.claimed,
        active: status.active,
        freePassUntil: status.freePassUntil,
        freePassClaimedAt: status.freePassClaimedAt,
        telegramLinked: status.telegramLinked,
        telegramChannelJoined: status.telegramChannelJoined,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load free pass status',
      });
    }
  });

  app.post('/api/tg/claim-free-pass', async (req: Request, res: Response) => {
    try {
      const { session, viaCookie } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      if (!session.tgMiniApp) {
        sendMiniAppRequiredError(req, res);
        return;
      }
      if (viaCookie && !isTrustedSameOriginMutation(req)) {
        res.status(403).json({ ok: false, error: 'Untrusted origin' });
        return;
      }
      if (isEndpointRateLimited(`tg-freepass:${session.uid}`, 10, 60_000)) {
        res.status(429).json({
          ok: false,
          error: 'Terlalu sering mengklaim free pass. Tunggu sebentar.',
        });
        return;
      }

      const result = await claimFreePass({ userId: session.uid });
      res.setHeader('Cache-Control', 'no-store');
      if (!result.ok) {
        const statusCode =
          result.reason === 'bot_token_not_configured' ||
          result.reason === 'channel_not_configured'
            ? 503
            : 200;
        res.status(statusCode).json({
          ok: false,
          reason: result.reason,
          freePassUntil: result.freePassUntil,
          channelUsername: result.channelUsername,
          channelUrl: result.channelUrl,
          error:
            result.error ||
            (result.reason === 'not_joined'
              ? 'Please join the channel first, then claim your 24 free hours.'
              : result.reason === 'already_claimed'
                ? 'The 24-hour free pass can only be claimed once.'
                : 'Failed to claim the free pass.'),
        });
        return;
      }

      const wallet = await getTelegramWalletSummary(session.uid, {
        displayName: session.displayName,
        photoURL: session.photoURL,
        timeZone: extractUserTimeZone(req),
      });

      res.json({
        ok: true,
        granted: true,
        freePassUntil: result.freePassUntil,
        freePassClaimedAt: result.freePassClaimedAt,
        spinAwarded: result.spinAwarded,
        channelUsername: result.channelUsername,
        channelUrl: result.channelUrl,
        wallet,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to claim the free pass',
      });
    }
  });

  app.post('/api/tg/share-daily', async (req: Request, res: Response) => {
    try {
      const { session, viaCookie } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      if (!session.tgMiniApp) {
        sendMiniAppRequiredError(req, res);
        return;
      }
      if (viaCookie && !isTrustedSameOriginMutation(req)) {
        res.status(403).json({ ok: false, error: 'Untrusted origin' });
        return;
      }
      if (isEndpointRateLimited(`tg-share:${session.uid}`, 15, 60_000)) {
        res.status(429).json({
          ok: false,
          error: 'Terlalu sering mengklaim tugas bagikan harian. Tunggu sebentar.',
        });
        return;
      }

      const channel = cleanText(req.body?.channel, 'telegram').slice(0, 32);
      const result = await claimDailyReferralShareSpin({
        userId: session.uid,
        channel,
      });
      const wallet = await getTelegramWalletSummary(session.uid, {
        displayName: session.displayName,
        photoURL: session.photoURL,
        timeZone: extractUserTimeZone(req),
      });

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        granted: result.granted,
        alreadyClaimed: result.alreadyClaimed,
        spinsAwarded: result.spinsAwarded,
        spinTickets: result.spinTickets,
        shareDate: result.shareDate,
        wallet,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to record daily referral share task',
      });
    }
  });

  app.post('/api/tg/watch-daily', async (req: Request, res: Response) => {
    try {
      const { session, viaCookie } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      if (!session.tgMiniApp) {
        sendMiniAppRequiredError(req, res);
        return;
      }
      if (viaCookie && !isTrustedSameOriginMutation(req)) {
        res.status(403).json({ ok: false, error: 'Untrusted origin' });
        return;
      }
      if (isEndpointRateLimited(`tg-watch-daily:${session.uid}`, 15, 60_000)) {
        res.status(429).json({
          ok: false,
          error: 'Terlalu sering memeriksa klaim nonton harian. Tunggu sebentar.',
        });
        return;
      }

      const result = await claimDailyActiveWatchSpin({ userId: session.uid });
      res.setHeader('Cache-Control', 'no-store');
      if (!result.ok) {
        const isId = isIndonesianRequest(req);
        const statusCode = result.reason === 'anti_cheat_blocked' ? 403 : 400;
        const targetMins = Math.max(1, Math.round(result.requiredSeconds / 60));
        res.status(statusCode).json({
          ok: false,
          reason: result.reason,
          spinTickets: result.spinTickets,
          claimDate: result.claimDate,
          watchedSeconds: result.watchedSeconds,
          requiredSeconds: result.requiredSeconds,
          error:
            result.reason === 'anti_cheat_blocked'
              ? isId
                ? 'Klaim nonton harian dibatasi untuk akun ini.'
                : 'Daily active watch claim is restricted for this account.'
              : isId
              ? `Tonton drama minimal ${targetMins} menit (${result.requiredSeconds} detik) aktif terlebih dahulu.`
              : `Watch at least ${targetMins} active minutes (${result.requiredSeconds}s) today first.`,
        });
        return;
      }

      const wallet = await getTelegramWalletSummary(session.uid, {
        displayName: session.displayName,
        photoURL: session.photoURL,
        timeZone: extractUserTimeZone(req),
      });

      res.json({
        ok: true,
        granted: result.granted,
        alreadyClaimed: result.alreadyClaimed,
        spinsAwarded: result.spinsAwarded,
        spinTickets: result.spinTickets,
        claimDate: result.claimDate,
        watchedSeconds: result.watchedSeconds,
        requiredSeconds: result.requiredSeconds,
        wallet,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to claim daily active watch spin',
      });
    }
  });

  app.post('/api/tg/checkin-daily', async (req: Request, res: Response) => {
    try {
      const { session, viaCookie } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      if (!session.tgMiniApp) {
        sendMiniAppRequiredError(req, res);
        return;
      }
      if (viaCookie && !isTrustedSameOriginMutation(req)) {
        res.status(403).json({ ok: false, error: 'Untrusted origin' });
        return;
      }
      if (isEndpointRateLimited(`tg-checkin:${session.uid}`, 15, 60_000)) {
        res.status(429).json({
          ok: false,
          error: 'Terlalu sering melakukan check-in harian. Tunggu sebentar.',
        });
        return;
      }

      const result = await claimDailyDramaCheckinSpin({ userId: session.uid });
      res.setHeader('Cache-Control', 'no-store');
      if (!result.ok) {
        const isId = isIndonesianRequest(req);
        res.status(403).json({
          ok: false,
          reason: result.reason,
          spinTickets: result.spinTickets,
          checkinDate: result.checkinDate,
          error: isId
            ? 'Check-in harian dibatasi untuk akun ini.'
            : 'Daily check-in is restricted for this account.',
        });
        return;
      }

      const wallet = await getTelegramWalletSummary(session.uid, {
        displayName: session.displayName,
        photoURL: session.photoURL,
        timeZone: extractUserTimeZone(req),
      });

      res.json({
        ok: true,
        granted: result.granted,
        alreadyClaimed: result.alreadyClaimed,
        spinsAwarded: result.spinsAwarded,
        spinTickets: result.spinTickets,
        checkinDate: result.checkinDate,
        wallet,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to claim daily drama check-in spin',
      });
    }
  });

  app.post('/api/tg/referral-milestone', async (req: Request, res: Response) => {
    try {
      const { session, viaCookie } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      if (!session.tgMiniApp) {
        sendMiniAppRequiredError(req, res);
        return;
      }
      if (viaCookie && !isTrustedSameOriginMutation(req)) {
        res.status(403).json({ ok: false, error: 'Untrusted origin' });
        return;
      }
      if (isEndpointRateLimited(`tg-ref-milestone:${session.uid}`, 15, 60_000)) {
        res.status(429).json({
          ok: false,
          error: 'Terlalu sering memeriksa bonus milestone referral. Tunggu sebentar.',
        });
        return;
      }

      const result = await claimReferralMilestoneSpin({ userId: session.uid });
      res.setHeader('Cache-Control', 'no-store');
      if (!result.ok) {
        const isId = isIndonesianRequest(req);
        const statusCode = result.reason === 'anti_cheat_blocked' ? 403 : 400;
        res.status(statusCode).json({
          ok: false,
          reason: result.reason,
          spinTickets: result.spinTickets,
          validReferralCount: result.validReferralCount,
          claimedMilestones: result.claimedMilestones,
          nextMilestoneTarget: result.nextMilestoneTarget,
          error:
            result.reason === 'anti_cheat_blocked'
              ? isId
                ? 'Klaim bonus milestone dibatasi untuk akun ini.'
                : 'Referral milestone claim is restricted for this account.'
              : isId
              ? `Kumpulkan minimal ${result.nextMilestoneTarget} teman referral valid (nonton 15 menit) untuk membuka +1 Bonus Spin.`
              : `Reach ${result.nextMilestoneTarget} valid referrals (15m watch) to unlock +1 Bonus Spin.`,
        });
        return;
      }

      const wallet = await getTelegramWalletSummary(session.uid, {
        displayName: session.displayName,
        photoURL: session.photoURL,
        timeZone: extractUserTimeZone(req),
      });

      res.json({
        ok: true,
        granted: result.granted,
        spinsAwarded: result.spinsAwarded,
        spinTickets: result.spinTickets,
        validReferralCount: result.validReferralCount,
        claimedMilestones: result.claimedMilestones,
        nextMilestoneTarget: result.nextMilestoneTarget,
        wallet,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to claim referral milestone spin',
      });
    }
  });

  app.post('/api/tg/spin', async (req: Request, res: Response) => {
    try {
      const { session, viaCookie } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      if (!session.tgMiniApp) {
        sendMiniAppRequiredError(req, res);
        return;
      }
      if (viaCookie && !isTrustedSameOriginMutation(req)) {
        res.status(403).json({ ok: false, error: 'Untrusted origin' });
        return;
      }
      if (isEndpointRateLimited(`tg-spin:${session.uid}`, 30, 60_000)) {
        res.status(429).json({ ok: false, error: 'Terlalu cepat memutar spin. Tunggu sebentar.' });
        return;
      }

      const result = await executeLuckySpin({ userId: session.uid });
      res.setHeader('Cache-Control', 'no-store');
      if (!result.ok) {
        const isId = isIndonesianRequest(req);
        res.status(400).json({
          ok: false,
          reason: result.reason,
          spinTickets: result.spinTickets,
          gramBalance: result.gramBalance,
          error:
            result.reason === 'no_spin_tickets'
              ? isId
                ? 'Tiket Spin habis. Selesaikan referral 15 menit, gabung channel Telegram, atau bagikan referral harian untuk mendapatkan +1 Spin.'
                : 'No spin tickets left. Complete a 15-min referral, join our Telegram channel, or share your daily referral link to earn +1 Spin.'
              : 'Spin temporarily unavailable for this account.',
        });
        return;
      }

      const wallet = await getTelegramWalletSummary(session.uid, {
        displayName: session.displayName,
        photoURL: session.photoURL,
        timeZone: extractUserTimeZone(req),
      });

      res.json({
        ok: true,
        spin: result.spin,
        segmentIndex: result.segmentIndex,
        spinTickets: result.spinTickets,
        gramBalanceMicros: result.gramBalanceMicros,
        gramBalance: result.gramBalance,
        wallet,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Lucky spin failed',
      });
    }
  });

  app.post('/api/tg/claim', async (req: Request, res: Response) => {
    try {
      const { session, viaCookie } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      if (!session.tgMiniApp) {
        sendMiniAppRequiredError(req, res);
        return;
      }
      if (viaCookie && !isTrustedSameOriginMutation(req)) {
        res.status(403).json({ ok: false, error: 'Untrusted origin' });
        return;
      }
      if (isEndpointRateLimited(`tg-claim:${session.uid}`, 8, 60_000)) {
        res.status(429).json({ ok: false, error: 'Terlalu banyak pengajuan klaim Token GRAM.' });
        return;
      }

      const gramAmount = Number(req.body?.gramAmount) || 0;
      const method = cleanText(req.body?.method, 'telegram_wallet').toLowerCase();
      const destinationAccount = cleanText(req.body?.destinationAccount);
      const accountHolderName = cleanText(req.body?.accountHolderName);
      const isId = isIndonesianRequest(req);

      if (!ALLOWED_GRAM_CLAIM_METHODS.has(method)) {
        res.status(400).json({
          ok: false,
          reason: 'invalid_input',
          error: isId
            ? 'Penarikan hanya mendukung Token GRAM Telegram melalui Telegram Wallet atau TON Wallet.'
            : 'Withdrawals only support Telegram GRAM tokens via Telegram Wallet or TON Wallet.',
        });
        return;
      }

      const result = await createGramClaim({
        userId: session.uid,
        gramAmount,
        method,
        destinationAccount,
        accountHolderName,
      });

      res.setHeader('Cache-Control', 'no-store');
      if (!result.ok) {
        const statusCode = result.reason === 'channel_not_joined' ? 403 : 400;
        res.status(statusCode).json({
          ok: false,
          reason: result.reason,
          minClaimGram: result.minClaimGram,
          gramBalance: result.gramBalance,
          error:
            result.reason === 'channel_not_joined'
              ? isId
                ? 'Gabung & verifikasi Channel Telegram resmi terlebih dahulu sebelum menarik Token GRAM.'
                : 'Please join and verify our official Telegram Channel before withdrawing GRAM tokens.'
              : result.reason === 'below_minimum'
              ? isId
                ? `Minimal penarikan adalah ${result.minClaimGram} GRAM.`
                : `Minimum withdrawal is ${result.minClaimGram} GRAM.`
              : result.reason === 'insufficient_gram'
              ? isId
                ? 'Saldo Token GRAM tidak mencukupi untuk penarikan ini.'
                : 'Insufficient GRAM token balance for this withdrawal.'
              : isId
              ? 'Pastikan metode (Telegram Wallet / TON Wallet), alamat/username tujuan, dan nama penerima terisi benar.'
              : 'Please fill in a valid GRAM wallet method, destination address/username, and recipient name.',
        });
        return;
      }

      const wallet = await getTelegramWalletSummary(session.uid, {
        displayName: session.displayName,
        photoURL: session.photoURL,
        timeZone: extractUserTimeZone(req),
      });

      void notifyAdminTelegramGramClaim({
        claimId: result.claim.id,
        userId: session.uid,
        userDisplayName: session.displayName,
        telegramUsername: wallet.telegramUsername,
        gramAmount: result.claim.gramAmount,
        method: result.claim.method,
        destinationAccount: result.claim.destinationAccount,
        accountHolderName: result.claim.accountHolderName,
        createdAt: result.claim.createdAt,
      }).catch(() => {});

      res.status(201).json({
        ok: true,
        claim: result.claim,
        gramBalanceMicros: result.gramBalanceMicros,
        gramBalance: result.gramBalance,
        wallet,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to submit Gram claim',
      });
    }
  });

  // --- Watch History Cloud Sync ---

  const isGuestVisitorActorId = (uid: string) =>
    /^v-[a-zA-Z0-9._:-]{4,120}$/.test(uid);

  app.get('/api/watch-history', async (req: Request, res: Response) => {
    try {
      const { session } = extractAuthSessionFromRequest(req);
      const requestedUid = cleanText(req.query.userId);
      if (session) {
        if (requestedUid && requestedUid !== session.uid) {
          res.status(403).json({ ok: false, error: 'Forbidden' });
          return;
        }
      } else {
        if (!requestedUid) {
          res.status(400).json({ ok: false, error: 'Missing userId' });
          return;
        }
        if (!isGuestVisitorActorId(requestedUid)) {
          res.status(401).json({ ok: false, error: 'Authentication required' });
          return;
        }
      }
      const userId = session ? session.uid : requestedUid;
      const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 24));
      const items = await listWatchHistoryFromDb(userId, limit);
      res.json({ ok: true, items });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load watch history',
      });
    }
  });

  app.post('/api/watch-history', async (req: Request, res: Response) => {
    try {
      const { session, viaCookie } = extractAuthSessionFromRequest(req);
      const requestedUid = cleanText(req.body?.userId);
      const dramaId = cleanText(req.body?.dramaId);
      const provider = cleanText(req.body?.provider, 'DramaBoxV2');
      if (session) {
        if (viaCookie && !isTrustedSameOriginMutation(req)) {
          res.status(403).json({ ok: false, error: 'Untrusted origin' });
          return;
        }
        if (requestedUid && requestedUid !== session.uid) {
          res.status(403).json({ ok: false, error: 'Forbidden' });
          return;
        }
        if (!dramaId) {
          res.status(400).json({ ok: false, error: 'dramaId is required' });
          return;
        }
      } else {
        if (!requestedUid || !dramaId) {
          res.status(400).json({ ok: false, error: 'userId and dramaId are required' });
          return;
        }
        if (!isGuestVisitorActorId(requestedUid)) {
          res.status(401).json({ ok: false, error: 'Authentication required' });
          return;
        }
      }
      const userId = session ? session.uid : requestedUid;
      const saved = await upsertWatchHistoryInDb({
        userId,
        dramaId,
        provider,
        mediaType:
          req.body?.mediaType === 'movie' ||
          provider === 'LK21' ||
          provider === 'LookSeries'
            ? 'movie'
            : 'drama',
        episodeNumber: Math.max(1, Number(req.body?.episodeNumber ?? req.body?.episode) || 1),
        currentTime: Math.max(0, Number(req.body?.currentTime) || 0),
        duration: Math.max(0, Number(req.body?.duration) || 0),
        progress: Math.min(100, Math.max(0, Number(req.body?.progress) || 0)),
        drama:
          req.body?.drama && typeof req.body.drama === 'object'
            ? (req.body.drama as Record<string, unknown>)
            : {},
      });
      res.json({ ok: true, saved });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to save watch history',
      });
    }
  });

  app.delete('/api/watch-history', async (req: Request, res: Response) => {
    try {
      const { session, viaCookie } = extractAuthSessionFromRequest(req);
      const requestedUid = cleanText(req.query.userId ?? req.body?.userId);
      const dramaId = cleanText(req.query.dramaId ?? req.body?.dramaId);
      const provider = cleanText(req.query.provider ?? req.body?.provider) || undefined;
      if (session) {
        if (viaCookie && !isTrustedSameOriginMutation(req)) {
          res.status(403).json({ ok: false, error: 'Untrusted origin' });
          return;
        }
        if (requestedUid && requestedUid !== session.uid) {
          res.status(403).json({ ok: false, error: 'Forbidden' });
          return;
        }
        if (!dramaId) {
          res.status(400).json({ ok: false, error: 'dramaId is required' });
          return;
        }
      } else {
        if (!requestedUid || !dramaId) {
          res.status(400).json({ ok: false, error: 'userId and dramaId are required' });
          return;
        }
        if (!isGuestVisitorActorId(requestedUid)) {
          res.status(401).json({ ok: false, error: 'Authentication required' });
          return;
        }
      }
      const userId = session ? session.uid : requestedUid;
      const deleted = await deleteWatchHistoryInDb(userId, dramaId, provider);
      res.json({ ok: true, deleted });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to delete watch history',
      });
    }
  });

  // --- Advanced Multi-Filter Catalog Discovery ---

  app.get('/api/catalog/filter', async (req: Request, res: Response) => {
    try {
      const genre = cleanText(req.query.genre);
      const status = cleanText(req.query.status, 'all');
      const sort = cleanText(req.query.sort, 'popular');
      const provider = cleanText(req.query.provider, 'All');
      const q = cleanText(req.query.q);
      const limit = Math.min(60, Math.max(1, Number(req.query.limit) || 24));
      const offset = Math.max(0, Number(req.query.offset) || 0);

      let result = await filterCatalogFromDb({
        genre,
        status,
        sort,
        provider,
        q,
        limit,
        offset,
      });

      if (result.total === 0 && offset === 0) {
        const seededCount = await seedCatalogFromExistingCacheIfEmpty();
        if (seededCount > 0) {
          result = await filterCatalogFromDb({
            genre,
            status,
            sort,
            provider,
            q,
            limit,
            offset,
          });
        }
      }

      const [enrichedItems, statsMap] = [
        result.items,
        await getTrendingStatsMapFromDb(250),
      ];
      const itemsWithBadges = attachLiveBadgesToItems(
        enrichedItems as unknown as CachedDramaItem[],
        statsMap
      ).map((item) => ({
        ...item,
        cover: toBrowserPosterUrl(item.cover || '', item.provider, {
          bookId: item.bookId,
        }),
      }));

      res.json({
        ok: true,
        items: itemsWithBadges,
        total: result.total,
        limit,
        offset,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to filter catalog',
      });
    }
  });

  // --- Programmatic SEO Landing Data Endpoint ---
  app.get('/api/seo/landing', async (req: Request, res: Response) => {
    try {
      const slug = cleanText(req.query.slug, 'romance');
      const modifier = cleanText(req.query.modifier) || undefined;
      const basePathRaw = cleanText(req.query.basePath, 'genre');
      const basePath: 'genre' | 'tag' | 'category' | 'sub-menu' =
        basePathRaw === 'tag' || basePathRaw === 'category' || basePathRaw === 'sub-menu'
          ? basePathRaw
          : 'genre';
      const reqLang = resolveRequestLanguage(req).lang;
      const landing = resolveProgrammaticLanding(slug, basePath, modifier, reqLang);

      const overrideStatus = cleanText(req.query.status) || landing.filter.status || 'all';
      const overrideSort = cleanText(req.query.sort) || landing.filter.sort || 'popular';
      const limit = Math.min(72, Math.max(1, Number(req.query.limit) || 36));
      const page = parseSsrPageParam(req.query.page);
      const offset =
        page > 1
          ? (page - 1) * limit
          : basePath === 'tag' && !req.query.sort
            ? 4
            : 0;

      let result = await resolveLandingCatalogForRequest(landing, {
        status: overrideStatus,
        sort: overrideSort,
        limit,
        offset,
        page,
        lang: reqLang,
        isDefaultTagOrder: basePath === 'tag' && !req.query.sort,
      });

      const statsMap = await getTrendingStatsMapFromDb(250);
      const itemsWithBadges = attachLiveBadgesToItems(
        result.items as unknown as CachedDramaItem[],
        statsMap
      ).map((item) => ({
        ...item,
        description: cleanText(
          (item as unknown as { description?: unknown; introduction?: unknown }).description ??
            (item as unknown as { introduction?: unknown }).introduction
        ),
        tags: Array.isArray(item.tags) ? item.tags : [],
        chapterCount: Math.max(
          1,
          Number(item.chapterCount ?? item.episodes) || 1
        ),
        cover: toBrowserPosterUrl(item.cover || '', item.provider, {
          bookId: item.bookId,
        }),
      }));

      res.json({
        ok: true,
        landing,
        items: itemsWithBadges,
        total: result.total,
        page,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load SEO landing catalog',
      });
    }
  });

  // --- Internal SEO Status & Verification Overview ---
  app.get('/api/seo/status', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    try {
      const report = await buildInternalSeoStatusReport(DEFAULT_SITE_ORIGIN);
      res.json({ ok: true, ...report });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to build internal SEO status report',
      });
    }
  });

  app.get('/seo-status', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    try {
      const report = await buildInternalSeoStatusReport(DEFAULT_SITE_ORIGIN);
      res.status(200).type('text/html; charset=utf-8').send(renderInternalSeoStatusHtml(report));
    } catch (err) {
      res
        .status(500)
        .type('text/plain; charset=utf-8')
        .send(err instanceof Error ? err.message : 'Failed to render SEO status page');
    }
  });

  // --- IndexNow Status & Ping Endpoints ---
  app.get('/api/seo/indexnow/status', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, ...getIndexNowStatus(resolveOrigin(req)) });
  });

  app.post('/api/seo/indexnow/ping', async (req: Request, res: Response) => {
    if (!verifyAdminPayoutAuth(req, res)) return;
    try {
      const { ipHash } = extractClientSecurityHashes(req);
      if (isEndpointRateLimited(`seo_indexnow_ping:${ipHash || 'admin'}`, 15, 60_000)) {
        res.status(429).json({ ok: false, error: 'Too many IndexNow ping requests' });
        return;
      }
      const origin = resolveOrigin(req);
      const force = Boolean(req.body?.force);
      const singleUrl = cleanText(req.body?.url);
      const urlList = Array.isArray(req.body?.urls)
        ? (req.body.urls as unknown[]).map((u) => cleanText(u)).filter(Boolean)
        : [];
      const limit = Math.min(100, Math.max(1, Number(req.body?.limit) || 25));

      const urls: string[] = [];
      if (singleUrl) urls.push(singleUrl);
      for (const u of urlList) urls.push(u);

      if (urls.length === 0) {
        const recentDramas = await listCatalogForSitemapFromDb(limit).catch(() => []);
        for (const d of recentDramas) {
          urls.push(`${origin}/${getProviderRouteSlug(d.provider)}/detail/${encodeURIComponent(d.slug)}`);
        }
        if (urls.length === 0) {
          const cached = await getCachedDramasForSitemap(limit).catch(() => ({ dramas: [] }));
          for (const d of cached.dramas) {
            urls.push(`${origin}/${getProviderRouteSlug(d.provider)}/detail/${encodeURIComponent(d.slug)}`);
          }
        }
      }

      const result = await notifyIndexNowUrls(urls, {
        fallbackOrigin: origin,
        force,
        maxBatchSize: limit,
      });
      res.json({ ...result, statusCode: result.httpStatus });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to ping IndexNow',
      });
    }
  });

  // --- Google Indexing API Automation Endpoints ---
  app.get('/api/seo/indexing/status', async (req: Request, res: Response) => {
    try {
      const summary = await getGoogleIndexingStatus(resolveOrigin(req));
      res.json({ ok: true, ...summary });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load Google indexing status',
      });
    }
  });

  app.get('/api/seo/audit-report', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const report = await runCatalogSeoAudit(DEFAULT_SITE_ORIGIN, {
        source: 'database',
        allowCacheFallback: false,
      });
      res.json({ ok: true, ...report });
    } catch (err) {
      const errorCode =
        err instanceof SeoAuditDatabaseError ? err.code : 'DATABASE_UNAVAILABLE';
      const connectionVerified =
        err instanceof SeoAuditDatabaseError ? err.connectionVerified : false;
      const schemaVerified =
        err instanceof SeoAuditDatabaseError ? err.schemaVerified : false;
      res.status(500).json({
        ok: false,
        source: 'database',
        auditSource: 'database',
        databaseEnabled: false,
        connectionVerified,
        schemaVerified,
        fallbackUsed: false,
        cacheFallbackUsed: false,
        errorCode,
        error: sanitizeDbErrorMessage(err),
      });
    }
  });

  app.post('/api/seo/indexing/ping', async (req: Request, res: Response) => {
    if (!verifyAdminPayoutAuth(req, res)) return;
    try {
      const { ipHash } = extractClientSecurityHashes(req);
      if (isEndpointRateLimited(`seo_index_ping:${ipHash || 'admin'}`, 15, 60_000)) {
        res.status(429).json({ ok: false, error: 'Too many Google Indexing ping requests' });
        return;
      }
      const origin = resolveOrigin(req);
      const force = Boolean(req.body?.force);
      const singleUrl = cleanText(req.body?.url);
      const urlList = Array.isArray(req.body?.urls)
        ? (req.body.urls as unknown[]).map((u) => cleanText(u)).filter(Boolean)
        : [];
      const batchRecent = Boolean(req.body?.batchRecent) || (!singleUrl && urlList.length === 0);
      const limit = Math.min(50, Math.max(1, Number(req.body?.limit) || 15));

      const targets: Array<{
        url: string;
        entityType: 'drama' | 'episode' | 'genre' | 'page';
        entityId: string;
        provider: string;
        action: 'URL_UPDATED' | 'URL_DELETED';
      }> = [];

      const action: 'URL_UPDATED' | 'URL_DELETED' =
        req.body?.action === 'URL_DELETED' ? 'URL_DELETED' : 'URL_UPDATED';

      if (singleUrl) {
        const absUrl = singleUrl.startsWith('/') ? `${origin}${singleUrl}` : singleUrl;
        targets.push({
          url: absUrl,
          entityType: absUrl.includes('/watch/') || absUrl.includes('?ep=') ? 'episode' : absUrl.includes('/genre/') ? 'genre' : 'drama',
          entityId: cleanText(req.body?.dramaId),
          provider: cleanText(req.body?.provider, 'LayarDrama'),
          action,
        });
      }

      for (const rawU of urlList) {
        const absUrl = rawU.startsWith('/') ? `${origin}${rawU}` : rawU;
        targets.push({
          url: absUrl,
          entityType: absUrl.includes('/watch/') || absUrl.includes('?ep=') ? 'episode' : absUrl.includes('/genre/') ? 'genre' : 'drama',
          entityId: '',
          provider: 'LayarDrama',
          action,
        });
      }

      if (batchRecent && targets.length === 0) {
        const recentDramas = await listCatalogForSitemapFromDb(limit);
        for (const d of recentDramas) {
          targets.push({
            url: `${origin}/${getProviderRouteSlug(d.provider)}/detail/${encodeURIComponent(d.slug)}`,
            entityType: 'drama',
            entityId: d.dramaId,
            provider: d.provider,
            action,
          });
        }
      }

      const [results, indexNow] = await Promise.all([
        notifyGoogleIndexingUrls(targets, {
          fallbackOrigin: origin,
          force,
          maxBatchSize: limit,
        }),
        action === 'URL_UPDATED'
          ? notifyIndexNowUrls(
              targets.map((t) => t.url),
              { fallbackOrigin: origin, force, maxBatchSize: limit }
            )
          : Promise.resolve(null),
      ]);

      res.json({
        ok: true,
        submittedCount: results.filter((r) => r.status === 'submitted').length,
        queuedCount: results.filter((r) => r.status === 'queued_unconfigured').length,
        skippedCount: results.filter((r) => r.status === 'skipped_recent').length,
        results,
        ...(indexNow ? { indexNow } : {}),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to ping Google Indexing API',
      });
    }
  });

  // --- Telegram Channel Daily Digest Cron & Manual Trigger Endpoints ---

  const handleTelegramDigestTrigger = async (req: Request, res: Response) => {
    if (!verifyCronOrAdminAuth(req, res)) return;
    try {
      const { ipHash } = extractClientSecurityHashes(req);
      if (isEndpointRateLimited(`tg_digest:${ipHash || 'cron'}`, 30, 60_000)) {
        res.status(429).json({ ok: false, error: 'Too many Telegram digest requests' });
        return;
      }

      const rawSlot =
        typeof req.query.slot === 'string'
          ? req.query.slot
          : typeof req.body?.slot === 'string'
            ? req.body.slot
            : '';
      const rawDryRun =
        req.query.dryRun ??
        req.query.preview ??
        req.body?.dryRun ??
        req.body?.preview;
      const dryRun =
        rawDryRun === '1' ||
        rawDryRun === 'true' ||
        rawDryRun === true;

      const result = await runTelegramDailyDigest({
        slot: rawSlot || undefined,
        dryRun,
      });

      if (res.headersSent) return;
      if (!result.slot) {
        res.status(400).json(result);
        return;
      }
      if (!result.ok && !result.skipped) {
        res.status(502).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      if (res.headersSent) return;
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to run Telegram digest',
      });
    }
  };

  app.get('/api/cron/telegram-digest', handleTelegramDigestTrigger);
  app.post('/api/cron/telegram-digest', handleTelegramDigestTrigger);

  app.get('/api/cron/telegram-digest/logs', async (req: Request, res: Response) => {
    if (!verifyCronOrAdminAuth(req, res)) return;
    try {
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
      const digestDate = cleanText(req.query.date);
      const logs = await listTelegramDigestLogsFromDb(limit, digestDate || undefined);
      if (res.headersSent) return;
      res.json({ ok: true, logs });
    } catch (err) {
      if (res.headersSent) return;
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load Telegram digest logs',
      });
    }
  });

  // --- Telegram Bot Webhook (/start -> web_app Mini App deep link) ---

  const handleTelegramBotWebhookRequest = async (req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const token = getTelegramBotToken();
      if (!token) {
        res.status(503).json({
          ok: false,
          error: 'TELEGRAM_BOT_TOKEN not configured',
        });
        return;
      }

      const secretHeader = req.get('x-telegram-bot-api-secret-token');
      if (!verifyTelegramWebhookSecretHeader(secretHeader, token)) {
        res.status(401).json({
          ok: false,
          error: 'Invalid Telegram webhook secret token',
        });
        return;
      }

      const { ipHash } = extractClientSecurityHashes(req);
      if (isEndpointRateLimited(`tg_bot_wh:${ipHash || 'tg'}`, 240, 60_000)) {
        res.status(429).json({ ok: false, error: 'Too many webhook requests' });
        return;
      }

      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        res.status(400).json({ ok: false, error: 'Invalid Telegram update body' });
        return;
      }

      const result = await handleTelegramBotUpdate(req.body, { token });
      if (res.headersSent) return;
      if (!result.ok) {
        res.status(502).json({
          ok: false,
          handled: false,
          reason: result.reason || 'telegram_bot_reply_failed',
        });
        return;
      }

      res.json({
        ok: true,
        handled: result.handled,
        ...(result.reason ? { reason: result.reason } : {}),
        ...(result.messageId !== undefined ? { messageId: result.messageId } : {}),
      });
    } catch (err) {
      if (res.headersSent) return;
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Telegram webhook handler error',
      });
    }
  };

  app.post('/api/telegram/webhook', handleTelegramBotWebhookRequest);
  app.post('/api/tg/webhook', handleTelegramBotWebhookRequest);

  app.get('/api/telegram/webhook/info', async (req: Request, res: Response) => {
    if (!verifyCronOrAdminAuth(req, res)) return;
    try {
      res.setHeader('Cache-Control', 'no-store');
      const info = await getTelegramBotWebhookInfo();
      if (res.headersSent) return;
      if (!info.ok) {
        res.status(info.error === 'missing_telegram_bot_token' ? 503 : 502).json(info);
        return;
      }
      res.json(info);
    } catch (err) {
      if (res.headersSent) return;
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to inspect Telegram webhook',
      });
    }
  });

  app.post('/api/telegram/webhook/setup', async (req: Request, res: Response) => {
    if (!verifyCronOrAdminAuth(req, res)) return;
    try {
      res.setHeader('Cache-Control', 'no-store');
      const explicitUrl =
        typeof req.body?.webhookUrl === 'string' ? req.body.webhookUrl.trim() : undefined;
      const setup = await ensureTelegramBotWebhook({ webhookUrl: explicitUrl });
      if (res.headersSent) return;
      if (!setup.ok) {
        const status =
          setup.error === 'missing_telegram_bot_token'
            ? 503
            : setup.error === 'missing_public_webhook_url' ||
                setup.error === 'invalid_public_https_webhook_url'
              ? 400
              : 502;
        res.status(status).json(setup);
        return;
      }
      res.json(setup);
    } catch (err) {
      if (res.headersSent) return;
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to configure Telegram webhook',
      });
    }
  });

  // --- Clean SEO Slug Resolver ---

  app.get('/api/drama/resolve', async (req: Request, res: Response) => {
    try {
      const slug = cleanText(req.query.slug);
      const bookIdParam = cleanText(
        req.query.bookId ?? req.query.book_id ?? req.query.id
      );
      const rawProvider = cleanText(req.query.provider);
      const providerHint = rawProvider ? parseSsrProviderName(rawProvider) : undefined;
      if (!slug && !bookIdParam) {
        res.status(400).json({ ok: false, error: 'Missing slug or bookId query parameter' });
        return;
      }

      if (slug) {
        const dbHit = await resolveDramaBySlugFromDb(slug, providerHint);
        if (dbHit) {
          const cleanSlug = resolveCanonicalDramaSlug({
            title: String(
              dbHit.drama?.title ?? dbHit.drama?.bookName ?? dbHit.drama?.name ?? ''
            ),
            slug: dbHit.slug,
            bookId: dbHit.dramaId,
            provider: dbHit.provider,
          });
          res.json({
            ok: true,
            dramaId: dbHit.dramaId,
            provider: dbHit.provider,
            slug: cleanSlug,
            drama: {
              ...dbHit.drama,
              bookId: dbHit.dramaId,
              provider: dbHit.provider,
              slug: cleanSlug,
            },
          });
          return;
        }

        const homeHit =
          (await findDramaBySlugInHomeCache(slug, providerHint)) ||
          (await findDramaBySlugInApiCache(slug, providerHint));

        if (homeHit) {
          const cleanSlug = resolveCanonicalDramaSlug({
            title: homeHit.title,
            slug: homeHit.slug,
            bookId: homeHit.bookId,
            provider: homeHit.provider,
          });
          res.json({
            ok: true,
            dramaId: homeHit.bookId,
            provider: homeHit.provider,
            slug: cleanSlug,
            drama: { ...homeHit, slug: cleanSlug },
          });
          return;
        }
      }

      if (bookIdParam) {
        const dbById = await resolveDramaBySlugFromDb(bookIdParam, providerHint);
        if (dbById) {
          const cleanSlug = resolveCanonicalDramaSlug({
            title: String(
              dbById.drama?.title ?? dbById.drama?.bookName ?? dbById.drama?.name ?? ''
            ),
            slug: dbById.slug,
            bookId: dbById.dramaId,
            provider: dbById.provider,
          });
          res.json({
            ok: true,
            dramaId: dbById.dramaId,
            provider: dbById.provider,
            slug: cleanSlug,
            drama: {
              ...dbById.drama,
              bookId: dbById.dramaId,
              provider: dbById.provider,
              slug: cleanSlug,
            },
          });
          return;
        }
        const homeHitById =
          (await findDramaBySlugInHomeCache(bookIdParam, providerHint)) ||
          (await findDramaBySlugInApiCache(bookIdParam, providerHint));
        if (homeHitById) {
          const cleanSlug = resolveCanonicalDramaSlug({
            title: homeHitById.title,
            slug: homeHitById.slug,
            bookId: homeHitById.bookId,
            provider: homeHitById.provider,
          });
          res.json({
            ok: true,
            dramaId: homeHitById.bookId,
            provider: homeHitById.provider,
            slug: cleanSlug,
            drama: { ...homeHitById, slug: cleanSlug },
          });
          return;
        }
        const ssrById = await fetchDramaForSsr(
          bookIdParam,
          providerHint ?? 'DramaBoxV2'
        );
        if (ssrById.drama) {
          const resolvedSlug = resolveCanonicalDramaSlug({
            title: ssrById.drama.title,
            slug: ssrById.drama.slug,
            bookId: bookIdParam,
            provider: ssrById.drama.provider,
          });
          res.json({
            ok: true,
            dramaId: bookIdParam,
            provider: ssrById.drama.provider,
            slug: resolvedSlug,
            drama: { ...ssrById.drama, slug: resolvedSlug },
          });
          return;
        }
      }

      if (slug) {
        const searchHit = await searchUpstreamDramaBySlug(
          getMolaToken(),
          slug,
          providerHint
        );
        if (searchHit) {
          const cleanSlug = resolveCanonicalDramaSlug({
            title: searchHit.title,
            slug: searchHit.slug,
            bookId: searchHit.bookId,
            provider: searchHit.provider,
          });
          res.json({
            ok: true,
            dramaId: searchHit.bookId,
            provider: searchHit.provider,
            slug: cleanSlug,
            drama: { ...searchHit, slug: cleanSlug },
          });
          return;
        }
      }

      res.status(404).json({ ok: false, error: 'Drama slug not found' });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to resolve drama slug',
      });
    }
  });

  app.get('/api/comments', async (req: Request, res: Response) => {
    try {
      const userId = cleanText(req.query.userId);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
      const offset = Math.max(0, Number(req.query.offset) || 0);

      if (userId) {
        const { session } = extractAuthSessionFromRequest(req);
        if (!session) {
          res.status(401).json({ ok: false, error: 'Authentication required' });
          return;
        }
        if (userId !== session.uid) {
          res.status(403).json({ ok: false, error: 'Forbidden' });
          return;
        }
        const result = await listUserCommentsFromDb(session.uid, limit, offset);
        res.json({ ok: true, ...result, limit, offset });
        return;
      }

      const dramaId = cleanText(req.query.dramaId);
      const provider = cleanText(req.query.provider, 'DramaBoxV2');
      const episode = Math.max(
        1,
        Number(req.query.episode ?? req.query.episodeNumber) || 1
      );
      if (!dramaId) {
        res.status(400).json({ ok: false, error: 'Missing dramaId query parameter' });
        return;
      }
      const result = await listCommentsFromDb(dramaId, provider, episode, limit, offset);
      res.json({ ok: true, ...result, limit, offset });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to fetch comments',
      });
    }
  });

  app.post('/api/comments', async (req: Request, res: Response) => {
    try {
      const { session, viaCookie } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required to post comments' });
        return;
      }
      if (viaCookie && !isTrustedSameOriginMutation(req)) {
        res.status(403).json({ ok: false, error: 'Untrusted origin' });
        return;
      }
      const requestedUid = cleanText(req.body?.userId ?? req.body?.authorUid);
      if (requestedUid && requestedUid !== session.uid) {
        res.status(403).json({ ok: false, error: 'Forbidden' });
        return;
      }
      const dramaId = cleanText(req.body?.dramaId);
      const provider = cleanText(req.body?.provider, 'DramaBoxV2');
      const episodeNumber = Math.max(
        1,
        Number(req.body?.episodeNumber ?? req.body?.episode) || 1
      );
      const content = cleanText(req.body?.text ?? req.body?.content);
      const authorName = cleanText(
        req.body?.authorName ?? req.body?.author,
        session.displayName || 'Viewer'
      );
      if (!dramaId || !content) {
        res.status(400).json({ ok: false, error: 'dramaId and text are required' });
        return;
      }
      const id =
        cleanText(req.body?.id) ||
        `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const videoTimestampSec = Math.max(
        0,
        Math.floor(Number(req.body?.videoTimestampSec) || 0)
      );
      const authorEmail = session.email || cleanText(req.body?.authorEmail) || undefined;
      const authorPhotoURL =
        session.photoURL ?? (cleanText(req.body?.authorPhotoURL) || null);
      const authorBadge = cleanText(req.body?.authorBadge) || undefined;
      const authorInitials = cleanText(req.body?.authorInitials) || undefined;
      const authorColor = cleanText(req.body?.authorColor) || undefined;

      const comment = await createCommentInDb({
        id,
        dramaId,
        provider,
        episodeNumber,
        userId: session.uid,
        authorName,
        authorEmail,
        authorPhotoURL,
        authorBadge,
        authorInitials,
        authorColor,
        content,
        videoTimestampSec,
      });
      res.status(201).json({
        ok: true,
        persisted: Boolean(comment),
        comment: comment ?? {
          id,
          dramaId,
          provider,
          episodeNumber,
          authorUid: session.uid,
          author: authorName,
          authorEmail,
          authorPhotoURL,
          authorBadge,
          authorInitials,
          authorColor,
          text: content.slice(0, 400),
          videoTimestampSec,
          createdAt: Date.now(),
        },
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to create comment',
      });
    }
  });

  app.get('/api/likes', async (req: Request, res: Response) => {
    try {
      const { session } = extractAuthSessionFromRequest(req);
      const requestedUid = cleanText(req.query.userId);
      if (session) {
        if (requestedUid && requestedUid !== session.uid) {
          res.status(403).json({ ok: false, error: 'Forbidden' });
          return;
        }
      } else {
        if (!requestedUid) {
          res.status(400).json({ ok: false, error: 'Missing userId' });
          return;
        }
        if (!isGuestVisitorActorId(requestedUid)) {
          res.status(401).json({ ok: false, error: 'Authentication required' });
          return;
        }
      }
      const userId = session ? session.uid : requestedUid;
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const result = await listLikesFromDb(userId, limit, offset);
      res.json({ ok: true, ...result, limit, offset });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load likes',
      });
    }
  });

  app.get('/api/likes/status', async (req: Request, res: Response) => {
    try {
      const { session } = extractAuthSessionFromRequest(req);
      const dramaId = cleanText(req.query.dramaId);
      const provider = cleanText(req.query.provider, 'DramaBoxV2');
      const requestedUid = cleanText(req.query.userId);
      if (!dramaId) {
        res.status(400).json({ ok: false, error: 'dramaId is required' });
        return;
      }
      if (session) {
        if (requestedUid && requestedUid !== session.uid) {
          res.status(403).json({ ok: false, error: 'Forbidden' });
          return;
        }
      } else if (requestedUid && !isGuestVisitorActorId(requestedUid)) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      const userId = session ? session.uid : requestedUid;
      const stats = await getDramaStatsFromDb(dramaId, provider, userId || undefined);
      res.json({
        ok: true,
        dramaId,
        provider,
        liked: Boolean(stats.userLiked),
        likesCount: stats.likesCount,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load like status',
      });
    }
  });

  app.post('/api/likes/toggle', async (req: Request, res: Response) => {
    try {
      const { session, viaCookie } = extractAuthSessionFromRequest(req);
      const requestedUid = cleanText(req.body?.userId);
      const dramaId = cleanText(req.body?.dramaId);
      const provider = cleanText(req.body?.provider, 'DramaBoxV2');
      if (session) {
        if (viaCookie && !isTrustedSameOriginMutation(req)) {
          res.status(403).json({ ok: false, error: 'Untrusted origin' });
          return;
        }
        if (requestedUid && requestedUid !== session.uid) {
          res.status(403).json({ ok: false, error: 'Forbidden' });
          return;
        }
        if (!dramaId) {
          res.status(400).json({ ok: false, error: 'dramaId is required' });
          return;
        }
      } else {
        if (!requestedUid || !dramaId) {
          res.status(400).json({ ok: false, error: 'userId and dramaId are required' });
          return;
        }
        if (!isGuestVisitorActorId(requestedUid)) {
          res.status(401).json({ ok: false, error: 'Authentication required' });
          return;
        }
      }
      const userId = session ? session.uid : requestedUid;
      const result = await toggleLikeInDb(userId, dramaId, provider);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to toggle like',
      });
    }
  });

  app.get('/api/favorites', async (req: Request, res: Response) => {
    try {
      const { session } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required to view Movie Watchlist' });
        return;
      }
      const requestedUid = cleanText(req.query.userId);
      if (requestedUid && requestedUid !== session.uid) {
        res.status(403).json({ ok: false, error: 'Forbidden' });
        return;
      }
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const mediaTypeRaw = cleanText(req.query.mediaType);
      const mediaType: 'movie' | 'drama' | undefined =
        mediaTypeRaw === 'movie' || mediaTypeRaw === 'drama' ? mediaTypeRaw : undefined;
      const result = await listFavoritesFromDb(session.uid, limit, offset, mediaType);
      res.json({ ok: true, ...result, limit, offset });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load favorites',
      });
    }
  });

  app.post('/api/favorites/toggle', async (req: Request, res: Response) => {
    try {
      const { session, viaCookie } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required to save to Movie Watchlist' });
        return;
      }
      if (viaCookie && !isTrustedSameOriginMutation(req)) {
        res.status(403).json({ ok: false, error: 'Untrusted origin' });
        return;
      }
      const requestedUid = cleanText(req.body?.userId);
      if (requestedUid && requestedUid !== session.uid) {
        res.status(403).json({ ok: false, error: 'Forbidden' });
        return;
      }
      const dramaId = cleanText(req.body?.dramaId);
      const provider = cleanText(req.body?.provider, 'DramaBoxV2');
      if (!dramaId) {
        res.status(400).json({ ok: false, error: 'dramaId is required' });
        return;
      }
      const dramaObj =
        req.body?.drama && typeof req.body.drama === 'object'
          ? (req.body.drama as Record<string, unknown>)
          : undefined;
      const mediaTypeRaw = cleanText(req.body?.mediaType);
      const mediaType: 'movie' | 'drama' | undefined =
        mediaTypeRaw === 'movie' || mediaTypeRaw === 'drama' ? mediaTypeRaw : undefined;
      const result = await toggleFavoriteInDb({
        userId: session.uid,
        dramaId,
        provider,
        mediaType,
        folderId: cleanText(req.body?.folderId, 'all'),
        title: cleanText(req.body?.title ?? dramaObj?.title),
        cover: cleanText(req.body?.cover ?? dramaObj?.cover),
        drama: dramaObj,
        forceSave: Boolean(req.body?.forceSave),
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to toggle favorite',
      });
    }
  });

  app.patch('/api/favorites/folder', async (req: Request, res: Response) => {
    try {
      const { session, viaCookie } = extractAuthSessionFromRequest(req);
      if (!session) {
        res.status(401).json({ ok: false, error: 'Authentication required' });
        return;
      }
      if (viaCookie && !isTrustedSameOriginMutation(req)) {
        res.status(403).json({ ok: false, error: 'Untrusted origin' });
        return;
      }
      const requestedUid = cleanText(req.body?.userId);
      if (requestedUid && requestedUid !== session.uid) {
        res.status(403).json({ ok: false, error: 'Forbidden' });
        return;
      }
      const dramaId = cleanText(req.body?.dramaId);
      const provider = cleanText(req.body?.provider, 'DramaBoxV2');
      const folderId = cleanText(req.body?.folderId, 'all');
      if (!dramaId) {
        res.status(400).json({ ok: false, error: 'dramaId is required' });
        return;
      }
      const updated = await updateFavoriteFolderInDb(session.uid, dramaId, provider, folderId);
      res.json({ ok: true, updated, folderId });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to update folder',
      });
    }
  });

  app.post('/api/stats/view', async (req: Request, res: Response) => {
    try {
      const dramaId = cleanText(req.body?.dramaId);
      const provider = cleanText(req.body?.provider, 'DramaBoxV2');
      const episodeNumber = Math.max(1, Number(req.body?.episodeNumber) || 1);
      if (!dramaId) {
        res.status(400).json({ ok: false, error: 'dramaId is required' });
        return;
      }
      const rawDrama =
        req.body?.drama && typeof req.body.drama === 'object'
          ? (req.body.drama as Record<string, unknown>)
          : null;
      const itemMeta = rawDrama
        ? {
            title: cleanText(rawDrama.title),
            slug: cleanText(rawDrama.slug),
            cover: cleanText(rawDrama.cover),
            description: cleanText(rawDrama.description),
            chapterCount: Math.max(1, Number(rawDrama.chapterCount) || 1),
            tags: Array.isArray(rawDrama.tags)
              ? rawDrama.tags.filter((t): t is string => typeof t === 'string')
              : [],
            isVip: Boolean(rawDrama.isVip),
            mediaType: (rawDrama.mediaType === 'movie' ||
            provider === 'LK21' ||
            provider === 'LookSeries'
              ? 'movie'
              : 'drama') as 'drama' | 'movie',
            quality: cleanText(rawDrama.quality),
            rating:
              typeof rawDrama.rating === 'number' && Number.isFinite(rawDrama.rating)
                ? rawDrama.rating
                : undefined,
            playCount: cleanText(rawDrama.playCount),
          }
        : null;

      const result = await recordVideoViewInDb(
        dramaId,
        provider,
        episodeNumber,
        itemMeta
      );
      if (isDatabaseEnabled()) {
        cumulativeViews = Math.max(
          cumulativeViews,
          toSafeVisitorInt(result.siteTotalViews)
        );
        res.json({ ok: true, ...result });
        return;
      }
      cumulativeViews += 1;
      scheduleFallbackVisitorStatsSave();
      res.json({
        ok: true,
        dailyViews: result.dailyViews,
        totalViews: result.totalViews,
        siteTotalViews: cumulativeViews,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to record view',
      });
    }
  });

  app.get('/api/trending', async (req: Request, res: Response) => {
    try {
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 24));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const providerFilter = cleanText(req.query.provider, 'All');
      const { items, total } = await getMostWatchedVideosFromDb(
        limit,
        offset,
        providerFilter
      );
      const formatted = items
        .map((row, idx) => {
          const raw = row.item || {};
          const title = cleanText(raw.title);
          const cover = cleanText(raw.cover);
          if (!title && !cover) return null;
          const chapterCount = Math.max(
            1,
            Number(raw.chapterCount) || Number(raw.episodes) || 1
          );
          return {
            ...raw,
            id: row.dramaId,
            bookId: row.dramaId,
            title: title || row.dramaId,
            slug: resolveCanonicalDramaSlug({
              title: title || row.dramaId,
              slug: cleanText(raw.slug),
              bookId: row.dramaId,
              provider: row.provider,
            }),
            cover,
            description: cleanText(raw.description),
            chapterCount,
            tags: Array.isArray(raw.tags) ? raw.tags : [],
            isVip: Boolean(raw.isVip),
            provider: row.provider,
            mediaType: row.mediaType,
            rank: offset + idx + 1,
            dailyViews: row.dailyViews,
            totalViews: row.totalViews,
            trendBadge: row.dailyViews > 0 && offset + idx < 4 ? 'HOT' : 'TRENDING',
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        items: formatted,
        total,
        limit,
        offset,
        source: isDatabaseEnabled() ? 'postgresql' : 'fallback-cache',
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load trending videos',
      });
    }
  });

  app.get('/api/stats', async (req: Request, res: Response) => {
    try {
      const dramaId = cleanText(req.query.dramaId);
      const provider = cleanText(req.query.provider, 'DramaBoxV2');
      const userId = cleanText(req.query.userId);
      if (dramaId) {
        const stats = await getDramaStatsFromDb(dramaId, provider, userId || undefined);
        res.json({ ok: true, stats });
        return;
      }
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const top = await getTopDailyStatsFromDb(limit, offset);
      res.json({ ok: true, items: top, limit, offset });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load stats',
      });
    }
  });

  app.get('/api/stats/badges', async (_req: Request, res: Response) => {
    try {
      const stats = await getTrendingStatsMapFromDb(250);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, stats });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load live trending badges',
      });
    }
  });

  const getCurrentReadOnlyVisitorStats = async (wibDay: string) => {
    try {
      const stats = await getSiteVisitorStatsFromDb();
      if (stats) {
        todayUniqueVisitors = Math.max(todayUniqueVisitors, stats.todayVisitors);
        cumulativeVisitors = Math.max(cumulativeVisitors, stats.totalVisitors);
        cumulativeViews = Math.max(cumulativeViews, stats.totalViews);
        return normalizeVisitorStatsResponse(stats);
      }
    } catch {
      // Fallback below
    }
    const uniqueOnline = new Set(
      Array.from(activeSessions.values()).map((v) => v.visitorId)
    ).size;
    return normalizeVisitorStatsResponse({
      onlineNow: uniqueOnline,
      todayVisitors: todayUniqueVisitors,
      totalVisitors: cumulativeVisitors,
      totalViews: cumulativeViews,
      dayKey: currentDayKey || wibDay,
    });
  };

  const sanitizeTrackingId = (raw: unknown): string => {
    if (typeof raw !== 'string') return '';
    const cleaned = raw.trim().replace(/[^a-zA-Z0-9._:-]/g, '');
    if (cleaned.length < 4) return '';
    return cleaned.slice(0, 128);
  };

  app.get('/api/visitors/stats', async (_req: Request, res: Response) => {
    try {
      const wibDay = syncJakartaDayRollover();
      res.setHeader('Cache-Control', 'no-store');
      const payload = await getCurrentReadOnlyVisitorStats(wibDay);
      res.json(payload);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load visitor stats',
      });
    }
  });

  app.post('/api/visitors/heartbeat', async (req: Request, res: Response) => {
    try {
      const now = Date.now();
      const wibDay = syncJakartaDayRollover(now);
      res.setHeader('Cache-Control', 'no-store');

      if (isBotOrAutomatedRequest(req)) {
        const payload = await getCurrentReadOnlyVisitorStats(wibDay);
        res.json({ ...payload, botFiltered: true });
        return;
      }

      const bodyObj =
        req.body && typeof req.body === 'object'
          ? (req.body as Record<string, unknown>)
          : {};
      const rawSid = sanitizeTrackingId(bodyObj.sessionId);
      const rawVid = sanitizeTrackingId(bodyObj.visitorId);

      // Require valid client session/visitor identifiers or fall back to deterministic IP+UA bucket
      const uaHash = crypto
        .createHash('sha256')
        .update(`${req.ip || 'local'}|${req.get('user-agent') || ''}`)
        .digest('hex')
        .slice(0, 20);
      const vid = rawVid || `v-ip-${uaHash}`;
      const sid = rawSid || `s-ip-${uaHash}`;

      activeSessions.set(sid, { visitorId: vid, lastSeen: now });

      // Cooldown per visitorId (30m) so opening multiple tabs concurrently doesn't inflate totalViews
      const lastViewTs = visitorLastViewAt.get(vid) ?? 0;
      const allowSessionView =
        !countedSessionViews.has(sid) && now - lastViewTs >= VISITOR_VIEW_COOLDOWN_MS;
      if (allowSessionView) {
        visitorLastViewAt.set(vid, now);
      }

      try {
        const persisted = await recordVisitorHeartbeatInDb(
          sid,
          vid,
          allowSessionView
        );
        if (persisted) {
          addBoundedSetItem(countedTodayVisitors, vid);
          addBoundedSetItem(countedAllTimeVisitors, vid);
          addBoundedSetItem(countedSessionViews, sid);
          todayUniqueVisitors = persisted.todayVisitors;
          cumulativeVisitors = persisted.totalVisitors;
          cumulativeViews = persisted.totalViews;
          res.json(normalizeVisitorStatsResponse(persisted));
          return;
        }
      } catch {
        // Fallback gracefully to in-memory + disk snapshot counters
      }

      let fallbackMutated = false;
      if (!countedTodayVisitors.has(vid)) {
        addBoundedSetItem(countedTodayVisitors, vid);
        todayUniqueVisitors += 1;
        fallbackMutated = true;
      }
      if (!countedAllTimeVisitors.has(vid)) {
        addBoundedSetItem(countedAllTimeVisitors, vid);
        cumulativeVisitors += 1;
        fallbackMutated = true;
      }
      if (allowSessionView && !countedSessionViews.has(sid)) {
        addBoundedSetItem(countedSessionViews, sid);
        cumulativeViews += 1;
        fallbackMutated = true;
      }
      if (fallbackMutated) {
        scheduleFallbackVisitorStatsSave();
      }

      const uniqueOnline = new Set(
        Array.from(activeSessions.values()).map((v) => v.visitorId)
      ).size;

      res.json(
        normalizeVisitorStatsResponse({
          onlineNow: uniqueOnline,
          todayVisitors: todayUniqueVisitors,
          totalVisitors: cumulativeVisitors,
          totalViews: cumulativeViews,
          dayKey: currentDayKey || wibDay,
        })
      );
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to record visitor heartbeat',
      });
    }
  });

  app.post(
    '/api/visitors/leave',
    express.text({ type: 'text/plain', limit: '4kb' }),
    async (req: Request, res: Response) => {
      try {
        let rawSessionId: unknown = undefined;
        if (typeof req.body === 'string' && req.body.trim()) {
          try {
            const parsed = JSON.parse(req.body) as { sessionId?: unknown };
            rawSessionId = parsed?.sessionId;
          } catch {
            rawSessionId = undefined;
          }
        } else if (req.body && typeof req.body === 'object') {
          rawSessionId = (req.body as { sessionId?: unknown }).sessionId;
        }
        const sid = sanitizeTrackingId(rawSessionId);
        if (sid) {
          activeSessions.delete(sid);
          await removeActiveVisitorSessionInDb(sid).catch(() => false);
        }
      } catch {
        // Ignore malformed leave beacon
      }
      res.status(204).end();
    }
  );

  // Deprecated embed route cleanly returns 404 + noindex

  app.use('/embed', (_req: Request, res: Response) => {
    res.status(404);
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
    res.type('text/plain; charset=utf-8').send('Not found');
  });

  // --- Legacy Watch URL Redirect ---
  app.get('/watch/:provider/:bookId/:episodeId', async (req: Request, res: Response) => {
    try {
      const provider = parseSsrProviderName(cleanText(req.params.provider));
      const bookId = cleanText(req.params.bookId);
      const epRaw = Number(req.params.episodeId || req.query.ep || 1);
      const epNum = Number.isFinite(epRaw) && epRaw >= 1 ? Math.floor(epRaw) : 1;

      if (!provider || !bookId) {
        res.status(404);
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        res.send('Drama not found');
        return;
      }

      const dbHit = await resolveDramaBySlugFromDb(bookId, provider);
      let resolvedProvider = dbHit?.provider || provider;
      let slug = dbHit
        ? resolveCanonicalDramaSlug({
            title: String(
              dbHit.drama?.title ?? dbHit.drama?.bookName ?? dbHit.drama?.name ?? ''
            ),
            slug: dbHit.slug,
            bookId,
            provider: resolvedProvider,
          })
        : '';

      if (!slug) {
        const ssr = await fetchDramaForSsr(bookId, provider);
        if (ssr.drama) {
          resolvedProvider = ssr.drama.provider;
          slug = resolveCanonicalDramaSlug({
            title: ssr.drama.title,
            slug: ssr.drama.slug,
            bookId: ssr.drama.bookId || bookId,
            provider: resolvedProvider,
          });
        }
      }

      if (!slug || !isValidSitemapSlug(slug)) {
        res.status(404);
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        res.send('Drama not found');
        return;
      }

      const provSlug = getProviderRouteSlug(resolvedProvider);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.redirect(
        301,
        buildCanonicalRedirectUrl(
          req,
          `/${provSlug}/watch/${encodeURIComponent(slug)}${epNum > 1 ? `?ep=${epNum}` : ''}`
        )
      );
    } catch (err) {
      console.error('[Legacy Watch Redirect]', err);
      if (!res.headersSent) {
        res.status(500).send('Unable to resolve legacy URL');
      }
    }
  });

  app.use(['/_serverFn', '/api'], (_req: Request, res: Response) => {
    res.status(404);
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: false, error: 'Not found' });
  });

  const loadRelatedDramaLinks = async (
    tags: string[],
    excludeSlug: string,
    provider?: string,
    excludeTitle?: string
  ): Promise<SsrRelatedLink[]> => {
    try {
      const out: SsrRelatedLink[] = [];
      const seenSlugs = new Set<string>([excludeSlug.toLowerCase()]);
      const seenUrls = new Set<string>();
      const seenTitles = new Set<string>(
        excludeTitle ? [excludeTitle.trim().toLowerCase().replace(/\s+/g, ' ')] : []
      );
      const pushItems = (items: Array<Record<string, unknown>>) => {
        for (const item of items) {
          const title = cleanText(item.title ?? item.bookName);
          const itemProvider = cleanText(item.provider, 'DramaBoxV2');
          const slug = resolveCanonicalDramaSlug({
            title,
            slug: cleanText(item.slug),
            bookId: cleanText(item.bookId ?? item.id),
            provider: itemProvider,
          });
          if (!title || !slug) continue;
          const slugLower = slug.toLowerCase();
          const detailUrl = `${getProviderRouteSlug(itemProvider)}/detail/${slugLower}`;
          const normTitle = title.toLowerCase().replace(/\s+/g, ' ');
          if (
            seenSlugs.has(slugLower) ||
            seenUrls.has(detailUrl) ||
            seenTitles.has(normTitle)
          ) {
            continue;
          }
          seenSlugs.add(slugLower);
          seenUrls.add(detailUrl);
          seenTitles.add(normTitle);
          out.push({ title, slug, provider: itemProvider });
          if (out.length >= 12) break;
        }
      };

      if (provider && tags[0]) {
        const sameProvTag = await filterCatalogFromDb({
          provider,
          genre: tags[0],
          limit: 12,
          offset: 0,
        }).catch(() => ({ items: [] as Array<Record<string, unknown>>, total: 0 }));
        pushItems(sameProvTag.items);
      }
      if (out.length < 12 && tags[0]) {
        const filtered = await filterCatalogFromDb({
          genre: tags[0],
          limit: 16,
          offset: 0,
        }).catch(() => ({ items: [] as Array<Record<string, unknown>>, total: 0 }));
        pushItems(filtered.items);
      }
      if (out.length < 12 && provider) {
        const sameProv = await filterCatalogFromDb({
          provider,
          limit: 16,
          offset: 0,
        }).catch(() => ({ items: [] as Array<Record<string, unknown>>, total: 0 }));
        pushItems(sameProv.items);
      }
      if (out.length < 12) {
        const general = await filterCatalogFromDb({
          limit: 24,
          offset: 0,
        }).catch(() => ({ items: [] as Array<Record<string, unknown>>, total: 0 }));
        pushItems(general.items);
      }
      if (out.length < 12) {
        const peekHome = await peekCachedHomeDataForSsr('id', 'All').catch(() => null);
        if (peekHome) {
          pushItems([
            ...(peekHome.trendingTop ?? []),
            ...(peekHome.hotReleases ?? []),
            ...(peekHome.catalogGrid ?? []),
          ] as unknown as Array<Record<string, unknown>>);
        }
      }
      if (out.length < 12) {
        const sitemapDramas = await getCachedDramasForSitemap(48).catch(() => ({
          dramas: [],
        }));
        pushItems(sitemapDramas.dramas as unknown as Array<Record<string, unknown>>);
      }
      return out;
    } catch {
      return [];
    }
  };

  const loadRelatedMovieLinks = async (
    excludeSlug: string,
    detailRecommendations: Array<{
      title?: string;
      slug?: string;
      app?: string;
      cover?: string;
      coverHz?: string;
      coverVt?: string;
      poster?: string;
    }> = []
  ): Promise<SsrRelatedLink[]> => {
    const out: SsrRelatedLink[] = [];
    const seen = new Set<string>([excludeSlug.toLowerCase()]);

    for (const rec of detailRecommendations) {
      const title = cleanText(rec?.title);
      const slug = cleanText(rec?.slug).toLowerCase();
      const hasCover = Boolean(
        cleanText(rec?.cover || rec?.coverHz || rec?.coverVt || rec?.poster)
      );
      if (
        !title ||
        !slug ||
        !hasCover ||
        !isValidSitemapSlug(slug) ||
        isMovieMarkedUnavailable(slug) ||
        seen.has(slug)
      ) {
        continue;
      }
      seen.add(slug);
      out.push({
        title,
        slug,
        provider: rec?.app === 'lookseries' || /^ls-/i.test(slug) ? 'LookSeries' : 'LK21',
      });
      if (out.length >= 10) return out;
    }

    try {
      const movies = await listMoviesForSitemapFromDb(16);
      for (const m of movies) {
        const slug = cleanText(m.slug).toLowerCase();
        const title = cleanText(m.title);
        if (
          !slug ||
          !title ||
          !isValidSitemapSlug(slug) ||
          isMovieMarkedUnavailable(slug) ||
          seen.has(slug)
        ) {
          continue;
        }
        seen.add(slug);
        out.push({
          title,
          slug,
          provider: /^ls-/i.test(slug) ? 'LookSeries' : 'LK21',
        });
        if (out.length >= 10) break;
      }
      return out;
    } catch {
      return out;
    }
  };

  type SsrRenderResult =
    | { redirect: { status: number; location: string; cacheControl: string } }
    | {
        status: number;
        html: string;
        xRobotsTag?: string;
        cacheable: boolean;
        freshTtlMs: number;
        staleTtlMs: number;
      };
  const ssrRevalidatingKeys = new Set<string>();
  const ssrInFlightRenders = new Map<string, Promise<SsrRenderResult>>();

  app.use(async (req: Request, res: Response) => {
    let responseSent = false;
    try {
      if (res.headersSent || res.writableEnded) return;
      const collapsedReqPath = req.path.replace(/\/{2,}/g, '/') || '/';
      // Phase 1 i18n: /en/* and /es/* render that language's version of
      // the same route. publicCleanPath keeps the prefix
      // (canonical/hreflang); cleanPath is stripped so all existing routing
      // works unchanged. Indonesian URLs are untouched.
      const publicCleanPath =
        collapsedReqPath.length > 1
          ? collapsedReqPath.replace(/\/+$/, '') || '/'
          : collapsedReqPath;
      const routeLang = stripLanguageUrlPrefix(publicCleanPath).lang;
      const routeLangPrefix = routeLang ? `/${routeLang}` : '';
      let cleanPath = routeLang
        ? stripLanguageUrlPrefix(publicCleanPath).path
        : publicCleanPath;
      let lowerCleanPath = cleanPath.toLowerCase();

      const origin = resolveOrigin(req);
      let {
        lang: ssrLang,
        pref: ssrLangPref,
        queryLang: ssrQueryLang,
        countryCode: ssrGeoCountry,
        geoSource: ssrGeoSource,
      } = await resolveRequestLanguageWithGeo(req);
      if (routeLang) {
        // /en/* and /es/* always render that language, regardless of
        // cookie/geo/query.
        ssrLang = routeLang;
        ssrLangPref = routeLang;
        ssrQueryLang = routeLang;
        res.setHeader('Set-Cookie', [
          `ld_lang=${routeLang}; Path=/; Max-Age=31536000; SameSite=Lax`,
          `ld_lang_pref=${routeLang}; Path=/; Max-Age=31536000; SameSite=Lax`,
        ]);
      }
      if (res.headersSent || res.writableEnded) return;

      const ssrCacheEligible =
        (!IS_TEST_RUNTIME || process.env.KD_ENABLE_SSR_CACHE_IN_TEST === '1') &&
        (IS_PROD || !vite) &&
        isCacheablePublicSsrRequest(req);
      const ssrPageNum = parseSsrPageParam(req.query.page);
      const ssrPageCacheKey = ssrCacheEligible
        ? buildPublicSsrPageCacheKey({
            isProd: IS_PROD,
            lang: ssrLang,
            cleanPath,
            page: ssrPageNum,
          })
        : '';

      const renderCurrentSsrDocument = async (): Promise<
        | { redirect: { status: number; location: string; cacheControl: string } }
        | {
            status: number;
            html: string;
            xRobotsTag?: string;
            cacheable: boolean;
            freshTtlMs: number;
            staleTtlMs: number;
          }
      > => {

      const prodDistHtmlPath = path.resolve(distDir, 'index.html');
      const devRootHtmlPath = path.resolve(rootDir, 'index.html');
      const htmlPath = IS_PROD
        ? prodDistHtmlPath
        : !vite && fs.existsSync(prodDistHtmlPath)
          ? prodDistHtmlPath
          : devRootHtmlPath;
      let html = readCachedHtmlTemplate(htmlPath, IS_PROD);

      if (vite) {
        html = await vite.transformIndexHtml(req.originalUrl, html);
      }

      if (lowerCleanPath === '/index.html') {
        return {
          redirect: {
            status: 301,
            location: buildCanonicalRedirectUrl(req, '/'),
            cacheControl: 'public, max-age=3600',
          },
        };
      }

      // Legacy account/provider route redirects (301 canonical)
      if (
        lowerCleanPath === '/dashboard' ||
        lowerCleanPath.startsWith('/dashboard/') ||
        lowerCleanPath === '/watchlist' ||
        lowerCleanPath.startsWith('/watchlist/')
      ) {
        return {
          redirect: {
            status: 301,
            location: buildCanonicalRedirectUrl(req, '/account'),
            cacheControl: 'no-store, max-age=0',
          },
        };
      }

      if (
        lowerCleanPath === '/referral' ||
        lowerCleanPath.startsWith('/referral/')
      ) {
        return {
          redirect: {
            status: 301,
            location: buildCanonicalRedirectUrl(req, '/tg'),
            cacheControl: 'public, max-age=3600',
          },
        };
      }

      if (lowerCleanPath === '/provider') {
        return {
          redirect: {
            status: 301,
            location: buildCanonicalRedirectUrl(req, '/providers'),
            cacheControl: 'public, max-age=3600',
          },
        };
      }

      const bareKeywordSlugMatch = cleanPath.match(/^\/([^/]+)$/i);
      if (bareKeywordSlugMatch) {
        const candidateSlug = decodeURIComponent(bareKeywordSlugMatch[1]).trim().toLowerCase();
        if (KEYWORD_SUBMENU_SLUG_SET.has(candidateSlug)) {
          return {
            redirect: {
              status: 301,
              location: buildCanonicalRedirectUrl(req, `/sub-menu/${candidateSlug}`),
              cacheControl: 'public, max-age=3600',
            },
          };
        }
      }

      const emptySlugScopedMatch = cleanPath.match(
        /^\/([a-z0-9_]+)\/(detail|watch)$/i
      );
      const isEmptyDramaOrMovieRoute =
        lowerCleanPath === '/drama' ||
        lowerCleanPath === '/movie' ||
        Boolean(emptySlugScopedMatch && isKnownProviderRouteSlug(emptySlugScopedMatch[1]));

      const rawScopedMatch = cleanPath.match(
        /^\/([a-z0-9_]+)\/(detail|watch)\/([^/]+)(?:\/(\d+))?$/i
      );
      const isUnknownScopedProviderRoute = Boolean(
        (rawScopedMatch && !isKnownProviderRouteSlug(rawScopedMatch[1])) ||
          (emptySlugScopedMatch && !isKnownProviderRouteSlug(emptySlugScopedMatch[1]))
      );
      const scopedMatch =
        rawScopedMatch && isKnownProviderRouteSlug(rawScopedMatch[1])
          ? rawScopedMatch
          : null;

      const providerHubMatch = !scopedMatch
        ? cleanPath.match(/^\/provider\/([^/]+)$/i)
        : null;

      const legacyMovieSlugMatch = !scopedMatch && !providerHubMatch
        ? cleanPath.match(/^\/movie\/([^/]+)$/i)
        : null;

      const rawLegacyProvMatch =
        !scopedMatch && !providerHubMatch && !legacyMovieSlugMatch
          ? cleanPath.match(/^\/drama\/([a-z0-9_]+)\/([^/]+)$/i)
          : null;
      const legacyProvMatch =
        rawLegacyProvMatch &&
        isKnownProviderRouteSlug(rawLegacyProvMatch[1]) &&
        rawLegacyProvMatch[1].toLowerCase() !== 'lk21' &&
        rawLegacyProvMatch[1].toLowerCase() !== 'lookseries'
          ? rawLegacyProvMatch
          : null;
      const legacySlugOrIdMatch =
        !scopedMatch && !providerHubMatch && !legacyMovieSlugMatch && !legacyProvMatch
          ? cleanPath.match(/^\/drama\/([^/]+)$/i)
          : null;

      const tagMatch =
        !scopedMatch &&
        !providerHubMatch &&
        !legacyMovieSlugMatch &&
        !legacyProvMatch &&
        !legacySlugOrIdMatch
          ? cleanPath.match(/^\/tag\/([^/]+)/i)
          : null;

      const genreMatch =
        !scopedMatch &&
        !providerHubMatch &&
        !legacyMovieSlugMatch &&
        !legacyProvMatch &&
        !legacySlugOrIdMatch &&
        !tagMatch
          ? cleanPath.match(/^\/(genre|category|sub-menu)\/([^/]+)(?:\/([^/]+))?/i)
          : null;

      const sectionPageMap: Record<
        string,
        'movies' | 'explore' | 'providers' | 'trending' | 'latest' | 'vip' | 'dashboard'
      > = {
        '/movies': 'movies',
        '/explore': 'explore',
        '/providers': 'providers',
        '/trending': 'trending',
        '/latest': 'latest',
        '/vip': 'vip',
        '/account': 'dashboard',
      };

      const sectionPage = sectionPageMap[lowerCleanPath];
      const epFromPath = scopedMatch?.[4] ? Number(scopedMatch[4]) : 0;
      const epParam = Math.max(
        1,
        Math.floor(epFromPath || Number(req.query.ep) || 1)
      );
      const queryProvRaw = cleanText(req.query.provider);
      const queryProvHint = queryProvRaw
        ? parseSsrProviderName(queryProvRaw)
        : undefined;
      const queryBookId = cleanText(
        req.query.book_id ?? req.query.bookId ?? req.query.drama ?? req.query.id
      );

      let ssrHttpStatus = 200;
      let isNotFoundResponse = false;
      let isPrivateResponse = false;
      let isWatchSsrResponse = false;

      if ((isEmptyDramaOrMovieRoute && !queryBookId) || isUnknownScopedProviderRoute) {
        const emptyProvSlug =
          emptySlugScopedMatch?.[1]?.toLowerCase() ||
          rawScopedMatch?.[1]?.toLowerCase() ||
          '';
        const isMovieKind =
          lowerCleanPath === '/movie' ||
          emptyProvSlug === 'movie' ||
          emptyProvSlug === 'movies' ||
          emptyProvSlug === 'lk21' ||
          emptyProvSlug === 'lookseries';
        ssrHttpStatus = 404;
        isNotFoundResponse = true;
        html = injectNotFoundSeoIntoHtml(
          html,
          origin,
          req.path,
          isMovieKind ? 'movie' : 'drama',
          ssrLang
        );
      } else if (scopedMatch) {
        const routeProvSlug = scopedMatch[1].toLowerCase();
        const isWatchRoute = scopedMatch[2].toLowerCase() === 'watch';
        const segment = decodeURIComponent(scopedMatch[3]);
        const isMovieProviderRoute =
          routeProvSlug === 'movie' ||
          routeProvSlug === 'movies' ||
          routeProvSlug === 'lk21' ||
          routeProvSlug === 'lookseries';

        if (isMovieProviderRoute) {
          const mSlug = segment.toLowerCase();
          const isLookSeriesSlug =
            routeProvSlug === 'lookseries' ||
            /^ls-([^-/]+)/i.test(mSlug) ||
            queryProvRaw.toUpperCase() === 'LOOKSERIES';
          const [movieDetail, movieEps] = isLookSeriesSlug
            ? await Promise.all([
                getLookSeriesDetail(getMolaToken, mSlug).catch(() => null),
                getLookSeriesEpisodes(getMolaToken, mSlug).catch(() => null),
              ])
            : await Promise.all([
                getLk21Detail(getMolaToken, mSlug, origin).catch(() => null),
                getLk21Episodes(getMolaToken, mSlug).catch(() => null),
              ]);
          if (isValidSsrMovie(movieDetail)) {
            const canonicalSlug = (cleanText(movieDetail.slug) || mSlug)
              .trim()
              .toLowerCase();
            if (routeProvSlug !== 'movie' || canonicalSlug !== mSlug) {
              const targetPath = `/movie/${isWatchRoute ? 'watch' : 'detail'}/${encodeURIComponent(canonicalSlug)}${epParam > 1 ? `?ep=${epParam}` : ''}`;
              return {
                redirect: {
                  status: 301,
                  location: buildCanonicalRedirectUrl(req, targetPath),
                  cacheControl: 'public, max-age=3600',
                },
              };
            }
            const related = await Promise.race([
              loadRelatedMovieLinks(canonicalSlug, movieDetail.recommendations),
              new Promise<SsrRelatedLink[]>((resolve) =>
                setTimeout(() => resolve([]), 550)
              ),
            ]);
            isWatchSsrResponse = isWatchRoute;
            html = injectMovieSeoIntoHtml(
              html,
              origin,
              movieDetail,
              movieEps?.episodes ?? [],
              ssrLang,
              ssrLangPref,
              epParam,
              ssrQueryLang,
              isWatchRoute,
              related
            );
          } else {
            ssrHttpStatus = 404;
            isNotFoundResponse = true;
            html = injectNotFoundSeoIntoHtml(
              html,
              origin,
              req.path,
              'movie',
              ssrLang
            );
          }
        } else {
          const raceLiveFetchWithBudget = async (
            dramaId: string,
            prov: SsrProviderName
          ): Promise<{ drama: SsrDrama | null; episodes: SsrEpisode[] }> => {
            const budgetMs = 750;
            const livePromise = fetchDramaForSsr(dramaId, prov).catch(() => ({
              drama: null,
              episodes: [],
            }));
            return Promise.race([
              livePromise,
              new Promise<{ drama: null; episodes: SsrEpisode[] }>((resolve) =>
                setTimeout(() => resolve({ drama: null, episodes: [] }), budgetMs)
              ),
            ]);
          };

          const mappedProv = parseProviderFromRouteSlug(routeProvSlug, segment);
          const providerHint = mappedProv
            ? parseSsrProviderName(mappedProv)
            : queryProvHint ?? 'DramaBoxV2';
          const markedDeleted = isDramaMarkedDeleted({
            slug: segment,
            dramaId: queryBookId || undefined,
            provider: providerHint,
          });
          const markedUnavailable =
            markedDeleted ||
            isDramaMarkedUnavailable({
              slug: segment,
              dramaId: queryBookId || undefined,
              provider: providerHint,
            });
          const dbResolved = markedUnavailable
            ? null
            : await resolveDramaBySlugFromDb(
                queryBookId || segment,
                providerHint
              );
          let resolvedDrama: SsrDrama | null = null;
          let episodes: SsrEpisode[] = [];

          if (markedUnavailable) {
            ssrHttpStatus = markedDeleted ? 410 : 404;
            isNotFoundResponse = true;
            html = injectNotFoundSeoIntoHtml(
              html,
              origin,
              req.path,
              'drama',
              ssrLang
            );
          } else if (dbResolved) {
            const dbProv = parseSsrProviderName(dbResolved.provider);
            const live = await raceLiveFetchWithBudget(dbResolved.dramaId, dbProv);
            episodes = live.episodes;
            const cached = dbResolved.drama;
            const hasCleanDbSlug =
              Boolean(dbResolved.slug) &&
              isValidSitemapSlug(dbResolved.slug) &&
              !hasStrictLegacyProviderIdSuffix(dbResolved.slug);
            const cachedExtra = extractVerifiedSsrFields(cached);
            const cachedRawDesc = cleanText(
              cached.description ??
                cached.introduction ??
                cached.intro ??
                cached.summary
            );
            const cachedCleanCover = cleanText(cached.cover ?? cached.coverWap);
            resolvedDrama = live.drama
              ? {
                  ...live.drama,
                  slug: dbResolved.slug,
                  authoritativeSlug: hasCleanDbSlug,
                  cover:
                    live.drama.cover ||
                    toBrowserPosterUrl(cachedCleanCover, dbProv, {
                      bookId: dbResolved.dramaId,
                    }),
                  status: live.drama.status ?? cachedExtra.status,
                  year: live.drama.year ?? cachedExtra.year,
                  area: live.drama.area ?? cachedExtra.area,
                  director: live.drama.director ?? cachedExtra.director,
                  duration: live.drama.duration ?? cachedExtra.duration,
                  seoSummaryId: cachedExtra.seoSummaryId,
                  seoDisambiguator: cachedExtra.seoDisambiguator,
                  hasSubIndo: cachedExtra.hasSubIndo,
                  subtitle: cachedExtra.subtitle,
                  subtitles: cachedExtra.subtitles,
                  rating:
                    typeof live.drama.rating === 'number' && live.drama.rating > 0
                      ? live.drama.rating
                      : cachedExtra.rating,
                }
              : {
                  bookId: dbResolved.dramaId,
                  title: cleanText(cached.title ?? cached.bookName ?? cached.name),
                  slug: dbResolved.slug,
                  authoritativeSlug: hasCleanDbSlug,
                  cover: toBrowserPosterUrl(cachedCleanCover, dbProv, {
                    bookId: dbResolved.dramaId,
                  }),
                  description: cleanSynopsis(cachedRawDesc),
                  chapterCount: Number(cached.chapterCount) || 1,
                  tags: Array.isArray(cached.tags)
                    ? cached.tags.map((t) => String(t))
                    : [],
                  playCount: cleanText(cached.playCount) || undefined,
                  protagonist: cleanText(cached.protagonist) || undefined,
                  ...cachedExtra,
                  isVip: Boolean(cached.isVip),
                  provider: dbProv,
                  updatedAt:
                    typeof cached.updatedAt === 'number' ||
                    typeof cached.updatedAt === 'string'
                      ? cached.updatedAt
                      : undefined,
                };
          } else {
            const homeItem =
              (await findDramaBySlugInHomeCache(segment, providerHint)) ||
              (await findDramaBySlugInApiCache(segment, providerHint)) ||
              (await searchUpstreamDramaBySlug(
                getMolaToken(),
                segment,
                providerHint
              ));
            if (homeItem) {
              const itemProv = parseSsrProviderName(homeItem.provider);
              const live = await raceLiveFetchWithBudget(homeItem.bookId, itemProv);
              episodes = live.episodes;
              resolvedDrama = live.drama
                ? {
                    ...live.drama,
                    slug: homeItem.slug,
                    status: live.drama.status ?? homeItem.status,
                    updatedAt: live.drama.updatedAt ?? homeItem.updatedAt,
                  }
                : {
                    bookId: homeItem.bookId,
                    title: homeItem.title,
                    slug: homeItem.slug,
                    cover: homeItem.cover,
                    description: cleanSynopsis(homeItem.description),
                    chapterCount: homeItem.chapterCount,
                    tags: homeItem.tags,
                    playCount: homeItem.playCount,
                    protagonist: homeItem.protagonist,
                    status: homeItem.status,
                    isVip: homeItem.isVip,
                    provider: itemProv,
                    updatedAt: homeItem.updatedAt,
                  };
            } else {
              const lookupId = queryBookId || segment;
              const live = await fetchDramaForSsr(lookupId, providerHint);
              resolvedDrama = live.drama;
              episodes = live.episodes;
            }
          }

          if (!isNotFoundResponse && isValidSsrDrama(resolvedDrama, episodes)) {
            const cleanDbAuthoritativeSlug =
              resolvedDrama.authoritativeSlug &&
              cleanText(resolvedDrama.slug) &&
              isValidSitemapSlug(cleanText(resolvedDrama.slug)) &&
              !hasStrictLegacyProviderIdSuffix(cleanText(resolvedDrama.slug))
                ? cleanText(resolvedDrama.slug).toLowerCase()
                : '';
            const finalSlug =
              cleanDbAuthoritativeSlug ||
              resolveCanonicalDramaSlug({
                title: resolvedDrama.title,
                slug: cleanText(resolvedDrama.slug),
                bookId: resolvedDrama.bookId,
                provider: resolvedDrama.provider,
              });
            resolvedDrama = { ...resolvedDrama, slug: finalSlug };
            const canonicalProvSlug = getProviderRouteSlug(resolvedDrama.provider);
            if (
              routeProvSlug !== canonicalProvSlug ||
              segment.trim().toLowerCase() !== finalSlug
            ) {
              const targetPath = `${routeLangPrefix}/${canonicalProvSlug}/${isWatchRoute ? 'watch' : 'detail'}/${encodeURIComponent(finalSlug)}${epParam > 1 ? `?ep=${epParam}` : ''}`;
              return {
                redirect: {
                  status: 301,
                  location: buildCanonicalRedirectUrl(req, targetPath),
                  cacheControl: 'public, max-age=3600',
                },
              };
            }
            const related = await Promise.race([
              loadRelatedDramaLinks(
                resolvedDrama.tags,
                finalSlug,
                resolvedDrama.provider,
                resolvedDrama.title
              ),
              new Promise<SsrRelatedLink[]>((resolve) =>
                setTimeout(() => resolve([]), 550)
              ),
            ]);
            isWatchSsrResponse = isWatchRoute;
            html = injectDramaSeoIntoHtml(
              html,
              origin,
              resolvedDrama.bookId,
              resolvedDrama,
              episodes,
              ssrLang,
              ssrLangPref,
              epParam,
              ssrQueryLang,
              isWatchRoute,
              related
            );
          } else if (!isNotFoundResponse) {
            if (hasStrictLegacyProviderIdSuffix(segment)) {
              const strippedSlug = stripLegacyIdSuffixFromSlug(
                segment,
                providerHint
              );
              const canonicalProvSlug = getProviderRouteSlug(providerHint);
              if (
                strippedSlug &&
                strippedSlug !== segment.trim().toLowerCase() &&
                isValidSitemapSlug(strippedSlug)
              ) {
                const targetPath = `/${canonicalProvSlug}/${isWatchRoute ? 'watch' : 'detail'}/${encodeURIComponent(strippedSlug)}${epParam > 1 ? `?ep=${epParam}` : ''}`;
                return {
                  redirect: {
                    status: 301,
                    location: buildCanonicalRedirectUrl(req, targetPath),
                    cacheControl: 'public, max-age=3600',
                  },
                };
              }
            }
            ssrHttpStatus = 404;
            isNotFoundResponse = true;
            html = injectNotFoundSeoIntoHtml(
              html,
              origin,
              req.path,
              'drama',
              ssrLang
            );
          }
        }
      } else if (legacyMovieSlugMatch) {
        const mSlug = decodeURIComponent(legacyMovieSlugMatch[1]).toLowerCase();
        const isLookSeriesSlug =
          /^ls-([^-/]+)/i.test(mSlug) ||
          queryProvRaw.toUpperCase() === 'LOOKSERIES';
        const movieDetail = isLookSeriesSlug
          ? await getLookSeriesDetail(getMolaToken, mSlug).catch(() => null)
          : await getLk21Detail(getMolaToken, mSlug, origin).catch(() => null);
        if (isValidSsrMovie(movieDetail)) {
          const cleanM = (cleanText(movieDetail.slug) || mSlug).toLowerCase();
          const targetPath = `/movie/${epParam > 1 ? 'watch' : 'detail'}/${encodeURIComponent(cleanM)}${epParam > 1 ? `?ep=${epParam}` : ''}`;
          return {
            redirect: {
              status: 301,
              location: buildCanonicalRedirectUrl(req, targetPath),
              cacheControl: 'public, max-age=3600',
            },
          };
        } else {
          ssrHttpStatus = 404;
          isNotFoundResponse = true;
          html = injectNotFoundSeoIntoHtml(
            html,
            origin,
            req.path,
            'movie',
            ssrLang
          );
        }
      } else if (legacyProvMatch) {
        const bookId = decodeURIComponent(legacyProvMatch[2]);
        const providerHint = parseSsrProviderName(legacyProvMatch[1].toLowerCase());
        const { drama, episodes } = await fetchDramaForSsr(bookId, providerHint);
        let resolvedSsrDrama: SsrDrama | null = drama;
        if (!isValidSsrDrama(resolvedSsrDrama, episodes)) {
          const dbResolved = await resolveDramaBySlugFromDb(bookId, providerHint);
          if (dbResolved) {
            const cached = dbResolved.drama;
            resolvedSsrDrama = {
              bookId: dbResolved.dramaId,
              title: cleanText(cached.title ?? cached.bookName ?? cached.name),
              slug: dbResolved.slug,
              cover: cleanText(cached.cover ?? cached.coverWap),
              description: cleanSynopsis(
                cleanText(
                  cached.description ??
                    cached.introduction ??
                    cached.intro ??
                    cached.summary
                )
              ),
              chapterCount: Number(cached.chapterCount) || 1,
              tags: Array.isArray(cached.tags)
                ? cached.tags.map((t) => String(t))
                : [],
              playCount: cleanText(cached.playCount) || undefined,
              protagonist: cleanText(cached.protagonist) || undefined,
              isVip: Boolean(cached.isVip),
              provider: parseSsrProviderName(dbResolved.provider),
            };
          }
        }
        if (isValidSsrDrama(resolvedSsrDrama, episodes)) {
          const finalSlug = resolveCanonicalDramaSlug({
            title: resolvedSsrDrama.title,
            slug: cleanText(resolvedSsrDrama.slug),
            bookId: resolvedSsrDrama.bookId,
            provider: resolvedSsrDrama.provider,
          });
          const provSlug = getProviderRouteSlug(resolvedSsrDrama.provider);
          const targetPath = `/${provSlug}/${epParam > 1 ? 'watch' : 'detail'}/${encodeURIComponent(finalSlug)}${epParam > 1 ? `?ep=${epParam}` : ''}`;
          return {
            redirect: {
              status: 301,
              location: buildCanonicalRedirectUrl(req, targetPath),
              cacheControl: 'public, max-age=3600',
            },
          };
        } else {
          ssrHttpStatus = 404;
          isNotFoundResponse = true;
          html = injectNotFoundSeoIntoHtml(
            html,
            origin,
            req.path,
            'drama',
            ssrLang
          );
        }
      } else if (legacySlugOrIdMatch) {
        const segment = decodeURIComponent(legacySlugOrIdMatch[1]);
        const legacyMarkedDeleted = isDramaMarkedDeleted({
          slug: segment,
          dramaId: queryBookId || undefined,
          provider: queryProvHint,
        });
        const legacyMarkedUnavailable =
          legacyMarkedDeleted ||
          isDramaMarkedUnavailable({
            slug: segment,
            dramaId: queryBookId || undefined,
            provider: queryProvHint,
          });
        if (legacyMarkedUnavailable) {
          ssrHttpStatus = legacyMarkedDeleted ? 410 : 404;
          isNotFoundResponse = true;
          html = injectNotFoundSeoIntoHtml(
            html,
            origin,
            req.path,
            'drama',
            ssrLang
          );
        } else {
        const dbResolved = await resolveDramaBySlugFromDb(
          queryBookId || segment,
          queryProvHint
        );

        let resolvedSsrDrama: SsrDrama | null = null;
        let episodes: SsrEpisode[] = [];

        if (dbResolved) {
          const providerHint = parseSsrProviderName(dbResolved.provider);
          const live = await fetchDramaForSsr(dbResolved.dramaId, providerHint);
          episodes = live.episodes;
          if (episodes.length > 0) {
            void updateCatalogEpisodeCountIfHigherInDb(
              dbResolved.dramaId,
              dbResolved.provider,
              episodes.length
            )
              .then((updated) => {
                if (updated && updated.increased) {
                  return notifyCatalogAdditionsToGoogle(
                    [
                      {
                        dramaId: dbResolved.dramaId,
                        provider: dbResolved.provider,
                        slug: updated.slug,
                        chapterCount: updated.chapterCount,
                        reason: 'new_episode',
                      },
                    ],
                    origin
                  );
                }
                return [];
              })
              .catch(() => {});
          }
          const cached = dbResolved.drama;
          resolvedSsrDrama = live.drama
            ? { ...live.drama, slug: dbResolved.slug }
            : {
                bookId: dbResolved.dramaId,
                title: cleanText(cached.title ?? cached.bookName ?? cached.name),
                slug: dbResolved.slug,
                cover: cleanText(cached.cover),
                description: cleanSynopsis(cleanText(cached.description)),
                chapterCount: Number(cached.chapterCount) || 1,
                tags: Array.isArray(cached.tags)
                  ? cached.tags.map((t) => String(t))
                  : [],
                playCount: cleanText(cached.playCount) || undefined,
                protagonist: cleanText(cached.protagonist) || undefined,
                isVip: Boolean(cached.isVip),
                provider: providerHint,
              };
        } else {
          const homeItem =
            (await findDramaBySlugInHomeCache(segment)) ||
            (await findDramaBySlugInApiCache(segment)) ||
            (await searchUpstreamDramaBySlug(
              getMolaToken(),
              segment,
              queryProvHint
            ));
          if (homeItem) {
            const providerHint = parseSsrProviderName(homeItem.provider);
            const live = await fetchDramaForSsr(homeItem.bookId, providerHint);
            episodes = live.episodes;
            resolvedSsrDrama = live.drama
              ? { ...live.drama, slug: homeItem.slug }
              : {
                  bookId: homeItem.bookId,
                  title: homeItem.title,
                  slug: homeItem.slug,
                  cover: homeItem.cover,
                  description: cleanSynopsis(homeItem.description),
                  chapterCount: homeItem.chapterCount,
                  tags: homeItem.tags,
                  playCount: homeItem.playCount,
                  protagonist: homeItem.protagonist,
                  isVip: homeItem.isVip,
                  provider: providerHint,
                };
          } else {
            const lookupId = queryBookId || segment;
            const providerHint = queryProvHint ?? 'DramaBoxV2';
            const live = await fetchDramaForSsr(lookupId, providerHint);
            resolvedSsrDrama = live.drama;
            episodes = live.episodes;
          }
        }

        if (isValidSsrDrama(resolvedSsrDrama, episodes)) {
          const finalSlug = resolveCanonicalDramaSlug({
            title: resolvedSsrDrama.title,
            slug: cleanText(resolvedSsrDrama.slug),
            bookId: resolvedSsrDrama.bookId,
            provider: resolvedSsrDrama.provider,
          });
          const provSlug = getProviderRouteSlug(resolvedSsrDrama.provider);
          const targetPath = `/${provSlug}/${epParam > 1 ? 'watch' : 'detail'}/${encodeURIComponent(finalSlug)}${epParam > 1 ? `?ep=${epParam}` : ''}`;
          return {
            redirect: {
              status: 301,
              location: buildCanonicalRedirectUrl(req, targetPath),
              cacheControl: 'public, max-age=3600',
            },
          };
        } else {
          ssrHttpStatus = 404;
          isNotFoundResponse = true;
          html = injectNotFoundSeoIntoHtml(
            html,
            origin,
            req.path,
            'drama',
            ssrLang
          );
        }
        }
      } else if (queryBookId) {
        if (
          queryProvRaw.toUpperCase() === 'LK21' ||
          queryProvRaw.toUpperCase() === 'LOOKSERIES'
        ) {
          const isLs = queryProvRaw.toUpperCase() === 'LOOKSERIES';
          const mSlug = queryBookId.toLowerCase();
          const [movieDetail, movieEps] = isLs
            ? await Promise.all([
                getLookSeriesDetail(getMolaToken, queryBookId).catch(() => null),
                getLookSeriesEpisodes(getMolaToken, queryBookId).catch(() => null),
              ])
            : await Promise.all([
                getLk21Detail(getMolaToken, mSlug, origin).catch(() => null),
                getLk21Episodes(getMolaToken, mSlug).catch(() => null),
              ]);
          if (isValidSsrMovie(movieDetail)) {
            const canonicalSlug = (cleanText(movieDetail.slug) || mSlug)
              .trim()
              .toLowerCase();
            const related = await loadRelatedMovieLinks(
              canonicalSlug,
              movieDetail.recommendations
            );
            html = injectMovieSeoIntoHtml(
              html,
              origin,
              movieDetail,
              movieEps?.episodes ?? [],
              ssrLang,
              ssrLangPref,
              epParam,
              ssrQueryLang,
              false,
              related
            );
          } else {
            ssrHttpStatus = 404;
            isNotFoundResponse = true;
            html = injectNotFoundSeoIntoHtml(
              html,
              origin,
              req.path,
              'movie',
              ssrLang
            );
          }
        } else {
          const queryMarkedDeleted = isDramaMarkedDeleted({
            dramaId: queryBookId,
            provider: queryProvHint,
          });
          const queryMarkedUnavailable =
            queryMarkedDeleted ||
            isDramaMarkedUnavailable({
              dramaId: queryBookId,
              provider: queryProvHint,
            });
          if (queryMarkedUnavailable) {
            ssrHttpStatus = queryMarkedDeleted ? 410 : 404;
            isNotFoundResponse = true;
            html = injectNotFoundSeoIntoHtml(
              html,
              origin,
              req.path,
              'drama',
              ssrLang
            );
          } else {
          const dbResolved = await resolveDramaBySlugFromDb(
            queryBookId,
            queryProvHint
          );
          if (dbResolved) {
            const providerHint = parseSsrProviderName(dbResolved.provider);
            const { drama: liveDrama, episodes } = await fetchDramaForSsr(
              dbResolved.dramaId,
              providerHint
            );
            const cached = dbResolved.drama;
            const ssrDrama: SsrDrama = liveDrama
              ? { ...liveDrama, slug: dbResolved.slug }
              : {
                  bookId: dbResolved.dramaId,
                  title: cleanText(cached.title ?? cached.bookName ?? cached.name),
                  slug: dbResolved.slug,
                  cover: cleanText(cached.cover ?? cached.coverWap),
                  description: cleanSynopsis(
                    cleanText(
                      cached.description ??
                        cached.introduction ??
                        cached.intro ??
                        cached.summary
                    )
                  ),
                  chapterCount: Number(cached.chapterCount) || 1,
                  tags: Array.isArray(cached.tags)
                    ? cached.tags.map((t) => String(t))
                    : [],
                  playCount: cleanText(cached.playCount) || undefined,
                  protagonist: cleanText(cached.protagonist) || undefined,
                  isVip: Boolean(cached.isVip),
                  provider: providerHint,
                  updatedAt:
                    typeof cached.updatedAt === 'number' ||
                    typeof cached.updatedAt === 'string'
                      ? cached.updatedAt
                      : undefined,
                };
            if (isValidSsrDrama(ssrDrama, episodes)) {
              const related = await loadRelatedDramaLinks(
                ssrDrama.tags,
                dbResolved.slug,
                ssrDrama.provider
              );
              html = injectDramaSeoIntoHtml(
                html,
                origin,
                dbResolved.dramaId,
                ssrDrama,
                episodes,
                ssrLang,
                ssrLangPref,
                epParam,
                ssrQueryLang,
                false,
                related
              );
            } else {
              ssrHttpStatus = 404;
              isNotFoundResponse = true;
              html = injectNotFoundSeoIntoHtml(
                html,
                origin,
                req.path,
                'drama',
                ssrLang
              );
            }
          } else {
            const homeItem =
              (await findDramaBySlugInHomeCache(queryBookId)) ||
              (await findDramaBySlugInApiCache(queryBookId));
            const providerHint = homeItem
              ? parseSsrProviderName(homeItem.provider)
              : queryProvHint ?? 'DramaBoxV2';
            const targetId = homeItem?.bookId || queryBookId;
            const { drama: liveDrama, episodes } = await fetchDramaForSsr(
              targetId,
              providerHint
            );
            const candidateDrama: SsrDrama | null = liveDrama
              ? {
                  ...liveDrama,
                  slug: homeItem?.slug || liveDrama.slug,
                  updatedAt: liveDrama.updatedAt ?? homeItem?.updatedAt,
                }
              : homeItem
              ? {
                  bookId: homeItem.bookId,
                  title: homeItem.title,
                  slug: homeItem.slug,
                  cover: homeItem.cover,
                  description: cleanSynopsis(homeItem.description),
                  chapterCount: homeItem.chapterCount,
                  tags: homeItem.tags,
                  playCount: homeItem.playCount,
                  protagonist: homeItem.protagonist,
                  isVip: homeItem.isVip,
                  provider: providerHint,
                  updatedAt: homeItem.updatedAt,
                }
              : null;
            if (isValidSsrDrama(candidateDrama, episodes)) {
              const finalSlug = resolveCanonicalDramaSlug({
                title: candidateDrama.title,
                slug: cleanText(candidateDrama.slug),
                bookId: candidateDrama.bookId,
                provider: candidateDrama.provider,
              });
              const related = await loadRelatedDramaLinks(
                candidateDrama.tags,
                finalSlug,
                candidateDrama.provider
              );
              html = injectDramaSeoIntoHtml(
                html,
                origin,
                targetId,
                candidateDrama,
                episodes,
                ssrLang,
                ssrLangPref,
                epParam,
                ssrQueryLang,
                false,
                related
              );
            } else {
              ssrHttpStatus = 404;
              isNotFoundResponse = true;
              html = injectNotFoundSeoIntoHtml(
                html,
                origin,
                req.path,
                'drama',
                ssrLang
              );
            }
          }
          }
        }
      } else if (tagMatch || genreMatch) {
        const matchedKind = genreMatch?.[1].toLowerCase();
        const baseKind: 'genre' | 'tag' | 'category' | 'sub-menu' = tagMatch
          ? 'tag'
          : matchedKind === 'sub-menu'
            ? 'sub-menu'
            : matchedKind === 'category'
              ? 'category'
              : 'genre';
        const slugSeg = tagMatch ? tagMatch[1] : genreMatch![2];
        const modSeg = genreMatch?.[3];
        const normalizedTopicSeg = decodeURIComponent(slugSeg || '')
          .toLowerCase()
          .trim()
          .replace(/[^a-z0-9-]+/g, '-')
          .replace(/^-+|-+$/g, '');
        if (
          !normalizedTopicSeg ||
          normalizedTopicSeg === 'null' ||
          normalizedTopicSeg === 'undefined' ||
          normalizedTopicSeg === 'unknown' ||
          normalizedTopicSeg === 'none'
        ) {
          ssrHttpStatus = 404;
          isNotFoundResponse = true;
          html = injectNotFoundSeoIntoHtml(
            html,
            origin,
            req.path,
            'drama',
            ssrLang
          );
        } else {
          const landing = resolveProgrammaticLanding(slugSeg, baseKind, modSeg, ssrLang);
          const pageParam = parseSsrPageParam(req.query.page);
          const offset = (pageParam - 1) * SSR_CATALOG_PAGE_SIZE;
          const filtered = await resolveLandingCatalogForRequest(landing, {
            status: landing.filter.status || 'all',
            sort: landing.filter.sort || 'popular',
            limit: SSR_CATALOG_PAGE_SIZE,
            offset,
            page: pageParam,
            lang: ssrLang,
            isDefaultTagOrder: baseKind === 'tag',
          });
          html = injectProgrammaticSeoIntoHtml(
            html,
            origin,
            routeLang
              ? { ...landing, canonicalPath: `${routeLangPrefix}${landing.canonicalPath}` }
              : landing,
            filtered.items,
            ssrLang,
            pageParam,
            filtered.total || filtered.items.length
          );
        }
      } else if (providerHubMatch) {
        const rawProvSlug = decodeURIComponent(providerHubMatch[1]).trim().toLowerCase();
        if (
          rawProvSlug === 'movie' ||
          rawProvSlug === 'movies' ||
          rawProvSlug === 'lk21' ||
          rawProvSlug === 'lookseries'
        ) {
          return {
            redirect: {
              status: 301,
              location: buildCanonicalRedirectUrl(req, '/movies'),
              cacheControl: 'public, max-age=3600',
            },
          };
        }
        const matchedProv = parseProviderFromRouteSlug(rawProvSlug);
        if (
          matchedProv &&
          matchedProv !== 'LK21' &&
          matchedProv !== 'LookSeries'
        ) {
          const canonicalSlug = getProviderRouteSlug(matchedProv);
          const pageParam = parseSsrPageParam(req.query.page);
          if (rawProvSlug !== canonicalSlug) {
            return {
              redirect: {
                status: 301,
                location: buildCanonicalRedirectUrl(
                  req,
                  `/provider/${canonicalSlug}${pageParam > 1 ? `?page=${pageParam}` : ''}`
                ),
                cacheControl: 'public, max-age=3600',
              },
            };
          }
          const offset = (pageParam - 1) * SSR_CATALOG_PAGE_SIZE;
          let filtered = await filterCatalogFromDb({
            provider: matchedProv,
            limit: SSR_CATALOG_PAGE_SIZE,
            offset,
          }).catch(() => ({ items: [] as Array<Record<string, unknown>>, total: 0 }));
          if (filtered.items.length === 0 && pageParam === 1) {
            const sitemapCacheRes = await getCachedDramasForSitemap(1000).catch(() => ({
              dramas: [],
            }));
            const provDramas = sitemapCacheRes.dramas.filter(
              (d) =>
                String(d.provider || '').trim().toLowerCase() ===
                matchedProv.toLowerCase()
            );
            if (provDramas.length > 0) {
              filtered = {
                items: provDramas.slice(0, SSR_CATALOG_PAGE_SIZE) as unknown as Array<
                  Record<string, unknown>
                >,
                total: provDramas.length,
              };
            }
          }
          if (filtered.items.length === 0 && pageParam === 1) {
            filtered = await filterCatalogFromDb({
              limit: SSR_CATALOG_PAGE_SIZE,
              offset: 0,
            }).catch(() => ({ items: [] as Array<Record<string, unknown>>, total: 0 }));
          }
          html = injectProviderSeoIntoHtml(
            html,
            origin,
            matchedProv,
            `${routeLangPrefix}/provider/${canonicalSlug}`,
            ssrLang,
            filtered.items,
            pageParam,
            filtered.total || filtered.items.length
          );
          const initialProviderItems = filtered.items
            .filter((item) => {
              const p = cleanText(item.provider);
              return !p || p.toLowerCase() === matchedProv.toLowerCase();
            })
            .slice(0, 40)
            .map((item) => {
              const title = cleanText(item.title, 'Short Drama');
              const bookId = cleanText(item.bookId ?? item.drama_id ?? item.id);
              const itemProv = cleanText(item.provider, matchedProv);
              const slug = resolveCanonicalDramaSlug({
                title,
                slug: cleanText(item.slug),
                bookId,
                provider: itemProv,
              });
              const tags = Array.isArray(item.tags)
                ? item.tags.map((t) => cleanText(t)).filter(Boolean)
                : Array.isArray(item.genres)
                ? item.genres.map((t) => cleanText(t)).filter(Boolean)
                : [];
              return {
                bookId: bookId || slug,
                title,
                slug,
                cover: cleanText(item.cover),
                description: cleanText(item.description ?? item.introduction),
                chapterCount: Number(item.chapterCount ?? item.chapter_count) || 0,
                tags,
                playCount: cleanText(item.playCount),
                isVip: Boolean(item.isVip),
                provider: itemProv,
                mediaType: 'drama' as const,
              };
            })
            .filter((d) => Boolean(d.bookId && d.title));
          if (initialProviderItems.length > 0) {
            const providerBootstrapScript = `<script>window.__INITIAL_PROVIDER__=${JSON.stringify({
              provider: matchedProv,
              items: initialProviderItems,
            }).replace(/<\/script>/gi, '<\\/script>')};</script>`;
            html = html.replace('</head>', `${providerBootstrapScript}\n  </head>`);
          }
        } else {
          ssrHttpStatus = 404;
          isNotFoundResponse = true;
          html = injectNotFoundSeoIntoHtml(
            html,
            origin,
            cleanPath,
            'provider',
            ssrLang
          );
        }
      } else if (sectionPage) {
        if (sectionPage === 'dashboard') {
          isPrivateResponse = true;
        }
        let initialHomeSsr: Awaited<ReturnType<typeof peekCachedHomeDataForSsr>> = null;
        let initialTrendingSsr: Array<Record<string, unknown>> = [];
        let sectionItems: SsrSectionCatalogItem[] = [];
        const pageParam = parseSsrPageParam(req.query.page);
        const offset = (pageParam - 1) * SSR_CATALOG_PAGE_SIZE;
        let sectionTotal = 0;

        if (!isPrivateResponse) {
          const toSectionDramaItem = (raw: {
            title?: unknown;
            bookName?: unknown;
            name?: unknown;
            slug?: unknown;
            bookId?: unknown;
            id?: unknown;
            provider?: unknown;
            cover?: unknown;
            description?: unknown;
            chapterCount?: unknown;
            episodes?: unknown;
            tags?: unknown;
            genres?: unknown;
            status?: unknown;
          }): SsrSectionCatalogItem | null => {
            const title = cleanText(raw.title ?? raw.bookName ?? raw.name);
            if (!title) return null;
            const prov = cleanText(raw.provider, 'DramaBoxV2');
            const slug = resolveCanonicalDramaSlug({
              title,
              slug: cleanText(raw.slug),
              bookId: cleanText(raw.bookId ?? raw.id),
              provider: prov,
            });
            if (!isValidSitemapSlug(slug)) return null;
            const provSlug = getProviderRouteSlug(prov);
            const sanitizedDesc = cleanSynopsis(cleanText(raw.description));
            const rawTags = Array.isArray(raw.tags)
              ? raw.tags
              : Array.isArray(raw.genres)
                ? raw.genres
                : [];
            const cleanGenres = rawTags
              .map((tg) => cleanSynopsis(String(tg || '')))
              .filter(Boolean)
              .slice(0, 3);
            const rawStatus = cleanText(raw.status);
            return {
              title,
              url: `${DEFAULT_SITE_ORIGIN}/${provSlug}/detail/${encodeURIComponent(slug)}`,
              cover: cleanText(raw.cover) || undefined,
              description: sanitizedDesc || undefined,
              providerLabel: formatProviderDisplayName(prov),
              episodeCount: Math.max(
                1,
                Number(raw.chapterCount) || Number(raw.episodes) || 1
              ),
              genres: cleanGenres.length > 0 ? cleanGenres : undefined,
              status: rawStatus || undefined,
            };
          };

          if (sectionPage === 'providers') {
            sectionItems = Object.entries(PROVIDER_SLUG_MAP)
              .filter(([name]) => name !== 'LK21' && name !== 'LookSeries')
              .map(([name, slug]) => {
                const display = formatProviderDisplayName(name);
                return {
                  title: display,
                  url: `${DEFAULT_SITE_ORIGIN}/provider/${slug}`,
                  description:
                    ssrLang === 'id'
                      ? `Nonton drama pendek ${display} sub Indo HD gratis tanpa iklan di LayarDrama.`
                      : `Watch ${display} short dramas free in HD with subtitles on LayarDrama.`,
                };
              });
            sectionTotal = sectionItems.length;
            initialHomeSsr = await Promise.race([
              peekCachedHomeDataForSsr(ssrLang, 'All').catch(() => null),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 350)),
            ]);
          } else if (sectionPage === 'movies') {
            const [peekHome, dbMoviesPage] = await Promise.race([
              Promise.all([
                peekCachedHomeDataForSsr(ssrLang, 'All').catch(() => null),
                listMoviesPaginatedFromDb(SSR_CATALOG_PAGE_SIZE, offset).catch(() => ({
                  items: [],
                  total: 0,
                })),
              ]),
              new Promise<[null, { items: []; total: number }]>((resolve) =>
                setTimeout(() => resolve([null, { items: [], total: 0 }]), 500)
              ),
            ]);
            initialHomeSsr = peekHome;
            sectionTotal = dbMoviesPage.total;
            const seenMovieUrls = new Set<string>();
            const seenMovieTitles = new Set<string>();
            for (const m of dbMoviesPage.items) {
              if (sectionItems.length >= SSR_CATALOG_PAGE_SIZE) break;
              const mTitle = cleanText(m.title);
              if (
                !mTitle ||
                !isValidSitemapSlug(m.slug) ||
                isMovieMarkedUnavailable(m.slug)
              ) {
                continue;
              }
              const mUrl = `${DEFAULT_SITE_ORIGIN}/movie/detail/${encodeURIComponent(m.slug)}`;
              const normTitle = mTitle.toLowerCase().replace(/\s+/g, ' ');
              if (seenMovieUrls.has(mUrl) || seenMovieTitles.has(normTitle)) continue;
              seenMovieUrls.add(mUrl);
              seenMovieTitles.add(normTitle);
              sectionItems.push({
                title: mTitle,
                url: mUrl,
                cover: cleanText(m.cover) || undefined,
                description:
                  cleanSeoDescription(cleanText(m.description)) || undefined,
                providerLabel: /^ls-/i.test(m.slug) ? 'LookSeries' : 'LK21',
              });
            }
          } else {
            const [peekHome, trendingRes, catalogFallback] = await Promise.race([
              Promise.all([
                peekCachedHomeDataForSsr(ssrLang, 'All').catch(() => null),
                sectionPage === 'trending'
                  ? getMostWatchedVideosFromDb(
                      SSR_CATALOG_PAGE_SIZE,
                      offset,
                      'All'
                    ).catch(() => ({
                      items: [],
                      total: 0,
                    }))
                  : Promise.resolve({ items: [], total: 0 }),
                filterCatalogFromDb({
                  sort: sectionPage === 'latest' ? 'newest' : 'popular',
                  limit: SSR_CATALOG_PAGE_SIZE,
                  offset,
                }).catch(() => ({ items: [] as Array<Record<string, unknown>>, total: 0 })),
              ]),
              new Promise<
                [
                  null,
                  { items: Array<never>; total: number },
                  { items: Array<Record<string, unknown>>; total: number },
                ]
              >((resolve) =>
                setTimeout(
                  () =>
                    resolve([
                      null,
                      { items: [], total: 0 },
                      { items: [], total: 0 },
                    ]),
                  650
                )
              ),
            ]);
            initialHomeSsr = pageParam === 1 ? peekHome : null;

            if (sectionPage === 'trending' && trendingRes.items.length > 0) {
              initialTrendingSsr = trendingRes.items
                .map((row, idx) => {
                  const raw = row.item || {};
                  const title = cleanText(raw.title);
                  const cover = cleanText(raw.cover);
                  if (!title && !cover) return null;
                  const chapterCount = Math.max(
                    1,
                    Number(raw.chapterCount) || Number(raw.episodes) || 1
                  );
                  return {
                    ...raw,
                    id: row.dramaId,
                    bookId: row.dramaId,
                    title: title || row.dramaId,
                    slug: resolveCanonicalDramaSlug({
                      title: title || row.dramaId,
                      slug: cleanText(raw.slug),
                      bookId: row.dramaId,
                      provider: row.provider,
                    }),
                    cover,
                    description: cleanSeoDescription(cleanText(raw.description)),
                    chapterCount,
                    tags: Array.isArray(raw.tags) ? raw.tags : [],
                    isVip: Boolean(raw.isVip),
                    provider: row.provider,
                    mediaType: row.mediaType,
                    rank: offset + idx + 1,
                    dailyViews: row.dailyViews,
                    totalViews: row.totalViews,
                    trendBadge: row.dailyViews > 0 && idx < 4 ? 'HOT' : 'TRENDING',
                  };
                })
                .filter((x): x is NonNullable<typeof x> => x !== null);
            }

            const dedupUrls = new Set<string>();
            const dedupIds = new Set<string>();
            const dedupTitles = new Set<string>();
            const pushCandidate = (
              raw: Record<string, unknown>,
              target: SsrSectionCatalogItem[] = sectionItems,
              maxCount = SSR_CATALOG_PAGE_SIZE
            ) => {
              if (target.length >= maxCount) return;
              const converted = toSectionDramaItem(raw);
              if (!converted) return;
              const rawId = cleanText(raw.bookId ?? raw.drama_id ?? raw.id);
              const rawProv = cleanText(raw.provider, 'DramaBoxV2');
              const idKey = rawId ? `${rawProv}:${rawId}`.toLowerCase() : '';
              const normTitle = converted.title.toLowerCase().replace(/\s+/g, ' ');
              if (
                dedupUrls.has(converted.url) ||
                (idKey && dedupIds.has(idKey)) ||
                (normTitle && dedupTitles.has(normTitle))
              ) {
                return;
              }
              dedupUrls.add(converted.url);
              if (idKey) dedupIds.add(idKey);
              if (normTitle) dedupTitles.add(normTitle);
              target.push(converted);
            };

            if (sectionPage === 'trending') {
              for (const t of initialTrendingSsr) pushCandidate(t);
              if (pageParam === 1) {
                for (const t of peekHome?.trendingTop ?? []) {
                  pushCandidate(t as unknown as Record<string, unknown>);
                }
              }
            } else if (sectionPage === 'latest' && pageParam === 1) {
              for (const t of peekHome?.hotReleases ?? []) {
                pushCandidate(t as unknown as Record<string, unknown>);
              }
            } else if (sectionPage === 'vip' && pageParam === 1) {
              for (const t of [
                ...(peekHome?.catalogGrid ?? []),
                ...(peekHome?.trendingTop ?? []),
              ]) {
                if ((t as unknown as { isVip?: boolean }).isVip) {
                  pushCandidate(t as unknown as Record<string, unknown>);
                }
              }
            }
            for (const c of catalogFallback.items) pushCandidate(c);
            if (pageParam === 1) {
              for (const t of [
                ...(peekHome?.catalogGrid ?? []),
                ...(peekHome?.trendingTop ?? []),
                ...(peekHome?.hotReleases ?? []),
                ...(peekHome?.heroSpotlights ?? []),
              ]) {
                pushCandidate(t as unknown as Record<string, unknown>);
              }
            }

            let fallbackPoolTotal = 0;
            if (
              sectionItems.length < SSR_CATALOG_PAGE_SIZE &&
              (pageParam === 1 || catalogFallback.items.length === 0 || sectionItems.length === 0)
            ) {
              const sitemapDramas = await getCachedDramasForSitemap(500).catch(() => ({
                dramas: [],
              }));
              if (pageParam === 1) {
                for (const d of sitemapDramas.dramas) {
                  pushCandidate(d as unknown as Record<string, unknown>);
                }
                fallbackPoolTotal = sitemapDramas.dramas.length;
              } else {
                const fullFallbackPool: SsrSectionCatalogItem[] = [];
                const poolSources: Array<Record<string, unknown>> = [
                  ...(sectionPage === 'latest'
                    ? peekHome?.hotReleases ?? []
                    : peekHome?.trendingTop ?? []),
                  ...(peekHome?.catalogGrid ?? []),
                  ...(peekHome?.trendingTop ?? []),
                  ...(peekHome?.hotReleases ?? []),
                  ...(peekHome?.heroSpotlights ?? []),
                  ...sitemapDramas.dramas,
                ] as unknown as Array<Record<string, unknown>>;
                for (const d of poolSources) {
                  pushCandidate(d, fullFallbackPool, 1000);
                }
                fallbackPoolTotal = fullFallbackPool.length;
                const slicedPage = fullFallbackPool.slice(
                  offset,
                  offset + SSR_CATALOG_PAGE_SIZE
                );
                if (slicedPage.length > 0) {
                  for (const item of slicedPage) {
                    if (sectionItems.length >= SSR_CATALOG_PAGE_SIZE) break;
                    sectionItems.push(item);
                  }
                } else if (sectionItems.length === 0 && fullFallbackPool.length > 0) {
                  // Clamp out-of-range page requests (e.g. ?page=999) to valid trailing items instead of empty SSR list
                  const clampedStart = Math.max(0, fullFallbackPool.length - SSR_CATALOG_PAGE_SIZE);
                  for (const item of fullFallbackPool.slice(clampedStart, clampedStart + SSR_CATALOG_PAGE_SIZE)) {
                    if (sectionItems.length >= SSR_CATALOG_PAGE_SIZE) break;
                    sectionItems.push(item);
                  }
                }
              }
            }
            sectionTotal = Math.max(
              catalogFallback.total,
              trendingRes.total,
              fallbackPoolTotal,
              sectionItems.length
            );
          }
        }

        const sectionPagination: SsrPaginationMeta | undefined =
          !isPrivateResponse &&
          sectionPage !== 'providers'
            ? {
                page: pageParam,
                total: Math.max(sectionTotal, sectionItems.length),
                pageSize: SSR_CATALOG_PAGE_SIZE,
                basePath: publicCleanPath,
              }
            : undefined;

        html = injectPageMetadataIntoHtml(
          html,
          origin,
          sectionPage,
          publicCleanPath,
          ssrLang,
          undefined,
          sectionItems,
          sectionPagination
        );

        if (!isPrivateResponse && (!initialHomeSsr || initialHomeSsr.stale)) {
          const token = getMolaToken();
          if (token) {
            triggerAsyncHomeRevalidate(token, ssrLang, 'All');
          }
        }
        if (initialHomeSsr) {
          const homeBootstrapScript = `<script>window.__INITIAL_HOME__=${JSON.stringify(
            initialHomeSsr
          ).replace(/<\/script>/gi, '<\\/script>')};</script>`;
          html = html.replace('</head>', `${homeBootstrapScript}\n  </head>`);
        }
        if (sectionPage === 'trending' && initialTrendingSsr.length > 0) {
          const trendingBootstrapScript = `<script>window.__INITIAL_TRENDING__=${JSON.stringify(
            initialTrendingSsr
          ).replace(/<\/script>/gi, '<\\/script>')};</script>`;
          html = html.replace('</head>', `${trendingBootstrapScript}\n  </head>`);
        }
      } else if (
        lowerCleanPath === '/tg' ||
        lowerCleanPath.startsWith('/tg/') ||
        lowerCleanPath === '/telegram'
      ) {
        isPrivateResponse = true;
        const tgMetaTitle =
          ssrLang === 'id'
            ? 'LayarDrama Mini App Telegram — Putar Spin & Token GRAM'
            : 'LayarDrama Telegram Mini App — Putar Spin & GRAM Tokens';
        const tgMetaDesc =
          ssrLang === 'id'
            ? 'Putar spin mode Grid & Roda di Telegram Mini App LayarDrama, undang teman nonton minimal 15 menit (+1 Spin), verifikasi Channel Telegram, dan tarik Token GRAM (Min. 5 GRAM).'
            : 'Play Putar Grid & Wheel spin in LayarDrama Telegram Mini App, invite friends to watch at least 15 min (+1 Spin), verify Telegram Channel, and withdraw GRAM tokens (Min. 5 GRAM).';
        const tgUrl = `${DEFAULT_SITE_ORIGIN}/tg`;
        const tgOgImg = `${DEFAULT_SITE_ORIGIN}${DEFAULT_OG_IMAGE_PATH}`;
        html = applyHtmlLangTag(stripStaticSeoHeadTags(html), ssrLang).replace(
          '</head>',
          `
    <title>${escapeHtmlAttr(tgMetaTitle)}</title>
    <meta name="description" content="${escapeHtmlAttr(tgMetaDesc)}" />
    <meta name="robots" content="noindex, nofollow" />
    <link rel="canonical" href="${escapeHtmlAttr(tgUrl)}" />
    <meta property="og:site_name" content="LayarDrama" />
    <meta property="og:locale" content="${escapeHtmlAttr(getOgLocaleTag(ssrLang))}" />
    <meta property="og:type" content="website" />
    <meta property="og:title" content="${escapeHtmlAttr(tgMetaTitle)}" />
    <meta property="og:description" content="${escapeHtmlAttr(tgMetaDesc)}" />
    <meta property="og:url" content="${escapeHtmlAttr(tgUrl)}" />
    <meta property="og:image" content="${escapeHtmlAttr(tgOgImg)}" />
    <meta property="og:image:secure_url" content="${escapeHtmlAttr(tgOgImg)}" />
    <meta property="og:image:type" content="image/jpeg" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="${escapeHtmlAttr(tgMetaTitle)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtmlAttr(tgMetaTitle)}" />
    <meta name="twitter:description" content="${escapeHtmlAttr(tgMetaDesc)}" />
    <meta name="twitter:image" content="${escapeHtmlAttr(tgOgImg)}" />
    <meta name="twitter:url" content="${escapeHtmlAttr(tgUrl)}" />
  </head>`
        );
      } else if (cleanPath === '/' || cleanPath === '') {
        let homeFeatured: HomeSsrFeaturedData | undefined;
        let initialHomeSsr: Awaited<ReturnType<typeof peekCachedHomeDataForSsr>> = null;
        try {
          const [cachedDramasRes, catalogFallback, cachedMoviesRes, peekHome] = await Promise.race([
            Promise.all([
              getCachedDramasForSitemap(500).catch(() => ({ dramas: [], tags: [] })),
              filterCatalogFromDb({
                sort: 'popular',
                limit: SSR_CATALOG_PAGE_SIZE,
                offset: 0,
              }).catch(() => ({
                items: [] as Array<Record<string, unknown>>,
                total: 0,
              })),
              listMoviesForSitemapFromDb(12).catch(() => []),
              peekCachedHomeDataForSsr(ssrLang, 'All').catch(() => null),
            ]),
            new Promise<
              [
                { dramas: Array<{ title: string; slug: string; provider: string }>; tags: string[] },
                { items: Array<Record<string, unknown>>; total: number },
                Array<{ title: string; slug: string }>,
                null,
              ]
            >((resolve) =>
              setTimeout(
                () => resolve([{ dramas: [], tags: [] }, { items: [], total: 0 }, [], null]),
                650
              )
            ),
          ]);
          initialHomeSsr = peekHome;

          const byProvider = new Map<string, SsrRelatedLink[]>();
          const seenDramaUrl = new Set<string>();
          const pushHomeCandidate = (raw: Record<string, unknown>) => {
            const title = cleanText(raw.title ?? raw.bookName);
            const provider = cleanText(raw.provider, 'DramaBoxV2');
            const bookId = cleanText(raw.bookId ?? raw.drama_id ?? raw.id);
            const slug = resolveCanonicalDramaSlug({
              title,
              slug: cleanText(raw.slug),
              bookId,
              provider,
            });
            if (!title || !isValidSitemapSlug(slug)) return;
            const provSlug = getProviderRouteSlug(provider);
            const key = `${provSlug}/${slug.toLowerCase()}`;
            if (seenDramaUrl.has(key)) return;
            seenDramaUrl.add(key);
            const list = byProvider.get(provSlug) || [];
            const rawTags = Array.isArray(raw.tags)
              ? raw.tags
              : Array.isArray(raw.genres)
                ? raw.genres
                : [];
            list.push({
              title,
              slug,
              provider,
              bookId: bookId || undefined,
              cover: cleanText(raw.cover ?? raw.poster ?? raw.coverHz) || undefined,
              description: cleanText(raw.description ?? raw.synopsis) || undefined,
              chapterCount:
                Number(raw.chapterCount ?? raw.chapter_count ?? raw.episodes) || undefined,
              tags: rawTags.map((t) => cleanText(t)).filter(Boolean).slice(0, 4),
              isVip: Boolean(raw.isVip ?? raw.is_vip),
            });
            byProvider.set(provSlug, list);
          };

          for (const d of cachedDramasRes.dramas) {
            pushHomeCandidate(d as unknown as Record<string, unknown>);
          }
          for (const c of catalogFallback.items) {
            pushHomeCandidate(c);
          }
          for (const h of [
            ...(peekHome?.trendingTop ?? []),
            ...(peekHome?.hotReleases ?? []),
            ...(peekHome?.catalogGrid ?? []),
            ...(peekHome?.heroSpotlights ?? []),
          ]) {
            pushHomeCandidate(h as unknown as Record<string, unknown>);
          }

          if (
            !initialHomeSsr ||
            ((initialHomeSsr.heroSpotlights?.length ?? 0) === 0 &&
              (initialHomeSsr.trendingTop?.length ?? 0) === 0 &&
              (initialHomeSsr.catalogGrid?.length ?? 0) === 0)
          ) {
            const fallbackPayload = buildFallbackInitialHomePayload(ssrLang, [
              ...catalogFallback.items,
              ...(cachedDramasRes.dramas as unknown as Array<Record<string, unknown>>),
            ]);
            if (fallbackPayload) {
              initialHomeSsr = fallbackPayload;
            }
          }

          // Round-robin across providers so major providers (melolov2, dramaboxv2, animex, etc.) are represented
          const queues = Array.from(byProvider.values());
          const allSpotlightCandidates = queues.flat();
          const dramaLinks: SsrRelatedLink[] = [];
          const rrQueues = queues.map((q) => [...q]);
          while (dramaLinks.length < SSR_CATALOG_PAGE_SIZE) {
            let addedInRound = false;
            for (const q of rrQueues) {
              const next = q.shift();
              if (next) {
                dramaLinks.push(next);
                addedInRound = true;
                if (dramaLinks.length >= SSR_CATALOG_PAGE_SIZE) break;
              }
            }
            if (!addedInRound) break;
          }

          const movieLinks: SsrRelatedLink[] = cachedMoviesRes
            .filter(
              (m) =>
                cleanText(m.title) &&
                isValidSitemapSlug(m.slug) &&
                !isMovieMarkedUnavailable(m.slug)
            )
            .slice(0, 12)
            .map((m) => ({
              title: cleanText(m.title),
              slug: m.slug,
              provider: /^ls-/i.test(m.slug) ? 'LookSeries' : 'LK21',
            }));
          if (dramaLinks.length > 0 || movieLinks.length > 0 || allSpotlightCandidates.length > 0) {
            homeFeatured = {
              dramas: dramaLinks,
              movies: movieLinks,
              spotlightCandidates: allSpotlightCandidates,
            };
          }
        } catch {
          // Proceed cleanly without featured SSR links on timeout
        }

        html = injectPageMetadataIntoHtml(
          html,
          origin,
          'home',
          routeLangPrefix || '/',
          ssrLang,
          homeFeatured,
          undefined,
          undefined,
          initialHomeSsr
        );
        if (!initialHomeSsr || initialHomeSsr.stale) {
          const token = getMolaToken();
          if (token) {
            triggerAsyncHomeRevalidate(token, ssrLang, 'All');
          }
        }
        if (initialHomeSsr) {
          const homeJson = serializeInlineScriptJson(initialHomeSsr);
          const homeBootstrapScript = `<script>window.__INITIAL_HOME__=${homeJson};window.__INITIAL_DATA__={home:window.__INITIAL_HOME__};</script>`;
          html = html.replace('</head>', `${homeBootstrapScript}\n  </head>`);
        }
        html = injectHomePreloadsIntoHtml(html);
      } else if (
        lowerCleanPath === '/search' ||
        lowerCleanPath === '/login' ||
        lowerCleanPath === '/auth'
      ) {
        isPrivateResponse = true;
        html = buildPrivateRouteSsrHtml({
          html,
          routeKind: lowerCleanPath.slice(1) as 'search' | 'login' | 'auth',
          lang: ssrLang,
          siteOrigin: DEFAULT_SITE_ORIGIN,
          canonicalPath: lowerCleanPath,
        });
      } else {
        ssrHttpStatus = 404;
        isNotFoundResponse = true;
        html = injectNotFoundSeoIntoHtml(
          html,
          origin,
          req.path,
          'drama',
          ssrLang
        );
      }

      if (isNotFoundResponse) {
        try {
          const [peekHome, sitemapRes] = await Promise.race([
            Promise.all([
              peekCachedHomeDataForSsr(ssrLang, 'All').catch(() => null),
              getCachedDramasForSitemap(32).catch(() => ({ dramas: [] })),
            ]),
            new Promise<[null, { dramas: never[] }]>((resolve) =>
              setTimeout(() => resolve([null, { dramas: [] }]), 250)
            ),
          ]);
          const popularPool: Popular404Link[] = [];
          const seenPop = new Set<string>();
          for (const raw of [
            ...(peekHome?.trendingTop ?? []),
            ...(peekHome?.heroSpotlights ?? []),
            ...(sitemapRes.dramas ?? []),
          ] as unknown as Array<{
            title?: unknown;
            bookName?: unknown;
            provider?: unknown;
            slug?: unknown;
            bookId?: unknown;
            id?: unknown;
          }>) {
            if (popularPool.length >= 8) break;
            const title = cleanText(raw.title ?? raw.bookName);
            const provider = cleanText(raw.provider, 'DramaBoxV2');
            const slug = resolveCanonicalDramaSlug({
              title,
              slug: cleanText(raw.slug),
              bookId: cleanText(raw.bookId ?? raw.id),
              provider,
            });
            if (!title || !isValidSitemapSlug(slug)) continue;
            const provSlug = getProviderRouteSlug(provider);
            const href = `${DEFAULT_SITE_ORIGIN}/${provSlug}/detail/${encodeURIComponent(slug)}`;
            if (seenPop.has(href)) continue;
            seenPop.add(href);
            popularPool.push({ title, href });
          }
          if (popularPool.length > 0) {
            const listItemsHtml = `<ul>${popularPool
              .map(
                (p) =>
                  `<li><a href="${escapeHtmlAttr(p.href)}">${escapeHtmlAttr(p.title)}</a></li>`
              )
              .join('')}</ul>`;
            html = html.replace(
              /(<section\s+aria-label="[^"]*">\s*<h2>[^<]*<\/h2>)\s*(<p><a)/i,
              `$1\n      ${listItemsHtml}\n      $2`
            );
          }
        } catch {
          // Keep baseline 404 section cleanly
        }
      }

      const hasFilterOrSearchQuery = hasSearchOrFilterQueryParams(
        req.query as Record<string, unknown>,
        { allowSingleDramaDeepLink: Boolean(queryBookId) }
      );
      if (hasFilterOrSearchQuery || isPrivateNoindexRoute(lowerCleanPath)) {
        isPrivateResponse = true;
      }
      if (isPrivateResponse) {
        html = injectNoindexRobotsMeta(html);
      }

      if (ssrLangPref === 'auto' || ssrGeoCountry) {
        const geoLangPayload = {
          lang: ssrLang,
          countryCode: ssrGeoCountry,
          source: ssrGeoSource,
        };
        const geoBootstrapScript = `<script>window.__INITIAL_GEO_LANG__=${JSON.stringify(
          geoLangPayload
        ).replace(/<\/script>/gi, '<\\/script>')};</script>`;
        html = html.replace('</head>', `${geoBootstrapScript}\n  </head>`);
      }

      const gscVerificationToken = getGoogleSiteVerificationToken();
      if (gscVerificationToken) {
        html = injectGoogleSiteVerificationMeta(html, gscVerificationToken);
      }

      if (routeLang && ssrHttpStatus === 200 && !isNotFoundResponse && !isPrivateResponse && !isWatchSsrResponse) {
        html = localizeLanguageAnchorHrefs(html, routeLang);
      }

      const isNoindexResponse = isNotFoundResponse || isPrivateResponse || isWatchSsrResponse;
      const cacheable = Boolean(ssrPageCacheKey && ssrHttpStatus === 200 && !isNoindexResponse);
      const isDetailPath = /\/detail\//i.test(cleanPath);
      return {
        status: ssrHttpStatus,
        html,
        xRobotsTag: isNoindexResponse ? 'noindex, nofollow' : undefined,
        cacheable,
        freshTtlMs: isDetailPath ? 300_000 : 120_000,
        staleTtlMs: isDetailPath ? 1_800_000 : 900_000,
      };
      }; // end renderCurrentSsrDocument

      const executeSingleFlightRender = async () => {
        if (!ssrPageCacheKey) {
          return renderCurrentSsrDocument();
        }
        const existingInFlight = ssrInFlightRenders.get(ssrPageCacheKey);
        if (existingInFlight) {
          return existingInFlight;
        }
        const promise = renderCurrentSsrDocument()
          .then((result) => {
            if (!('redirect' in result) && result.cacheable) {
              setCachedPublicSsrPage(
                ssrPageCacheKey,
                {
                  html: result.html,
                  status: result.status,
                  xRobotsTag: result.xRobotsTag,
                },
                result.freshTtlMs,
                result.staleTtlMs
              );
            }
            return result;
          })
          .finally(() => {
            ssrInFlightRenders.delete(ssrPageCacheKey);
          });
        ssrInFlightRenders.set(ssrPageCacheKey, promise);
        return promise;
      };

      if (ssrPageCacheKey) {
        const cachedPage = getCachedPublicSsrPage(ssrPageCacheKey);
        if (cachedPage) {
          if (responseSent || res.headersSent || res.writableEnded) return;
          const gscTokenHit = getGoogleSiteVerificationToken();
          const responseHtml =
            gscTokenHit && !cachedPage.html.includes(`content="${gscTokenHit}"`)
              ? injectGoogleSiteVerificationMeta(cachedPage.html, gscTokenHit)
              : cachedPage.html;
          if (cachedPage.isStale && !ssrRevalidatingKeys.has(ssrPageCacheKey)) {
            ssrRevalidatingKeys.add(ssrPageCacheKey);
            void executeSingleFlightRender()
              .catch(() => {})
              .finally(() => {
                ssrRevalidatingKeys.delete(ssrPageCacheKey);
              });
          }
          if (responseSent || res.headersSent || res.writableEnded) return;
          responseSent = true;
          res.setHeader('Cache-Control', 'public, no-cache, must-revalidate');
          res.setHeader('X-SSR-Cache', cachedPage.isStale ? 'STALE' : 'HIT');
          if (cachedPage.xRobotsTag) {
            res.setHeader('X-Robots-Tag', cachedPage.xRobotsTag);
          }
          res.setHeader('Referrer-Policy', 'no-referrer-when-downgrade');
          res
            .status(cachedPage.status)
            .set({ 'Content-Type': 'text/html; charset=utf-8' })
            .end(req.method === 'HEAD' ? undefined : responseHtml);
          return;
        }
      }

      const rendered = await executeSingleFlightRender();
      if (responseSent || res.headersSent || res.writableEnded) return;
      if ('redirect' in rendered) {
        responseSent = true;
        res.setHeader('Cache-Control', rendered.redirect.cacheControl);
        res.redirect(rendered.redirect.status, rendered.redirect.location);
        return;
      }

      if (responseSent || res.headersSent || res.writableEnded) return;
      responseSent = true;
      if (rendered.xRobotsTag) {
        res.setHeader('X-Robots-Tag', rendered.xRobotsTag);
        res.setHeader('Cache-Control', 'no-store, max-age=0');
        res.setHeader('X-SSR-Cache', 'BYPASS');
      } else {
        res.setHeader('Cache-Control', 'public, no-cache, must-revalidate');
        res.setHeader('X-SSR-Cache', rendered.cacheable ? 'MISS' : 'BYPASS');
      }
      res.setHeader('Referrer-Policy', 'no-referrer-when-downgrade');
      res
        .status(rendered.status)
        .set({ 'Content-Type': 'text/html; charset=utf-8' })
        .end(req.method === 'HEAD' ? undefined : rendered.html);
      return;
    } catch (err) {
      if (vite && err instanceof Error) {
        vite.ssrFixStacktrace(err);
      }
      if (responseSent || res.headersSent || res.writableEnded) {
        if (res.headersSent && !res.writableEnded) {
          res.end();
        }
        return;
      }
      res.status(500).send('Server rendering error');
      return;
    }
  });

  return { app, vite };
}

async function startServer() {
  if (IS_PROD) {
    const prodHtml = path.resolve(process.cwd(), 'dist', 'index.html');
    if (!fs.existsSync(prodHtml)) {
      console.warn(
        '[Production] dist/index.html tidak ditemukan. Jalankan "npm run build" sebelum memulai server production.'
      );
    }
  }
  const { app } = await createServerApp({ enableVite: !IS_PROD });
  await ensureDatabaseReady();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `LayarDrama SSR server (${IS_PROD ? 'production' : 'development'}) running on http://0.0.0.0:${PORT}`
    );
    setInterval(() => {
      syncJakartaDayRollover();
    }, 60_000).unref();
    startHomeCacheWorker(getMolaToken);
    startLk21Prewarm(getMolaToken);
    startTelegramBotRuntime();
    setImmediate(() => {
      const warm = app.locals.warmSitemapCache as (() => Promise<unknown>) | undefined;
      if (typeof warm === 'function') {
        void warm().catch(() => {});
      }
    });
  });
}

const isNodeTestRunner =
  Boolean(process.env.NODE_TEST_CONTEXT) ||
  process.argv.some((arg) => arg.includes('.test.'));

if (process.env.KD_DISABLE_AUTO_LISTEN !== '1' && !isNodeTestRunner) {
  void startServer();
}
