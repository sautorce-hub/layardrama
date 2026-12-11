export const MANDATORY_AD_URLS = [
  'https://uplcm.com/4/12468744',
  'https://uplcm.com/4/12468752',
  'https://uplcm.com/4/12468757',
  'https://affectionatestorage.com/eb1kNq',
] as const;

/** Step 1 of every 4-episode ad block always shows HilltopAds. */
export const HILLTOP_AD_URL = 'https://affectionatestorage.com/eb1kNq';

/** Step 2 of every ad block is picked at random from these Monetag URLs. */
export const MONETAG_AD_URLS = [
  'https://uplcm.com/4/12468744',
  'https://uplcm.com/4/12468752',
  'https://uplcm.com/4/12468757',
] as const;

export const VIDEO_PLAYER_REDIRECT_URLS = MANDATORY_AD_URLS;
export const REQUIRED_ADS_PER_BLOCK = 2;

const AD_ROTATION_STORAGE_KEY = 'ld_ad_rotation_idx';
const AD_LAST_URL_STORAGE_KEY = 'ld_ad_last_url';
const AD_LAST_MONETAG_URL_STORAGE_KEY = 'ld_ad_last_monetag_url';

let memoryRotationIdx = -1;
let memoryLastAdUrl = '';
let memoryAdActorToken = '';
let memoryLastMonetagUrl = '';

export interface AdBlockProgressInfo {
  adsCompleted: 0 | 1 | 2;
  adUrls?: readonly string[];
}

/**
 * Returns the 4-episode block start for a given episode number:
 * - Episode 1 (and <2): 0 (no ad gate)
 * - Episodes 2..5: 2
 * - Episodes 6..9: 6
 * - Episodes 10..13: 10
 * ...
 */
export function getEpisodeAdBlockStart(episodeNumber: number): number {
  if (!Number.isFinite(episodeNumber)) return 0;
  const ep = Math.floor(episodeNumber);
  if (ep < 2) return 0;
  return Math.floor((ep - 2) / 4) * 4 + 2;
}

export function getEpisodeAdBlockRange(
  episodeNumber: number,
  totalEpisodes = 0
): { start: number; end: number } {
  const start = getEpisodeAdBlockStart(episodeNumber);
  if (start === 0) {
    return { start: 1, end: 1 };
  }
  const rawEnd = start + 3;
  const cappedEnd =
    totalEpisodes > 0 && totalEpisodes >= start
      ? Math.min(rawEnd, Math.floor(totalEpisodes))
      : rawEnd;
  return { start, end: cappedEnd };
}

export function isEpisodeGateTriggerPoint(episodeNumber: number): boolean {
  if (!Number.isFinite(episodeNumber)) return false;
  const ep = Math.floor(episodeNumber);
  return ep >= 2 && (ep - 2) % 4 === 0;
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
 * Rotates across all 4 mandatory ad URLs without repeating consecutive URLs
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

  // Fallback if caller excluded all 4 URLs: still avoid direct duplicate with first excluded URL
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

function readStoredLastMonetagUrl(): string {
  if (memoryLastMonetagUrl) return memoryLastMonetagUrl;
  if (typeof window !== 'undefined') {
    try {
      const raw = window.sessionStorage?.getItem(AD_LAST_MONETAG_URL_STORAGE_KEY);
      if (raw && (MONETAG_AD_URLS as readonly string[]).includes(raw)) {
        memoryLastMonetagUrl = raw;
        return raw;
      }
    } catch {
      // Ignore storage errors
    }
  }
  return '';
}

function storeAdUrlSelection(url: string): void {
  memoryLastAdUrl = url;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage?.setItem(AD_LAST_URL_STORAGE_KEY, url);
    } catch {
      // Ignore storage errors
    }
  }
}

/**
 * Picks the ad URL for one step of a 4-episode ad block:
 * - Step 1 is always HilltopAds.
 * - Step 2 is a random Monetag URL, avoiding the Monetag shown as step 2
 *   in the previous block (and any URL already used in this block) when
 *   another Monetag remains, so consecutive blocks vary.
 */
