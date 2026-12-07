export const MANDATORY_AD_URLS = [
  'https://uplcm.com/4/12056282',
  'https://uplcm.com/4/12095271',
  'https://uplcm.com/4/12095259',
  'https://affectionatestorage.com/wkWy65',
  'https://affectionatestorage.com/wqsfSj',
  'https://affectionatestorage.com/Lg2lSV',
] as const;

export const VIDEO_PLAYER_REDIRECT_URLS = MANDATORY_AD_URLS;
export const REQUIRED_ADS_PER_BLOCK = 2;

const AD_ROTATION_STORAGE_KEY = 'ld_ad_rotation_idx';
const AD_LAST_URL_STORAGE_KEY = 'ld_ad_last_url';

let memoryRotationIdx = -1;
let memoryLastAdUrl = '';
let memoryAdActorToken = '';

export interface AdBlockProgressInfo {
  adsCompleted: 0 | 1 | 2;
  adUrls?: readonly string[];
}

/**
 * Returns the 5-episode block start for a given episode number:
 * - Episode 1 (and <2): 0 (no ad gate)
 * - Episodes 2..6: 2
 * - Episodes 7..11: 7
 * - Episodes 12..16: 12
 * ...
 */
export function getEpisodeAdBlockStart(episodeNumber: number): number {
  if (!Number.isFinite(episodeNumber)) return 0;
  const ep = Math.floor(episodeNumber);
  if (ep < 2) return 0;
  return Math.floor((ep - 2) / 5) * 5 + 2;
}

export function getEpisodeAdBlockRange(
  episodeNumber: number,
  totalEpisodes = 0
): { start: number; end: number } {
  const start = getEpisodeAdBlockStart(episodeNumber);
  if (start === 0) {
    return { start: 1, end: 1 };
  }
  const rawEnd = start + 4;
  const cappedEnd =
    totalEpisodes > 0 && totalEpisodes >= start
      ? Math.min(rawEnd, Math.floor(totalEpisodes))
      : rawEnd;
  return { start, end: cappedEnd };
}

export function isEpisodeGateTriggerPoint(episodeNumber: number): boolean {
  if (!Number.isFinite(episodeNumber)) return false;
  const ep = Math.floor(episodeNumber);
  return ep >= 2 && (ep - 2) % 5 === 0;
}

/**
 * Checks whether an episode is still gated.
 * A gated block (>=2) only opens once 2 mandatory ads are verified by the server
 * (reflected in `unlockedBlocks` and, when provided, `adsCompletedForBlock === 2`).
 */
export function shouldGateEpisodePlayback(
  episodeNumber: number,
  unlockedBlocks: readonly number[],
  adsCompletedForBlock?: number
): boolean {
  const blockStart = getEpisodeAdBlockStart(episodeNumber);
  if (blockStart < 2) return false;
  if (typeof adsCompletedForBlock === 'number') {
    return adsCompletedForBlock < REQUIRED_ADS_PER_BLOCK || !unlockedBlocks.includes(blockStart);
  }
  return !unlockedBlocks.includes(blockStart);
}

/**
 * Legacy helper name retained for transition checks when switching episodes.
 * Returns true if the target episode belongs to a gated block (>=2)
 * not yet unlocked.
 */
export function shouldTriggerEpisodeRedirect(
  _fromEpisode: number,
  toEpisode: number,
  unlockedBlocks: readonly number[] = [],
  adsCompletedForBlock?: number
): boolean {
  return shouldGateEpisodePlayback(toEpisode, unlockedBlocks, adsCompletedForBlock);
}

function readStoredLastAdUrl(): string {
  if (memoryLastAdUrl) return memoryLastAdUrl;
  if (typeof window !== 'undefined') {
    try {
      const raw = window.sessionStorage?.getItem(AD_LAST_URL_STORAGE_KEY);
      if (raw && MANDATORY_AD_URLS.includes(raw as (typeof MANDATORY_AD_URLS)[number])) {
        memoryLastAdUrl = raw;
        return raw;
      }
    } catch {
      // Ignore storage errors
    }
  }
  return '';
}

/**
 * Rotates across all 6 mandatory ad URLs without repeating consecutive URLs
 * or any URL passed in `excludeUrls` (same-block Ad 1 or previous-block URL).
 */
