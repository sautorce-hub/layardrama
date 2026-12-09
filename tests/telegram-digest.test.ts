import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import type { Pool } from 'pg';
import sharp from 'sharp';

const ORIGINAL_ENV: NodeJS.ProcessEnv = { ...process.env };
const ORIGINAL_FETCH = globalThis.fetch;

process.env.NODE_ENV = 'test';
process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.KD_SKIP_DOTENV = '1';
process.env.KD_DISABLE_DISK_CACHE = '1';
process.env.KD_SKIP_EXTERNAL_FETCH = '1';
process.env.ADMIN_PAYOUT_SECRET = 'test-admin-secret-tg-digest';
process.env.CRON_SECRET = 'test-cron-secret-tg-digest';
process.env.STREAM_SIGNING_SECRET = 'test-signing-secret-tg-digest';
process.env.SITE_URL = 'https://layar-drama.xyz';
process.env.TELEGRAM_BOT_TOKEN = '123456789:TEST_SECRET_TOKEN_NEVER_LOG';
delete process.env.TELEGRAM_DIGEST_CHANNEL;
delete process.env.TELEGRAM_CHANNEL_USERNAME;
delete process.env.TELEGRAM_DIGEST_BOT_USERNAME;
delete process.env.TELEGRAM_MINI_APP_SHORT_NAME;
delete process.env.TELEGRAM_SPIN_URL;
delete process.env.TELEGRAM_MINI_APP_URL;
delete process.env.DATABASE_URL;

const { createServerApp } = await import('../server');
const { _setDbPoolForTest, _clearTelegramDigestLogFallbackForTest } = await import(
  '../server/db'
);
const {
  buildDigestCollageBuffer,
  buildDramaMiniAppUrl,
  _getInFlightDigestCountForTest,
  normalizeDigestSlot,
  resolveCurrentWibDigestSlot,
  resolveDigestMiniAppHomeUrl,
  resolveDigestPhotoUrl,
  resolveDigestSpinMiniAppUrl,
  runTelegramDailyDigest,
  truncateAtWordBoundary,
} = await import('../server/telegramDigest');
const { getTelegramDigestChannel } = await import('../server/config');
const { isDirectEntryModule } = await import('../scripts/post-telegram-digest');
const {
  parseTelegramStartParam: parseClientStartParam,
  readRawTelegramStartParam,
  readTelegramDramaLaunchTarget,
} = await import('../src/config/auth');
const { parseTelegramStartParam: parseServerStartParam } = await import(
  '../server/tgMiniApp'
);

interface MockDramaRow {
  drama_id: string;
  provider: string;
  slug: string;
  title: string;
  description: string;
  cover?: string;
  rating?: number | null;
  chapter_count: number;
  genres: string[];
  popularity_score: number;
  daily_views: number;
  weekly_views: number;
  total_views: number;
  is_today: boolean;
  updated_at: Date;
  created_at: Date;
}

interface MockDigestLogRow {
  id: string;
  digest_date: string;
  slot: '09' | '13' | '17' | '21';
  slot_name: string;
  channel_id: string;
  status: 'sent' | 'skipped' | 'failed' | 'dry_run';
  drama_keys: string[];
  primary_drama_key: string;
  primary_drama_title: string;
  message_id: number | null;
  message_text: string;
  error_message: string;
  created_at: Date;
  updated_at: Date;
}

function createMockDigestPool(opts?: {
  dramas?: MockDramaRow[];
  logs?: MockDigestLogRow[];
  simulateSlow?: boolean;
}): { pool: Pool; logs: MockDigestLogRow[] } {
  const dramas = opts?.dramas ?? [];
  const logs: MockDigestLogRow[] = opts?.logs ? [...opts.logs] : [];

  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      if (opts?.simulateSlow) {
        throw new Error('query read timeout');
      }
      const normSql = sql.replace(/\s+/g, ' ').trim();

      if (normSql.startsWith('SELECT 1 AS ok')) {
        return { rows: [{ ok: 1 }] };
      }
      if (normSql.includes('to_regclass')) {
        return { rows: [{ drama_catalog: 'drama_catalog', movies: 'movies' }] };
      }
      if (normSql.includes('LIMIT 0')) {
        return { rows: [] };
      }

      if (
        normSql.includes('FROM telegram_digest_logs') &&
        normSql.includes('digest_date IN ($1, $2)')
      ) {
        const [today, yesterday] = params as [string, string];
        const rows = logs
          .filter(
            (l) =>
              l.status === 'sent' &&
              (l.digest_date === today || l.digest_date === yesterday)
          )
          .sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
        return { rows };
      }

      if (normSql.includes('INSERT INTO telegram_digest_logs')) {
        const [
          id,
          digestDate,
          slot,
          slotName,
          channelId,
          status,
          dramaKeysJson,
          primaryKey,
          primaryTitle,
          messageId,
          messageText,
          errorMessage,
        ] = params as [
          string,
          string,
          '09' | '13' | '17' | '21',
          string,
          string,
          'sent' | 'skipped' | 'failed' | 'dry_run',
          string,
          string,
          string,
          number | null,
          string,
          string,
        ];

        if (
          status === 'sent' &&
          logs.some(
            (l) =>
              l.digest_date === digestDate &&
              l.slot === slot &&
              l.status === 'sent'
          )
        ) {
          return { rows: [] };
        }

        const now = new Date();
        logs.push({
          id,
          digest_date: digestDate,
          slot,
          slot_name: slotName,
          channel_id: channelId,
          status,
          drama_keys: JSON.parse(dramaKeysJson || '[]') as string[],
          primary_drama_key: primaryKey,
          primary_drama_title: primaryTitle,
          message_id: messageId,
          message_text: messageText,
          error_message: errorMessage,
          created_at: now,
          updated_at: now,
        });
        return { rows: [{ id }] };
      }

      if (
        normSql.includes('FROM telegram_digest_logs') &&
        normSql.includes('ORDER BY created_at DESC LIMIT')
      ) {
        const [cleanDate, limit] = params as [string, number];
        const filtered = logs
          .filter((l) => (!cleanDate ? true : l.digest_date === cleanDate))
          .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
          .slice(0, limit);
        return { rows: filtered };
      }

      // New today query
      if (
        normSql.includes('FROM drama_catalog') &&
        normSql.includes('::date = $1::date')
      ) {
        const limit = Number(params[1]) || 10;
        const rows = dramas
          .filter((d) => d.is_today)
          .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
          .slice(0, limit)
          .map((d) => ({ ...d, drama_json: null }));
        return { rows };
      }

      // 7-day new fallback query
      if (
        normSql.includes('FROM drama_catalog') &&
        normSql.includes("INTERVAL '6 days'")
      ) {
        const limit = Number(params[1]) || 15;
        const rows = [...dramas]
          .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
          .slice(0, limit)
          .map((d) => ({ ...d, drama_json: null }));
        return { rows };
      }

      // Hot today query (video_stats today)
      if (
        normSql.includes('FROM video_stats vs') &&
        normSql.includes('vs.stat_date = $1::date')
      ) {
        const limit = Number(params[1]) || 10;
        const rows = dramas
          .filter((d) => d.daily_views > 0)
          .sort(
            (a, b) =>
              b.daily_views - a.daily_views || b.total_views - a.total_views
          )
          .slice(0, limit)
          .map((d) => ({ ...d, drama_json: null, item_json: null }));
        return { rows };
      }

      // Weekly most watched query (video_stats 7 days)
      if (
        normSql.includes('FROM video_stats vs') &&
        normSql.includes("INTERVAL '6 days'")
      ) {
        const limit = Number(params[1]) || 10;
        const rows = dramas
          .filter((d) => d.weekly_views > 0 || d.total_views > 0)
          .sort(
            (a, b) =>
              b.weekly_views - a.weekly_views || b.total_views - a.total_views
          )
          .slice(0, limit)
          .map((d) => ({ ...d, drama_json: null, item_json: null }));
        return { rows };
      }

      // Catalog popular fallback
      if (
        normSql.includes('FROM drama_catalog') &&
        normSql.includes('ORDER BY popularity_score DESC')
      ) {
        const limit = Number(params[0]) || 15;
        const rows = [...dramas]
          .sort((a, b) => b.popularity_score - a.popularity_score)
          .slice(0, limit)
          .map((d) => ({ ...d, drama_json: null }));
        return { rows };
      }

      return { rows: [] };
    },
  } as unknown as Pool;

  return { pool, logs };
}

