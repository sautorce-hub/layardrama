import {
  getGoogleSiteVerificationToken,
  getGoogleVerificationFile,
} from './config.ts';
import {
  isDatabaseEnabled,
  listCatalogForSitemapFromDb,
  listMoviesForSitemapFromDb,
} from './db.ts';
import { resolveSiteOrigin } from './googleIndexing.ts';
import {
  getCachedDramasForSitemap,
  peekCachedHomeDataForSsr,
} from './homeCache.ts';
import { getIndexNowStatus } from './indexNow.ts';
import {
  buildSitemapSnapshotFromCatalog,
  computeDramaSitemapPagination,
  getCachedSitemapUrlSnapshot,
  getSitemapValidationReport,
} from './sitemapService.ts';
import { getProviderRouteSlug } from '../src/constants/providerLogos.ts';
import { DEFAULT_SITE_ORIGIN } from '../src/i18n/helpers.ts';
import {
  cleanSynopsis,
  resolveCanonicalDramaSlug,
  resolveFactualSynopsisFallback,
} from '../src/utils/seo.ts';

export interface SeoStatusSampleItem {
  title: string;
  url: string;
  provider?: string;
  issue: string;
}

export interface InternalSeoStatusReport {
  generatedAtIso: string;
  origin: string;
  dataSource: 'database' | 'cache' | 'empty';
  databaseEnabled: boolean;
  verification: {
    googleMetaConfigured: boolean;
    googleMetaContentPreview: string | null;
    googleFileConfigured: boolean;
    googleVerificationFilename: string | null;
    indexNowConfigured: boolean;
    indexNowKeyLocation: string | null;
    indexNowLastHttpStatus: number | null;
  };
  sitemap: {
    sitemapIndexUrl: string;
    robotsTxtUrl: string;
    valid: boolean;
    xmlValid: boolean;
    coverageValid: boolean;
    builtAtIso: string;
    indexChildCount: number;
    dramaPartCount: number;
    staticUrls: number;
    detailUrls: number;
    totalUrls: number;
    errors: string[];
  };
  catalogAudit: {
    evaluatedItems: number;
    missingTitleCount: number;
    missingRawDescriptionCount: number;
    missingEffectiveDescriptionCount: number;
    duplicateCanonicalUrlCount: number;
    duplicateTitleCount: number;
    missingTitleSamples: SeoStatusSampleItem[];
    missingDescriptionSamples: SeoStatusSampleItem[];
    duplicateUrlSamples: Array<{ url: string; count: number; titles: string[] }>;
    duplicateTitleSamples: Array<{ title: string; count: number; urls: string[] }>;
  };
}

