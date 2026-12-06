import crypto from 'node:crypto';

/**
 * Centralized backend runtime configuration & fixed business-rule defaults for LayarDrama.
 * Optional micro-tuning rules (points, anti-cheat, cooldowns, daily/weekly caps, FX rate,
 * payout thresholds, spin & gram rewards) live here as fixed constants so `.env` stays lean
 * with only core operational and security environment variables.
 */

export const REWARDS_DEFAULTS = {
  maxDailyEarnPoints: 25_000,
  maxDailyWatchPoints: 5_500, // Batas poin nonton harian (per-menit + milestone)
  claimCooldownSeconds: 45,
  firstLoginBonusPoints: 10_000, // Bonus login pertama: 10.000 poin
  bindReferralBonusPoints: 200, // Bonus bind kode referral: 200 poin
  dailyCheckinPoints: 500, // Daily check-in hari 1-6: 500 poin
  dailyCheckinDay7Points: 2_000, // Daily check-in hari 7: 2.000 poin
  watchMinutePoints: 40, // WATCH_POINTS_PER_MINUTE default +40 poin / menit nonton aktif
  dailyMissionMaxWatchSeconds: 3_600, // Maksimal 1 jam (60 menit) misi nonton harian
  dailyMission15mPoints: 300,
  dailyMission30mPoints: 600,
  dailyMission60mPoints: 1_200,
  dailySocialSharePoints: 500, // Task harian share sosmed: 500 poin
  episodeBonusPoints: 500, // Bonus selesai episode / misi ringan per episode terverifikasi
  episodeBonusMinWatchSeconds: 20,
  maxDailyEpisodeBonusCount: 3, // Maksimal 3 episode/hari = 1.500 poin/hari
  referralSpinQualifySeconds: 900, // Minimal 15 menit (900 detik) tontonan terverifikasi = 1 Spin
  referralSpinRewardTickets: 1, // +1 Spin per Valid Referral (>= 15 menit)
  referralQualifySeconds: 3_600, // 1 hour active verified watch
  referralBonusPoints: 5_000, // Bonus referral valid: 5.000 poin
  referralOngoingStepSeconds: 3_600, // Tiap +1 jam tambahan tontonan aktif referral yang sudah valid
  referralOngoingBonusPoints: 500, // +500 poin per blok 1 jam lanjutan
  referralOngoingMaxSteps: 10, // Maksimal 10 tahap (+5.000 poin lanjutan per referral valid)
  maxDailyReferrals: 5,
  maxWeeklyReferrals: 15,
  maxDailyVerifiedWatchSeconds: 28_800, // 8 hours/day telemetry cap
} as const;

export type SpinRewardType = 'gram' | 'spin' | 'points' | 'retry';

export interface SpinSegmentConfig {
  id: string;
  label: string;
  rewardType: SpinRewardType;
  gramMicros: number;
  gramAmount: number;
  pointsAwarded: number;
  spinsAwarded: number;
  weight: number;
  color: string;
  accentColor: string;
  isWin: boolean;
}

