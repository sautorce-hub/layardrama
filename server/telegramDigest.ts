import convertHeic from 'heic-convert';
import sharp from 'sharp';
import {
  getConfiguredSiteUrl,
  getTelegramBotToken,
  getTelegramDigestChannel,
} from './config.ts';
import {
  type DigestDramaCandidate,
  getJakartaDateKey,
  getTelegramDigestContextFromDb,
  makeDigestDramaKey,
  queryHotTodayCandidatesFromDb,
  queryMostWatchedWeekFromDb,
  queryNewDramasForDigestFromDb,
  recordTelegramDigestLogInDb,
  type TelegramDigestSlot,
} from './db.ts';
import { getProviderRouteSlug } from '../src/constants/providerLogos.ts';
import { DEFAULT_SITE_ORIGIN } from '../src/i18n/helpers.ts';
import {
  needsBrowserPosterProxy,
  unwrapProxiedPosterUrl,
} from '../src/utils/posterUrl.ts';
import {
  classifyPosterUrl,
  cleanSynopsis,
  resolveCanonicalDramaSlug,
} from '../src/utils/seo.ts';

export type { TelegramDigestSlot };

export type TelegramInlineKeyboardButton =
  | {
      text: string;
      url: string;
      web_app?: never;
    }
  | {
      text: string;
      web_app: { url: string };
      url?: never;
    };

export interface TelegramInlineKeyboardMarkup {
  inline_keyboard: TelegramInlineKeyboardButton[][];
}

export interface TelegramDigestRunOptions {
  slot?: string | null;
  dryRun?: boolean;
  now?: Date;
  fetchImpl?: typeof fetch;
  channelId?: string;
}

export interface DigestCollageMetadata {
  generated: boolean;
  width: number;
  height: number;
  postersCount: number;
  fallbackUsed: boolean;
  fallbackReason?: string;
}

export interface TelegramDigestRunResult {
  ok: boolean;
  slot: TelegramDigestSlot | null;
  slotName: string;
  digestDate: string;
  channel: string;
  sent: boolean;
  skipped: boolean;
  dryRun: boolean;
  reason?: string;
  sendMethod?: 'sendPhoto' | 'sendMessage' | 'sendMessage_fallback';
  photoMode?: 'collage_1200x630' | 'primary_poster' | 'single_poster' | 'none';
  collage?: DigestCollageMetadata;
  fallbackReason?: string;
  messageId: number | null;
  itemsCount: number;
  photoUrl?: string | null;
  photo_url?: string | null;
  primaryDrama?: {
    dramaId: string;
    provider: string;
    title: string;
    url: string;
    photoUrl?: string | null;
  } | null;
  text?: string;
  replyMarkup?: TelegramInlineKeyboardMarkup;
}

const SLOT_NAMES: Record<TelegramDigestSlot, string> = {
  '09': 'New Today',
  '13': 'Hot Today',
  '17': 'Daily Digest',
  '21': 'Rekomendasi Malam',
};

const TELEGRAM_SEND_TIMEOUT_MS = 12_000;
const POSTER_FETCH_TIMEOUT_MS = 4_500;
const MAX_POSTER_BYTES = 10 * 1024 * 1024;
const MAX_TELEGRAM_RETRIES = 2;
const MAX_PHOTO_CAPTION_LENGTH = 900;
const MAX_SYNOPSIS_LENGTH = 250;
const COLLAGE_WIDTH = 1200;
const COLLAGE_HEIGHT = 630;
const DEFAULT_DIGEST_BOT_USERNAME = 'layardramaapp_bot';
const DEFAULT_DIGEST_MINI_APP_SHORT_NAME = 'app';
const inFlightDigestKeys = new Set<string>();

export function _getInFlightDigestCountForTest(): number {
  return inFlightDigestKeys.size;
}

export function getDigestSlotLabel(slot: TelegramDigestSlot): string {
  return SLOT_NAMES[slot];
}

export function normalizeDigestSlot(raw: unknown): TelegramDigestSlot | null {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return null;
  if (
    s === '09' ||
    s === '9' ||
    s === '09:00' ||
    s === '09.00' ||
    s === 'new_today' ||
    s === 'new-today'
  ) {
    return '09';
  }
  if (
    s === '13' ||
    s === '13:00' ||
    s === '13.00' ||
    s === 'hot_today' ||
    s === 'hot-today'
  ) {
    return '13';
  }
  if (
    s === '17' ||
    s === '17:00' ||
    s === '17.00' ||
    s === 'daily_digest' ||
    s === 'daily-digest'
  ) {
    return '17';
  }
  if (
    s === '21' ||
    s === '21:00' ||
    s === '21.00' ||
    s === 'rekomendasi_malam' ||
    s === 'rekomendasi-malam' ||
    s === 'night_pick' ||
    s === 'tonight'
  ) {
    return '21';
  }
  return null;
}

export function resolveCurrentWibDigestSlot(
  now: Date = new Date()
): TelegramDigestSlot | null {
  try {
    const hourStr = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      hour12: false,
    }).format(now);
    const hour = Number(hourStr);
    if (!Number.isFinite(hour)) return null;
    if (hour >= 8 && hour <= 11) return '09';
    if (hour >= 12 && hour <= 15) return '13';
    if (hour >= 16 && hour <= 19) return '17';
    if (hour >= 20 && hour <= 23) return '21';
    return null;
  } catch {
    return null;
  }
}

