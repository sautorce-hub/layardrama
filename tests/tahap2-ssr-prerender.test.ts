import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.KD_ENABLE_SSR_CACHE_IN_TEST = '1';
process.env.SITE_URL = 'https://layar-drama.xyz';
delete process.env.DATABASE_URL;

import { createServerApp } from '../server.ts';
import { _setDbPoolForTest } from '../server/db.ts';
import { clearPublicSsrPageCache } from '../server/perfCache.ts';
import { clearSitemapServiceCache } from '../server/sitemapService.ts';

function makeTahap2Pool() {
  const dramas = Array.from({ length: 18 }, (_, idx) => {
    const i = idx + 1;
    const slug = i === 1 ? 'rahasia-pewaris-kopi' : `drama-tahap2-${i}`;
    return {
      slug,
      drama_id: `t2-${i}`,
      provider: 'DramaBoxV2',
      title: i === 1 ? 'Rahasia Pewaris Kopi' : `Drama Tahap Dua ${i}`,
      description: `Sinopsis resmi serial ${i}: seorang barista muda menemukan rahasia keluarga konglomerat.`,
      cover: `https://img.layar-drama.xyz/t2-${i}.jpg`,
      chapter_count: i === 1 ? 42 : 30,
      genres: ['Romance', 'CEO'],
      updated_at: new Date(Date.UTC(2026, 11, 5, 10, 0, 0) - i * 60_000),
      status: 'completed',
      rating: 0,
      popularity_score: 900 - i,
      total_count: '18',
      drama_json: {
        bookId: `t2-${i}`,
        title: i === 1 ? 'Rahasia Pewaris Kopi' : `Drama Tahap Dua ${i}`,
        slug,
        provider: 'DramaBoxV2',
        cover: `https://img.layar-drama.xyz/t2-${i}.jpg`,
        description: `Sinopsis resmi serial ${i}: seorang barista muda menemukan rahasia keluarga konglomerat.`,
        chapterCount: i === 1 ? 42 : 30,
        tags: ['Romance', 'CEO'],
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
        const paramVals = params.map((p) => String(p ?? '').toLowerCase());
        const matched = dramas.filter(
          (d) => paramVals.includes(d.slug.toLowerCase()) || paramVals.includes(d.drama_id.toLowerCase())
        );
        return {
          rows: matched.length > 0 ? matched : dramas,
          rowCount: matched.length > 0 ? matched.length : dramas.length,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  return poolObj as unknown as Parameters<typeof _setDbPoolForTest>[0];
}

test('Tahap 2 SSR/Prerender: identical content for Chrome & Googlebot (zero cloaking), full head/JSON-LD/H1/synopsis/episodes, and shared SSR cache MISS -> HIT', async (t) => {
  clearPublicSsrPageCache();
  clearSitemapServiceCache();
  _setDbPoolForTest(makeTahap2Pool());

  t.after(() => {
    _setDbPoolForTest(null);
    clearPublicSsrPageCache();
    clearSitemapServiceCache();
  });

  const { app } = await createServerApp({ enableVite: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  t.after(() => server.close());

  const base = `http://127.0.0.1:${port}`;
  const chromeHeaders = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  };
  const googlebotHeaders = {
    'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  };

  // 1. Homepage: Chrome first (MISS) -> Googlebot second (shared HIT) -> exact same HTML (zero cloaking)
  const homeBrowserRes = await fetch(`${base}/`, { headers: chromeHeaders });
  assert.equal(homeBrowserRes.status, 200);
  assert.equal(homeBrowserRes.headers.get('x-ssr-cache'), 'MISS');
  assert.equal(homeBrowserRes.headers.get('x-robots-tag'), null);
  const homeBrowserHtml = await homeBrowserRes.text();

  const homeBotRes = await fetch(`${base}/`, { headers: googlebotHeaders });
  assert.equal(homeBotRes.status, 200);
  assert.equal(homeBotRes.headers.get('x-ssr-cache'), 'HIT');
  const homeBotHtml = await homeBotRes.text();

  assert.equal(homeBrowserHtml, homeBotHtml, 'Homepage HTML must be identical for Chrome and Googlebot');
  assert.ok(homeBotHtml.includes('<title>'));
  assert.ok(homeBotHtml.includes('<meta name="description"'));
  assert.ok(homeBotHtml.includes('<link rel="canonical" href="https://layar-drama.xyz/" />'));
  assert.ok(homeBotHtml.includes('<script type="application/ld+json" id="layar-drama-jsonld">'));
  assert.match(homeBotHtml, /<h1\b[^>]*>LayarDrama/i);
  assert.doesNotMatch(homeBotHtml, /class="kd-boot-root"/);
  assert.doesNotMatch(homeBotHtml, /\/@vite\/client/);

  // 2. Detail page: Googlebot first (MISS) -> Chrome second (shared HIT), contains title, meta, canonical, JSON-LD, H1, synopsis, episode list
  const detailPath = '/dramaboxv2/detail/rahasia-pewaris-kopi';
  const detailBotRes = await fetch(`${base}${detailPath}`, { headers: googlebotHeaders });
  assert.equal(detailBotRes.status, 200);
  assert.equal(detailBotRes.headers.get('x-ssr-cache'), 'MISS');
  const detailBotHtml = await detailBotRes.text();

  const detailBrowserRes = await fetch(`${base}${detailPath}`, { headers: chromeHeaders });
  assert.equal(detailBrowserRes.status, 200);
  assert.equal(detailBrowserRes.headers.get('x-ssr-cache'), 'HIT');
  const detailBrowserHtml = await detailBrowserRes.text();

  assert.equal(detailBrowserHtml, detailBotHtml, 'Detail HTML must be identical for Chrome and Googlebot');
  assert.ok(detailBotHtml.includes('<link rel="canonical" href="https://layar-drama.xyz/dramaboxv2/detail/rahasia-pewaris-kopi" />'));
  assert.ok(detailBotHtml.includes('<script type="application/ld+json" id="layar-drama-jsonld">'));
  assert.ok(detailBotHtml.includes('<h1 itemprop="name">Rahasia Pewaris Kopi</h1>'));
  assert.ok(detailBotHtml.includes('seorang barista muda menemukan rahasia keluarga konglomerat'));
  assert.ok(detailBotHtml.includes('Daftar Episode (42)'));
  assert.ok(detailBotHtml.includes('href="https://layar-drama.xyz/dramaboxv2/watch/rahasia-pewaris-kopi?ep=1"'));
  assert.ok(detailBotHtml.includes('href="https://layar-drama.xyz/dramaboxv2/watch/rahasia-pewaris-kopi?ep=42"'));

  // 3. Private/Watch routes never pollute public cache (BYPASS + noindex)
  const watchRes = await fetch(`${base}/dramaboxv2/watch/rahasia-pewaris-kopi?ep=1`, {
    headers: chromeHeaders,
  });
  assert.equal(watchRes.status, 200);
  assert.equal(watchRes.headers.get('x-ssr-cache'), 'BYPASS');
  assert.match(watchRes.headers.get('x-robots-tag') || '', /noindex,\s*nofollow/i);
});
