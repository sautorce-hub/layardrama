import crypto from 'node:crypto';

/**
 * Centralized backend runtime configuration & fixed business-rule defaults for LayarDrama.
 * Optional micro-tuning rules (points, anti-cheat, cooldowns, daily/weekly caps, FX rate,
 * payout thresholds, spin & gram rewards) live here as fixed constants so `.env` stays lean
 * with only core operational and security environment variables.
 */

export const REWARDS_DEFAULTS = {
  referralSpinQualifySeconds: 60, // Minimal 60 detik tontonan terverifikasi = 1 Spin (cair di sesi pertama teman)
  referralSpinRewardTickets: 1, // +1 Spin per Valid Referral (>= 60 detik)
  maxDailyReferrals: 5,
  maxWeeklyReferrals: 15,
  maxDailyVerifiedWatchSeconds: 28_800, // 8 hours/day telemetry cap
  dailyWatchRequiredSeconds: 900, // Daily watch spin tetap 15 menit (900 detik) — JANGAN ikut turun dengan referral
} as const;

export type SpinRewardType = 'gram' | 'spin' | 'retry';

export type SpinJackpotTier = 'jackpot_3' | 'jackpot_10' | 'mega_jackpot_100';

export interface SpinSegmentConfig {
  id: string;
  label: string;
  rewardType: SpinRewardType;
  gramMicros: number;
  gramAmount: number;
  spinsAwarded: number;
  weight: number;
  color: string;
  accentColor: string;
  isWin: boolean;
  jackpotTier?: SpinJackpotTier;
  badgeText?: string;
  winRateLabel?: string;
}

export const SPIN_ROLL_SCALE = 1_000_000_000;

export const JACKPOT_SEGMENT_ROLL_UNITS: Record<
  'gram_100' | 'gram_10' | 'gram_3',
  number
> = {
  gram_100: 1, // 1 / 1.000.000.000 (0,0000001%)
  gram_10: 1_000, // 1 / 1.000.000 (0,0001%)
  gram_3: 2_000, // 1 / 500.000 (0,0002%)
};

export const SPIN_SEGMENTS: readonly SpinSegmentConfig[] = [
  {
    id: 'gram_001',
    label: '0.01 GRAM',
    rewardType: 'gram',
    gramMicros: 10_000,
    gramAmount: 0.01,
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
    spinsAwarded: 0,
    weight: 18,
    color: '#1E113A',
    accentColor: '#EC4899',
    isWin: true,
  },
  {
    id: 'gram_003',
    label: '0.03 GRAM',
    rewardType: 'gram',
    gramMicros: 30_000,
    gramAmount: 0.03,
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
    spinsAwarded: 0,
    weight: 1,
    color: '#4C1D95',
    accentColor: '#FBBF24',
    isWin: true,
  },
  {
    id: 'gram_3',
    label: '3 GRAM',
    rewardType: 'gram',
    gramMicros: 3_000_000,
    gramAmount: 3,
    spinsAwarded: 0,
    weight: 0.0002,
    color: '#713F12',
    accentColor: '#FACC15',
    isWin: true,
    jackpotTier: 'jackpot_3',
    badgeText: 'JACKPOT 3G',
    winRateLabel: '1 dari 500.000 spin',
  },
  {
    id: 'gram_10',
    label: '10 GRAM',
    rewardType: 'gram',
    gramMicros: 10_000_000,
    gramAmount: 10,
    spinsAwarded: 0,
    weight: 0.0001,
    color: '#92400E',
    accentColor: '#FEF08A',
    isWin: true,
    jackpotTier: 'jackpot_10',
    badgeText: 'JACKPOT',
    winRateLabel: '1 dari 1.000.000 spin',
  },
  {
    id: 'gram_100',
    label: '100 GRAM',
    rewardType: 'gram',
    gramMicros: 100_000_000,
    gramAmount: 100,
    spinsAwarded: 0,
    weight: 0.0000001,
    color: '#991B1B',
    accentColor: '#FFD700',
    isWin: true,
    jackpotTier: 'mega_jackpot_100',
    badgeText: 'MEGA JACKPOT',
    winRateLabel: '1 dari 1.000.000.000 spin',
  },
] as const;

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

