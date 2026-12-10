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
  buildTagalogSitemapEntries,
  buildTagalogSitemapUrlEntries,
  buildSitemapSnapshotFromCatalog,
} from '../server/sitemapService';

const ORIGIN = 'https://layar-drama.xyz';

test('language URL prefix helpers round-trip (tl)', () => {
  assert.equal(withLanguageUrlPrefix('/', 'tl'), '/tl');
  assert.equal(withLanguageUrlPrefix('/trending', 'tl'), '/tl/trending');
  assert.equal(
    withLanguageUrlPrefix('/netshort/detail/manusia-serigala', 'tl'),
    '/tl/netshort/detail/manusia-serigala'
  );
  assert.equal(withLanguageUrlPrefix('/en/trending', 'id'), '/trending');
  assert.equal(withLanguageUrlPrefix('/en', 'id'), '/');
  assert.equal(withLanguageUrlPrefix('/trending', 'id'), '/trending');
  assert.equal(withLanguageUrlPrefix('/en/trending?x=1', 'id'), '/trending?x=1');

  assert.deepEqual(stripLanguageUrlPrefix('/tl/trending'), {
    lang: 'tl',
    path: '/trending',
  });
  assert.deepEqual(stripLanguageUrlPrefix('/trending'), {
    lang: null,
    path: '/trending',
  });
  assert.deepEqual(stripLanguageUrlPrefix('/tl'), { lang: 'tl', path: '/' });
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

  const fromTl = buildLanguageAlternateUrls(`${ORIGIN}/tl/trending`);
  assert.equal(fromTl.id, `${ORIGIN}/trending`);
  assert.equal(fromTl.en, `${ORIGIN}/en/trending`);
  assert.equal(fromTl.es, `${ORIGIN}/es/trending`);
  assert.equal(fromTl.pt, `${ORIGIN}/pt/trending`);
  assert.equal(fromTl.th, `${ORIGIN}/th/trending`);
  assert.equal(fromTl.ar, `${ORIGIN}/ar/trending`);
  assert.equal(fromTl.tl, `${ORIGIN}/tl/trending`);
  assert.equal(fromTl['x-default'], `${ORIGIN}/trending`);

  assert.deepEqual(Object.keys(fromId).sort(), ['ar', 'en', 'es', 'id', 'pt', 'th', 'tl', 'x-default']);
});

test('generateMetadata: /tl/ is Tagalog with its own canonical and alternates', () => {
  const tl = generateMetadata({ lang: 'tl', pathname: '/tl/' });
  // canonical normalizes the trailing slash away, like the live redirect does
  assert.equal(tl.canonicalUrl, `${ORIGIN}/tl`);
  assert.equal(tl.alternates.id, `${ORIGIN}/`);
  assert.equal(tl.alternates.en, `${ORIGIN}/en`);
  assert.equal(tl.alternates.es, `${ORIGIN}/es`);
  assert.equal(tl.alternates.pt, `${ORIGIN}/pt`);
  assert.equal(tl.alternates.th, `${ORIGIN}/th`);
  assert.equal(tl.alternates.ar, `${ORIGIN}/ar`);
  assert.equal(tl.alternates.tl, `${ORIGIN}/tl`);
  assert.equal(tl.alternates['x-default'], `${ORIGIN}/`);
  assert.equal(tl.ogLocale, 'tl_PH');
  assert.ok(!/Nonton Drama Pendek Sub Indo/.test(tl.title), 'TL title must not be the ID title');
  assert.ok(!/Watch Short Dramas/.test(tl.title), 'TL title must not be the EN title');
  assert.ok(!/Ver Dramas Cortos/.test(tl.title), 'TL title must not be the ES title');
  assert.ok(!/Assistir Dramas Curtos/.test(tl.title), 'TL title must not be the PT title');
  assert.ok(!/ดูมินิซีรีส์/.test(tl.title), 'TL title must not be the TH title');
  assert.ok(!/شاهد الدراما القصيرة/.test(tl.title), 'TL title must not be the AR title');
  assert.ok(tl.title.includes('Manood ng HD Vertical Short Dramas'), 'TL title must be Tagalog');
  assert.ok(tl.title.length > 0);
  assert.ok(tl.description.length > 0);

  const tlTrending = generateMetadata({ lang: 'tl', pathname: '/tl/trending' });
  assert.equal(tlTrending.canonicalUrl, `${ORIGIN}/tl/trending`);
  assert.equal(tlTrending.alternates.id, `${ORIGIN}/trending`);
  assert.equal(tlTrending.alternates.en, `${ORIGIN}/en/trending`);
  assert.equal(tlTrending.alternates.es, `${ORIGIN}/es/trending`);
  assert.equal(tlTrending.alternates.pt, `${ORIGIN}/pt/trending`);
  assert.equal(tlTrending.alternates.th, `${ORIGIN}/th/trending`);
  assert.equal(tlTrending.alternates.ar, `${ORIGIN}/ar/trending`);
  assert.equal(tlTrending.alternates.tl, `${ORIGIN}/tl/trending`);
});