export const SPIN_SEGMENTS: readonly SpinSegmentConfig[] = [
  {
    id: 'gram_001',
    label: '0.01 GRAM',
    rewardType: 'gram',
    gramMicros: 10_000,
    gramAmount: 0.01,
    pointsAwarded: 0,
    spinsAwarded: 0,
    weight: 30,
    color: '#1A1033',
    accentColor: '#F59E0B',
    isWin: true,
  },
  {
    id: 'free_spin_1',
    label: 'Putar +1',
    rewardType: 'spin',
    gramMicros: 0,
    gramAmount: 0,
    pointsAwarded: 0,
    spinsAwarded: 1,
    weight: 12,
    color: '#261447',
    accentColor: '#38BDF8',
    isWin: true,
  },
  {
    id: 'gram_002',
    label: '0.02 GRAM',
    rewardType: 'gram',
    gramMicros: 20_000,
    gramAmount: 0.02,
    pointsAwarded: 0,
    spinsAwarded: 0,
    weight: 18,
    color: '#1E113A',
    accentColor: '#EC4899',
    isWin: true,
  },
  {
    id: 'points_200',
    label: '200 Poin',
    rewardType: 'points',
    gramMicros: 0,
    gramAmount: 0,
    pointsAwarded: 200,
    spinsAwarded: 0,
    weight: 14,
    color: '#2B1450',
    accentColor: '#A855F7',
    isWin: true,
  },
  {
    id: 'gram_005',
    label: '0.05 GRAM',
    rewardType: 'gram',
    gramMicros: 50_000,
    gramAmount: 0.05,
    pointsAwarded: 0,
    spinsAwarded: 0,
    weight: 10,
    color: '#1A1033',
    accentColor: '#10B981',
    isWin: true,
  },
  {
    id: 'retry',
    label: 'Coba Lagi',
    rewardType: 'retry',
    gramMicros: 0,
    gramAmount: 0,
    pointsAwarded: 0,
    spinsAwarded: 0,
    weight: 13,
    color: '#150D26',
    accentColor: '#94A3B8',
    isWin: false,
  },
  {
    id: 'gram_05',
    label: '0.5 GRAM',
    rewardType: 'gram',
    gramMicros: 500_000,
    gramAmount: 0.5,
    pointsAwarded: 0,
    spinsAwarded: 0,
    weight: 2,
    color: '#3B0764',
    accentColor: '#FDE047',
    isWin: true,
  },
  {
    id: 'gram_1',
    label: '1 GRAM',
    rewardType: 'gram',
    gramMicros: 1_000_000,
    gramAmount: 1,
    pointsAwarded: 0,
    spinsAwarded: 0,
    weight: 1,
    color: '#4C1D95',
    accentColor: '#FBBF24',
    isWin: true,
  },
] as const;

export function getSpinCostPoints(): number {
  const raw = Number(process.env.SPIN_COST_POINTS);
  if (Number.isFinite(raw) && raw >= 100 && raw <= 1_000_000) {
    return Math.floor(raw);
  }
  return 1_000;
}

export function getMinClaimGramMicros(): number {
  const rawWithdraw = Number(process.env.MIN_GRAM_WITHDRAW);
  if (Number.isFinite(rawWithdraw) && rawWithdraw >= 0.01 && rawWithdraw <= 10_000) {
    return Math.round(rawWithdraw * 1_000_000);
  }
  const rawClaim = Number(process.env.MIN_GRAM_CLAIM);
  if (Number.isFinite(rawClaim) && rawClaim >= 0.01 && rawClaim <= 10_000) {
    return Math.round(rawClaim * 1_000_000);
  }
  return 5_000_000; // Default MIN_GRAM_WITHDRAW = 5 GRAM
}

export function getMinGramWithdraw(): number {
  return Number((getMinClaimGramMicros() / 1_000_000).toFixed(4));
}

export function getTelegramBotUsername(): string {
  const raw = (
    process.env.TELEGRAM_BOT_USERNAME ||
    process.env.VITE_TELEGRAM_BOT_USERNAME ||
    'LayarDramaBot'
  )
    .trim()
    .replace(/^@+/, '');
  return raw || 'LayarDramaBot';
}

