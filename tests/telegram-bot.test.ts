import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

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
delete process.env.DATABASE_URL;

const { createServerApp } = await import('../server');
const {
  _clearProcessedBotUpdatesForTest,
  buildBotStartReplyPayload,
  buildBotStartWebAppUrl,
  handleTelegramBotUpdate,
  parseBotStartCommand,
  resolveTelegramWebhookSecret,
} = await import('../server/telegramBot');

test.after(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  _clearProcessedBotUpdatesForTest();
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

test('2. buildBotStartReplyPayload generates single web_app inline button ("▶️ Buka & Tonton") with or without startapp', () => {
  assert.equal(buildBotStartWebAppUrl(''), 'https://layar-drama.xyz/');
  assert.equal(
    buildBotStartWebAppUrl('dramaboxv2_akulah-yang-tentukan-kemenangan'),
    'https://layar-drama.xyz/?startapp=dramaboxv2_akulah-yang-tentukan-kemenangan'
  );

  const withParam = buildBotStartReplyPayload({
    chatId: 555123,
    firstName: 'Nadiva <script>',
    startParam: 'netshort_manusia-serigala-terkuat-pengawal-direktur',
  });
  assert.equal(withParam.chat_id, 555123);
  assert.equal(withParam.parse_mode, 'HTML');
  assert.equal(withParam.text.includes('<script>'), false);
  assert.equal(withParam.text.includes('&lt;script&gt;'), true);
  assert.deepEqual(withParam.reply_markup, {
    inline_keyboard: [
      [
        {
          text: '▶️ Buka & Tonton',
          web_app: {
            url: 'https://layar-drama.xyz/?startapp=netshort_manusia-serigala-terkuat-pengawal-direktur',
          },
        },
      ],
    ],
  });

  const withoutParam = buildBotStartReplyPayload({
    chatId: 555123,
    startParam: '',
  });
  assert.deepEqual(withoutParam.reply_markup, {
    inline_keyboard: [
      [
        {
          text: '▶️ Buka & Tonton',
          web_app: {
            url: 'https://layar-drama.xyz/',
          },
        },
      ],
    ],
  });
});

test('3. handleTelegramBotUpdate replies only in private chats, deduplicates update_id, and redacts token on errors', async () => {
  _clearProcessedBotUpdatesForTest();
  const sentPayloads: Array<{ url: string; body: Record<string, unknown> }> = [];

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
    sentPayloads.push({ url, body });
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
    { fetchImpl: mockFetch }
  );
  assert.equal(groupRes.ok, true);
  assert.equal(groupRes.handled, false);
  assert.equal(groupRes.reason, 'non_private_chat');
  assert.equal(sentPayloads.length, 0);

  // Private chat with parameter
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
    { fetchImpl: mockFetch }
  );
  assert.equal(privRes.ok, true);
  assert.equal(privRes.handled, true);
  assert.equal(privRes.messageId, 42);
  assert.equal(
    privRes.webAppUrl,
    'https://layar-drama.xyz/?startapp=dramaboxv2_akulah-yang-tentukan-kemenangan'
  );
  assert.equal(sentPayloads.length, 1);
  assert.match(sentPayloads[0].url, /\/sendMessage$/);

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
    { fetchImpl: mockFetch }
  );
  assert.equal(dupRes.ok, true);
  assert.equal(dupRes.handled, false);
  assert.equal(dupRes.reason, 'duplicate_update_id');
  assert.equal(sentPayloads.length, 1);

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
    { fetchImpl: errFetch }
  );
  assert.equal(errRes.ok, false);
  assert.equal(
    (errRes.reason || '').includes('TEST_BOT_TOKEN_NEVER_LOG'),
    false
  );
  assert.match(errRes.reason || '', /bot\[REDACTED\]/);
});

test('4. HTTP /api/telegram/webhook validates secret token, replies to /start & /start <param>, and setup/info endpoints work', async () => {
  _clearProcessedBotUpdatesForTest();
  const capturedCalls: Array<{ url: string; body: Record<string, unknown> }> = [];

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (!url.startsWith('https://api.telegram.org/')) {
      return ORIGINAL_FETCH(input, init);
    }
    const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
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

    // Valid secret token + /start with startapp param -> sends web_app button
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
    assert.match(lastSent.url, /\/sendMessage$/);
    assert.deepEqual(lastSent.body.reply_markup, {
      inline_keyboard: [
        [
          {
            text: '▶️ Buka & Tonton',
            web_app: {
              url: 'https://layar-drama.xyz/?startapp=netshort_manusia-serigala-terkuat-pengawal-direktur',
            },
          },
        ],
      ],
    });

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
    assert.deepEqual(lastSentNoParam.body.reply_markup, {
      inline_keyboard: [
        [
          {
            text: '▶️ Buka & Tonton',
            web_app: {
              url: 'https://layar-drama.xyz/',
            },
          },
        ],
      ],
    });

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
