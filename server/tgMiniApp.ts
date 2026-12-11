import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PoolClient } from 'pg';
import { telegramFetch } from './telegramFetch.ts';
import {
  getDatabaseUrl,
  getMinClaimGramMicros,
  getMinGramWithdraw,
  getTelegramBotToken,
  getTelegramBotUsername,
  getTelegramChannelUrl,
  getTelegramChannelUsername,
  JACKPOT_SEGMENT_ROLL_UNITS,
  SPIN_ROLL_SCALE,
  SPIN_SEGMENTS,
  type SpinRewardType,
  type SpinSegmentConfig,
} from './config.ts';
import {
  buildReferralCodeForUser,
  DatabaseUnavailableError,
  ensureDatabaseReady,
  getCanonicalResetPeriod,
  getPayoutRuntimeConfig,
  getPool,
  hasBlockingAntiCheatRiskFlag,
  isDatabaseEnabled,
  sanitizeDbErrorMessage,
} from './db.ts';
import { isKnownProviderRouteSlug } from '../src/constants/providerLogos.ts';

export interface TelegramWebAppUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  language_code?: string;
}

export type TelegramInitDataVerifyResult =
  | {
      valid: true;
      user: TelegramWebAppUser;
      authDate: number;
      startParam: string;
    }
  | {
      valid: false;
      reason:
        | 'missing_init_data'
        | 'bot_token_not_configured'
        | 'missing_hash'
        | 'invalid_signature'
        | 'expired_auth_date'
        | 'missing_user';
    };

export interface SpinHistoryRecord {
  id: string;
  userId: string;
  segmentId: string;
  segmentLabel: string;
  rewardType: SpinRewardType;
  gramMicros: number;
  gramAmount: number;
  spinsAwarded: number;
  isWin: boolean;
  createdAt: string;
}

export interface GramClaimRecord {
  id: string;
  userId: string;
  gramMicros: number;
  gramAmount: number;
  method: string;
  destinationAccount: string;
  accountHolderName: string;
  status: 'pending' | 'processing' | 'paid' | 'rejected';
  note: string;
  createdAt: string;
}

export interface MiniAppReferralItem {
  id: string;
  maskedReferee: string;
  watchSeconds: number;
  spinQualifySeconds: number;
  spinRewardGranted: boolean;
  spinQualifiedAt: string | null;
  spinsAwarded: number;
  status: string;
  riskFlag?: string;
  suspiciousReason?: string;
  createdAt: string;
}

export interface ParsedTelegramStartParam {
  raw: string;
  dramaId?: string;
  providerSlug?: string;
  dramaSlug?: string;
  episodeNumber?: number;
  referralCode?: string;
  isSpin?: boolean;
  targetTab?: 'ranking' | 'terbaru' | 'tg';
}

export function parseTelegramStartParam(raw: string): ParsedTelegramStartParam {
  const trimmed = (raw || '').trim();
  if (!trimmed) return { raw: '' };
  const directRef = trimmed.toUpperCase();
  if (/^(?:LD|KD)[A-F0-9]{6,12}$/.test(directRef)) {
    return { raw: trimmed, referralCode: directRef };
  }
  const spinMatch = /^spin(?:_ref_((?:LD|KD)[A-F0-9]{6,12}))?$/i.exec(trimmed);
  if (spinMatch) {
    return {
      raw: trimmed,
      isSpin: true,
      targetTab: 'tg',
      referralCode: spinMatch[1] ? spinMatch[1].toUpperCase() : undefined,
    };
  }
  const trendingMatch = /^trending(?:_ref_((?:LD|KD)[A-F0-9]{6,12}))?$/i.exec(trimmed);
  if (trendingMatch) {
    return {
      raw: trimmed,
      targetTab: 'ranking',
      referralCode: trendingMatch[1] ? trendingMatch[1].toUpperCase() : undefined,
    };
  }
  const newMatch = /^(?:new|latest|terbaru)(?:_ref_((?:LD|KD)[A-F0-9]{6,12}))?$/i.exec(trimmed);
  if (newMatch) {
    return {
      raw: trimmed,
      targetTab: 'terbaru',
      referralCode: newMatch[1] ? newMatch[1].toUpperCase() : undefined,
    };
  }
  const dramaMatch =
    /^drama_(.+?)_ep_(\d+)(?:_ref_((?:LD|KD)[A-F0-9]{6,12}))?$/i.exec(trimmed);
  if (dramaMatch) {
    const epNum = Math.max(1, Math.floor(Number(dramaMatch[2]) || 1));
    return {
      raw: trimmed,
      dramaId: dramaMatch[1],
      episodeNumber: epNum,
      referralCode: dramaMatch[3] ? dramaMatch[3].toUpperCase() : undefined,
    };
  }
  const providerSlugMatch =
    /^([a-z0-9]+)_([a-z0-9][a-z0-9_-]*?)(?:_ep_(\d+))?(?:_ref_((?:LD|KD)[A-F0-9]{6,12}))?$/i.exec(
      trimmed
    );
  if (providerSlugMatch) {
    const candidateProv = providerSlugMatch[1].toLowerCase();
    if (
      candidateProv !== 'drama' &&
      candidateProv !== 'ref' &&
      isKnownProviderRouteSlug(candidateProv)
    ) {
      const epNum = providerSlugMatch[3]
        ? Math.max(1, Math.floor(Number(providerSlugMatch[3]) || 1))
        : 1;
      return {
        raw: trimmed,
        providerSlug: candidateProv,
        dramaSlug: providerSlugMatch[2].toLowerCase(),
        episodeNumber: epNum,
        referralCode: providerSlugMatch[4]
          ? providerSlugMatch[4].toUpperCase()
          : undefined,
      };
    }
  }
  const trailingRef = /(?:^|_)ref_((?:LD|KD)[A-F0-9]{6,12})$/i.exec(trimmed);
  return {
    raw: trimmed,
    referralCode: trailingRef ? trailingRef[1].toUpperCase() : undefined,
  };
}

export type PublicSpinSegmentConfig = Omit<SpinSegmentConfig, 'weight' | 'winRateLabel'>;

export function toPublicSpinSegments(
  segments: readonly SpinSegmentConfig[] = SPIN_SEGMENTS
): PublicSpinSegmentConfig[] {
  return segments.map((seg) => {
    const { weight: _omitWeight, winRateLabel: _omitWinRateLabel, ...rest } = seg;
    return rest;
  });
}

export const REFERRAL_MILESTONE_TARGET = 3;

export interface TelegramWalletSummary {
  userId: string;
  displayName: string;
  photoURL: string | null;
  telegramId: number | null;
  telegramUsername: string;
  telegramLinked: boolean;
  telegramChannelUsername: string;
  telegramChannelUrl: string;
  telegramChannelJoined: boolean;
  telegramChannelJoinedAt: string | null;
  telegramChannelSpinGranted: boolean;
  dailyShareClaimedToday: boolean;
  dailyShareDate: string;
  dailyWatchSpinClaimedToday: boolean;
  dailyWatchRequiredSeconds: number;
  dailyCheckinClaimedToday: boolean;
  referralMilestoneTarget: number;
  referralMilestoneClaimedCount: number;
  referralMilestoneAvailableCount: number;
  referralMilestoneProgress: number;
  referralCode: string;
  hasReferrer: boolean;
  referredByCode: string | null;
  referredByStatus: 'pending_watch' | 'qualified' | 'rejected_fraud' | null;
  referredByReason: string | null;
  referredByCreatedAt: string | null;
  spinTickets: number;
  gramBalanceMicros: number;
  gramBalance: number;
  minClaimGramMicros: number;
  minClaimGram: number;
  minGramWithdraw: number;
  todayWatchSeconds: number;
  dbConnected: boolean;
  storageMode: 'postgresql' | 'preview_fallback';
  botUsername: string;
  referralSpinQualifySeconds: number;
  referralStats: {
    totalInvited: number;
    pendingCount: number;
    validSpinCount: number;
    qualifiedCount: number;
    rejectedCount: number;
    totalSpinsEarned: number;
  };
  referrals: MiniAppReferralItem[];
  segments: readonly PublicSpinSegmentConfig[];
  spinHistory: SpinHistoryRecord[];
  gramClaims: GramClaimRecord[];
}

export function microsToGram(micros: number): number {
  const safe = Math.max(0, Math.round(Number(micros) || 0));
  return Number((safe / 1_000_000).toFixed(6));
}

export function verifyTelegramWebAppInitData(
  rawInitData: string,
  botTokenOverride?: string,
  maxAgeSeconds = 86_400
): TelegramInitDataVerifyResult {
  const trimmed = (rawInitData || '').trim();
  if (!trimmed) {
    return { valid: false, reason: 'missing_init_data' };
  }
  const botToken = (botTokenOverride ?? getTelegramBotToken()).trim();
  if (!botToken) {
    return { valid: false, reason: 'bot_token_not_configured' };
  }

  const params = new URLSearchParams(trimmed);
  const hashHex = (params.get('hash') || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(hashHex)) {
    return { valid: false, reason: 'missing_hash' };
  }

  const pairs: string[] = [];
  for (const [key, value] of params.entries()) {
    if (key === 'hash') continue;
    pairs.push(`${key}=${value}`);
  }
  pairs.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const dataCheckString = pairs.join('\n');

  const secretKey = crypto
    .createHmac('sha256', 'WebAppData')
    .update(botToken)
    .digest();
  const expectedDigest = crypto
    .createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest();
  const providedDigest = Buffer.from(hashHex, 'hex');

  if (
    expectedDigest.length !== providedDigest.length ||
    !crypto.timingSafeEqual(expectedDigest, providedDigest)
  ) {
    return { valid: false, reason: 'invalid_signature' };
  }

  const authDate = Number(params.get('auth_date') || 0);
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    !Number.isFinite(authDate) ||
    authDate <= 0 ||
    (maxAgeSeconds > 0 && nowSec - authDate > maxAgeSeconds) ||
    authDate > nowSec + 300
  ) {
    return { valid: false, reason: 'expired_auth_date' };
  }

  const rawUser = params.get('user');
  if (!rawUser) {
    return { valid: false, reason: 'missing_user' };
  }

  try {
    const parsedUser = JSON.parse(rawUser) as Partial<TelegramWebAppUser>;
    const tgId = Number(parsedUser?.id);
    if (!Number.isSafeInteger(tgId) || tgId <= 0) {
      return { valid: false, reason: 'missing_user' };
    }
    const startParam = (params.get('start_param') || '').trim().slice(0, 256);
    return {
      valid: true,
      user: {
        id: tgId,
        first_name: typeof parsedUser.first_name === 'string' ? parsedUser.first_name.slice(0, 80) : undefined,
        last_name: typeof parsedUser.last_name === 'string' ? parsedUser.last_name.slice(0, 80) : undefined,
        username: typeof parsedUser.username === 'string' ? parsedUser.username.replace(/^@+/, '').slice(0, 64) : undefined,
        photo_url: typeof parsedUser.photo_url === 'string' ? parsedUser.photo_url.slice(0, 500) : undefined,
        language_code: typeof parsedUser.language_code === 'string' ? parsedUser.language_code.slice(0, 12) : undefined,
      },
      authDate,
      startParam,
    };
  } catch {
    return { valid: false, reason: 'missing_user' };
  }
}

export interface PickSpinSegmentOptions {
  excludedSegmentIds?: ReadonlySet<string> | readonly string[];
  rollOverride?: number;
  randomIntFn?: (min: number, max: number) => number;
}

const JACKPOT_ROLL_ORDER = ['gram_100', 'gram_10', 'gram_3'] as const;

export function buildSpinRollTable(
  segments: readonly SpinSegmentConfig[] = SPIN_SEGMENTS,
  excludedSegmentIds?: ReadonlySet<string> | readonly string[]
): Array<{ segment: SpinSegmentConfig; segmentIndex: number; units: number }> {
  const excludedSet =
    excludedSegmentIds instanceof Set
      ? excludedSegmentIds
      : new Set(excludedSegmentIds || []);

  const jackpotLookup = new Map<string, number>();
  let totalAllJackpotUnits = 0;
  let baseWeightSum = 0;

  for (const seg of segments) {
    if (Object.prototype.hasOwnProperty.call(JACKPOT_SEGMENT_ROLL_UNITS, seg.id)) {
      const units = JACKPOT_SEGMENT_ROLL_UNITS[seg.id as keyof typeof JACKPOT_SEGMENT_ROLL_UNITS];
      jackpotLookup.set(seg.id, units);
      totalAllJackpotUnits += units;
    } else if (seg.weight > 0) {
      baseWeightSum += Math.max(0, Math.round(seg.weight));
    }
  }

  const remainingForBase = Math.max(0, SPIN_ROLL_SCALE - totalAllJackpotUnits);
  const effectiveBaseSum = Math.max(1, baseWeightSum);

  interface WeightedCandidate {
    segment: SpinSegmentConfig;
    segmentIndex: number;
    isJackpot: boolean;
    scaledNumerator: bigint;
  }

  const orderedCandidates: WeightedCandidate[] = [];

  // Put jackpots first in deterministic roll order: gram_100 (0), gram_10 (1..1000), gram_3 (1001..3000)
  for (const jpId of JACKPOT_ROLL_ORDER) {
    const segIdx = segments.findIndex((s) => s.id === jpId);
    if (segIdx === -1 || excludedSet.has(jpId)) continue;
    const units = jackpotLookup.get(jpId) || 0;
    if (units <= 0) continue;
    orderedCandidates.push({
      segment: segments[segIdx],
      segmentIndex: segIdx,
      isJackpot: true,
      scaledNumerator: BigInt(units) * BigInt(effectiveBaseSum),
    });
  }

  // Append remaining (non-jackpot or custom) eligible segments in segment order
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (excludedSet.has(seg.id)) continue;
    if (jackpotLookup.has(seg.id)) continue;
    const w = Math.max(0, Math.round(seg.weight));
    if (w <= 0) continue;
    orderedCandidates.push({
      segment: seg,
      segmentIndex: i,
      isJackpot: false,
      scaledNumerator: BigInt(w) * BigInt(remainingForBase),
    });
  }

  if (orderedCandidates.length === 0) {
    return segments.length > 0
      ? [{ segment: segments[0], segmentIndex: 0, units: SPIN_ROLL_SCALE }]
      : [];
  }

  const totalNumerator = orderedCandidates.reduce(
    (sum, c) => sum + c.scaledNumerator,
    0n
  );

  const allocations = orderedCandidates.map((c, orderIdx) => {
    const exact = c.scaledNumerator * BigInt(SPIN_ROLL_SCALE);
    const floorUnits = Number(exact / totalNumerator);
    const remainder = exact % totalNumerator;
    return {
      orderIdx,
      segment: c.segment,
      segmentIndex: c.segmentIndex,
      isJackpot: c.isJackpot,
      units: floorUnits,
      remainder,
    };
  });

  const assignedTotal = allocations.reduce((sum, a) => sum + a.units, 0);
  const leftover = SPIN_ROLL_SCALE - assignedTotal;

  if (leftover > 0) {
    const byRemainder = [...allocations].sort((a, b) => {
      // Never inflate jackpot odds due to remainder rounding when redistributing excluded jackpots
      if (a.isJackpot !== b.isJackpot) return a.isJackpot ? 1 : -1;
      if (b.remainder !== a.remainder) return b.remainder > a.remainder ? 1 : -1;
      return a.orderIdx - b.orderIdx;
    });
    for (let i = 0; i < leftover; i += 1) {
      byRemainder[i % byRemainder.length].units += 1;
    }
  }

  return allocations.map((a) => ({
    segment: a.segment,
    segmentIndex: a.segmentIndex,
    units: a.units,
  }));
}

