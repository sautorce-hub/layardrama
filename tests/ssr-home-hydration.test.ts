import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.KD_ENABLE_SSR_CACHE_IN_TEST = '1';
process.env.NODE_ENV = 'production';
process.env.SITE_URL = 'https://layar-drama.xyz';
delete process.env.DATABASE_URL;

import { createServerApp } from '../server.ts';
import { _setDbPoolForTest } from '../server/db.ts';
import { clearHomeCatalogCache } from '../server/homeCache.ts';
import { clearPublicSsrPageCache } from '../server/perfCache.ts';

function makeHomeCatalogPool() {
  const dramas = Array.from({ length: 16 }, (_, idx) => {
    const i = idx + 1;
    const slug = `serial-populer-${i}`;
    return {
      slug,
      drama_id: `bh-${i}`,
      provider: i % 2 === 0 ? 'NetShort' : 'DramaBoxV2',
      title: `Serial Populer ${i}`,
      description: `Sinopsis serial populer ${i} dengan subtitle Bahasa Indonesia.`,
      cover: `https://img.layar-drama.xyz/bh-${i}.jpg`,
      chapter_count: 35 + i,
      genres: ['Romance', 'Drama'],
      updated_at: new Date(Date.UTC(2026, 11, 5, 10, 0, 0) - i * 60_000),
      status: 'completed',
      rating: 0,
      popularity_score: 1000 - i,
      total_count: '16',
      drama_json: {
        bookId: `bh-${i}`,
        title: `Serial Populer ${i}`,
        slug,
        provider: i % 2 === 0 ? 'NetShort' : 'DramaBoxV2',
        cover: `https://img.layar-drama.xyz/bh-${i}.jpg`,
        description: `Sinopsis serial populer ${i} dengan subtitle Bahasa Indonesia.`,
        chapterCount: 35 + i,
        tags: ['Romance', 'Drama'],
      },
    };
  });

  const poolObj = {
    connect: async () => ({
      query: async (sql: string, params?: unknown[]) => poolObj.query(sql, params),
      release: () => {},
    }),
    query: async (sql: string, params: unknown[] = []) => {
      const norm = sql.replace(/\s+/g, ' ').trim();
      if (/^SELECT\s+1(?:\s+AS\s+ok)?/i.test(norm)) {
        return { rows: [{ ok: 1 }], rowCount: 1 };
      }
      if (norm.includes('COUNT(*) OVER()')) {
        const limit = Number(params[params.length - 2]) || 24;
        const offset = Number(params[params.length - 1]) || 0;
        const sliced = dramas.slice(offset, offset + limit);
        return { rows: sliced, rowCount: sliced.length };
      }
      if (norm.includes('FROM drama_catalog')) {
        if (norm.includes('LIMIT 0')) return { rows: [], rowCount: 0 };
        return { rows: dramas, rowCount: dramas.length };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  return poolObj as unknown as Parameters<typeof _setDbPoolForTest>[0];
}

test('Bug 1 SSR Home: visual catalog shell, hydration data, preloads, deferred scripts, zero cloaking & fast TTFB', async (t) => {
  clearPublicSsrPageCache();
  clearHomeCatalogCache();
  _setDbPoolForTest(makeHomeCatalogPool());

  t.after(() => {
    _setDbPoolForTest(null);
    clearPublicSsrPageCache();
    clearHomeCatalogCache();
  });

  const { app } = await createServerApp({ enableVite: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  t.after(() => server.close());

  const base = `http://127.0.0.1:${port}`;
  const mobileChromeHeaders = {
    'User-Agent':
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  };
  const googlebotHeaders = {
    'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  };

  const t0 = performance.now();
  const mobileRes = await fetch(`${base}/`, { headers: mobileChromeHeaders });
  const ttfbMs = performance.now() - t0;

  assert.equal(mobileRes.status, 200);
  assert.ok(ttfbMs < 600, `Expected homepage TTFB < 600ms, got ${ttfbMs.toFixed(1)}ms`);
  const mobileHtml = await mobileRes.text();

  const botRes = await fetch(`${base}/`, { headers: googlebotHeaders });
  assert.equal(botRes.status, 200);
  assert.equal(botRes.headers.get('x-ssr-cache'), 'HIT');
  const botHtml = await botRes.text();

  // Identical HTML (no cloaking)
  assert.equal(mobileHtml, botHtml);

  // Hydratable visual catalog shell + critical CSS + poster cards
  assert.ok(mobileHtml.includes('id="kd-critical-css"'));
  assert.ok(mobileHtml.includes('data-ssr-hydrate="home"'));
  assert.ok(mobileHtml.includes('class="ld-ssr-shell"'));
  assert.ok(mobileHtml.includes('class="ld-ssr-hero"'));
  assert.ok(mobileHtml.includes('class="ld-ssr-grid"'));
  assert.match(mobileHtml, /<img\b[^>]*class="ld-ssr-poster"/);

  // Synchronous initial data hydration payloads even when home_cache was cold
  assert.ok(mobileHtml.includes('window.__INITIAL_SSR_SHELL__='));
  assert.ok(mobileHtml.includes('window.__INITIAL_HOME__='));
  assert.ok(mobileHtml.includes('window.__INITIAL_DATA__={home:window.__INITIAL_HOME__}'));

  // CSS/JS preload hints in <head>
  assert.match(mobileHtml, /<link\s+rel="preload"\s+as="style"/i);
  assert.match(mobileHtml, /<link\s+rel="modulepreload"/i);

  // Non-blocking 3rd-party scripts (no blocking gsi/client or gtm.js tag in static head)
  assert.doesNotMatch(mobileHtml, /<script[^>]+src="https:\/\/accounts\.google\.com\/gsi\/client"/i);
  assert.doesNotMatch(mobileHtml, /<script[^>]+src="https:\/\/www\.googletagmanager\.com\/gtm\.js/i);
  assert.doesNotMatch(mobileHtml, /<script[^>]+src="https:\/\/telegram\.org\/js\/telegram-web-app\.js"/i);

  // SEO head & directory links preserved
  assert.ok(mobileHtml.includes('<link rel="canonical" href="https://layar-drama.xyz/" />'));
  assert.ok(mobileHtml.includes('<script type="application/ld+json" id="layar-drama-jsonld">'));
  assert.match(mobileHtml, /<h1\s+class="ld-ssr-h1">LayarDrama/i);
  assert.ok(mobileHtml.includes('https://layar-drama.xyz/explore'));
  assert.ok(mobileHtml.includes('https://layar-drama.xyz/provider/dramaboxv2'));
});
