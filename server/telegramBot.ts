import crypto from 'node:crypto';
import {
  getConfiguredSiteUrl,
  getTelegramBotToken,
  getTelegramBotUsername,
} from './config.ts';
import {
  getJakartaDateKey,
  queryHotTodayCandidatesFromDb,
  type DigestDramaCandidate,
} from './db.ts';
import { peekCachedHomeDataForSsr, type CachedDramaItem } from './homeCache.ts';
import {
  buildDigestCollageBuffer,
  resolveDigestMiniAppHomeUrl,
  resolveDigestPhotoUrl,
} from './telegramDigest.ts';
import { DEFAULT_SITE_ORIGIN } from '../src/i18n/helpers.ts';

export interface TelegramUpdateUser {
  id?: number | string;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

export interface TelegramUpdateChat {
  id?: number | string;
  type?: string;
  username?: string;
  first_name?: string;
  last_name?: string;
}

export interface TelegramUpdateMessage {
  message_id?: number;
  date?: number;
  chat?: TelegramUpdateChat;
  from?: TelegramUpdateUser;
  text?: string;
}

export interface TelegramWebhookUpdate {
  update_id?: number;
  message?: TelegramUpdateMessage;
}

export type BotInlineKeyboardButton =
  | {
      text: string;
      web_app: { url: string };
    }
  | {
      text: string;
      url: string;
    };

export interface BotInlineKeyboardMarkup {
  inline_keyboard: Array<Array<BotInlineKeyboardButton>>;
}

export type BotWebAppReplyMarkup = BotInlineKeyboardMarkup;

export interface BotStartReplyPayload {
  chat_id: number | string;
  text: string;
  parse_mode: 'HTML';
  disable_web_page_preview: boolean;
  reply_markup: BotInlineKeyboardMarkup;
}

export interface BotStartPhotoPayload {
  chat_id: number | string;
  photo?: string;
  caption: string;
  parse_mode: 'HTML';
  reply_markup: BotInlineKeyboardMarkup;
}

export interface HandleTelegramBotUpdateResult {
  ok: boolean;
  handled: boolean;
  reason?: string;
  chatId?: number | string;
  startParam?: string;
  webAppUrl?: string;
  deliveryMethod?: 'sendPhoto' | 'sendMessage';
  messageId?: number | null;
}

const DEFAULT_PUBLIC_BOT_USERNAME = 'layardramaapp_bot';
const TELEGRAM_BOT_TIMEOUT_MS = 10_000;
const MAX_TELEGRAM_BOT_RETRIES = 2;
const MAX_PROCESSED_UPDATE_IDS = 2000;
const MAX_BOT_START_CAPTION_CHARS = 950;
const START_BANNER_CACHE_TTL_MS = 5 * 60 * 1000;
const START_BANNER_EMPTY_CACHE_TTL_MS = 60 * 1000;
const processedUpdateIds = new Set<number>();

interface CachedStartBannerAssets {
  siteOrigin: string;
  candidates: DigestDramaCandidate[];
  primaryDrama: DigestDramaCandidate | null;
  photoBuffer: Buffer | null;
  photoFilename: string;
  photoUrl: string | null;
  expiresAt: number;
}

let cachedStartBanner: CachedStartBannerAssets | null = null;

export function _clearProcessedBotUpdatesForTest(): void {
  processedUpdateIds.clear();
}

export function _clearStartBannerCacheForTest(): void {
  cachedStartBanner = null;
}

function escapeBotHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sanitizeBotLogText(raw: unknown): string {
  let text = String(raw ?? '')
    .replace(/bot\d+:[A-Za-z0-9_-]{8,}/gi, 'bot[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) text = 'Unknown Telegram bot error';
  if (text.length > 420) {
    text = `${text.slice(0, 417)}...`;
  }
  return text;
}

function isLocalOrPrivateHost(hostname: string): boolean {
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
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

export function resolveBotWebAppOrigin(): string {
  const configured = getConfiguredSiteUrl();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (!isLocalOrPrivateHost(parsed.hostname)) {
        return `${parsed.protocol === 'http:' ? 'https:' : parsed.protocol}//${parsed.host}`;
      }
    } catch {
      // Fall back to default site origin
    }
  }
  return DEFAULT_SITE_ORIGIN;
}

export function resolveTelegramWebhookSecret(token?: string): string {
  const explicit = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
  if (explicit && /^[A-Za-z0-9_-]{1,256}$/.test(explicit)) {
    return explicit;
  }
  const resolvedToken = (token ?? getTelegramBotToken()).trim();
  if (!resolvedToken) return '';
  return crypto
    .createHmac('sha256', resolvedToken)
    .update('layardrama-telegram-webhook-v1')
    .digest('hex')
    .slice(0, 48);
}

export function verifyTelegramWebhookSecretHeader(
  headerValue: string | undefined,
  token?: string
): boolean {
  const expected = resolveTelegramWebhookSecret(token);
  const actual = (headerValue || '').trim();
  if (!expected || !actual) return false;
  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(actual, 'utf8');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function parseBotStartCommand(text: unknown): {
  isStart: boolean;
  startParam: string;
} {
  if (typeof text !== 'string') {
    return { isStart: false, startParam: '' };
  }
  const trimmed = text.trim();
  if (!trimmed) {
    return { isStart: false, startParam: '' };
  }
  const match = /^\/start(?:@([A-Za-z0-9_]+))?(?:\s+([\s\S]+))?$/i.exec(trimmed);
  if (!match) {
    return { isStart: false, startParam: '' };
  }

  const mentionedBot = (match[1] || '').trim().toLowerCase();
  if (mentionedBot) {
    const allowedBots = new Set(
      [
        DEFAULT_PUBLIC_BOT_USERNAME,
        getTelegramBotUsername(),
        (process.env.TELEGRAM_DIGEST_BOT_USERNAME || '').trim().replace(/^@+/, ''),
      ]
        .map((b) => b.toLowerCase())
        .filter(Boolean)
    );
    if (!allowedBots.has(mentionedBot)) {
      return { isStart: false, startParam: '' };
    }
  }

  const rawArg = (match[2] || '').trim();
  if (!rawArg) {
    return { isStart: true, startParam: '' };
  }
  const firstToken = rawArg
    .split(/\s+/)[0]
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, 256);

  return { isStart: true, startParam: firstToken };
}

export function buildBotStartWebAppUrl(
  startParam: string,
  webOrigin?: string
): string {
  const origin = (webOrigin || resolveBotWebAppOrigin()).replace(/\/+$/, '');
  const cleanParam = (startParam || '').trim();
  if (!cleanParam) {
    return `${origin}/`;
  }
  return `${origin}/?startapp=${encodeURIComponent(cleanParam)}`;
}

export function buildBotStartReplyMarkup(
  startParam: string,
  webOrigin?: string
): BotInlineKeyboardMarkup {
  const cleanParam = (startParam || '').trim();
  const webAppUrl = buildBotStartWebAppUrl(cleanParam, webOrigin);
  const miniAppBase = resolveDigestMiniAppHomeUrl().replace(/\/+$/, '');

  return {
    inline_keyboard: [
      [
        {
          text: '▶️ Buka & Tonton',
          web_app: { url: webAppUrl },
        },
      ],
      [
        {
          text: '🔥 Trending',
          url: `${miniAppBase}?startapp=trending`,
        },
        {
          text: '🆕 Drama Baru',
          url: `${miniAppBase}?startapp=new`,
        },
      ],
      [
        {
          text: '🎁 Spin GRAM',
          url: `${miniAppBase}?startapp=spin`,
        },
      ],
    ],
  };
}

function cleanSingleLineBotText(raw: unknown, maxLen: number): string {
  const normalized = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return '';
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function formatBotTrendingLine(
  drama: Pick<DigestDramaCandidate, 'title' | 'genres' | 'chapterCount'> | null | undefined,
  maxTitleChars = 72
): string {
  if (!drama) return '';
  const cleanTitle = cleanSingleLineBotText(drama.title, maxTitleChars);
  if (!cleanTitle) return '';

  const genreParts = Array.isArray(drama.genres)
    ? drama.genres
        .map((g) => cleanSingleLineBotText(g, 24))
        .filter(Boolean)
        .slice(0, 2)
    : [];
  const genreText = genreParts.length > 0 ? escapeBotHtml(genreParts.join(', ')) : '';
  const epCount =
    typeof drama.chapterCount === 'number' && Number.isFinite(drama.chapterCount) && drama.chapterCount > 0
      ? Math.round(drama.chapterCount)
      : 0;
  const episodeText = epCount > 0 ? `${epCount} episode` : '';

  let line = `🔥 Trending hari ini: <b>${escapeBotHtml(cleanTitle)}</b>`;
  if (genreText && episodeText) {
    line += ` — ${genreText} · ${episodeText}`;
  } else if (genreText) {
    line += ` — ${genreText}`;
  } else if (episodeText) {
    line += ` · ${episodeText}`;
  }
  return line;
}

export function buildBotStartCaption(params: {
  firstName?: string;
  trendingDrama?: Pick<DigestDramaCandidate, 'title' | 'genres' | 'chapterCount'> | null;
}): string {
  const cleanFirstName = cleanSingleLineBotText(params.firstName, 48);
  const greetingLine = cleanFirstName
    ? `👋 Selamat datang, <b>${escapeBotHtml(cleanFirstName)}</b>!`
    : '👋 Selamat datang!';

  const assemble = (titleCap: number): string => {
    const lines = [
      '✨ <b>LAYARDRAMA</b> ✨',
      greetingLine,
      '🎬 Nonton drama pendek sub Indo gratis, update episode terbaru setiap hari.',
    ];
    const trendingLine = formatBotTrendingLine(params.trendingDrama, titleCap);
    if (trendingLine) {
      lines.push(trendingLine);
    }
    lines.push(
      '🎁 Spin GRAM gratis setiap hari &amp; undang teman dapat spin tambahan.',
      '👇 Klik tombol di bawah untuk mulai nonton.'
    );
    return lines.join('\n');
  };

  let caption = assemble(72);
  if (caption.length > MAX_BOT_START_CAPTION_CHARS) {
    caption = assemble(36);
  }
  if (caption.length > MAX_BOT_START_CAPTION_CHARS) {
    const linesWithoutTrending = [
      '✨ <b>LAYARDRAMA</b> ✨',
      greetingLine,
      '🎬 Nonton drama pendek sub Indo gratis, update episode terbaru setiap hari.',
      '🎁 Spin GRAM gratis setiap hari &amp; undang teman dapat spin tambahan.',
      '👇 Klik tombol di bawah untuk mulai nonton.',
    ];
    caption = linesWithoutTrending.join('\n');
  }
  return caption;
}

export function buildBotStartReplyPayload(params: {
  chatId: number | string;
  firstName?: string;
  startParam: string;
  webOrigin?: string;
  trendingDrama?: Pick<DigestDramaCandidate, 'title' | 'genres' | 'chapterCount'> | null;
}): BotStartReplyPayload {
  return {
    chat_id: params.chatId,
    text: buildBotStartCaption({
      firstName: params.firstName,
      trendingDrama: params.trendingDrama,
    }),
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    reply_markup: buildBotStartReplyMarkup(params.startParam, params.webOrigin),
  };
}

function mapCachedDramaItemToCandidate(item: CachedDramaItem): DigestDramaCandidate | null {
  const dramaId = String(item.bookId || item.id || '').trim();
  const provider = String(item.provider || '').trim();
  const title = String(item.title || '').trim();
  if (!dramaId || !provider || !title) return null;

  return {
    dramaId,
    provider,
    slug: String(item.slug || '').trim(),
    title,
    description: String(item.description || '').trim(),
    cover: String(item.cover || '').trim(),
    rating: typeof item.rating === 'number' && Number.isFinite(item.rating) ? item.rating : null,
    chapterCount: Number(item.chapterCount || item.episodes || 0) || 0,
    genres: Array.isArray(item.tags) ? item.tags.map((t) => String(t || '').trim()).filter(Boolean) : [],
    popularityScore: 0,
    dailyViews: Number(item.dailyViews || 0) || 0,
    weeklyViews: 0,
    totalViews: Number(item.totalViews || 0) || 0,
    updatedAtMs: 0,
    createdAtMs: 0,
  };
}

async function resolveHotStartCandidates(limit = 5): Promise<DigestDramaCandidate[]> {
  try {
    const dbRes = await queryHotTodayCandidatesFromDb(getJakartaDateKey(), limit);
    if (dbRes.ok && dbRes.items.length > 0) {
      return dbRes.items.slice(0, limit);
    }
  } catch {
    // Fall back to cached home data when DB is unavailable
  }

  try {
    const cachedHome = await peekCachedHomeDataForSsr('id', 'all');
    if (cachedHome) {
      const merged = [
        ...(cachedHome.trendingTop || []),
        ...(cachedHome.hotReleases || []),
        ...(cachedHome.heroSpotlights || []),
        ...(cachedHome.catalogGrid || []),
      ];
      const deduped: DigestDramaCandidate[] = [];
      const seen = new Set<string>();
      for (const rawItem of merged) {
        const mapped = mapCachedDramaItemToCandidate(rawItem);
        if (!mapped) continue;
        const key = `${mapped.provider.toLowerCase()}:${mapped.dramaId.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        deduped.push(mapped);
        if (deduped.length >= limit) break;
      }
      if (deduped.length > 0) {
        return deduped;
      }
    }
  } catch {
    // Ignore cache read failures so /start never stalls
  }

  return [];
}

async function resolveBotStartBannerAssets(options?: {
  siteOrigin?: string;
  fetchImpl?: typeof fetch;
  candidates?: DigestDramaCandidate[];
  bypassBannerCache?: boolean;
}): Promise<{
  primaryDrama: DigestDramaCandidate | null;
  photoBuffer: Buffer | null;
  photoFilename: string;
  photoUrl: string | null;
}> {
  const siteOrigin = (options?.siteOrigin || resolveBotWebAppOrigin()).replace(/\/+$/, '');
  const hasExplicitOverrides =
    Array.isArray(options?.candidates) ||
    typeof options?.fetchImpl === 'function' ||
    options?.bypassBannerCache === true;

  if (
    !hasExplicitOverrides &&
    cachedStartBanner &&
    cachedStartBanner.siteOrigin === siteOrigin &&
    cachedStartBanner.expiresAt > Date.now()
  ) {
    return {
      primaryDrama: cachedStartBanner.primaryDrama,
      photoBuffer: cachedStartBanner.photoBuffer,
      photoFilename: cachedStartBanner.photoFilename,
      photoUrl: cachedStartBanner.photoUrl,
    };
  }

  const candidates = Array.isArray(options?.candidates)
    ? options.candidates.slice(0, 5)
    : await resolveHotStartCandidates(5);
  const primaryDrama = candidates[0] ?? null;

  let photoBuffer: Buffer | null = null;
  let photoFilename = 'layardrama-banner.jpg';

  if (candidates.length > 0) {
    try {
      const collageRes = await buildDigestCollageBuffer(candidates, {
        siteOrigin,
        fetchImpl: options?.fetchImpl,
      });
      if (collageRes.ok && collageRes.buffer) {
        photoBuffer = collageRes.buffer;
        photoFilename = 'layardrama-collage.jpg';
      } else if (collageRes.firstPosterBuffer) {
        photoBuffer = collageRes.firstPosterBuffer;
        photoFilename = 'layardrama-poster.jpg';
      }
    } catch {
      photoBuffer = null;
    }
  }

  let photoUrl: string | null = null;
  if (primaryDrama) {
    try {
      photoUrl = resolveDigestPhotoUrl(primaryDrama, siteOrigin);
    } catch {
      photoUrl = null;
    }
  }

  if (!hasExplicitOverrides) {
    const hasBannerMedia = Boolean(photoBuffer || photoUrl);
    cachedStartBanner = {
      siteOrigin,
      candidates,
      primaryDrama,
      photoBuffer,
      photoFilename,
      photoUrl,
      expiresAt:
        Date.now() +
        (hasBannerMedia ? START_BANNER_CACHE_TTL_MS : START_BANNER_EMPTY_CACHE_TTL_MS),
    };
  }

  return {
    primaryDrama,
    photoBuffer,
    photoFilename,
    photoUrl,
  };
}

async function callTelegramBotApi<T = unknown>(params: {
  token: string;
  method: string;
  body?: Record<string, unknown>;
  photoBuffer?: Buffer;
  photoFilename?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; result?: T; error?: string }> {
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return { ok: false, error: 'fetch_unavailable' };
  }

  const endpoint = `https://api.telegram.org/bot${encodeURIComponent(params.token)}/${params.method}`;
  let lastError = `Telegram ${params.method} failed`;

  const buildRequestInit = (): RequestInit => {
    if (params.method === 'sendPhoto' && params.photoBuffer) {
      const form = new FormData();
      for (const [key, val] of Object.entries(params.body ?? {})) {
        if (val === undefined || val === null || key === 'photo') continue;
        form.append(key, typeof val === 'object' ? JSON.stringify(val) : String(val));
      }
      const blob = new Blob([new Uint8Array(params.photoBuffer)], {
        type: 'image/jpeg',
      });
      form.append('photo', blob, params.photoFilename || 'layardrama-banner.jpg');
      return {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(TELEGRAM_BOT_TIMEOUT_MS),
      };
    }

    return {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params.body ?? {}),
      signal: AbortSignal.timeout(TELEGRAM_BOT_TIMEOUT_MS),
    };
  };

  for (let attempt = 0; attempt <= MAX_TELEGRAM_BOT_RETRIES; attempt += 1) {
    try {
      const res = await fetchFn(endpoint, buildRequestInit());

      const rawText = await res.text().catch(() => '');
      let parsed: {
        ok?: boolean;
        description?: string;
        parameters?: { retry_after?: number };
        result?: T;
      } | null = null;
      try {
        parsed = rawText
          ? (JSON.parse(rawText) as {
              ok?: boolean;
              description?: string;
              parameters?: { retry_after?: number };
              result?: T;
            })
          : null;
      } catch {
        parsed = null;
      }

      if (res.status === 429 && attempt < MAX_TELEGRAM_BOT_RETRIES) {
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
        attempt < MAX_TELEGRAM_BOT_RETRIES
      ) {
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        continue;
      }

      if (!res.ok || parsed?.ok === false) {
        lastError = sanitizeBotLogText(
          parsed?.description || rawText || `HTTP ${res.status}`
        );
        return { ok: false, error: lastError };
      }

      return { ok: true, result: parsed?.result };
    } catch (err) {
      lastError = sanitizeBotLogText(
        err instanceof Error ? `${err.name}: ${err.message}` : err
      );
      if (attempt < MAX_TELEGRAM_BOT_RETRIES) {
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        continue;
      }
    }
  }

  return { ok: false, error: lastError };
}

function recordProcessedUpdateId(updateId: unknown): boolean {
  if (typeof updateId !== 'number' || !Number.isSafeInteger(updateId)) {
    return true;
  }
  if (processedUpdateIds.has(updateId)) {
    return false;
  }
  processedUpdateIds.add(updateId);
  if (processedUpdateIds.size > MAX_PROCESSED_UPDATE_IDS) {
    const oldest = processedUpdateIds.values().next().value;
    if (oldest !== undefined) {
      processedUpdateIds.delete(oldest);
    }
  }
  return true;
}

export async function handleTelegramBotUpdate(
  update: TelegramWebhookUpdate | null | undefined,
  options?: {
    token?: string;
    fetchImpl?: typeof fetch;
    webOrigin?: string;
    deduplicateUpdateId?: boolean;
    candidates?: DigestDramaCandidate[];
    bypassBannerCache?: boolean;
  }
): Promise<HandleTelegramBotUpdateResult> {
  if (!update || typeof update !== 'object') {
    return { ok: false, handled: false, reason: 'invalid_update_payload' };
  }

  const msg = update.message;
  if (!msg || typeof msg !== 'object') {
    return { ok: true, handled: false, reason: 'no_message' };
  }

  if (msg.from?.is_bot === true) {
    return { ok: true, handled: false, reason: 'ignored_bot_sender' };
  }

  const chatId = msg.chat?.id;
  if (chatId === undefined || chatId === null || String(chatId).trim() === '') {
    return { ok: true, handled: false, reason: 'missing_chat_id' };
  }

  // Telegram Bot API only allows `web_app` inline keyboard buttons in private chats
  if (msg.chat?.type !== 'private') {
    return { ok: true, handled: false, reason: 'non_private_chat' };
  }

  const parsedCommand = parseBotStartCommand(msg.text);
  if (!parsedCommand.isStart) {
    return { ok: true, handled: false, reason: 'not_start_command' };
  }

  if (options?.deduplicateUpdateId !== false && !recordProcessedUpdateId(update.update_id)) {
    return {
      ok: true,
      handled: false,
      reason: 'duplicate_update_id',
      chatId,
      startParam: parsedCommand.startParam,
    };
  }

  const token = (options?.token ?? getTelegramBotToken()).trim();
  if (!token) {
    return {
      ok: false,
      handled: false,
      reason: 'missing_telegram_bot_token',
      chatId,
      startParam: parsedCommand.startParam,
    };
  }

  const siteOrigin = (options?.webOrigin || resolveBotWebAppOrigin()).replace(/\/+$/, '');
  const banner = await resolveBotStartBannerAssets({
    siteOrigin,
    fetchImpl: options?.fetchImpl,
    candidates: options?.candidates,
    bypassBannerCache: options?.bypassBannerCache,
  });

  const payload = buildBotStartReplyPayload({
    chatId,
    firstName: msg.from?.first_name,
    startParam: parsedCommand.startParam,
    webOrigin: siteOrigin,
    trendingDrama: banner.primaryDrama,
  });

  const firstButton = payload.reply_markup.inline_keyboard[0]?.[0];
  const webAppUrl =
    firstButton && 'web_app' in firstButton ? firstButton.web_app.url : '';

  if (banner.photoBuffer) {
    const bufferPhotoRes = await callTelegramBotApi<{ message_id?: number }>({
      token,
      method: 'sendPhoto',
      body: {
        chat_id: payload.chat_id,
        caption: payload.text,
        parse_mode: payload.parse_mode,
        reply_markup: payload.reply_markup,
      },
      photoBuffer: banner.photoBuffer,
      photoFilename: banner.photoFilename,
      fetchImpl: options?.fetchImpl,
    });

    if (bufferPhotoRes.ok) {
      return {
        ok: true,
        handled: true,
        chatId,
        startParam: parsedCommand.startParam,
        webAppUrl,
        deliveryMethod: 'sendPhoto',
        messageId:
          typeof bufferPhotoRes.result?.message_id === 'number'
            ? bufferPhotoRes.result.message_id
            : null,
      };
    }

    console.warn(
      `[TelegramBot] /start sendPhoto (buffer) failed, trying fallback: ${sanitizeBotLogText(bufferPhotoRes.error)}`
    );
  }

  if (banner.photoUrl) {
    const urlPhotoRes = await callTelegramBotApi<{ message_id?: number }>({
      token,
      method: 'sendPhoto',
      body: {
        chat_id: payload.chat_id,
        photo: banner.photoUrl,
        caption: payload.text,
        parse_mode: payload.parse_mode,
        reply_markup: payload.reply_markup,
      } satisfies BotStartPhotoPayload as unknown as Record<string, unknown>,
      fetchImpl: options?.fetchImpl,
    });

    if (urlPhotoRes.ok) {
      return {
        ok: true,
        handled: true,
        chatId,
        startParam: parsedCommand.startParam,
        webAppUrl,
        deliveryMethod: 'sendPhoto',
        messageId:
          typeof urlPhotoRes.result?.message_id === 'number'
            ? urlPhotoRes.result.message_id
            : null,
      };
    }

    console.warn(
      `[TelegramBot] /start sendPhoto (url) failed, falling back to sendMessage: ${sanitizeBotLogText(urlPhotoRes.error)}`
    );
  }

  const fallbackMsgRes = await callTelegramBotApi<{ message_id?: number }>({
    token,
    method: 'sendMessage',
    body: payload as unknown as Record<string, unknown>,
    fetchImpl: options?.fetchImpl,
  });

  if (!fallbackMsgRes.ok) {
    return {
      ok: false,
      handled: false,
      reason: fallbackMsgRes.error || 'sendMessage_failed',
      chatId,
      startParam: parsedCommand.startParam,
      webAppUrl,
    };
  }

  return {
    ok: true,
    handled: true,
    chatId,
    startParam: parsedCommand.startParam,
    webAppUrl,
    deliveryMethod: 'sendMessage',
    messageId:
      typeof fallbackMsgRes.result?.message_id === 'number'
        ? fallbackMsgRes.result.message_id
        : null,
  };
}

export function isAllowedPublicHttpsWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'https:' && !isLocalOrPrivateHost(parsed.hostname);
  } catch {
    return false;
  }
}

export function resolveTargetTelegramWebhookUrl(explicitUrl?: string): string {
  const candidates = [explicitUrl, process.env.TELEGRAM_WEBHOOK_URL];
  for (const cand of candidates) {
    const clean = (cand || '').trim();
    if (!clean) continue;
    if (isAllowedPublicHttpsWebhookUrl(clean)) {
      return new URL(clean).toString();
    }
  }

  const configuredSite = getConfiguredSiteUrl();
  if (configuredSite) {
    try {
      const parsed = new URL(configuredSite);
      if (!isLocalOrPrivateHost(parsed.hostname)) {
        return `https://${parsed.host}/api/telegram/webhook`;
      }
    } catch {
      // Ignore malformed configured site URL
    }
  }

  if (process.env.NODE_ENV === 'production') {
    return `${DEFAULT_SITE_ORIGIN}/api/telegram/webhook`;
  }

  return '';
}

export async function ensureTelegramBotWebhook(options?: {
  token?: string;
  webhookUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; url?: string; error?: string }> {
  const token = (options?.token ?? getTelegramBotToken()).trim();
  if (!token) {
    return { ok: false, error: 'missing_telegram_bot_token' };
  }

  if (
    typeof options?.webhookUrl === 'string' &&
    options.webhookUrl.trim() !== '' &&
    !isAllowedPublicHttpsWebhookUrl(options.webhookUrl)
  ) {
    return { ok: false, error: 'invalid_public_https_webhook_url' };
  }

  const webhookUrl = resolveTargetTelegramWebhookUrl(options?.webhookUrl);
  if (!webhookUrl) {
    return { ok: false, error: 'missing_public_webhook_url' };
  }

  const secretToken = resolveTelegramWebhookSecret(token);
  const res = await callTelegramBotApi<boolean>({
    token,
    method: 'setWebhook',
    body: {
      url: webhookUrl,
      secret_token: secretToken,
      allowed_updates: ['message'],
    },
    fetchImpl: options?.fetchImpl,
  });

  if (!res.ok) {
    return { ok: false, url: webhookUrl, error: res.error };
  }

  return { ok: true, url: webhookUrl };
}

export async function getTelegramBotWebhookInfo(options?: {
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  info?: {
    url: string;
    has_custom_certificate: boolean;
    pending_update_count: number;
    last_error_date?: number;
    last_error_message?: string;
    max_connections?: number;
    allowed_updates?: string[];
  };
  error?: string;
}> {
  const token = (options?.token ?? getTelegramBotToken()).trim();
  if (!token) {
    return { ok: false, error: 'missing_telegram_bot_token' };
  }

  const res = await callTelegramBotApi<{
    url?: string;
    has_custom_certificate?: boolean;
    pending_update_count?: number;
    last_error_date?: number;
    last_error_message?: string;
    max_connections?: number;
    allowed_updates?: string[];
  }>({
    token,
    method: 'getWebhookInfo',
    body: {},
    fetchImpl: options?.fetchImpl,
  });

  if (!res.ok || !res.result) {
    return { ok: false, error: res.error || 'getWebhookInfo_failed' };
  }

  return {
    ok: true,
    info: {
      url: String(res.result.url || ''),
      has_custom_certificate: Boolean(res.result.has_custom_certificate),
      pending_update_count: Number(res.result.pending_update_count || 0),
      ...(typeof res.result.last_error_date === 'number'
        ? { last_error_date: res.result.last_error_date }
        : {}),
      ...(res.result.last_error_message
        ? { last_error_message: sanitizeBotLogText(res.result.last_error_message) }
        : {}),
      ...(typeof res.result.max_connections === 'number'
        ? { max_connections: res.result.max_connections }
        : {}),
      ...(Array.isArray(res.result.allowed_updates)
        ? { allowed_updates: res.result.allowed_updates }
        : {}),
    },
  };
}

let pollingLoopStarted = false;

export function startTelegramBotPollingLoop(options?: {
  token?: string;
  fetchImpl?: typeof fetch;
  webOrigin?: string;
}): void {
  if (pollingLoopStarted) return;
  const token = (options?.token ?? getTelegramBotToken()).trim();
  if (!token) return;
  pollingLoopStarted = true;

  let offset = 0;
  let webhookCleared = false;

  const tick = async () => {
    while (pollingLoopStarted) {
      try {
        if (!webhookCleared) {
          await callTelegramBotApi({
            token,
            method: 'deleteWebhook',
            body: { drop_pending_updates: false },
            fetchImpl: options?.fetchImpl,
          });
          webhookCleared = true;
        }

        const updatesRes = await callTelegramBotApi<TelegramWebhookUpdate[]>({
          token,
          method: 'getUpdates',
          body: {
            offset,
            timeout: 20,
            allowed_updates: ['message'],
          },
          fetchImpl: options?.fetchImpl,
        });

        if (updatesRes.ok && Array.isArray(updatesRes.result)) {
          for (const upd of updatesRes.result) {
            if (
              typeof upd.update_id === 'number' &&
              upd.update_id >= offset
            ) {
              offset = upd.update_id + 1;
            }
            const handled = await handleTelegramBotUpdate(upd, {
              token,
              fetchImpl: options?.fetchImpl,
              webOrigin: options?.webOrigin,
            });
            if (!handled.ok && handled.reason) {
              console.warn(
                `[TelegramBot] Polling update error: ${sanitizeBotLogText(handled.reason)}`
              );
            }
          }
        } else if (!updatesRes.ok) {
          console.warn(
            `[TelegramBot] getUpdates failed: ${sanitizeBotLogText(updatesRes.error)}`
          );
          await new Promise((r) => setTimeout(r, 3000));
        }
      } catch (err) {
        console.warn(
          `[TelegramBot] Polling loop error: ${sanitizeBotLogText(err instanceof Error ? err.message : err)}`
        );
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  };

  void tick();
}

export function startTelegramBotRuntime(): void {
  const token = getTelegramBotToken();
  if (!token) return;

  const mode = (process.env.TELEGRAM_BOT_MODE || '').trim().toLowerCase();
  if (mode === 'polling' || process.env.TELEGRAM_BOT_POLLING === '1') {
    console.log('[TelegramBot] Starting getUpdates polling loop for /start replies.');
    startTelegramBotPollingLoop({ token });
    return;
  }

  if (process.env.TELEGRAM_WEBHOOK_AUTO_SETUP === '0') {
    return;
  }

  const webhookUrl = resolveTargetTelegramWebhookUrl();
  if (!webhookUrl) {
    return;
  }

  void ensureTelegramBotWebhook({ token, webhookUrl }).then((res) => {
    if (res.ok) {
      console.log(`[TelegramBot] Webhook configured -> ${res.url}`);
      return;
    }
    console.warn(
      `[TelegramBot] Initial webhook setup failed (${sanitizeBotLogText(res.error)}); retrying in 5s...`
    );
    setTimeout(() => {
      void ensureTelegramBotWebhook({ token, webhookUrl }).then((retryRes) => {
        if (retryRes.ok) {
          console.log(`[TelegramBot] Webhook configured on retry -> ${retryRes.url}`);
        } else {
          console.warn(
            `[TelegramBot] Retry webhook setup failed: ${sanitizeBotLogText(retryRes.error)}`
          );
        }
      });
    }, 5000).unref();
  });
}
