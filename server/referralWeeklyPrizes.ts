/**
 * Weekly referral leaderboard prizes (LayarDrama).
 *
 * Every calendar week (Monday-Sunday, WIB), the Top 3 referrers by QUALIFIED
 * referrals win:
 *   Rank 1: 24h Free Pass + 3 bonus spins
 *   Rank 2: 24h Free Pass
 *   Rank 3: 24h Free Pass
 *
 * Ties are broken by who reached the count first. A week with no qualified
 * referrals has no winners and nothing is announced. Grants are idempotent
 * via referral_weekly_prize_logs UNIQUE(user_uid, week_start).
 *
 * Free Pass prizes EXTEND an active pass (GREATEST(free_pass_until, NOW()) +
 * 24h) and never touch free_pass_claimed_at, so the once-ever free claim
 * stays intact.
 */
import crypto from 'node:crypto';
import { getTelegramBotToken, getTelegramDigestChannel } from './config.ts';
import { telegramFetch } from './telegramFetch.ts';
import { maskLeaderboardIdentity } from './tgMiniApp.ts';

export const WEEKLY_PRIZE_FREE_PASS_HOURS = 24;
export const WEEKLY_PRIZE_RANK1_SPINS = 3;
export const WEEKLY_PRIZE_RANKS = [1, 2, 3] as const;
export type WeeklyPrizeRank = (typeof WEEKLY_PRIZE_RANKS)[number];

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;

export interface WeeklyWindow {
  /** Monday 00:00 WIB of the week, as a UTC instant. */
  weekStart: Date;
  /** Next Monday 00:00 WIB (exclusive end), as a UTC instant. */
  weekEnd: Date;
  /** 'YYYY-MM-DD' of the Monday in WIB — the idempotency key. */
  weekStartKey: string;
}

/**
 * Calendar week (Monday-Sunday, WIB) BEFORE the week that contains `now`.
 * WIB has no DST, so a fixed +7h offset is exact.
 */
export function getLastCalendarWeekWindowWib(now: Date = new Date()): WeeklyWindow {
  const wibNow = new Date(now.getTime() + WIB_OFFSET_MS);
  const day = wibNow.getUTCDay(); // 0 = Sunday .. 6 = Saturday
  const daysSinceMonday = (day + 6) % 7;
  const thisMondayWib = new Date(
    Date.UTC(
      wibNow.getUTCFullYear(),
      wibNow.getUTCMonth(),
      wibNow.getUTCDate() - daysSinceMonday,
      0,
      0,
      0,
      0,
    ),
  );
  const lastMondayWib = new Date(thisMondayWib.getTime() - 7 * DAY_MS);
  return {
    weekStart: new Date(lastMondayWib.getTime() - WIB_OFFSET_MS),
    weekEnd: new Date(thisMondayWib.getTime() - WIB_OFFSET_MS),
    weekStartKey: lastMondayWib.toISOString().slice(0, 10),
  };
}

export function getWeekWindowFromStartKey(weekStartKey: string): WeeklyWindow {
  const mondayWib = new Date(`${weekStartKey}T00:00:00.000Z`);
  if (Number.isNaN(mondayWib.getTime())) {
    throw new Error(`Invalid week_start (expected YYYY-MM-DD Monday): ${weekStartKey}`);
  }
  return {
    weekStart: new Date(mondayWib.getTime() - WIB_OFFSET_MS),
    weekEnd: new Date(mondayWib.getTime() + 7 * DAY_MS - WIB_OFFSET_MS),
    weekStartKey,
  };
}

export interface WeeklyReferralCandidate {
  referrerUid: string;
  qualifiedCount: number;
  firstQualifiedAt: Date;
}

export interface WeeklyReferralWinner extends WeeklyReferralCandidate {
  rank: WeeklyPrizeRank;
  spinsGranted: number;
  prize: string;
}

/**
 * Rank candidates by qualified referrals (desc), then who reached the count
 * first (asc), then uid (asc, deterministic). Returns at most the Top 3.
 */
