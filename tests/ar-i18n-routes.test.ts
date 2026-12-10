import assert from 'node:assert/strict';
import test from 'node:test';

process.env.KD_DISABLE_AUTO_LISTEN = '1';

import {
  buildLanguageAlternateUrls,
  generateMetadata,
  stripLanguageUrlPrefix,
  withLanguageUrlPrefix,
} from '../src/i18n/helpers';
import { buildDramaMetaTags } from '../src/utils/seo';
import {
  buildArabicSitemapEntries,
  buildArabicSitemapUrlEntries,
  buildSitemapSnapshotFromCatalog,
} from '../server/sitemapService';

const ORIGIN = 'https://layar-drama.xyz';

test('language URL prefix helpers round-trip (ar)', () => {
  assert.equal(withLanguageUrlPrefix('/', 'ar'), '/ar');
  assert.equal(withLanguageUrlPrefix('/trending', 'ar'), '/ar/trending');
  assert.equal(
    withLanguageUrlPrefix('/netshort/detail/manusia-serigala', 'ar'),
    '/ar/netshort/detail/manusia-serigala'
  );
  assert.equal(withLanguageUrlPrefix('/en/trending', 'id'), '/trending');
  assert.equal(withLanguageUrlPrefix('/en', 'id'), '/');
  assert.equal(withLanguageUrlPrefix('/trending', 'id'), '/trending');
  assert.equal(withLanguageUrlPrefix('/en/trending?x=1', 'id'), '/trending?x=1');

  assert.deepEqual(stripLanguageUrlPrefix('/ar/trending'), {
    lang: 'ar',
    path: '/trending',
  });
  assert.deepEqual(stripLanguageUrlPrefix('/trending'), {
    lang: null,
    path: '/trending',
  });
  assert.deepEqual(stripLanguageUrlPrefix('/ar'), { lang: 'ar', path: '/' });
  assert.deepEqual(stripLanguageUrlPrefix('/'), { lang: null, path: '/' });
});

test('hreflang alternates point id, en, es, pt, th, ar and tl at each other', () => {
  const fromId = buildLanguageAlternateUrls(`${ORIGIN}/trending`);
  assert.equal(fromId.id, `${ORIGIN}/trending`);
  assert.equal(fromId.en, `${ORIGIN}/en/trending`);
  assert.equal(fromId.es, `${ORIGIN}/es/trending`);
  assert.equal(fromId.pt, `${ORIGIN}/pt/trending`);
  assert.equal(fromId.th, `${ORIGIN}/th/trending`);
  assert.equal(fromId.ar, `${ORIGIN}/ar/trending`);
  assert.equal(fromId.tl, `${ORIGIN}/tl/trending`);
  assert.equal(fromId['x-default'], `${ORIGIN}/trending`);

  const fromAr = buildLanguageAlternateUrls(`${ORIGIN}/ar/trending`);
  assert.equal(fromAr.id, `${ORIGIN}/trending`);
  assert.equal(fromAr.en, `${ORIGIN}/en/trending`);
  assert.equal(fromAr.es, `${ORIGIN}/es/trending`);
  assert.equal(fromAr.pt, `${ORIGIN}/pt/trending`);
  assert.equal(fromAr.th, `${ORIGIN}/th/trending`);
  assert.equal(fromAr.ar, `${ORIGIN}/ar/trending`);
  assert.equal(fromAr.tl, `${ORIGIN}/tl/trending`);
  assert.equal(fromAr['x-default'], `${ORIGIN}/trending`);

  assert.deepEqual(Object.keys(fromId).sort(), ['ar', 'en', 'es', 'id', 'pt', 'th', 'tl', 'x-default']);
});

