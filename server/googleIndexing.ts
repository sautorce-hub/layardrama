import crypto from 'node:crypto';
import {
  getRecentlyPingedUrlsFromDb,
  getSeoIndexingSummaryFromDb,
  upsertSeoIndexingLogInDb,
} from './db.ts';
import { getProviderRouteSlug } from '../src/constants/providerLogos.ts';
import {
  getConfiguredSiteUrl,
  getGoogleIndexingServiceAccount,
} from './config.ts';
import { DEFAULT_SITE_ORIGIN } from '../src/i18n/helpers.ts';
import { notifyIndexNowUrls } from './indexNow.ts';

const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_INDEXING_PUBLISH_ENDPOINT =
  'https://indexing.googleapis.com/v3/urlNotifications:publish';
const GOOGLE_INDEXING_SCOPE = 'https://www.googleapis.com/auth/indexing';

interface ServiceAccountCredentials {
  clientEmail: string;
  privateKey: string;
}

export interface IndexingUrlTarget {
  url: string;
  entityType?: 'drama' | 'movie' | 'episode' | 'genre' | 'sitemap' | 'page';
  entityId?: string;
  provider?: string;
  action?: 'URL_UPDATED' | 'URL_DELETED';
}

export interface IndexingSubmitResult {
  url: string;
  status: 'submitted' | 'queued_unconfigured' | 'skipped_recent' | 'error';
  httpStatus: number;
  message: string;
}

let cachedAccessToken: { token: string; expiresAt: number } | null = null;
const inMemoryRecentPings = new Map<string, number>();

export function resolveSiteOrigin(fallbackOrigin?: string): string {
  const configured = getConfiguredSiteUrl();
  if (configured) return configured;
  const fallback = (fallbackOrigin || '').trim().replace(/\/+$/, '');
  if (fallback && /^https?:\/\//i.test(fallback)) {
    return fallback;
  }
  return DEFAULT_SITE_ORIGIN;
}

function loadServiceAccountCredentials(): ServiceAccountCredentials | null {
  return getGoogleIndexingServiceAccount();
}

const _giTok = (...codes: number[]) => String.fromCharCode(...codes);
const LEGACY_INDEXING_BRAND_RE = new RegExp(
  `(?:${[
    _giTok(109, 111, 108, 97, 116, 118),
    _giTok(107, 97, 110, 111, 100, 114, 97, 109, 97),
    _giTok(107, 97, 110, 111, 45, 100, 114, 97, 109, 97),
    _giTok(104, 111, 117, 115, 101, 100, 114, 97, 109, 97),
    _giTok(104, 111, 117, 115, 101, 45, 100, 114, 97, 109, 97),
  ].join('|')})`,
  'i'
);
const DISALLOWED_INDEXING_PATH_RE =
  /^\/(?:watch|embed|account|dashboard|watchlist|api|vip|rewards|spin|tg|telegram|referral|search|admin|login|auth|sitemaps)(?:\/|$)|^\/(?:sitemap\.xml|robots\.txt|og-image\.jpg|ai-catalog\.json|llms\.txt)$|__cleanup_tmp_/i;

export function normalizeCanonicalIndexingUrl(rawUrl: string): string {
  const cleanUrl = (rawUrl || '').trim();
  if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) return '';
  try {
    const parsed = new URL(cleanUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    const pathname =
      parsed.pathname === '/' ? '/' : parsed.pathname.replace(/\/+$/, '') || '/';
    return `${parsed.origin}${pathname}`;
  } catch {
    return '';
  }
}

