import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { getProviderRouteSlug } from '../src/constants/providerLogos.ts';
import {
  formatProviderDisplayName,
  DEFAULT_SITE_ORIGIN,
} from '../src/i18n/helpers.ts';
import {
  cleanSynopsis,
  classifyDuplicateTitles,
  classifyPosterUrl,
  classifySynopsis,
  detectDirtyText,
  generateSeoSummaryId,
  getStableDramaIdentity,
  hasStrictLegacyProviderIdSuffix,
  hasVerifiedSubIndoLabel,
  isCanonicalProviderDisambiguatedSlug,
  isLikelyIdSuffixTail,
  isPredominantlyEnglishDramaMetadata,
  normalizeSlug,
  RESERVED_DRAMA_SLUGS,
  resolveCanonicalDramaSlug,
  resolveFactualSynopsisFallback,
  truncateSynopsisAtSentenceBoundary,
  type DuplicateTitleCategory,
} from '../src/utils/seo.ts';
import { resolveGooglebotImageLoc } from '../server/sitemapService.ts';

const MAX_SLUG_LENGTH = 110;
const TEMP_SLUG_PREFIX = '__cleanup_tmp_';
const LEGACY_BRAND_SLUG_RE = /(?:molatv)/i;

export interface DramaCleanupInputRow {
  dramaId: string;
  provider: string;
  slug: string;
  title: string;
  description: string;
  cover: string;
  chapterCount: number;
  genres: string[];
  popularityScore: number;
  dramaJson: Record<string, unknown>;
  id?: string | number;
  externalId?: string;
}

export interface ReservedOccupiedSlug {
  dramaId?: string;
  provider?: string;
  slug: string;
}

export interface SlugRedirectMapping {
  dramaId: string;
  provider: string;
  oldSlug: string;
  newSlug: string;
  oldCanonicalUrl: string;
  newCanonicalUrl: string;
}

export interface SlugValidationConflict {
  dramaId: string;
  provider: string;
  oldSlug: string;
  targetSlug: string;
  reason: string;
}

export interface SlugPlanValidationResult {
  valid: boolean;
  conflicts: SlugValidationConflict[];
  totalFinalSlugs: number;
  duplicateCanonicalUrls: number;
}

export interface PlannedDramaUpdate {
  dramaId: string;
  provider: string;
  title: string;
  changedFields: string[];
  before: {
    slug: string;
    canonicalUrl: string;
    descriptionLength: number;
    wasDirty: boolean;
    cover: string;
    posterCategory: string;
  };
  after: {
    slug: string;
    canonicalUrl: string;
    description: string;
    cover: string;
    posterCategory: string;
    seoSummaryIdWordCount: number;
    needsManualReview: boolean;
    duplicateGroupId?: string;
    primaryCanonicalUrl?: string;
  };
  nextDramaJson: Record<string, unknown>;
}

export interface CatalogCleanupPlan {
  origin: string;
  scannedRows: number;
  plannedUpdatesCount: number;
  deletionsPlanned: 0;
  metrics: {
    before: {
      rawDirtyDescriptions: number;
      dirtyAfterSanitize: number;
      emptyCleanedDescriptions: number;
      shortCleanedDescriptions: number;
      duplicateCanonicalUrls: number;
      proxyOrInvalidPosters: number;
    };
    after: {
      dirtyDescriptionsRemaining: number;
      duplicateCanonicalUrls: number;
      seoSummariesAddedOrUpdated: number;
      needsManualReviewCount: number;
      proxyCoversUnwrapped: number;
      slugsDisambiguated: number;
    };
  };
  validation: SlugPlanValidationResult;
  redirectMappings: SlugRedirectMapping[];
  updates: PlannedDramaUpdate[];
}

export interface RunCatalogSeoCleanupOptions {
  apply?: boolean;
  limit?: number;
  origin?: string;
  verbose?: boolean;
}

export interface RunCatalogSeoCleanupResult extends CatalogCleanupPlan {
  mode: 'dry-run' | 'apply';
  appliedUpdatesCount: number;
  databaseEnabled: boolean;
  connectionVerified: boolean;
  schemaVerified: boolean;
}

export function loadCleanupEnvironment(): void {
  const cwdEnv = path.resolve(process.cwd(), '.env');
  if (fs.existsSync(cwdEnv)) {
    loadEnv({ path: cwdEnv, override: false });
  }
  const prodEnvPath = '/home/ubuntu/layardrama/.env';
  if (!(process.env.DATABASE_URL || '').trim() && fs.existsSync(prodEnvPath)) {
    loadEnv({ path: prodEnvPath, override: false });
  }
}

function normalizeStoredSlugLower(rawSlug: unknown): string {
  return String(rawSlug || '').trim().toLowerCase();
}

function isValidSlugSyntax(slug: string): boolean {
  return (
    Boolean(slug) &&
    slug.length >= 2 &&
    slug.length <= MAX_SLUG_LENGTH &&
    !slug.startsWith(TEMP_SLUG_PREFIX) &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) &&
    !RESERVED_DRAMA_SLUGS.has(slug) &&
    !LEGACY_BRAND_SLUG_RE.test(slug)
  );
}

function isPreservableExistingSlug(
  row: DramaCleanupInputRow,
  cleanTitle: string
): boolean {
  const norm = normalizeStoredSlugLower(row.slug);
  if (!isValidSlugSyntax(norm)) return false;
  if (hasStrictLegacyProviderIdSuffix(norm)) return false;

  const isCanonicalDisambig = isCanonicalProviderDisambiguatedSlug(norm, row.provider);
  if (!isCanonicalDisambig && isLikelyIdSuffixTail(norm, row.provider, row.dramaId)) {
    return false;
  }

  const baseFromTitle = normalizeSlug(cleanTitle, 80);
  if (!isCanonicalDisambig && baseFromTitle && !RESERVED_DRAMA_SLUGS.has(baseFromTitle)) {
    const resolved = resolveCanonicalDramaSlug({
      title: cleanTitle,
      slug: norm,
      bookId: row.dramaId,
      provider: row.provider,
    });
    return resolved === norm;
  }

  return isCanonicalDisambig || (!baseFromTitle && norm.startsWith('series-'));
}

export function buildBaseSlug(
  record: Pick<
    DramaCleanupInputRow,
    'dramaId' | 'provider' | 'slug' | 'title' | 'chapterCount' | 'dramaJson' | 'id' | 'externalId'
  >
): string {
  const cleanTitle = cleanSynopsis(record.title) || record.title.trim();
  const baseFromTitle = normalizeSlug(cleanTitle, 80);
  const identity = getStableDramaIdentity({
    id: record.id,
    dramaId: record.dramaId,
    provider: record.provider,
    title: cleanTitle,
    chapterCount: record.chapterCount,
    dramaJson: record.dramaJson,
    externalId: record.externalId,
  });

  if (baseFromTitle && !RESERVED_DRAMA_SLUGS.has(baseFromTitle) && !LEGACY_BRAND_SLUG_RE.test(baseFromTitle)) {
    return baseFromTitle;
  }

  return `series-${identity.providerSlug}-${identity.stableId}`.slice(0, MAX_SLUG_LENGTH);
}

