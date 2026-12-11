#!/usr/bin/env node
// Thin launcher (same pattern as scripts/post-telegram-digest.js): try Node's
// native TS import first, fall back to the local tsx binary.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const tsEntryPath = path.resolve(__dirname, 'award-weekly-referral-prizes.ts');

async function main() {
  try {
    const mod = await import('./award-weekly-referral-prizes.ts');
    const code = await mod.runCli(process.argv.slice(2));
    process.exit(code);
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? err.code : '';
    const msg = err instanceof Error ? err.message : String(err);
    const needsTsxFallback =
      code === 'ERR_UNKNOWN_FILE_EXTENSION' ||
      code === 'ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING' ||
      msg.includes('Unknown file extension');

    if (!needsTsxFallback) {
      console.error('[WeeklyReferralPrizes CLI] Error:', msg);
      process.exit(1);
    }

    const localTsx = path.resolve(__dirname, '..', 'node_modules', '.bin', 'tsx');
    const runner = fs.existsSync(localTsx) ? localTsx : 'npx';
    const args = fs.existsSync(localTsx)
      ? [tsEntryPath, ...process.argv.slice(2)]
      : ['tsx', tsEntryPath, ...process.argv.slice(2)];

    const child = spawnSync(runner, args, {
      stdio: 'inherit',
      env: process.env,
    });
    process.exit(typeof child.status === 'number' ? child.status : 1);
  }
}

void main();