export function getTelegramChannelUsername(): string {
  const raw = (
    process.env.TELEGRAM_CHANNEL_USERNAME ||
    process.env.VITE_TELEGRAM_CHANNEL_USERNAME ||
    ''
  )
    .trim()
    .replace(/^https?:\/\/t\.me\//i, '')
    .replace(/^@+/, '')
    .replace(/\/.*$/, '');
  return raw;
}

export function getTelegramChannelUrl(): string {
  const username = getTelegramChannelUsername();
  return username ? `https://t.me/${username}` : '';
}

export const ANTI_CHEAT_DEFAULTS = {
  minHeartbeatIntervalSec: 10,
  concurrentSessionWindowSec: 18,
  maxConcurrentStrikes: 8,
  maxFastDeltaStrikes: 10,
  minPlaybackRate: 0.75,
  maxPlaybackRate: 1.25,
  minVideoAdvanceSec: 0.5,
  maxHeartbeatStepSec: 65,
  maxSeekRatio: 1.65,
  watchSessionTtlSec: 4 * 3600,
  newAccountMaxLedgerEntries: 2,
  newAccountMaxWatchSeconds: 600,
} as const;

export const CATALOG_DEFAULTS = {
  syncMaxPages: 100,
} as const;

const RUNTIME_SESSION_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

export function resolveServerPort(): number {
  const portFlagIndex = process.argv.indexOf('--port');
  if (portFlagIndex !== -1 && process.argv[portFlagIndex + 1]) {
    const cliPort = Number(process.argv[portFlagIndex + 1]);
    if (Number.isFinite(cliPort) && cliPort > 0) return cliPort;
  }
  const envPort = Number(process.env.PORT);
  return Number.isFinite(envPort) && envPort > 0 ? envPort : 3000;
}

export function getDatabaseUrl(): string {
  return (process.env.DATABASE_URL || '').trim();
}

export function isPgSslRequired(connectionString: string): boolean {
  return (
    connectionString.includes('sslmode=require') ||
    connectionString.includes('neon.tech') ||
    process.env.PGSSLMODE === 'require'
  );
}

export function getMolaApiToken(): string {
  return (process.env.MOLA_API_TOKEN || '').trim();
}

export function getConfiguredSiteUrl(): string {
  const candidates = [
    process.env.SITE_URL,
    process.env.VITE_SITE_URL,
  ];
  for (const cand of candidates) {
    const clean = (cand || '').trim().replace(/\/+$/, '');
    if (clean && clean !== 'MY_APP_URL' && /^https?:\/\//i.test(clean)) {
      if (/^https?:\/\/(www\.)?layar-drama\.xyz$/i.test(clean)) {
        return 'https://layar-drama.xyz';
      }
      return clean;
    }
  }
  return '';
}

export function getAllowedGoogleClientIds(): Set<string> {
  const ids = new Set<string>();
  const addId = (val: string | undefined) => {
    if (typeof val !== 'string') return;
    for (const part of val.split(',')) {
      const cleaned = part.trim();
      if (cleaned) ids.add(cleaned);
    }
  };
  addId(process.env.GOOGLE_CLIENT_ID);
  addId(process.env.VITE_GOOGLE_CLIENT_ID);
  return ids;
}

export function getPrimaryGoogleClientId(): string {
  const allowed = getAllowedGoogleClientIds();
  return allowed.values().next().value || '';
}

export function getGoogleClientSecret(): string {
  return (process.env.GOOGLE_CLIENT_SECRET || '').trim();
}

export function getAdminPayoutSecret(): string {
  return (process.env.ADMIN_PAYOUT_SECRET || '').trim();
}

export function getTelegramBotToken(): string {
  return (process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

export function getTelegramAdminChatId(): string {
  return (
    (process.env.TELEGRAM_ADMIN_CHAT_ID || '').trim() ||
    (process.env.TELEGRAM_CHAT_ID || '').trim()
  );
}

export function getStreamSigningSecret(): string {
  const explicit = (process.env.STREAM_SIGNING_SECRET || '').trim();
  if (explicit) return explicit;
  const sessionSecret = (process.env.SESSION_SECRET || '').trim();
  if (sessionSecret) return sessionSecret;
  return crypto
    .createHash('sha256')
    .update(`${getMolaApiToken() || 'layardrama-dev'}|stream-guard-v1`)
    .digest('hex');
}

export function getAuthSessionSecret(): string {
  return (
    process.env.STREAM_SIGNING_SECRET ||
    process.env.SESSION_SECRET ||
    RUNTIME_SESSION_FALLBACK_SECRET
  ).trim();
}

export function getGoogleIndexingServiceAccount(): {
  clientEmail: string;
  privateKey: string;
} | null {
  const rawJson = (process.env.GOOGLE_INDEXING_SERVICE_ACCOUNT_JSON || '').trim();
  if (rawJson) {
    try {
      const jsonStr = rawJson.startsWith('{')
        ? rawJson
        : Buffer.from(rawJson, 'base64').toString('utf8');
      const parsed = JSON.parse(jsonStr) as {
        client_email?: string;
        private_key?: string;
      };
      if (parsed.client_email && parsed.private_key) {
        return {
          clientEmail: parsed.client_email.trim(),
          privateKey: parsed.private_key.replace(/\\n/g, '\n'),
        };
      }
    } catch (err) {
      console.warn(
        '[GoogleIndexing] Invalid GOOGLE_INDEXING_SERVICE_ACCOUNT_JSON:',
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  return null;
}

export interface DailyMissionMilestoneConfig {
  minutes: number;
  bonusPoints: number;
}

export type AccountLevelTierId = 'bronze' | 'silver' | 'gold' | 'platinum';

export interface AccountLevelTierConfig {
  level: number;
  tierId: AccountLevelTierId;
  tierName: string;
  minTotalEarned: number;
  minVerifiedWatchSeconds: number;
  multiplier: number;
  bonusPercent: number;
}

export interface AccountLevelTierSummary extends AccountLevelTierConfig {
  watchMinutePoints: number;
  dailyCheckinPoints: number;
  dailyCheckinDay7Points: number;
  dailyMissionMilestones: DailyMissionMilestoneConfig[];
}

export interface AccountLevelNextTierInfo {
  level: number;
  tierId: AccountLevelTierId;
  tierName: string;
  multiplier: number;
  bonusPercent: number;
  minTotalEarned: number;
  minVerifiedWatchSeconds: number;
  remainingPoints: number;
  remainingWatchSeconds: number;
}

export interface AccountLevelStatus {
  level: number;
  tierId: AccountLevelTierId;
  tierName: string;
  multiplier: number;
  bonusPercent: number;
  watchMinutePoints: number;
  dailyCheckinPoints: number;
  dailyCheckinDay7Points: number;
  dailyMissionMilestones: DailyMissionMilestoneConfig[];
  totalEarned: number;
  verifiedWatchSeconds: number;
  nextTier: AccountLevelNextTierInfo | null;
  progressPct: number;
}

export const ACCOUNT_LEVEL_TIERS: readonly AccountLevelTierConfig[] = [
  {
    level: 1,
    tierId: 'bronze',
    tierName: 'Bronze',
    minTotalEarned: 0,
    minVerifiedWatchSeconds: 0,
    multiplier: 1.0,
    bonusPercent: 0,
  },
  {
    level: 2,
    tierId: 'silver',
    tierName: 'Silver',
    minTotalEarned: 35_000,
    minVerifiedWatchSeconds: 7_200, // 2 hours verified active watch
    multiplier: 1.2,
    bonusPercent: 20,
  },
  {
    level: 3,
    tierId: 'gold',
    tierName: 'Gold',
    minTotalEarned: 80_000,
    minVerifiedWatchSeconds: 36_000, // 10 hours verified active watch
    multiplier: 1.4,
    bonusPercent: 40,
  },
  {
    level: 4,
    tierId: 'platinum',
    tierName: 'Platinum',
    minTotalEarned: 160_000,
    minVerifiedWatchSeconds: 108_000, // 30 hours verified active watch
    multiplier: 1.6,
    bonusPercent: 60,
  },
] as const;

export interface RewardsRuntimeValues {
  minGramWithdraw: number;
  minClaimGramMicros: number;
  spinCostPoints: number;
  telegramChannelUsername: string;
  telegramChannelUrl: string;
  maxDailyEarnPoints: number;
  maxDailyWatchPoints: number;
  claimCooldownSeconds: number;
  firstLoginBonusPoints: number;
  bindReferralBonusPoints: number;
  dailyCheckinPoints: number;
  dailyCheckinDay7Points: number;
  watchMinutePoints: number;
  dailyMissionMaxWatchSeconds: number;
  dailyMissionMilestones: DailyMissionMilestoneConfig[];
  dailySocialSharePoints: number;
  episodeBonusPoints: number;
  episodeBonusMinWatchSeconds: number;
  maxDailyEpisodeBonusCount: number;
  referralSpinQualifySeconds: number;
  referralSpinRewardTickets: number;
  referralQualifySeconds: number;
  referralBonusPoints: number;
  referralOngoingStepSeconds: number;
  referralOngoingBonusPoints: number;
  referralOngoingMaxSteps: number;
  maxDailyReferrals: number;
  maxWeeklyReferrals: number;
  maxDailyVerifiedWatchSeconds: number;
}

export function getRewardsRuntimeValues(): RewardsRuntimeValues {
  const {
    maxDailyEarnPoints,
    maxDailyWatchPoints,
    claimCooldownSeconds,
    firstLoginBonusPoints,
    bindReferralBonusPoints,
    dailyCheckinPoints,
    dailyCheckinDay7Points,
    watchMinutePoints,
    dailyMissionMaxWatchSeconds,
    dailyMission15mPoints,
    dailyMission30mPoints,
    dailyMission60mPoints,
    dailySocialSharePoints,
    episodeBonusPoints,
    episodeBonusMinWatchSeconds,
    maxDailyEpisodeBonusCount,
    referralSpinQualifySeconds,
    referralSpinRewardTickets,
    referralQualifySeconds,
    referralBonusPoints,
    referralOngoingStepSeconds,
    referralOngoingBonusPoints,
    referralOngoingMaxSteps,
    maxDailyReferrals,
    maxWeeklyReferrals,
    maxDailyVerifiedWatchSeconds,
  } = REWARDS_DEFAULTS;

  return {
    minGramWithdraw: getMinGramWithdraw(),
    minClaimGramMicros: getMinClaimGramMicros(),
    spinCostPoints: getSpinCostPoints(),
    telegramChannelUsername: getTelegramChannelUsername(),
    telegramChannelUrl: getTelegramChannelUrl(),
    maxDailyEarnPoints,
    maxDailyWatchPoints,
    claimCooldownSeconds,
    firstLoginBonusPoints,
    bindReferralBonusPoints,
    dailyCheckinPoints,
    dailyCheckinDay7Points,
    watchMinutePoints,
    dailyMissionMaxWatchSeconds,
    dailyMissionMilestones: [
      { minutes: 15, bonusPoints: dailyMission15mPoints },
      { minutes: 30, bonusPoints: dailyMission30mPoints },
      { minutes: 60, bonusPoints: dailyMission60mPoints },
    ],
    dailySocialSharePoints,
    episodeBonusPoints,
    episodeBonusMinWatchSeconds,
    maxDailyEpisodeBonusCount,
    referralSpinQualifySeconds,
    referralSpinRewardTickets,
    referralQualifySeconds,
    referralBonusPoints,
    referralOngoingStepSeconds,
    referralOngoingBonusPoints,
    referralOngoingMaxSteps,
    maxDailyReferrals,
    maxWeeklyReferrals,
    maxDailyVerifiedWatchSeconds,
  };
}

function scaleLevelPoints(basePoints: number, multiplier: number): number {
  return Math.max(1, Math.round(basePoints * multiplier));
}

export function getAccountLevelTiersSummary(
  baseCfg: Pick<
    RewardsRuntimeValues,
    | 'watchMinutePoints'
    | 'dailyCheckinPoints'
    | 'dailyCheckinDay7Points'
    | 'dailyMissionMilestones'
  >
): AccountLevelTierSummary[] {
  return ACCOUNT_LEVEL_TIERS.map((tier) => ({
    ...tier,
    watchMinutePoints: scaleLevelPoints(baseCfg.watchMinutePoints, tier.multiplier),
    dailyCheckinPoints: scaleLevelPoints(baseCfg.dailyCheckinPoints, tier.multiplier),
    dailyCheckinDay7Points: scaleLevelPoints(baseCfg.dailyCheckinDay7Points, tier.multiplier),
    dailyMissionMilestones: baseCfg.dailyMissionMilestones.map((ms) => ({
      minutes: ms.minutes,
      bonusPoints: scaleLevelPoints(ms.bonusPoints, tier.multiplier),
    })),
  }));
}

export function resolveAccountLevelStatus(
  totalEarnedRaw: number,
  verifiedWatchSecondsRaw: number,
  baseCfg: Pick<
    RewardsRuntimeValues,
    | 'watchMinutePoints'
    | 'dailyCheckinPoints'
    | 'dailyCheckinDay7Points'
    | 'dailyMissionMilestones'
  >
): AccountLevelStatus {
  const totalEarned = Math.max(0, Math.floor(Number(totalEarnedRaw) || 0));
  const verifiedWatchSeconds = Math.max(0, Math.floor(Number(verifiedWatchSecondsRaw) || 0));

  let activeIdx = 0;
  for (let i = 0; i < ACCOUNT_LEVEL_TIERS.length; i += 1) {
    const tier = ACCOUNT_LEVEL_TIERS[i];
    if (
      totalEarned >= tier.minTotalEarned ||
      verifiedWatchSeconds >= tier.minVerifiedWatchSeconds
    ) {
      activeIdx = i;
    }
  }

  const activeTier = ACCOUNT_LEVEL_TIERS[activeIdx];
  const nextTierCfg =
    activeIdx + 1 < ACCOUNT_LEVEL_TIERS.length
      ? ACCOUNT_LEVEL_TIERS[activeIdx + 1]
      : null;

  let progressPct = 100;
  let nextTier: AccountLevelNextTierInfo | null = null;
  if (nextTierCfg) {
    const ptsSpan = Math.max(1, nextTierCfg.minTotalEarned - activeTier.minTotalEarned);
    const ptsDone = Math.max(0, totalEarned - activeTier.minTotalEarned);
    const ptsPct = Math.min(100, Math.round((ptsDone / ptsSpan) * 100));

    const secSpan = Math.max(
      1,
      nextTierCfg.minVerifiedWatchSeconds - activeTier.minVerifiedWatchSeconds
    );
    const secDone = Math.max(0, verifiedWatchSeconds - activeTier.minVerifiedWatchSeconds);
    const secPct = Math.min(100, Math.round((secDone / secSpan) * 100));

    progressPct = Math.max(ptsPct, secPct);
    nextTier = {
      level: nextTierCfg.level,
      tierId: nextTierCfg.tierId,
      tierName: nextTierCfg.tierName,
      multiplier: nextTierCfg.multiplier,
      bonusPercent: nextTierCfg.bonusPercent,
      minTotalEarned: nextTierCfg.minTotalEarned,
      minVerifiedWatchSeconds: nextTierCfg.minVerifiedWatchSeconds,
      remainingPoints: Math.max(0, nextTierCfg.minTotalEarned - totalEarned),
      remainingWatchSeconds: Math.max(
        0,
        nextTierCfg.minVerifiedWatchSeconds - verifiedWatchSeconds
      ),
    };
  }

  return {
    level: activeTier.level,
    tierId: activeTier.tierId,
    tierName: activeTier.tierName,
    multiplier: activeTier.multiplier,
    bonusPercent: activeTier.bonusPercent,
    watchMinutePoints: scaleLevelPoints(baseCfg.watchMinutePoints, activeTier.multiplier),
    dailyCheckinPoints: scaleLevelPoints(baseCfg.dailyCheckinPoints, activeTier.multiplier),
    dailyCheckinDay7Points: scaleLevelPoints(baseCfg.dailyCheckinDay7Points, activeTier.multiplier),
    dailyMissionMilestones: baseCfg.dailyMissionMilestones.map((ms) => ({
      minutes: ms.minutes,
      bonusPoints: scaleLevelPoints(ms.bonusPoints, activeTier.multiplier),
    })),
    totalEarned,
    verifiedWatchSeconds,
    nextTier,
    progressPct,
  };
}

