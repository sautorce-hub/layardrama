import fs from 'node:fs';
import path from 'node:path';
import { config as loadEnv } from 'dotenv';

function loadAuditEnvironment(): void {
  const cwdEnv = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(cwdEnv)) {
    loadEnv({ path: cwdEnv, override: false });
  }

  const prodEnvPath = '/home/ubuntu/layardrama/.env';
  if (!(process.env.DATABASE_URL || '').trim() && fs.existsSync(prodEnvPath)) {
    loadEnv({ path: prodEnvPath, override: false });
  }
}

async function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');

  loadAuditEnvironment();

  const hasDatabaseUrl = Boolean((process.env.DATABASE_URL || '').trim());
  const envCheckMsg = hasDatabaseUrl ? 'DATABASE_URL detected' : 'DATABASE_URL is missing';
  if (asJson) {
    console.error(envCheckMsg);
  } else {
    console.log(envCheckMsg);
  }

  const [{ getDatabasePool, getDatabaseStatus, sanitizeDbErrorMessage }, { resolveSiteOrigin }, { runCatalogSeoAudit, SeoAuditDatabaseError }] =
    await Promise.all([
      import('../server/db.ts'),
      import('../server/googleIndexing.ts'),
      import('../server/seoAudit.ts'),
    ]);

  const origin = resolveSiteOrigin();

  try {
    const report = await runCatalogSeoAudit(origin, {
      source: 'database',
      allowCacheFallback: false,
    });

    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log('=== LayarDrama Catalog & Sitemap SEO Audit ===');
      console.log(`Origin             : ${report.origin}`);
      console.log(`Audit source       : ${report.auditSource}`);
      console.log(`Database enabled   : ${report.databaseEnabled}`);
      console.log(`Connection verified: ${report.connectionVerified}`);
      console.log(`Schema verified    : ${report.schemaVerified}`);
      console.log(`Cache fallback     : ${report.cacheFallbackUsed}`);
      console.log(
        `Data source check  : databaseRowsRead=${report.dataSourceVerification.databaseRowsRead}, databaseQueriesSucceeded=${report.dataSourceVerification.databaseQueriesSucceeded}, sitemapGeneratedFromDatabase=${report.dataSourceVerification.sitemapGeneratedFromDatabase}`
      );
      console.log(
        `Catalog counts     : dbDramas=${report.counts.dbDramas}, dbMovies=${report.counts.dbMovies}, cachedDramas=${report.counts.cachedDramas}, uniqueCandidates=${report.counts.uniqueCandidateDramas}, homeCacheUnique=${report.counts.homeCacheUniqueTitles}`
      );
      console.log(
        `Synopsis/Metadata  : rawDirtyDetected=${report.quality.rawDirtyDescriptionsDetected}, dirtyAfterSanitize=${report.quality.dirtyAfterSanitizeCount}, emptyCleaned=${report.quality.emptyCleanedSynopsisCount}, shortCleaned=${report.quality.shortCleanedSynopsisCount}`
      );
      console.log(
        `Dirty reasons      : raw=${JSON.stringify(report.dirtyReasonsBreakdown.raw)}, after=${JSON.stringify(report.dirtyReasonsBreakdown.afterSanitize)}`
      );
      console.log(
        `Synopsis classes   : valid=${report.synopsisClassification.validSynopsis}, short=${report.synopsisClassification.shortSynopsis}, empty=${report.synopsisClassification.emptySynopsis}, dirty=${report.synopsisClassification.dirtySynopsis}, unusable=${report.synopsisClassification.unusableSynopsis}, factualFallbackReady=${report.synopsisClassification.factualFallbackReady}, needsManualReview=${report.synopsisClassification.needsManualReview}`
      );
      console.log(
        `Duplicates/Images  : duplicateTitles=${report.quality.duplicateTitleCount}, duplicateCanonicalUrls=${report.quality.duplicateCanonicalUrlCount}, invalidOrMissingPosters=${report.quality.invalidOrMissingPosterCount}`
      );
      console.log(
        `Duplicate analysis : groups=${report.duplicateAnalysis.totalDuplicateGroups}, excess=${report.duplicateAnalysis.excessDuplicateTitles}, byCategory=${JSON.stringify(report.duplicateAnalysis.byCategory)}`
      );
      console.log(
        `Poster classes     : ${JSON.stringify(report.posterClassification)}`
      );
      console.log(
        `Sitemap validation : valid=${report.sitemapValidation.valid}, xmlValid=${report.sitemapValidation.xmlValid}, coverageValid=${report.sitemapValidation.coverageValid}, staticUrls=${report.sitemapValidation.staticUrls}, detailUrls=${report.sitemapValidation.detailUrls}, duplicatesRemoved=${report.sitemapValidation.duplicatesRemoved}, invalidImagesOmitted=${report.sitemapValidation.invalidImagesOmitted}, missingCaptions=${report.sitemapValidation.missingCaptionCount}, watchLeaks=${report.sitemapValidation.watchUrlLeaks}, queryLeaks=${report.sitemapValidation.queryStringLeaks}, legacyBrandLeaks=${report.sitemapValidation.legacyBrandLeaks}`
      );
      console.log(
        `Sitemap coverage   : activeStatic=${report.sitemapCoverage.activeStaticUrls}, activeDetail=${report.sitemapCoverage.activeDetailUrls}, excludedOrMissing=${report.sitemapCoverage.missingOrFilteredDramaCandidates}`
      );
      console.log(
        `Google Indexing    : configured=${report.googleIndexing.configured}, blocksWatchUrls=${report.googleIndexing.blocksWatchUrls}, counts=${JSON.stringify(report.googleIndexing.counts)}`
      );
      if (report.providerDistribution.length > 0) {
        console.log(
          `Top Providers      : ${report.providerDistribution
            .slice(0, 8)
            .map((p) => `${p.provider}=${p.count}`)
            .join(', ')}`
        );
      }
      if (report.unresolvedIssues.length > 0) {
        console.log(`Unresolved Issues  : ${report.unresolvedIssues.join(' | ')}`);
      }
      if (report.priorityRecommendations.length > 0) {
        console.log(`Recommendations    : ${report.priorityRecommendations.join(' | ')}`);
      }
      if (report.sitemapValidation.errors.length > 0) {
        console.error('Sitemap Validation Errors:', report.sitemapValidation.errors);
      }
    }

    const hasEmptyDetailBug =
      report.counts.dbDramas > 0 && report.sitemapValidation.detailUrls === 0;
    const hasCanonicalDuplicates = report.quality.duplicateCanonicalUrlCount > 0;
    if (
      report.cacheFallbackUsed ||
      !report.sitemapValidation.valid ||
      hasEmptyDetailBug ||
      hasCanonicalDuplicates
    ) {
      process.exitCode = 1;
    }
  } catch (err) {
    const dbStatus = getDatabaseStatus();
    const safeMsg = sanitizeDbErrorMessage(err);
    const errorCode =
      err instanceof SeoAuditDatabaseError ? err.code : 'DATABASE_UNAVAILABLE';
    const connVerified =
      err instanceof SeoAuditDatabaseError
        ? err.connectionVerified
        : dbStatus.connectionVerified;
    const schVerified =
      err instanceof SeoAuditDatabaseError
        ? err.schemaVerified
        : dbStatus.schemaVerified;

    if (asJson) {
      console.log(
        JSON.stringify(
          {
            ok: false,
            origin,
            auditSource: 'database',
            source: 'database',
            databaseEnabled: false,
            connectionVerified: connVerified,
            schemaVerified: schVerified,
            cacheFallbackUsed: false,
            fallbackUsed: false,
            errorCode,
            error: safeMsg,
          },
          null,
          2
        )
      );
    } else {
      console.error('=== LayarDrama Catalog & Sitemap SEO Audit (FAILED) ===');
      console.error(`Origin             : ${origin}`);
      console.error('Audit source       : database');
      console.error('Database enabled   : false');
      console.error(`Connection verified: ${connVerified}`);
      console.error(`Schema verified    : ${schVerified}`);
      console.error('Cache fallback     : false');
      console.error(`ERROR [${errorCode}]: ${safeMsg}`);
    }
    process.exitCode = 1;
  } finally {
    const activePool = getDatabasePool();
    if (activePool && typeof activePool.end === 'function') {
      await activePool.end().catch(() => {});
    }
  }
}

main()
  .then(() => process.exit(process.exitCode || 0))
  .catch((err) => {
    console.error('[seo-audit-report CLI] Unexpected error:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });

