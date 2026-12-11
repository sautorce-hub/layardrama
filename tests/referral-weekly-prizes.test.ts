import test from 'node:test';
import assert from 'node:assert/strict';

process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.KD_DISABLE_DISK_CACHE = '1';
process.env.KD_SKIP_DOTENV = '1';
process.env.STREAM_SIGNING_SECRET=<redacted>
process.env.SITE_URL = 'https://layar-drama.xyz';
process.env.TELEGRAM_BOT_TOKEN=<redacted>
process.env.TELEGRAM_BOT_USERNAME = 'LayarDramaBot';
process.env.TELEGRAM_CHANNEL_USERNAME = 'layardramaapp';
process.env.MIN_GRAM_WITHDRAW = '5';
delete process.env.DATABASE_URL;

import { REWARDS_DEFAULTS } from '../server/config.ts';
import {
  awardWeeklyReferralPrizes,
  buildWeeklyPrizeAnnouncement,
  getLastCalendarWeekWindowWib,
  getWeekWindowFromStartKey,
  rankWeeklyReferralWinners,
  type MinimalPool,
} from '../server/referralWeeklyPrizes.ts';
import { maskLeaderboardIdentity } from '../server/tgMiniApp.ts';

test('referral spin threshold is 60s and daily watch spin stays 15 minutes', () => {
  assert.equal(REWARDS_DEFAULTS.referralSpinQualifySeconds, 60);
  assert.equal(REWARDS_DEFAULTS.dailyWatchRequiredSeconds, 900);
});

test('last calendar week window (WIB, Monday-Sunday)', () => {
  // Friday 2026-12-11 08:58 WIB -> last week Mon 2026-11-30 .. Mon 2026-12-07 WIB.
  const w = getLastCalendarWeekWindowWib(new Date('2026-12-11T01:58:00.000Z'));
  assert.equal(w.weekStartKey, '2026-11-30');
  assert.equal(w.weekStart.toISOString(), '2026-11-29T17:00:00.000Z');
  assert.equal(w.weekEnd.toISOString(), '2026-12-06T17:00:00.000Z');

  // Monday 2026-12-07 00:30 WIB (just after midnight) -> still last week Nov 30.
  const w2 = getLastCalendarWeekWindowWib(new Date('2026-12-06T17:30:00.000Z'));
  assert.equal(w2.weekStartKey, '2026-11-30');

  // Monday 2026-12-14 08:00 WIB -> last week Mon 2026-12-07.
  const w3 = getLastCalendarWeekWindowWib(new Date('2026-12-14T01:00:00.000Z'));
  assert.equal(w3.weekStartKey, '2026-12-07');
  assert.equal(w3.weekStart.toISOString(), '2026-12-06T17:00:00.000Z');
  assert.equal(w3.weekEnd.toISOString(), '2026-12-13T17:00:00.000Z');

  // Explicit week-start override round-trips.
  const w4 = getWeekWindowFromStartKey('2026-12-07');
  assert.equal(w4.weekStartKey, '2026-12-07');
  assert.equal(w4.weekStart.toISOString(), '2026-12-06T17:00:00.000Z');
  assert.throws(() => getWeekWindowFromStartKey('not-a-date'), /Invalid week_start/);
});

test('weekly ranking: count desc, earliest first breaks ties, top 3 only', () => {
  const winners = rankWeeklyReferralWinners([
    { referrerUid: 'u_b', qualifiedCount: 5, firstQualifiedAt: new Date('2026-12-01T12:00:00.000Z') },
    { referrerUid: 'u_a', qualifiedCount: 5, firstQualifiedAt: new Date('2026-12-01T10:00:00.000Z') },
    { referrerUid: 'u_c', qualifiedCount: 3, firstQualifiedAt: new Date('2026-12-02T09:00:00.000Z') },
    { referrerUid: 'u_d', qualifiedCount: 3, firstQualifiedAt: new Date('2026-12-02T08:00:00.000Z') },
    { referrerUid: 'u_e', qualifiedCount: 1, firstQualifiedAt: new Date('2026-12-03T08:00:00.000Z') },
    { referrerUid: 'u_zero', qualifiedCount: 0, firstQualifiedAt: new Date('2026-12-01T08:00:00.000Z') },
  ]);
  assert.deepEqual(
    winners.map((w) => [w.referrerUid, w.rank, w.spinsGranted]),
    [
      ['u_a', 1, 3],
      ['u_b', 2, 0],
      ['u_d', 3, 0],
    ],
  );
  assert.equal(winners[0].prize, 'free_pass_24h_plus_3_spins');
  assert.equal(winners[1].prize, 'free_pass_24h');
});