export function buildDisambiguatedSlug(
  record: Pick<
    DramaCleanupInputRow,
    'dramaId' | 'provider' | 'slug' | 'title' | 'chapterCount' | 'dramaJson' | 'id' | 'externalId'
  >,
  occupiedSlugsLower: Set<string>,
  occupiedUrls?: Set<string>,
  origin = DEFAULT_SITE_ORIGIN
): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const cleanTitle = cleanSynopsis(record.title) || record.title.trim();
  const identity = getStableDramaIdentity({
    id: record.id,
    dramaId: record.dramaId,
    provider: record.provider,
    title: cleanTitle,
    chapterCount: record.chapterCount,
    dramaJson: record.dramaJson,
    externalId: record.externalId,
  });
  const provSlug = identity.providerSlug;
  const routeProvSlug = getProviderRouteSlug(record.provider);
  const rawBase = normalizeSlug(cleanTitle, 80);
  const baseSlug =
    rawBase && !RESERVED_DRAMA_SLUGS.has(rawBase) && !LEGACY_BRAND_SLUG_RE.test(rawBase)
      ? rawBase
      : 'series';

  const isFree = (slugCandidate: string): boolean => {
    if (!isValidSlugSyntax(slugCandidate)) return false;
    const lower = slugCandidate.toLowerCase();
    if (occupiedSlugsLower.has(lower)) return false;
    if (occupiedUrls) {
      const urlCandidate = `${cleanOrigin}/${routeProvSlug}/detail/${encodeURIComponent(lower)}`;
      if (occupiedUrls.has(urlCandidate)) return false;
    }
    return true;
  };

  const makeCandidate = (idToken: string): string => {
    const cleanToken = idToken.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 38) || 'item';
    const suffix = `-${provSlug}-${cleanToken}`;
    const maxBaseLen = Math.max(8, Math.min(72, MAX_SLUG_LENGTH - suffix.length));
    const trimmedBase = baseSlug.slice(0, maxBaseLen).replace(/-+$/g, '') || 'series';
    return `${trimmedBase}${suffix}`.slice(0, MAX_SLUG_LENGTH).replace(/-+$/g, '');
  };

  const primaryCandidate = makeCandidate(identity.stableId);
  if (isFree(primaryCandidate)) {
    return primaryCandidate;
  }

  // Deterministic secondary hash when identical external IDs or cross-row keys collide
  const shortHash = crypto
    .createHash('sha256')
    .update(`${record.provider}\0${record.dramaId}\0${identity.identityKey}`)
    .digest('hex')
    .slice(0, 6);
  const hashedCandidate = makeCandidate(`${identity.stableId.slice(0, 18)}${shortHash}`);
  if (isFree(hashedCandidate)) {
    return hashedCandidate;
  }

  for (let seq = 2; seq <= 25000; seq += 1) {
    const seqCandidate = makeCandidate(`${identity.stableId.slice(0, 14)}${shortHash}x${seq}`);
    if (isFree(seqCandidate)) {
      return seqCandidate;
    }
  }

  const finalHash = crypto
    .createHash('sha256')
    .update(`${record.provider}\0${record.dramaId}\0${identity.identityKey}\0${occupiedSlugsLower.size}`)
    .digest('hex')
    .slice(0, 12);
  return makeCandidate(finalHash);
}

function scoreRecordQuality(row: DramaCleanupInputRow): number {
  let score = 0;
  const cleanedDesc = cleanSynopsis(row.description || '');
  if (cleanedDesc.length >= 60) score += 40;
  else if (cleanedDesc.length > 0) score += 15;

  const hasSummary =
    typeof row.dramaJson?.seoSummaryId === 'string' &&
    row.dramaJson.seoSummaryId.trim().length >= 80;
  if (hasSummary) score += 10;

  const posterCat = classifyPosterUrl(row.cover || '');
  if (posterCat === 'valid') score += 25;
  else if (posterCat === 'api_proxy') score += 10;

  if (typeof row.chapterCount === 'number' && row.chapterCount > 0) {
    score += Math.min(20, Math.floor(row.chapterCount / 5));
  }
  if (row.provider && row.provider !== 'All Providers') score += 5;
  if (Array.isArray(row.genres) && row.genres.length > 0) score += 5;
  if (typeof row.popularityScore === 'number' && row.popularityScore > 0) {
    score += Math.min(15, Math.log10(row.popularityScore + 1) * 3);
  }
  const cleanTitle = cleanSynopsis(row.title) || row.title.trim();
  if (isPreservableExistingSlug(row, cleanTitle)) {
    const norm = normalizeStoredSlugLower(row.slug);
    const base = normalizeSlug(cleanTitle, 80);
    score += norm === base ? 10 : 6;
  }
  return score;
}