test('generateMetadata: Indonesian homepage is unchanged (TL added)', () => {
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

test('buildDramaMetaTags: /tl/ detail keeps /tl/ canonical', () => {
  const drama = {
    title: 'Manusia Serigala Terkuat Pengawal Direktur',
    slug: 'manusia-serigala-terkuat-pengawal-direktur',
    provider: 'NetShort',
    providerSlug: 'netshort',
    description: 'Selena, pewaris klan serigala, merekrut pengawal.',
    cover: 'https://example.com/poster.jpg',
  };
  const tl = buildDramaMetaTags(
    drama,
    `${ORIGIN}/tl/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );
  assert.equal(
    tl.canonicalUrl,
    `${ORIGIN}/tl/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );

  const id = buildDramaMetaTags(
    drama,
    `${ORIGIN}/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );
  assert.equal(
    id.canonicalUrl,
    `${ORIGIN}/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );
  assert.notEqual(tl.canonicalUrl, id.canonicalUrl);
});

test('Tagalog sitemap entries: first 10 details, /tl/ locs only', () => {
  const details = Array.from({ length: 12 }, (_, i) => ({
    loc: `${ORIGIN}/netshort/detail/drama-${i + 1}`,
    changefreq: 'weekly',
    priority: '0.8',
    lastmod: '2026-12-09',
  }));
  const tl = buildTagalogSitemapEntries(details, ORIGIN);
  assert.equal(tl.length, 10);
  assert.ok(tl.every((e) => e.loc.startsWith(`${ORIGIN}/tl/`)));
  assert.equal(tl[0].loc, `${ORIGIN}/netshort/detail/drama-1`.replace('/netshort', '/tl/netshort'));
  assert.ok(!tl.some((e) => e.loc.includes('/drama-11') || e.loc.includes('/drama-12')));
});

test('sitemap snapshot exposes tlLocs for TL static pages + top details', () => {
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
  // Tagalog variants exist for the same dramas.
  assert.ok(
    snapshot.tlLocs.includes(
      `${ORIGIN}/tl/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
    )
  );
  assert.ok(snapshot.tlLocs.includes(`${ORIGIN}/tl`));
  assert.ok(snapshot.tlLocs.includes(`${ORIGIN}/tl/trending`));
  assert.ok(snapshot.tlLocs.every((loc) => loc === `${ORIGIN}/tl` || loc.includes('/tl/')));
  // English, Spanish, Portuguese, Thai and Arabic variants still exist too.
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
  assert.ok(
    snapshot.arLocs.includes(
      `${ORIGIN}/ar/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
    )
  );
  assert.ok(snapshot.arLocs.includes(`${ORIGIN}/ar`));
  // Static sitemap entries also carry the TL pages (flows into static.xml).
  assert.ok(snapshot.staticLocs.includes(`${ORIGIN}/tl`));
  assert.ok(snapshot.staticLocs.includes(`${ORIGIN}/tl/trending`));
});
