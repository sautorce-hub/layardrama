import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import type { AddressInfo } from 'node:net';

process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.ADMIN_PAYOUT_SECRET = 'test-admin-secret-seo-audit';
process.env.STREAM_SIGNING_SECRET = 'test-signing-secret-seo-audit';
process.env.SITE_URL = 'https://layar-drama.xyz';
delete process.env.DATABASE_URL;
process.env.MOLA_API_TOKEN = 'test-mola-token-seo-audit';

import { createServerApp } from '../server';
import {
  _setDbPoolForTest,
  isMovieMarkedUnavailable,
  markMovieAvailability,
  resolveDramaBySlugFromDb,
  upsertDramaCatalogBatchInDb,
} from '../server/db';
import {
  clearHomeCatalogCache,
  isCacheableMolaDetailOrEpisodePath,
} from '../server/homeCache';
import { getLk21Detail } from '../server/lk21Service';
import { notifyCatalogAdditionsToGoogle } from '../server/googleIndexing';
import {
  clearSitemapServiceCache,
  getDramaSitemapSliceBounds,
  getSitemapValidationReport,
  resolveCompliantVideoMeta,
} from '../server/sitemapService';
import {
  formatCanonicalDate,
  formatCanonicalTime,
  getCanonicalTimeZone,
} from '../src/i18n/helpers';
import { resolveProgrammaticLanding } from '../src/utils/programmaticSeo';
import {
  HOME_EDITORIAL_INTRO_ID,
  buildDescriptivePosterAlt,
  buildDramaSeoMetadata,
  buildUniqueIndonesianDetailSummary,
  cleanImageCaption,
  cleanSeoDescription,
  cleanSynopsis,
  generateMetadata,
  generateSitemapXml,
  generateUniqueMetaDescription,
  generateUniqueTitle,
  getDramaPath,
  getWatchPath,
  isPredominantlyEnglishDramaMetadata,
  mapGenreToIndonesian,
  resolveCanonicalDramaSlug,
} from '../src/utils/seo';
import {
  ApiHttpError,
  getActiveAppLanguage,
  isAbortedOrTransientProviderError,
  sanitizeProviderErrorMessage,
} from '../src/services/dramaProviders';

async function withTestServer<T>(
  upstreamHandler: (url: string) => Response | Promise<Response>,
  run: (baseUrl: string) => Promise<T>
): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (url.startsWith('http://127.0.0.1:') || url.startsWith('http://localhost:')) {
      return originalFetch(input, init);
    }
    if (url.startsWith('https://api.molatv.id/')) {
      return upstreamHandler(url);
    }
    return originalFetch(input, init);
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
    globalThis.fetch = originalFetch;
  }
}

function extractTagContent(html: string, regex: RegExp): string {
  const match = html.match(regex);
  return (match?.[1] || '').trim();
}

