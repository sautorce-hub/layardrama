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
  buildSpanishSitemapEntries,
  buildSpanishSitemapUrlEntries,
  buildSitemapSnapshotFromCatalog,
} from '../server/sitemapService';

const ORIGIN = 'https://layar-drama.xyz';

test('language URL prefix helpers round-trip (es)', () => {
  assert.equal(withLanguageUrlPrefix('/', 'es'), '/es');
  assert.equal(withLanguageUrlPrefix('/trending', 'es'), '/es/trending');
  assert.equal(
    withLanguageUrlPrefix('/netshort/detail/manusia-serigala', 'es'),
    '/es/netshort/detail/manusia-serigala'
  );
  assert.equal(withLanguageUrlPrefix('/en/trending', 'id'), '/trending');
  assert.equal(withLanguageUrlPrefix('/en', 'id'), '/');
  assert.equal(withLanguageUrlPrefix('/trending', 'id'), '/trending');
  assert.equal(withLanguageUrlPrefix('/en/trending?x=1', 'id'), '/trending?x=1');

  assert.deepEqual(stripLanguageUrlPrefix('/es/trending'), {
    lang: 'es',
    path: '/trending',
  });
  assert.deepEqual(stripLanguageUrlPrefix('/trending'), {
    lang: null,
    path: '/trending',
  });
  assert.deepEqual(stripLanguageUrlPrefix('/es'), { lang: 'es', path: '/' });
  assert.deepEqual(stripLanguageUrlPrefix('/'), { lang: null, path: '/' });
});

test('hreflang alternates point id, en and es at each other', () => {
  const fromId = buildLanguageAlternateUrls(`${ORIGIN}/trending`);
  assert.equal(fromId.id, `${ORIGIN}/trending`);
  assert.equal(fromId.en, `${ORIGIN}/en/trending`);
  assert.equal(fromId.es, `${ORIGIN}/es/trending`);
  assert.equal(fromId['x-default'], `${ORIGIN}/trending`);

  const fromEs = buildLanguageAlternateUrls(`${ORIGIN}/es/trending`);
  assert.equal(fromEs.id, `${ORIGIN}/trending`);
  assert.equal(fromEs.en, `${ORIGIN}/en/trending`);
  assert.equal(fromEs.es, `${ORIGIN}/es/trending`);
  assert.equal(fromEs['x-default'], `${ORIGIN}/trending`);

  assert.deepEqual(Object.keys(fromId).sort(), ['ar', 'en', 'es', 'id', 'pt', 'th', 'tl', 'x-default']);
});

test('generateMetadata: /es/ is Spanish with its own canonical and alternates', () => {
  const es = generateMetadata({ lang: 'es', pathname: '/es/' });
  // canonical normalizes the trailing slash away, like the live redirect does
  assert.equal(es.canonicalUrl, `${ORIGIN}/es`);
  assert.equal(es.alternates.id, `${ORIGIN}/`);
  assert.equal(es.alternates.en, `${ORIGIN}/en`);
  assert.equal(es.alternates.es, `${ORIGIN}/es`);
  assert.equal(es.alternates['x-default'], `${ORIGIN}/`);
  assert.equal(es.ogLocale, 'es_ES');
  assert.ok(!/Nonton Drama Pendek Sub Indo/.test(es.title), 'ES title must not be the ID title');
  assert.ok(!/Watch Short Dramas/.test(es.title), 'ES title must not be the EN title');
  assert.ok(es.title.length > 0);
  assert.ok(es.description.length > 0);

  const esTrending = generateMetadata({ lang: 'es', pathname: '/es/trending' });
  assert.equal(esTrending.canonicalUrl, `${ORIGIN}/es/trending`);
  assert.equal(esTrending.alternates.id, `${ORIGIN}/trending`);
  assert.equal(esTrending.alternates.en, `${ORIGIN}/en/trending`);
  assert.equal(esTrending.alternates.es, `${ORIGIN}/es/trending`);
});

test('generateMetadata: Indonesian homepage is unchanged (ES added)', () => {
  const id = generateMetadata({ lang: 'id', pathname: '/' });
  assert.equal(id.canonicalUrl, `${ORIGIN}/`);
  assert.equal(id.alternates.id, `${ORIGIN}/`);
  assert.equal(id.alternates.en, `${ORIGIN}/en`);
  assert.equal(id.alternates.es, `${ORIGIN}/es`);
  assert.equal(id.alternates['x-default'], `${ORIGIN}/`);
  assert.equal(id.ogLocale, 'id_ID');
  assert.ok(id.title.includes('LayarDrama'));
});

test('buildDramaMetaTags: /es/ detail keeps /es/ canonical', () => {
  const drama = {
    title: 'Manusia Serigala Terkuat Pengawal Direktur',
    slug: 'manusia-serigala-terkuat-pengawal-direktur',
    provider: 'NetShort',
    providerSlug: 'netshort',
    description: 'Selena, pewaris klan serigala, merekrut pengawal.',
    cover: 'https://example.com/poster.jpg',
  };
  const es = buildDramaMetaTags(
    drama,
    `${ORIGIN}/es/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );
  assert.equal(
    es.canonicalUrl,
    `${ORIGIN}/es/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );

  const id = buildDramaMetaTags(
    drama,
    `${ORIGIN}/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );
  assert.equal(
    id.canonicalUrl,
    `${ORIGIN}/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );
  assert.notEqual(es.canonicalUrl, id.canonicalUrl);
});

test('Spanish sitemap entries: first 10 details, /es/ locs only', () => {
  const details = Array.from({ length: 12 }, (_, i) => ({
    loc: `${ORIGIN}/netshort/detail/drama-${i + 1}`,
    changefreq: 'weekly',
    priority: '0.8',
    lastmod: '2026-12-09',
  }));
  const es = buildSpanishSitemapEntries(details, ORIGIN);
  assert.equal(es.length, 10);
  assert.ok(es.every((e) => e.loc.startsWith(`${ORIGIN}/es/`)));
  assert.equal(es[0].loc, `${ORIGIN}/netshort/detail/drama-1`.replace('/netshort', '/es/netshort'));
  assert.ok(!es.some((e) => e.loc.includes('/drama-11') || e.loc.includes('/drama-12')));
});

test('sitemap snapshot exposes esLocs for ES static pages + top details', () => {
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
  // Spanish variants exist for the same dramas.
  assert.ok(
    snapshot.esLocs.includes(
      `${ORIGIN}/es/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
    )
  );
  assert.ok(snapshot.esLocs.includes(`${ORIGIN}/es`));
  assert.ok(snapshot.esLocs.includes(`${ORIGIN}/es/trending`));
  assert.ok(snapshot.esLocs.every((loc) => loc === `${ORIGIN}/es` || loc.includes('/es/')));
  // English variants still exist too.
  assert.ok(
    snapshot.enLocs.includes(
      `${ORIGIN}/en/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
    )
  );
  assert.ok(snapshot.enLocs.includes(`${ORIGIN}/en`));
  // Static sitemap entries also carry the ES pages (flows into static.xml).
  assert.ok(snapshot.staticLocs.includes(`${ORIGIN}/es`));
  assert.ok(snapshot.staticLocs.includes(`${ORIGIN}/es/trending`));
});
