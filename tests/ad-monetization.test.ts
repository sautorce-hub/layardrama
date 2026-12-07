import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Pool } from 'pg';

process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.KD_DISABLE_DISK_CACHE = '1';
process.env.KD_SKIP_DOTENV = '1';
process.env.STREAM_SIGNING_SECRET = 'test-signing-secret-ad-gate';
delete process.env.DATABASE_URL;

import { createServerApp } from '../server.ts';
import {
  _resetAdUnlockFallbackForTest,
  _setDbPoolForTest,
  getUnlockedAdBlocksForActor,
  recordAdBlockUnlock,
} from '../server/db.ts';
import {
  MANDATORY_AD_URLS,
  REQUIRED_ADS_PER_BLOCK,
  _resetAdMonetizationStateForTest,
  getEpisodeAdBlockRange,
  getEpisodeAdBlockStart,
  getNextAdUrl,
  getNextAdUrlForBlockStep,
  isEpisodeGateTriggerPoint,
  shouldGateEpisodePlayback,
} from '../src/utils/adMonetization.ts';

const EXPECTED_AD_URLS = [
  'https://uplcm.com/4/12056282',
  'https://uplcm.com/4/12095271',
  'https://uplcm.com/4/12095259',
  'https://affectionatestorage.com/wkWy65',
  'https://affectionatestorage.com/wqsfSj',
  'https://affectionatestorage.com/Lg2lSV',
];

test('5-episode block schedule keeps Ep 1 free and requires 2 ads for Ep 2-6, 7-11, 12-16', () => {
  assert.equal(REQUIRED_ADS_PER_BLOCK, 2);
  assert.equal(getEpisodeAdBlockStart(1), 0);
  assert.deepEqual(getEpisodeAdBlockRange(1, 50), { start: 1, end: 1 });

  for (let ep = 2; ep <= 6; ep += 1) {
    assert.equal(getEpisodeAdBlockStart(ep), 2);
    assert.deepEqual(getEpisodeAdBlockRange(ep, 50), { start: 2, end: 6 });
  }
  for (let ep = 7; ep <= 11; ep += 1) {
    assert.equal(getEpisodeAdBlockStart(ep), 7);
    assert.deepEqual(getEpisodeAdBlockRange(ep, 50), { start: 7, end: 11 });
  }
  for (let ep = 12; ep <= 16; ep += 1) {
    assert.equal(getEpisodeAdBlockStart(ep), 12);
    assert.deepEqual(getEpisodeAdBlockRange(ep, 50), { start: 12, end: 16 });
  }
  assert.deepEqual(getEpisodeAdBlockRange(12, 14), { start: 12, end: 14 });

  assert.equal(isEpisodeGateTriggerPoint(1), false);
  assert.equal(isEpisodeGateTriggerPoint(2), true);
  assert.equal(isEpisodeGateTriggerPoint(6), false);
  assert.equal(isEpisodeGateTriggerPoint(7), true);
  assert.equal(isEpisodeGateTriggerPoint(12), true);

  // Playback stays gated while adsCompleted < 2 even if unlockedBlocks is passed
  assert.equal(shouldGateEpisodePlayback(1, [], 0), false);
  assert.equal(shouldGateEpisodePlayback(7, [], 0), true);
  assert.equal(shouldGateEpisodePlayback(7, [], 1), true);
  assert.equal(shouldGateEpisodePlayback(7, [7], 1), true);
  assert.equal(shouldGateEpisodePlayback(7, [7], 2), false);
  assert.equal(shouldGateEpisodePlayback(8, [7]), false);
  assert.equal(shouldGateEpisodePlayback(12, [2, 7], 0), true);
});

test('Mandatory ad URLs rotate across all 6 URLs, never repeat within a block, and avoid previous block URL', () => {
  _resetAdMonetizationStateForTest();
  assert.deepEqual([...MANDATORY_AD_URLS], EXPECTED_AD_URLS);

  const storageMap = new Map<string, string>();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    sessionStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storageMap.set(k, v);
      },
    },
  };

  try {
    const seen = new Set<string>();
    let prev = '';
    for (let i = 0; i < 6; i += 1) {
      const next = getNextAdUrl();
      assert.ok(EXPECTED_AD_URLS.includes(next));
      assert.notEqual(next, prev, 'Consecutive rotations must not repeat the same URL');
      seen.add(next);
      prev = next;
    }
    assert.equal(seen.size, 6, 'One full cycle must cover all 6 ad URLs');

    // Step 2 in same block never matches Step 1, and new block avoids previous block's last URL
    const block7Ad1 = getNextAdUrlForBlockStep({ previousBlockLastUrl: prev });
    assert.notEqual(block7Ad1, prev);
    const block7Ad2 = getNextAdUrlForBlockStep({
      currentBlockAdUrls: [block7Ad1],
      previousBlockLastUrl: prev,
    });
    assert.notEqual(block7Ad2, block7Ad1);
    assert.notEqual(block7Ad2, prev);
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
  }

  const adUtilSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/utils/adMonetization.ts'),
    'utf-8'
  );
  assert.doesNotMatch(adUtilSrc, /window\.open\s*\(/);
});

