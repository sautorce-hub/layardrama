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
  _resetAdMonetizationStateForTest,
  getEpisodeAdBlockRange,
  getEpisodeAdBlockStart,
  getNextAdUrl,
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

test('5-episode block schedule keeps Ep 1 free and groups Ep 2-6, 7-11, 12-16, 17-21', () => {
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
  assert.equal(isEpisodeGateTriggerPoint(17), true);
  assert.equal(isEpisodeGateTriggerPoint(22), true);

  // Playback gate honors unlocked 5-episode blocks
  assert.equal(shouldGateEpisodePlayback(1, []), false);
  assert.equal(shouldGateEpisodePlayback(2, []), true);
  assert.equal(shouldGateEpisodePlayback(5, []), true);
  assert.equal(shouldGateEpisodePlayback(2, [2]), false);
  assert.equal(shouldGateEpisodePlayback(6, [2]), false);
  assert.equal(shouldGateEpisodePlayback(7, [2]), true);
  assert.equal(shouldGateEpisodePlayback(11, [2, 7]), false);
  assert.equal(shouldGateEpisodePlayback(12, [2, 7]), true);
});

test('Mandatory ad URLs match exact 6 URLs and rotate across all 6 without window.open', () => {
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
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
  }

  const adUtilSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/utils/adMonetization.ts'),
    'utf-8'
  );
  assert.doesNotMatch(adUtilSrc, /window\.open\s*\(/);
});

