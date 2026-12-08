import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.KD_DISABLE_DISK_CACHE = '1';
process.env.KD_SKIP_DOTENV = '1';
process.env.STREAM_SIGNING_SECRET = 'test-signing-secret-tg-spin';
process.env.SITE_URL = 'https://layar-drama.xyz';
process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_BOT_TOKEN_FOR_MINIAPP_SPIN';
process.env.TELEGRAM_BOT_USERNAME = 'LayarDramaBot';
process.env.TELEGRAM_CHANNEL_USERNAME = 'LayarDramaChannel';
process.env.MIN_GRAM_WITHDRAW = '5';
delete process.env.DATABASE_URL;

import type { Pool } from 'pg';
import { createServerApp, signAuthSessionToken } from '../server.ts';
import {
  _setDbPoolForTest,
  DatabaseUnavailableError,
  getCanonicalResetPeriod,
} from '../server/db.ts';
import {
  claimDailyActiveWatchSpin,
  claimDailyDramaCheckinSpin,
  claimDailyReferralShareSpin,
  claimReferralMilestoneSpin,
  executeLuckySpin,
  getTelegramLeaderboard,
  maskLeaderboardIdentity,
  parseTelegramStartParam,
  verifyTelegramChannelMembership,
  verifyTelegramWebAppInitData,
} from '../server/tgMiniApp.ts';
import {
  getTelegramMiniAppLink,
  normalizeReferralCodeValue,
  parseTelegramStartParam as parseClientStartParam,
} from '../src/config/auth.ts';