test('EpisodeSupportModal and players pass adStep (1/2), dark-purple LayarDrama UI, native anchor click, and server block unlocking', () => {
  const modalSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/EpisodeSupportModal.tsx'),
    'utf-8'
  );
  const cinemaPlayerSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/CinemaVideoPlayer.tsx'),
    'utf-8'
  );
  const moviePlayerSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/MovieVideoPlayer.tsx'),
    'utf-8'
  );

  assert.match(modalSrc, /LayarDrama/);
  assert.match(modalSrc, /Plus[ _]Jakarta[ _]Sans/);
  assert.match(modalSrc, /target="_blank"/);
  assert.match(modalSrc, /rel="noopener noreferrer"/);
  assert.match(modalSrc, /adStep/);
  assert.match(modalSrc, /role="progressbar"/);
  assert.match(modalSrc, /Buka Iklan 1 & Lanjut/);
  assert.match(modalSrc, /Open Ad 1 & Continue/);
  assert.match(modalSrc, /Buka Iklan 2 & Tonton Ep/);
  assert.match(modalSrc, /Open Ad 2 & Watch Ep/);
  assert.match(modalSrc, /Memverifikasi Iklan/);
  assert.match(modalSrc, /Verifying Ad/);
  assert.match(modalSrc, /Kamu harus membuka 2 iklan untuk membuka 5 episode ini\. Iklan 1 selesai, lanjut ke Iklan 2\./);
  assert.doesNotMatch(modalSrc, /window\.open\s*\(/);

  // All 10 existing SUPPORT_COPY languages must remain translated and complete
  for (const langKey of ['id', 'en', 'ms', 'cn', 'vi', 'es', 'ko', 'ja', 'th', 'tl']) {
    assert.match(modalSrc, new RegExp(`\\n\\s*${langKey}:\\s*\\{`), `Missing SUPPORT_COPY for ${langKey}`);
  }

  for (const playerSrc of [cinemaPlayerSrc, moviePlayerSrc]) {
    assert.match(playerSrc, /shouldGateEpisodePlayback/);
    assert.match(playerSrc, /fetchServerAdUnlockStatus/);
    assert.match(playerSrc, /unlockServerAdEpisodeBlock/);
    assert.match(playerSrc, /getNextAdUrlForBlockStep/);
    assert.match(playerSrc, /<EpisodeSupportModal/);
    assert.match(playerSrc, /confirmSupportEpisodeChange/);
    assert.match(playerSrc, /currentEpisodeAdStep/);
    assert.match(playerSrc, /Terkunci/);
    assert.match(playerSrc, /Buka Iklan 1 & Lanjut/);
    assert.match(playerSrc, /Buka Iklan 2 & Tonton Ep/);
  }
});

