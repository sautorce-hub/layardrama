#!/usr/bin/env node
// ONE-OFF re-check (deploy 2026-12-11): after lowering the referral spin
// threshold from 900s to 60s, grant the +1 spin once to any referral that
// was stuck in pending_watch but already has watch_seconds >= 60.
// Idempotent: guarded by spin_reward_granted + referral_spin_logs
// ON CONFLICT (referee_uid) + the same daily/weekly quotas as the heartbeat
// path (server/db.ts recordWatchHeartbeatInDb). Safe to re-run: it grants 0
// when nothing qualifies.
import { config as loadDotenv } from 'dotenv';
import { ensureDatabaseReady, getPool, getPayoutRuntimeConfig } from '../server/db.ts';

loadDotenv();

async function main(): Promise<number> {
  const dbReady = await ensureDatabaseReady().catch(() => false);
  if (!dbReady) {
    console.error(JSON.stringify({ ok: false, error: 'database_unavailable' }));
    return 1;
  }
  const pool = getPool();
  if (!pool) {
    console.error(JSON.stringify({ ok: false, error: 'database_pool_unavailable' }));
    return 1;
  }
  const cfg = getPayoutRuntimeConfig();
  const threshold = cfg.referralSpinQualifySeconds;
  const pending = await pool.query(
    `SELECT id, referrer_uid, referee_uid, watch_seconds
     FROM referrals
     WHERE status = 'pending_watch'
       AND COALESCE(spin_reward_granted, FALSE) = FALSE
       AND COALESCE(watch_seconds, 0) >= $1
     ORDER BY created_at ASC`,
    [threshold],
  );
  const granted: Array<{ referralId: string; referrerUid: string; refereeUid: string }> = [];
  for (const row of pending.rows || []) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const locked = await client.query(
        `SELECT id, referrer_uid, status, COALESCE(spin_reward_granted, FALSE) AS spin_reward_granted
         FROM referrals WHERE id = $1 FOR UPDATE`,
        [row.id],
      );
      const ref = locked.rows?.[0];
      if (!ref || ref.status === 'rejected_fraud' || ref.spin_reward_granted) {
        await client.query('ROLLBACK');
        continue;
      }
      const quota = await client.query(
        `SELECT COUNT(*) FILTER (WHERE created_at >= date_trunc('day', NOW()))::INT AS daily_cnt,
                COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::INT AS weekly_cnt
         FROM referral_spin_logs WHERE referrer_uid = $1`,
        [ref.referrer_uid],
      );
      const dailyCnt = Number(quota.rows?.[0]?.daily_cnt) || 0;
      const weeklyCnt = Number(quota.rows?.[0]?.weekly_cnt) || 0;
      if (dailyCnt >= cfg.maxDailyReferrals || weeklyCnt >= cfg.maxWeeklyReferrals) {
        await client.query('ROLLBACK');
        continue;
      }
      const crypto = await import('node:crypto');
      const ins = await client.query(
        `INSERT INTO referral_spin_logs (id, referral_id, referrer_uid, referee_uid, watch_seconds_at_grant, spins_granted, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, NOW())
         ON CONFLICT (referee_uid) DO NOTHING`,
        [
          crypto.randomUUID(),
          ref.id,
          ref.referrer_uid,
          row.referee_uid,
          Number(row.watch_seconds) || 0,
          cfg.referralSpinRewardTickets,
        ],
      );
      if ((ins.rowCount ?? 0) === 0) {
        await client.query('ROLLBACK');
        continue;
      }
      await client.query(
        `UPDATE referrals
         SET spin_reward_granted = TRUE, spin_reward_granted_at = NOW(),
             status = 'qualified', qualified_at = COALESCE(qualified_at, NOW()), updated_at = NOW()
         WHERE id = $1`,
        [ref.id],
      );
      await client.query(
        `UPDATE users SET spin_tickets = COALESCE(spin_tickets, 0) + $2, updated_at = NOW() WHERE uid = $1`,
        [ref.referrer_uid, cfg.referralSpinRewardTickets],
      );
      await client.query('COMMIT');
      granted.push({
        referralId: String(ref.id),
        referrerUid: String(ref.referrer_uid),
        refereeUid: String(row.referee_uid),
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
  console.log(
    JSON.stringify(
      { ok: true, thresholdSeconds: threshold, checked: pending.rows?.length ?? 0, granted },
      null,
      2,
    ),
  );
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    process.exit(1);
  });
