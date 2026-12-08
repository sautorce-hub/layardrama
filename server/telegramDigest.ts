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

export interface TelegramInlineKeyboardButton {
  text: string;
  url: string;
}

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
  '16': 'Daily Digest',
  '19': 'Rekomendasi Malam',
};

const TELEGRAM_SEND_TIMEOUT_MS = 12_000;
const MAX_TELEGRAM_RETRIES = 2;
const MAX_PHOTO_CAPTION_LENGTH = 900;
const MAX_SYNOPSIS_LENGTH = 250;
const DEFAULT_DIGEST_BOT_USERNAME = 'layardramaapp_bot';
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
  if (s === '09' || s === '9' || s === '09:00' || s === '09.00' || s === 'new_today' || s === 'new-today') {
    return '09';
  }
  if (s === '13' || s === '13:00' || s === '13.00' || s === 'hot_today' || s === 'hot-today') {
    return '13';
  }
  if (s === '16' || s === '16:00' || s === '16.00' || s === 'daily_digest' || s === 'daily-digest') {
    return '16';
  }
  if (
    s === '19' ||
    s === '19:00' ||
    s === '19.00' ||
    s === 'rekomendasi_malam' ||
    s === 'rekomendasi-malam' ||
    s === 'night_pick' ||
    s === 'tonight'
  ) {
    return '19';
  }
  return null;
}

export function resolveCurrentWibDigestSlot(now: Date = new Date()): TelegramDigestSlot | null {
  try {
    const hourStr = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      hour12: false,
    }).format(now);
    const hour = Number(hourStr);
    if (!Number.isFinite(hour)) return null;
    if (hour >= 8 && hour <= 11) return '09';
    if (hour >= 12 && hour <= 14) return '13';
    if (hour >= 15 && hour <= 17) return '16';
    if (hour >= 18 && hour <= 23) return '19';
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

