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
  buildThaiSitemapEntries,
  buildThaiSitemapUrlEntries,
  buildSitemapSnapshotFromCatalog,
} from '../server/sitemapService';

const ORIGIN = 'https://layar-drama.xyz';

test('language URL prefix helpers round-trip (th)', () => {
  assert.equal(withLanguageUrlPrefix('/', 'th'), '/th');
  assert.equal(withLanguageUrlPrefix('/trending', 'th'), '/th/trending');
  assert.equal(
    withLanguageUrlPrefix('/netshort/detail/manusia-serigala', 'th'),
    '/th/netshort/detail/manusia-serigala'
  );
  assert.equal(withLanguageUrlPrefix('/en/trending', 'id'), '/trending');
  assert.equal(withLanguageUrlPrefix('/en', 'id'), '/');
  assert.equal(withLanguageUrlPrefix('/trending', 'id'), '/trending');
  assert.equal(withLanguageUrlPrefix('/en/trending?x=1', 'id'), '/trending?x=1');

  assert.deepEqual(stripLanguageUrlPrefix('/th/trending'), {
    lang: 'th',
    path: '/trending',
  });
  assert.deepEqual(stripLanguageUrlPrefix('/trending'), {
    lang: null,
    path: '/trending',
  });
  assert.deepEqual(stripLanguageUrlPrefix('/th'), { lang: 'th', path: '/' });
  assert.deepEqual(stripLanguageUrlPrefix('/'), { lang: null, path: '/' });
});

test('hreflang alternates point id, en, es, pt, th and tl at each other', () => {
  const fromId = buildLanguageAlternateUrls(`${ORIGIN}/trending`);
  assert.equal(fromId.id, `${ORIGIN}/trending`);
  assert.equal(fromId.en, `${ORIGIN}/en/trending`);
  assert.equal(fromId.es, `${ORIGIN}/es/trending`);
  assert.equal(fromId.pt, `${ORIGIN}/pt/trending`);
  assert.equal(fromId.th, `${ORIGIN}/th/trending`);
  assert.equal(fromId.tl, `${ORIGIN}/tl/trending`);
  assert.equal(fromId['x-default'], `${ORIGIN}/trending`);

  const fromTh = buildLanguageAlternateUrls(`${ORIGIN}/th/trending`);
  assert.equal(fromTh.id, `${ORIGIN}/trending`);
  assert.equal(fromTh.en, `${ORIGIN}/en/trending`);
  assert.equal(fromTh.es, `${ORIGIN}/es/trending`);
  assert.equal(fromTh.pt, `${ORIGIN}/pt/trending`);
  assert.equal(fromTh.th, `${ORIGIN}/th/trending`);
  assert.equal(fromTh.tl, `${ORIGIN}/tl/trending`);
  assert.equal(fromTh['x-default'], `${ORIGIN}/trending`);

  assert.deepEqual(Object.keys(fromId).sort(), ['ar', 'en', 'es', 'id', 'pt', 'th', 'tl', 'x-default']);
});

test('generateMetadata: /th/ is Thai with its own canonical and alternates', () => {
  const th = generateMetadata({ lang: 'th', pathname: '/th/' });
  // canonical normalizes the trailing slash away, like the live redirect does
  assert.equal(th.canonicalUrl, `${ORIGIN}/th`);
  assert.equal(th.alternates.id, `${ORIGIN}/`);
  assert.equal(th.alternates.en, `${ORIGIN}/en`);
  assert.equal(th.alternates.es, `${ORIGIN}/es`);
  assert.equal(th.alternates.pt, `${ORIGIN}/pt`);
  assert.equal(th.alternates.th, `${ORIGIN}/th`);
  assert.equal(th.alternates.tl, `${ORIGIN}/tl`);
  assert.equal(th.alternates['x-default'], `${ORIGIN}/`);
  assert.equal(th.ogLocale, 'th_TH');
  assert.ok(!/Nonton Drama Pendek Sub Indo/.test(th.title), 'TH title must not be the ID title');
  assert.ok(!/Watch Short Dramas/.test(th.title), 'TH title must not be the EN title');
  assert.ok(!/Ver Dramas Cortos/.test(th.title), 'TH title must not be the ES title');
  assert.ok(!/Assistir Dramas Curtos/.test(th.title), 'TH title must not be the PT title');
  assert.ok(th.title.includes('ดูมินิซีรีส์'), 'TH title must be Thai');
  assert.ok(th.title.length > 0);
  assert.ok(th.description.length > 0);

  const thTrending = generateMetadata({ lang: 'th', pathname: '/th/trending' });
  assert.equal(thTrending.canonicalUrl, `${ORIGIN}/th/trending`);
  assert.equal(thTrending.alternates.id, `${ORIGIN}/trending`);
  assert.equal(thTrending.alternates.en, `${ORIGIN}/en/trending`);
  assert.equal(thTrending.alternates.es, `${ORIGIN}/es/trending`);
  assert.equal(thTrending.alternates.pt, `${ORIGIN}/pt/trending`);
  assert.equal(thTrending.alternates.th, `${ORIGIN}/th/trending`);
  assert.equal(thTrending.alternates.tl, `${ORIGIN}/tl/trending`);
});

