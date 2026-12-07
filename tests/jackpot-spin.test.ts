import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { Pool } from 'pg';

process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.KD_DISABLE_DISK_CACHE = '1';
process.env.KD_SKIP_DOTENV = '1';
process.env.STREAM_SIGNING_SECRET = 'test-signing-secret-jackpot-spin';
process.env.SITE_URL = 'https://layar-drama.xyz';
process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_BOT_TOKEN_FOR_JACKPOT';
process.env.MIN_GRAM_WITHDRAW = '5';
delete process.env.DATABASE_URL;

import {
  JACKPOT_SEGMENT_ROLL_UNITS,
  SPIN_ROLL_SCALE,
  SPIN_SEGMENTS,
} from '../server/config.ts';
import { _setDbPoolForTest, getCanonicalResetPeriod } from '../server/db.ts';
import {
  buildSpinRollTable,
  createGramClaim,
  executeLuckySpin,
  getTelegramLeaderboard,
  pickSpinSegmentServerSide,
  toPublicSpinSegments,
} from '../server/tgMiniApp.ts';

function buildJackpotMockDb(initialSpinHistory: Array<{
  id: string;
  user_id: string;
  segment_id: string;
  segment_label: string;
  reward_type: string;
  gram_micros: number;
  spins_awarded: number;
  is_win: boolean;
  created_at: Date;
}> = []) {
  const users = new Map<string, {
    uid: string;
    display_name: string;
    telegram_username: string;
    spin_tickets: number;
    gram_balance_micros: number;
    telegram_channel_joined: boolean;
  }>([
    [
      'tg_user_1',
      {
        uid: 'tg_user_1',
        display_name: 'Pemain Satu',
        telegram_username: 'pemain1',
        spin_tickets: 10,
        gram_balance_micros: 0,
        telegram_channel_joined: true,
      },
    ],
    [
      'tg_user_2',
      {
        uid: 'tg_user_2',
        display_name: 'Pemain Dua',
        telegram_username: 'pemain2',
        spin_tickets: 10,
        gram_balance_micros: 0,
        telegram_channel_joined: true,
      },
    ],
  ]);

  const spinHistory = [...initialSpinHistory];
  const gramClaims: Array<{
    id: string;
    user_id: string;
    gram_micros: number;
    method: string;
    destination_account: string;
    account_holder_name: string;
    status: string;
    note: string;
    created_at: Date;
  }> = [];

  const query = async (sqlText: string, params: unknown[] = []) => {
    const sql = sqlText.replace(/\s+/g, ' ').trim();
    if (
      sql === 'BEGIN' ||
      sql === 'COMMIT' ||
      sql === 'ROLLBACK' ||
      sql.startsWith('SELECT pg_advisory_xact_lock')
    ) {
      return { rows: [], rowCount: 0 };
    }

    if (sql.includes('FROM user_security_signals WHERE user_id = $1')) {
      return { rows: [] };
    }

    if (sql.startsWith('SELECT spin_tickets, gram_balance_micros FROM users WHERE uid = $1')) {
      const u = users.get(String(params[0]));
      return { rows: u ? [u] : [] };
    }

    if (sql.startsWith('SELECT gram_balance_micros, COALESCE(telegram_channel_joined, FALSE)')) {
      const u = users.get(String(params[0]));
      return { rows: u ? [u] : [] };
    }

    if (sql.includes('global_gram10_today') && sql.includes('FROM spin_history')) {
      const userId = String(params[0]);
      const wibTodayStart = params[1] as Date;
      const thirtyDaysAgo = params[2] as Date;
      return {
        rows: [
          {
            global_gram10_today: spinHistory.filter(
              (r) => r.segment_id === 'gram_10' && r.created_at.getTime() >= wibTodayStart.getTime()
            ).length,
            global_gram100_30d: spinHistory.filter(
              (r) => r.segment_id === 'gram_100' && r.created_at.getTime() >= thirtyDaysAgo.getTime()
            ).length,
            user_gram10_30d: spinHistory.filter(
              (r) =>
                r.user_id === userId &&
                r.segment_id === 'gram_10' &&
                r.created_at.getTime() >= thirtyDaysAgo.getTime()
            ).length,
            user_gram100_lifetime: spinHistory.filter(
              (r) => r.user_id === userId && r.segment_id === 'gram_100'
            ).length,
          },
        ],
      };
    }

    if (sql.startsWith('SELECT COUNT(*)::int AS cnt FROM spin_history WHERE segment_id = $1')) {
      const segId = String(params[0]);
      const since = params[1] as Date;
      return {
        rows: [
          {
            cnt: spinHistory.filter(
              (r) => r.segment_id === segId && r.created_at.getTime() >= since.getTime()
            ).length,
          },
        ],
      };
    }

    if (sql.startsWith('UPDATE users SET spin_tickets = GREATEST(0')) {
      const u = users.get(String(params[0]));
      if (u) {
        u.gram_balance_micros += Number(params[1]) || 0;
        u.spin_tickets = Math.max(0, u.spin_tickets + (Number(params[2]) || 0));
      }
      return { rows: u ? [u] : [] };
    }

    if (sql.startsWith('INSERT INTO spin_history')) {
      const row = {
        id: String(params[0]),
        user_id: String(params[1]),
        segment_id: String(params[2]),
        segment_label: String(params[3]),
        reward_type: String(params[4]),
        gram_micros: Number(params[5]) || 0,
        spins_awarded: Number(params[6]) || 0,
        is_win: Boolean(params[7]),
        created_at: new Date(),
      };
      spinHistory.unshift(row);
      return { rows: [{ created_at: row.created_at }], rowCount: 1 };
    }

    if (sql.startsWith('UPDATE users SET gram_balance_micros = gram_balance_micros - $2')) {
      const u = users.get(String(params[0]));
      if (u) {
        u.gram_balance_micros -= Number(params[1]) || 0;
      }
      return { rows: u ? [u] : [] };
    }

    if (sql.startsWith('INSERT INTO gram_claims')) {
      const row = {
        id: String(params[0]),
        user_id: String(params[1]),
        gram_micros: Number(params[2]) || 0,
        method: String(params[3]),
        destination_account: String(params[4]),
        account_holder_name: String(params[5]),
        status: 'pending',
        note: '',
        created_at: new Date(),
      };
      gramClaims.unshift(row);
      return { rows: [{ created_at: row.created_at }], rowCount: 1 };
    }

    if (sql.includes('WITH spin_totals AS')) {
      const totals = Array.from(users.values())
        .map((u) => {
          const spinSum = spinHistory
            .filter((s) => s.user_id === u.uid)
            .reduce((sum, s) => sum + s.gram_micros, 0);
          return {
            uid: u.uid,
            display_name: u.display_name,
            telegram_username: u.telegram_username,
            gram_micros: Math.max(spinSum, u.gram_balance_micros),
            valid_referrals: 0,
          };
        })
        .filter((r) => r.gram_micros > 0)
        .sort((a, b) => b.gram_micros - a.gram_micros);

      return {
        rows: totals.map((t, idx) => ({
          ...t,
          rank: idx + 1,
          total_ranked: totals.length,
        })),
      };
    }

    return { rows: [], rowCount: 0 };
  };

  const mockPool = {
    query,
    connect: async () => ({
      query,
      release: () => {},
    }),
  } as unknown as Pool;

  return { mockPool, users, spinHistory, gramClaims };
}