export function resolveDigestSpinMiniAppUrl(): string {
  const explicitUrl = (
    process.env.TELEGRAM_SPIN_URL ||
    process.env.TELEGRAM_MINI_APP_URL ||
    ''
  ).trim();
  if (explicitUrl && /^https?:\/\//i.test(explicitUrl)) {
    return explicitUrl.replace(/^http:\/\//i, 'https://');
  }

  const rawBot = (
    process.env.TELEGRAM_DIGEST_BOT_USERNAME ||
    process.env.TELEGRAM_BOT_USERNAME ||
    process.env.VITE_TELEGRAM_BOT_USERNAME ||
    DEFAULT_DIGEST_BOT_USERNAME
  )
    .trim()
    .replace(/^@+/, '');
  const botUsername = rawBot || DEFAULT_DIGEST_BOT_USERNAME;
  return `https://t.me/${botUsername}?startapp=spin`;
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
  if (/[\s<>\\"]/.test(parsedStr)) {
    return null;
  }

  // Allow site-hosted OG or asset URLs on cleanSite
  const siteHost = new URL(cleanSite).hostname.toLowerCase();
  const isSiteHosted = parsed.hostname.toLowerCase() === siteHost;
  if (isSiteHosted && parsed.pathname.startsWith('/api/og')) {
    return `https://${parsed.host}${parsed.pathname}${parsed.search}`;
  }

  if (classifyPosterUrl(parsedStr) !== 'valid') {
    return null;
  }

  // Telegram requires public HTTPS URLs; route plain HTTP, HEIC, or hotlink-protected CDNs through /api/og
  if (
    parsed.protocol === 'http:' ||
    needsBrowserPosterProxy(parsedStr, item.provider)
  ) {
    return `${cleanSite}/api/og?url=${encodeURIComponent(parsedStr)}`;
  }

  return parsedStr;
}

export function buildDramaChannelUrl(
  item: Pick<DigestDramaCandidate, 'dramaId' | 'provider' | 'slug' | 'title'>,
  siteOrigin = resolveDigestSiteOrigin()
): string {
  const provSlug = getProviderRouteSlug(item.provider);
  const canonicalSlug = resolveCanonicalDramaSlug({
    title: item.title,
    slug: item.slug,
    bookId: item.dramaId,
    provider: item.provider,
  });
  return `${siteOrigin}/${provSlug}/detail/${encodeURIComponent(canonicalSlug)}`;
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
  const clean = (genres || []).map((g) => String(g || '').trim()).filter(Boolean).slice(0, 3);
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
  const base = (wordTrimmed.length >= Math.floor(budget * 0.45) ? wordTrimmed : sliced)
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
  const maxChars = Math.max(60, Math.min(MAX_SYNOPSIS_LENGTH, options.maxChars ?? MAX_SYNOPSIS_LENGTH));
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
    typeof item.rating === 'number' && Number.isFinite(item.rating) && item.rating > 0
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
  siteOrigin: string
): {
  text: string;
  replyMarkup: TelegramInlineKeyboardMarkup;
  primaryUrl: string;
} {
  const primary = items[0];
  const primaryUrl = buildDramaChannelUrl(primary, siteOrigin);

  const renderLines = (withMeta: boolean, maxTitleChars: number | null): string => {
    const listLines = items.slice(0, 5).map((item, idx) => {
      const url = buildDramaChannelUrl(item, siteOrigin);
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
        [{ text: '▶️ Watch EP.1', url: primaryUrl }],
        [{ text: '🎬 Lihat Semua Drama', url: `${siteOrigin}/` }],
      ],
    },
  };
}

function formatSlot13Message(
  item: DigestDramaCandidate,
  siteOrigin: string
): { text: string; replyMarkup: TelegramInlineKeyboardMarkup; url: string } {
  const url = buildDramaChannelUrl(item, siteOrigin);
  const episodes = Math.max(1, Math.floor(Number(item.chapterCount) || 1));

  let viewsLine: string | null = null;
  if (item.dailyViews > 0) {
    viewsLine = `👁 ${escapeTelegramDigestHtml(item.dailyViews.toLocaleString('id-ID'))} ditonton hari ini`;
  } else if (item.weeklyViews > 0 || item.totalViews > 0) {
    const v = item.weeklyViews > 0 ? item.weeklyViews : item.totalViews;
    viewsLine = `👁 ${escapeTelegramDigestHtml(v.toLocaleString('id-ID'))} ditonton minggu ini`;
  }

  const text = fitSingleSpotlightCaption({
    headerLine: `🔥 Hot today: <b>${escapeTelegramDigestHtml(item.title)}</b>`,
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
        [{ text: '▶️ Watch EP.1', url }],
        [{ text: '🎬 Lihat Semua Drama', url: `${siteOrigin}/` }],
      ],
    },
  };
}

function formatSlot16Message(
  newItems: DigestDramaCandidate[],
  mostWatchedItems: DigestDramaCandidate[],
  dateLabel: string,
  siteOrigin: string,
  bannerItem: DigestDramaCandidate | null
): {
  text: string;
  replyMarkup?: TelegramInlineKeyboardMarkup;
  primaryUrl: string;
} {
  const primaryUrl = bannerItem
    ? buildDramaChannelUrl(bannerItem, siteOrigin)
    : `${siteOrigin}/`;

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
        const url = buildDramaChannelUrl(item, siteOrigin);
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
        const url = buildDramaChannelUrl(item, siteOrigin);
        const rawTitle = maxTitleChars
          ? truncateAtWordBoundary(item.title, maxTitleChars)
          : item.title;
        const views = Math.max(0, item.weeklyViews || item.totalViews || item.dailyViews || 0);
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
        [{ text: '▶️ Watch EP.1', url: primaryUrl }],
        [{ text: '🎬 Lihat Semua Drama', url: `${siteOrigin}/` }],
      ],
    },
  };
}

function formatSlot19Message(
  item: DigestDramaCandidate,
  siteOrigin: string,
  spinMiniAppUrl: string
): { text: string; replyMarkup: TelegramInlineKeyboardMarkup; url: string } {
  const url = buildDramaChannelUrl(item, siteOrigin);
  const episodes = Math.max(1, Math.floor(Number(item.chapterCount) || 1));

  const views = Math.max(0, item.weeklyViews || item.totalViews || item.dailyViews || 0);
  const viewsLine =
    views > 0
      ? `👁 ${escapeTelegramDigestHtml(views.toLocaleString('id-ID'))} ditonton minggu ini`
      : null;

  const text = fitSingleSpotlightCaption({
    headerLine: `🌙 Nonton malam ini: <b>${escapeTelegramDigestHtml(item.title)}</b>`,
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
        [{ text: '▶️ Watch EP.1', url }],
        [
          { text: '🎬 Lihat Semua Drama', url: `${siteOrigin}/` },
          { text: '🎁 Spin GRAM Gratis', url: spinMiniAppUrl },
        ],
      ],
    },
  };
}

