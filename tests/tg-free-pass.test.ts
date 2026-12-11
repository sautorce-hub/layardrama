import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Pool } from 'pg';

process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.KD_DISABLE_DISK_CACHE = '1';
process.env.KD_SKIP_DOTENV = '1';
process.env.STREAM_SIGNING_SECRET = 'test-stream-signing-secret-for-tests-only';
process.env.SITE_URL = 'https://layar-drama.xyz';
process.env.TELEGRAM_BOT_TOKEN = '123456789:TESTTOKENFORUNITTESTSAAAAAAAAAAAAAAAAAAAA';
process.env.TELEGRAM_BOT_USERNAME = 'LayarDramaBot';
process.env.TELEGRAM_CHANNEL_USERNAME = 'layardramaapp';
process.env.MIN_GRAM_WITHDRAW = '5';
delete process.env.DATABASE_URL;

import { createServerApp, signAuthSessionToken } from '../server.ts';
import { __setTelegramFetchOverrideForTests } from '../server/telegramFetch.ts';
import {
  _resetAdUnlockFallbackForTest,
  _setDbPoolForTest,
  getAdUnlockStatusForActor,
} from '../server/db.ts';
import {
  claimFreePass,
  getFreePassStatus,
  upsertTelegramUserAccount,
} from '../server/tgMiniApp.ts';
import {
  _resetAdMonetizationStateForTest,
  fetchServerAdUnlockStatus,
  shouldGateEpisodePlayback,
} from '../src/utils/adMonetization.ts';
import {
  formatFreePassUntil,
  hasActiveFreePassPopupSuppression,
  hasClaimedFreePassLocally,
  markFreePassClaimedLocally,
  markFreePassPopupShownToday,
  persistFreePassPopupState,
} from '../src/utils/tgFreePassPopup.ts';

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

/** Stand-in for the Telegram Bot API getChatMember call used by claimFreePass. */
function mockTelegramFetch(status: string): typeof fetch {
  return (async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      result: { status, is_member: status === 'member' },
    }),
  })) as unknown as typeof fetch;
}

async function makeLinkedUser(tgId: number): Promise<string> {
  const acc = await upsertTelegramUserAccount({
    tgUser: { id: tgId, first_name: 'Tester', username: `tester_${tgId}` },
  });
  assert.equal(acc.telegramId, tgId);
  return acc.uid;
}