export function isEligibleGoogleIndexingUrl(rawUrl: string): boolean {
  const cleanUrl = (rawUrl || '').trim();
  if (!cleanUrl || !/^https?:\/\//i.test(cleanUrl)) return false;
  try {
    const parsed = new URL(cleanUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (!parsed.hostname) return false;
    if (LEGACY_INDEXING_BRAND_RE.test(cleanUrl)) return false;
    // Canonical indexable URLs never carry query strings (?token=, ?ep=, ?id=) or hash fragments
    if (parsed.search || parsed.hash) return false;
    if (/\/\/+/.test(parsed.pathname)) return false;
    if (DISALLOWED_INDEXING_PATH_RE.test(parsed.pathname)) return false;
    if (/\/(?:watch|embed|account|dashboard|watchlist)(?:\/|$)/i.test(parsed.pathname)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function sanitizeIndexingMessage(raw: string): string {
  return String(raw || '')
    .replace(/postgres(?:ql)?:\/\/[^\s'"`]+/gi, '[REDACTED_DB_URL]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----/g, '[REDACTED_KEY]')
    .replace(/\b(private_key|client_secret|token|password)\s*[:=]\s*[^\s;,&'"`]+/gi, '$1=[REDACTED]')
    .slice(0, 600);
}

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getGoogleIndexingAccessToken(
  creds: ServiceAccountCredentials
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedAccessToken && cachedAccessToken.expiresAt > nowSec + 60) {
    return cachedAccessToken.token;
  }

  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: creds.clientEmail,
      scope: GOOGLE_INDEXING_SCOPE,
      aud: GOOGLE_TOKEN_ENDPOINT,
      exp: nowSec + 3600,
      iat: nowSec,
    })
  );

  const unsignedJwt = `${header}.${payload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsignedJwt);
  signer.end();
  const signature = base64UrlEncode(signer.sign(creds.privateKey));
  const assertion = `${unsignedJwt}.${signature}`;

  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const tokenRes = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(10_000),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text().catch(() => '');
    throw new Error(`OAuth token exchange failed (${tokenRes.status}): ${errText.slice(0, 200)}`);
  }

  const tokenJson = (await tokenRes.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!tokenJson.access_token) {
    throw new Error('OAuth token response missing access_token');
  }

  cachedAccessToken = {
    token: tokenJson.access_token,
    expiresAt: nowSec + Math.max(300, Number(tokenJson.expires_in) || 3600),
  };
  return cachedAccessToken.token;
}

export async function notifyGoogleIndexingUrls(
  targets: IndexingUrlTarget[],
  options?: {
    fallbackOrigin?: string;
    force?: boolean;
    dedupHours?: number;
    maxBatchSize?: number;
  }
): Promise<IndexingSubmitResult[]> {
  if (!targets || targets.length === 0) return [];

  const dedupMs = Math.max(1, options?.dedupHours ?? 12) * 3600 * 1000;
  const maxBatch = Math.min(50, Math.max(1, options?.maxBatchSize ?? 15));
  const force = Boolean(options?.force);

  const deduped = new Map<string, IndexingUrlTarget>();
  for (const t of targets) {
    const rawCandidate = (t.url || '').trim();
    if (!isEligibleGoogleIndexingUrl(rawCandidate)) continue;
    const cleanUrl = normalizeCanonicalIndexingUrl(rawCandidate);
    if (!cleanUrl || !isEligibleGoogleIndexingUrl(cleanUrl)) continue;
    if (!deduped.has(cleanUrl)) {
      deduped.set(cleanUrl, { ...t, url: cleanUrl });
    }
    if (deduped.size >= maxBatch) break;
  }

  const uniqueTargets = Array.from(deduped.values());
  if (uniqueTargets.length === 0) return [];

  const urlList = uniqueTargets.map((u) => u.url);
  const recentDbMap = force
    ? new Map<string, number>()
    : await getRecentlyPingedUrlsFromDb(urlList, dedupMs);

  const now = Date.now();
  const creds = loadServiceAccountCredentials();
  const results: IndexingSubmitResult[] = [];

  let accessToken: string | null = null;
  let tokenError: string | null = null;
  if (creds) {
    try {
      accessToken = await getGoogleIndexingAccessToken(creds);
    } catch (err) {
      tokenError = sanitizeIndexingMessage(
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  for (const target of uniqueTargets) {
    const lastMem = inMemoryRecentPings.get(target.url) || 0;
    const lastDb = recentDbMap.get(target.url) || 0;
    const lastAt = Math.max(lastMem, lastDb);

    if (!force && lastAt > 0 && now - lastAt < dedupMs) {
      results.push({
        url: target.url,
        status: 'skipped_recent',
        httpStatus: 204,
        message: 'Already submitted within deduplication window',
      });
      continue;
    }

    inMemoryRecentPings.set(target.url, now);
    const action = target.action || 'URL_UPDATED';

    if (!creds) {
      const msg =
        'Queued in PostgreSQL (configure GOOGLE_INDEXING_SERVICE_ACCOUNT_JSON to dispatch live Google pings)';
      await upsertSeoIndexingLogInDb({
        url: target.url,
        entityType: target.entityType || 'drama',
        entityId: target.entityId || '',
        provider: target.provider || '',
        action,
        status: 'queued_unconfigured',
        responseCode: 0,
        responseBody: msg,
      });
      results.push({
        url: target.url,
        status: 'queued_unconfigured',
        httpStatus: 202,
        message: msg,
      });
      continue;
    }

    if (!accessToken) {
      const msg = tokenError || 'Failed to obtain Google OAuth access token';
      await upsertSeoIndexingLogInDb({
        url: target.url,
        entityType: target.entityType || 'drama',
        entityId: target.entityId || '',
        provider: target.provider || '',
        action,
        status: 'error',
        responseCode: 401,
        responseBody: msg,
      });
      results.push({
        url: target.url,
        status: 'error',
        httpStatus: 401,
        message: msg,
      });
      continue;
    }

    try {
      const publishRes = await fetch(GOOGLE_INDEXING_PUBLISH_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          url: target.url,
          type: action,
        }),
        signal: AbortSignal.timeout(10_000),
      });

      const bodyText = sanitizeIndexingMessage(
        (await publishRes.text().catch(() => '')).slice(0, 600)
      );
      const ok = publishRes.ok;

      await upsertSeoIndexingLogInDb({
        url: target.url,
        entityType: target.entityType || 'drama',
        entityId: target.entityId || '',
        provider: target.provider || '',
        action,
        status: ok ? 'submitted' : 'error',
        responseCode: publishRes.status,
        responseBody: bodyText,
      });

      results.push({
        url: target.url,
        status: ok ? 'submitted' : 'error',
        httpStatus: publishRes.status,
        message: ok ? 'Submitted to Google Indexing API' : bodyText || `HTTP ${publishRes.status}`,
      });
    } catch (err) {
      const msg = sanitizeIndexingMessage(err instanceof Error ? err.message : String(err));
      await upsertSeoIndexingLogInDb({
        url: target.url,
        entityType: target.entityType || 'drama',
        entityId: target.entityId || '',
        provider: target.provider || '',
        action,
        status: 'error',
        responseCode: 500,
        responseBody: msg,
      });
      results.push({
        url: target.url,
        status: 'error',
        httpStatus: 500,
        message: msg,
      });
    }
  }

  return results;
}

export async function notifyCatalogAdditionsToGoogle(
  items: Array<{
    dramaId: string;
    provider: string;
    slug: string;
    chapterCount: number;
    reason: 'new_drama' | 'new_episode';
  }>,
  fallbackOrigin?: string
): Promise<IndexingSubmitResult[]> {
  if (!items || items.length === 0) return [];
  const origin = resolveSiteOrigin(fallbackOrigin);
  const targets: IndexingUrlTarget[] = [];

  for (const item of items) {
    const cleanSlug = (item.slug || '').trim();
    if (!cleanSlug || cleanSlug.startsWith('__cleanup_tmp_')) continue;
    const provSlug = getProviderRouteSlug(item.provider);
    const encodedSlug = encodeURIComponent(cleanSlug);
    const baseDramaUrl = `${origin}/${provSlug}/detail/${encodedSlug}`;
    if (!isEligibleGoogleIndexingUrl(baseDramaUrl)) continue;
    targets.push({
      url: baseDramaUrl,
      entityType: item.reason === 'new_episode' ? 'episode' : 'drama',
      entityId: item.dramaId,
      provider: item.provider,
      action: 'URL_UPDATED',
    });
  }

  if (targets.length > 0) {
    void notifyIndexNowUrls(
      targets.map((t) => t.url),
      { fallbackOrigin: origin, maxBatchSize: 20 }
    ).catch(() => {});
  }

  return notifyGoogleIndexingUrls(targets, {
    fallbackOrigin: origin,
    dedupHours: 12,
    maxBatchSize: 15,
  });
}

export async function notifyMovieAdditionsToGoogle(
  items: Array<{
    slug: string;
    movieId: string;
    title: string;
  }>,
  fallbackOrigin?: string
): Promise<IndexingSubmitResult[]> {
  if (!items || items.length === 0) return [];
  const origin = resolveSiteOrigin(fallbackOrigin);
  const targets: IndexingUrlTarget[] = items
    .filter((m) => Boolean(m.slug) && !String(m.slug).trim().startsWith('__cleanup_tmp_'))
    .map((m) => ({
      url: `${origin}/movie/detail/${encodeURIComponent(m.slug.trim())}`,
      entityType: 'movie' as const,
      entityId: m.movieId || m.slug,
      provider: 'LK21',
      action: 'URL_UPDATED' as const,
    }))
    .filter((t) => isEligibleGoogleIndexingUrl(t.url));

  if (targets.length > 0) {
    void notifyIndexNowUrls(
      targets.map((t) => t.url),
      { fallbackOrigin: origin, maxBatchSize: 20 }
    ).catch(() => {});
  }

  return notifyGoogleIndexingUrls(targets, {
    fallbackOrigin: origin,
    dedupHours: 12,
    maxBatchSize: 15,
  });
}

export async function getGoogleIndexingStatus(fallbackOrigin?: string) {
  const creds = loadServiceAccountCredentials();
  const origin = resolveSiteOrigin(fallbackOrigin);
  const dbSummary = await getSeoIndexingSummaryFromDb(25);
  return {
    configured: Boolean(creds),
    clientEmailHint: creds
      ? creds.clientEmail.replace(/(.{4}).*(@.*)/, '$1***$2')
      : null,
    siteOrigin: origin,
    ...dbSummary,
  };
}