test('J1. Mocked billion-basis rolls select exact segments: 0 -> 100 GRAM, 500 -> 10 GRAM, 1500 -> 3 GRAM, 50000 -> regular segment', () => {
  assert.equal(SPIN_SEGMENTS.length, 11);

  const table = buildSpinRollTable(SPIN_SEGMENTS);
  const totalUnits = table.reduce((sum, entry) => sum + entry.units, 0);
  assert.equal(totalUnits, SPIN_ROLL_SCALE);

  const byId = new Map(table.map((e) => [e.segment.id, e.units]));
  assert.equal(byId.get('gram_100'), JACKPOT_SEGMENT_ROLL_UNITS.gram_100);
  assert.equal(byId.get('gram_10'), JACKPOT_SEGMENT_ROLL_UNITS.gram_10);
  assert.equal(byId.get('gram_3'), JACKPOT_SEGMENT_ROLL_UNITS.gram_3);

  const roll0 = pickSpinSegmentServerSide(SPIN_SEGMENTS, { rollOverride: 0 });
  assert.equal(roll0.segment.id, 'gram_100');
  assert.equal(roll0.segment.gramMicros, 100_000_000);
  assert.equal(roll0.segment.gramAmount, 100);

  const roll500 = pickSpinSegmentServerSide(SPIN_SEGMENTS, { rollOverride: 500 });
  assert.equal(roll500.segment.id, 'gram_10');
  assert.equal(roll500.segment.gramMicros, 10_000_000);
  assert.equal(roll500.segment.gramAmount, 10);

  const roll1500 = pickSpinSegmentServerSide(SPIN_SEGMENTS, { rollOverride: 1500 });
  assert.equal(roll1500.segment.id, 'gram_3');
  assert.equal(roll1500.segment.gramMicros, 3_000_000);
  assert.equal(roll1500.segment.gramAmount, 3);

  const roll50000 = pickSpinSegmentServerSide(SPIN_SEGMENTS, { rollOverride: 50000 });
  assert.equal(['gram_001', 'free_spin_1', 'gram_002', 'gram_003', 'gram_005', 'retry', 'gram_05', 'gram_1'].includes(roll50000.segment.id), true);

  // Public segments still omit weight and winRateLabel
  const publicSegs = toPublicSpinSegments(SPIN_SEGMENTS);
  assert.equal(publicSegs.length, 11);
  for (const seg of publicSegs) {
    assert.equal('weight' in seg, false);
    assert.equal('winRateLabel' in seg, false);
    assert.equal('winRate' in seg, false);
    assert.equal('chance' in seg, false);
    assert.equal('probability' in seg, false);
  }
});