export function escapeTelegramDigestHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeDigestErrorText(raw: unknown): string {
  let text = String(raw ?? '')
    .replace(/bot\d+:[A-Za-z0-9_-]{8,}/gi, 'bot[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/postgres(?:ql)?:\/\/\S+/gi, 'postgres://[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) text = 'Unknown Telegram error';
  if (text.length > 420) {
    text = `${text.slice(0, 417)}...`;
  }
  return text;
}

export function resolveDigestSiteOrigin(): string {
  const configured = getConfiguredSiteUrl();
  if (
    configured &&
    !/^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(configured)
  ) {
    return configured.replace(/^http:\/\//i, 'https://').replace(/\/+$/, '');
  }
  return DEFAULT_SITE_ORIGIN;
}

export function resolveDigestBotUsername(): string {
  const rawBot = (process.env.TELEGRAM_DIGEST_BOT_USERNAME || '')
    .trim()
    .replace(/^@+/, '');
  return rawBot || DEFAULT_DIGEST_BOT_USERNAME;
}

export function resolveDigestMiniAppShortName(): string {
  const rawShort = (process.env.TELEGRAM_MINI_APP_SHORT_NAME || '')
    .trim()
    .replace(/^\/+|\/+$/g, '');
  return rawShort || DEFAULT_DIGEST_MINI_APP_SHORT_NAME;
}

export function resolveDigestMiniAppHomeUrl(): string {
  const botUsername = resolveDigestBotUsername();
  const shortName = resolveDigestMiniAppShortName();
  return `https://t.me/${botUsername}/${shortName}`;
}

export function resolveDigestSpinMiniAppUrl(): string {
  const explicitUrl = (
    process.env.TELEGRAM_SPIN_URL ||
    process.env.TELEGRAM_MINI_APP_URL ||
    ''
  ).trim();
  if (explicitUrl && /^https?:\/\/t\.me\//i.test(explicitUrl)) {
    return explicitUrl.replace(/^http:\/\//i, 'https://');
  }

  return `${resolveDigestMiniAppHomeUrl()}?startapp=spin`;
}

export function resolveDigestWebAppHomeUrl(): string {
  return `${DEFAULT_SITE_ORIGIN}/`;
}

export function resolveDigestSpinWebAppUrl(): string {
  return `${DEFAULT_SITE_ORIGIN}/?startapp=spin`;
}

export function buildDramaWebAppUrl(
  item: Pick<DigestDramaCandidate, 'dramaId' | 'provider' | 'slug' | 'title'>
): string {
  const homeUrl = resolveDigestWebAppHomeUrl();
  const provSlug = getProviderRouteSlug(item.provider)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  const canonicalSlug = resolveCanonicalDramaSlug({
    title: item.title,
    slug: item.slug,
    bookId: item.dramaId,
    provider: item.provider,
  });
  const safeSlug = canonicalSlug
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (!provSlug || !safeSlug) {
    return homeUrl;
  }

  const startParam = `${provSlug}_${safeSlug}`.slice(0, 200);
  return `${DEFAULT_SITE_ORIGIN}/?startapp=${encodeURIComponent(startParam)}`;
}

export function buildDramaMiniAppUrl(
  item: Pick<DigestDramaCandidate, 'dramaId' | 'provider' | 'slug' | 'title'>
): string {
  const homeUrl = resolveDigestMiniAppHomeUrl();
  const provSlug = getProviderRouteSlug(item.provider)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
  const canonicalSlug = resolveCanonicalDramaSlug({
    title: item.title,
    slug: item.slug,
    bookId: item.dramaId,
    provider: item.provider,
  });
  const safeSlug = canonicalSlug
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (!provSlug || !safeSlug) {
    return homeUrl;
  }

  const startParam = `${provSlug}_${safeSlug}`.slice(0, 200);
  return `${homeUrl}?startapp=${encodeURIComponent(startParam)}`;
}

export function buildDramaChannelUrl(
  item: Pick<DigestDramaCandidate, 'dramaId' | 'provider' | 'slug' | 'title'>,
  _siteOrigin?: string
): string {
  return buildDramaMiniAppUrl(item);
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return true;
  }
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(host)) return true;
  const m172 = host.match(/^172\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  return false;
}

function isGenericBrandBannerUrl(rawUrl: string): boolean {
  const lower = String(rawUrl || '').trim().toLowerCase();
  if (!lower) return false;
  return (
    /(?:^|\/)og-image\.(?:jpg|jpeg|png|webp)(?:$|\?|#)/i.test(lower) ||
    lower.includes('layardrama_og_banner') ||
    /(?:^|\/)layardrama-spin-hero\.(?:jpg|jpeg|png|webp)(?:$|\?|#)/i.test(lower) ||
    /(?:^|\/)layardrama-icon\.(?:jpg|jpeg|png|webp)(?:$|\?|#)/i.test(lower)
  );
}

function resolveCandidatePosterFetchUrl(
  rawCover: string,
  siteOrigin: string
): URL | null {
  const cleanSite = siteOrigin.replace(/^http:\/\//i, 'https://').replace(/\/+$/, '');
  const trimmed = String(rawCover || '').trim();
  if (!trimmed) return null;

  let candidate = unwrapProxiedPosterUrl(trimmed).trim();
  if (!candidate) return null;
  if (candidate.startsWith('data:') || candidate.startsWith('blob:')) return null;
  if (isGenericBrandBannerUrl(candidate)) return null;

  if (candidate.startsWith('//')) {
    candidate = `https:${candidate}`;
  } else if (candidate.startsWith('/')) {
    if (candidate.startsWith('/api/proxy') || candidate.startsWith('/api/stream')) {
      return null;
    }
    candidate = `${cleanSite}${candidate}`;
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
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    return null;
  }
  if (
    parsed.pathname.startsWith('/api/proxy') ||
    parsed.pathname.startsWith('/api/stream') ||
    parsed.pathname.startsWith('/api/og')
  ) {
    return null;
  }
  if (isGenericBrandBannerUrl(parsed.toString())) {
    return null;
  }
  if (/[\s<>\\"]/.test(parsed.toString())) {
    return null;
  }
  if (classifyPosterUrl(parsed.toString()) !== 'valid') {
    return null;
  }

  return parsed;
}

export function resolveDigestPhotoUrl(
  item: Pick<DigestDramaCandidate, 'cover' | 'provider'>,
  siteOrigin = resolveDigestSiteOrigin()
): string | null {
  const cleanSite = siteOrigin.replace(/^http:\/\//i, 'https://').replace(/\/+$/, '');
  const rawCover = String(item.cover || '').trim();
  if (!rawCover) return null;

  let candidate = unwrapProxiedPosterUrl(rawCover).trim();
  if (!candidate) return null;

  if (candidate.startsWith('data:') || candidate.startsWith('blob:')) {
    return null;
  }
  if (isGenericBrandBannerUrl(candidate)) {
    return null;
  }

  if (candidate.startsWith('//')) {
    candidate = `https:${candidate}`;
  } else if (candidate.startsWith('/')) {
    if (candidate.startsWith('/api/proxy') || candidate.startsWith('/api/stream')) {
      return null;
    }
    candidate = `${cleanSite}${candidate}`;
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
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    return null;
  }
  if (
    parsed.pathname.startsWith('/api/proxy') ||
    parsed.pathname.startsWith('/api/stream')
  ) {
    return null;
  }

  const parsedStr = parsed.toString();
  if (/[\s<>\\"]/.test(parsedStr) || isGenericBrandBannerUrl(parsedStr)) {
    return null;
  }

  // Only allow strict /api/og URLs on cleanSite (no default generic OG fallback)
  const siteHost = new URL(cleanSite).hostname.toLowerCase();
  const isSiteHosted = parsed.hostname.toLowerCase() === siteHost;
  if (isSiteHosted && parsed.pathname.startsWith('/api/og')) {
    const innerUrl = parsed.searchParams.get('url') || '';
    if (!innerUrl || isGenericBrandBannerUrl(innerUrl)) {
      return null;
    }
    parsed.searchParams.set('strict', '1');
    return `https://${parsed.host}${parsed.pathname}${parsed.search}`;
  }

  if (classifyPosterUrl(parsedStr) !== 'valid') {
    return null;
  }

  // Telegram requires public HTTPS URLs; route plain HTTP, HEIC, or hotlink-protected CDNs through strict /api/og
  if (
    parsed.protocol === 'http:' ||
    needsBrowserPosterProxy(parsedStr, item.provider)
  ) {
    return `${cleanSite}/api/og?url=${encodeURIComponent(parsedStr)}&strict=1`;
  }

  return parsedStr;
}

function isHeicMagicBuffer(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  if (buf.subarray(4, 8).toString('ascii') !== 'ftyp') return false;
  const brand = buf.subarray(8, 12).toString('ascii').toLowerCase();
  return (
    brand === 'heic' ||
    brand === 'heix' ||
    brand === 'hevc' ||
    brand === 'hevx' ||
    brand === 'mif1' ||
    brand === 'msf1'
  );
}

async function decodeHeicToJpegBuffer(buf: Buffer): Promise<Buffer> {
  const fn =
    (convertHeic as unknown as { default?: typeof convertHeic })?.default ??
    convertHeic;
  const out = await fn({
    buffer: buf,
    format: 'JPEG',
    quality: 0.9,
  });
  return out instanceof ArrayBuffer
    ? Buffer.from(out)
    : Buffer.from(out.buffer, out.byteOffset, out.byteLength);
}

async function fetchPosterBufferForCollage(
  item: Pick<DigestDramaCandidate, 'cover' | 'provider'>,
  siteOrigin: string,
  fetchFn: typeof fetch
): Promise<Buffer | null> {
  const parsed = resolveCandidatePosterFetchUrl(item.cover, siteOrigin);
  if (!parsed) return null;

  const defaultReferer = parsed.hostname.endsWith('cdreader.com')
    ? 'https://www.moboreels.com/'
    : parsed.hostname.includes('iqiyi')
      ? 'https://www.iq.com/'
      : undefined;

  const attemptFetch = async (referer?: string): Promise<Buffer | null> => {
    let currentUrl = parsed;
    for (let hop = 0; hop <= 3; hop += 1) {
      const headers: Record<string, string> = {
        Accept: 'image/avif,image/webp,image/apng,image/jpeg,image/png,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      };
      if (referer) {
        headers.Referer = referer;
      }

      const res = await fetchFn(currentUrl.toString(), {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(POSTER_FETCH_TIMEOUT_MS),
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) return null;
        let nextUrl: URL;
        try {
          nextUrl = new URL(location, currentUrl);
        } catch {
          return null;
        }
        if (
          (nextUrl.protocol !== 'https:' && nextUrl.protocol !== 'http:') ||
          isPrivateOrLocalHostname(nextUrl.hostname) ||
          isGenericBrandBannerUrl(nextUrl.toString())
        ) {
          return null;
        }
        currentUrl = nextUrl;
        continue;
      }

      if (!res.ok) return null;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (
        ct.includes('text/html') ||
        ct.includes('application/json') ||
        ct.includes('application/xml') ||
        ct.includes('image/svg+xml')
      ) {
        return null;
      }

      const arr = await res.arrayBuffer();
      if (arr.byteLength < 64 || arr.byteLength > MAX_POSTER_BYTES) {
        return null;
      }
      const rawBuf = Buffer.from(arr);
      const imageBuf = isHeicMagicBuffer(rawBuf)
        ? await decodeHeicToJpegBuffer(rawBuf)
        : rawBuf;

      // Verify Sharp can decode valid dimensions
      const meta = await sharp(imageBuf).rotate().metadata();
      if (!meta.width || !meta.height) return null;
      return imageBuf;
    }
    return null;
  };

  const first = await attemptFetch(defaultReferer).catch(() => null);
  if (first) return first;

  const fallbackReferer = defaultReferer ? undefined : `${parsed.origin}/`;
  return attemptFetch(fallbackReferer).catch(() => null);
}

export async function buildDigestCollageBuffer(
  items: Array<Pick<DigestDramaCandidate, 'cover' | 'provider'>>,
  options: {
    siteOrigin?: string;
    fetchImpl?: typeof fetch;
  } = {}
): Promise<{
  ok: boolean;
  buffer: Buffer | null;
  postersCount: number;
  width: number;
  height: number;
  firstPosterBuffer?: Buffer | null;
  reason?: string;
}> {
  const siteOrigin = options.siteOrigin ?? resolveDigestSiteOrigin();
  const hasCustomFetch = typeof options.fetchImpl === 'function';
  if (process.env.KD_SKIP_EXTERNAL_FETCH === '1' && !hasCustomFetch) {
    return {
      ok: false,
      buffer: null,
      postersCount: 0,
      width: COLLAGE_WIDTH,
      height: COLLAGE_HEIGHT,
      reason: 'external_fetch_skipped_in_test',
    };
  }

  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return {
      ok: false,
      buffer: null,
      postersCount: 0,
      width: COLLAGE_WIDTH,
      height: COLLAGE_HEIGHT,
      reason: 'fetch_unavailable',
    };
  }

  const targets = items.slice(0, 5);
  if (targets.length === 0) {
    return {
      ok: false,
      buffer: null,
      postersCount: 0,
      width: COLLAGE_WIDTH,
      height: COLLAGE_HEIGHT,
      reason: 'no_items_for_collage',
    };
  }

  const fetched = await Promise.all(
    targets.map(async (item, index) => ({
      index,
      buffer: await fetchPosterBufferForCollage(item, siteOrigin, fetchFn).catch(
        () => null
      ),
    }))
  );

  const validPosters = fetched.filter(
    (entry): entry is { index: number; buffer: Buffer } =>
      Boolean(entry.buffer && entry.buffer.length > 0)
  );
  const firstPosterEntry =
    validPosters.find((entry) => entry.index === 0) || null;

  if (validPosters.length < 2) {
    return {
      ok: false,
      buffer: null,
      postersCount: validPosters.length,
      width: COLLAGE_WIDTH,
      height: COLLAGE_HEIGHT,
      firstPosterBuffer: firstPosterEntry?.buffer ?? null,
      reason:
        validPosters.length === 0
          ? 'no_posters_fetched_for_collage'
          : 'insufficient_posters_for_collage',
    };
  }

  try {
    const count = validPosters.length;
    const padX = 26;
    const padY = 24;
    const gap = 14;
    const slotW = Math.floor(
      (COLLAGE_WIDTH - 2 * padX - (count - 1) * gap) / count
    );
    const slotH = COLLAGE_HEIGHT - 2 * padY;
    const totalGridW = count * slotW + (count - 1) * gap;
    const startX = Math.floor((COLLAGE_WIDTH - totalGridW) / 2);

    // Resize every poster with fit: 'inside' so NO poster is ever cropped, and draw NO text inside the image
    const resizedTiles = await Promise.all(
      validPosters.map(async (entry, idx) => {
        const { data, info } = await sharp(entry.buffer)
          .rotate()
          .resize({
            width: slotW,
            height: slotH,
            fit: 'inside',
            withoutEnlargement: false,
          })
          .png()
          .toBuffer({ resolveWithObject: true });

        const tileLeft =
          startX + idx * (slotW + gap) + Math.floor((slotW - info.width) / 2);
        const tileTop = padY + Math.floor((slotH - info.height) / 2);

        return {
          input: data,
          left: Math.max(0, tileLeft),
          top: Math.max(0, tileTop),
        };
      })
    );

    let baseLayer: Buffer | null = null;
    try {
      baseLayer = await sharp(validPosters[0].buffer)
        .rotate()
        .resize(COLLAGE_WIDTH, COLLAGE_HEIGHT, { fit: 'cover' })
        .blur(26)
        .modulate({ brightness: 0.24, saturation: 1.1 })
        .toBuffer();
    } catch {
      baseLayer = null;
    }

    const canvas = baseLayer
      ? sharp(baseLayer)
      : sharp({
          create: {
            width: COLLAGE_WIDTH,
            height: COLLAGE_HEIGHT,
            channels: 3,
            background: { r: 9, g: 6, b: 20 },
          },
        });

    const outBuffer = await canvas
      .composite(resizedTiles)
      .jpeg({ quality: 88, mozjpeg: true })
      .toBuffer();

    return {
      ok: true,
      buffer: outBuffer,
      postersCount: count,
      width: COLLAGE_WIDTH,
      height: COLLAGE_HEIGHT,
      firstPosterBuffer: firstPosterEntry?.buffer ?? validPosters[0].buffer,
    };
  } catch (err) {
    return {
      ok: false,
      buffer: null,
      postersCount: validPosters.length,
      width: COLLAGE_WIDTH,
      height: COLLAGE_HEIGHT,
      firstPosterBuffer: firstPosterEntry?.buffer ?? null,
      reason: sanitizeDigestErrorText(
        err instanceof Error ? err.message : 'collage_render_failed'
      ),
    };
  }
}

export function formatDigestDateLabel(now: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(now);
  } catch {
    return getJakartaDateKey(now);
  }
}

function formatGenreLabel(genres: string[]): string {
  const clean = (genres || [])
    .map((g) => String(g || '').trim())
    .filter(Boolean)
    .slice(0, 3);
  return clean.length > 0 ? clean.join(', ') : 'Drama Pendek';
}

function isBoilerplateSynopsis(text: string): boolean {
  const s = text.trim();
  if (!s || s.length < 24) return true;
  return /^(?:watch free .+ in vertical hd theater mode|tonton gratis .+ dalam mode teater hd vertikal)/i.test(
    s
  );
}

export function truncateAtWordBoundary(rawText: string, maxLen: number): string {
  const clean = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (maxLen <= 3) return clean.slice(0, Math.max(0, maxLen));
  if (clean.length <= maxLen) return clean;
  const budget = maxLen - 3;
  const sliced = clean.slice(0, budget);
  const wordTrimmed = sliced.replace(/\s+\S*$/, '').trim();
  const base = (
    wordTrimmed.length >= Math.floor(budget * 0.45) ? wordTrimmed : sliced
  )
    .replace(/[,:;.\-\s]+$/, '')
    .trim();
  return `${base || sliced.trim()}...`;
}

export function buildTwoSentenceSynopsis(
  rawDesc: string,
  options: {
    title: string;
    genres: string[];
    chapterCount: number;
    isNightHook: boolean;
    maxChars?: number;
  }
): string {
  const maxChars = Math.max(
    60,
    Math.min(MAX_SYNOPSIS_LENGTH, options.maxChars ?? MAX_SYNOPSIS_LENGTH)
  );
  const cleaned = cleanSynopsis(
    String(rawDesc || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );

  const genreText = formatGenreLabel(options.genres);
  const eps = Math.max(1, Math.floor(Number(options.chapterCount) || 1));

  if (isBoilerplateSynopsis(cleaned)) {
    const fallbackText = options.isNightHook
      ? `Satu rahasia tak terduga mengubah segalanya dalam ${eps} episode drama ${genreText} yang penuh intrik. Penasaran akhir kisahnya? Tonton episode pertamanya malam ini!`
      : `Kisah ${genreText} penuh konflik dan kejutan dalam ${eps} episode yang wajib kamu ikuti hari ini. Tonton episode perdananya sub Indo di LayarDrama!`;
    return truncateAtWordBoundary(fallbackText, maxChars);
  }

  const rawSentences = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  let selected: string[] = [];
  if (rawSentences.length >= 2) {
    selected = rawSentences.slice(0, 2);
  } else if (rawSentences.length === 1) {
    const single = rawSentences[0];
    const punctuated = /[.!?]$/.test(single) ? single : `${single}.`;
    selected = [punctuated];
    if (options.isNightHook) {
      selected.push(
        'Bagaimana kelanjutan kisah mereka? Tonton langsung sekarang sebelum kena spoiler!'
      );
    }
  }

  const joined = selected.join(' ').trim();
  return truncateAtWordBoundary(joined, maxChars);
}

function formatMetaDetailsLine(item: DigestDramaCandidate): string {
  const genreLabel = formatGenreLabel(item.genres);
  const episodes = Math.max(1, Math.floor(Number(item.chapterCount) || 1));
  const ratingPart =
    typeof item.rating === 'number' &&
    Number.isFinite(item.rating) &&
    item.rating > 0
      ? ` · ⭐ ${item.rating.toFixed(1)}`
      : '';
  return `🎬 ${escapeTelegramDigestHtml(genreLabel)} · ${episodes} episodes${ratingPart}`;
}

function fitSingleSpotlightCaption(params: {
  headerLine: string;
  metaLine: string;
  viewsLine: string | null;
  rawSynopsis: string;
  synopsisOptions: {
    title: string;
    genres: string[];
    chapterCount: number;
    isNightHook: boolean;
  };
  footerLines: string[];
}): string {
  const buildWithSynopsis = (synopsisText: string): string => {
    const topLines = [params.headerLine, params.metaLine];
    if (params.viewsLine) {
      topLines.push(params.viewsLine);
    }
    return [
      ...topLines,
      '',
      `✨ ${escapeTelegramDigestHtml(synopsisText)}`,
      '',
      ...params.footerLines,
    ].join('\n');
  };

  let maxSyn = MAX_SYNOPSIS_LENGTH;
  while (maxSyn >= 48) {
    const synopsis = buildTwoSentenceSynopsis(params.rawSynopsis, {
      ...params.synopsisOptions,
      maxChars: maxSyn,
    });
    const candidate = buildWithSynopsis(synopsis);
    if (candidate.length <= MAX_PHOTO_CAPTION_LENGTH) {
      return candidate;
    }
    const overflow = candidate.length - MAX_PHOTO_CAPTION_LENGTH;
    maxSyn -= Math.max(16, overflow + 12);
  }

  const minSynopsis = buildTwoSentenceSynopsis(params.rawSynopsis, {
    ...params.synopsisOptions,
    maxChars: 48,
  });
  const minimal = buildWithSynopsis(minSynopsis);
  if (minimal.length <= MAX_PHOTO_CAPTION_LENGTH) {
    return minimal;
  }

  // Last-resort trim if an extraordinarily long title pushed over 900
  const fallbackNoFooter = [
    params.headerLine,
    params.metaLine,
    ...(params.viewsLine ? [params.viewsLine] : []),
    '',
    `✨ ${escapeTelegramDigestHtml(minSynopsis)}`,
  ].join('\n');
  return fallbackNoFooter.slice(0, MAX_PHOTO_CAPTION_LENGTH);
}

function formatSlot09Message(
  items: DigestDramaCandidate[],
  dateLabel: string,
  webAppHomeUrl: string
): {
  text: string;
  replyMarkup: TelegramInlineKeyboardMarkup;
  primaryUrl: string;
} {
  const primary = items[0];
  const primaryUrl = buildDramaMiniAppUrl(primary);
  const primaryWebAppUrl = buildDramaWebAppUrl(primary);

  const renderLines = (
    withMeta: boolean,
    maxTitleChars: number | null
  ): string => {
    const listLines = items.slice(0, 5).map((item, idx) => {
      const url = buildDramaMiniAppUrl(item);
      const rawTitle = maxTitleChars
        ? truncateAtWordBoundary(item.title, maxTitleChars)
        : item.title;
      const titleHtml = `<a href="${escapeTelegramDigestHtml(url)}"><b>${escapeTelegramDigestHtml(rawTitle)}</b></a>`;
      if (!withMeta) {
        return `${idx + 1}. ${titleHtml}`;
      }
      const primaryGenre = item.genres[0] || 'Drama';
      const eps = Math.max(1, Math.floor(Number(item.chapterCount) || 1));
      return `${idx + 1}. ${titleHtml} (${escapeTelegramDigestHtml(primaryGenre)} · ${eps} ep)`;
    });

    return [
      `🆕 <b>New today · ${escapeTelegramDigestHtml(dateLabel)}</b>`,
      '',
      ...listLines,
      '',
      '✨ Tonton semua drama terbaru gratis sub Indo di LayarDrama.',
      '',
      '#LayarDrama #DramaTerbaru #SubIndo',
    ].join('\n');
  };

  let text = renderLines(true, null);
  if (text.length > MAX_PHOTO_CAPTION_LENGTH) {
    text = renderLines(false, null);
  }
  for (const titleCap of [44, 34, 26, 18]) {
    if (text.length <= MAX_PHOTO_CAPTION_LENGTH) break;
    text = renderLines(false, titleCap);
  }

  return {
    text,
    primaryUrl,
    replyMarkup: {
      inline_keyboard: [
        [{ text: '▶️ Watch EP.1', web_app: { url: primaryWebAppUrl } }],
        [{ text: '🎬 Lihat Semua Drama', web_app: { url: webAppHomeUrl } }],
      ],
    },
  };
}

function formatSlot13Message(
  item: DigestDramaCandidate,
  webAppHomeUrl: string
): { text: string; replyMarkup: TelegramInlineKeyboardMarkup; url: string } {
  const url = buildDramaMiniAppUrl(item);
  const webAppUrl = buildDramaWebAppUrl(item);
  const episodes = Math.max(1, Math.floor(Number(item.chapterCount) || 1));

  let viewsLine: string | null = null;
  if (item.dailyViews > 0) {
    viewsLine = `👁 ${escapeTelegramDigestHtml(item.dailyViews.toLocaleString('id-ID'))} ditonton hari ini`;
  } else if (item.weeklyViews > 0 || item.totalViews > 0) {
    const v = item.weeklyViews > 0 ? item.weeklyViews : item.totalViews;
    viewsLine = `👁 ${escapeTelegramDigestHtml(v.toLocaleString('id-ID'))} ditonton minggu ini`;
  }

  const text = fitSingleSpotlightCaption({
    headerLine: `🔥 Hot today: <a href="${escapeTelegramDigestHtml(url)}"><b>${escapeTelegramDigestHtml(item.title)}</b></a>`,
    metaLine: formatMetaDetailsLine(item),
    viewsLine,
    rawSynopsis: item.description,
    synopsisOptions: {
      title: item.title,
      genres: item.genres,
      chapterCount: episodes,
      isNightHook: false,
    },
    footerLines: [
      'Episode baru tiap hari, gratis sub Indo di LayarDrama.',
      '',
      '#LayarDrama #DramaPendek #HotToday',
    ],
  });

  return {
    text,
    url,
    replyMarkup: {
      inline_keyboard: [
        [{ text: '▶️ Watch EP.1', web_app: { url: webAppUrl } }],
        [{ text: '🎬 Lihat Semua Drama', web_app: { url: webAppHomeUrl } }],
      ],
    },
  };
}

function formatSlot17Message(
  newItems: DigestDramaCandidate[],
  mostWatchedItems: DigestDramaCandidate[],
  dateLabel: string,
  webAppHomeUrl: string,
  bannerItem: DigestDramaCandidate | null
): {
  text: string;
  replyMarkup?: TelegramInlineKeyboardMarkup;
  primaryUrl: string;
} {
  const primaryUrl = bannerItem
    ? buildDramaMiniAppUrl(bannerItem)
    : webAppHomeUrl;
  const primaryWebAppUrl = bannerItem
    ? buildDramaWebAppUrl(bannerItem)
    : webAppHomeUrl;

  const renderDigest = (
    newLimit: number,
    weekLimit: number,
    maxTitleChars: number | null,
    includeHashtags: boolean
  ): string => {
    const sections: string[] = [
      `📅 <b>Daily digest · ${escapeTelegramDigestHtml(dateLabel)}</b>`,
    ];

    const newSlice = newItems.slice(0, newLimit);
    if (newSlice.length > 0) {
      const newLines = newSlice.map((item, idx) => {
        const url = buildDramaMiniAppUrl(item);
        const rawTitle = maxTitleChars
          ? truncateAtWordBoundary(item.title, maxTitleChars)
          : item.title;
        return `${idx + 1}. <a href="${escapeTelegramDigestHtml(url)}"><b>${escapeTelegramDigestHtml(rawTitle)}</b></a>`;
      });
      sections.push('', '🆕 <b>New today</b>', ...newLines);
    }

    const weekSlice = mostWatchedItems.slice(0, weekLimit);
    if (weekSlice.length > 0) {
      const watchedLines = weekSlice.map((item, idx) => {
        const url = buildDramaMiniAppUrl(item);
        const rawTitle = maxTitleChars
          ? truncateAtWordBoundary(item.title, maxTitleChars)
          : item.title;
        const views = Math.max(
          0,
          item.weeklyViews || item.totalViews || item.dailyViews || 0
        );
        return `${idx + 1}. <a href="${escapeTelegramDigestHtml(url)}"><b>${escapeTelegramDigestHtml(rawTitle)}</b></a> · 👁 ${escapeTelegramDigestHtml(views.toLocaleString('id-ID'))}`;
      });
      sections.push('', '🔥 <b>Most watched this week</b>', ...watchedLines);
    }

    if (includeHashtags) {
      sections.push('', '#LayarDrama #DailyDigest #DramaAsia');
    }

    return sections.join('\n');
  };

  const strategies: Array<[number, number, number | null, boolean]> = [
    [5, 5, null, true],
    [5, 5, 36, true],
    [5, 5, 24, true],
    [5, 5, 20, false],
    [4, 4, 28, true],
    [4, 4, 20, false],
    [3, 3, 28, true],
    [2, 2, 28, true],
  ];

  let text = renderDigest(5, 5, null, true);
  for (const [nl, wl, tc, tags] of strategies) {
    const candidate = renderDigest(nl, wl, tc, tags);
    text = candidate;
    if (candidate.length <= MAX_PHOTO_CAPTION_LENGTH) {
      break;
    }
  }

  return {
    text,
    primaryUrl,
    replyMarkup: {
      inline_keyboard: [
        [{ text: '▶️ Watch EP.1', web_app: { url: primaryWebAppUrl } }],
        [{ text: '🎬 Lihat Semua Drama', web_app: { url: webAppHomeUrl } }],
      ],
    },
  };
}

function formatSlot21Message(
  item: DigestDramaCandidate,
  webAppHomeUrl: string,
  spinWebAppUrl: string
): { text: string; replyMarkup: TelegramInlineKeyboardMarkup; url: string } {
  const url = buildDramaMiniAppUrl(item);
  const webAppUrl = buildDramaWebAppUrl(item);
  const episodes = Math.max(1, Math.floor(Number(item.chapterCount) || 1));

  const views = Math.max(
    0,
    item.weeklyViews || item.totalViews || item.dailyViews || 0
  );
  const viewsLine =
    views > 0
      ? `👁 ${escapeTelegramDigestHtml(views.toLocaleString('id-ID'))} ditonton minggu ini`
      : null;

  const text = fitSingleSpotlightCaption({
    headerLine: `🌙 Nonton malam ini: <a href="${escapeTelegramDigestHtml(url)}"><b>${escapeTelegramDigestHtml(item.title)}</b></a>`,
    metaLine: formatMetaDetailsLine(item),
    viewsLine,
    rawSynopsis: item.description,
    synopsisOptions: {
      title: item.title,
      genres: item.genres,
      chapterCount: episodes,
      isNightHook: true,
    },
    footerLines: [
      '🎁 Spin GRAM gratis di Mini App LayarDrama, menangkan sampai 100 GRAM!',
      'Episode baru tiap hari, gratis sub Indo.',
      '',
      '#LayarDrama #DramaPendek #DramaAsia',
    ],
  });

  return {
    text,
    url,
    replyMarkup: {
      inline_keyboard: [
        [{ text: '▶️ Watch EP.1', web_app: { url: webAppUrl } }],
        [
          { text: '🎬 Lihat Semua Drama', web_app: { url: webAppHomeUrl } },
          { text: '🎁 Spin GRAM Gratis', web_app: { url: spinWebAppUrl } },
        ],
      ],
    },
  };
}

async function sendTelegramApiRequest(params: {
  token: string;
  method: 'sendMessage' | 'sendPhoto';
  payload: Record<string, unknown>;
  photoBuffer?: Buffer;
  photoFilename?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; messageId: number | null; error?: string }> {
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return { ok: false, messageId: null, error: 'fetch_unavailable' };
  }

  const endpoint = `https://api.telegram.org/bot${encodeURIComponent(params.token)}/${params.method}`;

  const buildRequestInit = (): RequestInit => {
    if (params.method === 'sendPhoto' && params.photoBuffer) {
      const form = new FormData();
      for (const [key, val] of Object.entries(params.payload)) {
        if (val === undefined || val === null || key === 'photo') continue;
        if (typeof val === 'object') {
          form.append(key, JSON.stringify(val));
        } else {
          form.append(key, String(val));
        }
      }
      const blob = new Blob([new Uint8Array(params.photoBuffer)], {
        type: 'image/jpeg',
      });
      form.append('photo', blob, params.photoFilename || 'collage.jpg');
      return {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(TELEGRAM_SEND_TIMEOUT_MS),
      };
    }

    return {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params.payload),
      signal: AbortSignal.timeout(TELEGRAM_SEND_TIMEOUT_MS),
    };
  };

  let lastError = `Telegram ${params.method} failed`;
  for (let attempt = 0; attempt <= MAX_TELEGRAM_RETRIES; attempt += 1) {
    try {
      const res = await fetchFn(endpoint, buildRequestInit());

      const rawText = await res.text().catch(() => '');
      type TelegramSendApiResponse = {
        ok?: boolean;
        description?: string;
        parameters?: { retry_after?: number };
        result?: { message_id?: number };
      };
      let parsed: TelegramSendApiResponse | null = null;
      try {
        parsed = rawText
          ? (JSON.parse(rawText) as TelegramSendApiResponse)
          : null;
      } catch {
        parsed = null;
      }

      if (res.status === 429 && attempt < MAX_TELEGRAM_RETRIES) {
        const retrySec = Math.max(
          1,
          Math.min(10, Number(parsed?.parameters?.retry_after) || 2)
        );
        await new Promise((r) => setTimeout(r, retrySec * 1000));
        continue;
      }

      if (
        res.status >= 500 &&
        res.status <= 599 &&
        attempt < MAX_TELEGRAM_RETRIES
      ) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        continue;
      }

      if (!res.ok || parsed?.ok === false) {
        lastError = sanitizeDigestErrorText(
          parsed?.description || rawText || `HTTP ${res.status}`
        );
        return { ok: false, messageId: null, error: lastError };
      }

      const msgId =
        typeof parsed?.result?.message_id === 'number'
          ? parsed.result.message_id
          : null;
      return { ok: true, messageId: msgId };
    } catch (err) {
      lastError = sanitizeDigestErrorText(
        err instanceof Error ? `${err.name}: ${err.message}` : err
      );
      if (attempt < MAX_TELEGRAM_RETRIES) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        continue;
      }
    }
  }

  return { ok: false, messageId: null, error: lastError };
}

async function sendTelegramChannelPost(params: {
  token: string;
  channelId: string;
  text: string;
  replyMarkup?: TelegramInlineKeyboardMarkup;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; messageId: number | null; error?: string }> {
  return sendTelegramApiRequest({
    token: params.token,
    method: 'sendMessage',
    payload: {
      chat_id: params.channelId,
      text: params.text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...(params.replyMarkup ? { reply_markup: params.replyMarkup } : {}),
    },
    fetchImpl: params.fetchImpl,
  });
}

async function sendTelegramChannelPhoto(params: {
  token: string;
  channelId: string;
  photoUrl?: string | null;
  photoBuffer?: Buffer | null;
  photoFilename?: string;
  caption: string;
  replyMarkup?: TelegramInlineKeyboardMarkup;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; messageId: number | null; error?: string }> {
  return sendTelegramApiRequest({
    token: params.token,
    method: 'sendPhoto',
    payload: {
      chat_id: params.channelId,
      ...(params.photoUrl ? { photo: params.photoUrl } : {}),
      caption: params.caption,
      parse_mode: 'HTML',
      ...(params.replyMarkup ? { reply_markup: params.replyMarkup } : {}),
    },
    photoBuffer: params.photoBuffer ?? undefined,
    photoFilename: params.photoFilename,
    fetchImpl: params.fetchImpl,
  });
}

function selectCollageCandidatesForSlot17(
  newItems: DigestDramaCandidate[],
  weekItems: DigestDramaCandidate[],
  primaryItem: DigestDramaCandidate | null
): DigestDramaCandidate[] {
  const seen = new Set<string>();
  const ordered: DigestDramaCandidate[] = [];

  const pushUnique = (item: DigestDramaCandidate | null | undefined) => {
    if (!item) return;
    const key = makeDigestDramaKey(item.provider, item.dramaId);
    if (seen.has(key)) return;
    seen.add(key);
    ordered.push(item);
  };

  pushUnique(primaryItem);
  const maxLen = Math.max(weekItems.length, newItems.length);
  for (let i = 0; i < maxLen && ordered.length < 5; i += 1) {
    pushUnique(weekItems[i]);
    if (ordered.length >= 5) break;
    pushUnique(newItems[i]);
  }
  return ordered.slice(0, 5);
}

export async function runTelegramDailyDigest(
  options: TelegramDigestRunOptions = {}
): Promise<TelegramDigestRunResult> {
  const now = options.now ?? new Date();
  const digestDate = getJakartaDateKey(now);
  const yesterdayDate = getJakartaDateKey(
    new Date(now.getTime() - 24 * 60 * 60 * 1000)
  );
  const dateLabel = formatDigestDateLabel(now);
  const channel =
    (options.channelId || getTelegramDigestChannel()).trim() ||
    '@LayarDramaChannel';
  const dryRun = Boolean(options.dryRun);

  const rawSlot = options.slot;
  const slot =
    rawSlot !== undefined && rawSlot !== null && String(rawSlot).trim() !== ''
      ? normalizeDigestSlot(rawSlot)
      : resolveCurrentWibDigestSlot(now);

  if (!slot) {
    return {
      ok: false,
      slot: null,
      slotName: 'Unknown',
      digestDate,
      channel,
      sent: false,
      skipped: true,
      dryRun,
      reason: 'invalid_or_out_of_window_slot',
      messageId: null,
      itemsCount: 0,
    };
  }

  const slotName = getDigestSlotLabel(slot);
  const lockKey = `${digestDate}:${slot}`;

  if (!dryRun && inFlightDigestKeys.has(lockKey)) {
    return {
      ok: true,
      slot,
      slotName,
      digestDate,
      channel,
      sent: false,
      skipped: true,
      dryRun: false,
      reason: 'slot_in_flight',
      messageId: null,
      itemsCount: 0,
    };
  }

  if (!dryRun) {
    inFlightDigestKeys.add(lockKey);
  }

  try {
    const context = await getTelegramDigestContextFromDb(
      digestDate,
      yesterdayDate
    );

    if (!dryRun && context.sentSlotsToday.has(slot)) {
      console.log(
        `[TelegramDigest] Skipping slot=${slot} (${slotName}) for ${digestDate}: already sent today.`
      );
      return {
        ok: true,
        slot,
        slotName,
        digestDate,
        channel,
        sent: false,
        skipped: true,
        dryRun: false,
        reason: 'already_sent_today',
        messageId: null,
        itemsCount: 0,
      };
    }

    const siteOrigin = resolveDigestSiteOrigin();
    const webAppHomeUrl = resolveDigestWebAppHomeUrl();
    const spinWebAppUrl = resolveDigestSpinWebAppUrl();

    let text = '';
    let replyMarkup: TelegramInlineKeyboardMarkup | undefined;
    let dramaKeys: string[] = [];
    let primaryDramaKey = '';
    let primaryDramaTitle = '';
    let primaryDramaUrl = '';
    let primaryItem: DigestDramaCandidate | null = null;
    let photoUrl: string | null = null;
    let photoBuffer: Buffer | null = null;
    let photoFilename: string | undefined;
    let photoMode: TelegramDigestRunResult['photoMode'] = 'none';
    let collageMeta: DigestCollageMetadata | undefined;
    let itemsCount = 0;

    if (slot === '09') {
      const newRes = await queryNewDramasForDigestFromDb(digestDate, 5);
      if (!newRes.ok || newRes.items.length === 0) {
        const reason = newRes.reason || 'empty_new_dramas';
        console.warn(
          `[TelegramDigest] Skipping slot=09 (${digestDate}): ${reason}`
        );
        if (!dryRun) {
          await recordTelegramDigestLogInDb({
            digestDate,
            slot,
            slotName,
            channelId: channel,
            status: 'skipped',
            errorMessage: reason,
          });
        }
        return {
          ok: true,
          slot,
          slotName,
          digestDate,
          channel,
          sent: false,
          skipped: true,
          dryRun,
          reason,
          messageId: null,
          itemsCount: 0,
        };
      }
      const selected = newRes.items.slice(0, 5);
      const formatted = formatSlot09Message(
        selected,
        dateLabel,
        webAppHomeUrl
      );
      text = formatted.text;
      replyMarkup = formatted.replyMarkup;
      dramaKeys = selected.map((d) => makeDigestDramaKey(d.provider, d.dramaId));
      primaryItem = selected[0];
      primaryDramaKey = dramaKeys[0] || '';
      primaryDramaTitle = primaryItem.title;
      primaryDramaUrl = formatted.primaryUrl;
      photoUrl = resolveDigestPhotoUrl(primaryItem, siteOrigin);
      itemsCount = selected.length;

      const collageRes = await buildDigestCollageBuffer(selected, {
        siteOrigin,
        fetchImpl: options.fetchImpl,
      });
      if (collageRes.ok && collageRes.buffer) {
        photoBuffer = collageRes.buffer;
        photoFilename = `layardrama-new-today-${digestDate}.jpg`;
        photoMode = 'collage_1200x630';
        collageMeta = {
          generated: true,
          width: collageRes.width,
          height: collageRes.height,
          postersCount: collageRes.postersCount,
          fallbackUsed: false,
        };
      } else {
        if (collageRes.firstPosterBuffer) {
          photoBuffer = collageRes.firstPosterBuffer;
          photoFilename = `layardrama-poster-${digestDate}.jpg`;
        }
        photoMode = photoUrl || photoBuffer ? 'primary_poster' : 'none';
        collageMeta = {
          generated: false,
          width: COLLAGE_WIDTH,
          height: COLLAGE_HEIGHT,
          postersCount: collageRes.postersCount,
          fallbackUsed: true,
          fallbackReason: collageRes.reason || 'collage_failed_fallback_to_first_poster',
        };
      }
    } else if (slot === '13') {
      const hotRes = await queryHotTodayCandidatesFromDb(digestDate, 10);
      if (!hotRes.ok || hotRes.items.length === 0) {
        const reason = hotRes.reason || 'empty_hot_today';
        console.warn(
          `[TelegramDigest] Skipping slot=13 (${digestDate}): ${reason}`
        );
        if (!dryRun) {
          await recordTelegramDigestLogInDb({
            digestDate,
            slot,
            slotName,
            channelId: channel,
            status: 'skipped',
            errorMessage: reason,
          });
        }
        return {
          ok: true,
          slot,
          slotName,
          digestDate,
          channel,
          sent: false,
          skipped: true,
          dryRun,
          reason,
          messageId: null,
          itemsCount: 0,
        };
      }

      const distinctFromYesterdayAndToday = hotRes.items.find((c) => {
        const key = makeDigestDramaKey(c.provider, c.dramaId);
        return (
          key !== context.yesterdayHotTodayKey &&
          !context.sentDramaKeysTodayFor13And21.has(key)
        );
      });
      const distinctFromYesterday =
        distinctFromYesterdayAndToday ||
        hotRes.items.find(
          (c) =>
            makeDigestDramaKey(c.provider, c.dramaId) !==
            context.yesterdayHotTodayKey
        );
      const chosen = distinctFromYesterday || hotRes.items[0];
      const formatted = formatSlot13Message(chosen, webAppHomeUrl);
      text = formatted.text;
      replyMarkup = formatted.replyMarkup;
      primaryItem = chosen;
      primaryDramaKey = makeDigestDramaKey(chosen.provider, chosen.dramaId);
      primaryDramaTitle = chosen.title;
      primaryDramaUrl = formatted.url;
      photoUrl = resolveDigestPhotoUrl(chosen, siteOrigin);
      photoMode = photoUrl ? 'single_poster' : 'none';
      dramaKeys = [primaryDramaKey];
      itemsCount = 1;
    } else if (slot === '17') {
      const [newRes, weekRes] = await Promise.all([
        queryNewDramasForDigestFromDb(digestDate, 5),
        queryMostWatchedWeekFromDb(digestDate, 5),
      ]);

      if (
        (!newRes.ok && !weekRes.ok) ||
        (newRes.items.length === 0 && weekRes.items.length === 0)
      ) {
        const reason = newRes.reason || weekRes.reason || 'empty_daily_digest';
        console.warn(
          `[TelegramDigest] Skipping slot=17 (${digestDate}): ${reason}`
        );
        if (!dryRun) {
          await recordTelegramDigestLogInDb({
            digestDate,
            slot,
            slotName,
            channelId: channel,
            status: 'skipped',
            errorMessage: reason,
          });
        }
        return {
          ok: true,
          slot,
          slotName,
          digestDate,
          channel,
          sent: false,
          skipped: true,
          dryRun,
          reason,
          messageId: null,
          itemsCount: 0,
        };
      }

      const newItems = newRes.items.slice(0, 5);
      const weekItems = weekRes.items.slice(0, 5);
      // Primary fallback drama is Most Watched #1 this week, falling back to New Today #1
      const bannerItem = weekItems[0] || newItems[0] || null;
      const formatted = formatSlot17Message(
        newItems,
        weekItems,
        dateLabel,
        webAppHomeUrl,
        bannerItem
      );
      text = formatted.text;
      replyMarkup = formatted.replyMarkup;
      dramaKeys = Array.from(
        new Set([
          ...newItems.map((d) => makeDigestDramaKey(d.provider, d.dramaId)),
          ...weekItems.map((d) => makeDigestDramaKey(d.provider, d.dramaId)),
        ])
      );
      primaryItem = bannerItem;
      primaryDramaKey = primaryItem
        ? makeDigestDramaKey(primaryItem.provider, primaryItem.dramaId)
        : '';
      primaryDramaTitle = primaryItem ? primaryItem.title : '';
      primaryDramaUrl = formatted.primaryUrl;
      photoUrl = primaryItem
        ? resolveDigestPhotoUrl(primaryItem, siteOrigin)
        : null;
      itemsCount = newItems.length + weekItems.length;

      const collageItems = selectCollageCandidatesForSlot17(
        newItems,
        weekItems,
        bannerItem
      );
      const collageRes = await buildDigestCollageBuffer(collageItems, {
        siteOrigin,
        fetchImpl: options.fetchImpl,
      });
      if (collageRes.ok && collageRes.buffer) {
        photoBuffer = collageRes.buffer;
        photoFilename = `layardrama-daily-digest-${digestDate}.jpg`;
        photoMode = 'collage_1200x630';
        collageMeta = {
          generated: true,
          width: collageRes.width,
          height: collageRes.height,
          postersCount: collageRes.postersCount,
          fallbackUsed: false,
        };
      } else {
        if (collageRes.firstPosterBuffer) {
          photoBuffer = collageRes.firstPosterBuffer;
          photoFilename = `layardrama-poster-${digestDate}.jpg`;
        }
        photoMode = photoUrl || photoBuffer ? 'primary_poster' : 'none';
        collageMeta = {
          generated: false,
          width: COLLAGE_WIDTH,
          height: COLLAGE_HEIGHT,
          postersCount: collageRes.postersCount,
          fallbackUsed: true,
          fallbackReason:
            collageRes.reason || 'collage_failed_fallback_to_first_poster',
        };
      }
    } else if (slot === '21') {
      const topWeekRes = await queryMostWatchedWeekFromDb(digestDate, 10);
      if (!topWeekRes.ok || topWeekRes.items.length === 0) {
        const reason = topWeekRes.reason || 'empty_night_recommendations';
        console.warn(
          `[TelegramDigest] Skipping slot=21 (${digestDate}): ${reason}`
        );
        if (!dryRun) {
          await recordTelegramDigestLogInDb({
            digestDate,
            slot,
            slotName,
            channelId: channel,
            status: 'skipped',
            errorMessage: reason,
          });
        }
        return {
          ok: true,
          slot,
          slotName,
          digestDate,
          channel,
          sent: false,
          skipped: true,
          dryRun,
          reason,
          messageId: null,
          itemsCount: 0,
        };
      }

      const eligible = topWeekRes.items.filter(
        (c) =>
          !context.sentDramaKeysTodayFor13And21.has(
            makeDigestDramaKey(c.provider, c.dramaId)
          )
      );

      if (eligible.length === 0) {
        const reason = 'all_top10_already_sent_today';
        console.warn(
          `[TelegramDigest] Skipping slot=21 (${digestDate}): ${reason}`
        );
        if (!dryRun) {
          await recordTelegramDigestLogInDb({
            digestDate,
            slot,
            slotName,
            channelId: channel,
            status: 'skipped',
            errorMessage: reason,
          });
        }
        return {
          ok: true,
          slot,
          slotName,
          digestDate,
          channel,
          sent: false,
          skipped: true,
          dryRun,
          reason,
          messageId: null,
          itemsCount: 0,
        };
      }

      const freshFromYesterday = eligible.find(
        (c) =>
          makeDigestDramaKey(c.provider, c.dramaId) !==
          context.yesterdayNightPickKey
      );
      const chosen = freshFromYesterday || eligible[0];
      const formatted = formatSlot21Message(
        chosen,
        webAppHomeUrl,
        spinWebAppUrl
      );
      text = formatted.text;
      replyMarkup = formatted.replyMarkup;
      primaryItem = chosen;
      primaryDramaKey = makeDigestDramaKey(chosen.provider, chosen.dramaId);
      primaryDramaTitle = chosen.title;
      primaryDramaUrl = formatted.url;
      photoUrl = resolveDigestPhotoUrl(chosen, siteOrigin);
      photoMode = photoUrl ? 'single_poster' : 'none';
      dramaKeys = [primaryDramaKey];
      itemsCount = 1;
    }

    if (!text.trim() || itemsCount === 0) {
      const reason = 'empty_message_aborted';
      if (!dryRun) {
        await recordTelegramDigestLogInDb({
          digestDate,
          slot,
          slotName,
          channelId: channel,
          status: 'skipped',
          errorMessage: reason,
        });
      }
      return {
        ok: true,
        slot,
        slotName,
        digestDate,
        channel,
        sent: false,
        skipped: true,
        dryRun,
        reason,
        messageId: null,
        itemsCount: 0,
      };
    }

    const hasPhoto = Boolean(photoBuffer || photoUrl);
    const effectivePhotoUrl =
      photoUrl || (photoBuffer ? 'multipart://collage-1200x630.jpg' : null);

    const primaryDramaInfo = primaryItem
      ? {
          dramaId: primaryItem.dramaId,
          provider: primaryItem.provider,
          title: primaryDramaTitle,
          url: primaryDramaUrl,
          photoUrl: effectivePhotoUrl,
        }
      : null;

    if (dryRun) {
      return {
        ok: true,
        slot,
        slotName,
        digestDate,
        channel,
        sent: false,
        skipped: false,
        dryRun: true,
        sendMethod: hasPhoto ? 'sendPhoto' : 'sendMessage_fallback',
        photoMode,
        ...(collageMeta ? { collage: collageMeta } : {}),
        messageId: null,
        itemsCount,
        photoUrl: effectivePhotoUrl,
        photo_url: effectivePhotoUrl,
        primaryDrama: primaryDramaInfo,
        text,
        ...(replyMarkup ? { replyMarkup } : {}),
      };
    }

    const token = getTelegramBotToken();
    if (!token) {
      const reason = 'missing_telegram_bot_token';
      console.warn(
        `[TelegramDigest] Skipping slot=${slot} (${digestDate}): TELEGRAM_BOT_TOKEN is not configured.`
      );
      await recordTelegramDigestLogInDb({
        digestDate,
        slot,
        slotName,
        channelId: channel,
        status: 'skipped',
        dramaKeys,
        primaryDramaKey,
        primaryDramaTitle,
        messageText: text,
        errorMessage: reason,
      });
      return {
        ok: false,
        slot,
        slotName,
        digestDate,
        channel,
        sent: false,
        skipped: true,
        dryRun: false,
        reason,
        photoMode,
        ...(collageMeta ? { collage: collageMeta } : {}),
        messageId: null,
        itemsCount,
        photoUrl: effectivePhotoUrl,
        photo_url: effectivePhotoUrl,
        primaryDrama: primaryDramaInfo,
      };
    }

    let sendMethod: 'sendPhoto' | 'sendMessage_fallback' =
      'sendMessage_fallback';
    let fallbackReason: string | undefined;
    let sendRes: { ok: boolean; messageId: number | null; error?: string } = {
      ok: false,
      messageId: null,
    };

    if (hasPhoto) {
      let photoSent = false;

      if (photoBuffer) {
        const bufferAttempt = await sendTelegramChannelPhoto({
          token,
          channelId: channel,
          photoBuffer,
          photoFilename,
          caption: text,
          replyMarkup,
          fetchImpl: options.fetchImpl,
        });
        if (bufferAttempt.ok) {
          sendMethod = 'sendPhoto';
          sendRes = bufferAttempt;
          photoSent = true;
        } else {
          fallbackReason = sanitizeDigestErrorText(
            bufferAttempt.error || 'sendPhoto_buffer_failed'
          );
          console.warn(
            `[TelegramDigest] Multipart sendPhoto failed for slot=${slot} (${digestDate}): ${fallbackReason}`
          );
        }
      }

      if (!photoSent && photoUrl) {
        const urlAttempt = await sendTelegramChannelPhoto({
          token,
          channelId: channel,
          photoUrl,
          caption: text,
          replyMarkup,
          fetchImpl: options.fetchImpl,
        });
        if (urlAttempt.ok) {
          sendMethod = 'sendPhoto';
          sendRes = urlAttempt;
          photoSent = true;
          if (photoMode === 'collage_1200x630') {
            photoMode = 'primary_poster';
            if (collageMeta) {
              collageMeta = {
                ...collageMeta,
                fallbackUsed: true,
                fallbackReason,
              };
            }
          }
          fallbackReason = undefined;
        } else {
          fallbackReason = sanitizeDigestErrorText(
            urlAttempt.error || fallbackReason || 'sendPhoto_failed'
          );
        }
      }

      if (!photoSent) {
        console.warn(
          `[TelegramDigest] sendPhoto failed for slot=${slot} (${digestDate}), falling back to sendMessage: ${fallbackReason}`
        );
        sendMethod = 'sendMessage_fallback';
        photoMode = 'none';
        sendRes = await sendTelegramChannelPost({
          token,
          channelId: channel,
          text,
          replyMarkup,
          fetchImpl: options.fetchImpl,
        });
      }
    } else {
      fallbackReason = 'missing_or_invalid_poster';
      console.warn(
        `[TelegramDigest] Poster unavailable for slot=${slot} (${digestDate}), falling back to text-only sendMessage.`
      );
      sendMethod = 'sendMessage_fallback';
      photoMode = 'none';
      sendRes = await sendTelegramChannelPost({
        token,
        channelId: channel,
        text,
        replyMarkup,
        fetchImpl: options.fetchImpl,
      });
    }

    if (!sendRes.ok) {
      const errMsg = sanitizeDigestErrorText(sendRes.error || 'send_failed');
      console.error(
        `[TelegramDigest] Failed slot=${slot} (${slotName}) for ${digestDate} -> ${channel}: ${errMsg}`
      );
      await recordTelegramDigestLogInDb({
        digestDate,
        slot,
        slotName,
        channelId: channel,
        status: 'failed',
        dramaKeys,
        primaryDramaKey,
        primaryDramaTitle,
        messageText: text,
        errorMessage: fallbackReason
          ? `photo_fallback=${fallbackReason}; text_err=${errMsg}`
          : errMsg,
      });
      return {
        ok: false,
        slot,
        slotName,
        digestDate,
        channel,
        sent: false,
        skipped: false,
        dryRun: false,
        sendMethod,
        photoMode,
        ...(collageMeta ? { collage: collageMeta } : {}),
        ...(fallbackReason ? { fallbackReason } : {}),
        reason: errMsg,
        messageId: null,
        itemsCount,
        photoUrl: effectivePhotoUrl,
        photo_url: effectivePhotoUrl,
        primaryDrama: primaryDramaInfo,
      };
    }

    const logRes = await recordTelegramDigestLogInDb({
      digestDate,
      slot,
      slotName,
      channelId: channel,
      status: 'sent',
      dramaKeys,
      primaryDramaKey,
      primaryDramaTitle,
      messageId: sendRes.messageId,
      messageText: text,
      ...(fallbackReason
        ? { errorMessage: `photo_fallback: ${fallbackReason}` }
        : {}),
    });

    console.log(
      `[TelegramDigest] Sent slot=${slot} (${slotName}) via ${sendMethod} for ${digestDate} -> ${channel} (message_id=${sendRes.messageId ?? 'unknown'}, items=${itemsCount}${fallbackReason ? `, fallback=${fallbackReason}` : ''})`
    );

    return {
      ok: true,
      slot,
      slotName,
      digestDate,
      channel,
      sent: true,
      skipped: false,
      dryRun: false,
      sendMethod,
      photoMode,
      ...(collageMeta ? { collage: collageMeta } : {}),
      ...(fallbackReason ? { fallbackReason } : {}),
      ...(logRes.duplicateSent
        ? { reason: 'concurrent_log_already_recorded' }
        : {}),
      messageId: sendRes.messageId,
      itemsCount,
      photoUrl: sendMethod === 'sendPhoto' ? effectivePhotoUrl : null,
      photo_url: sendMethod === 'sendPhoto' ? effectivePhotoUrl : null,
      primaryDrama: primaryDramaInfo,
      text,
      ...(replyMarkup ? { replyMarkup } : {}),
    };
  } finally {
    if (!dryRun) {
      inFlightDigestKeys.delete(lockKey);
    }
  }
}
