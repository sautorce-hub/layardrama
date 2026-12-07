import assert from 'node:assert/strict';
import test from 'node:test';
import {
  TG_JOIN_DISMISS_TTL_MS,
  TG_JOIN_POPUP_STORAGE_KEY,
  TG_JOIN_SEEN_TTL_MS,
  hasActiveTelegramJoinSuppression,
  isCrawlerUserAgent,
  persistTelegramJoinPopupState,
} from '../src/utils/tgJoinPopup.ts';

function withMockWindowStorage(run: (store: Map<string, string>) => void) {
  const store = new Map<string, string>();
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  };
  try {
    run(store);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
}

test('Bug 2 TelegramJoinPopup: ld_tg_join_seen_v1 enforces 30d join TTL, 7d close TTL, and crawler suppression', () => {
  assert.equal(
    isCrawlerUserAgent(
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
    ),
    true
  );
  assert.equal(
    isCrawlerUserAgent(
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36'
    ),
    false
  );

  withMockWindowStorage((store) => {
    const t0 = 1_800_000_000_000;
    assert.equal(hasActiveTelegramJoinSuppression(t0), false);

    // Close/dismiss suppresses for 7 days
    persistTelegramJoinPopupState('closed', t0);
    assert.ok(store.has(TG_JOIN_POPUP_STORAGE_KEY));
    assert.equal(hasActiveTelegramJoinSuppression(t0 + TG_JOIN_DISMISS_TTL_MS - 1000), true);
    assert.equal(hasActiveTelegramJoinSuppression(t0 + TG_JOIN_DISMISS_TTL_MS + 1000), false);
    assert.equal(store.has(TG_JOIN_POPUP_STORAGE_KEY), false);

    // Join Bot / Sudah Gabung suppresses for 30 days
    persistTelegramJoinPopupState('joined', t0);
    assert.equal(hasActiveTelegramJoinSuppression(t0 + TG_JOIN_DISMISS_TTL_MS + 1000), true);
    assert.equal(hasActiveTelegramJoinSuppression(t0 + TG_JOIN_SEEN_TTL_MS - 1000), true);
    assert.equal(hasActiveTelegramJoinSuppression(t0 + TG_JOIN_SEEN_TTL_MS + 1000), false);
  });
});
