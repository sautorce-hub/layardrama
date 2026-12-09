import crypto from 'node:crypto';
import {
  getConfiguredSiteUrl,
  getTelegramBotToken,
  getTelegramBotUsername,
} from './config.ts';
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

export interface BotWebAppReplyMarkup {
  inline_keyboard: Array<
    Array<{
      text: string;
      web_app: { url: string };
    }>
  >;
}

export interface BotStartReplyPayload {
  chat_id: number | string;
  text: string;
  parse_mode: 'HTML';
  disable_web_page_preview: boolean;
  reply_markup: BotWebAppReplyMarkup;
}

export interface HandleTelegramBotUpdateResult {
  ok: boolean;
  handled: boolean;
  reason?: string;
  chatId?: number | string;
  startParam?: string;
  webAppUrl?: string;
  messageId?: number | null;
}

const DEFAULT_PUBLIC_BOT_USERNAME = 'layardramaapp_bot';
const TELEGRAM_BOT_TIMEOUT_MS = 10_000;
const MAX_TELEGRAM_BOT_RETRIES = 2;
const MAX_PROCESSED_UPDATE_IDS = 2000;
const processedUpdateIds = new Set<number>();

export function _clearProcessedBotUpdatesForTest(): void {
  processedUpdateIds.clear();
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

export function buildBotStartReplyPayload(params: {
  chatId: number | string;
  firstName?: string;
  startParam: string;
  webOrigin?: string;
}): BotStartReplyPayload {
  const cleanParam = (params.startParam || '').trim();
  const webAppUrl = buildBotStartWebAppUrl(cleanParam, params.webOrigin);
  const safeName =
    typeof params.firstName === 'string' && params.firstName.trim()
      ? `, ${escapeBotHtml(params.firstName.trim().slice(0, 48))}`
      : '';

  const text =
    cleanParam.toLowerCase() === 'spin'
      ? [
          `👋 <b>Selamat datang${safeName} di LayarDrama!</b>`,
          '',
          '🎁 Putar roda keberuntungan di Mini App dan menangkan hadiah GRAM gratis. Klik tombol di bawah untuk langsung buka 👇',
        ].join('\n')
      : cleanParam
        ? [
            `👋 <b>Selamat datang${safeName} di LayarDrama!</b>`,
            '',
            '🎬 Drama pilihanmu sudah siap ditonton gratis sub Indo. Klik tombol di bawah untuk langsung membuka & menonton di Mini App 👇',
          ].join('\n')
        : [
            `👋 <b>Selamat datang${safeName} di LayarDrama!</b>`,
            '',
            '🎬 Nonton drama pendek sub Indo gratis & update episode terbaru setiap hari. Klik tombol di bawah untuk membuka Mini App 👇',
          ].join('\n');

  return {
    chat_id: params.chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    reply_markup: {
      inline_keyboard: [
        [
          {
            text: '▶️ Buka & Tonton',
            web_app: { url: webAppUrl },
          },
        ],
      ],
    },
  };
}

async function callTelegramBotApi<T = unknown>(params: {
  token: string;
  method: string;
  body?: Record<string, unknown>;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; result?: T; error?: string }> {
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return { ok: false, error: 'fetch_unavailable' };
  }

  const endpoint = `https://api.telegram.org/bot${encodeURIComponent(params.token)}/${params.method}`;
  let lastError = `Telegram ${params.method} failed`;

  for (let attempt = 0; attempt <= MAX_TELEGRAM_BOT_RETRIES; attempt += 1) {
    try {
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params.body ?? {}),
        signal: AbortSignal.timeout(TELEGRAM_BOT_TIMEOUT_MS),
      });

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

  const payload = buildBotStartReplyPayload({
    chatId,
    firstName: msg.from?.first_name,
    startParam: parsedCommand.startParam,
    webOrigin: options?.webOrigin,
  });

  const webAppUrl = payload.reply_markup.inline_keyboard[0][0].web_app.url;
  const apiRes = await callTelegramBotApi<{ message_id?: number }>({
    token,
    method: 'sendMessage',
    body: payload as unknown as Record<string, unknown>,
    fetchImpl: options?.fetchImpl,
  });

  if (!apiRes.ok) {
    return {
      ok: false,
      handled: false,
      reason: apiRes.error || 'sendMessage_failed',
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
    messageId:
      typeof apiRes.result?.message_id === 'number'
        ? apiRes.result.message_id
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
