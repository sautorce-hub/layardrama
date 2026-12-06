import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import type { AddressInfo } from 'node:net';

const ORIGINAL_ENV: NodeJS.ProcessEnv = { ...process.env };
const ORIGINAL_FETCH = globalThis.fetch;

process.env.NODE_ENV = 'test';
process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.KD_SKIP_DOTENV = '1';
process.env.KD_DISABLE_DISK_CACHE = '1';
process.env.ADMIN_PAYOUT_SECRET = 'test-admin-secret-melolo-proxy';
process.env.STREAM_SIGNING_SECRET = 'test-signing-secret-melolo-proxy';
process.env.SITE_URL = 'https://kano-drama.live';
process.env.MOLA_API_TOKEN = 'test-mola-token-melolo-proxy';
delete process.env.DATABASE_URL;

const { createServerApp } = await import('../server');
const { _setDbPoolForTest } = await import('../server/db');
const { attachLiveBadgesToItems, clearHomeCatalogCache } = await import(
  '../server/homeCache'
);
const {
  buildPosterRecoveryUrl,
  isExpiredSignedPosterUrl,
  needsBrowserPosterProxy,
  toBrowserPosterUrl,
  unwrapProxiedPosterUrl,
} = await import('../src/utils/posterUrl');

test.after(() => {
  _setDbPoolForTest(null);
  globalThis.fetch = ORIGINAL_FETCH;
  for (const key of Object.keys(process.env)) {
    if (!(key in ORIGINAL_ENV)) {
      delete process.env[key];
    }
  }
  for (const [key, val] of Object.entries(ORIGINAL_ENV)) {
    if (val === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = val;
    }
  }
});

// Minimal valid 1x1 JPEG bytes
const TINY_JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43,
  0x00, 0x08, 0x06, 0x06, 0x07, 0x06, 0x05, 0x08, 0x07, 0x07, 0x07, 0x09,
  0x09, 0x08, 0x0a, 0x0c, 0x14, 0x0d, 0x0c, 0x0b, 0x0b, 0x0c, 0x19, 0x12,
  0x13, 0x0f, 0x14, 0x1d, 0x1a, 0x1f, 0x1e, 0x1d, 0x1a, 0x1c, 0x1c, 0x20,
  0x24, 0x2e, 0x27, 0x20, 0x22, 0x2c, 0x23, 0x1c, 0x1c, 0x28, 0x37, 0x29,
  0x2c, 0x30, 0x31, 0x34, 0x34, 0x34, 0x1f, 0x27, 0x39, 0x3d, 0x38, 0x32,
  0x3c, 0x2e, 0x33, 0x34, 0x32, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01,
  0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00, 0x1f, 0x00, 0x00,
  0x01, 0x05, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08,
  0x09, 0x0a, 0x0b, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f,
  0x00, 0xfb, 0xd4, 0xff, 0xd9,
]);

// Minimal HEIC ISOBMFF header (ftypheic)
const FAKE_HEIC_BYTES = Buffer.from([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63,
  0x00, 0x00, 0x00, 0x00, 0x6d, 0x69, 0x66, 0x31, 0x68, 0x65, 0x69, 0x63,
]);

async function withProxyTestServer<T>(
  fetchMock: (url: string, init?: RequestInit) => Response | Promise<Response>,
  run: (baseUrl: string) => Promise<T>
): Promise<T> {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (url.startsWith('http://127.0.0.1:') || url.startsWith('http://localhost:')) {
      return ORIGINAL_FETCH(input, init);
    }
    return fetchMock(url, init);
  }) as typeof fetch;

  const { app } = await createServerApp({ enableVite: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve())
  );
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await clearHomeCatalogCache({ includeApiFeedCache: true });
    return await run(baseUrl);
  } finally {
    await clearHomeCatalogCache({ includeApiFeedCache: true });
    await new Promise<void>((resolve) => server.close(() => resolve()));
    globalThis.fetch = ORIGINAL_FETCH;
  }
}