function buildSignedTelegramInitData(params: {
  botToken: string;
  userId: number;
  username?: string;
  firstName?: string;
}): string {
  const authDate = Math.floor(Date.now() / 1000);
  const userJson = JSON.stringify({
    id: params.userId,
    first_name: params.firstName || 'Tester',
    username: params.username || `user_${params.userId}`,
  });
  const kv = new URLSearchParams();
  kv.set('auth_date', String(authDate));
  kv.set('query_id', `AAH-${params.userId}`);
  kv.set('user', userJson);
  const pairs: string[] = [];
  for (const [k, v] of kv.entries()) {
    pairs.push(`${k}=${v}`);
  }
  pairs.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const dataCheckString = pairs.join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(params.botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  kv.set('hash', hash);
  return kv.toString();
}

test('Free pass: channel member claims once (24 hours), second claim is refused without extension', async () => {
  const uid = await makeLinkedUser(9101001);
  const before = Date.now();

  const first = await claimFreePass({ userId: uid, fetchImpl: mockTelegramFetch('member') });
  assert.equal(first.ok, true, 'member claim must succeed');
  if (!first.ok) throw new Error('unreachable');
  const untilMs = new Date(first.freePassUntil).getTime();
  assert.ok(untilMs >= before + TWENTY_FOUR_HOURS_MS - 60_000, 'pass must last ~24 hours');
  assert.ok(untilMs <= Date.now() + TWENTY_FOUR_HOURS_MS + 60_000, 'pass must not exceed 24 hours');
  assert.ok(first.freePassClaimedAt.length > 0);

  const second = await claimFreePass({ userId: uid, fetchImpl: mockTelegramFetch('member') });
  assert.equal(second.ok, false, 'second claim must be refused');
  if (second.ok) throw new Error('unreachable');
  assert.equal(second.reason, 'already_claimed');
  assert.equal(second.freePassUntil, first.freePassUntil, 'second claim must not extend the pass');

  const status = await getFreePassStatus({ userId: uid });
  assert.equal(status.ok, true);
  assert.equal(status.claimed, true);
  assert.equal(status.active, true);
  assert.equal(status.freePassUntil, first.freePassUntil);
  assert.equal(status.telegramLinked, true);
});

test('Free pass: non-member is refused and gets nothing', async () => {
  const uid = await makeLinkedUser(9101002);
  const res = await claimFreePass({ userId: uid, fetchImpl: mockTelegramFetch('left') });
  assert.equal(res.ok, false);
  if (res.ok) throw new Error('unreachable');
  assert.equal(res.reason, 'not_joined');
  assert.equal(res.freePassUntil, null);

  const status = await getFreePassStatus({ userId: uid });
  assert.equal(status.claimed, false);
  assert.equal(status.active, false);
  assert.equal(status.freePassUntil, null);
});

test('Free pass: user without a linked Telegram account is refused', async () => {
  const res = await claimFreePass({
    userId: 'ghost-uid-never-linked',
    fetchImpl: mockTelegramFetch('member'),
  });
  assert.equal(res.ok, false);
  if (res.ok) throw new Error('unreachable');
  assert.equal(res.reason, 'telegram_not_linked');
});

test('Ad gate: active free pass unlocks every block server-side, expired/anon actors stay gated', async () => {
  _resetAdUnlockFallbackForTest();
  process.env.DATABASE_URL = 'postgres://test:test@127.0.0.1:1/testdb';

  const queryHandler = async (sql: string, params: unknown[] = []) => {
    const cleanSql = sql.replace(/\s+/g, ' ').trim().toUpperCase();
    if (cleanSql === 'BEGIN' || cleanSql === 'COMMIT' || cleanSql === 'ROLLBACK') {
      return { rows: [], rowCount: 0 };
    }
    if (cleanSql.includes('FROM USERS') && cleanSql.includes('FREE_PASS_UNTIL')) {
      const [uid] = params as [string];
      if (uid === 'freepass-user') {
        return {
          rows: [{ free_pass_until: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000) }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    }
    if (cleanSql.includes('FROM EPISODE_AD_UNLOCKS')) {
      return { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 0 };
  };
  const mockPool = {
    connect: async () => ({ query: queryHandler, release: () => {} }),
    query: queryHandler,
  } as unknown as Pool;

  _setDbPoolForTest(mockPool);
  try {
    const active = await getAdUnlockStatusForActor('user:freepass-user', 'DramaBoxV2:d100', 6);
    assert.equal(active.freePassActive, true);
    assert.equal(active.allowed, true, 'free pass must allow playback without ads');
    assert.equal(active.adsCompleted, 2);
    assert.ok(active.unlockedBlocks.includes(6), 'requested block must read as unlocked');
    assert.ok(typeof active.freePassUntil === 'string' && active.freePassUntil.length > 0);

    const otherBlock = await getAdUnlockStatusForActor('user:freepass-user', 'DramaBoxV2:d100', 10);
    assert.equal(otherBlock.allowed, true);
    assert.ok(otherBlock.unlockedBlocks.includes(10), 'every block is unlocked, not just one');

    const expired = await getAdUnlockStatusForActor('user:expired-user', 'DramaBoxV2:d100', 6);
    assert.equal(Boolean(expired.freePassActive), false);
    assert.equal(expired.allowed, false, 'expired pass must stay gated');
    assert.equal(expired.adsCompleted, 0);

    const anon = await getAdUnlockStatusForActor('guest:no-pass', 'DramaBoxV2:d100', 6);
    assert.equal(Boolean(anon.freePassActive), false);
    assert.equal(anon.allowed, false, 'anonymous actors can never hold a pass');
  } finally {
    _setDbPoolForTest(null);
    delete process.env.DATABASE_URL;
    _resetAdUnlockFallbackForTest();
  }
});

test('Ad gate client: fetchServerAdUnlockStatus treats a free-pass response as unlocked', async () => {
  _resetAdMonetizationStateForTest();
  const realFetch = globalThis.fetch;
  const untilIso = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
  (globalThis as Record<string, unknown>).fetch = (async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      mediaKey: 'DramaBoxV2:d100',
      unlockedBlocks: [],
      blockStart: 6,
      blockEnd: 9,
      adsCompleted: 0,
      allowed: false,
      adUrls: [],
      freePassActive: true,
      freePassUntil: untilIso,
    }),
  })) as unknown as typeof fetch;
  try {
    const status = await fetchServerAdUnlockStatus('DramaBoxV2:d100', 8);
    assert.equal(status.freePassActive, true);
    assert.equal(status.freePassUntil, untilIso);
    assert.equal(status.allowed, true, 'client must allow playback on free pass');
    assert.equal(status.adsCompleted, 2);
    assert.ok(status.unlockedBlocks.includes(6));
    assert.equal(
      shouldGateEpisodePlayback(8, status.unlockedBlocks, status.adsCompleted),
      false,
      'episode inside the block must not trigger the ad modal'
    );
  } finally {
    globalThis.fetch = realFetch;
    _resetAdMonetizationStateForTest();
  }
});

