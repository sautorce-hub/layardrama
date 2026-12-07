import { getIndexNowKey, getIndexNowKeyLocation } from './config.ts';
import {
  isEligibleGoogleIndexingUrl,
  normalizeCanonicalIndexingUrl,
  resolveSiteOrigin,
} from './googleIndexing.ts';

const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
const DEFAULT_DEDUP_MS = 6 * 60 * 60 * 1000;
const MAX_RECENT_LOGS = 50;

export interface IndexNowPingLog {
  timestampIso: string;
  urlCount: number;
  httpStatus: number;
  ok: boolean;
  message: string;
  sampleUrls: string[];
}

export interface IndexNowNotifyResult {
  ok: boolean;
  configured: boolean;
  skipped: boolean;
  httpStatus: number;
  submittedCount: number;
  skippedRecentCount: number;
  urls: string[];
  message: string;
}

const recentSubmittedMap = new Map<string, number>();
const recentPingLogs: IndexNowPingLog[] = [];
let lastAttemptAtIso: string | null = null;
let lastHttpStatus: number | null = null;
let lastErrorMessage: string | null = null;

function isLocalHostname(hostname: string): boolean {
  const clean = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    !clean ||
    clean === 'localhost' ||
    clean === '127.0.0.1' ||
    clean === '0.0.0.0' ||
    clean === '::1' ||
    clean.endsWith('.local')
  );
}

function recordPingLog(entry: IndexNowPingLog): void {
  recentPingLogs.unshift(entry);
  if (recentPingLogs.length > MAX_RECENT_LOGS) {
    recentPingLogs.length = MAX_RECENT_LOGS;
  }
}

export function getIndexNowStatus(fallbackOrigin?: string) {
  const origin = resolveSiteOrigin(fallbackOrigin);
  const key = getIndexNowKey();
  const keyLocation = getIndexNowKeyLocation(origin);
  let host = 'layar-drama.xyz';
  try {
    host = new URL(origin).hostname;
  } catch {
    host = 'layar-drama.xyz';
  }
  return {
    configured: Boolean(key),
    keyHint: key ? `${key.slice(0, 4)}***${key.slice(-2)}` : null,
    keyLocation: keyLocation || null,
    endpoint: INDEXNOW_ENDPOINT,
    host,
    siteOrigin: origin,
    trackedRecentUrls: recentSubmittedMap.size,
    lastAttemptAt: lastAttemptAtIso,
    lastHttpStatus,
    lastError: lastErrorMessage,
    recentLogs: [...recentPingLogs],
  };
}

export async function notifyIndexNowUrls(
  rawUrls: string[],
  options?: {
    fallbackOrigin?: string;
    force?: boolean;
    dedupMs?: number;
    maxBatchSize?: number;
  }
): Promise<IndexNowNotifyResult> {
  const origin = resolveSiteOrigin(options?.fallbackOrigin);
  const key = getIndexNowKey();
  const keyLocation = getIndexNowKeyLocation(origin);

  if (!key) {
    return {
      ok: false,
      configured: false,
      skipped: true,
      httpStatus: 0,
      submittedCount: 0,
      skippedRecentCount: 0,
      urls: [],
      message: 'INDEXNOW_KEY is not configured',
    };
  }

  let siteHost = '';
  try {
    siteHost = new URL(origin).hostname;
  } catch {
    siteHost = '';
  }
  if (!siteHost || isLocalHostname(siteHost)) {
    return {
      ok: false,
      configured: true,
      skipped: true,
      httpStatus: 0,
      submittedCount: 0,
      skippedRecentCount: 0,
      urls: [],
      message: 'Skipped IndexNow submission for local/non-public host',
    };
  }

  const maxBatch = Math.min(100, Math.max(1, options?.maxBatchSize ?? 50));
  const dedupMs = Math.max(60_000, options?.dedupMs ?? DEFAULT_DEDUP_MS);
  const force = Boolean(options?.force);
  const now = Date.now();

  const candidateSet = new Set<string>();
  let skippedRecentCount = 0;

  for (const raw of rawUrls || []) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;
    const absUrl = trimmed.startsWith('/') ? `${origin}${trimmed}` : trimmed;
    if (!isEligibleGoogleIndexingUrl(absUrl)) continue;
    const canonical = normalizeCanonicalIndexingUrl(absUrl);
    if (!canonical || !isEligibleGoogleIndexingUrl(canonical)) continue;
    try {
      const parsed = new URL(canonical);
      if (parsed.hostname.toLowerCase() !== siteHost.toLowerCase()) continue;
    } catch {
      continue;
    }

    const lastSentAt = recentSubmittedMap.get(canonical) || 0;
    if (!force && lastSentAt > 0 && now - lastSentAt < dedupMs) {
      skippedRecentCount += 1;
      continue;
    }
    candidateSet.add(canonical);
    if (candidateSet.size >= maxBatch) break;
  }

  const urlList = Array.from(candidateSet);
  if (urlList.length === 0) {
    return {
      ok: true,
      configured: true,
      skipped: true,
      httpStatus: 204,
      submittedCount: 0,
      skippedRecentCount,
      urls: [],
      message:
        skippedRecentCount > 0
          ? 'All eligible URLs were already submitted within dedup window'
          : 'No eligible canonical URLs to submit to IndexNow',
    };
  }

  lastAttemptAtIso = new Date(now).toISOString();

  try {
    const response = await fetch(INDEXNOW_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({
        host: siteHost,
        key,
        keyLocation,
        urlList,
      }),
      signal: AbortSignal.timeout(8_000),
    });

    const bodyText = (await response.text().catch(() => '')).trim().slice(0, 300);
    const ok = response.ok || response.status === 202;
    lastHttpStatus = response.status;
    lastErrorMessage = ok ? null : bodyText || `HTTP ${response.status}`;

    if (ok) {
      for (const u of urlList) {
        recentSubmittedMap.set(u, now);
      }
    }

    const message = ok
      ? `Submitted ${urlList.length} URL(s) to IndexNow (HTTP ${response.status})`
      : `IndexNow error HTTP ${response.status}: ${bodyText || 'Request failed'}`;

    recordPingLog({
      timestampIso: lastAttemptAtIso,
      urlCount: urlList.length,
      httpStatus: response.status,
      ok,
      message,
      sampleUrls: urlList.slice(0, 5),
    });

    return {
      ok,
      configured: true,
      skipped: false,
      httpStatus: response.status,
      submittedCount: ok ? urlList.length : 0,
      skippedRecentCount,
      urls: urlList,
      message,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    lastHttpStatus = 500;
    lastErrorMessage = msg.slice(0, 300);

    recordPingLog({
      timestampIso: lastAttemptAtIso,
      urlCount: urlList.length,
      httpStatus: 500,
      ok: false,
      message: `IndexNow network error: ${lastErrorMessage}`,
      sampleUrls: urlList.slice(0, 5),
    });

    return {
      ok: false,
      configured: true,
      skipped: false,
      httpStatus: 500,
      submittedCount: 0,
      skippedRecentCount,
      urls: urlList,
      message: `IndexNow submission failed: ${lastErrorMessage}`,
    };
  }
}
