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
  buildPortugueseSitemapEntries,
  buildPortugueseSitemapUrlEntries,
  buildSitemapSnapshotFromCatalog,
} from '../server/sitemapService';

const ORIGIN = 'https://layar-drama.xyz';

test('language URL prefix helpers round-trip (pt)', () => {
  assert.equal(withLanguageUrlPrefix('/', 'pt'), '/pt');
  assert.equal(withLanguageUrlPrefix('/trending', 'pt'), '/pt/trending');
  assert.equal(
    withLanguageUrlPrefix('/netshort/detail/manusia-serigala', 'pt'),
    '/pt/netshort/detail/manusia-serigala'
  );
  assert.equal(withLanguageUrlPrefix('/en/trending', 'id'), '/trending');
  assert.equal(withLanguageUrlPrefix('/en', 'id'), '/');
  assert.equal(withLanguageUrlPrefix('/trending', 'id'), '/trending');
  assert.equal(withLanguageUrlPrefix('/en/trending?x=1', 'id'), '/trending?x=1');

  assert.deepEqual(stripLanguageUrlPrefix('/pt/trending'), {
    lang: 'pt',
    path: '/trending',
  });
  assert.deepEqual(stripLanguageUrlPrefix('/trending'), {
    lang: null,
    path: '/trending',
  });
  assert.deepEqual(stripLanguageUrlPrefix('/pt'), { lang: 'pt', path: '/' });
  assert.deepEqual(stripLanguageUrlPrefix('/'), { lang: null, path: '/' });
});

test('hreflang alternates point id, en, es and pt at each other', () => {
  const fromId = buildLanguageAlternateUrls(`${ORIGIN}/trending`);
  assert.equal(fromId.id, `${ORIGIN}/trending`);
  assert.equal(fromId.en, `${ORIGIN}/en/trending`);
  assert.equal(fromId.es, `${ORIGIN}/es/trending`);
  assert.equal(fromId.pt, `${ORIGIN}/pt/trending`);
  assert.equal(fromId['x-default'], `${ORIGIN}/trending`);

  const fromPt = buildLanguageAlternateUrls(`${ORIGIN}/pt/trending`);
  assert.equal(fromPt.id, `${ORIGIN}/trending`);
  assert.equal(fromPt.en, `${ORIGIN}/en/trending`);
  assert.equal(fromPt.es, `${ORIGIN}/es/trending`);
  assert.equal(fromPt.pt, `${ORIGIN}/pt/trending`);
  assert.equal(fromPt['x-default'], `${ORIGIN}/trending`);

  assert.deepEqual(Object.keys(fromId).sort(), ['ar', 'en', 'es', 'id', 'pt', 'th', 'tl', 'x-default']);
});

test('generateMetadata: /pt/ is Portuguese with its own canonical and alternates', () => {
  const pt = generateMetadata({ lang: 'pt', pathname: '/pt/' });
  // canonical normalizes the trailing slash away, like the live redirect does
  assert.equal(pt.canonicalUrl, `${ORIGIN}/pt`);
  assert.equal(pt.alternates.id, `${ORIGIN}/`);
  assert.equal(pt.alternates.en, `${ORIGIN}/en`);
  assert.equal(pt.alternates.es, `${ORIGIN}/es`);
  assert.equal(pt.alternates.pt, `${ORIGIN}/pt`);
  assert.equal(pt.alternates['x-default'], `${ORIGIN}/`);
  assert.equal(pt.ogLocale, 'pt_BR');
  assert.ok(!/Nonton Drama Pendek Sub Indo/.test(pt.title), 'PT title must not be the ID title');
  assert.ok(!/Watch Short Dramas/.test(pt.title), 'PT title must not be the EN title');
  assert.ok(!/Ver Dramas Cortos/.test(pt.title), 'PT title must not be the ES title');
  assert.ok(pt.title.length > 0);
  assert.ok(pt.description.length > 0);

  const ptTrending = generateMetadata({ lang: 'pt', pathname: '/pt/trending' });
  assert.equal(ptTrending.canonicalUrl, `${ORIGIN}/pt/trending`);
  assert.equal(ptTrending.alternates.id, `${ORIGIN}/trending`);
  assert.equal(ptTrending.alternates.en, `${ORIGIN}/en/trending`);
  assert.equal(ptTrending.alternates.es, `${ORIGIN}/es/trending`);
  assert.equal(ptTrending.alternates.pt, `${ORIGIN}/pt/trending`);
});

