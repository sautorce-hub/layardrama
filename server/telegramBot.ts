import crypto from 'node:crypto';
import {
  getConfiguredSiteUrl,
  getTelegramBotToken,
  getTelegramBotUsername,
} from './config.ts';
import {
  dbQuery,
  filterCatalogFromDb,
  getJakartaDateKey,
  listFavoritesFromDb,
  queryHotTodayCandidatesFromDb,
  type DigestDramaCandidate,
} from './db.ts';
import { peekCachedHomeDataForSsr, type CachedDramaItem } from './homeCache.ts';
import {
  buildDigestCollageBuffer,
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
  command?: string;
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

export interface BotCommandParseResult {
  command: string;
  args: string;
  isCommand: boolean;
}

export const BOT_COMMAND_NAMES: ReadonlySet<string> = new Set([
  'search',
  'trending',
  'new',
  'spin',
  'referral',
  'mylist',
  'notify',
  'lang',
  'help',
]);

export function parseBotCommand(text: unknown): BotCommandParseResult {
  const empty: BotCommandParseResult = { command: '', args: '', isCommand: false };
  if (typeof text !== 'string') return empty;
  const trimmed = text.trim();
  if (!trimmed.startsWith('/')) return empty;
  const match = /^\/([A-Za-z0-9_]+)(?:@([A-Za-z0-9_]+))?(?:\s+([\s\S]+))?$/i.exec(trimmed);
  if (!match) return empty;

  const mentionedBot = (match[2] || '').trim().toLowerCase();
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
    if (!allowedBots.has(mentionedBot)) return empty;
  }

  return {
    command: (match[1] || '').toLowerCase(),
    args: (match[3] || '').trim().slice(0, 500),
    isCommand: true,
  };
}

export type BotUserLanguage = 'id' | 'en';

