import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import type { AddressInfo } from 'node:net';

process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.ADMIN_PAYOUT_SECRET = 'test-admin-secret-submenu';
process.env.STREAM_SIGNING_SECRET = 'test-signing-secret-submenu';
process.env.SITE_URL = 'https://layar-drama.xyz';
delete process.env.DATABASE_URL;
process.env.MOLA_API_TOKEN = 'test-mola-token-submenu';

import { createServerApp } from '../server';
import { _setDbPoolForTest, filterCatalogFromDb } from '../server/db';
import { clearHomeCatalogCache } from '../server/homeCache';
import {
  filterAndSortLandingItems,
  resolveProgrammaticLanding,
} from '../src/utils/programmaticSeo';
import type { DramaItem } from '../src/types/drama';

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

test('1. /api/seo/landing for drama-korea-terbaru serves Korean catalog providers and excludes Chinese DramaBoxV2', async () => {
  const requestedUrls: string[] = [];

  await withTestServer(
    (url) => {
      requestedUrls.push(url);

      if (url.includes('/drakorid/')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                bookId: 'kr-drakor-1',
                bookName: 'Seoul Midnight Love',
                cover: 'https://cdn.example.com/kr1.jpg',
                introduction: 'Drama Korea romantis berlatar kota Seoul dengan subtitle Indonesia.',
                chapterCount: 24,
                status: 'Completed',
                playCount: '2.4M',
                rating: 4.9,
                updateTime: '2026-12-01T10:00:00Z',
                tags: ['K-Drama', 'Romance'],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/vigloo/')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                bookId: 'kr-vigloo-2',
                bookName: 'Gangnam Secret Contract',
                cover: 'https://cdn.example.com/kr2.jpg',
                introduction: 'Serial pendek Korea terbaru penuh konflik keluarga chaebol.',
                chapterCount: 12,
                status: 'Ongoing',
                playCount: '950K',
                rating: 4.6,
                updateTime: '2026-12-05T10:00:00Z',
                tags: ['Chaebol'],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/iqiyi/kdrama')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                bookId: 'kr-iqiyi-3',
                bookName: 'Busan Winter Vow',
                cover: 'https://cdn.example.com/kr3.jpg',
                introduction: 'Kisah cinta musim dingin di Busan.',
                chapterCount: 30,
                status: 'Completed',
                playCount: '1.1M',
                rating: 4.8,
                updateTime: '2026-11-28T10:00:00Z',
                tags: ['Drama'],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/dramaboxv2/')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                bookId: 'cn-db-99',
                bookName: 'Boss China Marriage Trap',
                cover: 'https://cdn.example.com/cn99.jpg',
                introduction: 'Serial CEO China populer.',
                chapterCount: 60,
                playCount: '9.9M',
                rating: 4.9,
                tags: ['CEO', 'Romance'],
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
    async (baseUrl) => {
      const res = await fetch(
        `${baseUrl}/api/seo/landing?slug=drama-korea-terbaru&basePath=sub-menu&status=all&sort=newest`
      );
      assert.equal(res.status, 200);
      const data = (await res.json()) as {
        ok: boolean;
        items: DramaItem[];
        total: number;
      };

      assert.equal(data.ok, true);
      assert.ok(data.items.length >= 3, 'Expected Korean dramas to be returned');
      assert.ok(
        requestedUrls.some((u) => u.includes('/drakorid/')),
        'Expected DrakorID upstream to be queried'
      );
      assert.ok(
        requestedUrls.some((u) => u.includes('/vigloo/')),
        'Expected Vigloo upstream to be queried'
      );
      assert.ok(
        requestedUrls.some((u) => u.includes('/iqiyi/kdrama')),
        'Expected iQIYI /kdrama upstream to be queried'
      );

      for (const item of data.items) {
        assert.notEqual(
          item.provider,
          'DramaBoxV2',
          'Korean sub-menu must never fall back to Chinese DramaBoxV2'
        );
        assert.ok(
          ['DrakorID', 'Vigloo', 'DramaQueen', 'iQIYI'].includes(item.provider),
          `Expected Korean provider item, got ${item.provider}`
        );
      }

      // Verify newest sort put 2026-12-05 item first
      assert.equal(data.items[0]?.bookId, 'kr-vigloo-2');
    }
  );
});

test('2. /api/seo/landing accurately filters Completed vs Ongoing and differentiates Most Popular, Highest Rated, and Newest First', async () => {
  await withTestServer(
    (url) => {
      if (url.includes('/drakorid/')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                bookId: 'item-popular-ongoing',
                bookName: 'Viral Hit Ongoing',
                cover: 'https://cdn.example.com/1.jpg',
                introduction: 'Ongoing series with highest views.',
                chapterCount: 10,
                status: 'Ongoing',
                playCount: '8.5M',
                rating: 4.1,
                updateTime: '2026-11-01T10:00:00Z',
                tags: ['K-Drama'],
              },
              {
                bookId: 'item-rated-completed',
                bookName: 'Critics Choice Completed',
                cover: 'https://cdn.example.com/2.jpg',
                introduction: 'Completed masterpiece with top rating score.',
                chapterCount: 40,
                status: 'Completed',
                playCount: '400K',
                rating: 4.95,
                updateTime: '2026-10-15T10:00:00Z',
                tags: ['K-Drama'],
              },
              {
                bookId: 'item-newest-ongoing',
                bookName: 'Fresh Drop Today',
                cover: 'https://cdn.example.com/3.jpg',
                introduction: 'Brand new release uploaded today.',
                chapterCount: 8,
                status: 'Ongoing',
                playCount: '120K',
                rating: 4.3,
                updateTime: '2026-12-06T12:00:00Z',
                tags: ['K-Drama'],
              },
              {
                bookId: 'item-older-completed',
                bookName: 'Classic Completed Drama',
                cover: 'https://cdn.example.com/4.jpg',
                introduction: 'Older completed drama.',
                chapterCount: 28,
                status: 'Completed',
                playCount: '1.2M',
                rating: 4.4,
                updateTime: '2026-09-01T10:00:00Z',
                tags: ['K-Drama'],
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
    async (baseUrl) => {
      const [completedRes, ongoingRes, popularRes, ratingRes, newestRes] =
        await Promise.all([
          fetch(
            `${baseUrl}/api/seo/landing?slug=drama-korea-terbaru&basePath=sub-menu&status=Completed&sort=popular`
          ).then((r) => r.json() as Promise<{ items: DramaItem[] }>),
          fetch(
            `${baseUrl}/api/seo/landing?slug=drama-korea-terbaru&basePath=sub-menu&status=Ongoing&sort=popular`
          ).then((r) => r.json() as Promise<{ items: DramaItem[] }>),
          fetch(
            `${baseUrl}/api/seo/landing?slug=drama-korea-terbaru&basePath=sub-menu&status=all&sort=popular`
          ).then((r) => r.json() as Promise<{ items: DramaItem[] }>),
          fetch(
            `${baseUrl}/api/seo/landing?slug=drama-korea-terbaru&basePath=sub-menu&status=all&sort=rating`
          ).then((r) => r.json() as Promise<{ items: DramaItem[] }>),
          fetch(
            `${baseUrl}/api/seo/landing?slug=drama-korea-terbaru&basePath=sub-menu&status=all&sort=newest`
          ).then((r) => r.json() as Promise<{ items: DramaItem[] }>),
        ]);

      assert.equal(completedRes.items.length, 2);
      assert.ok(
        completedRes.items.every((d) => d.status === 'Completed' || d.chapterCount >= 20),
        'Completed filter must return only Completed items'
      );

      assert.equal(ongoingRes.items.length, 2);
      assert.ok(
        ongoingRes.items.every((d) => d.status === 'Ongoing'),
        'Ongoing filter must return only Ongoing items'
      );

      assert.equal(popularRes.items[0]?.bookId, 'item-popular-ongoing');
      assert.equal(ratingRes.items[0]?.bookId, 'item-rated-completed');
      assert.equal(newestRes.items[0]?.bookId, 'item-newest-ongoing');
    }
  );
});

test('3. Shared client/server filterAndSortLandingItems enforces category matching across sub-menus', () => {
  const sampleCatalog: DramaItem[] = [
    {
      bookId: 'kr-1',
      title: 'Seoul Midnight Vow',
      cover: 'https://cdn.example.com/kr.jpg',
      description: 'Kisah cinta romantis drama Korea di kota Seoul.',
      chapterCount: 24,
      tags: ['K-Drama', 'Romance'],
      playCount: '1.5M',
      isVip: false,
      provider: 'DrakorID',
      status: 'Completed',
      rating: 4.8,
      updatedAt: '2026-12-03T10:00:00Z',
    },
    {
      bookId: 'cn-1',
      title: 'Billionaire Contract Bride',
      cover: 'https://cdn.example.com/cn.jpg',
      description: 'Pernikahan kontrak romantis dan balas dendam pewaris CEO.',
      chapterCount: 65,
      tags: ['Romance', 'Revenge', 'CEO'],
      playCount: '5.2M',
      isVip: true,
      provider: 'DramaBoxV2',
      status: 'Completed',
      rating: 4.9,
      updatedAt: '2026-12-02T10:00:00Z',
    },
    {
      bookId: 'film-1',
      title: 'Midnight Short Film',
      cover: 'https://cdn.example.com/film.jpg',
      description: 'Film pendek Asia penuh ketegangan berdurasi singkat.',
      chapterCount: 1,
      tags: ['Short Film', 'Film'],
      playCount: '900K',
      isVip: false,
      provider: 'LupaCine',
      status: 'Ongoing',
      rating: 4.6,
      updatedAt: '2026-12-06T10:00:00Z',
    },
    {
      bookId: 'anime-1',
      title: 'Donghua Cultivation Legend',
      cover: 'https://cdn.example.com/anime.jpg',
      description: 'Donghua fantasi aksi terbaru.',
      chapterCount: 48,
      tags: ['Anime', 'Donghua'],
      playCount: '3.0M',
      isVip: false,
      provider: 'Bstation',
      status: 'Ongoing',
      rating: 4.7,
      updatedAt: '2026-12-05T10:00:00Z',
    },
  ];

  const koreanLanding = resolveProgrammaticLanding('drama-korea-terbaru', 'sub-menu', undefined, 'id');
  const koreanOut = filterAndSortLandingItems(sampleCatalog, koreanLanding, {
    status: 'all',
    sort: 'popular',
  });
  assert.deepEqual(
    koreanOut.map((d) => d.bookId),
    ['kr-1']
  );

  const chineseLanding = resolveProgrammaticLanding('drama-china-terbaru', 'sub-menu', undefined, 'id');
  const chineseOut = filterAndSortLandingItems(sampleCatalog, chineseLanding, {
    status: 'all',
    sort: 'popular',
  });
  assert.deepEqual(
    chineseOut.map((d) => d.bookId),
    ['cn-1']
  );

  const filmLanding = resolveProgrammaticLanding('nonton-film-pendek-online', 'sub-menu', undefined, 'id');
  const filmOut = filterAndSortLandingItems(sampleCatalog, filmLanding, {
    status: 'all',
    sort: 'popular',
    strictCategory: true,
  });
  assert.equal(
    filmOut[0]?.bookId,
    'film-1',
    'Film-tagged LupaCine item must rank first on nonton-film-pendek-online'
  );
  assert.ok(
    !filmOut.some((d) => d.provider === 'Bstation' || d.provider === 'DrakorID'),
    'Anime-only provider must be excluded from nonton-film-pendek-online'
  );

  const revengeLanding = resolveProgrammaticLanding('drama-balas-dendam-pendek', 'sub-menu', undefined, 'id');
  const revengeOut = filterAndSortLandingItems(sampleCatalog, revengeLanding, {
    status: 'all',
    sort: 'popular',
  });
  assert.deepEqual(
    revengeOut.map((d) => d.bookId),
    ['cn-1']
  );

  const romanceCompleted = filterAndSortLandingItems(
    sampleCatalog,
    resolveProgrammaticLanding('drama-romantis-pendek', 'sub-menu', undefined, 'id'),
    { status: 'Completed', sort: 'rating' }
  );
  assert.deepEqual(
    romanceCompleted.map((d) => d.bookId),
    ['cn-1', 'kr-1']
  );
  assert.ok(
    !romanceCompleted.some((d) => d.provider === 'Bstation'),
    'Anime-only provider Bstation must be excluded from drama sub-menus'
  );
});

test('4. filterCatalogFromDb generates SQL for providers, excludeProviders, status, and distinct sort orders', async () => {
  const capturedQueries: Array<{ text: string; params: unknown[] }> = [];

  _setDbPoolForTest({
    query: (async (text: string, params: unknown[] = []) => {
      capturedQueries.push({ text, params });
      if (/COUNT\(\*\)/i.test(text)) {
        return { rows: [{ total: 1 }], rowCount: 1 };
      }
      return {
        rows: [
          {
            book_id: 'kr-db-1',
            provider: 'DrakorID',
            title: 'Seoul Rain',
            slug: 'seoul-rain',
            cover: 'https://cdn.example.com/kr.jpg',
            description: 'Korean drama from DB',
            chapter_count: 16,
            tags: ['K-Drama'],
            play_count: '500K',
            corner: 'New',
            is_vip: false,
            status: 'Ongoing',
            rating: 4.7,
            popularity_score: 500000,
            updated_at: '2026-12-06T00:00:00Z',
          },
        ],
        rowCount: 1,
      };
    }) as never,
    connect: (async () => ({})) as never,
    end: (async () => {}) as never,
  });

  try {
    await filterCatalogFromDb({
      providers: ['DrakorID', 'Vigloo'],
      excludeProviders: ['DramaBoxV2', 'Bstation'],
      keywordsAny: ['Korea', 'K-Drama'],
      matchMode: 'provider_or_keywords',
      status: 'Ongoing',
      sort: 'rating',
      limit: 20,
      offset: 0,
    });

    const dataQuery = capturedQueries.find((q) => /SELECT drama_json/i.test(q.text));
    assert.ok(dataQuery, 'Expected SELECT drama_json SQL query');
    assert.match(dataQuery.text, /LOWER\(provider\)\s*<>\s*ALL/i);
    assert.match(dataQuery.text, /LOWER\(provider\)\s*=\s*ANY/i);
    assert.match(dataQuery.text, /LOWER\(status\)\s*=\s*LOWER\(\$/i);
    assert.match(dataQuery.text, /ORDER BY rating DESC/i);

    capturedQueries.length = 0;
    await filterCatalogFromDb({
      status: 'Completed',
      sort: 'newest',
      limit: 20,
      offset: 0,
    });
    const newestQuery = capturedQueries.find((q) => /SELECT drama_json/i.test(q.text));
    assert.ok(newestQuery, 'Expected newest SELECT drama_json query');
    assert.match(newestQuery.text, /ORDER BY COALESCE\(NULLIF\(drama_json->>'updateTime'/i);
  } finally {
    _setDbPoolForTest(null);
  }
});