function buildSampleDramas(now: Date): MockDramaRow[] {
  return [
    {
      drama_id: 'd1',
      provider: 'DramaBoxV2',
      slug: 'ceo-nikah-kilat',
      title: 'CEO & Istri Rahasia <Season 1>',
      description:
        'Seorang pewaris kaya menyembunyikan identitasnya sebagai kurir biasa. Takdir mempertemukannya dengan CEO dingin dalam pernikahan kontrak.',
      cover: 'https://cdn.example.com/posters/ceo-nikah-kilat.jpg',
      rating: 4.9,
      chapter_count: 68,
      genres: ['CEO', 'Romance'],
      popularity_score: 990000,
      daily_views: 520,
      weekly_views: 3100,
      total_views: 15200,
      is_today: false,
      updated_at: new Date(now.getTime() - 2 * 3600_000),
      created_at: new Date(now.getTime() - 48 * 3600_000),
    },
    {
      drama_id: 'd2',
      provider: 'MeloLoV2',
      slug: 'balas-dendam-putri',
      title: 'Balas Dendam Putri Mahkota',
      description:
        'Dikhianati keluarganya sendiri, ia bangkit kembali dari masa lalu. Satu per satu pengkhianat mulai membayar kesalahannya.',
      cover: 'https://cdn.example.com/posters/balas-dendam-putri.jpg',
      rating: 4.8,
      chapter_count: 54,
      genres: ['Revenge', 'Historical'],
      popularity_score: 940000,
      daily_views: 410,
      weekly_views: 2800,
      total_views: 12400,
      is_today: false,
      updated_at: new Date(now.getTime() - 4 * 3600_000),
      created_at: new Date(now.getTime() - 72 * 3600_000),
    },
    {
      drama_id: 'd3',
      provider: 'NetShort',
      slug: 'cinta-di-atas-awan',
      title: 'Cinta di Atas Awan',
      description: 'Pilot muda bertemu dokter bedah di tengah badai.',
      cover: 'https://cdn.example.com/posters/cinta-di-atas-awan.jpg',
      rating: 4.7,
      chapter_count: 42,
      genres: ['Romance', 'Drama'],
      popularity_score: 880000,
      daily_views: 290,
      weekly_views: 1950,
      total_views: 8400,
      is_today: false,
      updated_at: new Date(now.getTime() - 6 * 3600_000),
      created_at: new Date(now.getTime() - 96 * 3600_000),
    },
    {
      drama_id: 'd4',
      provider: 'DramaWave',
      slug: 'kontrak-tiga-tahun',
      title: 'Kontrak Tiga Tahun',
      description:
        'Demi menyelamatkan perusahaan keluarga, ia menandatangani perjanjian rahasia. Namun cinta tumbuh di luar rencana mereka.',
      cover: 'https://cdn.example.com/posters/kontrak-tiga-tahun.jpg',
      rating: 4.6,
      chapter_count: 75,
      genres: ['Romance', 'Billionaire'],
      popularity_score: 830000,
      daily_views: 180,
      weekly_views: 1500,
      total_views: 6200,
      is_today: false,
      updated_at: new Date(now.getTime() - 8 * 3600_000),
      created_at: new Date(now.getTime() - 110 * 3600_000),
    },
    {
      drama_id: 'd5',
      provider: 'AnyReel',
      slug: 'pendekar-pedang-abadi',
      title: 'Pendekar Pedang Abadi',
      description:
        'Murid terlemah di sekte kuno menemukan kitab terlarang. Ia bangkit menantang para penguasa dunia persilatan.',
      cover: 'https://cdn.example.com/posters/pendekar-pedang-abadi.jpg',
      rating: 4.8,
      chapter_count: 80,
      genres: ['Action', 'Fantasy'],
      popularity_score: 790000,
      daily_views: 120,
      weekly_views: 1120,
      total_views: 4900,
      is_today: false,
      updated_at: new Date(now.getTime() - 10 * 3600_000),
      created_at: new Date(now.getTime() - 120 * 3600_000),
    },
  ];
}

type InlineKeyboardBtn = {
  text: string;
  url?: string;
  web_app?: { url: string };
};