test('1. Broken 404 /movie/detail/... slugs are blocked from feeds, details, and /sitemap-part-1.xml', async () => {
  const kurokoSlug = 'kuroko-no-basket-saikou-no-present-desu-2015';
  const mariahSlug = 'mariah-carey-presente-mon-plus-beau-cadeau-de-noel-2017';
  const validSlug = 'valid-action-feature-2025';

  markMovieAvailability(kurokoSlug, true);
  markMovieAvailability(mariahSlug, true);
  markMovieAvailability(validSlug, true);

  await withTestServer(
    (url) => {
      if (url.includes('/api/lk21/detail')) {
        if (url.includes(kurokoSlug)) {
          return new Response(JSON.stringify({ error: 'Not found' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes(mariahSlug)) {
          return new Response(
            JSON.stringify({
              slug: mariahSlug,
              title: 'Movie Title',
              poster: '',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes(validSlug)) {
          return new Response(
            JSON.stringify({
              slug: validSlug,
              title: 'Valid Action Feature (2025)',
              poster: 'https://img.layar-drama.xyz/valid-action-2025.jpg',
              synopsis: 'An action-packed feature film verified 200 OK.',
              type: 'movie',
              rating: '8.1',
              providers: [{ name: 'VIP Stream', url: 'https://embed.layar-drama.xyz/v1' }],
              recommendations: [
                {
                  slug: kurokoSlug,
                  title: 'Kuroko Broken Recommendation',
                  poster: 'https://img.layar-drama.xyz/kuroko.jpg',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
      }

      if (url.includes('/api/lk21/episodes')) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/api/lk21/')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                slug: kurokoSlug,
                title: 'Kuroko Broken Feed Item',
                poster: 'https://img.layar-drama.xyz/kuroko.jpg',
              },
              {
                slug: validSlug,
                title: 'Valid Action Feature (2025)',
                poster: 'https://img.layar-drama.xyz/valid-action-2025.jpg',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async (base) => {
      // 1a. Both broken 404 & placeholder details return null/404 and get marked unavailable
      const kurokoRes = await fetch(`${base}/movie/detail/${kurokoSlug}`);
      assert.equal(kurokoRes.status, 404);
      assert.match(kurokoRes.headers.get('x-robots-tag') || '', /noindex/i);
      assert.equal(isMovieMarkedUnavailable(kurokoSlug), true);

      const mariahDetail = await getLk21Detail(() => 'test-token', mariahSlug, base);
      assert.equal(mariahDetail, null);
      assert.equal(isMovieMarkedUnavailable(mariahSlug), true);

      // 1b. Valid film still resolves 200 OK and filters out broken recommendations
      const validRes = await fetch(`${base}/movie/detail/${validSlug}`, {
        headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
      });
      assert.equal(validRes.status, 200);
      const validHtml = await validRes.text();
      assert.doesNotMatch(validHtml, new RegExp(kurokoSlug));
      assert.doesNotMatch(validHtml, /LegacyMirror|legacy-mirror/i);

      // 1c. LK21 feeds exclude unavailable 404 movies
      const latestRes = await fetch(`${base}/api/lk21/latest?page=1`);
      assert.equal(latestRes.status, 200);
      const latestJson = (await latestRes.json()) as {
        items?: Array<{ slug: string }>;
      };
      assert.ok(latestJson.items?.some((item) => item.slug === validSlug));
      assert.equal(
        latestJson.items?.some((item) => item.slug === kurokoSlug || item.slug === mariahSlug),
        false
      );

      // 1d. Sitemap excludes marked-unavailable / 404 movie slugs and old brand
      const sitemapRes = await fetch(`${base}/sitemap-part-1.xml`);
      assert.equal(sitemapRes.status, 200);
      const sitemapXml = await sitemapRes.text();
      assert.doesNotMatch(sitemapXml, new RegExp(kurokoSlug));
      assert.doesNotMatch(sitemapXml, new RegExp(mariahSlug));
      assert.doesNotMatch(sitemapXml, /LegacyMirror|legacy-mirror/i);
    }
  );
});

test('2. /genre/* and /tag/* have unique title, meta description, h1, intro, and self-referencing canonicals', async () => {
  for (const lang of ['id', 'en'] as const) {
    for (const slug of ['ceo', 'romance', 'hidden-heir']) {
      const genreCfg = resolveProgrammaticLanding(slug, 'genre', undefined, lang);
      const tagCfg = resolveProgrammaticLanding(slug, 'tag', undefined, lang);

      assert.notEqual(
        genreCfg.title,
        tagCfg.title,
        `${lang}:${slug} genre and tag titles must differ`
      );
      assert.notEqual(
        genreCfg.description,
        tagCfg.description,
        `${lang}:${slug} genre and tag descriptions must differ`
      );
      assert.notEqual(
        genreCfg.h1,
        tagCfg.h1,
        `${lang}:${slug} genre and tag h1 must differ`
      );
      assert.notEqual(
        genreCfg.intro,
        tagCfg.intro,
        `${lang}:${slug} genre and tag intro must differ`
      );
      assert.equal(genreCfg.canonicalPath, `/genre/${slug}`);
      assert.equal(tagCfg.canonicalPath, `/tag/${slug}`);
      assert.ok(genreCfg.relatedSlugs.every((item) => item.path.startsWith('/genre/')));
      assert.ok(tagCfg.relatedSlugs.every((item) => item.path.startsWith('/tag/')));
    }
  }

  await withTestServer(
    () =>
      new Response(
        JSON.stringify({
          data: {
            list: [
              {
                bookId: 'seo-ceo-1',
                bookName: 'Billionaire CEO Secret Contract',
                coverWap: 'https://img.layar-drama.xyz/seo-ceo-1.jpg',
                introduction: 'A CEO contract romance hit.',
                chapterCount: 60,
                tags: ['CEO', 'Romance'],
              },
              {
                bookId: 'seo-ceo-2',
                bookName: 'After the Vow Romance',
                coverWap: 'https://img.layar-drama.xyz/seo-ceo-2.jpg',
                introduction: 'Romantic drama full season.',
                chapterCount: 45,
                tags: ['Romance', 'Marriage'],
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      ),
    async (base) => {
      // Warm home catalog so SSR landing has sample titles
      await fetch(`${base}/api/home?lang=id&provider=All`);

      const [genreRes, tagRes] = await Promise.all([
        fetch(`${base}/genre/ceo?lang=id`, {
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }),
        fetch(`${base}/tag/ceo?lang=id`, {
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }),
      ]);

      assert.equal(genreRes.status, 200);
      assert.equal(tagRes.status, 200);
      const genreHtml = await genreRes.text();
      const tagHtml = await tagRes.text();

      const genreTitle = extractTagContent(genreHtml, /<title>([^<]+)<\/title>/i);
      const tagTitle = extractTagContent(tagHtml, /<title>([^<]+)<\/title>/i);
      const genreDesc = extractTagContent(
        genreHtml,
        /<meta\s+name="description"\s+content="([^"]+)"/i
      );
      const tagDesc = extractTagContent(
        tagHtml,
        /<meta\s+name="description"\s+content="([^"]+)"/i
      );
      const genreCanonical = extractTagContent(
        genreHtml,
        /<link\s+rel="canonical"\s+href="([^"]+)"/i
      );
      const tagCanonical = extractTagContent(
        tagHtml,
        /<link\s+rel="canonical"\s+href="([^"]+)"/i
      );

      assert.ok(genreTitle.length > 10 && tagTitle.length > 10);
      assert.notEqual(genreTitle, tagTitle);
      assert.ok(genreDesc.length > 20 && tagDesc.length > 20);
      assert.notEqual(genreDesc, tagDesc);
      assert.equal(genreCanonical, 'https://layar-drama.xyz/genre/ceo');
      assert.equal(tagCanonical, 'https://layar-drama.xyz/tag/ceo');
      assert.doesNotMatch(genreHtml, /LegacyMirror|legacy-mirror/i);
      assert.doesNotMatch(tagHtml, /LegacyMirror|legacy-mirror/i);

      // /api/seo/landing differentiates genre vs tag too
      const [apiGenreRes, apiTagRes] = await Promise.all([
        fetch(`${base}/api/seo/landing?basePath=genre&slug=ceo&lang=id`),
        fetch(`${base}/api/seo/landing?basePath=tag&slug=ceo&lang=id`),
      ]);
      assert.equal(apiGenreRes.status, 200);
      assert.equal(apiTagRes.status, 200);
      const apiGenre = (await apiGenreRes.json()) as {
        landing: { title: string; description: string; h1: string };
      };
      const apiTag = (await apiTagRes.json()) as {
        landing: { title: string; description: string; h1: string };
      };
      assert.notEqual(apiGenre.landing.title, apiTag.landing.title);
      assert.notEqual(apiGenre.landing.description, apiTag.landing.description);
      assert.notEqual(apiGenre.landing.h1, apiTag.landing.h1);
    }
  );
});

test('3. Detail API & /dramaboxv2/detail/* SSR use caching and fast timeout fallback without blocking', async () => {
  assert.equal(isCacheableMolaDetailOrEpisodePath('dramaboxv2/detail'), true);
  assert.equal(isCacheableMolaDetailOrEpisodePath('dramaboxv2/allepisode'), true);
  assert.equal(isCacheableMolaDetailOrEpisodePath('dramaboxv2/stream'), false);

  let detailUpstreamCalls = 0;
  let stallUpstreamDetail = false;

  await withTestServer(
    async (url) => {
      if (url.includes('/dramaboxv2/detail')) {
        detailUpstreamCalls += 1;
        if (stallUpstreamDetail) {
          await new Promise((resolve) => setTimeout(resolve, 3500));
        }
        return new Response(
          JSON.stringify({
            data: {
              bookId: 'fast-db-101',
              bookName: 'Fast Cached CEO Drama',
              coverWap: 'https://img.layar-drama.xyz/fast-db-101.jpg',
              introduction: 'Fast SSR detail cached payload.',
              chapterCount: 24,
              tags: ['CEO', 'Romance'],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/dramaboxv2/allepisode')) {
        return new Response(
          JSON.stringify({
            data: [
              { chapterIndex: 0, chapterId: 'ep-fast-1', title: 'Episode 1' },
              { chapterIndex: 1, chapterId: 'ep-fast-2', title: 'Episode 2' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/dramaboxv2/')) {
        return new Response(
          JSON.stringify({
            data: {
              list: [
                {
                  bookId: 'fast-db-101',
                  bookName: 'Fast Cached CEO Drama',
                  coverWap: 'https://img.layar-drama.xyz/fast-db-101.jpg',
                  introduction: 'Cached from home feed.',
                  chapterCount: 24,
                  tags: ['CEO', 'Romance'],
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ data: { list: [] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async (base) => {
      // 3a. Proxy /api/mola/dramaboxv2/detail caches repeated requests
      const firstApiRes = await fetch(
        `${base}/api/mola/dramaboxv2/detail?book_id=fast-db-101`
      );
      assert.equal(firstApiRes.status, 200);
      const callsAfterMiss = detailUpstreamCalls;
      assert.ok(callsAfterMiss >= 1);

      const secondApiRes = await fetch(
        `${base}/api/mola/dramaboxv2/detail?book_id=fast-db-101`
      );
      assert.equal(secondApiRes.status, 200);
      assert.equal(secondApiRes.headers.get('x-mola-cache'), 'HIT');
      assert.equal(detailUpstreamCalls, callsAfterMiss);

      // 3b. Warm home cache, then stall upstream detail (3.5s) -> SSR /dramaboxv2/detail/* falls back quickly
      await fetch(`${base}/api/home?lang=id&provider=All`);
      stallUpstreamDetail = true;
      const t0 = Date.now();
      const ssrSlowRes = await fetch(
        `${base}/dramaboxv2/detail/fast-cached-ceo-drama-fast-db-101`,
        {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
          },
        }
      );
      const elapsedMs = Date.now() - t0;
      assert.equal(ssrSlowRes.status, 200);
      assert.ok(
        elapsedMs < 2000,
        `SSR detail page should fast-fallback below 2000ms, took ${elapsedMs}ms`
      );
      const ssrHtml = await ssrSlowRes.text();
      assert.match(ssrHtml, /Fast Cached CEO Drama/i);
      assert.match(
        ssrHtml,
        /<link\s+rel="canonical"\s+href="https:\/\/layar-drama\.xyz\/dramaboxv2\/detail\/[^"]+"/i
      );
      assert.doesNotMatch(ssrHtml, /LegacyMirror|legacy-mirror/i);
    }
  );
});

test('4. Brand naming and WIB/UTC timezone formatting remain compliant', () => {
  assert.equal(getCanonicalTimeZone('id'), 'Asia/Jakarta');
  assert.equal(getCanonicalTimeZone('en'), 'UTC');
  assert.equal(getCanonicalTimeZone('vi'), 'UTC');

  const sampleDate = '2026-11-28T10:00:00.000Z';
  assert.match(formatCanonicalTime(sampleDate, 'id'), /\bWIB\b/);
  assert.match(formatCanonicalTime(sampleDate, 'en'), /\bUTC\b/);
  assert.match(formatCanonicalTime(sampleDate, 'ja'), /\bUTC\b/);
  assert.match(formatCanonicalDate(sampleDate, 'id'), /\bWIB\b/);
  assert.match(formatCanonicalDate(sampleDate, 'en'), /\bUTC\b/);
});

test('5. Clean canonical drama slugs omit ID suffixes across links, metadata, sitemaps, and return 301 from legacy ID-suffixed URLs', async () => {
  const sampleTitle = "The Mafia Boss's Unexpected Bride";
  const expectedCleanSlug = 'the-mafia-boss-s-unexpected-bride';

  assert.equal(
    resolveCanonicalDramaSlug({
      title: sampleTitle,
      slug: `${expectedCleanSlug}-dram-4429`,
      bookId: '4429',
      provider: 'DramaBoxV2',
    }),
    expectedCleanSlug
  );
  assert.equal(
    getDramaPath('4429', sampleTitle, 'DramaBoxV2', `${expectedCleanSlug}-dram-4429`),
    `/dramaboxv2/detail/${expectedCleanSlug}`
  );
  assert.equal(
    getWatchPath('4429', sampleTitle, 'DramaBoxV2', `${expectedCleanSlug}-dram-4429`, 3),
    `/dramaboxv2/watch/${expectedCleanSlug}?ep=3`
  );

  const sampleDrama = {
    bookId: '4429',
    title: sampleTitle,
    slug: `${expectedCleanSlug}-dram-4429`,
    cover: 'https://img.layar-drama.xyz/mafia-bride.jpg',
    description: 'An unexpected contract marriage with a powerful mafia boss.',
    chapterCount: 55,
    tags: ['Romance', 'CEO'],
    isVip: false,
    provider: 'DramaBoxV2' as const,
  };
  const seoMeta = buildDramaSeoMetadata(sampleDrama, 'https://layar-drama.xyz', 'en');
  assert.equal(
    seoMeta.canonicalUrl,
    `https://layar-drama.xyz/dramaboxv2/detail/${expectedCleanSlug}`
  );

  const xml = generateSitemapXml([sampleDrama], 'https://layar-drama.xyz');
  assert.ok(xml.includes(`https://layar-drama.xyz/dramaboxv2/detail/${expectedCleanSlug}</loc>`));
  assert.doesNotMatch(xml, /-dram-4429/);

  await withTestServer(
    async (url) => {
      if (url.includes('/dramaboxv2/allepisode')) {
        return new Response(
          JSON.stringify({
            data: [
              { chapterIndex: 0, chapterId: 'ep-mb-1', title: 'Episode 1' },
              { chapterIndex: 1, chapterId: 'ep-mb-2', title: 'Episode 2' },
              { chapterIndex: 2, chapterId: 'ep-mb-3', title: 'Episode 3' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/dramaboxv2/detail')) {
        if (!url.includes('4429')) {
          return new Response(JSON.stringify({ error: 'Not found' }), {
            status: 404,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            data: {
              bookId: '4429',
              bookName: sampleTitle,
              coverWap: 'https://img.layar-drama.xyz/mafia-bride.jpg',
              introduction: 'An unexpected contract marriage with a powerful mafia boss.',
              chapterCount: 55,
              tags: ['Romance', 'CEO'],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/dramaboxv2/search')) {
        if (url.includes('unknown')) {
          return new Response(JSON.stringify({ data: { list: [] } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }

      if (url.includes('/dramaboxv2/')) {
        return new Response(
          JSON.stringify({
            data: {
              list: [
                {
                  bookId: '4429',
                  bookName: sampleTitle,
                  slug: `${expectedCleanSlug}-dram-4429`,
                  coverWap: 'https://img.layar-drama.xyz/mafia-bride.jpg',
                  introduction: 'An unexpected contract marriage with a powerful mafia boss.',
                  chapterCount: 55,
                  tags: ['Romance', 'CEO'],
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(JSON.stringify({ data: { list: [] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async (base) => {
      // Warm home catalog & sitemap
      await fetch(`${base}/api/home?lang=en&provider=All`);

      // 5a. Legacy ID-suffixed detail URL returns 301 Permanent Redirect to clean URL
      const legacyDetailRes = await fetch(
        `${base}/dramaboxv2/detail/${expectedCleanSlug}-dram-4429`,
        {
          redirect: 'manual',
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }
      );
      assert.equal(legacyDetailRes.status, 301);
      assert.equal(
        legacyDetailRes.headers.get('location'),
        `/dramaboxv2/detail/${expectedCleanSlug}`
      );

      // 5b. Legacy ID-suffixed watch URL returns 301 Permanent Redirect to clean watch URL preserving ?ep=
      const legacyWatchRes = await fetch(
        `${base}/dramaboxv2/watch/${expectedCleanSlug}-dram-4429?ep=3`,
        {
          redirect: 'manual',
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }
      );
      assert.equal(legacyWatchRes.status, 301);
      assert.equal(
        legacyWatchRes.headers.get('location'),
        `/dramaboxv2/watch/${expectedCleanSlug}?ep=3`
      );

      // 5c. Even an uncached legacy -dram-9999 URL redirects 301 to clean slug
      const uncachedLegacyRes = await fetch(
        `${base}/dramaboxv2/detail/unknown-legacy-title-dram-9999`,
        { redirect: 'manual' }
      );
      assert.equal(uncachedLegacyRes.status, 301);
      assert.equal(
        uncachedLegacyRes.headers.get('location'),
        '/dramaboxv2/detail/unknown-legacy-title'
      );

      // 5d. Clean detail and watch pages render 200 OK with clean canonical & og:url (no ID suffix)
      const cleanDetailRes = await fetch(
        `${base}/dramaboxv2/detail/${expectedCleanSlug}`,
        {
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }
      );
      assert.equal(cleanDetailRes.status, 200);
      const cleanDetailHtml = await cleanDetailRes.text();
      assert.equal(
        extractTagContent(cleanDetailHtml, /<link\s+rel="canonical"\s+href="([^"]+)"/i),
        `https://layar-drama.xyz/dramaboxv2/detail/${expectedCleanSlug}`
      );
      assert.equal(
        extractTagContent(cleanDetailHtml, /<meta\s+property="og:url"\s+content="([^"]+)"/i),
        `https://layar-drama.xyz/dramaboxv2/detail/${expectedCleanSlug}`
      );
      assert.doesNotMatch(cleanDetailHtml, /-dram-4429/);

      const cleanWatchRes = await fetch(
        `${base}/dramaboxv2/watch/${expectedCleanSlug}?ep=3`,
        {
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }
      );
      assert.equal(cleanWatchRes.status, 200);
      assert.match(cleanWatchRes.headers.get('x-robots-tag') || '', /noindex,\s*nofollow/i);
      const cleanWatchHtml = await cleanWatchRes.text();
      assert.equal(
        extractTagContent(cleanWatchHtml, /<link\s+rel="canonical"\s+href="([^"]+)"/i),
        `https://layar-drama.xyz/dramaboxv2/detail/${expectedCleanSlug}`
      );
      assert.equal(
        extractTagContent(cleanWatchHtml, /<meta\s+property="og:url"\s+content="([^"]+)"/i),
        `https://layar-drama.xyz/dramaboxv2/detail/${expectedCleanSlug}`
      );
      assert.match(
        cleanWatchHtml,
        /<meta\s+name="robots"\s+content="noindex,\s*nofollow"/i
      );
      assert.doesNotMatch(cleanWatchHtml, /-dram-4429/);

      // Ep 1 watch page canonicalizes to the drama detail URL (preventing Ep 1 duplicate indexing)
      const ep1WatchRes = await fetch(
        `${base}/dramaboxv2/watch/${expectedCleanSlug}`,
        {
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }
      );
      assert.equal(ep1WatchRes.status, 200);
      const ep1WatchHtml = await ep1WatchRes.text();
      assert.equal(
        extractTagContent(ep1WatchHtml, /<link\s+rel="canonical"\s+href="([^"]+)"/i),
        `https://layar-drama.xyz/dramaboxv2/detail/${expectedCleanSlug}`
      );

      // 5e. /sitemaps/dramas-1.xml and legacy /sitemap-part-1.xml emit clean detail slug without ID suffix and zero watch URLs
      const [sitemapRes, dramas1Res] = await Promise.all([
        fetch(`${base}/sitemap-part-1.xml`),
        fetch(`${base}/sitemaps/dramas-1.xml`),
      ]);
      assert.equal(sitemapRes.status, 200);
      assert.equal(dramas1Res.status, 200);
      const sitemapXml = await sitemapRes.text();
      const dramas1Xml = await dramas1Res.text();
      assert.ok(
        sitemapXml.includes(
          `https://layar-drama.xyz/dramaboxv2/detail/${expectedCleanSlug}</loc>`
        )
      );
      assert.ok(
        dramas1Xml.includes(
          `https://layar-drama.xyz/dramaboxv2/detail/${expectedCleanSlug}</loc>`
        )
      );
      assert.doesNotMatch(dramas1Xml, /\/watch\/|\?ep=/i);
      assert.doesNotMatch(sitemapXml, /-dram-4429/);
      assert.doesNotMatch(dramas1Xml, /-dram-4429/);
    }
  );
});

test('6. Genuine identical-title collision gets -2 only on conflict while legacy -dram-XXXX DB slugs self-heal', async (t) => {
  type CatalogRow = {
    drama_id: string;
    provider: string;
    slug: string;
    title: string;
    description: string;
    cover: string;
    chapter_count: number;
    genres: string[];
    status: string;
    popularity_score: number;
    rating: number;
    play_count: string | null;
    is_vip: boolean;
    drama_json: Record<string, unknown>;
  };

  const rows = new Map<string, CatalogRow>([
    [
      'DramaBoxV2:4429',
      {
        drama_id: '4429',
        provider: 'DramaBoxV2',
        slug: 'the-mafia-boss-s-unexpected-bride-dram-4429',
        title: "The Mafia Boss's Unexpected Bride",
        description: 'Legacy stored row.',
        cover: 'https://img.layar-drama.xyz/4429.jpg',
        chapter_count: 40,
        genres: ['Romance'],
        status: 'Completed',
        popularity_score: 900000,
        rating: 4.8,
        play_count: '900K',
        is_vip: false,
        drama_json: {
          bookId: '4429',
          provider: 'DramaBoxV2',
          title: "The Mafia Boss's Unexpected Bride",
          slug: 'the-mafia-boss-s-unexpected-bride-dram-4429',
          cover: 'https://img.layar-drama.xyz/4429.jpg',
          description: 'Legacy stored row.',
          chapterCount: 40,
          tags: ['Romance'],
        },
      },
    ],
  ]);

  const mockPool: any = {
    query: async (sql: string, params: any[] = []) => {
      if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|SELECT 1/i.test(sql)) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('SELECT chapter_count, slug FROM drama_catalog')) {
        const key = `${params[1]}:${params[0]}`;
        const hit = rows.get(key);
        return {
          rows: hit ? [{ chapter_count: hit.chapter_count, slug: hit.slug }] : [],
          rowCount: hit ? 1 : 0,
        };
      }
      if (sql.includes('SELECT drama_id, provider FROM drama_catalog WHERE LOWER(slug) = $1')) {
        const target = String(params[0] || '').toLowerCase();
        const hit = Array.from(rows.values()).find((r) => r.slug.toLowerCase() === target);
        return {
          rows: hit ? [{ drama_id: hit.drama_id, provider: hit.provider }] : [],
          rowCount: hit ? 1 : 0,
        };
      }
      if (sql.includes('INSERT INTO drama_catalog')) {
        const [
          dramaId,
          provider,
          slug,
          title,
          description,
          cover,
          chapterCount,
          genres,
          status,
          popularityScore,
          rating,
          playCount,
          isVip,
          dramaJsonStr,
        ] = params;
        const key = `${provider}:${dramaId}`;
        const prev = rows.get(key);
        const parsedJson = JSON.parse(String(dramaJsonStr)) as Record<string, unknown>;
        parsedJson.slug = slug;
        rows.set(key, {
          drama_id: dramaId,
          provider,
          slug,
          title,
          description,
          cover,
          chapter_count: Math.max(prev?.chapter_count || 0, Number(chapterCount) || 1),
          genres,
          status,
          popularity_score: Math.max(prev?.popularity_score || 0, Number(popularityScore) || 0),
          rating: Number(rating) || 4.8,
          play_count: playCount,
          is_vip: Boolean(isVip),
          drama_json: parsedJson,
        });
        return {
          rows: [{ slug, chapter_count: chapterCount, was_inserted: !prev }],
          rowCount: 1,
        };
      }
      if (sql.includes('WHERE (LOWER(slug) = ANY($1::text[]) OR drama_id = $2)')) {
        const candidates = (params[0] as string[]).map((s) => s.toLowerCase());
        const rawId = String(params[1] || '');
        const hit = Array.from(rows.values()).find(
          (r) => candidates.includes(r.slug.toLowerCase()) || r.drama_id === rawId
        );
        return { rows: hit ? [hit] : [], rowCount: hit ? 1 : 0 };
      }
      return { rows: [], rowCount: 0 };
    },
    connect: async () => ({
      query: async (sql: string, params?: any[]) => mockPool.query(sql, params),
      release: () => {},
    }),
  };

  _setDbPoolForTest(mockPool);
  t.after(() => {
    _setDbPoolForTest(null);
  });

  await upsertDramaCatalogBatchInDb([
    {
      dramaId: '4429',
      provider: 'DramaBoxV2',
      slug: 'the-mafia-boss-s-unexpected-bride',
      title: "The Mafia Boss's Unexpected Bride",
      description: 'Original DramaBoxV2 hit.',
      cover: 'https://img.layar-drama.xyz/4429.jpg',
      chapterCount: 50,
      genres: ['Romance'],
      status: 'Completed',
      popularityScore: 950000,
      rating: 4.9,
      isVip: false,
      dramaJson: {
        bookId: '4429',
        provider: 'DramaBoxV2',
        title: "The Mafia Boss's Unexpected Bride",
        cover: 'https://img.layar-drama.xyz/4429.jpg',
        description: 'Original DramaBoxV2 hit.',
        chapterCount: 50,
        tags: ['Romance'],
      },
    },
    {
      dramaId: '9981',
      provider: 'NetShort',
      slug: 'the-mafia-boss-s-unexpected-bride',
      title: "The Mafia Boss's Unexpected Bride",
      description: 'Second distinct drama sharing identical title.',
      cover: 'https://img.layar-drama.xyz/9981.jpg',
      chapterCount: 30,
      genres: ['Romance'],
      status: 'Completed',
      popularityScore: 700000,
      rating: 4.7,
      isVip: false,
      dramaJson: {
        bookId: '9981',
        provider: 'NetShort',
        title: "The Mafia Boss's Unexpected Bride",
        cover: 'https://img.layar-drama.xyz/9981.jpg',
        description: 'Second distinct drama sharing identical title.',
        chapterCount: 30,
        tags: ['Romance'],
      },
    },
  ]);

  assert.equal(
    rows.get('DramaBoxV2:4429')?.slug,
    'the-mafia-boss-s-unexpected-bride'
  );
  assert.equal(
    rows.get('NetShort:9981')?.slug,
    'the-mafia-boss-s-unexpected-bride-2'
  );

  const resolvedFromLegacy = await resolveDramaBySlugFromDb(
    'the-mafia-boss-s-unexpected-bride-dram-4429',
    'DramaBoxV2'
  );
  assert.equal(resolvedFromLegacy?.dramaId, '4429');
  assert.equal(resolvedFromLegacy?.slug, 'the-mafia-boss-s-unexpected-bride');
});

test('7. Drama detail title-first SEO, OpenGraph/Twitter tags, and /genre vs /tag keyword differentiation', async () => {
  const idDetail = generateMetadata({
    page: 'drama',
    lang: 'id',
    pathname: '/dramaboxv2/detail/pewaris-kopi-malam',
    title: 'Pewaris Kopi Malam',
    description:
      'Pewaris muda menyamar sebagai barista demi mengungkap pengkhianatan keluarga.',
    providerName: 'DramaBoxV2',
    episodeCount: 68,
    tags: ['Romance', 'CEO'],
    image: 'https://img.layar-drama.xyz/pewaris-kopi.jpg',
  });
  assert.equal(idDetail.title, 'Pewaris Kopi Malam | LayarDrama');
  assert.ok(!idDetail.title.includes('...'));
  assert.equal(
    idDetail.description,
    'Pewaris muda menyamar sebagai barista demi mengungkap pengkhianatan keluarga.'
  );
  assert.ok(idDetail.description.length <= 160);
  assert.match(idDetail.keywords, /Sinopsis Pewaris Kopi Malam/i);
  assert.doesNotMatch(idDetail.keywords, /Sub Indo/i);
  assert.equal(
    idDetail.canonicalUrl,
    'https://layar-drama.xyz/dramaboxv2/detail/pewaris-kopi-malam'
  );
  assert.equal(idDetail.openGraph.url, idDetail.canonicalUrl);
  assert.ok(idDetail.openGraph.image.includes('pewaris-kopi.jpg'));

  const enDetail = buildDramaSeoMetadata(
    {
      bookId: '4429',
      title: "The Mafia Boss's Unexpected Bride",
      slug: 'the-mafia-boss-s-unexpected-bride',
      cover: 'https://img.layar-drama.xyz/mafia-bride.jpg',
      description: 'An unexpected contract marriage with a powerful mafia boss.',
      chapterCount: 55,
      tags: ['Romance', 'CEO'],
      isVip: false,
      provider: 'DramaBoxV2',
    },
    'https://layar-drama.xyz',
    'en'
  );
  assert.equal(enDetail.title, "The Mafia Boss's Unexpected Bride | LayarDrama");
  assert.ok(!enDetail.title.includes('...'));
  assert.equal(
    enDetail.description,
    'An unexpected contract marriage with a powerful mafia boss.'
  );
  assert.ok(enDetail.description.length <= 160);
  assert.match(enDetail.keywords, /The Mafia Boss's Unexpected Bride/i);

  // /genre/* vs /tag/* differentiation across ID & EN
  for (const lang of ['id', 'en'] as const) {
    const g = resolveProgrammaticLanding('ceo', 'genre', undefined, lang);
    const tg = resolveProgrammaticLanding('ceo', 'tag', undefined, lang);
    assert.notEqual(g.keywords, tg.keywords);
    assert.notEqual(g.title, tg.title);
    assert.notEqual(g.description, tg.description);
    assert.notEqual(g.h1, tg.h1);
    assert.notEqual(g.intro, tg.intro);
    assert.ok(!g.description.endsWith('...') || g.description.length <= 160);
    assert.ok(!tg.description.endsWith('...') || tg.description.length <= 160);
    if (lang === 'id') {
      assert.doesNotMatch(tg.intro, /\bacross\b/i);
      assert.doesNotMatch(g.h1, /\bBest CEO Vertical\b/i);
      assert.match(g.keywords, /genre CEO/i);
      assert.match(tg.keywords, /trope|topik/i);
    } else {
      assert.match(g.keywords, /genre/i);
      assert.match(tg.keywords, /trope|tag/i);
    }
  }

  // Full SSR detail & programmatic HTML check
  await withTestServer(
    (url) => {
      if (url.includes('/dramaboxv2/detail')) {
        return new Response(
          JSON.stringify({
            data: {
              bookId: '8821',
              bookName: 'Rahasia Pewaris Restoran',
              coverWap: 'https://img.layar-drama.xyz/rahasia-pewaris.jpg',
              introduction: 'Koki jenius menyembunyikan identitas aslinya dari keluarga.',
              chapterCount: 48,
              tags: ['Romance', 'Family'],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/dramaboxv2/allepisode')) {
        return new Response(
          JSON.stringify({
            data: [{ chapterIndex: 0, chapterId: 'ep-rp-1', title: 'Episode 1' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/dramaboxv2/')) {
        return new Response(
          JSON.stringify({
            data: {
              list: [
                {
                  bookId: '8821',
                  bookName: 'Rahasia Pewaris Restoran',
                  coverWap: 'https://img.layar-drama.xyz/rahasia-pewaris.jpg',
                  introduction: 'Koki jenius menyembunyikan identitas aslinya dari keluarga.',
                  chapterCount: 48,
                  tags: ['Romance', 'Family'],
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ data: { list: [] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async (base) => {
      await fetch(`${base}/api/home?lang=id&provider=All`);
      const [detailRes, genreRes, tagRes] = await Promise.all([
        fetch(`${base}/dramaboxv2/detail/rahasia-pewaris-restoran?lang=id`, {
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }),
        fetch(`${base}/genre/romance?lang=id`, {
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }),
        fetch(`${base}/tag/romance?lang=id`, {
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        }),
      ]);

      assert.equal(detailRes.status, 200);
      const detailHtml = await detailRes.text();
      const ssrTitle = extractTagContent(detailHtml, /<title>([^<]+)<\/title>/i);
      const ssrDesc = extractTagContent(
        detailHtml,
        /<meta\s+name="description"\s+content="([^"]+)"/i
      );
      const ssrKeywords = extractTagContent(
        detailHtml,
        /<meta\s+name="keywords"\s+content="([^"]+)"/i
      );
      const ssrOgImage = extractTagContent(
        detailHtml,
        /<meta\s+property="og:image"\s+content="([^"]+)"/i
      );
      const ssrOgUrl = extractTagContent(
        detailHtml,
        /<meta\s+property="og:url"\s+content="([^"]+)"/i
      );
      const ssrCanonical = extractTagContent(
        detailHtml,
        /<link\s+rel="canonical"\s+href="([^"]+)"/i
      );

      assert.equal(
        ssrTitle,
        'Rahasia Pewaris Restoran | LayarDrama'
      );
      assert.ok(ssrDesc.startsWith('Koki jenius menyembunyikan identitas aslinya'));
      assert.doesNotMatch(ssrKeywords, /Sub Indo/i);
      assert.equal(
        ssrCanonical,
        'https://layar-drama.xyz/dramaboxv2/detail/rahasia-pewaris-restoran'
      );
      assert.equal(ssrOgUrl, ssrCanonical);
      assert.ok(ssrOgImage.includes('rahasia-pewaris.jpg'));
      assert.doesNotMatch(detailHtml, /LegacyMirror|legacy-mirror/i);

      const genreHtml = await genreRes.text();
      const tagHtml = await tagRes.text();
      assert.match(
        genreHtml,
        /<meta\s+name="twitter:url"\s+content="https:\/\/layar-drama\.xyz\/genre\/romance"/i
      );
      assert.match(
        tagHtml,
        /<meta\s+name="twitter:url"\s+content="https:\/\/layar-drama\.xyz\/tag\/romance"/i
      );
      const genreKeywords = extractTagContent(
        genreHtml,
        /<meta\s+name="keywords"\s+content="([^"]+)"/i
      );
      const tagKeywords = extractTagContent(
        tagHtml,
        /<meta\s+name="keywords"\s+content="([^"]+)"/i
      );
      assert.notEqual(genreKeywords, tagKeywords);
      assert.doesNotMatch(genreHtml, /LegacyMirror|legacy-mirror/i);
      assert.doesNotMatch(tagHtml, /LegacyMirror|legacy-mirror/i);
    }
  );
});

test('8. Mixed ID+EN keywords & meta on Drama Detail, Home, /genre/* vs /tag/*, and WIB/UTC timezone rules', () => {
  // Compact title gets full bilingual detail keywords under 74 chars without ellipsis
  const compactId = generateMetadata({
    page: 'drama',
    lang: 'id',
    pathname: '/dramaboxv2/detail/kopi-malam',
    title: 'Kopi Malam',
    description: 'Barista muda memikat CEO dingin.',
    providerName: 'DramaBoxV2',
    episodeCount: 40,
    tags: ['Romance', 'CEO'],
    image: 'https://img.layar-drama.xyz/kopi-malam.jpg',
  });
  assert.equal(compactId.title, 'Kopi Malam | LayarDrama');
  assert.ok(compactId.title.length <= 65);
  assert.ok(!compactId.title.includes('...'));
  assert.equal(compactId.description, 'Barista muda memikat CEO dingin.');
  assert.ok(compactId.description.length <= 160);
  assert.match(compactId.keywords, /Nonton Kopi Malam Online/i);
  assert.match(compactId.keywords, /Sinopsis Kopi Malam/i);
  assert.equal(compactId.twitter.card, 'summary_large_image');
  assert.equal(compactId.twitter.title, compactId.title);
  assert.equal(compactId.twitter.description, compactId.description);
  assert.ok(compactId.twitter.image.includes('kopi-malam.jpg'));

  const compactEn = generateMetadata({
    page: 'drama',
    lang: 'en',
    pathname: '/dramaboxv2/detail/hidden-wife',
    title: 'Hidden Wife',
    description: 'A secret bride enters a billionaire household.',
    providerName: 'DramaBoxV2',
    episodeCount: 52,
    tags: ['Romance'],
    image: 'https://img.layar-drama.xyz/hidden-wife.jpg',
  });
  assert.equal(compactEn.title, 'Hidden Wife | LayarDrama');
  assert.ok(compactEn.title.length <= 65);
  assert.ok(!compactEn.title.includes('...'));
  assert.equal(compactEn.description, 'A secret bride enters a billionaire household.');
  assert.ok(compactEn.description.length <= 160);
  assert.match(compactEn.keywords, /Watch Hidden Wife Online/i);
  assert.match(compactEn.keywords, /Hidden Wife Synopsis/i);
  assert.equal(compactEn.openGraph.url, 'https://layar-drama.xyz/dramaboxv2/detail/hidden-wife');

  // Home mixed ID+EN keywords
  const homeId = generateMetadata({ page: 'home', lang: 'id', pathname: '/' });
  const homeEn = generateMetadata({ page: 'home', lang: 'en', pathname: '/' });
  assert.match(homeId.keywords, /Short Drama Sub Indo/i);
  assert.match(homeId.keywords, /Nonton Online Full Episode/i);
  assert.match(homeEn.keywords, /Drama Pendek Sub Indo/i);
  assert.match(homeEn.keywords, /Watch Short Drama Online/i);

  // /genre/* vs /tag/* mixed ID+EN differentiation
  const genreId = resolveProgrammaticLanding('romance', 'genre', undefined, 'id');
  const tagId = resolveProgrammaticLanding('romance', 'tag', undefined, 'id');
  assert.match(genreId.keywords, /katalog utama genre Romance/i);
  assert.match(genreId.keywords, /nonton online drama pendek genre Romance/i);
  assert.match(genreId.keywords, /short drama Romance full episode/i);
  assert.match(tagId.keywords, /tag #Romance/i);
  assert.match(tagId.keywords, /nonton online trope Romance full episode/i);
  assert.match(tagId.keywords, /Romance short drama trope playlist/i);
  assert.notEqual(genreId.title, tagId.title);
  assert.notEqual(genreId.description, tagId.description);

  const genreEn = resolveProgrammaticLanding('revenge', 'genre', undefined, 'en');
  const tagEn = resolveProgrammaticLanding('revenge', 'tag', undefined, 'en');
  assert.match(genreEn.keywords, /Revenge genre directory/i);
  assert.match(genreEn.keywords, /drama pendek genre Revenge sub Indo/i);
  assert.match(tagEn.keywords, /#Revenge tag/i);
  assert.match(tagEn.keywords, /tema drama pendek Revenge sub Indo/i);
  assert.notEqual(genreEn.title, tagEn.title);
  assert.notEqual(genreEn.description, tagEn.description);

  // Canonical timezone check (WIB for id, UTC for en and others)
  const sampleDate = new Date('2026-11-28T10:30:00Z');
  assert.equal(getCanonicalTimeZone('id'), 'Asia/Jakarta');
  assert.equal(getCanonicalTimeZone('en'), 'UTC');
  assert.equal(getCanonicalTimeZone('ja'), 'UTC');
  assert.match(formatCanonicalTime(sampleDate, 'id'), /WIB$/);
  assert.match(formatCanonicalTime(sampleDate, 'en'), /UTC$/);
  assert.match(formatCanonicalTime(sampleDate, 'ja'), /UTC$/);
  assert.match(formatCanonicalDate(sampleDate, 'id'), /2026/);

  // Fallback description (no synopsis) + invalid poster safeguard
  const fallbackId = buildDramaSeoMetadata(
    {
      bookId: '9912',
      title: 'Pewaris Kopi Malam',
      slug: 'pewaris-kopi-malam',
      cover: 'null',
      description: '',
      chapterCount: 68,
      tags: ['Romance'],
      isVip: false,
      provider: 'DramaBoxV2',
    },
    'https://layar-drama.xyz',
    'id'
  );
  assert.match(
    fallbackId.description,
    /^Pewaris Kopi Malam — tayangan DramaBox V2, 68 episode, genre Romance\./
  );
  assert.doesNotMatch(fallbackId.description, /subtitle Indonesia/i);
  assert.equal(fallbackId.image, '');
  assert.equal(fallbackId.openGraph.image, 'https://layar-drama.xyz/og-image.jpg');
  assert.equal(fallbackId.openGraph.images.length, 1);
  assert.equal(fallbackId.openGraph.images[0]?.url, 'https://layar-drama.xyz/og-image.jpg');
  assert.equal(fallbackId.twitter.image, 'https://layar-drama.xyz/og-image.jpg');
});

test('9. Compact sitemap /sitemap.xml (2-5 children), /sitemaps/static.xml, and /sitemaps/dramas-1.xml emit valid detail-only XML, clean robots rules, and XML 404s for deprecated v2 routes', async () => {
  await withTestServer(
    (url) => {
      if (url.includes('/api/dramaboxv2/ranking')) {
        return new Response(
          JSON.stringify({
            books: [
              {
                bookId: '7771',
                bookName: 'Cinta Espresso Tengah Malam',
                cover: 'https://img.layar-drama.xyz/7771.jpg',
                chapterCount: 55,
              },
              {
                bookId: '7772',
                bookName: 'Cinta Espresso Tengah Malam',
                cover: 'https://img.layar-drama.xyz/7772.jpg',
                chapterCount: 55,
              },
              {
                bookId: '7773',
                bookName: 'Invalid Legacy MolaTV',
                cover: 'https://img.layar-drama.xyz/7773.jpg',
                chapterCount: 20,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/lk21/') || url.includes('/api/lookseries/')) {
        // Simulate upstream 500 error so sitemap must stay fast and resilient
        return new Response(JSON.stringify({ error: 'Upstream unavailable' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async (base) => {
      const startMs = Date.now();
      const [indexRes, aliasRes, staticRes, dramas1Res, part1Res, pages1Res, robotsRes] =
        await Promise.all([
          fetch(`${base}/sitemap.xml`),
          fetch(`${base}/sitemap_index.xml`),
          fetch(`${base}/sitemaps/static.xml`),
          fetch(`${base}/sitemaps/dramas-1.xml`),
          fetch(`${base}/sitemap-part-1.xml`),
          fetch(`${base}/sitemaps/pages-1.xml`),
          fetch(`${base}/robots.txt`),
        ]);
      const elapsedMs = Date.now() - startMs;
      assert.ok(elapsedMs < 5000, `Sitemap cold response took too long: ${elapsedMs}ms`);

      for (const r of [indexRes, aliasRes, staticRes, dramas1Res, part1Res, pages1Res]) {
        assert.equal(r.status, 200);
        assert.match(r.headers.get('content-type') || '', /^application\/xml;\s*charset=utf-8$/i);
        assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
        assert.match(r.headers.get('cache-control') || '', /public,\s*max-age=/i);
      }

      const robotsTxt = await robotsRes.text();
      assert.match(robotsTxt, /Allow:\s*\/\*\/detail\//);
      assert.match(robotsTxt, /Allow:\s*\/sitemap\.xml/);
      assert.match(robotsTxt, /Allow:\s*\/sitemaps\//);
      assert.match(robotsTxt, /Allow:\s*\/api\/og/);
      assert.match(robotsTxt, /Disallow:\s*\/\*\/watch\//);
      assert.match(robotsTxt, /Disallow:\s*\/watch\//);
      assert.match(robotsTxt, /Disallow:\s*\/account/);
      assert.match(robotsTxt, /Disallow:\s*\/dashboard/);
      assert.match(robotsTxt, /Disallow:\s*\/watchlist/);
      assert.match(robotsTxt, /Disallow:\s*\/_serverFn\//);
      assert.match(robotsTxt, /Disallow:\s*\/api\//);
      assert.match(robotsTxt.trim(), /Sitemap:\s*https:\/\/layar-drama\.xyz\/sitemap\.xml$/);

      const indexXml = await indexRes.text();
      assert.ok(indexXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
      assert.match(indexXml, /<sitemapindex\s+xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
      const indexLocs = Array.from(indexXml.matchAll(/<loc>([^<]+)<\/loc>/g)).map((m) => m[1]);
      assert.equal(indexLocs.length, 5, `Index must always list 5 sitemaps (static + dramas-1..4), got ${indexLocs.length}`);
      assert.deepEqual(indexLocs, [
        'https://layar-drama.xyz/sitemaps/static.xml',
        'https://layar-drama.xyz/sitemaps/dramas-1.xml',
        'https://layar-drama.xyz/sitemaps/dramas-2.xml',
        'https://layar-drama.xyz/sitemaps/dramas-3.xml',
        'https://layar-drama.xyz/sitemaps/dramas-4.xml',
      ]);
      assert.match(indexXml, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);
      assert.doesNotMatch(indexXml, /\/sitemaps\/v2\//);
      assert.doesNotMatch(indexXml, /<html|<!doctype/i);

      // Verify dramas-2..4.xml also always return HTTP 200 valid XML <urlset> on small catalogs
      const extraXmls: string[] = [];
      for (const extraPart of [2, 3, 4]) {
        const extraRes = await fetch(`${base}/sitemaps/dramas-${extraPart}.xml`);
        assert.equal(extraRes.status, 200, `/sitemaps/dramas-${extraPart}.xml must return 200`);
        assert.match(
          extraRes.headers.get('content-type') || '',
          /^application\/xml;\s*charset=utf-8$/i
        );
        const extraXml = await extraRes.text();
        assert.ok(extraXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
        assert.match(extraXml, /<urlset\s+xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/);
        extraXmls.push(extraXml);
      }

      const staticXml = await staticRes.text();
      assert.ok(staticXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
      assert.match(staticXml, /<urlset\s+xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
      assert.doesNotMatch(staticXml, /<html|<!doctype/i);
      assert.doesNotMatch(staticXml, /LegacyMirror|legacy-mirror|old-legacy-mirror\.example|KanoDrama|HouseDrama/i);
      assert.doesNotMatch(
        staticXml,
        /\/(?:featured|anime|account|dashboard|watchlist|tg|telegram|spin|rewards|referral)<\/loc>/i
      );
      assert.doesNotMatch(staticXml, /\/tag\/series<\/loc>/i);
      for (const pubRoute of ['/', '/explore', '/trending', '/latest', '/movies', '/providers', '/vip']) {
        assert.ok(staticXml.includes(`<loc>https://layar-drama.xyz${pubRoute}</loc>`), `static.xml missing ${pubRoute}`);
      }
      const staticBlocks = staticXml.match(/<url>[\s\S]*?<\/url>/g) || [];
      const findStaticBlock = (path: string) =>
        staticBlocks.find((b) => b.includes(`<loc>https://layar-drama.xyz${path}</loc>`)) || '';
      const homeBlock = findStaticBlock('/');
      assert.ok(homeBlock.includes('<priority>1.0</priority>'));
      assert.ok(homeBlock.includes('<changefreq>daily</changefreq>'));
      for (const hubRoute of ['/explore', '/trending', '/latest', '/movies']) {
        const hubBlock = findStaticBlock(hubRoute);
        assert.ok(hubBlock.includes('<priority>0.8</priority>'), `${hubRoute} should have priority 0.8`);
        assert.ok(hubBlock.includes('<changefreq>daily</changefreq>'), `${hubRoute} should have changefreq daily`);
      }
      assert.match(robotsTxt, /Disallow:\s*\/tg/);
      assert.match(robotsTxt, /Disallow:\s*\/spin/);
      assert.match(robotsTxt, /Disallow:\s*\/referral/);
      assert.match(robotsTxt, /Disallow:\s*\/\*?\?ref=\*/);
      assert.match(robotsTxt, /Disallow:\s*\/\*?\?ep=\*/);
      assert.match(robotsTxt, /Disallow:\s*\/\*?\?q=\*/);

      const staticLocs = Array.from(staticXml.matchAll(/<loc>([^<]+)<\/loc>/g)).map((m) => m[1]);
      assert.ok(staticLocs.length >= 20, `Expected core static sitemap entries, got ${staticLocs.length}`);
      assert.equal(new Set(staticLocs).size, staticLocs.length, 'Static sitemap <loc> entries must be unique');
      for (const loc of staticLocs) {
        assert.ok(loc.startsWith('https://layar-drama.xyz/'), `Unexpected origin in static loc: ${loc}`);
        assert.doesNotMatch(loc, /\s|\?|#|\/watch\//);
      }

      const dramas1Xml = await dramas1Res.text();
      const allDramasXml = [dramas1Xml, ...extraXmls].join('\n');
      assert.ok(dramas1Xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
      assert.match(allDramasXml, /xmlns:image="http:\/\/www\.google\.com\/schemas\/sitemap-image\/1\.1"/);
      assert.ok(allDramasXml.includes('<image:image>'));
      assert.ok(allDramasXml.includes('<image:loc>https://img.layar-drama.xyz/7771.jpg</image:loc>'));
      assert.doesNotMatch(allDramasXml, /\/api\/proxy|og-image\.jpg|test-mola-token-seo-audit/i);
      assert.doesNotMatch(allDramasXml, /LegacyMirror|legacy-mirror|old-legacy-mirror\.example/i);
      assert.doesNotMatch(allDramasXml, /-dram-\d+<\/loc>/i);
      assert.doesNotMatch(allDramasXml, /\/watch\/|\?ep=/i);

      const dramaLocs = Array.from(allDramasXml.matchAll(/<loc>([^<]+)<\/loc>/g)).map((m) => m[1]);
      assert.equal(new Set(dramaLocs).size, dramaLocs.length, 'Drama sitemap <loc> entries must be unique');
      assert.ok(
        dramaLocs.includes('https://layar-drama.xyz/dramaboxv2/detail/cinta-espresso-tengah-malam')
      );
      for (const loc of dramaLocs) {
        assert.match(loc, /^https:\/\/layar-drama\.xyz\/[^/]+\/detail\/[^/?#]+$/);
      }

      // Legacy compatibility endpoint still works non-destructively (detail + static only)
      const part1Xml = await part1Res.text();
      assert.match(part1Xml, /<urlset\s+xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
      assert.doesNotMatch(part1Xml, /\/watch\/|\?ep=/i);

      // Second hit should be served immediately from pre-rendered XML cache
      const warmStart = Date.now();
      const warmDramas1Res = await fetch(`${base}/sitemaps/dramas-1.xml`);
      assert.equal(warmDramas1Res.status, 200);
      assert.ok(Date.now() - warmStart < 500, 'Cached sitemap response should be fast');

      // Deprecated /sitemaps/v2/* & invalid sitemap pages must return 404 XML + noindex
      for (const badPath of [
        '/sitemaps/v2/static.xml',
        '/sitemaps/v2/episodes/1.xml',
        '/sitemaps/dramas-0.xml',
        '/sitemaps/dramas-999.xml',
        '/sitemaps/dramas-abc.xml',
        '/sitemap-part-0.xml',
        '/sitemap-part-999.xml',
        '/sitemap-part-abc.xml',
      ]) {
        const badRes = await fetch(`${base}${badPath}`);
        assert.equal(badRes.status, 404, `${badPath} should return 404`);
        assert.match(badRes.headers.get('content-type') || '', /^application\/xml;\s*charset=utf-8$/i);
        assert.match(badRes.headers.get('x-robots-tag') || '', /noindex/i);
        const badXml = await badRes.text();
        assert.ok(badXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
        assert.doesNotMatch(badXml, /<html|<!doctype/i);
      }
    }
  );
});

test('10. Multi-part drama sitemaps evenly partition across dramas-1..4.xml, exclude watch/?ep= URLs, and reflect live catalog add/remove updates', async (t) => {
  const totalMockDramas = 12500;
  const mockCatalogRows = Array.from({ length: totalMockDramas }, (_, idx) => {
    const n = idx + 1;
    return {
      slug: `secret-coffee-contract-${n}-hd`,
      drama_id: String(10000 + n),
      provider: 'DramaBoxV2',
      title: `Secret Coffee Contract ${n} HD`,
      description: `Detail summary for Secret Coffee Contract ${n}.`,
      cover: `https://img.layar-drama.xyz/poster-${n}.jpg`,
      chapter_count: 50,
      genres: ['Romance'],
      updated_at: new Date('2026-11-28T05:00:00Z'),
    };
  });
  // Inject a legacy ID-suffixed row that normalizes cleanly
  mockCatalogRows.push({
    slug: 'forbidden-bride-dram-4429',
    drama_id: '4429',
    provider: 'DramaBoxV2',
    title: 'Forbidden Bride',
    description: 'Clean drama after ID strip.',
    cover: 'https://img.layar-drama.xyz/4429.jpg',
    chapter_count: 42,
    genres: ['Romance'],
    updated_at: new Date('2026-11-28T05:00:00Z'),
  });

  const mockMoviesRows = [
    {
      slug: 'midnight-agent-chronicles-2026',
      title: 'Midnight Agent Chronicles',
      cover: 'https://img.layar-drama.xyz/movie-agent.jpg',
      synopsis: 'Verified movie series detail entry.',
      description: 'Verified movie series detail entry.',
      movie_type: 'series',
      detail_verified: true,
      updated_at: new Date('2026-11-29T10:00:00Z'),
    },
  ];

  const mockPool: any = {
    query: async (sql: string) => {
      if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|SELECT 1/i.test(sql)) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('FROM drama_catalog')) {
        return { rows: mockCatalogRows, rowCount: mockCatalogRows.length };
      }
      if (sql.includes('FROM movies')) {
        return { rows: mockMoviesRows, rowCount: mockMoviesRows.length };
      }
      if (sql.includes('FROM home_cache') || sql.includes('FROM api_response_cache')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  _setDbPoolForTest(mockPool);
  t.after(() => {
    _setDbPoolForTest(null);
  });

  await withTestServer(
    () =>
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    async (base) => {
      const indexRes = await fetch(`${base}/sitemap.xml`);
      assert.equal(indexRes.status, 200);
      assert.match(indexRes.headers.get('content-type') || '', /^application\/xml;\s*charset=utf-8$/i);
      const indexXml = await indexRes.text();

      const indexLocs = Array.from(indexXml.matchAll(/<loc>([^<]+)<\/loc>/g)).map((m) => m[1]);
      assert.deepEqual(indexLocs, [
        'https://layar-drama.xyz/sitemaps/static.xml',
        'https://layar-drama.xyz/sitemaps/dramas-1.xml',
        'https://layar-drama.xyz/sitemaps/dramas-2.xml',
        'https://layar-drama.xyz/sitemaps/dramas-3.xml',
        'https://layar-drama.xyz/sitemaps/dramas-4.xml',
      ]);

      const dramaLocs = indexLocs.slice(1);
      const allDetailUrls = new Set<string>();
      for (let i = 0; i < dramaLocs.length; i++) {
        const part = i + 1;
        const partRes = await fetch(`${base}/sitemaps/dramas-${part}.xml`);
        assert.equal(partRes.status, 200, `dramas-${part}.xml should return 200 OK`);
        assert.match(
          partRes.headers.get('content-type') || '',
          /^application\/xml;\s*charset=utf-8$/i
        );
        const xml = await partRes.text();
        assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
        assert.ok(Buffer.byteLength(xml, 'utf8') < 45 * 1024 * 1024);
        assert.doesNotMatch(xml, /-dram-4429<\/loc>/i);
        assert.doesNotMatch(xml, /LegacyMirror|legacy-mirror|old-legacy-mirror\.example/i);
        assert.doesNotMatch(xml, /\/watch\/|\?ep=/i);
        const urls = Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g)).map((m) => m[1]);
        const expectedBounds = getDramaSitemapSliceBounds(12_502, part, 4);
        assert.equal(urls.length, expectedBounds.end - expectedBounds.start);
        for (const u of urls) {
          assert.match(u, /^https:\/\/layar-drama\.xyz\/[^/]+\/detail\/[^/?#]+$/);
          assert.equal(allDetailUrls.has(u), false, `Duplicate URL ${u}`);
          allDetailUrls.add(u);
        }
      }

      assert.equal(allDetailUrls.size, 12_502);
      assert.ok(allDetailUrls.has('https://layar-drama.xyz/dramaboxv2/detail/forbidden-bride'));
      assert.ok(allDetailUrls.has('https://layar-drama.xyz/movie/detail/midnight-agent-chronicles-2026'));

      // Next out-of-range part must return 404 XML
      const overflowRes = await fetch(`${base}/sitemaps/dramas-5.xml`);
      assert.equal(overflowRes.status, 404);
      assert.match(overflowRes.headers.get('content-type') || '', /^application\/xml;\s*charset=utf-8$/i);

      // Adding & removing a verified movie reflects cleanly across dramas-1..4.xml after cache clear
      mockMoviesRows.push({
        slug: 'harbor-extraction-2026',
        title: 'Harbor Extraction',
        cover: 'https://img.layar-drama.xyz/harbor.jpg',
        synopsis: 'Added verified movie.',
        description: 'Added verified movie.',
        movie_type: 'movie',
        detail_verified: true,
        updated_at: new Date('2026-11-30T01:00:00Z'),
      });
      await clearHomeCatalogCache({ includeApiFeedCache: false });
      const part4AfterAdd = await fetch(`${base}/sitemaps/dramas-4.xml`).then((r) => r.text());
      assert.ok(
        part4AfterAdd.includes('https://layar-drama.xyz/movie/detail/harbor-extraction-2026')
      );

      mockMoviesRows.length = 0;
      await clearHomeCatalogCache({ includeApiFeedCache: false });
      const allPartsAfterDelete = (
        await Promise.all(
          [1, 2, 3, 4].map((p) => fetch(`${base}/sitemaps/dramas-${p}.xml`).then((r) => r.text()))
        )
      ).join('\n');
      assert.equal(
        allPartsAfterDelete.includes('midnight-agent-chronicles-2026'),
        false,
        'Disabled/deleted movie must not remain in sitemap'
      );
    }
  );
});

test('11. Video Sitemap emits compliant tags only for real external player_loc or public content_loc (.mp4/.m3u8), never uses landing pages/<loc>, recovers SSR synopses + MeloLoV2 HEIC thumbnails, and rejects fake/tokenized/boilerplate entries', async (t) => {
  // Unit checks for resolveCompliantVideoMeta (both content_loc + external player_loc preserved when both valid)
  assert.deepEqual(
    resolveCompliantVideoMeta({
      rawContentUrl: 'https://cdn.example.com/videos/ep1.mp4',
      rawEmbedOrVideoUrl: 'https://player.vimeo.com/video/987654321',
      pageLoc: 'https://layar-drama.xyz/dramaboxv2/detail/coffee-vow',
      thumbnailLoc: 'https://img.layar-drama.xyz/coffee-vow.jpg',
      title: 'Coffee Vow Episode 1',
      description: 'Episode 1 - Coffee Vow. A barista uncovers a hidden family heir contract.',
      publicationDate: '2026-10-24T19:09:29+07:00',
    }),
    {
      thumbnailLoc: 'https://img.layar-drama.xyz/coffee-vow.jpg',
      title: 'Coffee Vow Episode 1',
      description: 'Episode 1 - Coffee Vow. A barista uncovers a hidden family heir contract.',
      contentLoc: 'https://cdn.example.com/videos/ep1.mp4',
      playerLoc: 'https://player.vimeo.com/video/987654321',
      publicationDate: '2026-10-24T19:09:29+07:00',
    }
  );

  // Clean public HLS .m3u8 is accepted as content_loc; own-origin HTML watch page is rejected (never emitted as player_loc)
  const cleanHlsOnly = resolveCompliantVideoMeta({
    rawContentUrl: 'https://cdn.example.com/videos/ep3.m3u8',
    rawEmbedOrVideoUrl: 'https://layar-drama.xyz/dramaboxv2/watch/coffee-vow?ep=3',
    pageLoc: 'https://layar-drama.xyz/dramaboxv2/watch/coffee-vow?ep=3',
    thumbnailLoc: 'https://img.layar-drama.xyz/coffee-vow.jpg',
    title: 'Coffee Vow Episode 3',
    description: 'Episode 3 - Coffee Vow. The contract leads to a midnight boardroom showdown.',
    publicationDate: '2026-11-29',
  });
  assert.equal(cleanHlsOnly?.contentLoc, 'https://cdn.example.com/videos/ep3.m3u8');
  assert.equal(cleanHlsOnly?.playerLoc, undefined);

  // Strict rejections: LayarDrama HTML /watch/ & /detail/ & /embed/, pageLoc == playerLoc, boilerplate, poster, tokenized, private host, header-gated CDNs
  assert.equal(
    resolveCompliantVideoMeta({
      rawEmbedOrVideoUrl: 'https://layar-drama.xyz/dramaboxv2/watch/coffee-vow?ep=2',
      pageLoc: 'https://layar-drama.xyz/dramaboxv2/watch/coffee-vow?ep=2',
      thumbnailLoc: 'https://img.layar-drama.xyz/coffee-vow.jpg',
      title: 'Coffee Vow Episode 2',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawEmbedOrVideoUrl: 'https://layar-drama.xyz/dramaboxv2/watch/coffee-vow',
      pageLoc: 'https://layar-drama.xyz/dramaboxv2/detail/coffee-vow',
      thumbnailLoc: 'https://img.layar-drama.xyz/coffee-vow.jpg',
      title: 'Coffee Vow Episode 1',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawEmbedOrVideoUrl: 'https://layar-drama.xyz/dramaboxv2/detail/coffee-vow',
      thumbnailLoc: 'https://img.layar-drama.xyz/coffee-vow.jpg',
      title: 'Coffee Vow',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawEmbedOrVideoUrl: 'https://layar-drama.xyz/dramaboxv2/embed/coffee-vow',
      thumbnailLoc: 'https://img.layar-drama.xyz/coffee-vow.jpg',
      title: 'Coffee Vow',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawEmbedOrVideoUrl: 'https://player.example.com/watch/123',
      pageLoc: 'https://player.example.com/watch/123',
      thumbnailLoc: 'https://img.layar-drama.xyz/coffee-vow.jpg',
      title: 'Coffee Vow',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawContentUrl: 'https://img.example.com/poster.jpg',
      thumbnailLoc: 'https://img.layar-drama.xyz/coffee-vow.jpg',
      title: 'Coffee Vow',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawContentUrl: 'https://cdn.example.com/ep1.m3u8?wsSecret=abc&wsTime=179999',
      thumbnailLoc: 'https://img.layar-drama.xyz/coffee-vow.jpg',
      title: 'Coffee Vow',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawEmbedOrVideoUrl: 'https://cdn.example.com/ep1.mp4?Expires=1799999&Signature=abc123',
      thumbnailLoc: 'https://img.layar-drama.xyz/coffee-vow.jpg',
      title: 'Coffee Vow',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawContentUrl: 'https://video.cdreader.com/ep1.mp4',
      thumbnailLoc: 'https://img.layar-drama.xyz/coffee-vow.jpg',
      title: 'Coffee Vow',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawEmbedOrVideoUrl: 'https://127.0.0.1/watch/coffee-vow',
      thumbnailLoc: 'https://img.layar-drama.xyz/coffee-vow.jpg',
      title: 'Coffee Vow',
      description: 'Real drama synopsis about a coffee empire.',
      publicationDate: '2026-11-29',
    }),
    null
  );
  assert.equal(
    resolveCompliantVideoMeta({
      rawContentUrl: 'https://cdn.example.com/videos/ep1.mp4',
      thumbnailLoc: 'https://img.layar-drama.xyz/coffee-vow.jpg',
      title: 'Coffee Vow Episode 1',
      description: 'Watch free Coffee Vow in vertical HD theater mode on LayarDrama.',
      publicationDate: '2026-11-29',
    }),
    null
  );

  const longSynopsis =
    'Seven years ago, a fearless barista uncovered an encrypted ledger hidden inside the roastery vault while fighting to save her late grandfather’s historic coffee house from hostile corporate raiders. Despite betrayal from her closest business partner, she rebuilt every supplier relationship from scratch across three continents and forged a secret alliance with the heir of a rival conglomerate until every truth was finally revealed in court.';
  assert.ok(longSynopsis.length > 410, 'Test synopsis must exceed 400 chars to verify no excessive truncation');

  const mockCatalogRows = [
    {
      slug: 'coffee-vow',
      drama_id: '7701',
      provider: 'DramaBoxV2',
      title: 'Coffee Vow',
      description: longSynopsis,
      cover: 'https://img.layar-drama.xyz/7701.jpg',
      chapter_count: 3,
      genres: ['Romance'],
      updated_at: new Date('2026-11-29T08:00:00Z'),
    },
    {
      slug: 'silent-no-synopsis',
      drama_id: '7702',
      provider: 'NetShort',
      title: 'Silent No Synopsis',
      description: '',
      cover: 'https://img.layar-drama.xyz/7702.jpg',
      chapter_count: 2,
      genres: ['Drama'],
      updated_at: new Date('2026-11-29T08:00:00Z'),
    },
    {
      slug: 'boilerplate-only-drama',
      drama_id: '7703',
      provider: 'DramaBoxV2',
      title: 'Boilerplate Only Drama',
      description: 'Watch free Boilerplate Only Drama in vertical HD theater mode on LayarDrama.',
      cover: 'https://img.layar-drama.xyz/7703.jpg',
      chapter_count: 2,
      genres: ['Drama'],
      updated_at: new Date('2026-11-29T08:00:00Z'),
    },
    {
      // ReelShortV2 row whose catalog feed lacked synopsis, recovered from ssr:drama:* cache
      slug: 'uncle-william-promise',
      drama_id: '7704',
      provider: 'ReelShortV2',
      title: 'Uncle William Promise',
      description: '',
      cover: 'https://img.layar-drama.xyz/7704.jpg',
      chapter_count: 2,
      genres: ['Billionaire'],
      updated_at: new Date('2026-11-29T08:00:00Z'),
    },
    {
      // MeloLoV2 row with HEIC ByteDance CDN poster wrapped in /api/proxy & boilerplate catalog desc
      slug: 'from-penny-to-heir',
      drama_id: '7705',
      provider: 'MeloLoV2',
      title: 'From Penny To Heir',
      description: 'Watch free From Penny To Heir in vertical HD theater mode on LayarDrama.',
      cover:
        '/api/proxy?url=https%3A%2F%2Fp16-novel-sign.fizzopic.org%2Fnovel-images%2Fposter7705.heic%3Frk3s%3D253f70db%26x-expires%3D1797812125%26x-signature%3DQW0T%252FsIg%253D',
      chapter_count: 2,
      genres: ['Revenge'],
      updated_at: new Date('2026-11-29T08:00:00Z'),
    },
  ];

  const mockApiCacheRows = [
    {
      cache_key: 'ssr:drama:DramaBoxV2:7701',
      payload_json: JSON.stringify({
        episodes: [
          {
            episodeNumber: 1,
            title: 'The Secret Espresso',
            mp4Url: 'https://cdn.public-drama.live/7701/ep1.mp4',
          },
          {
            episodeNumber: 2,
            title: 'Midnight Contract',
            mp4Url: 'https://cdn.public-drama.live/7701/ep2.mp4?token=secret-signed',
          },
          {
            episodeNumber: 3,
            title: 'Episode 3',
            mp4Url: 'https://cdn.public-drama.live/7701/ep3.m3u8',
          },
        ],
      }),
      updated_at: new Date('2026-11-29T09:00:00Z').getTime(),
    },
    {
      cache_key: 'ssr:drama:ReelShortV2:7704',
      payload_json: JSON.stringify({
        drama: {
          bookId: '7704',
          title: 'Uncle William Promise',
          description:
            'After saving powerful businessman William from a near-fatal crash, she enters a secret one-year marriage contract to protect her grandmother.',
        },
        episodes: [{ episodeNumber: 1, title: 'EP 1' }, { episodeNumber: 2, title: 'EP 2' }],
      }),
      updated_at: new Date('2026-11-29T09:00:00Z').getTime(),
    },
    {
      cache_key: 'mola:/melolo/detail?book_id=7705&lang=en',
      payload_json: JSON.stringify({
        data: {
          book_id: '7705',
          title: 'From Penny To Heir',
          introduction:
            'Humiliated with a single penny at a diner, Jake returns five years later as the mysterious chair of the city grand chamber.',
        },
      }),
      updated_at: new Date('2026-11-29T09:00:00Z').getTime(),
    },
  ];

  const mockPool: any = {
    query: async (sql: string) => {
      if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|SELECT 1/i.test(sql)) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('FROM drama_catalog')) {
        return { rows: mockCatalogRows, rowCount: mockCatalogRows.length };
      }
      if (sql.includes('FROM api_response_cache')) {
        return { rows: mockApiCacheRows, rowCount: mockApiCacheRows.length };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  _setDbPoolForTest(mockPool);
  t.after(() => {
    _setDbPoolForTest(null);
  });

  await withTestServer(
    () =>
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    async (base) => {
      await clearHomeCatalogCache({ includeApiFeedCache: false });
      const partResponses = await Promise.all(
        [1, 2, 3, 4].map((p) => fetch(`${base}/sitemaps/dramas-${p}.xml`))
      );
      for (const partRes of partResponses) {
        assert.equal(partRes.status, 200);
      }
      const xml = (await Promise.all(partResponses.map((r) => r.text()))).join('\n');

      assert.doesNotMatch(xml, /<video:video>/i);
      assert.doesNotMatch(xml, /secret-signed|\/api\/proxy/i);
      assert.doesNotMatch(xml, /\/watch\/|\?ep=/i);

      // Parse per-<url> blocks: strictly 5 detail URLs across dramas-1..4.xml (no episode bloat)
      const blocks = xml.match(/<url>[\s\S]*?<\/url>/g) || [];
      assert.equal(blocks.length, 5, 'Should include only the 5 canonical drama detail URLs');

      const findBlock = (loc: string) =>
        blocks.find((b) => b.includes(`<loc>${loc}</loc>`)) || '';

      const coffeeDetail = findBlock('https://layar-drama.xyz/dramaboxv2/detail/coffee-vow');
      assert.ok(coffeeDetail.includes('<lastmod>2026-11-29T16:00:00+07:00</lastmod>'));
      assert.ok(coffeeDetail.includes('<changefreq>weekly</changefreq>'));
      assert.ok(coffeeDetail.includes('<priority>0.6</priority>'));
      assert.ok(coffeeDetail.includes('<image:title>Coffee Vow</image:title>'));
      assert.ok(
        coffeeDetail.includes('finally revealed in court.</image:caption>'),
        'image:caption must preserve full >400-char synopsis without excessive truncation'
      );

      const reelDetail = findBlock('https://layar-drama.xyz/reelshortv2/detail/uncle-william-promise');
      assert.ok(reelDetail.includes('After saving powerful businessman William'));

      // MeloLoV2 drama with HEIC poster + mola:/melolo/detail synopsis emits direct unproxied CDN <image:loc>
      const meloloDetail = findBlock('https://layar-drama.xyz/melolov2/detail/from-penny-to-heir');
      assert.equal(meloloDetail.includes('/api/og?url='), false, 'Should NOT wrap direct HTTPS poster in /api/og?url=');
      assert.ok(
        meloloDetail.includes('<image:loc>https://p16-novel-sign.fizzopic.org/novel-images/poster7705.heic?'),
        'MeloLoV2 cover should emit direct unproxied original CDN URL'
      );
      assert.ok(meloloDetail.includes('mysterious chair of the city grand chamber.'));

      // Missing synopsis or boilerplate-only synopsis stays in <url> detail sitemap with clean image metadata
      assert.ok(findBlock('https://layar-drama.xyz/netshort/detail/silent-no-synopsis').length > 0);
      assert.ok(findBlock('https://layar-drama.xyz/dramaboxv2/detail/boilerplate-only-drama').length > 0);
    }
  );
});

test('12. Large 46,000-drama catalog caps /sitemap.xml at 5 child sitemaps (static.xml + dramas-1..4.xml), serves identical Googlebot/browser output, zero duplicates, and survives DB-timeout cache poisoning', async (t) => {
  // 46,000 drama detail URLs (> 40,000) scale dynamically across max 4 drama files = 11,500 URLs/file (total 5 child sitemaps)
  const totalDramas = 46_000;
  const mockCatalogRows = Array.from({ length: totalDramas }, (_, idx) => {
    const n = idx + 1;
    return {
      slug: `mega-catalog-series-${n}-hd`,
      drama_id: String(200000 + n),
      provider: n % 2 === 0 ? 'NetShort' : 'DramaBoxV2',
      title: `Mega Catalog Series ${n} HD`,
      description: `Detail synopsis for series ${n}.`,
      cover: `https://img.layar-drama.xyz/mega-${n}.jpg`,
      chapter_count: 50,
      genres: ['Romance'],
      updated_at: new Date('2026-12-01T08:00:00Z'),
    };
  });

  let simulateCatalogDbError = false;
  const mockPool: any = {
    query: async (sql: string) => {
      if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|SELECT 1/i.test(sql)) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('FROM drama_catalog')) {
        if (simulateCatalogDbError) {
          throw new Error('Simulated slow PostgreSQL timeout');
        }
        return { rows: mockCatalogRows, rowCount: mockCatalogRows.length };
      }
      if (sql.includes('FROM home_cache') || sql.includes('FROM api_response_cache')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  _setDbPoolForTest(mockPool);
  t.after(() => {
    _setDbPoolForTest(null);
  });

  await withTestServer(
    () =>
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    async (base) => {
      await clearHomeCatalogCache({ includeApiFeedCache: false });

      const browserIndexRes = await fetch(`${base}/sitemap.xml`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0.0.0' },
      });
      const googlebotIndexRes = await fetch(`${base}/sitemap.xml`, {
        headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
      });

      assert.equal(browserIndexRes.status, 200);
      assert.equal(googlebotIndexRes.status, 200);
      assert.match(googlebotIndexRes.headers.get('content-type') || '', /^application\/xml;\s*charset=utf-8$/i);

      const browserIndexXml = await browserIndexRes.text();
      const googlebotIndexXml = await googlebotIndexRes.text();
      assert.equal(
        googlebotIndexXml,
        browserIndexXml,
        'Googlebot and browsers must receive byte-identical /sitemap.xml'
      );

      const indexLocs = Array.from(googlebotIndexXml.matchAll(/<loc>([^<]+)<\/loc>/g)).map((m) => m[1]);
      assert.equal(indexLocs.length, 5, `Large catalog must stay capped at 5 child sitemaps, got ${indexLocs.length}`);
      assert.deepEqual(indexLocs, [
        'https://layar-drama.xyz/sitemaps/static.xml',
        'https://layar-drama.xyz/sitemaps/dramas-1.xml',
        'https://layar-drama.xyz/sitemaps/dramas-2.xml',
        'https://layar-drama.xyz/sitemaps/dramas-3.xml',
        'https://layar-drama.xyz/sitemaps/dramas-4.xml',
      ]);

      const staticRes = await fetch(`${base}/sitemaps/static.xml`, {
        headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
      });
      assert.equal(staticRes.status, 200);
      const staticXml = await staticRes.text();
      assert.ok(staticXml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
      assert.match(staticXml, /<urlset\b/);

      const allUniqueDetailUrls = new Set<string>();
      for (let p = 1; p <= 4; p++) {
        const partRes = await fetch(`${base}/sitemaps/dramas-${p}.xml`, {
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        });
        assert.equal(partRes.status, 200, `dramas-${p}.xml returned ${partRes.status}`);
        assert.match(partRes.headers.get('content-type') || '', /^application\/xml;\s*charset=utf-8$/i);
        const xml = await partRes.text();
        assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
        assert.ok(Buffer.byteLength(xml, 'utf8') < 45 * 1024 * 1024);
        assert.doesNotMatch(xml, /\/watch\/|\?ep=/i);
        const locs = Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g)).map((m) => m[1]);
        assert.equal(locs.length, 11_500, `dramas-${p}.xml should have 11,500 URLs`);
        for (const loc of locs) {
          assert.equal(allUniqueDetailUrls.has(loc), false, `Duplicate URL ${loc} in dramas-${p}.xml`);
          allUniqueDetailUrls.add(loc);
        }
      }
      assert.equal(allUniqueDetailUrls.size, 46_000);

      // dramas-5.xml and deprecated v2 endpoints must return XML 404
      for (const badPath of ['/sitemaps/dramas-5.xml', '/sitemaps/v2/episodes/1.xml']) {
        const overflowRes = await fetch(`${base}${badPath}`);
        assert.equal(overflowRes.status, 404, `${badPath} must return 404`);
        assert.match(overflowRes.headers.get('content-type') || '', /^application\/xml/i);
      }

      // Healthy 5-child sitemap cache must survive transient PostgreSQL timeouts without downgrading
      simulateCatalogDbError = true;
      await clearHomeCatalogCache({ includeApiFeedCache: false });
      const indexAfterTransientDbErr = await fetch(`${base}/sitemap.xml`, {
        headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
      });
      assert.equal(indexAfterTransientDbErr.status, 200);
      const degradedCheckXml = await indexAfterTransientDbErr.text();
      assert.ok(
        degradedCheckXml.includes('/sitemaps/dramas-4.xml'),
        'Healthy compact sitemap cache must survive transient catalog DB failures without downgrading'
      );
      const part4AfterErr = await fetch(`${base}/sitemaps/dramas-4.xml`, {
        headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
      });
      assert.equal(part4AfterErr.status, 200);
    }
  );
});

test('13. Full SEO Audit Fixes: robots.txt allows catalog APIs, /trending & section routes render SSR items without Soft 404, sitemap canonical lock prevents 301->404 drift, sparse tag/provider fall back cleanly, and unverified LK21 entries stay out of sitemap', async (t) => {
  const mockCatalogRows = [
    {
      slug: 'meraih-mentari',
      drama_id: 'vel-9981',
      provider: 'Velolo',
      title: 'Meraih Mentari',
      description: 'Kisah perjuangan cinta dan keluarga meraih matahari baru.',
      cover: 'https://img.layar-drama.xyz/vel-9981.jpg',
      chapter_count: 10,
      genres: ['Romance', 'Family'],
      status: 'Completed',
      rating: 4.9,
      popularity_score: 9200,
      updated_at: new Date('2026-12-01T10:00:00Z'),
      drama_json: {
        bookId: 'vel-9981',
        title: 'Meraih Mentari',
        slug: 'meraih-mentari',
        cover: 'https://img.layar-drama.xyz/vel-9981.jpg',
        description: 'Kisah perjuangan cinta dan keluarga meraih matahari baru.',
        chapterCount: 10,
        tags: ['Romance', 'Family'],
        isVip: false,
        provider: 'Velolo',
      },
    },
    {
      slug: 'hidden-billionaire-vow',
      drama_id: 'db-5501',
      provider: 'DramaBoxV2',
      title: 'Hidden Billionaire Vow',
      description: 'A secret billionaire protects his contract bride in the city.',
      cover: 'https://img.layar-drama.xyz/db-5501.jpg',
      chapter_count: 15,
      genres: ['CEO', 'Romance'],
      status: 'Completed',
      rating: 4.8,
      popularity_score: 8900,
      updated_at: new Date('2026-12-01T09:00:00Z'),
      drama_json: {
        bookId: 'db-5501',
        title: 'Hidden Billionaire Vow',
        slug: 'hidden-billionaire-vow',
        cover: 'https://img.layar-drama.xyz/db-5501.jpg',
        description: 'A secret billionaire protects his contract bride in the city.',
        chapterCount: 15,
        tags: ['CEO', 'Romance'],
        isVip: true,
        provider: 'DramaBoxV2',
      },
    },
  ];

  const mockMovieRows = [
    {
      slug: 'verified-cinema-hit-2025',
      title: 'Verified Cinema Hit (2025)',
      synopsis: 'Verified movie with full detail metadata.',
      cover: 'https://img.layar-drama.xyz/verified-movie.jpg',
      cover_hz: '',
      poster: 'https://img.layar-drama.xyz/verified-movie.jpg',
      movie_type: 'movie',
      genres: ['Action'],
      detail_verified: true,
      popularity_score: 7000,
      director: 'Jane Doe',
      actors: ['Actor One'],
      providers_json: [{ name: 'Server 1', url: 'https://embed.example/1' }],
      updated_at: new Date('2026-12-01T08:00:00Z'),
    },
    {
      slug: 'ls-777123-lookseries-hit',
      title: 'LookSeries Hit',
      synopsis: 'Verified LookSeries show.',
      cover: 'https://img.layar-drama.xyz/ls-hit.jpg',
      cover_hz: '',
      poster: 'https://img.layar-drama.xyz/ls-hit.jpg',
      movie_type: 'series',
      genres: ['Drama'],
      detail_verified: false,
      popularity_score: 3000,
      director: '',
      actors: [],
      providers_json: [],
      updated_at: new Date('2026-12-01T07:00:00Z'),
    },
    {
      slug: 'unverified-broken-lk21-feed-2024',
      title: 'Unverified Broken LK21 Feed',
      synopsis: '',
      cover: 'https://img.layar-drama.xyz/broken-lk21.jpg',
      cover_hz: '',
      poster: 'https://img.layar-drama.xyz/broken-lk21.jpg',
      movie_type: 'movie',
      genres: ['Action'],
      detail_verified: false,
      popularity_score: 5000,
      director: '',
      actors: [],
      providers_json: [],
      updated_at: new Date('2026-12-01T06:00:00Z'),
    },
  ];

  const mockPool: any = {
    query: async (sql: string, params?: unknown[]) => {
      if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|SELECT 1/i.test(sql)) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('FROM drama_catalog')) {
        if (sql.includes('WHERE (LOWER(slug) = ANY($1::text[]) OR drama_id = $2)')) {
          const candidates = Array.isArray(params?.[0])
            ? (params[0] as string[]).map((s) => String(s).toLowerCase())
            : [];
          const dramaId = String(params?.[1] || '');
          const found = mockCatalogRows.filter(
            (r) => candidates.includes(r.slug.toLowerCase()) || r.drama_id === dramaId
          );
          return { rows: found, rowCount: found.length };
        }
        if (sql.includes('COUNT(*) OVER()::text AS total_count')) {
          const hasProviderOrGenreFilter =
            sql.includes('LOWER(provider) = LOWER') ||
            sql.includes('unNest(genres)') ||
            sql.includes('unnest(genres)') ||
            sql.includes('ILIKE');
          // Simulate zero results for obscure provider / obscure keyword so server fallbacks are exercised
          const paramValues = (params || []).map((v) => String(v).toLowerCase());
          if (
            hasProviderOrGenreFilter &&
            paramValues.some((v) => v.includes('dynastyshorts') || v.includes('age gap'))
          ) {
            return { rows: [], rowCount: 0 };
          }
          const rows = mockCatalogRows.map((r) => ({
            ...r,
            total_count: String(mockCatalogRows.length),
          }));
          return { rows, rowCount: rows.length };
        }
        return { rows: mockCatalogRows, rowCount: mockCatalogRows.length };
      }
      if (sql.includes('FROM movies')) {
        const filtered = mockMovieRows.filter((m) => {
          if (sql.includes('detail_verified = TRUE')) {
            return (
              m.detail_verified ||
              m.slug.toLowerCase().startsWith('ls-') ||
              Boolean(m.director) ||
              m.actors.length > 0 ||
              m.providers_json.length > 0
            );
          }
          return true;
        });
        return { rows: filtered, rowCount: filtered.length };
      }
      if (sql.includes('FROM home_cache') || sql.includes('FROM api_response_cache')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  _setDbPoolForTest(mockPool);
  t.after(() => {
    _setDbPoolForTest(null);
  });

  await withTestServer(
    (url) => {
      // Simulate upstream Velolo returning English title "Reach For The Sun" for book vel-9981
      if (url.includes('velolo') && url.includes('vel-9981')) {
        return new Response(
          JSON.stringify({
            id: 'vel-9981',
            title: 'Reach For The Sun',
            synopsis: 'Reach For The Sun official upstream synopsis.',
            cover: 'https://img.layar-drama.xyz/vel-9981.jpg',
            chapters: [
              { id: 'ep1', number: 1, title: 'Episode 1' },
              { id: 'ep2', number: 2, title: 'Episode 2' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async (base) => {
      await clearHomeCatalogCache({ includeApiFeedCache: false });

      // 13a. robots.txt allows public pages, /*/detail/, /sitemap.xml, /sitemaps/, /api/og while disallowing watch/private/internal/api routes
      const robotsRes = await fetch(`${base}/robots.txt`);
      assert.equal(robotsRes.status, 200);
      const robotsTxt = await robotsRes.text();
      for (const allowedRule of [
        'Allow: /',
        'Allow: /*/detail/',
        'Allow: /sitemap.xml',
        'Allow: /sitemaps/',
        'Allow: /api/og',
      ]) {
        assert.ok(robotsTxt.includes(allowedRule), `robots.txt missing ${allowedRule}`);
      }
      for (const disallowedPath of [
        'Disallow: /*/watch/',
        'Disallow: /watch/',
        'Disallow: /account',
        'Disallow: /dashboard',
        'Disallow: /watchlist',
        'Disallow: /_serverFn/',
        'Disallow: /api/',
      ]) {
        assert.ok(robotsTxt.includes(disallowedPath), `robots.txt missing ${disallowedPath}`);
      }
      assert.equal(robotsTxt.includes('Allow: /api/home'), false);
      assert.match(robotsTxt.trim(), /Sitemap:\s*https:\/\/layar-drama\.xyz\/sitemap\.xml$/);

      // 13b. Collection routes (/trending, /latest, /vip, /explore, /movies, /providers) render real SSR links + ItemList JSON-LD for Googlebot Smartphone
      const googlebotMobileHeaders = {
        'User-Agent':
          'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      };
      for (const sectionPath of [
        '/trending',
        '/latest',
        '/vip',
        '/explore',
        '/movies',
        '/providers',
      ]) {
        const res = await fetch(`${base}${sectionPath}`, {
          headers: googlebotMobileHeaders,
          redirect: 'manual',
        });
        assert.equal(res.status, 200, `${sectionPath} must return 200 OK`);
        const html = await res.text();
        assert.doesNotMatch(html, /No dramas matched your keyword/i);
        assert.ok(
          html.includes(`href="https://layar-drama.xyz${sectionPath}"`),
          `${sectionPath} must include self-referencing canonical`
        );
        assert.match(html, /<h1[^>]*>[^<]+<\/h1>/i);
        assert.ok(html.includes('"@type":"ItemList"'), `${sectionPath} must emit ItemList JSON-LD`);
        assert.match(
          html,
          /<ul>[\s\S]*<li><a href="https:\/\/layar-drama\.xyz\/(?:provider\/|movie\/detail\/|[a-z0-9]+\/detail\/)/i,
          `${sectionPath} must render real SSR catalog links inside root`
        );
      }

      // 13c. Sitemap slug lock prevents 301->404 loop when upstream live title differs in language from clean DB slug,
      // while /watch stays noindex, nofollow with canonical pointing strictly to /detail
      const detailLockRes = await fetch(`${base}/velolo/detail/meraih-mentari`, {
        headers: googlebotMobileHeaders,
        redirect: 'manual',
      });
      assert.equal(
        detailLockRes.status,
        200,
        '/velolo/detail/meraih-mentari must stay 200 OK on authoritative sitemap slug without redirecting away'
      );
      const detailLockHtml = await detailLockRes.text();
      assert.ok(
        detailLockHtml.includes('href="https://layar-drama.xyz/velolo/detail/meraih-mentari"'),
        'detail canonical must match sitemap detail URL'
      );

      const watchLockRes = await fetch(`${base}/velolo/watch/meraih-mentari?ep=2`, {
        headers: googlebotMobileHeaders,
        redirect: 'manual',
      });
      assert.equal(
        watchLockRes.status,
        200,
        '/velolo/watch/meraih-mentari?ep=2 must stay 200 OK without redirecting away'
      );
      assert.match(watchLockRes.headers.get('x-robots-tag') || '', /noindex,\s*nofollow/i);
      const watchLockHtml = await watchLockRes.text();
      assert.ok(
        watchLockHtml.includes('href="https://layar-drama.xyz/velolo/detail/meraih-mentari"'),
        '/watch canonical must always point to /velolo/detail/meraih-mentari'
      );
      assert.match(
        watchLockHtml,
        /<meta\s+name="robots"\s+content="noindex,\s*nofollow"/i
      );

      // 13d. Sparse topic & zero-catalog provider routes fall back to populated catalog instead of 0-item Soft 404
      for (const sparsePath of ['/tag/age-gap-love', '/provider/dynastyshorts']) {
        const res = await fetch(`${base}${sparsePath}`, {
          headers: googlebotMobileHeaders,
        });
        assert.equal(res.status, 200);
        const html = await res.text();
        assert.doesNotMatch(html, /No dramas matched your keyword/i);
        assert.match(
          html,
          /<li><a href="https:\/\/layar-drama\.xyz\/[a-z0-9]+\/detail\//i,
          `${sparsePath} must render populated catalog links even on sparse filter fallback`
        );
      }

      // 13e. Unverified LK21 list feed movies must NOT enter /sitemaps/dramas-1..4.xml
      const dramaPartResponses = await Promise.all(
        [1, 2, 3, 4].map((p) =>
          fetch(`${base}/sitemaps/dramas-${p}.xml`, { headers: googlebotMobileHeaders })
        )
      );
      for (const partRes of dramaPartResponses) {
        assert.equal(partRes.status, 200);
      }
      const dramasAllXml = (await Promise.all(dramaPartResponses.map((r) => r.text()))).join('\n');
      assert.ok(dramasAllXml.includes('https://layar-drama.xyz/movie/detail/verified-cinema-hit-2025'));
      assert.ok(dramasAllXml.includes('https://layar-drama.xyz/movie/detail/ls-777123-lookseries-hit'));
      assert.equal(
        dramasAllXml.includes('unverified-broken-lk21-feed-2024'),
        false,
        'Unverified LK21 list entry with detail_verified=FALSE must not appear in dramas sitemap'
      );
      assert.doesNotMatch(dramasAllXml, /\/watch\/|\?ep=/i);
    }
  );
});

test('14. Child sitemap routes (/sitemaps/static.xml and /sitemaps/dramas-1..4.xml) always return 200 XML on GET/HEAD even with Vite or static middlewares enabled, while /sitemaps/v2/* stays 404 noindex', async (t) => {
  const totalDramas = 40_005;
  const mockCatalogRows = Array.from({ length: totalDramas }, (_, idx) => {
    const n = idx + 1;
    return {
      slug: `vite-order-series-${n}-hd`,
      drama_id: String(300000 + n),
      provider: n % 2 === 0 ? 'NetShort' : 'DramaBoxV2',
      title: `Vite Order Series ${n} HD`,
      description: `Synopsis for series ${n}.`,
      cover: `https://img.layar-drama.xyz/vite-${n}.jpg`,
      chapter_count: 20,
      genres: ['Romance'],
      updated_at: new Date('2026-12-01T12:00:00Z'),
    };
  });

  const mockPool: any = {
    query: async (sql: string) => {
      if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|SELECT 1/i.test(sql)) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('FROM drama_catalog')) {
        return { rows: mockCatalogRows, rowCount: mockCatalogRows.length };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  _setDbPoolForTest(mockPool);
  t.after(() => {
    _setDbPoolForTest(null);
  });

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    if (url.startsWith('http://127.0.0.1:') || url.startsWith('http://localhost:')) {
      return originalFetch(input, init);
    }
    if (url.startsWith('https://api.molatv.id/')) {
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    for (const enableVite of [true, false]) {
      const { app, vite } = await createServerApp({ enableVite });
      const server = http.createServer(app);
      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', () => resolve())
      );
      const { port } = server.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;

      try {
        await clearHomeCatalogCache({ includeApiFeedCache: false });

        const indexRes = await fetch(`${base}/sitemap.xml`);
        assert.equal(indexRes.status, 200);
        const indexXml = await indexRes.text();
        assert.ok(indexXml.includes('https://layar-drama.xyz/sitemaps/static.xml'));
        assert.ok(indexXml.includes('https://layar-drama.xyz/sitemaps/dramas-4.xml'));

        const validChildPaths = [
          '/sitemaps/static.xml',
          '/sitemaps/static.xml/',
          '/sitemaps/dramas-1.xml',
          '/sitemaps/dramas-1.xml/',
          '/sitemaps/dramas-2.xml',
          '/sitemaps/dramas-3.xml',
          '/sitemaps/dramas-4.xml',
        ];

        for (const childPath of validChildPaths) {
          const getRes = await fetch(`${base}${childPath}`, {
            headers: {
              'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)',
            },
          });
          assert.equal(
            getRes.status,
            200,
            `enableVite=${enableVite} GET ${childPath} expected 200, got ${getRes.status}`
          );
          assert.match(
            getRes.headers.get('content-type') || '',
            /^application\/xml;\s*charset=utf-8$/i
          );
          const body = await getRes.text();
          assert.ok(
            body.startsWith('<?xml version="1.0" encoding="UTF-8"?>'),
            `${childPath} must return valid XML`
          );

          const headRes = await fetch(`${base}${childPath}`, {
            method: 'HEAD',
            headers: {
              'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)',
            },
          });
          assert.equal(
            headRes.status,
            200,
            `enableVite=${enableVite} HEAD ${childPath} expected 200, got ${headRes.status}`
          );
          assert.match(
            headRes.headers.get('content-type') || '',
            /^application\/xml;\s*charset=utf-8$/i
          );
        }

        for (const deprecatedPath of [
          '/sitemaps/v2/static.xml',
          '/sitemaps/v2/episodes/1.xml',
        ]) {
          const v2Res = await fetch(`${base}${deprecatedPath}`);
          assert.equal(v2Res.status, 404);
          assert.match(
            v2Res.headers.get('content-type') || '',
            /^application\/xml;\s*charset=utf-8$/i
          );
          assert.match(
            v2Res.headers.get('x-robots-tag') || '',
            /noindex,\s*nofollow/i
          );
        }
      } finally {
        await clearHomeCatalogCache({ includeApiFeedCache: false });
        await new Promise<void>((resolve) => server.close(() => resolve()));
        if (vite) {
          await vite.close();
        }
      }
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('15. Sitemaps never return 503 on DB/upstream outages, Home/Explore/Detail link canonical URLs across melolov2/dramaboxv2/animex, and Indonesian SEO + WIB/UTC rules stay compliant', async (t) => {
  clearSitemapServiceCache();

  // 15a. Simulate DB query failure on cold start -> /sitemap.xml and /sitemaps/dramas-1..4.xml MUST return 200 XML (never 503), while dramas-5.xml & v2 return 404
  const failingPool: any = {
    query: async () => {
      throw new Error('Simulated PostgreSQL temporary outage');
    },
  };
  _setDbPoolForTest(failingPool);
  t.after(() => {
    _setDbPoolForTest(null);
    clearSitemapServiceCache();
  });

  await withTestServer(
    () => new Response(JSON.stringify({ data: [] }), { status: 503 }),
    async (base) => {
      for (const path of [
        '/sitemap.xml',
        '/sitemaps/static.xml',
        '/sitemaps/dramas-1.xml',
        '/sitemaps/dramas-2.xml',
        '/sitemaps/dramas-3.xml',
        '/sitemaps/dramas-4.xml',
      ]) {
        const res = await fetch(`${base}${path}`, {
          headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        });
        assert.equal(res.status, 200, `${path} must return 200 even during cold DB/upstream outage`);
        assert.match(res.headers.get('content-type') || '', /^application\/xml;\s*charset=utf-8$/i);
        const xml = await res.text();
        assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
        assert.doesNotMatch(xml, /LegacyMirror|legacy-mirror/i);
      }

      const overflowRes = await fetch(`${base}/sitemaps/dramas-5.xml`);
      assert.equal(overflowRes.status, 404);
    }
  );

  // 15b. Multi-provider catalog (melolov2, dramaboxv2, animex): verify Home, Explore, Trending, Latest, Detail internal links + Indonesian SEO + lastHealthySitemapCache survival
  clearSitemapServiceCache();
  let simulateDbOutage = false;
  const mockCatalogRows = [
    {
      slug: 'rahasia-putri-kopi',
      drama_id: 'ml-101',
      provider: 'MeloLoV2',
      title: 'Rahasia Putri Kopi',
      description: 'Kisah pewaris kedai kopi yang menyembunyikan jati dirinya.',
      cover: 'https://img.layar-drama.xyz/ml-101.jpg',
      chapter_count: 55,
      genres: ['Romance', 'CEO'],
      updated_at: new Date('2026-12-02T03:00:00Z'),
    },
    {
      slug: 'takdir-sang-presiden',
      drama_id: 'db-202',
      provider: 'DramaBoxV2',
      title: 'Takdir Sang Presiden',
      description: 'Konflik keluarga konglomerat dan cinta sejati yang tak terduga.',
      cover: 'https://img.layar-drama.xyz/db-202.jpg',
      chapter_count: 64,
      genres: ['Romance', 'Revenge'],
      updated_at: new Date('2026-12-02T03:00:00Z'),
    },
    {
      slug: 'pendekar-pedang-langit',
      drama_id: 'ax-303',
      provider: 'AnimeX',
      title: 'Pendekar Pedang Langit',
      description: 'Petualangan pendekar muda menaklukkan dunia persilatan.',
      cover: 'https://img.layar-drama.xyz/ax-303.jpg',
      chapter_count: 40,
      genres: ['Fantasy', 'Action'],
      updated_at: new Date('2026-12-02T03:00:00Z'),
    },
  ];

  const multiProviderPool: any = {
    query: async (sql: string, params?: any[]) => {
      if (simulateDbOutage) {
        throw new Error('Transient PostgreSQL timeout');
      }
      if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|SELECT 1/i.test(sql)) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('FROM drama_catalog')) {
        if (sql.includes('WHERE (LOWER(slug) = ANY($1::text[]) OR drama_id = $2)')) {
          const candidates = (params?.[0] as string[] | undefined)?.map((s) => s.toLowerCase()) ?? [];
          const hit = mockCatalogRows.find(
            (r) => candidates.includes(r.slug.toLowerCase()) || r.drama_id === String(params?.[1] || '')
          );
          return { rows: hit ? [hit] : [], rowCount: hit ? 1 : 0 };
        }
        return { rows: mockCatalogRows, rowCount: mockCatalogRows.length };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  _setDbPoolForTest(multiProviderPool);

  await withTestServer(
    (url) => {
      if (url.includes('/melolov2/detail') || url.includes('/dramaboxv2/detail') || url.includes('/animex/detail')) {
        return new Response(
          JSON.stringify({
            data: {
              bookId: 'ml-101',
              bookName: 'Rahasia Putri Kopi',
              coverWap: 'https://img.layar-drama.xyz/ml-101.jpg',
              introduction: 'Kisah pewaris kedai kopi yang menyembunyikan jati dirinya.',
              chapterCount: 55,
              tags: ['Romance', 'CEO'],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async (base) => {
      // Populate healthy sitemap cache first, then simulate DB outage & confirm 200 healthy XML survives
      const healthyResponses = await Promise.all(
        [1, 2, 3, 4].map((p) => fetch(`${base}/sitemaps/dramas-${p}.xml`))
      );
      for (const r of healthyResponses) {
        assert.equal(r.status, 200);
      }
      const healthyXml = (await Promise.all(healthyResponses.map((r) => r.text()))).join('\n');
      assert.ok(healthyXml.includes('https://layar-drama.xyz/melolov2/detail/rahasia-putri-kopi'));
      assert.ok(healthyXml.includes('https://layar-drama.xyz/dramaboxv2/detail/takdir-sang-presiden'));
      assert.ok(healthyXml.includes('https://layar-drama.xyz/animex/detail/pendekar-pedang-langit'));

      simulateDbOutage = true;
      clearSitemapServiceCache(); // Even if TTL record is cleared, verify DB outage never yields 503
      const outageIndex = await fetch(`${base}/sitemap.xml`);
      assert.equal(outageIndex.status, 200);
      simulateDbOutage = false;

      // Verify Home, Explore, Trending, Latest, and MeloLoV2/DramaBoxV2/AnimeX Detail internal linking & Indonesian SEO
      const googlebotHeaders = { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' };
      const [homeHtml, exploreHtml, trendingHtml, latestHtml, detailHtml] = await Promise.all([
        fetch(`${base}/?lang=id`, { headers: googlebotHeaders }).then((r) => r.text()),
        fetch(`${base}/explore?lang=id`, { headers: googlebotHeaders }).then((r) => r.text()),
        fetch(`${base}/trending?lang=id`, { headers: googlebotHeaders }).then((r) => r.text()),
        fetch(`${base}/latest?lang=id`, { headers: googlebotHeaders }).then((r) => r.text()),
        fetch(`${base}/melolov2/detail/rahasia-putri-kopi?lang=id`, { headers: googlebotHeaders }).then((r) => r.text()),
      ]);

      for (const [label, html] of [
        ['home', homeHtml],
        ['explore', exploreHtml],
        ['trending', trendingHtml],
        ['latest', latestHtml],
        ['detail', detailHtml],
      ] as const) {
        assert.match(html, /<html[^>]+lang="id"/i, `${label} must set <html lang="id">`);
        assert.match(html, /property="og:locale"\s+content="id_ID"/i, `${label} must set og:locale=id_ID`);
        assert.doesNotMatch(html, /LegacyMirror|legacy-mirror/i, `${label} must not leak legacy brand`);
      }

      // Home contains real canonical <a href> links to melolov2, dramaboxv2, and animex detail pages
      assert.ok(homeHtml.includes('href="https://layar-drama.xyz/melolov2/detail/rahasia-putri-kopi"'));
      assert.ok(homeHtml.includes('href="https://layar-drama.xyz/dramaboxv2/detail/takdir-sang-presiden"'));
      assert.ok(homeHtml.includes('href="https://layar-drama.xyz/animex/detail/pendekar-pedang-langit"'));

      // Explore, Trending, Latest, and Detail contain real canonical <a href> links to related dramas
      assert.ok(exploreHtml.includes('href="https://layar-drama.xyz/melolov2/detail/rahasia-putri-kopi"'));
      assert.ok(trendingHtml.includes('href="https://layar-drama.xyz/dramaboxv2/detail/takdir-sang-presiden"'));
      assert.ok(latestHtml.includes('href="https://layar-drama.xyz/animex/detail/pendekar-pedang-langit"'));
      assert.ok(detailHtml.includes('href="https://layar-drama.xyz/dramaboxv2/detail/takdir-sang-presiden"'));
      assert.ok(detailHtml.includes('href="https://layar-drama.xyz/animex/detail/pendekar-pedang-langit"'));

      // Detail Indonesian SEO headings & factual metadata
      assert.match(detailHtml, /Sinopsis &amp; Informasi Episode/i);
      assert.match(detailHtml, /Rahasia Putri Kopi \| LayarDrama/);
      assert.match(detailHtml, /Daftar Episode \(55\)/i);
      assert.match(homeHtml, /streaming drama/i);
      assert.match(homeHtml, /sinopsis/i);
      assert.match(homeHtml, /episode lengkap/i);
      assert.match(homeHtml, /nonton drama pendek/i);
      assert.match(homeHtml, /drama pendek sub indo/i);
      assert.match(homeHtml, /streaming drama asia/i);
      assert.equal((homeHtml.match(/<h1\b/gi) || []).length, 1, 'Home SSR must have exactly one <h1>');
      assert.match(homeHtml, /<h2>Akulah yang Tentukan Kemenangan<\/h2>/);
      assert.match(homeHtml, /<h2>\(Sulih Suara\) Ayah Pendiam, Dewa Kematian<\/h2>/);
      assert.match(homeHtml, /<h2>Surga Kejam Obsesi Gelap<\/h2>/);
      assert.match(homeHtml, /<h2>Hotel di Tengah Kiamat 1<\/h2>/);
      assert.match(homeHtml, /<h2>Mendadak Jadi Istri Miliuner<\/h2>/);
      assert.match(homeHtml, /<h2>Kejutan Putri yang Bodoh \(Sulih Suara\)<\/h2>/);
      assert.match(homeHtml, /Tonton Sekarang/);
      assert.match(
        homeHtml,
        /href="https:\/\/layar-drama\.xyz\/(?:explore\?q=Akulah%20yang%20Tentukan%20Kemenangan|[^"]+\/detail\/[^"]+)"/
      );
      const exploreQueryRes = await fetch(
        `${base}/explore?q=${encodeURIComponent('Akulah yang Tentukan Kemenangan')}`,
        { headers: googlebotHeaders }
      );
      assert.equal(exploreQueryRes.status, 200);

      // WIB for Indonesian vs UTC for English/other
      assert.equal(getCanonicalTimeZone('id'), 'Asia/Jakarta');
      assert.equal(getCanonicalTimeZone('en'), 'UTC');
    }
  );
});

test('16. Internal linking (72 items SSR), crawl-able ?page=2 pagination across provider/explore/genre/tag/category/movies, 8-12 detail related links, and sitemap v2 blocking', async (t) => {
  clearSitemapServiceCache();

  const genresCycle = [
    ['Romance', 'CEO'],
    ['Romance', 'Revenge'],
    ['Action', 'Fantasy'],
  ];
  const mockCatalogRows = Array.from({ length: 150 }, (_, idx) => {
    const n = idx + 1;
    const provider =
      n <= 90 ? 'MeloLoV2' : n <= 120 ? 'DramaBoxV2' : 'AnimeX';
    const provSlug = provider.toLowerCase();
    const slug = `${provSlug}-drama-${n}`;
    const genres = n <= 90 ? genresCycle[idx % genresCycle.length] : ['Romance', 'Action'];
    return {
      slug,
      drama_id: `${provSlug}-id-${n}`,
      provider,
      title: `${provider} Drama ${n}`,
      description: `Sinopsis drama pendek ${provider} episode lengkap ke-${n} sub Indo gratis di LayarDrama.`,
      cover: `https://img.layar-drama.xyz/${slug}.jpg`,
      chapter_count: 45 + (n % 30),
      genres,
      status: 'completed',
      rating: 4.9,
      popularity_score: 10000 - n,
      updated_at: new Date(Date.UTC(2026, 11, 2, 3, 0, 0) - n * 60_000),
    };
  });

  const mockMoviesRows = Array.from({ length: 90 }, (_, idx) => {
    const n = idx + 1;
    const slug = `film-seru-indonesia-${n}`;
    return {
      slug,
      title: `Film Seru Indonesia ${n}`,
      synopsis: `Nonton film penuh ${n} kualitas HD sub Indo di LayarDrama.`,
      cover: `https://img.layar-drama.xyz/${slug}.jpg`,
      cover_hz: `https://img.layar-drama.xyz/${slug}-hz.jpg`,
      poster: `https://img.layar-drama.xyz/${slug}.jpg`,
      movie_type: 'movie',
      genres: ['Action', 'Drama'],
      detail_verified: true,
      popularity_score: 5000 - n,
      updated_at: new Date(Date.UTC(2026, 11, 2, 2, 0, 0) - n * 60_000),
    };
  });

  const largePool: any = {
    query: async (sql: string, params: any[] = []) => {
      if (
        /CREATE TABLE|CREATE INDEX|ALTER TABLE/i.test(sql) ||
        /^SELECT\s+1(?:\s|;|$)/i.test(sql.trim())
      ) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }

      // Movies paginated query
      if (sql.includes('FROM movies') && sql.includes('COUNT(*) OVER()')) {
        const limit = Number(params[0]) || 72;
        const offset = Number(params[1]) || 0;
        const slice = mockMoviesRows.slice(offset, offset + limit).map((r) => ({
          ...r,
          total_count: String(mockMoviesRows.length),
        }));
        return { rows: slice, rowCount: slice.length };
      }

      if (sql.includes('FROM drama_catalog')) {
        // Detail lookup by slug/id
        if (sql.includes('WHERE (LOWER(slug) = ANY($1::text[]) OR drama_id = $2)')) {
          const candidates = (params?.[0] as string[] | undefined)?.map((s) => s.toLowerCase()) ?? [];
          const hit = mockCatalogRows.find(
            (r) => candidates.includes(r.slug.toLowerCase()) || r.drama_id === String(params?.[1] || '')
          );
          if (!hit) return { rows: [], rowCount: 0 };
          return {
            rows: [
              {
                ...hit,
                drama_json: {
                  bookId: hit.drama_id,
                  bookName: hit.title,
                  title: hit.title,
                  provider: hit.provider,
                  slug: hit.slug,
                  cover: hit.cover,
                  introduction: hit.description,
                  chapterCount: hit.chapter_count,
                  tags: hit.genres,
                },
              },
            ],
            rowCount: 1,
          };
        }

        // Filtered paginated catalog query (filterCatalogFromDb)
        if (sql.includes('COUNT(*) OVER()::text AS total_count')) {
          const limit = Number(params[params.length - 2]) || 72;
          const offset = Number(params[params.length - 1]) || 0;
          let filtered = [...mockCatalogRows];

          const provMatch = sql.match(/LOWER\(provider\)\s*=\s*LOWER\(\$(\d+)\)/i);
          if (provMatch) {
            const pVal = String(params[Number(provMatch[1]) - 1] || '').toLowerCase();
            filtered = filtered.filter((r) => r.provider.toLowerCase() === pVal);
          }

          const genreMatch = sql.match(/g ILIKE \$(\d+)/i);
          if (genreMatch) {
            const rawPattern = String(params[Number(genreMatch[1]) - 1] || '').replace(/%/g, '').toLowerCase();
            if (rawPattern) {
              filtered = filtered.filter(
                (r) =>
                  r.genres.some((g) => g.toLowerCase().includes(rawPattern)) ||
                  r.title.toLowerCase().includes(rawPattern) ||
                  r.description.toLowerCase().includes(rawPattern)
              );
            }
          }

          const total = filtered.length;
          const slice = filtered.slice(offset, offset + limit).map((r) => ({
            slug: r.slug,
            status: r.status,
            rating: r.rating,
            total_count: String(total),
            drama_json: {
              bookId: r.drama_id,
              bookName: r.title,
              title: r.title,
              provider: r.provider,
              slug: r.slug,
              cover: r.cover,
              introduction: r.description,
              chapterCount: r.chapter_count,
              tags: r.genres,
            },
          }));
          return { rows: slice, rowCount: slice.length };
        }

        // Sitemap catalog list
        return { rows: mockCatalogRows, rowCount: mockCatalogRows.length };
      }

      return { rows: [], rowCount: 0 };
    },
  };

  _setDbPoolForTest(largePool);
  t.after(() => {
    _setDbPoolForTest(null);
    clearSitemapServiceCache();
  });

  await withTestServer(
    (url) => {
      if (url.includes('/melolov2/detail')) {
        return new Response(
          JSON.stringify({
            data: {
              bookId: 'melolov2-id-1',
              bookName: 'MeloLoV2 Drama 1',
              coverWap: 'https://img.layar-drama.xyz/melolov2-drama-1.jpg',
              introduction:
                'Sinopsis drama pendek MeloLoV2 episode lengkap ke-1 sub Indo gratis di LayarDrama.',
              chapterCount: 46,
              tags: ['Romance', 'CEO'],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async (base) => {
      const botHeaders = {
        'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)',
      };
      const inspectionHeaders = {
        'User-Agent': 'Mozilla/5.0 (compatible; Google-InspectionTool/1.0)',
      };

      // 16a. Provider /provider/melolov2 renders 72 canonical links on page 1 and 18 links on page 2
      const [provP1, provP1Inspect, provP2] = await Promise.all([
        fetch(`${base}/provider/melolov2?lang=id`, { headers: botHeaders }).then((r) => r.text()),
        fetch(`${base}/provider/melolov2?lang=id`, { headers: inspectionHeaders }).then((r) => r.text()),
        fetch(`${base}/provider/melolov2?page=2&lang=id`, { headers: botHeaders }).then((r) => r.text()),
      ]);

      for (const html of [provP1, provP1Inspect]) {
        const detailLinks = new Set(
          Array.from(
            html.matchAll(/href="https:\/\/layar-drama\.xyz\/melolov2\/detail\/(melolov2-drama-\d+)"/g)
          ).map((m) => m[1])
        );
        assert.equal(detailLinks.size, 72, `Expected 72 unique MeloLoV2 detail links on page 1, got ${detailLinks.size}`);
        assert.ok(html.includes('href="https://layar-drama.xyz/melolov2/detail/melolov2-drama-1"'));
        assert.ok(html.includes('href="https://layar-drama.xyz/melolov2/detail/melolov2-drama-72"'));
        assert.match(html, /<link rel="next" href="https:\/\/layar-drama\.xyz\/provider\/melolov2\?page=2"/);
        assert.match(html, /<a[^>]+rel="next"[^>]+href="https:\/\/layar-drama\.xyz\/provider\/melolov2\?page=2"/);
        assert.match(html, /<link rel="canonical" href="https:\/\/layar-drama\.xyz\/provider\/melolov2"/);
        assert.match(html, /<html[^>]+lang="id"/i);
        assert.doesNotMatch(html, /LegacyMirror|legacy-mirror/i);
      }

      const provP2Links = new Set(
        Array.from(
          provP2.matchAll(/href="https:\/\/layar-drama\.xyz\/melolov2\/detail\/(melolov2-drama-\d+)"/g)
        ).map((m) => m[1])
      );
      assert.equal(provP2Links.size, 18, `Expected 18 unique MeloLoV2 links on page 2, got ${provP2Links.size}`);
      assert.ok(provP2.includes('href="https://layar-drama.xyz/melolov2/detail/melolov2-drama-73"'));
      assert.ok(provP2.includes('href="https://layar-drama.xyz/melolov2/detail/melolov2-drama-90"'));
      assert.match(provP2, /<link rel="canonical" href="https:\/\/layar-drama\.xyz\/provider\/melolov2\?page=2"/);
      assert.match(provP2, /<link rel="prev" href="https:\/\/layar-drama\.xyz\/provider\/melolov2"/);
      assert.match(provP2, /<a[^>]+rel="prev"[^>]+href="https:\/\/layar-drama\.xyz\/provider\/melolov2"/);
      assert.match(provP2, /Halaman 2/);

      // 16b. Explore, Latest, Trending, Movies, Genre, Tag, Category all render 72 items & ?page=2 links
      const [exploreP1, exploreP2, moviesP1, moviesP2, genreP1, tagP1, catP1] = await Promise.all([
        fetch(`${base}/explore?lang=id`, { headers: botHeaders }).then((r) => r.text()),
        fetch(`${base}/explore?page=2&lang=id`, { headers: botHeaders }).then((r) => r.text()),
        fetch(`${base}/movies?lang=id`, { headers: botHeaders }).then((r) => r.text()),
        fetch(`${base}/movies?page=2&lang=id`, { headers: botHeaders }).then((r) => r.text()),
        fetch(`${base}/genre/romance?lang=id`, { headers: botHeaders }).then((r) => r.text()),
        fetch(`${base}/tag/romance?lang=id`, { headers: botHeaders }).then((r) => r.text()),
        fetch(`${base}/category/ceo?lang=id`, { headers: botHeaders }).then((r) => r.text()),
      ]);

      const exploreP1Count = new Set(
        Array.from(
          exploreP1.matchAll(/href="https:\/\/layar-drama\.xyz\/(?:melolov2|dramaboxv2|animex)\/detail\/([^"]+)"/g)
        ).map((m) => m[1])
      ).size;
      assert.equal(exploreP1Count, 72);
      assert.match(exploreP1, /href="https:\/\/layar-drama\.xyz\/explore\?page=2"/);
      assert.match(exploreP2, /<link rel="canonical" href="https:\/\/layar-drama\.xyz\/explore\?page=2"/);
      assert.match(exploreP2, /href="https:\/\/layar-drama\.xyz\/explore\?page=3"/);

      const moviesP1Count = new Set(
        Array.from(
          moviesP1.matchAll(/href="https:\/\/layar-drama\.xyz\/movie\/detail\/(film-seru-indonesia-\d+)"/g)
        ).map((m) => m[1])
      ).size;
      assert.equal(moviesP1Count, 72);
      assert.match(moviesP1, /href="https:\/\/layar-drama\.xyz\/movies\?page=2"/);
      assert.ok(moviesP2.includes('href="https://layar-drama.xyz/movie/detail/film-seru-indonesia-73"'));

      const genreP1Count = new Set(
        Array.from(
          genreP1.matchAll(/href="https:\/\/layar-drama\.xyz\/(?:melolov2|dramaboxv2|animex)\/detail\/([^"]+)"/g)
        ).map((m) => m[1])
      ).size;
      assert.equal(genreP1Count, 72);
      assert.match(genreP1, /href="https:\/\/layar-drama\.xyz\/genre\/romance\?page=2"/);

      const tagP1Count = new Set(
        Array.from(
          tagP1.matchAll(/href="https:\/\/layar-drama\.xyz\/(?:melolov2|dramaboxv2|animex)\/detail\/([^"]+)"/g)
        ).map((m) => m[1])
      ).size;
      assert.equal(tagP1Count, 72);
      assert.match(tagP1, /href="https:\/\/layar-drama\.xyz\/tag\/romance\?page=2"/);

      const catP1Count = new Set(
        Array.from(
          catP1.matchAll(/href="https:\/\/layar-drama\.xyz\/(?:melolov2|dramaboxv2|animex)\/detail\/([^"]+)"/g)
        ).map((m) => m[1])
      ).size;
      assert.ok(catP1Count >= 20, `Expected category/ceo links >= 20, got ${catP1Count}`);

      // 16c. Detail page renders 8-12 related links in SSR HTML and __INITIAL_DRAMA__.related
      const detailRes = await fetch(`${base}/melolov2/detail/melolov2-drama-1?lang=id`, {
        headers: botHeaders,
      });
      assert.equal(detailRes.status, 200);
      const detailHtml = await detailRes.text();
      const relatedMatches = new Set(
        Array.from(
          detailHtml.matchAll(/href="https:\/\/layar-drama\.xyz\/(?:melolov2|dramaboxv2|animex)\/detail\/([^"]+)"/g)
        )
          .map((m) => m[1])
          .filter((slug) => slug !== 'melolov2-drama-1')
      );
      assert.ok(
        relatedMatches.size >= 8 && relatedMatches.size <= 12,
        `Expected 8-12 related drama links in detail SSR HTML, got ${relatedMatches.size}`
      );
      assert.match(detailHtml, /"related":\[/);
      assert.match(detailHtml, /<html[^>]+lang="id"/i);
      assert.match(detailHtml, /property="og:locale"\s+content="id_ID"/i);
      assert.doesNotMatch(detailHtml, /LegacyMirror|legacy-mirror/i);

      // 16d. Sitemap endpoints & /sitemaps/v2/* blocking
      const [smIdx, smStatic, smDramas1, smV2] = await Promise.all([
        fetch(`${base}/sitemap.xml`),
        fetch(`${base}/sitemaps/static.xml`),
        fetch(`${base}/sitemaps/dramas-1.xml`),
        fetch(`${base}/sitemaps/v2/dramas-1.xml`),
      ]);
      assert.equal(smIdx.status, 200);
      assert.equal(smStatic.status, 200);
      assert.equal(smDramas1.status, 200);
      assert.equal(smV2.status, 404);
      assert.match(smV2.headers.get('x-robots-tag') || '', /noindex/i);
    }
  );
});

test('17. Default Indonesian locale (without ?lang=), /provider/melolov2 __INITIAL_PROVIDER__ SSR seed, and 499/AbortError sanitization', async (t) => {
  clearSitemapServiceCache();

  // 17a. Client default active language & 499/AbortError sanitization helpers
  assert.equal(getActiveAppLanguage(), 'id');
  const err499 = new ApiHttpError(499, 'API HTTP 499 (Client Closed Request)');
  const errAbort = new DOMException('Aborted', 'AbortError');
  const errMovie499 = new Error('Movie service error (499)');
  assert.equal(isAbortedOrTransientProviderError(err499), true);
  assert.equal(isAbortedOrTransientProviderError(errAbort), true);
  assert.equal(isAbortedOrTransientProviderError(errMovie499), true);

  const sanitized499 = sanitizeProviderErrorMessage(
    err499,
    'Permintaan katalog terputus sementara.'
  );
  assert.equal(sanitized499, 'Permintaan katalog terputus sementara.');
  assert.doesNotMatch(sanitized499, /API HTTP 499|Client Closed Request/i);
  assert.equal(
    sanitizeProviderErrorMessage(errMovie499, 'Permintaan katalog terputus sementara.'),
    'Permintaan katalog terputus sementara.'
  );

  // 17b. Default / and /provider/melolov2 SSR without ?lang= render <html lang="id">, og:locale=id_ID, and __INITIAL_PROVIDER__
  const mockRows = Array.from({ length: 80 }, (_, idx) => {
    const n = idx + 1;
    return {
      slug: `melolov2-cinta-kopi-${n}`,
      drama_id: `mlv2-${n}`,
      provider: 'MeloLoV2',
      title: `MeloLoV2 Cinta Kopi ${n}`,
      description: `Sinopsis drama pendek sub Indo episode lengkap ke-${n} di LayarDrama.`,
      cover: `https://img.layar-drama.xyz/mlv2-${n}.jpg`,
      chapter_count: 50,
      genres: ['Romance', 'CEO'],
      status: 'completed',
      rating: 4.9,
      popularity_score: 5000 - n,
      updated_at: new Date(Date.UTC(2026, 11, 2, 3, 0, 0) - n * 60_000),
    };
  });

  const mockPool: any = {
    query: async (sql: string, params: any[] = []) => {
      if (
        /CREATE TABLE|CREATE INDEX|ALTER TABLE/i.test(sql) ||
        /^SELECT\s+1(?:\s|;|$)/i.test(sql.trim())
      ) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('FROM drama_catalog') && sql.includes('COUNT(*) OVER()')) {
        const limit = Number(params[params.length - 2]) || 72;
        const offset = Number(params[params.length - 1]) || 0;
        const slice = mockRows.slice(offset, offset + limit).map((r) => ({
          slug: r.slug,
          status: r.status,
          rating: r.rating,
          total_count: String(mockRows.length),
          drama_json: {
            bookId: r.drama_id,
            bookName: r.title,
            title: r.title,
            provider: r.provider,
            slug: r.slug,
            cover: r.cover,
            introduction: r.description,
            chapterCount: r.chapter_count,
            tags: r.genres,
          },
        }));
        return { rows: slice, rowCount: slice.length };
      }
      if (sql.includes('FROM drama_catalog')) {
        return { rows: mockRows.slice(0, 72), rowCount: Math.min(72, mockRows.length) };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  _setDbPoolForTest(mockPool);
  t.after(() => _setDbPoolForTest(null));

  await withTestServer(
    async () =>
      new Response(JSON.stringify({ success: true, data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    async (base) => {
      const browserHeaders = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
      };
      const botHeaders = {
        'User-Agent':
          'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      };

      const [homeBrowser, homeBot, provBrowser, provBot] = await Promise.all([
        fetch(`${base}/`, { headers: browserHeaders }).then((r) => r.text()),
        fetch(`${base}/`, { headers: botHeaders }).then((r) => r.text()),
        fetch(`${base}/provider/melolov2`, { headers: browserHeaders }).then((r) => r.text()),
        fetch(`${base}/provider/melolov2`, { headers: botHeaders }).then((r) => r.text()),
      ]);

      for (const [label, html] of [
        ['home-browser', homeBrowser],
        ['home-bot', homeBot],
        ['melolov2-browser', provBrowser],
        ['melolov2-bot', provBot],
      ] as const) {
        assert.match(html, /<html[^>]+lang="id"/i, `${label} must default to lang="id"`);
        assert.match(
          html,
          /property="og:locale"\s+content="id_ID"/i,
          `${label} must emit og:locale="id_ID"`
        );
        assert.doesNotMatch(
          html,
          /LegacyMirror|legacy-mirror\.xyz|legacy-mirror\.web\.id/i,
          `${label} must not leak legacy brand`
        );
      }

      // Provider SSR must embed window.__INITIAL_PROVIDER__ for both browser and crawler while keeping 72 SSR links + pagination
      for (const html of [provBrowser, provBot]) {
        assert.ok(
          html.includes('window.__INITIAL_PROVIDER__='),
          '/provider/melolov2 SSR must embed window.__INITIAL_PROVIDER__'
        );
        assert.match(html, /"provider":"MeloLoV2"/);
        assert.match(html, /melolov2-cinta-kopi-1/);
      }
      assert.match(provBot, /href="https:\/\/layar-drama\.xyz\/provider\/melolov2\?page=2"/);
      const botLinksCount = new Set(
        Array.from(
          provBot.matchAll(/href="https:\/\/layar-drama\.xyz\/melolov2\/detail\/([^"]+)"/g)
        ).map((m) => m[1])
      ).size;
      assert.equal(botLinksCount, 72);
    }
  );
});

test('18. LayarDrama 5 SEO fixes: 4-part dramas-4.xml recovery, unique Indonesian summary on English detail SSR (no fake rating), descriptive poster alt, /watch noindex->detail canonical, and bidirectional genre<->detail links', async (t) => {
  clearSitemapServiceCache();

  // 18a. Helper checks: slice bounds, descriptive poster alt, English detection, unique Indonesian summary without synthetic ratings
  assert.deepEqual(getDramaSitemapSliceBounds(1, 1, 4), { start: 0, end: 1 });
  assert.deepEqual(getDramaSitemapSliceBounds(4, 4, 4), { start: 3, end: 4 });
  assert.deepEqual(getDramaSitemapSliceBounds(0, 4, 4), { start: 0, end: 0 });
  assert.equal(
    buildDescriptivePosterAlt('Billionaire Secret Coffee Contract', { providerName: 'DramaBoxV2' }),
    'Poster drama pendek Billionaire Secret Coffee Contract (DramaBox V2) di LayarDrama'
  );
  assert.equal(
    buildDescriptivePosterAlt('Harbor Extraction', { providerName: 'LayarDrama Movies', isMovie: true }),
    'Poster film Harbor Extraction (LayarDrama Movies) di LayarDrama'
  );
  assert.equal(mapGenreToIndonesian('Romance'), 'Romansa');
  assert.equal(mapGenreToIndonesian('Revenge'), 'Balas Dendam');

  assert.equal(
    isPredominantlyEnglishDramaMetadata({
      title: 'Billionaire Secret Coffee Contract',
      description: 'After losing her family bakery, she signs a secret marriage contract with the city CEO.',
    }),
    true
  );
  assert.equal(
    isPredominantlyEnglishDramaMetadata({
      title: 'Rahasia Pewaris Kedai Kopi',
      description: 'Seorang barista muda yang tidak sengaja menandatangani kontrak pernikahan dengan CEO tampan di Jakarta.',
    }),
    false
  );

  const summaryA = buildUniqueIndonesianDetailSummary({
    title: 'Billionaire Secret Coffee Contract',
    providerName: 'DramaBoxV2',
    genres: ['Romance', 'CEO'],
    episodeCount: 68,
    status: 'Completed',
    year: 2026,
    area: 'China',
  });
  const summaryB = buildUniqueIndonesianDetailSummary({
    title: 'Midnight Vengeance Heir',
    providerName: 'MeloLoV2',
    genres: ['Revenge', 'Action'],
    episodeCount: 54,
    status: 'Ongoing',
    year: 2025,
  });
  assert.ok(summaryA.heading.includes('Billionaire Secret Coffee Contract'));
  assert.ok(summaryA.paragraphs.length === 2);
  assert.ok(summaryA.paragraphs.join(' ').includes('LayarDrama'));
  assert.ok(summaryA.paragraphs.join(' ').includes('68 episode'));
  assert.notEqual(summaryA.paragraphs[0], summaryB.paragraphs[0]);
  // Zero synthetic ratings in generated summary
  assert.doesNotMatch(summaryA.paragraphs.join(' '), /\brating\b|\b\d\.\d\/5\b|★/i);
  assert.doesNotMatch(summaryA.paragraphs.join(' '), /LegacyMirror|legacy-mirror/i);

  // 18b. Live server SSR tests across English detail, Indonesian detail, /watch, /genre, and /sitemaps/dramas-4.xml
  const romanceDramas = Array.from({ length: 80 }, (_, idx) => {
    const n = idx + 1;
    const isFirstEnglish = n === 1;
    const isSecondIndonesian = n === 2;
    return {
      slug: isFirstEnglish
        ? 'billionaire-secret-coffee-contract'
        : isSecondIndonesian
          ? 'cinta-di-sudut-kopi'
          : `romance-story-${n}`,
      drama_id: `kd-seo18-${n}`,
      provider: isSecondIndonesian ? 'MeloLoV2' : 'DramaBoxV2',
      title: isFirstEnglish
        ? 'Billionaire Secret Coffee Contract'
        : isSecondIndonesian
          ? 'Cinta di Sudut Kopi'
          : `Romance Story ${n}`,
      description: isFirstEnglish
        ? 'When her family cafe faces foreclosure, Evelyn agrees to a one-year marriage contract with a ruthless tech billionaire.'
        : isSecondIndonesian
          ? 'Kisah hangat tentang seorang peracik kopi yang berjuang mempertahankan kedai warisan keluarganya di tengah persaingan bisnis kota.'
          : `Kisah romantis episode pendek sub Indo nomor ${n} di LayarDrama.`,
      cover: `https://img.layar-drama.xyz/kd-seo18-${n}.jpg`,
      chapter_count: isFirstEnglish ? 68 : 50,
      genres: ['Romance', 'CEO'],
      status: 'Completed',
      rating: null,
      popularity_score: 9000 - n,
      updated_at: new Date(Date.UTC(2026, 11, 2, 10, 0, 0) - n * 60_000),
    };
  });

  const mockMoviesRows = [
    {
      slug: 'harbor-extraction-2026',
      title: 'Harbor Extraction',
      cover: 'https://img.layar-drama.xyz/harbor-2026.jpg',
      synopsis: 'A tactical rescue team infiltrates a locked-down port to recover stolen intelligence before dawn.',
      description: 'A tactical rescue team infiltrates a locked-down port to recover stolen intelligence before dawn.',
      movie_type: 'movie',
      genres: ['Action', 'Thriller'],
      detail_verified: true,
      updated_at: new Date('2026-12-02T12:00:00Z'),
    },
  ];

  const mockPool: any = {
    query: async (sql: string, params: any[] = []) => {
      if (
        /CREATE TABLE|CREATE INDEX|ALTER TABLE/i.test(sql) ||
        /^SELECT\s+1(?:\s|;|$)/i.test(sql.trim())
      ) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('FROM movies') && sql.includes('WHERE slug = $1')) {
        const hit = mockMoviesRows.find((r) => r.slug === params[0]);
        return { rows: hit ? [hit] : [], rowCount: hit ? 1 : 0 };
      }
      if (sql.includes('FROM movies')) {
        return { rows: mockMoviesRows, rowCount: mockMoviesRows.length };
      }
      if (sql.includes('FROM drama_catalog')) {
        if (sql.includes('WHERE (LOWER(slug) = ANY($1::text[]) OR drama_id = $2)')) {
          const candidates = (params?.[0] as string[] | undefined)?.map((s) => s.toLowerCase()) ?? [];
          const hit = romanceDramas.find(
            (r) => candidates.includes(r.slug.toLowerCase()) || r.drama_id === String(params?.[1] || '')
          );
          if (!hit) return { rows: [], rowCount: 0 };
          return {
            rows: [
              {
                ...hit,
                drama_json: {
                  bookId: hit.drama_id,
                  bookName: hit.title,
                  title: hit.title,
                  provider: hit.provider,
                  slug: hit.slug,
                  cover: hit.cover,
                  introduction: hit.description,
                  chapterCount: hit.chapter_count,
                  tags: hit.genres,
                },
              },
            ],
            rowCount: 1,
          };
        }
        if (sql.includes('COUNT(*) OVER()::text AS total_count')) {
          const limit = Number(params[params.length - 2]) || 72;
          const offset = Number(params[params.length - 1]) || 0;
          const slice = romanceDramas.slice(offset, offset + limit).map((r) => ({
            slug: r.slug,
            status: r.status,
            rating: r.rating,
            total_count: String(romanceDramas.length),
            drama_json: {
              bookId: r.drama_id,
              bookName: r.title,
              title: r.title,
              provider: r.provider,
              slug: r.slug,
              cover: r.cover,
              introduction: r.description,
              chapterCount: r.chapter_count,
              tags: r.genres,
            },
          }));
          return { rows: slice, rowCount: slice.length };
        }
        return { rows: romanceDramas, rowCount: romanceDramas.length };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  _setDbPoolForTest(mockPool);
  t.after(() => {
    _setDbPoolForTest(null);
    clearSitemapServiceCache();
  });

  await withTestServer(
    (url) => {
      if (url.includes('/lk21/detail')) {
        return new Response(
          JSON.stringify({
            id: 'mv-harbor-2026',
            slug: 'harbor-extraction-2026',
            title: 'Harbor Extraction',
            cover: 'https://img.layar-drama.xyz/harbor-2026.jpg',
            poster: 'https://img.layar-drama.xyz/harbor-2026.jpg',
            synopsis:
              'A tactical rescue team infiltrates a locked-down port to recover stolen intelligence before dawn.',
            genres: ['Action', 'Thriller'],
            year: 2026,
            quality: 'HD',
            type: 'movie',
            providers: [{ name: 'TurboHD', url: 'https://player.example.com/harbor-2026' }],
            recommendations: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/lk21/episodes')) {
        return new Response(
          JSON.stringify({ episodes: [{ episode: 1, title: 'Full Movie' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ success: true, data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async (base) => {
      const botHeaders = {
        'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      };

      // Fix 1: /sitemaps/dramas-4.xml returns 200 valid XML & /sitemaps/v2/* stays 404 noindex
      const [smIdx, sm4, smV2] = await Promise.all([
        fetch(`${base}/sitemap.xml`),
        fetch(`${base}/sitemaps/dramas-4.xml`),
        fetch(`${base}/sitemaps/v2/dramas-4.xml`),
      ]);
      assert.equal(smIdx.status, 200);
      assert.equal(sm4.status, 200);
      assert.match(sm4.headers.get('content-type') || '', /^application\/xml;\s*charset=utf-8$/i);
      const smIdxXml = await smIdx.text();
      assert.ok(smIdxXml.includes('https://layar-drama.xyz/sitemaps/dramas-4.xml'));
      const sm4Xml = await sm4.text();
      assert.match(sm4Xml, /<urlset\s+xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/);
      assert.equal(smV2.status, 404);
      assert.match(smV2.headers.get('x-robots-tag') || '', /noindex,\s*nofollow/i);

      // Fix 2, 3 & 5 on English detail SSR page
      const enDetailRes = await fetch(
        `${base}/dramaboxv2/detail/billionaire-secret-coffee-contract`,
        { headers: botHeaders }
      );
      assert.equal(enDetailRes.status, 200);
      const enDetailHtml = await enDetailRes.text();
      assert.match(enDetailHtml, /<section class="kd-id-summary" aria-label="Ringkasan Bahasa Indonesia">/);
      assert.ok(enDetailHtml.includes('68 episode'));
      assert.ok(enDetailHtml.includes('LayarDrama'));
      assert.doesNotMatch(enDetailHtml, /★|\b\d\.\d\/5\b/);
      assert.match(
        enDetailHtml,
        /alt="Poster drama pendek Billionaire Secret Coffee Contract \(DramaBox V2\) di LayarDrama"/
      );
      // Fix 5: Detail -> Genre links back to /genre/{slug}
      assert.match(
        enDetailHtml,
        /<a href="https:\/\/layar-drama\.xyz\/genre\/romance">Romance<\/a>/
      );
      assert.match(
        enDetailHtml,
        /<a href="https:\/\/layar-drama\.xyz\/genre\/ceo">CEO<\/a>/
      );

      // Indonesian detail page should NOT render redundant kd-id-summary block
      const idDetailRes = await fetch(`${base}/melolov2/detail/cinta-di-sudut-kopi`, {
        headers: botHeaders,
      });
      assert.equal(idDetailRes.status, 200);
      const idDetailHtml = await idDetailRes.text();
      assert.doesNotMatch(idDetailHtml, /<section class="kd-id-summary"/);
      assert.match(
        idDetailHtml,
        /alt="Poster drama pendek Cinta di Sudut Kopi \(MeloLo V2\) di LayarDrama"/
      );

      // Fix 4: /watch routes (drama & movie) stay noindex, nofollow with canonical -> /detail/
      const [watchDramaRes, watchMovieRes] = await Promise.all([
        fetch(`${base}/dramaboxv2/watch/billionaire-secret-coffee-contract?ep=5`, {
          headers: botHeaders,
        }),
        fetch(`${base}/movie/watch/harbor-extraction-2026?ep=1`, { headers: botHeaders }),
      ]);
      for (const [label, res, expectedCanonical] of [
        [
          'drama-watch',
          watchDramaRes,
          'https://layar-drama.xyz/dramaboxv2/detail/billionaire-secret-coffee-contract',
        ],
        [
          'movie-watch',
          watchMovieRes,
          'https://layar-drama.xyz/movie/detail/harbor-extraction-2026',
        ],
      ] as const) {
        assert.equal(res.status, 200, `${label} must return 200`);
        assert.match(
          res.headers.get('x-robots-tag') || '',
          /noindex,\s*nofollow/i,
          `${label} must send X-Robots-Tag: noindex, nofollow`
        );
        const html = await res.text();
        assert.match(
          html,
          /<meta\s+name="robots"\s+content="noindex,\s*nofollow"/i,
          `${label} must emit meta robots noindex, nofollow`
        );
        assert.equal(
          extractTagContent(html, /<link\s+rel="canonical"\s+href="([^"]+)"/i),
          expectedCanonical,
          `${label} canonical must point to detail URL`
        );
        assert.equal(
          extractTagContent(html, /<meta\s+property="og:url"\s+content="([^"]+)"/i),
          expectedCanonical,
          `${label} og:url must point to detail URL`
        );
      }

      // Fix 5 & Fix 3 on /genre/romance & /genre/romance?page=2 SSR pages
      const [genreP1Res, genreP2Res] = await Promise.all([
        fetch(`${base}/genre/romance`, { headers: botHeaders }),
        fetch(`${base}/genre/romance?page=2`, { headers: botHeaders }),
      ]);
      assert.equal(genreP1Res.status, 200);
      assert.equal(genreP2Res.status, 200);
      const [genreP1Html, genreP2Html] = await Promise.all([genreP1Res.text(), genreP2Res.text()]);
      assert.ok(
        genreP1Html.includes(
          'href="https://layar-drama.xyz/dramaboxv2/detail/billionaire-secret-coffee-contract"'
        )
      );
      assert.ok(
        genreP1Html.includes(
          'alt="Poster drama pendek Billionaire Secret Coffee Contract (DramaBox V2) di LayarDrama"'
        )
      );
      assert.match(genreP1Html, /href="https:\/\/layar-drama\.xyz\/genre\/romance\?page=2"/);
      assert.ok(
        genreP2Html.includes('href="https://layar-drama.xyz/dramaboxv2/detail/romance-story-73"')
      );
      assert.match(
        genreP2Html,
        /<link\s+rel="canonical"\s+href="https:\/\/layar-drama\.xyz\/genre\/romance\?page=2"/
      );
      assert.doesNotMatch(
        `${enDetailHtml}\n${genreP1Html}`,
        /LegacyMirror|Legacy Mirror|legacy-mirror\.web\.id|legacy-mirror\.xyz/i
      );
    }
  );
});

test('19. Audit Fixes: sanitize image:caption/synopses/alt (no fake ratings), 120-200 word ID summary on crawled EN details, /latest SSR + dedup + ?page=2, visible /genre/ceo-romance FAQs, and brand/WIB/UTC/sitemap rules', async (t) => {
  clearSitemapServiceCache();

  // 19a. Sanitization unit checks (HTML, source/API notes, handles/URLs, legacy brands, fake ratings, NSFW)
  const pollutedSynopsis =
    '<p>Hidden boxing champion Kenji protects his sister from ruthless mob syndicates &amp; corrupt heirs.</p> Join Telegram https://t.me/spamchannel @freedrama! Watch explicit sex porn xxx 18+ scenes here. Source: MolaTV API [Auto-translated] Rating: 4.9/5 ★ api.molatv.id';
  const cleanedPlot = cleanSeoDescription(pollutedSynopsis);
  assert.ok(cleanedPlot.includes('Hidden boxing champion Kenji protects his sister'));
  assert.doesNotMatch(
    cleanedPlot,
    /<p>|&amp;|t\.me\/|@freedrama|MolaTV|Auto-translated|Source:|porn|xxx|18\+|LegacyMirror|legacy-mirror|4\.9\/5|★/i
  );

  // Pure NSFW / promo text collapses to empty so dirty captions are omitted
  assert.equal(
    cleanSeoDescription('Join Telegram @leaks https://t.me/abc bokep porno xxx 18+'),
    ''
  );
  // Placeholder alt titles still resolve to unique descriptive alt text
  assert.equal(
    buildDescriptivePosterAlt('Poster', { providerName: 'DramaBoxV2' }),
    'Poster drama pendek Serial Pendek (DramaBox V2) di LayarDrama'
  );
  assert.doesNotMatch(
    buildDescriptivePosterAlt('The Mafia Boss\'s Unexpected Bride', { providerName: 'MeloLoV2' }),
    /★|\b\d\.\d\/5\b|\brating\b/i
  );

  // 19b. Mock catalog containing crawled EN titles, dirty upstream caption, duplicate /latest entries, and CEO Romance items
  const auditDramas: Array<{
    slug: string;
    drama_id: string;
    provider: string;
    title: string;
    description: string;
    cover: string;
    chapter_count: number;
    genres: string[];
    status: string;
    rating: number | null;
    popularity_score: number;
    updated_at: Date;
  }> = [
    {
      slug: 'the-boxing-champ-hidden-in-the-mob',
      drama_id: 'kd-audit-box-1',
      provider: 'DramaBoxV2',
      title: 'The Boxing Champ Hidden in the Mob',
      description:
        '<p>An undefeated boxing champion goes undercover inside an underground mob family to uncover his brother’s disappearance.</p> Source: MolaTV API [Auto-translated] https://t.me/leaks @spam Rating: 4.8/5 ★',
      cover: 'https://img.layar-drama.xyz/audit-box-1.jpg',
      chapter_count: 62,
      genres: ['Action', 'Drama'],
      status: 'Completed',
      rating: null,
      popularity_score: 9999,
      updated_at: new Date('2026-12-03T05:00:00Z'),
    },
    {
      slug: 'the-mafia-boss-s-unexpected-bride',
      drama_id: 'kd-audit-mafia-2',
      provider: 'MeloLoV2',
      title: "The Mafia Boss's Unexpected Bride",
      description:
        'Forced into a marriage contract to save her hospital clinic, a fearless surgeon wins the loyalty of a feared mafia boss. Join WA @promo api.molatv.id',
      cover: 'https://img.layar-drama.xyz/audit-mafia-2.jpg',
      chapter_count: 58,
      genres: ['Romance', 'CEO'],
      status: 'Ongoing',
      rating: null,
      popularity_score: 9950,
      updated_at: new Date('2026-12-03T04:50:00Z'),
    },
    {
      slug: 'pure-nsfw-caption-drama',
      drama_id: 'kd-audit-nsfw-3',
      provider: 'NetShort',
      title: 'Clean Drama Title Without Dirty Caption',
      description: 'Join Telegram @adult https://t.me/nsfw bokep xxx 18+ promo channel',
      cover: 'https://img.layar-drama.xyz/audit-nsfw-3.jpg',
      chapter_count: 24,
      genres: ['Romance', 'CEO'],
      status: 'Completed',
      rating: null,
      popularity_score: 9900,
      updated_at: new Date('2026-12-03T04:40:00Z'),
    },
    // Intentional duplicate title entry with distinct canonical URLs to prove SSR /latest deduplication
    {
      slug: 'duplicate-ceo-vow',
      drama_id: 'kd-audit-dup-a',
      provider: 'DramaBoxV2',
      title: 'Duplicate CEO Vow',
      description: 'First copy of Duplicate CEO Vow on LayarDrama.',
      cover: 'https://img.layar-drama.xyz/audit-dup-a.jpg',
      chapter_count: 45,
      genres: ['Romance', 'CEO'],
      status: 'Completed',
      rating: null,
      popularity_score: 9850,
      updated_at: new Date('2026-12-03T04:30:00Z'),
    },
    {
      slug: 'duplicate-ceo-vow-2',
      drama_id: 'kd-audit-dup-b',
      provider: 'DramaBoxV2',
      title: 'Duplicate CEO Vow',
      description: 'Second duplicate copy that must never appear twice on /latest.',
      cover: 'https://img.layar-drama.xyz/audit-dup-b.jpg',
      chapter_count: 45,
      genres: ['Romance', 'CEO'],
      status: 'Completed',
      rating: null,
      popularity_score: 9849,
      updated_at: new Date('2026-12-03T04:29:00Z'),
    },
  ];

  for (let i = 6; i <= 85; i++) {
    auditDramas.push({
      slug: `ceo-romance-series-${i}`,
      drama_id: `kd-audit-${i}`,
      provider: i % 2 === 0 ? 'DramaBoxV2' : 'NetShort',
      title: `CEO Romance Series ${i}`,
      description: `Kisah CEO dan romansa perusahaan episode lengkap nomor ${i}.`,
      cover: `https://img.layar-drama.xyz/audit-${i}.jpg`,
      chapter_count: 50,
      genres: ['Romance', 'CEO'],
      status: 'Completed',
      rating: null,
      popularity_score: 9800 - i,
      updated_at: new Date(Date.UTC(2026, 11, 3, 4, 0, 0) - i * 60_000),
    });
  }

  const mockPool: any = {
    query: async (sql: string, params: any[] = []) => {
      if (
        /CREATE TABLE|CREATE INDEX|ALTER TABLE/i.test(sql) ||
        /^SELECT\s+1(?:\s|;|$)/i.test(sql.trim())
      ) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('FROM drama_catalog')) {
        if (sql.includes('WHERE (LOWER(slug) = ANY($1::text[]) OR drama_id = $2)')) {
          const candidates = (params?.[0] as string[] | undefined)?.map((s) => s.toLowerCase()) ?? [];
          const hit = auditDramas.find(
            (r) => candidates.includes(r.slug.toLowerCase()) || r.drama_id === String(params?.[1] || '')
          );
          if (!hit) return { rows: [], rowCount: 0 };
          return {
            rows: [
              {
                ...hit,
                drama_json: {
                  bookId: hit.drama_id,
                  bookName: hit.title,
                  title: hit.title,
                  provider: hit.provider,
                  slug: hit.slug,
                  cover: hit.cover,
                  introduction: hit.description,
                  chapterCount: hit.chapter_count,
                  tags: hit.genres,
                  status: hit.status,
                },
              },
            ],
            rowCount: 1,
          };
        }
        if (sql.includes('COUNT(*) OVER()::text AS total_count')) {
          const limit = Number(params[params.length - 2]) || 72;
          const offset = Number(params[params.length - 1]) || 0;
          const slice = auditDramas.slice(offset, offset + limit).map((r) => ({
            slug: r.slug,
            status: r.status,
            rating: r.rating,
            total_count: String(auditDramas.length),
            drama_json: {
              bookId: r.drama_id,
              bookName: r.title,
              title: r.title,
              provider: r.provider,
              slug: r.slug,
              cover: r.cover,
              introduction: r.description,
              chapterCount: r.chapter_count,
              tags: r.genres,
              status: r.status,
            },
          }));
          return { rows: slice, rowCount: slice.length };
        }
        return { rows: auditDramas, rowCount: auditDramas.length };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  _setDbPoolForTest(mockPool);
  t.after(() => {
    _setDbPoolForTest(null);
    clearSitemapServiceCache();
  });

  await withTestServer(
    () =>
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    async (base) => {
      const botHeaders = {
        'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      };

      // Check sanitized sitemap image:caption
      const smAllXml = (
        await Promise.all([1, 2, 3, 4].map((p) => fetch(`${base}/sitemaps/dramas-${p}.xml`).then((r) => r.text())))
      ).join('\n');
      assert.doesNotMatch(
        smAllXml,
        /MolaTV API|Auto-translated|t\.me\/leaks|@freedrama|@adult|bokep|4\.8\/5|LegacyMirror|legacy-mirror/i
      );
      assert.ok(smAllXml.includes('An undefeated boxing champion goes undercover inside an underground mob family'));

      // Check both crawled EN detail SSR pages
      for (const [pathSlug, expectedTitle, expectedProvSlug] of [
        ['the-boxing-champ-hidden-in-the-mob', 'The Boxing Champ Hidden in the Mob', 'dramaboxv2'],
        ['the-mafia-boss-s-unexpected-bride', "The Mafia Boss's Unexpected Bride", 'melolov2'],
      ] as const) {
        const res = await fetch(`${base}/${expectedProvSlug}/detail/${pathSlug}`, {
          headers: botHeaders,
        });
        assert.equal(res.status, 200);
        const html = await res.text();
        assert.ok(html.includes(`<h1 itemprop="name">${expectedTitle}</h1>`));
        const summaryMatch = html.match(
          /<section class="kd-id-summary" aria-label="Ringkasan Bahasa Indonesia">([\s\S]*?)<\/section>/
        );
        assert.ok(summaryMatch, `${pathSlug} must render Bahasa Indonesia summary in SSR HTML`);
        const paragraphTexts = Array.from(summaryMatch![1].matchAll(/<p>([\s\S]*?)<\/p>/g)).map((m) =>
          m[1].replace(/<[^>]+>/g, ' ').trim()
        );
        assert.equal(paragraphTexts.length, 2);
        const totalWords = paragraphTexts
          .join(' ')
          .split(/\s+/)
          .filter(Boolean).length;
        assert.ok(
          totalWords >= 120 && totalWords <= 200,
          `${pathSlug} ID summary word count expected 120-200, got ${totalWords}`
        );
        assert.doesNotMatch(html, /MolaTV API|Auto-translated|t\.me\/leaks|@promo|LegacyMirror|legacy-mirror|★|\b4\.8\/5\b/i);
        // Related drama links + provider link + genre link
        const relatedSection = html.match(/<section aria-label="[^"]*Rekomendasi[^"]*">([\s\S]*?)<\/section>/);
        assert.ok(relatedSection);
        const relCount = (relatedSection![1].match(/<li><a href=/g) || []).length;
        assert.ok(relCount >= 5 && relCount <= 12, `Expected 5-12 related links, got ${relCount}`);
        assert.ok(html.includes(`href="https://layar-drama.xyz/provider/${expectedProvSlug}"`));
        assert.match(html, /href="https:\/\/layar-drama\.xyz\/genre\//);
      }

      // Check /latest & /latest?page=2 SSR + strict deduplication
      const [latest1Res, latest2Res] = await Promise.all([
        fetch(`${base}/latest`, { headers: botHeaders }),
        fetch(`${base}/latest?page=2`, { headers: botHeaders }),
      ]);
      assert.equal(latest1Res.status, 200);
      assert.equal(latest2Res.status, 200);
      const [latest1Html, latest2Html] = await Promise.all([latest1Res.text(), latest2Res.text()]);
      assert.equal(
        extractTagContent(latest1Html, /<link\s+rel="canonical"\s+href="([^"]+)"/i),
        'https://layar-drama.xyz/latest'
      );
      assert.equal(
        extractTagContent(latest2Html, /<link\s+rel="canonical"\s+href="([^"]+)"/i),
        'https://layar-drama.xyz/latest?page=2'
      );
      assert.match(latest1Html, /href="https:\/\/layar-drama\.xyz\/latest\?page=2"/);
      assert.ok(latest1Html.includes('The Boxing Champ Hidden in the Mob'));
      // Duplicate title must render at most ONCE in the SSR card list
      const dupMatches =
        latest1Html.match(
          /<li><a href="https:\/\/layar-drama\.xyz\/dramaboxv2\/detail\/duplicate-ceo-vow(?:-2)?">/g
        ) || [];
      assert.equal(dupMatches.length, 1, 'Duplicate CEO Vow must appear once on /latest after deduplication');
      assert.ok(latest2Html.includes('CEO Romance Series 80'));

      // Check /genre/ceo-romance renders visible FAQ questions AND answers directly in SSR HTML
      const ceoRes = await fetch(`${base}/genre/ceo-romance`, { headers: botHeaders });
      assert.equal(ceoRes.status, 200);
      const ceoHtml = await ceoRes.text();
      assert.match(ceoHtml, /<section aria-label="Frequently Asked Questions">/);
      assert.ok(ceoHtml.includes('Apakah serial genre CEO Romance dilengkapi subtitle Indonesia?'));
      assert.ok(ceoHtml.includes('Ya. LayarDrama menyediakan subtitle Bahasa Indonesia (Sub Indo)'));
      assert.ok(ceoHtml.includes('Bisakah menyaring genre CEO Romance berdasarkan status Tamat atau Rating?'));
      assert.ok(ceoHtml.includes('Bisa. Gunakan filter Status (Completed / Ongoing)'));

      // Timezone & sitemap index preservation
      assert.equal(getCanonicalTimeZone('id'), 'Asia/Jakarta');
      assert.equal(getCanonicalTimeZone('en'), 'UTC');
      assert.ok(formatCanonicalTime(Date.UTC(2026, 11, 3, 12, 0, 0), 'id').includes('WIB'));
      assert.ok(formatCanonicalTime(Date.UTC(2026, 11, 3, 12, 0, 0), 'en').includes('UTC'));
      const [idxXml, v2Res] = await Promise.all([
        fetch(`${base}/sitemap.xml`).then((r) => r.text()),
        fetch(`${base}/sitemaps/v2/dramas-1.xml`),
      ]);
      assert.ok(idxXml.includes('/sitemaps/static.xml'));
      assert.ok(idxXml.includes('/sitemaps/dramas-4.xml'));
      assert.equal(v2Res.status, 404);
      assert.match(v2Res.headers.get('x-robots-tag') || '', /noindex,\s*nofollow/i);
      assert.doesNotMatch(`${latest1Html}\n${ceoHtml}\n${smAllXml}`, /LegacyMirror|Legacy Mirror|legacy-mirror\.web\.id|legacy-mirror\.xyz/i);
    }
  );
});

test('20. Comprehensive SEO hardening: centralized helpers, WebPage/ImageObject JSON-LD, latest page clamping, provider/genre FAQs, sitemap validation, indexing guard & audit API', async (t) => {
  clearSitemapServiceCache();

  // 1. Verify centralized sanitization helpers without false Tamat/Sub Indo claims
  const rawDirty =
    'Wrapper note: synced from https://api.example.com endpoint 200. Seorang pewaris rahasia kembali ke kota demi mengungkap konspirasi keluarganya. Join Telegram @spammer bokepindo xxx klik link bio';
  const cleaned = cleanSynopsis(rawDirty);
  assert.ok(cleaned.includes('Seorang pewaris rahasia kembali ke kota'));
  assert.doesNotMatch(
    cleaned,
    /Wrapper note|synced from|api\.example\.com|Telegram|@spammer|bokepindo|\bxxx\b|klik link/i
  );

  const caption = cleanImageCaption(
    rawDirty,
    'Pewaris Rahasia',
    'DramaBoxV2',
    false
  );
  assert.ok(caption.includes('Seorang pewaris rahasia'));
  assert.doesNotMatch(caption, /Telegram|@spammer|Wrapper note|bokepindo/i);

  const uniqTitle = generateUniqueTitle(
    {
      bookId: 'uniq-901',
      title: 'The Secret CEO Bride',
      provider: 'DramaBoxV2',
      chapterCount: 45,
      tags: ['CEO', 'Romance'],
    },
    'id'
  );
  const uniqDesc = generateUniqueMetaDescription(
    {
      bookId: 'uniq-901',
      title: 'The Secret CEO Bride',
      provider: 'DramaBoxV2',
      chapterCount: 45,
      tags: ['CEO', 'Romance'],
      description: '',
    },
    'id'
  );
  assert.ok(uniqTitle.includes('The Secret CEO Bride'));
  assert.ok(uniqTitle.includes('LayarDrama'));
  assert.doesNotMatch(uniqDesc, /\bTamat\b|\bCompleted\b/i);

  // 2. Verify Google Indexing API helper never queues /watch/ episode URLs
  const pingResults = await notifyCatalogAdditionsToGoogle([
    {
      dramaId: 'idx-901',
      provider: 'DramaBoxV2',
      slug: 'the-secret-ceo-bride',
      chapterCount: 60,
      reason: 'new_episode',
    },
  ]);
  assert.equal(pingResults.length, 1);
  assert.equal(
    pingResults[0].url,
    'https://layar-drama.xyz/dramaboxv2/detail/the-secret-ceo-bride'
  );
  assert.doesNotMatch(pingResults[0].url, /\/watch\//);

  // 3. Full SSR + Sitemap + Audit API check with mock DB rows
  const testDramas = Array.from({ length: 18 }, (_, idx) => {
    const num = idx + 1;
    const isChamp = num === 1;
    return {
      slug: isChamp ? 'the-secret-ceo-bride' : `audit-hardening-drama-${num}`,
      drama_id: `kd-hard-${num}`,
      provider: num % 2 === 1 ? 'DramaBoxV2' : 'NetShort',
      title: isChamp ? 'The Secret CEO Bride' : `Audit Hardening Drama ${num}`,
      description: isChamp
        ? 'When an undercover billionaire returns to reclaim her family empire, she clashes with her cunning rival. Wrapper note: debug response code 200 @leaks https://t.me/test'
        : `Kisah drama pendek penuh konflik keluarga dan romansa nomor ${num}.`,
      cover: `https://img.layar-drama.xyz/hardening-${num}.jpg`,
      chapter_count: 40 + num,
      genres: ['CEO', 'Romance'],
      status: num % 3 === 0 ? 'Ongoing' : '',
      rating: null,
      popularity_score: 5000 - num,
      updated_at: new Date(Date.UTC(2026, 11, 3, 6, 0, 0) - num * 60_000),
    };
  });

  const mockPool: any = {
    query: async (sql: string, params: any[] = []) => {
      if (
        /CREATE TABLE|CREATE INDEX|ALTER TABLE/i.test(sql) ||
        /^SELECT\s+1(?:\s|;|$)/i.test(sql.trim())
      ) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('FROM drama_catalog')) {
        if (sql.includes('WHERE (LOWER(slug) = ANY($1::text[]) OR drama_id = $2)')) {
          const candidates =
            (params?.[0] as string[] | undefined)?.map((s) => s.toLowerCase()) ?? [];
          const hit = testDramas.find(
            (r) =>
              candidates.includes(r.slug.toLowerCase()) ||
              r.drama_id === String(params?.[1] || '')
          );
          if (!hit) return { rows: [], rowCount: 0 };
          return {
            rows: [
              {
                ...hit,
                drama_json: {
                  bookId: hit.drama_id,
                  bookName: hit.title,
                  title: hit.title,
                  provider: hit.provider,
                  slug: hit.slug,
                  cover: hit.cover,
                  introduction: hit.description,
                  chapterCount: hit.chapter_count,
                  tags: hit.genres,
                  status: hit.status,
                },
              },
            ],
            rowCount: 1,
          };
        }
        if (sql.includes('COUNT(*) OVER()::text AS total_count')) {
          const limit = Number(params[params.length - 2]) || 72;
          const offset = Number(params[params.length - 1]) || 0;
          const slice = testDramas.slice(offset, offset + limit).map((r) => ({
            slug: r.slug,
            status: r.status,
            rating: r.rating,
            total_count: String(testDramas.length),
            drama_json: {
              bookId: r.drama_id,
              bookName: r.title,
              title: r.title,
              provider: r.provider,
              slug: r.slug,
              cover: r.cover,
              introduction: r.description,
              chapterCount: r.chapter_count,
              tags: r.genres,
              status: r.status,
            },
          }));
          return { rows: slice, rowCount: slice.length };
        }
        return { rows: testDramas, rowCount: testDramas.length };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  _setDbPoolForTest(mockPool);
  t.after(() => {
    _setDbPoolForTest(null);
    clearSitemapServiceCache();
  });

  await withTestServer(
    () =>
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    async (base) => {
      const botHeaders = {
        'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      };

      // Detail page JSON-LD @graph checks
      const detailRes = await fetch(`${base}/dramaboxv2/detail/the-secret-ceo-bride`, {
        headers: botHeaders,
      });
      assert.equal(detailRes.status, 200);
      const detailHtml = await detailRes.text();
      assert.match(detailHtml, /"@type":"WebPage"/);
      assert.match(detailHtml, /"@type":"ImageObject"/);
      assert.match(detailHtml, /"@type":"TVSeries"/);
      assert.match(detailHtml, /"@type":"BreadcrumbList"/);
      assert.doesNotMatch(detailHtml, /"@type":"AggregateRating"/);
      assert.doesNotMatch(detailHtml, /Wrapper note|@leaks|t\.me\/test/i);
      assert.ok(detailHtml.includes('href="https://layar-drama.xyz/latest"'));
      assert.ok(detailHtml.includes('href="https://layar-drama.xyz/trending"'));

      // /latest?page=999 clamps cleanly to valid catalog items instead of empty catalog
      const clampedLatestRes = await fetch(`${base}/latest?page=999`, { headers: botHeaders });
      assert.equal(clampedLatestRes.status, 200);
      const clampedLatestHtml = await clampedLatestRes.text();
      assert.ok(clampedLatestHtml.includes('/dramaboxv2/detail/'));
      assert.equal(
        extractTagContent(clampedLatestHtml, /<link\s+rel="canonical"\s+href="([^"]+)"/i),
        'https://layar-drama.xyz/latest'
      );

      // /genre/ceo-romance includes longDescription + all 4 FAQs (incl related genres)
      const genreRes = await fetch(`${base}/genre/ceo-romance`, { headers: botHeaders });
      assert.equal(genreRes.status, 200);
      const genreHtml = await genreRes.text();
      assert.ok(genreHtml.includes('Genre apa saja yang berhubungan dengan CEO Romance?'));
      assert.ok(genreHtml.includes('href="https://layar-drama.xyz/provider/dramaboxv2"'));

      // /provider/dramaboxv2 includes longDescription + FAQPage JSON-LD + visible FAQ <dl>
      const provRes = await fetch(`${base}/provider/dramaboxv2`, { headers: botHeaders });
      assert.equal(provRes.status, 200);
      const provHtml = await provRes.text();
      assert.match(provHtml, /"@type":"FAQPage"/);
      assert.match(provHtml, /<section aria-label="Frequently Asked Questions">/);
      assert.ok(provHtml.includes('DramaBoxV2'));

      // Deterministic static.xml across repeated fetches + sitemap validation report
      const [static1, static2, auditRes] = await Promise.all([
        fetch(`${base}/sitemaps/static.xml`).then((r) => r.text()),
        fetch(`${base}/sitemaps/static.xml`).then((r) => r.text()),
        fetch(`${base}/api/seo/audit-report`),
      ]);
      assert.equal(static1, static2);
      assert.equal(auditRes.status, 200);
      const auditJson = (await auditRes.json()) as {
        ok: boolean;
        sitemapValidation: {
          valid: boolean;
          watchUrlLeaks: number;
          queryStringLeaks: number;
          legacyBrandLeaks: number;
          missingCaptionCount: number;
        };
        quality: {
          rawDirtyDescriptionsDetected: number;
          dirtyAfterSanitizeCount: number;
        };
      };
      assert.equal(auditJson.ok, true);
      assert.equal(auditJson.sitemapValidation.valid, true);
      assert.equal(auditJson.sitemapValidation.watchUrlLeaks, 0);
      assert.equal(auditJson.sitemapValidation.queryStringLeaks, 0);
      assert.equal(auditJson.sitemapValidation.legacyBrandLeaks, 0);
      assert.equal(auditJson.sitemapValidation.missingCaptionCount, 0);
      assert.ok(auditJson.quality.rawDirtyDescriptionsDetected >= 1);
      assert.equal(auditJson.quality.dirtyAfterSanitizeCount, 0);

      const directReport = getSitemapValidationReport('https://layar-drama.xyz');
      assert.equal(directReport.valid, true);
    }
  );
});

test('18. On-page SEO: no home meta keywords, single H1 + H1-H3 keywords on home, and 11 keyword sub-menu routes with matching titles', async (t) => {
  clearSitemapServiceCache();

  // Verify static /index.html has no <meta name="keywords">
  const indexHtml = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
  assert.doesNotMatch(
    indexHtml,
    /<meta\b[^>]*name=["']keywords["'][^>]*>/i,
    'Static index.html must not contain <meta name="keywords">'
  );

  // Verify client CSR sources remove keywords on home and expose sub-menu navigation + headings
  const seoTs = fs.readFileSync(path.join(process.cwd(), 'src/utils/seo.ts'), 'utf8');
  assert.match(seoTs, /omitKeywords\s*\??\s*:\s*boolean/);
  assert.match(seoTs, /removeMetaTag\(['"]name['"],\s*['"]keywords['"]\)/);

  const navbarTsx = fs.readFileSync(path.join(process.cwd(), 'src/components/Navbar.tsx'), 'utf8');
  const footerTsx = fs.readFileSync(path.join(process.cwd(), 'src/components/Footer.tsx'), 'utf8');
  const appTsx = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
  assert.match(navbarTsx, /KEYWORD_SUBMENU_PAGES/);
  assert.match(footerTsx, /KEYWORD_SUBMENU_PAGES/);
  assert.match(appTsx, /KEYWORD_SUBMENU_PAGES/);
  assert.match(appTsx, /Streaming Drama Asia/i);
  assert.match(appTsx, /Nonton Drama Pendek & Drama Pendek Sub Indo/i);

  const keywordTargets = [
    { slug: 'drama-china-terbaru', keyword: 'drama china terbaru' },
    { slug: 'drama-korea-terbaru', keyword: 'drama korea terbaru' },
    { slug: 'nonton-film-pendek-online', keyword: 'nonton film pendek online' },
    { slug: 'sinopsis-drama-pendek', keyword: 'sinopsis drama pendek' },
    { slug: 'drama-romantis-pendek', keyword: 'drama romantis pendek' },
    { slug: 'drama-balas-dendam-pendek', keyword: 'drama balas dendam pendek' },
    { slug: 'nonton-drama-tanpa-iklan', keyword: 'nonton drama tanpa iklan' },
    { slug: 'daftar-drama-terbaru', keyword: 'daftar drama terbaru' },
    { slug: 'layardrama', keyword: 'layardrama' },
    { slug: 'watch-short-dramas-online', keyword: 'watch short dramas online' },
    { slug: 'asian-short-drama-sub-indo', keyword: 'asian short drama sub indo' },
  ];

  await withTestServer(
    () =>
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    async (base) => {
      const botHeaders = {
        'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      };

      // 1. Homepage checks (ID & EN)
      for (const homePath of ['/?lang=id', '/?lang=en']) {
        const res = await fetch(`${base}${homePath}`, { headers: botHeaders });
        assert.equal(res.status, 200);
        const html = await res.text();
        assert.doesNotMatch(
          html,
          /<meta\b[^>]*name=["']keywords["'][^>]*>/i,
          `${homePath} must NOT render <meta name="keywords">`
        );
        assert.equal(
          (html.match(/<h1\b/gi) || []).length,
          1,
          `${homePath} must contain strictly ONE <h1>`
        );
        assert.doesNotMatch(html, /LegacyMirror|legacy-mirror\.xyz/i);
      }

      // 2. Homepage ID headings (H1-H3) & editorial body copy must naturally include all required phrases
      const homeIdHtml = await fetch(`${base}/?lang=id`, { headers: botHeaders }).then((r) => r.text());
      const headingText = Array.from(homeIdHtml.matchAll(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/gi))
        .map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase())
        .join(' | ');
      assert.ok(headingText.includes('nonton drama pendek'), 'Home H1-H3 must contain "nonton drama pendek"');
      assert.ok(headingText.includes('drama pendek sub indo'), 'Home H1-H3 must contain "drama pendek sub indo"');
      assert.ok(headingText.includes('streaming drama asia'), 'Home H1-H3 must contain "streaming drama asia"');
      assert.ok(
        homeIdHtml.toLowerCase().includes('nonton serial pendek hd'),
        'Home SSR must contain exact phrase "nonton serial pendek hd"'
      );
      assert.ok(
        HOME_EDITORIAL_INTRO_ID.description.toLowerCase().includes('nonton serial pendek hd'),
        'HOME_EDITORIAL_INTRO_ID.description must contain "nonton serial pendek hd"'
      );
      assert.ok(
        HOME_EDITORIAL_INTRO_ID.description.toLowerCase().includes('nonton drama pendek'),
        'HOME_EDITORIAL_INTRO_ID.description must contain "nonton drama pendek"'
      );
      assert.ok(
        HOME_EDITORIAL_INTRO_ID.description.toLowerCase().includes('drama pendek sub indo'),
        'HOME_EDITORIAL_INTRO_ID.description must contain "drama pendek sub indo"'
      );
      assert.ok(
        HOME_EDITORIAL_INTRO_ID.description.toLowerCase().includes('streaming drama asia'),
        'HOME_EDITORIAL_INTRO_ID.description must contain "streaming drama asia"'
      );

      // 3. All 11 keyword sub-menu routes linked from Home SSR, return HTTP 200, and have keyword in <title>, <h1>, <h2> + WIB/UTC
      for (const item of keywordTargets) {
        assert.ok(
          homeIdHtml.includes(`href="https://layar-drama.xyz/sub-menu/${item.slug}"`),
          `Home SSR must link to /sub-menu/${item.slug}`
        );

        const [idRes, enRes, bareRes] = await Promise.all([
          fetch(`${base}/sub-menu/${item.slug}?lang=id`, { headers: botHeaders }),
          fetch(`${base}/sub-menu/${item.slug}?lang=en`, { headers: botHeaders }),
          fetch(`${base}/${item.slug}`, { redirect: 'manual', headers: botHeaders }),
        ]);

        assert.equal(idRes.status, 200, `/sub-menu/${item.slug}?lang=id must return 200`);
        assert.equal(enRes.status, 200, `/sub-menu/${item.slug}?lang=en must return 200`);
        assert.equal(bareRes.status, 301, `/${item.slug} must redirect 301 to /sub-menu/${item.slug}`);
        assert.equal(
          bareRes.headers.get('location'),
          `/sub-menu/${item.slug}`
        );

        const [idHtml, enHtml] = await Promise.all([idRes.text(), enRes.text()]);
        assert.equal(
          (idHtml.match(/<h1\b/gi) || []).length,
          1,
          `/sub-menu/${item.slug}?lang=id must have exactly one <h1>`
        );
        assert.equal(
          (enHtml.match(/<h1\b/gi) || []).length,
          1,
          `/sub-menu/${item.slug}?lang=en must have exactly one <h1>`
        );
        const idTitle = extractTagContent(idHtml, /<title>([^<]+)<\/title>/i).toLowerCase();
        const enTitle = extractTagContent(enHtml, /<title>([^<]+)<\/title>/i).toLowerCase();
        assert.ok(
          idTitle.includes(item.keyword),
          `/sub-menu/${item.slug}?lang=id <title> ("${idTitle}") must include "${item.keyword}"`
        );
        assert.ok(
          enTitle.includes(item.keyword),
          `/sub-menu/${item.slug}?lang=en <title> ("${enTitle}") must include "${item.keyword}"`
        );
        const idH1 = extractTagContent(idHtml, /<h1\b[^>]*>([\s\S]*?)<\/h1>/i).toLowerCase();
        const idH2 = extractTagContent(idHtml, /<h2\b[^>]*>([\s\S]*?)<\/h2>/i).toLowerCase();
        const enH1 = extractTagContent(enHtml, /<h1\b[^>]*>([\s\S]*?)<\/h1>/i).toLowerCase();
        assert.ok(
          idH1.includes(item.keyword),
          `/sub-menu/${item.slug}?lang=id <h1> ("${idH1}") must include "${item.keyword}"`
        );
        assert.ok(
          idH2.includes(item.keyword),
          `/sub-menu/${item.slug}?lang=id <h2> ("${idH2}") must include "${item.keyword}"`
        );
        assert.ok(
          enH1.includes(item.keyword),
          `/sub-menu/${item.slug}?lang=en <h1> ("${enH1}") must include "${item.keyword}"`
        );
        assert.match(idHtml, /\bWIB\b/, `/sub-menu/${item.slug}?lang=id must show WIB timezone`);
        assert.match(enHtml, /\bUTC\b/, `/sub-menu/${item.slug}?lang=en must show UTC timezone`);
        assert.ok(
          idHtml.includes('https://layar-drama.xyz/sub-menu/'),
          `/sub-menu/${item.slug} must include inter-sub-menu navigation links`
        );
        assert.doesNotMatch(idHtml, /LegacyMirror|legacy-mirror\.xyz/i);
        assert.doesNotMatch(enHtml, /LegacyMirror|legacy-mirror\.xyz/i);
      }

      // 4. Sitemap & timezone checks preserved
      const [staticXml, v2Res] = await Promise.all([
        fetch(`${base}/sitemaps/static.xml`).then((r) => r.text()),
        fetch(`${base}/sitemaps/v2/sitemap.xml`, { headers: botHeaders }),
      ]);
      for (const item of keywordTargets) {
        assert.ok(
          staticXml.includes(`https://layar-drama.xyz/sub-menu/${item.slug}`),
          `static.xml must include /sub-menu/${item.slug}`
        );
      }
      assert.equal(v2Res.status, 404);
      assert.equal(getCanonicalTimeZone('id'), 'Asia/Jakarta');
      assert.equal(getCanonicalTimeZone('en'), 'UTC');
    }
  );
});