test('J2. 1,000,000-spin simulation matches exact billion-basis probability scale', () => {
  const counts: Record<string, number> = {};
  const iterations = 1_000_000;
  for (let i = 0; i < iterations; i += 1) {
    const picked = pickSpinSegmentServerSide(SPIN_SEGMENTS);
    counts[picked.segment.id] = (counts[picked.segment.id] || 0) + 1;
  }

  const totalCounted = Object.values(counts).reduce((a, b) => a + b, 0);
  assert.equal(totalCounted, iterations);

  const c1 = counts.gram_1 || 0;
  const c3 = counts.gram_3 || 0;
  const c10 = counts.gram_10 || 0;
  const c100 = counts.gram_100 || 0;

  // Expected: gram_1 ~ 10,000 (1%), gram_3 ~ 2 ([0..15]), gram_10 ~ 1 ([0..10]), gram_100 ~ 0 ([0..1])
  assert.ok(c1 > 9_000 && c1 < 11_000, `Expected gram_1 ~10,000 (1%) in 1M spins, got ${c1}`);
  assert.ok(c3 <= 15, `Expected gram_3 <= 15 in 1M spins, got ${c3}`);
  assert.ok(c10 <= 10, `Expected gram_10 <= 10 in 1M spins, got ${c10}`);
  assert.ok(c100 <= 1, `Expected gram_100 <= 1 in 1M spins, got ${c100}`);
  // Regular segment sanity (30% -> ~300,000)
  assert.ok((counts.gram_001 || 0) > 290_000 && (counts.gram_001 || 0) < 310_000);
});

