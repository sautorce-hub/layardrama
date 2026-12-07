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
import {
  _setDbPoolForTest,
  markDramaAvailability,
  removeDramaFromCatalogInDb,
} from '../server/db';
import {
  clearHomeCatalogCache,
  purgeDramaFromCatalogCaches,
} from '../server/homeCache';
import {
  STATIC_BASELINE_WIB_ISO,
  clearSitemapServiceCache,
} from '../server/sitemapService';
import {
  buildDramaJsonLd,
  buildDramaMetaTags,
  cleanImageCaption,
  cleanSynopsis,
  detectLegacyBrand,
  generateMetadata,
  generateUniqueMetaDescription,
  generateUniqueTitle,
  resolveCanonicalDramaSlug,
  validateDramaPosterUrl,
} from '../src/utils/seo';
import { sanitizeMetaText } from '../src/i18n/helpers';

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
    const fallbackSocialOg = 'https://layar-drama.xyz/og-image.jpg';
    assert.deepEqual(ogImages, [fallbackSocialOg], 'Must fall back og:image to LayarDrama default when poster invalid');
    assert.deepEqual(ogSecureImages, [fallbackSocialOg], 'Must fall back og:image:secure_url when poster invalid');
    assert.deepEqual(ogImageTypes, ['image/jpeg']);
    assert.equal(ogImageAlts.length, 1);
    assert.deepEqual(twImages, [fallbackSocialOg], 'Must fall back twitter:image to LayarDrama default when poster invalid');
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
  const invalidPosterTvNode = invalidPosterJsonLd['@graph'].find((n) => n['@type'] === 'TVSeries') as Record<string, unknown>;
  assert.equal(invalidPosterTvNode.description, undefined, 'Must not fabricate TVSeries description when synopsis is empty');
  assert.equal(invalidPosterTvNode.containsSeason, undefined, 'Must not fabricate containsSeason');

  const sparseDramaJsonLd = buildDramaJsonLd(
    {
      bookId: 'sp-9001',
      title: 'Jejak Langkah Sunyi',
      slug: 'jejak-langkah-sunyi',
      provider: 'GoodShort',
      year: '2025',
      director: 'Unknown',
    },
    [],
    'https://layar-drama.xyz'
  );
  const sparseTvNode = sparseDramaJsonLd['@graph'].find((n) => n['@type'] === 'TVSeries') as Record<string, unknown>;
  assert.equal(sparseTvNode.genre, undefined, 'Must not fabricate genre when missing');
  assert.equal(sparseTvNode.description, undefined, 'Must not fabricate description when missing');
  assert.equal(sparseTvNode.numberOfEpisodes, undefined, 'Must not fabricate numberOfEpisodes when missing');
  assert.equal(sparseTvNode.episode, undefined, 'Must not fabricate episode list when missing');
  assert.equal(sparseTvNode.director, undefined, 'Must omit placeholder director Unknown');
  assert.equal(sparseTvNode.datePublished, '2025', 'Must preserve year without inventing -01-01');
  assert.equal(sparseTvNode.aggregateRating, undefined, 'Must not fabricate aggregateRating');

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
    'Sang Penjaga Lentera Malam Yang Terlupakan | LayarDrama'
  );
  assert.ok(withSummaryId.title.length <= 60);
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