export function rankWeeklyReferralWinners(
  candidates: WeeklyReferralCandidate[],
): WeeklyReferralWinner[] {
  const sorted = [...candidates]
    .filter((c) => Number.isFinite(c.qualifiedCount) && c.qualifiedCount > 0)
    .sort((a, b) => {
      if (b.qualifiedCount !== a.qualifiedCount) return b.qualifiedCount - a.qualifiedCount;
      const ta = a.firstQualifiedAt.getTime();
      const tb = b.firstQualifiedAt.getTime();
      if (ta !== tb) return ta - tb;
      return a.referrerUid.localeCompare(b.referrerUid);
    });
  return sorted.slice(0, 3).map((c, idx) => {
    const rank = (idx + 1) as WeeklyPrizeRank;
    return {
      ...c,
      rank,
      spinsGranted: rank === 1 ? WEEKLY_PRIZE_RANK1_SPINS : 0,
      prize: rank === 1 ? 'free_pass_24h_plus_3_spins' : 'free_pass_24h',
    };
  });
}

export function formatWeekRangeLabel(weekStart: Date, weekEnd: Date): string {
  // weekEnd is the exclusive next Monday; display the Sunday before it.
  const lastDay = new Date(weekEnd.getTime() - DAY_MS);
  const fmt = (d: Date) =>
    d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'Asia/Jakarta' });
  const year = weekStart.toLocaleDateString('en-US', { year: 'numeric', timeZone: 'Asia/Jakarta' });
  return `${fmt(weekStart)} – ${fmt(lastDay)}, ${year}`;
}

export interface AnnouncementWinner {
  rank: WeeklyPrizeRank;
  label: string;
  qualifiedCount: number;
  spinsGranted: number;
}

/** Returns null when there is nothing to announce (no winners). */
export function buildWeeklyPrizeAnnouncement(input: {
  weekStart: Date;
  weekEnd: Date;
  winners: AnnouncementWinner[];
}): string | null {
  if (input.winners.length === 0) return null;
  const medals: Record<WeeklyPrizeRank, string> = { 1: '🥇', 2: '🥈', 3: '🥉' };
  const lines = input.winners.map((w) => {
    const reward =
      w.rank === 1 ? '24h Free Pass + 3 spins' : '24h Free Pass';
    const friends = w.qualifiedCount === 1 ? 'friend' : 'friends';
    return `${medals[w.rank]} ${w.label} — ${w.qualifiedCount} ${friends} · ${reward}`;
  });
  return [
    '🏆 <b>Top Referrers This Week</b>',
    `(${formatWeekRangeLabel(input.weekStart, input.weekEnd)})`,
    '',
    ...lines,
    '',
    'Invite friends with your referral link in the Mini App and climb next week\u2019s board!',
  ].join('\n');
}

export interface WeeklyPrizeGrantResult {
  rank: WeeklyPrizeRank;
  userUid: string;
  label: string;
  qualifiedCount: number;
  spinsGranted: number;
  prize: string;
  freePassUntil: string | null;
  alreadyAwarded: boolean;
}

export interface AwardWeeklyPrizesResult {
  ok: boolean;
  weekStartKey: string;
  weekStart: string;
  weekEnd: string;
  winners: WeeklyPrizeGrantResult[];
  newGrants: number;
  alreadyAwarded: number;
  announced: boolean;
  messageId: number | null;
  reason: string;
  dryRun: boolean;
}

export interface MinimalPoolClient {
  query: (text: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }>;
  release: () => void;
}

export interface MinimalPool {
  query: (text: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }>;
  connect: () => Promise<MinimalPoolClient>;
}

