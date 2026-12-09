import { config as loadDotenv } from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureDatabaseReady } from '../server/db.ts';
import { runTelegramDailyDigest } from '../server/telegramDigest.ts';

const IS_TEST_RUNTIME =
  process.env.KD_SKIP_DOTENV === '1' ||
  process.env.NODE_ENV === 'test' ||
  Boolean(process.env.NODE_TEST_CONTEXT) ||
  process.argv.some((arg) => arg.includes('.test.'));

if (!IS_TEST_RUNTIME) {
  loadDotenv();
  try {
    const scriptDir = path.dirname(fileURLToPath(import.meta.url));
    const rootEnvPath = path.resolve(scriptDir, '..', '.env');
    if (fs.existsSync(rootEnvPath)) {
      loadDotenv({ path: rootEnvPath, override: false });
    }
  } catch {
    // Ignore fallback .env load errors
  }
}

export function isDirectEntryModule(
  entryArg: string | undefined = process.argv[1],
  moduleUrl: string = import.meta.url
): boolean {
  if (!entryArg) return false;
  try {
    const currentModulePath = fileURLToPath(moduleUrl);
    const resolvedEntry = path.resolve(entryArg);
    try {
      return fs.realpathSync(resolvedEntry) === fs.realpathSync(currentModulePath);
    } catch {
      return (
        moduleUrl === pathToFileURL(resolvedEntry).href ||
        resolvedEntry === currentModulePath
      );
    }
  } catch {
    return false;
  }
}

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

let activeCliPromise: Promise<number> | null = null;

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<number> {
  if (activeCliPromise) {
    return activeCliPromise;
  }

  activeCliPromise = (async () => {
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
          sendMethod: result.sendMethod ?? null,
          photoMode: result.photoMode ?? null,
          ...(result.collage ? { collage: result.collage } : {}),
          fallbackReason: result.fallbackReason,
          reason: result.reason,
          messageId: result.messageId,
          itemsCount: result.itemsCount,
          photo_url: result.photo_url ?? result.photoUrl ?? null,
          primaryDrama: result.primaryDrama ?? null,
          ...(dryRun && result.text
            ? {
                captionLength: result.text.length,
                previewText: result.text,
                replyMarkup: result.replyMarkup,
              }
            : {}),
        },
        null,
        2
      )
    );

    if (!result.ok && !result.skipped) {
      return 1;
    }
    return 0;
  })().finally(() => {
    activeCliPromise = null;
  });

  return activeCliPromise;
}

if (isDirectEntryModule()) {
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