test('posterUrl helper wraps MeloLo CDN hosts, detects expired signed URLs, and builds 1-step recovery URLs', () => {
  const heicFizz =
    'https://p16-novel-sign.fizzopic.org/novel-images/poster123.heic?rk3s=63d4f&x-expires=1899999999&x-signature=abc';
  assert.equal(needsBrowserPosterProxy(heicFizz, 'MeloLoV2'), true);

  const wrappedHeic = toBrowserPosterUrl(heicFizz, 'MeloLoV2', {
    bookId: '7558059751841451013',
  });
  assert.ok(wrappedHeic.startsWith('/api/proxy?url='));
  assert.equal(unwrapProxiedPosterUrl(wrappedHeic), heicFizz);

  // Non-fizzopic ByteDance CDN under MeloLoV2 (e.g. ibyteimg.com without .heic extension) also proxies safely
  const byteImg = 'https://p16-sign-sg.ibyteimg.com/tos-alisg-p-0037/cover~tplv-noop.image';
  assert.equal(needsBrowserPosterProxy(byteImg, 'MeloLoV2'), true);
  assert.ok(
    toBrowserPosterUrl(byteImg, 'MeloLoV2', { bookId: 'm1' }).startsWith('/api/proxy?url=')
  );

  // Expired signed URL appends provider + bookId + refresh=1 automatically
  const expiredFizz =
    'https://p16-novel-sign.fizzopic.org/novel-images/old.heic?x-expires=1600000000&x-signature=old';
  assert.equal(isExpiredSignedPosterUrl(expiredFizz), true);
  const expiredWrapped = toBrowserPosterUrl(expiredFizz, 'MeloLoV2', {
    bookId: '7558059751841451013',
  });
  assert.ok(expiredWrapped.includes('/api/proxy?url='));
  assert.ok(expiredWrapped.includes('provider=MeloLoV2'));
  assert.ok(expiredWrapped.includes('bookId=7558059751841451013'));
  assert.ok(expiredWrapped.includes('refresh=1'));

  // 1-step error recovery helper
  const nonRefreshProxy = `/api/proxy?url=${encodeURIComponent(heicFizz)}`;
  const recovery1 = buildPosterRecoveryUrl(
    nonRefreshProxy,
    'MeloLoV2',
    '7558059751841451013'
  );
  assert.ok(recovery1?.includes('refresh=1'));
  // Already refreshed once -> returns null to avoid infinite loops
  assert.equal(
    buildPosterRecoveryUrl(recovery1!, 'MeloLoV2', '7558059751841451013'),
    null
  );
});

test('/api/proxy blocks localhost, private IPs, metadata IPs, and untrusted domains', async () => {
  await withProxyTestServer(
    () => new Response('should not reach upstream', { status: 500 }),
    async (baseUrl) => {
      const blockedTargets = [
        'http://127.0.0.1:8080/secret.jpg',
        'http://localhost:3000/secret.jpg',
        'http://169.254.169.254/latest/meta-data/',
        'https://10.0.0.5/internal.jpg',
        'https://192.168.1.1/router.jpg',
        'https://172.16.0.10/private.jpg',
        'https://evil-untrusted-host.example/payload.jpg',
      ];
      for (const target of blockedTargets) {
        const res = await ORIGINAL_FETCH(
          `${baseUrl}/api/proxy?url=${encodeURIComponent(target)}`
        );
        assert.equal(
          res.status,
          403,
          `Expected 403 for blocked proxy target ${target}, got ${res.status}`
        );
      }
    }
  );
});

test('/api/proxy detects HEIC magic bytes even with octet-stream and never leaks raw image/heic', async () => {
  await withProxyTestServer(
    async (url) => {
      if (url.includes('p16-novel-sign.fizzopic.org')) {
        return new Response(FAKE_HEIC_BYTES, {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        });
      }
      return new Response('not found', { status: 404 });
    },
    async (baseUrl) => {
      const target =
        'https://p16-novel-sign.fizzopic.org/novel-images/magic-no-ext?x-expires=1999999999';
      const res = await ORIGINAL_FETCH(
        `${baseUrl}/api/proxy?url=${encodeURIComponent(target)}`
      );
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      assert.notEqual(ct, 'image/heic');
      assert.notEqual(ct, 'application/octet-stream');
      // Fake minimal ftyp without image frames cannot decode to pixels, so proxy must reject cleanly with 502 rather than serving undecodable bytes
      assert.equal(res.status, 502);
    }
  );
});