test('weekly ranking: empty week has no winners', () => {
  assert.deepEqual(rankWeeklyReferralWinners([]), []);
});

test('announcement text: null when empty, medals + prizes when winners', () => {
  assert.equal(
    buildWeeklyPrizeAnnouncement({
      weekStart: new Date('2026-12-06T17:00:00.000Z'),
      weekEnd: new Date('2026-12-13T17:00:00.000Z'),
      winners: [],
    }),
    null,
  );
  const text = buildWeeklyPrizeAnnouncement({
    weekStart: new Date('2026-12-06T17:00:00.000Z'),
    weekEnd: new Date('2026-12-13T17:00:00.000Z'),
    winners: [
      { rank: 1, label: '@ke***a', qualifiedCount: 5, spinsGranted: 3 },
      { rank: 2, label: '@De***o', qualifiedCount: 3, spinsGranted: 0 },
      { rank: 3, label: '@Fi***i', qualifiedCount: 1, spinsGranted: 0 },
    ],
  });
  assert.ok(text);
  assert.match(text, /Top Referrers This Week/);
  assert.match(text, /Dec 7 – Dec 13, 2026/);
  assert.match(text, /🥇 @ke\*\*\*a — 5 friends · 24h Free Pass \+ 3 spins/);
  assert.match(text, /🥈 @De\*\*\*o — 3 friends · 24h Free Pass/);
  assert.match(text, /🥉 @Fi\*\*\*i — 1 friend · 24h Free Pass/);
});

// --- Fake pool for the award flow -------------------------------------------

interface FakeUserState {
  displayName: string | null;
  telegramUsername: string | null;
  spinTickets: number;
  freePassUntil: Date | null;
}

class FakePool implements MinimalPool {
  rankingRows: any[];
  users = new Map<string, FakeUserState>();
  prizeLogKeys = new Set<string>();
  fetchCalls: Array<{ url: string; body: string }> = [];
  now = new Date('2026-12-14T02:00:00.000Z');

  constructor(rankingRows: any[], users: Record<string, FakeUserState>) {
    this.rankingRows = rankingRows;
    for (const [uid, u] of Object.entries(users)) this.users.set(uid, { ...u });
  }

  async query(text: string, params?: unknown[]) {
    const sql = text.replace(/\s+/g, ' ');
    if (sql.includes('FROM referrals')) {
      return { rows: this.rankingRows, rowCount: this.rankingRows.length };
    }
    if (sql.includes('FROM users WHERE uid = ANY')) {
      const uids = (params?.[0] as string[]) || [];
      return {
        rows: uids
          .filter((uid) => this.users.has(uid))
          .map((uid) => ({
            uid,
            display_name: this.users.get(uid)!.displayName,
            telegram_username: this.users.get(uid)!.telegramUsername,
          })),
        rowCount: uids.length,
      };
    }
    if (sql.includes('INSERT INTO referral_weekly_prize_logs')) {
      const key = `${params?.[2]}|${params?.[1]}`;
      if (this.prizeLogKeys.has(key)) return { rows: [], rowCount: 0 };
      this.prizeLogKeys.add(key);
      return { rows: [{ id: 'log-1' }], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE users')) {
      const uid = String(params?.[0]);
      const spins = Number(params?.[1]) || 0;
      const u = this.users.get(uid);
      if (!u) return { rows: [], rowCount: 0 };
      const base = u.freePassUntil && u.freePassUntil.getTime() > this.now.getTime() ? u.freePassUntil : this.now;
      const until = new Date(base.getTime() + 24 * 60 * 60 * 1000);
      u.freePassUntil = until;
      u.spinTickets += spins;
      return { rows: [{ free_pass_until: until.toISOString() }], rowCount: 1 };
    }
    if (sql.includes('UPDATE referral_weekly_prize_logs')) {
      return { rows: [], rowCount: 1 };
    }
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [], rowCount: 0 };
    }
    throw new Error(`FakePool: unhandled SQL: ${sql.slice(0, 120)}`);
  }

  async connect() {
    return { query: this.query.bind(this), release: () => {} };
  }

  fetchStub = (async (url: any, init?: any) => {
    this.fetchCalls.push({ url: String(url), body: String(init?.body || '') });
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, result: { message_id: 99 } }),
    };
  }) as typeof fetch;
}