test('generateMetadata: Indonesian homepage is unchanged (PT added)', () => {
  const id = generateMetadata({ lang: 'id', pathname: '/' });
  assert.equal(id.canonicalUrl, `${ORIGIN}/`);
  assert.equal(id.alternates.id, `${ORIGIN}/`);
  assert.equal(id.alternates.en, `${ORIGIN}/en`);
  assert.equal(id.alternates.es, `${ORIGIN}/es`);
  assert.equal(id.alternates.pt, `${ORIGIN}/pt`);
  assert.equal(id.alternates['x-default'], `${ORIGIN}/`);
  assert.equal(id.ogLocale, 'id_ID');
  assert.ok(id.title.includes('LayarDrama'));
});

test('buildDramaMetaTags: /pt/ detail keeps /pt/ canonical', () => {
  const drama = {
    title: 'Manusia Serigala Terkuat Pengawal Direktur',
    slug: 'manusia-serigala-terkuat-pengawal-direktur',
    provider: 'NetShort',
    providerSlug: 'netshort',
    description: 'Selena, pewaris klan serigala, merekrut pengawal.',
    cover: 'https://example.com/poster.jpg',
  };
  const pt = buildDramaMetaTags(
    drama,
    `${ORIGIN}/pt/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );
  assert.equal(
    pt.canonicalUrl,
    `${ORIGIN}/pt/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );

  const id = buildDramaMetaTags(
    drama,
    `${ORIGIN}/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );
  assert.equal(
    id.canonicalUrl,
    `${ORIGIN}/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );
  assert.notEqual(pt.canonicalUrl, id.canonicalUrl);
});

test('Portuguese sitemap entries: first 10 details, /pt/ locs only', () => {
  const details = Array.from({ length: 12 }, (_, i) => ({
    loc: `${ORIGIN}/netshort/detail/drama-${i + 1}`,
    changefreq: 'weekly',
    priority: '0.8',
    lastmod: '2026-12-09',
  }));
  const pt = buildPortugueseSitemapEntries(details, ORIGIN);
  assert.equal(pt.length, 10);
  assert.ok(pt.every((e) => e.loc.startsWith(`${ORIGIN}/pt/`)));
  assert.equal(pt[0].loc, `${ORIGIN}/netshort/detail/drama-1`.replace('/netshort', '/pt/netshort'));
  assert.ok(!pt.some((e) => e.loc.includes('/drama-11') || e.loc.includes('/drama-12')));
});

test('sitemap snapshot exposes ptLocs for PT static pages + top details', () => {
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
  // Portuguese variants exist for the same dramas.
  assert.ok(
    snapshot.ptLocs.includes(
      `${ORIGIN}/pt/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
    )
  );
  assert.ok(snapshot.ptLocs.includes(`${ORIGIN}/pt`));
  assert.ok(snapshot.ptLocs.includes(`${ORIGIN}/pt/trending`));
  assert.ok(snapshot.ptLocs.every((loc) => loc === `${ORIGIN}/pt` || loc.includes('/pt/')));
  // English and Spanish variants still exist too.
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
  // Static sitemap entries also carry the PT pages (flows into static.xml).
  assert.ok(snapshot.staticLocs.includes(`${ORIGIN}/pt`));
  assert.ok(snapshot.staticLocs.includes(`${ORIGIN}/pt/trending`));
});
