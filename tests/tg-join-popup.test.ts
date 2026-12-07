import assert from 'node:assert/strict';
import test from 'node:test';
import {
  TG_JOIN_DISMISS_TTL_MS,
  TG_JOIN_POPUP_STORAGE_KEY,
  TG_JOIN_SEEN_TTL_MS,
  getLocalDateKey,
  hasActiveTelegramJoinSuppression,
  isBotOrAutomatedBrowser,
  isCrawlerUserAgent,
  markTelegramJoinPopupShownToday,
  persistTelegramJoinPopupState,
} from '../src/utils/tgJoinPopup.ts';

function withMockWindowStorage(
  run: (store: Map<string, string>) => void,
  extraWindowProps: Record<string, unknown> = {}
) {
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
    ...extraWindowProps,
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

test('TelegramJoinPopup: crawler & navigator.webdriver detection blocks Googlebot, Google-InspectionTool, Bingbot, and automated browsers', () => {
  const botUAs = [
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 (compatible; Google-InspectionTool/1.0;)',
    'Mozilla/5.0 (compatible; Bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    'Mozilla/5.0 (compatible; GoogleOther/1.0)',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/131.0.0.0 Safari/537.36',
  ];

  for (const ua of botUAs) {
    assert.equal(isCrawlerUserAgent(ua), true, `Expected crawler UA match for: ${ua}`);
    assert.equal(isBotOrAutomatedBrowser(ua), true, `Expected bot block for: ${ua}`);
  }

  const normalMobileUA =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36';
  assert.equal(isCrawlerUserAgent(normalMobileUA), false);

  withMockWindowStorage(
    () => {
      assert.equal(isBotOrAutomatedBrowser(normalMobileUA), true);
    },
    { navigator: { userAgent: normalMobileUA, webdriver: true } }
  );

  withMockWindowStorage(
    () => {
      assert.equal(isBotOrAutomatedBrowser(normalMobileUA), false);
    },
    { navigator: { userAgent: normalMobileUA, webdriver: false } }
  );
});

test('TelegramJoinPopup: ld_tg_join_seen_v1 enforces max 1x/day shown lock, 7d close TTL, and 30d join TTL', () => {
  withMockWindowStorage((store) => {
    const t0 = new Date(2026, 11, 7, 10, 0, 0).getTime();
    assert.equal(hasActiveTelegramJoinSuppression(t0), false);

    // Showing popup locks it for the rest of the calendar day even on page refresh without clicking close
    markTelegramJoinPopupShownToday(t0);
    assert.ok(store.has(TG_JOIN_POPUP_STORAGE_KEY));
    const parsed = JSON.parse(store.get(TG_JOIN_POPUP_STORAGE_KEY)!);
    assert.equal(parsed.shownDate, getLocalDateKey(t0));
    assert.equal(hasActiveTelegramJoinSuppression(t0 + 3600_000), true);

    // Next calendar day allows showing again if user never dismissed/joined
    const nextDay = new Date(2026, 11, 8, 9, 0, 0).getTime();
    assert.equal(hasActiveTelegramJoinSuppression(nextDay), false);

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