test('J3. Daily global gram_10 cap (WIB) and 30-day per-user gram_10 cap exclude gram_10 and redistribute odds', async () => {
  const { periodStartAt } = getCanonicalResetPeriod();
  const { mockPool } = buildJackpotMockDb([
    {
      id: 'existing-gram10-today',
      user_id: 'tg_other_winner',
      segment_id: 'gram_10',
      segment_label: '10 GRAM',
      reward_type: 'gram',
      gram_micros: 10_000_000,
      spins_awarded: 0,
      is_win: true,
      created_at: new Date(periodStartAt.getTime() + 60_000),
    },
  ]);

  process.env.DATABASE_URL = 'postgresql://mock:mock@127.0.0.1:5432/layardrama';
  _setDbPoolForTest(mockPool);

  try {
    // Roll 500 normally lands on gram_10, but today's global quota is full -> must NOT win gram_10
    const res = await executeLuckySpin({ userId: 'tg_user_1', rollOverride: 500 });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.notEqual(res.spin.segmentId, 'gram_10');
      assert.equal(res.spin.segmentId, 'gram_3');
    }

    // Even 10 days ago (different WIB day) for the SAME user -> per-user 30-day cap blocks gram_10
    const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000);
    const { mockPool: userCapPool } = buildJackpotMockDb([
      {
        id: 'user-gram10-10d-ago',
        user_id: 'tg_user_1',
        segment_id: 'gram_10',
        segment_label: '10 GRAM',
        reward_type: 'gram',
        gram_micros: 10_000_000,
        spins_awarded: 0,
        is_win: true,
        created_at: tenDaysAgo,
      },
    ]);
    _setDbPoolForTest(userCapPool);

    const user1Blocked = await executeLuckySpin({ userId: 'tg_user_1', rollOverride: 500 });
    assert.equal(user1Blocked.ok, true);
    if (user1Blocked.ok) {
      assert.notEqual(user1Blocked.spin.segmentId, 'gram_10');
    }

    // Another user CAN win gram_10 since today's global quota is open and they haven't won in 30d
    const user2Allowed = await executeLuckySpin({ userId: 'tg_user_2', rollOverride: 500 });
    assert.equal(user2Allowed.ok, true);
    if (user2Allowed.ok) {
      assert.equal(user2Allowed.spin.segmentId, 'gram_10');
    }
  } finally {
    _setDbPoolForTest(null);
    delete process.env.DATABASE_URL;
  }
});

