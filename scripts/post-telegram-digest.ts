import 'dotenv/config';
import { ensureDatabaseReady } from '../server/db.ts';
import { runTelegramDailyDigest } from '../server/telegramDigest.ts';

function parseCliArgs(argv: string[]): {
  slot: string | null;
  dryRun: boolean;
} {
  let slot: string | null = null;
  let dryRun = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] || '').trim();
    if (!arg) continue;
    if (arg === '--dry-run' || arg === '--preview') {
      dryRun = true;
      continue;
    }
    if (arg.startsWith('--slot=')) {
      slot = arg.slice('--slot='.length).trim();
      continue;
    }
    if (arg === '--slot' && i + 1 < argv.length) {
      slot = String(argv[i + 1] || '').trim();
      i += 1;
      continue;
    }
    if (!arg.startsWith('-') && !slot) {
      slot = arg;
    }
  }

  return { slot, dryRun };
}

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<number> {
  const { slot, dryRun } = parseCliArgs(argv);

  await ensureDatabaseReady().catch(() => false);
  const result = await runTelegramDailyDigest({ slot, dryRun });

  console.log(
    JSON.stringify(
      {
        ok: result.ok,
        slot: result.slot,
        slotName: result.slotName,
        digestDate: result.digestDate,
        channel: result.channel,
        sent: result.sent,
        skipped: result.skipped,
        dryRun: result.dryRun,
        reason: result.reason,
        messageId: result.messageId,
        itemsCount: result.itemsCount,
        primaryDrama: result.primaryDrama ?? null,
        ...(dryRun && result.text ? { previewText: result.text, replyMarkup: result.replyMarkup } : {}),
      },
      null,
      2
    )
  );

  if (!result.ok && !result.skipped) {
    return 1;
  }
  return 0;
}

const isDirectEntry =
  process.argv[1] &&
  (process.argv[1].endsWith('post-telegram-digest.ts') ||
    process.argv[1].endsWith('post-telegram-digest.js'));

if (isDirectEntry) {
  runCli()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(
        '[TelegramDigest CLI] Fatal error:',
        err instanceof Error ? err.message : String(err)
      );
      process.exit(1);
    });
}