let cachedDefaultSpinRollTable: Array<{
  segment: SpinSegmentConfig;
  segmentIndex: number;
  units: number;
}> | null = null;

export function pickSpinSegmentServerSide(
  segments: readonly SpinSegmentConfig[] = SPIN_SEGMENTS,
  options?: PickSpinSegmentOptions
): { segment: SpinSegmentConfig; segmentIndex: number; roll: number } {
  const hasExclusions =
    options?.excludedSegmentIds instanceof Set
      ? options.excludedSegmentIds.size > 0
      : Array.isArray(options?.excludedSegmentIds) && options.excludedSegmentIds.length > 0;

  let table: Array<{ segment: SpinSegmentConfig; segmentIndex: number; units: number }>;
  if (segments === SPIN_SEGMENTS && !hasExclusions) {
    if (!cachedDefaultSpinRollTable) {
      cachedDefaultSpinRollTable = buildSpinRollTable(SPIN_SEGMENTS);
    }
    table = cachedDefaultSpinRollTable;
  } else {
    table = buildSpinRollTable(segments, options?.excludedSegmentIds);
  }
  if (table.length === 0) {
    return { segment: segments[0], segmentIndex: 0, roll: 0 };
  }

  const rawRoll =
    typeof options?.rollOverride === 'number' && Number.isFinite(options.rollOverride)
      ? Math.max(0, Math.min(SPIN_ROLL_SCALE - 1, Math.floor(options.rollOverride)))
      : (options?.randomIntFn ?? crypto.randomInt)(0, SPIN_ROLL_SCALE);

  let cursor = 0;
  for (const entry of table) {
    cursor += entry.units;
    if (rawRoll < cursor) {
      return {
        segment: entry.segment,
        segmentIndex: entry.segmentIndex,
        roll: rawRoll,
      };
    }
  }

  const lastEntry = table[table.length - 1];
  return {
    segment: lastEntry.segment,
    segmentIndex: lastEntry.segmentIndex,
    roll: rawRoll,
  };
}

interface PreviewWalletUser {
  uid: string;
  displayName: string;
  photoURL: string | null;
  telegramId: number | null;
  telegramUsername: string;
  telegramChannelJoined: boolean;
  telegramChannelJoinedAt: string | null;
  telegramChannelSpinGranted?: boolean;
  telegramChannelSpinGrantedAt?: string | null;
  freePassUntil?: string | null;
  freePassClaimedAt?: string | null;
  lastShareSpinDate?: string | null;
  lastWatchSpinDate?: string | null;
  lastCheckinSpinDate?: string | null;
  claimedReferralMilestones?: number[];
  todayWatchSeconds?: number;
  todayWatchDateKey?: string | null;
  validReferralCount?: number;
  spinTickets: number;
  gramBalanceMicros: number;
  spinHistory: SpinHistoryRecord[];
  gramClaims: GramClaimRecord[];
}

interface PreviewMiniAppStore {
  users: Record<string, PreviewWalletUser>;
  telegramIndex: Record<string, string>;
}

const PREVIEW_STORE_PATH = path.resolve(process.cwd(), '.cache', 'tg-miniapp.json');
let previewStoreMem: PreviewMiniAppStore | null = null;
let previewLockQueue: Promise<unknown> = Promise.resolve();

function withPreviewLock<T>(fn: () => Promise<T> | T): Promise<T> {
  const next = previewLockQueue.then(fn, fn);
  previewLockQueue = next.catch(() => {});
  return next;
}

function loadPreviewStore(): PreviewMiniAppStore {
  if (previewStoreMem) return previewStoreMem;
  if (process.env.KD_DISABLE_DISK_CACHE !== '1') {
    try {
      if (fs.existsSync(PREVIEW_STORE_PATH)) {
        const parsed = JSON.parse(
          fs.readFileSync(PREVIEW_STORE_PATH, 'utf8')
        ) as Partial<PreviewMiniAppStore>;
        previewStoreMem = {
          users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
          telegramIndex:
            parsed.telegramIndex && typeof parsed.telegramIndex === 'object'
              ? parsed.telegramIndex
              : {},
        };
        return previewStoreMem;
      }
    } catch {
      // Ignore corrupt cache
    }
  }
  previewStoreMem = { users: {}, telegramIndex: {} };
  return previewStoreMem;
}