function buildSignedTelegramInitData(params: {
  botToken: string;
  userId: number;
  username?: string;
  firstName?: string;
  startParam?: string;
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
  if (params.startParam) {
    kv.set('start_param', params.startParam);
  }

  const pairs: string[] = [];
  for (const [k, v] of kv.entries()) {
    pairs.push(`${k}=${v}`);
  }
  pairs.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const dataCheckString = pairs.join('\n');

  const secretKey = crypto
    .createHmac('sha256', 'WebAppData')
    .update(params.botToken)
    .digest();
  const hash = crypto
    .createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest('hex');

  kv.set('hash', hash);
  return kv.toString();
}

test('T1. /api/tg/* Spin endpoints reject regular web sessions and accept verified Telegram Mini App initData', async () => {
  const { app } = await createServerApp({ enableVite: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. /api/tg/config omits probability weights from public segments
    const cfgRes = await fetch(`${baseUrl}/api/tg/config`);
    assert.equal(cfgRes.status, 200);
    const cfgJson = (await cfgRes.json()) as {
      ok: boolean;
      minGramWithdraw: number;
      segments: Array<Record<string, unknown>>;
    };
    assert.equal(cfgJson.ok, true);
    assert.equal(cfgJson.minGramWithdraw, 5);
    assert.ok(Array.isArray(cfgJson.segments) && cfgJson.segments.length === 11);
    for (const seg of cfgJson.segments) {
      assert.equal('weight' in seg, false, 'Public spin segments must not expose weight');
      assert.equal('winRateLabel' in seg, false, 'Public spin segments must not expose winRateLabel');
      assert.equal('winRate' in seg, false, 'Public spin segments must not expose winRate');
      assert.equal('chance' in seg, false, 'Public spin segments must not expose chance');
      assert.equal('probability' in seg, false, 'Public spin segments must not expose probability');
    }

    // 2. Regular web session token (tgMiniApp not set) is rejected with 403 on all Spin/GRAM endpoints
    const webToken = signAuthSessionToken({
      uid: 'google-web-user-1',
      email: 'viewer@example.com',
      displayName: 'Web Viewer',
      photoURL: null,
    });
    const protectedEndpoints: Array<{ method: 'GET' | 'POST'; path: string; body?: unknown }> = [
      { method: 'GET', path: '/api/tg/wallet' },
      { method: 'GET', path: '/api/tg/leaderboard?period=all' },
      { method: 'POST', path: '/api/tg/verify-channel', body: {} },
      { method: 'POST', path: '/api/tg/share-daily', body: { channel: 'telegram' } },
      { method: 'POST', path: '/api/tg/watch-daily', body: {} },
      { method: 'POST', path: '/api/tg/checkin-daily', body: {} },
      { method: 'POST', path: '/api/tg/referral-milestone', body: {} },
      { method: 'POST', path: '/api/tg/spin', body: {} },
      {
        method: 'POST',
        path: '/api/tg/claim',
        body: {
          gramAmount: 5,
          method: 'telegram_wallet',
          destinationAccount: '@viewer',
          accountHolderName: 'Web Viewer',
        },
      },
    ];
    for (const ep of protectedEndpoints) {
      const r = await fetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: {
          Authorization: `Bearer ${webToken}`,
          'Content-Type': 'application/json',
          'X-Requested-With': 'LayarDrama',
        },
        ...(ep.method === 'POST' ? { body: JSON.stringify(ep.body ?? {}) } : {}),
      });
      assert.equal(r.status, 403, `Expected 403 on ${ep.method} ${ep.path} for web session`);
      const body = (await r.json()) as { reason?: string };
      assert.equal(body.reason, 'telegram_mini_app_required');
    }

    // 3. Authenticate via signed Telegram WebApp initData verified with TELEGRAM_BOT_TOKEN
    const tgUserId = 900112233;
    const initData = buildSignedTelegramInitData({
      botToken: process.env.TELEGRAM_BOT_TOKEN!,
      userId: tgUserId,
      username: 'layar_tester',
      firstName: 'Layar',
    });
    const verified = verifyTelegramWebAppInitData(initData);
    assert.equal(verified.valid, true);

    const authRes = await fetch(`${baseUrl}/api/tg/auth`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'LayarDrama',
      },
      body: JSON.stringify({ initData }),
    });
    assert.equal(authRes.status, 200);
    const authJson = (await authRes.json()) as {
      ok: boolean;
      sessionToken: string;
      wallet: {
        userId: string;
        spinTickets: number;
        dailyShareClaimedToday: boolean;
        telegramChannelSpinGranted: boolean;
        segments: Array<Record<string, unknown>>;
      };
    };
    assert.equal(authJson.ok, true);
    assert.ok(authJson.sessionToken);
    assert.equal(authJson.wallet.spinTickets, 0);
    assert.equal(authJson.wallet.dailyShareClaimedToday, false);
    assert.equal(authJson.wallet.telegramChannelSpinGranted, false);
    for (const seg of authJson.wallet.segments) {
      assert.equal('weight' in seg, false);
    }

    // 4. Daily Referral Share awards +1 Spin ONCE per day via POST /api/tg/share-daily
    const share1 = await fetch(`${baseUrl}/api/tg/share-daily`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authJson.sessionToken}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'LayarDrama',
      },
      body: JSON.stringify({ channel: 'telegram' }),
    });
    assert.equal(share1.status, 200);
    const share1Json = (await share1.json()) as {
      ok: boolean;
      granted: boolean;
      alreadyClaimed: boolean;
      spinsAwarded: number;
      spinTickets: number;
      wallet: { dailyShareClaimedToday: boolean };
    };
    assert.equal(share1Json.ok, true);
    assert.equal(share1Json.granted, true);
    assert.equal(share1Json.alreadyClaimed, false);
    assert.equal(share1Json.spinsAwarded, 1);
    assert.equal(share1Json.spinTickets, 1);
    assert.equal(share1Json.wallet.dailyShareClaimedToday, true);

    // Duplicate same-day share does NOT award extra spin
    const share2 = await fetch(`${baseUrl}/api/tg/share-daily`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authJson.sessionToken}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'LayarDrama',
      },
      body: JSON.stringify({ channel: 'telegram' }),
    });
    assert.equal(share2.status, 200);
    const share2Json = (await share2.json()) as {
      granted: boolean;
      alreadyClaimed: boolean;
      spinsAwarded: number;
      spinTickets: number;
    };
    assert.equal(share2Json.granted, false);
    assert.equal(share2Json.alreadyClaimed, true);
    assert.equal(share2Json.spinsAwarded, 0);
    assert.equal(share2Json.spinTickets, 1);

    // 5. Server-side RNG spin executes using the earned ticket & updates history
    const spinRes = await fetch(`${baseUrl}/api/tg/spin`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authJson.sessionToken}`,
        'Content-Type': 'application/json',
        'X-Requested-With': 'LayarDrama',
      },
      body: JSON.stringify({}),
    });
    assert.equal(spinRes.status, 200);
    const spinJson = (await spinRes.json()) as {
      ok: boolean;
      spin: { segmentId: string; segmentLabel: string };
      segmentIndex: number;
      spinTickets: number;
    };
    assert.equal(spinJson.ok, true);
    assert.ok(spinJson.spin.segmentId);
    assert.ok(spinJson.segmentIndex >= 0 && spinJson.segmentIndex < 11);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('T2. Join Channel task grants +1 Spin once idempotently via Bot API getChatMember', async () => {
  const uid = 'tg_777888999';
  const initData = buildSignedTelegramInitData({
    botToken: process.env.TELEGRAM_BOT_TOKEN!,
    userId: 777888999,
    username: 'channel_tester',
  });
  const { app } = await createServerApp({ enableVite: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  try {
    const authRes = await fetch(`http://127.0.0.1:${port}/api/tg/auth`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'LayarDrama',
      },
      body: JSON.stringify({ initData }),
    });
    assert.equal(authRes.status, 200);

    const mockMemberFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({ ok: true, result: { status: 'member' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    const firstVerify = await verifyTelegramChannelMembership({
      userId: uid,
      fetchImpl: mockMemberFetch,
    });
    assert.equal(firstVerify.ok, true);
    if (firstVerify.ok) {
      assert.equal(firstVerify.joined, true);
      assert.equal(firstVerify.spinAwarded, 1);
    }

    // Re-verifying does NOT grant a duplicate +1 Spin
    const secondVerify = await verifyTelegramChannelMembership({
      userId: uid,
      fetchImpl: mockMemberFetch,
    });
    assert.equal(secondVerify.ok, true);
    if (secondVerify.ok) {
      assert.equal(secondVerify.joined, true);
      assert.equal(secondVerify.spinAwarded, 0);
    }

    // Daily share still awards +1 cleanly
    const shareRes = await claimDailyReferralShareSpin({ userId: uid });
    assert.equal(shareRes.granted, true);
    assert.equal(shareRes.spinTickets, 2);

    const spin = await executeLuckySpin({ userId: uid });
    assert.equal(spin.ok, true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('T3. UI & config cleanly hide Prize Pool modal, gate Spin to Telegram Mini App, and contain zero points leftovers', () => {
  const tgView = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/TelegramMiniAppView.tsx'),
    'utf8'
  );
  assert.equal(tgView.includes('hadiahModalOpen'), false);
  assert.equal(tgView.includes('Daftar Hadiah Layar Putar'), false);
  assert.equal(tgView.includes('Spin Arena Prize Pool'), false);
  assert.equal(tgView.includes('{seg.weight}%'), false);
  assert.equal(tgView.includes('claimDailyReferralShareApi'), true);
  assert.equal(tgView.includes('claimDailyWatchSpinApi'), true);
  assert.equal(tgView.includes('claimDailyCheckinSpinApi'), true);
  assert.equal(tgView.includes('claimReferralMilestoneSpinApi'), true);
  assert.equal(tgView.includes('getProductionReferralUrl'), false);

  const refModal = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/TelegramReferralRedirectModal.tsx'),
    'utf8'
  );
  assert.equal(refModal.includes('Buka di Telegram Sekarang'), true);
  assert.equal(refModal.includes('Salin Link'), true);
  assert.equal(refModal.includes('formatCanonicalTime'), true);
  assert.equal(refModal.includes('window.open'), false);
  assert.equal(refModal.includes('window.alert'), false);

  for (const relPath of [
    'src/components/Navbar.tsx',
    'src/components/Footer.tsx',
    'src/components/UserDashboard.tsx',
    'src/components/AuthProfileModal.tsx',
    'src/App.tsx',
  ]) {
    const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
    assert.equal(
      content.includes('isTelegramMiniAppContext'),
      true,
      `${relPath} must check isTelegramMiniAppContext() before showing Spin entry points`
    );
  }

  const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');
  assert.equal(envExample.includes('SPIN_COST_POINTS'), false);

  const seoProg = fs.readFileSync(
    path.resolve(process.cwd(), 'src/utils/programmaticSeo.ts'),
    'utf8'
  );
  assert.equal(seoProg.includes('poin hadiah'), false);
});

test('T4. Telegram referral link uses ?startapp=ref_<CODE> and parses LDC27CA3F6 cleanly', () => {
  const tgUrl = getTelegramMiniAppLink('LDC27CA3F6', 'LayarDramaBot');
  assert.equal(tgUrl, 'https://t.me/LayarDramaBot?startapp=ref_LDC27CA3F6');

  const tgUrlNoDup = getTelegramMiniAppLink('ref_LDC27CA3F6', '@CustomBot');
  assert.equal(tgUrlNoDup, 'https://t.me/CustomBot?startapp=ref_LDC27CA3F6');

  assert.equal(normalizeReferralCodeValue('ref_LDC27CA3F6'), 'LDC27CA3F6');
  assert.equal(parseTelegramStartParam('ref_LDC27CA3F6').referralCode, 'LDC27CA3F6');
  assert.equal(parseClientStartParam('ref_LDC27CA3F6').referralCode, 'LDC27CA3F6');
});

test('T5. Daily Check-in, 15m Active Watch, and 3-Referral Milestone award Spin tickets atomically in PostgreSQL and reject duplicates/abuse', async () => {
  const todayKey = getCanonicalResetPeriod().periodKey;
  const dbState = {
    users: new Map<string, { uid: string; spin_tickets: number; gram_balance_micros: number }>([
      ['uid-1', { uid: 'uid-1', spin_tickets: 0, gram_balance_micros: 0 }],
    ]),
    securitySignals: new Map<string, string>(),
    watchTelemetry: new Map<string, { today_watch_seconds: number; today_date_key: string; risk_flag: string }>([
      ['uid-1', { today_watch_seconds: 600, today_date_key: todayKey, risk_flag: '' }],
    ]),
    dailyWatchClaims: new Set<string>(),
    dailyCheckinClaims: new Set<string>(),
    validReferralCount: 2,
    milestoneLogs: new Set<string>(),
  };

  const runMockQuery = async (sqlText: string, params: unknown[] = []) => {
    const sql = sqlText.replace(/\s+/g, ' ').trim();
    if (
      sql === 'BEGIN' ||
      sql === 'COMMIT' ||
      sql === 'ROLLBACK' ||
      sql.startsWith('SELECT pg_advisory_xact_lock')
    ) {
      return { rows: [] };
    }
    if (sql.startsWith('INSERT INTO users')) {
      const uid = String(params[0]);
      if (!dbState.users.has(uid)) {
        dbState.users.set(uid, { uid, spin_tickets: 0, gram_balance_micros: 0 });
      }
      return { rows: [] };
    }
    if (sql.includes('FROM user_security_signals WHERE user_id = $1')) {
      const flag = dbState.securitySignals.get(String(params[0])) || '';
      return { rows: flag ? [{ risk_flag: flag }] : [] };
    }
    if (sql.includes('FROM watch_telemetry WHERE user_id = $1')) {
      const row = dbState.watchTelemetry.get(String(params[0]));
      return { rows: row ? [row] : [] };
    }
    if (sql.includes('SELECT id FROM daily_watch_spin_claims WHERE user_id = $1 AND claim_date = $2')) {
      const key = `${params[0]}:${params[1]}`;
      return { rows: dbState.dailyWatchClaims.has(key) ? [{ id: key }] : [] };
    }
    if (sql.startsWith('INSERT INTO daily_watch_spin_claims')) {
      const key = `${params[1]}:${params[2]}`;
      if (dbState.dailyWatchClaims.has(key)) return { rows: [] };
      dbState.dailyWatchClaims.add(key);
      return { rows: [{ id: String(params[0]) }] };
    }
    if (sql.startsWith('INSERT INTO daily_checkin_spins')) {
      const key = `${params[1]}:${params[2]}`;
      if (dbState.dailyCheckinClaims.has(key)) return { rows: [] };
      dbState.dailyCheckinClaims.add(key);
      return { rows: [{ id: String(params[0]) }] };
    }
    if (sql.includes('COUNT(*)::int AS valid_count FROM referrals')) {
      return { rows: [{ valid_count: dbState.validReferralCount }] };
    }
    if (sql.includes('SELECT milestone_count FROM referral_milestone_spin_logs WHERE user_id = $1')) {
      const rows = Array.from(dbState.milestoneLogs)
        .filter((k) => k.startsWith(`${params[0]}:`))
        .map((k) => ({ milestone_count: Number(k.split(':')[1]) }));
      return { rows };
    }
    if (sql.startsWith('INSERT INTO referral_milestone_spin_logs')) {
      const key = `${params[1]}:${params[2]}`;
      if (dbState.milestoneLogs.has(key)) return { rows: [] };
      dbState.milestoneLogs.add(key);
      return { rows: [{ id: String(params[0]) }] };
    }
    if (sql.startsWith('UPDATE users SET spin_tickets = COALESCE(spin_tickets, 0) + 1')) {
      const u = dbState.users.get(String(params[0]))!;
      u.spin_tickets += 1;
      return { rows: [{ spin_tickets: u.spin_tickets }] };
    }
    if (sql.startsWith('UPDATE users SET spin_tickets = COALESCE(spin_tickets, 0) + $2')) {
      const u = dbState.users.get(String(params[0]))!;
      u.spin_tickets += Number(params[1]) || 0;
      return { rows: [{ spin_tickets: u.spin_tickets }] };
    }
    if (sql.includes('SELECT spin_tickets FROM users WHERE uid = $1')) {
      const u = dbState.users.get(String(params[0]));
      return { rows: u ? [{ spin_tickets: u.spin_tickets }] : [] };
    }
    return { rows: [] };
  };

  const mockPool = {
    query: runMockQuery,
    connect: async () => ({
      query: runMockQuery,
      release: () => {},
    }),
  } as unknown as Pool;

  process.env.DATABASE_URL = 'postgresql://mock:mock@127.0.0.1:5432/layardrama';
  _setDbPoolForTest(mockPool);

  try {
    // a. 15m Active Watch rejected at 600s, succeeds once at 900s
    const watchEarly = await claimDailyActiveWatchSpin({ userId: 'uid-1' });
    assert.equal(watchEarly.ok, false);
    if (!watchEarly.ok) {
      assert.equal(watchEarly.reason, 'watch_target_not_met');
      assert.equal(watchEarly.watchedSeconds, 600);
      assert.equal(watchEarly.requiredSeconds, 900);
    }

    dbState.watchTelemetry.set('uid-1', {
      today_watch_seconds: 905,
      today_date_key: todayKey,
      risk_flag: '',
    });
    const watchOk = await claimDailyActiveWatchSpin({ userId: 'uid-1' });
    assert.equal(watchOk.ok, true);
    if (watchOk.ok) {
      assert.equal(watchOk.granted, true);
      assert.equal(watchOk.spinsAwarded, 1);
      assert.equal(watchOk.spinTickets, 1);
    }

    const watchDup = await claimDailyActiveWatchSpin({ userId: 'uid-1' });
    assert.equal(watchDup.ok, true);
    if (watchDup.ok) {
      assert.equal(watchDup.granted, false);
      assert.equal(watchDup.alreadyClaimed, true);
      assert.equal(watchDup.spinTickets, 1);
    }

    // b. Daily Drama Check-in grants +1 once per day
    const checkinOk = await claimDailyDramaCheckinSpin({ userId: 'uid-1' });
    assert.equal(checkinOk.ok, true);
    if (checkinOk.ok) {
      assert.equal(checkinOk.granted, true);
      assert.equal(checkinOk.spinsAwarded, 1);
      assert.equal(checkinOk.spinTickets, 2);
    }
    const checkinDup = await claimDailyDramaCheckinSpin({ userId: 'uid-1' });
    assert.equal(checkinDup.ok, true);
    if (checkinDup.ok) {
      assert.equal(checkinDup.granted, false);
      assert.equal(checkinDup.alreadyClaimed, true);
      assert.equal(checkinDup.spinTickets, 2);
    }

    // c. 3 Valid Referrals Milestone grants +1 every 3 qualified referrals
    const msBefore = await claimReferralMilestoneSpin({ userId: 'uid-1' });
    assert.equal(msBefore.ok, false);
    if (!msBefore.ok) {
      assert.equal(msBefore.reason, 'milestone_not_reached');
      assert.equal(msBefore.validReferralCount, 2);
    }

    dbState.validReferralCount = 3;
    const ms3 = await claimReferralMilestoneSpin({ userId: 'uid-1' });
    assert.equal(ms3.ok, true);
    if (ms3.ok) {
      assert.equal(ms3.granted, true);
      assert.equal(ms3.spinsAwarded, 1);
      assert.equal(ms3.spinTickets, 3);
      assert.deepEqual(ms3.claimedMilestones, [3]);
    }

    const ms3Dup = await claimReferralMilestoneSpin({ userId: 'uid-1' });
    assert.equal(ms3Dup.ok, true);
    if (ms3Dup.ok) {
      assert.equal(ms3Dup.granted, false);
      assert.equal(ms3Dup.spinsAwarded, 0);
      assert.equal(ms3Dup.spinTickets, 3);
    }

    dbState.validReferralCount = 6;
    const ms6 = await claimReferralMilestoneSpin({ userId: 'uid-1' });
    assert.equal(ms6.ok, true);
    if (ms6.ok) {
      assert.equal(ms6.granted, true);
      assert.equal(ms6.spinsAwarded, 1);
      assert.equal(ms6.spinTickets, 4);
      assert.deepEqual(ms6.claimedMilestones, [3, 6]);
    }

    // d. Anti-cheat risk flag blocks claims
    dbState.securitySignals.set('uid-1', 'multi_account_device');
    const blockedCheckin = await claimDailyDramaCheckinSpin({ userId: 'uid-1' });
    assert.equal(blockedCheckin.ok, false);
    if (!blockedCheckin.ok) {
      assert.equal(blockedCheckin.reason, 'anti_cheat_blocked');
    }
  } finally {
    _setDbPoolForTest(null);
    delete process.env.DATABASE_URL;
  }
});

test('T6. Top Leaderboard masks identities, ranks PG rows across periods, serves /api/tg/leaderboard, and enforces anti-copy/no legacy brands', async () => {
  assert.equal(maskLeaderboardIdentity('Layar Viewer', 'budi_setiawan', 'uid-1').startsWith('@bu'), true);
  assert.equal(maskLeaderboardIdentity('Siti Rahmawati', null, 'uid-2').includes('*'), true);
  assert.equal(maskLeaderboardIdentity('', null, 'abcdef12'), 'ab***12');

  process.env.DATABASE_URL = 'postgres://mock:mock@127.0.0.1:5432/layardrama';
  let emptyMode = false;

  const mockLeaderboardRows = [
    {
      uid: 'uid-top-1',
      display_name: 'Nadia Putri',
      telegram_username: 'nadiaputri',
      gram_micros: '18500000',
      valid_referrals: '14',
      rank: 1,
      total_ranked: 12,
    },
    {
      uid: 'uid-top-2',
      display_name: 'Rizky Pratama',
      telegram_username: 'rizky_p',
      gram_micros: '12000000',
      valid_referrals: '9',
      rank: 2,
      total_ranked: 12,
    },
    {
      uid: 'uid-outside-12',
      display_name: 'Dewi Lestari',
      telegram_username: 'dewi_id',
      gram_micros: '1250000',
      valid_referrals: '1',
      rank: 12,
      total_ranked: 12,
    },
  ];

  const mockPool = {
    connect: async () => ({
      query: async () => ({ rows: [], rowCount: 0 }),
      release: () => {},
    }),
    query: async (sql: string) => {
      if (sql.includes('ROW_NUMBER() OVER')) {
        return { rows: emptyMode ? [] : mockLeaderboardRows, rowCount: emptyMode ? 0 : mockLeaderboardRows.length };
      }
      if (sql.includes('FROM users WHERE uid = $1')) {
        return { rows: [{ display_name: 'Dewi Lestari', telegram_username: 'dewi_id' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  _setDbPoolForTest(mockPool);
  try {
    const allLb = await getTelegramLeaderboard({
      userId: 'uid-outside-12',
      period: 'all',
      isIndonesian: true,
    });
    assert.equal(allLb.ok, true);
    assert.equal(allLb.source, 'database');
    assert.equal(allLb.timeZoneLabel, 'WIB');
    assert.equal(allLb.totalRankedUsers, 12);
    assert.equal(allLb.entries.length, 2);
    assert.equal(allLb.entries[0].rank, 1);
    assert.equal(allLb.entries[0].gramEarned, 18.5);
    assert.equal(allLb.entries[0].maskedName.startsWith('@na'), true);
    assert.ok(allLb.currentUser);
    assert.equal(allLb.currentUser?.rank, 12);
    assert.equal(allLb.currentUser?.inTopTen, false);
    assert.equal(allLb.currentUser?.gramEarned, 1.25);

    const weeklyUtc = await getTelegramLeaderboard({
      userId: 'uid-top-1',
      period: 'weekly',
      isIndonesian: false,
    });
    assert.equal(weeklyUtc.period, 'weekly');
    assert.equal(weeklyUtc.timeZoneLabel, 'UTC');
    assert.equal(weeklyUtc.currentUser?.inTopTen, true);
    assert.equal(weeklyUtc.currentUser?.rank, 1);

    emptyMode = true;
    const emptyLb = await getTelegramLeaderboard({
      userId: 'uid-outside-12',
      period: 'daily',
      isIndonesian: true,
    });
    assert.equal(emptyLb.period, 'daily');
    assert.equal(emptyLb.entries.length, 0);
    assert.equal(emptyLb.totalRankedUsers, 0);
  } finally {
    _setDbPoolForTest(null);
    delete process.env.DATABASE_URL;
  }

  // Verify /api/tg/leaderboard HTTP response with verified Telegram Mini App initData
  const { app } = await createServerApp({ enableVite: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const initData = buildSignedTelegramInitData({
      botToken: process.env.TELEGRAM_BOT_TOKEN!,
      userId: 99123456,
      username: 'leader_tester',
      firstName: 'Leader',
    });
    const authRes = await fetch(`${baseUrl}/api/tg/auth`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'LayarDrama',
      },
      body: JSON.stringify({ initData }),
    });
    assert.equal(authRes.status, 200);
    const authJson = (await authRes.json()) as { sessionToken: string };

    const lbRes = await fetch(`${baseUrl}/api/tg/leaderboard?period=weekly&lang=id`, {
      headers: { Authorization: `Bearer ${authJson.sessionToken}` },
    });
    assert.equal(lbRes.status, 200);
    const lbJson = (await lbRes.json()) as {
      ok: boolean;
      period: string;
      timeZoneLabel: string;
      entries: unknown[];
    };
    assert.equal(lbJson.ok, true);
    assert.equal(lbJson.period, 'weekly');
    assert.equal(lbJson.timeZoneLabel, 'WIB');
    assert.ok(Array.isArray(lbJson.entries));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // Verify Top Leaderboard UI, anti-copy attributes, and zero legacy brand literals
  const tgViewSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/TelegramMiniAppView.tsx'),
    'utf-8'
  );
  assert.match(tgViewSrc, /Top Leaderboard/);
  assert.match(tgViewSrc, /fetchTelegramLeaderboardApi/);
  assert.match(tgViewSrc, /draggable=\{false\}/);
  assert.match(tgViewSrc, /select-none/);

  for (const relPath of [
    'src/components/DramaCard.tsx',
    'src/components/HeroSpotlight.tsx',
    'src/components/DramaDetailPage.tsx',
    'src/components/EpisodeSupportModal.tsx',
  ]) {
    const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
    assert.match(content, /draggable=\{false\}/, `Missing draggable={false} in ${relPath}`);
    assert.match(content, /select-none/, `Missing select-none in ${relPath}`);
  }
});

test('T7. Leaderboard enforces DB when configured (503 on outage), sorts ties by latest activity DESC, bounds WIB windows, preserves unranked self DB stats, and masks short handles/IDs', async () => {
  // 1. Short usernames and numeric Telegram display names must never leak full identity
  assert.equal(maskLeaderboardIdentity('Telegram 987654321', null, 'tg_987654321'), 'tg***21');
  assert.equal(maskLeaderboardIdentity('Layar Viewer', 'jo', 'uid-short'), '@j***');
  assert.equal(maskLeaderboardIdentity('Layar Viewer', 'ken', 'uid-short-3'), '@k***');
  assert.equal(maskLeaderboardIdentity('@xy', null, 'uid-at-2'), '@x***');

  // 2. When DATABASE_URL is configured and DB is unreachable, throw DatabaseUnavailableError (not preview_fallback) and /api/tg/leaderboard returns 503
  process.env.DATABASE_URL = 'postgres://mock:mock@127.0.0.1:5432/layardrama';
  _setDbPoolForTest(null);
  try {
    await assert.rejects(
      () =>
        getTelegramLeaderboard({
          userId: 'uid-db-down',
          period: 'daily',
          isIndonesian: true,
        }),
      (err: unknown) => err instanceof DatabaseUnavailableError
    );

    const { app } = await createServerApp({ enableVite: false });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const token = signAuthSessionToken({
        uid: 'tg_555666',
        email: '',
        displayName: 'Kenza',
        tgMiniApp: true,
        telegramId: 555666,
      });
      const res = await fetch(`http://127.0.0.1:${port}/api/tg/leaderboard?period=daily&lang=id`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      assert.equal(res.status, 503);
      const body = (await res.json()) as { ok: boolean; code?: string };
      assert.equal(body.ok, false);
      assert.equal(body.code, 'DATABASE_UNAVAILABLE');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  } finally {
    _setDbPoolForTest(null);
    delete process.env.DATABASE_URL;
  }

  // 3. Verify SQL tie-break is activity_at DESC, daily/weekly WIB window has < $3 upper bound, and unranked user keeps real DB GRAM stats
  process.env.DATABASE_URL = 'postgres://mock:mock@127.0.0.1:5432/layardrama';
  const capturedQueries: Array<{ sql: string; params: unknown[] }> = [];
  const mockPool = {
    connect: async () => ({
      query: async () => ({ rows: [], rowCount: 0 }),
      release: () => {},
    }),
    query: async (sql: string, params: unknown[] = []) => {
      capturedQueries.push({ sql, params });
      if (sql.includes('ROW_NUMBER() OVER')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('FROM users WHERE uid = $1')) {
        return {
          rows: [{ display_name: 'Kenza', telegram_username: 'kenz_saa' }],
          rowCount: 1,
        };
      }
      if (sql.includes('gram_micros') && sql.includes('valid_referrals')) {
        return {
          rows: [{ gram_micros: '3250000', valid_referrals: '2' }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  _setDbPoolForTest(mockPool);
  try {
    const dailyLb = await getTelegramLeaderboard({
      userId: 'tg_777888',
      period: 'daily',
      isIndonesian: true,
    });
    const rankedQuery = capturedQueries.find((q) => q.sql.includes('ROW_NUMBER() OVER'));
    assert.ok(rankedQuery);
    assert.match(rankedQuery.sql, /activity_at DESC/);
    assert.doesNotMatch(rankedQuery.sql, /activity_at ASC/);
    assert.match(rankedQuery.sql, /created_at < \$3::timestamptz/);
    assert.equal(rankedQuery.params.length, 3);
    assert.equal(dailyLb.currentUser?.rank, null);
    assert.equal(dailyLb.currentUser?.gramEarned, 3.25);
    assert.equal(dailyLb.currentUser?.validReferrals, 2);
  } finally {
    _setDbPoolForTest(null);
    delete process.env.DATABASE_URL;
  }

  // 4. Verify UI loading, empty, and retry states in TelegramMiniAppView
  const tgViewSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/TelegramMiniAppView.tsx'),
    'utf-8'
  );
  assert.match(tgViewSrc, /Memuat papan peringkat\.\.\./);
  assert.match(tgViewSrc, /Belum ada peserta/);
  assert.match(tgViewSrc, /Coba Lagi/);
});
