#!/usr/bin/env node
// Award last week's Top 3 referrers (weekly leaderboard prizes).
// Usage:
//   node scripts/award-weekly-referral-prizes.js [--dry-run] [--week-start YYYY-MM-DD]
// Default: last calendar week (Monday-Sunday, WIB). Idempotent: re-running the
// same week grants nothing twice (UNIQUE(user_uid, week_start)) and does not
// re-announce. Run weekly, e.g. Monday 09:00 WIB via cron (cron NOT included).
import { config as loadDotenv } from 'dotenv';
import { ensureDatabaseReady, getPool } from '../server/db.ts';
import { awardWeeklyReferralPrizes } from '../server/referralWeeklyPrizes.ts';

loadDotenv();

function parseArgs(argv: string[]): { dryRun: boolean; weekStart?: string } {
  let dryRun = false;
  let weekStart: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dry-run') dryRun = true;
    if (argv[i] === '--week-start' && argv[i + 1]) {
      weekStart = argv[i + 1];
      i += 1;
    }
  }
  return { dryRun, weekStart };
}

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<number> {
  const { dryRun, weekStart } = parseArgs(argv);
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
  try {
    const result = await awardWeeklyReferralPrizes({ pool, dryRun, weekStartKey: weekStart });
    console.log(JSON.stringify(result, null, 2));
    return result.ok ? 0 : 1;
  } catch (err) {
    console.error(
      JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }),
    );
    return 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runCli().then((code) => process.exit(code));
}
