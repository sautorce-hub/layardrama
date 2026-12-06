import {
  type DatabaseStatus,
  listCatalogForSitemapFromDb,
  listMoviesForSitemapFromDb,
  sanitizeDbErrorMessage,
  type SitemapCatalogDbRow,
  verifyDatabaseConnection,
} from './db.ts';
import {
  getGoogleIndexingStatus,
  resolveSiteOrigin,
} from './googleIndexing.ts';
import {
  getCachedDramasForSitemap,
  peekCachedHomeDataForSsr,
} from './homeCache.ts';
import {
  buildSitemapSnapshotFromCatalog,
  type SitemapValidationReport,
} from './sitemapService.ts';
import { getProviderRouteSlug } from '../src/constants/providerLogos.ts';
import { DEFAULT_SITE_ORIGIN } from '../src/i18n/helpers.ts';
import {
  cleanSynopsis,
  classifyDuplicateTitles,
  classifyPosterUrl,
  classifySynopsis,
  detectDirtyText,
  type DirtyTextReason,
  type DuplicateAuditGroup,
  type DuplicateTitleCategory,
  hasStrictLegacyProviderIdSuffix,
  isCanonicalProviderDisambiguatedSlug,
  type PosterUrlCategory,
  resolveCanonicalDramaSlug,
  resolveFactualSynopsisFallback,
  type SynopsisQualityCategory,
} from '../src/utils/seo.ts';

const LEGACY_ID_SUFFIX_RE =
  /(?:^|-)(?:dram|book|db|ns|ar|ml|rs|sm|gs|fr|dw|fl|vg|fx|dd|ff|sr|vs|ct|md|fd|fs|ts|hs|pd|id)-\d{2,}$|-\d{5,}$/i;

export type AuditSourceMode = 'database' | 'cache';
export type EffectiveAuditSource = 'database' | 'cache' | 'hybrid';

export interface RunCatalogSeoAuditOptions {
  source?: AuditSourceMode;
  allowCacheFallback?: boolean;
}

export class SeoAuditDatabaseError extends Error {
  public readonly code:
    | 'DATABASE_UNAVAILABLE'
    | 'SCHEMA_UNAVAILABLE'
    | 'DATABASE_QUERY_FAILED';
  public readonly statusCode = 500;
  public readonly databaseEnabled = false;
  public readonly connectionVerified: boolean;
  public readonly schemaVerified: boolean;
  public readonly fallbackUsed = false;

  constructor(
    code:
      | 'DATABASE_UNAVAILABLE'
      | 'SCHEMA_UNAVAILABLE'
      | 'DATABASE_QUERY_FAILED',
    message: string,
    status?: Partial<DatabaseStatus>
  ) {
    super(sanitizeDbErrorMessage(message));
    this.name = 'SeoAuditDatabaseError';
    this.code = code;
    this.connectionVerified = Boolean(status?.connectionVerified);
    this.schemaVerified = Boolean(status?.schemaVerified);
  }
}

export interface MissingSitemapSample {
  title: string;
  provider: string;
  slug: string;
  reasons: string[];
}

