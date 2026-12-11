/**
 * Suppression + persistence helpers for the "Watch Ad-Free for 24 Hours" popup.
 * Mirrors the TelegramJoinPopup storage pattern in ./tgJoinPopup (JSON payload
 * with shownDate + expiresAt) but uses its own key so the two popups never
 * interfere with each other.
 */

export const TG_FREE_PASS_POPUP_STORAGE_KEY = 'ld_tg_freepass_seen_v1';
export const TG_FREE_PASS_CLAIMED_STORAGE_KEY = 'ld_tg_freepass_claimed_v1';
export const TG_FREE_PASS_SEEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const TG_FREE_PASS_DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Fallback channel URL when /api/tg/config cannot be reached. */
export const FREE_PASS_CHANNEL_URL = 'https://t.me/layardramaapp';

export type FreePassPopupDismissAction = 'claimed' | 'closed';

interface StoredFreePassPopupState {
  v?: number;
  action?: FreePassPopupDismissAction | 'shown';
  shownDate?: string;
  seenAt?: number;
  expiresAt?: number;
}

export function getLocalDateKey(now = Date.now()): string {
  const d = new Date(now);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function hasActiveFreePassPopupSuppression(now = Date.now()): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(TG_FREE_PASS_POPUP_STORAGE_KEY);
    if (!raw) return false;
    if (raw === '1' || raw === 'true') return true;
    const numeric = Number(raw);
    if (Number.isFinite(numeric) && numeric > 0) {
      if (numeric > now) return true;
      window.localStorage.removeItem(TG_FREE_PASS_POPUP_STORAGE_KEY);
      return false;
    }
    const parsed = JSON.parse(raw) as StoredFreePassPopupState | null;
    if (parsed) {
      const todayKey = getLocalDateKey(now);
      if (typeof parsed.shownDate === 'string' && parsed.shownDate === todayKey) {
        return true;
      }
      if (typeof parsed.expiresAt === 'number' && parsed.expiresAt > now) {
        return true;
      }
    }
    window.localStorage.removeItem(TG_FREE_PASS_POPUP_STORAGE_KEY);
    return false;
  } catch {
    return false;
  }
}

export function markFreePassPopupShownToday(now = Date.now()): void {
  if (typeof window === 'undefined') return;
  const todayKey = getLocalDateKey(now);
  try {
    const raw = window.localStorage.getItem(TG_FREE_PASS_POPUP_STORAGE_KEY);
    if (raw) {
      try {
        const existing = JSON.parse(raw) as StoredFreePassPopupState | null;
        if (
          existing &&
          typeof existing.expiresAt === 'number' &&
          existing.expiresAt > now
        ) {
          if (existing.shownDate !== todayKey) {
            window.localStorage.setItem(
              TG_FREE_PASS_POPUP_STORAGE_KEY,
              JSON.stringify({ ...existing, shownDate: todayKey })
            );
          }
          return;
        }
      } catch {
        // Overwrite malformed value below
      }
    }
    const payload: StoredFreePassPopupState = {
      v: 1,
      action: 'shown',
      shownDate: todayKey,
      seenAt: now,
    };
    window.localStorage.setItem(
      TG_FREE_PASS_POPUP_STORAGE_KEY,
      JSON.stringify(payload)
    );
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export function persistFreePassPopupState(
  action: FreePassPopupDismissAction,
  now = Date.now()
): void {
  if (typeof window === 'undefined') return;
  const ttl =
    action === 'closed' ? TG_FREE_PASS_DISMISS_TTL_MS : TG_FREE_PASS_SEEN_TTL_MS;
  const payload: StoredFreePassPopupState = {
    v: 1,
    action,
    shownDate: getLocalDateKey(now),
    seenAt: now,
    expiresAt: now + ttl,
  };
  try {
    window.localStorage.setItem(
      TG_FREE_PASS_POPUP_STORAGE_KEY,
      JSON.stringify(payload)
    );
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

/** Local flag set after a successful claim, so the web popup never re-appears. */
export function hasClaimedFreePassLocally(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(TG_FREE_PASS_CLAIMED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markFreePassClaimedLocally(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(TG_FREE_PASS_CLAIMED_STORAGE_KEY, '1');
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

/** "Dec 13, 2026, 11:59 PM WIB" style expiry label for the popup (English-only). */
export function formatFreePassUntil(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso);
  try {
    return `${new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'Asia/Jakarta',
    }).format(date)} WIB`;
  } catch {
    return date.toISOString();
  }
}