export function getNextAdUrl(excludeUrls: readonly string[] = []): string {
  const total = MANDATORY_AD_URLS.length;
  let currentIdx = memoryRotationIdx;

  if (typeof window !== 'undefined' && currentIdx < 0) {
    try {
      const raw = window.sessionStorage?.getItem(AD_ROTATION_STORAGE_KEY);
      const parsed = raw !== null ? Number(raw) : NaN;
      if (Number.isInteger(parsed) && parsed >= 0) {
        currentIdx = parsed;
      }
    } catch {
      // Ignore storage errors
    }
  }

  if (currentIdx < 0) {
    currentIdx = Math.floor(Math.random() * total);
  }

  const normalizedIdx = ((currentIdx % total) + total) % total;
  const excludeSet = new Set(
    excludeUrls.map((u) => (u || '').trim()).filter(Boolean)
  );
  const lastAdUrl = readStoredLastAdUrl();
  if (lastAdUrl) {
    excludeSet.add(lastAdUrl);
  }

  let chosenIdx = -1;
  for (let offset = 0; offset < total; offset += 1) {
    const candidateIdx = (normalizedIdx + offset) % total;
    if (!excludeSet.has(MANDATORY_AD_URLS[candidateIdx])) {
      chosenIdx = candidateIdx;
      break;
    }
  }

  // Fallback if caller excluded all 6 URLs: still avoid direct duplicate with first excluded URL
  if (chosenIdx < 0) {
    const primaryExclude = (excludeUrls[0] || lastAdUrl || '').trim();
    for (let offset = 0; offset < total; offset += 1) {
      const candidateIdx = (normalizedIdx + offset) % total;
      if (MANDATORY_AD_URLS[candidateIdx] !== primaryExclude) {
        chosenIdx = candidateIdx;
        break;
      }
    }
  }

  if (chosenIdx < 0) {
    chosenIdx = normalizedIdx;
  }

  const selectedUrl = MANDATORY_AD_URLS[chosenIdx];
  const nextIdx = (chosenIdx + 1) % total;
  memoryRotationIdx = nextIdx;
  memoryLastAdUrl = selectedUrl;

  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage?.setItem(AD_ROTATION_STORAGE_KEY, String(nextIdx));
      window.sessionStorage?.setItem(AD_LAST_URL_STORAGE_KEY, selectedUrl);
    } catch {
      // Ignore storage errors
    }
  }

  return selectedUrl;
}

export function getNextAdUrlForBlockStep(params: {
  currentBlockAdUrls?: readonly string[];
  previousBlockLastUrl?: string | null;
}): string {
  const excludes: string[] = [];
  if (Array.isArray(params.currentBlockAdUrls)) {
    for (const url of params.currentBlockAdUrls) {
      if (url) excludes.push(url);
    }
  }
  if (params.previousBlockLastUrl) {
    excludes.push(params.previousBlockLastUrl);
  }
  return getNextAdUrl(excludes);
}

export const getNextVideoRedirectUrl = getNextAdUrl;

export function _resetAdMonetizationStateForTest(): void {
  memoryRotationIdx = -1;
  memoryLastAdUrl = '';
  memoryAdActorToken = '';
}

export function _setAdActorTokenForTest(token: string): void {
  memoryAdActorToken = token;
}

function clampAdsCompleted(value: unknown): 0 | 1 | 2 {
  const n = Number(value);
  if (n >= 2) return 2;
  if (n >= 1) return 1;
  return 0;
}

export interface ServerAdUnlockStatusResponse {
  ok: boolean;
  mediaKey: string;
  unlockedBlocks: number[];
  blockStart: number;
  blockEnd: number;
  adsCompleted: 0 | 1 | 2;
  allowed: boolean;
  adUrls: string[];
  lastAdUrl?: string;
}