const RANKING_SQL = `
  SELECT r.referrer_uid AS "referrerUid",
         COUNT(*)::INT AS "qualifiedCount",
         MIN(COALESCE(r.spin_reward_granted_at, r.qualified_at, r.created_at)) AS "firstQualifiedAt"
  FROM referrals r
  LEFT JOIN user_security_signals sig ON sig.user_id = r.referrer_uid
  WHERE r.referrer_uid <> r.referee_uid
    AND (r.status = 'qualified' OR COALESCE(r.spin_reward_granted, FALSE) = TRUE)
    AND COALESCE(r.spin_reward_granted_at, r.qualified_at, r.created_at) >= $1::timestamptz
    AND COALESCE(r.spin_reward_granted_at, r.qualified_at, r.created_at) < $2::timestamptz
    AND (sig.risk_flag IS NULL
         OR (sig.risk_flag NOT LIKE '%bot%'
             AND sig.risk_flag NOT LIKE '%ban%'
             AND sig.risk_flag NOT LIKE '%abuse%'))
  GROUP BY r.referrer_uid
  ORDER BY "qualifiedCount" DESC, "firstQualifiedAt" ASC, "referrerUid" ASC
  LIMIT 3
`;

export async function awardWeeklyReferralPrizes(input: {
  pool: MinimalPool;
  now?: Date;
  weekStartKey?: string;
  dryRun?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<AwardWeeklyPrizesResult> {
  const dryRun = Boolean(input.dryRun);
  const window = input.weekStartKey
    ? getWeekWindowFromStartKey(input.weekStartKey)
    : getLastCalendarWeekWindowWib(input.now ?? new Date());

  const rankRes = await input.pool.query(RANKING_SQL, [
    window.weekStart.toISOString(),
    window.weekEnd.toISOString(),
  ]);
  const candidates: WeeklyReferralCandidate[] = (rankRes.rows || []).map((row) => ({
    referrerUid: String(row.referrerUid || ''),
    qualifiedCount: Math.max(0, Number(row.qualifiedCount) || 0),
    firstQualifiedAt: new Date(String(row.firstQualifiedAt || '')),
  }));
  const winners = rankWeeklyReferralWinners(candidates);

  const base: Omit<AwardWeeklyPrizesResult, 'winners' | 'newGrants' | 'alreadyAwarded' | 'announced' | 'messageId' | 'reason'> = {
    ok: true,
    weekStartKey: window.weekStartKey,
    weekStart: window.weekStart.toISOString(),
    weekEnd: window.weekEnd.toISOString(),
    dryRun,
  };

  if (winners.length === 0) {
    return {
      ...base,
      winners: [],
      newGrants: 0,
      alreadyAwarded: 0,
      announced: false,
      messageId: null,
      reason: 'no_qualified_referrals',
    };
  }

  // Resolve display names for the announcement.
  const uids = winners.map((w) => w.referrerUid);
  const userRes = await input.pool.query(
    `SELECT uid, display_name, telegram_username FROM users WHERE uid = ANY($1::text[])`,
    [uids],
  );
  const userByUid = new Map<string, { displayName: string | null; telegramUsername: string | null }>();
  for (const row of userRes.rows || []) {
    userByUid.set(String(row.uid || ''), {
      displayName: row.display_name ? String(row.display_name) : null,
      telegramUsername: row.telegram_username ? String(row.telegram_username) : null,
    });
  }
  const labelFor = (uid: string): string => {
    const u = userByUid.get(uid);
    return maskLeaderboardIdentity(u?.displayName ?? null, u?.telegramUsername ?? null, uid);
  };

  const grants: WeeklyPrizeGrantResult[] = [];
  let newGrants = 0;
  let alreadyAwarded = 0;

  for (const winner of winners) {
    const label = labelFor(winner.referrerUid);
    if (dryRun) {
      grants.push({
        rank: winner.rank,
        userUid: winner.referrerUid,
        label,
        qualifiedCount: winner.qualifiedCount,
        spinsGranted: winner.spinsGranted,
        prize: winner.prize,
        freePassUntil: null,
        alreadyAwarded: false,
      });
      newGrants += 1;
      continue;
    }

    const client = await input.pool.connect();
    try {
      await client.query('BEGIN');
      const logIns = await client.query(
        `INSERT INTO referral_weekly_prize_logs (id, week_start, user_uid, rank, prize, spins_granted, created_at)
         VALUES ($1, $2::date, $3, $4, $5, $6, NOW())
         ON CONFLICT (user_uid, week_start) DO NOTHING
         RETURNING id`,
        [
          crypto.randomUUID(),
          window.weekStartKey,
          winner.referrerUid,
          winner.rank,
          winner.prize,
          winner.spinsGranted,
        ],
      );
      if ((logIns.rowCount ?? 0) === 0) {
        // Already awarded this week (idempotent) — grant nothing again.
        await client.query('ROLLBACK');
        alreadyAwarded += 1;
        grants.push({
          rank: winner.rank,
          userUid: winner.referrerUid,
          label,
          qualifiedCount: winner.qualifiedCount,
          spinsGranted: 0,
          prize: winner.prize,
          freePassUntil: null,
          alreadyAwarded: true,
        });
        continue;
      }

      // Extend an active Free Pass instead of overwriting it; never touch
      // free_pass_claimed_at so the once-ever free claim stays intact.
      const passRes = await client.query(
        `UPDATE users
         SET free_pass_until = GREATEST(COALESCE(free_pass_until, NOW()), NOW()) + interval '24 hours',
             spin_tickets = COALESCE(spin_tickets, 0) + $2,
             updated_at = NOW()
         WHERE uid = $1
         RETURNING free_pass_until`,
        [winner.referrerUid, winner.spinsGranted],
      );
      const freePassUntil =
        passRes.rows?.[0]?.free_pass_until != null
          ? new Date(String(passRes.rows[0].free_pass_until)).toISOString()
          : null;
      await client.query(
        `UPDATE referral_weekly_prize_logs SET free_pass_until = $2 WHERE user_uid = $1 AND week_start = $3::date`,
        [winner.referrerUid, freePassUntil, window.weekStartKey],
      );
      await client.query('COMMIT');
      newGrants += 1;
      grants.push({
        rank: winner.rank,
        userUid: winner.referrerUid,
        label,
        qualifiedCount: winner.qualifiedCount,
        spinsGranted: winner.spinsGranted,
        prize: winner.prize,
        freePassUntil,
        alreadyAwarded: false,
      });
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback errors.
      }
      throw err;
    } finally {
      client.release();
    }
  }

  // Announce only a complete fresh award. If some winners were already
  // awarded in an earlier run, they were already announced then.
  let announced = false;
  let messageId: number | null = null;
  let reason = 'awarded';
  if (dryRun) {
    reason = 'dry_run';
  } else if (newGrants === 0) {
    reason = 'already_awarded';
  } else if (newGrants !== winners.length) {
    reason = 'partial_already_awarded_skip_announce';
  } else {
    const text = buildWeeklyPrizeAnnouncement({
      weekStart: window.weekStart,
      weekEnd: window.weekEnd,
      winners: grants.map((g) => ({
        rank: g.rank,
        label: g.label,
        qualifiedCount: g.qualifiedCount,
        spinsGranted: g.spinsGranted,
      })),
    });
    if (text) {
      const token = getTelegramBotToken();
      const channel = getTelegramDigestChannel();
      if (!token || !channel) {
        reason = 'telegram_not_configured';
      } else {
        const fetchFn = input.fetchImpl ?? telegramFetch;
        const res = await fetchFn(
          `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: channel,
              text,
              parse_mode: 'HTML',
              disable_web_page_preview: true,
            }),
          },
        );
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          result?: { message_id?: number };
          description?: string;
        };
        if (res.ok && data.ok) {
          announced = true;
          messageId = typeof data.result?.message_id === 'number' ? data.result.message_id : null;
        } else {
          reason = `announce_failed: ${data.description || res.status}`;
        }
      }
    }
  }

  return {
    ...base,
    winners: grants,
    newGrants,
    alreadyAwarded,
    announced,
    messageId,
    reason,
  };
}
