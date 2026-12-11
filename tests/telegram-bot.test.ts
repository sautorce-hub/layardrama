import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import sharp from 'sharp';
import { __setTelegramFetchOverrideForTests } from '../server/telegramFetch.ts';

const ORIGINAL_ENV: NodeJS.ProcessEnv = { ...process.env };
const ORIGINAL_FETCH = globalThis.fetch;

process.env.NODE_ENV = 'test';
process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.KD_SKIP_DOTENV = '1';
process.env.KD_DISABLE_DISK_CACHE = '1';
process.env.KD_SKIP_EXTERNAL_FETCH = '1';
process.env.ADMIN_PAYOUT_SECRET = 'test-admin-secret-tg-bot';
process.env.CRON_SECRET = 'test-cron-secret-tg-bot';
process.env.STREAM_SIGNING_SECRET = 'test-signing-secret-tg-bot';
process.env.SITE_URL = 'https://layar-drama.xyz';
process.env.TELEGRAM_BOT_TOKEN = '987654321:TEST_BOT_TOKEN_NEVER_LOG';
delete process.env.TELEGRAM_WEBHOOK_SECRET;
delete process.env.TELEGRAM_WEBHOOK_URL;
delete process.env.TELEGRAM_DIGEST_BOT_USERNAME;
delete process.env.TELEGRAM_MINI_APP_SHORT_NAME;
delete process.env.DATABASE_URL;

const { createServerApp } = await import('../server');
const {
  _clearProcessedBotUpdatesForTest,
  _clearStartBannerCacheForTest,
  buildBotStartCaption,
  buildBotStartReplyMarkup,
  buildBotStartReplyPayload,
  buildBotStartWebAppUrl,
  buildBotHelpText,
  buildDramaListMarkup,
  buildDramaListText,
  handleTelegramBotUpdate,
  parseBotCommand,
  parseBotStartCommand,
  resolveTelegramWebhookSecret,
} = await import('../server/telegramBot');

function makeCandidate(overrides: Partial<{
  dramaId: string;
  provider: string;
  slug: string;
  title: string;
  cover: string;
  chapterCount: number;
  genres: string[];
}> = {}) {
  return {
    dramaId: overrides.dramaId ?? '410001',
    provider: overrides.provider ?? 'dramaboxv2',
    slug: overrides.slug ?? 'akulah-yang-tentukan-kemenangan',
    title: overrides.title ?? 'Akulah Yang Tentukan Kemenangan',
    description: 'Drama pendek trending hari ini.',
    cover: overrides.cover ?? 'https://cdn.example.com/posters/drama-1.jpg',
    rating: 4.9,
    chapterCount: overrides.chapterCount ?? 64,
    genres: overrides.genres ?? ['Romantis', 'CEO'],
    popularityScore: 99,
    dailyViews: 1200,
    weeklyViews: 5400,
    totalViews: 15000,
    updatedAtMs: Date.now(),
    createdAtMs: Date.now(),
  };
}

async function createSamplePosterJpeg(r: number, g: number, b: number): Promise<Buffer> {
  return sharp({
    create: {
      width: 300,
      height: 450,
      channels: 3,
      background: { r, g, b },
    },
  })
    .jpeg({ quality: 80 })
    .toBuffer();
}

