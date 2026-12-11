import type { AccentThemeId, LanguageCode, SubtitleStyleConfig } from '../types/drama';
import { isKnownProviderRouteSlug } from '../constants/providerLogos';

export interface AuthRuntimeConfig {
  googleClientId: string;
  hasOAuthCodeFlow: boolean;
}

export interface ServerAuthenticatedUser {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  bio?: string;
  preferredLanguage?: LanguageCode;
  preferences?: {
    accentTheme?: AccentThemeId;
    highContrast?: boolean;
    subtitleStyle?: SubtitleStyleConfig;
  };
  streakCount?: number;
  lastVisitDate?: string;
  isVip?: boolean;
  referralCode?: string;
}

export interface ReferralBindOutcome {
  bound: boolean;
  status?: 'pending_watch' | 'qualified' | 'rejected_fraud';
  reason?: string;
}

export interface GoogleAuthResult {
  sessionToken: string | null;
  user: ServerAuthenticatedUser;
  gmailLoginCount: number;
  antiCheatBlocked?: boolean;
  antiCheatReason?: string;
  referralBindResult?: ReferralBindOutcome;
}

interface GoogleTokenClientResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

interface GoogleIdCredentialResponse {
  credential?: string;
}

interface GoogleAccountsGlobal {
  id?: {
    initialize: (cfg: {
      client_id: string;
      callback: (res: GoogleIdCredentialResponse) => void;
      ux_mode?: 'popup' | 'redirect';
      auto_select?: boolean;
      cancel_on_tap_outside?: boolean;
    }) => void;
    renderButton: (
      parent: HTMLElement,
      options: {
        theme?: 'outline' | 'filled_blue' | 'filled_black';
        size?: 'large' | 'medium' | 'small';
        shape?: 'rectangular' | 'pill' | 'circle' | 'square';
        text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
        width?: number;
      }
    ) => void;
    disableAutoSelect?: () => void;
  };
  oauth2?: {
    initTokenClient: (cfg: {
      client_id: string;
      scope: string;
      callback: (resp: GoogleTokenClientResponse) => void;
      error_callback?: (err: { type?: string; message?: string }) => void;
    }) => {
      requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
    };
  };
}

declare global {
  interface Window {
    google?: {
      accounts?: GoogleAccountsGlobal;
    };
  }
}

const GSI_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const PENDING_REF_STORAGE_KEY = 'layardrama_pending_ref';
const OWN_REF_CODES_STORAGE_KEY = 'layardrama_own_ref_codes';
const DEVICE_FP_STORAGE_KEY = 'layardrama_device_fp';
export const PRODUCTION_SITE_ORIGIN = 'https://layar-drama.xyz';

export function getProductionReferralUrl(referralCode: string): string {
  const cleanCode = (referralCode || '').trim().toUpperCase();
  if (!cleanCode) return PRODUCTION_SITE_ORIGIN;
  return `${PRODUCTION_SITE_ORIGIN}/?ref=${encodeURIComponent(cleanCode)}`;
}

export function normalizeReferralCodeValue(raw?: string | null): string {
  const clean = (raw || '').trim().toUpperCase().replace(/^REF_/i, '');
  return /^(?:LD|KD)[A-F0-9]{6,12}$/.test(clean) ? clean : '';
}