export interface CatalogSeoAuditReport {
  generatedAtIso: string;
  origin: string;
  auditSource: EffectiveAuditSource;
  source: EffectiveAuditSource;
  databaseEnabled: boolean;
  connectionVerified: boolean;
  schemaVerified: boolean;
  cacheFallbackUsed: boolean;
  fallbackUsed: boolean;
  dataSourceVerification: {
    databaseRowsRead: number;
    databaseQueriesSucceeded: boolean;
    cacheFallbackUsed: boolean;
    sitemapGeneratedFromDatabase: boolean;
  };
  counts: {
    dbDramas: number;
    dbMovies: number;
    cachedDramas: number;
    uniqueCandidateDramas: number;
    homeCacheUniqueTitles: number;
    staticUrls: number;
    detailUrls: number;
  };
  quality: {
    rawDirtyDescriptionsDetected: number;
    dirtyAfterSanitizeCount: number;
    emptyCleanedSynopsisCount: number;
    shortCleanedSynopsisCount: number;
    duplicateTitleCount: number;
    duplicateCanonicalUrlCount: number;
    invalidOrMissingPosterCount: number;
  };
  dirtyReasonsBreakdown: {
    raw: Record<DirtyTextReason, number>;
    afterSanitize: Record<DirtyTextReason, number>;
  };
  synopsisClassification: Record<SynopsisQualityCategory, number> & {
    needsManualReview: number;
    factualFallbackReady: number;
  };
  duplicateAnalysis: {
    totalDuplicateGroups: number;
    excessDuplicateTitles: number;
    byCategory: Record<DuplicateTitleCategory, number>;
    sampleGroups: DuplicateAuditGroup[];
  };
  posterClassification: Record<PosterUrlCategory, number>;
  sitemapCoverage: {
    activeStaticUrls: number;
    activeDetailUrls: number;
    missingOrFilteredDramaCandidates: number;
    exclusionBreakdown: {
      missingCover: number;
      lowEpisodeCount: number;
      legacyIdSlug: number;
      invalidTitle: number;
      legacyBrandRef: number;
      notInWarmSnapshot: number;
    };
    sampleExcluded: MissingSitemapSample[];
  };
  providerDistribution: Array<{ provider: string; count: number }>;
  sitemapValidation: SitemapValidationReport;
  googleIndexing: {
    configured: boolean;
    siteOrigin: string;
    counts: { submitted: number; queued: number; error: number; total: number };
    blocksWatchUrls: boolean;
  };
  unresolvedIssues: string[];
  priorityRecommendations: string[];
}