function extractTextUrls(text: string | undefined): string[] {
  if (!text) return [];
  return text.match(/https?:\/\/[^\s"'<>]+/gi) || [];
}

function extractButtonsFromMarkup(
  replyMarkup: { inline_keyboard: Array<Array<InlineKeyboardBtn>> } | undefined
): InlineKeyboardBtn[] {
  const buttons: InlineKeyboardBtn[] = [];
  if (replyMarkup?.inline_keyboard) {
    for (const row of replyMarkup.inline_keyboard) {
      for (const btn of row) {
        buttons.push(btn);
      }
    }
  }
  return buttons;
}

async function createSamplePosterImageBuffers(): Promise<Record<string, Buffer>> {
  const specs: Array<[string, number, number, { r: number; g: number; b: number }]> = [
    ['ceo-nikah-kilat', 220, 330, { r: 200, g: 50, b: 90 }],
    ['balas-dendam-putri', 240, 360, { r: 80, g: 40, b: 190 }],
    ['cinta-di-atas-awan', 260, 260, { r: 30, g: 130, b: 200 }],
    ['kontrak-tiga-tahun', 320, 180, { r: 220, g: 140, b: 40 }],
    ['pendekar-pedang-abadi', 200, 340, { r: 40, g: 170, b: 120 }],
  ];
  const out: Record<string, Buffer> = {};
  for (const [slug, width, height, background] of specs) {
    out[`https://cdn.example.com/posters/${slug}.jpg`] = await sharp({
      create: { width, height, channels: 3, background },
    })
      .jpeg({ quality: 85 })
      .toBuffer();
  }
  return out;
}

test.after(() => {
  _setDbPoolForTest(null);
  _clearTelegramDigestLogFallbackForTest();
  globalThis.fetch = ORIGINAL_FETCH;
  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL_ENV)) {
      delete process.env[key];
    }
  }
  for (const [key, val] of Object.entries(ORIGINAL_ENV)) {
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }
});

test('1. Slot normalization and 4-hour WIB schedule detection (09, 13, 17, 21)', () => {
  assert.equal(normalizeDigestSlot('09'), '09');
  assert.equal(normalizeDigestSlot('9'), '09');
  assert.equal(normalizeDigestSlot('09.00'), '09');
  assert.equal(normalizeDigestSlot('13'), '13');
  assert.equal(normalizeDigestSlot('17:00'), '17');
  assert.equal(normalizeDigestSlot('21'), '21');
  assert.equal(normalizeDigestSlot('16'), null);
  assert.equal(normalizeDigestSlot('19'), null);
  assert.equal(normalizeDigestSlot('invalid'), null);

  // 09:00 WIB = 02:00 UTC
  assert.equal(resolveCurrentWibDigestSlot(new Date('2026-12-08T02:00:00Z')), '09');
  // 13:00 WIB = 06:00 UTC
  assert.equal(resolveCurrentWibDigestSlot(new Date('2026-12-08T06:00:00Z')), '13');
  // 17:00 WIB = 10:00 UTC
  assert.equal(resolveCurrentWibDigestSlot(new Date('2026-12-08T10:00:00Z')), '17');
  // 21:00 WIB = 14:00 UTC
  assert.equal(resolveCurrentWibDigestSlot(new Date('2026-12-08T14:00:00Z')), '21');
  // 03:00 WIB = 20:00 UTC (outside schedule window)
  assert.equal(resolveCurrentWibDigestSlot(new Date('2026-12-07T20:00:00Z')), null);
});