test('J4. 100 GRAM MEGA JACKPOT enforces global 30-day cap and per-user lifetime cap, credits full 100 GRAM, and allows withdrawal/leaderboard', async () => {
  const { mockPool, users, spinHistory, gramClaims } = buildJackpotMockDb();
  process.env.DATABASE_URL = 'postgresql://mock:mock@127.0.0.1:5432/layardrama';
  _setDbPoolForTest(mockPool);

  try {
    // 1. User 1 wins 100 GRAM on roll 0 -> full 100 GRAM (100,000,000 micros) credited with no 1 GRAM cap
    const megaWin = await executeLuckySpin({ userId: 'tg_user_1', rollOverride: 0 });
    assert.equal(megaWin.ok, true);
    if (megaWin.ok) {
      assert.equal(megaWin.spin.segmentId, 'gram_100');
      assert.equal(megaWin.spin.gramMicros, 100_000_000);
      assert.equal(megaWin.spin.gramAmount, 100);
      assert.equal(megaWin.gramBalanceMicros, 100_000_000);
      assert.equal(megaWin.gramBalance, 100);
    }
    assert.equal(users.get('tg_user_1')?.gram_balance_micros, 100_000_000);
    assert.equal(spinHistory[0]?.segment_id, 'gram_100');

    // 2. Global 30-day cap blocks User 2 from winning gram_100 even on roll 0
    const user2Blocked = await executeLuckySpin({ userId: 'tg_user_2', rollOverride: 0 });
    assert.equal(user2Blocked.ok, true);
    if (user2Blocked.ok) {
      assert.notEqual(user2Blocked.spin.segmentId, 'gram_100');
    }

    // 3. Even if that previous 100 GRAM win was 180 days ago (beyond 30d global window), User 1's LIFETIME cap still blocks gram_100
    const megaRow = spinHistory.find((r) => r.segment_id === 'gram_100');
    assert.ok(megaRow);
    megaRow.created_at = new Date(Date.now() - 180 * 86_400_000);
    const user1LifetimeBlocked = await executeLuckySpin({ userId: 'tg_user_1', rollOverride: 0 });
    assert.equal(user1LifetimeBlocked.ok, true);
    if (user1LifetimeBlocked.ok) {
      assert.notEqual(user1LifetimeBlocked.spin.segmentId, 'gram_100');
      assert.notEqual(user1LifetimeBlocked.spin.segmentId, 'gram_10');
      assert.equal(user1LifetimeBlocked.spin.segmentId, 'gram_3');
      assert.equal(user1LifetimeBlocked.gramBalance, 103);
    }

    // 4. Leaderboard and 103 GRAM withdrawal work with no 1 GRAM ceiling
    const lb = await getTelegramLeaderboard({ userId: 'tg_user_1', period: 'all' });
    assert.equal(lb.entries[0]?.gramEarned, 103);

    const claim = await createGramClaim({
      userId: 'tg_user_1',
      gramAmount: 103,
      method: 'telegram_wallet',
      destinationAccount: '@pemain1',
      accountHolderName: 'Pemain Satu',
    });
    assert.equal(claim.ok, true);
    if (claim.ok) {
      assert.equal(claim.claim.gramAmount, 103);
      assert.equal(claim.gramBalance, 0);
    }
    assert.equal(gramClaims[0]?.gram_micros, 103_000_000);
  } finally {
    _setDbPoolForTest(null);
    delete process.env.DATABASE_URL;
  }
});

test('J5. TelegramMiniAppView UI displays 11 segments, updated 100 GRAM copy, hides all win-rate/probability text, and shows luck hint + celebration modals', () => {
  const tgView = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/TelegramMiniAppView.tsx'),
    'utf8'
  );

  assert.equal(tgView.includes("id: 'gram_3'"), true);
  assert.equal(tgView.includes("id: 'gram_10'"), true);
  assert.equal(tgView.includes("id: 'gram_100'"), true);
  assert.equal(tgView.includes('hingga 100 GRAM'), true);
  assert.equal(tgView.includes('hingga 1 Token GRAM'), false);
  assert.equal(tgView.includes('Hadiah jackpot sangat langka — putar dan semoga beruntung!'), true);
  assert.equal(tgView.includes('Jackpot prizes are ultra-rare — spin and good luck!'), true);
  assert.equal(tgView.includes('Jackpot Win Rates'), false);
  assert.equal(tgView.includes('11 Wheel Segments'), false);
  assert.equal(tgView.includes('1 dari 500.000 spin'), false);
  assert.equal(tgView.includes('1 dari 1.000.000 spin'), false);
  assert.equal(tgView.includes('1 dari 1.000.000.000 spin'), false);
  assert.equal(tgView.includes('1 in 500,000 spins'), false);
  assert.equal(tgView.includes('1 in 1,000,000 spins'), false);
  assert.equal(tgView.includes('1 in 1,000,000,000 spins'), false);
  assert.equal(tgView.includes('99,9996999%'), false);
  assert.equal(tgView.includes('99.9996999%'), false);
  assert.equal(tgView.includes('winRateLabel'), false);
  assert.equal(tgView.includes('JACKPOT 10 GRAM!'), true);
  assert.equal(tgView.includes('MEGA JACKPOT 100 GRAM!'), true);
  assert.equal(tgView.includes('jackpot-confetti-piece'), true);
});
