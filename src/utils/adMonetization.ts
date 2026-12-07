export const MANDATORY_AD_URLS = [
  'https://uplcm.com/4/12056282',
  'https://uplcm.com/4/12095271',
  'https://uplcm.com/4/12095259',
  'https://affectionatestorage.com/wkWy65',
  'https://affectionatestorage.com/wqsfSj',
  'https://affectionatestorage.com/Lg2lSV',
] as const;

export const VIDEO_PLAYER_REDIRECT_URLS = MANDATORY_AD_URLS;

const AD_ROTATION_STORAGE_KEY = 'ld_ad_rotation_idx';

let memoryRotationIdx = -1;
let memoryAdActorToken = '';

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

export function shouldGateEpisodePlayback(
  episodeNumber: number,
  unlockedBlocks: readonly number[]
): boolean {
  const blockStart = getEpisodeAdBlockStart(episodeNumber);
  if (blockStart < 2) return false;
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
  unlockedBlocks: readonly number[] = []
): boolean {
  return shouldGateEpisodePlayback(toEpisode, unlockedBlocks);
}

/**
 * Rotates alternately/randomly across all 6 mandatory ad URLs without repeating
 * consecutive URLs in the same session.
 */
export function getNextAdUrl(): string {
  const total = MANDATORY_AD_URLS.length;
  let currentIdx = memoryRotationIdx;

  if (typeof window !== 'undefined' && currentIdx < 0) {
    try {
      const raw = window.sessionStorage.getItem(AD_ROTATION_STORAGE_KEY);
      const parsed = raw !== null ? Number(raw) : NaN;
      if (Number.isInteger(parsed) && parsed >= 0) {
        currentIdx = parsed;
      }
    } catch {
      // Ignore storage errors
    }
  }

  if (currentIdx < 0) {
    // Random starting offset per fresh session so traffic distributes evenly
    currentIdx = Math.floor(Math.random() * total);
  }

  const normalizedIdx = ((currentIdx % total) + total) % total;
  const selectedUrl = MANDATORY_AD_URLS[normalizedIdx];
  const nextIdx = (normalizedIdx + 1) % total;
  memoryRotationIdx = nextIdx;

  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(AD_ROTATION_STORAGE_KEY, String(nextIdx));
    } catch {
      // Ignore storage errors
    }
  }

  return selectedUrl;
}

export const getNextVideoRedirectUrl = getNextAdUrl;

export function _resetAdMonetizationStateForTest(): void {
  memoryRotationIdx = -1;
  memoryAdActorToken = '';
}

export function _setAdActorTokenForTest(token: string): void {
  memoryAdActorToken = token;
}

export interface ServerAdUnlockStatusResponse {
  ok: boolean;
  mediaKey: string;
  unlockedBlocks: number[];
  blockStart: number;
  blockEnd: number;
  allowed: boolean;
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
      allowed: blockStart === 0,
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
    return {
      ok: Boolean(data.ok),
      mediaKey: cleanKey,
      unlockedBlocks,
      blockStart: typeof data.blockStart === 'number' ? data.blockStart : blockStart,
      blockEnd:
        typeof data.blockEnd === 'number'
          ? data.blockEnd
          : blockStart > 0
            ? blockStart + 4
            : 1,
      allowed:
        typeof data.allowed === 'boolean'
          ? data.allowed
          : blockStart === 0 || unlockedBlocks.includes(blockStart),
    };
  } catch {
    return {
      ok: false,
      mediaKey: cleanKey,
      unlockedBlocks: [],
      blockStart,
      blockEnd: blockStart > 0 ? blockStart + 4 : 1,
      allowed: blockStart === 0,
    };
  }
}

export interface ServerAdUnlockCommitResponse {
  ok: boolean;
  mediaKey: string;
  blockStart: number;
  blockEnd: number;
  unlockedBlocks: number[];
  error?: string;
}

export async function unlockServerAdEpisodeBlock(input: {
  mediaKey: string;
  episodeNumber: number;
  adUrl: string;
}): Promise<ServerAdUnlockCommitResponse> {
  const cleanKey = (input.mediaKey || '').trim().slice(0, 160);
  const blockStart = getEpisodeAdBlockStart(input.episodeNumber);
  if (!cleanKey || blockStart < 2) {
    return {
      ok: blockStart === 0,
      mediaKey: cleanKey,
      blockStart,
      blockEnd: blockStart > 0 ? blockStart + 4 : 1,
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
    return {
      ok: Boolean(data.ok),
      mediaKey: cleanKey,
      blockStart: typeof data.blockStart === 'number' ? data.blockStart : blockStart,
      blockEnd: typeof data.blockEnd === 'number' ? data.blockEnd : blockStart + 4,
      unlockedBlocks,
      error: data.error,
    };
  } catch (err) {
    return {
      ok: false,
      mediaKey: cleanKey,
      blockStart,
      blockEnd: blockStart + 4,
      unlockedBlocks: [],
      error: err instanceof Error ? err.message : 'Network error',
    };
  }
}
