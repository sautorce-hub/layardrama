import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { AddressInfo } from 'node:net';

process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.SITE_URL = 'https://layar-drama.xyz';
delete process.env.DATABASE_URL;

import { createServerApp } from '../server.ts';
import {
  _setDbPoolForTest,
  getDatabaseStatus,
  isDatabaseEnabled,
  listCatalogForSitemapFromDb,
  listMoviesForSitemapFromDb,
  sanitizeDbErrorMessage,
  verifyDatabaseConnection,
} from '../server/db.ts';
import { notifyCatalogAdditionsToGoogle } from '../server/googleIndexing.ts';
import {
  runCatalogSeoAudit,
  SeoAuditDatabaseError,
} from '../server/seoAudit.ts';
import {
  buildSitemapSnapshotFromCatalog,
  clearSitemapServiceCache,
  sanitizeSitemapLoc,
} from '../server/sitemapService.ts';

function makeDramaRow(idx: number, overrides: Partial<Record<string, unknown>> = {}) {
  return {
    slug: `ceo-db-series-${idx}`,
    drama_id: `db-id-${idx}`,
    provider: idx % 2 === 0 ? 'DramaBoxV2' : 'NetShort',
    title: `CEO DB Series ${idx}`,
    description: `Kisah drama pendek produksi resmi episode lengkap ke-${idx}.`,
    cover: `https://img.layar-drama.xyz/db-cover-${idx}.jpg`,
    chapter_count: 50,
    genres: ['Romance', 'CEO'],
    updated_at: new Date(Date.UTC(2026, 11, 3, 6, 0, 0) - idx * 60_000),
    ...overrides,
  };
}

function makeMockPool(options: {
  dramas?: Array<ReturnType<typeof makeDramaRow>>;
  movies?: Array<Record<string, unknown>>;
  homeCachePayloads?: Array<Record<string, unknown>>;
  failSelect1?: boolean;
  emptySelect1?: boolean;
  missingSchema?: boolean;
  failCatalogQuery?: boolean;
}) {
  const dramas = options.dramas ?? [];
  const movies = options.movies ?? [];
  const homeCachePayloads = options.homeCachePayloads ?? [];

  const poolObj = {
    connect: async () => ({
      query: async (sql: string, params?: unknown[]) => poolObj.query(sql, params),
      release: () => {},
    }),
    query: async (sql: string, _params: unknown[] = []) => {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      if (/^SELECT\s+1(?:\s+AS\s+ok)?(?:\s|;|$)/i.test(normalized)) {
        if (options.failSelect1) {
          throw new Error(
            'connect ECONNREFUSED postgresql://layar_user:s3cr3tPass@10.0.0.5:5432/layardrama'
          );
        }
        if (options.emptySelect1) {
          return { rows: [], rowCount: 0 };
        }
        return { rows: [{ ok: 1 }], rowCount: 1 };
      }

      if (normalized.includes('FROM drama_catalog')) {
        if (options.missingSchema) {
          const err = new Error('relation "drama_catalog" does not exist') as Error & {
            code?: string;
          };
          err.code = '42P01';
          throw err;
        }
        if (normalized.includes('LIMIT 0')) {
          return { rows: [], rowCount: 0 };
        }
        if (options.failCatalogQuery) {
          throw new Error('canceling statement due to statement timeout');
        }
        return { rows: dramas, rowCount: dramas.length };
      }

      if (normalized.includes('FROM movies')) {
        if (options.missingSchema) {
          const err = new Error('relation "movies" does not exist') as Error & {
            code?: string;
          };
          err.code = '42P01';
          throw err;
        }
        if (normalized.includes('LIMIT 0')) {
          return { rows: [], rowCount: 0 };
        }
        return { rows: movies, rowCount: movies.length };
      }

      if (normalized.includes('FROM home_cache')) {
        return {
          rows: homeCachePayloads.map((p) => ({
            payload_json: p,
            updated_at: Date.now(),
          })),
          rowCount: homeCachePayloads.length,
        };
      }

      return { rows: [], rowCount: 0 };
    },
  };
  return poolObj as unknown as Parameters<typeof _setDbPoolForTest>[0];
}

