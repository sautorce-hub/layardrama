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
  buildEnglishSitemapEntries,
  buildEnglishSitemapUrlEntries,
  buildSitemapSnapshotFromCatalog,
} from '../server/sitemapService';

const ORIGIN = 'https://layar-drama.xyz';

test('language URL prefix helpers round-trip', () => {
  assert.equal(withLanguageUrlPrefix('/', 'en'), '/en');
  assert.equal(withLanguageUrlPrefix('/trending', 'en'), '/en/trending');
  assert.equal(
    withLanguageUrlPrefix('/netshort/detail/manusia-serigala', 'en'),
    '/en/netshort/detail/manusia-serigala'
  );
  assert.equal(withLanguageUrlPrefix('/en/trending', 'id'), '/trending');
  assert.equal(withLanguageUrlPrefix('/en', 'id'), '/');
  assert.equal(withLanguageUrlPrefix('/trending', 'id'), '/trending');
  assert.equal(withLanguageUrlPrefix('/en/trending?x=1', 'id'), '/trending?x=1');

  assert.deepEqual(stripLanguageUrlPrefix('/en/trending'), {
    lang: 'en',
    path: '/trending',
  });
  assert.deepEqual(stripLanguageUrlPrefix('/trending'), {
    lang: null,
    path: '/trending',
  });
  assert.deepEqual(stripLanguageUrlPrefix('/en'), { lang: 'en', path: '/' });
  assert.deepEqual(stripLanguageUrlPrefix('/'), { lang: null, path: '/' });
});

test('hreflang alternates point id and en at each other', () => {
  const fromId = buildLanguageAlternateUrls(`${ORIGIN}/trending`);
  assert.equal(fromId.id, `${ORIGIN}/trending`);
  assert.equal(fromId.en, `${ORIGIN}/en/trending`);
  assert.equal(fromId['x-default'], `${ORIGIN}/trending`);

  const fromEn = buildLanguageAlternateUrls(`${ORIGIN}/en/trending`);
  assert.equal(fromEn.id, `${ORIGIN}/trending`);
  assert.equal(fromEn.en, `${ORIGIN}/en/trending`);
  assert.equal(fromEn['x-default'], `${ORIGIN}/trending`);

  assert.deepEqual(Object.keys(fromId).sort(), ['ar', 'en', 'es', 'id', 'pt', 'th', 'tl', 'x-default']);
  assert.equal(fromId.es, `${ORIGIN}/es/trending`);
  assert.equal(fromEn.es, `${ORIGIN}/es/trending`);
});

test('generateMetadata: /en/ is English with its own canonical and alternates', () => {
  const en = generateMetadata({ lang: 'en', pathname: '/en/' });
  // canonical normalizes the trailing slash away, like the live redirect does
  assert.equal(en.canonicalUrl, `${ORIGIN}/en`);
  assert.equal(en.alternates.id, `${ORIGIN}/`);
  assert.equal(en.alternates.en, `${ORIGIN}/en`);
  assert.equal(en.alternates['x-default'], `${ORIGIN}/`);
  assert.equal(en.ogLocale, 'en_US');
  assert.ok(!/Nonton Drama Pendek Sub Indo/.test(en.title), 'EN title must not be the ID title');
  assert.ok(en.title.length > 0);
  assert.ok(en.description.length > 0);

  const enTrending = generateMetadata({ lang: 'en', pathname: '/en/trending' });
  assert.equal(enTrending.canonicalUrl, `${ORIGIN}/en/trending`);
  assert.equal(enTrending.alternates.id, `${ORIGIN}/trending`);
  assert.equal(enTrending.alternates.en, `${ORIGIN}/en/trending`);
});

test('generateMetadata: Indonesian homepage is unchanged', () => {
  const id = generateMetadata({ lang: 'id', pathname: '/' });
  assert.equal(id.canonicalUrl, `${ORIGIN}/`);
  assert.equal(id.alternates.id, `${ORIGIN}/`);
  assert.equal(id.alternates.en, `${ORIGIN}/en`);
  assert.equal(id.alternates['x-default'], `${ORIGIN}/`);
  assert.equal(id.ogLocale, 'id_ID');
  assert.ok(id.title.includes('LayarDrama'));
});

test('buildDramaMetaTags: /en/ detail keeps /en/ canonical', () => {
  const drama = {
    title: 'Manusia Serigala Terkuat Pengawal Direktur',
    slug: 'manusia-serigala-terkuat-pengawal-direktur',
    provider: 'NetShort',
    providerSlug: 'netshort',
    description: 'Selena, pewaris klan serigala, merekrut pengawal.',
    cover: 'https://example.com/poster.jpg',
  };
  const en = buildDramaMetaTags(
    drama,
    `${ORIGIN}/en/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );
  assert.equal(
    en.canonicalUrl,
    `${ORIGIN}/en/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );

  const id = buildDramaMetaTags(
    drama,
    `${ORIGIN}/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );
  assert.equal(
    id.canonicalUrl,
    `${ORIGIN}/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
  );
  assert.notEqual(en.canonicalUrl, id.canonicalUrl);
});

test('English sitemap entries: first 10 details, /en/ locs only', () => {
  const details = Array.from({ length: 12 }, (_, i) => ({
    loc: `${ORIGIN}/netshort/detail/drama-${i + 1}`,
    changefreq: 'weekly',
    priority: '0.8',
    lastmod: '2026-12-09',
  }));
  const en = buildEnglishSitemapEntries(details, ORIGIN);
  assert.equal(en.length, 10);
  assert.ok(en.every((e) => e.loc.startsWith(`${ORIGIN}/en/`)));
  assert.equal(en[0].loc, `${ORIGIN}/netshort/detail/drama-1`.replace('/netshort', '/en/netshort'));
  assert.ok(!en.some((e) => e.loc.includes('/drama-11') || e.loc.includes('/drama-12')));
});

test('sitemap snapshot exposes enLocs for EN static pages + top details', () => {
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
  // English variants exist for the same dramas.
  assert.ok(
    snapshot.enLocs.includes(
      `${ORIGIN}/en/netshort/detail/manusia-serigala-terkuat-pengawal-direktur`
    )
  );
  assert.ok(snapshot.enLocs.includes(`${ORIGIN}/en`));
  assert.ok(snapshot.enLocs.includes(`${ORIGIN}/en/trending`));
  assert.ok(snapshot.enLocs.every((loc) => loc === `${ORIGIN}/en` || loc.includes('/en/')));
  // Static sitemap entries also carry the EN pages (flows into static.xml).
  assert.ok(snapshot.staticLocs.includes(`${ORIGIN}/en`));
  assert.ok(snapshot.staticLocs.includes(`${ORIGIN}/en/trending`));
});
