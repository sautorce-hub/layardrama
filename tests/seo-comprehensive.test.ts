import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.SITE_URL = 'https://layar-drama.xyz';
delete process.env.DATABASE_URL;

import {
  cleanImageCaption,
  cleanSynopsis,
  classifyDuplicateTitles,
  classifyPosterUrl,
  classifySynopsis,
  detectContactInstruction,
  detectDirtyText,
  detectDuplicateOrWeakMetadata,
  detectExplicitIrrelevantText,
  detectExternalPromotion,
  detectLegacyBrand,
  detectTechnicalWrapperText,
  generateSeoSummaryId,
  generateUniqueMetaDescription,
  generateUniqueTitle,
  buildDescriptivePosterAlt,
  resolveCanonicalDramaSlug,
  resolveFactualSynopsisFallback,
  truncateSynopsisAtSentenceBoundary,
} from '../src/utils/seo.ts';
import { generateMetadata } from '../src/i18n/helpers.ts';
import {
  STATIC_BASELINE_WIB_ISO,
  SITEMAP_DRAMAS_MAX_URLS_PER_FILE,
  resolveGooglebotImageLoc,
  buildSitemapSnapshotFromCatalog,
} from '../server/sitemapService.ts';
import {
  isEligibleGoogleIndexingUrl,
  normalizeCanonicalIndexingUrl,
  notifyGoogleIndexingUrls,
} from '../server/googleIndexing.ts';
import {
  _setDbPoolForTest,
  filterCatalogFromDb,
  markDramaAvailability,
  resolveDramaBySlugFromDb,
  upsertDramaCatalogBatchInDb,
} from '../server/db.ts';
import { runCatalogSeoAudit } from '../server/seoAudit.ts';
import {
  applySlugPlan,
  buildBaseSlug,
  buildDisambiguatedSlug,
  buildSlugRedirectMap,
  planCatalogSeoCleanup,
  planUniqueSlugs,
  runCatalogSeoCleanup,
  validateSlugPlan,
} from '../scripts/seo-cleanup-catalog.ts';

test('C1. Unified 6 dirty-text detectors and sanitization clean real junk while preserving Indonesian "api"', () => {
  assert.equal(detectExternalPromotion('Join Telegram https://t.me/dracin_free sekarang'), true);
  assert.equal(detectTechnicalWrapperText('Wrapper note: synced from api.molatv.id response code 200'), true);
  assert.equal(detectExplicitIrrelevantText('Koleksi bokepindo xxx nsfw gratis'), true);
  assert.equal(detectLegacyBrand('Streaming hanya di MolaTV molatv.id'), true);
  assert.equal(detectContactInstruction('Hubungi WhatsApp wa.me/628123456789 @admin_drama klik link'), true);

  // Indonesian word "api" (fire) must NOT trigger technical_wrapper false positive
  const cleanIndonesianPlot =
    'Di tengah kobaran api gudang tua, Raka berjuang menyelamatkan adiknya dari jebakan pewaris perusahaan.';
  assert.equal(detectDirtyText(cleanIndonesianPlot).dirty, false);
  assert.equal(cleanSynopsis(cleanIndonesianPlot), cleanIndonesianPlot);

  // Dirty compound descriptions must become spotless after cleanSynopsis()
  const samples = [
    'Seorang pengacara miskin bangkit melawan pengkhianatan keluarga elit. | Join Telegram https://t.me/dramafree @admin_dramabox — Wrapper note: synced from api.molatv.id',
    'Di tengah badai salju, Putri Lin menyembuhkan sang jenderal. Rating: 4.9/5 ★ [Auto-translated] MolaTV molatv.id',
    'Kisah pewaris kopi malam yang menyembunyikan identitasnya. Klik link bio WA wa.me/628111222333 molatv.id',
  ];
  for (const raw of samples) {
    assert.equal(detectDirtyText(raw).dirty, true, `Expected raw dirty detection for: ${raw}`);
    const cleaned = cleanSynopsis(raw);
    assert.ok(cleaned.length > 25, `Expected plot sentence preserved for: ${raw}`);
    assert.equal(
      detectDirtyText(cleaned).dirty,
      false,
      `Expected clean output after sanitize for "${raw}", got "${cleaned}"`
    );
  }
});

test('C2. 5-class synopsis classification, factual fallback without fabrication, and 120-200 word seoSummaryId', () => {
  assert.equal(
    classifySynopsis('Pengusaha muda menyelamatkan toko roti keluarganya dari akuisisi licik pesaing lama.').category,
    'validSynopsis'
  );
  assert.equal(classifySynopsis('Kisah cinta rahasia pewaris muda.').category, 'shortSynopsis');
  assert.equal(classifySynopsis('').category, 'emptySynopsis');
  assert.equal(classifySynopsis('TBA').category, 'emptySynopsis');
  assert.equal(
    classifySynopsis('Join Telegram https://t.me/spam @bot Wrapper note: synced from molatv').category,
    'dirtySynopsis'
  );
  assert.equal(
    classifySynopsis('Watch free Secret Boss in vertical HD theater mode on LayarDrama.').category,
    'unusableSynopsis'
  );

  // Factual fallback only uses real metadata and sets needsManualReview when metadata is sparse
  const richFallback = resolveFactualSynopsisFallback({
    title: 'Pewaris Gudang Kopi',
    rawDescription: '',
    providerName: 'DramaBoxV2',
    tags: ['Romance', 'CEO'],
    episodeCount: 64,
    year: '2026',
    lang: 'id',
  });
  assert.equal(richFallback.needsManualReview, false);
  assert.match(richFallback.synopsis, /Pewaris Gudang Kopi/);
  assert.match(richFallback.synopsis, /64 episode/);
  assert.doesNotMatch(richFallback.synopsis, /★|4\.\d\/5|sub\s*indo/i);

  const sparseFallback = resolveFactualSynopsisFallback({
    title: 'Judul Misterius',
    rawDescription: '',
    lang: 'id',
  });
  assert.equal(sparseFallback.needsManualReview, true);

  // Test all 4 deterministic template variants for seoSummaryId word counts (120..200)
  for (let i = 0; i < 16; i++) {
    const summary = generateSeoSummaryId({
      title: `Secret Heir Contract Variant ${i}`,
      slug: `secret-heir-contract-variant-${i}`,
      providerName: i % 2 === 0 ? 'DramaBoxV2' : 'MeloLoV2',
      description: 'An undercover billionaire barista protects her family cafe from a hostile takeover.',
      genres: ['Romance', 'CEO', 'Revenge'],
      episodeCount: 55 + i,
      status: i % 2 === 0 ? 'Completed' : 'Ongoing',
      area: 'China',
      year: '2026',
    });
    const summaryText = summary.paragraphs.join(' ');
    const wc = summaryText.split(/\s+/).filter(Boolean).length;
    assert.ok(wc >= 120 && wc <= 200, `Variant ${i} word count ${wc} outside 120-200`);
    assert.doesNotMatch(summaryText, /wajib ditonton.*sub indo pasti|rating 4\.\d/i);
  }
});