export function getTelegramDigestChannel(): string {
  const explicit = (process.env.TELEGRAM_DIGEST_CHANNEL || '').trim();
  if (explicit) {
    if (/^-?\d+$/.test(explicit) || explicit.startsWith('@')) {
      return explicit;
    }
    const clean = explicit
      .replace(/^https?:\/\/t\.me\//i, '')
      .replace(/^@+/, '')
      .replace(/\/.*$/, '');
    return clean ? `@${clean}` : '@LayarDramaChannel';
  }
  const channelUsername = getTelegramChannelUsername();
  return channelUsername ? `@${channelUsername}` : '@LayarDramaChannel';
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

export function getCronSecret(): string {
  return (process.env.CRON_SECRET || '').trim();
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

export function getGoogleSiteVerificationToken(): string {
  const raw = (
    process.env.GOOGLE_SITE_VERIFICATION ||
    process.env.VITE_GOOGLE_SITE_VERIFICATION ||
    ''
  ).trim();
  if (!raw) return '';
  const metaContentMatch = raw.match(/\bcontent\s*=\s*["']([^"']+)["']/i);
  const token = (metaContentMatch ? metaContentMatch[1] : raw).trim();
  return /^[A-Za-z0-9_.-]{8,160}$/.test(token) ? token : '';
}

export function getGoogleVerificationFile(): {
  filename: string;
  content: string;
} | null {
  const rawFile = (process.env.GOOGLE_VERIFICATION_FILE || '')
    .trim()
    .replace(/^\/+/, '');
  if (!rawFile || !/^google[a-z0-9_-]{4,120}\.html$/i.test(rawFile)) {
    return null;
  }
  const explicitContent = (process.env.GOOGLE_VERIFICATION_FILE_CONTENT || '').trim();
  return {
    filename: rawFile,
    content: explicitContent || `google-site-verification: ${rawFile}`,
  };
}

export function getIndexNowKey(): string {
  const raw = (process.env.INDEXNOW_KEY || '').trim();
  return /^[A-Za-z0-9-]{8,128}$/.test(raw) ? raw : '';
}

export function getIndexNowKeyLocation(siteOrigin: string): string {
  const key = getIndexNowKey();
  if (!key) return '';
  const explicit = (process.env.INDEXNOW_KEY_LOCATION || '').trim();
  if (explicit && /^https?:\/\//i.test(explicit)) {
    return explicit;
  }
  return `${siteOrigin.replace(/\/+$/, '')}/${key}.txt`;
}

export interface RewardsRuntimeValues {
  minGramWithdraw: number;
  minClaimGramMicros: number;
  telegramChannelUsername: string;
  telegramChannelUrl: string;
  referralSpinQualifySeconds: number;
  dailyWatchRequiredSeconds: number;
  referralSpinRewardTickets: number;
  maxDailyReferrals: number;
  maxWeeklyReferrals: number;
  maxDailyVerifiedWatchSeconds: number;
}

export function getRewardsRuntimeValues(): RewardsRuntimeValues {
  const {
    referralSpinQualifySeconds,
    dailyWatchRequiredSeconds,
    referralSpinRewardTickets,
    maxDailyReferrals,
    maxWeeklyReferrals,
    maxDailyVerifiedWatchSeconds,
  } = REWARDS_DEFAULTS;

  return {
    minGramWithdraw: getMinGramWithdraw(),
    minClaimGramMicros: getMinClaimGramMicros(),
    telegramChannelUsername: getTelegramChannelUsername(),
    telegramChannelUrl: getTelegramChannelUrl(),
    referralSpinQualifySeconds,
    dailyWatchRequiredSeconds,
    referralSpinRewardTickets,
    maxDailyReferrals,
    maxWeeklyReferrals,
    maxDailyVerifiedWatchSeconds,
  };
}