function savePreviewStore(store: PreviewMiniAppStore): void {
  if (process.env.KD_DISABLE_DISK_CACHE === '1') return;
  try {
    const dir = path.dirname(PREVIEW_STORE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = `${PREVIEW_STORE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, PREVIEW_STORE_PATH);
  } catch {
    // Non-fatal in preview
  }
}

function getOrCreatePreviewUser(
  store: PreviewMiniAppStore,
  uid: string,
  defaults?: {
    displayName?: string;
    photoURL?: string | null;
    telegramId?: number | null;
    telegramUsername?: string;
  }
): PreviewWalletUser {
  let rec = store.users[uid];
  if (!rec) {
    rec = {
      uid,
      displayName: (defaults?.displayName || 'Layar Viewer').trim().slice(0, 120),
      photoURL: defaults?.photoURL ?? null,
      telegramId: defaults?.telegramId ?? null,
      telegramUsername: defaults?.telegramUsername || '',
      telegramChannelJoined: false,
      telegramChannelJoinedAt: null,
      telegramChannelSpinGranted: false,
      telegramChannelSpinGrantedAt: null,
      freePassUntil: null,
      freePassClaimedAt: null,
      lastShareSpinDate: null,
      lastWatchSpinDate: null,
      lastCheckinSpinDate: null,
      claimedReferralMilestones: [],
      todayWatchSeconds: 0,
      todayWatchDateKey: null,
      validReferralCount: 0,
      spinTickets: 0,
      gramBalanceMicros: 0,
      spinHistory: [],
      gramClaims: [],
    };
    store.users[uid] = rec;
  } else {
    if (defaults?.displayName && rec.displayName === 'Layar Viewer') {
      rec.displayName = defaults.displayName.trim().slice(0, 120);
    }
    if (defaults?.photoURL) rec.photoURL = defaults.photoURL;
    if (defaults?.telegramId) rec.telegramId = defaults.telegramId;
    if (defaults?.telegramUsername) rec.telegramUsername = defaults.telegramUsername;
  }
  return rec;
}

async function resolveActiveMiniAppPool() {
  const activePool = getPool();
  if (!activePool) return null;
  if (!getDatabaseUrl() && !isDatabaseEnabled()) {
    return null;
  }
  if (!isDatabaseEnabled()) {
    const ready = await ensureDatabaseReady();
    if (!ready) return null;
  }
  return activePool;
}

function formatTelegramUserDisplayName(tgUser: TelegramWebAppUser): string {
  const full = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ').trim();
  if (full) return full.slice(0, 120);
  if (tgUser.username) return `@${tgUser.username}`.slice(0, 120);
  return `Telegram ${tgUser.id}`;
}

export async function upsertTelegramUserAccount(input: {
  tgUser: TelegramWebAppUser;
  linkToUid?: string | null;
}): Promise<{
  uid: string;
  displayName: string;
  photoURL: string | null;
  telegramId: number;
  telegramUsername: string;
  isNewUser: boolean;
}> {
  const telegramId = input.tgUser.id;
  const telegramUsername = (input.tgUser.username || '').trim().slice(0, 64);
  const displayName = formatTelegramUserDisplayName(input.tgUser);
  const photoURL = input.tgUser.photo_url ? input.tgUser.photo_url.slice(0, 500) : null;
  const defaultUid = `tg_${telegramId}`;

  const activePool = await resolveActiveMiniAppPool();
  if (!activePool) {
    return withPreviewLock(() => {
      const store = loadPreviewStore();
      const existingByTg = store.telegramIndex[String(telegramId)];
      let targetUid = existingByTg || '';
      if (!targetUid && input.linkToUid && !store.users[input.linkToUid]?.telegramId) {
        targetUid = input.linkToUid;
      }
      if (!targetUid) {
        targetUid = defaultUid;
      }
      const isNewUser = !store.users[targetUid];
      const rec = getOrCreatePreviewUser(store, targetUid, {
        displayName,
        photoURL,
        telegramId,
        telegramUsername,
      });
      store.telegramIndex[String(telegramId)] = targetUid;
      savePreviewStore(store);
      return {
        uid: rec.uid,
        displayName: rec.displayName,
        photoURL: rec.photoURL,
        telegramId,
        telegramUsername: rec.telegramUsername,
        isNewUser,
      };
    });
  }

  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
      `tg_auth:${telegramId}`,
    ]);

    const existingTg = await client.query<{
      uid: string;
      display_name: string;
      photo_url: string | null;
    }>(
      `SELECT uid, display_name, photo_url FROM users WHERE telegram_id = $1 LIMIT 1`,
      [telegramId]
    );

    let targetUid = existingTg.rows[0]?.uid || '';
    let isNewUser = false;

    if (!targetUid && input.linkToUid) {
      const webUserRes = await client.query<{
        uid: string;
        telegram_id: string | number | null;
      }>(`SELECT uid, telegram_id FROM users WHERE uid = $1 LIMIT 1`, [input.linkToUid]);
      if (webUserRes.rows[0] && !webUserRes.rows[0].telegram_id) {
        targetUid = webUserRes.rows[0].uid;
      }
    }

    if (!targetUid) {
      targetUid = defaultUid;
      const checkUid = await client.query<{ uid: string }>(
        `SELECT uid FROM users WHERE uid = $1 LIMIT 1`,
        [targetUid]
      );
      isNewUser = checkUid.rows.length === 0;
    }

    const referralCode = buildReferralCodeForUser(targetUid);
    const initials = displayName
      .replace(/^@/, '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((s) => s[0])
      .join('')
      .toUpperCase() || 'LD';

    const upserted = await client.query<{
      uid: string;
      display_name: string;
      photo_url: string | null;
      telegram_username: string;
    }>(
      `INSERT INTO users (
         uid, email, display_name, photo_url, avatar_initials, avatar_color,
         referral_code, telegram_id, telegram_username, created_at, updated_at
       )
       VALUES ($1, '', $2, $3, $4, '#8B5CF6', $5, $6, $7, NOW(), NOW())
       ON CONFLICT (uid) DO UPDATE SET
         display_name = CASE
           WHEN users.display_name <> '' AND users.display_name <> 'Layar Viewer' THEN users.display_name
           ELSE EXCLUDED.display_name
         END,
         photo_url = COALESCE(users.photo_url, EXCLUDED.photo_url),
         referral_code = CASE WHEN users.referral_code = '' THEN EXCLUDED.referral_code ELSE users.referral_code END,
         telegram_id = EXCLUDED.telegram_id,
         telegram_username = CASE WHEN EXCLUDED.telegram_username <> '' THEN EXCLUDED.telegram_username ELSE users.telegram_username END,
         updated_at = NOW()
       RETURNING uid, display_name, photo_url, telegram_username`,
      [targetUid, displayName, photoURL, initials, referralCode, telegramId, telegramUsername]
    );

    await client.query('COMMIT');
    const row = upserted.rows[0];
    return {
      uid: row?.uid || targetUid,
      displayName: row?.display_name || displayName,
      photoURL: row?.photo_url ?? photoURL,
      telegramId,
      telegramUsername: row?.telegram_username || telegramUsername,
      isNewUser,
    };
  } catch (err) {
    try {
      await client?.query('ROLLBACK');
    } catch {
      // Ignore rollback error
    }
    throw new Error(`Telegram user sync failed: ${sanitizeDbErrorMessage(err)}`);
  } finally {
    client?.release();
  }
}

export async function getTelegramWalletSummary(
  userId: string,
  options?: {
    displayName?: string;
    photoURL?: string | null;
    timeZone?: string | null;
  }
): Promise<TelegramWalletSummary> {
  const minClaimGramMicros = getMinClaimGramMicros();
  const minGramWithdraw = getMinGramWithdraw();
  const botUsername = getTelegramBotUsername();
  const telegramChannelUsername = getTelegramChannelUsername();
  const telegramChannelUrl = getTelegramChannelUrl();
  const cfg = getPayoutRuntimeConfig();
  const dailyShareDate = getCanonicalResetPeriod().periodKey;
  const todayKey = dailyShareDate;
  const dailyWatchRequiredSeconds = cfg.dailyWatchRequiredSeconds;
  const publicSegments = toPublicSpinSegments();

  const activePool = await resolveActiveMiniAppPool();
  if (!activePool) {
    return withPreviewLock(() => {
      const store = loadPreviewStore();
      const rec = getOrCreatePreviewUser(store, userId, {
        displayName: options?.displayName,
        photoURL: options?.photoURL,
      });
      savePreviewStore(store);
      const previewValidRefs = Math.max(0, Number(rec.validReferralCount) || 0);
      const claimedMilestones = Array.isArray(rec.claimedReferralMilestones)
        ? rec.claimedReferralMilestones.filter((m) => m >= REFERRAL_MILESTONE_TARGET)
        : [];
      const eligibleMilestones = Math.floor(previewValidRefs / REFERRAL_MILESTONE_TARGET);
      let availableMilestones = 0;
      for (let i = 1; i <= eligibleMilestones; i += 1) {
        if (!claimedMilestones.includes(i * REFERRAL_MILESTONE_TARGET)) {
          availableMilestones += 1;
        }
      }
      const previewTodayWatch =
        rec.todayWatchDateKey === todayKey ? Math.max(0, Number(rec.todayWatchSeconds) || 0) : 0;
      return {
        userId: rec.uid,
        displayName: rec.displayName,
        photoURL: rec.photoURL,
        telegramId: rec.telegramId,
        telegramUsername: rec.telegramUsername,
        telegramLinked: Boolean(rec.telegramId),
        telegramChannelUsername,
        telegramChannelUrl,
        telegramChannelJoined: Boolean(rec.telegramChannelJoined),
        telegramChannelJoinedAt: rec.telegramChannelJoinedAt ?? null,
        telegramChannelSpinGranted: Boolean(rec.telegramChannelSpinGranted),
        dailyShareClaimedToday: rec.lastShareSpinDate === dailyShareDate,
        dailyShareDate,
        dailyWatchSpinClaimedToday: rec.lastWatchSpinDate === dailyShareDate,
        dailyWatchRequiredSeconds,
        dailyCheckinClaimedToday: rec.lastCheckinSpinDate === dailyShareDate,
        referralMilestoneTarget: REFERRAL_MILESTONE_TARGET,
        referralMilestoneClaimedCount: claimedMilestones.length,
        referralMilestoneAvailableCount: availableMilestones,
        referralMilestoneProgress: previewValidRefs % REFERRAL_MILESTONE_TARGET,
        referralCode: buildReferralCodeForUser(rec.uid),
        hasReferrer: false,
        referredByCode: null,
        referredByStatus: null,
        referredByReason: null,
        referredByCreatedAt: null,
        spinTickets: rec.spinTickets,
        gramBalanceMicros: rec.gramBalanceMicros,
        gramBalance: microsToGram(rec.gramBalanceMicros),
        minClaimGramMicros,
        minClaimGram: microsToGram(minClaimGramMicros),
        minGramWithdraw,
        todayWatchSeconds: previewTodayWatch,
        dbConnected: false,
        storageMode: 'preview_fallback',
        botUsername,
        referralSpinQualifySeconds: cfg.referralSpinQualifySeconds,
        referralStats: {
          totalInvited: previewValidRefs,
          pendingCount: 0,
          validSpinCount: previewValidRefs,
          qualifiedCount: previewValidRefs,
          rejectedCount: 0,
          totalSpinsEarned: previewValidRefs,
        },
        referrals: [],
        segments: publicSegments,
        spinHistory: (rec.spinHistory || []).slice(0, 25),
        gramClaims: (rec.gramClaims || []).slice(0, 20),
      };
    });
  }

  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();

    await client.query(
      `INSERT INTO users (uid, email, display_name, referral_code, updated_at)
       VALUES ($1, '', $2, $3, NOW())
       ON CONFLICT (uid) DO NOTHING`,
      [
        userId,
        (options?.displayName || 'Layar Viewer').slice(0, 120),
        buildReferralCodeForUser(userId),
      ]
    );

    const [
      userRes,
      historyRes,
      claimsRes,
      referralsRes,
      referredByRes,
      watchTodayRes,
      dailyShareRes,
      dailyWatchRes,
      dailyCheckinRes,
      milestoneRes,
      refCountsRes,
    ] = await Promise.all([
      client.query<{
        uid: string;
        display_name: string;
        photo_url: string | null;
        telegram_id: string | number | null;
        telegram_username: string;
        referral_code: string;
        spin_tickets: number;
        gram_balance_micros: string | number;
        telegram_channel_joined: boolean | null;
        telegram_channel_joined_at: Date | string | null;
        telegram_channel_spin_granted: boolean | null;
      }>(
        `SELECT uid, display_name, photo_url, telegram_id, telegram_username, referral_code, spin_tickets, gram_balance_micros,
                COALESCE(telegram_channel_joined, FALSE) AS telegram_channel_joined,
                telegram_channel_joined_at,
                COALESCE(telegram_channel_spin_granted, FALSE) AS telegram_channel_spin_granted
         FROM users WHERE uid = $1 LIMIT 1`,
        [userId]
      ),
      client.query<{
        id: string;
        user_id: string;
        segment_id: string;
        segment_label: string;
        reward_type: string | null;
        gram_micros: string | number;
        spins_awarded: number | null;
        is_win: boolean;
        created_at: Date;
      }>(
        `SELECT id, user_id, segment_id, segment_label,
                COALESCE(reward_type, 'gram') AS reward_type, gram_micros,
                COALESCE(spins_awarded, 0) AS spins_awarded,
                is_win, created_at
         FROM spin_history WHERE user_id = $1 ORDER BY created_at DESC LIMIT 25`,
        [userId]
      ),
      client.query<{
        id: string;
        user_id: string;
        gram_micros: string | number;
        method: string;
        destination_account: string;
        account_holder_name: string;
        status: string;
        note: string;
        created_at: Date;
      }>(
        `SELECT id, user_id, gram_micros, method, destination_account, account_holder_name, status, note, created_at
         FROM gram_claims WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`,
        [userId]
      ),
      client.query<{
        id: string;
        referee_uid: string;
        status: string;
        risk_flag: string | null;
        suspicious_reason: string | null;
        watch_seconds: number | null;
        spin_reward_granted: boolean | null;
        spin_reward_granted_at: Date | null;
        created_at: Date;
        referee_name: string | null;
        verified_watch_seconds: number | null;
      }>(
        `SELECT r.id, r.referee_uid, r.status,
                r.risk_flag, r.suspicious_reason,
                COALESCE(r.watch_seconds, 0) AS watch_seconds,
                COALESCE(r.spin_reward_granted, FALSE) AS spin_reward_granted,
                r.spin_reward_granted_at, r.created_at,
                u.display_name AS referee_name,
                COALESCE(t.verified_watch_seconds, 0) AS verified_watch_seconds
         FROM referrals r
         LEFT JOIN users u ON u.uid = r.referee_uid
         LEFT JOIN watch_telemetry t ON t.user_id = r.referee_uid
         WHERE r.referrer_uid = $1
         ORDER BY r.created_at DESC
         LIMIT 50`,
        [userId]
      ).catch((err) => {
        console.warn('[PostgreSQL] referrals list query warning:', sanitizeDbErrorMessage(err));
        return { rows: [] };
      }),
      client.query<{
        referral_code: string;
        status: string;
        suspicious_reason: string | null;
        created_at: Date | string;
      }>(
        `SELECT referral_code, status, suspicious_reason, created_at
         FROM referrals
         WHERE referee_uid = $1
         LIMIT 1`,
        [userId]
      ).catch((err) => {
        console.warn('[PostgreSQL] referredBy query warning:', sanitizeDbErrorMessage(err));
        return { rows: [] };
      }),
      client.query<{ today_watch_seconds: number; today_date_key: string }>(
        `SELECT today_watch_seconds, today_date_key FROM watch_telemetry WHERE user_id = $1 LIMIT 1`,
        [userId]
      ).catch(() => ({ rows: [] })),
      client.query<{ id: string }>(
        `SELECT id FROM daily_share_spins WHERE user_id = $1 AND share_date = $2 LIMIT 1`,
        [userId, dailyShareDate]
      ).catch(() => ({ rows: [] })),
      client.query<{ id: string }>(
        `SELECT id FROM daily_watch_spin_claims WHERE user_id = $1 AND claim_date = $2 LIMIT 1`,
        [userId, dailyShareDate]
      ).catch(() => ({ rows: [] })),
      client.query<{ id: string }>(
        `SELECT id FROM daily_checkin_spins WHERE user_id = $1 AND checkin_date = $2 LIMIT 1`,
        [userId, dailyShareDate]
      ).catch(() => ({ rows: [] })),
      client.query<{ milestone_count: number }>(
        `SELECT milestone_count FROM referral_milestone_spin_logs WHERE user_id = $1 ORDER BY milestone_count ASC`,
        [userId]
      ).catch(() => ({ rows: [] })),
      client.query<{
        active_invited: number;
        pending_count: number;
        valid_spin_count: number;
        rejected_count: number;
      }>(
        `SELECT
                COUNT(*) FILTER (WHERE status IN ('pending_watch', 'qualified'))::int AS active_invited,
                COUNT(*) FILTER (WHERE status = 'pending_watch' AND COALESCE(spin_reward_granted, FALSE) = FALSE)::int AS pending_count,
                COUNT(*) FILTER (WHERE COALESCE(spin_reward_granted, FALSE) = TRUE OR status = 'qualified')::int AS valid_spin_count,
                COUNT(*) FILTER (WHERE status = 'rejected_fraud')::int AS rejected_count
         FROM referrals
         WHERE referrer_uid = $1`,
        [userId]
      ).catch((err) => {
        console.warn('[PostgreSQL] refCounts query warning:', sanitizeDbErrorMessage(err));
        return { rows: [] };
      }),
    ]);

    const u = userRes.rows[0];
    const gramBalanceMicros = Math.max(0, Number(u?.gram_balance_micros) || 0);
    const telegramId = u?.telegram_id ? Number(u.telegram_id) : null;
    const mappedReferrals: MiniAppReferralItem[] = referralsRes.rows.map((r) => {
      const ws = Math.max(
        0,
        Number(r.verified_watch_seconds) || 0,
        Number(r.watch_seconds) || 0
      );
      const granted = Boolean(r.spin_reward_granted);
      const rawName = (r.referee_name || r.referee_uid || 'User').trim();
      const masked =
        rawName.length <= 2
          ? `${rawName[0] || 'U'}***`
          : `${rawName.slice(0, 2)}***${rawName.slice(-1)}`;
      return {
        id: r.id,
        maskedReferee: masked,
        watchSeconds: ws,
        spinQualifySeconds: cfg.referralSpinQualifySeconds,
        spinRewardGranted: granted,
        spinQualifiedAt:
          r.spin_reward_granted_at instanceof Date
            ? r.spin_reward_granted_at.toISOString()
            : null,
        spinsAwarded: granted ? cfg.referralSpinRewardTickets : 0,
        status: r.status,
        ...(r.risk_flag ? { riskFlag: r.risk_flag } : {}),
        ...(r.suspicious_reason ? { suspiciousReason: r.suspicious_reason } : {}),
        createdAt:
          r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      };
    });

    const referredByRow = referredByRes.rows[0] || null;
    const referredByCode = referredByRow?.referral_code || null;
    const referredByStatus =
      referredByRow && ['pending_watch', 'qualified', 'rejected_fraud'].includes(referredByRow.status)
        ? (referredByRow.status as 'pending_watch' | 'qualified' | 'rejected_fraud')
        : referredByCode
        ? 'pending_watch'
        : null;
    const referredByReason = referredByRow?.suspicious_reason || null;
    const referredByCreatedAt = referredByRow?.created_at
      ? referredByRow.created_at instanceof Date
        ? referredByRow.created_at.toISOString()
        : String(referredByRow.created_at)
      : null;

    const watchTodayRow = watchTodayRes.rows[0];
    const todayWatchSeconds =
      watchTodayRow && watchTodayRow.today_date_key === todayKey
        ? Math.max(0, Number(watchTodayRow.today_watch_seconds) || 0)
        : 0;

    const mappedPendingCount = mappedReferrals.filter(
      (r) => r.status === 'pending_watch' && !r.spinRewardGranted
    ).length;
    const mappedValidCount = mappedReferrals.filter((r) => r.spinRewardGranted).length;
    const mappedRejectedCount = mappedReferrals.filter(
      (r) => r.status === 'rejected_fraud'
    ).length;
    const pendingCount = Math.max(
      mappedPendingCount,
      Number(refCountsRes.rows[0]?.pending_count) || 0
    );
    const validSpinCount = Math.max(
      mappedValidCount,
      Number(refCountsRes.rows[0]?.valid_spin_count) || 0
    );
    const rejectedCount = Math.max(
      mappedRejectedCount,
      Number(refCountsRes.rows[0]?.rejected_count) || 0
    );
    const totalInvited = Math.max(
      pendingCount + validSpinCount,
      Number(refCountsRes.rows[0]?.active_invited) || 0
    );
    const claimedMilestoneSet = new Set(
      (milestoneRes.rows || [])
        .map((r) => Number(r.milestone_count) || 0)
        .filter((n) => n >= REFERRAL_MILESTONE_TARGET && n % REFERRAL_MILESTONE_TARGET === 0)
    );
    const eligibleMilestoneTotal = Math.floor(validSpinCount / REFERRAL_MILESTONE_TARGET);
    let referralMilestoneAvailableCount = 0;
    for (let i = 1; i <= eligibleMilestoneTotal; i += 1) {
      if (!claimedMilestoneSet.has(i * REFERRAL_MILESTONE_TARGET)) {
        referralMilestoneAvailableCount += 1;
      }
    }

    return {
      userId,
      displayName: u?.display_name || options?.displayName || 'Layar Viewer',
      photoURL: u?.photo_url ?? options?.photoURL ?? null,
      telegramId,
      telegramUsername: u?.telegram_username || '',
      telegramLinked: Boolean(telegramId),
      telegramChannelUsername,
      telegramChannelUrl,
      telegramChannelJoined: Boolean(u?.telegram_channel_joined),
      telegramChannelJoinedAt:
        u?.telegram_channel_joined_at instanceof Date
          ? u.telegram_channel_joined_at.toISOString()
          : u?.telegram_channel_joined_at
          ? String(u.telegram_channel_joined_at)
          : null,
      telegramChannelSpinGranted: Boolean(u?.telegram_channel_spin_granted),
      dailyShareClaimedToday: (dailyShareRes.rows?.length ?? 0) > 0,
      dailyShareDate,
      dailyWatchSpinClaimedToday: (dailyWatchRes.rows?.length ?? 0) > 0,
      dailyWatchRequiredSeconds,
      dailyCheckinClaimedToday: (dailyCheckinRes.rows?.length ?? 0) > 0,
      referralMilestoneTarget: REFERRAL_MILESTONE_TARGET,
      referralMilestoneClaimedCount: claimedMilestoneSet.size,
      referralMilestoneAvailableCount,
      referralMilestoneProgress: validSpinCount % REFERRAL_MILESTONE_TARGET,
      referralCode: u?.referral_code || buildReferralCodeForUser(userId),
      hasReferrer: Boolean(referredByCode),
      referredByCode,
      referredByStatus,
      referredByReason,
      referredByCreatedAt,
      spinTickets: Math.max(0, Number(u?.spin_tickets) || 0),
      gramBalanceMicros,
      gramBalance: microsToGram(gramBalanceMicros),
      minClaimGramMicros,
      minClaimGram: microsToGram(minClaimGramMicros),
      minGramWithdraw,
      todayWatchSeconds,
      dbConnected: true,
      storageMode: 'postgresql',
      botUsername,
      referralSpinQualifySeconds: cfg.referralSpinQualifySeconds,
      referralStats: {
        totalInvited,
        pendingCount,
        validSpinCount,
        qualifiedCount: validSpinCount,
        rejectedCount,
        totalSpinsEarned:
          validSpinCount * cfg.referralSpinRewardTickets + claimedMilestoneSet.size,
      },
      referrals: mappedReferrals,
      segments: publicSegments,
      spinHistory: historyRes.rows.map((r) => {
        const gm = Math.max(0, Number(r.gram_micros) || 0);
        const rawType = String(r.reward_type || 'gram');
        const rewardType: SpinRewardType =
          rawType === 'spin' || rawType === 'retry' ? rawType : 'gram';
        return {
          id: r.id,
          userId: r.user_id,
          segmentId: r.segment_id,
          segmentLabel: r.segment_label,
          rewardType,
          gramMicros: gm,
          gramAmount: microsToGram(gm),
          spinsAwarded: Math.max(0, Number(r.spins_awarded) || 0),
          isWin: Boolean(r.is_win),
          createdAt:
            r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        };
      }),
      gramClaims: claimsRes.rows.map((r) => {
        const gm = Math.max(0, Number(r.gram_micros) || 0);
        return {
          id: r.id,
          userId: r.user_id,
          gramMicros: gm,
          gramAmount: microsToGram(gm),
          method: r.method,
          destinationAccount: r.destination_account,
          accountHolderName: r.account_holder_name,
          status: (['pending', 'processing', 'paid', 'rejected'].includes(r.status)
            ? r.status
            : 'pending') as GramClaimRecord['status'],
          note: r.note || '',
          createdAt:
            r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
        };
      }),
    };
  } finally {
    client?.release();
  }
}

const JACKPOT_GLOBAL_30_DAYS_MS = 30 * 86_400_000;

export async function executeLuckySpin(input: {
  userId: string;
  rollOverride?: number;
}): Promise<
  | {
      ok: true;
      spin: SpinHistoryRecord;
      segmentIndex: number;
      spinTickets: number;
      gramBalanceMicros: number;
      gramBalance: number;
    }
  | {
      ok: false;
      reason: 'no_spin_tickets' | 'anti_cheat_blocked';
      spinTickets: number;
      gramBalanceMicros: number;
      gramBalance: number;
    }
> {
  const wibTodayStart = getCanonicalResetPeriod().periodStartAt;
  const thirtyDaysAgo = new Date(Date.now() - JACKPOT_GLOBAL_30_DAYS_MS);
  const wibTodayStartMs = wibTodayStart.getTime();
  const thirtyDaysAgoMs = thirtyDaysAgo.getTime();

  const activePool = await resolveActiveMiniAppPool();
  if (!activePool) {
    return withPreviewLock(() => {
      const store = loadPreviewStore();
      const rec = getOrCreatePreviewUser(store, input.userId);
      if (rec.spinTickets < 1) {
        return {
          ok: false as const,
          reason: 'no_spin_tickets' as const,
          spinTickets: rec.spinTickets,
          gramBalanceMicros: rec.gramBalanceMicros,
          gramBalance: microsToGram(rec.gramBalanceMicros),
        };
      }

      const excludedJackpots = new Set<string>();
      for (const u of Object.values(store.users)) {
        for (const item of u.spinHistory || []) {
          const ts = Date.parse(item.createdAt || '');
          if (item.segmentId === 'gram_10' && Number.isFinite(ts) && ts >= wibTodayStartMs) {
            excludedJackpots.add('gram_10');
          }
          if (item.segmentId === 'gram_100' && Number.isFinite(ts) && ts >= thirtyDaysAgoMs) {
            excludedJackpots.add('gram_100');
          }
        }
      }
      for (const item of rec.spinHistory || []) {
        const ts = Date.parse(item.createdAt || '');
        if (item.segmentId === 'gram_10' && Number.isFinite(ts) && ts >= thirtyDaysAgoMs) {
          excludedJackpots.add('gram_10');
        }
        if (item.segmentId === 'gram_100') {
          excludedJackpots.add('gram_100');
        }
      }

      const { segment, segmentIndex } = pickSpinSegmentServerSide(SPIN_SEGMENTS, {
        excludedSegmentIds: excludedJackpots,
        rollOverride: input.rollOverride,
      });
      rec.spinTickets = Math.max(0, rec.spinTickets - 1 + (segment.spinsAwarded || 0));
      rec.gramBalanceMicros += segment.gramMicros || 0;
      const spin: SpinHistoryRecord = {
        id: crypto.randomUUID(),
        userId: rec.uid,
        segmentId: segment.id,
        segmentLabel: segment.label,
        rewardType: segment.rewardType,
        gramMicros: segment.gramMicros,
        gramAmount: segment.gramAmount,
        spinsAwarded: segment.spinsAwarded,
        isWin: segment.isWin,
        createdAt: new Date().toISOString(),
      };
      rec.spinHistory.unshift(spin);
      if (rec.spinHistory.length > 80) rec.spinHistory.length = 80;
      savePreviewStore(store);
      return {
        ok: true as const,
        spin,
        segmentIndex,
        spinTickets: rec.spinTickets,
        gramBalanceMicros: rec.gramBalanceMicros,
        gramBalance: microsToGram(rec.gramBalanceMicros),
      };
    });
  }

  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
      `points:${input.userId}`,
    ]);

    const secSigRes = await client.query<{ risk_flag: string }>(
      `SELECT risk_flag FROM user_security_signals WHERE user_id = $1 LIMIT 1`,
      [input.userId]
    );
    if (hasBlockingAntiCheatRiskFlag(secSigRes.rows[0]?.risk_flag)) {
      await client.query('COMMIT');
      return {
        ok: false,
        reason: 'anti_cheat_blocked',
        spinTickets: 0,
        gramBalanceMicros: 0,
        gramBalance: 0,
      };
    }

    const userLock = await client.query<{
      spin_tickets: number;
      gram_balance_micros: string | number;
    }>(
      `SELECT spin_tickets, gram_balance_micros FROM users WHERE uid = $1 FOR UPDATE`,
      [input.userId]
    );
    const currentTickets = Math.max(0, Number(userLock.rows[0]?.spin_tickets) || 0);
    const currentGramMicros = Math.max(0, Number(userLock.rows[0]?.gram_balance_micros) || 0);

    if (userLock.rows.length === 0 || currentTickets < 1) {
      await client.query('COMMIT');
      return {
        ok: false,
        reason: 'no_spin_tickets',
        spinTickets: currentTickets,
        gramBalanceMicros: currentGramMicros,
        gramBalance: microsToGram(currentGramMicros),
      };
    }

    // Check global + per-user jackpot quotas inside the same transaction
    const quotaRes = await client.query<{
      global_gram10_today: number;
      global_gram100_30d: number;
      user_gram10_30d: number;
      user_gram100_lifetime: number;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE segment_id = 'gram_10' AND created_at >= $2)::int AS global_gram10_today,
         COUNT(*) FILTER (WHERE segment_id = 'gram_100' AND created_at >= $3)::int AS global_gram100_30d,
         COUNT(*) FILTER (WHERE user_id = $1 AND segment_id = 'gram_10' AND created_at >= $3)::int AS user_gram10_30d,
         COUNT(*) FILTER (WHERE user_id = $1 AND segment_id = 'gram_100')::int AS user_gram100_lifetime
       FROM spin_history
       WHERE segment_id IN ('gram_10', 'gram_100')`,
      [input.userId, wibTodayStart, thirtyDaysAgo]
    );

    const qRow = quotaRes.rows[0];
    const excludedJackpots = new Set<string>();
    if ((Number(qRow?.global_gram10_today) || 0) >= 1 || (Number(qRow?.user_gram10_30d) || 0) >= 1) {
      excludedJackpots.add('gram_10');
    }
    if ((Number(qRow?.global_gram100_30d) || 0) >= 1 || (Number(qRow?.user_gram100_lifetime) || 0) >= 1) {
      excludedJackpots.add('gram_100');
    }

    // Server-side authoritative RNG spin (billion-basis, independent per spin, no pity/boost)
    let picked = pickSpinSegmentServerSide(SPIN_SEGMENTS, {
      excludedSegmentIds: excludedJackpots,
      rollOverride: input.rollOverride,
    });

    // Global cross-user concurrency safeguard for gram_10 / gram_100
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (picked.segment.id !== 'gram_10' && picked.segment.id !== 'gram_100') {
        break;
      }
      const jpId = picked.segment.id;
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
        `jackpot_global:${jpId}`,
      ]);
      const globalRecheck = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM spin_history WHERE segment_id = $1 AND created_at >= $2`,
        [jpId, jpId === 'gram_10' ? wibTodayStart : thirtyDaysAgo]
      );
      if ((Number(globalRecheck.rows[0]?.cnt) || 0) >= 1) {
        excludedJackpots.add(jpId);
        picked = pickSpinSegmentServerSide(SPIN_SEGMENTS, {
          excludedSegmentIds: excludedJackpots,
        });
      } else {
        break;
      }
    }

    const { segment, segmentIndex } = picked;
    const spinNetDelta = -1 + Math.max(0, segment.spinsAwarded || 0);
    const gramDelta = Math.max(0, segment.gramMicros || 0);

    const updatedUser = await client.query<{
      spin_tickets: number;
      gram_balance_micros: string | number;
    }>(
      `UPDATE users
       SET spin_tickets = GREATEST(0, COALESCE(spin_tickets, 0) + $3),
           gram_balance_micros = COALESCE(gram_balance_micros, 0) + $2,
           updated_at = NOW()
       WHERE uid = $1
       RETURNING spin_tickets, gram_balance_micros`,
      [input.userId, gramDelta, spinNetDelta]
    );

    const spinId = crypto.randomUUID();
    const spinRes = await client.query<{ created_at: Date }>(
      `INSERT INTO spin_history (id, user_id, segment_id, segment_label, reward_type, gram_micros, points_awarded, spins_awarded, is_win, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, 0, $7, $8, NOW())
       RETURNING created_at`,
      [
        spinId,
        input.userId,
        segment.id,
        segment.label,
        segment.rewardType,
        gramDelta,
        segment.spinsAwarded || 0,
        segment.isWin,
      ]
    );

    await client.query('COMMIT');

    const nextTickets = Math.max(
      0,
      Number(updatedUser.rows[0]?.spin_tickets ?? currentTickets + spinNetDelta) || 0
    );
    const nextGramMicros = Math.max(
      0,
      Number(updatedUser.rows[0]?.gram_balance_micros) || currentGramMicros + gramDelta
    );

    return {
      ok: true,
      spin: {
        id: spinId,
        userId: input.userId,
        segmentId: segment.id,
        segmentLabel: segment.label,
        rewardType: segment.rewardType,
        gramMicros: gramDelta,
        gramAmount: segment.gramAmount,
        spinsAwarded: segment.spinsAwarded || 0,
        isWin: segment.isWin,
        createdAt: spinRes.rows[0]?.created_at?.toISOString() || new Date().toISOString(),
      },
      segmentIndex,
      spinTickets: nextTickets,
      gramBalanceMicros: nextGramMicros,
      gramBalance: microsToGram(nextGramMicros),
    };
  } catch (err) {
    try {
      await client?.query('ROLLBACK');
    } catch {
      // Ignore rollback error
    }
    throw new Error(`Lucky spin failed: ${sanitizeDbErrorMessage(err)}`);
  } finally {
    client?.release();
  }
}

export const ALLOWED_GRAM_CLAIM_METHODS = new Set([
  'telegram_wallet',
  'ton_wallet',
]);

export async function verifyTelegramChannelMembership(input: {
  userId: string;
  fetchImpl?: typeof fetch;
}): Promise<
  | {
      ok: true;
      joined: boolean;
      status: string;
      channelUsername: string;
      channelUrl: string;
      spinAwarded: number;
    }
  | {
      ok: false;
      joined: false;
      reason: 'channel_not_configured' | 'bot_token_not_configured' | 'telegram_not_linked' | 'api_error';
      channelUsername: string;
      channelUrl: string;
      error?: string;
    }
> {
  const channelUsername = getTelegramChannelUsername();
  const channelUrl = getTelegramChannelUrl();
  if (!channelUsername) {
    return {
      ok: false,
      joined: false,
      reason: 'channel_not_configured',
      channelUsername: '',
      channelUrl: '',
      error: 'TELEGRAM_CHANNEL_USERNAME belum dikonfigurasi di server.',
    };
  }

  const botToken = getTelegramBotToken();
  if (!botToken) {
    return {
      ok: false,
      joined: false,
      reason: 'bot_token_not_configured',
      channelUsername,
      channelUrl,
      error: 'TELEGRAM_BOT_TOKEN belum dikonfigurasi di server.',
    };
  }

  const fetchFn = input.fetchImpl ?? telegramFetch;
  const activePool = await resolveActiveMiniAppPool();

  let telegramId: number | null = null;
  if (!activePool) {
    const store = loadPreviewStore();
    telegramId = store.users[input.userId]?.telegramId ?? null;
  } else {
    const res = await activePool.query<{ telegram_id: string | number | null }>(
      `SELECT telegram_id FROM users WHERE uid = $1 LIMIT 1`,
      [input.userId]
    );
    const rawId = res.rows[0]?.telegram_id;
    telegramId = rawId ? Number(rawId) : null;
  }

  if (!telegramId || !Number.isSafeInteger(telegramId) || telegramId <= 0) {
    return {
      ok: false,
      joined: false,
      reason: 'telegram_not_linked',
      channelUsername,
      channelUrl,
      error: 'Buka via Telegram Mini App terlebih dahulu untuk menautkan akun Telegram Anda.',
    };
  }

  if (typeof fetchFn !== 'function') {
    return {
      ok: false,
      joined: false,
      reason: 'api_error',
      channelUsername,
      channelUrl,
      error: 'Fetch API unavailable.',
    };
  }

  const endpoint = `https://api.telegram.org/bot${encodeURIComponent(botToken)}/getChatMember?chat_id=${encodeURIComponent(`@${channelUsername}`)}&user_id=${encodeURIComponent(String(telegramId))}`;
  let joined = false;
  let memberStatus = 'left';

  try {
    const apiRes = await fetchFn(endpoint, {
      method: 'GET',
      signal: AbortSignal.timeout(8_000),
    });
    const body = (await apiRes.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
      result?: { status?: string; is_member?: boolean };
    };
    if (!apiRes.ok || !body.ok) {
      return {
        ok: false,
        joined: false,
        reason: 'api_error',
        channelUsername,
        channelUrl,
        error: body.description || `Telegram API HTTP ${apiRes.status}`,
      };
    }
    memberStatus = String(body.result?.status || 'left').toLowerCase();
    joined =
      memberStatus === 'creator' ||
      memberStatus === 'administrator' ||
      memberStatus === 'member' ||
      (memberStatus === 'restricted' && Boolean(body.result?.is_member));
  } catch (err) {
    return {
      ok: false,
      joined: false,
      reason: 'api_error',
      channelUsername,
      channelUrl,
      error: err instanceof Error ? err.message : 'Gagal menghubungi Telegram API.',
    };
  }

  let spinAwarded = 0;
  if (!activePool) {
    await withPreviewLock(() => {
      const store = loadPreviewStore();
      const rec = getOrCreatePreviewUser(store, input.userId);
      rec.telegramChannelJoined = joined;
      rec.telegramChannelJoinedAt = joined
        ? rec.telegramChannelJoinedAt || new Date().toISOString()
        : null;
      if (joined && !rec.telegramChannelSpinGranted) {
        rec.telegramChannelSpinGranted = true;
        rec.telegramChannelSpinGrantedAt = new Date().toISOString();
        rec.spinTickets = Math.max(0, rec.spinTickets || 0) + 1;
        spinAwarded = 1;
      }
      savePreviewStore(store);
    });
  } else {
    let client: PoolClient | null = null;
    try {
      client = await activePool.connect();
      await client.query('BEGIN');
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
        `tg_ch:${input.userId}`,
      ]);
      const curRes = await client.query<{
        telegram_channel_spin_granted: boolean | null;
      }>(
        `SELECT COALESCE(telegram_channel_spin_granted, FALSE) AS telegram_channel_spin_granted
         FROM users WHERE uid = $1 FOR UPDATE`,
        [input.userId]
      );
      const alreadyGranted = Boolean(curRes.rows[0]?.telegram_channel_spin_granted);
      const shouldGrantSpin = joined && !alreadyGranted;
      await client.query(
        `UPDATE users
         SET telegram_channel_joined = $2,
             telegram_channel_joined_at = CASE WHEN $2 THEN COALESCE(telegram_channel_joined_at, NOW()) ELSE NULL END,
             telegram_channel_spin_granted = CASE WHEN $3 THEN TRUE ELSE telegram_channel_spin_granted END,
             telegram_channel_spin_granted_at = CASE WHEN $3 THEN NOW() ELSE telegram_channel_spin_granted_at END,
             spin_tickets = CASE WHEN $3 THEN COALESCE(spin_tickets, 0) + 1 ELSE COALESCE(spin_tickets, 0) END,
             updated_at = NOW()
         WHERE uid = $1`,
        [input.userId, joined, shouldGrantSpin]
      );
      await client.query('COMMIT');
      spinAwarded = shouldGrantSpin ? 1 : 0;
    } catch (err) {
      try {
        await client?.query('ROLLBACK');
      } catch {
        // Ignore rollback error
      }
      throw new Error(`Channel verification sync failed: ${sanitizeDbErrorMessage(err)}`);
    } finally {
      client?.release();
    }
  }

  return {
    ok: true,
    joined,
    status: memberStatus,
    channelUsername,
    channelUrl,
    spinAwarded,
  };
}

