export const TG_JOIN_POPUP_STORAGE_KEY = 'ld_tg_join_seen_v1';
export const TG_JOIN_SEEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const TG_JOIN_DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const DEFAULT_TELEGRAM_CHANNEL_URL = 'https://t.me/LayarDramaChannel';

export type TelegramJoinDismissAction = 'joined' | 'already_joined' | 'closed';

interface StoredJoinPopupState {
  v?: number;
  action?: TelegramJoinDismissAction | 'shown';
  shownDate?: string;
  seenAt?: number;
  expiresAt?: number;
}

const CRAWLER_UA_RE =
  /googlebot|google-inspectiontool|inspectiontool|googleother|google-read-aloud|adsbot-google|mediapartners-google|apis-google|storebot-google|duplexweb-google|bingbot|adidxbot|bingpreview|yandex|baiduspider|duckduckbot|slurp|sogou|exabot|facebot|facebookexternalhit|twitterbot|whatsapp|telegrambot|applebot|semrushbot|ahrefsbot|mj12bot|dotbot|petalbot|bytespider|gptbot|claudebot|oai-searchbot|perplexitybot|headlesschrome|phantomjs|playwright|puppeteer|selenium|webdriver|crawler|spider|prerender|lighthouse|pagespeed|gtmetrix/i;

export function getLocalDateKey(now = Date.now()): string {
  const d = new Date(now);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function isCrawlerUserAgent(userAgent?: string): boolean {
  const ua =
    typeof userAgent === 'string'
      ? userAgent
      : typeof navigator !== 'undefined'
        ? navigator.userAgent || ''
        : '';
  return CRAWLER_UA_RE.test(ua);
}

export function isBotOrAutomatedBrowser(userAgent?: string): boolean {
  if (isCrawlerUserAgent(userAgent)) {
    return true;
  }

  try {
    if (
      typeof navigator !== 'undefined' &&
      Boolean((navigator as { webdriver?: unknown }).webdriver)
    ) {
      return true;
    }
    if (typeof window !== 'undefined') {
      const nav = window.navigator as { webdriver?: unknown } | undefined;
      if (nav && Boolean(nav.webdriver)) {
        return true;
      }
      const win = window as unknown as Record<string, unknown>;
      if (
        win._phantom ||
        win.callPhantom ||
        win.__nightmare ||
        win.__webdriver_evaluate ||
        win.__selenium_evaluate ||
        win.__fxdriver_evaluate ||
        win.__webdriver_unwrapped ||
        win.__driver_evaluate
      ) {
        return true;
      }
    }
    if (
      typeof document !== 'undefined' &&
      Boolean(document.documentElement?.getAttribute?.('webdriver'))
    ) {
      return true;
    }
  } catch {
    // Ignore restricted global access
  }

  return false;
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
    if (parsed) {
      const todayKey = getLocalDateKey(now);
      if (typeof parsed.shownDate === 'string' && parsed.shownDate === todayKey) {
        return true;
      }
      if (typeof parsed.expiresAt === 'number' && parsed.expiresAt > now) {
        return true;
      }
    }
    window.localStorage.removeItem(TG_JOIN_POPUP_STORAGE_KEY);
    return false;
  } catch {
    return false;
  }
}

export function markTelegramJoinPopupShownToday(now = Date.now()): void {
  if (typeof window === 'undefined') return;
  const todayKey = getLocalDateKey(now);
  try {
    const raw = window.localStorage.getItem(TG_JOIN_POPUP_STORAGE_KEY);
    if (raw) {
      try {
        const existing = JSON.parse(raw) as StoredJoinPopupState | null;
        if (
          existing &&
          typeof existing.expiresAt === 'number' &&
          existing.expiresAt > now
        ) {
          if (existing.shownDate !== todayKey) {
            window.localStorage.setItem(
              TG_JOIN_POPUP_STORAGE_KEY,
              JSON.stringify({ ...existing, shownDate: todayKey })
            );
          }
          return;
        }
      } catch {
        // Overwrite malformed value below
      }
    }
    const payload: StoredJoinPopupState = {
      v: 1,
      action: 'shown',
      shownDate: todayKey,
      seenAt: now,
    };
    window.localStorage.setItem(
      TG_JOIN_POPUP_STORAGE_KEY,
      JSON.stringify(payload)
    );
  } catch {
    // Ignore storage quota or private browsing errors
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
    shownDate: getLocalDateKey(now),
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
