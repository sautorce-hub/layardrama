import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PoolClient } from 'pg';
import {
  getDatabaseUrl,
  getMinClaimGramMicros,
  getMinGramWithdraw,
  getTelegramBotToken,
  getTelegramBotUsername,
  getTelegramChannelUrl,
  getTelegramChannelUsername,
  SPIN_SEGMENTS,
  type SpinRewardType,
  type SpinSegmentConfig,
} from './config.ts';
import {
  buildReferralCodeForUser,
  ensureDatabaseReady,
  getCanonicalResetPeriod,
  getDateKeyInTimeZone,
  getPayoutRuntimeConfig,
  getPool,
  hasBlockingAntiCheatRiskFlag,
  isDatabaseEnabled,
  sanitizeDbErrorMessage,
} from './db.ts';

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
  createdAt: string;
}

export interface ParsedTelegramStartParam {
  raw: string;
  dramaId?: string;
  episodeNumber?: number;
  referralCode?: string;
}

export function parseTelegramStartParam(raw: string): ParsedTelegramStartParam {
  const trimmed = (raw || '').trim();
  if (!trimmed) return { raw: '' };
  const directRef = trimmed.toUpperCase();
  if (/^(?:LD|KD)[A-F0-9]{6,12}$/.test(directRef)) {
    return { raw: trimmed, referralCode: directRef };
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
  const trailingRef = /(?:^|_)ref_((?:LD|KD)[A-F0-9]{6,12})$/i.exec(trimmed);
  return {
    raw: trimmed,
    referralCode: trailingRef ? trailingRef[1].toUpperCase() : undefined,
  };
}

export type PublicSpinSegmentConfig = Omit<SpinSegmentConfig, 'weight'>;

export function toPublicSpinSegments(
  segments: readonly SpinSegmentConfig[] = SPIN_SEGMENTS
): PublicSpinSegmentConfig[] {
  return segments.map(({ weight: _omitWeight, ...rest }) => rest);
}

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
  referralCode: string;
  hasReferrer: boolean;
  referredByCode: string | null;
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
    validSpinCount: number;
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

export function pickSpinSegmentServerSide(
  segments: readonly SpinSegmentConfig[] = SPIN_SEGMENTS
): { segment: SpinSegmentConfig; segmentIndex: number } {
  const weights = segments.map((s) => Math.max(0, Math.floor(s.weight)));
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  if (totalWeight <= 0) {
    return { segment: segments[0], segmentIndex: 0 };
  }
  const roll = crypto.randomInt(0, totalWeight);
  let cursor = 0;
  for (let i = 0; i < segments.length; i += 1) {
    cursor += weights[i];
    if (roll < cursor) {
      return { segment: segments[i], segmentIndex: i };
    }
  }
  const lastIdx = Math.max(0, segments.length - 1);
  return { segment: segments[lastIdx], segmentIndex: lastIdx };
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
  lastShareSpinDate?: string | null;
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
      lastShareSpinDate: null,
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
  const todayKey = getDateKeyInTimeZone(new Date(), options?.timeZone || 'Asia/Jakarta');
  const dailyShareDate = getCanonicalResetPeriod().periodKey;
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
        referralCode: buildReferralCodeForUser(rec.uid),
        hasReferrer: false,
        referredByCode: null,
        spinTickets: rec.spinTickets,
        gramBalanceMicros: rec.gramBalanceMicros,
        gramBalance: microsToGram(rec.gramBalanceMicros),
        minClaimGramMicros,
        minClaimGram: microsToGram(minClaimGramMicros),
        minGramWithdraw,
        todayWatchSeconds: 0,
        dbConnected: false,
        storageMode: 'preview_fallback',
        botUsername,
        referralSpinQualifySeconds: cfg.referralSpinQualifySeconds,
        referralStats: {
          totalInvited: 0,
          validSpinCount: 0,
          totalSpinsEarned: 0,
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
        watch_seconds: number | null;
        spin_reward_granted: boolean | null;
        spin_reward_granted_at: Date | null;
        created_at: Date;
        referee_name: string | null;
        verified_watch_seconds: number | null;
      }>(
        `SELECT r.id, r.referee_uid, r.status,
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
         LIMIT 30`,
        [userId]
      ).catch(() => ({ rows: [] })),
      client.query<{ referral_code: string }>(
        `SELECT referral_code FROM referrals WHERE referee_uid = $1 LIMIT 1`,
        [userId]
      ).catch(() => ({ rows: [] })),
      client.query<{ today_watch_seconds: number; today_watch_date: string }>(
        `SELECT today_watch_seconds, today_watch_date FROM watch_telemetry WHERE user_id = $1 LIMIT 1`,
        [userId]
      ).catch(() => ({ rows: [] })),
      client.query<{ id: string }>(
        `SELECT id FROM daily_share_spins WHERE user_id = $1 AND share_date = $2 LIMIT 1`,
        [userId, dailyShareDate]
      ).catch(() => ({ rows: [] })),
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
        createdAt:
          r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      };
    });

    const referredByCode = referredByRes.rows[0]?.referral_code || null;
    const watchTodayRow = watchTodayRes.rows[0];
    const todayWatchSeconds =
      watchTodayRow && watchTodayRow.today_watch_date === todayKey
        ? Math.max(0, Number(watchTodayRow.today_watch_seconds) || 0)
        : 0;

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
      referralCode: u?.referral_code || buildReferralCodeForUser(userId),
      hasReferrer: Boolean(referredByCode),
      referredByCode,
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
        totalInvited: mappedReferrals.length,
        validSpinCount: mappedReferrals.filter((r) => r.spinRewardGranted).length,
        totalSpinsEarned: mappedReferrals.reduce((acc, r) => acc + r.spinsAwarded, 0),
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

export async function executeLuckySpin(input: { userId: string }): Promise<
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
      const { segment, segmentIndex } = pickSpinSegmentServerSide();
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

    // Server-side authoritative RNG spin
    const { segment, segmentIndex } = pickSpinSegmentServerSide();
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

  const fetchFn = input.fetchImpl ?? globalThis.fetch;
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

