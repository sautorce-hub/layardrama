import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PoolClient } from 'pg';
import {
  getDatabaseUrl,
  getMinClaimGramMicros,
  getSpinCostPoints,
  getTelegramBotToken,
  getTelegramBotUsername,
  SPIN_SEGMENTS,
  type SpinSegmentConfig,
} from './config.ts';
import {
  buildReferralCodeForUser,
  ensureDatabaseReady,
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

export interface SpinExchangeRecord {
  id: string;
  userId: string;
  spinsPurchased: number;
  pointsSpent: number;
  ratePerSpin: number;
  createdAt: string;
}

export interface SpinHistoryRecord {
  id: string;
  userId: string;
  segmentId: string;
  segmentLabel: string;
  gramMicros: number;
  gramAmount: number;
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

export interface TelegramWalletSummary {
  userId: string;
  displayName: string;
  photoURL: string | null;
  telegramId: number | null;
  telegramUsername: string;
  telegramLinked: boolean;
  referralCode: string;
  pointsBalance: number;
  spinTickets: number;
  gramBalanceMicros: number;
  gramBalance: number;
  spinCostPoints: number;
  minClaimGramMicros: number;
  minClaimGram: number;
  dailyCheckinClaimedToday: boolean;
  dailySocialShareClaimedToday: boolean;
  checkinStreakDay: number;
  dbConnected: boolean;
  storageMode: 'postgresql' | 'preview_fallback';
  botUsername: string;
  referralSpinQualifySeconds: number;
  referralStats: {
    totalInvited: number;
    validSpinCount: number;
    qualifiedCount: number;
    totalSpinsEarned: number;
  };
  referrals: MiniAppReferralItem[];
  segments: readonly SpinSegmentConfig[];
  exchanges: SpinExchangeRecord[];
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
    const startParam = (params.get('start_param') || '').trim().slice(0, 64);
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
  pointsBalance: number;
  spinTickets: number;
  gramBalanceMicros: number;
  welcomeGranted: boolean;
  lastCheckinDate: string;
  checkinStreakDay: number;
  lastShareDate: string;
  exchanges: SpinExchangeRecord[];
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
    const cfg = getPayoutRuntimeConfig();
    rec = {
      uid,
      displayName: (defaults?.displayName || 'Layar Viewer').trim().slice(0, 120),
      photoURL: defaults?.photoURL ?? null,
      telegramId: defaults?.telegramId ?? null,
      telegramUsername: defaults?.telegramUsername || '',
      pointsBalance: cfg.firstLoginBonusPoints,
      spinTickets: 0,
      gramBalanceMicros: 0,
      welcomeGranted: true,
      lastCheckinDate: '',
      checkinStreakDay: 0,
      lastShareDate: '',
      exchanges: [],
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
       VALUES ($1, '', $2, $3, $4, '#EF4444', $5, $6, $7, NOW(), NOW())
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
  const spinCostPoints = getSpinCostPoints();
  const minClaimGramMicros = getMinClaimGramMicros();
  const botUsername = getTelegramBotUsername();
  const cfg = getPayoutRuntimeConfig();
  const todayKey = getDateKeyInTimeZone(new Date(), options?.timeZone || 'Asia/Jakarta');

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
        referralCode: buildReferralCodeForUser(rec.uid),
        pointsBalance: rec.pointsBalance,
        spinTickets: rec.spinTickets,
        gramBalanceMicros: rec.gramBalanceMicros,
        gramBalance: microsToGram(rec.gramBalanceMicros),
        spinCostPoints,
        minClaimGramMicros,
        minClaimGram: microsToGram(minClaimGramMicros),
        dailyCheckinClaimedToday: rec.lastCheckinDate === todayKey,
        dailySocialShareClaimedToday: rec.lastShareDate === todayKey,
        checkinStreakDay: rec.checkinStreakDay,
        dbConnected: false,
        storageMode: 'preview_fallback',
        botUsername,
        referralSpinQualifySeconds: cfg.referralSpinQualifySeconds,
        referralStats: {
          totalInvited: 0,
          validSpinCount: 0,
          qualifiedCount: 0,
          totalSpinsEarned: 0,
        },
        referrals: [],
        segments: SPIN_SEGMENTS,
        exchanges: rec.exchanges.slice(0, 20),
        spinHistory: rec.spinHistory.slice(0, 25),
        gramClaims: rec.gramClaims.slice(0, 20),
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
      balRes,
      checkinTodayRes,
      checkinLastRes,
      shareTodayRes,
      exchangesRes,
      historyRes,
      claimsRes,
      referralsRes,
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
      }>(
        `SELECT uid, display_name, photo_url, telegram_id, telegram_username, referral_code, spin_tickets, gram_balance_micros
         FROM users WHERE uid = $1 LIMIT 1`,
        [userId]
      ),
      client.query<{ balance: string }>(
        `SELECT (COALESCE(SUM(CASE WHEN type = 'earn' THEN points ELSE 0 END), 0) - COALESCE(SUM(CASE WHEN type = 'redeem' THEN points ELSE 0 END), 0))::text AS balance
         FROM points_ledger WHERE user_id = $1`,
        [userId]
      ),
      client.query<{ streak_day: number }>(
        `SELECT streak_day FROM daily_checkins WHERE user_id = $1 AND checkin_date = $2::date LIMIT 1`,
        [userId, todayKey]
      ),
      client.query<{ streak_day: number }>(
        `SELECT streak_day FROM daily_checkins WHERE user_id = $1 ORDER BY checkin_date DESC LIMIT 1`,
        [userId]
      ),
      client.query<{ id: string }>(
        `SELECT id FROM points_ledger WHERE user_id = $1 AND reference_id = $2 LIMIT 1`,
        [userId, `share:${userId}:${todayKey}`]
      ),
      client.query<{
        id: string;
        user_id: string;
        spins_purchased: number;
        points_spent: number;
        rate_per_spin: number;
        created_at: Date;
      }>(
        `SELECT id, user_id, spins_purchased, points_spent, rate_per_spin, created_at
         FROM spin_exchanges WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20`,
        [userId]
      ),
      client.query<{
        id: string;
        user_id: string;
        segment_id: string;
        segment_label: string;
        gram_micros: string | number;
        is_win: boolean;
        created_at: Date;
      }>(
        `SELECT id, user_id, segment_id, segment_label, gram_micros, is_win, created_at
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
    ]);

    const u = userRes.rows[0];
    const pointsBalance = Math.max(0, Number(balRes.rows[0]?.balance) || 0);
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

    return {
      userId,
      displayName: u?.display_name || options?.displayName || 'Layar Viewer',
      photoURL: u?.photo_url ?? options?.photoURL ?? null,
      telegramId,
      telegramUsername: u?.telegram_username || '',
      telegramLinked: Boolean(telegramId),
      referralCode: u?.referral_code || buildReferralCodeForUser(userId),
      pointsBalance,
      spinTickets: Math.max(0, Number(u?.spin_tickets) || 0),
      gramBalanceMicros,
      gramBalance: microsToGram(gramBalanceMicros),
      spinCostPoints,
      minClaimGramMicros,
      minClaimGram: microsToGram(minClaimGramMicros),
      dailyCheckinClaimedToday: checkinTodayRes.rows.length > 0,
      dailySocialShareClaimedToday: shareTodayRes.rows.length > 0,
      checkinStreakDay: Number(checkinLastRes.rows[0]?.streak_day) || 0,
      dbConnected: true,
      storageMode: 'postgresql',
      botUsername,
      referralSpinQualifySeconds: cfg.referralSpinQualifySeconds,
      referralStats: {
        totalInvited: mappedReferrals.length,
        validSpinCount: mappedReferrals.filter((r) => r.spinRewardGranted).length,
        qualifiedCount: mappedReferrals.filter((r) => r.status === 'qualified').length,
        totalSpinsEarned: mappedReferrals.reduce((acc, r) => acc + r.spinsAwarded, 0),
      },
      referrals: mappedReferrals,
      segments: SPIN_SEGMENTS,
      exchanges: exchangesRes.rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        spinsPurchased: Number(r.spins_purchased) || 1,
        pointsSpent: Number(r.points_spent) || spinCostPoints,
        ratePerSpin: Number(r.rate_per_spin) || spinCostPoints,
        createdAt:
          r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
      })),
      spinHistory: historyRes.rows.map((r) => {
        const gm = Math.max(0, Number(r.gram_micros) || 0);
        return {
          id: r.id,
          userId: r.user_id,
          segmentId: r.segment_id,
          segmentLabel: r.segment_label,
          gramMicros: gm,
          gramAmount: microsToGram(gm),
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

export async function exchangePointsForSpins(input: {
  userId: string;
  spinCount: number;
  displayName?: string;
}): Promise<
  | {
      ok: true;
      exchange: SpinExchangeRecord;
      pointsBalance: number;
      spinTickets: number;
    }
  | {
      ok: false;
      reason: 'invalid_count' | 'insufficient_points' | 'anti_cheat_blocked';
      pointsBalance: number;
      spinTickets: number;
      requiredPoints: number;
    }
> {
  const spinCount = Math.floor(Number(input.spinCount) || 0);
  const ratePerSpin = getSpinCostPoints();
  if (!Number.isFinite(spinCount) || spinCount < 1 || spinCount > 50) {
    return {
      ok: false,
      reason: 'invalid_count',
      pointsBalance: 0,
      spinTickets: 0,
      requiredPoints: ratePerSpin,
    };
  }
  const pointsSpent = spinCount * ratePerSpin;

  const activePool = await resolveActiveMiniAppPool();
  if (!activePool) {
    return withPreviewLock(() => {
      const store = loadPreviewStore();
      const rec = getOrCreatePreviewUser(store, input.userId, {
        displayName: input.displayName,
      });
      if (rec.pointsBalance < pointsSpent) {
        return {
          ok: false as const,
          reason: 'insufficient_points' as const,
          pointsBalance: rec.pointsBalance,
          spinTickets: rec.spinTickets,
          requiredPoints: pointsSpent,
        };
      }
      rec.pointsBalance -= pointsSpent;
      rec.spinTickets += spinCount;
      const exchange: SpinExchangeRecord = {
        id: crypto.randomUUID(),
        userId: rec.uid,
        spinsPurchased: spinCount,
        pointsSpent,
        ratePerSpin,
        createdAt: new Date().toISOString(),
      };
      rec.exchanges.unshift(exchange);
      if (rec.exchanges.length > 50) rec.exchanges.length = 50;
      savePreviewStore(store);
      return {
        ok: true as const,
        exchange,
        pointsBalance: rec.pointsBalance,
        spinTickets: rec.spinTickets,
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
        pointsBalance: 0,
        spinTickets: 0,
        requiredPoints: pointsSpent,
      };
    }

    const userLock = await client.query<{ spin_tickets: number }>(
      `SELECT spin_tickets FROM users WHERE uid = $1 FOR UPDATE`,
      [input.userId]
    );
    if (userLock.rows.length === 0) {
      await client.query(
        `INSERT INTO users (uid, email, display_name, referral_code, updated_at)
         VALUES ($1, '', $2, $3, NOW()) ON CONFLICT (uid) DO NOTHING`,
        [
          input.userId,
          (input.displayName || 'Layar Viewer').slice(0, 120),
          buildReferralCodeForUser(input.userId),
        ]
      );
    }

    const balRes = await client.query<{ balance: string }>(
      `SELECT (COALESCE(SUM(CASE WHEN type = 'earn' THEN points ELSE 0 END), 0) - COALESCE(SUM(CASE WHEN type = 'redeem' THEN points ELSE 0 END), 0))::text AS balance
       FROM points_ledger WHERE user_id = $1`,
      [input.userId]
    );
    const currentBalance = Math.max(0, Number(balRes.rows[0]?.balance) || 0);
    const currentTickets = Math.max(0, Number(userLock.rows[0]?.spin_tickets) || 0);

    if (currentBalance < pointsSpent) {
      await client.query('COMMIT');
      return {
        ok: false,
        reason: 'insufficient_points',
        pointsBalance: currentBalance,
        spinTickets: currentTickets,
        requiredPoints: pointsSpent,
      };
    }

    const balanceAfter = currentBalance - pointsSpent;
    const exchangeId = crypto.randomUUID();
    const ledgerId = crypto.randomUUID();
    const referenceId = `spin_exchange:${exchangeId}`;
    const desc = `Tukar ${pointsSpent.toLocaleString('id-ID')} Poin → ${spinCount}x Tiket Spin`;

    await client.query(
      `INSERT INTO points_ledger (id, user_id, type, points, description, event_code, event_meta, reference_id, balance_after, created_at)
       VALUES ($1, $2, 'redeem', $3, $4, 'spin_exchange', $5::jsonb, $6, $7, NOW())`,
      [
        ledgerId,
        input.userId,
        pointsSpent,
        desc,
        JSON.stringify({ spinsPurchased: spinCount, ratePerSpin }),
        referenceId,
        balanceAfter,
      ]
    );

    const exRes = await client.query<{ created_at: Date }>(
      `INSERT INTO spin_exchanges (id, user_id, spins_purchased, points_spent, rate_per_spin, ledger_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW())
       RETURNING created_at`,
      [exchangeId, input.userId, spinCount, pointsSpent, ratePerSpin, ledgerId]
    );

    const updatedUser = await client.query<{ spin_tickets: number }>(
      `UPDATE users SET spin_tickets = COALESCE(spin_tickets, 0) + $2, updated_at = NOW()
       WHERE uid = $1
       RETURNING spin_tickets`,
      [input.userId, spinCount]
    );

    await client.query('COMMIT');
    return {
      ok: true,
      exchange: {
        id: exchangeId,
        userId: input.userId,
        spinsPurchased: spinCount,
        pointsSpent,
        ratePerSpin,
        createdAt: exRes.rows[0]?.created_at?.toISOString() || new Date().toISOString(),
      },
      pointsBalance: balanceAfter,
      spinTickets: Math.max(0, Number(updatedUser.rows[0]?.spin_tickets) || currentTickets + spinCount),
    };
  } catch (err) {
    try {
      await client?.query('ROLLBACK');
    } catch {
      // Ignore rollback error
    }
    throw new Error(`Spin exchange failed: ${sanitizeDbErrorMessage(err)}`);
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
      rec.spinTickets -= 1;
      rec.gramBalanceMicros += segment.gramMicros;
      const spin: SpinHistoryRecord = {
        id: crypto.randomUUID(),
        userId: rec.uid,
        segmentId: segment.id,
        segmentLabel: segment.label,
        gramMicros: segment.gramMicros,
        gramAmount: segment.gramAmount,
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

    const updatedUser = await client.query<{
      spin_tickets: number;
      gram_balance_micros: string | number;
    }>(
      `UPDATE users
       SET spin_tickets = spin_tickets - 1,
           gram_balance_micros = COALESCE(gram_balance_micros, 0) + $2,
           updated_at = NOW()
       WHERE uid = $1
       RETURNING spin_tickets, gram_balance_micros`,
      [input.userId, segment.gramMicros]
    );

    const spinId = crypto.randomUUID();
    const spinRes = await client.query<{ created_at: Date }>(
      `INSERT INTO spin_history (id, user_id, segment_id, segment_label, gram_micros, is_win, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW())
       RETURNING created_at`,
      [spinId, input.userId, segment.id, segment.label, segment.gramMicros, segment.isWin]
    );

    await client.query('COMMIT');

    const nextTickets = Math.max(0, Number(updatedUser.rows[0]?.spin_tickets) || 0);
    const nextGramMicros = Math.max(
      0,
      Number(updatedUser.rows[0]?.gram_balance_micros) || currentGramMicros + segment.gramMicros
    );

    return {
      ok: true,
      spin: {
        id: spinId,
        userId: input.userId,
        segmentId: segment.id,
        segmentLabel: segment.label,
        gramMicros: segment.gramMicros,
        gramAmount: segment.gramAmount,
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

const ALLOWED_GRAM_CLAIM_METHODS = new Set([
  'telegram_wallet',
  'ton_wallet',
  'dana',
  'ovo',
  'gopay',
  'shopeepay',
  'bank_transfer',
  'usdt',
  'emas_fisik',
]);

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
      reason: 'invalid_input' | 'below_minimum' | 'insufficient_gram';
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

    const userLock = await client.query<{ gram_balance_micros: string | number }>(
      `SELECT gram_balance_micros FROM users WHERE uid = $1 FOR UPDATE`,
      [input.userId]
    );
    const currentGramMicros = Math.max(0, Number(userLock.rows[0]?.gram_balance_micros) || 0);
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

export async function claimPreviewMiniAppTask(input: {
  userId: string;
  action: 'daily_checkin' | 'daily_social_share';
  timeZone?: string | null;
}): Promise<{
  ok: boolean;
  reason?: 'duplicate_claim';
  pointsAwarded: number;
  pointsBalance: number;
  streakDay: number;
}> {
  const cfg = getPayoutRuntimeConfig();
  const todayKey = getDateKeyInTimeZone(new Date(), input.timeZone || 'Asia/Jakarta');

  return withPreviewLock(() => {
    const store = loadPreviewStore();
    const rec = getOrCreatePreviewUser(store, input.userId);
    if (input.action === 'daily_checkin') {
      if (rec.lastCheckinDate === todayKey) {
        return {
          ok: false,
          reason: 'duplicate_claim',
          pointsAwarded: 0,
          pointsBalance: rec.pointsBalance,
          streakDay: rec.checkinStreakDay,
        };
      }
      const nextStreak = rec.checkinStreakDay >= 7 ? 1 : rec.checkinStreakDay + 1;
      const pts = nextStreak === 7 ? cfg.dailyCheckinDay7Points : cfg.dailyCheckinPoints;
      rec.checkinStreakDay = nextStreak;
      rec.lastCheckinDate = todayKey;
      rec.pointsBalance += pts;
      savePreviewStore(store);
      return {
        ok: true,
        pointsAwarded: pts,
        pointsBalance: rec.pointsBalance,
        streakDay: nextStreak,
      };
    }

    if (rec.lastShareDate === todayKey) {
      return {
        ok: false,
        reason: 'duplicate_claim',
        pointsAwarded: 0,
        pointsBalance: rec.pointsBalance,
        streakDay: rec.checkinStreakDay,
      };
    }
    const pts = cfg.dailySocialSharePoints;
    rec.lastShareDate = todayKey;
    rec.pointsBalance += pts;
    savePreviewStore(store);
    return {
      ok: true,
      pointsAwarded: pts,
      pointsBalance: rec.pointsBalance,
      streakDay: rec.checkinStreakDay,
    };
  });
}