test('C3. 6-class duplicate title classification and canonical slug collision widening 2..999', () => {
  const records = [
    { dramaId: '1', provider: 'DramaBoxV2', title: 'Secret Boss Vow', slug: 'secret-boss-vow', chapterCount: 70, description: 'Long detailed plot about an undercover CEO saving a family bakery in Jakarta.', cover: 'https://cdn.layar-drama.xyz/1.jpg', popularityScore: 900 },
    { dramaId: '1', provider: 'DramaBoxV2', title: 'Secret Boss Vow', slug: 'secret-boss-vow', chapterCount: 70, description: 'Short dup.', cover: '', popularityScore: 100 },
    { dramaId: '2', provider: 'NetShort', title: 'Hidden Bride', slug: 'hidden-bride', chapterCount: 60, description: 'Full romantic contract drama between two rival fashion heirs in modern Taipei.', cover: 'https://cdn.layar-drama.xyz/2.jpg', popularityScore: 800 },
    { dramaId: '3', provider: 'ReelShortV2', title: 'Hidden Bride', slug: 'hidden-bride', chapterCount: 60, description: 'Full romantic contract drama between two rival fashion heirs in modern Taipei.', cover: 'https://cdn.layar-drama.xyz/3.jpg', popularityScore: 500 },
    { dramaId: '4', provider: 'DramaBoxV2', title: 'Winter Pact', slug: 'winter-pact', chapterCount: 50, description: 'Winter Pact follows an architect rebuilding a coastal town after betrayal.', cover: 'https://cdn.layar-drama.xyz/4.jpg', popularityScore: 600 },
    { dramaId: '5', provider: 'DramaBoxV2', title: 'Winter Pact', slug: 'winter-pact-2', chapterCount: 50, description: 'Winter Pact follows an architect rebuilding a coastal town after betrayal.', cover: 'https://cdn.layar-drama.xyz/5.jpg', popularityScore: 200 },
    { dramaId: '6', provider: 'MeloLoV2', title: 'Golden Cup', slug: 'golden-cup', chapterCount: 40, description: 'A barista wins the national roasting championship.', cover: 'https://cdn.layar-drama.xyz/6.jpg', popularityScore: 400 },
    { dramaId: '7', provider: 'MeloLoV2', title: 'Golden Cup', slug: 'golden-cup-2', chapterCount: 82, description: 'A martial arts orphan discovers an ancient relic inside a bronze cup.', cover: 'https://cdn.layar-drama.xyz/7.jpg', popularityScore: 300 },
    { dramaId: '8', provider: 'DramaBoxV2', title: 'Midnight Promise (Sub Indo)', slug: 'midnight-promise-sub-indo', chapterCount: 45, description: 'Midnight Promise version.', cover: 'https://cdn.layar-drama.xyz/8.jpg' },
    { dramaId: '9', provider: 'DramaBoxV2', title: 'Midnight Promise', slug: 'midnight-promise', chapterCount: 45, description: 'Midnight Promise original.', cover: 'https://cdn.layar-drama.xyz/9.jpg' },
    { dramaId: '10', provider: 'NetShort', title: 'Empress of the Northern Jade Palace', slug: 'empress-northern-jade-palace', chapterCount: 65, description: 'Historical drama.', cover: 'https://cdn.layar-drama.xyz/10.jpg' },
    { dramaId: '11', provider: 'NetShort', title: 'Empress of Northern Jade Palace Returns', slug: 'empress-northern-jade-palace-returns', chapterCount: 66, description: 'Similar title historical drama.', cover: 'https://cdn.layar-drama.xyz/11.jpg' },
  ];

  const report = classifyDuplicateTitles(records, 'https://layar-drama.xyz');
  assert.ok(report.totalGroups >= 6);
  assert.ok(report.byCategory.identical_duplicate >= 1);
  assert.ok(report.byCategory.same_drama_diff_provider >= 1);
  assert.ok(report.byCategory.same_drama_diff_slug >= 1);
  assert.ok(report.byCategory.distinct_same_title >= 1);
  assert.ok(report.byCategory.title_variant >= 1);
  assert.ok(report.byCategory.similar_title >= 1);
  for (const grp of report.groups) {
    assert.ok(grp.duplicateGroupId.startsWith('dup-grp-'));
    assert.ok(grp.keptUrl.startsWith('https://layar-drama.xyz/'));
    assert.equal(grp.selectionReason, 'highest_metadata_poster_episode_popularity_score');
  }

  // Collision suffix range supports -2 through -999 without hashing
  assert.equal(
    resolveCanonicalDramaSlug({
      title: 'Midnight Vow',
      slug: 'midnight-vow-145',
      bookId: 'b145',
      provider: 'DramaBoxV2',
    }),
    'midnight-vow-145'
  );
  assert.equal(
    resolveCanonicalDramaSlug({
      title: 'Midnight Vow',
      slug: 'midnight-vow-999',
      bookId: 'b999',
      provider: 'DramaBoxV2',
    }),
    'midnight-vow-999'
  );
});

test('C4. All 10 poster URL categories, sitemap omission, clean captions, and disambiguated metadata', () => {
  const nowSec = 1796350000;
  assert.equal(classifyPosterUrl('https://cdn.public-drama.live/posters/a.jpg', { nowEpochSec: nowSec }), 'valid');
  assert.equal(classifyPosterUrl('', { nowEpochSec: nowSec }), 'missing');
  assert.equal(classifyPosterUrl('/og-image.jpg', { nowEpochSec: nowSec }), 'missing');
  assert.equal(classifyPosterUrl('not a valid url :::', { nowEpochSec: nowSec }), 'malformed');
  assert.equal(classifyPosterUrl('https://cdn.example.com/a.jpg?token=abc', { nowEpochSec: nowSec }), 'tokenized');
  assert.equal(classifyPosterUrl('/api/proxy?url=https%3A%2F%2Fcdn.example.com%2Fa.jpg', { nowEpochSec: nowSec }), 'api_proxy');
  assert.equal(classifyPosterUrl('https://cdn.example.com/embed/poster', { nowEpochSec: nowSec }), 'embed');
  assert.equal(classifyPosterUrl('https://cdn.example.com/a.jpg?x-expires=1700000000', { nowEpochSec: nowSec }), 'expired');
  assert.equal(classifyPosterUrl('https://molatv.id/cover.jpg', { nowEpochSec: nowSec }), 'blocked');
  assert.equal(classifyPosterUrl('https://cdn.example.com/404.jpg', { nowEpochSec: nowSec }), 'inaccessible');
  assert.equal(classifyPosterUrl('https://cdn.example.com/shared.jpg', { duplicateCount: 3, nowEpochSec: nowSec }), 'duplicate_poster');

  // resolveGooglebotImageLoc unwraps clean proxy CDN URLs and rejects expired/tokenized/blocked
  assert.equal(
    resolveGooglebotImageLoc('/api/proxy?url=https%3A%2F%2Fcdn.public-drama.live%2Fp.jpg'),
    'https://cdn.public-drama.live/p.jpg'
  );
  assert.equal(resolveGooglebotImageLoc('https://cdn.example.com/p.jpg?x-expires=1600000000'), null);
  assert.equal(resolveGooglebotImageLoc('https://cdn.example.com/p.jpg?token=secret'), null);
  assert.equal(resolveGooglebotImageLoc('https://molatv.id/p.jpg'), null);

  // Caption & alt enrichment
  const altWithGenres = buildDescriptivePosterAlt('Kopi Malam', {
    providerName: 'DramaBoxV2',
    genres: ['Romance', 'CEO'],
  });
  assert.ok(altWithGenres.includes('Romance, CEO'));
  const capFallback = cleanImageCaption('', 'Kopi Malam', 'DramaBoxV2', false);
  assert.equal(capFallback, 'Poster drama pendek Kopi Malam (DramaBox V2) di LayarDrama');

  // Unique title/description disambiguators & weak metadata detector
  const t1 = generateUniqueTitle(
    { title: 'Secret Pact', provider: 'DramaBoxV2', chapterCount: 40 },
    'id'
  );
  const t2 = generateUniqueTitle(
    {
      title: 'Secret Pact',
      provider: 'DramaBoxV2',
      chapterCount: 40,
      disambiguator: 'Eps 40 • DramaBox V2 #2',
    },
    'id'
  );
  assert.notEqual(t1, t2);
  const d1 = generateUniqueMetaDescription(
    {
      title: 'Secret Pact',
      provider: 'DramaBoxV2',
      description: '',
      chapterCount: 40,
      disambiguator: 'DramaBox V2',
    },
    'id'
  );
  assert.ok(d1.includes('DramaBox V2'));
  const metaAudit = detectDuplicateOrWeakMetadata([
    { url: 'https://layar-drama.xyz/a', title: 'Short', description: 'Too short' },
    { url: 'https://layar-drama.xyz/b', title: 'Duplicate SEO Title Long Enough', description: 'Identical SEO description that is over fifty characters long.' },
    { url: 'https://layar-drama.xyz/c', title: 'Duplicate SEO Title Long Enough', description: 'Identical SEO description that is over fifty characters long.' },
  ]);
  assert.deepEqual(metaAudit.weakTitles, ['https://layar-drama.xyz/a']);
  assert.deepEqual(metaAudit.weakDescriptions, ['https://layar-drama.xyz/a']);
  assert.equal(metaAudit.duplicateTitles.length, 1);
  assert.equal(metaAudit.duplicateDescriptions.length, 1);
});