export async function fetchServerAdUnlockStatus(
  mediaKey: string,
  episodeNumber?: number
): Promise<ServerAdUnlockStatusResponse> {
  const cleanKey = (mediaKey || '').trim().slice(0, 160);
  const blockStart =
    typeof episodeNumber === 'number' ? getEpisodeAdBlockStart(episodeNumber) : 0;
  if (!cleanKey) {
    return {
      ok: false,
      mediaKey: '',
      unlockedBlocks: [],
      blockStart,
      blockEnd: blockStart > 0 ? blockStart + 4 : 1,
      adsCompleted: 0,
      allowed: blockStart === 0,
      adUrls: [],
    };
  }

  try {
    const params = new URLSearchParams({ mediaKey: cleanKey });
    if (typeof episodeNumber === 'number' && Number.isFinite(episodeNumber)) {
      params.set('ep', String(Math.floor(episodeNumber)));
    }
    const headers: Record<string, string> = {};
    if (memoryAdActorToken) {
      headers['X-LD-Ad-Token'] = memoryAdActorToken;
    }
    const res = await fetch(`/api/ads/unlock-status?${params.toString()}`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers,
    });
    const data = (await res.json()) as Partial<ServerAdUnlockStatusResponse> & {
      actorToken?: string;
    };
    if (typeof data.actorToken === 'string' && data.actorToken.includes('.')) {
      memoryAdActorToken = data.actorToken;
    }
    const unlockedBlocks = Array.isArray(data.unlockedBlocks)
      ? data.unlockedBlocks.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 2)
      : [];
    const resolvedBlockStart = typeof data.blockStart === 'number' ? data.blockStart : blockStart;
    const adsCompleted =
      resolvedBlockStart === 0 ? 0 : clampAdsCompleted(data.adsCompleted);
    const adUrls = Array.isArray(data.adUrls)
      ? data.adUrls.filter((u): u is string => typeof u === 'string' && u.length > 0)
      : [];
    return {
      ok: Boolean(data.ok),
      mediaKey: cleanKey,
      unlockedBlocks,
      blockStart: resolvedBlockStart,
      blockEnd:
        typeof data.blockEnd === 'number'
          ? data.blockEnd
          : resolvedBlockStart > 0
            ? resolvedBlockStart + 4
            : 1,
      adsCompleted,
      allowed:
        resolvedBlockStart === 0
          ? true
          : Boolean(data.allowed) && adsCompleted === REQUIRED_ADS_PER_BLOCK,
      adUrls,
      ...(typeof data.lastAdUrl === 'string' && data.lastAdUrl ? { lastAdUrl: data.lastAdUrl } : {}),
    };
  } catch {
    return {
      ok: false,
      mediaKey: cleanKey,
      unlockedBlocks: [],
      blockStart,
      blockEnd: blockStart > 0 ? blockStart + 4 : 1,
      adsCompleted: 0,
      allowed: blockStart === 0,
      adUrls: [],
    };
  }
}

export interface ServerAdUnlockCommitResponse {
  ok: boolean;
  reason?: string;
  mediaKey: string;
  blockStart: number;
  blockEnd: number;
  adsCompleted: 0 | 1 | 2;
  allowed: boolean;
  adUrls: string[];
  lastAdUrl?: string;
  unlockedBlocks: number[];
  error?: string;
}

export async function unlockServerAdEpisodeBlock(input: {
  mediaKey: string;
  episodeNumber: number;
  adUrl: string;
  adStep?: 1 | 2;
}): Promise<ServerAdUnlockCommitResponse> {
  const cleanKey = (input.mediaKey || '').trim().slice(0, 160);
  const blockStart = getEpisodeAdBlockStart(input.episodeNumber);
  const adStep: 1 | 2 = input.adStep === 2 ? 2 : 1;
  if (!cleanKey || blockStart < 2) {
    return {
      ok: blockStart === 0,
      mediaKey: cleanKey,
      blockStart,
      blockEnd: blockStart > 0 ? blockStart + 4 : 1,
      adsCompleted: 0,
      allowed: blockStart === 0,
      adUrls: [],
      unlockedBlocks: [],
    };
  }

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (memoryAdActorToken) {
      headers['X-LD-Ad-Token'] = memoryAdActorToken;
    }
    const res = await fetch('/api/ads/unlock', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify({
        mediaKey: cleanKey,
        episodeNumber: Math.floor(input.episodeNumber),
        adUrl: input.adUrl,
        adStep,
      }),
    });
    const data = (await res.json()) as Partial<ServerAdUnlockCommitResponse> & {
      actorToken?: string;
    };
    if (typeof data.actorToken === 'string' && data.actorToken.includes('.')) {
      memoryAdActorToken = data.actorToken;
    }
    const unlockedBlocks = Array.isArray(data.unlockedBlocks)
      ? data.unlockedBlocks.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 2)
      : [];
    const resolvedBlockStart = typeof data.blockStart === 'number' ? data.blockStart : blockStart;
    const adsCompleted = clampAdsCompleted(data.adsCompleted);
    const adUrls = Array.isArray(data.adUrls)
      ? data.adUrls.filter((u): u is string => typeof u === 'string' && u.length > 0)
      : [];
    return {
      ok: Boolean(data.ok),
      reason: data.reason,
      mediaKey: cleanKey,
      blockStart: resolvedBlockStart,
      blockEnd: typeof data.blockEnd === 'number' ? data.blockEnd : resolvedBlockStart + 4,
      adsCompleted,
      allowed: Boolean(data.allowed) && adsCompleted === REQUIRED_ADS_PER_BLOCK,
      adUrls,
      ...(typeof data.lastAdUrl === 'string' && data.lastAdUrl ? { lastAdUrl: data.lastAdUrl } : {}),
      unlockedBlocks,
      error: data.error,
    };
  } catch (err) {
    return {
      ok: false,
      mediaKey: cleanKey,
      blockStart,
      blockEnd: blockStart + 4,
      adsCompleted: 0,
      allowed: false,
      adUrls: [],
      unlockedBlocks: [],
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}