export async function runCatalogSeoAudit(
  originInput?: string,
  options?: RunCatalogSeoAuditOptions
): Promise<CatalogSeoAuditReport> {
  const origin = resolveSiteOrigin(originInput || DEFAULT_SITE_ORIGIN);
  const requestedSource: AuditSourceMode = options?.source ?? 'database';
  const allowCacheFallback = options?.allowCacheFallback ?? false;

  const dbStatus = await verifyDatabaseConnection({ allowSchemaCreation: false });

  let auditSource: EffectiveAuditSource = requestedSource;
  let cacheFallbackUsed = false;

  if (requestedSource === 'database' && !dbStatus.enabled) {
    if (!allowCacheFallback) {
      const errorCode =
        dbStatus.connectionVerified && !dbStatus.schemaVerified
          ? 'SCHEMA_UNAVAILABLE'
          : 'DATABASE_UNAVAILABLE';
      throw new SeoAuditDatabaseError(
        errorCode,
        dbStatus.reason || 'Database verification failed',
        dbStatus
      );
    }
    auditSource = 'cache';
    cacheFallbackUsed = true;
  }

  let dbDramas: SitemapCatalogDbRow[] = [];
  let dbMovies: Awaited<ReturnType<typeof listMoviesForSitemapFromDb>> = [];

  if (auditSource === 'database') {
    try {
      [dbDramas, dbMovies] = await Promise.all([
        listCatalogForSitemapFromDb(500_000, { strict: true }),
        listMoviesForSitemapFromDb(500_000, { strict: true }),
      ]);
    } catch (err) {
      throw new SeoAuditDatabaseError(
        'DATABASE_QUERY_FAILED',
        sanitizeDbErrorMessage(err),
        dbStatus
      );
    }
  }

  const [cachedCatalog, homeSnapshot, googleStatus] = await Promise.all([
    getCachedDramasForSitemap(500_000).catch(() => ({
      dramas: [],
      tags: [],
      providers: [],
      dbCatalogStatus: 'disabled' as const,
    })),
    peekCachedHomeDataForSsr().catch(() => null),
    getGoogleIndexingStatus(origin).catch(() => ({
      configured: false,
      clientEmailHint: null,
      siteOrigin: origin,
      counts: { submitted: 0, queued: 0, error: 0, total: 0 },
      recentLogs: [],
    })),
  ]);

  const homeUniqueKeys = new Set<string>();
  if (homeSnapshot) {
    const sections = [
      homeSnapshot.heroSpotlights,
      homeSnapshot.trendingTop,
      homeSnapshot.hotReleases,
      homeSnapshot.catalogGrid,
    ];
    for (const sec of sections) {
      if (!Array.isArray(sec)) continue;
      for (const item of sec) {
        if (!item?.bookId && !item?.title) continue;
        homeUniqueKeys.add(
          `${String(item.provider || 'DramaBoxV2')}:${String(item.bookId || item.title).toLowerCase()}`
        );
      }
    }
  }

  const mergedCandidates = new Map<
    string,
    {
      dramaId: string;
      provider: string;
      title: string;
      slug: string;
      description: string;
      cover: string;
      chapterCount: number;
      genres: string[];
      updatedAt: number;
    }
  >();

  if (auditSource === 'database') {
    for (const row of dbDramas) {
      const key = `${row.provider}:${row.dramaId}`;
      mergedCandidates.set(key, {
        dramaId: row.dramaId,
        provider: row.provider,
        title: row.title || '',
        slug: row.slug || '',
        description: row.description || '',
        cover: row.cover || '',
        chapterCount: Number(row.chapterCount) || 0,
        genres: Array.isArray(row.genres) ? row.genres : [],
        updatedAt: row.updatedAt,
      });
    }
  } else {
    for (const item of cachedCatalog.dramas) {
      const key = `${item.provider}:${item.bookId}`;
      if (!mergedCandidates.has(key)) {
        mergedCandidates.set(key, {
          dramaId: item.bookId,
          provider: item.provider,
          title: item.title || '',
          slug: item.slug || '',
          description: item.description || '',
          cover: item.cover || '',
          chapterCount: Number(item.chapterCount) || 0,
          genres: [],
          updatedAt: item.updatedAt,
        });
      }
    }
  }

  const builtSitemap =
    auditSource === 'database'
      ? buildSitemapSnapshotFromCatalog({
          siteOrigin: origin,
          dramas: dbDramas,
          movies: dbMovies,
          storeInCache: true,
          expectedDbDramaCount: dbDramas.length,
        })
      : buildSitemapSnapshotFromCatalog({
          siteOrigin: origin,
          dramas: cachedCatalog.dramas,
          movies: [],
          extraTags: cachedCatalog.tags,
          storeInCache: false,
          expectedDbDramaCount: 0,
        });

  const sitemapValidation = builtSitemap.validation;
  const activeDetailSet = new Set(builtSitemap.detailLocs);

  let rawDirtyDescriptionsDetected = 0;
  let dirtyAfterSanitizeCount = 0;
  let emptyCleanedSynopsisCount = 0;
  let shortCleanedSynopsisCount = 0;
  let invalidOrMissingPosterCount = 0;

  const dirtyRawReasons: Record<DirtyTextReason, number> = {
    external_promotion: 0,
    technical_wrapper: 0,
    explicit_irrelevant: 0,
    legacy_brand: 0,
    contact_instruction: 0,
  };
  const dirtyAfterReasons: Record<DirtyTextReason, number> = {
    external_promotion: 0,
    technical_wrapper: 0,
    explicit_irrelevant: 0,
    legacy_brand: 0,
    contact_instruction: 0,
  };
  const synopsisClassification: Record<SynopsisQualityCategory, number> & {
    needsManualReview: number;
    factualFallbackReady: number;
  } = {
    validSynopsis: 0,
    shortSynopsis: 0,
    emptySynopsis: 0,
    dirtySynopsis: 0,
    unusableSynopsis: 0,
    needsManualReview: 0,
    factualFallbackReady: 0,
  };
  const posterClassification: Record<PosterUrlCategory, number> = {
    valid: 0,
    missing: 0,
    malformed: 0,
    tokenized: 0,
    api_proxy: 0,
    embed: 0,
    expired: 0,
    blocked: 0,
    inaccessible: 0,
    duplicate_poster: 0,
  };

  const titleOccurrenceCounts = new Map<string, number>();
  const canonicalUrlCounts = new Map<string, number>();
  const providerCounts = new Map<string, number>();
  const coverOccurrenceCounts = new Map<string, number>();

  for (const item of mergedCandidates.values()) {
    const trimmedCover = item.cover.trim();
    if (trimmedCover) {
      coverOccurrenceCounts.set(
        trimmedCover,
        (coverOccurrenceCounts.get(trimmedCover) || 0) + 1
      );
    }
  }
  for (const movie of dbMovies) {
    const trimmedCover = (movie.cover || '').trim();
    if (trimmedCover) {
      coverOccurrenceCounts.set(
        trimmedCover,
        (coverOccurrenceCounts.get(trimmedCover) || 0) + 1
      );
    }
  }

  let missingOrFilteredDramaCandidates = 0;
  const exclusionBreakdown = {
    missingCover: 0,
    lowEpisodeCount: 0,
    legacyIdSlug: 0,
    invalidTitle: 0,
    legacyBrandRef: 0,
    notInWarmSnapshot: 0,
  };
  const sampleExcluded: MissingSitemapSample[] = [];
  const duplicateInputRecords: Array<{
    dramaId: string;
    provider: string;
    title: string;
    slug: string;
    canonicalUrl: string;
    chapterCount: number;
    description: string;
    cover: string;
  }> = [];

  for (const item of mergedCandidates.values()) {
    const rawDesc = item.description.trim();
    if (rawDesc) {
      const rawDirty = detectDirtyText(rawDesc);
      if (rawDirty.dirty) {
        rawDirtyDescriptionsDetected += 1;
        for (const r of rawDirty.reasons) {
          dirtyRawReasons[r] += 1;
        }
      }
    }

    const synClass = classifySynopsis(rawDesc);
    synopsisClassification[synClass.category] += 1;
    if (synClass.needsManualReview) {
      synopsisClassification.needsManualReview += 1;
    }

    const cleanedDesc = synClass.cleaned;
    if (cleanedDesc) {
      const afterDirty = detectDirtyText(cleanedDesc);
      if (afterDirty.dirty) {
        dirtyAfterSanitizeCount += 1;
        for (const r of afterDirty.reasons) {
          dirtyAfterReasons[r] += 1;
        }
      }
    }

    if (!cleanedDesc) {
      emptyCleanedSynopsisCount += 1;
    } else if (cleanedDesc.length < 60) {
      shortCleanedSynopsisCount += 1;
    }

    const cleanTitle = cleanSynopsis(item.title) || item.title.trim();
    if (synClass.category !== 'validSynopsis') {
      const fallbackCheck = resolveFactualSynopsisFallback({
        title: cleanTitle,
        rawDescription: rawDesc,
        providerName: item.provider,
        tags: item.genres,
        episodeCount: item.chapterCount,
      });
      if (!fallbackCheck.needsManualReview) {
        synopsisClassification.factualFallbackReady += 1;
      }
    }

    const trimmedCover = item.cover.trim();
    const posterCat = classifyPosterUrl(trimmedCover, {
      duplicateCount: trimmedCover ? coverOccurrenceCounts.get(trimmedCover) || 1 : 1,
    });
    posterClassification[posterCat] += 1;
    if (posterCat !== 'valid' && posterCat !== 'duplicate_poster') {
      invalidOrMissingPosterCount += 1;
    }

    const normTitle = cleanTitle.toLowerCase();
    if (normTitle) {
      titleOccurrenceCounts.set(
        normTitle,
        (titleOccurrenceCounts.get(normTitle) || 0) + 1
      );
    }

    providerCounts.set(
      item.provider,
      (providerCounts.get(item.provider) || 0) + 1
    );

    const canonicalSlug = resolveCanonicalDramaSlug({
      title: cleanTitle,
      slug: item.slug,
      bookId: item.dramaId,
      provider: item.provider,
    });
    const provSlug = getProviderRouteSlug(item.provider);
    const canonicalUrl = `${origin}/${provSlug}/detail/${encodeURIComponent(canonicalSlug)}`;
    canonicalUrlCounts.set(
      canonicalUrl,
      (canonicalUrlCounts.get(canonicalUrl) || 0) + 1
    );

    duplicateInputRecords.push({
      dramaId: item.dramaId,
      provider: item.provider,
      title: cleanTitle || item.title,
      slug: canonicalSlug,
      canonicalUrl,
      chapterCount: item.chapterCount,
      description: cleanedDesc,
      cover: trimmedCover,
    });

    const reasons: string[] = [];
    if (!item.cover.trim()) {
      exclusionBreakdown.missingCover += 1;
      reasons.push('missing_cover');
    }
    if (item.chapterCount < 1) {
      exclusionBreakdown.lowEpisodeCount += 1;
      reasons.push('chapter_count_lt_1');
    }
    if (
      hasStrictLegacyProviderIdSuffix(canonicalSlug) ||
      (!isCanonicalProviderDisambiguatedSlug(canonicalSlug, item.provider) &&
        LEGACY_ID_SUFFIX_RE.test(canonicalSlug))
    ) {
      exclusionBreakdown.legacyIdSlug += 1;
      reasons.push('legacy_id_slug');
    }
    if (!cleanTitle || cleanTitle.length < 2) {
      exclusionBreakdown.invalidTitle += 1;
      reasons.push('invalid_title');
    }
    if (/(?:molatv)/i.test(canonicalSlug)) {
      exclusionBreakdown.legacyBrandRef += 1;
      reasons.push('legacy_brand_ref');
    }
    if (
      reasons.length === 0 &&
      activeDetailSet.size > 0 &&
      !activeDetailSet.has(canonicalUrl)
    ) {
      exclusionBreakdown.notInWarmSnapshot += 1;
      reasons.push('not_in_warm_snapshot');
    }

    if (reasons.length > 0) {
      missingOrFilteredDramaCandidates += 1;
      if (sampleExcluded.length < 20) {
        sampleExcluded.push({
          title: cleanTitle || item.title,
          provider: item.provider,
          slug: canonicalSlug,
          reasons,
        });
      }
    }
  }

  for (const movie of dbMovies) {
    const rawDesc = (movie.description || '').trim();
    if (rawDesc) {
      const rawDirty = detectDirtyText(rawDesc);
      if (rawDirty.dirty) {
        rawDirtyDescriptionsDetected += 1;
        for (const r of rawDirty.reasons) {
          dirtyRawReasons[r] += 1;
        }
      }
    }
    const cleanedDesc = cleanSynopsis(rawDesc);
    if (cleanedDesc) {
      const afterDirty = detectDirtyText(cleanedDesc);
      if (afterDirty.dirty) {
        dirtyAfterSanitizeCount += 1;
        for (const r of afterDirty.reasons) {
          dirtyAfterReasons[r] += 1;
        }
      }
    }
    const trimmedMovieCover = (movie.cover || '').trim();
    const moviePosterCat = classifyPosterUrl(trimmedMovieCover, {
      duplicateCount: trimmedMovieCover
        ? coverOccurrenceCounts.get(trimmedMovieCover) || 1
        : 1,
    });
    posterClassification[moviePosterCat] += 1;
    if (moviePosterCat !== 'valid' && moviePosterCat !== 'duplicate_poster') {
      invalidOrMissingPosterCount += 1;
    }
  }

  let duplicateTitleCount = 0;
  for (const cnt of titleOccurrenceCounts.values()) {
    if (cnt > 1) duplicateTitleCount += cnt - 1;
  }

  let duplicateCanonicalUrlCount = 0;
  for (const cnt of canonicalUrlCounts.values()) {
    if (cnt > 1) duplicateCanonicalUrlCount += cnt - 1;
  }

  const duplicateReport = classifyDuplicateTitles(duplicateInputRecords, origin);

  const providerDistribution = Array.from(providerCounts.entries())
    .map(([provider, count]) => ({ provider, count }))
    .sort((a, b) => b.count - a.count);

  const databaseRowsRead =
    auditSource === 'database' ? dbDramas.length + dbMovies.length : 0;

  const unresolvedIssues: string[] = [];
  const priorityRecommendations: string[] = [];
  if (dirtyAfterSanitizeCount > 0) {
    unresolvedIssues.push(`${dirtyAfterSanitizeCount} descriptions still contain dirty markers after sanitization`);
    priorityRecommendations.push('Run scripts/seo-cleanup-catalog.ts --dry-run / --apply and review remaining dirty markers');
  }
  if (duplicateCanonicalUrlCount > 0) {
    unresolvedIssues.push(`${duplicateCanonicalUrlCount} duplicate canonical detail URL collisions detected`);
    priorityRecommendations.push('Resolve canonical slug collisions with scripts/seo-cleanup-catalog.ts --apply');
  }
  if (emptyCleanedSynopsisCount > 0 || shortCleanedSynopsisCount > 0) {
    unresolvedIssues.push(
      `${emptyCleanedSynopsisCount} empty and ${shortCleanedSynopsisCount} short cleaned synopses (${synopsisClassification.factualFallbackReady} factual fallback ready, ${synopsisClassification.needsManualReview} need manual review)`
    );
    priorityRecommendations.push('Populate additive Indonesian SEO summaries (seoSummaryId) via scripts/seo-cleanup-catalog.ts --apply');
  }
  if (duplicateTitleCount > 0) {
    unresolvedIssues.push(
      `${duplicateTitleCount} duplicate exact titles across ${duplicateReport.totalGroups} total duplicate/variant groups`
    );
    priorityRecommendations.push('Use duplicateGroupId classification to verify canonical primary vs disambiguated series');
  }
  if (invalidOrMissingPosterCount > 0) {
    unresolvedIssues.push(
      `${invalidOrMissingPosterCount} invalid/proxy/expired/missing poster URLs (${sitemapValidation.invalidImagesOmitted} omitted from image sitemap)`
    );
    priorityRecommendations.push('Re-sync missing/expired/blocked provider covers and unwrap clean /api/proxy CDN poster URLs');
  }
  if (!googleStatus.configured) {
    unresolvedIssues.push('Google Indexing API credentials are not configured');
    priorityRecommendations.push('Configure Google Indexing API service account credentials to submit canonical URL updates');
  }

  return {
    generatedAtIso: new Date().toISOString(),
    origin,
    auditSource,
    source: auditSource,
    databaseEnabled: dbStatus.enabled,
    connectionVerified: dbStatus.connectionVerified,
    schemaVerified: dbStatus.schemaVerified,
    cacheFallbackUsed,
    fallbackUsed: cacheFallbackUsed,
    dataSourceVerification: {
      databaseRowsRead,
      databaseQueriesSucceeded: auditSource === 'database',
      cacheFallbackUsed,
      sitemapGeneratedFromDatabase: auditSource === 'database',
    },
    counts: {
      dbDramas: dbDramas.length,
      dbMovies: dbMovies.length,
      cachedDramas: cachedCatalog.dramas.length,
      uniqueCandidateDramas: mergedCandidates.size,
      homeCacheUniqueTitles: homeUniqueKeys.size,
      staticUrls: builtSitemap.staticLocs.length,
      detailUrls: builtSitemap.detailLocs.length,
    },
    quality: {
      rawDirtyDescriptionsDetected,
      dirtyAfterSanitizeCount,
      emptyCleanedSynopsisCount,
      shortCleanedSynopsisCount,
      duplicateTitleCount,
      duplicateCanonicalUrlCount,
      invalidOrMissingPosterCount,
    },
    dirtyReasonsBreakdown: {
      raw: dirtyRawReasons,
      afterSanitize: dirtyAfterReasons,
    },
    synopsisClassification,
    duplicateAnalysis: {
      totalDuplicateGroups: duplicateReport.totalGroups,
      excessDuplicateTitles: duplicateReport.excessDuplicates,
      byCategory: duplicateReport.byCategory,
      sampleGroups: duplicateReport.groups.slice(0, 25),
    },
    posterClassification,
    sitemapCoverage: {
      activeStaticUrls: builtSitemap.staticLocs.length,
      activeDetailUrls: builtSitemap.detailLocs.length,
      missingOrFilteredDramaCandidates,
      exclusionBreakdown,
      sampleExcluded,
    },
    providerDistribution,
    sitemapValidation,
    googleIndexing: {
      configured: googleStatus.configured,
      siteOrigin: googleStatus.siteOrigin,
      counts: googleStatus.counts,
      blocksWatchUrls: true,
    },
    unresolvedIssues,
    priorityRecommendations,
  };
}