async function sendTelegramApiRequest(params: {
  token: string;
  method: 'sendMessage' | 'sendPhoto';
  payload: Record<string, unknown>;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; messageId: number | null; error?: string }> {
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return { ok: false, messageId: null, error: 'fetch_unavailable' };
  }

  const endpoint = `https://api.telegram.org/bot${encodeURIComponent(params.token)}/${params.method}`;
  const body = JSON.stringify(params.payload);

  let lastError = `Telegram ${params.method} failed`;
  for (let attempt = 0; attempt <= MAX_TELEGRAM_RETRIES; attempt += 1) {
    try {
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(TELEGRAM_SEND_TIMEOUT_MS),
      });

      const rawText = await res.text().catch(() => '');
      type TelegramSendApiResponse = {
        ok?: boolean;
        description?: string;
        parameters?: { retry_after?: number };
        result?: { message_id?: number };
      };
      let parsed: TelegramSendApiResponse | null = null;
      try {
        parsed = rawText ? (JSON.parse(rawText) as TelegramSendApiResponse) : null;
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

      if (res.status >= 500 && res.status <= 599 && attempt < MAX_TELEGRAM_RETRIES) {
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
  photoUrl: string;
  caption: string;
  replyMarkup?: TelegramInlineKeyboardMarkup;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; messageId: number | null; error?: string }> {
  return sendTelegramApiRequest({
    token: params.token,
    method: 'sendPhoto',
    payload: {
      chat_id: params.channelId,
      photo: params.photoUrl,
      caption: params.caption,
      parse_mode: 'HTML',
      ...(params.replyMarkup ? { reply_markup: params.replyMarkup } : {}),
    },
    fetchImpl: params.fetchImpl,
  });
}

export async function runTelegramDailyDigest(
  options: TelegramDigestRunOptions = {}
): Promise<TelegramDigestRunResult> {
  const now = options.now ?? new Date();
  const digestDate = getJakartaDateKey(now);
  const yesterdayDate = getJakartaDateKey(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  const dateLabel = formatDigestDateLabel(now);
  const channel = (options.channelId || getTelegramDigestChannel()).trim() || '@LayarDramaChannel';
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
    const context = await getTelegramDigestContextFromDb(digestDate, yesterdayDate);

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
    const spinMiniAppUrl = resolveDigestSpinMiniAppUrl();
    let text = '';
    let replyMarkup: TelegramInlineKeyboardMarkup | undefined;
    let dramaKeys: string[] = [];
    let primaryDramaKey = '';
    let primaryDramaTitle = '';
    let primaryDramaUrl = '';
    let primaryItem: DigestDramaCandidate | null = null;
    let photoUrl: string | null = null;
    let itemsCount = 0;

    if (slot === '09') {
      const newRes = await queryNewDramasForDigestFromDb(digestDate, 5);
      if (!newRes.ok || newRes.items.length === 0) {
        const reason = newRes.reason || 'empty_new_dramas';
        console.warn(`[TelegramDigest] Skipping slot=09 (${digestDate}): ${reason}`);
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
      const formatted = formatSlot09Message(selected, dateLabel, siteOrigin);
      text = formatted.text;
      replyMarkup = formatted.replyMarkup;
      dramaKeys = selected.map((d) => makeDigestDramaKey(d.provider, d.dramaId));
      primaryItem = selected[0];
      primaryDramaKey = dramaKeys[0] || '';
      primaryDramaTitle = primaryItem.title;
      primaryDramaUrl = formatted.primaryUrl;
      photoUrl = resolveDigestPhotoUrl(primaryItem, siteOrigin);
      itemsCount = selected.length;
    } else if (slot === '13') {
      const hotRes = await queryHotTodayCandidatesFromDb(digestDate, 10);
      if (!hotRes.ok || hotRes.items.length === 0) {
        const reason = hotRes.reason || 'empty_hot_today';
        console.warn(`[TelegramDigest] Skipping slot=13 (${digestDate}): ${reason}`);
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
          !context.sentDramaKeysTodayFor13And19.has(key)
        );
      });
      const distinctFromYesterday =
        distinctFromYesterdayAndToday ||
        hotRes.items.find(
          (c) => makeDigestDramaKey(c.provider, c.dramaId) !== context.yesterdayHotTodayKey
        );
      const chosen = distinctFromYesterday || hotRes.items[0];
      const formatted = formatSlot13Message(chosen, siteOrigin);
      text = formatted.text;
      replyMarkup = formatted.replyMarkup;
      primaryItem = chosen;
      primaryDramaKey = makeDigestDramaKey(chosen.provider, chosen.dramaId);
      primaryDramaTitle = chosen.title;
      primaryDramaUrl = formatted.url;
      photoUrl = resolveDigestPhotoUrl(chosen, siteOrigin);
      dramaKeys = [primaryDramaKey];
      itemsCount = 1;
    } else if (slot === '16') {
      const [newRes, weekRes] = await Promise.all([
        queryNewDramasForDigestFromDb(digestDate, 5),
        queryMostWatchedWeekFromDb(digestDate, 5),
      ]);

      if ((!newRes.ok && !weekRes.ok) || (newRes.items.length === 0 && weekRes.items.length === 0)) {
        const reason = newRes.reason || weekRes.reason || 'empty_daily_digest';
        console.warn(`[TelegramDigest] Skipping slot=16 (${digestDate}): ${reason}`);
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
      // Banner uses Hot Today / Most Watched #1 drama this week, falling back to New Today #1
      const bannerItem = weekItems[0] || newItems[0] || null;
      const formatted = formatSlot16Message(
        newItems,
        weekItems,
        dateLabel,
        siteOrigin,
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
      primaryDramaKey = primaryItem ? makeDigestDramaKey(primaryItem.provider, primaryItem.dramaId) : '';
      primaryDramaTitle = primaryItem ? primaryItem.title : '';
      primaryDramaUrl = formatted.primaryUrl;
      photoUrl = primaryItem ? resolveDigestPhotoUrl(primaryItem, siteOrigin) : null;
      itemsCount = newItems.length + weekItems.length;
    } else if (slot === '19') {
      const topWeekRes = await queryMostWatchedWeekFromDb(digestDate, 10);
      if (!topWeekRes.ok || topWeekRes.items.length === 0) {
        const reason = topWeekRes.reason || 'empty_night_recommendations';
        console.warn(`[TelegramDigest] Skipping slot=19 (${digestDate}): ${reason}`);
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
        (c) => !context.sentDramaKeysTodayFor13And19.has(makeDigestDramaKey(c.provider, c.dramaId))
      );

      if (eligible.length === 0) {
        const reason = 'all_top10_already_sent_today';
        console.warn(`[TelegramDigest] Skipping slot=19 (${digestDate}): ${reason}`);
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
        (c) => makeDigestDramaKey(c.provider, c.dramaId) !== context.yesterdayNightPickKey
      );
      const chosen = freshFromYesterday || eligible[0];
      const formatted = formatSlot19Message(chosen, siteOrigin, spinMiniAppUrl);
      text = formatted.text;
      replyMarkup = formatted.replyMarkup;
      primaryItem = chosen;
      primaryDramaKey = makeDigestDramaKey(chosen.provider, chosen.dramaId);
      primaryDramaTitle = chosen.title;
      primaryDramaUrl = formatted.url;
      photoUrl = resolveDigestPhotoUrl(chosen, siteOrigin);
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

    const primaryDramaInfo = primaryItem
      ? {
          dramaId: primaryItem.dramaId,
          provider: primaryItem.provider,
          title: primaryDramaTitle,
          url: primaryDramaUrl,
          photoUrl,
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
        sendMethod: photoUrl ? 'sendPhoto' : 'sendMessage_fallback',
        messageId: null,
        itemsCount,
        photoUrl,
        photo_url: photoUrl,
        primaryDrama: primaryDramaInfo,
        text,
        ...(replyMarkup ? { replyMarkup } : {}),
      };
    }

    const token = getTelegramBotToken();
    if (!token) {
      const reason = 'missing_telegram_bot_token';
      console.warn(`[TelegramDigest] Skipping slot=${slot} (${digestDate}): TELEGRAM_BOT_TOKEN is not configured.`);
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
        messageId: null,
        itemsCount,
        photoUrl,
        photo_url: photoUrl,
        primaryDrama: primaryDramaInfo,
      };
    }

    let sendMethod: 'sendPhoto' | 'sendMessage_fallback' = 'sendMessage_fallback';
    let fallbackReason: string | undefined;
    let sendRes: { ok: boolean; messageId: number | null; error?: string };

    if (photoUrl) {
      const photoAttempt = await sendTelegramChannelPhoto({
        token,
        channelId: channel,
        photoUrl,
        caption: text,
        replyMarkup,
        fetchImpl: options.fetchImpl,
      });

      if (photoAttempt.ok) {
        sendMethod = 'sendPhoto';
        sendRes = photoAttempt;
      } else {
        fallbackReason = sanitizeDigestErrorText(
          photoAttempt.error || 'sendPhoto_failed'
        );
        console.warn(
          `[TelegramDigest] sendPhoto failed for slot=${slot} (${digestDate}), falling back to sendMessage: ${fallbackReason}`
        );
        sendMethod = 'sendMessage_fallback';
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
        ...(fallbackReason ? { fallbackReason } : {}),
        reason: errMsg,
        messageId: null,
        itemsCount,
        photoUrl,
        photo_url: photoUrl,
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
      ...(fallbackReason ? { errorMessage: `photo_fallback: ${fallbackReason}` } : {}),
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
      ...(fallbackReason ? { fallbackReason } : {}),
      ...(logRes.duplicateSent ? { reason: 'concurrent_log_already_recorded' } : {}),
      messageId: sendRes.messageId,
      itemsCount,
      photoUrl: sendMethod === 'sendPhoto' ? photoUrl : null,
      photo_url: sendMethod === 'sendPhoto' ? photoUrl : null,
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