export const FREE_PASS_DURATION_HOURS = 24;

export interface FreePassStatus {
  ok: true;
  /** The user has claimed the one-time free pass before (even if expired). */
  claimed: boolean;
  /** free_pass_until is in the future. */
  active: boolean;
  freePassUntil: string | null;
  freePassClaimedAt: string | null;
  telegramLinked: boolean;
  telegramChannelJoined: boolean;
}

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

/**
 * Reads the one-time 24-hour Telegram free pass state for a user. Never throws
 * for a missing user row: an unknown uid simply reports "not claimed".
 */
export async function getFreePassStatus(input: {
  userId: string;
}): Promise<FreePassStatus> {
  const activePool = await resolveActiveMiniAppPool();
  if (!activePool) {
    return withPreviewLock(() => {
      const store = loadPreviewStore();
      const rec = store.users[input.userId];
      const until = toIsoOrNull(rec?.freePassUntil);
      return {
        ok: true as const,
        claimed: Boolean(rec?.freePassClaimedAt),
        active: Boolean(until && new Date(until).getTime() > Date.now()),
        freePassUntil: until,
        freePassClaimedAt: toIsoOrNull(rec?.freePassClaimedAt),
        telegramLinked: Boolean(rec?.telegramId),
        telegramChannelJoined: Boolean(rec?.telegramChannelJoined),
      };
    });
  }

  const res = await activePool.query<{
    telegram_id: string | number | null;
    free_pass_until: Date | string | null;
    free_pass_claimed_at: Date | string | null;
    telegram_channel_joined: boolean | null;
  }>(
    `SELECT telegram_id, free_pass_until, free_pass_claimed_at,
            COALESCE(telegram_channel_joined, FALSE) AS telegram_channel_joined
     FROM users WHERE uid = $1 LIMIT 1`,
    [input.userId]
  );
  const row = res.rows[0];
  const until = toIsoOrNull(row?.free_pass_until);
  return {
    ok: true,
    claimed: Boolean(row?.free_pass_claimed_at),
    active: Boolean(until && new Date(until).getTime() > Date.now()),
    freePassUntil: until,
    freePassClaimedAt: toIsoOrNull(row?.free_pass_claimed_at),
    telegramLinked: Boolean(row?.telegram_id),
    telegramChannelJoined: Boolean(row?.telegram_channel_joined),
  };
}

