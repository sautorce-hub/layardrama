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

import { createServerApp, signAuthSessionToken } from '../server.ts';
import {
  claimDailyReferralShareSpin,
  executeLuckySpin,
  verifyTelegramChannelMembership,
  verifyTelegramWebAppInitData,
} from '../server/tgMiniApp.ts';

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
    assert.ok(Array.isArray(cfgJson.segments) && cfgJson.segments.length === 8);
    for (const seg of cfgJson.segments) {
      assert.equal('weight' in seg, false, 'Public spin segments must not expose weight');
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
      { method: 'POST', path: '/api/tg/verify-channel', body: {} },
      { method: 'POST', path: '/api/tg/share-daily', body: { channel: 'telegram' } },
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
    assert.ok(spinJson.segmentIndex >= 0 && spinJson.segmentIndex < 8);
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