test('Server DB recordAdBlockUnlock validates 2-ad order, rejects duplicate URL & step 2 before step 1, and persists in PostgreSQL', async () => {
  _resetAdUnlockFallbackForTest();

  // Invalid ad URL is rejected
  const badUrl = await recordAdBlockUnlock({
    actorKey: 'guest:test-1',
    mediaKey: 'DramaBoxV2:d100',
    episodeNumber: 2,
    adUrl: 'https://evil.example.com/fake',
    adStep: 1,
  });
  assert.equal(badUrl.ok, false);
  assert.equal(badUrl.reason, 'invalid_ad_url');

  // Step 2 before Step 1 is rejected
  const step2First = await recordAdBlockUnlock({
    actorKey: 'guest:test-1',
    mediaKey: 'DramaBoxV2:d100',
    episodeNumber: 2,
    adUrl: EXPECTED_AD_URLS[0],
    adStep: 2,
  });
  assert.equal(step2First.ok, false);
  assert.equal(step2First.reason, 'step1_required');
  assert.equal(step2First.allowed, false);

  // Mock PostgreSQL pool
  process.env.DATABASE_URL = 'postgres://mock:mock@127.0.0.1:5432/layardrama';
  interface MockRow {
    actorKey: string;
    mediaKey: string;
    blockStart: number;
    adUrl1: string;
    adUrl2: string;
    adsCompleted: number;
    unlockedAt: number;
  }
  const rows = new Map<string, MockRow>();
  let tick = 1000;

  const queryHandler = async (sql: string, params: unknown[] = []) => {
    const cleanSql = sql.replace(/\s+/g, ' ').trim().toUpperCase();
    if (cleanSql === 'BEGIN' || cleanSql === 'COMMIT' || cleanSql === 'ROLLBACK') {
      return { rows: [], rowCount: 0 };
    }
    if (cleanSql.includes('FOR UPDATE')) {
      const [actorKey, mediaKey, blockStart] = params as [string, string, number];
      const hit = rows.get(`${actorKey}::${mediaKey}::${blockStart}`);
      if (!hit) return { rows: [], rowCount: 0 };
      return {
        rows: [
          {
            ad_url: hit.adUrl1,
            ad_url_2: hit.adUrl2,
            ads_completed: hit.adsCompleted,
          },
        ],
        rowCount: 1,
      };
    }
    if (cleanSql.includes('INSERT INTO EPISODE_AD_UNLOCKS')) {
      const [actorKey, mediaKey, blockStart, adUrl] = params as [string, string, number, string];
      rows.set(`${actorKey}::${mediaKey}::${blockStart}`, {
        actorKey,
        mediaKey,
        blockStart,
        adUrl1: adUrl,
        adUrl2: '',
        adsCompleted: 1,
        unlockedAt: ++tick,
      });
      return { rows: [], rowCount: 1 };
    }
    if (cleanSql.includes('UPDATE EPISODE_AD_UNLOCKS')) {
      const [actorKey, mediaKey, blockStart, adUrl2] = params as [string, string, number, string];
      const existing = rows.get(`${actorKey}::${mediaKey}::${blockStart}`);
      if (existing) {
        existing.adUrl2 = adUrl2;
        existing.adsCompleted = 2;
        existing.unlockedAt = ++tick;
      }
      return { rows: [], rowCount: existing ? 1 : 0 };
    }
    if (cleanSql.includes('FROM EPISODE_AD_UNLOCKS')) {
      const [actorKey, mediaKey] = params as [string, string];
      const all = Array.from(rows.values()).filter(
        (r) => r.actorKey === actorKey && r.mediaKey === mediaKey
      );
      if (cleanSql.includes('ADS_COMPLETED >= 2')) {
        const matched = all
          .filter((r) => r.adsCompleted >= 2)
          .sort((a, b) => a.blockStart - b.blockStart)
          .map((r) => ({ block_start: r.blockStart }));
        return { rows: matched, rowCount: matched.length };
      }
      const matched = all
        .sort((a, b) => b.unlockedAt - a.unlockedAt)
        .map((r) => ({
          block_start: r.blockStart,
          ad_url: r.adUrl1,
          ad_url_2: r.adUrl2,
          ads_completed: r.adsCompleted,
          unlocked_at: new Date(r.unlockedAt),
        }));
      return { rows: matched, rowCount: matched.length };
    }
    return { rows: [], rowCount: 0 };
  };

  const mockPool = {
    connect: async () => ({ query: queryHandler, release: () => {} }),
    query: queryHandler,
  } as unknown as Pool;

  _setDbPoolForTest(mockPool);
  try {
    // Step 1 records adsCompleted=1, allowed=false
    const commit1 = await recordAdBlockUnlock({
      actorKey: 'guest:actor-a',
      mediaKey: 'DramaBoxV2:d99',
      episodeNumber: 4, // inside Ep 2..6 block
      adUrl: EXPECTED_AD_URLS[2],
      adStep: 1,
    });
    assert.equal(commit1.ok, true);
    assert.equal(commit1.source, 'database');
    assert.equal(commit1.adsCompleted, 1);
    assert.equal(commit1.allowed, false);
    assert.deepEqual(commit1.unlockedBlocks, []);

    // Step 2 with same URL as Step 1 is rejected
    const dupStep2 = await recordAdBlockUnlock({
      actorKey: 'guest:actor-a',
      mediaKey: 'DramaBoxV2:d99',
      episodeNumber: 4,
      adUrl: EXPECTED_AD_URLS[2],
      adStep: 2,
    });
    assert.equal(dupStep2.ok, false);
    assert.equal(dupStep2.reason, 'duplicate_ad_url');
    assert.equal(dupStep2.adsCompleted, 1);
    assert.equal(dupStep2.allowed, false);

    // Step 2 with different URL completes 2/2 and unlocks Ep 2..6
    const commit2 = await recordAdBlockUnlock({
      actorKey: 'guest:actor-a',
      mediaKey: 'DramaBoxV2:d99',
      episodeNumber: 4,
      adUrl: EXPECTED_AD_URLS[3],
      adStep: 2,
    });
    assert.equal(commit2.ok, true);
    assert.equal(commit2.source, 'database');
    assert.equal(commit2.blockStart, 2);
    assert.equal(commit2.blockEnd, 6);
    assert.equal(commit2.adsCompleted, 2);
    assert.equal(commit2.allowed, true);
    assert.deepEqual(commit2.unlockedBlocks, [2]);

    const otherActorBlocks = await getUnlockedAdBlocksForActor('guest:actor-b', 'DramaBoxV2:d99');
    assert.deepEqual(otherActorBlocks, []);
  } finally {
    _setDbPoolForTest(null);
    delete process.env.DATABASE_URL;
    _resetAdUnlockFallbackForTest();
  }
});