export type ClaimFreePassResult =
  | {
      ok: true;
      granted: true;
      freePassUntil: string;
      freePassClaimedAt: string;
      spinAwarded: number;
      channelUsername: string;
      channelUrl: string;
    }
  | {
      ok: false;
      reason:
        | 'not_joined'
        | 'already_claimed'
        | 'telegram_not_linked'
        | 'channel_not_configured'
        | 'bot_token_not_configured'
        | 'api_error';
      freePassUntil: string | null;
      channelUsername: string;
      channelUrl: string;
      error?: string;
    };

/**
 * Claims the one-time "Watch FREE for 24 Hours" pass. The caller must already be
 * a verified Telegram Mini App session (the route enforces session.tgMiniApp).
 *
 * Flow: verify channel membership via the Bot API first. Only a current member
 * gets the pass; a non-member is refused without granting anything. The grant
 * itself runs in one transaction under an advisory lock and is refused when
 * free_pass_claimed_at is already set, so a second claim (even a concurrent
 * one) can never extend the pass.
 */
export async function claimFreePass(input: {
  userId: string;
  fetchImpl?: typeof fetch;
}): Promise<ClaimFreePassResult> {
  const verification = await verifyTelegramChannelMembership({
    userId: input.userId,
    fetchImpl: input.fetchImpl,
  });
  if (!verification.ok) {
    return {
      ok: false,
      reason: verification.reason,
      freePassUntil: null,
      channelUsername: verification.channelUsername,
      channelUrl: verification.channelUrl,
      error: verification.error,
    };
  }
  if (!verification.joined) {
    return {
      ok: false,
      reason: 'not_joined',
      freePassUntil: null,
      channelUsername: verification.channelUsername,
      channelUrl: verification.channelUrl,
      error: 'Please join the channel first, then claim your 24 free hours.',
    };
  }

  const activePool = await resolveActiveMiniAppPool();
  if (!activePool) {
    return withPreviewLock(() => {
      const store = loadPreviewStore();
      const rec = getOrCreatePreviewUser(store, input.userId);
      if (rec.freePassClaimedAt) {
        return {
          ok: false as const,
          reason: 'already_claimed' as const,
          freePassUntil: toIsoOrNull(rec.freePassUntil),
          channelUsername: verification.channelUsername,
          channelUrl: verification.channelUrl,
          error: 'The 24-hour free pass can only be claimed once.',
        };
      }
      const now = new Date();
      const until = new Date(now.getTime() + FREE_PASS_DURATION_HOURS * 60 * 60 * 1000);
      rec.freePassUntil = until.toISOString();
      rec.freePassClaimedAt = now.toISOString();
      savePreviewStore(store);
      return {
        ok: true as const,
        granted: true as const,
        freePassUntil: rec.freePassUntil,
        freePassClaimedAt: rec.freePassClaimedAt,
        spinAwarded: verification.spinAwarded,
        channelUsername: verification.channelUsername,
        channelUrl: verification.channelUrl,
      };
    });
  }

  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
      `tg_freepass:${input.userId}`,
    ]);
    await client.query(
      `INSERT INTO users (uid, email, display_name, referral_code, updated_at)
       VALUES ($1, '', 'Layar Viewer', $2, NOW())
       ON CONFLICT (uid) DO NOTHING`,
      [input.userId, buildReferralCodeForUser(input.userId)]
    );
    const curRes = await client.query<{
      free_pass_claimed_at: Date | string | null;
      free_pass_until: Date | string | null;
    }>(
      `SELECT free_pass_claimed_at, free_pass_until
       FROM users WHERE uid = $1 FOR UPDATE`,
      [input.userId]
    );
    const existingClaimedAt = curRes.rows[0]?.free_pass_claimed_at;
    if (existingClaimedAt) {
      await client.query('COMMIT');
      return {
        ok: false,
        reason: 'already_claimed',
        freePassUntil: toIsoOrNull(curRes.rows[0]?.free_pass_until),
        channelUsername: verification.channelUsername,
        channelUrl: verification.channelUrl,
        error: 'The 24-hour free pass can only be claimed once.',
      };
    }
    const grantRes = await client.query<{
      free_pass_until: Date | string;
      free_pass_claimed_at: Date | string;
    }>(
      `UPDATE users
       SET free_pass_until = NOW() + interval '24 hours',
           free_pass_claimed_at = NOW(),
           updated_at = NOW()
       WHERE uid = $1
       RETURNING free_pass_until, free_pass_claimed_at`,
      [input.userId]
    );
    await client.query('COMMIT');
    const grantedUntil = toIsoOrNull(grantRes.rows[0]?.free_pass_until) || '';
    const grantedAt = toIsoOrNull(grantRes.rows[0]?.free_pass_claimed_at) || '';
    return {
      ok: true,
      granted: true,
      freePassUntil: grantedUntil,
      freePassClaimedAt: grantedAt,
      spinAwarded: verification.spinAwarded,
      channelUsername: verification.channelUsername,
      channelUrl: verification.channelUrl,
    };
  } catch (err) {
    try {
      await client?.query('ROLLBACK');
    } catch {
      // Ignore rollback error
    }
    throw new Error(`Free pass claim failed: ${sanitizeDbErrorMessage(err)}`);
  } finally {
    client?.release();
  }
}

export async function claimDailyReferralShareSpin(input: {
  userId: string;
  channel?: string;
}): Promise<{
  ok: true;
  granted: boolean;
  alreadyClaimed: boolean;
  spinsAwarded: number;
  spinTickets: number;
  shareDate: string;
}> {
  const shareDate = getCanonicalResetPeriod().periodKey;
  const channel = (input.channel || 'telegram').trim().slice(0, 32) || 'telegram';

  const activePool = await resolveActiveMiniAppPool();
  if (!activePool) {
    return withPreviewLock(() => {
      const store = loadPreviewStore();
      const rec = getOrCreatePreviewUser(store, input.userId);
      if (rec.lastShareSpinDate === shareDate) {
        return {
          ok: true as const,
          granted: false,
          alreadyClaimed: true,
          spinsAwarded: 0,
          spinTickets: Math.max(0, rec.spinTickets || 0),
          shareDate,
        };
      }
      rec.lastShareSpinDate = shareDate;
      rec.spinTickets = Math.max(0, rec.spinTickets || 0) + 1;
      savePreviewStore(store);
      return {
        ok: true as const,
        granted: true,
        alreadyClaimed: false,
        spinsAwarded: 1,
        spinTickets: rec.spinTickets,
        shareDate,
      };
    });
  }

  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
      `tg_share:${input.userId}`,
    ]);

    await client.query(
      `INSERT INTO users (uid, email, display_name, referral_code, updated_at)
       VALUES ($1, '', 'Layar Viewer', $2, NOW())
       ON CONFLICT (uid) DO NOTHING`,
      [input.userId, buildReferralCodeForUser(input.userId)]
    );

    const shareInsert = await client.query<{ id: string }>(
      `INSERT INTO daily_share_spins (id, user_id, share_date, spins_granted, channel, created_at)
       VALUES ($1, $2, $3, 1, $4, NOW())
       ON CONFLICT (user_id, share_date) DO NOTHING
       RETURNING id`,
      [crypto.randomUUID(), input.userId, shareDate, channel]
    );

    const granted = shareInsert.rows.length > 0;
    let spinTickets = 0;
    if (granted) {
      const upd = await client.query<{ spin_tickets: number }>(
        `UPDATE users
         SET spin_tickets = COALESCE(spin_tickets, 0) + 1,
             updated_at = NOW()
         WHERE uid = $1
         RETURNING spin_tickets`,
        [input.userId]
      );
      spinTickets = Math.max(0, Number(upd.rows[0]?.spin_tickets) || 0);
    } else {
      const cur = await client.query<{ spin_tickets: number }>(
        `SELECT spin_tickets FROM users WHERE uid = $1 LIMIT 1`,
        [input.userId]
      );
      spinTickets = Math.max(0, Number(cur.rows[0]?.spin_tickets) || 0);
    }

    await client.query('COMMIT');
    return {
      ok: true,
      granted,
      alreadyClaimed: !granted,
      spinsAwarded: granted ? 1 : 0,
      spinTickets,
      shareDate,
    };
  } catch (err) {
    try {
      await client?.query('ROLLBACK');
    } catch {
      // Ignore rollback error
    }
    throw new Error(`Daily share spin failed: ${sanitizeDbErrorMessage(err)}`);
  } finally {
    client?.release();
  }
}