test('Free-pass popup suppression: shown-today, 7-day dismiss, claimed flag, expiry label', () => {
  const storageMap = new Map<string, string>();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    localStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storageMap.set(k, v);
      },
      removeItem: (k: string) => {
        storageMap.delete(k);
      },
    },
  };
  try {
    assert.equal(hasActiveFreePassPopupSuppression(), false);
    assert.equal(hasClaimedFreePassLocally(), false);

    markFreePassPopupShownToday();
    assert.equal(hasActiveFreePassPopupSuppression(), true, 'shown today suppresses');

    storageMap.clear();
    persistFreePassPopupState('closed');
    assert.equal(hasActiveFreePassPopupSuppression(), true, 'dismiss suppresses for 7 days');

    storageMap.clear();
    persistFreePassPopupState('claimed');
    assert.equal(hasActiveFreePassPopupSuppression(), true, 'claim suppresses for 30 days');

    markFreePassClaimedLocally();
    assert.equal(hasClaimedFreePassLocally(), true);

    const label = formatFreePassUntil('2026-12-13T10:00:00.000Z');
    assert.match(label, /Dec 13, 2026/);
    assert.match(label, /WIB/);
    assert.equal(formatFreePassUntil(null), '');
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
  }
});

test('HTTP: /api/tg/free-pass + /api/tg/claim-free-pass enforce Mini App auth and grant once', async () => {
  const { app } = await createServerApp({ enableVite: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  // Telegram Bot API stub: every getChatMember call reports a channel member.
  const realFetch = globalThis.fetch;
  const telegramStub = (async (
    url: string | URL,
    init?: unknown
  ) => {
    const urlStr = String(url);
    if (urlStr.includes('api.telegram.org')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, result: { status: 'member' } }),
      };
    }
    return (realFetch as typeof fetch)(urlStr, init as RequestInit);
  }) as unknown as typeof fetch;
  (globalThis as Record<string, unknown>).fetch = telegramStub;
  // Server code now calls Telegram through telegramFetch (IPv4 https helper),
  // not globalThis.fetch — mirror the stub there too.
  __setTelegramFetchOverrideForTests(
    telegramStub as unknown as (
      input: string | URL,
      init?: RequestInit
    ) => Promise<Response>
  );

  try {
    // 1. No session at all -> 401
    const noAuthStatus = await fetch(`${baseUrl}/api/tg/free-pass`);
    assert.equal(noAuthStatus.status, 401);
    const noAuthClaim = await fetch(`${baseUrl}/api/tg/claim-free-pass`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(noAuthClaim.status, 401);

    // 2. Regular web session (tgMiniApp not set) -> 403 telegram_mini_app_required
    const webToken = signAuthSessionToken({
      uid: 'google-web-user-1',
      email: 'viewer@example.com',
      displayName: 'Web Viewer',
      photoURL: null,
    });
    for (const [method, path] of [
      ['GET', '/api/tg/free-pass'],
      ['POST', '/api/tg/claim-free-pass'],
    ] as const) {
      const r = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${webToken}`,
          'Content-Type': 'application/json',
          'X-Requested-With': 'LayarDrama',
        },
        ...(method === 'POST' ? { body: JSON.stringify({}) } : {}),
      });
      assert.equal(r.status, 403, `Expected 403 on ${method} ${path} for web session`);
      const body = (await r.json()) as { reason?: string };
      assert.equal(body.reason, 'telegram_mini_app_required');
    }

    // 3. Verified Telegram Mini App session claims the pass
    const tgUserId = 9102001;
    const initData = buildSignedTelegramInitData({
      botToken: process.env.TELEGRAM_BOT_TOKEN!,
      userId: tgUserId,
      username: 'layar_tester',
      firstName: 'Layar',
    });
    const authRes = await fetch(`${baseUrl}/api/tg/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'LayarDrama' },
      body: JSON.stringify({ initData }),
    });
    assert.equal(authRes.status, 200);
    const authJson = (await authRes.json()) as { ok: boolean; sessionToken: string };
    assert.equal(authJson.ok, true);
    const tgHeaders = {
      Authorization: `Bearer ${authJson.sessionToken}`,
      'Content-Type': 'application/json',
      'X-Requested-With': 'LayarDrama',
    };

    const statusBefore = await fetch(`${baseUrl}/api/tg/free-pass`, {
      headers: tgHeaders,
    });
    assert.equal(statusBefore.status, 200);
    const statusBeforeJson = (await statusBefore.json()) as {
      ok: boolean;
      claimed: boolean;
      active: boolean;
    };
    assert.equal(statusBeforeJson.ok, true);
    assert.equal(statusBeforeJson.claimed, false);
    assert.equal(statusBeforeJson.active, false);

    const claim1 = await fetch(`${baseUrl}/api/tg/claim-free-pass`, {
      method: 'POST',
      headers: tgHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(claim1.status, 200);
    const claim1Json = (await claim1.json()) as {
      ok: boolean;
      granted: boolean;
      freePassUntil: string;
    };
    assert.equal(claim1Json.ok, true);
    assert.equal(claim1Json.granted, true);
    const untilMs = new Date(claim1Json.freePassUntil).getTime();
    assert.ok(untilMs > Date.now() + 20 * 60 * 60 * 1000, 'pass must last ~24 hours');

    const claim2 = await fetch(`${baseUrl}/api/tg/claim-free-pass`, {
      method: 'POST',
      headers: tgHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(claim2.status, 200);
    const claim2Json = (await claim2.json()) as {
      ok: boolean;
      reason: string;
      freePassUntil: string;
    };
    assert.equal(claim2Json.ok, false);
    assert.equal(claim2Json.reason, 'already_claimed');
    assert.equal(claim2Json.freePassUntil, claim1Json.freePassUntil);

    const statusAfter = await fetch(`${baseUrl}/api/tg/free-pass`, {
      headers: tgHeaders,
    });
    const statusAfterJson = (await statusAfter.json()) as {
      ok: boolean;
      claimed: boolean;
      active: boolean;
      freePassUntil: string;
    };
    assert.equal(statusAfterJson.claimed, true);
    assert.equal(statusAfterJson.active, true);
    assert.equal(statusAfterJson.freePassUntil, claim1Json.freePassUntil);
  } finally {
    globalThis.fetch = realFetch;
    __setTelegramFetchOverrideForTests(null);
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
