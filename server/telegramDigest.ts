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
import { cleanSynopsis, resolveCanonicalDramaSlug } from '../src/utils/seo.ts';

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
  messageId: number | null;
  itemsCount: number;
  primaryDrama?: {
    dramaId: string;
    provider: string;
    title: string;
    url: string;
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

export function buildTwoSentenceSynopsis(
  rawDesc: string,
  options: {
    title: string;
    genres: string[];
    chapterCount: number;
    isNightHook: boolean;
  }
): string {
  const cleaned = cleanSynopsis(
    String(rawDesc || '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );

  const genreText = formatGenreLabel(options.genres);
  const eps = Math.max(1, Math.floor(Number(options.chapterCount) || 1));

  if (isBoilerplateSynopsis(cleaned)) {
    if (options.isNightHook) {
      return `Satu rahasia tak terduga mengubah segalanya dalam ${eps} episode drama ${genreText} yang penuh emosi dan intrik. Penasaran bagaimana akhir kisahnya? Tonton langsung episode pertamanya malam ini di LayarDrama!`;
    }
    return `Kisah ${genreText} penuh konflik dan kejutan dalam ${eps} episode yang wajib kamu ikuti hari ini. Saksikan episode perdananya dengan subtitle Indonesia di LayarDrama.`;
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
    if (single.length > 180) {
      const cut = single.slice(0, 220).replace(/\s+\S*$/, '').trim();
      selected = [/[.!?]$/.test(cut) ? cut : `${cut}...`];
    } else {
      selected = [/[.!?]$/.test(single) ? single : `${single}.`];
    }
    if (options.isNightHook) {
      selected.push(
        'Bagaimana kelanjutan nasib mereka di episode berikutnya? Tonton langsung sekarang sebelum kena spoiler!'
      );
    }
  }

  let joined = selected.join(' ').trim();
  if (joined.length > 320) {
    const sliced = joined.slice(0, 315).replace(/\s+\S*$/, '').trim();
    joined = /[.!?]$/.test(sliced) ? sliced : `${sliced}...`;
  }
  return joined;
}

function buildNewTodayLines(
  items: DigestDramaCandidate[],
  siteOrigin: string
): string[] {
  return items.slice(0, 5).map((item, idx) => {
    const url = buildDramaChannelUrl(item, siteOrigin);
    return `${idx + 1}. <a href="${escapeTelegramDigestHtml(url)}">${escapeTelegramDigestHtml(item.title)}</a>`;
  });
}

function formatSlot09Message(
  items: DigestDramaCandidate[],
  dateLabel: string,
  siteOrigin: string
): string {
  const lines = [
    `🆕 <b>New today · ${escapeTelegramDigestHtml(dateLabel)}</b>`,
    '',
    ...buildNewTodayLines(items, siteOrigin),
  ];
  return lines.join('\n');
}

function formatSlot13Message(
  item: DigestDramaCandidate,
  siteOrigin: string
): { text: string; replyMarkup: TelegramInlineKeyboardMarkup; url: string } {
  const url = buildDramaChannelUrl(item, siteOrigin);
  const genreLabel = formatGenreLabel(item.genres);
  const episodes = Math.max(1, Math.floor(Number(item.chapterCount) || 1));
  const synopsis = buildTwoSentenceSynopsis(item.description, {
    title: item.title,
    genres: item.genres,
    chapterCount: episodes,
    isNightHook: false,
  });

  const text = [
    `🔥 <b>Hot today: ${escapeTelegramDigestHtml(item.title)}</b>`,
    '',
    `${escapeTelegramDigestHtml(genreLabel)} · ${episodes} episodes`,
    escapeTelegramDigestHtml(synopsis),
  ].join('\n');

  return {
    text,
    url,
    replyMarkup: {
      inline_keyboard: [[{ text: '▶️ Watch EP.1', url }]],
    },
  };
}

function formatSlot16Message(
  newItems: DigestDramaCandidate[],
  mostWatchedItems: DigestDramaCandidate[],
  dateLabel: string,
  siteOrigin: string
): string {
  const sections: string[] = [
    `📅 <b>Daily digest · ${escapeTelegramDigestHtml(dateLabel)}</b>`,
  ];

  if (newItems.length > 0) {
    sections.push('', '🆕 <b>New today</b>', ...buildNewTodayLines(newItems, siteOrigin));
  }

  if (mostWatchedItems.length > 0) {
    const watchedLines = mostWatchedItems.slice(0, 5).map((item, idx) => {
      const url = buildDramaChannelUrl(item, siteOrigin);
      const views = Math.max(0, item.weeklyViews || item.totalViews || item.dailyViews || 0);
      return `${idx + 1}. <a href="${escapeTelegramDigestHtml(url)}">${escapeTelegramDigestHtml(item.title)}</a> · 👁 ${escapeTelegramDigestHtml(views.toLocaleString('id-ID'))}`;
    });
    sections.push('', '🔥 <b>Most watched this week</b>', ...watchedLines);
  }

  return sections.join('\n');
}

function formatSlot19Message(
  item: DigestDramaCandidate,
  siteOrigin: string
): { text: string; replyMarkup: TelegramInlineKeyboardMarkup; url: string } {
  const url = buildDramaChannelUrl(item, siteOrigin);
  const genreLabel = formatGenreLabel(item.genres);
  const episodes = Math.max(1, Math.floor(Number(item.chapterCount) || 1));
  const synopsis = buildTwoSentenceSynopsis(item.description, {
    title: item.title,
    genres: item.genres,
    chapterCount: episodes,
    isNightHook: true,
  });

  const text = [
    `🌙 <b>Nonton malam ini: ${escapeTelegramDigestHtml(item.title)}</b>`,
    '',
    `${escapeTelegramDigestHtml(genreLabel)} · ${episodes} episodes`,
    escapeTelegramDigestHtml(synopsis),
    '',
    'Spin GRAM gratis di Mini App LayarDrama, menangkan sampai 100 GRAM.',
  ].join('\n');

  return {
    text,
    url,
    replyMarkup: {
      inline_keyboard: [[{ text: '▶️ Watch EP.1', url }]],
    },
  };
}

async function sendTelegramChannelPost(params: {
  token: string;
  channelId: string;
  text: string;
  replyMarkup?: TelegramInlineKeyboardMarkup;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; messageId: number | null; error?: string }> {
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return { ok: false, messageId: null, error: 'fetch_unavailable' };
  }

  const endpoint = `https://api.telegram.org/bot${encodeURIComponent(params.token)}/sendMessage`;
  const body = JSON.stringify({
    chat_id: params.channelId,
    text: params.text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(params.replyMarkup ? { reply_markup: params.replyMarkup } : {}),
  });

  let lastError = 'Telegram sendMessage failed';
  for (let attempt = 0; attempt <= MAX_TELEGRAM_RETRIES; attempt += 1) {
    try {
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(TELEGRAM_SEND_TIMEOUT_MS),
      });

      const rawText = await res.text().catch(() => '');
      type TelegramSendMessageApiResponse = {
        ok?: boolean;
        description?: string;
        parameters?: { retry_after?: number };
        result?: { message_id?: number };
      };
      let parsed: TelegramSendMessageApiResponse | null = null;
      try {
        parsed = rawText ? (JSON.parse(rawText) as TelegramSendMessageApiResponse) : null;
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
    let text = '';
    let replyMarkup: TelegramInlineKeyboardMarkup | undefined;
    let dramaKeys: string[] = [];
    let primaryDramaKey = '';
    let primaryDramaTitle = '';
    let primaryDramaUrl = '';
    let primaryItem: DigestDramaCandidate | null = null;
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
      text = formatSlot09Message(selected, dateLabel, siteOrigin);
      dramaKeys = selected.map((d) => makeDigestDramaKey(d.provider, d.dramaId));
      primaryItem = selected[0];
      primaryDramaKey = dramaKeys[0] || '';
      primaryDramaTitle = primaryItem.title;
      primaryDramaUrl = buildDramaChannelUrl(primaryItem, siteOrigin);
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
      text = formatSlot16Message(newItems, weekItems, dateLabel, siteOrigin);
      dramaKeys = Array.from(
        new Set([
          ...newItems.map((d) => makeDigestDramaKey(d.provider, d.dramaId)),
          ...weekItems.map((d) => makeDigestDramaKey(d.provider, d.dramaId)),
        ])
      );
      primaryItem = newItems[0] || weekItems[0] || null;
      primaryDramaKey = primaryItem ? makeDigestDramaKey(primaryItem.provider, primaryItem.dramaId) : '';
      primaryDramaTitle = primaryItem ? primaryItem.title : '';
      primaryDramaUrl = primaryItem ? buildDramaChannelUrl(primaryItem, siteOrigin) : '';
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
      const formatted = formatSlot19Message(chosen, siteOrigin);
      text = formatted.text;
      replyMarkup = formatted.replyMarkup;
      primaryItem = chosen;
      primaryDramaKey = makeDigestDramaKey(chosen.provider, chosen.dramaId);
      primaryDramaTitle = chosen.title;
      primaryDramaUrl = formatted.url;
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
        messageId: null,
        itemsCount,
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
        primaryDrama: primaryDramaInfo,
      };
    }

    const sendRes = await sendTelegramChannelPost({
      token,
      channelId: channel,
      text,
      replyMarkup,
      fetchImpl: options.fetchImpl,
    });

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
        errorMessage: errMsg,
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
        reason: errMsg,
        messageId: null,
        itemsCount,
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
    });

    console.log(
      `[TelegramDigest] Sent slot=${slot} (${slotName}) for ${digestDate} -> ${channel} (message_id=${sendRes.messageId ?? 'unknown'}, items=${itemsCount})`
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
      ...(logRes.duplicateSent ? { reason: 'concurrent_log_already_recorded' } : {}),
      messageId: sendRes.messageId,
      itemsCount,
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