test('HTTP /api/ads/unlock-status & /api/ads/unlock enforce 2-ad progress persistence, Ep 7-11 vs Ep 12-16 isolation, and zero bypass', async () => {
  _resetAdUnlockFallbackForTest();
  const { app } = await createServerApp({ enableVite: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Ep 1 is always free (allowed=true, blockStart=0)
    const ep1Res = await fetch(
      `${baseUrl}/api/ads/unlock-status?mediaKey=${encodeURIComponent('DramaBoxV2:http1')}&ep=1`
    );
    assert.equal(ep1Res.status, 200);
    const ep1Json = (await ep1Res.json()) as {
      ok: boolean;
      allowed: boolean;
      blockStart: number;
      adsCompleted: number;
      actorToken?: string;
    };
    assert.equal(ep1Json.ok, true);
    assert.equal(ep1Json.allowed, true);
    assert.equal(ep1Json.blockStart, 0);
    assert.equal(ep1Json.adsCompleted, 0);
    const actorToken = ep1Json.actorToken || '';
    assert.ok(actorToken.includes('.'), 'Expected signed actorToken from /api/ads/unlock-status');

    // Ep 7 starts at adsCompleted=0, allowed=false
    const ep7Before = await fetch(
      `${baseUrl}/api/ads/unlock-status?mediaKey=${encodeURIComponent('DramaBoxV2:http1')}&ep=7`,
      { headers: { 'X-LD-Ad-Token': actorToken } }
    );
    const ep7BeforeJson = (await ep7Before.json()) as {
      allowed: boolean;
      blockStart: number;
      blockEnd: number;
      adsCompleted: number;
    };
    assert.equal(ep7BeforeJson.allowed, false);
    assert.equal(ep7BeforeJson.blockStart, 7);
    assert.equal(ep7BeforeJson.blockEnd, 11);
    assert.equal(ep7BeforeJson.adsCompleted, 0);

    // Reject invalid adUrl
    const badUrlRes = await fetch(`${baseUrl}/api/ads/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-LD-Ad-Token': actorToken,
      },
      body: JSON.stringify({
        mediaKey: 'DramaBoxV2:http1',
        episodeNumber: 7,
        adUrl: 'https://not-whitelisted.example.com/',
        adStep: 1,
      }),
    });
    assert.equal(badUrlRes.status, 400);

    // Reject adStep=2 before adStep=1 finishes
    const step2PrematureRes = await fetch(`${baseUrl}/api/ads/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-LD-Ad-Token': actorToken,
      },
      body: JSON.stringify({
        mediaKey: 'DramaBoxV2:http1',
        episodeNumber: 7,
        adUrl: EXPECTED_AD_URLS[0],
        adStep: 2,
      }),
    });
    assert.equal(step2PrematureRes.status, 400);
    const step2PrematureJson = (await step2PrematureRes.json()) as { reason?: string; allowed: boolean };
    assert.equal(step2PrematureJson.reason, 'step1_required');
    assert.equal(step2PrematureJson.allowed, false);

    // Complete Ad 1 on Ep 7 -> adsCompleted=1, allowed=false (still gated)
    const unlock1Res = await fetch(`${baseUrl}/api/ads/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-LD-Ad-Token': actorToken,
      },
      body: JSON.stringify({
        mediaKey: 'DramaBoxV2:http1',
        episodeNumber: 7,
        adUrl: EXPECTED_AD_URLS[0],
        adStep: 1,
      }),
    });
    assert.equal(unlock1Res.status, 200);
    const unlock1Json = (await unlock1Res.json()) as {
      ok: boolean;
      adsCompleted: number;
      allowed: boolean;
      unlockedBlocks: number[];
    };
    assert.equal(unlock1Json.ok, true);
    assert.equal(unlock1Json.adsCompleted, 1);
    assert.equal(unlock1Json.allowed, false);
    assert.deepEqual(unlock1Json.unlockedBlocks, []);

    // Refresh / switch to Ep 8 (same block 7-11) -> server preserves adsCompleted=1, allowed=false
    const ep8Mid = await fetch(
      `${baseUrl}/api/ads/unlock-status?mediaKey=${encodeURIComponent('DramaBoxV2:http1')}&ep=8`,
      { headers: { 'X-LD-Ad-Token': actorToken } }
    );
    const ep8MidJson = (await ep8Mid.json()) as {
      adsCompleted: number;
      allowed: boolean;
      adUrls: string[];
    };
    assert.equal(ep8MidJson.adsCompleted, 1);
    assert.equal(ep8MidJson.allowed, false);
    assert.deepEqual(ep8MidJson.adUrls, [EXPECTED_AD_URLS[0]]);

    // Reject Ad 2 using same URL as Ad 1
    const dupStep2Res = await fetch(`${baseUrl}/api/ads/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-LD-Ad-Token': actorToken,
      },
      body: JSON.stringify({
        mediaKey: 'DramaBoxV2:http1',
        episodeNumber: 8,
        adUrl: EXPECTED_AD_URLS[0],
        adStep: 2,
      }),
    });
    assert.equal(dupStep2Res.status, 400);
    const dupStep2Json = (await dupStep2Res.json()) as { reason?: string; allowed: boolean };
    assert.equal(dupStep2Json.reason, 'duplicate_ad_url');
    assert.equal(dupStep2Json.allowed, false);

    // Complete Ad 2 with different URL -> adsCompleted=2, allowed=true, block 7 unlocked
    const unlock2Res = await fetch(`${baseUrl}/api/ads/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-LD-Ad-Token': actorToken,
      },
      body: JSON.stringify({
        mediaKey: 'DramaBoxV2:http1',
        episodeNumber: 8,
        adUrl: EXPECTED_AD_URLS[1],
        adStep: 2,
      }),
    });
    assert.equal(unlock2Res.status, 200);
    const unlock2Json = (await unlock2Res.json()) as {
      ok: boolean;
      blockStart: number;
      blockEnd: number;
      adsCompleted: number;
      allowed: boolean;
      unlockedBlocks: number[];
    };
    assert.equal(unlock2Json.ok, true);
    assert.equal(unlock2Json.blockStart, 7);
    assert.equal(unlock2Json.blockEnd, 11);
    assert.equal(unlock2Json.adsCompleted, 2);
    assert.equal(unlock2Json.allowed, true);
    assert.deepEqual(unlock2Json.unlockedBlocks, [7]);

    // Refresh on Ep 8 -> remains unlocked (adsCompleted=2, allowed=true)
    const ep8After = await fetch(
      `${baseUrl}/api/ads/unlock-status?mediaKey=${encodeURIComponent('DramaBoxV2:http1')}&ep=8`,
      { headers: { 'X-LD-Ad-Token': actorToken } }
    );
    const ep8AfterJson = (await ep8After.json()) as { allowed: boolean; adsCompleted: number };
    assert.equal(ep8AfterJson.allowed, true);
    assert.equal(ep8AfterJson.adsCompleted, 2);

    // Moving to Ep 12 starts fresh at adsCompleted=0, allowed=false, with lastAdUrl set to avoid repeat
    const ep12Res = await fetch(
      `${baseUrl}/api/ads/unlock-status?mediaKey=${encodeURIComponent('DramaBoxV2:http1')}&ep=12`,
      { headers: { 'X-LD-Ad-Token': actorToken } }
    );
    const ep12Json = (await ep12Res.json()) as {
      allowed: boolean;
      blockStart: number;
      blockEnd: number;
      adsCompleted: number;
      lastAdUrl?: string;
    };
    assert.equal(ep12Json.allowed, false);
    assert.equal(ep12Json.blockStart, 12);
    assert.equal(ep12Json.blockEnd, 16);
    assert.equal(ep12Json.adsCompleted, 0);
    assert.equal(ep12Json.lastAdUrl, EXPECTED_AD_URLS[1]);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