export async function claimDailyActiveWatchSpin(input: {
  userId: string;
}): Promise<
  | {
      ok: true;
      granted: boolean;
      alreadyClaimed: boolean;
      spinsAwarded: number;
      spinTickets: number;
      claimDate: string;
      watchedSeconds: number;
      requiredSeconds: number;
    }
  | {
      ok: false;
      reason: 'watch_target_not_met' | 'anti_cheat_blocked';
      spinTickets: number;
      claimDate: string;
      watchedSeconds: number;
      requiredSeconds: number;
    }
> {
  const claimDate = getCanonicalResetPeriod().periodKey;
  const requiredSeconds = Math.max(60, getPayoutRuntimeConfig().dailyWatchRequiredSeconds);

  const activePool = await resolveActiveMiniAppPool();
  if (!activePool) {
    return withPreviewLock(() => {
      const store = loadPreviewStore();
      const rec = getOrCreatePreviewUser(store, input.userId);
      const watchedSeconds =
        rec.todayWatchDateKey === claimDate ? Math.max(0, Number(rec.todayWatchSeconds) || 0) : 0;
      if (rec.lastWatchSpinDate === claimDate) {
        return {
          ok: true as const,
          granted: false,
          alreadyClaimed: true,
          spinsAwarded: 0,
          spinTickets: Math.max(0, rec.spinTickets || 0),
          claimDate,
          watchedSeconds,
          requiredSeconds,
        };
      }
      if (watchedSeconds < requiredSeconds) {
        return {
          ok: false as const,
          reason: 'watch_target_not_met' as const,
          spinTickets: Math.max(0, rec.spinTickets || 0),
          claimDate,
          watchedSeconds,
          requiredSeconds,
        };
      }
      rec.lastWatchSpinDate = claimDate;
      rec.spinTickets = Math.max(0, rec.spinTickets || 0) + 1;
      savePreviewStore(store);
      return {
        ok: true as const,
        granted: true,
        alreadyClaimed: false,
        spinsAwarded: 1,
        spinTickets: rec.spinTickets,
        claimDate,
        watchedSeconds,
        requiredSeconds,
      };
    });
  }

  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
      `tg_watch_daily:${input.userId}`,
    ]);

    const secSigRes = await client.query<{ risk_flag: string }>(
      `SELECT risk_flag FROM user_security_signals WHERE user_id = $1 LIMIT 1`,
      [input.userId]
    );
    if (hasBlockingAntiCheatRiskFlag(secSigRes.rows[0]?.risk_flag)) {
      const curTicketsRes = await client.query<{ spin_tickets: number }>(
        `SELECT spin_tickets FROM users WHERE uid = $1 LIMIT 1`,
        [input.userId]
      );
      await client.query('COMMIT');
      return {
        ok: false,
        reason: 'anti_cheat_blocked',
        spinTickets: Math.max(0, Number(curTicketsRes.rows[0]?.spin_tickets) || 0),
        claimDate,
        watchedSeconds: 0,
        requiredSeconds,
      };
    }

    await client.query(
      `INSERT INTO users (uid, email, display_name, referral_code, updated_at)
       VALUES ($1, '', 'Layar Viewer', $2, NOW())
       ON CONFLICT (uid) DO NOTHING`,
      [input.userId, buildReferralCodeForUser(input.userId)]
    );

    const watchRes = await client.query<{
      today_watch_seconds: number | null;
      today_date_key: string | null;
      risk_flag: string | null;
    }>(
      `SELECT today_watch_seconds, today_date_key, risk_flag
       FROM watch_telemetry
       WHERE user_id = $1
       FOR UPDATE`,
      [input.userId]
    );

    const telemetryRow = watchRes.rows[0];
    if (hasBlockingAntiCheatRiskFlag(telemetryRow?.risk_flag)) {
      const curTicketsRes = await client.query<{ spin_tickets: number }>(
        `SELECT spin_tickets FROM users WHERE uid = $1 LIMIT 1`,
        [input.userId]
      );
      await client.query('COMMIT');
      return {
        ok: false,
        reason: 'anti_cheat_blocked',
        spinTickets: Math.max(0, Number(curTicketsRes.rows[0]?.spin_tickets) || 0),
        claimDate,
        watchedSeconds: 0,
        requiredSeconds,
      };
    }

    const watchedSeconds =
      telemetryRow && telemetryRow.today_date_key === claimDate
        ? Math.max(0, Number(telemetryRow.today_watch_seconds) || 0)
        : 0;

    const existingClaimRes = await client.query<{ id: string }>(
      `SELECT id FROM daily_watch_spin_claims WHERE user_id = $1 AND claim_date = $2 LIMIT 1`,
      [input.userId, claimDate]
    );
    if (existingClaimRes.rows.length > 0) {
      const curRes = await client.query<{ spin_tickets: number }>(
        `SELECT spin_tickets FROM users WHERE uid = $1 LIMIT 1`,
        [input.userId]
      );
      await client.query('COMMIT');
      return {
        ok: true,
        granted: false,
        alreadyClaimed: true,
        spinsAwarded: 0,
        spinTickets: Math.max(0, Number(curRes.rows[0]?.spin_tickets) || 0),
        claimDate,
        watchedSeconds,
        requiredSeconds,
      };
    }

    if (watchedSeconds < requiredSeconds) {
      const curRes = await client.query<{ spin_tickets: number }>(
        `SELECT spin_tickets FROM users WHERE uid = $1 LIMIT 1`,
        [input.userId]
      );
      await client.query('COMMIT');
      return {
        ok: false,
        reason: 'watch_target_not_met',
        spinTickets: Math.max(0, Number(curRes.rows[0]?.spin_tickets) || 0),
        claimDate,
        watchedSeconds,
        requiredSeconds,
      };
    }

    const insertClaim = await client.query<{ id: string }>(
      `INSERT INTO daily_watch_spin_claims (id, user_id, claim_date, watch_seconds_at_claim, spins_granted, created_at)
       VALUES ($1, $2, $3, $4, 1, NOW())
       ON CONFLICT (user_id, claim_date) DO NOTHING
       RETURNING id`,
      [crypto.randomUUID(), input.userId, claimDate, watchedSeconds]
    );

    const granted = insertClaim.rows.length > 0;
    let spinTickets = 0;
    if (granted) {
      const upd = await client.query<{ spin_tickets: number }>(
        `UPDATE users
         SET spin_tickets = COALESCE(spin_tickets, 0) + 1,
             updated_at = NOW()
         WHERE uid = $1
         RETURNING spin_tickets`,
        [input.userId]
      );
      spinTickets = Math.max(0, Number(upd.rows[0]?.spin_tickets) || 0);
    } else {
      const cur = await client.query<{ spin_tickets: number }>(
        `SELECT spin_tickets FROM users WHERE uid = $1 LIMIT 1`,
        [input.userId]
      );
      spinTickets = Math.max(0, Number(cur.rows[0]?.spin_tickets) || 0);
    }

    await client.query('COMMIT');
    return {
      ok: true,
      granted,
      alreadyClaimed: !granted,
      spinsAwarded: granted ? 1 : 0,
      spinTickets,
      claimDate,
      watchedSeconds,
      requiredSeconds,
    };
  } catch (err) {
    try {
      await client?.query('ROLLBACK');
    } catch {
      // Ignore rollback error
    }
    throw new Error(`Daily active watch spin failed: ${sanitizeDbErrorMessage(err)}`);
  } finally {
    client?.release();
  }
}

export async function claimDailyDramaCheckinSpin(input: {
  userId: string;
}): Promise<
  | {
      ok: true;
      granted: boolean;
      alreadyClaimed: boolean;
      spinsAwarded: number;
      spinTickets: number;
      checkinDate: string;
    }
  | {
      ok: false;
      reason: 'anti_cheat_blocked';
      spinTickets: number;
      checkinDate: string;
    }
> {
  const checkinDate = getCanonicalResetPeriod().periodKey;

  const activePool = await resolveActiveMiniAppPool();
  if (!activePool) {
    return withPreviewLock(() => {
      const store = loadPreviewStore();
      const rec = getOrCreatePreviewUser(store, input.userId);
      if (rec.lastCheckinSpinDate === checkinDate) {
        return {
          ok: true as const,
          granted: false,
          alreadyClaimed: true,
          spinsAwarded: 0,
          spinTickets: Math.max(0, rec.spinTickets || 0),
          checkinDate,
        };
      }
      rec.lastCheckinSpinDate = checkinDate;
      rec.spinTickets = Math.max(0, rec.spinTickets || 0) + 1;
      savePreviewStore(store);
      return {
        ok: true as const,
        granted: true,
        alreadyClaimed: false,
        spinsAwarded: 1,
        spinTickets: rec.spinTickets,
        checkinDate,
      };
    });
  }

  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
      `tg_checkin:${input.userId}`,
    ]);

    const secSigRes = await client.query<{ risk_flag: string }>(
      `SELECT risk_flag FROM user_security_signals WHERE user_id = $1 LIMIT 1`,
      [input.userId]
    );
    if (hasBlockingAntiCheatRiskFlag(secSigRes.rows[0]?.risk_flag)) {
      const curRes = await client.query<{ spin_tickets: number }>(
        `SELECT spin_tickets FROM users WHERE uid = $1 LIMIT 1`,
        [input.userId]
      );
      await client.query('COMMIT');
      return {
        ok: false,
        reason: 'anti_cheat_blocked',
        spinTickets: Math.max(0, Number(curRes.rows[0]?.spin_tickets) || 0),
        checkinDate,
      };
    }

    await client.query(
      `INSERT INTO users (uid, email, display_name, referral_code, updated_at)
       VALUES ($1, '', 'Layar Viewer', $2, NOW())
       ON CONFLICT (uid) DO NOTHING`,
      [input.userId, buildReferralCodeForUser(input.userId)]
    );

    const checkinInsert = await client.query<{ id: string }>(
      `INSERT INTO daily_checkin_spins (id, user_id, checkin_date, spins_granted, created_at)
       VALUES ($1, $2, $3, 1, NOW())
       ON CONFLICT (user_id, checkin_date) DO NOTHING
       RETURNING id`,
      [crypto.randomUUID(), input.userId, checkinDate]
    );

    const granted = checkinInsert.rows.length > 0;
    let spinTickets = 0;
    if (granted) {
      const upd = await client.query<{ spin_tickets: number }>(
        `UPDATE users
         SET spin_tickets = COALESCE(spin_tickets, 0) + 1,
             updated_at = NOW()
         WHERE uid = $1
         RETURNING spin_tickets`,
        [input.userId]
      );
      spinTickets = Math.max(0, Number(upd.rows[0]?.spin_tickets) || 0);
    } else {
      const cur = await client.query<{ spin_tickets: number }>(
        `SELECT spin_tickets FROM users WHERE uid = $1 LIMIT 1`,
        [input.userId]
      );
      spinTickets = Math.max(0, Number(cur.rows[0]?.spin_tickets) || 0);
    }

    await client.query('COMMIT');
    return {
      ok: true,
      granted,
      alreadyClaimed: !granted,
      spinsAwarded: granted ? 1 : 0,
      spinTickets,
      checkinDate,
    };
  } catch (err) {
    try {
      await client?.query('ROLLBACK');
    } catch {
      // Ignore rollback error
    }
    throw new Error(`Daily drama check-in spin failed: ${sanitizeDbErrorMessage(err)}`);
  } finally {
    client?.release();
  }
}

export async function claimReferralMilestoneSpin(input: {
  userId: string;
}): Promise<
  | {
      ok: true;
      granted: boolean;
      spinsAwarded: number;
      spinTickets: number;
      validReferralCount: number;
      claimedMilestones: number[];
      nextMilestoneTarget: number;
    }
  | {
      ok: false;
      reason: 'milestone_not_reached' | 'anti_cheat_blocked';
      spinTickets: number;
      validReferralCount: number;
      claimedMilestones: number[];
      nextMilestoneTarget: number;
    }