test('generateMetadata: /ar/ is Arabic with its own canonical and alternates', () => {
  const ar = generateMetadata({ lang: 'ar', pathname: '/ar/' });
  // canonical normalizes the trailing slash away, like the live redirect does
  assert.equal(ar.canonicalUrl, `${ORIGIN}/ar`);
  assert.equal(ar.alternates.id, `${ORIGIN}/`);
  assert.equal(ar.alternates.en, `${ORIGIN}/en`);
  assert.equal(ar.alternates.es, `${ORIGIN}/es`);
  assert.equal(ar.alternates.pt, `${ORIGIN}/pt`);
  assert.equal(ar.alternates.th, `${ORIGIN}/th`);
  assert.equal(ar.alternates.ar, `${ORIGIN}/ar`);
  assert.equal(ar.alternates.tl, `${ORIGIN}/tl`);
  assert.equal(ar.alternates['x-default'], `${ORIGIN}/`);
  assert.equal(ar.ogLocale, 'ar_AR');
  assert.ok(!/Nonton Drama Pendek Sub Indo/.test(ar.title), 'AR title must not be the ID title');
  assert.ok(!/Watch Short Dramas/.test(ar.title), 'AR title must not be the EN title');
  assert.ok(!/Ver Dramas Cortos/.test(ar.title), 'AR title must not be the ES title');
  assert.ok(!/Assistir Dramas Curtos/.test(ar.title), 'AR title must not be the PT title');
  assert.ok(!/ดูมินิซีรีส์/.test(ar.title), 'AR title must not be the TH title');
  assert.ok(ar.title.includes('شاهد الدراما القصيرة'), 'AR title must be Arabic');
  assert.ok(ar.title.length > 0);
  assert.ok(ar.description.length > 0);

  const arTrending = generateMetadata({ lang: 'ar', pathname: '/ar/trending' });
  assert.equal(arTrending.canonicalUrl, `${ORIGIN}/ar/trending`);
  assert.equal(arTrending.alternates.id, `${ORIGIN}/trending`);
  assert.equal(arTrending.alternates.en, `${ORIGIN}/en/trending`);
  assert.equal(arTrending.alternates.es, `${ORIGIN}/es/trending`);
  assert.equal(arTrending.alternates.pt, `${ORIGIN}/pt/trending`);
  assert.equal(arTrending.alternates.th, `${ORIGIN}/th/trending`);
  assert.equal(arTrending.alternates.ar, `${ORIGIN}/ar/trending`);
  assert.equal(arTrending.alternates.tl, `${ORIGIN}/tl/trending`);
});

test('generateMetadata: Indonesian homepage is unchanged (AR added)', () => {
  const id = generateMetadata({ lang: 'id', pathname: '/' });
  assert.equal(id.canonicalUrl, `${ORIGIN}/`);
  assert.equal(id.alternates.id, `${ORIGIN}/`);
  assert.equal(id.alternates.en, `${ORIGIN}/en`);
  assert.equal(id.alternates.es, `${ORIGIN}/es`);
  assert.equal(id.alternates.pt, `${ORIGIN}/pt`);
  assert.equal(id.alternates.th, `${ORIGIN}/th`);
  assert.equal(id.alternates.ar, `${ORIGIN}/ar`);
  assert.equal(id.alternates.tl, `${ORIGIN}/tl`);
  assert.equal(id.alternates['x-default'], `${ORIGIN}/`);
  assert.equal(id.ogLocale, 'id_ID');
  assert.ok(id.title.includes('LayarDrama'));
});

test('buildDramaMetaTags: /ar/ detail keeps /ar/ canonical', () => {
  const drama = {
    title: 'Manusia Serigala Terkuat Pengawal Direktur',
    slug: 'manusia-serigala-terkuat-pengawal-direktur',
    provider: 'NetShort',
    providerSlug: 'netshort',
    description: 'Selena, pewaris klan serigala, merekrut pengawal.',
    cover: 'https://example.com/poster.jpg',
  };
  const ar = buildDramaMetaTags(
    drama,
    `${ORIGIN}/ar/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );
  assert.equal(
    ar.canonicalUrl,
    `${ORIGIN}/ar/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );

  const id = buildDramaMetaTags(
    drama,
    `${ORIGIN}/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );
  assert.equal(
    id.canonicalUrl,
    `${ORIGIN}/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );
  assert.notEqual(ar.canonicalUrl, id.canonicalUrl);
});

