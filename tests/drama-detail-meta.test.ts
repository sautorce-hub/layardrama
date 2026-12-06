import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import type { AddressInfo } from 'node:net';

process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.ADMIN_PAYOUT_SECRET = 'test-admin-secret-detail-meta';
process.env.STREAM_SIGNING_SECRET = 'test-signing-secret-detail-meta';
process.env.SITE_URL = 'https://layar-drama.xyz';
delete process.env.DATABASE_URL;
process.env.MOLA_API_TOKEN = 'test-mola-token-detail-meta';

import { createServerApp } from '../server';
import { _setDbPoolForTest } from '../server/db';
import { clearHomeCatalogCache } from '../server/homeCache';
import { clearSitemapServiceCache } from '../server/sitemapService';
import {
  buildDramaJsonLd,
  buildDramaMetaTags,
  cleanImageCaption,
  cleanSynopsis,
  generateUniqueMetaDescription,
  generateUniqueTitle,
  resolveCanonicalDramaSlug,
  validateDramaPosterUrl,
} from '../src/utils/seo';

async function withDetailTestServer<T>(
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

function decodeHtmlEntities(val: string): string {
  return val
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function extractAllMatches(html: string, re: RegExp): string[] {
  const results: string[] = [];
  let m: RegExpExecArray | null;
  const flags = re.flags.includes('g') ? re.flags : `${re.flags}g`;
  const globalRe = new RegExp(re.source, flags);
  while ((m = globalRe.exec(html)) !== null) {
    results.push(decodeHtmlEntities((m[1] || '').trim()));
  }
  return results;
}

function assertCleanDetailHeadAndJsonLd(
  html: string,
  expected: {
    canonicalUrl: string;
    expectImage: boolean;
    expectedImageUrl?: string;
    expectedJsonLdType: 'TVSeries' | 'Movie';
    expectSubIndoMention: boolean;
  }
) {
  const headMatch = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i);
  assert.ok(headMatch, 'HTML must contain a <head> block');
  const headHtml = headMatch[1];

  // 1. Single <title>, <meta name="description">, <link rel="canonical">, JSON-LD
  const titles = extractAllMatches(headHtml, /<title\b[^>]*>([\s\S]*?)<\/title>/gi);
  const descs = extractAllMatches(
    headHtml,
    /<meta\b[^>]*\bname=["']description["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi
  );
  const canonicals = extractAllMatches(
    headHtml,
    /<link\b[^>]*\brel=["']canonical["'][^>]*\bhref=["']([^"']*)["'][^>]*>/gi
  );
  const jsonLdBlocks = extractAllMatches(
    headHtml,
    /<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  );

  assert.equal(titles.length, 1, `Expected 1 <title>, found ${titles.length}`);
  assert.equal(descs.length, 1, `Expected 1 meta description, found ${descs.length}`);
  assert.equal(canonicals.length, 1, `Expected 1 canonical link, found ${canonicals.length}`);
  assert.equal(jsonLdBlocks.length, 1, `Expected 1 JSON-LD script, found ${jsonLdBlocks.length}`);

  const title = titles[0];
  const description = descs[0];
  const canonicalUrl = canonicals[0];

  assert.ok(title.length > 10 && title.includes('| LayarDrama'), `Title invalid: ${title}`);
  assert.ok(!title.includes('Nonton drama pendek sub indo streaming drama asia Seru! | LayarDrama HD'), 'Must not leak homepage title');
  assert.ok(description.length >= 20 && description.length <= 160, `Description length out of bounds (${description.length}): ${description}`);
  assert.ok(
    !/\[Judul Drama\]|\[URL canonical|URL_POSTER_VALID|LegacyMirror|old-legacy-mirror\.example|api\.molatv\.id|episode\s+lengkap|full\s+episode/i.test(
      headHtml
    ),
    'Head must not contain placeholders, unverified claims, or legacy/API leaks'
  );

  assert.equal(canonicalUrl, expected.canonicalUrl);
  assert.ok(canonicalUrl.startsWith('https://layar-drama.xyz/'), 'Canonical must use official HTTPS origin');
  assert.ok(canonicalUrl.includes('/detail/'), 'Canonical must use /detail/ route');
  assert.ok(!canonicalUrl.includes('/watch/'), 'Canonical must never point to /watch/');
  assert.ok(!canonicalUrl.includes('?') && !canonicalUrl.includes('#'), 'Canonical must strip query/hash');

  if (!expected.expectSubIndoMention) {
    assert.doesNotMatch(title, /sub\s*indo|subtitle\s+indonesia/i);
    assert.doesNotMatch(description, /sub\s*indo|subtitle\s+indonesia/i);
  }

  // Open Graph assertions
  const ogTypes = extractAllMatches(headHtml, /<meta\b[^>]*\bproperty=["']og:type["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi);
  const ogSiteNames = extractAllMatches(headHtml, /<meta\b[^>]*\bproperty=["']og:site_name["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi);
  const ogLocales = extractAllMatches(headHtml, /<meta\b[^>]*\bproperty=["']og:locale["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi);
  const ogTitles = extractAllMatches(headHtml, /<meta\b[^>]*\bproperty=["']og:title["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi);
  const ogDescs = extractAllMatches(headHtml, /<meta\b[^>]*\bproperty=["']og:description["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi);
  const ogUrls = extractAllMatches(headHtml, /<meta\b[^>]*\bproperty=["']og:url["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi);

  assert.deepEqual(ogTypes, ['video.other']);
  assert.deepEqual(ogSiteNames, ['LayarDrama']);
  assert.deepEqual(ogLocales, ['id_ID']);
  assert.deepEqual(ogTitles, [title]);
  assert.deepEqual(ogDescs, [description]);
  assert.deepEqual(ogUrls, [canonicalUrl]);

  // Twitter Card assertions
  const twCards = extractAllMatches(headHtml, /<meta\b[^>]*\bname=["']twitter:card["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi);
  const twTitles = extractAllMatches(headHtml, /<meta\b[^>]*\bname=["']twitter:title["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi);
  const twDescs = extractAllMatches(headHtml, /<meta\b[^>]*\bname=["']twitter:description["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi);
  const twUrls = extractAllMatches(headHtml, /<meta\b[^>]*\bname=["']twitter:url["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi);

  assert.deepEqual(twCards, ['summary_large_image']);
  assert.deepEqual(twTitles, [title]);
  assert.deepEqual(twDescs, [description]);
  assert.deepEqual(twUrls, [canonicalUrl]);

  // Conditional poster tags
  const ogImages = extractAllMatches(headHtml, /<meta\b[^>]*\bproperty=["']og:image["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi);
  const ogSecureImages = extractAllMatches(headHtml, /<meta\b[^>]*\bproperty=["']og:image:secure_url["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi);
  const ogImageTypes = extractAllMatches(headHtml, /<meta\b[^>]*\bproperty=["']og:image:type["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi);
  const ogImageAlts = extractAllMatches(headHtml, /<meta\b[^>]*\bproperty=["']og:image:alt["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi);
  const twImages = extractAllMatches(headHtml, /<meta\b[^>]*\bname=["']twitter:image["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi);

  const parsedLd = JSON.parse(jsonLdBlocks[0]) as {
    '@context': string;
    '@graph': Array<Record<string, unknown>>;
  };
  assert.equal(parsedLd['@context'], 'https://schema.org');
  assert.ok(Array.isArray(parsedLd['@graph']));

  const webPageNode = parsedLd['@graph'].find((n) => n['@type'] === 'WebPage');
  const breadcrumbNode = parsedLd['@graph'].find((n) => n['@type'] === 'BreadcrumbList');
  const entityNode = parsedLd['@graph'].find((n) => n['@type'] === expected.expectedJsonLdType);
  const imageNode = parsedLd['@graph'].find((n) => n['@type'] === 'ImageObject');

  assert.ok(webPageNode, 'JSON-LD must include WebPage');
  assert.equal(webPageNode.url, canonicalUrl);
  assert.equal(webPageNode.mainEntityOfPage, canonicalUrl);
  assert.ok(breadcrumbNode, 'JSON-LD must include BreadcrumbList');
  assert.ok(entityNode, `JSON-LD must include ${expected.expectedJsonLdType}`);
  assert.equal(entityNode.url, canonicalUrl);
  assert.equal(entityNode.mainEntityOfPage, canonicalUrl);
  assert.equal(entityNode.aggregateRating, undefined, 'Must not fabricate aggregateRating');

  if (expected.expectImage) {
    assert.equal(ogImages.length, 1);
    assert.equal(ogSecureImages.length, 1);
    assert.deepEqual(ogImageTypes, ['image/jpeg']);
    assert.equal(ogImageAlts.length, 1);
    assert.match(ogImageAlts[0], /^Poster /);
    assert.deepEqual(twImages, ogImages);
    if (expected.expectedImageUrl) {
      assert.equal(ogImages[0], expected.expectedImageUrl);
    }
    assert.ok(imageNode, 'JSON-LD must include ImageObject when poster is valid');
    assert.equal(imageNode.url, ogImages[0]);
  } else {
    assert.equal(ogImages.length, 0, 'Must NOT render og:image when poster invalid');
    assert.equal(ogSecureImages.length, 0, 'Must NOT render og:image:secure_url when poster invalid');
    assert.equal(ogImageTypes.length, 0, 'Must NOT render og:image:type when poster invalid');
    assert.equal(ogImageAlts.length, 0, 'Must NOT render og:image:alt when poster invalid');
    assert.equal(twImages.length, 0, 'Must NOT render twitter:image when poster invalid');
    assert.equal(imageNode, undefined, 'Must NOT include ImageObject in JSON-LD when poster invalid');
    assert.equal(webPageNode.primaryImageOfPage, undefined);
    assert.equal(entityNode.image, undefined);
  }
}

test('1. buildDramaMetaTags handles all 5 required factual metadata scenarios & JSON-LD sync', () => {
  // Scenario A: Valid poster + verified subtitle
  const dramaWithVerifiedSub = buildDramaMetaTags(
    {
      bookId: 'db-1001',
      title: 'Pewaris Kedai Kopi',
      slug: 'pewaris-kedai-kopi',
      provider: 'DramaBoxV2',
      cover: 'https://img.layar-drama.xyz/posters/pewaris-kopi.jpg',
      description: '',
      genres: ['Romansa', 'CEO'],
      subtitle: 'Indonesia',
      hasSubIndo: true,
      chapterCount: 50,
    },
    'https://layar-drama.xyz/dramaboxv2/detail/pewaris-kedai-kopi?utm_source=test#top'
  );
  assert.equal(
    dramaWithVerifiedSub.title,
    'Pewaris Kedai Kopi | LayarDrama'
  );
  assert.equal(
    dramaWithVerifiedSub.canonicalUrl,
    'https://layar-drama.xyz/dramaboxv2/detail/pewaris-kedai-kopi'
  );
  assert.equal(
    dramaWithVerifiedSub.imageUrl,
    'https://img.layar-drama.xyz/posters/pewaris-kopi.jpg'
  );
  assert.equal(dramaWithVerifiedSub.imageAlt, 'Poster Pewaris Kedai Kopi');
  assert.equal(dramaWithVerifiedSub.subtitle, 'Indonesia');
  assert.equal(dramaWithVerifiedSub.episodeCount, 50);
  assert.match(dramaWithVerifiedSub.description, /Pewaris Kedai Kopi.*DramaBox V2.*50 episode.*Romansa, CEO/i);
  assert.ok(dramaWithVerifiedSub.description.length <= 160);

  // Scenario B: Invalid/missing posters + unverified subtitle -> imageUrl null & zero "Sub Indo" / "subtitle Indonesia" claims
  for (const invalidPoster of [
    '',
    'null',
    '/og-image.jpg',
    'https://layar-drama.xyz/og-image.jpg',
    'https://cdn.example.com/poster.jpg?token=secret123',
    'https://cdn.example.com/poster.jpg?session=abc',
    'https://cdn.example.com/poster.jpg?api_key=k999',
    'https://cdn.example.com/embed/poster.jpg',
    'https://api.molatv.id/api/proxy?url=https://x.test/p.jpg',
    '/api/proxy',
    'http://127.0.0.1:8080/poster.jpg',
  ]) {
    assert.equal(
      validateDramaPosterUrl(invalidPoster),
      null,
      `Poster must be rejected: ${invalidPoster}`
    );
  }

  const dramaInvalidPoster = buildDramaMetaTags(
    {
      bookId: 'ns-2002',
      title: 'Rahasia Sang Dokter',
      slug: 'rahasia-sang-dokter',
      provider: 'NetShort',
      cover: 'https://cdn.example.com/cover.jpg?token=expired-sig&session=xyz',
      description: '',
      genres: ['Drama', 'Misteri'],
      chapterCount: 32,
    },
    'https://layar-drama.xyz/netshort/watch/rahasia-sang-dokter?ep=4#player'
  );
  assert.equal(dramaInvalidPoster.imageUrl, null);
  assert.equal(dramaInvalidPoster.imageAlt, '');
  assert.equal(dramaInvalidPoster.subtitle, null);
  assert.equal(
    dramaInvalidPoster.canonicalUrl,
    'https://layar-drama.xyz/netshort/detail/rahasia-sang-dokter'
  );
  assert.doesNotMatch(dramaInvalidPoster.title, /sub\s*indo|subtitle indonesia|episode lengkap/i);
  assert.doesNotMatch(dramaInvalidPoster.description, /sub\s*indo|subtitle indonesia|episode lengkap/i);

  const invalidPosterJsonLd = buildDramaJsonLd(
    {
      bookId: 'ns-2002',
      title: 'Rahasia Sang Dokter',
      slug: 'rahasia-sang-dokter',
      provider: 'NetShort',
      cover: 'https://cdn.example.com/cover.jpg?token=expired-sig',
      description: '',
      tags: ['Drama', 'Misteri'],
      chapterCount: 32,
    },
    [],
    'https://layar-drama.xyz'
  );
  assert.equal(
    invalidPosterJsonLd['@graph'].some((n) => n['@type'] === 'ImageObject'),
    false
  );

  // Scenario C: Legacy 301 slug vs canonical DB slug
  const resolvedSlug = resolveCanonicalDramaSlug({
    title: 'Menantu Sang Jenderal',
    slug: 'menantu-sang-jenderal-dram-4429',
    bookId: '4429',
    provider: 'DramaBoxV2',
  });
  assert.equal(resolvedSlug, 'menantu-sang-jenderal');
  const legacyMeta = buildDramaMetaTags(
    {
      bookId: '4429',
      title: 'Menantu Sang Jenderal',
      slug: 'menantu-sang-jenderal-dram-4429',
      provider: 'DramaBox',
      cover: 'https://img.layar-drama.xyz/posters/jenderal.jpg',
    },
    'https://layar-drama.xyz/dramabox/watch/menantu-sang-jenderal-dram-4429?ep=2&ref=abc#hero'
  );
  assert.equal(
    legacyMeta.canonicalUrl,
    'https://layar-drama.xyz/dramaboxv2/detail/menantu-sang-jenderal'
  );

  // Scenario D: Clean synopsis sanitization & distinct descriptions
  const dirtyRaw =
    '<p>Seorang pengacara muda membongkar konspirasi hukum demi membela ayahnya.</p> (via api.molatv.id) https://t.me/spamchannel WA 081234567890';
  const cleaned = cleanSynopsis(dirtyRaw);
  assert.ok(cleaned.includes('pengacara muda'));
  assert.doesNotMatch(cleaned, /molatv|t\.me|081234567890|<p>/i);

  const metaDrama1 = buildDramaMetaTags({
    bookId: 'd1',
    title: 'Sumpah di Bawah Hujan',
    provider: 'AnyReel',
    cover: 'https://img.layar-drama.xyz/d1.jpg',
    description: dirtyRaw,
    genres: ['Hukum', 'Drama'],
  });
  const metaDrama2 = buildDramaMetaTags({
    bookId: 'd2',
    title: 'Janji Musim Dingin',
    provider: 'AnyReel',
    cover: 'https://img.layar-drama.xyz/d2.jpg',
    description:
      'Dua musisi jalanan bertemu kembali di stasiun tua untuk menyelesaikan lagu terakhir mereka.',
    genres: ['Musik', 'Romansa'],
  });
  assert.notEqual(metaDrama1.description, metaDrama2.description);
  assert.doesNotMatch(metaDrama1.description, /molatv|t\.me|081234567890|<p>/i);

  // Scenario E: Missing synopsis -> verified-fields-only fallback (seoSummaryId does not invent meta description) + original title format
  const withSummaryId = buildDramaMetaTags({
    bookId: 'e1',
    title: 'Sang Penjaga Lentera Malam Yang Terlupakan Oleh Waktu Dan Kerajaan',
    provider: 'MeloLoV2',
    cover: 'https://img.layar-drama.xyz/e1.jpg',
    description: '',
    seoSummaryId:
      'Penjaga lentera istana mengungkap rahasia perpustakaan kuno sebelum malam penobatan tiba.',
    genres: ['Fantasi'],
  });
  assert.equal(
    withSummaryId.title,
    'Sang Penjaga Lentera Malam Yang Terlupakan Oleh Waktu Dan Kerajaan | LayarDrama'
  );
  assert.match(withSummaryId.description, /Sang Penjaga Lentera Malam.*MeloLo V2.*Fantasi/i);

  const withoutAnySynopsisWithProv = buildDramaMetaTags({
    bookId: 'e2',
    title: 'Langit Senja',
    provider: 'GoodShort',
    description: null,
  });
  assert.equal(
    withoutAnySynopsisWithProv.description,
    'Langit Senja — tayangan GoodShort.'
  );
  assert.doesNotMatch(
    withoutAnySynopsisWithProv.description,
    /subtitle Indonesia|episode lengkap/i
  );

  const withoutAnyFields = generateUniqueMetaDescription(
    { title: 'Langit Senja', provider: undefined },
    'id'
  );
  assert.equal(
    withoutAnyFields,
    'Langit Senja di LayarDrama.'
  );
  assert.ok(cleanImageCaption('', 'Langit Senja', 'GoodShort', false).includes('Langit Senja'));
  assert.equal(
    generateUniqueTitle({ title: 'Langit Senja', provider: 'GoodShort' }, 'id'),
    'Langit Senja | LayarDrama'
  );
  assert.equal(
    generateUniqueMetaDescription({ title: 'Langit Senja', provider: 'GoodShort' }, 'id'),
    withoutAnySynopsisWithProv.description
  );
});

test('2. SSR HTML renders unique factual metadata, conditional OG images, JSON-LD, and preserves 301 redirects across 10 multi-provider detail pages', async (t) => {
  clearSitemapServiceCache();

  const catalogFixtures = [
    {
      slug: 'pewaris-barista-malam',
      drama_id: 'db-501',
      provider: 'DramaBoxV2',
      title: 'Pewaris Barista Malam',
      description: 'Seorang barista berbakat ternyata pewaris jaringan hotel yang kembali menuntut keadilan.',
      cover: 'https://img.layar-drama.xyz/501.jpg',
      chapter_count: 60,
      genres: ['Romansa', 'Bisnis'],
      hasSubIndo: true,
      subtitle: 'Indonesia',
    },
    {
      slug: 'dokter-tanpa-jejak',
      drama_id: 'ns-502',
      provider: 'NetShort',
      title: 'Dokter Tanpa Jejak',
      description: '',
      cover: 'https://cdn.example.com/broken.jpg?token=abc123&session=xyz',
      chapter_count: 42,
      genres: ['Medis', 'Misteri'],
    },
    {
      slug: 'kontrak-musim-semi',
      drama_id: 'ml-503',
      provider: 'MeloLoV2',
      title: 'Kontrak Musim Semi',
      description: 'Arsitek muda terpaksa menandatangani kontrak satu tahun demi menyelamatkan studio keluarganya.',
      cover: 'https://img.layar-drama.xyz/503.jpg',
      chapter_count: 48,
      genres: ['Romansa'],
    },
    {
      slug: 'pedang-angin-utara',
      drama_id: 'ar-504',
      provider: 'AnyReel',
      title: 'Pedang Angin Utara',
      description: 'Pendekar muda mengembara melintasi perbatasan utara demi mencari kitab pengobatan yang hilang.',
      cover: 'https://img.layar-drama.xyz/504.jpg',
      chapter_count: 55,
      genres: ['Aksi', 'Kerajaan'],
    },
    {
      slug: 'cahaya-studio-tua',
      drama_id: 'rs-505',
      provider: 'ReelShortV2',
      title: 'Cahaya Studio Tua',
      description: 'Sutradara teater independen berjuang mementaskan karya terakhirnya bersama aktris pendatang baru.',
      cover: 'https://img.layar-drama.xyz/505.jpg',
      chapter_count: 36,
      genres: ['Drama'],
    },
    {
      slug: 'rahasia-galeri-senja',
      drama_id: 'gs-506',
      provider: 'GoodShort',
      title: 'Rahasia Galeri Senja',
      description: 'Kurator lukisan menemukan pesan tersembunyi di balik kanvas abad kedelapan belas.',
      cover: 'https://img.layar-drama.xyz/506.jpg',
      chapter_count: 30,
      genres: ['Misteri'],
    },
    {
      slug: 'janji-di-stasiun-timur',
      drama_id: 'fr-507',
      provider: 'FreeReels',
      title: 'Janji di Stasiun Timur',
      description: 'Dua sahabat lama bertemu kembali setelah sepuluh tahun di stasiun kereta kota kecil.',
      cover: 'https://img.layar-drama.xyz/507.jpg',
      chapter_count: 28,
      genres: ['Melodrama'],
    },
    {
      slug: 'istana-bayangan-emas',
      drama_id: 'wt-508',
      provider: 'WeTV',
      title: 'Istana Bayangan Emas',
      description: 'Seorang juru tulis istana harus memecahkan teka-teki perpindahan takhta sebelum musim gugur berakhir.',
      cover: 'https://img.layar-drama.xyz/508.jpg',
      chapter_count: 45,
      genres: ['Sejarah'],
    },
    {
      slug: 'melodi-tengah-malam',
      drama_id: 'iq-509',
      provider: 'iQIYI',
      title: 'Melodi Tengah Malam',
      description: 'Pianis konservatori menelusuri asal-usul partitur kuno yang membawanya ke kota pelabuhan.',
      cover: 'https://img.layar-drama.xyz/509.jpg',
      chapter_count: 38,
      genres: ['Musik', 'Romansa'],
    },
  ];

  const pool: any = {
    query: async (sql: string, params?: any[]) => {
      if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|SELECT 1/i.test(sql)) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('FROM drama_catalog')) {
        if (sql.includes('WHERE (LOWER(slug) = ANY($1::text[]) OR drama_id = $2)')) {
          const candidates = (params?.[0] as string[] | undefined)?.map((s) => s.toLowerCase()) ?? [];
          const hit = catalogFixtures.find(
            (r) => candidates.includes(r.slug.toLowerCase()) || r.drama_id === String(params?.[1] || '')
          );
          return {
            rows: hit
              ? [
                  {
                    ...hit,
                    drama_json: {
                      bookId: hit.drama_id,
                      slug: hit.slug,
                      title: hit.title,
                      description: hit.description,
                      cover: hit.cover,
                      chapterCount: hit.chapter_count,
                      tags: hit.genres,
                      provider: hit.provider,
                      hasSubIndo: hit.hasSubIndo,
                      subtitle: hit.subtitle,
                    },
                  },
                ]
              : [],
            rowCount: hit ? 1 : 0,
          };
        }
        return { rows: catalogFixtures, rowCount: catalogFixtures.length };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  _setDbPoolForTest(pool);
  t.after(() => {
    _setDbPoolForTest(null);
    clearSitemapServiceCache();
  });

  await withDetailTestServer(
    (url) => {
      // Movie detail endpoint (10th page across LK21)
      if (url.includes('/lk21/detail') && url.includes('badai-kota-pelabuhan')) {
        return new Response(
          JSON.stringify({
            id: 'mv-badai-2025',
            slug: 'badai-kota-pelabuhan',
            title: 'Badai Kota Pelabuhan',
            type: 'movie',
            year: '2025',
            area: 'Indonesia',
            director: 'Rama Wijaya',
            quality: 'HD',
            genres: ['Aksi', 'Thriller'],
            cover: 'https://img.layar-drama.xyz/movies/badai-kota.jpg',
            poster: 'https://img.layar-drama.xyz/movies/badai-kota.jpg',
            synopsis: 'Seorang kapten kapal menghadapi badai besar dan sabotase di perairan pelabuhan utama.',
            actors: ['Aktor Satu', 'Aktor Dua'],
            providers: [{ name: 'TurboHD', url: 'https://player.example.com/badai-kota' }],
            recommendations: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/lk21/episodes')) {
        return new Response(JSON.stringify({ episodes: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const fixtureHit = catalogFixtures.find((f) => url.includes(`bookId=${f.drama_id}`) || url.includes(`id=${f.drama_id}`) || url.includes(`/${f.drama_id}`));
      if (fixtureHit && url.includes('/allepisode')) {
        return new Response(
          JSON.stringify({
            data: [
              { chapterIndex: 0, chapterId: `${fixtureHit.drama_id}-ep1`, title: 'Episode 1' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (fixtureHit) {
        return new Response(
          JSON.stringify({
            data: {
              bookId: fixtureHit.drama_id,
              bookName: fixtureHit.title,
              coverWap: fixtureHit.cover,
              introduction: fixtureHit.description,
              chapterCount: fixtureHit.chapter_count,
              tags: fixtureHit.genres,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ data: null }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    },
    async (base) => {
      const botHeaders = {
        'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)',
      };

      const targets: Array<{
        path: string;
        canonicalUrl: string;
        expectImage: boolean;
        expectedImageUrl?: string;
        expectedJsonLdType: 'TVSeries' | 'Movie';
        expectSubIndoMention: boolean;
      }> = [
        ...catalogFixtures.map((f) => ({
          path: `/${f.provider.toLowerCase()}/detail/${f.slug}`,
          canonicalUrl: `https://layar-drama.xyz/${f.provider.toLowerCase()}/detail/${f.slug}`,
          expectImage: f.slug !== 'dokter-tanpa-jejak',
          expectedImageUrl: f.slug !== 'dokter-tanpa-jejak' ? f.cover : undefined,
          expectedJsonLdType: 'TVSeries' as const,
          expectSubIndoMention: Boolean(f.hasSubIndo),
        })),
        {
          path: '/movie/detail/badai-kota-pelabuhan',
          canonicalUrl: 'https://layar-drama.xyz/movie/detail/badai-kota-pelabuhan',
          expectImage: true,
          expectedImageUrl: 'https://img.layar-drama.xyz/movies/badai-kota.jpg',
          expectedJsonLdType: 'Movie',
          expectSubIndoMention: false,
        },
      ];

      assert.equal(targets.length, 10, 'Must verify 10 multi-provider detail pages');

      const seenDescriptions = new Set<string>();
      for (const target of targets) {
        const res = await fetch(`${base}${target.path}?utm_source=crawler#frag`, {
          headers: botHeaders,
          redirect: 'manual',
        });
        assert.equal(res.status, 200, `Expected 200 for ${target.path}`);
        const html = await res.text();
        assertCleanDetailHeadAndJsonLd(html, target);

        const descMatch = html.match(
          /<meta\b[^>]*\bname=["']description["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/i
        );
        const descVal = decodeHtmlEntities(descMatch?.[1] || '');
        assert.ok(!seenDescriptions.has(descVal), `Duplicate description across detail pages: ${descVal}`);
        seenDescriptions.add(descVal);
      }

      // Legacy slug 301 redirect must remain intact
      const legacyRedirectRes = await fetch(
        `${base}/dramabox/detail/pewaris-barista-malam-dram-501`,
        { headers: botHeaders, redirect: 'manual' }
      );
      assert.equal(legacyRedirectRes.status, 301);
      const loc = legacyRedirectRes.headers.get('location') || '';
      assert.ok(
        loc === '/dramaboxv2/detail/pewaris-barista-malam' ||
          loc === 'https://layar-drama.xyz/dramaboxv2/detail/pewaris-barista-malam',
        `Unexpected redirect location: ${loc}`
      );
    }
  );
});

test('3. Drama detail SEO preserves original API title/H1/description, language, HTML cleanup, trimming, and verified-fields fallback', async (t) => {
  clearSitemapServiceCache();

  // A. Direct meta tags for "The Mafia Boss's Unexpected Bride" (English API description NOT overridden by seoSummaryId)
  const mafiaMeta = buildDramaMetaTags({
    bookId: 'mb-777',
    title: "The Mafia Boss's Unexpected Bride",
    slug: 'the-mafia-boss-s-unexpected-bride',
    provider: 'DramaBoxV2',
    cover: 'https://img.layar-drama.xyz/mafia-bride.jpg',
    description:
      '<p>Forced into a secret contract marriage,   a brilliant surgeon crosses paths with the city\'s most feared mafia boss.</p><script>alert(1)</script>',
    seoSummaryId:
      'Ringkasan buatan dalam bahasa Indonesia yang tidak boleh menggantikan deskripsi API asli.',
    genres: ['Romance', 'Mafia'],
    chapterCount: 60,
    status: 'Completed',
  });
  assert.equal(mafiaMeta.title, "The Mafia Boss's Unexpected Bride | LayarDrama");
  assert.equal(
    mafiaMeta.description,
    "Forced into a secret contract marriage, a brilliant surgeon crosses paths with the city's most feared mafia boss."
  );
  assert.doesNotMatch(mafiaMeta.description, /<p>|<script>|Ringkasan buatan|Baca sinopsis|LayarDrama/i);

  // B. Long API description trimmed cleanly at sentence/word boundary <= 160 chars
  const longMeta = buildDramaMetaTags({
    bookId: 'mb-778',
    title: 'Midnight Contract',
    provider: 'NetShort',
    description:
      'After losing her family clinic to corporate betrayal, Clara signs a one-year contract with a reclusive billionaire. Soon old rivals surface and threaten everything they built together in London.',
    genres: ['Romance'],
    chapterCount: 45,
  });
  assert.equal(longMeta.title, 'Midnight Contract | LayarDrama');
  assert.ok(longMeta.description.length <= 160);
  assert.equal(
    longMeta.description,
    'After losing her family clinic to corporate betrayal, Clara signs a one-year contract with a reclusive billionaire.'
  );

  // C. Empty / null / "undefined" / placeholder / too-short API description -> concise verified-fields-only fallback
  const fallbackEn = buildDramaMetaTags({
    bookId: 'mb-779',
    title: 'Watch Over The Secret Heir',
    provider: 'GoodShort',
    description: '  Coming soon..  ',
    genres: ['null', 'Romance', 'Drama'],
    chapterCount: 40,
    status: 'Ongoing',
    protagonist: 'null, Elena Vance, Marcus Thorne',
  });
  assert.equal(fallbackEn.title, 'Watch Over The Secret Heir | LayarDrama');
  assert.doesNotMatch(fallbackEn.description, /\bnull\b|\bundefined\b|\.\.|Coming soon|Sub Indo|HD|rating/i);
  assert.ok(fallbackEn.description.includes('Watch Over The Secret Heir'));
  assert.ok(fallbackEn.description.includes('GoodShort'));
  assert.ok(fallbackEn.description.includes('40 episodes'));
  assert.ok(fallbackEn.description.includes('Ongoing'));
  assert.ok(fallbackEn.description.includes('Romance, Drama'));
  assert.ok(fallbackEn.description.includes('Elena Vance, Marcus Thorne'));

  // D. SSR HTML test for "The Mafia Boss's Unexpected Bride" (single <title>, <meta description>, <h1>, plus preserved OG/Twitter/JSON-LD/links)
  const fixtures = [
    {
      slug: 'the-mafia-boss-s-unexpected-bride',
      drama_id: 'mb-ssr-1',
      provider: 'DramaBoxV2',
      title: "The Mafia Boss's Unexpected Bride",
      description:
        '<p>Forced into a contract marriage to save her clinic,   a fearless doctor wins the loyalty of a feared mafia boss.</p>',
      seoSummaryId: 'Ringkasan Indonesia buatan yang harus diabaikan oleh meta description.',
      cover: 'https://img.layar-drama.xyz/mafia-ssr.jpg',
      chapter_count: 58,
      genres: ['Romance', 'Mafia'],
      status: 'Completed',
      protagonist: 'Aria Chen, Damien Cole',
    },
    {
      slug: 'shadow-contract-heir',
      drama_id: 'mb-ssr-2',
      provider: 'MeloLoV2',
      title: 'Shadow Contract Heir',
      description: 'undefined',
      cover: 'https://img.layar-drama.xyz/shadow-ssr.jpg',
      chapter_count: 35,
      genres: ['Thriller', 'Drama'],
      status: 'Ongoing',
      protagonist: 'Liam Reed',
    },
  ];

  const pool: any = {
    query: async (sql: string, params?: any[]) => {
      if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|SELECT 1/i.test(sql)) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('FROM drama_catalog')) {
        if (sql.includes('WHERE (LOWER(slug) = ANY($1::text[]) OR drama_id = $2)')) {
          const candidates = (params?.[0] as string[] | undefined)?.map((s) => s.toLowerCase()) ?? [];
          const hit = fixtures.find(
            (r) => candidates.includes(r.slug.toLowerCase()) || r.drama_id === String(params?.[1] || '')
          );
          return {
            rows: hit
              ? [
                  {
                    ...hit,
                    drama_json: {
                      bookId: hit.drama_id,
                      slug: hit.slug,
                      title: hit.title,
                      description: hit.description,
                      seoSummaryId: hit.seoSummaryId,
                      cover: hit.cover,
                      chapterCount: hit.chapter_count,
                      tags: hit.genres,
                      provider: hit.provider,
                      status: hit.status,
                      protagonist: hit.protagonist,
                    },
                  },
                ]
              : [],
            rowCount: hit ? 1 : 0,
          };
        }
        return { rows: fixtures, rowCount: fixtures.length };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  _setDbPoolForTest(pool);
  t.after(() => {
    _setDbPoolForTest(null);
    clearSitemapServiceCache();
  });

  await withDetailTestServer(
    () => new Response(JSON.stringify({ data: null }), { status: 404 }),
    async (base) => {
      const botHeaders = {
        'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)',
      };

      const res1 = await fetch(`${base}/dramaboxv2/detail/the-mafia-boss-s-unexpected-bride`, {
        headers: botHeaders,
      });
      assert.equal(res1.status, 200);
      const html1 = await res1.text();

      const titles1 = extractAllMatches(html1, /<title\b[^>]*>([\s\S]*?)<\/title>/gi);
      const descs1 = extractAllMatches(
        html1,
        /<meta\b[^>]*\bname=["']description["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi
      );
      const h1s1 = extractAllMatches(html1, /<h1\b[^>]*>([\s\S]*?)<\/h1>/gi);

      assert.deepEqual(titles1, ["The Mafia Boss's Unexpected Bride | LayarDrama"]);
      assert.deepEqual(h1s1, ["The Mafia Boss's Unexpected Bride"]);
      assert.deepEqual(descs1, [
        'Forced into a contract marriage to save her clinic, a fearless doctor wins the loyalty of a feared mafia boss.',
      ]);
      assert.doesNotMatch(descs1[0], /Ringkasan Indonesia buatan|Sub Indo|HD/i);
      const ogTitles1 = extractAllMatches(
        html1,
        /<meta\b[^>]*\bproperty=["']og:title["'][^>]*\bcontent="([^"]*)"[^>]*>/gi
      );
      const twDescs1 = extractAllMatches(
        html1,
        /<meta\b[^>]*\bname=["']twitter:description["'][^>]*\bcontent="([^"]*)"[^>]*>/gi
      );
      assert.deepEqual(ogTitles1, ["The Mafia Boss's Unexpected Bride | LayarDrama"]);
      assert.deepEqual(twDescs1, [
        'Forced into a contract marriage to save her clinic, a fearless doctor wins the loyalty of a feared mafia boss.',
      ]);
      assert.ok(html1.includes('rel="canonical" href="https://layar-drama.xyz/dramaboxv2/detail/the-mafia-boss-s-unexpected-bride"'));
      assert.ok(html1.includes('application/ld+json'));

      const res2 = await fetch(`${base}/melolov2/detail/shadow-contract-heir`, {
        headers: botHeaders,
      });
      assert.equal(res2.status, 200);
      const html2 = await res2.text();
      const titles2 = extractAllMatches(html2, /<title\b[^>]*>([\s\S]*?)<\/title>/gi);
      const descs2 = extractAllMatches(
        html2,
        /<meta\b[^>]*\bname=["']description["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi
      );
      const h1s2 = extractAllMatches(html2, /<h1\b[^>]*>([\s\S]*?)<\/h1>/gi);

      assert.deepEqual(titles2, ['Shadow Contract Heir | LayarDrama']);
      assert.deepEqual(h1s2, ['Shadow Contract Heir']);
      assert.equal(descs2.length, 1);
      assert.ok(descs2[0].includes('Shadow Contract Heir'));
      assert.ok(descs2[0].includes('MeloLo V2'));
      assert.ok(descs2[0].includes('35 episode'));
      assert.ok(descs2[0].includes('Thriller, Drama'));
      assert.doesNotMatch(descs2[0], /\bundefined\b|\bnull\b|\.\./i);
    }
  );
});
