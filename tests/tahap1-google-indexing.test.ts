import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.SITE_URL = 'https://layar-drama.xyz';
delete process.env.DATABASE_URL;

import { createServerApp } from '../server.ts';
import { _setDbPoolForTest } from '../server/db.ts';
import { clearPublicSsrPageCache } from '../server/perfCache.ts';
import { clearSitemapServiceCache } from '../server/sitemapService.ts';

function makeCatalogPool(count: number) {
  const dramas = Array.from({ length: count }, (_, idx) => {
    const i = idx + 1;
    return {
      slug: `ceo-tahap1-drama-${i}`,
      drama_id: `tahap1-${i}`,
      provider: 'DramaBoxV2',
      title: `CEO Tahap Satu ${i}`,
      description: `Sinopsis resmi drama pendek episode ke-${i}.`,
      cover: `https://img.layar-drama.xyz/tahap1-${i}.jpg`,
      chapter_count: 45,
      genres: ['Romance', 'CEO'],
      updated_at: new Date(Date.UTC(2026, 11, 5, 10, 0, 0) - i * 60_000),
      status: 'completed',
      rating: 0,
      popularity_score: 1000 - i,
      total_count: String(count),
      drama_json: {
        bookId: `tahap1-${i}`,
        title: `CEO Tahap Satu ${i}`,
        slug: `ceo-tahap1-drama-${i}`,
        provider: 'DramaBoxV2',
        cover: `https://img.layar-drama.xyz/tahap1-${i}.jpg`,
        description: `Sinopsis resmi drama pendek episode ke-${i}.`,
        chapterCount: 45,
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
        return { rows: dramas, rowCount: dramas.length };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  return poolObj as unknown as Parameters<typeof _setDbPoolForTest>[0];
}

test('Tahap 1 Indexing: GSC meta/file verification, IndexNow key endpoint, /seo-status, /api/seo/status, and paginated canonical/links', async (t) => {
  const prevGscMeta = process.env.GOOGLE_SITE_VERIFICATION;
  const prevGscFile = process.env.GOOGLE_VERIFICATION_FILE;
  const prevGscFileContent = process.env.GOOGLE_VERIFICATION_FILE_CONTENT;
  const prevIndexNowKey = process.env.INDEXNOW_KEY;

  process.env.GOOGLE_SITE_VERIFICATION = 'verify_tok_example_12345';
  process.env.GOOGLE_VERIFICATION_FILE = 'google1234567890abcdef.html';
  delete process.env.GOOGLE_VERIFICATION_FILE_CONTENT;
  process.env.INDEXNOW_KEY = 'indexnowkey1234567890abcd';

  clearPublicSsrPageCache();
  clearSitemapServiceCache();
  _setDbPoolForTest(null);

  t.after(() => {
    _setDbPoolForTest(null);
    clearPublicSsrPageCache();
    clearSitemapServiceCache();
    if (prevGscMeta === undefined) delete process.env.GOOGLE_SITE_VERIFICATION;
    else process.env.GOOGLE_SITE_VERIFICATION = prevGscMeta;
    if (prevGscFile === undefined) delete process.env.GOOGLE_VERIFICATION_FILE;
    else process.env.GOOGLE_VERIFICATION_FILE = prevGscFile;
    if (prevGscFileContent === undefined) delete process.env.GOOGLE_VERIFICATION_FILE_CONTENT;
    else process.env.GOOGLE_VERIFICATION_FILE_CONTENT = prevGscFileContent;
    if (prevIndexNowKey === undefined) delete process.env.INDEXNOW_KEY;
    else process.env.INDEXNOW_KEY = prevIndexNowKey;
  });

  const { app } = await createServerApp({ enableVite: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  t.after(() => server.close());

  const base = `http://127.0.0.1:${port}`;
  const botHeaders = { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' };

  // 1. Homepage carries google-site-verification meta, self-canonical, and no noindex
  const homeRes = await fetch(`${base}/`, { headers: botHeaders });
  assert.equal(homeRes.status, 200);
  assert.equal(homeRes.headers.get('x-robots-tag'), null);
  const homeHtml = await homeRes.text();
  assert.ok(
    homeHtml.includes(
      '<meta name="google-site-verification" content="verify_tok_example_12345" />'
    ),
    'Homepage HTML should include google-site-verification meta tag'
  );
  assert.ok(homeHtml.includes('<link rel="canonical" href="https://layar-drama.xyz/" />'));
  assert.ok(homeHtml.includes('https://layar-drama.xyz/trending?page=2'));
  assert.ok(homeHtml.includes('https://layar-drama.xyz/latest?page=2'));

  // 2. GSC HTML verification file at root
  const gscFileRes = await fetch(`${base}/google1234567890abcdef.html`, {
    redirect: 'manual',
  });
  assert.equal(gscFileRes.status, 200);
  assert.match(gscFileRes.headers.get('content-type') || '', /text\/html/i);
  const gscFileBody = await gscFileRes.text();
  assert.equal(gscFileBody, 'google-site-verification: google1234567890abcdef.html');

  // 3. IndexNow key endpoint & status + robots.txt unharmed
  const indexNowFileRes = await fetch(`${base}/indexnowkey1234567890abcd.txt`, {
    redirect: 'manual',
  });
  assert.equal(indexNowFileRes.status, 200);
  assert.match(indexNowFileRes.headers.get('content-type') || '', /text\/plain/i);
  assert.equal(await indexNowFileRes.text(), 'indexnowkey1234567890abcd');

  const indexNowStatusRes = await fetch(`${base}/api/seo/indexnow/status`);
  assert.equal(indexNowStatusRes.status, 200);
  const indexNowStatusJson = (await indexNowStatusRes.json()) as Record<string, any>;
  assert.equal(indexNowStatusJson.ok, true);
  assert.equal(indexNowStatusJson.configured, true);
  assert.match(
    String(indexNowStatusJson.keyLocation || ''),
    /\/indexnowkey1234567890abcd\.txt$/
  );

  // 4. Internal SEO Status API & HTML page (works without DB + marked noindex)
  const seoStatusApiRes = await fetch(`${base}/api/seo/status`);
  assert.equal(seoStatusApiRes.status, 200);
  assert.match(seoStatusApiRes.headers.get('x-robots-tag') || '', /noindex/i);
  const seoStatusJson = (await seoStatusApiRes.json()) as Record<string, any>;
  assert.equal(seoStatusJson.ok, true);
  assert.equal(seoStatusJson.verification.googleMetaConfigured, true);
  assert.equal(seoStatusJson.verification.googleFileConfigured, true);
  assert.equal(seoStatusJson.verification.indexNowConfigured, true);
  assert.ok(seoStatusJson.sitemap.staticUrls > 0);
  assert.equal(typeof seoStatusJson.catalogAudit.missingTitleCount, 'number');
  assert.equal(typeof seoStatusJson.catalogAudit.missingRawDescriptionCount, 'number');
  assert.equal(typeof seoStatusJson.catalogAudit.duplicateCanonicalUrlCount, 'number');

  const seoStatusPageRes = await fetch(`${base}/seo-status`);
  assert.equal(seoStatusPageRes.status, 200);
  assert.match(seoStatusPageRes.headers.get('x-robots-tag') || '', /noindex/i);
  const seoStatusHtml = await seoStatusPageRes.text();
  assert.ok(seoStatusHtml.includes('<meta name="robots" content="noindex, nofollow" />'));
  assert.ok(seoStatusHtml.includes('Status SEO Internal'));

  // 5. robots.txt blocks /seo-status and preserves Sitemap line
  const robotsRes = await fetch(`${base}/robots.txt`);
  assert.equal(robotsRes.status, 200);
  const robotsTxt = await robotsRes.text();
  assert.ok(robotsTxt.includes('Disallow: /seo-status'));
  assert.ok(robotsTxt.includes('Sitemap: https://layar-drama.xyz/sitemap.xml'));

  // 6. With catalog seeded (160 items -> 3 pages at 72/page), paginated /trending?page=2 & /provider/dramaboxv2?page=2 keep self canonical & crawlable <a href> prev/next/page links
  _setDbPoolForTest(makeCatalogPool(160));
  clearPublicSsrPageCache();

  const trendingP2Res = await fetch(`${base}/trending?page=2`, { headers: botHeaders });
  assert.equal(trendingP2Res.status, 200);
  const trendingP2Html = await trendingP2Res.text();
  assert.ok(
    trendingP2Html.includes('<link rel="canonical" href="https://layar-drama.xyz/trending?page=2" />'),
    'Paginated trending?page=2 should have self-referencing canonical'
  );
  assert.ok(
    trendingP2Html.includes('<link rel="prev" href="https://layar-drama.xyz/trending" />'),
    'Paginated trending?page=2 should include rel="prev" link'
  );
  assert.ok(
    trendingP2Html.includes('<link rel="next" href="https://layar-drama.xyz/trending?page=3" />'),
    'Paginated trending?page=2 should include rel="next" link'
  );
  assert.ok(trendingP2Html.includes('aria-label="Paginasi Katalog"'));

  const providerP2Res = await fetch(`${base}/provider/dramaboxv2?page=2`, { headers: botHeaders });
  assert.equal(providerP2Res.status, 200);
  const providerP2Html = await providerP2Res.text();
  assert.ok(
    providerP2Html.includes('<link rel="canonical" href="https://layar-drama.xyz/provider/dramaboxv2?page=2" />'),
    'Paginated provider/dramaboxv2?page=2 should have self-referencing canonical'
  );
  assert.ok(
    providerP2Html.includes('<link rel="prev" href="https://layar-drama.xyz/provider/dramaboxv2" />'),
    'Paginated provider/dramaboxv2?page=2 should include rel="prev" link'
  );
  assert.ok(
    providerP2Html.includes('<link rel="next" href="https://layar-drama.xyz/provider/dramaboxv2?page=3" />'),
    'Paginated provider/dramaboxv2?page=2 should include rel="next" link'
  );
  assert.ok(providerP2Html.includes('aria-label="Paginasi Katalog"'));
});