test('Arabic sitemap entries: first 10 details, /ar/ locs only', () => {
  const details = Array.from({ length: 12 }, (_, i) => ({
    loc: `${ORIGIN}/netshort/detail/drama-${i + 1}`,
    changefreq: 'weekly',
    priority: '0.8',
    lastmod: '2026-12-09',
  }));
  const ar = buildArabicSitemapEntries(details, ORIGIN);
  assert.equal(ar.length, 10);
  assert.ok(ar.every((e) => e.loc.startsWith(`${ORIGIN}/ar/`)));
  assert.equal(ar[0].loc, `${ORIGIN}/netshort/detail/drama-1`.replace('/netshort', '/ar/netshort'));
  assert.ok(!ar.some((e) => e.loc.includes('/drama-11') || e.loc.includes('/drama-12')));
});

test('sitemap snapshot exposes arLocs for AR static pages + top details', () => {
  const snapshot = buildSitemapSnapshotFromCatalog({
    siteOrigin: ORIGIN,
    dramas: [
      {
        title: 'Manusia Serigala Terkuat Pengawal Direktur',
        slug: 'manusia-serigala-terkuat-pengawal-direktur',
        provider: 'NetShort',
        genres: ['CEO', 'Romance'],
        chapterCount: 37,
        cover: 'https://example.com/poster-serigala.jpg',
        description: 'Selena, pewaris klan serigala, merekrut pengawal.',
      },
      {
        title: 'Akulah yang Tentukan Kemenangan',
        slug: 'akulah-yang-tentukan-kemenangan',
        provider: 'DramaBoxV2',
        genres: ['Action'],
        chapterCount: 63,
        cover: 'https://example.com/poster-kemenangan.jpg',
        description: 'Kemenangan ditentukan oleh satu orang.',
      },
    ],
  });
  // Indonesian detail URLs must still be present and unchanged.
  assert.ok(
    snapshot.detailLocs.includes(
      `${ORIGIN}/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
    )
  );
  // Arabic variants exist for the same dramas.
  assert.ok(
    snapshot.arLocs.includes(
      `${ORIGIN}/ar/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
    )
  );
  assert.ok(snapshot.arLocs.includes(`${ORIGIN}/ar`));
  assert.ok(snapshot.arLocs.includes(`${ORIGIN}/ar/trending`));
  assert.ok(snapshot.arLocs.every((loc) => loc === `${ORIGIN}/ar` || loc.includes('/ar/')));
  // English, Spanish, Portuguese and Thai variants still exist too.
  assert.ok(
    snapshot.enLocs.includes(
      `${ORIGIN}/en/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
    )
  );
  assert.ok(snapshot.enLocs.includes(`${ORIGIN}/en`));
  assert.ok(
    snapshot.esLocs.includes(
      `${ORIGIN}/es/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
    )
  );
  assert.ok(snapshot.esLocs.includes(`${ORIGIN}/es`));
  assert.ok(
    snapshot.ptLocs.includes(
      `${ORIGIN}/pt/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
    )
  );
  assert.ok(snapshot.ptLocs.includes(`${ORIGIN}/pt`));
  assert.ok(
    snapshot.thLocs.includes(
      `${ORIGIN}/th/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
    )
  );
  assert.ok(snapshot.thLocs.includes(`${ORIGIN}/th`));
  // Tagalog variants exist too.
  assert.ok(
    snapshot.tlLocs.includes(
      `${ORIGIN}/tl/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
    )
  );
  assert.ok(snapshot.tlLocs.includes(`${ORIGIN}/tl`));
  // Static sitemap entries also carry the AR pages (flows into static.xml).
  assert.ok(snapshot.staticLocs.includes(`${ORIGIN}/ar`));
  assert.ok(snapshot.staticLocs.includes(`${ORIGIN}/ar/trending`));
});