test('SEO DB Audit 1-4: verifies connection/schema, rejects empty DATABASE_URL, SELECT 1 failure & missing schema without cache fallback', async (t) => {
  clearSitemapServiceCache();
  const prevDbUrl = process.env.DATABASE_URL;
  t.after(() => {
    _setDbPoolForTest(null);
    clearSitemapServiceCache();
    if (prevDbUrl) process.env.DATABASE_URL = prevDbUrl;
    else delete process.env.DATABASE_URL;
  });

  // Scenario 2: Empty DATABASE_URL -> verification false, audit fails, HTTP /api/seo/audit-report returns 500
  delete process.env.DATABASE_URL;
  _setDbPoolForTest(null);
  const emptyStatus = await verifyDatabaseConnection();
  assert.equal(emptyStatus.enabled, false);
  assert.equal(emptyStatus.source, 'none');
  assert.equal(emptyStatus.connectionVerified, false);
  assert.equal(emptyStatus.schemaVerified, false);
  assert.equal(isDatabaseEnabled(), false);

  await assert.rejects(
    () =>
      runCatalogSeoAudit('https://layar-drama.xyz', {
        source: 'database',
        allowCacheFallback: false,
      }),
    (err: unknown) => {
      assert.ok(err instanceof SeoAuditDatabaseError);
      assert.equal(err.code, 'DATABASE_UNAVAILABLE');
      assert.equal(err.databaseEnabled, false);
      assert.equal(err.fallbackUsed, false);
      return true;
    }
  );

  const { app } = await createServerApp({ enableVite: false });
  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address() as AddressInfo;
  t.after(() => srv.close());

  const failHttpRes = await fetch(`http://127.0.0.1:${port}/api/seo/audit-report`);
  assert.equal(failHttpRes.status, 500);
  const failHttpJson = (await failHttpRes.json()) as Record<string, unknown>;
  assert.equal(failHttpJson.ok, false);
  assert.equal(failHttpJson.source, 'database');
  assert.equal(failHttpJson.databaseEnabled, false);
  assert.equal(failHttpJson.fallbackUsed, false);
  assert.equal(failHttpJson.errorCode, 'DATABASE_UNAVAILABLE');

  // Scenario 3: SELECT 1 fails -> fails cleanly, sanitizes any DB URL secret in message
  _setDbPoolForTest(makeMockPool({ failSelect1: true }));
  const failedConnStatus = await verifyDatabaseConnection();
  assert.equal(failedConnStatus.enabled, false);
  assert.equal(failedConnStatus.connectionVerified, false);
  assert.equal(isDatabaseEnabled(), false);
  assert.doesNotMatch(failedConnStatus.reason || '', /s3cr3tPass|10\.0\.0\.5/i);
  assert.ok((failedConnStatus.reason || '').includes('[REDACTED_DB_URL]'));

  await assert.rejects(
    () =>
      runCatalogSeoAudit('https://layar-drama.xyz', {
        source: 'database',
        allowCacheFallback: false,
      }),
    SeoAuditDatabaseError
  );

  // Scenario 4: SELECT 1 ok, schema missing -> schemaVerified=false, enabled=false, audit fails
  _setDbPoolForTest(makeMockPool({ missingSchema: true }));
  const missingSchemaStatus = await verifyDatabaseConnection();
  assert.equal(missingSchemaStatus.enabled, false);
  assert.equal(missingSchemaStatus.connectionVerified, true);
  assert.equal(missingSchemaStatus.schemaVerified, false);
  assert.equal(isDatabaseEnabled(), false);

  await assert.rejects(
    () =>
      runCatalogSeoAudit('https://layar-drama.xyz', {
        source: 'database',
        allowCacheFallback: false,
      }),
    (err: unknown) => {
      assert.ok(err instanceof SeoAuditDatabaseError);
      assert.equal(err.code, 'SCHEMA_UNAVAILABLE');
      assert.equal(err.connectionVerified, true);
      assert.equal(err.schemaVerified, false);
      return true;
    }
  );

  // Scenario 1: Working DB -> enabled=true, source='database', fallbackUsed=false
  _setDbPoolForTest(
    makeMockPool({
      dramas: [makeDramaRow(1), makeDramaRow(2)],
    })
  );
  const okStatus = await verifyDatabaseConnection();
  assert.deepEqual(okStatus, {
    enabled: true,
    source: 'database',
    connectionVerified: true,
    schemaVerified: true,
    fallbackUsed: false,
    reason: null,
  });
  assert.equal(isDatabaseEnabled(), true);
  assert.equal(getDatabaseStatus().enabled, true);

  const okHttpRes = await fetch(`http://127.0.0.1:${port}/api/seo/audit-report`);
  assert.equal(okHttpRes.status, 200);
  const okHttpJson = (await okHttpRes.json()) as Record<string, any>;
  assert.equal(okHttpJson.ok, true);
  assert.equal(okHttpJson.source, 'database');
  assert.equal(okHttpJson.databaseEnabled, true);
  assert.equal(okHttpJson.connectionVerified, true);
  assert.equal(okHttpJson.schemaVerified, true);
  assert.equal(okHttpJson.fallbackUsed, false);
  assert.equal(okHttpJson.counts.dbDramas, 2);
});