export function getBlockStepAdUrl(
  step: 1 | 2,
  params: {
    currentBlockAdUrls?: readonly string[];
    previousBlockLastUrl?: string | null;
  } = {}
): string {
  if (step === 1) {
    storeAdUrlSelection(HILLTOP_AD_URL);
    return HILLTOP_AD_URL;
  }

  const excludes = new Set<string>();
  for (const url of params.currentBlockAdUrls ?? []) {
    if (url) excludes.add(url.trim());
  }
  const prevLast = (params.previousBlockLastUrl || '').trim();
  if (prevLast) excludes.add(prevLast);
  const lastMonetag = readStoredLastMonetagUrl();
  if (lastMonetag) excludes.add(lastMonetag);

  let candidates = MONETAG_AD_URLS.filter((u) => !excludes.has(u));
  if (candidates.length === 0) {
    // Fall back to avoiding only the URLs already used in this block.
    const blockExcludes = new Set(
      (params.currentBlockAdUrls ?? []).map((u) => (u || '').trim()).filter(Boolean)
    );
    candidates = MONETAG_AD_URLS.filter((u) => !blockExcludes.has(u));
  }
  if (candidates.length === 0) {
    candidates = [...MONETAG_AD_URLS];
  }

  const chosen = candidates[Math.floor(Math.random() * candidates.length)];
  memoryLastMonetagUrl = chosen;
  storeAdUrlSelection(chosen);
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage?.setItem(AD_LAST_MONETAG_URL_STORAGE_KEY, chosen);
    } catch {
      // Ignore storage errors
    }
  }
  return chosen;
}

/** Returns true when `url` is a valid ad URL for the given block step. */
export function isAdUrlForBlockStep(url: string, step: 1 | 2): boolean {
  const clean = (url || '').trim();
  if (step === 1) return clean === HILLTOP_AD_URL;
  return (MONETAG_AD_URLS as readonly string[]).includes(clean);
}

export function getNextAdUrlForBlockStep(params: {
  currentBlockAdUrls?: readonly string[];
  previousBlockLastUrl?: string | null;
  step?: 1 | 2;
}): string {
  const step: 1 | 2 =
    params.step ?? ((params.currentBlockAdUrls?.length ?? 0) >= 1 ? 2 : 1);
  return getBlockStepAdUrl(step, {
    currentBlockAdUrls: params.currentBlockAdUrls,
    previousBlockLastUrl: params.previousBlockLastUrl,
  });
}

export const getNextVideoRedirectUrl = getNextAdUrl;

export function _resetAdMonetizationStateForTest(): void {
  memoryRotationIdx = -1;
  memoryLastAdUrl = '';
  memoryAdActorToken = '';
  memoryLastMonetagUrl = '';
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
  /** True when the signed-in user holds an active 24-hour Telegram free pass. */
  freePassActive?: boolean;
  /** ISO expiry of the active free pass, when freePassActive is true. */
  freePassUntil?: string | null;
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
      blockEnd: blockStart > 0 ? blockStart + 3 : 1,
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
    const freePassActive = Boolean(data.freePassActive);
    const freePassUntil =
      typeof data.freePassUntil === 'string' && data.freePassUntil
        ? data.freePassUntil
        : null;
    let unlockedBlocks = Array.isArray(data.unlockedBlocks)
      ? data.unlockedBlocks.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 2)
      : [];
    const resolvedBlockStart = typeof data.blockStart === 'number' ? data.blockStart : blockStart;
    let adsCompleted =
      resolvedBlockStart === 0 ? 0 : clampAdsCompleted(data.adsCompleted);
    if (freePassActive && resolvedBlockStart >= 2) {
      // Free pass: the requested block counts as unlocked without any ads.
      adsCompleted = 2;
      if (!unlockedBlocks.includes(resolvedBlockStart)) {
        unlockedBlocks = [...unlockedBlocks, resolvedBlockStart].sort((a, b) => a - b);
      }
    }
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
            ? resolvedBlockStart + 3
            : 1,
      adsCompleted,
      allowed:
        resolvedBlockStart === 0
          ? true
          : freePassActive
            ? true
            : Boolean(data.allowed) && adsCompleted === REQUIRED_ADS_PER_BLOCK,
      adUrls,
      ...(typeof data.lastAdUrl === 'string' && data.lastAdUrl ? { lastAdUrl: data.lastAdUrl } : {}),
      freePassActive,
      ...(freePassUntil ? { freePassUntil } : {}),
    };
  } catch {
    return {
      ok: false,
      mediaKey: cleanKey,
      unlockedBlocks: [],
      blockStart,
      blockEnd: blockStart > 0 ? blockStart + 3 : 1,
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
      blockEnd: blockStart > 0 ? blockStart + 3 : 1,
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
      blockEnd: typeof data.blockEnd === 'number' ? data.blockEnd : resolvedBlockStart + 3,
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
      blockEnd: blockStart + 3,
      adsCompleted: 0,
      allowed: false,
      adUrls: [],
      unlockedBlocks: [],
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}