test.after(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  __setTelegramFetchOverrideForTests(null);
  _clearProcessedBotUpdatesForTest();
  _clearStartBannerCacheForTest();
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

test('1. parseBotStartCommand extracts startapp parameters accurately and ignores non-/start commands', () => {
  assert.deepEqual(parseBotStartCommand('/start'), {
    isStart: true,
    startParam: '',
  });
  assert.deepEqual(
    parseBotStartCommand('/start dramaboxv2_akulah-yang-tentukan-kemenangan'),
    {
      isStart: true,
      startParam: 'dramaboxv2_akulah-yang-tentukan-kemenangan',
    }
  );
  assert.deepEqual(
    parseBotStartCommand('/start netshort_manusia-serigala-terkuat-pengawal-direktur'),
    {
      isStart: true,
      startParam: 'netshort_manusia-serigala-terkuat-pengawal-direktur',
    }
  );
  assert.deepEqual(
    parseBotStartCommand('/start@layardramaapp_bot dramaboxv2_ceo-nikah-kilat'),
    {
      isStart: true,
      startParam: 'dramaboxv2_ceo-nikah-kilat',
    }
  );
  assert.deepEqual(parseBotStartCommand('/start@other_unrelated_bot test'), {
    isStart: false,
    startParam: '',
  });
  assert.deepEqual(parseBotStartCommand('halo admin'), {
    isStart: false,
    startParam: '',
  });
});

test('2. buildBotStartCaption & buildBotStartReplyMarkup produce premium HTML caption and 3-row inline keyboard', () => {
  assert.equal(buildBotStartWebAppUrl(''), 'https://layar-drama.xyz/');
  assert.equal(
    buildBotStartWebAppUrl('dramaboxv2_akulah-yang-tentukan-kemenangan'),
    'https://layar-drama.xyz/?startapp=dramaboxv2_akulah-yang-tentukan-kemenangan'
  );

  const trendingDrama = makeCandidate({
    title: 'Pewaris <Rahasia> & Istri',
    genres: ['Romantis', 'Keluarga'],
    chapterCount: 72,
  });

  const withParam = buildBotStartReplyPayload({
    chatId: 555123,
    firstName: 'Nadiva <script>',
    startParam: 'netshort_manusia-serigala-terkuat-pengawal-direktur',
    trendingDrama,
  });

  assert.equal(withParam.chat_id, 555123);
  assert.equal(withParam.parse_mode, 'HTML');
  assert.equal(withParam.text.includes('<script>'), false);
  assert.equal(withParam.text.includes('&lt;script&gt;'), true);
  assert.equal(withParam.text.includes('✨ <b>LAYARDRAMA</b> ✨'), true);
  assert.equal(
    withParam.text.includes('👋 Welcome, <b>Nadiva &lt;script&gt;</b>!'),
    true
  );
  assert.equal(
    withParam.text.includes(
      '🔥 Trending today: <b>Pewaris &lt;Rahasia&gt; &amp; Istri</b> — Romantis, Keluarga · 72 episodes'
    ),
    true
  );
  assert.equal(withParam.text.includes('Free daily GRAM spin'), true);
  assert.equal(withParam.text.includes('👇 Tap the button below to start watching.'), true);
  assert.equal(withParam.text.length <= 1024, true);

  assert.deepEqual(withParam.reply_markup, {
    inline_keyboard: [
      [
        {
          text: '▶️ Open & Watch',
          web_app: {
            url: 'https://layar-drama.xyz/?startapp=netshort_manusia-serigala-terkuat-pengawal-direktur',
          },
        },
      ],
      [
        {
          text: '🔥 Trending',
          web_app: {
            url: 'https://layar-drama.xyz/?startapp=trending',
          },
        },
        {
          text: '🆕 New Dramas',
          web_app: {
            url: 'https://layar-drama.xyz/?startapp=new',
          },
        },
      ],
      [
        {
          text: '🎁 Spin GRAM',
          web_app: {
            url: 'https://layar-drama.xyz/?startapp=spin',
          },
        },
      ],
    ],
  });

  // Ensure zero `url`-type buttons remain in the private /start reply markup
  for (const row of withParam.reply_markup.inline_keyboard) {
    for (const btn of row) {
      assert.equal('web_app' in btn, true);
      assert.equal('url' in btn, false);
    }
  }

  // Without firstName and without trending drama -> clean output with no broken placeholders
  const minimalCaption = buildBotStartCaption({});
  assert.equal(minimalCaption.includes('👋 Welcome!'), true);
  assert.equal(minimalCaption.includes('Trending today:'), false);
  assert.equal(minimalCaption.includes('{'), false);

  const withoutParamMarkup = buildBotStartReplyMarkup('');
  assert.deepEqual(withoutParamMarkup.inline_keyboard[0], [
    {
      text: '▶️ Open & Watch',
      web_app: { url: 'https://layar-drama.xyz/' },
    },
  ]);
  assert.deepEqual(withoutParamMarkup.inline_keyboard[1], [
    {
      text: '🔥 Trending',
      web_app: { url: 'https://layar-drama.xyz/?startapp=trending' },
    },
    {
      text: '🆕 New Dramas',
      web_app: { url: 'https://layar-drama.xyz/?startapp=new' },
    },
  ]);
  assert.deepEqual(withoutParamMarkup.inline_keyboard[2], [
    {
      text: '🎁 Spin GRAM',
      web_app: { url: 'https://layar-drama.xyz/?startapp=spin' },
    },
  ]);
  assert.equal(withoutParamMarkup.inline_keyboard.length, 3);
});

test('3. handleTelegramBotUpdate sends 1200x630 collage via sendPhoto with HTML caption and 3-row keyboard', async () => {
  _clearProcessedBotUpdatesForTest();
  _clearStartBannerCacheForTest();

  const poster1 = await createSamplePosterJpeg(220, 40, 80);
  const poster2 = await createSamplePosterJpeg(40, 120, 220);

  const telegramCalls: Array<{
    url: string;
    isFormData: boolean;
    caption: string;
    replyMarkup: unknown;
    photoBlobSize: number;
  }> = [];

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url === 'https://cdn.example.com/posters/drama-1.jpg') {
      return new Response(new Uint8Array(poster1), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    }
    if (url === 'https://cdn.example.com/posters/drama-2.jpg') {
      return new Response(new Uint8Array(poster2), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    }
    if (url.startsWith('https://api.telegram.org/')) {
      if (init?.body instanceof FormData) {
        const caption = String(init.body.get('caption') || '');
        const replyMarkupRaw = String(init.body.get('reply_markup') || '{}');
        const photoEntry = init.body.get('photo');
        const photoBlobSize = photoEntry instanceof Blob ? photoEntry.size : 0;
        telegramCalls.push({
          url,
          isFormData: true,
          caption,
          replyMarkup: JSON.parse(replyMarkupRaw),
          photoBlobSize,
        });
      } else {
        const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        telegramCalls.push({
          url,
          isFormData: false,
          caption: String(body.caption || body.text || ''),
          replyMarkup: body.reply_markup,
          photoBlobSize: 0,
        });
      }
      return new Response(JSON.stringify({ ok: true, result: { message_id: 777 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;

  const candidates = [
    makeCandidate({
      dramaId: '101',
      title: 'Cinta Rahasia Sang CEO',
      cover: 'https://cdn.example.com/posters/drama-1.jpg',
      chapterCount: 58,
      genres: ['Romantis', 'CEO'],
    }),
    makeCandidate({
      dramaId: '102',
      title: 'Pendekar Pedang Malam',
      cover: 'https://cdn.example.com/posters/drama-2.jpg',
      chapterCount: 44,
      genres: ['Aksi'],
    }),
  ];

  const res = await handleTelegramBotUpdate(
    {
      update_id: 3001,
      message: {
        message_id: 11,
        chat: { id: 888999, type: 'private' },
        from: { id: 888999, is_bot: false, first_name: 'Rina' },
        text: '/start dramaboxv2_akulah-yang-tentukan-kemenangan',
      },
    },
    { fetchImpl: mockFetch, candidates }
  );

  assert.equal(res.ok, true);
  assert.equal(res.handled, true);
  assert.equal(res.deliveryMethod, 'sendPhoto');
  assert.equal(res.messageId, 777);
  assert.equal(
    res.webAppUrl,
    'https://layar-drama.xyz/?startapp=dramaboxv2_akulah-yang-tentukan-kemenangan'
  );
  assert.equal(telegramCalls.length, 1);
  assert.match(telegramCalls[0].url, /\/sendPhoto$/);
  assert.equal(telegramCalls[0].isFormData, true);
  assert.ok(telegramCalls[0].photoBlobSize > 1000);
  assert.equal(telegramCalls[0].caption.includes('✨ <b>LAYARDRAMA</b> ✨'), true);
  assert.equal(telegramCalls[0].caption.includes('👋 Welcome, <b>Rina</b>!'), true);
  assert.equal(
    telegramCalls[0].caption.includes(
      '🔥 Trending today: <b>Cinta Rahasia Sang CEO</b> — Romantis, CEO · 58 episodes'
    ),
    true
  );
  assert.deepEqual(
    telegramCalls[0].replyMarkup,
    buildBotStartReplyMarkup('dramaboxv2_akulah-yang-tentukan-kemenangan')
  );
});

test('4. handleTelegramBotUpdate falls back to sendMessage when sendPhoto fails, and preserves security checks', async () => {
  _clearProcessedBotUpdatesForTest();
  _clearStartBannerCacheForTest();
  const sentPayloads: Array<{ url: string; body: Record<string, unknown> }> = [];

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.startsWith('https://cdn.example.com/')) {
      return new Response('bad gateway', { status: 502 });
    }
    const body =
      init?.body instanceof FormData
        ? { caption: init.body.get('caption') }
        : (JSON.parse(String(init?.body || '{}')) as Record<string, unknown>);
    sentPayloads.push({ url, body });

    // Force sendPhoto failure to verify automatic fallback to sendMessage
    if (url.endsWith('/sendPhoto')) {
      return new Response(
        JSON.stringify({
          ok: false,
          description: 'Bad Request: failed to get HTTP URL content',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  // Group chat must be ignored (Telegram forbids web_app inline buttons outside private chat)
  const groupRes = await handleTelegramBotUpdate(
    {
      update_id: 1001,
      message: {
        message_id: 1,
        chat: { id: -100999, type: 'supergroup' },
        from: { id: 10, is_bot: false, first_name: 'User' },
        text: '/start dramaboxv2_akulah-yang-tentukan-kemenangan',
      },
    },
    { fetchImpl: mockFetch, candidates: [] }
  );
  assert.equal(groupRes.ok, true);
  assert.equal(groupRes.handled, false);
  assert.equal(groupRes.reason, 'non_private_chat');
  assert.equal(sentPayloads.length, 0);

  // Private chat with trending candidate whose sendPhoto fails -> must fall back to sendMessage with identical caption & 3-row buttons
  const privRes = await handleTelegramBotUpdate(
    {
      update_id: 1002,
      message: {
        message_id: 2,
        chat: { id: 777888, type: 'private' },
        from: { id: 777888, is_bot: false, first_name: 'Sari' },
        text: '/start dramaboxv2_akulah-yang-tentukan-kemenangan',
      },
    },
    {
      fetchImpl: mockFetch,
      candidates: [
        makeCandidate({
          title: 'Balas Dendam Sang Istri',
          genres: ['Drama'],
          chapterCount: 50,
          cover: 'https://cdn.example.com/posters/fallback.jpg',
        }),
      ],
    }
  );
  assert.equal(privRes.ok, true);
  assert.equal(privRes.handled, true);
  assert.equal(privRes.deliveryMethod, 'sendMessage');
  assert.equal(privRes.messageId, 42);
  assert.equal(sentPayloads.length, 2);
  assert.match(sentPayloads[0].url, /\/sendPhoto$/);
  assert.match(sentPayloads[1].url, /\/sendMessage$/);
  assert.equal(
    String(sentPayloads[1].body.text || '').includes(
      '🔥 Trending today: <b>Balas Dendam Sang Istri</b> — Drama · 50 episodes'
    ),
    true
  );
  assert.deepEqual(
    sentPayloads[1].body.reply_markup,
    buildBotStartReplyMarkup('dramaboxv2_akulah-yang-tentukan-kemenangan')
  );

  // Duplicate update_id must not double-send
  const dupRes = await handleTelegramBotUpdate(
    {
      update_id: 1002,
      message: {
        message_id: 2,
        chat: { id: 777888, type: 'private' },
        from: { id: 777888, is_bot: false, first_name: 'Sari' },
        text: '/start dramaboxv2_akulah-yang-tentukan-kemenangan',
      },
    },
    { fetchImpl: mockFetch, candidates: [] }
  );
  assert.equal(dupRes.ok, true);
  assert.equal(dupRes.handled, false);
  assert.equal(dupRes.reason, 'duplicate_update_id');
  assert.equal(sentPayloads.length, 2);

  // Bot error sanitizes token
  const errFetch = (async () => {
    throw new Error(
      'fetch failed https://api.telegram.org/bot987654321:TEST_BOT_TOKEN_NEVER_LOG/sendMessage'
    );
  }) as typeof fetch;
  const errRes = await handleTelegramBotUpdate(
    {
      update_id: 1003,
      message: {
        message_id: 3,
        chat: { id: 777888, type: 'private' },
        from: { id: 777888, is_bot: false },
        text: '/start',
      },
    },
    { fetchImpl: errFetch, candidates: [] }
  );
  assert.equal(errRes.ok, false);
  assert.equal(
    (errRes.reason || '').includes('TEST_BOT_TOKEN_NEVER_LOG'),
    false
  );
  assert.match(errRes.reason || '', /bot\[REDACTED\]/);
});

test('5. HTTP /api/telegram/webhook validates secret token, replies to /start & /start <param> with 3-row markup, and setup/info endpoints work', async () => {
  _clearProcessedBotUpdatesForTest();
  _clearStartBannerCacheForTest();
  const capturedCalls: Array<{ url: string; body: Record<string, unknown> }> = [];

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (!url.startsWith('https://api.telegram.org/')) {
      return ORIGINAL_FETCH(input, init);
    }
    const body =
      init?.body instanceof FormData
        ? {
            caption: init.body.get('caption'),
            reply_markup: JSON.parse(String(init.body.get('reply_markup') || '{}')),
          }
        : (JSON.parse(String(init?.body || '{}')) as Record<string, unknown>);
    capturedCalls.push({ url, body });

    if (url.endsWith('/getWebhookInfo')) {
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            url: 'https://layar-drama.xyz/api/telegram/webhook',
            has_custom_certificate: false,
            pending_update_count: 0,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/setWebhook')) {
      return new Response(JSON.stringify({ ok: true, result: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ ok: true, result: { message_id: 88 } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  // Server code now calls Telegram through telegramFetch (IPv4 https helper),
  // not globalThis.fetch — mirror the stub there too.
  __setTelegramFetchOverrideForTests(globalThis.fetch);

  const { app } = await createServerApp({ enableVite: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  const validSecret = resolveTelegramWebhookSecret(process.env.TELEGRAM_BOT_TOKEN);

  try {
    // Missing secret token -> 401
    const unauthWebhookRes = await fetch(`${baseUrl}/api/telegram/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        update_id: 2001,
        message: {
          chat: { id: 12345, type: 'private' },
          from: { id: 12345, is_bot: false },
          text: '/start',
        },
      }),
    });
    assert.equal(unauthWebhookRes.status, 401);

    // Valid secret token + /start with startapp param -> sends premium caption & 3-row buttons
    const withParamRes = await fetch(`${baseUrl}/api/telegram/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': validSecret,
      },
      body: JSON.stringify({
        update_id: 2002,
        message: {
          chat: { id: 12345, type: 'private' },
          from: { id: 12345, is_bot: false, first_name: 'Budi' },
          text: '/start netshort_manusia-serigala-terkuat-pengawal-direktur',
        },
      }),
    });
    assert.equal(withParamRes.status, 200);
    const withParamJson = (await withParamRes.json()) as {
      ok: boolean;
      handled: boolean;
      messageId: number;
    };
    assert.equal(withParamJson.ok, true);
    assert.equal(withParamJson.handled, true);
    assert.equal(withParamJson.messageId, 88);

    const lastSent = capturedCalls[capturedCalls.length - 1];
    assert.equal(
      String(lastSent.body.text || lastSent.body.caption || '').includes('✨ <b>LAYARDRAMA</b> ✨'),
      true
    );
    assert.deepEqual(
      lastSent.body.reply_markup,
      buildBotStartReplyMarkup('netshort_manusia-serigala-terkuat-pengawal-direktur')
    );

    // Valid secret token + /start without param on /api/tg/webhook alias
    const noParamRes = await fetch(`${baseUrl}/api/tg/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Bot-Api-Secret-Token': validSecret,
      },
      body: JSON.stringify({
        update_id: 2003,
        message: {
          chat: { id: 12345, type: 'private' },
          from: { id: 12345, is_bot: false },
          text: '/start',
        },
      }),
    });
    assert.equal(noParamRes.status, 200);
    const lastSentNoParam = capturedCalls[capturedCalls.length - 1];
    assert.deepEqual(lastSentNoParam.body.reply_markup, buildBotStartReplyMarkup(''));

    // Webhook setup & info require cron/admin auth
    const setupUnauth = await fetch(`${baseUrl}/api/telegram/webhook/setup`, {
      method: 'POST',
    });
    assert.equal(setupUnauth.status, 401);

    const setupAuth = await fetch(`${baseUrl}/api/telegram/webhook/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-cron-secret': 'test-cron-secret-tg-bot',
      },
      body: JSON.stringify({}),
    });
    assert.equal(setupAuth.status, 200);
    const setupJson = (await setupAuth.json()) as { ok: boolean; url: string };
    assert.equal(setupJson.ok, true);
    assert.equal(setupJson.url, 'https://layar-drama.xyz/api/telegram/webhook');

    const infoAuth = await fetch(`${baseUrl}/api/telegram/webhook/info`, {
      headers: {
        'x-cron-secret': 'test-cron-secret-tg-bot',
      },
    });
    assert.equal(infoAuth.status, 200);
    const infoJson = (await infoAuth.json()) as {
      ok: boolean;
      info: { url: string };
    };
    assert.equal(infoJson.ok, true);
    assert.equal(infoJson.info.url, 'https://layar-drama.xyz/api/telegram/webhook');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});


test('6. parseBotCommand extracts command + args and ignores other bots and plain text', () => {
  assert.deepEqual(parseBotCommand('/trending'), {
    command: 'trending',
    args: '',
    isCommand: true,
  });
  assert.deepEqual(parseBotCommand('/search serigala putih'), {
    command: 'search',
    args: 'serigala putih',
    isCommand: true,
  });
  assert.deepEqual(parseBotCommand('/help@layardramaapp_bot'), {
    command: 'help',
    args: '',
    isCommand: true,
  });
  assert.deepEqual(parseBotCommand('/notify off'), {
    command: 'notify',
    args: 'off',
    isCommand: true,
  });
  assert.deepEqual(parseBotCommand('/trending@other_bot'), {
    command: '',
    args: '',
    isCommand: false,
  });
  assert.deepEqual(parseBotCommand('serigala'), {
    command: '',
    args: '',
    isCommand: false,
  });
  assert.deepEqual(parseBotCommand(''), {
    command: '',
    args: '',
    isCommand: false,
  });
});

function makeSendMessageMock() {
  const telegramCalls: Array<{
    url: string;
    body: Record<string, unknown>;
  }> = [];
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.startsWith('https://api.telegram.org/')) {
      const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      telegramCalls.push({ url, body });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 555 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;
  return { telegramCalls, mockFetch };
}

test('7. handleTelegramBotUpdate answers /trending with a 5-drama list and web_app buttons', async () => {
  _clearProcessedBotUpdatesForTest();
  const { telegramCalls, mockFetch } = makeSendMessageMock();
  const candidates = [
    makeCandidate({ dramaId: '201', slug: 'manusia-serigala-terkuat', title: 'Manusia Serigala Terkuat', chapterCount: 37, genres: ['Fantasi'] }),
    makeCandidate({ dramaId: '202', slug: 'akulah-yang-tentukan-kemenangan', title: 'Akulah Yang Tentukan Kemenangan', chapterCount: 63, genres: ['Romantis', 'CEO'] }),
  ];

  const res = await handleTelegramBotUpdate(
    {
      update_id: 4001,
      message: {
        message_id: 21,
        chat: { id: 777111, type: 'private' },
        from: { id: 777111, is_bot: false, first_name: 'Kenza' },
        text: '/trending',
      },
    },
    { fetchImpl: mockFetch, candidates }
  );

  assert.equal(res.ok, true);
  assert.equal(res.handled, true);
  assert.equal(res.command, 'trending');
  assert.equal(telegramCalls.length, 1);
  assert.match(telegramCalls[0].url, /\/sendMessage$/);
  const text = String(telegramCalls[0].body.text || '');
  assert.equal(text.includes('Trending Today'), true);
  assert.equal(text.includes('Manusia Serigala Terkuat'), true);
  assert.equal(text.includes('Akulah Yang Tentukan Kemenangan'), true);
  const markup = telegramCalls[0].body.reply_markup as {
    inline_keyboard: Array<Array<{ text: string; web_app?: { url: string } }>>;
  };
  assert.equal(markup.inline_keyboard.length, 3);
  assert.equal(
    markup.inline_keyboard[0][0].web_app?.url,
    'https://layar-drama.xyz/?startapp=dramaboxv2_manusia-serigala-terkuat'
  );
});

test('8. handleTelegramBotUpdate answers /help with the full command list', async () => {
  _clearProcessedBotUpdatesForTest();
  const { telegramCalls, mockFetch } = makeSendMessageMock();

  const res = await handleTelegramBotUpdate(
    {
      update_id: 4002,
      message: {
        message_id: 22,
        chat: { id: 777111, type: 'private' },
        from: { id: 777111, is_bot: false, first_name: 'Kenza' },
        text: '/help',
      },
    },
    { fetchImpl: mockFetch }
  );

  assert.equal(res.ok, true);
  assert.equal(res.handled, true);
  assert.equal(res.command, 'help');
  assert.equal(telegramCalls.length, 1);
  const text = String(telegramCalls[0].body.text || '');
  for (const cmd of ['/start', '/search', '/trending', '/new', '/spin', '/referral', '/mylist', '/notify', '/lang', '/help']) {
    assert.equal(text.includes(cmd), true, `help text should mention ${cmd}`);
  }
});

test('9. plain text is treated as a /search query and unknown commands get a help hint', async () => {
  _clearProcessedBotUpdatesForTest();
  const { telegramCalls, mockFetch } = makeSendMessageMock();

  const searchRes = await handleTelegramBotUpdate(
    {
      update_id: 4003,
      message: {
        message_id: 23,
        chat: { id: 777111, type: 'private' },
        from: { id: 777111, is_bot: false, first_name: 'Kenza' },
        text: 'serigala',
      },
    },
    { fetchImpl: mockFetch }
  );

  assert.equal(searchRes.ok, true);
  assert.equal(searchRes.handled, true);
  assert.equal(searchRes.command, 'search');
  assert.equal(telegramCalls.length, 1);
  assert.equal(String(telegramCalls[0].body.text || '').includes('serigala'), true);

  const unknownRes = await handleTelegramBotUpdate(
    {
      update_id: 4004,
      message: {
        message_id: 24,
        chat: { id: 777111, type: 'private' },
        from: { id: 777111, is_bot: false, first_name: 'Kenza' },
        text: '/tidakada',
      },
    },
    { fetchImpl: mockFetch }
  );

  assert.equal(unknownRes.ok, true);
  assert.equal(unknownRes.handled, true);
  assert.equal(unknownRes.command, 'tidakada');
  assert.equal(telegramCalls.length, 2);
  assert.equal(String(telegramCalls[1].body.text || '').includes('/trending'), true);
});

test('10. /lang is English-only: /lang id gets an English-only notice, /lang en confirms English', async () => {
  _clearProcessedBotUpdatesForTest();
  const { telegramCalls, mockFetch } = makeSendMessageMock();

  const idRes = await handleTelegramBotUpdate(
    {
      update_id: 4005,
      message: {
        message_id: 25,
        chat: { id: 777111, type: 'private' },
        from: { id: 777111, is_bot: false, first_name: 'Kenza' },
        text: '/lang id',
      },
    },
    { fetchImpl: mockFetch }
  );

  assert.equal(idRes.ok, true);
  assert.equal(idRes.handled, true);
  assert.equal(idRes.command, 'lang');
  assert.equal(telegramCalls.length, 1);
  assert.equal(
    String(telegramCalls[0].body.text || '').includes('This bot is now English only.'),
    true
  );

  const enRes = await handleTelegramBotUpdate(
    {
      update_id: 4006,
      message: {
        message_id: 26,
        chat: { id: 777111, type: 'private' },
        from: { id: 777111, is_bot: false, first_name: 'Kenza' },
        text: '/lang en',
      },
    },
    { fetchImpl: mockFetch }
  );

  assert.equal(enRes.ok, true);
  assert.equal(enRes.handled, true);
  assert.equal(enRes.command, 'lang');
  assert.equal(telegramCalls.length, 2);
  // No DATABASE_URL in tests, so the language save fails and the bot answers
  // with the English save-failure message; with a DB it answers success.
  // Either way the reply must be English, never Indonesian.
  const enReply = String(telegramCalls[1].body.text || '');
  assert.equal(
    enReply.includes('Bot language set to <b>English</b>') ||
      enReply.includes('Failed to save language'),
    true
  );
  assert.equal(enReply.includes('Bahasa'), false);

  // /help must describe /lang as English-only
  const helpText = buildBotHelpText('en');
  assert.equal(helpText.includes('/lang en'), true);
  assert.equal(helpText.includes('/lang id'), false);
  assert.equal(helpText.includes('English only'), true);
});