export function getTelegramBotUsername(): string {
  const envObj = (import.meta as { env?: Record<string, string | undefined> }).env;
  return (envObj?.VITE_TELEGRAM_BOT_USERNAME || '').trim().replace(/^@+/, '') || 'LayarDramaBot';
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
  const upper = trimmed.toUpperCase();
  if (/^(?:LD|KD)[A-F0-9]{6,12}$/.test(upper)) {
    return { raw: trimmed, referralCode: upper };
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

export function buildTelegramDramaDeepLink(options: {
  bookId: string;
  episodeNumber?: number;
  referralCode?: string | null;
  botUsername?: string;
}): string {
  const bot = (options.botUsername || getTelegramBotUsername())
    .trim()
    .replace(/^@+/, '') || 'LayarDramaBot';
  const safeId = (options.bookId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  const safeEp = Math.max(1, Math.floor(Number(options.episodeNumber) || 1));
  const cleanRef = normalizeReferralCodeValue(options.referralCode);
  if (!safeId) {
    return cleanRef
      ? `https://t.me/${bot}?startapp=${encodeURIComponent(`ref_${cleanRef}`)}`
      : `https://t.me/${bot}`;
  }
  const startPayload = cleanRef
    ? `drama_${safeId}_ep_${safeEp}_ref_${cleanRef}`
    : `drama_${safeId}_ep_${safeEp}`;
  return `https://t.me/${bot}?startapp=${encodeURIComponent(startPayload)}`;
}

export function readRawTelegramStartParam(): string {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    const direct = (
      params.get('tgWebAppStartParam') ||
      params.get('startapp') ||
      params.get('start') ||
      ''
    ).trim();
    if (direct) return direct;

    const tgWebApp = (
      window as Window & {
        Telegram?: {
          WebApp?: {
            initData?: string;
            initDataUnsafe?: { start_param?: string };
          };
        };
      }
    ).Telegram?.WebApp;

    const unsafeParam = (tgWebApp?.initDataUnsafe?.start_param || '').trim();
    if (unsafeParam) return unsafeParam;

    const rawInitData = (tgWebApp?.initData || '').trim();
    if (rawInitData) {
      const initParam = (new URLSearchParams(rawInitData).get('start_param') || '').trim();
      if (initParam) return initParam;
    }

    const rawHash = (window.location.hash || '').replace(/^#/, '');
    if (rawHash) {
      const hashQueryIdx = rawHash.indexOf('?');
      const hashQueryStr =
        hashQueryIdx >= 0
          ? rawHash.slice(hashQueryIdx + 1)
          : rawHash.includes('=')
            ? rawHash
            : '';
      if (hashQueryStr) {
        const hashParams = new URLSearchParams(hashQueryStr);
        const hashDirect = (
          hashParams.get('tgWebAppStartParam') ||
          hashParams.get('startapp') ||
          hashParams.get('start') ||
          ''
        ).trim();
        if (hashDirect) return hashDirect;

        const tgWebAppData = (hashParams.get('tgWebAppData') || '').trim();
        if (tgWebAppData) {
          const nested = (new URLSearchParams(tgWebAppData).get('start_param') || '').trim();
          if (nested) return nested;
        }
      }
    }
  } catch {
    // Ignore URL / hash parsing issues
  }
  return '';
}

export function readTelegramDramaLaunchTarget(): {
  dramaId?: string;
  providerSlug?: string;
  dramaSlug?: string;
  episodeNumber: number;
  referralCode?: string;
} | null {
  if (typeof window === 'undefined') return null;
  try {
    const tgWebAppStartParam = readRawTelegramStartParam();
    const parsed = parseTelegramStartParam(tgWebAppStartParam);
    if (parsed.dramaId) {
      return {
        dramaId: parsed.dramaId,
        episodeNumber: Math.max(1, parsed.episodeNumber || 1),
        referralCode: parsed.referralCode,
      };
    }
    if (parsed.providerSlug && parsed.dramaSlug) {
      return {
        providerSlug: parsed.providerSlug,
        dramaSlug: parsed.dramaSlug,
        episodeNumber: Math.max(1, parsed.episodeNumber || 1),
        referralCode: parsed.referralCode,
      };
    }
  } catch {
    // Ignore
  }
  return null;
}

export function getTelegramMiniAppLink(
  referralCode?: string,
  botUsernameOverride?: string
): string {
  const botUsername =
    (botUsernameOverride || getTelegramBotUsername()).trim().replace(/^@+/, '') ||
    'LayarDramaBot';
  const cleanRef = normalizeReferralCodeValue(referralCode);
  if (cleanRef) {
    return `https://t.me/${botUsername}?startapp=${encodeURIComponent(`ref_${cleanRef}`)}`;
  }
  return `https://t.me/${botUsername}`;
}

export function getTelegramDeepResolveUrl(
  referralCode?: string,
  botUsernameOverride?: string
): string {
  const botUsername =
    (botUsernameOverride || getTelegramBotUsername()).trim().replace(/^@+/, '') ||
    'LayarDramaBot';
  const cleanRef = normalizeReferralCodeValue(referralCode);
  if (cleanRef) {
    return `tg://resolve?domain=${encodeURIComponent(botUsername)}&startapp=${encodeURIComponent(`ref_${cleanRef}`)}`;
  }
  return `tg://resolve?domain=${encodeURIComponent(botUsername)}`;
}

export function extractReferralCodeFromCurrentUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    const refDirect = normalizeReferralCodeValue(
      params.get('ref') || params.get('referral')
    );
    if (refDirect) return refDirect;

    const startRaw = readRawTelegramStartParam();
    const parsedStart = parseTelegramStartParam(startRaw);
    if (parsedStart.referralCode) return parsedStart.referralCode;

    const rawHash = (window.location.hash || '').replace(/^#/, '');
    if (rawHash) {
      const hashQueryIdx = rawHash.indexOf('?');
      const hashQueryStr =
        hashQueryIdx >= 0
          ? rawHash.slice(hashQueryIdx + 1)
          : rawHash.includes('=')
          ? rawHash
          : '';
      if (hashQueryStr) {
        const hashParams = new URLSearchParams(hashQueryStr);
        const hashRef = normalizeReferralCodeValue(
          hashParams.get('ref') || hashParams.get('referral')
        );
        if (hashRef) return hashRef;
        const hashStart =
          hashParams.get('tgWebAppStartParam') ||
          hashParams.get('startapp') ||
          hashParams.get('start') ||
          '';
        const parsedHashStart = parseTelegramStartParam(hashStart);
        if (parsedHashStart.referralCode) return parsedHashStart.referralCode;
      }
    }
  } catch {
    // Ignore
  }
  return '';
}

export function getClientDeviceFingerprint(): string {
  if (typeof window === 'undefined') return '';
  try {
    const existing = localStorage.getItem(DEVICE_FP_STORAGE_KEY);
    if (existing && existing.trim().length >= 8) {
      return existing.trim().slice(0, 64);
    }
    const nav = window.navigator;
    const scr = window.screen;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const rawSeed = [
      nav.language || '',
      nav.platform || '',
      String(nav.hardwareConcurrency || ''),
      `${scr.width || 0}x${scr.height || 0}x${scr.colorDepth || 0}`,
      tz,
    ].join('|');
    let h = 2166136261;
    for (let i = 0; i < rawSeed.length; i += 1) {
      h ^= rawSeed.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const fp = `ld-${(h >>> 0).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(DEVICE_FP_STORAGE_KEY, fp);
    return fp;
  } catch {
    return '';
  }
}

function readOwnReferralCodesMap(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(OWN_REF_CODES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function rememberOwnReferralCode(
  referralCode?: string | null,
  ownerKey?: string | number | null
): void {
  if (typeof window === 'undefined') return;
  const cleanCode = normalizeReferralCodeValue(referralCode);
  if (!cleanCode) return;
  try {
    const map = readOwnReferralCodesMap();
    const key = ownerKey != null && String(ownerKey).trim() ? String(ownerKey).trim() : '_last';
    map[key] = cleanCode;
    map._last = cleanCode;
    localStorage.setItem(OWN_REF_CODES_STORAGE_KEY, JSON.stringify(map));
    if (getPendingReferralCode() === cleanCode) {
      clearPendingReferralCode();
    }
  } catch {
    // Ignore storage errors
  }
}

export function isOwnReferralCode(
  code?: string | null,
  ownerKey?: string | number | null,
  knownOwnCode?: string | null
): boolean {
  const cleanTarget = normalizeReferralCodeValue(code);
  if (!cleanTarget) return false;
  const directOwn = normalizeReferralCodeValue(knownOwnCode);
  if (directOwn && cleanTarget === directOwn) {
    return true;
  }
  const map = readOwnReferralCodesMap();
  const checkOwnerKeyVariants = (rawKey?: string | number | null): boolean => {
    if (rawKey == null) return false;
    const str = String(rawKey).trim();
    if (!str) return false;
    const candidates = [str];
    if (/^\d+$/.test(str)) {
      candidates.push(`tg_${str}`);
    } else if (str.startsWith('tg_')) {
      candidates.push(str.slice(3));
    }
    return candidates.some((k) => {
      const val = normalizeReferralCodeValue(map[k]);
      return Boolean(val && cleanTarget === val);
    });
  };
  if (checkOwnerKeyVariants(ownerKey)) {
    return true;
  }
  const tgUserId =
    typeof window !== 'undefined'
      ? (window as unknown as { Telegram?: { WebApp?: { initDataUnsafe?: { user?: { id?: number } } } } })
          .Telegram?.WebApp?.initDataUnsafe?.user?.id
      : undefined;
  if (checkOwnerKeyVariants(tgUserId)) {
    return true;
  }
  return false;
}

export function captureReferralCodeFromUrl(
  ownerKey?: string | number | null,
  knownOwnCode?: string | null
): string {
  if (typeof window === 'undefined') return '';
  try {
    const extracted = extractReferralCodeFromCurrentUrl();
    if (extracted) {
      if (isOwnReferralCode(extracted, ownerKey, knownOwnCode)) {
        clearPendingReferralCode();
        return '';
      }
      localStorage.setItem(PENDING_REF_STORAGE_KEY, extracted);
      return extracted;
    }
    const existing = getPendingReferralCode();
    if (existing && isOwnReferralCode(existing, ownerKey, knownOwnCode)) {
      clearPendingReferralCode();
      return '';
    }
    return existing;
  } catch {
    return '';
  }
}

export function getPendingReferralCode(): string {
  if (typeof window === 'undefined') return '';
  try {
    return normalizeReferralCodeValue(localStorage.getItem(PENDING_REF_STORAGE_KEY));
  } catch {
    return '';
  }
}

export function clearPendingReferralCode(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(PENDING_REF_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

const TERMINAL_REFERRAL_REASONS = new Set([
  'already_referred',
  'self_referral',
  'invalid_code',
  'account_not_new',
  'rejected_fraud',
  'fraud_signal_match',
]);

export function shouldClearPendingReferralReason(reason?: string | null): boolean {
  if (!reason) return false;
  return TERMINAL_REFERRAL_REASONS.has(reason.trim().toLowerCase());
}

export function formatReferralBindReasonMessage(
  reason?: string | null,
  isId = true
): string {
  const key = (reason || '').trim().toLowerCase();
  switch (key) {
    case 'invalid_code':
      return isId
        ? 'Kode referral tidak ditemukan atau formatnya salah.'
        : 'Referral code was not found or has an invalid format.';
    case 'self_referral':
      return isId
        ? 'Tidak bisa memakai kode referral milik akun sendiri.'
        : 'You cannot apply your own referral code.';
    case 'already_referred':
      return isId
        ? 'Akun ini sudah terhubung ke kode referral sebelumnya.'
        : 'This account is already linked to an inviter referral code.';
    case 'account_not_new':
      return isId
        ? 'Akun sudah memiliki riwayat tontonan lama, hanya akun baru yang bisa dihubungkan.'
        : 'Only new accounts without prior watch history can bind a referral code.';
    case 'fraud_signal_match':
    case 'rejected_fraud':
      return isId
        ? 'Referral ditolak karena terdeteksi memakai perangkat/browser yang sama dengan pengundang.'
        : 'Referral was rejected because the same device or browser profile was detected.';
    case 'daily_limit':
      return isId
        ? 'Kuota referral harian pengundang sudah penuh. Coba lagi besok.'
        : 'The inviter reached their daily referral quota. Try again tomorrow.';
    case 'weekly_limit':
      return isId
        ? 'Kuota referral mingguan pengundang sudah penuh.'
        : 'The inviter reached their weekly referral quota.';
    case 'db_unavailable':
      return isId
        ? 'Koneksi database sedang sibuk. Sistem akan mencoba menghubungkan ulang otomatis.'
        : 'Database is temporarily busy. We will retry linking your referral automatically.';
    default:
      return isId
        ? 'Kode referral gagal dihubungkan. Silakan coba lagi.'
        : 'Failed to bind referral code. Please try again.';
  }
}

let cachedRuntimeConfig: AuthRuntimeConfig | null = null;
let runtimeConfigPromise: Promise<AuthRuntimeConfig> | null = null;
let gsiLoadPromise: Promise<boolean> | null = null;

function getBuildTimeGoogleClientId(): string {
  return ((import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) || '').trim();
}

export function getCachedGoogleClientId(): string {
  return (cachedRuntimeConfig?.googleClientId || getBuildTimeGoogleClientId()).trim();
}

export async function fetchAuthRuntimeConfig(force = false): Promise<AuthRuntimeConfig> {
  if (!force && cachedRuntimeConfig && cachedRuntimeConfig.googleClientId) {
    return cachedRuntimeConfig;
  }
  if (!force && runtimeConfigPromise) {
    return runtimeConfigPromise;
  }

  runtimeConfigPromise = (async () => {
    const buildClientId = getBuildTimeGoogleClientId();
    try {
      const res = await fetch('/api/auth/config', { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          googleClientId?: string;
          hasOAuthCodeFlow?: boolean;
        };
        const resolved: AuthRuntimeConfig = {
          googleClientId: (data.googleClientId || buildClientId || '').trim(),
          hasOAuthCodeFlow: Boolean(data.hasOAuthCodeFlow),
        };
        cachedRuntimeConfig = resolved;
        return resolved;
      }
    } catch {
      // Fallback to build-time client ID
    }
    const fallback: AuthRuntimeConfig = {
      googleClientId: buildClientId,
      hasOAuthCodeFlow: false,
    };
    cachedRuntimeConfig = fallback;
    return fallback;
  })().finally(() => {
    runtimeConfigPromise = null;
  });

  return runtimeConfigPromise;
}

export async function loadGoogleIdentityScript(timeoutMs = 6000): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }
  if (window.google?.accounts?.oauth2 || window.google?.accounts?.id) {
    return true;
  }
  if (gsiLoadPromise) {
    return gsiLoadPromise;
  }

  gsiLoadPromise = new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };

    const existing = document.querySelector<HTMLScriptElement>(
      `script[src^="${GSI_SCRIPT_SRC}"]`
    );
    const scriptEl = existing || document.createElement('script');

    const checkReady = () =>
      Boolean(window.google?.accounts?.oauth2 || window.google?.accounts?.id);

    const onLoad = () => {
      if (checkReady()) {
        finish(true);
        return;
      }
      window.setTimeout(() => finish(checkReady()), 150);
    };

    scriptEl.addEventListener('load', onLoad, { once: true });
    scriptEl.addEventListener('error', () => finish(false), { once: true });

    if (!existing) {
      scriptEl.src = GSI_SCRIPT_SRC;
      scriptEl.async = true;
      scriptEl.defer = true;
      document.head.appendChild(scriptEl);
    } else if (checkReady()) {
      finish(true);
      return;
    }

    window.setTimeout(() => {
      finish(checkReady());
    }, timeoutMs);
  }).finally(() => {
    if (!window.google?.accounts?.oauth2 && !window.google?.accounts?.id) {
      gsiLoadPromise = null;
    }
  });

  return gsiLoadPromise;
}

export async function preloadGoogleAuth(): Promise<AuthRuntimeConfig> {
  const [cfg] = await Promise.all([
    fetchAuthRuntimeConfig(),
    loadGoogleIdentityScript().catch(() => false),
  ]);
  return cfg;
}

export function isAuthConfigured(): boolean {
  return Boolean(getCachedGoogleClientId());
}

export async function exchangeGoogleCredentialWithBackend(payload: {
  credential?: string;
  accessToken?: string;
}): Promise<GoogleAuthResult> {
  const deviceFingerprint = getClientDeviceFingerprint();
  const referralCode = getPendingReferralCode();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'LayarDrama',
  };
  if (deviceFingerprint) {
    headers['X-Device-Fingerprint'] = deviceFingerprint;
  }

  const res = await fetch('/api/auth/google', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers,
    body: JSON.stringify({
      ...payload,
      ...(deviceFingerprint ? { deviceFingerprint } : {}),
      ...(referralCode ? { referralCode } : {}),
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    sessionToken?: string;
    user?: ServerAuthenticatedUser;
    gmailLoginCount?: number;
    antiCheatBlocked?: boolean;
    antiCheatReason?: string;
    referralBindResult?: ReferralBindOutcome;
  };

  if (!res.ok || !data.ok || !data.user) {
    throw new Error(data.error || 'Google authentication verification failed.');
  }

  return {
    sessionToken: data.sessionToken || null,
    user: data.user,
    gmailLoginCount:
      typeof data.gmailLoginCount === 'number' ? data.gmailLoginCount : 0,
    antiCheatBlocked: Boolean(data.antiCheatBlocked),
    antiCheatReason: data.antiCheatReason,
    referralBindResult: data.referralBindResult,
  };
}

export async function fetchCurrentAuthSession(bearerToken?: string | null): Promise<{
  authenticated: boolean;
  user: ServerAuthenticatedUser | null;
  gmailLoginCount?: number;
}> {
  const headers: Record<string, string> = {};
  if (bearerToken) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }
  const res = await fetch('/api/auth/session', {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
    headers,
  });
  if (!res.ok) {
    return { authenticated: false, user: null };
  }
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    authenticated?: boolean;
    user?: ServerAuthenticatedUser | null;
    gmailLoginCount?: number;
  };
  return {
    authenticated: Boolean(data.authenticated && data.user),
    user: data.user || null,
    gmailLoginCount:
      typeof data.gmailLoginCount === 'number' ? data.gmailLoginCount : undefined,
  };
}

export async function loginWithEmail(payload: {
  email: string;
  password: string;
}): Promise<GoogleAuthResult> {
  const deviceFingerprint = getClientDeviceFingerprint();
  const referralCode = getPendingReferralCode();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'LayarDrama',
  };
  if (deviceFingerprint) {
    headers['X-Device-Fingerprint'] = deviceFingerprint;
  }

  const res = await fetch('/api/auth/email/login', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers,
    body: JSON.stringify({
      email: payload.email.trim().toLowerCase(),
      password: payload.password,
      ...(deviceFingerprint ? { deviceFingerprint } : {}),
      ...(referralCode ? { referralCode } : {}),
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    sessionToken?: string;
    user?: ServerAuthenticatedUser;
    gmailLoginCount?: number;
    antiCheatBlocked?: boolean;
    antiCheatReason?: string;
    referralBindResult?: ReferralBindOutcome;
  };

  if (!res.ok || !data.ok || !data.user) {
    throw new Error(data.error || 'Email sign-in failed.');
  }

  return {
    sessionToken: data.sessionToken || null,
    user: data.user,
    gmailLoginCount:
      typeof data.gmailLoginCount === 'number' ? data.gmailLoginCount : 0,
    antiCheatBlocked: Boolean(data.antiCheatBlocked),
    antiCheatReason: data.antiCheatReason,
    referralBindResult: data.referralBindResult,
  };
}

export async function registerWithEmail(payload: {
  email: string;
  password: string;
  displayName?: string;
}): Promise<GoogleAuthResult> {
  const deviceFingerprint = getClientDeviceFingerprint();
  const referralCode = getPendingReferralCode();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'LayarDrama',
  };
  if (deviceFingerprint) {
    headers['X-Device-Fingerprint'] = deviceFingerprint;
  }

  const res = await fetch('/api/auth/email/register', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers,
    body: JSON.stringify({
      email: payload.email.trim().toLowerCase(),
      password: payload.password,
      ...(payload.displayName?.trim() ? { displayName: payload.displayName.trim() } : {}),
      ...(deviceFingerprint ? { deviceFingerprint } : {}),
      ...(referralCode ? { referralCode } : {}),
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    sessionToken?: string;
    user?: ServerAuthenticatedUser;
    gmailLoginCount?: number;
    antiCheatBlocked?: boolean;
    antiCheatReason?: string;
    referralBindResult?: ReferralBindOutcome;
  };

  if (!res.ok || !data.ok || !data.user) {
    throw new Error(data.error || 'Email registration failed.');
  }

  return {
    sessionToken: data.sessionToken || null,
    user: data.user,
    gmailLoginCount:
      typeof data.gmailLoginCount === 'number' ? data.gmailLoginCount : 0,
    antiCheatBlocked: Boolean(data.antiCheatBlocked),
    antiCheatReason: data.antiCheatReason,
    referralBindResult: data.referralBindResult,
  };
}

export async function signInWithRealGoogle(): Promise<GoogleAuthResult> {
  // Use cached clientId synchronously when already preloaded to preserve click user gesture
  let clientId = getCachedGoogleClientId();
  if (!clientId) {
    const cfg = await fetchAuthRuntimeConfig(true);
    clientId = cfg.googleClientId;
  }

  if (!clientId) {
    throw new Error(
      'Google Sign-In is not configured yet. Please sign in with Email below or set GOOGLE_CLIENT_ID in the server .env.'
    );
  }

  let gsiReady = Boolean(window.google?.accounts?.oauth2);
  if (!gsiReady) {
    gsiReady = await loadGoogleIdentityScript();
  }

  if (!gsiReady || !window.google?.accounts?.oauth2) {
    throw new Error(
      'Google Identity Services could not load. You can use Email Login below or disable strict script blockers.'
    );
  }

  const accessToken = await new Promise<string>((resolve, reject) => {
    let done = false;
    const timeoutId = window.setTimeout(() => {
      if (done) return;
      done = true;
      reject(new Error('Google sign-in timed out. Please try again or use Email Login.'));
    }, 45_000);

    try {
      const client = window.google!.accounts!.oauth2!.initTokenClient({
        client_id: clientId,
        scope: 'openid email profile',
        callback: (resp) => {
          if (done) return;
          done = true;
          window.clearTimeout(timeoutId);
          if (resp.error || !resp.access_token) {
            reject(
              new Error(
                resp.error_description ||
                  resp.error ||
                  'Google sign-in was cancelled or denied.'
              )
            );
            return;
          }
          resolve(resp.access_token);
        },
        error_callback: (err) => {
          if (done) return;
          done = true;
          window.clearTimeout(timeoutId);
          if (err?.type === 'popup_failed_to_open') {
            reject(
              new Error(
                'Sign-in popup was blocked by your browser. Please allow popups or use Email Login.'
              )
            );
            return;
          }
          if (err?.type === 'popup_closed') {
            reject(new Error('Google sign-in popup was closed before completion.'));
            return;
          }
          reject(new Error(err?.message || 'Google sign-in could not be completed.'));
        },
      });

      client.requestAccessToken({ prompt: 'select_account' });
    } catch (err) {
      if (done) return;
      done = true;
      window.clearTimeout(timeoutId);
      reject(
        err instanceof Error
          ? err
          : new Error('Unable to launch Google sign-in prompt.')
      );
    }
  });

  return exchangeGoogleCredentialWithBackend({ accessToken });
}

export async function renderGoogleCredentialButton(
  containerEl: HTMLElement,
  onSuccess: (result: GoogleAuthResult) => void,
  onError: (message: string) => void
): Promise<boolean> {
  const cfg = await fetchAuthRuntimeConfig();
  if (!cfg.googleClientId) return false;
  const loaded = await loadGoogleIdentityScript();
  if (!loaded || !window.google?.accounts?.id) return false;

  containerEl.innerHTML = '';
  window.google.accounts.id.initialize({
    client_id: cfg.googleClientId,
    ux_mode: 'popup',
    auto_select: false,
    cancel_on_tap_outside: true,
    callback: async (resp) => {
      if (!resp.credential) {
        onError('Google sign-in did not return a credential.');
        return;
      }
      try {
        const result = await exchangeGoogleCredentialWithBackend({
          credential: resp.credential,
        });
        onSuccess(result);
      } catch (err) {
        onError(
          err instanceof Error
            ? err.message
            : 'Failed to verify Google credential.'
        );
      }
    },
  });

  window.google.accounts.id.renderButton(containerEl, {
    theme: 'outline',
    size: 'large',
    shape: 'pill',
    text: 'continue_with',
    width: Math.min(360, Math.max(240, containerEl.clientWidth || 320)),
  });
  return true;
}

export async function signOutRealGoogle(bearerToken?: string | null): Promise<void> {
  try {
    window.google?.accounts?.id?.disableAutoSelect?.();
  } catch {
    // Ignore GSI cleanup errors
  }

  const headers: Record<string, string> = {
    'X-Requested-With': 'LayarDrama',
  };
  if (bearerToken) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }

  await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'include',
    headers,
  }).catch(() => {});
}

function buildTgHeaders(bearerToken?: string | null, withJson = false): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'LayarDrama',
  };
  if (withJson) {
    headers['Content-Type'] = 'application/json';
  }
  if (bearerToken) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }
  const fp = getClientDeviceFingerprint();
  if (fp) {
    headers['X-Device-Fingerprint'] = fp;
  }
  try {
    headers['X-Time-Zone'] = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    // Ignore
  }
  return headers;
}

export async function fetchTelegramConfig() {
  const res = await fetch('/api/tg/config', { cache: 'no-store' });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    botUsername?: string;
    telegramChannelUsername?: string;
    telegramChannelUrl?: string;
    webAppUrl?: string;
    minClaimGramMicros?: number;
    minClaimGram?: number;
    minGramWithdraw?: number;
    gramClaimMethods?: string[];
    referralSpinQualifySeconds?: number;
    dailyWatchRequiredSeconds?: number;
    referralMilestoneTarget?: number;
    segments?: import('../types/drama').SpinSegmentItem[];
    botTokenConfigured?: boolean;
    dbConnected?: boolean;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Failed to load Telegram Mini App configuration.');
  }
  return data;
}

export async function authenticateTelegramMiniApp(
  initData: string,
  referralCode?: string,
  bearerToken?: string | null
) {
  const res = await fetch('/api/tg/auth', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: buildTgHeaders(bearerToken, true),
    body: JSON.stringify({
      initData,
      ...(referralCode ? { referralCode } : {}),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    reason?: string;
    sessionToken?: string;
    referralBindResult?: ReferralBindOutcome | null;
    user?: ServerAuthenticatedUser & {
      telegramId?: number | null;
      telegramUsername?: string;
    };
    wallet?: import('../types/drama').TgWalletSummary;
  };
  if (!res.ok || !data.ok || !data.user || !data.wallet) {
    throw new Error(data.error || 'Telegram WebApp authentication failed.');
  }
  return data;
}

export async function fetchTelegramWallet(bearerToken?: string | null) {
  const res = await fetch('/api/tg/wallet', {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
    headers: buildTgHeaders(bearerToken, false),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    wallet?: import('../types/drama').TgWalletSummary;
  };
  if (!res.ok || !data.ok || !data.wallet) {
    throw new Error(data.error || 'Failed to load Mini App wallet.');
  }
  return data.wallet;
}

export interface WebReferralSummaryPayload {
  referralCode: string;
  referralSpinQualifySeconds: number;
  referralSpinRewardTickets: number;
  hasReferrer: boolean;
  referredBy: {
    status: 'pending_watch' | 'qualified' | 'rejected_fraud';
    referralCode: string;
    suspiciousReason?: string;
    createdAt: string;
  } | null;
  verifiedWatchSeconds: number;
  todayWatchSeconds: number;
  stats: {
    totalInvited: number;
    pendingCount: number;
    validSpinCount: number;
    rejectedCount: number;
    totalSpinsEarned: number;
  };
  referrals: import('../types/drama').MiniAppReferralItem[];
}

export async function fetchReferralSummaryApi(
  bearerToken?: string | null
): Promise<WebReferralSummaryPayload> {
  const res = await fetch('/api/referrals/me', {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
    headers: buildTgHeaders(bearerToken, false),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    referralSummary?: WebReferralSummaryPayload;
  };
  if (!res.ok || !data.ok || !data.referralSummary) {
    throw new Error(data.error || 'Failed to load referral summary.');
  }
  return data.referralSummary;
}

export function isTelegramMiniAppContext(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const tg = (window as { Telegram?: { WebApp?: { initData?: string } } }).Telegram?.WebApp;
    return Boolean(typeof tg?.initData === 'string' && tg.initData.trim().length > 0);
  } catch {
    return false;
  }
}

export async function verifyTelegramChannelApi(bearerToken?: string | null) {
  const res = await fetch('/api/tg/verify-channel', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: buildTgHeaders(bearerToken, true),
    body: JSON.stringify({}),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    joined?: boolean;
    status?: string;
    reason?: string;
    channelUsername?: string;
    channelUrl?: string;
    spinAwarded?: number;
    error?: string;
    wallet?: import('../types/drama').TgWalletSummary;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Gagal memverifikasi keanggotaan channel Telegram.');
  }
  return data;
}

export interface FreePassStatusPayload {
  ok: boolean;
  claimed?: boolean;
  active?: boolean;
  freePassUntil?: string | null;
  freePassClaimedAt?: string | null;
  telegramLinked?: boolean;
  telegramChannelJoined?: boolean;
  granted?: boolean;
  reason?: string;
  error?: string;
  channelUsername?: string;
  channelUrl?: string;
  spinAwarded?: number;
  wallet?: import('../types/drama').TgWalletSummary;
}

export async function fetchFreePassStatusApi(
  bearerToken?: string | null
): Promise<FreePassStatusPayload> {
  const res = await fetch('/api/tg/free-pass', {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
    headers: buildTgHeaders(bearerToken, false),
  });
  const data = (await res.json().catch(() => ({}))) as FreePassStatusPayload;
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Failed to load free pass status.');
  }
  return data;
}

export async function claimFreePassApi(
  bearerToken?: string | null
): Promise<FreePassStatusPayload> {
  const res = await fetch('/api/tg/claim-free-pass', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: buildTgHeaders(bearerToken, true),
    body: JSON.stringify({}),
  });
  const data = (await res.json().catch(() => ({}))) as FreePassStatusPayload;
  if (!res.ok && !data.reason) {
    throw new Error(data.error || 'Failed to claim the free pass.');
  }
  return data;
}

export async function claimDailyReferralShareApi(
  bearerToken?: string | null,
  channel = 'telegram'
) {
  const res = await fetch('/api/tg/share-daily', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: buildTgHeaders(bearerToken, true),
    body: JSON.stringify({ channel }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    granted?: boolean;
    alreadyClaimed?: boolean;
    spinsAwarded?: number;
    spinTickets?: number;
    shareDate?: string;
    error?: string;
    wallet?: import('../types/drama').TgWalletSummary;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Gagal mencatat tugas bagikan referral harian.');
  }
  return data;
}

export async function claimDailyWatchSpinApi(bearerToken?: string | null) {
  const res = await fetch('/api/tg/watch-daily', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: buildTgHeaders(bearerToken, true),
    body: JSON.stringify({}),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    granted?: boolean;
    alreadyClaimed?: boolean;
    spinsAwarded?: number;
    spinTickets?: number;
    claimDate?: string;
    watchedSeconds?: number;
    requiredSeconds?: number;
    reason?: string;
    error?: string;
    wallet?: import('../types/drama').TgWalletSummary;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Gagal mengklaim tiket spin nonton 15 menit.');
  }
  return data;
}

export async function claimDailyCheckinSpinApi(bearerToken?: string | null) {
  const res = await fetch('/api/tg/checkin-daily', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: buildTgHeaders(bearerToken, true),
    body: JSON.stringify({}),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    granted?: boolean;
    alreadyClaimed?: boolean;
    spinsAwarded?: number;
    spinTickets?: number;
    checkinDate?: string;
    reason?: string;
    error?: string;
    wallet?: import('../types/drama').TgWalletSummary;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Gagal mengklaim check-in drama harian.');
  }
  return data;
}

export async function claimReferralMilestoneSpinApi(bearerToken?: string | null) {
  const res = await fetch('/api/tg/referral-milestone', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: buildTgHeaders(bearerToken, true),
    body: JSON.stringify({}),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    granted?: boolean;
    spinsAwarded?: number;
    spinTickets?: number;
    validReferralCount?: number;
    claimedMilestones?: number[];
    nextMilestoneTarget?: number;
    reason?: string;
    error?: string;
    wallet?: import('../types/drama').TgWalletSummary;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Gagal mengklaim bonus milestone 3 referral valid.');
  }
  return data;
}

export async function spinLuckyWheelApi(bearerToken?: string | null) {
  const res = await fetch('/api/tg/spin', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: buildTgHeaders(bearerToken, true),
    body: JSON.stringify({}),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    spin?: import('../types/drama').TgSpinHistoryRecord;
    segmentIndex?: number;
    spinTickets?: number;
    gramBalanceMicros?: number;
    gramBalance?: number;
    wallet?: import('../types/drama').TgWalletSummary;
  };
  if (!res.ok || !data.ok || !data.spin || typeof data.segmentIndex !== 'number' || !data.wallet) {
    throw new Error(data.error || 'Lucky spin failed.');
  }
  return data;
}

export async function claimGramBalanceApi(
  payload: {
    gramAmount: number;
    method: string;
    destinationAccount: string;
    accountHolderName: string;
  },
  bearerToken?: string | null
) {
  const res = await fetch('/api/tg/claim', {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: buildTgHeaders(bearerToken, true),
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    reason?: string;
    claim?: import('../types/drama').TgGramClaimRecord;
    gramBalanceMicros?: number;
    gramBalance?: number;
    wallet?: import('../types/drama').TgWalletSummary;
  };
  if (!res.ok || !data.ok || !data.claim || !data.wallet) {
    throw new Error(data.error || 'Failed to submit Gram claim.');
  }
  return data;
}

export async function fetchTelegramLeaderboardApi(
  period: import('../types/drama').TgLeaderboardPeriod = 'all',
  bearerToken?: string | null,
  lang?: string
): Promise<import('../types/drama').TgLeaderboardResponse> {
  const params = new URLSearchParams({ period });
  if (lang) params.set('lang', lang);
  const res = await fetch(`/api/tg/leaderboard?${params.toString()}`, {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
    headers: buildTgHeaders(bearerToken, false),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<
    import('../types/drama').TgLeaderboardResponse
  > & { error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Failed to load leaderboard.');
  }
  return data as import('../types/drama').TgLeaderboardResponse;
}