const BOT_USER_SETTINGS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS bot_user_settings (
  telegram_id BIGINT PRIMARY KEY,
  language TEXT NOT NULL DEFAULT 'id',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`;

const BOT_NOTIFICATION_SUBSCRIPTIONS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS bot_notification_subscriptions (
  telegram_id BIGINT PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`;

async function resolveBotUserLanguage(telegramId: number): Promise<BotUserLanguage> {
  try {
    const res = await dbQuery<{ language: string }>(
      'SELECT language FROM bot_user_settings WHERE telegram_id = $1 LIMIT 1',
      [telegramId]
    );
    const lang = String(res?.rows?.[0]?.language || '')
      .trim()
      .toLowerCase();
    return lang === 'en' ? 'en' : 'id';
  } catch {
    return 'id';
  }
}

async function setBotUserLanguage(
  telegramId: number,
  lang: BotUserLanguage
): Promise<boolean> {
  try {
    await dbQuery(BOT_USER_SETTINGS_TABLE_SQL);
    const res = await dbQuery(
      `INSERT INTO bot_user_settings (telegram_id, language, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (telegram_id) DO UPDATE SET language = EXCLUDED.language, updated_at = NOW()`,
      [telegramId, lang]
    );
    return res !== null;
  } catch {
    return false;
  }
}

async function resolveBotNotificationEnabled(telegramId: number): Promise<boolean> {
  try {
    const res = await dbQuery<{ enabled: boolean }>(
      'SELECT enabled FROM bot_notification_subscriptions WHERE telegram_id = $1 LIMIT 1',
      [telegramId]
    );
    if (!res || res.rows.length === 0) return true;
    return res.rows[0].enabled !== false;
  } catch {
    return true;
  }
}

async function setBotNotificationEnabled(
  telegramId: number,
  enabled: boolean
): Promise<boolean> {
  try {
    await dbQuery(BOT_NOTIFICATION_SUBSCRIPTIONS_TABLE_SQL);
    const res = await dbQuery(
      `INSERT INTO bot_notification_subscriptions (telegram_id, enabled, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (telegram_id) DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = NOW()`,
      [telegramId, enabled]
    );
    return res !== null;
  } catch {
    return false;
  }
}

async function resolveAppUidForTelegramId(telegramId: number): Promise<string> {
  try {
    const res = await dbQuery<{ uid: string }>(
      'SELECT uid FROM users WHERE telegram_id = $1 LIMIT 1',
      [telegramId]
    );
    const uid = String(res?.rows?.[0]?.uid || '').trim();
    if (uid) return uid;
  } catch {
    // Fall through to the Telegram-derived uid
  }
  return `tg_${telegramId}`;
}

function mapCatalogJsonToCandidate(
  json: Record<string, unknown>
): DigestDramaCandidate | null {
  const title = String(
    json.title ?? json.bookName ?? json.name ?? json.dramaName ?? ''
  ).trim();
  const provider = String(json.provider ?? '').trim();
  const bookId = String(json.bookId ?? json.id ?? json.dramaId ?? '').trim();
  const slug = String(json.slug ?? '').trim();
  if (!title || !provider || !bookId) return null;
  const chapterCount =
    Number(
      json.chapterCount ??
        json.episodeCount ??
        json.episodes ??
        json.chapter_count ??
        0
    ) || 0;
  const rawGenres = Array.isArray(json.genres)
    ? json.genres
    : Array.isArray(json.tags)
      ? json.tags
      : [];
  const genres = rawGenres
    .map((g) => String(g || '').trim())
    .filter(Boolean)
    .slice(0, 3);
  const ratingNum = Number(json.rating ?? 0);
  return {
    dramaId: bookId,
    provider,
    slug,
    title,
    description: String(json.description ?? json.synopsis ?? '').trim(),
    cover: String(json.cover ?? json.coverUrl ?? json.poster ?? '').trim(),
    rating: Number.isFinite(ratingNum) && ratingNum > 0 ? ratingNum : null,
    chapterCount:
      Number.isFinite(chapterCount) && chapterCount > 0
        ? Math.round(chapterCount)
        : 0,
    genres,
    popularityScore: Number(json.popularityScore ?? json.popularity_score ?? 0) || 0,
    dailyViews: 0,
    weeklyViews: 0,
    totalViews: Number(json.totalViews ?? 0) || 0,
    updatedAtMs: 0,
    createdAtMs: 0,
  };
}

async function resolveNewCandidates(
  limit = 5,
  fallbackCandidates?: DigestDramaCandidate[]
): Promise<DigestDramaCandidate[]> {
  try {
    const res = await filterCatalogFromDb({ sort: 'newest', limit });
    const mapped = res.items
      .map((item) => mapCatalogJsonToCandidate(item as Record<string, unknown>))
      .filter((c): c is DigestDramaCandidate => c !== null);
    if (mapped.length > 0) return mapped.slice(0, limit);
  } catch {
    // Fall through to injected candidates (tests) or an empty list
  }
  return (fallbackCandidates ?? []).slice(0, limit);
}

async function resolveSearchCandidates(
  query: string,
  limit = 5
): Promise<DigestDramaCandidate[]> {
  try {
    const res = await filterCatalogFromDb({ q: query, limit });
    return res.items
      .map((item) => mapCatalogJsonToCandidate(item as Record<string, unknown>))
      .filter((c): c is DigestDramaCandidate => c !== null)
      .slice(0, limit);
  } catch {
    return [];
  }
}

async function resolveReferralInfo(uid: string): Promise<{
  code: string;
  qualified: number;
  pending: number;
}> {
  const empty = { code: '', qualified: 0, pending: 0 };
  try {
    const userRes = await dbQuery<{ referral_code: string }>(
      'SELECT referral_code FROM users WHERE uid = $1 LIMIT 1',
      [uid]
    );
    const code = String(userRes?.rows?.[0]?.referral_code || '').trim();
    if (!code) return empty;
    let qualified = 0;
    let pending = 0;
    const countRes = await dbQuery<{ status: string; total: string }>(
      'SELECT status, COUNT(*)::text AS total FROM referrals WHERE referrer_uid = $1 GROUP BY status',
      [uid]
    );
    for (const row of countRes?.rows ?? []) {
      if (row.status === 'qualified') qualified = Number(row.total) || 0;
      if (row.status === 'pending_watch') pending = Number(row.total) || 0;
    }
    return { code, qualified, pending };
  } catch {
    return empty;
  }
}

async function resolveMyListCandidates(
  uid: string,
  limit = 5
): Promise<DigestDramaCandidate[]> {
  try {
    const res = await listFavoritesFromDb(uid, limit);
    const mapped: DigestDramaCandidate[] = [];
    for (const item of res.items) {
      const drama = (item.drama ?? {}) as Record<string, unknown>;
      const candidate = mapCatalogJsonToCandidate({
        ...drama,
        provider: drama.provider ?? item.provider,
        bookId: drama.bookId ?? drama.id ?? item.dramaId,
      });
      if (candidate) mapped.push(candidate);
    }
    return mapped.slice(0, limit);
  } catch {
    return [];
  }
}

export function buildBotHelpText(lang: BotUserLanguage = 'id'): string {
  if (lang === 'en') {
    return [
      '📖 <b>LayarDrama Bot — Help</b>',
      '',
      '/start — Open LayarDrama',
      '/search &lt;title&gt; — Search dramas (or just type a title)',
      '/trending — Today’s trending dramas',
      '/new — Newest dramas',
      '/spin — Daily free GRAM spin',
      '/referral — Your referral code &amp; invite link',
      '/mylist — Your watchlist',
      '/notify on|off — Turn notifications on or off',
      '/lang id|en — Change bot language',
      '/help — Show this help',
      '',
      '▶️ Tap “Buka &amp; Tonton” to start watching.',
    ].join('\n');
  }
  return [
    '📖 <b>Bantuan Bot LayarDrama</b>',
    '',
    '/start — Buka LayarDrama',
    '/search &lt;judul&gt; — Cari drama (atau langsung ketik judulnya)',
    '/trending — Drama trending hari ini',
    '/new — Drama terbaru',
    '/spin — Spin GRAM gratis harian',
    '/referral — Kode referral &amp; link undang teman',
    '/mylist — Daftar tontonan kamu',
    '/notify on|off — Nyalakan atau matikan notifikasi',
    '/lang id|en — Ganti bahasa bot',
    '/help — Tampilkan bantuan ini',
    '',
    '▶️ Ketuk “Buka &amp; Tonton” untuk mulai nonton.',
  ].join('\n');
}

export function buildDramaListText(params: {
  heading: string;
  items: DigestDramaCandidate[];
  emptyText: string;
}): string {
  if (params.items.length === 0) return params.emptyText;
  const lines = [
    params.heading,
    '',
    ...params.items.map((drama, index) => {
      const title = escapeBotHtml(cleanSingleLineBotText(drama.title, 64));
      const genreParts = (drama.genres || [])
        .map((g) => cleanSingleLineBotText(g, 24))
        .filter(Boolean)
        .slice(0, 2);
      const detailParts = [
        ...(genreParts.length > 0
          ? [escapeBotHtml(genreParts.join(', '))]
          : []),
        ...(drama.chapterCount > 0 ? [`${drama.chapterCount} episode`] : []),
      ];
      const provider = cleanSingleLineBotText(drama.provider, 24);
      let line = `${index + 1}. <b>${title}</b>`;
      if (detailParts.length > 0) line += ` — ${detailParts.join(' · ')}`;
      if (provider) line += `\n   📺 ${escapeBotHtml(provider)}`;
      return line;
    }),
    '',
    '👇 Ketuk judul di bawah untuk langsung nonton.',
  ];
  return lines.join('\n');
}

export function buildDramaListMarkup(
  items: DigestDramaCandidate[],
  webOrigin?: string
): BotInlineKeyboardMarkup {
  const rows: Array<Array<BotInlineKeyboardButton>> = [];
  for (const drama of items) {
    if (!drama.slug) continue;
    rows.push([
      {
        text: `🎬 ${cleanSingleLineBotText(drama.title, 28)}`,
        web_app: {
          url: buildBotStartWebAppUrl(
            `${drama.provider.toLowerCase()}_${drama.slug}`,
            webOrigin
          ),
        },
      },
    ]);
    if (rows.length >= 5) break;
  }
  rows.push([
    {
      text: '▶️ Buka & Tonton',
      web_app: { url: buildBotStartWebAppUrl('', webOrigin) },
    },
  ]);
  return { inline_keyboard: rows };
}

async function sendBotTextMessage(params: {
  token: string;
  chatId: number | string;
  text: string;
  replyMarkup?: BotInlineKeyboardMarkup;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; messageId: number | null; error?: string }> {
  const res = await callTelegramBotApi<{ message_id?: number }>({
    token: params.token,
    method: 'sendMessage',
    body: {
      chat_id: params.chatId,
      text: params.text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...(params.replyMarkup ? { reply_markup: params.replyMarkup } : {}),
    },
    fetchImpl: params.fetchImpl,
  });
  if (!res.ok) return { ok: false, messageId: null, error: res.error };
  return {
    ok: true,
    messageId:
      typeof res.result?.message_id === 'number' ? res.result.message_id : null,
  };
}

interface BotCommandContext {
  token: string;
  chatId: number | string;
  telegramId: number;
  webOrigin: string;
  fetchImpl?: typeof fetch;
  candidates?: DigestDramaCandidate[];
}

async function handleBotCommand(
  command: string,
  args: string,
  ctx: BotCommandContext
): Promise<HandleTelegramBotUpdateResult> {
  const base = { chatId: ctx.chatId, command };
  const lang =
    command === 'lang' ? 'id' : await resolveBotUserLanguage(ctx.telegramId);
  const send = async (
    text: string,
    replyMarkup?: BotInlineKeyboardMarkup
  ): Promise<HandleTelegramBotUpdateResult> => {
    const res = await sendBotTextMessage({
      token: ctx.token,
      chatId: ctx.chatId,
      text,
      replyMarkup,
      fetchImpl: ctx.fetchImpl,
    });
    if (!res.ok) {
      return {
        ok: false,
        handled: false,
        reason: res.error || 'sendMessage_failed',
        ...base,
      };
    }
    return { ok: true, handled: true, messageId: res.messageId, ...base };
  };

  try {
    switch (command) {
      case 'trending': {
        const items =
          ctx.candidates && ctx.candidates.length > 0
            ? ctx.candidates.slice(0, 5)
            : await resolveHotStartCandidates(5);
        const text = buildDramaListText({
          heading: '🔥 <b>Trending Hari Ini</b>',
          items,
          emptyText:
            '😔 Belum ada data trending saat ini. Coba lagi nanti, atau ketuk Buka &amp; Tonton untuk melihat katalog.',
        });
        return send(
          text,
          items.length > 0
            ? buildDramaListMarkup(items, ctx.webOrigin)
            : buildBotStartReplyMarkup('', ctx.webOrigin)
        );
      }
      case 'new': {
        const items = await resolveNewCandidates(5, ctx.candidates);
        const text = buildDramaListText({
          heading: '🆕 <b>Drama Baru</b>',
          items,
          emptyText:
            '😔 Belum ada drama baru saat ini. Coba lagi nanti, atau ketuk Buka &amp; Tonton untuk melihat katalog.',
        });
        return send(
          text,
          items.length > 0
            ? buildDramaListMarkup(items, ctx.webOrigin)
            : buildBotStartReplyMarkup('', ctx.webOrigin)
        );
      }
      case 'search': {
        const query = args.trim();
        if (!query) {
          return send(
            '🔍 <b>Cari Drama</b>\n\nKetik <code>/search &lt;judul drama&gt;</code>, contoh:\n<code>/search serigala</code>\n\nAtau langsung ketik judul dramanya di chat ini.'
          );
        }
        const items = await resolveSearchCandidates(query, 5);
        const text = buildDramaListText({
          heading: `🔍 Hasil pencarian: <b>${escapeBotHtml(cleanSingleLineBotText(query, 64))}</b>`,
          items,
          emptyText: `😔 Tidak ditemukan drama untuk “${escapeBotHtml(cleanSingleLineBotText(query, 64))}”.\n\nCoba kata kunci lain, atau lihat /trending.`,
        });
        return send(
          text,
          items.length > 0
            ? buildDramaListMarkup(items, ctx.webOrigin)
            : undefined
        );
      }
      case 'spin': {
        const text = [
          '🎁 <b>Spin GRAM</b>',
          '',
          'Putar roda gratis setiap hari dan menangkan hadiah GRAM!',
          '🎰 3 GRAM · 10 GRAM · 100 GRAM',
          '',
          '👇 Ketuk tombol di bawah untuk buka Spin.',
        ].join('\n');
        return send(text, {
          inline_keyboard: [
            [
              {
                text: '🎁 Buka Spin GRAM',
                web_app: {
                  url: buildBotStartWebAppUrl('spin', ctx.webOrigin),
                },
              },
            ],
            [
              {
                text: '▶️ Buka & Tonton',
                web_app: { url: buildBotStartWebAppUrl('', ctx.webOrigin) },
              },
            ],
          ],
        });
      }
      case 'referral': {
        const uid = await resolveAppUidForTelegramId(ctx.telegramId);
        const referral = await resolveReferralInfo(uid);
        if (!referral.code) {
          return send(
            [
              '🤝 <b>Referral</b>',
              '',
              'Kode referral kamu belum aktif. Buka Mini App sekali lewat tombol di bawah untuk mengaktifkan akunmu, lalu kirim /referral lagi.',
            ].join('\n'),
            buildBotStartReplyMarkup('', ctx.webOrigin)
          );
        }
        const inviteLink = `https://t.me/layardramaapp_bot?start=ref_${referral.code}`;
        const text = [
          '🤝 <b>Referral Kamu</b>',
          '',
          `Kode: <code>${escapeBotHtml(referral.code)}</code>`,
          `Link undang: ${escapeBotHtml(inviteLink)}`,
          '',
          `✅ Referral valid: <b>${referral.qualified}</b>`,
          `⏳ Menunggu ditonton 15 menit: <b>${referral.pending}</b>`,
          '',
          '🎁 1 teman valid = +1 Spin GRAM. 3 teman valid = bonus milestone!',
          'Bagikan link di atas ke temanmu.',
        ].join('\n');
        return send(text);
      }
      case 'mylist': {
        const uid = await resolveAppUidForTelegramId(ctx.telegramId);
        const items = await resolveMyListCandidates(uid, 5);
        const text = buildDramaListText({
          heading: '⭐ <b>Daftar Tontonan Kamu</b>',
          items,
          emptyText:
            '⭐ Daftar tontonanmu masih kosong.\n\nBuka drama yang kamu suka lalu ketuk favorit, atau lihat /trending untuk mulai nonton.',
        });
        return send(
          text,
          items.length > 0
            ? buildDramaListMarkup(items, ctx.webOrigin)
            : buildBotStartReplyMarkup('trending', ctx.webOrigin)
        );
      }
      case 'notify': {
        const arg = args.trim().toLowerCase();
        if (arg === 'on' || arg === 'off') {
          const enabled = arg === 'on';
          const saved = await setBotNotificationEnabled(
            ctx.telegramId,
            enabled
          );
          if (!saved) {
            return send('⚠️ Gagal menyimpan pengaturan notifikasi. Coba lagi nanti.');
          }
          return send(
            enabled
              ? '🔔 Notifikasi <b>dinyalakan</b>. Kamu akan menerima info drama baru &amp; update dari LayarDrama.'
              : '🔕 Notifikasi <b>dimatikan</b>. Kamu tidak akan menerima info drama baru sampai menyalakannya lagi dengan /notify on.'
          );
        }
        const enabled = await resolveBotNotificationEnabled(ctx.telegramId);
        return send(
          `🔔 Notifikasi saat ini: <b>${enabled ? 'Aktif' : 'Nonaktif'}</b>\n\nKetik /notify on untuk menyalakan atau /notify off untuk mematikan.`
        );
      }
      case 'lang': {
        const arg = args.trim().toLowerCase();
        const normalized =
          arg === 'id' || arg === 'indonesia'
            ? 'id'
            : arg === 'en' || arg === 'english'
              ? 'en'
              : '';
        if (!normalized) {
          const current = await resolveBotUserLanguage(ctx.telegramId);
          return send(
            `🌐 Bahasa bot saat ini: <b>${current === 'id' ? 'Bahasa Indonesia' : 'English'}</b>\n\nKetik /lang id untuk Bahasa Indonesia atau /lang en untuk English.`
          );
        }
        const saved = await setBotUserLanguage(ctx.telegramId, normalized);
        if (!saved) {
          return send('⚠️ Gagal menyimpan bahasa. Coba lagi nanti.');
        }
        return send(
          normalized === 'id'
            ? '✅ Bahasa bot diubah ke <b>Bahasa Indonesia</b>.'
            : '✅ Bot language changed to <b>English</b>.'
        );
      }
      case 'help': {
        return send(buildBotHelpText(lang));
      }
      default: {
        return send(buildBotHelpText(lang));
      }
    }
  } catch (err) {
    console.warn(
      `[TelegramBot] /${command} failed: ${sanitizeBotLogText(
        err instanceof Error ? err.message : err
      )}`
    );
    const res = await sendBotTextMessage({
      token: ctx.token,
      chatId: ctx.chatId,
      text: '⚠️ Maaf, terjadi kesalahan. Coba lagi nanti atau ketik /help.',
      fetchImpl: ctx.fetchImpl,
    });
    return {
      ok: false,
      handled: false,
      reason: 'command_failed',
      chatId: ctx.chatId,
      command,
      messageId: res.messageId,
    };
  }
}

async function handleBotNonStartUpdate(
  update: TelegramWebhookUpdate,
  msg: TelegramUpdateMessage,
  options?: {
    token?: string;
    fetchImpl?: typeof fetch;
    webOrigin?: string;
    deduplicateUpdateId?: boolean;
    candidates?: DigestDramaCandidate[];
  }
): Promise<HandleTelegramBotUpdateResult> {
  const chatId = msg.chat?.id as number | string;
  const parsed = parseBotCommand(msg.text);
  const rawText = typeof msg.text === 'string' ? msg.text.trim() : '';
  const isPlainSearch =
    !parsed.isCommand && rawText !== '' && !rawText.startsWith('/');
  const isUnknownSlash =
    parsed.isCommand && !BOT_COMMAND_NAMES.has(parsed.command);
  if (!parsed.isCommand && !isPlainSearch) {
    return { ok: true, handled: false, reason: 'not_start_command', chatId };
  }

  if (
    options?.deduplicateUpdateId !== false &&
    !recordProcessedUpdateId(update.update_id)
  ) {
    return {
      ok: true,
      handled: false,
      reason: 'duplicate_update_id',
      chatId,
    };
  }

  const token = (options?.token ?? getTelegramBotToken()).trim();
  if (!token) {
    return {
      ok: false,
      handled: false,
      reason: 'missing_telegram_bot_token',
      chatId,
    };
  }

  const siteOrigin = (options?.webOrigin || resolveBotWebAppOrigin()).replace(
    /\/+$/,
    ''
  );
  const telegramId =
    typeof msg.from?.id === 'number'
      ? msg.from.id
      : Number(msg.from?.id) || 0;
  const ctx: BotCommandContext = {
    token,
    chatId,
    telegramId,
    webOrigin: siteOrigin,
    fetchImpl: options?.fetchImpl,
    candidates: options?.candidates,
  };

  if (isUnknownSlash) {
    const lang = await resolveBotUserLanguage(telegramId);
    const res = await sendBotTextMessage({
      token,
      chatId,
      text:
        lang === 'en'
          ? `Unknown command: <code>/${escapeBotHtml(parsed.command)}</code>\n\n${buildBotHelpText('en')}`
          : `Perintah tidak dikenal: <code>/${escapeBotHtml(parsed.command)}</code>\n\n${buildBotHelpText('id')}`,
      fetchImpl: options?.fetchImpl,
    });
    return {
      ok: res.ok,
      handled: res.ok,
      reason: res.ok ? undefined : res.error,
      chatId,
      command: parsed.command,
      messageId: res.messageId,
    };
  }

  const command = parsed.isCommand ? parsed.command : 'search';
  const args = parsed.isCommand ? parsed.args : rawText;
  return handleBotCommand(command, args, ctx);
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
          web_app: { url: buildBotStartWebAppUrl('trending', webOrigin) },
        },
        {
          text: '🆕 Drama Baru',
          web_app: { url: buildBotStartWebAppUrl('new', webOrigin) },
        },
      ],
      [
        {
          text: '🎁 Spin GRAM',
          web_app: { url: buildBotStartWebAppUrl('spin', webOrigin) },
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
    return handleBotNonStartUpdate(update, msg, options);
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