function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function buildInternalSeoStatusReport(
  originInput?: string
): Promise<InternalSeoStatusReport> {
  const origin = resolveSiteOrigin(originInput || DEFAULT_SITE_ORIGIN);
  const dbEnabled = isDatabaseEnabled();

  const [dbDramas, dbMovies, cachedCatalog, homeSnap] = await Promise.all([
    dbEnabled ? listCatalogForSitemapFromDb(100_000).catch(() => []) : Promise.resolve([]),
    dbEnabled ? listMoviesForSitemapFromDb(50_000).catch(() => []) : Promise.resolve([]),
    getCachedDramasForSitemap(100_000).catch(() => ({
      dramas: [],
      tags: [],
      providers: [],
      dbCatalogStatus: 'disabled' as const,
    })),
    peekCachedHomeDataForSsr('id', 'All').catch(() => null),
  ]);

  let validation = getSitemapValidationReport(origin);
  let snapshotUrls = getCachedSitemapUrlSnapshot(origin);

  if (validation.totalUrls === 0) {
    const built =
      dbDramas.length > 0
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
            storeInCache: true,
            expectedDbDramaCount: 0,
          });
    validation = built.validation;
    snapshotUrls = {
      staticLocs: built.staticLocs,
      detailLocs: built.detailLocs,
    };
  }

  const candidateRecords: Array<{
    title: string;
    description: string;
    url: string;
    provider: string;
    genres: string[];
    chapterCount: number;
  }> = [];

  let dataSource: 'database' | 'cache' | 'empty' = 'empty';
  if (dbDramas.length > 0 || dbMovies.length > 0) {
    dataSource = 'database';
    for (const row of dbDramas) {
      const title = String(row.title || '').trim();
      const slug = resolveCanonicalDramaSlug({
        title,
        slug: row.slug,
        bookId: row.dramaId,
        provider: row.provider,
      });
      const url = `${origin}/${getProviderRouteSlug(row.provider)}/detail/${encodeURIComponent(slug)}`;
      candidateRecords.push({
        title,
        description: String(row.description || '').trim(),
        url,
        provider: row.provider,
        genres: Array.isArray(row.genres) ? row.genres : [],
        chapterCount: Number(row.chapterCount) || 0,
      });
    }
    for (const movie of dbMovies) {
      candidateRecords.push({
        title: String(movie.title || '').trim(),
        description: String(movie.description || '').trim(),
        url: `${origin}/movie/detail/${encodeURIComponent(movie.slug)}`,
        provider: /^ls-/i.test(movie.slug) ? 'LookSeries' : 'LK21',
        genres: [],
        chapterCount: 1,
      });
    }
  } else {
    const seenKeys = new Set<string>();
    const pushCached = (raw: {
      bookId?: string;
      id?: string;
      title?: string;
      slug?: string;
      description?: string;
      provider?: string;
      tags?: string[];
      chapterCount?: number;
    }) => {
      const provider = String(raw.provider || 'DramaBoxV2').trim();
      const id = String(raw.bookId || raw.id || '').trim();
      const title = String(raw.title || '').trim();
      const key = `${provider}:${id || title}`.toLowerCase();
      if (!key || seenKeys.has(key)) return;
      seenKeys.add(key);
      const slug = resolveCanonicalDramaSlug({
        title,
        slug: String(raw.slug || ''),
        bookId: id,
        provider,
      });
      const url = `${origin}/${getProviderRouteSlug(provider)}/detail/${encodeURIComponent(slug)}`;
      candidateRecords.push({
        title,
        description: String(raw.description || '').trim(),
        url,
        provider,
        genres: Array.isArray(raw.tags) ? raw.tags : [],
        chapterCount: Number(raw.chapterCount) || 0,
      });
    };

    for (const item of cachedCatalog.dramas) {
      pushCached(item);
    }
    if (homeSnap) {
      for (const item of [
        ...(homeSnap.heroSpotlights ?? []),
        ...(homeSnap.trendingTop ?? []),
        ...(homeSnap.hotReleases ?? []),
        ...(homeSnap.catalogGrid ?? []),
      ]) {
        pushCached(item);
      }
    }
    if (candidateRecords.length > 0) {
      dataSource = 'cache';
    }
  }

  let missingTitleCount = 0;
  let missingRawDescriptionCount = 0;
  let missingEffectiveDescriptionCount = 0;
  const missingTitleSamples: SeoStatusSampleItem[] = [];
  const missingDescriptionSamples: SeoStatusSampleItem[] = [];
  const urlBuckets = new Map<string, string[]>();
  const titleBuckets = new Map<string, { display: string; urls: string[] }>();

  for (const item of candidateRecords) {
    const cleanedTitle = cleanSynopsis(item.title) || item.title.trim();
    if (!cleanedTitle) {
      missingTitleCount += 1;
      if (missingTitleSamples.length < 15) {
        missingTitleSamples.push({
          title: '(Tanpa Judul)',
          url: item.url,
          provider: item.provider,
          issue: 'missing_title',
        });
      }
    } else {
      const titleKey = cleanedTitle.toLowerCase();
      const bucket = titleBuckets.get(titleKey) || { display: cleanedTitle, urls: [] };
      bucket.urls.push(item.url);
      titleBuckets.set(titleKey, bucket);
    }

    const cleanedDesc = cleanSynopsis(item.description);
    if (!cleanedDesc) {
      missingRawDescriptionCount += 1;
      if (missingDescriptionSamples.length < 15) {
        missingDescriptionSamples.push({
          title: cleanedTitle || '(Tanpa Judul)',
          url: item.url,
          provider: item.provider,
          issue: 'missing_raw_description',
        });
      }
      const fallback = resolveFactualSynopsisFallback({
        title: cleanedTitle,
        rawDescription: item.description,
        providerName: item.provider,
        tags: item.genres,
        episodeCount: item.chapterCount,
        lang: 'id',
      });
      if (!fallback.synopsis || fallback.needsManualReview) {
        missingEffectiveDescriptionCount += 1;
      }
    }

    const urlTitles = urlBuckets.get(item.url) || [];
    urlTitles.push(cleanedTitle || '(Tanpa Judul)');
    urlBuckets.set(item.url, urlTitles);
  }

  let duplicateCanonicalUrlCount = 0;
  const duplicateUrlSamples: Array<{ url: string; count: number; titles: string[] }> = [];
  for (const [url, titles] of urlBuckets.entries()) {
    if (titles.length > 1) {
      duplicateCanonicalUrlCount += titles.length - 1;
      if (duplicateUrlSamples.length < 15) {
        duplicateUrlSamples.push({ url, count: titles.length, titles: titles.slice(0, 5) });
      }
    }
  }

  let duplicateTitleCount = 0;
  const duplicateTitleSamples: Array<{ title: string; count: number; urls: string[] }> = [];
  for (const bucket of titleBuckets.values()) {
    if (bucket.urls.length > 1) {
      duplicateTitleCount += bucket.urls.length - 1;
      if (duplicateTitleSamples.length < 15) {
        duplicateTitleSamples.push({
          title: bucket.display,
          count: bucket.urls.length,
          urls: bucket.urls.slice(0, 5),
        });
      }
    }
  }

  const gscToken = getGoogleSiteVerificationToken();
  const gscFile = getGoogleVerificationFile();
  const indexNow = getIndexNowStatus(origin);
  const paginationInfo = computeDramaSitemapPagination(snapshotUrls.detailLocs.length);

  return {
    generatedAtIso: new Date().toISOString(),
    origin,
    dataSource,
    databaseEnabled: dbEnabled,
    verification: {
      googleMetaConfigured: Boolean(gscToken),
      googleMetaContentPreview: gscToken
        ? `${gscToken.slice(0, 4)}***${gscToken.slice(-4)}`
        : null,
      googleFileConfigured: Boolean(gscFile),
      googleVerificationFilename: gscFile?.filename || null,
      indexNowConfigured: indexNow.configured,
      indexNowKeyLocation: indexNow.keyLocation,
      indexNowLastHttpStatus: indexNow.lastHttpStatus,
    },
    sitemap: {
      sitemapIndexUrl: `${origin}/sitemap.xml`,
      robotsTxtUrl: `${origin}/robots.txt`,
      valid: validation.valid,
      xmlValid: validation.xmlValid,
      coverageValid: validation.coverageValid,
      builtAtIso: validation.builtAtIso,
      indexChildCount: validation.indexChildCount,
      dramaPartCount: paginationInfo.totalParts,
      staticUrls: validation.staticUrls || snapshotUrls.staticLocs.length,
      detailUrls: validation.detailUrls || snapshotUrls.detailLocs.length,
      totalUrls:
        validation.totalUrls ||
        snapshotUrls.staticLocs.length + snapshotUrls.detailLocs.length,
      errors: validation.errors,
    },
    catalogAudit: {
      evaluatedItems: candidateRecords.length,
      missingTitleCount,
      missingRawDescriptionCount,
      missingEffectiveDescriptionCount,
      duplicateCanonicalUrlCount,
      duplicateTitleCount,
      missingTitleSamples,
      missingDescriptionSamples,
      duplicateUrlSamples,
      duplicateTitleSamples,
    },
  };
}