test('C5. Frontend components enforce explicit poster width/height & single Home <h1>', () => {
  const dramaCardSrc = fs.readFileSync(path.resolve('src/components/DramaCard.tsx'), 'utf8');
  const heroSrc = fs.readFileSync(path.resolve('src/components/HeroSpotlight.tsx'), 'utf8');
  const detailSrc = fs.readFileSync(path.resolve('src/components/DramaDetailPage.tsx'), 'utf8');

  assert.match(dramaCardSrc, /width=\{360\}/);
  assert.match(dramaCardSrc, /height=\{540\}/);
  assert.match(detailSrc, /width=\{360\}/);
  assert.match(detailSrc, /height=\{540\}/);
  assert.match(heroSrc, /width=\{360\}/);
  assert.match(heroSrc, /height=\{540\}/);
  assert.match(heroSrc, /idx === 0 \? \(/);
  assert.match(heroSrc, /<h1\b/);
  assert.match(heroSrc, /<h2\b/);
});

test('C6. Safe cleanup CLI (--dry-run vs --apply) fixes dirty descriptions, canonical duplicates, proxy covers, and improves mock DB SEO audit', async (t) => {
  const tableRows = [
    {
      drama_id: 'c101',
      provider: 'DramaBoxV2',
      slug: 'janji-kopi-malam',
      title: 'Janji Kopi Malam',
      description: 'Seorang barista berbakat berjuang menyelamatkan kedai kopinya dari pengambilalihan konglomerat. | Join Telegram https://t.me/spamchannel @promo_bot Wrapper note: synced from api.molatv.id',
      cover: '/api/proxy?url=https%3A%2F%2Fcdn.public-drama.live%2Fc101.jpg',
      chapter_count: 64,
      genres: ['Romance', 'CEO'],
      popularity_score: 500,
      drama_json: { bookId: 'c101', title: 'Janji Kopi Malam' },
      updated_at: new Date('2026-12-03T08:00:00Z'),
    },
    {
      drama_id: 'c102',
      provider: 'DramaBoxV2',
      slug: 'janji-kopi-malam',
      title: 'Janji Kopi Malam',
      description: 'TBA',
      cover: 'https://cdn.public-drama.live/c102.jpg',
      chapter_count: 42,
      genres: ['Drama'],
      popularity_score: 200,
      drama_json: { bookId: 'c102', title: 'Janji Kopi Malam' },
      updated_at: new Date('2026-12-03T07:00:00Z'),
    },
  ];

  let updateQueries = 0;
  let deleteQueries = 0;

  const mockPool = {
    query: async (sql: string, params: unknown[] = []) => {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      if (/^SELECT\s+1/i.test(normalized)) {
        return { rows: [{ ok: 1 }], rowCount: 1 };
      }
      if (/DELETE\s+FROM/i.test(normalized)) {
        deleteQueries += 1;
        return { rows: [], rowCount: 0 };
      }
      if (/UPDATE\s+drama_catalog/i.test(normalized)) {
        updateQueries += 1;
        const [dramaId, provider, nextSlug, nextDesc, nextCover, nextJsonStr] = params as [
          string,
          string,
          string,
          string | undefined,
          string | undefined,
          string | undefined,
        ];
        const row = tableRows.find((r) => r.drama_id === dramaId && r.provider === provider);
        if (row) {
          row.slug = nextSlug;
          if (typeof nextDesc === 'string') row.description = nextDesc;
          if (typeof nextCover === 'string') row.cover = nextCover;
          if (typeof nextJsonStr === 'string') row.drama_json = JSON.parse(nextJsonStr);
        }
        return { rows: [], rowCount: 1 };
      }
      if (normalized.includes('FROM drama_catalog')) {
        if (normalized.includes('LIMIT 0')) return { rows: [], rowCount: 0 };
        return { rows: tableRows.map((r) => ({ ...r })), rowCount: tableRows.length };
      }
      if (normalized.includes('FROM movies')) {
        if (normalized.includes('LIMIT 0')) return { rows: [], rowCount: 0 };
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  _setDbPoolForTest(mockPool as never);
  t.after(() => _setDbPoolForTest(null));

  // Before cleanup audit shows dirty + canonical duplicate + proxy poster
  const auditBefore = await runCatalogSeoAudit('https://layar-drama.xyz', {
    source: 'database',
    allowCacheFallback: false,
  });
  assert.equal(auditBefore.quality.rawDirtyDescriptionsDetected, 1);
  assert.equal(auditBefore.quality.duplicateCanonicalUrlCount, 1);
  assert.equal(auditBefore.posterClassification.api_proxy, 1);
  assert.ok(auditBefore.unresolvedIssues.length >= 2);
  assert.ok(auditBefore.priorityRecommendations.length >= 2);

  // 1. Default dry-run performs ZERO writes or deletions
  const dryRes = await runCatalogSeoCleanup({ apply: false });
  assert.equal(dryRes.mode, 'dry-run');
  assert.equal(dryRes.appliedUpdatesCount, 0);
  assert.equal(dryRes.deletionsPlanned, 0);
  assert.equal(updateQueries, 0);
  assert.equal(deleteQueries, 0);
  assert.equal(dryRes.metrics.after.duplicateCanonicalUrls, 0);
  assert.equal(dryRes.metrics.after.proxyCoversUnwrapped, 1);
  assert.equal(dryRes.metrics.after.slugsDisambiguated, 1);

  // 2. Explicit apply updates safely via parameterized UPDATEs (0 deletes)
  const applyRes = await runCatalogSeoCleanup({ apply: true });
  assert.equal(applyRes.mode, 'apply');
  assert.equal(applyRes.appliedUpdatesCount, 2);
  assert.ok(updateQueries >= 2);
  assert.equal(deleteQueries, 0);

  // Verify raw backup preserved and slug disambiguated deterministically without losing rows
  assert.equal(tableRows[0].cover, 'https://cdn.public-drama.live/c101.jpg');
  assert.ok(typeof (tableRows[0].drama_json as Record<string, unknown>).rawDescriptionBackup === 'string');
  assert.doesNotMatch(tableRows[0].description, /t\.me|molatv|Wrapper/i);
  assert.equal(tableRows[1].slug, 'janji-kopi-malam-dramaboxv2-c102');
  const sumText = String((tableRows[1].drama_json as Record<string, unknown>).seoSummaryId || '');
  const sumWords = sumText.split(/\s+/).filter(Boolean).length;
  assert.ok(sumWords >= 120 && sumWords <= 200, `Expected 120-200 words for seoSummaryId, got ${sumWords}`);

  // After cleanup audit confirms 0 dirty descriptions and 0 duplicate canonical URLs
  const auditAfter = await runCatalogSeoAudit('https://layar-drama.xyz', {
    source: 'database',
    allowCacheFallback: false,
  });
  assert.equal(auditAfter.quality.rawDirtyDescriptionsDetected, 0);
  assert.equal(auditAfter.quality.dirtyAfterSanitizeCount, 0);
  assert.equal(auditAfter.quality.duplicateCanonicalUrlCount, 0);
  assert.equal(auditAfter.posterClassification.valid, 2);
});

test('C7. Sitemap snapshot and audit CLI fail closed on missing DB without leaking secrets', () => {
  const snap = buildSitemapSnapshotFromCatalog({
    siteOrigin: 'https://layar-drama.xyz',
    dramas: [
      {
        dramaId: 's1',
        provider: 'DramaBoxV2',
        title: 'Clean Drama',
        slug: 'clean-drama',
        cover: 'https://cdn.public-drama.live/s1.jpg',
        description: 'A sincere drama story.',
        chapterCount: 20,
      },
      {
        dramaId: 's2',
        provider: 'DramaBoxV2',
        title: 'Expired Image Drama',
        slug: 'expired-image-drama',
        cover: 'https://cdn.example.com/s2.jpg?x-expires=1600000000',
        description: 'A sincere second drama story.',
        chapterCount: 20,
      },
    ],
    storeInCache: false,
  });
  assert.equal(snap.detailLocs.length, 2);
  assert.equal(snap.validation.invalidImagesOmitted, 1);
  assert.equal(snap.validation.valid, true);

  // CLI audit script fails cleanly with exit code 1 when DATABASE_URL is absent
  const cliAudit = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/seo-audit-report.ts'],
    {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: '' },
      encoding: 'utf8',
    }
  );
  assert.equal(cliAudit.status, 1);
  assert.doesNotMatch(`${cliAudit.stdout}\n${cliAudit.stderr}`, /postgresql:\/\/|postgres:\/\//i);
});

test('C8. Two-phase transactional slug cleanup handles swaps, cross-provider identical titles, excluded-row reservations, redirects, and idempotency', async (t) => {
  type MockRow = {
    drama_id: string;
    provider: string;
    slug: string;
    title: string;
    description: string;
    cover: string;
    chapter_count: number;
    genres: string[];
    popularity_score: number;
    drama_json: Record<string, unknown>;
    updated_at: Date;
  };

  let tableRows: MockRow[] = [
    // Excluded blank-title & LK21 rows holding slugs globally in drama_catalog_slug_key
    {
      drama_id: 'lk1',
      provider: 'LK21',
      slug: 'takdir-senja',
      title: 'Takdir Senja',
      description: 'Film aksi LK21.',
      cover: 'https://cdn.public-drama.live/lk1.jpg',
      chapter_count: 1,
      genres: ['Action'],
      popularity_score: 50,
      drama_json: { title: 'Takdir Senja' },
      updated_at: new Date('2026-12-03T01:00:00Z'),
    },
    {
      drama_id: 'blank1',
      provider: 'DramaBoxV2',
      slug: 'misteri-kota',
      title: '',
      description: '',
      cover: '',
      chapter_count: 10,
      genres: [],
      popularity_score: 10,
      drama_json: {},
      updated_at: new Date('2026-12-03T01:00:00Z'),
    },
    // Swap pair A & B: A currently holds B's title slug, B currently holds A's title slug
    {
      drama_id: 'swapA',
      provider: 'DramaBoxV2',
      slug: 'swap-beta',
      title: 'Swap Alpha',
      description: 'Cerita pertama tentang perjuangan arsitek muda membangun kembali jembatan desa terpencil.',
      cover: 'https://cdn.public-drama.live/swapa.jpg',
      chapter_count: 50,
      genres: ['Drama'],
      popularity_score: 800,
      drama_json: { bookId: 'swapA', title: 'Swap Alpha', seoSummaryId: 'ringkasan '.repeat(25) },
      updated_at: new Date('2026-12-03T02:00:00Z'),
    },
    {
      drama_id: 'swapB',
      provider: 'DramaBoxV2',
      slug: 'swap-alpha',
      title: 'Swap Beta',
      description: 'Cerita kedua mengenai detektif swasta yang mengungkap rahasia besar perusahaan pelayaran.',
      cover: 'https://cdn.public-drama.live/swapb.jpg',
      chapter_count: 45,
      genres: ['Mystery'],
      popularity_score: 700,
      drama_json: { bookId: 'swapB', title: 'Swap Beta', seoSummaryId: 'ringkasan '.repeat(25) },
      updated_at: new Date('2026-12-03T02:00:00Z'),
    },
    // Excluded-slug collision: title "Takdir Senja" cannot claim 'takdir-senja' because LK21 holds it
    {
      drama_id: 'd-ts1',
      provider: 'DramaBoxV2',
      slug: 'takdir-senja-dram-4429',
      title: 'Takdir Senja',
      description: 'Drama romantis tentang pertemuan kembali dua sahabat masa kecil di stasiun kereta.',
      cover: 'https://cdn.public-drama.live/ts1.jpg',
      chapter_count: 60,
      genres: ['Romance'],
      popularity_score: 650,
      drama_json: { bookId: 'd-ts1', title: 'Takdir Senja', seoSummaryId: 'ringkasan '.repeat(25) },
      updated_at: new Date('2026-12-03T03:00:00Z'),
    },
    // Same title across 3 providers (DramaBoxV2 keeps base, iQIYI and NetShort disambiguated)
    {
      drama_id: '410001',
      provider: 'DramaBoxV2',
      slug: 'janji-rembulan',
      title: 'Janji Rembulan',
      description: 'Kisah pewaris muda yang menyamar menjadi kurir demi menemukan surat wasiat ayahnya.',
      cover: 'https://cdn.public-drama.live/jr1.jpg',
      chapter_count: 72,
      genres: ['Romance', 'Family'],
      popularity_score: 950,
      drama_json: { bookId: '410001', title: 'Janji Rembulan', seoSummaryId: 'ringkasan '.repeat(25) },
      updated_at: new Date('2026-12-03T04:00:00Z'),
    },
    {
      drama_id: '420002',
      provider: 'iQIYI',
      slug: 'janji-rembulan-iqiy-0002',
      title: 'Janji Rembulan',
      description: 'Pendekar istana memburu dalang pengkhianatan klan utara di balik gerbang kota kuno.',
      cover: 'https://cdn.public-drama.live/jr2.jpg',
      chapter_count: 38,
      genres: ['Action', 'Historical'],
      popularity_score: 600,
      drama_json: { externalId: 'iq420002', title: 'Janji Rembulan', seoSummaryId: 'ringkasan '.repeat(25) },
      updated_at: new Date('2026-12-03T04:00:00Z'),
    },
    {
      drama_id: '430003',
      provider: 'NetShort',
      slug: 'janji-rembulan-nets-0003',
      title: 'Janji Rembulan',
      description: 'Seorang koki pastry membuka toko kecil yang menyatukan dua keluarga yang bermusuhan.',
      cover: 'https://cdn.public-drama.live/jr3.jpg',
      chapter_count: 55,
      genres: ['Romance'],
      popularity_score: 500,
      drama_json: { bookId: 'ns430003', title: 'Janji Rembulan', seoSummaryId: 'ringkasan '.repeat(25) },
      updated_at: new Date('2026-12-03T04:00:00Z'),
    },
  ];

  let snapshotBeforeTx: MockRow[] | null = null;
  let txCommits = 0;
  let txRollbacks = 0;

  const assertUniqueConstraint = (rowsToCheck: MockRow[]) => {
    const seenSlugs = new Set<string>();
    for (const r of rowsToCheck) {
      if (seenSlugs.has(r.slug)) {
        throw new Error('duplicate key value violates unique constraint "drama_catalog_slug_key"');
      }
      seenSlugs.add(r.slug);
    }
  };

  const runSql = async (sql: string, params: unknown[] = []) => {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    if (/^BEGIN$/i.test(normalized)) {
      snapshotBeforeTx = tableRows.map((r) => ({
        ...r,
        drama_json: structuredClone(r.drama_json),
      }));
      return { rows: [], rowCount: 0 };
    }
    if (/^COMMIT$/i.test(normalized)) {
      assertUniqueConstraint(tableRows);
      snapshotBeforeTx = null;
      txCommits += 1;
      return { rows: [], rowCount: 0 };
    }
    if (/^ROLLBACK$/i.test(normalized)) {
      if (snapshotBeforeTx) {
        tableRows = snapshotBeforeTx;
        snapshotBeforeTx = null;
      }
      txRollbacks += 1;
      return { rows: [], rowCount: 0 };
    }
    if (/^SELECT\s+1/i.test(normalized)) {
      return { rows: [{ ok: 1 }], rowCount: 1 };
    }
    if (/UPDATE\s+drama_catalog/i.test(normalized)) {
      const [dramaId, provider, nextSlug, nextDesc, nextCover, nextJsonStr] = params as [
        string,
        string,
        string,
        string | undefined,
        string | undefined,
        string | undefined,
      ];
      // Simulate real PostgreSQL immediate UNIQUE check on drama_catalog_slug_key
      const conflictRow = tableRows.find(
        (r) => r.slug === nextSlug && !(r.drama_id === dramaId && r.provider === provider)
      );
      if (conflictRow) {
        throw new Error('duplicate key value violates unique constraint "drama_catalog_slug_key"');
      }
      const target = tableRows.find((r) => r.drama_id === dramaId && r.provider === provider);
      if (target) {
        target.slug = nextSlug;
        if (typeof nextDesc === 'string') target.description = nextDesc;
        if (typeof nextCover === 'string') target.cover = nextCover;
        if (typeof nextJsonStr === 'string') target.drama_json = JSON.parse(nextJsonStr);
      }
      return { rows: [], rowCount: 1 };
    }
    if (normalized.includes("COALESCE(drama_json->'previousSlugs'")) {
      const candidates = (params[0] as string[]) || [];
      const provFilter = typeof params[1] === 'string' ? params[1].toLowerCase() : '';
      const matched = tableRows.filter((r) => {
        if (['LK21', 'LOOKSERIES'].includes(r.provider.toUpperCase()) || !r.title.trim()) return false;
        const prev = Array.isArray(r.drama_json?.previousSlugs)
          ? (r.drama_json.previousSlugs as string[])
          : [];
        return prev.some((p) => candidates.includes(String(p).toLowerCase()));
      });
      matched.sort((a, b) => {
        if (provFilter) {
          const ap = a.provider.toLowerCase() === provFilter ? 0 : 1;
          const bp = b.provider.toLowerCase() === provFilter ? 0 : 1;
          if (ap !== bp) return ap - bp;
        }
        return b.popularity_score - a.popularity_score;
      });
      return { rows: matched.slice(0, 1).map((r) => ({ ...r })), rowCount: Math.min(1, matched.length) };
    }
    if (normalized.includes('WHERE (LOWER(slug) = ANY($1::text[]) OR drama_id = $2)')) {
      const candidates = (params[0] as string[]) || [];
      const rawId = String(params[1] || '');
      const matched = tableRows.filter(
        (r) =>
          !['LK21', 'LOOKSERIES'].includes(r.provider.toUpperCase()) &&
          r.title.trim().length > 0 &&
          (candidates.includes(r.slug.toLowerCase()) || r.drama_id === rawId)
      );
      return { rows: matched.slice(0, 1).map((r) => ({ ...r })), rowCount: Math.min(1, matched.length) };
    }
    if (normalized.includes('FROM drama_catalog')) {
      if (normalized.includes('LIMIT 0')) return { rows: [], rowCount: 0 };
      if (normalized.includes("UPPER(provider) NOT IN ('LK21', 'LOOKSERIES')")) {
        const filtered = tableRows.filter(
          (r) => !['LK21', 'LOOKSERIES'].includes(r.provider.toUpperCase()) && r.title.trim().length > 0
        );
        return { rows: filtered.map((r) => ({ ...r })), rowCount: filtered.length };
      }
      return { rows: tableRows.map((r) => ({ ...r })), rowCount: tableRows.length };
    }
    if (normalized.includes('FROM movies')) {
      return { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 0 };
  };

  const mockPool = {
    query: runSql,
    connect: async () => ({
      query: runSql,
      release: () => {},
    }),
  };

  _setDbPoolForTest(mockPool as never);
  t.after(() => _setDbPoolForTest(null));

  // Verify helper functions produce valid deterministic slugs
  assert.equal(buildBaseSlug({ dramaId: 'x', provider: 'DramaBoxV2', slug: '', title: 'API Secret', chapterCount: 1, dramaJson: {} }), 'api-secret');
  const dis = buildDisambiguatedSlug(
    { dramaId: '420002', provider: 'iQIYI', slug: '', title: 'Janji Rembulan', chapterCount: 38, dramaJson: { externalId: 'iq420002' } },
    new Set(['janji-rembulan'])
  );
  assert.equal(dis, 'janji-rembulan-iqiyi-iq420002');

  // Dry-run validates zero conflicts across swaps + excluded rows + multi-provider duplicates
  const dryRes = await runCatalogSeoCleanup({ apply: false });
  assert.equal(dryRes.validation.valid, true);
  assert.equal(dryRes.validation.conflicts.length, 0);
  assert.equal(dryRes.metrics.after.duplicateCanonicalUrls, 0);
  assert.ok(dryRes.redirectMappings.some((m) => m.oldSlug === 'takdir-senja-dram-4429'));
  assert.equal(txCommits, 0);

  // Apply executes two-phase staging inside single transaction without duplicate key failure
  const applyRes = await runCatalogSeoCleanup({ apply: true });
  assert.equal(applyRes.mode, 'apply');
  assert.equal(txCommits, 1);
  assert.equal(txRollbacks, 0);
  assert.equal(applyRes.appliedUpdatesCount, dryRes.plannedUpdatesCount);

  // LK21 and blank-title excluded rows kept their exact slugs untouched
  assert.equal(tableRows.find((r) => r.drama_id === 'lk1')?.slug, 'takdir-senja');
  assert.equal(tableRows.find((r) => r.drama_id === 'blank1')?.slug, 'misteri-kota');

  // DramaBoxV2 "Takdir Senja" did NOT collide with LK21's reserved 'takdir-senja'
  const tsDrama = tableRows.find((r) => r.drama_id === 'd-ts1');
  assert.equal(tsDrama?.slug, 'takdir-senja-dramaboxv2-dts1');

  // Same-title dramas across providers stay distinct and canonical
  assert.equal(tableRows.find((r) => r.drama_id === '410001')?.slug, 'janji-rembulan');
  assert.equal(tableRows.find((r) => r.drama_id === '420002')?.slug, 'janji-rembulan-iqiyi-iq420002');
  assert.equal(tableRows.find((r) => r.drama_id === '430003')?.slug, 'janji-rembulan-netshort-ns430003');

  // No staging temp slugs left behind
  for (const r of tableRows) {
    assert.ok(!r.slug.startsWith('__cleanup_tmp_'), `Unexpected temp slug remaining: ${r.slug}`);
  }

  // Swapped rows resolved cleanly without collision (or preserved validly)
  const allFinalSlugs = new Set(tableRows.map((r) => r.slug));
  assert.equal(allFinalSlugs.size, tableRows.length);

  // Audit confirms 0 duplicate canonical URLs after apply
  const auditAfter = await runCatalogSeoAudit('https://layar-drama.xyz', {
    source: 'database',
    allowCacheFallback: false,
  });
  assert.equal(auditAfter.quality.duplicateCanonicalUrlCount, 0);

  // Old slug resolves via drama_json.previousSlugs for automatic 301 redirect continuity
  const redirectHit = await resolveDramaBySlugFromDb('takdir-senja-dram-4429', 'DramaBoxV2');
  assert.ok(redirectHit);
  assert.equal(redirectHit?.slug, 'takdir-senja-dramaboxv2-dts1');

  const iqiyiRedirectHit = await resolveDramaBySlugFromDb('janji-rembulan-iqiy-0002', 'iQIYI');
  assert.ok(iqiyiRedirectHit);
  assert.equal(iqiyiRedirectHit?.slug, 'janji-rembulan-iqiyi-iq420002');

  // Idempotency: running cleanup a 2nd time plans & applies 0 slug changes
  const secondRun = await runCatalogSeoCleanup({ apply: true });
  assert.equal(secondRun.metrics.after.slugsDisambiguated, 0);
  assert.equal(secondRun.redirectMappings.length, 0);
  assert.equal(secondRun.plannedUpdatesCount, 0);
});

test('C9. Preflight validation rejects invalid plans and transactional rollback restores DB completely on Phase 2 error', async () => {
  const sampleRows = [
    {
      dramaId: 'r1',
      provider: 'DramaBoxV2',
      slug: 'old-a',
      title: 'Kisah Pertama',
      description: 'Kisah pertama yang cukup panjang untuk validasi SEO dan katalog drama Indonesia.',
      cover: 'https://cdn.public-drama.live/r1.jpg',
      chapterCount: 30,
      genres: ['Drama'],
      popularityScore: 100,
      dramaJson: { bookId: 'r1', seoSummaryId: 'ringkasan '.repeat(25) },
    },
    {
      dramaId: 'r2',
      provider: 'DramaBoxV2',
      slug: 'old-b',
      title: 'Kisah Kedua',
      description: 'Kisah kedua yang cukup panjang untuk validasi SEO dan katalog drama Indonesia.',
      cover: 'https://cdn.public-drama.live/r2.jpg',
      chapterCount: 30,
      genres: ['Drama'],
      popularityScore: 90,
      dramaJson: { bookId: 'r2', seoSummaryId: 'ringkasan '.repeat(25) },
    },
  ];

  // Validate conflict detection on broken target slug
  const validPlan = planCatalogSeoCleanup(sampleRows);
  const brokenPlan = structuredClone(validPlan);
  brokenPlan.updates = [
    {
      ...brokenPlan.updates[0],
      after: { ...brokenPlan.updates[0].after, slug: '__cleanup_tmp_bad' },
    },
  ];
  const brokenValidation = validateSlugPlan(brokenPlan);
  assert.equal(brokenValidation.valid, false);
  assert.ok(brokenValidation.conflicts.some((c) => c.reason === 'temporary_slug_not_allowed_in_final_plan'));

  // Test planUniqueSlugs reserves external occupied slugs
  const { assignedSlugs } = planUniqueSlugs(sampleRows, {
    reservedOccupiedSlugs: [{ dramaId: 'ext', provider: 'LK21', slug: 'kisah-pertama' }],
  });
  assert.notEqual(assignedSlugs.get(0), 'kisah-pertama');
  assert.equal(assignedSlugs.get(0), 'kisah-pertama-dramaboxv2-r1');

  // Test full rollback when an error triggers mid-Phase 2 after Phase 1 staging writes
  let dbState = sampleRows.map((r) => ({ ...r }));
  let snapshot: typeof dbState | null = null;
  let rollbacks = 0;
  let phase2Count = 0;

  const rollbackMockPool = {
    query: async () => ({ rows: [] }),
    connect: async () => ({
      query: async (sql: string, params: unknown[] = []) => {
        const norm = sql.replace(/\s+/g, ' ').trim();
        if (/^BEGIN$/i.test(norm)) {
          snapshot = dbState.map((r) => ({ ...r }));
          return { rows: [] };
        }
        if (/^ROLLBACK$/i.test(norm)) {
          if (snapshot) {
            dbState = snapshot;
            snapshot = null;
          }
          rollbacks += 1;
          return { rows: [] };
        }
        if (/^COMMIT$/i.test(norm)) {
          snapshot = null;
          return { rows: [] };
        }
        if (/UPDATE\s+drama_catalog/i.test(norm)) {
          const [dramaId, , slug] = params as [string, string, string];
          if (!String(slug).startsWith('__cleanup_tmp_')) {
            phase2Count += 1;
            if (phase2Count === 2) {
              throw new Error('simulated failure mid phase 2');
            }
          }
          const target = dbState.find((r) => r.dramaId === dramaId);
          if (target) target.slug = slug;
          return { rows: [] };
        }
        return { rows: [] };
      },
      release: () => {},
    }),
  };

  const fullPlan = planCatalogSeoCleanup(sampleRows);
  assert.ok(fullPlan.updates.length === 2);
  assert.ok(buildSlugRedirectMap(fullPlan).length === 2);

  await assert.rejects(
    () => applySlugPlan(fullPlan, rollbackMockPool as never),
    /Cleanup apply aborted: simulated failure mid phase 2/
  );
  assert.equal(rollbacks, 1);
  // Zero temporary staging slugs and zero partial updates survived rollback
  assert.equal(dbState[0].slug, 'old-a');
  assert.equal(dbState[1].slug, 'old-b');
});

test('C10. Hardened dirty-text sanitization cleans bare t.me/wa.me, phones, HTTP status/JSON payload, HTML entities, and emoji spam without harming normal text', () => {
  const dirty =
    '&ldquo;Api asmara di kota tua&rdquo; &mdash; Hubungi WA 081234567890 atau t.me/drama_gratis. HTTP status 502 json payload &hellip; 🔥🔥🔥🔥';
  const cleaned = cleanSynopsis(dirty);
  assert.ok(cleaned.includes('Api asmara di kota tua'), `Expected preserved Indonesian word "Api", got: ${cleaned}`);
  assert.doesNotMatch(
    cleaned,
    /081234567890|t\.me|HTTP status|json payload|&ldquo;|&mdash;|&hellip;|🔥/i
  );

  // Also ensure "Watch full episodes" and "across the line" are never mangled by contact word-boundary rules
  const normal = cleanSynopsis('Watch full episodes across the line of duty in HD.');
  assert.equal(normal, 'Watch full episodes across the line of duty in HD.');
});

test('C11. Verified-only Sub Indo, disambiguated titles/descriptions, and zero synthetic 4.8 ratings in DB writes/reads', async (t) => {
  const unverifiedDrama = {
    title: 'Bayangan Senja',
    provider: 'DramaBoxV2' as const,
    chapterCount: 42,
    tags: ['Drama'],
    description: 'Kisah pewaris tersembunyi yang menuntut keadilan di perusahaan keluarganya.',
    hasSubIndo: false,
    seoDisambiguator: 'DramaBox V2 2026',
  };
  const titleNoSub = generateUniqueTitle(unverifiedDrama, 'id');
  const descNoSub = generateUniqueMetaDescription(unverifiedDrama, 'id');
  const metaNoSub = generateMetadata({
    page: 'drama',
    lang: 'id',
    pathname: '/dramaboxv2/detail/bayangan-senja',
    title: unverifiedDrama.title,
    description: unverifiedDrama.description,
    providerName: unverifiedDrama.provider,
    episodeCount: 42,
    tags: unverifiedDrama.tags,
    hasVerifiedSubIndo: false,
  });
  assert.doesNotMatch(titleNoSub, /Sub Indo/i);
  assert.doesNotMatch(descNoSub, /Sub Indo/i);
  assert.doesNotMatch(metaNoSub.title, /Sub Indo/i);
  assert.doesNotMatch(metaNoSub.description, /Sub Indo/i);
  assert.match(descNoSub, /DramaBox V2 2026/);

  // DB batch upsert must NOT inject synthetic 4.8 rating and must preserve existing cleanup JSON fields via ||
  let insertedParams: unknown[] = [];
  let upsertSql = '';
  const mockPool: any = {
    query: async (sql: string, params: unknown[] = []) => {
      if (
        /CREATE TABLE|CREATE INDEX|ALTER TABLE/i.test(sql) ||
        /^SELECT\s+1(?:\s|;|$)/i.test(sql.trim())
      ) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (/SELECT chapter_count, slug FROM drama_catalog/i.test(sql)) {
        return { rows: [], rowCount: 0 };
      }
      if (/INSERT INTO drama_catalog/i.test(sql)) {
        upsertSql = sql;
        insertedParams = params;
        return { rows: [], rowCount: 1 };
      }
      if (/COUNT\(\*\)\s+OVER\(\)::text\s+AS\s+total_count/i.test(sql)) {
        return {
          rows: [
            {
              slug: 'bayangan-senja',
              status: 'Ongoing',
              rating: 0,
              total_count: '1',
              drama_json: {
                bookId: 'bs-1',
                title: 'Bayangan Senja',
                provider: 'DramaBoxV2',
                slug: 'bayangan-senja',
                cover: 'https://cdn.public-drama.live/bs1.jpg',
                chapterCount: 42,
              },
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  _setDbPoolForTest(mockPool);
  t.after(() => _setDbPoolForTest(null));

  await upsertDramaCatalogBatchInDb([
    {
      dramaId: 'bs-1',
      provider: 'DramaBoxV2',
      title: 'Bayangan Senja',
      slug: 'bayangan-senja',
      description: 'Kisah pewaris tersembunyi yang menuntut keadilan di perusahaan keluarganya.',
      cover: 'https://cdn.public-drama.live/bs1.jpg',
      chapterCount: 42,
      genres: ['Drama'],
      status: 'Ongoing',
      popularityScore: 100,
      rating: 0,
      isVip: false,
      dramaJson: { bookId: 'bs-1', title: 'Bayangan Senja', provider: 'DramaBoxV2' },
    },
  ]);

  assert.match(upsertSql, /COALESCE\(drama_catalog\.drama_json,\s*'\{\}'::jsonb\)\s*\|\|\s*EXCLUDED\.drama_json/i);
  const savedRating = insertedParams[10];
  const jsonParam = JSON.parse(String(insertedParams[13])) as Record<string, unknown>;
  assert.equal(savedRating, 0);
  assert.equal(jsonParam.rating, undefined);

  const filtered = await filterCatalogFromDb({ limit: 10, offset: 0 });
  assert.equal(filtered.items.length, 1);
  assert.equal(filtered.items[0].rating, undefined);
});

test('C12. Truncated canonical provider-disambiguated slugs and series-* slugs survive resolveCanonicalDramaSlug without collapsing', () => {
  const longBase =
    'pengusaha-muda-berbakat-yang-kembali-dari-luar-negeri-untuk-membalas-pengkhianatan-keluarga';
  const expectedSlug = `${longBase.slice(0, 56)}-dramaboxv2-x998811`;
  assert.ok(expectedSlug.length <= 96);

  const resolved = resolveCanonicalDramaSlug({
    title: 'Pengusaha Muda Berbakat Yang Kembali Dari Luar Negeri Untuk Membalas Pengkhianatan Keluarga',
    slug: expectedSlug,
    bookId: 'x998811',
    provider: 'DramaBoxV2',
  });
  assert.equal(resolved, expectedSlug);

  // Numbered collision > 76 chars also stays intact
  const numberedSlug = `${longBase.slice(0, 74)}-2`;
  assert.equal(
    resolveCanonicalDramaSlug({
      title: 'Pengusaha Muda Berbakat Yang Kembali Dari Luar Negeri Untuk Membalas Pengkhianatan Keluarga',
      slug: numberedSlug,
      bookId: 'x998812',
      provider: 'DramaBoxV2',
    }),
    numberedSlug
  );

  // Non-Latin titles yielding 'series' base slug preserve canonical provider-disambiguated suffix
  assert.equal(
    resolveCanonicalDramaSlug({
      title: '霸道总裁的替身新娘',
      slug: 'series-dramaboxv2-cn1001',
      bookId: 'cn1001',
      provider: 'DramaBoxV2',
    }),
    'series-dramaboxv2-cn1001'
  );
});

test('C13. Deterministic slug disambiguation, atomic --limit swap closure, rawCoverBackup, and sparse manual-review suppression', () => {
  // buildDisambiguatedSlug must be 100% deterministic across calls
  const sampleRec = {
    dramaId: 'id-77',
    provider: 'DramaBoxV2',
    slug: 'judul-panjang',
    title: 'Judul Panjang',
    chapterCount: 20,
    dramaJson: {},
  };
  const s1 = buildDisambiguatedSlug(sampleRec, new Set(['judul-panjang']));
  const s2 = buildDisambiguatedSlug(sampleRec, new Set(['judul-panjang']));
  assert.equal(s1, s2);
  assert.ok(s1.startsWith('judul-panjang-dramaboxv2-'));

  // Atomic --limit must include swap partner even when limit=1
  const swapRows = [
    {
      dramaId: 'sw-a',
      provider: 'DramaBoxV2',
      slug: 'swap-beta',
      title: 'Swap Alpha',
      description: '',
      cover: 'https://layar-drama.xyz/api/proxy?url=https%3A%2F%2Fcdn.public-drama.live%2Fposter-a.jpg',
      chapterCount: 30,
      genres: [],
      popularityScore: 100,
      dramaJson: { bookId: 'sw-a', title: 'Swap Alpha' },
    },
    {
      dramaId: 'sw-b',
      provider: 'DramaBoxV2',
      slug: 'swap-alpha',
      title: 'Swap Beta',
      description: 'Kisah Swap Beta yang lengkap dan penuh intrik bisnis keluarga modern Indonesia.',
      cover: 'https://cdn.public-drama.live/poster-b.jpg',
      chapterCount: 35,
      genres: ['Drama'],
      popularityScore: 90,
      dramaJson: { bookId: 'sw-b', title: 'Swap Beta', seoSummaryId: 'ringkasan '.repeat(25) },
    },
  ];
  const limitedPlan = planCatalogSeoCleanup(swapRows, { limit: 1 });
  assert.equal(validateSlugPlan(limitedPlan).valid, true);
  assert.equal(limitedPlan.updates.length, 2);

  // Verify rawCoverBackup + previousPosterStatus saved on api_proxy unwrap
  const updA = limitedPlan.updates.find((u) => u.dramaId === 'sw-a');
  assert.ok(updA);
  assert.equal(updA!.after.cover, 'https://cdn.public-drama.live/poster-a.jpg');
  assert.equal(updA!.nextDramaJson.previousPosterStatus, 'api_proxy');
  assert.ok(String(updA!.nextDramaJson.rawCoverBackup || '').includes('/api/proxy'));
  // Verify truly sparse row (0 genres, chapterCount=0) marks manual review & omits fabricated seoSummaryId
  const sparsePlan = planCatalogSeoCleanup([
    {
      dramaId: 'sp-1',
      provider: 'DramaBoxV2',
      slug: 'judul-kosong-dramaboxv2-sp1',
      title: 'Judul Kosong',
      description: '',
      cover: '',
      chapterCount: 0,
      genres: [],
      popularityScore: 10,
      dramaJson: { bookId: 'sp-1', title: 'Judul Kosong', seoSummaryId: 'stale template '.repeat(20) },
    },
  ]);
  const spUpd = sparsePlan.updates[0];
  assert.ok(spUpd);
  assert.equal(spUpd.after.needsManualReview, true);
  assert.equal(spUpd.nextDramaJson.seoSummaryId, undefined);
});

test('C14. distinct_same_title and title_variant are NEVER merged into redirectTarget/primaryCanonicalUrl', () => {
  const plan = planCatalogSeoCleanup([
    {
      dramaId: 'dst-1',
      provider: 'DramaBoxV2',
      slug: 'takdir-cinta',
      title: 'Takdir Cinta',
      description: 'Kisah dokter bedah yang menyelamatkan pasien misterius di rumah sakit kota.',
      cover: 'https://cdn.public-drama.live/dst-1.jpg',
      chapterCount: 40,
      genres: ['Medical'],
      popularityScore: 200,
      dramaJson: { bookId: 'dst-1', title: 'Takdir Cinta', year: '2025' },
    },
    {
      dramaId: 'dst-2',
      provider: 'DramaBoxV2',
      slug: 'takdir-cinta-dramaboxv2-dst2',
      title: 'Takdir Cinta',
      description: 'Petualangan pendekar pedang mencari kitab naga di puncak gunung bersalju.',
      cover: 'https://cdn.public-drama.live/dst-2.jpg',
      chapterCount: 85,
      genres: ['Wuxia'],
      popularityScore: 150,
      dramaJson: { bookId: 'dst-2', title: 'Takdir Cinta', year: '2026' },
    },
    {
      dramaId: 'tv-1',
      provider: 'NetShort',
      slug: 'janji-malam',
      title: 'Janji Malam',
      description: 'Drama keluarga tentang dua saudara kembar yang terpisah sejak kecil.',
      cover: 'https://cdn.public-drama.live/tv-1.jpg',
      chapterCount: 50,
      genres: ['Family'],
      popularityScore: 180,
      dramaJson: { bookId: 'tv-1', title: 'Janji Malam', year: '2025' },
    },
    {
      dramaId: 'tv-2',
      provider: 'NetShort',
      slug: 'janji-malam-season-2',
      title: 'Janji Malam (Season 2)',
      description: 'Kelanjutan kisah dua saudara kembar mengungkap warisan ayah mereka.',
      cover: 'https://cdn.public-drama.live/tv-2.jpg',
      chapterCount: 60,
      genres: ['Family'],
      popularityScore: 140,
      dramaJson: { bookId: 'tv-2', title: 'Janji Malam (Season 2)', year: '2026' },
    },
  ]);

  const dst2Upd = plan.updates.find((u) => u.dramaId === 'dst-2');
  assert.ok(dst2Upd, 'Expected disambiguator metadata update on distinct_same_title secondary row');
  assert.equal(dst2Upd!.nextDramaJson.duplicateCategory, 'distinct_same_title');
  assert.equal(dst2Upd!.nextDramaJson.primaryCanonicalUrl, undefined);
  assert.equal(dst2Upd!.nextDramaJson.redirectTarget, undefined);
  assert.ok(typeof dst2Upd!.nextDramaJson.seoDisambiguator === 'string' && dst2Upd!.nextDramaJson.seoDisambiguator.length > 0);

  const tv2Upd = plan.updates.find((u) => u.dramaId === 'tv-2');
  assert.ok(tv2Upd, 'Expected disambiguator metadata update on title_variant row');
  assert.equal(tv2Upd!.nextDramaJson.duplicateCategory, 'title_variant');
  assert.equal(tv2Upd!.nextDramaJson.primaryCanonicalUrl, undefined);
  assert.equal(tv2Upd!.nextDramaJson.redirectTarget, undefined);
});

test('C15. Sentence-boundary synopsis truncation and Google Indexing URL eligibility guard', async () => {
  const longText =
    'Kalimat pertama menjelaskan latar belakang tokoh utama di ibu kota yang penuh intrik bisnis keluarga. ' +
    'Kalimat kedua menggambarkan pertemuan tak terduga dengan sahabat lama di sebuah stasiun kereta malam yang dingin dan sepi. ' +
    'Kalimat ketiga menyingkap rahasia besar yang selama ini disembunyikan oleh dewan direksi perusahaan.';

  const cut = truncateSynopsisAtSentenceBoundary(longText, 190);
  assert.ok(cut.length <= 190);
  assert.ok(cut.endsWith('.'));
  assert.ok(!cut.includes('stasiun'), 'Should break cleanly before incomplete second sentence');

  assert.equal(isEligibleGoogleIndexingUrl('https://layar-drama.xyz/dramaboxv2/detail/janji-rembulan'), true);
  assert.equal(isEligibleGoogleIndexingUrl('https://layar-drama.xyz/movie/detail/film-bagus'), true);
  assert.equal(isEligibleGoogleIndexingUrl('https://layar-drama.xyz/genre/drama-romantis'), true);
  assert.equal(isEligibleGoogleIndexingUrl('https://layar-drama.xyz/'), true);

  assert.equal(isEligibleGoogleIndexingUrl('https://layar-drama.xyz/dramaboxv2/watch/janji-rembulan'), false);
  assert.equal(isEligibleGoogleIndexingUrl('https://layar-drama.xyz/account'), false);
  assert.equal(isEligibleGoogleIndexingUrl('https://layar-drama.xyz/dramaboxv2/detail/janji-rembulan?token=abc'), false);
  assert.equal(isEligibleGoogleIndexingUrl('https://layar-drama.xyz/api/home'), false);
  assert.equal(isEligibleGoogleIndexingUrl('https://molatv.id/dramaboxv2/detail/janji-rembulan'), false);
  assert.equal(isEligibleGoogleIndexingUrl('https://layar-drama.xyz/dramaboxv2/detail/__cleanup_tmp_abc'), false);

  assert.equal(
    normalizeCanonicalIndexingUrl('https://layar-drama.xyz/dramaboxv2/detail/janji-rembulan/'),
    'https://layar-drama.xyz/dramaboxv2/detail/janji-rembulan'
  );

  const prevJson = process.env.GOOGLE_INDEXING_SERVICE_ACCOUNT_JSON;
  delete process.env.GOOGLE_INDEXING_SERVICE_ACCOUNT_JSON;
  try {
    const res = await notifyGoogleIndexingUrls([
      { url: 'https://layar-drama.xyz/dramaboxv2/watch/janji-rembulan' },
      { url: 'https://layar-drama.xyz/dramaboxv2/detail/janji-rembulan?ep=2' },
      { url: 'https://molatv.id/dramaboxv2/detail/janji-rembulan' },
      { url: 'https://layar-drama.xyz/dramaboxv2/detail/janji-rembulan/' },
      { url: 'https://layar-drama.xyz/dramaboxv2/detail/janji-rembulan' },
    ]);
    assert.equal(res.length, 1);
    assert.equal(res[0].url, 'https://layar-drama.xyz/dramaboxv2/detail/janji-rembulan');
    assert.equal(res[0].status, 'queued_unconfigured');
  } finally {
    if (prevJson) process.env.GOOGLE_INDEXING_SERVICE_ACCOUNT_JSON = prevJson;
  }
});

test('C16. Sitemap canonical domain, crawl-budget hygiene, guaranteed lastmod, and Mini App/query route exclusion', () => {
  const futureDate = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
  const snap = buildSitemapSnapshotFromCatalog({
    siteOrigin: 'http://www.layar-drama.xyz/',
    storeInCache: false,
    extraTags: ['HD', 'Sub Indo', '99', 'Romance', 'Time Travel', 'KanoDrama', 'Telegram Spin'],
    dramas: [
      {
        dramaId: 'sm-1',
        bookId: 'sm-1',
        provider: 'DramaBoxV2',
        title: 'Takdir Senja',
        slug: 'takdir-senja',
        cover: 'https://cdn.public-drama.live/takdir-senja.jpg',
        description: 'Kisah pewaris yang kembali mengungkap kebenaran keluarga besar.',
        chapterCount: 25,
        genres: ['Time Travel'],
        updatedAt: undefined,
      },
      {
        dramaId: 'sm-2',
        bookId: 'sm-2',
        provider: 'DramaBoxV2',
        title: 'Spin Trap',
        slug: 'spin',
        cover: 'https://cdn.public-drama.live/spin.jpg',
        description: 'Judul slug spin harus diblokir dari sitemap.',
        chapterCount: 10,
      },
      {
        dramaId: 'sm-3',
        bookId: 'sm-3',
        provider: 'NetShort',
        title: 'Future Clock Drama',
        slug: 'future-clock-drama',
        cover: 'https://cdn.public-drama.live/future.jpg',
        description: 'Timestamp masa depan harus diklem ke waktu sekarang yang valid.',
        chapterCount: 18,
        updatedAt: futureDate,
      },
    ],
    movies: [
      {
        slug: 'film-malam-ini',
        title: 'Film Malam Ini',
        cover: 'https://cdn.public-drama.live/film-malam.jpg',
        description: 'Film pilihan malam ini di LayarDrama.',
      },
    ],
  });

  assert.equal(snap.validation.valid, true);
  assert.equal(snap.validation.watchUrlLeaks, 0);
  assert.equal(snap.validation.queryStringLeaks, 0);
  assert.equal(snap.validation.legacyBrandLeaks, 0);

  for (const loc of [...snap.staticLocs, ...snap.detailLocs]) {
    assert.ok(loc.startsWith('https://layar-drama.xyz/'), `Non-canonical loc: ${loc}`);
    assert.doesNotMatch(loc, /[?#]|\/(?:tg|telegram|spin|rewards|referral|watch)(?:\/|$)/i);
    if (loc !== 'https://layar-drama.xyz/') {
      assert.equal(loc.endsWith('/'), false, `Trailing slash leak on non-root loc: ${loc}`);
    }
  }

  assert.ok(snap.detailLocs.includes('https://layar-drama.xyz/dramaboxv2/detail/takdir-senja'));
  assert.ok(snap.detailLocs.includes('https://layar-drama.xyz/netshort/detail/future-clock-drama'));
  assert.ok(snap.detailLocs.includes('https://layar-drama.xyz/movie/detail/film-malam-ini'));
  assert.ok(!snap.detailLocs.some((u) => u.endsWith('/spin')));

  // Crawl-budget extra tag hygiene: curated/low-value/legacy tags excluded, valid new tag included
  assert.ok(!snap.staticLocs.includes('https://layar-drama.xyz/tag/hd'));
  assert.ok(!snap.staticLocs.includes('https://layar-drama.xyz/tag/sub-indo'));
  assert.ok(!snap.staticLocs.includes('https://layar-drama.xyz/tag/99'));
  assert.ok(!snap.staticLocs.includes('https://layar-drama.xyz/tag/kanodrama'));
  assert.ok(snap.staticLocs.includes('https://layar-drama.xyz/tag/time-travel'));

  // Google Indexing URL guard also blocks Mini App / spin / referral / search / legacy brands
  assert.equal(isEligibleGoogleIndexingUrl('https://layar-drama.xyz/tg'), false);
  assert.equal(isEligibleGoogleIndexingUrl('https://layar-drama.xyz/spin'), false);
  assert.equal(isEligibleGoogleIndexingUrl('https://layar-drama.xyz/referral'), false);
  assert.equal(isEligibleGoogleIndexingUrl('https://layar-drama.xyz/dramaboxv2/detail/takdir-senja?ref=abc'), false);
  assert.equal(isEligibleGoogleIndexingUrl('https://kano-drama.live/dramaboxv2/detail/takdir-senja'), false);
});

test('C17. Tahap 3 Sitemap honest lastmod, 1,000-URL chunk target, and automatic removal sync', () => {
  assert.equal(SITEMAP_DRAMAS_MAX_URLS_PER_FILE, 1_000);
  const removedSlug = 'drama-dihapus-tahap3';
  try {
    markDramaAvailability({
      dramaId: 'tahap3-del',
      provider: 'DramaBoxV2',
      slug: removedSlug,
      available: false,
      deleted: true,
    });
    const snap = buildSitemapSnapshotFromCatalog({
      siteOrigin: 'https://layar-drama.xyz',
      storeInCache: false,
      dramas: [
        {
          dramaId: 'tahap3-ok',
          bookId: 'tahap3-ok',
          provider: 'DramaBoxV2',
          title: 'Janji Pagi Hari',
          slug: 'janji-pagi-hari',
          cover: 'https://cdn.public-drama.live/janji-pagi.jpg',
          description: 'Kisah nyata perubahan hidup seorang barista di Jakarta.',
          chapterCount: 24,
          updatedAt: '2026-11-15T03:00:00Z',
        },
        {
          dramaId: 'tahap3-no-date',
          bookId: 'tahap3-no-date',
          provider: 'NetShort',
          title: 'Bayangan Senja',
          slug: 'bayangan-senja',
          cover: 'https://cdn.public-drama.live/bayangan-senja.jpg',
          description: 'Drama misteri keluarga tanpa timestamp pembaruan.',
          chapterCount: 16,
          updatedAt: undefined,
        },
        {
          dramaId: 'tahap3-del',
          bookId: 'tahap3-del',
          provider: 'DramaBoxV2',
          title: 'Drama Dihapus Tahap3',
          slug: removedSlug,
          cover: 'https://cdn.public-drama.live/deleted.jpg',
          description: 'Tidak boleh masuk ke sitemap setelah dihapus.',
          chapterCount: 10,
        },
      ],
    });
    assert.ok(snap.detailLocs.includes('https://layar-drama.xyz/dramaboxv2/detail/janji-pagi-hari'));
    assert.ok(snap.detailLocs.includes('https://layar-drama.xyz/netshort/detail/bayangan-senja'));
    assert.equal(
      snap.detailLocs.includes(`https://layar-drama.xyz/dramaboxv2/detail/${removedSlug}`),
      false,
      'Deleted drama must be excluded from sitemap snapshot'
    );
    assert.match(STATIC_BASELINE_WIB_ISO, /^\d{4}-\d{2}-\d{2}T00:00:00\+07:00$/);
  } finally {
    markDramaAvailability({
      dramaId: 'tahap3-del',
      provider: 'DramaBoxV2',
      slug: removedSlug,
      available: true,
    });
  }
});