test('/api/proxy auto-recovers expired MeloLoV2 signed cover URLs using upstream detail lookup', async () => {
  await withProxyTestServer(
    async (url) => {
      if (url.includes('/novel-images/expired-cover.heic')) {
        return new Response('Expired', { status: 403 });
      }
      if (url.startsWith('https://api.molatv.id/api/melolo/detail')) {
        return new Response(
          JSON.stringify({
            data: {
              bookId: '7558059751841451013',
              title: 'MeloLo Fresh Recovery Drama',
              cover:
                'https://p16-novel-sign.fizzopic.org/novel-images/fresh-recovered.jpg?x-expires=1999999999',
              chapterCount: 50,
            },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        );
      }
      if (url.includes('/novel-images/fresh-recovered.jpg')) {
        return new Response(TINY_JPEG_BYTES, {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      return new Response('not found', { status: 404 });
    },
    async (baseUrl) => {
      const expiredUrl =
        'https://p16-novel-sign.fizzopic.org/novel-images/expired-cover.heic?x-expires=1600000000';
      const res = await ORIGINAL_FETCH(
        `${baseUrl}/api/proxy?url=${encodeURIComponent(expiredUrl)}&provider=MeloLoV2&bookId=7558059751841451013&refresh=1`
      );
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('content-type'), 'image/jpeg');
      const body = Buffer.from(await res.arrayBuffer());
      assert.deepEqual(body, TINY_JPEG_BYTES);
    }
  );
});

test('VPS database catalog rows with unwrapped MeloLo fizzopic/heic covers render via /api/proxy in browser feeds & SSR while keeping clean og:image', async () => {
  const rawMeloloCover =
    'https://p16-novel-sign.fizzopic.org/novel-images/vps-db-cover.heic?x-expires=1600000000&x-signature=sig';

  _setDbPoolForTest({
    query: async (sqlOrConfig: string | { text?: string }) => {
      const q = (
        typeof sqlOrConfig === 'string'
          ? sqlOrConfig
          : sqlOrConfig?.text || ''
      ).toLowerCase();
      if (q.includes('from drama_catalog')) {
        return {
          rows: [
            {
              drama_id: '7558059751841451999',
              provider: 'MeloLoV2',
              slug: 'vps-db-melolo-test',
              title: 'VPS DB MeloLo Test',
              description: 'Cerita uji coba dari database VPS.',
              cover: rawMeloloCover,
              chapter_count: 60,
              genres: ['Romance', 'Drama'],
              status: 'Completed',
              popularity_score: 900,
              rating: 9.1,
              play_count: '1.2M',
              is_vip: false,
              total_count: '1',
              drama_json: {
                bookId: '7558059751841451999',
                title: 'VPS DB MeloLo Test',
                slug: 'vps-db-melolo-test',
                cover: rawMeloloCover,
                provider: 'MeloLoV2',
                chapterCount: 60,
                tags: ['Romance', 'Drama'],
                description: 'Cerita uji coba dari database VPS.',
                isVip: false,
              },
              updated_at: '2026-12-01T00:00:00.000Z',
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Parameters<typeof _setDbPoolForTest>[0]);

  // Also check homeCache live-badge enrichment wraps stale DB covers
  const enriched = attachLiveBadgesToItems(
    [
      {
        bookId: '7558059751841451999',
        title: 'VPS DB MeloLo Test',
        cover: rawMeloloCover,
        description: 'Desc',
        chapterCount: 60,
        tags: ['Romance'],
        isVip: false,
        provider: 'MeloLoV2',
      },
    ],
    {}
  );
  assert.ok(enriched[0].cover.startsWith('/api/proxy?url='));
  assert.ok(enriched[0].cover.includes('refresh=1'));

  await withProxyTestServer(
    async () =>
      new Response(JSON.stringify({ data: null }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      }),
    async (baseUrl) => {
      const catRes = await ORIGINAL_FETCH(
        `${baseUrl}/api/catalog/filter?provider=MeloLoV2`
      );
      assert.equal(catRes.status, 200);
      const catJson = (await catRes.json()) as {
        items?: Array<{ cover?: string }>;
      };
      assert.ok(
        catJson.items?.[0]?.cover?.startsWith('/api/proxy?url='),
        `Expected /api/catalog/filter to return proxied MeloLo cover, got: ${catJson.items?.[0]?.cover}`
      );

      const ssrRes = await ORIGINAL_FETCH(
        `${baseUrl}/melolov2/detail/vps-db-melolo-test`
      );
      assert.equal(ssrRes.status, 200);
      const html = await ssrRes.text();

      // SEO <meta og:image> should NOT emit /api/proxy, and expired x-expires should be suppressed from og:image
      assert.equal(
        html.includes('<meta property="og:image" content="/api/proxy'),
        false
      );
      // Browser hydration + SSR <img> SHOULD use /api/proxy?url=...
      assert.ok(
        html.includes('/api/proxy?url='),
        'Expected SSR detail page browser poster/hydration to wrap MeloLo .heic cover with /api/proxy?url='
      );
    }
  ).finally(() => {
    _setDbPoolForTest(null);
  });
});