test('generateMetadata: Indonesian homepage is unchanged (TH added)', () => {
  const id = generateMetadata({ lang: 'id', pathname: '/' });
  assert.equal(id.canonicalUrl, `${ORIGIN}/`);
  assert.equal(id.alternates.id, `${ORIGIN}/`);
  assert.equal(id.alternates.en, `${ORIGIN}/en`);
  assert.equal(id.alternates.es, `${ORIGIN}/es`);
  assert.equal(id.alternates.pt, `${ORIGIN}/pt`);
  assert.equal(id.alternates.th, `${ORIGIN}/th`);
  assert.equal(id.alternates.tl, `${ORIGIN}/tl`);
  assert.equal(id.alternates['x-default'], `${ORIGIN}/`);
  assert.equal(id.ogLocale, 'id_ID');
  assert.ok(id.title.includes('LayarDrama'));
});

test('buildDramaMetaTags: /th/ detail keeps /th/ canonical', () => {
  const drama = {
    title: 'Manusia Serigala Terkuat Pengawal Direktur',
    slug: 'manusia-serigala-terkuat-pengawal-direktur',
    provider: 'NetShort',
    providerSlug: 'netshort',
    description: 'Selena, pewaris klan serigala, merekrut pengawal.',
    cover: 'https://example.com/poster.jpg',
  };
  const th = buildDramaMetaTags(
    drama,
    `${ORIGIN}/th/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );
  assert.equal(
    th.canonicalUrl,
    `${ORIGIN}/th/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );

  const id = buildDramaMetaTags(
    drama,
    `${ORIGIN}/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );
  assert.equal(
    id.canonicalUrl,
    `${ORIGIN}/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );
  assert.notEqual(th.canonicalUrl, id.canonicalUrl);
});

test('Thai sitemap entries: first 10 details, /th/ locs only', () => {
  const details = Array.from({ length: 12 }, (_, i) => ({
    loc: `${ORIGIN}/netshort/detail/drama-${i + 1}`,
    changefreq: 'weekly',
    priority: '0.8',
    lastmod: '2026-12-09',
  }));
  const th = buildThaiSitemapEntries(details, ORIGIN);
  assert.equal(th.length, 10);
  assert.ok(th.every((e) => e.loc.startsWith(`${ORIGIN}/th/`)));
  assert.equal(th[0].loc, `${ORIGIN}/netshort/detail/drama-1`.replace('/netshort', '/th/netshort'));
  assert.ok(!th.some((e) => e.loc.includes('/drama-11') || e.loc.includes('/drama-12')));
});

test('sitemap snapshot exposes thLocs for TH static pages + top details', () => {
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
  // Thai variants exist for the same dramas.
  assert.ok(
    snapshot.thLocs.includes(
      `${ORIGIN}/th/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
    )
  );
  assert.ok(snapshot.thLocs.includes(`${ORIGIN}/th`));
  assert.ok(snapshot.thLocs.includes(`${ORIGIN}/th/trending`));
  assert.ok(snapshot.thLocs.every((loc) => loc === `${ORIGIN}/th` || loc.includes('/th/')));
  // Tagalog variants exist too.
  assert.ok(
    snapshot.tlLocs.includes(
      `${ORIGIN}/tl/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
    )
  );
  assert.ok(snapshot.tlLocs.includes(`${ORIGIN}/tl`));
  // Static sitemap entries also carry the TH pages (flows into static.xml).
  // English, Spanish and Portuguese variants still exist too.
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
  // Static sitemap entries also carry the TH pages (flows into static.xml).
  assert.ok(snapshot.staticLocs.includes(`${ORIGIN}/th`));
  assert.ok(snapshot.staticLocs.includes(`${ORIGIN}/th/trending`));
});