test('2. All 4 slots (09, 13, 17, 21) send via sendPhoto (1200x630 collage for 09 & 17, real poster for 13 & 21), use Mini App links only, and never leak web URLs', async () => {
  const fixedNow = new Date('2026-12-08T06:00:00Z'); // 2026-12-08 13:00 WIB
  const dramas = buildSampleDramas(fixedNow);
  const posterBuffers = await createSamplePosterImageBuffers();

  // Seed yesterday's Hot Today log as d1 ('dramaboxv2:d1') so today's Hot Today prefers d2!
  const initialLogs: MockDigestLogRow[] = [
    {
      id: 'yesterday_13',
      digest_date: '2026-12-07',
      slot: '13',
      slot_name: 'Hot Today',
      channel_id: '@LayarDramaChannel',
      status: 'sent',
      drama_keys: ['dramaboxv2:d1'],
      primary_drama_key: 'dramaboxv2:d1',
      primary_drama_title: dramas[0].title,
      message_id: 900,
      message_text: 'yesterday',
      error_message: '',
      created_at: new Date('2026-12-07T06:00:00Z'),
      updated_at: new Date('2026-12-07T06:00:00Z'),
    },
  ];

  const { pool, logs } = createMockDigestPool({ dramas, logs: initialLogs });
  _setDbPoolForTest(pool);

  interface SentTelegramCall {
    url: string;
    isMultipart: boolean;
    chatId: string;
    caption: string;
    parseMode: string;
    photoUrl?: string;
    uploadedPhotoBuffer?: Buffer;
    replyMarkup?: { inline_keyboard: Array<Array<InlineKeyboardBtn>> };
  }
  const sentRequests: SentTelegramCall[] = [];

  let nextMsgId = 1001;
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();

    if (posterBuffers[url]) {
      return new Response(new Uint8Array(posterBuffers[url]), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    }

    if (init?.body instanceof FormData) {
      const form = init.body;
      const photoFile = form.get('photo');
      const uploadedPhotoBuffer =
        photoFile instanceof Blob
          ? Buffer.from(await photoFile.arrayBuffer())
          : undefined;
      const rawMarkup = form.get('reply_markup');
      sentRequests.push({
        url,
        isMultipart: true,
        chatId: String(form.get('chat_id') || ''),
        caption: String(form.get('caption') || ''),
        parseMode: String(form.get('parse_mode') || ''),
        uploadedPhotoBuffer,
        replyMarkup: rawMarkup ? JSON.parse(String(rawMarkup)) : undefined,
      });
    } else {
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      sentRequests.push({
        url,
        isMultipart: false,
        chatId: parsedBody.chat_id,
        caption: parsedBody.caption || parsedBody.text || '',
        parseMode: parsedBody.parse_mode,
        photoUrl: parsedBody.photo,
        replyMarkup: parsedBody.reply_markup,
      });
    }

    const msgId = nextMsgId++;
    return new Response(JSON.stringify({ ok: true, result: { message_id: msgId } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  // SLOT 09: New Today -> 1200x630 collage of 5 new dramas via multipart sendPhoto
  const res09 = await runTelegramDailyDigest({
    slot: '09',
    now: fixedNow,
    fetchImpl: mockFetch,
  });
  assert.equal(res09.ok, true);
  assert.equal(res09.sent, true);
  assert.equal(res09.sendMethod, 'sendPhoto');
  assert.equal(res09.photoMode, 'collage_1200x630');
  assert.equal(res09.collage?.generated, true);
  assert.equal(res09.collage?.postersCount, 5);
  assert.equal(res09.itemsCount, 5);
  assert.ok((res09.text || '').length <= 900);
  assert.match(res09.text || '', /^🆕 <b>New today · /);
  assert.match(res09.text || '', /CEO &amp; Istri Rahasia &lt;Season 1&gt;/);
  assert.deepEqual(res09.replyMarkup?.inline_keyboard[0][0], {
    text: '▶️ Watch EP.1',
    url: 'https://t.me/layardramaapp_bot/app?startapp=dramaboxv2_ceo-istri-rahasia-season-1',
  });
  assert.deepEqual(res09.replyMarkup?.inline_keyboard[1][0], {
    text: '🎬 Lihat Semua Drama',
    url: 'https://t.me/layardramaapp_bot/app',
  });

  assert.equal(sentRequests[0].isMultipart, true);
  assert.ok(sentRequests[0].uploadedPhotoBuffer);
  const meta09 = await sharp(sentRequests[0].uploadedPhotoBuffer!).metadata();
  assert.equal(meta09.width, 1200);
  assert.equal(meta09.height, 630);
  assert.equal(meta09.format, 'jpeg');

  // Duplicate SLOT 09 on same day MUST be skipped
  const res09Dup = await runTelegramDailyDigest({
    slot: '09',
    now: fixedNow,
    fetchImpl: mockFetch,
  });
  assert.equal(res09Dup.ok, true);
  assert.equal(res09Dup.sent, false);
  assert.equal(res09Dup.skipped, true);
  assert.equal(res09Dup.reason, 'already_sent_today');
  assert.equal(sentRequests.length, 1);

  // SLOT 13: Hot Today -> skips d1 (yesterday's Hot Today) and picks d2 with real poster!
  const res13 = await runTelegramDailyDigest({
    slot: '13',
    now: fixedNow,
    fetchImpl: mockFetch,
  });
  assert.equal(res13.ok, true);
  assert.equal(res13.sent, true);
  assert.equal(res13.sendMethod, 'sendPhoto');
  assert.equal(res13.photoMode, 'single_poster');
  assert.equal(res13.primaryDrama?.dramaId, 'd2');
  assert.equal(res13.photo_url, 'https://cdn.example.com/posters/balas-dendam-putri.jpg');
  assert.ok((res13.text || '').length <= 900);
  assert.match(
    res13.text || '',
    /^🔥 Hot today: <a href="https:\/\/t\.me\/layardramaapp_bot\/app\?startapp=melolov2_balas-dendam-putri-mahkota"><b>Balas Dendam Putri Mahkota<\/b><\/a>/
  );
  assert.match(res13.text || '', /🎬 Revenge, Historical · 54 episodes · ⭐ 4\.8/);
  assert.match(res13.text || '', /👁 410 ditonton hari ini/);
  assert.deepEqual(res13.replyMarkup?.inline_keyboard[0][0], {
    text: '▶️ Watch EP.1',
    url: 'https://t.me/layardramaapp_bot/app?startapp=melolov2_balas-dendam-putri-mahkota',
  });
  assert.deepEqual(res13.replyMarkup?.inline_keyboard[1][0], {
    text: '🎬 Lihat Semua Drama',
    url: 'https://t.me/layardramaapp_bot/app',
  });

  // SLOT 17: Daily Digest -> 1200x630 collage + New today + Most watched this week
  const res17 = await runTelegramDailyDigest({
    slot: '17',
    now: fixedNow,
    fetchImpl: mockFetch,
  });
  assert.equal(res17.ok, true);
  assert.equal(res17.sent, true);
  assert.equal(res17.sendMethod, 'sendPhoto');
  assert.equal(res17.photoMode, 'collage_1200x630');
  assert.equal(res17.collage?.generated, true);
  assert.equal(res17.collage?.postersCount, 5);
  assert.equal(res17.itemsCount, 10);
  assert.ok((res17.text || '').length <= 900);
  assert.match(res17.text || '', /^📅 <b>Daily digest · /);
  assert.match(res17.text || '', /🆕 <b>New today<\/b>/);
  assert.match(res17.text || '', /🔥 <b>Most watched this week<\/b>/);
  assert.match(res17.text || '', /👁 3\.100/);
  assert.deepEqual(res17.replyMarkup?.inline_keyboard[0][0], {
    text: '▶️ Watch EP.1',
    url: 'https://t.me/layardramaapp_bot/app?startapp=dramaboxv2_ceo-istri-rahasia-season-1',
  });
  assert.deepEqual(res17.replyMarkup?.inline_keyboard[1][0], {
    text: '🎬 Lihat Semua Drama',
    url: 'https://t.me/layardramaapp_bot/app',
  });

  assert.equal(sentRequests[2].isMultipart, true);
  const meta17 = await sharp(sentRequests[2].uploadedPhotoBuffer!).metadata();
  assert.equal(meta17.width, 1200);
  assert.equal(meta17.height, 630);
  assert.equal(meta17.format, 'jpeg');

  // SLOT 21: Rekomendasi Malam -> Top 10 this week, MUST NOT be d2 (already sent as Hot Today today)
  const res21 = await runTelegramDailyDigest({
    slot: '21',
    now: fixedNow,
    fetchImpl: mockFetch,
  });
  assert.equal(res21.ok, true);
  assert.equal(res21.sent, true);
  assert.equal(res21.sendMethod, 'sendPhoto');
  assert.equal(res21.photoMode, 'single_poster');
  assert.notEqual(res21.primaryDrama?.dramaId, 'd2');
  assert.equal(res21.primaryDrama?.dramaId, 'd1');
  assert.equal(res21.photo_url, 'https://cdn.example.com/posters/ceo-nikah-kilat.jpg');
  assert.ok((res21.text || '').length <= 900);
  assert.match(
    res21.text || '',
    /^🌙 Nonton malam ini: <a href="https:\/\/t\.me\/layardramaapp_bot\/app\?startapp=dramaboxv2_ceo-istri-rahasia-season-1"><b>CEO &amp; Istri Rahasia &lt;Season 1&gt;<\/b><\/a>/
  );
  assert.match(res21.text || '', /🎬 CEO, Romance · 68 episodes · ⭐ 4\.9/);
  assert.match(res21.text || '', /👁 3\.100 ditonton minggu ini/);
  assert.match(
    res21.text || '',
    /🎁 Spin GRAM gratis di Mini App LayarDrama, menangkan sampai 100 GRAM!/
  );
  assert.match(res21.text || '', /#LayarDrama #DramaPendek #DramaAsia/);
  assert.deepEqual(res21.replyMarkup?.inline_keyboard[0][0], {
    text: '▶️ Watch EP.1',
    url: 'https://t.me/layardramaapp_bot/app?startapp=dramaboxv2_ceo-istri-rahasia-season-1',
  });
  assert.deepEqual(res21.replyMarkup?.inline_keyboard[1][0], {
    text: '🎬 Lihat Semua Drama',
    url: 'https://t.me/layardramaapp_bot/app',
  });
  assert.deepEqual(res21.replyMarkup?.inline_keyboard[1][1], {
    text: '🎁 Spin GRAM Gratis',
    url: 'https://t.me/layardramaapp_bot/app?startapp=spin',
  });

  // Verify ALL caption links and inline buttons stay on t.me/layardramaapp_bot/app with url type and NO web_app
  for (const resItem of [res09, res13, res17, res21]) {
    assert.equal((resItem.text || '').includes('layar-drama.xyz'), false);
    const captionUrls = extractTextUrls(resItem.text);
    assert.ok(captionUrls.length >= 1);
    for (const u of captionUrls) {
      assert.ok(
        u.startsWith('https://t.me/layardramaapp_bot/app'),
        `Expected Mini App caption URL, got: ${u}`
      );
      assert.equal(u.includes('layar-drama.xyz'), false);
    }

    const buttons = extractButtonsFromMarkup(resItem.replyMarkup);
    assert.ok(buttons.length >= 2);
    for (const btn of buttons) {
      assert.equal('web_app' in btn, false, `Unexpected web_app button on ${btn.text}`);
      assert.equal(btn.web_app, undefined, `Unexpected web_app button on ${btn.text}`);
      assert.ok(
        btn.url?.startsWith('https://t.me/layardramaapp_bot/app'),
        `Expected url button on https://t.me/layardramaapp_bot/app, got: ${JSON.stringify(btn)}`
      );
    }
  }

  assert.equal(sentRequests.length, 4);
  for (const reqItem of sentRequests) {
    assert.match(reqItem.url, /\/sendPhoto$/);
    assert.equal(reqItem.chatId, '@LayarDramaChannel');
    assert.equal(reqItem.parseMode, 'HTML');
    assert.ok(reqItem.caption.length <= 900);
    if (!reqItem.isMultipart) {
      assert.ok(reqItem.photoUrl && reqItem.photoUrl.startsWith('https://'));
    }
  }

  // Ensure token never leaked into DB logs
  for (const logRow of logs) {
    assert.equal(logRow.message_text.includes('TEST_SECRET_TOKEN_NEVER_LOG'), false);
    assert.equal(logRow.error_message.includes('TEST_SECRET_TOKEN_NEVER_LOG'), false);
  }
});

test('3. Collage failure falls back to first drama poster (never generic banner), and empty/slow DB skips cleanly', async () => {
  const fixedNow = new Date('2026-12-08T02:00:00Z');
  let fetchCalled = false;
  const guardFetch = (async () => {
    fetchCalled = true;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;

  // Empty catalog
  const emptySetup = createMockDigestPool({ dramas: [] });
  _setDbPoolForTest(emptySetup.pool);
  const emptyRes = await runTelegramDailyDigest({
    slot: '09',
    now: fixedNow,
    fetchImpl: guardFetch,
  });
  assert.equal(emptyRes.sent, false);
  assert.equal(emptyRes.skipped, true);
  assert.equal(fetchCalled, false);
  assert.equal(emptySetup.logs.some((l) => l.status === 'skipped'), true);

  // Slow/failing DB
  const slowSetup = createMockDigestPool({ dramas: [], simulateSlow: true });
  _setDbPoolForTest(slowSetup.pool);
  const slowRes = await runTelegramDailyDigest({
    slot: '13',
    now: fixedNow,
    fetchImpl: guardFetch,
  });
  assert.equal(slowRes.sent, false);
  assert.equal(slowRes.skipped, true);
  assert.equal(fetchCalled, false);

  // Collage download failure on slot 09 -> falls back to FIRST drama's real poster URL via sendPhoto (not generic banner)
  const validSetup = createMockDigestPool({ dramas: buildSampleDramas(fixedNow) });
  _setDbPoolForTest(validSetup.pool);

  let sentPhotoPayload: { photo?: string } | null = null;
  const collageFailFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.startsWith('https://cdn.example.com/')) {
      return new Response('not found', { status: 404 });
    }
    sentPhotoPayload = JSON.parse(String(init?.body || '{}')) as { photo?: string };
    return new Response(JSON.stringify({ ok: true, result: { message_id: 3001 } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const fallbackRes = await runTelegramDailyDigest({
    slot: '09',
    now: fixedNow,
    fetchImpl: collageFailFetch,
  });
  assert.equal(fallbackRes.ok, true);
  assert.equal(fallbackRes.sent, true);
  assert.equal(fallbackRes.sendMethod, 'sendPhoto');
  assert.equal(fallbackRes.photoMode, 'primary_poster');
  assert.equal(fallbackRes.collage?.generated, false);
  assert.equal(fallbackRes.collage?.fallbackUsed, true);
  assert.equal(
    sentPhotoPayload?.photo,
    'https://cdn.example.com/posters/ceo-nikah-kilat.jpg'
  );
  assert.equal(
    (sentPhotoPayload?.photo || '').includes('og-image.jpg'),
    false
  );

  // Telegram API failure must sanitize bot token if error string mentions it
  const validSetup2 = createMockDigestPool({ dramas: buildSampleDramas(fixedNow) });
  _setDbPoolForTest(validSetup2.pool);
  const failingFetch = (async () => {
    throw new Error(
      'request to https://api.telegram.org/bot123456789:TEST_SECRET_TOKEN_NEVER_LOG/sendMessage failed'
    );
  }) as typeof fetch;
  const failRes = await runTelegramDailyDigest({
    slot: '09',
    now: fixedNow,
    fetchImpl: failingFetch,
  });
  assert.equal(failRes.ok, false);
  assert.equal(failRes.sent, false);
  assert.equal(
    (failRes.reason || '').includes('TEST_SECRET_TOKEN_NEVER_LOG'),
    false
  );
  assert.match(failRes.reason || '', /bot\[REDACTED\]/);
  assert.equal(
    validSetup2.logs.some((l) => l.status === 'sent' && l.slot === '09'),
    false
  );
});

test('4. HTTP /api/cron/telegram-digest enforces auth and dryRun for 09, 13, 17, 21 returns sendPhoto and Mini App URLs', async () => {
  const { pool } = createMockDigestPool({ dramas: buildSampleDramas(new Date()) });
  _setDbPoolForTest(pool);

  const { app } = await createServerApp({ enableVite: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const unauthRes = await fetch(
      `${baseUrl}/api/cron/telegram-digest?slot=09&dryRun=1`
    );
    assert.equal(unauthRes.status, 401);

    const expectedCounts: Record<'09' | '13' | '17' | '21', number> = {
      '09': 5,
      '13': 1,
      '17': 10,
      '21': 1,
    };

    for (const slot of ['09', '13', '17', '21'] as const) {
      const previewRes = await fetch(
        `${baseUrl}/api/cron/telegram-digest?slot=${slot}&dryRun=1`,
        {
          headers: {
            'x-cron-secret': 'test-cron-secret-tg-digest',
          },
        }
      );
      assert.equal(previewRes.status, 200);
      const body = (await previewRes.json()) as {
        ok: boolean;
        dryRun: boolean;
        slot: string;
        channel: string;
        sendMethod: string;
        itemsCount: number;
        text?: string;
        replyMarkup?: {
          inline_keyboard: Array<Array<InlineKeyboardBtn>>;
        };
      };
      assert.equal(body.ok, true);
      assert.equal(body.dryRun, true);
      assert.equal(body.slot, slot);
      assert.equal(body.channel, '@LayarDramaChannel');
      assert.equal(body.sendMethod, 'sendPhoto');
      assert.equal(body.itemsCount, expectedCounts[slot]);
      assert.equal((body.text || '').includes('layar-drama.xyz'), false);
      const captionUrls = extractTextUrls(body.text);
      assert.ok(captionUrls.length >= 1);
      for (const u of captionUrls) {
        assert.ok(u.startsWith('https://t.me/layardramaapp_bot/app'));
      }
      const buttons = extractButtonsFromMarkup(body.replyMarkup);
      assert.ok(buttons.length >= 2);
      for (const btn of buttons) {
        assert.equal('web_app' in btn, false);
        assert.equal(btn.web_app, undefined);
        assert.ok(
          btn.url?.startsWith('https://t.me/layardramaapp_bot/app'),
          `Expected url button on https://t.me/layardramaapp_bot/app, got: ${JSON.stringify(btn)}`
        );
      }
    }

    // Strict /api/og?strict=1 must return 404 (not generic og-image.jpg) when asset/url cannot be resolved
    const strictOgRes = await fetch(
      `${baseUrl}/api/og?url=${encodeURIComponent('http://127.0.0.1:9/missing.jpg')}&strict=1`
    );
    assert.equal(strictOgRes.status, 404);

    const logsRes = await fetch(`${baseUrl}/api/cron/telegram-digest/logs`, {
      headers: {
        Authorization: 'Bearer test-admin-secret-tg-digest',
      },
    });
    assert.equal(logsRes.status, 200);
    const logsBody = (await logsRes.json()) as { ok: boolean; logs: unknown[] };
    assert.equal(logsBody.ok, true);
    assert.equal(Array.isArray(logsBody.logs), true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('5. isDirectEntryModule only matches post-telegram-digest.ts and CLI dry-run works for slot 17 and 21', () => {
  const tsPath = path.resolve(process.cwd(), 'scripts', 'post-telegram-digest.ts');
  const jsPath = path.resolve(process.cwd(), 'scripts', 'post-telegram-digest.js');
  const moduleUrl = `file://${tsPath}`;

  assert.equal(isDirectEntryModule(tsPath, moduleUrl), true);
  assert.equal(isDirectEntryModule(jsPath, moduleUrl), false);
  assert.equal(isDirectEntryModule(undefined, moduleUrl), false);

  const nodeOut = execFileSync(
    process.execPath,
    [jsPath, '--slot=17', '--dry-run'],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        KD_SKIP_DOTENV: '1',
        KD_DISABLE_DISK_CACHE: '1',
        TELEGRAM_BOT_TOKEN: '',
      },
      encoding: 'utf8',
    }
  );
  const parsedNode = JSON.parse(nodeOut.trim()) as {
    slot: string;
    dryRun: boolean;
    reason?: string;
    skipped: boolean;
  };
  assert.equal(parsedNode.slot, '17');
  assert.equal(parsedNode.dryRun, true);
  assert.notEqual(parsedNode.reason, 'slot_in_flight');

  const nodeLiveOut = execFileSync(process.execPath, [jsPath, '--slot=17'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      KD_SKIP_DOTENV: '1',
      KD_DISABLE_DISK_CACHE: '1',
      TELEGRAM_BOT_TOKEN: '',
    },
    encoding: 'utf8',
  });
  const parsedNodeLive = JSON.parse(nodeLiveOut.trim()) as {
    slot: string;
    dryRun: boolean;
    reason?: string;
  };
  assert.equal(parsedNodeLive.slot, '17');
  assert.equal(parsedNodeLive.dryRun, false);
  assert.notEqual(parsedNodeLive.reason, 'slot_in_flight');

  const tsxBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'tsx');
  const tsxOut = execFileSync(tsxBin, [tsPath, '--slot=21', '--dry-run'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      KD_SKIP_DOTENV: '1',
      KD_DISABLE_DISK_CACHE: '1',
      TELEGRAM_BOT_TOKEN: '',
    },
    encoding: 'utf8',
  });
  const parsedTsx = JSON.parse(tsxOut.trim()) as {
    slot: string;
    dryRun: boolean;
    reason?: string;
  };
  assert.equal(parsedTsx.slot, '21');
  assert.equal(parsedTsx.dryRun, true);
  assert.notEqual(parsedTsx.reason, 'slot_in_flight');
});

test('6. Lock inFlightDigestKeys is always released in finally and anti-duplicate per date+slot works', async () => {
  const fixedNow = new Date('2026-12-08T10:00:00Z');
  const { pool, logs } = createMockDigestPool({ dramas: buildSampleDramas(fixedNow) });
  _setDbPoolForTest(pool);

  const okFetch = (async () =>
    new Response(JSON.stringify({ ok: true, result: { message_id: 777 } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  // dryRun must not acquire lock or record any log
  const dryRes = await runTelegramDailyDigest({
    slot: '17',
    dryRun: true,
    now: fixedNow,
    fetchImpl: okFetch,
  });
  assert.equal(dryRes.ok, true);
  assert.equal(dryRes.dryRun, true);
  assert.equal(dryRes.sent, false);
  assert.equal(_getInFlightDigestCountForTest(), 0);
  assert.equal(logs.length, 0);

  // First live run sends and releases lock
  const firstRun = await runTelegramDailyDigest({
    slot: '17',
    now: fixedNow,
    fetchImpl: okFetch,
  });
  assert.equal(firstRun.ok, true);
  assert.equal(firstRun.sent, true);
  assert.equal(firstRun.messageId, 777);
  assert.equal(_getInFlightDigestCountForTest(), 0);

  // Second live run on same day returns already_sent_today
  const secondRun = await runTelegramDailyDigest({
    slot: '17',
    now: fixedNow,
    fetchImpl: okFetch,
  });
  assert.equal(secondRun.ok, true);
  assert.equal(secondRun.sent, false);
  assert.equal(secondRun.skipped, true);
  assert.equal(secondRun.reason, 'already_sent_today');
  assert.equal(_getInFlightDigestCountForTest(), 0);

  // Unexpected DB error inside try must also release lock in finally
  const throwingPool = {
    query: async () => {
      throw new Error('simulated crash');
    },
  } as unknown as Pool;
  _setDbPoolForTest(throwingPool);
  await runTelegramDailyDigest({
    slot: '13',
    now: fixedNow,
    fetchImpl: okFetch,
  }).catch(() => {});
  assert.equal(_getInFlightDigestCountForTest(), 0);
});

test('7. Mini App deep link formatting and startapp/start_param parsing (<provider>_<slug-drama>, spin)', () => {
  assert.equal(resolveDigestMiniAppHomeUrl(), 'https://t.me/layardramaapp_bot/app');
  assert.equal(
    resolveDigestSpinMiniAppUrl(),
    'https://t.me/layardramaapp_bot/app?startapp=spin'
  );

  const deepUrl = buildDramaMiniAppUrl({
    dramaId: 'd1',
    provider: 'DramaBoxV2',
    slug: 'ceo-nikah-kilat',
    title: 'CEO Nikah Kilat',
  });
  assert.equal(
    deepUrl,
    'https://t.me/layardramaapp_bot/app?startapp=dramaboxv2_ceo-nikah-kilat'
  );

  const clientParsed = parseClientStartParam('dramaboxv2_ceo-nikah-kilat');
  assert.equal(clientParsed.providerSlug, 'dramaboxv2');
  assert.equal(clientParsed.dramaSlug, 'ceo-nikah-kilat');
  assert.equal(clientParsed.episodeNumber, 1);

  const prevWindow = (globalThis as { window?: unknown }).window;
  try {
    (globalThis as { window?: unknown }).window = {
      location: { search: '?tgWebAppStartParam=dramaboxv2_ceo-nikah-kilat', hash: '' },
      Telegram: { WebApp: { initDataUnsafe: {} } },
    };
    assert.equal(readRawTelegramStartParam(), 'dramaboxv2_ceo-nikah-kilat');
    assert.deepEqual(readTelegramDramaLaunchTarget(), {
      providerSlug: 'dramaboxv2',
      dramaSlug: 'ceo-nikah-kilat',
      episodeNumber: 1,
      referralCode: undefined,
    });

    (globalThis as { window?: unknown }).window = {
      location: { search: '', hash: '' },
      Telegram: {
        WebApp: {
          initData: 'query_id=1&start_param=melolov2_balas-dendam-putri',
          initDataUnsafe: { start_param: 'melolov2_balas-dendam-putri' },
        },
      },
    };
    assert.equal(readRawTelegramStartParam(), 'melolov2_balas-dendam-putri');
    assert.deepEqual(readTelegramDramaLaunchTarget(), {
      providerSlug: 'melolov2',
      dramaSlug: 'balas-dendam-putri',
      episodeNumber: 1,
      referralCode: undefined,
    });
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }

  const serverParsed = parseServerStartParam('melolov2_balas-dendam-putri');
  assert.equal(serverParsed.providerSlug, 'melolov2');
  assert.equal(serverParsed.dramaSlug, 'balas-dendam-putri');
  assert.equal(serverParsed.episodeNumber, 1);

  const clientEpParsed = parseClientStartParam(
    'dramaboxv2_ceo-nikah-kilat_ep_4_ref_LDA1B2C3D4'
  );
  assert.equal(clientEpParsed.providerSlug, 'dramaboxv2');
  assert.equal(clientEpParsed.dramaSlug, 'ceo-nikah-kilat');
  assert.equal(clientEpParsed.episodeNumber, 4);
  assert.equal(clientEpParsed.referralCode, 'LDA1B2C3D4');

  const serverEpParsed = parseServerStartParam('melolov2_balas-dendam-putri_ep_7');
  assert.equal(serverEpParsed.providerSlug, 'melolov2');
  assert.equal(serverEpParsed.dramaSlug, 'balas-dendam-putri');
  assert.equal(serverEpParsed.episodeNumber, 7);

  assert.equal(parseClientStartParam('spin').isSpin, true);
  assert.equal(parseClientStartParam('spin').targetTab, 'tg');
  assert.equal(parseServerStartParam('spin').isSpin, true);
  assert.equal(parseServerStartParam('spin').targetTab, 'tg');
  assert.equal(parseClientStartParam('spin_ref_LDA1B2C3D4').isSpin, true);
  assert.equal(parseClientStartParam('spin_ref_LDA1B2C3D4').referralCode, 'LDA1B2C3D4');

  assert.equal(parseClientStartParam('trending').targetTab, 'ranking');
  assert.equal(parseServerStartParam('trending').targetTab, 'ranking');
  assert.equal(parseClientStartParam('trending_ref_LDA1B2C3D4').targetTab, 'ranking');
  assert.equal(parseClientStartParam('trending_ref_LDA1B2C3D4').referralCode, 'LDA1B2C3D4');

  assert.equal(parseClientStartParam('new').targetTab, 'terbaru');
  assert.equal(parseServerStartParam('new').targetTab, 'terbaru');
  assert.equal(parseClientStartParam('latest').targetTab, 'terbaru');
  assert.equal(parseClientStartParam('new_ref_LDA1B2C3D4').targetTab, 'terbaru');
  assert.equal(parseClientStartParam('new_ref_LDA1B2C3D4').referralCode, 'LDA1B2C3D4');
  assert.equal(parseClientStartParam('').targetTab, undefined);

  // Existing patterns still work
  assert.equal(parseClientStartParam('ref_LDC27CA3F6').referralCode, 'LDC27CA3F6');
  assert.equal(parseServerStartParam('drama_42_ep_3_ref_LDA1B2C3D4').dramaId, '42');
  assert.equal(parseServerStartParam('drama_42_ep_3_ref_LDA1B2C3D4').referralCode, 'LDA1B2C3D4');

  const prevChannel = process.env.TELEGRAM_CHANNEL_USERNAME;
  const prevDigest = process.env.TELEGRAM_DIGEST_CHANNEL;
  try {
    delete process.env.TELEGRAM_DIGEST_CHANNEL;
    delete process.env.TELEGRAM_CHANNEL_USERNAME;
    assert.equal(getTelegramDigestChannel(), '@LayarDramaChannel');

    process.env.TELEGRAM_CHANNEL_USERNAME = 'layardramaapp';
    assert.equal(getTelegramDigestChannel(), '@layardramaapp');
  } finally {
    if (prevChannel === undefined) delete process.env.TELEGRAM_CHANNEL_USERNAME;
    else process.env.TELEGRAM_CHANNEL_USERNAME = prevChannel;
    if (prevDigest === undefined) delete process.env.TELEGRAM_DIGEST_CHANNEL;
    else process.env.TELEGRAM_DIGEST_CHANNEL = prevDigest;
  }
});

test('8. Poster URL resolution rejects generic banners, converts http/relative paths with strict=1, and truncates synopsis <=900 chars', async () => {
  assert.equal(
    resolveDigestPhotoUrl({ cover: '/assets/poster.jpg', provider: 'DramaBoxV2' }),
    'https://layar-drama.xyz/assets/poster.jpg'
  );
  assert.equal(
    resolveDigestPhotoUrl({ cover: 'http://cdn.example.com/p.jpg', provider: 'DramaBoxV2' }),
    'https://layar-drama.xyz/api/og?url=http%3A%2F%2Fcdn.example.com%2Fp.jpg&strict=1'
  );
  // Generic brand banners must ALWAYS be rejected
  assert.equal(
    resolveDigestPhotoUrl({ cover: '/og-image.jpg', provider: 'DramaBoxV2' }),
    null
  );
  assert.equal(
    resolveDigestPhotoUrl({
      cover: 'https://layar-drama.xyz/og-image.jpg',
      provider: 'DramaBoxV2',
    }),
    null
  );
  assert.equal(
    resolveDigestPhotoUrl({
      cover: 'https://layar-drama.xyz/api/og',
      provider: 'DramaBoxV2',
    }),
    null
  );
  assert.equal(
    resolveDigestPhotoUrl({ cover: 'http://localhost:3000/p.jpg', provider: 'DramaBoxV2' }),
    null
  );
  assert.equal(
    resolveDigestPhotoUrl({ cover: 'http://127.0.0.1:8080/p.jpg', provider: 'DramaBoxV2' }),
    null
  );
  assert.equal(
    resolveDigestPhotoUrl({ cover: '', provider: 'DramaBoxV2' }),
    null
  );

  // Word-boundary truncation
  const trimmed = truncateAtWordBoundary('Alpha Beta Gamma Delta Epsilon Zeta Eta', 22);
  assert.ok(trimmed.endsWith('...'));
  assert.ok(trimmed.length <= 22);
  assert.equal(trimmed, 'Alpha Beta Gamma...');

  const fixedNow = new Date('2026-12-08T14:00:00Z');
  const dramas = buildSampleDramas(fixedNow);
  dramas[0].description =
    'Kalimat pertama yang cukup panjang tentang rahasia keluarga konglomerat dan pengkhianatan masa lalu yang mengejutkan semua orang di pesta pernikahan megah. ' +
    'Kalimat kedua mengisahkan pertarungan sengit demi merebut kembali kehormatan dan kekuasaan perusahaan dengan banyak kejutan tidak terduga di setiap episodenya sampai akhir cerita.';
  const { pool } = createMockDigestPool({ dramas });
  _setDbPoolForTest(pool);

  const dryRes = await runTelegramDailyDigest({
    slot: '21',
    dryRun: true,
    now: fixedNow,
  });
  assert.equal(dryRes.ok, true);
  assert.equal(dryRes.dryRun, true);
  assert.equal(dryRes.photo_url, 'https://cdn.example.com/posters/ceo-nikah-kilat.jpg');
  assert.ok((dryRes.text || '').length <= 900);
  assert.ok((dryRes.text || '').length < 1024);
  assert.match(dryRes.text || '', /\.\.\.\n/);
});

test('9. Poster fallback & buildDigestCollageBuffer uncropped 1200x630 verification', async () => {
  const fixedNow = new Date('2026-12-08T14:00:00Z');
  const posterBuffers = await createSamplePosterImageBuffers();
  const dramas = buildSampleDramas(fixedNow);

  // Verify buildDigestCollageBuffer renders 1200x630 JPEG cleanly with 5 posters of varying aspect ratios
  const collageRes = await buildDigestCollageBuffer(dramas, {
    fetchImpl: (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      const buf = posterBuffers[url];
      if (!buf) return new Response('not found', { status: 404 });
      return new Response(new Uint8Array(buf), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    }) as typeof fetch,
  });
  assert.equal(collageRes.ok, true);
  assert.equal(collageRes.postersCount, 5);
  assert.ok(collageRes.buffer);
  const meta = await sharp(collageRes.buffer!).metadata();
  assert.equal(meta.width, 1200);
  assert.equal(meta.height, 630);
  assert.equal(meta.format, 'jpeg');

  // Case A: Primary drama has empty cover -> sends cleanly via sendMessage
  const noPosterDramas = buildSampleDramas(fixedNow);
  noPosterDramas[0].cover = '';
  const setupA = createMockDigestPool({ dramas: noPosterDramas });
  _setDbPoolForTest(setupA.pool);

  const callsA: string[] = [];
  const fetchA = (async (input: string | URL | Request) => {
    callsA.push(typeof input === 'string' ? input : input.toString());
    return new Response(JSON.stringify({ ok: true, result: { message_id: 2001 } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const resA = await runTelegramDailyDigest({
    slot: '21',
    now: fixedNow,
    fetchImpl: fetchA,
  });
  assert.equal(resA.ok, true);
  assert.equal(resA.sent, true);
  assert.equal(resA.skipped, false);
  assert.equal(resA.sendMethod, 'sendMessage_fallback');
  assert.equal(resA.messageId, 2001);
  assert.equal(callsA.length, 1);
  assert.match(callsA[0], /\/sendMessage$/);
  assert.equal(setupA.logs.some((l) => l.status === 'sent' && l.slot === '21'), true);

  // Case B: sendPhoto returns 400 failed to get HTTP URL content -> automatically falls back to sendMessage
  const withPosterDramas = buildSampleDramas(fixedNow);
  const setupB = createMockDigestPool({ dramas: withPosterDramas });
  _setDbPoolForTest(setupB.pool);

  const callsB: string[] = [];
  const fetchB = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input.toString();
    callsB.push(url);
    if (url.endsWith('/sendPhoto')) {
      return new Response(
        JSON.stringify({
          ok: false,
          error_code: 400,
          description: 'Bad Request: failed to get HTTP URL content',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ ok: true, result: { message_id: 2002 } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const resB = await runTelegramDailyDigest({
    slot: '21',
    now: fixedNow,
    fetchImpl: fetchB,
  });
  assert.equal(resB.ok, true);
  assert.equal(resB.sent, true);
  assert.equal(resB.skipped, false);
  assert.equal(resB.sendMethod, 'sendMessage_fallback');
  assert.match(resB.fallbackReason || '', /failed to get HTTP URL content/);
  assert.equal(resB.messageId, 2002);
  assert.equal(callsB.length, 2);
  assert.match(callsB[0], /\/sendPhoto$/);
  assert.match(callsB[1], /\/sendMessage$/);
  assert.equal(setupB.logs.some((l) => l.status === 'sent' && l.slot === '21'), true);
});