test('SEO DB Audit 5-6: DB with 85 dramas produces full DB audit & ignores extra cache-only dramas', async (t) => {
  clearSitemapServiceCache();
  t.after(() => {
    _setDbPoolForTest(null);
    clearSitemapServiceCache();
  });

  const db85 = Array.from({ length: 85 }, (_, i) => makeDramaRow(i + 1));
  const extraCacheDramas = Array.from({ length: 40 }, (_, i) => ({
    bookId: `cache-only-${i + 1}`,
    title: `Cache Only Title ${i + 1}`,
    provider: 'MeloLoV2',
    slug: `cache-only-title-${i + 1}`,
    cover: `https://img.layar-drama.xyz/cache-only-${i + 1}.jpg`,
    description: 'Drama yang hanya ada di cache.',
    chapterCount: 30,
  }));

  _setDbPoolForTest(
    makeMockPool({
      dramas: db85,
      homeCachePayloads: [
        {
          heroSpotlights: [],
          trendingTop: [],
          hotReleases: [],
          catalogGrid: extraCacheDramas,
        },
      ],
    })
  );

  const report = await runCatalogSeoAudit('https://layar-drama.xyz', {
    source: 'database',
    allowCacheFallback: false,
  });

  assert.equal(report.auditSource, 'database');
  assert.equal(report.databaseEnabled, true);
  assert.equal(report.cacheFallbackUsed, false);
  assert.equal(report.counts.dbDramas, 85);
  assert.equal(report.counts.uniqueCandidateDramas, 85);
  assert.ok(
    report.counts.cachedDramas >= 125,
    `Comparative cachedDramas (${report.counts.cachedDramas}) should reflect cache rows without polluting DB audit`
  );
  assert.equal(report.sitemapValidation.detailUrls, 85);
  assert.equal(report.sitemapCoverage.activeDetailUrls, 85);
  assert.equal(report.dataSourceVerification.databaseRowsRead, 85);
  assert.equal(report.dataSourceVerification.databaseQueriesSucceeded, true);
  assert.equal(report.dataSourceVerification.sitemapGeneratedFromDatabase, true);
  // MeloLoV2 existed only in cache, so providerDistribution must only include DramaBoxV2 + NetShort
  const providerNames = report.providerDistribution.map((p) => p.provider);
  assert.ok(!providerNames.includes('MeloLoV2'));
});

test('SEO DB Audit 7: DB has dramas but sitemap detail URLs end up empty -> reports clear error & fails validation', async (t) => {
  clearSitemapServiceCache();
  t.after(() => {
    _setDbPoolForTest(null);
    clearSitemapServiceCache();
  });

  // Rows have descriptions so SQL passes, but empty covers so sitemap detail URL filtering drops all of them
  const noCoverDbRows = Array.from({ length: 5 }, (_, i) =>
    makeDramaRow(i + 1, { cover: '' })
  );
  _setDbPoolForTest(makeMockPool({ dramas: noCoverDbRows }));

  const report = await runCatalogSeoAudit('https://layar-drama.xyz', {
    source: 'database',
    allowCacheFallback: false,
  });

  assert.equal(report.counts.dbDramas, 5);
  assert.equal(report.sitemapValidation.detailUrls, 0);
  assert.equal(report.sitemapValidation.xmlValid, true);
  assert.equal(report.sitemapValidation.coverageValid, false);
  assert.equal(report.sitemapValidation.valid, false);
  assert.ok(
    report.sitemapValidation.errors.some((e) =>
      e.includes('Database contains catalog rows but sitemap detail URLs are empty.')
    )
  );
});