export function planUniqueSlugs(
  rows: DramaCleanupInputRow[],
  options?: {
    origin?: string;
    reservedOccupiedSlugs?: ReservedOccupiedSlug[];
  }
): {
  assignedSlugs: Map<number, string>;
  preservedCount: number;
  disambiguatedCount: number;
} {
  const origin = (options?.origin || DEFAULT_SITE_ORIGIN).replace(/\/+$/, '');
  const claimedSlugs = new Set<string>();
  const claimedUrls = new Set<string>();

  for (const res of options?.reservedOccupiedSlugs || []) {
    const norm = normalizeStoredSlugLower(res.slug);
    if (!norm) continue;
    claimedSlugs.add(norm);
    if (res.provider) {
      const provSlug = getProviderRouteSlug(res.provider);
      claimedUrls.add(`${origin}/${provSlug}/detail/${encodeURIComponent(norm)}`);
    }
  }

  const orderedIndices = rows
    .map((_, idx) => idx)
    .sort((a, b) => {
      const scoreDiff = scoreRecordQuality(rows[b]) - scoreRecordQuality(rows[a]);
      if (Math.abs(scoreDiff) > 1e-6) return scoreDiff;
      const popDiff = (rows[b].popularityScore || 0) - (rows[a].popularityScore || 0);
      if (popDiff !== 0) return popDiff;
      const provCmp = (rows[a].provider || '').localeCompare(rows[b].provider || '');
      if (provCmp !== 0) return provCmp;
      return (rows[a].dramaId || '').localeCompare(rows[b].dramaId || '');
    });

  const assignedSlugs = new Map<number, string>();
  let preservedCount = 0;
  let disambiguatedCount = 0;

  // Pass 1: Preserve already-valid, non-legacy, non-colliding slugs so unaffected items stay untouched
  for (const idx of orderedIndices) {
    const row = rows[idx];
    const cleanTitle = cleanSynopsis(row.title) || row.title.trim();
    if (!isPreservableExistingSlug(row, cleanTitle)) continue;
    const norm = normalizeStoredSlugLower(row.slug);
    const provSlug = getProviderRouteSlug(row.provider);
    const url = `${origin}/${provSlug}/detail/${encodeURIComponent(norm)}`;
    if (!claimedSlugs.has(norm) && !claimedUrls.has(url)) {
      claimedSlugs.add(norm);
      claimedUrls.add(url);
      assignedSlugs.set(idx, norm);
      preservedCount += 1;
    }
  }

  // Pass 2: Assign conflict-free slugs to legacy, invalid, empty, or colliding records
  for (const idx of orderedIndices) {
    if (assignedSlugs.has(idx)) continue;
    const row = rows[idx];
    const provSlug = getProviderRouteSlug(row.provider);
    const baseCandidate = buildBaseSlug(row);
    const baseUrl = `${origin}/${provSlug}/detail/${encodeURIComponent(baseCandidate)}`;

    let chosenSlug = baseCandidate;
    if (
      !isValidSlugSyntax(baseCandidate) ||
      claimedSlugs.has(baseCandidate.toLowerCase()) ||
      claimedUrls.has(baseUrl)
    ) {
      chosenSlug = buildDisambiguatedSlug(row, claimedSlugs, claimedUrls, origin);
      disambiguatedCount += 1;
    }

    const finalLower = chosenSlug.toLowerCase();
    const finalUrl = `${origin}/${provSlug}/detail/${encodeURIComponent(finalLower)}`;
    claimedSlugs.add(finalLower);
    claimedUrls.add(finalUrl);
    assignedSlugs.set(idx, finalLower);
  }

  return { assignedSlugs, preservedCount, disambiguatedCount };
}