test('4. Full LayarDrama Google SEO, OG, Twitter Card, Canonical Slash/Param Hygiene, Robots, and Legacy Brand Sanitization across Home, Hubs, /tg, and 404 routes', async () => {
  assert.equal(detectLegacyBrand('Nonton di KanoDrama atau HouseDrama'), true);
  assert.equal(detectLegacyBrand('https://kano-drama.live dan house-drama.xyz'), true);
  assert.equal(
    sanitizeMetaText('Kisah cinta hangat di LayarDrama. via KanoDrama dan HouseDrama.'),
    'Kisah cinta hangat di LayarDrama.'
  );

  const normalizedMeta = generateMetadata({
    page: 'explore',
    lang: 'en',
    origin: 'https://layar-drama.xyz/',
    pathname: '//explore/?ref=abc&q=ceo&ep=3',
  });
  assert.equal(normalizedMeta.canonicalUrl, 'https://layar-drama.xyz/explore');
  assert.equal(normalizedMeta.openGraph.url, 'https://layar-drama.xyz/explore');
  assert.equal(normalizedMeta.openGraph.siteName, 'LayarDrama');
  assert.equal(normalizedMeta.twitter.card, 'summary_large_image');

  await withDetailTestServer(
    (url) => {
      const sampleItem = {
        bookId: '8801',
        bookName: 'Takdir Senja',
        cover: '',
        description: 'Kisah romansa hangat tentang pertemuan kembali dua sahabat lama di kota senja.',
        chapterCount: 40,
        tags: ['Romansa'],
      };
      if (url.includes('/detail')) {
        return new Response(
          JSON.stringify({ data: sampleItem }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/search') || url.includes('/ranking') || url.includes('/for-you')) {
        return new Response(
          JSON.stringify({ books: [sampleItem], data: [sampleItem] }),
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

      const hubs = [
        { path: '/', canonical: 'https://layar-drama.xyz/' },
        { path: '/explore', canonical: 'https://layar-drama.xyz/explore' },
        { path: '/trending', canonical: 'https://layar-drama.xyz/trending' },
        { path: '/latest', canonical: 'https://layar-drama.xyz/latest' },
        { path: '/movies', canonical: 'https://layar-drama.xyz/movies' },
      ];

      for (const lang of ['id', 'en'] as const) {
        const seenTitles = new Set<string>();
        const seenDescs = new Set<string>();
        for (const hub of hubs) {
          const res = await fetch(`${base}${hub.path}?lang=${lang}&ref=spam`, {
            headers: botHeaders,
          });
          assert.equal(res.status, 200, `Expected 200 for ${hub.path} (${lang})`);
          const html = await res.text();

          assert.doesNotMatch(
            html,
            /kanodrama|kano-drama\.live|housedrama|house-drama\.xyz/i,
            `Legacy brand leaked on ${hub.path} (${lang})`
          );

          const titles = extractAllMatches(html, /<title\b[^>]*>([\s\S]*?)<\/title>/gi).map(decodeHtmlEntities);
          const descs = extractAllMatches(
            html,
            /<meta\b[^>]*\bname=["']description["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi
          ).map(decodeHtmlEntities);
          const canonicals = extractAllMatches(
            html,
            /<link\b[^>]*\brel=["']canonical["'][^>]*\bhref=["']([^"']*)["'][^>]*>/gi
          );
          const ogSiteNames = extractAllMatches(
            html,
            /<meta\b[^>]*\bproperty=["']og:site_name["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi
          );
          const ogTitles = extractAllMatches(
            html,
            /<meta\b[^>]*\bproperty=["']og:title["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi
          ).map(decodeHtmlEntities);
          const ogDescs = extractAllMatches(
            html,
            /<meta\b[^>]*\bproperty=["']og:description["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi
          ).map(decodeHtmlEntities);
          const ogUrls = extractAllMatches(
            html,
            /<meta\b[^>]*\bproperty=["']og:url["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi
          );
          const ogImgs = extractAllMatches(
            html,
            /<meta\b[^>]*\bproperty=["']og:image["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi
          );
          const twCards = extractAllMatches(
            html,
            /<meta\b[^>]*\bname=["']twitter:card["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi
          );
          const twTitles = extractAllMatches(
            html,
            /<meta\b[^>]*\bname=["']twitter:title["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi
          ).map(decodeHtmlEntities);
          const twDescs = extractAllMatches(
            html,
            /<meta\b[^>]*\bname=["']twitter:description["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi
          ).map(decodeHtmlEntities);
          const twImgs = extractAllMatches(
            html,
            /<meta\b[^>]*\bname=["']twitter:image["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi
          );
          const robotsMeta = extractAllMatches(
            html,
            /<meta\b[^>]*\bname=["']robots["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/gi
          );

          assert.equal(titles.length, 1);
          assert.equal(descs.length, 1);
          assert.ok(descs[0].length >= 115 && descs[0].length <= 160, `Description length ${descs[0].length} out of range on ${hub.path} (${lang}): ${descs[0]}`);
          assert.match(descs[0], /LayarDrama/);
          assert.ok(!seenTitles.has(titles[0]), `Duplicate hub title: ${titles[0]}`);
          assert.ok(!seenDescs.has(descs[0]), `Duplicate hub desc: ${descs[0]}`);
          seenTitles.add(titles[0]);
          seenDescs.add(descs[0]);

          assert.deepEqual(canonicals, [hub.canonical]);
          assert.deepEqual(ogUrls, [hub.canonical]);
          assert.deepEqual(ogSiteNames, ['LayarDrama']);
          assert.deepEqual(ogTitles, titles);
          assert.deepEqual(ogDescs, descs);
          assert.deepEqual(ogImgs, ['https://layar-drama.xyz/og-image.jpg']);
          assert.deepEqual(twCards, ['summary_large_image']);
          assert.deepEqual(twTitles, titles);
          assert.deepEqual(twDescs, descs);
          assert.deepEqual(twImgs, ['https://layar-drama.xyz/og-image.jpg']);
          assert.deepEqual(robotsMeta, ['index, follow, max-image-preview:large']);

          // Search (?q=) and filter query URLs must return noindex, nofollow (Tahap 1 #3)
          const searchHubRes = await fetch(`${base}${hub.path}?lang=${lang}&q=test`, {
            headers: botHeaders,
          });
          assert.equal(searchHubRes.status, 200);
          assert.equal(searchHubRes.headers.get('x-robots-tag'), 'noindex, nofollow');
          const searchHubHtml = await searchHubRes.text();
          assert.ok(searchHubHtml.includes('name="robots" content="noindex, nofollow"'));

          if (hub.path === '/') {
            const ldMatches = extractAllMatches(
              html,
              /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
            );
            assert.equal(ldMatches.length, 1);
            const ld = JSON.parse(ldMatches[0]);
            const org = ld['@graph'].find((n: Record<string, unknown>) => n['@type'] === 'Organization');
            const ws = ld['@graph'].find((n: Record<string, unknown>) => n['@type'] === 'WebSite');
            assert.equal(org?.name, 'LayarDrama');
            assert.equal(org?.logo?.width, 512);
            assert.deepEqual(org?.sameAs, ['https://t.me/LayarDramaBot']);
            assert.equal(ws?.name, 'LayarDrama');
            assert.equal(ws?.potentialAction?.['@type'], 'SearchAction');
            assert.equal(ws?.potentialAction?.target?.['@type'], 'EntryPoint');
          } else {
            const ldMatches = extractAllMatches(
              html,
              /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
            );
            assert.equal(ldMatches.length, 1);
            const ld = JSON.parse(ldMatches[0]);
            const bc = ld['@graph'].find((n: Record<string, unknown>) => n['@type'] === 'BreadcrumbList');
            assert.ok(bc && Array.isArray(bc.itemListElement) && bc.itemListElement.length >= 2);
          }
        }
      }

      // Double slash + trailing slash + ?ref=/?ep=/?q= normalization on detail & hub SSR
      const messyExploreRes = await fetch(`${base}//explore/?ref=abc&q=ceo`, { headers: botHeaders });
      assert.equal(messyExploreRes.status, 200);
      assert.equal(messyExploreRes.headers.get('x-robots-tag'), 'noindex, nofollow');
      const messyExploreHtml = await messyExploreRes.text();
      assert.ok(messyExploreHtml.includes('rel="canonical" href="https://layar-drama.xyz/explore"'));
      assert.ok(messyExploreHtml.includes('property="og:url" content="https://layar-drama.xyz/explore"'));
      assert.ok(messyExploreHtml.includes('name="robots" content="noindex, nofollow"'));

      const legacyRedirectDetailRes = await fetch(
        `${base}/dramaboxv2//detail/8801/?ref=xyz`,
        { headers: botHeaders, redirect: 'manual' }
      );
      assert.equal(legacyRedirectDetailRes.status, 301);
      const redirLoc = legacyRedirectDetailRes.headers.get('location') || '';
      assert.ok(
        redirLoc === '/dramaboxv2/detail/takdir-senja' ||
          redirLoc === 'https://layar-drama.xyz/dramaboxv2/detail/takdir-senja',
        `Unexpected redirect location: ${redirLoc}`
      );

      const messyDetailRedirectRes = await fetch(
        `${base}/dramaboxv2//detail/takdir-senja/?ep=2&ref=xyz`,
        { headers: botHeaders, redirect: 'manual' }
      );
      assert.equal(messyDetailRedirectRes.status, 301);
      assert.equal(
        messyDetailRedirectRes.headers.get('location'),
        '/dramaboxv2/detail/takdir-senja?ep=2&ref=xyz'
      );

      const messyDetailRes = await fetch(
        `${base}/dramaboxv2//detail/takdir-senja/?ep=2&ref=xyz`,
        { headers: botHeaders }
      );
      assert.equal(messyDetailRes.status, 200);
      const messyDetailHtml = await messyDetailRes.text();
      assert.ok(messyDetailHtml.includes('rel="canonical" href="https://layar-drama.xyz/dramaboxv2/detail/takdir-senja"'));
      assert.ok(messyDetailHtml.includes('property="og:url" content="https://layar-drama.xyz/dramaboxv2/detail/takdir-senja"'));
      assert.ok(messyDetailHtml.includes('property="og:image" content="https://layar-drama.xyz/og-image.jpg"'));
      assert.ok(messyDetailHtml.includes('name="twitter:image" content="https://layar-drama.xyz/og-image.jpg"'));

      // /tg Mini App & /spin 404 noindex + complete OG/Twitter metadata
      const tgRes = await fetch(`${base}/tg`, { headers: botHeaders });
      assert.equal(tgRes.status, 200);
      assert.equal(tgRes.headers.get('x-robots-tag'), 'noindex, nofollow');
      const tgHtml = await tgRes.text();
      assert.ok(tgHtml.includes('name="robots" content="noindex, nofollow"'));
      assert.ok(tgHtml.includes('property="og:site_name" content="LayarDrama"'));
      assert.ok(tgHtml.includes('property="og:url" content="https://layar-drama.xyz/tg"'));
      assert.ok(tgHtml.includes('name="twitter:card" content="summary_large_image"'));
      assert.ok(tgHtml.includes('property="og:image" content="https://layar-drama.xyz/og-image.jpg"'));

      for (const blockedPath of ['/spin', '/rewards']) {
        const blockedRes = await fetch(`${base}${blockedPath}`, { headers: botHeaders });
        assert.equal(blockedRes.status, 404);
        assert.equal(blockedRes.headers.get('x-robots-tag'), 'noindex, nofollow');
        const blockedHtml = await blockedRes.text();
        assert.ok(blockedHtml.includes('name="robots" content="noindex, nofollow"'));
        assert.ok(blockedHtml.includes('property="og:site_name" content="LayarDrama"'));
        assert.ok(blockedHtml.includes('name="twitter:card" content="summary_large_image"'));
        assert.equal(
          extractAllMatches(blockedHtml, /<link\b[^>]*\brel=["']canonical["'][^>]*>/gi).length,
          0
        );
      }

      const robotsRes = await fetch(`${base}/robots.txt`);
      assert.equal(robotsRes.status, 200);
      const robotsTxt = await robotsRes.text();
      assert.match(robotsTxt, /Disallow:\s*\/tg/);
      assert.match(robotsTxt, /Disallow:\s*\/spin/);
      assert.match(robotsTxt, /Disallow:\s*\/rewards/);
      assert.match(robotsTxt, /Disallow:\s*\/referral/);
      assert.match(robotsTxt, /Disallow:\s*\/\*\?ref=\*/);
      assert.match(robotsTxt, /Disallow:\s*\/\*\?ep=\*/);
      assert.match(robotsTxt, /Disallow:\s*\/\*\?q=\*/);
      assert.match(robotsTxt, /Sitemap:\s*https:\/\/layar-drama\.xyz\/sitemap\.xml/);
    }
  );
});

test('8. Tahap 3 Sitemap & robots.txt: honest lastmod, 410/exclusion on deleted drama, and unblocked CSS/JS assets', async (t) => {
  await clearHomeCatalogCache({ includeApiFeedCache: true });
  clearSitemapServiceCache();

  const deletedDramaId = 't3-del-9001';
  const deletedSlug = 'cinta-yang-terhapus';
  const datedDramaId = 't3-dated-9002';
  const datedSlug = 'janji-musim-gugur';
  const undatedDramaId = 't3-undated-9003';
  const undatedSlug = 'rahasia-kafe-malam';

  let mockRows = [
    {
      slug: datedSlug,
      drama_id: datedDramaId,
      provider: 'DramaBoxV2',
      title: 'Janji Musim Gugur',
      description: 'Drama romantis tentang dua penulis muda di musim gugur.',
      cover: 'https://img.layar-drama.xyz/janji-gugur.jpg',
      chapter_count: 30,
      genres: ['Romance'],
      updated_at: new Date('2026-11-10T02:00:00Z'),
      drama_json: {
        bookId: datedDramaId,
        title: 'Janji Musim Gugur',
        slug: datedSlug,
        cover: 'https://img.layar-drama.xyz/janji-gugur.jpg',
        chapterCount: 30,
        genres: ['Romance'],
      },
    },
    {
      slug: undatedSlug,
      drama_id: undatedDramaId,
      provider: 'NetShort',
      title: 'Rahasia Kafe Malam',
      description: 'Kisah misteri kafe tua yang buka hanya setelah tengah malam.',
      cover: 'https://img.layar-drama.xyz/kafe-malam.jpg',
      chapter_count: 20,
      genres: ['Mystery'],
      updated_at: null as unknown as Date,
      drama_json: {
        bookId: undatedDramaId,
        title: 'Rahasia Kafe Malam',
        slug: undatedSlug,
        cover: 'https://img.layar-drama.xyz/kafe-malam.jpg',
        chapterCount: 20,
        genres: ['Mystery'],
      },
    },
    {
      slug: deletedSlug,
      drama_id: deletedDramaId,
      provider: 'DramaBoxV2',
      title: 'Cinta Yang Terhapus',
      description: 'Drama yang akan dihapus dari database.',
      cover: 'https://img.layar-drama.xyz/terhapus.jpg',
      chapter_count: 18,
      genres: ['Drama'],
      updated_at: new Date('2026-11-20T04:00:00Z'),
      drama_json: {
        bookId: deletedDramaId,
        title: 'Cinta Yang Terhapus',
        slug: deletedSlug,
        cover: 'https://img.layar-drama.xyz/terhapus.jpg',
        chapterCount: 18,
        genres: ['Drama'],
      },
    },
  ];

  const mockPool: any = {
    query: async (sql: string, params: unknown[] = []) => {
      if (/CREATE TABLE|CREATE INDEX|ALTER TABLE|SELECT 1/i.test(sql)) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (/DELETE FROM drama_catalog/i.test(sql)) {
        const deleted: typeof mockRows = [];
        const p0 = String(params[0] || '').toLowerCase();
        const p1 = String(params[1] || '').toLowerCase();
        mockRows = mockRows.filter((r) => {
          const match =
            (r.drama_id.toLowerCase() === p0 && (!p1 || r.provider.toLowerCase() === p1)) ||
            (r.slug.toLowerCase() === p0 && (!p1 || r.provider.toLowerCase() === p1));
          if (match) deleted.push(r);
          return !match;
        });
        return { rows: deleted, rowCount: deleted.length };
      }
      if (sql.includes('FROM drama_catalog')) {
        if (sql.includes('WHERE (LOWER(slug) = ANY')) {
          const candList = Array.isArray(params[0]) ? params[0].map((v) => String(v).toLowerCase()) : [];
          const hit = mockRows.filter(
            (r) => candList.includes(r.slug.toLowerCase()) || r.drama_id === String(params[1] || '')
          );
          return { rows: hit, rowCount: hit.length };
        }
        return { rows: mockRows, rowCount: mockRows.length };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  _setDbPoolForTest(mockPool);
  t.after(async () => {
    markDramaAvailability({
      dramaId: deletedDramaId,
      provider: 'DramaBoxV2',
      slug: deletedSlug,
      available: true,
    });
    _setDbPoolForTest(null);
    await clearHomeCatalogCache({ includeApiFeedCache: true });
    clearSitemapServiceCache();
  });

  await withDetailTestServer(
    () =>
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    async (base) => {
      // 1. robots.txt allows assets/CSS/JS, blocks /search & /watch/ & /admin & /login, ends with Sitemap
      const robotsRes = await fetch(`${base}/robots.txt`);
      assert.equal(robotsRes.status, 200);
      const robotsTxt = await robotsRes.text();
      assert.ok(robotsTxt.includes('Allow: /assets/'));
      assert.ok(robotsTxt.includes('Allow: /*.css'));
      assert.ok(robotsTxt.includes('Allow: /*.js'));
      assert.ok(robotsTxt.includes('Disallow: /search'));
      assert.ok(robotsTxt.includes('Disallow: /watch/'));
      assert.ok(robotsTxt.includes('Disallow: /*/watch/'));
      assert.ok(robotsTxt.includes('Disallow: /admin'));
      assert.ok(robotsTxt.includes('Disallow: /login'));
      assert.match(robotsTxt.trim(), /Sitemap:\s*https:\/\/layar-drama\.xyz\/sitemap\.xml$/);

      // 2. Initial sitemap includes all 3 dramas with honest lastmod (NOT faked to today)
      const allPartsBefore = await Promise.all(
        [1, 2, 3, 4].map(async (p) => {
          const r = await fetch(`${base}/sitemaps/dramas-${p}.xml`);
          assert.equal(r.status, 200);
          assert.match(r.headers.get('content-type') || '', /^application\/xml;\s*charset=utf-8$/i);
          return r.text();
        })
      );
      const allBeforeXml = allPartsBefore.join('\n');
      assert.ok(allBeforeXml.includes(`<loc>https://layar-drama.xyz/dramaboxv2/detail/${deletedSlug}</loc>`));
      assert.ok(allBeforeXml.includes('<lastmod>2026-11-10T09:00:00+07:00</lastmod>'));
      assert.ok(allBeforeXml.includes(`<lastmod>${STATIC_BASELINE_WIB_ISO}</lastmod>`));

      // 3. Remove deletedSlug from catalog + purge caches -> sitemap auto-updates & URL returns 410 noindex
      const removal = await removeDramaFromCatalogInDb({
        dramaId: deletedDramaId,
        provider: 'DramaBoxV2',
        slug: deletedSlug,
      });
      assert.equal(removal.deletedCount, 1);
      purgeDramaFromCatalogCaches({
        dramaId: deletedDramaId,
        provider: 'DramaBoxV2',
        slug: deletedSlug,
      });

      const allAfterDelete = (
        await Promise.all(
          [1, 2, 3, 4].map((p) => fetch(`${base}/sitemaps/dramas-${p}.xml`).then((r) => r.text()))
        )
      ).join('\n');
      assert.equal(
        allAfterDelete.includes(`/detail/${deletedSlug}</loc>`),
        false,
        'Deleted drama must automatically drop out of sitemap'
      );

      const deletedDetailRes = await fetch(`${base}/dramaboxv2/detail/${deletedSlug}`, {
        headers: { 'User-Agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
      });
      assert.equal(deletedDetailRes.status, 410);
      assert.match(deletedDetailRes.headers.get('x-robots-tag') || '', /noindex/i);
    }
  );
});