export function renderInternalSeoStatusHtml(report: InternalSeoStatusReport): string {
  const badge = (ok: boolean, yesLabel: string, noLabel: string) =>
    `<span style="display:inline-block;padding:2px 8px;border-radius:6px;font-size:12px;font-weight:600;background:${
      ok ? '#064e3b' : '#451a03'
    };color:${ok ? '#6ee7b7' : '#fcd34d'};">${escapeHtml(ok ? yesLabel : noLabel)}</span>`;

  const renderSampleRows = (
    items: SeoStatusSampleItem[],
    emptyText: string
  ): string => {
    if (items.length === 0) {
      return `<tr><td colspan="3" style="padding:10px;color:#9ca3af;">${escapeHtml(emptyText)}</td></tr>`;
    }
    return items
      .map(
        (item) =>
          `<tr>
            <td style="padding:8px;border-top:1px solid #27272a;">${escapeHtml(item.title)}</td>
            <td style="padding:8px;border-top:1px solid #27272a;">${escapeHtml(item.provider || '-')}</td>
            <td style="padding:8px;border-top:1px solid #27272a;"><a href="${escapeHtml(item.url)}" style="color:#a78bfa;">${escapeHtml(item.url)}</a></td>
          </tr>`
      )
      .join('');
  };

  return `<!doctype html>
<html lang="id" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Status SEO Internal | LayarDrama</title>
</head>
<body style="margin:0;background:#0a0614;color:#fafafa;font-family:system-ui,-apple-system,sans-serif;line-height:1.5;">
  <main style="max-width:1040px;margin:0 auto;padding:28px 18px 48px;">
    <header style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;border-bottom:1px solid #27272a;padding-bottom:16px;margin-bottom:24px;">
      <div>
        <h1 style="margin:0;font-size:24px;">Status SEO Internal — LayarDrama</h1>
        <p style="margin:6px 0 0;font-size:13px;color:#a1a1aa;">Origin: ${escapeHtml(report.origin)} · Sumber Audit: ${escapeHtml(report.dataSource)} · Diperbarui: ${escapeHtml(report.generatedAtIso)}</p>
      </div>
      <div style="display:flex;gap:10px;font-size:13px;">
        <a href="/api/seo/status" style="color:#a78bfa;text-decoration:none;border:1px solid #3f3f46;padding:6px 12px;border-radius:8px;">JSON API</a>
        <a href="/sitemap.xml" style="color:#a78bfa;text-decoration:none;border:1px solid #3f3f46;padding:6px 12px;border-radius:8px;">sitemap.xml</a>
        <a href="/robots.txt" style="color:#a78bfa;text-decoration:none;border:1px solid #3f3f46;padding:6px 12px;border-radius:8px;">robots.txt</a>
      </div>
    </header>

    <section style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;margin-bottom:24px;">
      <div style="background:#140e24;border:1px solid #2e2249;border-radius:12px;padding:14px;">
        <div style="font-size:12px;color:#a1a1aa;">Total URL di Sitemap</div>
        <div style="font-size:26px;font-weight:700;margin-top:4px;">${report.sitemap.totalUrls}</div>
        <div style="font-size:12px;color:#9ca3af;">Static: ${report.sitemap.staticUrls} · Detail: ${report.sitemap.detailUrls}</div>
      </div>
      <div style="background:#140e24;border:1px solid #2e2249;border-radius:12px;padding:14px;">
        <div style="font-size:12px;color:#a1a1aa;">URL Tanpa Title</div>
        <div style="font-size:26px;font-weight:700;margin-top:4px;">${report.catalogAudit.missingTitleCount}</div>
        <div style="font-size:12px;color:#9ca3af;">Dari ${report.catalogAudit.evaluatedItems} item teraudit</div>
      </div>
      <div style="background:#140e24;border:1px solid #2e2249;border-radius:12px;padding:14px;">
        <div style="font-size:12px;color:#a1a1aa;">Tanpa Deskripsi Raw / Efektif</div>
        <div style="font-size:26px;font-weight:700;margin-top:4px;">${report.catalogAudit.missingRawDescriptionCount} / ${report.catalogAudit.missingEffectiveDescriptionCount}</div>
        <div style="font-size:12px;color:#9ca3af;">Fallback faktual otomatis bila raw kosong</div>
      </div>
      <div style="background:#140e24;border:1px solid #2e2249;border-radius:12px;padding:14px;">
        <div style="font-size:12px;color:#a1a1aa;">Duplikat URL / Duplikat Judul</div>
        <div style="font-size:26px;font-weight:700;margin-top:4px;">${report.catalogAudit.duplicateCanonicalUrlCount} / ${report.catalogAudit.duplicateTitleCount}</div>
        <div style="font-size:12px;color:#9ca3af;">Deteksi kanonikal &amp; judul</div>
      </div>
    </section>

    <section style="background:#140e24;border:1px solid #2e2249;border-radius:12px;padding:16px;margin-bottom:24px;">
      <h2 style="margin:0 0 12px;font-size:16px;">Status Verifikasi &amp; Indexing</h2>
      <ul style="margin:0;padding-left:18px;font-size:14px;display:grid;gap:8px;">
        <li>Google Meta Tag Verification: ${badge(report.verification.googleMetaConfigured, 'Terpasang', 'Belum Diisi (GOOGLE_SITE_VERIFICATION)')}</li>
        <li>Google HTML File Verification: ${badge(report.verification.googleFileConfigured, report.verification.googleVerificationFilename || 'Aktif', 'Belum Diisi (GOOGLE_VERIFICATION_FILE)')}</li>
        <li>IndexNow Key &amp; File Root: ${badge(report.verification.indexNowConfigured, report.verification.indexNowKeyLocation || 'Aktif', 'Belum Diisi (INDEXNOW_KEY)')}</li>
        <li>Validasi XML Sitemap (${report.sitemap.indexChildCount} child): ${badge(report.sitemap.valid, 'Valid', 'Perlu Cek')}</li>
      </ul>
    </section>

    <section style="background:#140e24;border:1px solid #2e2249;border-radius:12px;padding:16px;margin-bottom:24px;">
      <h2 style="margin:0 0 10px;font-size:16px;">Sampel URL Tanpa Deskripsi Raw (Maks. 15)</h2>
      <table style="width:100%;border-collapse:collapse;font-size:13px;text-align:left;">
        <thead>
          <tr style="color:#a1a1aa;">
            <th style="padding:8px;">Judul</th>
            <th style="padding:8px;">Provider</th>
            <th style="padding:8px;">URL Kanonikal</th>
          </tr>
        </thead>
        <tbody>
          ${renderSampleRows(report.catalogAudit.missingDescriptionSamples, 'Semua item memiliki deskripsi atau katalog belum termuat.')}
        </tbody>
      </table>
    </section>

    <section style="background:#140e24;border:1px solid #2e2249;border-radius:12px;padding:16px;">
      <h2 style="margin:0 0 10px;font-size:16px;">Sampel URL Kanonikal Duplikat (Maks. 15)</h2>
      <table style="width:100%;border-collapse:collapse;font-size:13px;text-align:left;">
        <thead>
          <tr style="color:#a1a1aa;">
            <th style="padding:8px;">URL Kanonikal</th>
            <th style="padding:8px;">Jumlah</th>
            <th style="padding:8px;">Judul Terkait</th>
          </tr>
        </thead>
        <tbody>
          ${
            report.catalogAudit.duplicateUrlSamples.length === 0
              ? '<tr><td colspan="3" style="padding:10px;color:#9ca3af;">Tidak ada URL kanonikal duplikat terdeteksi.</td></tr>'
              : report.catalogAudit.duplicateUrlSamples
                  .map(
                    (d) => `<tr>
                      <td style="padding:8px;border-top:1px solid #27272a;">${escapeHtml(d.url)}</td>
                      <td style="padding:8px;border-top:1px solid #27272a;">${d.count}</td>
                      <td style="padding:8px;border-top:1px solid #27272a;">${escapeHtml(d.titles.join(', '))}</td>
                    </tr>`
                  )
                  .join('')
          }
        </tbody>
      </table>
    </section>
  </main>
</body>
</html>`;
}