export function buildSlugRedirectMap(plan: CatalogCleanupPlan): SlugRedirectMapping[] {
  const seen = new Set<string>();
  const mappings: SlugRedirectMapping[] = [];

  for (const u of plan.updates) {
    const oldSlug = normalizeStoredSlugLower(u.before.slug);
    const newSlug = normalizeStoredSlugLower(u.after.slug);
    if (!oldSlug || !newSlug || oldSlug === newSlug) continue;
    if (oldSlug.startsWith(TEMP_SLUG_PREFIX) || newSlug.startsWith(TEMP_SLUG_PREFIX)) continue;

    const dedupeKey = `${u.provider}\0${oldSlug}\0${newSlug}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const provSlug = getProviderRouteSlug(u.provider);
    mappings.push({
      dramaId: u.dramaId,
      provider: u.provider,
      oldSlug,
      newSlug,
      oldCanonicalUrl: `${plan.origin}/${provSlug}/detail/${encodeURIComponent(oldSlug)}`,
      newCanonicalUrl: u.after.canonicalUrl,
    });
  }

  return mappings;
}

export function validateSlugPlan(
  plan: CatalogCleanupPlan,
  options?: {
    allRows?: Array<{ dramaId: string; provider: string; slug: string; title?: string }>;
    reservedOccupiedSlugs?: ReservedOccupiedSlug[];
  }
): SlugPlanValidationResult {
  const conflicts: SlugValidationConflict[] = [];
  const origin = plan.origin.replace(/\/+$/, '');
  const updateByKey = new Map<string, PlannedDramaUpdate>();
  for (const u of plan.updates) {
    updateByKey.set(`${u.provider}\0${u.dramaId}`, u);
  }

  const finalSlugOwner = new Map<string, string>();
  const finalCanonicalUrls = new Map<string, number>();

  for (const res of options?.reservedOccupiedSlugs || []) {
    const normSlug = normalizeStoredSlugLower(res.slug);
    if (!normSlug) continue;
    const owner = `reserved:${res.provider || 'unknown'}:${res.dramaId || normSlug}`;
    if (finalSlugOwner.has(normSlug)) {
      conflicts.push({
        dramaId: String(res.dramaId || ''),
        provider: String(res.provider || ''),
        oldSlug: normSlug,
        targetSlug: normSlug,
        reason: `reserved_slug_already_duplicate:${finalSlugOwner.get(normSlug)}`,
      });
    } else {
      finalSlugOwner.set(normSlug, owner);
    }
  }

  const rowsToCheck =
    options?.allRows && options.allRows.length > 0
      ? options.allRows
      : plan.updates.map((u) => ({
          dramaId: u.dramaId,
          provider: u.provider,
          slug: u.before.slug,
          title: u.title,
        }));

  for (const r of rowsToCheck) {
    const key = `${r.provider}\0${r.dramaId}`;
    const planned = updateByKey.get(key);
    const rawTarget = planned ? planned.after.slug : r.slug;
    const targetSlug = String(rawTarget || '').trim();
    const normSlug = targetSlug.toLowerCase();
    const provSlug = getProviderRouteSlug(r.provider);
    const canonicalUrl = `${origin}/${provSlug}/detail/${encodeURIComponent(normSlug)}`;

    if (planned) {
      if (!targetSlug) {
        conflicts.push({
          dramaId: r.dramaId,
          provider: r.provider,
          oldSlug: planned.before.slug,
          targetSlug,
          reason: 'empty_slug',
        });
        continue;
      }
      if (targetSlug !== normSlug || /[\s]/.test(targetSlug) || /-+$/.test(targetSlug)) {
        conflicts.push({
          dramaId: r.dramaId,
          provider: r.provider,
          oldSlug: planned.before.slug,
          targetSlug,
          reason: 'non_normalized_slug_format',
        });
      }
      if (normSlug.length > MAX_SLUG_LENGTH) {
        conflicts.push({
          dramaId: r.dramaId,
          provider: r.provider,
          oldSlug: planned.before.slug,
          targetSlug: normSlug,
          reason: `slug_exceeds_max_length_${MAX_SLUG_LENGTH}`,
        });
      }
      if (normSlug.startsWith(TEMP_SLUG_PREFIX)) {
        conflicts.push({
          dramaId: r.dramaId,
          provider: r.provider,
          oldSlug: planned.before.slug,
          targetSlug: normSlug,
          reason: 'temporary_slug_not_allowed_in_final_plan',
        });
      }
      if (RESERVED_DRAMA_SLUGS.has(normSlug)) {
        conflicts.push({
          dramaId: r.dramaId,
          provider: r.provider,
          oldSlug: planned.before.slug,
          targetSlug: normSlug,
          reason: 'reserved_route_slug_forbidden',
        });
      }
    }

    const existingOwner = finalSlugOwner.get(normSlug);
    if (existingOwner && existingOwner !== key) {
      conflicts.push({
        dramaId: r.dramaId,
        provider: r.provider,
        oldSlug: String(r.slug || ''),
        targetSlug: normSlug,
        reason: `slug_collision_with_${existingOwner}`,
      });
    } else {
      finalSlugOwner.set(normSlug, key);
    }

    if (planned || (r.title && r.title.trim() && !['LK21', 'LOOKSERIES'].includes(r.provider.toUpperCase()))) {
      finalCanonicalUrls.set(canonicalUrl, (finalCanonicalUrls.get(canonicalUrl) || 0) + 1);
    }
  }

  let duplicateCanonicalUrls = 0;
  for (const [url, count] of finalCanonicalUrls.entries()) {
    if (count > 1) {
      duplicateCanonicalUrls += count - 1;
      conflicts.push({
        dramaId: '',
        provider: '',
        oldSlug: '',
        targetSlug: url,
        reason: `duplicate_canonical_url_count_${count}`,
      });
    }
  }

  return {
    valid: conflicts.length === 0 && duplicateCanonicalUrls === 0,
    conflicts,
    totalFinalSlugs: finalSlugOwner.size,
    duplicateCanonicalUrls,
  };
}

export function planCatalogSeoCleanup(
  rows: DramaCleanupInputRow[],
  options?: {
    origin?: string;
    limit?: number;
    reservedOccupiedSlugs?: ReservedOccupiedSlug[];
  }
): CatalogCleanupPlan {
  const origin = (options?.origin || DEFAULT_SITE_ORIGIN).replace(/\/+$/, '');
  const hasExplicitLimit =
    typeof options?.limit === 'number' &&
    Number.isFinite(options.limit) &&
    options.limit > 0 &&
    Math.floor(options.limit) < rows.length;
  const limit = hasExplicitLimit ? Math.floor(options!.limit!) : rows.length;

  let rawDirtyDescriptions = 0;
  let dirtyAfterSanitize = 0;
  let emptyCleanedDescriptions = 0;
  let shortCleanedDescriptions = 0;
  let proxyOrInvalidPosters = 0;

  const beforeCanonicalCounts = new Map<string, number>();
  const duplicateInput = rows.map((row) => {
    const cleanTitle = cleanSynopsis(row.title) || row.title.trim();
    const resolvedSlug = resolveCanonicalDramaSlug({
      title: cleanTitle,
      slug: row.slug,
      bookId: row.dramaId,
      provider: row.provider,
    });
    const provSlug = getProviderRouteSlug(row.provider);
    const canonicalUrl = `${origin}/${provSlug}/detail/${encodeURIComponent(resolvedSlug)}`;
    beforeCanonicalCounts.set(canonicalUrl, (beforeCanonicalCounts.get(canonicalUrl) || 0) + 1);
    return {
      dramaId: row.dramaId,
      provider: row.provider,
      title: cleanTitle || row.title,
      slug: resolvedSlug,
      canonicalUrl,
      chapterCount: row.chapterCount,
      description: row.description,
      cover: row.cover,
      popularityScore: row.popularityScore,
    };
  });

  let beforeDupCanonical = 0;
  for (const cnt of beforeCanonicalCounts.values()) {
    if (cnt > 1) beforeDupCanonical += cnt - 1;
  }

  const dupReport = classifyDuplicateTitles(duplicateInput, origin);
  const SAME_WORK_MERGE_CATEGORIES = new Set<DuplicateTitleCategory>([
    'identical_duplicate',
    'same_drama_diff_provider',
    'same_drama_diff_slug',
  ]);
  const dupLookup = new Map<
    string,
    {
      duplicateGroupId: string;
      category: DuplicateTitleCategory;
      primaryCanonicalUrl: string;
      primaryRecordId: string;
      selectionReason: string;
      isAlias: boolean;
    }
  >();
  for (const grp of dupReport.groups) {
    const pKey = `${grp.primaryRecord.provider}:${grp.primaryRecord.dramaId}`;
    dupLookup.set(pKey, {
      duplicateGroupId: grp.duplicateGroupId,
      category: grp.category,
      primaryCanonicalUrl: grp.keptUrl,
      primaryRecordId: `${grp.primaryRecord.provider}:${grp.primaryRecord.dramaId}`,
      selectionReason: grp.selectionReason,
      isAlias: false,
    });
    for (const alias of grp.aliasRecords) {
      const aKey = `${alias.provider}:${alias.dramaId}`;
      if (!dupLookup.has(aKey)) {
        dupLookup.set(aKey, {
          duplicateGroupId: grp.duplicateGroupId,
          category: grp.category,
          primaryCanonicalUrl: grp.keptUrl,
          primaryRecordId: `${grp.primaryRecord.provider}:${grp.primaryRecord.dramaId}`,
          selectionReason: grp.selectionReason,
          isAlias: true,
        });
      }
    }
  }

  const { assignedSlugs } = planUniqueSlugs(rows, {
    origin,
    reservedOccupiedSlugs: options?.reservedOccupiedSlugs,
  });

  const candidateUpdates: PlannedDramaUpdate[] = [];
  let afterDirtyRemaining = 0;
  let seoSummariesAddedOrUpdated = 0;
  let needsManualReviewCount = 0;
  let proxyCoversUnwrapped = 0;
  let slugsDisambiguated = 0;
  const afterCanonicalUrls = new Set<string>();
  let afterDupCanonical = 0;

  for (let idx = 0; idx < rows.length; idx++) {
    const row = rows[idx];
    const rawDesc = (row.description || '').trim();
    const rawDirty = rawDesc ? detectDirtyText(rawDesc).dirty : false;
    if (rawDirty) rawDirtyDescriptions += 1;

    const synClass = classifySynopsis(rawDesc);
    const cleanedDesc = synClass.cleaned;
    const afterDirty = cleanedDesc ? detectDirtyText(cleanedDesc).dirty : false;
    if (afterDirty) {
      dirtyAfterSanitize += 1;
      afterDirtyRemaining += 1;
    }
    if (!cleanedDesc) {
      emptyCleanedDescriptions += 1;
    } else if (cleanedDesc.length < 60) {
      shortCleanedDescriptions += 1;
    }

    const cleanTitle = cleanSynopsis(row.title) || row.title.trim();
    const provSlug = getProviderRouteSlug(row.provider);
    const currentSlug = resolveCanonicalDramaSlug({
      title: cleanTitle,
      slug: row.slug,
      bookId: row.dramaId,
      provider: row.provider,
    });
    const currentCanonicalUrl = `${origin}/${provSlug}/detail/${encodeURIComponent(currentSlug)}`;
    const targetSlug = assignedSlugs.get(idx) || currentSlug;
    const targetCanonicalUrl = `${origin}/${provSlug}/detail/${encodeURIComponent(targetSlug)}`;

    if (afterCanonicalUrls.has(targetCanonicalUrl)) {
      afterDupCanonical += 1;
    }
    afterCanonicalUrls.add(targetCanonicalUrl);

    const posterBeforeCat = classifyPosterUrl(row.cover || '');
    if (posterBeforeCat !== 'valid' && posterBeforeCat !== 'duplicate_poster') {
      proxyOrInvalidPosters += 1;
    }

    const rawCoverTrimmed = (row.cover || '').trim();
    let nextCover = rawCoverTrimmed;
    let posterAfterCat = posterBeforeCat;
    if (posterBeforeCat === 'api_proxy') {
      const unwrapped = resolveGooglebotImageLoc(nextCover);
      if (unwrapped && classifyPosterUrl(unwrapped) === 'valid') {
        nextCover = unwrapped;
        posterAfterCat = 'valid';
      }
    }

    const existingJson =
      row.dramaJson && typeof row.dramaJson === 'object' ? { ...row.dramaJson } : {};
    const existingYear =
      typeof existingJson.year === 'string' || typeof existingJson.year === 'number'
        ? existingJson.year
        : undefined;
    const existingArea =
      typeof existingJson.area === 'string' ? existingJson.area : undefined;
    const existingStatus =
      typeof existingJson.status === 'string' ? existingJson.status : undefined;
    const verifiedSubIndo = hasVerifiedSubIndoLabel({
      hasSubIndo: typeof existingJson.hasSubIndo === 'boolean' ? existingJson.hasSubIndo : undefined,
      title: cleanTitle,
      tags: row.genres,
    });

    const fallbackCheck = resolveFactualSynopsisFallback({
      title: cleanTitle,
      rawDescription: rawDesc,
      providerName: row.provider,
      tags: row.genres,
      episodeCount: row.chapterCount,
      year: existingYear,
      area: existingArea,
      status: existingStatus,
      lang: 'id',
    });

    const existingSeoSummary =
      typeof existingJson.seoSummaryId === 'string' ? existingJson.seoSummaryId.trim() : '';
    const needsManualReview = fallbackCheck.needsManualReview && synClass.needsManualReview;
    if (needsManualReview) needsManualReviewCount += 1;

    const canGenerateFactualSummary =
      Boolean(cleanTitle) && (!fallbackCheck.needsManualReview || synClass.cleaned.length >= 25);
    const needsIdSummary =
      canGenerateFactualSummary &&
      (synClass.category !== 'validSynopsis' ||
        isPredominantlyEnglishDramaMetadata({
          title: cleanTitle,
          description: cleanedDesc,
          tags: row.genres,
        }) ||
        !existingSeoSummary ||
        detectDirtyText(existingSeoSummary).dirty);

    let nextSeoSummary = canGenerateFactualSummary ? existingSeoSummary : '';
    if (needsIdSummary && cleanTitle) {
      const summaryObj = generateSeoSummaryId({
        title: cleanTitle,
        slug: targetSlug,
        providerName: row.provider,
        description: cleanedDesc,
        genres: row.genres,
        episodeCount: Math.max(1, row.chapterCount || 1),
        status: existingStatus,
        year: existingYear,
        area: existingArea,
        isMovie: false,
        hasVerifiedSubIndo:
          typeof existingJson.hasSubIndo === 'boolean' ? existingJson.hasSubIndo : verifiedSubIndo ? true : undefined,
      });
      nextSeoSummary = summaryObj.paragraphs.join('\n\n').trim();
    }
    const seoSummaryIdWordCount = nextSeoSummary
      ? nextSeoSummary.split(/\s+/).filter(Boolean).length
      : 0;

    const dupInfo = dupLookup.get(`${row.provider}:${row.dramaId}`);
    const allowMergeRedirect = Boolean(
      dupInfo &&
        dupInfo.isAlias &&
        SAME_WORK_MERGE_CATEGORIES.has(dupInfo.category) &&
        dupInfo.primaryCanonicalUrl !== targetCanonicalUrl
    );
    const needsDisambiguator = Boolean(
      dupInfo &&
        (dupInfo.category === 'distinct_same_title' || dupInfo.category === 'title_variant')
    );
    const existingDisambig =
      typeof existingJson.seoDisambiguator === 'string'
        ? existingJson.seoDisambiguator.trim()
        : '';
    const computedDisambig = needsDisambiguator
      ? existingDisambig ||
        [
          formatProviderDisplayName(row.provider),
          row.chapterCount > 1 ? `${Math.floor(row.chapterCount)} Ep` : '',
          existingYear ? String(existingYear) : '',
        ]
          .filter(Boolean)
          .join(' • ')
      : existingDisambig;

    const changedFields: string[] = [];
    const normRowSlug = normalizeStoredSlugLower(row.slug);
    const slugChanged = targetSlug !== normRowSlug;
    const descChanged =
      cleanedDesc !== rawDesc && (rawDirty || cleanedDesc.length > 0 || rawDesc.length > 0);
    const coverChanged = nextCover !== rawCoverTrimmed;
    const summaryChanged = Boolean(nextSeoSummary !== existingSeoSummary && (nextSeoSummary || existingSeoSummary));
    const disambigChanged = Boolean(computedDisambig && computedDisambig !== existingDisambig);
    const reviewFlagChanged = Boolean(existingJson.synopsisNeedsReview) !== needsManualReview;

    if (slugChanged) changedFields.push('slug');
    if (descChanged) changedFields.push('description');
    if (coverChanged) changedFields.push('cover');
    if (summaryChanged) changedFields.push('seoSummaryId');
    if (existingJson.posterStatus !== posterAfterCat) {
      changedFields.push('posterStatus');
    }
    if (dupInfo && (existingJson.duplicateGroupId !== dupInfo.duplicateGroupId || existingJson.duplicateCategory !== dupInfo.category)) {
      changedFields.push('duplicateGroupId');
    }
    if (disambigChanged) changedFields.push('seoDisambiguator');
    if (reviewFlagChanged && (needsManualReview || typeof existingJson.synopsisNeedsReview === 'boolean')) {
      changedFields.push('synopsisNeedsReview');
    }

    if (changedFields.length > 0) {
      const existingPrevSlugs = Array.isArray(existingJson.previousSlugs)
        ? existingJson.previousSlugs
            .map((s) => normalizeStoredSlugLower(s))
            .filter((s) => s && !s.startsWith(TEMP_SLUG_PREFIX) && s !== targetSlug)
        : [];
      const nextPreviousSlugs =
        slugChanged && normRowSlug && !normRowSlug.startsWith(TEMP_SLUG_PREFIX)
          ? Array.from(new Set([...existingPrevSlugs, normRowSlug])).slice(-10)
          : existingPrevSlugs;

      const nextJson: Record<string, unknown> = {
        ...existingJson,
        slug: targetSlug,
        description: cleanedDesc,
        cover: nextCover,
        posterStatus: posterAfterCat,
        synopsisNeedsReview: needsManualReview,
        canonicalTarget: targetCanonicalUrl,
      };
      if (nextPreviousSlugs.length > 0) {
        nextJson.previousSlugs = nextPreviousSlugs;
      }
      if (
        rawDesc &&
        cleanedDesc !== rawDesc &&
        typeof existingJson.rawDescriptionBackup !== 'string'
      ) {
        nextJson.rawDescriptionBackup = rawDesc;
      }
      if (
        coverChanged &&
        rawCoverTrimmed &&
        typeof existingJson.rawCoverBackup !== 'string'
      ) {
        nextJson.rawCoverBackup = rawCoverTrimmed;
      }
      if (
        (coverChanged || posterBeforeCat !== posterAfterCat) &&
        typeof existingJson.previousPosterStatus !== 'string'
      ) {
        nextJson.previousPosterStatus = posterBeforeCat;
      }
      if (nextSeoSummary) {
        nextJson.seoSummaryId = nextSeoSummary;
      } else {
        delete nextJson.seoSummaryId;
      }
      if (computedDisambig) {
        nextJson.seoDisambiguator = computedDisambig;
      }
      if (dupInfo) {
        nextJson.duplicateGroupId = dupInfo.duplicateGroupId;
        nextJson.duplicateCategory = dupInfo.category;
        nextJson.primaryRecordId = dupInfo.primaryRecordId;
        nextJson.selectionReason = dupInfo.selectionReason;
        if (allowMergeRedirect) {
          nextJson.primaryCanonicalUrl = dupInfo.primaryCanonicalUrl;
          nextJson.redirectTarget = dupInfo.primaryCanonicalUrl;
        } else {
          delete nextJson.primaryCanonicalUrl;
          delete nextJson.redirectTarget;
        }
      }

      candidateUpdates.push({
        dramaId: row.dramaId,
        provider: row.provider,
        title: cleanTitle || row.title,
        changedFields,
        before: {
          slug: row.slug,
          canonicalUrl: currentCanonicalUrl,
          descriptionLength: rawDesc.length,
          wasDirty: rawDirty,
          cover: row.cover,
          posterCategory: posterBeforeCat,
        },
        after: {
          slug: targetSlug,
          canonicalUrl: targetCanonicalUrl,
          description: cleanedDesc,
          cover: nextCover,
          posterCategory: posterAfterCat,
          seoSummaryIdWordCount,
          needsManualReview,
          ...(dupInfo ? { duplicateGroupId: dupInfo.duplicateGroupId } : {}),
          ...(allowMergeRedirect && dupInfo ? { primaryCanonicalUrl: dupInfo.primaryCanonicalUrl } : {}),
        },
        nextDramaJson: nextJson,
      });
    }
  }

  let updates: PlannedDramaUpdate[] = candidateUpdates;
  if (hasExplicitLimit && candidateUpdates.length > limit) {
    // Include swap cycles / slug-dependency chains atomically so --limit never creates slug collisions
    const updateByKey = new Map<string, PlannedDramaUpdate>();
    const updateByBeforeSlug = new Map<string, PlannedDramaUpdate>();
    for (const u of candidateUpdates) {
      const k = `${u.provider}\0${u.dramaId}`;
      updateByKey.set(k, u);
      if (normalizeStoredSlugLower(u.before.slug) !== normalizeStoredSlugLower(u.after.slug)) {
        updateByBeforeSlug.set(normalizeStoredSlugLower(u.before.slug), u);
      }
    }

    const rowPriority = new Map<string, number>();
    for (const row of rows) {
      const impressions = Number(row.dramaJson?.gscImpressions) || 0;
      const dirtyBonus = detectDirtyText(row.description || '').dirty ? 500 : 0;
      rowPriority.set(
        `${row.provider}\0${row.dramaId}`,
        scoreRecordQuality(row) + dirtyBonus + Math.min(200, Math.floor(impressions / 10))
      );
    }

    const orderedCandidates = [...candidateUpdates].sort((a, b) => {
      const aSlug = a.changedFields.includes('slug') ? 1000 : 0;
      const bSlug = b.changedFields.includes('slug') ? 1000 : 0;
      if (aSlug !== bSlug) return bSlug - aSlug;
      return (
        (rowPriority.get(`${b.provider}\0${b.dramaId}`) || 0) -
        (rowPriority.get(`${a.provider}\0${a.dramaId}`) || 0)
      );
    });

    const selectedKeys = new Set<string>();
    const selected: PlannedDramaUpdate[] = [];
    for (const cand of orderedCandidates) {
      const rootKey = `${cand.provider}\0${cand.dramaId}`;
      if (selectedKeys.has(rootKey)) continue;

      const closure: PlannedDramaUpdate[] = [];
      const closureKeys = new Set<string>();
      const queue: PlannedDramaUpdate[] = [cand];
      while (queue.length > 0) {
        const cur = queue.shift()!;
        const ck = `${cur.provider}\0${cur.dramaId}`;
        if (selectedKeys.has(ck) || closureKeys.has(ck)) continue;
        closureKeys.add(ck);
        closure.push(cur);
        const curBefore = normalizeStoredSlugLower(cur.before.slug);
        const curAfter = normalizeStoredSlugLower(cur.after.slug);
        if (curBefore !== curAfter) {
          const holder = updateByBeforeSlug.get(curAfter);
          if (holder) queue.push(holder);
        }
      }
      if (selected.length === 0 || selected.length + closure.length <= limit) {
        for (const item of closure) {
          const ik = `${item.provider}\0${item.dramaId}`;
          if (!selectedKeys.has(ik)) {
            selectedKeys.add(ik);
            selected.push(item);
          }
        }
      }
      if (selected.length >= limit) break;
    }
    updates = selected;
  }

  for (const u of updates) {
    if (u.changedFields.includes('slug')) slugsDisambiguated += 1;
    if (u.changedFields.includes('cover')) proxyCoversUnwrapped += 1;
    if (u.changedFields.includes('seoSummaryId')) seoSummariesAddedOrUpdated += 1;
  }

  const basePlan: CatalogCleanupPlan = {
    origin,
    scannedRows: rows.length,
    plannedUpdatesCount: updates.length,
    deletionsPlanned: 0,
    metrics: {
      before: {
        rawDirtyDescriptions,
        dirtyAfterSanitize,
        emptyCleanedDescriptions,
        shortCleanedDescriptions,
        duplicateCanonicalUrls: beforeDupCanonical,
        proxyOrInvalidPosters,
      },
      after: {
        dirtyDescriptionsRemaining: afterDirtyRemaining,
        duplicateCanonicalUrls: afterDupCanonical,
        seoSummariesAddedOrUpdated,
        needsManualReviewCount,
        proxyCoversUnwrapped,
        slugsDisambiguated,
      },
    },
    validation: {
      valid: true,
      conflicts: [],
      totalFinalSlugs: rows.length,
      duplicateCanonicalUrls: 0,
    },
    redirectMappings: [],
    updates,
  };

  basePlan.redirectMappings = buildSlugRedirectMap(basePlan);
  basePlan.validation = validateSlugPlan(basePlan, {
    allRows: rows.map((r) => ({
      dramaId: r.dramaId,
      provider: r.provider,
      slug: r.slug,
      title: r.title,
    })),
    reservedOccupiedSlugs: options?.reservedOccupiedSlugs,
  });
  basePlan.metrics.after.duplicateCanonicalUrls = basePlan.validation.duplicateCanonicalUrls;

  return basePlan;
}

export async function applySlugPlan(
  plan: CatalogCleanupPlan,
  activePool: {
    query: (sql: string, params?: unknown[]) => Promise<{ rows?: unknown[] }>;
    connect?: () => Promise<{
      query: (sql: string, params?: unknown[]) => Promise<unknown>;
      release: () => void;
    }>;
  },
  options?: {
    sanitizeError?: (err: unknown) => string;
    allRows?: Array<{ dramaId: string; provider: string; slug: string; title?: string }>;
    reservedOccupiedSlugs?: ReservedOccupiedSlug[];
  }
): Promise<{ appliedUpdatesCount: number; redirectMappings: SlugRedirectMapping[] }> {
  const sanitizeErr =
    options?.sanitizeError ||
    ((err: unknown) => (err instanceof Error ? err.message : String(err)));

  const preflight =
    options?.allRows || options?.reservedOccupiedSlugs
      ? validateSlugPlan(plan, {
          allRows: options.allRows,
          reservedOccupiedSlugs: options.reservedOccupiedSlugs,
        })
      : plan.validation;

  if (!preflight.valid) {
    const sample = preflight.conflicts
      .slice(0, 5)
      .map((c) => `[${c.provider}:${c.dramaId}] ${c.oldSlug} -> ${c.targetSlug} (${c.reason})`)
      .join('; ');
    throw new Error(
      `Cleanup preflight validation failed with ${preflight.conflicts.length} conflict(s): ${sample}`
    );
  }

  if (plan.updates.length === 0) {
    return { appliedUpdatesCount: 0, redirectMappings: plan.redirectMappings };
  }

  const hasConnect = typeof activePool.connect === 'function';
  const client = hasConnect ? await activePool.connect!() : null;
  const runQuery = client
    ? client.query.bind(client)
    : activePool.query.bind(activePool);

  const occupiedSlugs = new Set<string>();
  for (const res of options?.reservedOccupiedSlugs || []) {
    const n = normalizeStoredSlugLower(res.slug);
    if (n) occupiedSlugs.add(n);
  }
  for (const r of options?.allRows || []) {
    const n = normalizeStoredSlugLower(r.slug);
    if (n) occupiedSlugs.add(n);
  }
  for (const u of plan.updates) {
    occupiedSlugs.add(normalizeStoredSlugLower(u.before.slug));
    occupiedSlugs.add(normalizeStoredSlugLower(u.after.slug));
  }

  const slugUpdates = plan.updates.filter(
    (u) => normalizeStoredSlugLower(u.before.slug) !== normalizeStoredSlugLower(u.after.slug)
  );
  const usedTempSlugs = new Set<string>();
  const stagedSlugs = new Map<string, string>();
  for (let i = 0; i < slugUpdates.length; i += 1) {
    const u = slugUpdates[i];
    const safeIdToken =
      String(u.dramaId || 'id')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '')
        .slice(0, 16) || 'id';
    const baseHash = crypto
      .createHash('sha256')
      .update(`${u.provider}\0${u.dramaId}\0${u.after.slug}\0${i}`)
      .digest('hex')
      .slice(0, 12);
    let candidate = `${TEMP_SLUG_PREFIX}${safeIdToken}_${baseHash}`.slice(0, MAX_SLUG_LENGTH);
    let bump = 0;
    while (occupiedSlugs.has(candidate) || usedTempSlugs.has(candidate)) {
      bump += 1;
      candidate = `${TEMP_SLUG_PREFIX}${safeIdToken}_${baseHash}_${bump}`.slice(0, MAX_SLUG_LENGTH);
    }
    usedTempSlugs.add(candidate);
    stagedSlugs.set(`${u.provider}\0${u.dramaId}`, candidate);
  }

  let appliedUpdatesCount = 0;
  try {
    if (client) await runQuery('BEGIN');

    // Phase 1: Move every slug-changing row to a deterministic staging slug inside the same transaction
    for (const u of slugUpdates) {
      const tmpSlug = stagedSlugs.get(`${u.provider}\0${u.dramaId}`)!;
      await runQuery(
        `UPDATE drama_catalog
         SET slug = $3,
             updated_at = NOW()
         WHERE drama_id = $1 AND provider = $2`,
        [u.dramaId, u.provider, tmpSlug]
      );
    }

    // Phase 2: Write validated final slugs + metadata updates inside the same transaction
    for (const u of plan.updates) {
      await runQuery(
        `UPDATE drama_catalog
         SET slug = $3,
             description = $4,
             cover = $5,
             drama_json = $6::jsonb,
             updated_at = NOW()
         WHERE drama_id = $1 AND provider = $2`,
        [
          u.dramaId,
          u.provider,
          u.after.slug.slice(0, MAX_SLUG_LENGTH),
          truncateSynopsisAtSentenceBoundary(u.after.description, 1200),
          u.after.cover.slice(0, 1000),
          JSON.stringify(u.nextDramaJson),
        ]
      );
      appliedUpdatesCount += 1;
    }

    if (client) await runQuery('COMMIT');
    return { appliedUpdatesCount, redirectMappings: plan.redirectMappings };
  } catch (err) {
    if (client) {
      await runQuery('ROLLBACK').catch(() => {});
    }
    throw new Error(`Cleanup apply aborted: ${sanitizeErr(err)}`);
  } finally {
    if (client && typeof client.release === 'function') {
      client.release();
    }
  }
}

export async function runCatalogSeoCleanup(
  options: RunCatalogSeoCleanupOptions = {}
): Promise<RunCatalogSeoCleanupResult> {
  loadCleanupEnvironment();
  const apply = Boolean(options.apply);
  const {
    bumpSitemapCatalogVersion,
    getDatabasePool,
    sanitizeDbErrorMessage,
    verifyDatabaseConnection,
  } = await import('../server/db.ts');
  const { resolveSiteOrigin } = await import('../server/googleIndexing.ts');

  const origin = resolveSiteOrigin(options.origin);
  const dbStatus = await verifyDatabaseConnection({ allowSchemaCreation: false });
  if (!dbStatus.enabled) {
    throw new Error(
      `Database verification failed: ${sanitizeDbErrorMessage(dbStatus.reason || 'Database unavailable')}`
    );
  }

  const activePool = getDatabasePool();
  if (!activePool) {
    throw new Error('Database pool is unavailable.');
  }

  // Reserve EVERY existing slug across the entire drama_catalog table (including blank-title / LK21 / LookSeries)
  const allSlugRes = await activePool.query<{
    drama_id: string;
    provider: string;
    slug: string;
    title: string | null;
  }>(`SELECT drama_id, provider, slug, title FROM drama_catalog`);

  const selectRes = await activePool.query<{
    drama_id: string;
    provider: string;
    slug: string;
    title: string;
    description: string | null;
    cover: string | null;
    chapter_count: number | null;
    genres: string[] | null;
    popularity_score: number | null;
    drama_json: Record<string, unknown> | null;
  }>(
    `SELECT drama_id, provider, slug, title, description, cover, chapter_count, genres, popularity_score, drama_json
     FROM drama_catalog
     WHERE UPPER(provider) NOT IN ('LK21', 'LOOKSERIES')
       AND COALESCE(TRIM(title), '') <> ''
     ORDER BY popularity_score DESC, updated_at DESC`
  );

  const rows: DramaCleanupInputRow[] = (selectRes.rows || [])
    .filter(
      (r) =>
        !['LK21', 'LOOKSERIES'].includes(String(r.provider || '').toUpperCase()) &&
        String(r.title || '').trim().length > 0
    )
    .map((r) => ({
      dramaId: String(r.drama_id || ''),
      provider: String(r.provider || 'DramaBoxV2'),
      slug: String(r.slug || ''),
      title: String(r.title || ''),
      description: String(r.description || ''),
      cover: String(r.cover || ''),
      chapterCount: Number(r.chapter_count) || 0,
      genres: Array.isArray(r.genres) ? r.genres : [],
      popularityScore: Number(r.popularity_score) || 0,
      dramaJson:
        r.drama_json && typeof r.drama_json === 'object' ? r.drama_json : {},
    }));

  const editableKeys = new Set(rows.map((r) => `${r.provider}\0${r.dramaId}`));
  const reservedOccupiedSlugs: ReservedOccupiedSlug[] = (allSlugRes.rows || [])
    .filter((r) => !editableKeys.has(`${String(r.provider || '')}\0${String(r.drama_id || '')}`))
    .map((r) => ({
      dramaId: String(r.drama_id || ''),
      provider: String(r.provider || ''),
      slug: String(r.slug || ''),
    }));

  const plan = planCatalogSeoCleanup(rows, {
    origin,
    limit: options.limit,
    reservedOccupiedSlugs,
  });

  if (!plan.validation.valid) {
    const sample = plan.validation.conflicts
      .slice(0, 5)
      .map((c) => `[${c.provider}:${c.dramaId}] ${c.oldSlug} -> ${c.targetSlug} (${c.reason})`)
      .join('; ');
    throw new Error(
      `Cleanup preflight validation failed with ${plan.validation.conflicts.length} conflict(s): ${sample}`
    );
  }

  let appliedUpdatesCount = 0;
  if (apply && plan.updates.length > 0) {
    const applied = await applySlugPlan(plan, activePool as never, {
      sanitizeError: sanitizeDbErrorMessage,
      allRows: rows.map((r) => ({
        dramaId: r.dramaId,
        provider: r.provider,
        slug: r.slug,
        title: r.title,
      })),
      reservedOccupiedSlugs,
    });
    appliedUpdatesCount = applied.appliedUpdatesCount;
    if (appliedUpdatesCount > 0) {
      bumpSitemapCatalogVersion();
    }
  }

  return {
    ...plan,
    mode: apply ? 'apply' : 'dry-run',
    appliedUpdatesCount,
    databaseEnabled: dbStatus.enabled,
    connectionVerified: dbStatus.connectionVerified,
    schemaVerified: dbStatus.schemaVerified,
  };
}

function parseCliLimit(args: string[]): number | undefined {
  const idx = args.indexOf('--limit');
  if (idx !== -1 && args[idx + 1]) {
    const parsed = Number(args[idx + 1]);
    if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
  }
  const eqArg = args.find((a) => a.startsWith('--limit='));
  if (eqArg) {
    const parsed = Number(eqArg.split('=')[1]);
    if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
  }
  return undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const asJson = args.includes('--json');
  const limit = parseCliLimit(args);

  loadCleanupEnvironment();
  const [{ getDatabasePool, sanitizeDbErrorMessage }] = await Promise.all([
    import('../server/db.ts'),
  ]);

  try {
    const result = await runCatalogSeoCleanup({ apply, limit });
    if (asJson) {
      console.log(
        JSON.stringify(
          {
            ...result,
            redirectMappings: result.redirectMappings.slice(0, 20),
            updates: result.updates.slice(0, 10),
          },
          null,
          2
        )
      );
    } else {
      console.log(`=== LayarDrama Safe Catalog SEO Cleanup (${result.mode.toUpperCase()}) ===`);
      console.log(`Origin             : ${result.origin}`);
      console.log(
        `Database verified  : ${result.databaseEnabled} (conn=${result.connectionVerified}, schema=${result.schemaVerified})`
      );
      console.log(`Scanned rows       : ${result.scannedRows}`);
      console.log(`Planned updates    : ${result.plannedUpdatesCount}`);
      console.log(`Applied updates    : ${result.appliedUpdatesCount}`);
      console.log(`Redirect mappings  : ${result.redirectMappings.length}`);
      console.log(
        `Preflight valid    : ${result.validation.valid} (conflicts=${result.validation.conflicts.length}, finalCanonicalDup=${result.validation.duplicateCanonicalUrls})`
      );
      console.log(`Deletions planned  : ${result.deletionsPlanned} (non-destructive)`);
      console.log(`Before metrics     : ${JSON.stringify(result.metrics.before)}`);
      console.log(`After metrics      : ${JSON.stringify(result.metrics.after)}`);
      if (result.updates.length > 0) {
        console.log('Sample changes (max 10):');
        for (const u of result.updates.slice(0, 10)) {
          console.log(
            ` - [${u.provider}:${u.dramaId}] fields=[${u.changedFields.join(',')}] slug: ${u.before.slug} -> ${u.after.slug}`
          );
        }
      }
    }
  } catch (err) {
    console.error(`[seo-cleanup-catalog] FAILED: ${sanitizeDbErrorMessage(err)}`);
    process.exitCode = 1;
  } finally {
    const activePool = getDatabasePool();
    if (activePool && typeof activePool.end === 'function') {
      await activePool.end().catch(() => {});
    }
  }
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  main()
    .then(() => process.exit(process.exitCode || 0))
    .catch((err) => {
      console.error(
        '[seo-cleanup-catalog] Unexpected error:',
        err instanceof Error ? err.message : String(err)
      );
      process.exit(1);
    });
}