test('SEO DB Audit 8-12: dirty captions, /watch/ URLs, query token URLs, duplicate URLs & invalid posters are handled properly', async (t) => {
  clearSitemapServiceCache();
  t.after(() => {
    _setDbPoolForTest(null);
    clearSitemapServiceCache();
  });

  const edgeDramas = [
    makeDramaRow(1, {
      slug: 'clean-dirty-caption-drama',
      title: 'Clean Dirty Caption Drama',
      description:
        'Seorang pewaris bangkit kembali. Wrapper note: synced from https://api.molatv.id Join Telegram @leaks LegacyMirror',
      cover: 'https://img.layar-drama.xyz/valid-1.jpg',
    }),
    // Duplicate canonical URL (same provider + slug as #3)
    makeDramaRow(2, {
      drama_id: 'dup-a',
      provider: 'DramaBoxV2',
      slug: 'duplicate-canonical-show',
      title: 'Duplicate Canonical Show',
      cover: 'https://img.layar-drama.xyz/dup-a.jpg',
    }),
    makeDramaRow(3, {
      drama_id: 'dup-b',
      provider: 'DramaBoxV2',
      slug: 'duplicate-canonical-show',
      title: 'Duplicate Canonical Show',
      cover: 'https://img.layar-drama.xyz/dup-b.jpg',
    }),
    // Invalid poster URL (contains token + localhost / private URL)
    makeDramaRow(4, {
      drama_id: 'bad-poster-1',
      slug: 'bad-poster-drama-one',
      title: 'Bad Poster Drama One',
      cover: 'https://cdn.example.com/poster.jpg?token=secret123',
    }),
    makeDramaRow(5, {
      drama_id: 'bad-poster-2',
      slug: 'bad-poster-drama-two',
      title: 'Bad Poster Drama Two',
      cover: 'http://127.0.0.1:8080/internal-poster.jpg',
    }),
    // Query token inside slug attempt
    makeDramaRow(6, {
      drama_id: 'bad-slug-query',
      slug: 'weird-slug?token=abc',
      title: 'Weird Query Slug Drama',
      cover: 'https://img.layar-drama.xyz/valid-6.jpg',
    }),
  ];

  _setDbPoolForTest(makeMockPool({ dramas: edgeDramas }));

  const report = await runCatalogSeoAudit('https://layar-drama.xyz', {
    source: 'database',
    allowCacheFallback: false,
  });

  // 8. Dirty captions sanitized
  assert.ok(report.quality.rawDirtyDescriptionsDetected >= 1);
  assert.equal(report.quality.dirtyAfterSanitizeCount, 0);
  assert.equal(report.sitemapValidation.legacyBrandLeaks, 0);

  // 9. /watch/ URLs blocked from sitemap & indexing
  assert.equal(report.sitemapValidation.watchUrlLeaks, 0);
  assert.equal(report.googleIndexing.blocksWatchUrls, true);
  assert.equal(
    sanitizeSitemapLoc('https://layar-drama.xyz/watch/dramaboxv2/foo?ep=1'),
    null
  );
  const ping = await notifyCatalogAdditionsToGoogle([
    {
      dramaId: 'watch-guard-1',
      provider: 'DramaBoxV2',
      slug: 'watch-guard-title',
      chapterCount: 10,
      reason: 'new_episode',
    },
  ]);
  assert.equal(ping.length, 1);
  assert.doesNotMatch(ping[0].url, /\/watch\//);

  // 10. Query token URLs excluded from sitemap
  assert.equal(report.sitemapValidation.queryStringLeaks, 0);
  assert.equal(
    sanitizeSitemapLoc('https://layar-drama.xyz/dramaboxv2/detail/abc?token=secret'),
    null
  );
  assert.equal(
    sanitizeSitemapLoc('https://layar-drama.xyz/dramaboxv2/detail/abc?st=12345'),
    null
  );

  // 11. Duplicate URLs deduplicated and reported
  assert.ok(report.quality.duplicateCanonicalUrlCount >= 1);
  assert.ok(report.sitemapValidation.duplicatesRemoved >= 1);

  // 12. Invalid posters omitted from sitemap <image:image>
  assert.ok(report.quality.invalidOrMissingPosterCount >= 2);
  assert.ok(report.sitemapValidation.invalidImagesOmitted >= 2);

  // Verify snapshot excludes duplicate & invalid poster URLs directly
  const directBuilt = buildSitemapSnapshotFromCatalog({
    dramas: [
      {
        dramaId: 'bad-img',
        provider: 'DramaBoxV2',
        slug: 'bad-img-show',
        title: 'Bad Image Show',
        cover: 'https://api.molatv.id/secret.jpg?token=xyz',
        chapterCount: 10,
      },
    ],
    storeInCache: false,
  });
  assert.equal(directBuilt.validation.invalidImagesOmitted, 1);
  assert.equal(directBuilt.validation.queryStringLeaks, 0);
});

test('SEO DB Audit 13: strict DB query error throws without silent [] fallback & CLI exits non-zero without leaking secrets', async (t) => {
  _setDbPoolForTest(makeMockPool({ failCatalogQuery: true }));
  t.after(() => _setDbPoolForTest(null));

  await assert.rejects(
    () => listCatalogForSitemapFromDb(100, { strict: true }),
    /listCatalogForSitemapFromDb failed/
  );
  await assert.doesNotReject(() => listMoviesForSitemapFromDb(100, { strict: true }));

  // Sanitizer never leaks DB passwords or tokens
  const sanitized = sanitizeDbErrorMessage(
    new Error('failed connecting to postgresql://admin:SuperSecret99@db.prod.local:5432/layar?token=tok123')
  );
  assert.doesNotMatch(sanitized, /SuperSecret99|tok123|db\.prod\.local/i);

  // CLI subprocess in temp CWD without .env & empty DATABASE_URL -> must exit 1 with safe message
  const tempEmptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'layar-audit-empty-'));
  t.after(() => fs.rmSync(tempEmptyDir, { recursive: true, force: true }));

  const cleanEnv = { ...process.env };
  delete cleanEnv.DATABASE_URL;
  delete cleanEnv.MOLA_API_TOKEN;

  const tsxBin = path.resolve(process.cwd(), 'node_modules/.bin/tsx');
  const scriptPath = path.resolve(process.cwd(), 'scripts/seo-audit-report.ts');

  const missingCli = spawnSync(tsxBin, [scriptPath], {
    cwd: tempEmptyDir,
    env: cleanEnv,
    encoding: 'utf8',
  });
  assert.notEqual(missingCli.status, 0);
  const missingOut = `${missingCli.stdout}\n${missingCli.stderr}`;
  assert.match(missingOut, /DATABASE_URL is missing/);
  assert.match(missingOut, /Database enabled\s*:\s*false/);
  assert.match(missingOut, /Cache fallback\s*:\s*false/);

  // CLI subprocess with unreachable DATABASE_URL -> must exit 1, say DATABASE_URL detected, and NEVER print secret
  const fakeSecretUrl = 'postgresql://layar_prod:MyTopSecretPwd88@127.0.0.1:1/layar_db?token=molaSecret77';
  const badUrlCli = spawnSync(tsxBin, [scriptPath], {
    cwd: tempEmptyDir,
    env: { ...cleanEnv, DATABASE_URL: fakeSecretUrl },
    encoding: 'utf8',
  });
  assert.notEqual(badUrlCli.status, 0);
  const badOut = `${badUrlCli.stdout}\n${badUrlCli.stderr}`;
  assert.match(badOut, /DATABASE_URL detected/);
  assert.match(badOut, /Database enabled\s*:\s*false/);
  assert.doesNotMatch(badOut, /MyTopSecretPwd88|molaSecret77|layar_prod/i);
});