> {
  const step = REFERRAL_MILESTONE_TARGET;
  const activePool = await resolveActiveMiniAppPool();
  if (!activePool) {
    return withPreviewLock(() => {
      const store = loadPreviewStore();
      const rec = getOrCreatePreviewUser(store, input.userId);
      const validReferralCount = Math.max(0, Number(rec.validReferralCount) || 0);
      const currentClaimed = Array.isArray(rec.claimedReferralMilestones)
        ? [...rec.claimedReferralMilestones]
        : [];
      const eligibleGroups = Math.floor(validReferralCount / step);
      let spinsAwarded = 0;
      for (let i = 1; i <= eligibleGroups; i += 1) {
        const mCount = i * step;
        if (!currentClaimed.includes(mCount)) {
          currentClaimed.push(mCount);
          spinsAwarded += 1;
        }
      }
      currentClaimed.sort((a, b) => a - b);
      const nextMilestoneTarget = (eligibleGroups + 1) * step;
      if (validReferralCount < step && spinsAwarded === 0) {
        return {
          ok: false as const,
          reason: 'milestone_not_reached' as const,
          spinTickets: Math.max(0, rec.spinTickets || 0),
          validReferralCount,
          claimedMilestones: currentClaimed,
          nextMilestoneTarget,
        };
      }
      if (spinsAwarded > 0) {
        rec.claimedReferralMilestones = currentClaimed;
        rec.spinTickets = Math.max(0, rec.spinTickets || 0) + spinsAwarded;
        savePreviewStore(store);
      }
      return {
        ok: true as const,
        granted: spinsAwarded > 0,
        spinsAwarded,
        spinTickets: Math.max(0, rec.spinTickets || 0),
        validReferralCount,
        claimedMilestones: currentClaimed,
        nextMilestoneTarget,
      };
    });
  }

  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
      `tg_ref_milestone:${input.userId}`,
    ]);

    const secSigRes = await client.query<{ risk_flag: string }>(
      `SELECT risk_flag FROM user_security_signals WHERE user_id = $1 LIMIT 1`,
      [input.userId]
    );
    if (hasBlockingAntiCheatRiskFlag(secSigRes.rows[0]?.risk_flag)) {
      const curRes = await client.query<{ spin_tickets: number }>(
        `SELECT spin_tickets FROM users WHERE uid = $1 LIMIT 1`,
        [input.userId]
      );
      await client.query('COMMIT');
      return {
        ok: false,
        reason: 'anti_cheat_blocked',
        spinTickets: Math.max(0, Number(curRes.rows[0]?.spin_tickets) || 0),
        validReferralCount: 0,
        claimedMilestones: [],
        nextMilestoneTarget: step,
      };
    }

    await client.query(
      `INSERT INTO users (uid, email, display_name, referral_code, updated_at)
       VALUES ($1, '', 'Layar Viewer', $2, NOW())
       ON CONFLICT (uid) DO NOTHING`,
      [input.userId, buildReferralCodeForUser(input.userId)]
    );

    const validRes = await client.query<{ valid_count: number }>(
      `SELECT COUNT(*)::int AS valid_count
       FROM referrals
       WHERE referrer_uid = $1
         AND COALESCE(spin_reward_granted, FALSE) = TRUE`,
      [input.userId]
    );
    const validReferralCount = Math.max(0, Number(validRes.rows[0]?.valid_count) || 0);

    const existingLogsRes = await client.query<{ milestone_count: number }>(
      `SELECT milestone_count
       FROM referral_milestone_spin_logs
       WHERE user_id = $1
       ORDER BY milestone_count ASC`,
      [input.userId]
    );
    const claimedSet = new Set(
      (existingLogsRes.rows || [])
        .map((r) => Number(r.milestone_count) || 0)
        .filter((n) => n >= step && n % step === 0)
    );

    const eligibleGroups = Math.floor(validReferralCount / step);
    const nextMilestoneTarget = (eligibleGroups + 1) * step;

    if (validReferralCount < step) {
      const curRes = await client.query<{ spin_tickets: number }>(
        `SELECT spin_tickets FROM users WHERE uid = $1 LIMIT 1`,
        [input.userId]
      );
      await client.query('COMMIT');
      return {
        ok: false,
        reason: 'milestone_not_reached',
        spinTickets: Math.max(0, Number(curRes.rows[0]?.spin_tickets) || 0),
        validReferralCount,
        claimedMilestones: Array.from(claimedSet).sort((a, b) => a - b),
        nextMilestoneTarget,
      };
    }

    let spinsAwarded = 0;
    for (let i = 1; i <= eligibleGroups; i += 1) {
      const milestoneCount = i * step;
      if (claimedSet.has(milestoneCount)) continue;
      const insRes = await client.query<{ id: string }>(
        `INSERT INTO referral_milestone_spin_logs (id, user_id, milestone_count, spins_granted, created_at)
         VALUES ($1, $2, $3, 1, NOW())
         ON CONFLICT (user_id, milestone_count) DO NOTHING
         RETURNING id`,
        [crypto.randomUUID(), input.userId, milestoneCount]
      );
      if (insRes.rows.length > 0) {
        claimedSet.add(milestoneCount);
        spinsAwarded += 1;
      }
    }

    let spinTickets = 0;
    if (spinsAwarded > 0) {
      const upd = await client.query<{ spin_tickets: number }>(
        `UPDATE users
         SET spin_tickets = COALESCE(spin_tickets, 0) + $2,
             updated_at = NOW()
         WHERE uid = $1
         RETURNING spin_tickets`,
        [input.userId, spinsAwarded]
      );
      spinTickets = Math.max(0, Number(upd.rows[0]?.spin_tickets) || 0);
    } else {
      const cur = await client.query<{ spin_tickets: number }>(
        `SELECT spin_tickets FROM users WHERE uid = $1 LIMIT 1`,
        [input.userId]
      );
      spinTickets = Math.max(0, Number(cur.rows[0]?.spin_tickets) || 0);
    }

    await client.query('COMMIT');
    return {
      ok: true,
      granted: spinsAwarded > 0,
      spinsAwarded,
      spinTickets,
      validReferralCount,
      claimedMilestones: Array.from(claimedSet).sort((a, b) => a - b),
      nextMilestoneTarget,
    };
  } catch (err) {
    try {
      await client?.query('ROLLBACK');
    } catch {
      // Ignore rollback error
    }
    throw new Error(`Referral milestone spin failed: ${sanitizeDbErrorMessage(err)}`);
  } finally {
    client?.release();
  }
}

export async function createGramClaim(input: {
  userId: string;
  gramAmount: number;
  method: string;
  destinationAccount: string;
  accountHolderName: string;
}): Promise<
  | {
      ok: true;
      claim: GramClaimRecord;
      gramBalanceMicros: number;
      gramBalance: number;
    }
  | {
      ok: false;
      reason: 'invalid_input' | 'below_minimum' | 'insufficient_gram' | 'channel_not_joined';
      minClaimGram: number;
      gramBalanceMicros: number;
      gramBalance: number;
    }
> {
  const minClaimGramMicros = getMinClaimGramMicros();
  const minClaimGram = microsToGram(minClaimGramMicros);
  const gramMicros = Math.round((Number(input.gramAmount) || 0) * 1_000_000);
  const method = input.method.trim().toLowerCase();
  const destinationAccount = input.destinationAccount.trim().slice(0, 120);
  const accountHolderName = input.accountHolderName.trim().slice(0, 100);
  const channelRequired = Boolean(getTelegramChannelUsername());

  if (
    !Number.isFinite(gramMicros) ||
    gramMicros <= 0 ||
    !ALLOWED_GRAM_CLAIM_METHODS.has(method) ||
    destinationAccount.length < 4 ||
    accountHolderName.length < 2
  ) {
    return {
      ok: false,
      reason: 'invalid_input',
      minClaimGram,
      gramBalanceMicros: 0,
      gramBalance: 0,
    };
  }

  if (gramMicros < minClaimGramMicros) {
    return {
      ok: false,
      reason: 'below_minimum',
      minClaimGram,
      gramBalanceMicros: 0,
      gramBalance: 0,
    };
  }

  const activePool = await resolveActiveMiniAppPool();
  if (!activePool) {
    return withPreviewLock(() => {
      const store = loadPreviewStore();
      const rec = getOrCreatePreviewUser(store, input.userId);
      if (channelRequired && !rec.telegramChannelJoined) {
        return {
          ok: false as const,
          reason: 'channel_not_joined' as const,
          minClaimGram,
          gramBalanceMicros: rec.gramBalanceMicros,
          gramBalance: microsToGram(rec.gramBalanceMicros),
        };
      }
      if (rec.gramBalanceMicros < gramMicros) {
        return {
          ok: false as const,
          reason: 'insufficient_gram' as const,
          minClaimGram,
          gramBalanceMicros: rec.gramBalanceMicros,
          gramBalance: microsToGram(rec.gramBalanceMicros),
        };
      }
      rec.gramBalanceMicros -= gramMicros;
      const claim: GramClaimRecord = {
        id: crypto.randomUUID(),
        userId: rec.uid,
        gramMicros,
        gramAmount: microsToGram(gramMicros),
        method,
        destinationAccount,
        accountHolderName,
        status: 'pending',
        note: '',
        createdAt: new Date().toISOString(),
      };
      rec.gramClaims.unshift(claim);
      if (rec.gramClaims.length > 40) rec.gramClaims.length = 40;
      savePreviewStore(store);
      return {
        ok: true as const,
        claim,
        gramBalanceMicros: rec.gramBalanceMicros,
        gramBalance: microsToGram(rec.gramBalanceMicros),
      };
    });
  }

  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
      `points:${input.userId}`,
    ]);

    const userLock = await client.query<{
      gram_balance_micros: string | number;
      telegram_channel_joined?: boolean | null;
    }>(
      `SELECT gram_balance_micros, COALESCE(telegram_channel_joined, FALSE) AS telegram_channel_joined FROM users WHERE uid = $1 FOR UPDATE`,
      [input.userId]
    );
    const currentGramMicros = Math.max(0, Number(userLock.rows[0]?.gram_balance_micros) || 0);
    if (channelRequired && !userLock.rows[0]?.telegram_channel_joined) {
      await client.query('COMMIT');
      return {
        ok: false,
        reason: 'channel_not_joined',
        minClaimGram,
        gramBalanceMicros: currentGramMicros,
        gramBalance: microsToGram(currentGramMicros),
      };
    }
    if (userLock.rows.length === 0 || currentGramMicros < gramMicros) {
      await client.query('COMMIT');
      return {
        ok: false,
        reason: 'insufficient_gram',
        minClaimGram,
        gramBalanceMicros: currentGramMicros,
        gramBalance: microsToGram(currentGramMicros),
      };
    }

    const updatedUser = await client.query<{ gram_balance_micros: string | number }>(
      `UPDATE users
       SET gram_balance_micros = gram_balance_micros - $2, updated_at = NOW()
       WHERE uid = $1
       RETURNING gram_balance_micros`,
      [input.userId, gramMicros]
    );

    const claimId = crypto.randomUUID();
    const claimRes = await client.query<{ created_at: Date }>(
      `INSERT INTO gram_claims (id, user_id, gram_micros, method, destination_account, account_holder_name, status, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending', NOW(), NOW())
       RETURNING created_at`,
      [claimId, input.userId, gramMicros, method, destinationAccount, accountHolderName]
    );

    await client.query('COMMIT');
    const nextGramMicros = Math.max(
      0,
      Number(updatedUser.rows[0]?.gram_balance_micros) || currentGramMicros - gramMicros
    );
    return {
      ok: true,
      claim: {
        id: claimId,
        userId: input.userId,
        gramMicros,
        gramAmount: microsToGram(gramMicros),
        method,
        destinationAccount,
        accountHolderName,
        status: 'pending',
        note: '',
        createdAt: claimRes.rows[0]?.created_at?.toISOString() || new Date().toISOString(),
      },
      gramBalanceMicros: nextGramMicros,
      gramBalance: microsToGram(nextGramMicros),
    };
  } catch (err) {
    try {
      await client?.query('ROLLBACK');
    } catch {
      // Ignore rollback error
    }
    throw new Error(`Gram claim failed: ${sanitizeDbErrorMessage(err)}`);
  } finally {
    client?.release();
  }
}

export type LeaderboardPeriod = 'all' | 'weekly' | 'daily';

export interface TelegramLeaderboardEntry {
  rank: number;
  maskedName: string;
  gramEarned: number;
  gramEarnedMicros: number;
  validReferrals: number;
  isCurrentUser: boolean;
}

export interface TelegramLeaderboardCurrentUser {
  rank: number | null;
  maskedName: string;
  gramEarned: number;
  gramEarnedMicros: number;
  validReferrals: number;
  inTopTen: boolean;
}

export interface TelegramLeaderboardResponse {
  ok: true;
  period: LeaderboardPeriod;
  periodKey: string;
  timeZoneLabel: 'WIB' | 'UTC';
  resetAt: string;
  totalRankedUsers: number;
  entries: TelegramLeaderboardEntry[];
  currentUser: TelegramLeaderboardCurrentUser | null;
  source: 'database' | 'preview_fallback';
}

export function normalizeLeaderboardPeriod(raw?: string | null): LeaderboardPeriod {
  const clean = (raw || '').trim().toLowerCase();
  if (clean === 'daily' || clean === 'day' || clean === 'harian') return 'daily';
  if (clean === 'weekly' || clean === 'week' || clean === 'mingguan') return 'weekly';
  return 'all';
}

export function maskLeaderboardIdentity(
  displayName?: string | null,
  telegramUsername?: string | null,
  uid?: string | null
): string {
  const maskHandle = (rawHandle: string): string => {
    const cleanHandle = rawHandle.replace(/^@+/, '').trim();
    if (!cleanHandle) return '@****';
    if (cleanHandle.length === 1) return '@****';
    if (cleanHandle.length <= 3) return `@${cleanHandle[0]}***`;
    const head = cleanHandle.slice(0, 2);
    const tail = cleanHandle.length > 5 ? cleanHandle.slice(-1) : '';
    const stars = Math.max(2, Math.min(4, cleanHandle.length - head.length - tail.length));
    return `@${head}${'*'.repeat(stars)}${tail}`;
  };

  const cleanUser = (telegramUsername || '').replace(/^@+/, '').trim();
  if (cleanUser.length >= 1) {
    return maskHandle(cleanUser);
  }

  const cleanName = (displayName || '').trim();
  if (cleanName && cleanName !== 'Layar Viewer' && !/^Telegram\s+\d+$/i.test(cleanName)) {
    if (cleanName.startsWith('@')) {
      return maskHandle(cleanName);
    }
    const parts = cleanName.split(/\s+/).filter(Boolean).slice(0, 2);
    return parts
      .map((part) => {
        if (part.length <= 1) return '*';
        if (part.length === 2) return `${part[0]}*`;
        if (part.length === 3) return `${part[0]}**`;
        const head = part.slice(0, 2);
        return `${head}${'*'.repeat(Math.min(4, Math.max(2, part.length - 2)))}`;
      })
      .join(' ');
  }

  const cleanUid = (uid || '').replace(/[^a-zA-Z0-9]/g, '');
  if (cleanUid.length >= 6) {
    return `${cleanUid.slice(0, 2)}***${cleanUid.slice(-2)}`;
  }
  if (cleanUid.length >= 2) {
    return `${cleanUid[0]}***`;
  }
  return 'LD***';
}

