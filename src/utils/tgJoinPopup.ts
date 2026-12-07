export const TG_JOIN_POPUP_STORAGE_KEY = 'ld_tg_join_seen_v1';
export const TG_JOIN_SEEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const TG_JOIN_DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const DEFAULT_TELEGRAM_CHANNEL_URL = 'https://t.me/LayarDramaChannel';

export type TelegramJoinDismissAction = 'joined' | 'already_joined' | 'closed';

interface StoredJoinPopupState {
  v?: number;
  action?: TelegramJoinDismissAction;
  seenAt?: number;
  expiresAt?: number;
}

const CRAWLER_UA_RE =
  /googlebot|bingbot|yandex|baiduspider|duckduckbot|slurp|facebookexternalhit|twitterbot|whatsapp|telegrambot|applebot|semrushbot|ahrefsbot|mj12bot|dotbot|petalbot|crawler|spider|prerender|lighthouse/i;

export function isCrawlerUserAgent(userAgent?: string): boolean {
  const ua =
    typeof userAgent === 'string'
      ? userAgent
      : typeof navigator !== 'undefined'
        ? navigator.userAgent || ''
        : '';
  return CRAWLER_UA_RE.test(ua);
}

export function hasActiveTelegramJoinSuppression(now = Date.now()): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(TG_JOIN_POPUP_STORAGE_KEY);
    if (!raw) return false;
    if (raw === '1' || raw === 'true') return true;
    const numeric = Number(raw);
    if (Number.isFinite(numeric) && numeric > 0) {
      if (numeric > now) return true;
      window.localStorage.removeItem(TG_JOIN_POPUP_STORAGE_KEY);
      return false;
    }
    const parsed = JSON.parse(raw) as StoredJoinPopupState | null;
    if (parsed && typeof parsed.expiresAt === 'number' && parsed.expiresAt > now) {
      return true;
    }
    window.localStorage.removeItem(TG_JOIN_POPUP_STORAGE_KEY);
    return false;
  } catch {
    return false;
  }
}

export function persistTelegramJoinPopupState(
  action: TelegramJoinDismissAction,
  now = Date.now()
): void {
  if (typeof window === 'undefined') return;
  const ttl =
    action === 'closed' ? TG_JOIN_DISMISS_TTL_MS : TG_JOIN_SEEN_TTL_MS;
  const payload: StoredJoinPopupState = {
    v: 1,
    action,
    seenAt: now,
    expiresAt: now + ttl,
  };
  try {
    window.localStorage.setItem(
      TG_JOIN_POPUP_STORAGE_KEY,
      JSON.stringify(payload)
    );
  } catch {
    // Ignore storage quota or private browsing errors
  }
}