test('EpisodeSupportModal and players enforce dark-purple LayarDrama UI, native anchor click, and server block unlocking', () => {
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
  assert.match(modalSrc, /draggable=\{false\}/);
  assert.match(modalSrc, /select-none/);
  assert.doesNotMatch(modalSrc, /window\.open\s*\(/);
  assert.doesNotMatch(modalSrc, /HouseDrama|house-drama\.xyz|KanoDrama|kano-drama\.live/i);

  for (const playerSrc of [cinemaPlayerSrc, moviePlayerSrc]) {
    assert.match(playerSrc, /shouldGateEpisodePlayback/);
    assert.match(playerSrc, /fetchServerAdUnlockStatus/);
    assert.match(playerSrc, /unlockServerAdEpisodeBlock/);
    assert.match(playerSrc, /<EpisodeSupportModal/);
    assert.match(playerSrc, /confirmSupportEpisodeChange/);
  }
});

test('Server DB recordAdBlockUnlock validates whitelist, isolates actors, and persists in PostgreSQL', async () => {
  _resetAdUnlockFallbackForTest();

  // Invalid ad URL is rejected even in memory fallback
  const badFallback = await recordAdBlockUnlock({
    actorKey: 'guest:test-1',
    mediaKey: 'DramaBoxV2:d100',
    episodeNumber: 2,
    adUrl: 'https://evil.example.com/fake',
  });
  assert.equal(badFallback.ok, false);
  assert.equal(badFallback.reason, 'invalid_ad_url');

  // Mock PostgreSQL pool
  process.env.DATABASE_URL = 'postgres://mock:mock@127.0.0.1:5432/layardrama';
  const rows = new Map<string, { actorKey: string; mediaKey: string; blockStart: number; adUrl: string }>();

  const mockPool = {
    connect: async () => ({
      query: async (sql: string, params: unknown[] = []) => {
        const cleanSql = sql.replace(/\s+/g, ' ').trim().toUpperCase();
        if (cleanSql === 'BEGIN' || cleanSql === 'COMMIT' || cleanSql === 'ROLLBACK') {
          return { rows: [], rowCount: 0 };
        }
        if (cleanSql.includes('INSERT INTO EPISODE_AD_UNLOCKS')) {
          const [actorKey, mediaKey, blockStart, adUrl] = params as [string, string, number, string];
          rows.set(`${actorKey}::${mediaKey}::${blockStart}`, {
            actorKey,
            mediaKey,
            blockStart,
            adUrl,
          });
          return { rows: [], rowCount: 1 };
        }
        if (cleanSql.includes('FROM EPISODE_AD_UNLOCKS')) {
          const [actorKey, mediaKey] = params as [string, string];
          const matched = Array.from(rows.values())
            .filter((r) => r.actorKey === actorKey && r.mediaKey === mediaKey)
            .sort((a, b) => a.blockStart - b.blockStart)
            .map((r) => ({ block_start: r.blockStart }));
          return { rows: matched, rowCount: matched.length };
        }
        return { rows: [], rowCount: 0 };
      },
      release: () => {},
    }),
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.toUpperCase().includes('FROM EPISODE_AD_UNLOCKS')) {
        const [actorKey, mediaKey] = params as [string, string];
        const matched = Array.from(rows.values())
          .filter((r) => r.actorKey === actorKey && r.mediaKey === mediaKey)
          .sort((a, b) => a.blockStart - b.blockStart)
          .map((r) => ({ block_start: r.blockStart }));
        return { rows: matched, rowCount: matched.length };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  _setDbPoolForTest(mockPool);
  try {
    const commit1 = await recordAdBlockUnlock({
      actorKey: 'guest:actor-a',
      mediaKey: 'DramaBoxV2:d99',
      episodeNumber: 4, // inside Ep 2..6 block
      adUrl: EXPECTED_AD_URLS[2],
    });
    assert.equal(commit1.ok, true);
    assert.equal(commit1.source, 'database');
    assert.equal(commit1.blockStart, 2);
    assert.equal(commit1.blockEnd, 6);
    assert.deepEqual(commit1.unlockedBlocks, [2]);

    const otherActorBlocks = await getUnlockedAdBlocksForActor('guest:actor-b', 'DramaBoxV2:d99');
    assert.deepEqual(otherActorBlocks, []);
  } finally {
    _setDbPoolForTest(null);
    delete process.env.DATABASE_URL;
    _resetAdUnlockFallbackForTest();
  }
});

test('HTTP /api/ads/unlock-status and /api/ads/unlock enforce signed actor token and 5-episode blocks', async () => {
  _resetAdUnlockFallbackForTest();
  const { app } = await createServerApp({ enableVite: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Ep 1 is always allowed
    const ep1Res = await fetch(
      `${baseUrl}/api/ads/unlock-status?mediaKey=${encodeURIComponent('DramaBoxV2:http1')}&ep=1`
    );
    assert.equal(ep1Res.status, 200);
    const ep1Json = (await ep1Res.json()) as {
      ok: boolean;
      allowed: boolean;
      blockStart: number;
      actorToken?: string;
    };
    assert.equal(ep1Json.ok, true);
    assert.equal(ep1Json.allowed, true);
    assert.equal(ep1Json.blockStart, 0);
    const actorToken = ep1Json.actorToken || '';
    assert.ok(actorToken.includes('.'), 'Expected signed actorToken from /api/ads/unlock-status');

    // Ep 2 is gated before clicking ad
    const ep2BeforeRes = await fetch(
      `${baseUrl}/api/ads/unlock-status?mediaKey=${encodeURIComponent('DramaBoxV2:http1')}&ep=2`,
      { headers: { 'X-LD-Ad-Token': actorToken } }
    );
    const ep2BeforeJson = (await ep2BeforeRes.json()) as { allowed: boolean; blockStart: number; blockEnd: number };
    assert.equal(ep2BeforeJson.allowed, false);
    assert.equal(ep2BeforeJson.blockStart, 2);
    assert.equal(ep2BeforeJson.blockEnd, 6);

    // Invalid adUrl fails with 400
    const badPostRes = await fetch(`${baseUrl}/api/ads/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-LD-Ad-Token': actorToken,
      },
      body: JSON.stringify({
        mediaKey: 'DramaBoxV2:http1',
        episodeNumber: 2,
        adUrl: 'https://not-whitelisted.example.com/',
      }),
    });
    assert.equal(badPostRes.status, 400);

    // Valid whitelisted adUrl unlocks Ep 2..6
    const unlockRes = await fetch(`${baseUrl}/api/ads/unlock`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-LD-Ad-Token': actorToken,
      },
      body: JSON.stringify({
        mediaKey: 'DramaBoxV2:http1',
        episodeNumber: 2,
        adUrl: EXPECTED_AD_URLS[0],
      }),
    });
    assert.equal(unlockRes.status, 200);
    const unlockJson = (await unlockRes.json()) as {
      ok: boolean;
      blockStart: number;
      blockEnd: number;
      unlockedBlocks: number[];
    };
    assert.equal(unlockJson.ok, true);
    assert.equal(unlockJson.blockStart, 2);
    assert.equal(unlockJson.blockEnd, 6);
    assert.deepEqual(unlockJson.unlockedBlocks, [2]);

    // Ep 6 is now allowed while Ep 7 remains blocked
    const ep6AfterRes = await fetch(
      `${baseUrl}/api/ads/unlock-status?mediaKey=${encodeURIComponent('DramaBoxV2:http1')}&ep=6`,
      { headers: { 'X-LD-Ad-Token': actorToken } }
    );
    const ep6AfterJson = (await ep6AfterRes.json()) as { allowed: boolean };
    assert.equal(ep6AfterJson.allowed, true);

    const ep7AfterRes = await fetch(
      `${baseUrl}/api/ads/unlock-status?mediaKey=${encodeURIComponent('DramaBoxV2:http1')}&ep=7`,
      { headers: { 'X-LD-Ad-Token': actorToken } }
    );
    const ep7AfterJson = (await ep7AfterRes.json()) as { allowed: boolean; blockStart: number; blockEnd: number };
    assert.equal(ep7AfterJson.allowed, false);
    assert.equal(ep7AfterJson.blockStart, 7);
    assert.equal(ep7AfterJson.blockEnd, 11);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