export async function getTelegramLeaderboard(input: {
  userId?: string | null;
  period?: string | null;
  isIndonesian?: boolean;
}): Promise<TelegramLeaderboardResponse> {
  const period = normalizeLeaderboardPeriod(input.period);
  const resetPeriod = getCanonicalResetPeriod();
  const timeZoneLabel: 'WIB' | 'UTC' = input.isIndonesian ? 'WIB' : 'UTC';
  const cutoffDate =
    period === 'daily'
      ? resetPeriod.periodStartAt
      : period === 'weekly'
        ? new Date(resetPeriod.periodStartAt.getTime() - 6 * 86_400_000)
        : null;
  const currentUid = (input.userId || '').trim();

  const activePool = await resolveActiveMiniAppPool();
  if (!activePool) {
    if (getDatabaseUrl()) {
      throw new DatabaseUnavailableError('DATABASE_UNAVAILABLE');
    }
    return withPreviewLock(() => {
      const store = loadPreviewStore();
      const cutoffMs = cutoffDate ? cutoffDate.getTime() : 0;
      const resetEndMs = resetPeriod.nextResetAt.getTime();

      interface RankedCandidate {
        uid: string;
        maskedName: string;
        gramMicros: number;
        validReferrals: number;
        sortTs: number;
      }

      const candidates: RankedCandidate[] = [];
      let selfCandidate: RankedCandidate | null = null;

      for (const rec of Object.values(store.users)) {
        const maskedName = maskLeaderboardIdentity(
          rec.displayName,
          rec.telegramUsername,
          rec.uid
        );
        const periodSpins = (rec.spinHistory || []).filter((item) => {
          if (period === 'all') return true;
          const ts = Date.parse(item.createdAt || '');
          return Number.isFinite(ts) && ts >= cutoffMs && ts < resetEndMs;
        });
        const periodSpinMicros = periodSpins.reduce(
          (sum, item) => sum + Math.max(0, Number(item.gramMicros) || 0),
          0
        );
        const gramMicros =
          period === 'all'
            ? Math.max(periodSpinMicros, Math.max(0, Number(rec.gramBalanceMicros) || 0))
            : periodSpinMicros;
        const validReferrals =
          period === 'all' ? Math.max(0, Number(rec.validReferralCount) || 0) : 0;

        const latestActivityTs = periodSpins.reduce((maxTs, item) => {
          const ts = Date.parse(item.createdAt || '');
          return Number.isFinite(ts) && ts > maxTs ? ts : maxTs;
        }, 0);

        const row: RankedCandidate = {
          uid: rec.uid,
          maskedName,
          gramMicros,
          validReferrals,
          sortTs: latestActivityTs,
        };
        if (currentUid && rec.uid === currentUid) {
          selfCandidate = row;
        }
        if (gramMicros > 0 || validReferrals > 0) {
          candidates.push(row);
        }
      }

      candidates.sort((a, b) => {
        if (b.gramMicros !== a.gramMicros) return b.gramMicros - a.gramMicros;
        if (b.validReferrals !== a.validReferrals) return b.validReferrals - a.validReferrals;
        if (b.sortTs !== a.sortTs) return b.sortTs - a.sortTs;
        return a.uid.localeCompare(b.uid);
      });

      const entries: TelegramLeaderboardEntry[] = candidates.slice(0, 10).map((row, idx) => ({
        rank: idx + 1,
        maskedName: row.maskedName,
        gramEarned: microsToGram(row.gramMicros),
        gramEarnedMicros: row.gramMicros,
        validReferrals: row.validReferrals,
        isCurrentUser: Boolean(currentUid && row.uid === currentUid),
      }));

      let currentUser: TelegramLeaderboardCurrentUser | null = null;
      if (currentUid) {
        const selfIdx = candidates.findIndex((c) => c.uid === currentUid);
        if (selfIdx >= 0) {
          const row = candidates[selfIdx];
          currentUser = {
            rank: selfIdx + 1,
            maskedName: row.maskedName,
            gramEarned: microsToGram(row.gramMicros),
            gramEarnedMicros: row.gramMicros,
            validReferrals: row.validReferrals,
            inTopTen: selfIdx < 10,
          };
        } else if (selfCandidate) {
          currentUser = {
            rank: null,
            maskedName: selfCandidate.maskedName,
            gramEarned: microsToGram(selfCandidate.gramMicros),
            gramEarnedMicros: selfCandidate.gramMicros,
            validReferrals: selfCandidate.validReferrals,
            inTopTen: false,
          };
        }
      }

      return {
        ok: true as const,
        period,
        periodKey: resetPeriod.periodKey,
        timeZoneLabel,
        resetAt: resetPeriod.nextResetAt.toISOString(),
        totalRankedUsers: candidates.length,
        entries,
        currentUser,
        source: 'preview_fallback' as const,
      };
    });
  }

  try {
    const cutoffIso = cutoffDate ? cutoffDate.toISOString() : null;
    const resetEndIso = resetPeriod.nextResetAt.toISOString();
    const sqlQuery =
      period === 'all'
        ? `WITH spin_totals AS (
             SELECT user_id,
                    COALESCE(SUM(GREATEST(gram_micros, 0)), 0)::BIGINT AS spin_gram_micros,
                    MAX(created_at) AS last_spin_at
             FROM spin_history
             GROUP BY user_id
           ),
           ref_totals AS (
             SELECT referrer_uid AS user_id,
                    COUNT(*) FILTER (WHERE status = 'qualified' OR COALESCE(spin_reward_granted, FALSE) = TRUE)::INT AS valid_referrals,
                    MAX(COALESCE(spin_reward_granted_at, qualified_at, created_at)) FILTER (
                      WHERE status = 'qualified' OR COALESCE(spin_reward_granted, FALSE) = TRUE
                    ) AS last_ref_at
             FROM referrals
             GROUP BY referrer_uid
           ),
           combined AS (
             SELECT u.uid,
                    u.display_name,
                    COALESCE(u.telegram_username, '') AS telegram_username,
                    GREATEST(COALESCE(st.spin_gram_micros, 0), COALESCE(u.gram_balance_micros, 0))::BIGINT AS gram_micros,
                    COALESCE(rt.valid_referrals, 0)::INT AS valid_referrals,
                    COALESCE(GREATEST(st.last_spin_at, rt.last_ref_at), st.last_spin_at, rt.last_ref_at, u.updated_at, u.created_at) AS activity_at,
                    COALESCE(sig.risk_flag, '') AS risk_flag
             FROM users u
             LEFT JOIN spin_totals st ON st.user_id = u.uid
             LEFT JOIN ref_totals rt ON rt.user_id = u.uid
             LEFT JOIN user_security_signals sig ON sig.user_id = u.uid
             WHERE GREATEST(COALESCE(st.spin_gram_micros, 0), COALESCE(u.gram_balance_micros, 0)) > 0
                OR COALESCE(rt.valid_referrals, 0) > 0
           ),
           ranked AS (
             SELECT uid,
                    display_name,
                    telegram_username,
                    gram_micros,
                    valid_referrals,
                    ROW_NUMBER() OVER (
                      ORDER BY gram_micros DESC, valid_referrals DESC, activity_at DESC NULLS LAST, uid ASC
                    )::INT AS rank,
                    COUNT(*) OVER ()::INT AS total_ranked
             FROM combined
             WHERE risk_flag NOT LIKE '%bot%'
               AND risk_flag NOT LIKE '%ban%'
               AND risk_flag NOT LIKE '%abuse%'
           )
           SELECT uid, display_name, telegram_username, gram_micros, valid_referrals, rank, total_ranked
           FROM ranked
           WHERE rank <= 10 OR ($1 <> '' AND uid = $1)
           ORDER BY rank ASC`
        : `WITH spin_totals AS (
             SELECT user_id,
                    COALESCE(SUM(GREATEST(gram_micros, 0)), 0)::BIGINT AS spin_gram_micros,
                    MAX(created_at) AS last_spin_at
             FROM spin_history
             WHERE created_at >= $2::timestamptz
               AND created_at < $3::timestamptz
             GROUP BY user_id
           ),
           ref_totals AS (
             SELECT referrer_uid AS user_id,
                    COUNT(*) FILTER (
                      WHERE (status = 'qualified' OR COALESCE(spin_reward_granted, FALSE) = TRUE)
                        AND COALESCE(spin_reward_granted_at, qualified_at, created_at) >= $2::timestamptz
                        AND COALESCE(spin_reward_granted_at, qualified_at, created_at) < $3::timestamptz
                    )::INT AS valid_referrals,
                    MAX(COALESCE(spin_reward_granted_at, qualified_at, created_at)) FILTER (
                      WHERE (status = 'qualified' OR COALESCE(spin_reward_granted, FALSE) = TRUE)
                        AND COALESCE(spin_reward_granted_at, qualified_at, created_at) >= $2::timestamptz
                        AND COALESCE(spin_reward_granted_at, qualified_at, created_at) < $3::timestamptz
                    ) AS last_ref_at
             FROM referrals
             GROUP BY referrer_uid
           ),
           combined AS (
             SELECT u.uid,
                    u.display_name,
                    COALESCE(u.telegram_username, '') AS telegram_username,
                    COALESCE(st.spin_gram_micros, 0)::BIGINT AS gram_micros,
                    COALESCE(rt.valid_referrals, 0)::INT AS valid_referrals,
                    COALESCE(GREATEST(st.last_spin_at, rt.last_ref_at), st.last_spin_at, rt.last_ref_at, u.updated_at) AS activity_at,
                    COALESCE(sig.risk_flag, '') AS risk_flag
             FROM users u
             LEFT JOIN spin_totals st ON st.user_id = u.uid
             LEFT JOIN ref_totals rt ON rt.user_id = u.uid
             LEFT JOIN user_security_signals sig ON sig.user_id = u.uid
             WHERE COALESCE(st.spin_gram_micros, 0) > 0
                OR COALESCE(rt.valid_referrals, 0) > 0
           ),
           ranked AS (
             SELECT uid,
                    display_name,
                    telegram_username,
                    gram_micros,
                    valid_referrals,
                    ROW_NUMBER() OVER (
                      ORDER BY gram_micros DESC, valid_referrals DESC, activity_at DESC NULLS LAST, uid ASC
                    )::INT AS rank,
                    COUNT(*) OVER ()::INT AS total_ranked
             FROM combined
             WHERE risk_flag NOT LIKE '%bot%'
               AND risk_flag NOT LIKE '%ban%'
               AND risk_flag NOT LIKE '%abuse%'
           )
           SELECT uid, display_name, telegram_username, gram_micros, valid_referrals, rank, total_ranked
           FROM ranked
           WHERE rank <= 10 OR ($1 <> '' AND uid = $1)
           ORDER BY rank ASC`;

    const params = period === 'all' ? [currentUid] : [currentUid, cutoffIso, resetEndIso];
    const res = await activePool.query<{
      uid: string;
      display_name: string | null;
      telegram_username: string | null;
      gram_micros: string | number;
      valid_referrals: string | number;
      rank: string | number;
      total_ranked: string | number;
    }>(sqlQuery, params);

    const rows = res.rows || [];
    const totalRankedUsers = rows.length > 0 ? Math.max(0, Number(rows[0].total_ranked) || rows.length) : 0;
    const entries: TelegramLeaderboardEntry[] = rows
      .filter((r) => Number(r.rank) <= 10)
      .slice(0, 10)
      .map((r) => {
        const gramMicros = Math.max(0, Number(r.gram_micros) || 0);
        return {
          rank: Number(r.rank) || 0,
          maskedName: maskLeaderboardIdentity(r.display_name, r.telegram_username, r.uid),
          gramEarned: microsToGram(gramMicros),
          gramEarnedMicros: gramMicros,
          validReferrals: Math.max(0, Number(r.valid_referrals) || 0),
          isCurrentUser: Boolean(currentUid && r.uid === currentUid),
        };
      });

    let currentUser: TelegramLeaderboardCurrentUser | null = null;
    if (currentUid) {
      const selfRow = rows.find((r) => r.uid === currentUid);
      if (selfRow) {
        const gramMicros = Math.max(0, Number(selfRow.gram_micros) || 0);
        const rankNum = Number(selfRow.rank) || null;
        currentUser = {
          rank: rankNum,
          maskedName: maskLeaderboardIdentity(
            selfRow.display_name,
            selfRow.telegram_username,
            selfRow.uid
          ),
          gramEarned: microsToGram(gramMicros),
          gramEarnedMicros: gramMicros,
          validReferrals: Math.max(0, Number(selfRow.valid_referrals) || 0),
          inTopTen: Boolean(rankNum && rankNum <= 10),
        };
      } else {
        const selfUserRes = await activePool.query<{
          display_name: string | null;
          telegram_username: string | null;
        }>(
          `SELECT display_name, COALESCE(telegram_username, '') AS telegram_username FROM users WHERE uid = $1 LIMIT 1`,
          [currentUid]
        );
        const uRow = selfUserRes.rows[0];
        const selfStatsRes = await activePool
          .query<{
            gram_micros: string | number;
            valid_referrals: string | number;
          }>(
            period === 'all'
              ? `SELECT GREATEST(
                          COALESCE((SELECT SUM(GREATEST(gram_micros, 0)) FROM spin_history WHERE user_id = $1), 0),
                          COALESCE((SELECT gram_balance_micros FROM users u WHERE u.uid = $1 LIMIT 1), 0)
                        )::BIGINT AS gram_micros,
                        COALESCE((
                          SELECT COUNT(*) FROM referrals
                          WHERE referrer_uid = $1
                            AND (status = 'qualified' OR COALESCE(spin_reward_granted, FALSE) = TRUE)
                        ), 0)::INT AS valid_referrals`
              : `SELECT COALESCE((
                          SELECT SUM(GREATEST(gram_micros, 0)) FROM spin_history
                          WHERE user_id = $1
                            AND created_at >= $2::timestamptz
                            AND created_at < $3::timestamptz
                        ), 0)::BIGINT AS gram_micros,
                        COALESCE((
                          SELECT COUNT(*) FROM referrals
                          WHERE referrer_uid = $1
                            AND (status = 'qualified' OR COALESCE(spin_reward_granted, FALSE) = TRUE)
                            AND COALESCE(spin_reward_granted_at, qualified_at, created_at) >= $2::timestamptz
                            AND COALESCE(spin_reward_granted_at, qualified_at, created_at) < $3::timestamptz
                        ), 0)::INT AS valid_referrals`,
            period === 'all' ? [currentUid] : [currentUid, cutoffIso, resetEndIso]
          )
          .catch(() => ({ rows: [] }));
        const selfGramMicros = Math.max(0, Number(selfStatsRes.rows[0]?.gram_micros) || 0);
        const selfValidRefs = Math.max(0, Number(selfStatsRes.rows[0]?.valid_referrals) || 0);
        currentUser = {
          rank: null,
          maskedName: maskLeaderboardIdentity(
            uRow?.display_name,
            uRow?.telegram_username,
            currentUid
          ),
          gramEarned: microsToGram(selfGramMicros),
          gramEarnedMicros: selfGramMicros,
          validReferrals: selfValidRefs,
          inTopTen: false,
        };
      }
    }

    return {
      ok: true,
      period,
      periodKey: resetPeriod.periodKey,
      timeZoneLabel,
      resetAt: resetPeriod.nextResetAt.toISOString(),
      totalRankedUsers,
      entries,
      currentUser,
      source: 'database',
    };
  } catch (err) {
    if (err instanceof DatabaseUnavailableError) throw err;
    throw new Error(`Leaderboard query failed: ${sanitizeDbErrorMessage(err)}`);
  }
}