const RANKING = [
  { referrerUid: 'tg_a', qualifiedCount: 5, firstQualifiedAt: '2026-12-08T10:00:00.000Z' },
  { referrerUid: 'tg_b', qualifiedCount: 5, firstQualifiedAt: '2026-12-08T12:00:00.000Z' },
  { referrerUid: 'tg_c', qualifiedCount: 3, firstQualifiedAt: '2026-12-09T09:00:00.000Z' },
  { referrerUid: 'tg_d', qualifiedCount: 1, firstQualifiedAt: '2026-12-10T09:00:00.000Z' },
];

const USERS: Record<string, FakeUserState> = {
  tg_a: { displayName: 'Kenza', telegramUsername: 'kenz_saa', spinTickets: 1, freePassUntil: null },
  tg_b: { displayName: 'Dewa', telegramUsername: 'Dewaputra00', spinTickets: 0, freePassUntil: null },
  tg_c: { displayName: 'Fikri', telegramUsername: 'FikriAditya', spinTickets: 0, freePassUntil: null },
  tg_d: { displayName: 'Adi', telegramUsername: 'adilloalman22', spinTickets: 0, freePassUntil: null },
};

test('award flow: grants top 3, announces once, second run is idempotent', async () => {
  const pool = new FakePool(RANKING, USERS);
  const now = new Date('2026-12-14T02:00:00.000Z'); // Monday 09:00 WIB
  const first = await awardWeeklyReferralPrizes({
    pool,
    now,
    fetchImpl: pool.fetchStub,
  });
  assert.equal(first.ok, true);
  assert.equal(first.weekStartKey, '2026-12-07');
  assert.equal(first.newGrants, 3);
  assert.equal(first.alreadyAwarded, 0);
  assert.equal(first.announced, true);
  assert.equal(first.messageId, 99);
  assert.deepEqual(
    first.winners.map((w) => [w.userUid, w.rank, w.spinsGranted]),
    [
      ['tg_a', 1, 3],
      ['tg_b', 2, 0],
      ['tg_c', 3, 0],
    ],
  );
  // Grants landed: rank 1 got +3 spins, everyone got a 24h pass.
  assert.equal(pool.users.get('tg_a')!.spinTickets, 4);
  assert.equal(pool.users.get('tg_b')!.spinTickets, 0);
  assert.ok(pool.users.get('tg_a')!.freePassUntil);
  assert.ok(pool.users.get('tg_c')!.freePassUntil);
  // Announcement went to the channel with masked names.
  assert.equal(pool.fetchCalls.length, 1);
  assert.match(pool.fetchCalls[0].url, /api\.telegram\.org\/bot/);
  assert.match(pool.fetchCalls[0].body, /Top Referrers This Week/);
  assert.ok(pool.fetchCalls[0].body.includes(maskLeaderboardIdentity('Kenza', 'kenz_saa', 'tg_a')));

  // Second run: same week, nothing granted twice, nothing re-announced.
  const second = await awardWeeklyReferralPrizes({
    pool,
    now,
    fetchImpl: pool.fetchStub,
  });
  assert.equal(second.newGrants, 0);
  assert.equal(second.alreadyAwarded, 3);
  assert.equal(second.announced, false);
  assert.equal(pool.fetchCalls.length, 1);
  assert.equal(pool.users.get('tg_a')!.spinTickets, 4);
});

test('award flow: empty week grants nothing and announces nothing', async () => {
  const pool = new FakePool([], USERS);
  const res = await awardWeeklyReferralPrizes({
    pool,
    now: new Date('2026-12-14T02:00:00.000Z'),
    fetchImpl: pool.fetchStub,
  });
  assert.equal(res.reason, 'no_qualified_referrals');
  assert.equal(res.newGrants, 0);
  assert.equal(res.announced, false);
  assert.equal(pool.fetchCalls.length, 0);
});

test('award flow: dry run reports winners without writing or announcing', async () => {
  const pool = new FakePool(RANKING, USERS);
  const res = await awardWeeklyReferralPrizes({
    pool,
    now: new Date('2026-12-14T02:00:00.000Z'),
    dryRun: true,
    fetchImpl: pool.fetchStub,
  });
  assert.equal(res.dryRun, true);
  assert.equal(res.newGrants, 3);
  assert.equal(res.announced, false);
  assert.equal(pool.fetchCalls.length, 0);
  assert.equal(pool.prizeLogKeys.size, 0);
  assert.equal(pool.users.get('tg_a')!.spinTickets, 1);
});
