import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  CalendarCheck,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  ExternalLink,
  Film,
  Gem,
  History,
  Link2,
  Loader2,
  Medal,
  Play,
  PlayCircle,
  Repeat,
  RotateCw,
  Send,
  Share2,
  ShieldCheck,
  Sparkles,
  Ticket,
  Trophy,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useDramaContext } from '../context/DramaContext';
import {
  authenticateTelegramMiniApp,
  buildTelegramDramaDeepLink,
  captureReferralCodeFromUrl,
  claimDailyCheckinSpinApi,
  claimDailyReferralShareApi,
  claimDailyWatchSpinApi,
  claimGramBalanceApi,
  claimReferralMilestoneSpinApi,
  clearPendingReferralCode,
  fetchFreePassStatusApi,
  fetchReferralSummaryApi,
  fetchTelegramConfig,
  fetchTelegramLeaderboardApi,
  fetchTelegramWallet,
  formatReferralBindReasonMessage,
  getClientDeviceFingerprint,
  getPendingReferralCode,
  getTelegramMiniAppLink,
  isOwnReferralCode,
  normalizeReferralCodeValue,
  parseTelegramStartParam,
  PRODUCTION_SITE_ORIGIN,
  readRawTelegramStartParam,
  readTelegramDramaLaunchTarget,
  rememberOwnReferralCode,
  shouldClearPendingReferralReason,
  spinLuckyWheelApi,
  verifyTelegramChannelApi,
  type WebReferralSummaryPayload,
} from '../config/auth';
import {
  getProviderRouteSlug,
  parseProviderFromRouteSlug,
} from '../constants/providerLogos';
import { formatCanonicalTime } from '../i18n/helpers';
import { TelegramFreePassPopup } from './TelegramFreePassPopup';
import { FreePassBadge } from './FreePassBadge';
import {
  hasActiveFreePassPopupSuppression,
  hasClaimedFreePassLocally,
  markFreePassPopupShownToday,
} from '../utils/tgFreePassPopup';
import { toBrowserPosterUrl } from '../utils/posterUrl';
import { getDramaPath, resolveCanonicalDramaSlug } from '../utils/seo';
import type {
  DramaItem,
  LanguageCode,
  NavTab,
  SpinSegmentItem,
  TgLeaderboardPeriod,
  TgLeaderboardResponse,
  TgRuntimeConfig,
  TgWalletSummary,
} from '../types/drama';

interface TelegramWebAppInstance {
  initData?: string;
  initDataUnsafe?: {
    start_param?: string;
    user?: {
      id?: number;
      username?: string;
      first_name?: string;
      last_name?: string;
    };
  };
  ready?: () => void;
  expand?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  openTelegramLink?: (url: string) => void;
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebAppInstance;
    };
  }
}

interface TelegramMiniAppViewProps {
  onBackToHome: () => void;
  onNavigateTab?: (tab: NavTab) => void;
  onWatchDrama?: (
    drama: DramaItem,
    episode?: number,
    resumeTimeSec?: number
  ) => void;
  onOpenDramaDetail?: (drama: DramaItem) => void;
  catalogItems?: DramaItem[];
}

type MiniAppTabId = 'drama' | 'spin' | 'referral';

const DEFAULT_SEGMENTS: SpinSegmentItem[] = [
  { id: 'gram_001', label: '0.01 GRAM', rewardType: 'gram', gramMicros: 10000, gramAmount: 0.01, spinsAwarded: 0, color: '#1A1033', accentColor: '#F59E0B', isWin: true },
  { id: 'free_spin_1', label: 'Putar +1', rewardType: 'spin', gramMicros: 0, gramAmount: 0, spinsAwarded: 1, color: '#261447', accentColor: '#38BDF8', isWin: true },
  { id: 'gram_002', label: '0.02 GRAM', rewardType: 'gram', gramMicros: 20000, gramAmount: 0.02, spinsAwarded: 0, color: '#1E113A', accentColor: '#EC4899', isWin: true },
  { id: 'gram_003', label: '0.03 GRAM', rewardType: 'gram', gramMicros: 30000, gramAmount: 0.03, spinsAwarded: 0, color: '#2B1450', accentColor: '#A855F7', isWin: true },
  { id: 'gram_005', label: '0.05 GRAM', rewardType: 'gram', gramMicros: 50000, gramAmount: 0.05, spinsAwarded: 0, color: '#1A1033', accentColor: '#10B981', isWin: true },
  { id: 'retry', label: 'Coba Lagi', rewardType: 'retry', gramMicros: 0, gramAmount: 0, spinsAwarded: 0, color: '#150D26', accentColor: '#94A3B8', isWin: false },
  { id: 'gram_05', label: '0.5 GRAM', rewardType: 'gram', gramMicros: 500000, gramAmount: 0.5, spinsAwarded: 0, color: '#3B0764', accentColor: '#FDE047', isWin: true },
  { id: 'gram_1', label: '1 GRAM', rewardType: 'gram', gramMicros: 1000000, gramAmount: 1, spinsAwarded: 0, color: '#4C1D95', accentColor: '#FBBF24', isWin: true },
  { id: 'gram_3', label: '3 GRAM', rewardType: 'gram', gramMicros: 3000000, gramAmount: 3, spinsAwarded: 0, color: '#713F12', accentColor: '#FACC15', isWin: true, jackpotTier: 'jackpot_3', badgeText: 'JACKPOT 3G' },
  { id: 'gram_10', label: '10 GRAM', rewardType: 'gram', gramMicros: 10000000, gramAmount: 10, spinsAwarded: 0, color: '#92400E', accentColor: '#FEF08A', isWin: true, jackpotTier: 'jackpot_10', badgeText: 'JACKPOT' },
  { id: 'gram_100', label: '100 GRAM', rewardType: 'gram', gramMicros: 100000000, gramAmount: 100, spinsAwarded: 0, color: '#991B1B', accentColor: '#FFD700', isWin: true, jackpotTier: 'mega_jackpot_100', badgeText: 'MEGA JACKPOT' },
];

const JACKPOT_LUCK_HINT: Record<LanguageCode, string> = {
  id: 'Hadiah jackpot sangat langka — putar dan semoga beruntung!',
  en: 'Jackpot prizes are ultra-rare — spin and good luck!',
  cn: '头奖奖品极为稀有——转动转盘，祝你好运！',
  vi: 'Giải thưởng jackpot cực kỳ hiếm — hãy quay và chúc bạn may mắn!',
  es: 'Los premios del jackpot son muy raros: ¡gira y buena suerte!',
  pt: 'Os prêmios do jackpot são muito raros — gire e boa sorte!',
  ko: '잭팟 보상은 매우 희귀합니다 — 룰렛을 돌려 행운을 잡으세요!',
  ja: 'ジャックポット賞品は超レアです — 回して幸運をつかみましょう！',
  th: 'รางวัลแจ็กพอตหายากมาก — หมุนวงล้อแล้วขอให้โชคดี!',
  ar: 'جوائز الجاكبوت نادرة جدًا — أدر العجلة وحظًا سعيدًا!',
  ms: 'Hadiah jackpot amat jarang ditemui — putar dan semoga berjaya!',
  tl: 'Napakabihira ng mga jackpot na premyo — paikutin at good luck!',
};

// Clockwise outer perimeter positions for 11 segments around center PUTAR (-1):
// Top row (4): [10, 0, 1, 2], Middle row: [9, -1 (col-span-2), 3], Bottom row (5): [8, 7, 6, 5, 4]
const GRID_RING_POSITIONS = [10, 0, 1, 2, 9, -1, 3, 8, 7, 6, 5, 4] as const;

const JACKPOT_CONFETTI_ITEMS = [
  { left: '8%', x: '-18px', dur: '2.1s', delay: '0s', bg: '#FFD700' },
  { left: '16%', x: '22px', dur: '2.5s', delay: '0.2s', bg: '#FACC15' },
  { left: '24%', x: '-12px', dur: '2.2s', delay: '0.45s', bg: '#EF4444' },
  { left: '34%', x: '16px', dur: '2.6s', delay: '0.1s', bg: '#FDE047' },
  { left: '44%', x: '-20px', dur: '2.0s', delay: '0.35s', bg: '#F59E0B' },
  { left: '54%', x: '24px', dur: '2.4s', delay: '0.15s', bg: '#FFFFFF' },
  { left: '64%', x: '-14px', dur: '2.3s', delay: '0.5s', bg: '#FFD700' },
  { left: '74%', x: '18px', dur: '2.1s', delay: '0.25s', bg: '#F97316' },
  { left: '84%', x: '-22px', dur: '2.7s', delay: '0.05s', bg: '#FEF08A' },
  { left: '92%', x: '14px', dur: '2.2s', delay: '0.4s', bg: '#FACC15' },
] as const;

const CLAIM_METHOD_OPTIONS = [
  { id: 'telegram_wallet', label: 'Telegram Wallet (@wallet / @username)' },
  { id: 'ton_wallet', label: 'TON Wallet (Tonkeeper / MyTonWallet)' },
] as const;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeWheelSlice(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number
) {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? '0' : '1';
  return [
    'M',
    cx,
    cy,
    'L',
    start.x,
    start.y,
    'A',
    r,
    r,
    0,
    largeArc,
    0,
    end.x,
    end.y,
    'Z',
  ].join(' ');
}

function formatGramDisplay(grams: number): string {
  if (!Number.isFinite(grams) || grams <= 0) return '0';
  return grams.toFixed(6).replace(/0+$/, '').replace(/\.$/, '') || '0';
}

function formatMiniAppTimestamp(iso: string, lang: LanguageCode): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const isId = lang === 'id';
  const datePart = new Intl.DateTimeFormat(isId ? 'id-ID' : 'en-US', {
    timeZone: isId ? 'Asia/Jakarta' : 'UTC',
    day: '2-digit',
    month: 'short',
  }).format(date);
  return `${datePart}, ${formatCanonicalTime(date, lang)}`;
}

function readInitialMiniAppTab(): MiniAppTabId {
  if (typeof window === 'undefined') return 'spin';
  const rawStartParam = readRawTelegramStartParam();
  if (rawStartParam && parseTelegramStartParam(rawStartParam).isSpin) {
    return 'spin';
  }
  const target = readTelegramDramaLaunchTarget();
  if (target?.dramaId || (target?.providerSlug && target?.dramaSlug)) return 'drama';
  const tabParam = (new URLSearchParams(window.location.search).get('tab') || '')
    .trim()
    .toLowerCase();
  if (tabParam === 'drama' || tabParam === 'spin' || tabParam === 'referral') {
    return tabParam;
  }
  return 'spin';
}

export const TelegramMiniAppView: React.FC<TelegramMiniAppViewProps> = ({
  onBackToHome,
  onNavigateTab,
  onWatchDrama,
  onOpenDramaDetail,
  catalogItems = [],
}) => {
  const {
    user,
    authToken,
    language: contextLanguage,
    openAuthModal,
    applyTelegramAuthSession,
    pushToast,
    watchHistory,
    todayWatchSeconds,
    getAuthHeaders,
  } = useDramaContext();

  const tgWebApp =
    typeof window !== 'undefined' ? window.Telegram?.WebApp : undefined;
  const tgInitData = (tgWebApp?.initData || '').trim();
  const inTelegramApp = Boolean(tgInitData);

  // Mini App is English-only: force 'en' while inside Telegram, no matter
  // which site language the user picked. The website keeps all 7 languages.
  const language: LanguageCode = inTelegramApp ? 'en' : contextLanguage;

  const isId = language === 'id';

  const [activeMiniTab, setActiveMiniTab] = useState<MiniAppTabId>(readInitialMiniAppTab);
  const [config, setConfig] = useState<TgRuntimeConfig | null>(null);
  const [wallet, setWallet] = useState<TgWalletSummary | null>(null);
  const [webReferralSummary, setWebReferralSummary] = useState<WebReferralSummaryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [authMode, setAuthMode] = useState<'telegram_webapp' | 'web_session' | 'guest'>('guest');
  const [authError, setAuthError] = useState<string | null>(null);

  const [spinning, setSpinning] = useState(false);
  const [spinMode, setSpinMode] = useState<'grid' | 'wheel'>('grid');
  const [highlightedTileIdx, setHighlightedTileIdx] = useState<number | null>(null);
  const [autoSpinActive, setAutoSpinActive] = useState(false);
  const [wheelAngle, setWheelAngle] = useState(0);
  const [lastSpinOutcome, setLastSpinOutcome] = useState<{
    segmentId: string;
    label: string;
    rewardType: string;
    gramAmount: number;
    spinsAwarded: number;
    newBalance: number;
    isWin: boolean;
  } | null>(null);
  const [jackpotCelebration, setJackpotCelebration] = useState<{
    segmentId: string;
    label: string;
    gramAmount: number;
    newBalance: number;
  } | null>(null);

  const [verifyingChannel, setVerifyingChannel] = useState(false);
  const [freePassPopupOpen, setFreePassPopupOpen] = useState(false);
  const [claimingDailyShare, setClaimingDailyShare] = useState(false);
  const [claimingDailyWatch, setClaimingDailyWatch] = useState(false);
  const [claimingDailyCheckin, setClaimingDailyCheckin] = useState(false);
  const [claimingMilestone, setClaimingMilestone] = useState(false);
  const [copiedRef, setCopiedRef] = useState(false);
  const [copiedFilmId, setCopiedFilmId] = useState<string | null>(null);

  const [bindCodeInput, setBindCodeInput] = useState('');
  const [bindingRef, setBindingRef] = useState(false);

  const [claimMethod, setClaimMethod] = useState<string>('telegram_wallet');
  const [claimGramInput, setClaimGramInput] = useState<string>('5');
  const [claimDestination, setClaimDestination] = useState<string>('');
  const [claimHolder, setClaimHolder] = useState<string>('');
  const [submittingClaim, setSubmittingClaim] = useState(false);

  const [historyTab, setHistoryTab] = useState<'spins' | 'claims'>('spins');
  const [leaderboardPeriod, setLeaderboardPeriod] = useState<TgLeaderboardPeriod>('all');
  const [leaderboard, setLeaderboard] = useState<TgLeaderboardResponse | null>(null);
  const [loadingLeaderboard, setLoadingLeaderboard] = useState(false);
  const [leaderboardError, setLeaderboardError] = useState<string | null>(null);

  const [deepLinkSpotlight, setDeepLinkSpotlight] = useState<{
    drama: DramaItem;
    episode: number;
    referralCode?: string;
  } | null>(null);
  const [resolvingDeepLink, setResolvingDeepLink] = useState(false);
  const [deepLinkError, setDeepLinkError] = useState<string | null>(null);

  const spinTimeoutRef = useRef<number | null>(null);
  const gridIntervalRef = useRef<number | null>(null);
  const autoSpinTimerRef = useRef<number | null>(null);
  const autoSpinEnabledRef = useRef(false);
  const spinningRef = useRef(false);
  const telegramAuthAttemptedRef = useRef(false);
  const freePassAutoOpenedRef = useRef(false);
  const telegramAuthInFlightRef = useRef(false);
  const autoLaunchedDeepLinkRef = useRef(false);
  const deepLinkCapturedRef = useRef(false);
  const resolvedDeepLinkKeyRef = useRef<string | null>(null);
  const onNavigateTabRef = useRef(onNavigateTab);
  onNavigateTabRef.current = onNavigateTab;
  const onWatchDramaRef = useRef(onWatchDrama);
  onWatchDramaRef.current = onWatchDrama;
  const catalogItemsRef = useRef(catalogItems);
  catalogItemsRef.current = catalogItems;
  const watchHistoryRef = useRef(watchHistory);
  watchHistoryRef.current = watchHistory;
  const [tgStartParamSyncTick, setTgStartParamSyncTick] = useState(0);
  const referralNoticeHandledRef = useRef<Set<string>>(new Set());
  const walletRef = useRef<TgWalletSummary | null>(null);
  walletRef.current = wallet;
  const authTokenRef = useRef<string | null>(authToken);
  authTokenRef.current = authToken;
  const userRef = useRef(user);
  userRef.current = user;

  const segments = useMemo<SpinSegmentItem[]>(() => {
    const source =
      wallet?.segments && wallet.segments.length > 0
        ? wallet.segments
        : config?.segments && config.segments.length > 0
          ? config.segments
          : DEFAULT_SEGMENTS;
    return source;
  }, [wallet?.segments, config?.segments]);

  const minClaimGram =
    wallet?.minGramWithdraw ||
    wallet?.minClaimGram ||
    config?.minGramWithdraw ||
    config?.minClaimGram ||
    5;
  const referralSpinQualifySeconds = Math.max(
    60,
    wallet?.referralSpinQualifySeconds || config?.referralSpinQualifySeconds || 900
  );
  const referralSpinQualifyMinutes = Math.max(1, Math.round(referralSpinQualifySeconds / 60));
  const botUsername = wallet?.botUsername || config?.botUsername || 'LayarDramaBot';
  const channelUsername = (
    wallet?.telegramChannelUsername ||
    config?.telegramChannelUsername ||
    'LayarDramaChannel'
  ).replace(/^@+/, '');
  const channelUrl =
    wallet?.telegramChannelUrl ||
    config?.telegramChannelUrl ||
    `https://t.me/${channelUsername}`;

  // Active watch progress (used toward referral 60s qualification & daily 15m watch spin)
  const effectiveTodayWatchSeconds = Math.max(
    todayWatchSeconds,
    wallet?.todayWatchSeconds ?? 0
  );
  const dailyWatchRequiredSeconds = Math.max(
    60,
    wallet?.dailyWatchRequiredSeconds || config?.dailyWatchRequiredSeconds || referralSpinQualifySeconds
  );
  const dailyWatchMinutes = Math.floor(effectiveTodayWatchSeconds / 60);
  const dailyWatchRemainderSec = effectiveTodayWatchSeconds % 60;
  const dailyWatchRequiredMinutes = Math.max(1, Math.round(dailyWatchRequiredSeconds / 60));
  const dailyWatchPct = Math.min(
    100,
    Math.round((effectiveTodayWatchSeconds / dailyWatchRequiredSeconds) * 100)
  );
  const referralWatchPct = Math.min(
    100,
    Math.round((effectiveTodayWatchSeconds / referralSpinQualifySeconds) * 100)
  );
  const milestoneTarget = Math.max(
    1,
    wallet?.referralMilestoneTarget || config?.referralMilestoneTarget || 3
  );
  const milestoneProgress =
    wallet?.referralMilestoneProgress ??
    ((wallet?.referralStats?.validSpinCount ?? 0) % milestoneTarget);
  const milestoneAvailableCount = Math.max(0, wallet?.referralMilestoneAvailableCount ?? 0);
  const milestoneClaimedCount = Math.max(0, wallet?.referralMilestoneClaimedCount ?? 0);

  // Ensure delayed Telegram.WebApp script initialization still surfaces start_param
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (readRawTelegramStartParam()) return;

    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      if (readRawTelegramStartParam()) {
        setTgStartParamSyncTick((n) => n + 1);
        window.clearInterval(timer);
        return;
      }
      if (attempts >= 25) {
        window.clearInterval(timer);
      }
    }, 120);

    return () => {
      window.clearInterval(timer);
    };
  }, []);

  // Resolve composite Telegram drama deep link (?startapp=drama_<id>_ep_<ep>, <provider>_<slug>, or spin)
  useEffect(() => {
    if (!deepLinkCapturedRef.current) {
      deepLinkCapturedRef.current = true;
      captureReferralCodeFromUrl(
        tgWebApp?.initDataUnsafe?.user?.id || userRef.current?.uid,
        walletRef.current?.referralCode || userRef.current?.referralCode
      );
    }
    const rawStart = readRawTelegramStartParam();
    if (rawStart) {
      const parsedStart = parseTelegramStartParam(rawStart);
      if (parsedStart.isSpin) {
        setActiveMiniTab('spin');
        return;
      }
      if (
        (parsedStart.targetTab === 'ranking' || parsedStart.targetTab === 'terbaru') &&
        onNavigateTabRef.current
      ) {
        onNavigateTabRef.current(parsedStart.targetTab);
        return;
      }
    }

    const target = readTelegramDramaLaunchTarget();
    const hasIdTarget = Boolean(target?.dramaId);
    const hasSlugTarget = Boolean(target?.providerSlug && target?.dramaSlug);
    if (!hasIdTarget && !hasSlugTarget) return;

    const targetKey = hasIdTarget
      ? `id:${target!.dramaId}:${target!.episodeNumber}`
      : `slug:${target!.providerSlug}:${target!.dramaSlug}:${target!.episodeNumber}`;

    setActiveMiniTab('drama');
    if (resolvedDeepLinkKeyRef.current === targetKey) {
      return;
    }
    setDeepLinkError(null);

    const expectedProvider =
      hasSlugTarget && target?.providerSlug
        ? parseProviderFromRouteSlug(target.providerSlug, target.dramaSlug)
        : undefined;
    const normTargetSlug = (target?.dramaSlug || '').toLowerCase();
    const normTargetProv = (target?.providerSlug || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '');

    const matchesSlugAndProvider = (d: DramaItem): boolean => {
      if (!normTargetSlug) return false;
      const itemCanonicalSlug = resolveCanonicalDramaSlug({
        title: d.title,
        slug: d.slug,
        bookId: d.bookId,
        provider: d.provider,
      }).toLowerCase();
      const rawSlug = (d.slug || '').trim().toLowerCase();
      if (itemCanonicalSlug !== normTargetSlug && rawSlug !== normTargetSlug) {
        return false;
      }
      if (!normTargetProv) return true;
      if (expectedProvider && d.provider === expectedProvider) return true;
      const itemProvRoute = getProviderRouteSlug(d.provider)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '');
      const itemProvClean = (d.provider || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
      return itemProvRoute === normTargetProv || itemProvClean === normTargetProv;
    };

    const currentCatalog = catalogItemsRef.current;
    const currentHistory = watchHistoryRef.current;
    const localMatch = hasIdTarget
      ? currentCatalog.find((d) => d.bookId === target!.dramaId) ||
        currentHistory.find((h) => h.bookId === target!.dramaId)?.drama ||
        null
      : currentCatalog.find(matchesSlugAndProvider) ||
        currentHistory.map((h) => h.drama).find(matchesSlugAndProvider) ||
        null;

    if (localMatch) {
      resolvedDeepLinkKeyRef.current = targetKey;
      setResolvingDeepLink(false);
      setDeepLinkSpotlight({
        drama: localMatch,
        episode: target!.episodeNumber,
        referralCode: target!.referralCode,
      });
      if (!autoLaunchedDeepLinkRef.current && onWatchDramaRef.current) {
        autoLaunchedDeepLinkRef.current = true;
        onWatchDramaRef.current(localMatch, target!.episodeNumber);
      }
      return;
    }

    const resolveUrl = hasIdTarget
      ? `/api/drama/resolve?bookId=${encodeURIComponent(target!.dramaId!)}`
      : `/api/drama/resolve?slug=${encodeURIComponent(target!.dramaSlug!)}&provider=${encodeURIComponent(
          expectedProvider || target!.providerSlug!
        )}`;

    let cancelled = false;
    setResolvingDeepLink(true);
    fetch(resolveUrl)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { ok?: boolean; drama?: DramaItem } | null) => {
        if (cancelled) return;
        if (!data?.ok || !data.drama) {
          setDeepLinkError(
            isId
              ? 'Drama dari tautan tidak ditemukan di katalog.'
              : 'Drama from Telegram link could not be found.'
          );
          return;
        }
        const resolved = data.drama;
        resolvedDeepLinkKeyRef.current = targetKey;
        setDeepLinkSpotlight({
          drama: resolved,
          episode: target!.episodeNumber,
          referralCode: target!.referralCode,
        });
        if (!autoLaunchedDeepLinkRef.current && onWatchDramaRef.current) {
          autoLaunchedDeepLinkRef.current = true;
          onWatchDramaRef.current(resolved, target!.episodeNumber);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDeepLinkError(
            isId
              ? 'Gagal memuat drama dari tautan Telegram.'
              : 'Failed to load drama from Telegram link.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setResolvingDeepLink(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    tgWebApp?.initDataUnsafe?.start_param,
    tgStartParamSyncTick,
    isId,
  ]);

  const loadRuntimeAndWallet = useCallback(async () => {
    setLoading(true);
    setAuthError(null);
    try {
      const runtimeCfg = await fetchTelegramConfig();
      const resolvedMinGram = runtimeCfg.minGramWithdraw || runtimeCfg.minClaimGram || 5;
      setConfig({
        botUsername: runtimeCfg.botUsername || 'LayarDramaBot',
        telegramChannelUsername: runtimeCfg.telegramChannelUsername || 'LayarDramaChannel',
        telegramChannelUrl: runtimeCfg.telegramChannelUrl || 'https://t.me/LayarDramaChannel',
        webAppUrl: runtimeCfg.webAppUrl || `${PRODUCTION_SITE_ORIGIN}/tg`,
        minClaimGramMicros: runtimeCfg.minClaimGramMicros || 5000000,
        minClaimGram: resolvedMinGram,
        minGramWithdraw: resolvedMinGram,
        gramClaimMethods: runtimeCfg.gramClaimMethods || ['telegram_wallet', 'ton_wallet'],
        referralSpinQualifySeconds: runtimeCfg.referralSpinQualifySeconds || 900,
        segments: runtimeCfg.segments || DEFAULT_SEGMENTS,
        botTokenConfigured: Boolean(runtimeCfg.botTokenConfigured),
        dbConnected: Boolean(runtimeCfg.dbConnected),
      });

      const currentToken = authTokenRef.current;
      const currentUser = userRef.current;

      if (!tgInitData) {
        setWallet(null);
        if (currentUser || currentToken) {
          setAuthMode('web_session');
          try {
            const summary = await fetchReferralSummaryApi(currentToken);
            if (summary?.referralCode) {
              rememberOwnReferralCode(summary.referralCode, currentUser?.uid);
            }
            setWebReferralSummary(summary);
          } catch {
            setWebReferralSummary(null);
          }
        } else {
          setAuthMode('guest');
          setWebReferralSummary(null);
        }
        return;
      }

      if (!telegramAuthAttemptedRef.current && !telegramAuthInFlightRef.current) {
        telegramAuthInFlightRef.current = true;
        telegramAuthAttemptedRef.current = true;
        try {
          const tgUserId = tgWebApp?.initDataUnsafe?.user?.id;
          const knownOwnCode =
            walletRef.current?.referralCode || currentUser?.referralCode;
          const startParam = (tgWebApp?.initDataUnsafe?.start_param || '').trim();
          const rawCandidateRefCode =
            parseTelegramStartParam(startParam).referralCode ||
            captureReferralCodeFromUrl(tgUserId || currentUser?.uid, knownOwnCode) ||
            getPendingReferralCode() ||
            '';
          const isSelfCode = Boolean(
            rawCandidateRefCode &&
              isOwnReferralCode(
                rawCandidateRefCode,
                tgUserId || currentUser?.uid,
                knownOwnCode
              )
          );
          if (isSelfCode) {
            clearPendingReferralCode();
          }
          const refCode = isSelfCode || !rawCandidateRefCode ? undefined : rawCandidateRefCode;

          const authRes = await authenticateTelegramMiniApp(
            tgInitData,
            refCode,
            currentToken
          );
          const resolvedOwnCode =
            authRes.wallet?.referralCode || authRes.user?.referralCode;
          if (resolvedOwnCode) {
            rememberOwnReferralCode(
              resolvedOwnCode,
              authRes.user?.telegramId || authRes.user?.uid || tgUserId
            );
          }
          applyTelegramAuthSession({
            user: authRes.user!,
            sessionToken: authRes.sessionToken,
          });
          walletRef.current = authRes.wallet!;
          setWallet(authRes.wallet!);
          setAuthMode('telegram_webapp');

          if (authRes.referralBindResult) {
            const outcomeReason = (authRes.referralBindResult.reason || '').trim().toLowerCase();
            const noticeKey = `${authRes.referralBindResult.bound ? 'bound' : outcomeReason}:${refCode || ''}`;

            if (authRes.referralBindResult.bound) {
              clearPendingReferralCode();
              if (!referralNoticeHandledRef.current.has(noticeKey)) {
                referralNoticeHandledRef.current.add(noticeKey);
                pushToast(
                  isId
                    ? `Kode referral ${refCode || ''} terhubung! Status: Masuk (tonton 60 detik untuk +1 Spin pengundang).`
                    : `Referral ${refCode || ''} linked! Watch 60s to grant inviter +1 Spin.`,
                  'purple'
                );
              }
            } else {
              if (shouldClearPendingReferralReason(outcomeReason)) {
                clearPendingReferralCode();
              }
              if (outcomeReason === 'self_referral') {
                if (refCode) {
                  rememberOwnReferralCode(
                    refCode,
                    authRes.user?.telegramId || authRes.user?.uid || tgUserId
                  );
                }
                // Silent / non-error for opening own referral link
              } else if (
                outcomeReason &&
                outcomeReason !== 'already_referred' &&
                outcomeReason !== 'db_unavailable' &&
                !referralNoticeHandledRef.current.has(noticeKey)
              ) {
                referralNoticeHandledRef.current.add(noticeKey);
                pushToast(
                  formatReferralBindReasonMessage(outcomeReason, isId),
                  'error'
                );
              }
            }
          }
        } finally {
          telegramAuthInFlightRef.current = false;
        }
      }
    } catch (err) {
      telegramAuthAttemptedRef.current = false;
      const msg =
        err instanceof Error
          ? err.message
          : isId
            ? 'Gagal memuat dompet Mini App.'
            : 'Failed to load Mini App wallet.';
      setAuthError(msg);
    } finally {
      setLoading(false);
    }
  }, [
    applyTelegramAuthSession,
    isId,
    pushToast,
    tgInitData,
    tgWebApp?.initDataUnsafe?.start_param,
    tgWebApp?.initDataUnsafe?.user?.id,
  ]);

  // Free Pass promo: auto-open once per Mini App session — always when the
  // user arrived via the web "Claim in Telegram" link (?startapp=freepass),
  // otherwise once when the pass was never claimed and the popup is not
  // suppressed. Users with an active/claimed pass never see it auto-open.
  useEffect(() => {
    if (!inTelegramApp || loading || authMode !== 'telegram_webapp') return;
    if (freePassAutoOpenedRef.current) return;
    freePassAutoOpenedRef.current = true;
    const rawStart = readRawTelegramStartParam();
    if (/^freepass(?:_|$)/i.test(rawStart.trim())) {
      setFreePassPopupOpen(true);
      return;
    }
    if (hasActiveFreePassPopupSuppression() || hasClaimedFreePassLocally()) return;
    void fetchFreePassStatusApi(authTokenRef.current)
      .then((st) => {
        if (st.ok && (st.active || st.claimed)) return;
        markFreePassPopupShownToday();
        setFreePassPopupOpen(true);
      })
      .catch(() => {
        // Status check is best-effort; the banner button still opens the popup.
      });
  }, [authMode, loading, inTelegramApp]);

  useEffect(() => {
    if (tgWebApp) {
      try {
        tgWebApp.ready?.();
        tgWebApp.expand?.();
        tgWebApp.setHeaderColor?.('#080412');
        tgWebApp.setBackgroundColor?.('#080412');
      } catch {
        // Ignore Telegram client theme bridge quirks
      }
    }
  }, [tgWebApp]);

  const stopAllSpinTimers = useCallback(() => {
    if (spinTimeoutRef.current) {
      window.clearTimeout(spinTimeoutRef.current);
      spinTimeoutRef.current = null;
    }
    if (gridIntervalRef.current) {
      window.clearInterval(gridIntervalRef.current);
      gridIntervalRef.current = null;
    }
    if (autoSpinTimerRef.current) {
      window.clearTimeout(autoSpinTimerRef.current);
      autoSpinTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    void loadRuntimeAndWallet();
    return () => {
      autoSpinEnabledRef.current = false;
      stopAllSpinTimers();
    };
  }, [loadRuntimeAndWallet, stopAllSpinTimers]);

  const loadLeaderboard = useCallback(
    async (periodOverride?: TgLeaderboardPeriod) => {
      if (!inTelegramApp || !walletRef.current) return;
      const targetPeriod = periodOverride ?? leaderboardPeriod;
      setLoadingLeaderboard(true);
      setLeaderboardError(null);
      try {
        const res = await fetchTelegramLeaderboardApi(targetPeriod, authToken, language);
        setLeaderboard(res);
      } catch (err) {
        setLeaderboard(null);
        setLeaderboardError(
          err instanceof Error
            ? err.message
            : isId
              ? 'Gagal memuat papan peringkat.'
              : 'Failed to load leaderboard.'
        );
      } finally {
        setLoadingLeaderboard(false);
      }
    },
    [authToken, inTelegramApp, isId, language, leaderboardPeriod]
  );

  useEffect(() => {
    if (activeMiniTab !== 'spin' || !wallet?.userId || !inTelegramApp) return;
    void loadLeaderboard(leaderboardPeriod);
  }, [activeMiniTab, inTelegramApp, leaderboardPeriod, loadLeaderboard, wallet?.userId]);

  useEffect(() => {
    if (wallet?.displayName && !claimHolder) {
      setClaimHolder(wallet.displayName);
    }
  }, [wallet?.displayName, claimHolder]);

  const handleVerifyTelegramChannel = async () => {
    if (!wallet || !inTelegramApp) {
      return;
    }
    setVerifyingChannel(true);
    try {
      const res = await verifyTelegramChannelApi(authToken);
      if (res.wallet) {
        setWallet(res.wallet);
      }
      if (res.joined) {
        const gotSpin = Number(res.spinAwarded || 0) > 0;
        pushToast(
          isId
            ? gotSpin
              ? `Terverifikasi di @${channelUsername}! Kamu mendapat +1 Tiket Spin!`
              : `Terverifikasi! Kamu sudah bergabung di @${channelUsername}.`
            : gotSpin
              ? `Verified in @${channelUsername}! You earned +1 Spin Ticket!`
              : `Verified! You are a member of @${channelUsername}.`,
          'purple'
        );
      } else {
        pushToast(
          isId
            ? `Belum terdeteksi di @${channelUsername}. Buka channel lalu gabung terlebih dahulu.`
            : `Membership in @${channelUsername} not detected yet. Join the channel first.`,
          'error'
        );
      }
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : isId
            ? `Belum terdeteksi di @${channelUsername}. Buka channel lalu gabung terlebih dahulu.`
            : `Membership in @${channelUsername} not detected yet. Join the channel first.`,
        'error'
      );
    } finally {
      setVerifyingChannel(false);
    }
  };

  const handleClaimDailyShare = async () => {
    if (!wallet || !inTelegramApp) return;
    setClaimingDailyShare(true);
    try {
      const referralShareLink = getTelegramMiniAppLink(wallet.referralCode, botUsername);
      const shareText = isId
        ? `Nonton drama pendek sub Indo gratis di LayarDrama Mini App!`
        : `Watch free vertical short dramas on LayarDrama Mini App!`;

      if (tgWebApp?.openTelegramLink) {
        const tgShareUrl = `https://t.me/share/url?url=${encodeURIComponent(
          referralShareLink
        )}&text=${encodeURIComponent(shareText)}`;
        try {
          tgWebApp.openTelegramLink(tgShareUrl);
        } catch {
          // Fallback to clipboard below
        }
      } else if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        try {
          await navigator.share({
            title: 'LayarDrama',
            text: shareText,
            url: referralShareLink,
          });
        } catch {
          // User cancelled or share unsupported, continue to clipboard + backend task
        }
      }

      try {
        await navigator.clipboard.writeText(referralShareLink);
        setCopiedRef(true);
        window.setTimeout(() => setCopiedRef(false), 2000);
      } catch {
        // Ignore clipboard errors in restricted webviews
      }

      const res = await claimDailyReferralShareApi(authToken, 'telegram');
      if (res.wallet) {
        setWallet(res.wallet);
      }
      if (res.granted) {
        pushToast(
          isId
            ? 'Tugas Bagikan Referral Harian selesai! +1 Tiket Spin ditambahkan.'
            : 'Daily Referral Share task completed! +1 Spin Ticket added.',
          'purple'
        );
      } else {
        pushToast(
          isId
            ? 'Link referral dibagikan! Tiket Spin harian sudah diklaim hari ini.'
            : 'Referral link shared! Daily Spin ticket already claimed today.',
          'neutral'
        );
      }
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : isId
            ? 'Gagal mencatat tugas bagikan referral harian.'
            : 'Failed to claim daily referral share task.',
        'error'
      );
    } finally {
      setClaimingDailyShare(false);
    }
  };

  const handleClaimDailyWatch = async () => {
    if (!wallet || !inTelegramApp) return;
    setClaimingDailyWatch(true);
    try {
      const res = await claimDailyWatchSpinApi(authToken);
      if (res.wallet) {
        setWallet(res.wallet);
      }
      if (res.granted) {
        pushToast(
          isId
            ? `Nonton aktif ${dailyWatchRequiredMinutes} menit terverifikasi! +1 Tiket Spin ditambahkan.`
            : `${dailyWatchRequiredMinutes}-minute active watch verified! +1 Spin Ticket added.`,
          'purple'
        );
      } else {
        pushToast(
          isId
            ? 'Tiket Spin nonton 15 menit sudah diklaim hari ini.'
            : '15-minute active watch Spin Ticket already claimed today.',
          'neutral'
        );
      }
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : isId
            ? 'Belum memenuhi target nonton aktif 15 menit hari ini.'
            : '15-minute active watch target not reached yet.',
        'error'
      );
    } finally {
      setClaimingDailyWatch(false);
    }
  };

  const handleClaimDailyCheckin = async () => {
    if (!wallet || !inTelegramApp) return;
    setClaimingDailyCheckin(true);
    try {
      const res = await claimDailyCheckinSpinApi(authToken);
      if (res.wallet) {
        setWallet(res.wallet);
      }
      if (res.granted) {
        pushToast(
          isId
            ? 'Check-in drama harian berhasil! +1 Tiket Spin ditambahkan.'
            : 'Daily drama check-in complete! +1 Spin Ticket added.',
          'purple'
        );
      } else {
        pushToast(
          isId
            ? 'Check-in drama harian sudah diklaim hari ini.'
            : 'Daily drama check-in already claimed today.',
          'neutral'
        );
      }
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : isId
            ? 'Gagal mengklaim check-in drama harian.'
            : 'Failed to claim daily drama check-in.',
        'error'
      );
    } finally {
      setClaimingDailyCheckin(false);
    }
  };

  const handleClaimReferralMilestone = async () => {
    if (!wallet || !inTelegramApp) return;
    setClaimingMilestone(true);
    try {
      const res = await claimReferralMilestoneSpinApi(authToken);
      if (res.wallet) {
        setWallet(res.wallet);
      }
      if (res.granted && (res.spinsAwarded || 0) > 0) {
        pushToast(
          isId
            ? `Bonus Milestone ${milestoneTarget} Referral Valid! +${res.spinsAwarded} Tiket Spin ditambahkan.`
            : `${milestoneTarget} Valid Referrals Milestone! +${res.spinsAwarded} Spin Ticket(s) added.`,
          'purple'
        );
      } else {
        pushToast(
          isId
            ? `Belum ada bonus milestone baru. Kumpulkan ${milestoneTarget} teman referral valid.`
            : `No unclaimed milestone bonus yet. Reach ${milestoneTarget} valid referrals.`,
          'neutral'
        );
      }
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : isId
            ? 'Belum mencapai milestone 3 referral valid.'
            : '3 valid referrals milestone not reached yet.',
        'error'
      );
    } finally {
      setClaimingMilestone(false);
    }
  };

  const handleSpinWheel = useCallback(async () => {
    if (!wallet) {
      autoSpinEnabledRef.current = false;
      setAutoSpinActive(false);
      openAuthModal();
      return;
    }
    if (spinningRef.current) return;
    if (wallet.spinTickets <= 0) {
      autoSpinEnabledRef.current = false;
      setAutoSpinActive(false);
      pushToast(
        isId
          ? `Tiket Spin habis. Undang teman nonton ${referralSpinQualifyMinutes} menit untuk +1 Spin!`
          : `No Spin Tickets left. Invite friends to watch ${referralSpinQualifyMinutes} min for +1 Spin!`,
        'error'
      );
      return;
    }

    spinningRef.current = true;
    setSpinning(true);
    setLastSpinOutcome(null);

    if (gridIntervalRef.current) {
      window.clearInterval(gridIntervalRef.current);
      gridIntervalRef.current = null;
    }
    let chaseIdx = highlightedTileIdx ?? 0;
    if (spinMode === 'grid') {
      setHighlightedTileIdx(chaseIdx);
      gridIntervalRef.current = window.setInterval(() => {
        chaseIdx = (chaseIdx + 1) % Math.max(1, segments.length);
        setHighlightedTileIdx(chaseIdx);
      }, 95);
    }

    try {
      const res = await spinLuckyWheelApi(authToken);
      const targetIndex = Math.max(0, Math.min(segments.length - 1, res.segmentIndex!));

      if (spinMode === 'wheel') {
        const sliceDeg = 360 / segments.length;
        const targetSliceCenter = targetIndex * sliceDeg + sliceDeg / 2;
        const desiredMod = (((360 - targetSliceCenter) % 360) + 360) % 360;
        const currentMod = ((wheelAngle % 360) + 360) % 360;
        let delta = desiredMod - currentMod;
        if (delta <= 0) delta += 360;
        const nextAngle = wheelAngle + 360 * 6 + delta;
        setWheelAngle(nextAngle);
      }

      const wonSpin = res.spin!;
      const updatedWallet = res.wallet!;
      const rewardType =
        wonSpin.rewardType === 'spin' || (wonSpin.spinsAwarded && wonSpin.spinsAwarded > 0)
          ? 'spin'
          : wonSpin.gramMicros > 0
            ? 'gram'
            : 'retry';

      const delayMs = spinMode === 'wheel' ? 4300 : 1850;
      spinTimeoutRef.current = window.setTimeout(() => {
        if (gridIntervalRef.current) {
          window.clearInterval(gridIntervalRef.current);
          gridIntervalRef.current = null;
        }
        if (spinMode === 'grid') {
          setHighlightedTileIdx(targetIndex);
        }
        spinningRef.current = false;
        setSpinning(false);
        setWallet(updatedWallet);
        void loadLeaderboard();
        const wonGramAmount = wonSpin.gramAmount || 0;
        const newBal = updatedWallet.gramBalance ?? 0;
        setLastSpinOutcome({
          segmentId: wonSpin.segmentId,
          label: wonSpin.segmentLabel,
          rewardType,
          gramAmount: wonGramAmount,
          spinsAwarded: wonSpin.spinsAwarded || 0,
          newBalance: newBal,
          isWin: Boolean(wonSpin.isWin),
        });

        const isJackpotWin =
          wonSpin.segmentId === 'gram_3' ||
          wonSpin.segmentId === 'gram_10' ||
          wonSpin.segmentId === 'gram_100' ||
          wonSpin.gramMicros >= 3_000_000;

        if (isJackpotWin) {
          setJackpotCelebration({
            segmentId: wonSpin.segmentId,
            label: wonSpin.segmentLabel,
            gramAmount: wonGramAmount,
            newBalance: newBal,
          });
          const jackpotToastText =
            wonSpin.segmentId === 'gram_100'
              ? isId
                ? `MEGA JACKPOT 100 GRAM! Saldo baru: ${formatGramDisplay(newBal)} GRAM`
                : `MEGA JACKPOT 100 GRAM! New balance: ${formatGramDisplay(newBal)} GRAM`
              : wonSpin.segmentId === 'gram_10'
                ? isId
                  ? `JACKPOT 10 GRAM! Saldo baru: ${formatGramDisplay(newBal)} GRAM`
                  : `JACKPOT 10 GRAM! New balance: ${formatGramDisplay(newBal)} GRAM`
                : isId
                  ? `JACKPOT 3 GRAM! Saldo baru: ${formatGramDisplay(newBal)} GRAM`
                  : `JACKPOT 3 GRAM! New balance: ${formatGramDisplay(newBal)} GRAM`;
          pushToast(jackpotToastText, 'purple');
        } else if (wonSpin.isWin) {
          pushToast(
            isId
              ? `Selamat! Kamu mendapatkan ${wonSpin.segmentLabel}!`
              : `Congrats! You won ${wonSpin.segmentLabel}!`,
            'purple'
          );
        } else {
          pushToast(
            isId
              ? 'Belum beruntung kali ini — Coba Lagi!'
              : 'Better luck next spin — Try Again!',
            'neutral'
          );
        }

        if (autoSpinEnabledRef.current) {
          if (updatedWallet.spinTickets > 0) {
            autoSpinTimerRef.current = window.setTimeout(() => {
              if (autoSpinEnabledRef.current) {
                void handleSpinWheel();
              }
            }, 750);
          } else {
            autoSpinEnabledRef.current = false;
            setAutoSpinActive(false);
            pushToast(
              isId
                ? 'Otomatis berhenti: tiket spin habis.'
                : 'Auto spin stopped: out of spin tickets.',
              'neutral'
            );
          }
        }
      }, delayMs);
    } catch (err) {
      if (gridIntervalRef.current) {
        window.clearInterval(gridIntervalRef.current);
        gridIntervalRef.current = null;
      }
      spinningRef.current = false;
      setSpinning(false);
      autoSpinEnabledRef.current = false;
      setAutoSpinActive(false);
      pushToast(
        err instanceof Error
          ? err.message
          : isId
            ? 'Gagal memutar layar spin.'
            : 'Spin failed.',
        'error'
      );
    }
  }, [
    authToken,
    highlightedTileIdx,
    isId,
    openAuthModal,
    pushToast,
    referralSpinQualifyMinutes,
    segments.length,
    spinMode,
    wallet,
    wheelAngle,
  ]);

  const handleToggleAutoSpin = () => {
    if (!wallet) {
      openAuthModal();
      return;
    }
    if (autoSpinActive) {
      autoSpinEnabledRef.current = false;
      setAutoSpinActive(false);
      if (autoSpinTimerRef.current) {
        window.clearTimeout(autoSpinTimerRef.current);
        autoSpinTimerRef.current = null;
      }
      return;
    }
    if (wallet.spinTickets <= 0) {
      pushToast(
        isId
          ? `Tiket Spin habis. Undang teman nonton ${referralSpinQualifyMinutes} menit untuk +1 Spin!`
          : `No Spin Tickets left. Invite friends to watch ${referralSpinQualifyMinutes} min for +1 Spin!`,
        'error'
      );
      return;
    }
    autoSpinEnabledRef.current = true;
    setAutoSpinActive(true);
    if (!spinningRef.current) {
      void handleSpinWheel();
    }
  };

  const handleManualBindReferral = async (e: React.FormEvent) => {
    e.preventDefault();
    if (bindingRef) return;
    if (!wallet && !user && !authToken) {
      openAuthModal();
      return;
    }
    const cleanCode = normalizeReferralCodeValue(
      parseTelegramStartParam(bindCodeInput).referralCode ||
        bindCodeInput.trim().toUpperCase().replace(/^REF_/i, '')
    );
    if (!cleanCode) return;

    const knownOwnCode =
      wallet?.referralCode || webReferralSummary?.referralCode || user?.referralCode;
    const ownerKey = wallet?.telegramId || tgWebApp?.initDataUnsafe?.user?.id || user?.uid;
    if (isOwnReferralCode(cleanCode, ownerKey, knownOwnCode)) {
      clearPendingReferralCode();
      setBindCodeInput('');
      const selfKey = `manual_self:${cleanCode}`;
      if (!referralNoticeHandledRef.current.has(selfKey)) {
        referralNoticeHandledRef.current.add(selfKey);
        pushToast(
          isId
            ? 'Ini adalah kode referral milik akunmu sendiri.'
            : 'This is your own referral code.',
          'neutral'
        );
      }
      return;
    }

    setBindingRef(true);
    try {
      const res = await fetch('/api/referrals/bind', {
        method: 'POST',
        credentials: 'include',
        headers: getAuthHeaders({
          'Content-Type': 'application/json',
          'X-Requested-With': 'LayarDrama',
        }),
        body: JSON.stringify({
          referralCode: cleanCode,
          deviceFingerprint: getClientDeviceFingerprint(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        bound?: boolean;
        status?: string;
        reason?: string;
        error?: string;
      };
      if (!res.ok || !data?.ok || !data?.bound) {
        if (shouldClearPendingReferralReason(data?.reason)) {
          clearPendingReferralCode();
        }
        if (data?.reason === 'self_referral') {
          rememberOwnReferralCode(cleanCode, ownerKey);
          clearPendingReferralCode();
          setBindCodeInput('');
          const selfKey = `manual_self:${cleanCode}`;
          if (!referralNoticeHandledRef.current.has(selfKey)) {
            referralNoticeHandledRef.current.add(selfKey);
            pushToast(
              isId
                ? 'Ini adalah kode referral milik akunmu sendiri.'
                : 'This is your own referral code.',
              'neutral'
            );
          }
          return;
        }
        throw new Error(
          data?.reason
            ? formatReferralBindReasonMessage(data.reason, isId)
            : data?.error ||
                (isId ? 'Kode referral tidak valid atau sudah terikat.' : 'Invalid or already bound code.')
        );
      }
      clearPendingReferralCode();
      setBindCodeInput('');
      if (tgInitData) {
        const refreshedWallet = await fetchTelegramWallet(authToken).catch(async () => {
          const authRes = await authenticateTelegramMiniApp(
            tgInitData,
            undefined,
            authToken
          );
          return authRes.wallet!;
        });
        setWallet(refreshedWallet);
      } else {
        const refreshedSummary = await fetchReferralSummaryApi(authToken).catch(() => null);
        if (refreshedSummary) {
          setWebReferralSummary(refreshedSummary);
        }
      }
      pushToast(
        isId
          ? `Berhasil terhubung ke kode ${cleanCode}! Status: Masuk. Nonton ${referralSpinQualifyMinutes} menit memberi pengundang +1 Spin.`
          : `Bound to referral code ${cleanCode}! Watching ${referralSpinQualifyMinutes} min awards +1 Spin.`,
        'purple'
      );
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : isId
            ? 'Gagal mengikat kode referral.'
            : 'Failed to bind referral code.',
        'error'
      );
    } finally {
      setBindingRef(false);
    }
  };

  const handleCopyReferral = async () => {
    const activeCode = wallet?.referralCode || webReferralSummary?.referralCode;
    if (!activeCode) return;
    const link = getTelegramMiniAppLink(activeCode, botUsername);
    try {
      await navigator.clipboard.writeText(link);
      setCopiedRef(true);
      pushToast(
        isId ? 'Tautan referral Telegram disalin!' : 'Telegram referral link copied!',
        'purple'
      );
      window.setTimeout(() => setCopiedRef(false), 2000);
    } catch {
      pushToast(link, 'neutral');
    }
  };

  const handleShareDramaLink = async (drama: DramaItem, ep = 1) => {
    const path = getDramaPath(drama.bookId, drama.title, drama.provider, drama.slug);
    const params = new URLSearchParams();
    params.set('ep', String(Math.max(1, ep)));
    if (wallet?.referralCode) {
      params.set('ref', wallet.referralCode);
    }
    const filmUrl = `${PRODUCTION_SITE_ORIGIN}${path}?${params.toString()}`;
    try {
      await navigator.clipboard.writeText(filmUrl);
      setCopiedFilmId(drama.bookId);
      pushToast(
        isId ? `Link ${drama.title} Ep ${ep} disalin!` : `Link for ${drama.title} Ep ${ep} copied!`,
        'purple'
      );
      window.setTimeout(() => setCopiedFilmId(null), 2000);
    } catch {
      pushToast(filmUrl, 'neutral');
    }
  };

  const handleSubmitGramClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wallet) {
      openAuthModal();
      return;
    }
    const parsedGram = Number(claimGramInput);
    if (!Number.isFinite(parsedGram) || parsedGram < minClaimGram) {
      pushToast(
        isId
          ? `Minimal penarikan Token GRAM adalah ${minClaimGram} GRAM.`
          : `Minimum GRAM withdrawal is ${minClaimGram} GRAM.`,
        'error'
      );
      return;
    }
    if (parsedGram > wallet.gramBalance + 1e-9) {
      pushToast(
        isId ? 'Saldo Token GRAM Anda tidak mencukupi.' : 'Insufficient GRAM Token balance.',
        'error'
      );
      return;
    }
    if (!claimDestination.trim() || !claimHolder.trim()) {
      pushToast(
        isId
          ? 'Lengkapi alamat wallet tujuan dan nama pemilik wallet.'
          : 'Please complete wallet address/username and owner name.',
        'error'
      );
      return;
    }

    setSubmittingClaim(true);
    try {
      const res = await claimGramBalanceApi(
        {
          gramAmount: parsedGram,
          method: claimMethod,
          destinationAccount: claimDestination.trim(),
          accountHolderName: claimHolder.trim(),
        },
        authToken
      );
      setWallet(res.wallet!);
      setClaimDestination('');
      setHistoryTab('claims');
      pushToast(
        isId
          ? `Pengajuan penarikan ${parsedGram} Token GRAM berhasil dikirim!`
          : `Withdrawal request for ${parsedGram} GRAM Tokens submitted!`,
        'purple'
      );
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : isId
            ? 'Gagal mengajukan penarikan Token GRAM.'
            : 'Failed to submit GRAM withdrawal.',
        'error'
      );
    } finally {
      setSubmittingClaim(false);
    }
  };

  const pendingUrlReferralCode = useMemo(
    () =>
      captureReferralCodeFromUrl(
        tgWebApp?.initDataUnsafe?.user?.id || user?.uid,
        wallet?.referralCode || user?.referralCode
      ) || getPendingReferralCode(),
    [tgWebApp?.initDataUnsafe?.user?.id, user?.uid, user?.referralCode, wallet?.referralCode]
  );
  const telegramBotUrl = getTelegramMiniAppLink(
    wallet?.referralCode || pendingUrlReferralCode,
    botUsername
  );

  const popularMiniDramas = useMemo(() => {
    const seen = new Set<string>();
    const out: DramaItem[] = [];
    for (const item of catalogItems) {
      if (!item?.bookId || seen.has(item.bookId)) continue;
      seen.add(item.bookId);
      out.push(item);
      if (out.length >= 12) break;
    }
    return out;
  }, [catalogItems]);

  const pendingReferralCount = Math.max(
    0,
    wallet?.referralStats?.pendingCount ??
      ((wallet?.referralStats?.totalInvited ?? 0) - (wallet?.referralStats?.validSpinCount ?? 0))
  );
  const rejectedReferralCount = Math.max(
    0,
    wallet?.referralStats?.rejectedCount ?? 0
  );

  const miniTabs: Array<{
    id: MiniAppTabId;
    label: string;
    icon: React.ReactNode;
    badge?: string;
  }> = [
    {
      id: 'drama',
      label: isId ? 'Drama & Nonton' : 'Dramas',
      icon: <PlayCircle className="w-4 h-4" />,
      badge: watchHistory.length > 0 ? String(watchHistory.length) : undefined,
    },
    {
      id: 'spin',
      label: 'Putar GRAM',
      icon: <Gem className="w-4 h-4" />,
      badge: (wallet?.spinTickets ?? 0) > 0 ? `${wallet!.spinTickets}x` : undefined,
    },
    {
      id: 'referral',
      label: isId ? 'Undang & Profil' : 'Invite & Profile',
      icon: <Users className="w-4 h-4" />,
      badge:
        (wallet?.referralStats?.totalInvited ?? 0) > 0
          ? String(wallet!.referralStats.totalInvited)
          : undefined,
    },
  ];

  if (!inTelegramApp) {
    return (
      <div className="max-w-[760px] mx-auto px-4 md:px-6 py-8 md:py-14 space-y-5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onBackToHome}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl bg-[#120B24] border border-violet-500/25 text-xs font-semibold text-violet-100 hover:border-violet-400/60 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{isId ? 'Kembali ke Beranda' : 'Back to Home'}</span>
          </button>
        </div>

        {deepLinkSpotlight && (
          <section className="rounded-2xl border border-violet-400/35 bg-gradient-to-r from-[#1A1033] via-[#130B24] to-[#1E103B] p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-16 h-24 rounded-xl overflow-hidden bg-[#120B24] border border-violet-500/25 shrink-0">
                {deepLinkSpotlight.drama.cover ? (
                  <img
                    src={toBrowserPosterUrl(
                      deepLinkSpotlight.drama.cover,
                      deepLinkSpotlight.drama.provider,
                      { bookId: deepLinkSpotlight.drama.bookId }
                    )}
                    alt={deepLinkSpotlight.drama.title}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center">
                    <Film className="w-6 h-6 text-violet-300" />
                  </div>
                )}
              </div>
              <div className="min-w-0 space-y-1">
                <h2 className="text-base sm:text-lg font-extrabold text-white truncate">
                  {deepLinkSpotlight.drama.title}
                </h2>
                <p className="text-xs text-violet-200/75 line-clamp-2">
                  {deepLinkSpotlight.drama.description || deepLinkSpotlight.drama.provider}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() =>
                onWatchDrama?.(
                  deepLinkSpotlight.drama,
                  deepLinkSpotlight.episode
                )
              }
              className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white text-xs font-extrabold shadow-lg hover:brightness-110 transition-all"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>
                {isId
                  ? `Tonton Ep ${deepLinkSpotlight.episode}`
                  : `Watch Ep ${deepLinkSpotlight.episode}`}
              </span>
            </button>
          </section>
        )}

        <section className="rounded-2xl border border-violet-500/35 bg-gradient-to-b from-[#170A2E] via-[#100622] to-[#0A0415] p-6 sm:p-8 text-center space-y-4 shadow-[0_0_50px_rgba(139,92,246,0.18)]">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-violet-500/15 border border-violet-400/40 flex items-center justify-center text-fuchsia-300">
            <Send className="w-6 h-6" />
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-white">
            {isId
              ? 'Eksklusif di Telegram Mini App'
              : 'Telegram Mini App Exclusive'}
          </h1>
          <p className="text-xs sm:text-sm text-violet-200/80 max-w-md mx-auto leading-relaxed">
            {isId
              ? `Fitur Putar & Roda Token GRAM hanya tersedia dan terverifikasi ketika dibuka langsung di dalam Telegram Mini App (@${botUsername}).`
              : `The Spin & GRAM Token feature is exclusively available and verified when opened inside the Telegram Mini App (@${botUsername}).`}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <a
              href={telegramBotUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white text-xs sm:text-sm font-extrabold shadow-lg hover:brightness-110 transition-all"
            >
              <Send className="w-4 h-4" />
              <span>
                {isId ? 'Buka Telegram Mini App' : 'Open Telegram Mini App'}
              </span>
              <ExternalLink className="w-3.5 h-3.5 opacity-85" />
            </a>
            <button
              type="button"
              onClick={onBackToHome}
              className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#1A1033] border border-violet-500/30 text-xs font-bold text-violet-100 hover:border-violet-400/60"
            >
              <span>{isId ? 'Tonton Drama di Beranda' : 'Watch Dramas on Home'}</span>
            </button>
          </div>
        </section>

        {webReferralSummary && (
          <section className="rounded-2xl border border-violet-500/25 bg-[#120B24] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                  <Users className="w-4 h-4 text-fuchsia-400" />
                  <span>
                    {isId ? 'Status Referral Akun Web' : 'Web Account Referral Status'}
                  </span>
                </h2>
                <p className="text-xs text-violet-200/75 mt-0.5">
                  {isId
                    ? `Kode Anda: ${webReferralSummary.referralCode} · Teman masuk otomatis tercatat dan jadi Valid (+1 Spin) setelah nonton ${referralSpinQualifyMinutes} menit.`
                    : `Your code: ${webReferralSummary.referralCode} · Invited friends appear immediately and become Valid (+1 Spin) after ${referralSpinQualifyMinutes} min watch.`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyReferral()}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white text-xs font-extrabold"
              >
                {copiedRef ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedRef ? (isId ? 'Disalin' : 'Copied') : (isId ? 'Salin Link Undang' : 'Copy Invite Link')}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-xl bg-[#1A1033] border border-violet-500/20 p-3">
                <p className="text-[11px] text-violet-200/70">{isId ? 'Total Masuk' : 'Total Joined'}</p>
                <p className="text-lg font-extrabold text-white tabular-nums mt-0.5">
                  {webReferralSummary.stats.totalInvited}
                </p>
              </div>
              <div className="rounded-xl bg-[#1A1033] border border-violet-400/25 p-3">
                <p className="text-[11px] text-violet-200">{isId ? 'Masuk (<15m)' : 'Pending (<15m)'}</p>
                <p className="text-lg font-extrabold text-violet-300 tabular-nums mt-0.5">
                  {webReferralSummary.stats.pendingCount}
                </p>
              </div>
              <div className="rounded-xl bg-[#1A1033] border border-fuchsia-500/30 p-3">
                <p className="text-[11px] text-fuchsia-300">{`Valid (≥${referralSpinQualifyMinutes}m)`}</p>
                <p className="text-lg font-extrabold text-fuchsia-300 tabular-nums mt-0.5">
                  {webReferralSummary.stats.validSpinCount}
                </p>
              </div>
              <div className="rounded-xl bg-[#1A1033] border border-emerald-500/30 p-3">
                <p className="text-[11px] text-emerald-300">{isId ? 'Spin Referral' : 'Referral Spins'}</p>
                <p className="text-lg font-extrabold text-emerald-400 tabular-nums mt-0.5">
                  +{webReferralSummary.stats.totalSpinsEarned}
                </p>
              </div>
            </div>

            {webReferralSummary.referrals.length > 0 && (
              <div className="space-y-2 max-h-[240px] overflow-y-auto pr-1">
                {webReferralSummary.referrals.map((ref) => {
                  const watchedSec = Math.max(0, ref.watchSeconds || 0);
                  const mins = Math.floor(watchedSec / 60);
                  const secs = watchedSec % 60;
                  const targetSec = Math.max(60, ref.spinQualifySeconds || referralSpinQualifySeconds);
                  const targetMin = Math.max(1, Math.round(targetSec / 60));
                  const isRejected = ref.status === 'rejected_fraud';
                  const isValidSpin = !isRejected && Boolean(ref.spinRewardGranted || watchedSec >= targetSec);
                  return (
                    <div
                      key={ref.id}
                      className="rounded-xl bg-[#1A1033] border border-violet-500/20 p-3 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-bold text-white truncate">{ref.maskedReferee}</span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold tabular-nums ${
                          isRejected
                            ? 'bg-rose-500/15 border border-rose-400/35 text-rose-300'
                            : isValidSpin
                            ? 'bg-emerald-500/15 border border-emerald-400/35 text-emerald-300'
                            : 'bg-violet-500/15 border border-violet-400/35 text-violet-200'
                        }`}
                      >
                        {isRejected
                          ? isId
                            ? 'Ditolak · Anti-Cheat'
                            : 'Rejected · Anti-Cheat'
                          : isValidSpin
                          ? 'Valid Referral · +1 Spin'
                          : isId
                          ? `Masuk · ${mins}m ${secs}d / ${targetMin}m`
                          : `Joined · ${mins}m ${secs}s / ${targetMin}m`}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {webReferralSummary.hasReferrer && webReferralSummary.referredBy ? (
              <div
                className={`rounded-xl p-3.5 text-xs flex items-start gap-2.5 border ${
                  webReferralSummary.referredBy.status === 'rejected_fraud'
                    ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                }`}
              >
                {webReferralSummary.referredBy.status === 'rejected_fraud' ? (
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                )}
                <span>
                  {webReferralSummary.referredBy.status === 'rejected_fraud'
                    ? isId
                      ? `Kode ${webReferralSummary.referredBy.referralCode} ditolak anti-cheat${webReferralSummary.referredBy.suspiciousReason ? ` (${webReferralSummary.referredBy.suspiciousReason})` : ''}.`
                      : `Code ${webReferralSummary.referredBy.referralCode} rejected by anti-cheat.`
                    : isId
                    ? `Terhubung ke kode ${webReferralSummary.referredBy.referralCode} (${webReferralSummary.referredBy.status === 'qualified' ? 'Valid · +1 Spin terkirim' : 'Masuk · menonton menuju 60 detik'}).`
                    : `Connected to ${webReferralSummary.referredBy.referralCode}.`}
                </span>
              </div>
            ) : (
              <form onSubmit={(e) => void handleManualBindReferral(e)} className="flex items-center gap-2">
                <input
                  type="text"
                  value={bindCodeInput}
                  onChange={(e) => setBindCodeInput(e.target.value.toUpperCase())}
                  placeholder="LDXXXXXXXX"
                  maxLength={20}
                  className="flex-1 min-w-0 min-h-[42px] px-3 py-2 rounded-lg bg-[#0B0618] border border-violet-500/30 text-xs font-mono text-white uppercase focus:outline-none focus:border-fuchsia-400"
                />
                <button
                  type="submit"
                  disabled={bindingRef || !bindCodeInput.trim()}
                  className="min-h-[42px] px-4 py-2 rounded-lg bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white text-xs font-extrabold disabled:opacity-50 shrink-0"
                >
                  {bindingRef ? '...' : isId ? 'Hubungkan' : 'Connect'}
                </button>
              </form>
            )}
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="max-w-[1160px] mx-auto px-4 md:px-6 py-4 md:py-7 space-y-5">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBackToHome}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-xl bg-[#120B24] border border-violet-500/25 text-xs font-semibold text-violet-100 hover:border-violet-400/60 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{isId ? 'Beranda' : 'Home'}</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveMiniTab('referral')}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-xl bg-[#120B24] border border-violet-500/25 text-xs font-semibold text-fuchsia-300 hover:border-fuchsia-400/50 transition-colors"
          >
            <Users className="w-3.5 h-3.5" />
            <span>{isId ? 'Referral 60 Detik (+1 Spin)' : '60s Referral (+1 Spin)'}</span>
          </button>
        </div>

        <a
          href={telegramBotUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-xl bg-violet-500/15 border border-violet-400/35 text-xs font-semibold text-violet-200 hover:bg-violet-500/25 transition-colors"
        >
          <Send className="w-3.5 h-3.5" />
          <span>@{botUsername}</span>
          <ExternalLink className="w-3 h-3 opacity-80" />
        </a>
      </div>

      {/* LayarDrama Dark Purple Hero & Account Sync Header (Single H1) */}
      <section className="relative overflow-hidden rounded-2xl border border-violet-500/30 bg-[#120B24]">
        <div className="absolute inset-0">
          <img
            src="/layardrama-spin-hero.jpg"
            alt="LayarDrama Spin Gram Mini App"
            className="w-full h-full object-cover opacity-25"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#080412] via-[#0E0720]/90 to-[#160A2E]/70" />
        </div>

        <div className="relative p-4 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-2 max-w-xl">
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-violet-500/15 border border-violet-400/30 text-[11px] font-semibold uppercase tracking-wider text-violet-200">
              <Sparkles className="w-3.5 h-3.5 text-fuchsia-400" />
              <span>
                {inTelegramApp
                  ? isId
                    ? 'Terhubung via Telegram WebApp'
                    : 'Connected via Telegram WebApp'
                  : isId
                    ? 'LayarDrama Spin · Sinkron Web & Mini App'
                    : 'LayarDrama Spin · Web & Mini App Synced'}
              </span>
            </div>

            <h1 className="text-xl sm:text-2xl md:text-3xl font-extrabold tracking-tight text-white">
              LayarDrama Token GRAM Spin
            </h1>

            <p className="text-xs md:text-sm text-violet-100/80 leading-relaxed">
              {isId
                ? `Bagikan link drama & undang teman menonton minimal ${referralSpinQualifyMinutes} menit untuk +1 Tiket Spin otomatis, lalu putar hadiah hingga 100 GRAM Telegram (min. tarik ${minClaimGram} GRAM).`
                : `Share drama links & invite friends to watch at least ${referralSpinQualifyMinutes} minutes for +1 automatic Spin Ticket, then spin to win up to 100 GRAM (min. withdraw ${minClaimGram} GRAM).`}
            </p>
            <FreePassBadge />
          </div>

          <div className="shrink-0 rounded-xl bg-[#160C2E]/92 border border-violet-500/30 p-3.5 min-w-[235px]">
            {loading ? (
              <div className="flex items-center gap-2 text-xs text-violet-200">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{isId ? 'Menyinkronkan akun...' : 'Syncing account...'}</span>
              </div>
            ) : wallet ? (
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="text-sm font-bold text-white truncate">
                    {wallet.displayName}
                  </span>
                </div>
                <p className="text-[11px] text-violet-200/70">
                  {wallet.telegramLinked && wallet.telegramUsername
                    ? `Telegram @${wallet.telegramUsername}`
                    : wallet.telegramLinked
                      ? `Telegram ID ${wallet.telegramId}`
                      : authMode === 'web_session'
                        ? isId
                          ? 'Akun Web Terhubung · Saldo GRAM Sinkron'
                          : 'Web Account Connected · GRAM Synced'
                        : 'Synced'}
                </p>
                <div className="pt-1 flex items-center gap-2">
                  <span className="text-[11px] font-mono text-violet-200 bg-violet-500/15 border border-violet-400/30 px-2 py-0.5 rounded">
                    REF: {wallet.referralCode}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyReferral()}
                    className="inline-flex items-center gap-1 text-[11px] text-violet-100 hover:text-fuchsia-300"
                  >
                    {copiedRef ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedRef ? (isId ? 'Disalin' : 'Copied') : (isId ? 'Salin' : 'Copy')}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-xs text-violet-100/80">
                  {isId
                    ? 'Masuk untuk melacak referral 60 detik & klaim token GRAM.'
                    : 'Sign in to track 60-sec referrals & claim GRAM tokens.'}
                </p>
                <button
                  type="button"
                  onClick={() => openAuthModal()}
                  className="w-full min-h-[40px] py-2 px-3 rounded-lg bg-gradient-to-r from-violet-600 to-fuchsia-600 text-xs font-bold text-white hover:brightness-110 transition-all"
                >
                  {isId ? 'Masuk / Daftar Akun' : 'Sign In / Register'}
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {authError && (
        <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200 flex items-center justify-between gap-3">
          <span>{authError}</span>
          <button
            type="button"
            onClick={() => void loadRuntimeAndWallet()}
            className="px-2.5 py-1 rounded bg-red-500/20 border border-red-400/30 font-semibold hover:bg-red-500/30"
          >
            {isId ? 'Coba Lagi' : 'Retry'}
          </button>
        </div>
      )}

      {/* 3 Live Balance & Referral Cards (Zero Points) */}
      <section className="grid grid-cols-3 gap-2.5 sm:gap-3.5">
        <div className="rounded-xl border border-violet-500/25 bg-[#120B24] p-3 sm:p-4 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] sm:text-[11px] uppercase tracking-wider text-violet-200/75 font-semibold truncate">
              {isId ? 'Tiket Spin' : 'Spin'}
            </p>
            <p className="mt-1 text-base sm:text-2xl font-extrabold text-fuchsia-300 tabular-nums">
              {wallet?.spinTickets ?? 0}x
            </p>
          </div>
          <div className="hidden sm:flex w-9 h-9 rounded-xl bg-fuchsia-500/15 border border-fuchsia-400/30 items-center justify-center text-fuchsia-300 shrink-0">
            <Ticket className="w-4 h-4" />
          </div>
        </div>

        <div className="rounded-xl border border-violet-500/25 bg-[#120B24] p-3 sm:p-4 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] sm:text-[11px] uppercase tracking-wider text-violet-200/75 font-semibold truncate">
              {isId ? 'Referral Valid' : 'Valid Referrals'}
            </p>
            <p className="mt-1 text-base sm:text-2xl font-extrabold text-violet-300 tabular-nums truncate">
              {wallet?.referralStats?.validSpinCount ?? 0}
            </p>
          </div>
          <div className="hidden sm:flex w-9 h-9 rounded-xl bg-violet-500/15 border border-violet-400/30 items-center justify-center text-violet-300 shrink-0">
            <Users className="w-4 h-4" />
          </div>
        </div>

        <div className="rounded-xl border border-violet-500/35 bg-gradient-to-br from-[#1C1036] to-[#120B24] p-3 sm:p-4 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] sm:text-[11px] uppercase tracking-wider text-emerald-200/85 font-semibold truncate">
              Token GRAM
            </p>
            <p className="mt-1 text-base sm:text-2xl font-extrabold text-emerald-400 tabular-nums truncate">
              {formatGramDisplay(wallet?.gramBalance ?? 0)}
            </p>
          </div>
          <div className="hidden sm:flex w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 items-center justify-center text-emerald-400 shrink-0">
            <Gem className="w-4 h-4" />
          </div>
        </div>
      </section>

      {/* LayarDrama Segmented Navigation Tabs (3 Tabs) */}
      <nav
        aria-label={isId ? 'Navigasi Mini App Telegram' : 'Telegram Mini App Navigation'}
        className="grid grid-cols-3 gap-2 p-1.5 rounded-2xl bg-[#100820] border border-violet-500/25"
      >
        {miniTabs.map((tab) => {
          const active = activeMiniTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveMiniTab(tab.id)}
              className={`min-h-[44px] px-3 py-2 rounded-xl flex items-center justify-center gap-2 text-xs font-bold transition-all ${
                active
                  ? 'bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white shadow-[0_0_18px_rgba(168,85,247,0.35)]'
                  : 'text-violet-200/75 hover:bg-[#1A1033] hover:text-white'
              }`}
            >
              {tab.icon}
              <span className="truncate">{tab.label}</span>
              {tab.badge && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-extrabold tabular-nums ${
                    active ? 'bg-black/25 text-white' : 'bg-violet-500/20 text-violet-200'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* TAB 1: DRAMA & LANJUT NONTON */}
      {activeMiniTab === 'drama' && (
        <div className="space-y-5">
          {resolvingDeepLink && (
            <div className="rounded-xl border border-violet-500/30 bg-violet-500/10 p-4 flex items-center gap-2.5 text-xs text-violet-200">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>
                {isId
                  ? 'Membuka drama dari tautan Telegram...'
                  : 'Opening drama from Telegram deep link...'}
              </span>
            </div>
          )}

          {!resolvingDeepLink && !deepLinkSpotlight && deepLinkError && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 flex items-center justify-between gap-3 text-xs text-amber-200">
              <span>{deepLinkError}</span>
              <button
                type="button"
                onClick={onBackToHome}
                className="shrink-0 px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 font-bold text-white transition-colors"
              >
                {isId ? 'Lihat Semua Drama' : 'Browse All Dramas'}
              </button>
            </div>
          )}

          {deepLinkSpotlight && (
            <section className="rounded-2xl border border-violet-400/35 bg-gradient-to-r from-[#1A1033] via-[#130B24] to-[#1E103B] p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-16 h-24 rounded-xl overflow-hidden bg-[#120B24] border border-violet-500/25 shrink-0">
                  {deepLinkSpotlight.drama.cover ? (
                    <img
                      src={toBrowserPosterUrl(
                        deepLinkSpotlight.drama.cover,
                        deepLinkSpotlight.drama.provider,
                        { bookId: deepLinkSpotlight.drama.bookId }
                      )}
                      alt={deepLinkSpotlight.drama.title}
                      draggable={false}
                      className="w-full h-full object-cover select-none"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Film className="w-6 h-6 text-violet-300" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 space-y-1 select-none">
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-fuchsia-300">
                    <Send className="w-3 h-3" />
                    <span>
                      {isId
                        ? `Dari Link Film · Episode ${deepLinkSpotlight.episode}`
                        : `From Film Link · Episode ${deepLinkSpotlight.episode}`}
                    </span>
                  </span>
                  <h2 className="text-base sm:text-lg font-extrabold text-white truncate">
                    {deepLinkSpotlight.drama.title}
                  </h2>
                  <p className="text-xs text-violet-200/75 line-clamp-2">
                    {deepLinkSpotlight.drama.description || deepLinkSpotlight.drama.provider}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">
                {onOpenDramaDetail && (
                  <button
                    type="button"
                    onClick={() => onOpenDramaDetail(deepLinkSpotlight.drama)}
                    className="flex-1 sm:flex-initial min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-violet-400/30 text-white text-xs font-bold transition-all"
                  >
                    <Film className="w-4 h-4" />
                    <span>{isId ? 'Detail Drama' : 'Drama Detail'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    onWatchDrama?.(
                      deepLinkSpotlight.drama,
                      deepLinkSpotlight.episode
                    )
                  }
                  className="flex-1 sm:flex-initial min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white text-xs font-extrabold shadow-lg hover:brightness-110 transition-all"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>
                    {isId
                      ? `Tonton Ep ${deepLinkSpotlight.episode}`
                      : `Watch Ep ${deepLinkSpotlight.episode}`}
                  </span>
                </button>
              </div>
            </section>
          )}

          {/* Active Referral Watch Status Banner */}
          <section className="rounded-2xl border border-violet-500/25 bg-[#120B24] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5 flex-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-white flex items-center gap-1.5">
                  <PlayCircle className="w-4 h-4 text-fuchsia-400" />
                  <span>
                    {isId
                      ? `Durasi Nonton Hari Ini (Syarat Referral ${referralSpinQualifyMinutes} Menit)`
                      : `Today's Watch Time (${referralSpinQualifyMinutes}-Min Referral Check)`}
                  </span>
                </span>
                <span className="font-bold text-violet-300 tabular-nums">
                  {dailyWatchMinutes} / {referralSpinQualifyMinutes} {isId ? 'mnt' : 'min'}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-violet-950/90 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-violet-500 to-fuchsia-500 transition-all"
                  style={{ width: `${Math.max(4, referralWatchPct)}%` }}
                />
              </div>
              <p className="text-[11px] text-violet-200/70">
                {isId
                  ? `Tonton video aktif minimal ${referralSpinQualifyMinutes} menit agar status undangan tervalidasi (+1 Spin untuk pengundang).`
                  : `Watch active video for at least ${referralSpinQualifyMinutes} minutes so invited sessions qualify (+1 Spin for inviter).`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveMiniTab('referral')}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#1A1033] border border-violet-500/30 text-xs font-bold text-violet-200 hover:border-fuchsia-400/50 shrink-0"
            >
              {isId ? 'Lihat Referral 60d' : 'View 60s Referrals'}
            </button>
          </section>

          {/* Lanjut Nonton (Continue Watching) */}
          {watchHistory.length > 0 && (
            <section className="rounded-2xl border border-violet-500/25 bg-[#120B24] p-4 sm:p-5 space-y-3">
              <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                <PlayCircle className="w-4 h-4 text-violet-400" />
                <span>{isId ? 'Lanjut Nonton' : 'Continue Watching'}</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {watchHistory.slice(0, 6).map((entry) => (
                  <div
                    key={`${entry.provider}:${entry.bookId}`}
                    className="rounded-xl bg-[#1A1033] border border-violet-500/20 p-3 flex items-center gap-3"
                  >
                    <div className="w-14 aspect-[2/3] rounded-lg overflow-hidden bg-[#0B0618] shrink-0">
                      {entry.cover ? (
                        <img
                          src={toBrowserPosterUrl(entry.cover, entry.provider, {
                            bookId: entry.bookId,
                          })}
                          alt={entry.title}
                          draggable={false}
                          className="w-full h-full object-cover select-none"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <Film className="w-4 h-4 text-violet-400/60" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <p className="text-xs font-bold text-white truncate select-none">
                        {entry.title}
                      </p>
                      <p className="text-[11px] text-violet-200/70 tabular-nums select-none">
                        Ep {entry.episode} · {Math.round(entry.progress || 0)}%
                      </p>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            onWatchDrama?.(
                              entry.drama,
                              entry.episode || 1,
                              entry.currentTime || 0
                            )
                          }
                          className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:brightness-110 text-white text-[11px] font-bold"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          <span>{isId ? 'Lanjutkan' : 'Resume'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleShareDramaLink(entry.drama, entry.episode || 1)}
                          aria-label={isId ? 'Salin link film' : 'Copy film link'}
                          className="min-h-[34px] px-2 py-1 rounded-lg bg-[#241646] border border-violet-500/30 text-violet-100 hover:text-fuchsia-300"
                        >
                          {copiedFilmId === entry.bookId ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Share2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Drama Populer LayarDrama */}
          <section className="rounded-2xl border border-violet-500/25 bg-[#120B24] p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                <Film className="w-4 h-4 text-fuchsia-400" />
                <span>{isId ? 'Drama Pendek Populer' : 'Popular Short Dramas'}</span>
              </h2>
              <button
                type="button"
                onClick={onBackToHome}
                className="text-xs font-semibold text-violet-300 hover:underline"
              >
                {isId ? 'Jelajahi Katalog Lengkap' : 'Browse Full Catalog'}
              </button>
            </div>

            {popularMiniDramas.length === 0 ? (
              <p className="text-xs text-violet-200/70 py-4">
                {isId
                  ? 'Buka halaman Beranda untuk memuat katalog drama terbaru.'
                  : 'Open Home to load the latest drama catalog.'}
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {popularMiniDramas.map((item) => (
                  <div
                    key={`${item.provider}:${item.bookId}`}
                    className="rounded-xl bg-[#1A1033] border border-violet-500/20 overflow-hidden flex flex-col"
                  >
                    <div className="aspect-[2/3] bg-[#0B0618] relative">
                      {item.cover ? (
                        <img
                          src={toBrowserPosterUrl(item.cover, item.provider, {
                            bookId: item.bookId,
                          })}
                          alt={item.title}
                          loading="lazy"
                          draggable={false}
                          className="w-full h-full object-cover select-none"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <Film className="w-6 h-6 text-violet-400/50" />
                        </div>
                      )}
                      <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-semibold text-violet-200">
                        {item.chapterCount || 1} Ep
                      </span>
                    </div>
                    <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                      <p className="text-xs font-bold text-white line-clamp-2 leading-snug select-none">
                        {item.title}
                      </p>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onWatchDrama?.(item, 1)}
                          className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:brightness-110 text-white text-[11px] font-bold"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          <span>{isId ? 'Tonton' : 'Watch'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleShareDramaLink(item, 1)}
                          title={isId ? 'Salin Link Film + Referral' : 'Copy Film Link + Referral'}
                          className="min-h-[36px] px-2 inline-flex items-center justify-center rounded-lg bg-[#241646] border border-violet-500/30 text-violet-200 hover:text-white"
                        >
                          {copiedFilmId === item.bookId ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Share2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <a
                          href={buildTelegramDramaDeepLink({
                            bookId: item.bookId,
                            episodeNumber: 1,
                            referralCode: wallet?.referralCode,
                          })}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={isId ? 'Buka di Telegram Mini App' : 'Open in Telegram Mini App'}
                          className="min-h-[36px] px-2 inline-flex items-center justify-center rounded-lg bg-violet-500/15 border border-violet-400/35 text-violet-200"
                        >
                          <Send className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: LAYAR PUTAR (DARK PURPLE-NEON PUTAR 3x3 GRID & RODA + CHANNEL + KLAIM GRAM) */}
      {activeMiniTab === 'spin' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left: Dark Purple-Neon Putar & Roda Arena */}
            <section className="lg:col-span-7 rounded-2xl border border-violet-500/35 bg-gradient-to-b from-[#170A2E] via-[#100622] to-[#0A0415] p-5 md:p-6 flex flex-col items-center shadow-[0_0_55px_rgba(139,92,246,0.18)] space-y-4">
              {/* Top Header + Mode Toggle (Putar | Roda) */}
              <div className="w-full flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base md:text-lg font-extrabold text-white flex items-center gap-2">
                    <Trophy className="w-4 h-4 text-fuchsia-400" />
                    <span>{isId ? 'Putar Hadiah Token GRAM' : 'GRAM Neon Spin Arena'}</span>
                  </h2>
                  <p className="text-xs text-violet-200/75">
                    {isId
                      ? 'Menangkan Token GRAM Telegram dan +1 Putaran gratis.'
                      : 'Win Telegram GRAM Tokens and +1 Free Spin.'}
                  </p>
                </div>

                <div
                  role="tablist"
                  aria-label={isId ? 'Mode Layar Putar' : 'Spin Mode'}
                  className="inline-flex p-1 rounded-xl bg-[#090314] border border-violet-500/35"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={spinMode === 'grid'}
                    onClick={() => !spinning && setSpinMode('grid')}
                    className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-all ${
                      spinMode === 'grid'
                        ? 'bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white shadow-[0_0_16px_rgba(217,70,239,0.45)]'
                        : 'text-violet-200/75 hover:text-white'
                    }`}
                  >
                    {isId ? 'Putar' : 'Grid'}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={spinMode === 'wheel'}
                    onClick={() => !spinning && setSpinMode('wheel')}
                    className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-extrabold transition-all ${
                      spinMode === 'wheel'
                        ? 'bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white shadow-[0_0_16px_rgba(217,70,239,0.45)]'
                        : 'text-violet-200/75 hover:text-white'
                    }`}
                  >
                    {isId ? 'Roda' : 'Wheel'}
                  </button>
                </div>
              </div>

              {/* Compact Spin Balance & Referral Progress Bar */}
              <div className="w-full rounded-xl bg-[#0B0517]/90 border border-violet-500/30 p-3 space-y-2.5">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-lg bg-[#160B2B] border border-fuchsia-500/30 px-2 py-1.5">
                    <p className="text-[10px] uppercase tracking-wider text-fuchsia-200/85">
                      {isId ? 'Tiket Spin' : 'Spin'}
                    </p>
                    <p className="text-xs sm:text-sm font-extrabold text-fuchsia-300 tabular-nums">
                      {wallet?.spinTickets ?? 0}x
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#160B2B] border border-violet-500/25 px-2 py-1.5">
                    <p className="text-[10px] uppercase tracking-wider text-violet-300/80">
                      {isId ? 'Referral Valid' : 'Valid Ref'}
                    </p>
                    <p className="text-xs sm:text-sm font-extrabold text-violet-200 tabular-nums">
                      {wallet?.referralStats?.validSpinCount ?? 0}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#160B2B] border border-emerald-500/30 px-2 py-1.5">
                    <p className="text-[10px] uppercase tracking-wider text-emerald-200/85">
                      {isId ? 'Saldo GRAM' : 'GRAM'}
                    </p>
                    <p className="text-xs sm:text-sm font-extrabold text-emerald-300 tabular-nums">
                      {formatGramDisplay(wallet?.gramBalance ?? 0)}
                    </p>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-violet-200/90 font-semibold">
                      {isId
                        ? `Hadiah +1 Spin per teman menonton ${referralSpinQualifyMinutes} menit`
                        : `+1 Spin per friend watching ${referralSpinQualifyMinutes} minutes`}
                    </span>
                    <span className="font-bold text-fuchsia-300 tabular-nums">
                      {pendingReferralCount > 0
                        ? isId
                          ? `${pendingReferralCount} menunggu 60d`
                          : `${pendingReferralCount} pending`
                        : `+${wallet?.referralStats?.totalSpinsEarned ?? 0} Spin`}
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-violet-950/90 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-violet-500 via-fuchsia-500 to-emerald-400 transition-all"
                      style={{
                        width: `${Math.max(
                          6,
                          Math.min(100, (wallet?.spinTickets ?? 0) > 0 ? 100 : referralWatchPct)
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-amber-200/90 text-center">
                {isId
                  ? '🏆 Mingguan: 3 pengundang teratas dapat Free Pass 24 jam · Peringkat 1 juga +3 Spin'
                  : '🏆 Weekly: Top 3 referrers win a 24h Free Pass · Rank 1 also gets +3 spins'}
              </p>

              {/* Mode 1: Putar 11-Segmen Neon Prize Grid (4 + 3 + 5 Ring) */}
              {spinMode === 'grid' ? (
                <div className="w-full max-w-[390px] space-y-2 p-2.5 sm:p-3 rounded-2xl bg-[#0A0416] border border-violet-500/35 shadow-[inset_0_0_30px_rgba(139,92,246,0.2)]">
                  {/* Top Row: 4 Tiles */}
                  <div className="grid grid-cols-4 gap-2">
                    {GRID_RING_POSITIONS.slice(0, 4).map((segIdx, cellIdx) => {
                      const seg = segments[segIdx] || segments[0];
                      const isActive = highlightedTileIdx === segIdx;
                      const isMega = seg?.id === 'gram_100';
                      const isJackpot10 = seg?.id === 'gram_10';
                      const isJackpot3 = seg?.id === 'gram_3';
                      const rType =
                        seg?.rewardType === 'spin' || seg?.spinsAwarded || seg?.spinsReward
                          ? 'spin'
                          : seg?.gramMicros > 0
                            ? 'gram'
                            : 'retry';
                      return (
                        <div
                          key={seg?.id || `top-tile-${cellIdx}`}
                          className={`relative min-h-[76px] rounded-xl p-1.5 border flex flex-col items-center justify-center text-center gap-0.5 transition-all duration-150 ${
                            isActive
                              ? 'bg-gradient-to-br from-amber-500/45 to-fuchsia-700/55 border-amber-300 ring-2 ring-amber-300/85 shadow-[0_0_22px_rgba(250,204,21,0.55)] scale-[1.03]'
                              : isMega
                                ? 'bg-gradient-to-br from-red-700/65 via-amber-500/40 to-yellow-500/35 border-amber-300/85 shadow-[0_0_18px_rgba(251,191,36,0.3)]'
                                : isJackpot10
                                  ? 'bg-gradient-to-br from-amber-700/55 via-yellow-600/35 to-amber-900/75 border-yellow-300/80'
                                  : isJackpot3
                                    ? 'bg-gradient-to-br from-amber-900/55 to-yellow-900/55 border-yellow-400/65'
                                    : 'bg-[#170D2D] border-violet-500/30'
                          }`}
                        >
                          {(isMega || isJackpot10 || isJackpot3) && (
                            <span
                              className={`px-1 py-0.2 rounded text-[7.5px] font-black uppercase tracking-wider leading-tight ${
                                isMega
                                  ? 'bg-gradient-to-r from-amber-300 to-yellow-200 text-red-950'
                                  : 'bg-amber-300/20 text-amber-200 border border-amber-300/40'
                              }`}
                            >
                              {isMega ? 'MEGA JACKPOT' : isJackpot10 ? 'JACKPOT' : 'JACKPOT 3G'}
                            </span>
                          )}
                          <div
                            className={`w-6 h-6 rounded-lg flex items-center justify-center ${
                              isMega
                                ? 'bg-amber-300/25 text-amber-200'
                                : isJackpot10 || isJackpot3
                                  ? 'bg-yellow-400/20 text-yellow-200'
                                  : rType === 'gram'
                                    ? 'bg-emerald-500/20 text-emerald-300'
                                    : rType === 'spin'
                                      ? 'bg-fuchsia-500/20 text-fuchsia-300'
                                      : 'bg-slate-500/20 text-slate-300'
                            }`}
                          >
                            {isMega ? (
                              <Crown className="w-3.5 h-3.5" />
                            ) : isJackpot10 || isJackpot3 ? (
                              <Award className="w-3.5 h-3.5" />
                            ) : rType === 'gram' ? (
                              <Gem className="w-3.5 h-3.5" />
                            ) : rType === 'spin' ? (
                              <Ticket className="w-3.5 h-3.5" />
                            ) : (
                              <RotateCw className="w-3 h-3" />
                            )}
                          </div>
                          <span
                            className={`text-[10px] font-extrabold leading-tight tabular-nums ${
                              isMega || isJackpot10 || isJackpot3 ? 'text-amber-100' : 'text-white'
                            }`}
                          >
                            {seg?.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Middle Row: Left Tile + Center PUTAR (2 cols) + Right Tile */}
                  <div className="grid grid-cols-4 gap-2">
                    {GRID_RING_POSITIONS.slice(4, 7).map((segIdx, cellIdx) => {
                      if (segIdx === -1) {
                        return (
                          <button
                            key={`center-${cellIdx}`}
                            type="button"
                            onClick={() => void handleSpinWheel()}
                            disabled={spinning}
                            className="col-span-2 min-h-[76px] rounded-xl bg-gradient-to-br from-fuchsia-600 via-violet-600 to-indigo-700 border-2 border-fuchsia-300/75 shadow-[0_0_24px_rgba(217,70,239,0.5)] flex flex-col items-center justify-center gap-0.5 p-2 text-center hover:brightness-110 active:scale-95 disabled:opacity-65 transition-all"
                          >
                            {spinning ? (
                              <Loader2 className="w-5 h-5 text-white animate-spin" />
                            ) : (
                              <RotateCw className="w-5 h-5 text-white" />
                            )}
                            <span className="text-xs font-black tracking-wider text-white uppercase">
                              {spinning ? '...' : 'PUTAR'}
                            </span>
                            <span className="text-[10px] font-bold text-fuchsia-200 tabular-nums">
                              {wallet?.spinTickets ?? 0}x
                            </span>
                          </button>
                        );
                      }

                      const seg = segments[segIdx] || segments[0];
                      const isActive = highlightedTileIdx === segIdx;
                      const isMega = seg?.id === 'gram_100';
                      const isJackpot10 = seg?.id === 'gram_10';
                      const isJackpot3 = seg?.id === 'gram_3';
                      const rType =
                        seg?.rewardType === 'spin' || seg?.spinsAwarded || seg?.spinsReward
                          ? 'spin'
                          : seg?.gramMicros > 0
                            ? 'gram'
                            : 'retry';
                      return (
                        <div
                          key={seg?.id || `mid-tile-${cellIdx}`}
                          className={`relative min-h-[76px] rounded-xl p-1.5 border flex flex-col items-center justify-center text-center gap-0.5 transition-all duration-150 ${
                            isActive
                              ? 'bg-gradient-to-br from-amber-500/45 to-fuchsia-700/55 border-amber-300 ring-2 ring-amber-300/85 shadow-[0_0_22px_rgba(250,204,21,0.55)] scale-[1.03]'
                              : isMega
                                ? 'bg-gradient-to-br from-red-700/65 via-amber-500/40 to-yellow-500/35 border-amber-300/85'
                                : isJackpot10
                                  ? 'bg-gradient-to-br from-amber-700/55 via-yellow-600/35 to-amber-900/75 border-yellow-300/85 shadow-[0_0_16px_rgba(253,224,71,0.25)]'
                                  : isJackpot3
                                    ? 'bg-gradient-to-br from-amber-900/55 to-yellow-900/55 border-yellow-400/65'
                                    : 'bg-[#170D2D] border-violet-500/30'
                          }`}
                        >
                          {(isMega || isJackpot10 || isJackpot3) && (
                            <span className="px-1 py-0.2 rounded text-[7.5px] font-black uppercase tracking-wider bg-amber-300/20 text-amber-200 border border-amber-300/40">
                              {isMega ? 'MEGA JACKPOT' : isJackpot10 ? 'JACKPOT' : 'JACKPOT 3G'}
                            </span>
                          )}
                          <div
                            className={`w-6 h-6 rounded-lg flex items-center justify-center ${
                              isJackpot10 || isMega || isJackpot3
                                ? 'bg-yellow-400/20 text-yellow-200'
                                : rType === 'gram'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : rType === 'spin'
                                    ? 'bg-fuchsia-500/20 text-fuchsia-300'
                                    : 'bg-slate-500/20 text-slate-300'
                            }`}
                          >
                            {isMega ? (
                              <Crown className="w-3.5 h-3.5" />
                            ) : isJackpot10 || isJackpot3 ? (
                              <Award className="w-3.5 h-3.5" />
                            ) : rType === 'gram' ? (
                              <Gem className="w-3.5 h-3.5" />
                            ) : rType === 'spin' ? (
                              <Ticket className="w-3.5 h-3.5" />
                            ) : (
                              <RotateCw className="w-3 h-3" />
                            )}
                          </div>
                          <span
                            className={`text-[10px] font-extrabold leading-tight tabular-nums ${
                              isMega || isJackpot10 || isJackpot3 ? 'text-amber-100' : 'text-white'
                            }`}
                          >
                            {seg?.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Bottom Row: 5 Tiles */}
                  <div className="grid grid-cols-5 gap-1.5">
                    {GRID_RING_POSITIONS.slice(7, 12).map((segIdx, cellIdx) => {
                      const seg = segments[segIdx] || segments[0];
                      const isActive = highlightedTileIdx === segIdx;
                      const isJackpot3 = seg?.id === 'gram_3';
                      const rType =
                        seg?.rewardType === 'spin' || seg?.spinsAwarded || seg?.spinsReward
                          ? 'spin'
                          : seg?.gramMicros > 0
                            ? 'gram'
                            : 'retry';
                      return (
                        <div
                          key={seg?.id || `bot-tile-${cellIdx}`}
                          className={`relative min-h-[72px] rounded-xl p-1 border flex flex-col items-center justify-center text-center gap-0.5 transition-all duration-150 ${
                            isActive
                              ? 'bg-gradient-to-br from-amber-500/45 to-fuchsia-700/55 border-amber-300 ring-2 ring-amber-300/85 shadow-[0_0_22px_rgba(250,204,21,0.55)] scale-[1.03]'
                              : isJackpot3
                                ? 'bg-gradient-to-br from-amber-800/60 via-yellow-700/35 to-amber-950/80 border-yellow-400/75 shadow-[0_0_12px_rgba(250,204,21,0.22)]'
                                : 'bg-[#170D2D] border-violet-500/30'
                          }`}
                        >
                          {isJackpot3 && (
                            <span className="px-1 rounded text-[7px] font-black uppercase tracking-wider bg-yellow-400/20 text-yellow-200 border border-yellow-300/40">
                              3G JP
                            </span>
                          )}
                          <div
                            className={`w-5 h-5 rounded-md flex items-center justify-center ${
                              isJackpot3
                                ? 'bg-yellow-400/20 text-yellow-200'
                                : rType === 'gram'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : rType === 'spin'
                                    ? 'bg-fuchsia-500/20 text-fuchsia-300'
                                    : 'bg-slate-500/20 text-slate-300'
                            }`}
                          >
                            {isJackpot3 ? (
                              <Award className="w-3 h-3" />
                            ) : rType === 'gram' ? (
                              <Gem className="w-3 h-3" />
                            ) : rType === 'spin' ? (
                              <Ticket className="w-3 h-3" />
                            ) : (
                              <RotateCw className="w-3 h-3" />
                            )}
                          </div>
                          <span
                            className={`text-[9.5px] font-extrabold leading-tight tabular-nums ${
                              isJackpot3 ? 'text-yellow-100' : 'text-white'
                            }`}
                          >
                            {seg?.label}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                /* Mode 2: Roda Melingkar 11 Segmen */
                <div className="relative w-[300px] h-[300px] sm:w-[350px] sm:h-[350px] my-1 select-none">
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center">
                    <div className="w-0 h-0 border-l-[12px] border-l-transparent border-r-[12px] border-r-transparent border-t-[22px] border-t-amber-300 drop-shadow-[0_2px_8px_rgba(250,204,21,0.9)]" />
                  </div>

                  <div className="w-full h-full rounded-full p-2 bg-gradient-to-b from-amber-300 via-fuchsia-500 to-purple-950 shadow-[0_0_45px_rgba(250,204,21,0.28)]">
                    <div
                      className="w-full h-full rounded-full overflow-hidden bg-[#0D051B]"
                      style={{
                        transform: `rotate(${wheelAngle}deg)`,
                        transition: spinning
                          ? 'transform 4.2s cubic-bezier(0.12, 0.85, 0.22, 1)'
                          : 'transform 0.4s ease-out',
                      }}
                    >
                      <svg viewBox="0 0 320 320" className="w-full h-full">
                        <defs>
                          <linearGradient id="megaJackpotGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                            <stop offset="0%" stopColor="#DC2626" />
                            <stop offset="50%" stopColor="#F59E0B" />
                            <stop offset="100%" stopColor="#FDE047" />
                          </linearGradient>
                          <linearGradient id="jackpot10Grad" x1="0%" y1="0%" x2="100%" y2="100%">
                            <stop offset="0%" stopColor="#92400E" />
                            <stop offset="100%" stopColor="#F59E0B" />
                          </linearGradient>
                          <linearGradient id="jackpot3Grad" x1="0%" y1="0%" x2="100%" y2="100%">
                            <stop offset="0%" stopColor="#713F12" />
                            <stop offset="100%" stopColor="#CA8A04" />
                          </linearGradient>
                        </defs>
                        {segments.map((seg, idx) => {
                          const sliceDeg = 360 / segments.length;
                          const startAngle = idx * sliceDeg;
                          const endAngle = startAngle + sliceDeg;
                          const midAngle = startAngle + sliceDeg / 2;
                          const textPos = polarToCartesian(160, 160, 104, midAngle);
                          const subPos = polarToCartesian(160, 160, 134, midAngle);
                          const isMega = seg.id === 'gram_100';
                          const isJackpot10 = seg.id === 'gram_10';
                          const isJackpot3 = seg.id === 'gram_3';
                          const isHighJackpot = isMega || isJackpot10 || isJackpot3;
                          const sliceFill = isMega
                            ? 'url(#megaJackpotGrad)'
                            : isJackpot10
                              ? 'url(#jackpot10Grad)'
                              : isJackpot3
                                ? 'url(#jackpot3Grad)'
                                : seg.color || (idx % 2 === 0 ? '#1E1B4B' : '#3B0764');
                          return (
                            <g key={seg.id}>
                              <path
                                d={describeWheelSlice(160, 160, 158, startAngle, endAngle)}
                                fill={sliceFill}
                                stroke={isHighJackpot ? '#FEF08A' : '#A855F7'}
                                strokeWidth={isHighJackpot ? '2' : '1.4'}
                              />
                              <text
                                x={textPos.x}
                                y={textPos.y}
                                fill={
                                  seg.rewardType === 'retry'
                                    ? '#CBD5E1'
                                    : isMega
                                      ? '#FFFFFF'
                                      : isHighJackpot || seg.gramMicros >= 500000
                                        ? '#FEF08A'
                                        : '#F5F3FF'
                                }
                                fontSize={isHighJackpot ? '9.2' : '8.5'}
                                fontWeight="800"
                                textAnchor="middle"
                                dominantBaseline="middle"
                                transform={`rotate(${midAngle - 90}, ${textPos.x}, ${textPos.y})`}
                              >
                                {seg.label}
                              </text>
                              {(isMega || isJackpot10) && (
                                <text
                                  x={subPos.x}
                                  y={subPos.y}
                                  fill="#FFFFFF"
                                  fontSize="6.4"
                                  fontWeight="900"
                                  textAnchor="middle"
                                  dominantBaseline="middle"
                                  transform={`rotate(${midAngle - 90}, ${subPos.x}, ${subPos.y})`}
                                >
                                  {isMega ? 'MEGA' : 'JACKPOT'}
                                </text>
                              )}
                            </g>
                          );
                        })}
                        <circle cx="160" cy="160" r="30" fill="#120624" stroke="#FACC15" strokeWidth="3" />
                      </svg>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleSpinWheel()}
                    disabled={spinning}
                    className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-10 w-16 h-16 rounded-full bg-gradient-to-b from-fuchsia-400 via-violet-600 to-purple-900 text-white font-black text-[11px] tracking-wider shadow-lg border-2 border-amber-200 hover:scale-105 active:scale-95 disabled:opacity-60 transition-transform"
                  >
                    {spinning ? '...' : 'PUTAR'}
                  </button>
                </div>
              )}

              {/* Bottom Action Bar: PUTAR + OTOMATIS */}
              <div className="w-full flex flex-wrap sm:flex-nowrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleSpinWheel()}
                  disabled={spinning || (wallet !== null && wallet.spinTickets <= 0)}
                  className="flex-1 min-w-[160px] min-h-[46px] py-2.5 px-5 rounded-xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-purple-600 text-white font-black text-sm tracking-wide shadow-[0_0_25px_rgba(217,70,239,0.45)] hover:brightness-110 disabled:opacity-50 transition-all flex items-center justify-center gap-2"
                >
                  {spinning ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{isId ? 'MEMUTAR...' : 'SPINNING...'}</span>
                    </>
                  ) : !wallet ? (
                    <span>{isId ? 'MASUK & PUTAR' : 'SIGN IN TO SPIN'}</span>
                  ) : (
                    <span>{`PUTAR (${wallet.spinTickets}x)`}</span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleToggleAutoSpin}
                  aria-pressed={autoSpinActive}
                  className={`min-h-[46px] px-4 py-2.5 rounded-xl border text-xs font-extrabold tracking-wide inline-flex items-center justify-center gap-1.5 transition-all ${
                    autoSpinActive
                      ? 'bg-fuchsia-500 text-white border-fuchsia-300 shadow-[0_0_18px_rgba(217,70,239,0.5)]'
                      : 'bg-[#1B0E33] border-violet-500/40 text-violet-100 hover:border-fuchsia-400'
                  }`}
                >
                  <Repeat className={`w-3.5 h-3.5 ${autoSpinActive ? 'animate-spin' : ''}`} />
                  <span>OTOMATIS</span>
                </button>
              </div>

              {lastSpinOutcome && (
                <div
                  className={`w-full rounded-xl border p-3.5 text-center space-y-1 ${
                    lastSpinOutcome.gramAmount >= 3
                      ? 'border-amber-300/75 bg-gradient-to-r from-amber-500/20 via-yellow-500/15 to-red-500/20 text-amber-100'
                      : lastSpinOutcome.isWin
                        ? 'border-emerald-400/45 bg-emerald-500/12 text-emerald-200'
                        : 'border-violet-500/30 bg-[#140A26] text-violet-200'
                  }`}
                >
                  <p className="text-sm font-extrabold">
                    {lastSpinOutcome.segmentId === 'gram_100'
                      ? 'MEGA JACKPOT 100 GRAM!'
                      : lastSpinOutcome.segmentId === 'gram_10'
                        ? 'JACKPOT 10 GRAM!'
                        : lastSpinOutcome.segmentId === 'gram_3'
                          ? 'JACKPOT 3 GRAM!'
                          : lastSpinOutcome.isWin
                            ? isId
                              ? `Hadiah Masuk: ${lastSpinOutcome.label}!`
                              : `Prize Won: ${lastSpinOutcome.label}!`
                            : isId
                              ? 'Hasil Putaran: Coba Lagi'
                              : 'Spin Result: Try Again'}
                  </p>
                  {lastSpinOutcome.gramAmount > 0 && (
                    <p className="text-[11px] opacity-90 tabular-nums">
                      {isId
                        ? `+${formatGramDisplay(lastSpinOutcome.gramAmount)} GRAM · Saldo baru: ${formatGramDisplay(lastSpinOutcome.newBalance)} GRAM`
                        : `+${formatGramDisplay(lastSpinOutcome.gramAmount)} GRAM · New balance: ${formatGramDisplay(lastSpinOutcome.newBalance)} GRAM`}
                    </p>
                  )}
                </div>
              )}

              <p className="text-[11px] text-amber-200/80 text-center leading-relaxed">
                {JACKPOT_LUCK_HINT[language] || JACKPOT_LUCK_HINT.id}
              </p>
            </section>

            {/* Right: 3 Strict Spin Ticket Sources */}
            <div className="lg:col-span-5 space-y-4">
              {/* Task 1: Referral Valid (15m Watch = +1 Spin) */}
              <section className="rounded-2xl border border-violet-500/30 bg-[#120B24] p-5 space-y-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                      <Ticket className="w-4 h-4 text-fuchsia-400 shrink-0" />
                      <span>
                        {isId ? `1. Referral Valid (${referralSpinQualifyMinutes} Menit)` : `1. Valid Referral (${referralSpinQualifyMinutes}m)`}
                      </span>
                    </h2>
                    <p className="text-[11px] text-violet-200/75 mt-1 leading-relaxed">
                      {isId
                        ? `Setiap 1 teman yang menonton aktif minimal ${referralSpinQualifyMinutes} menit (${referralSpinQualifySeconds} detik) langsung memberimu +1 Tiket Spin.`
                        : `Each invited friend reaching ${referralSpinQualifyMinutes} active minutes (${referralSpinQualifySeconds}s) grants +1 Spin Ticket (once per friend).`}
                    </p>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-fuchsia-500/15 border border-fuchsia-400/35 text-[10px] font-bold text-fuchsia-300 shrink-0">
                    +1 Spin / Ref
                  </span>
                </div>

                {wallet && (
                  <div className="rounded-xl bg-[#1A1033] border border-violet-500/25 p-3 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-violet-200/80">{isId ? 'Kode Referralmu' : 'Your Referral Code'}</span>
                      <span className="font-mono font-bold text-fuchsia-300">{wallet.referralCode}</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void handleCopyReferral()}
                        className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white text-xs font-extrabold hover:brightness-110"
                      >
                        {copiedRef ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedRef ? (isId ? 'Disalin' : 'Copied') : (isId ? 'Salin Link Undang' : 'Copy Invite Link')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveMiniTab('referral')}
                        className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#241646] border border-violet-500/35 text-xs font-bold text-violet-100 hover:border-fuchsia-400"
                      >
                        <Users className="w-3.5 h-3.5" />
                        <span>{isId ? 'Progres' : 'Progress'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* Free Pass: Watch Ad-Free for 24 Hours (join channel + claim once) */}
              <section className="rounded-2xl border border-amber-400/40 bg-gradient-to-br from-[#1A0E33] via-[#120B24] to-[#0B0618] p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <span>
                      {isId ? 'Nonton Bebas Iklan 24 Jam!' : 'Watch Ad-Free for 24 Hours!'}
                    </span>
                  </p>
                  <span className="px-2 py-0.5 rounded bg-amber-400/15 border border-amber-300/40 text-[10px] font-bold text-amber-200 shrink-0">
                    {isId ? 'Tanpa Iklan' : 'No Ads'}
                  </span>
                </div>
                <p className="text-[11px] text-violet-200/75 leading-relaxed">
                  {isId
                    ? 'Gabung channel Telegram dan klaim 24 jam nonton tanpa iklan — semua episode terbuka, tanpa ad gate. Hanya bisa diklaim 1x.'
                    : 'Join the Telegram channel and claim 24 hours with zero ads — every episode unlocked, no ad gate. One claim per account, ever.'}
                </p>
                <button
                  type="button"
                  onClick={() => setFreePassPopupOpen(true)}
                  className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-amber-500 text-white text-xs font-extrabold hover:brightness-110"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{isId ? 'Klaim Bebas Iklan 24 Jam' : 'Claim My Ad-Free 24 Hours'}</span>
                </button>
              </section>

              {/* Task 2: Mandatory Join Official Telegram Channel (+1 Spin once) */}
              <section className="rounded-2xl border border-violet-500/30 bg-[#120B24] p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Send className="w-3.5 h-3.5 text-fuchsia-400 shrink-0" />
                    <span>
                      {isId
                        ? `2. Gabung Channel @${channelUsername}`
                        : `2. Join Channel @${channelUsername}`}
                    </span>
                  </p>
                  {wallet?.telegramChannelJoined ? (
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-bold text-emerald-300 shrink-0">
                      {wallet?.telegramChannelSpinGranted
                        ? isId
                          ? 'Selesai · +1 Spin'
                          : 'Done · +1 Spin'
                        : isId
                          ? 'Terverifikasi'
                          : 'Verified'}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded bg-fuchsia-500/15 border border-fuchsia-400/35 text-[10px] font-bold text-fuchsia-300 shrink-0">
                      +1 Spin (1x)
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-violet-200/75 leading-relaxed">
                  {isId
                    ? `Gabung ke channel Telegram resmi (@${channelUsername}) lalu tekan Verifikasi untuk klaim +1 Spin (1x) dan membuka penarikan minimal ${minClaimGram} GRAM.`
                    : `Join our official Telegram channel (@${channelUsername}) and click Verify to claim +1 Spin (once) and unlock ${minClaimGram} GRAM withdrawals.`}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={channelUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-violet-500/15 border border-violet-400/35 text-xs font-bold text-violet-200 hover:bg-violet-500/25"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{isId ? 'Buka Channel' : 'Open Channel'}</span>
                    <ExternalLink className="w-3 h-3 opacity-80" />
                  </a>
                  <button
                    type="button"
                    disabled={verifyingChannel || Boolean(wallet?.telegramChannelJoined)}
                    onClick={() => void handleVerifyTelegramChannel()}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-extrabold disabled:opacity-60"
                  >
                    {verifyingChannel ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {wallet?.telegramChannelJoined
                        ? isId
                          ? 'Terverifikasi'
                          : 'Verified'
                        : isId
                          ? 'Verifikasi & +1 Spin'
                          : 'Verify & +1 Spin'}
                    </span>
                  </button>
                </div>
              </section>

              {/* Task 3: Daily Referral Share (+1 Spin per day) */}
              <section className="rounded-2xl border border-violet-500/30 bg-[#120B24] p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Share2 className="w-3.5 h-3.5 text-fuchsia-400 shrink-0" />
                    <span>
                      {isId
                        ? '3. Bagikan Referral Harian'
                        : '3. Daily Referral Share'}
                    </span>
                  </p>
                  {wallet?.dailyShareClaimedToday ? (
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-bold text-emerald-300 shrink-0">
                      {isId ? 'Selesai Hari Ini' : 'Claimed Today'}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded bg-fuchsia-500/15 border border-fuchsia-400/35 text-[10px] font-bold text-fuchsia-300 shrink-0">
                      +1 Spin / {isId ? 'Hari' : 'Day'}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-violet-200/75 leading-relaxed">
                  {isId
                    ? 'Bagikan tautan referral Mini App kamu setiap hari untuk mendapatkan +1 Tiket Spin harian (maks. 1x per 24 jam).'
                    : 'Share your Mini App referral link once a day to receive +1 daily Spin Ticket (max once every 24h).'}
                </p>
                <button
                  type="button"
                  disabled={claimingDailyShare || !wallet}
                  onClick={() => void handleClaimDailyShare()}
                  className={`w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition-all ${
                    wallet?.dailyShareClaimedToday
                      ? 'bg-[#1A1033] border border-emerald-500/35 text-emerald-300 hover:bg-[#241646]'
                      : 'bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white hover:brightness-110'
                  }`}
                >
                  {claimingDailyShare ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : wallet?.dailyShareClaimedToday ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <Share2 className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {wallet?.dailyShareClaimedToday
                      ? isId
                        ? 'Bagikan Lagi (Sudah Klaim Hari Ini)'
                        : 'Share Again (Claimed Today)'
                      : isId
                        ? 'Bagikan Referral & Klaim +1 Spin'
                        : 'Share Referral & Claim +1 Spin'}
                  </span>
                </button>
              </section>

              {/* Task 4: 15-Minute Active Watch (+1 Spin / Day) */}
              <section className="rounded-2xl border border-violet-500/30 bg-[#120B24] p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-fuchsia-400 shrink-0" />
                    <span>
                      {isId
                        ? `4. Nonton Aktif ${dailyWatchRequiredMinutes} Menit`
                        : `4. ${dailyWatchRequiredMinutes}-Minute Active Watch`}
                    </span>
                  </p>
                  {wallet?.dailyWatchSpinClaimedToday ? (
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-bold text-emerald-300 shrink-0">
                      {isId ? 'Selesai Hari Ini' : 'Claimed Today'}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded bg-fuchsia-500/15 border border-fuchsia-400/35 text-[10px] font-bold text-fuchsia-300 shrink-0">
                      +1 Spin / {isId ? 'Hari' : 'Day'}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-violet-200/75 leading-relaxed">
                  {isId
                    ? `Tonton drama minimal ${dailyWatchRequiredMinutes} menit aktif (${dailyWatchRequiredSeconds} detik terverifikasi server) hari ini untuk klaim +1 Tiket Spin.`
                    : `Watch dramas for at least ${dailyWatchRequiredMinutes} server-verified active minutes (${dailyWatchRequiredSeconds}s) today to claim +1 Spin Ticket.`}
                </p>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] tabular-nums">
                    <span className="text-violet-200/80">
                      {isId ? 'Progres Nonton Hari Ini' : "Today's Watch Progress"}
                    </span>
                    <span className="font-bold text-fuchsia-300">
                      {dailyWatchMinutes}m {dailyWatchRemainderSec}{isId ? 'd' : 's'} / {dailyWatchRequiredMinutes}m
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-violet-950/90 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        effectiveTodayWatchSeconds >= dailyWatchRequiredSeconds || wallet?.dailyWatchSpinClaimedToday
                          ? 'bg-emerald-400'
                          : 'bg-gradient-to-r from-violet-500 to-fuchsia-500'
                      }`}
                      style={{ width: `${Math.max(4, dailyWatchPct)}%` }}
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={
                      claimingDailyWatch ||
                      !wallet ||
                      Boolean(wallet?.dailyWatchSpinClaimedToday) ||
                      (wallet?.todayWatchSeconds ?? effectiveTodayWatchSeconds) < dailyWatchRequiredSeconds
                    }
                    onClick={() => void handleClaimDailyWatch()}
                    className={`flex-1 min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition-all ${
                      wallet?.dailyWatchSpinClaimedToday
                        ? 'bg-[#1A1033] border border-emerald-500/35 text-emerald-300 opacity-85'
                        : (wallet?.todayWatchSeconds ?? effectiveTodayWatchSeconds) >= dailyWatchRequiredSeconds
                          ? 'bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white hover:brightness-110'
                          : 'bg-[#1A1033] border border-violet-500/25 text-violet-300/70 opacity-70'
                    }`}
                  >
                    {claimingDailyWatch ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : wallet?.dailyWatchSpinClaimedToday ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <Clock className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {wallet?.dailyWatchSpinClaimedToday
                        ? isId
                          ? 'Sudah Diklaim Hari Ini'
                          : 'Claimed Today'
                        : (wallet?.todayWatchSeconds ?? effectiveTodayWatchSeconds) >= dailyWatchRequiredSeconds
                          ? isId
                            ? 'Klaim +1 Spin Nonton 15m'
                            : 'Claim +1 Watch Spin'
                          : isId
                            ? `Terkunci (${dailyWatchPct}%)`
                            : `Locked (${dailyWatchPct}%)`}
                    </span>
                  </button>
                  {!wallet?.dailyWatchSpinClaimedToday &&
                    effectiveTodayWatchSeconds < dailyWatchRequiredSeconds && (
                      <button
                        type="button"
                        onClick={() => setActiveMiniTab('drama')}
                        className="min-h-[40px] px-3 py-2 rounded-xl bg-violet-500/15 border border-violet-400/35 text-xs font-bold text-violet-200 hover:bg-violet-500/25"
                      >
                        {isId ? 'Tonton' : 'Watch'}
                      </button>
                    )}
                </div>
              </section>

              {/* Task 5: Daily Drama Check-in (+1 Spin / Day) */}
              <section className="rounded-2xl border border-violet-500/30 bg-[#120B24] p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-white flex items-center gap-1.5">
                    <CalendarCheck className="w-3.5 h-3.5 text-fuchsia-400 shrink-0" />
                    <span>
                      {isId ? '5. Check-in Drama Harian' : '5. Daily Drama Check-in'}
                    </span>
                  </p>
                  {wallet?.dailyCheckinClaimedToday ? (
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-bold text-emerald-300 shrink-0">
                      {isId ? 'Selesai Hari Ini' : 'Checked In Today'}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded bg-fuchsia-500/15 border border-fuchsia-400/35 text-[10px] font-bold text-fuchsia-300 shrink-0">
                      +1 Spin / {isId ? 'Hari' : 'Day'}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-violet-200/75 leading-relaxed">
                  {isId
                    ? 'Lakukan check-in drama harian 1x per 24 jam (reset 00:00 WIB) untuk langsung mengantongi +1 Tiket Spin.'
                    : 'Complete your daily drama check-in once every 24h (resets 17:00 UTC) to claim +1 Spin Ticket.'}
                </p>
                <button
                  type="button"
                  disabled={claimingDailyCheckin || !wallet || Boolean(wallet?.dailyCheckinClaimedToday)}
                  onClick={() => void handleClaimDailyCheckin()}
                  className={`w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition-all ${
                    wallet?.dailyCheckinClaimedToday
                      ? 'bg-[#1A1033] border border-emerald-500/35 text-emerald-300 opacity-85'
                      : 'bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white hover:brightness-110'
                  }`}
                >
                  {claimingDailyCheckin ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : wallet?.dailyCheckinClaimedToday ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <CalendarCheck className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {wallet?.dailyCheckinClaimedToday
                      ? isId
                        ? 'Check-in Selesai Hari Ini'
                        : 'Checked In Today'
                      : isId
                        ? 'Check-in Harian & Klaim +1 Spin'
                        : 'Daily Check-in & Claim +1 Spin'}
                  </span>
                </button>
              </section>

              {/* Task 6: 3 Valid Referrals Milestone (+1 Bonus Spin) */}
              <section className="rounded-2xl border border-violet-500/30 bg-[#120B24] p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <span>
                      {isId
                        ? `6. Milestone ${milestoneTarget} Referral Valid`
                        : `6. ${milestoneTarget} Valid Referrals Milestone`}
                    </span>
                  </p>
                  {milestoneAvailableCount > 0 ? (
                    <span className="px-2 py-0.5 rounded bg-amber-400/15 border border-amber-300/40 text-[10px] font-bold text-amber-200 shrink-0">
                      {isId ? `Siap +${milestoneAvailableCount} Bonus` : `Ready +${milestoneAvailableCount}`}
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded bg-fuchsia-500/15 border border-fuchsia-400/35 text-[10px] font-bold text-fuchsia-300 shrink-0">
                      +1 Bonus / {milestoneTarget} Ref
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-violet-200/75 leading-relaxed">
                  {isId
                    ? `Setiap kelipatan ${milestoneTarget} teman referral yang mencapai 900 detik nonton aktif memberimu +1 Bonus Tiket Spin ekstra.`
                    : `Every ${milestoneTarget} valid referrals reaching 900s verified active watch unlocks +1 extra Bonus Spin Ticket.`}
                </p>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] tabular-nums">
                    <span className="text-violet-200/80">
                      {isId
                        ? `Terklaim: ${milestoneClaimedCount}x Bonus`
                        : `Claimed: ${milestoneClaimedCount}x Bonus`}
                    </span>
                    <span className="font-bold text-amber-200">
                      {milestoneAvailableCount > 0
                        ? `${milestoneTarget} / ${milestoneTarget}`
                        : `${milestoneProgress} / ${milestoneTarget}`}
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-violet-950/90 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        milestoneAvailableCount > 0
                          ? 'bg-gradient-to-r from-amber-400 to-fuchsia-400'
                          : 'bg-gradient-to-r from-violet-500 to-amber-400'
                      }`}
                      style={{
                        width: `${
                          milestoneAvailableCount > 0
                            ? 100
                            : Math.max(6, Math.round((milestoneProgress / milestoneTarget) * 100))
                        }%`,
                      }}
                    />
                  </div>
                </div>
                <button
                  type="button"
                  disabled={claimingMilestone || !wallet || milestoneAvailableCount <= 0}
                  onClick={() => void handleClaimReferralMilestone()}
                  className={`w-full min-h-[40px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition-all ${
                    milestoneAvailableCount > 0
                      ? 'bg-gradient-to-r from-violet-600 via-fuchsia-600 to-amber-500 text-white hover:brightness-110'
                      : 'bg-[#1A1033] border border-violet-500/25 text-violet-300/75 opacity-75'
                  }`}
                >
                  {claimingMilestone ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trophy className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {milestoneAvailableCount > 0
                      ? isId
                        ? `Klaim +${milestoneAvailableCount} Bonus Spin`
                        : `Claim +${milestoneAvailableCount} Bonus Spin`
                      : isId
                        ? `Butuh ${milestoneTarget - milestoneProgress} Referral Valid Lagi`
                        : `Need ${milestoneTarget - milestoneProgress} More Valid Ref`}
                  </span>
                </button>
              </section>
            </div>
          </div>

          {/* Claim / Withdrawal Token GRAM (Telegram Wallet / TON Only, Min 5 GRAM) + History */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <section className="lg:col-span-5 rounded-2xl border border-violet-500/25 bg-[#120B24] p-5 space-y-4">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-emerald-400" />
                  <span>{isId ? 'Penarikan Token GRAM Telegram' : 'Withdraw Telegram GRAM Tokens'}</span>
                </h2>
                <p className="text-xs text-violet-200/75 mt-0.5">
                  {isId
                    ? `Minimal penarikan ${minClaimGram} GRAM khusus ke Telegram Wallet atau TON Wallet.`
                    : `Minimum withdrawal is ${minClaimGram} GRAM exclusively to Telegram Wallet or TON Wallet.`}
                </p>
              </div>

              <form onSubmit={(e) => void handleSubmitGramClaim(e)} className="space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold text-violet-200/80 mb-1">
                    {isId ? 'Metode Penarikan GRAM' : 'GRAM Withdrawal Method'}
                  </label>
                  <select
                    value={claimMethod}
                    onChange={(e) => setClaimMethod(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0B0618] border border-violet-500/30 text-xs text-white focus:outline-none focus:border-fuchsia-400"
                  >
                    {CLAIM_METHOD_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-violet-200/80 mb-1">
                    {isId ? `Jumlah Token GRAM (Min ${minClaimGram})` : `GRAM Amount (Min ${minClaimGram})`}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={minClaimGram}
                    value={claimGramInput}
                    onChange={(e) => setClaimGramInput(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0B0618] border border-violet-500/30 text-xs text-white tabular-nums focus:outline-none focus:border-fuchsia-400"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-violet-200/80 mb-1">
                    {claimMethod === 'ton_wallet'
                      ? isId
                        ? 'Alamat Wallet TON (UQ... / EQ...)'
                        : 'TON Wallet Address (UQ... / EQ...)'
                      : isId
                        ? 'Username @telegram atau Alamat @wallet'
                        : 'Telegram @username or @wallet Address'}
                  </label>
                  <input
                    type="text"
                    value={claimDestination}
                    onChange={(e) => setClaimDestination(e.target.value)}
                    placeholder={claimMethod === 'ton_wallet' ? 'UQ...' : '@username / UQ...'}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0B0618] border border-violet-500/30 text-xs text-white focus:outline-none focus:border-fuchsia-400"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-violet-200/80 mb-1">
                    {isId ? 'Nama Pemilik Wallet' : 'Wallet Owner Name'}
                  </label>
                  <input
                    type="text"
                    value={claimHolder}
                    onChange={(e) => setClaimHolder(e.target.value)}
                    placeholder={isId ? 'Nama sesuai Telegram / TON wallet' : 'Name on Telegram / TON wallet'}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0B0618] border border-violet-500/30 text-xs text-white focus:outline-none focus:border-fuchsia-400"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submittingClaim || !wallet}
                  className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs md:text-sm disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
                >
                  {submittingClaim && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{isId ? 'Ajukan Penarikan GRAM' : 'Submit GRAM Withdrawal'}</span>
                </button>
              </form>
            </section>

            {/* History Tabs (Spins + GRAM Claims) */}
            <section className="lg:col-span-7 rounded-2xl border border-violet-500/25 bg-[#120B24] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <History className="w-4 h-4 text-fuchsia-400" />
                  <span>{isId ? 'Riwayat Spin & Klaim GRAM' : 'Spin & GRAM Claim History'}</span>
                </h2>

                <div className="flex items-center gap-1.5">
                  {(
                    [
                      { id: 'spins', label: isId ? 'Hadiah Spin' : 'Spin Wins' },
                      { id: 'claims', label: isId ? 'Klaim GRAM' : 'GRAM Claims' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setHistoryTab(tab.id)}
                      className={`min-h-[36px] px-3 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                        historyTab === tab.id
                          ? 'bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white border-fuchsia-400'
                          : 'bg-[#1A1033] text-violet-200/80 border-violet-500/25 hover:border-violet-400/50'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 max-h-[320px] overflow-y-auto pr-1">
                {historyTab === 'spins' &&
                  ((wallet?.spinHistory ?? []).length === 0 ? (
                    <p className="text-xs text-violet-200/60 py-8 text-center">
                      {isId ? 'Belum ada riwayat putaran Spin.' : 'No spin history yet.'}
                    </p>
                  ) : (
                    wallet!.spinHistory.map((item) => {
                      const rType =
                        item.rewardType === 'spin' || (item.spinsAwarded && item.spinsAwarded > 0)
                          ? 'spin'
                          : item.gramMicros > 0
                            ? 'gram'
                            : 'retry';
                      return (
                        <div
                          key={item.id}
                          className="rounded-xl bg-[#1A1033] border border-violet-500/20 px-3.5 py-2.5 flex items-center justify-between gap-3"
                        >
                          <div>
                            <p className="text-xs font-bold text-white">{item.segmentLabel}</p>
                            <p className="text-[11px] text-violet-200/65">
                              {formatMiniAppTimestamp(item.createdAt, language)}
                            </p>
                          </div>
                          <span
                            className={`text-xs font-extrabold tabular-nums ${
                              rType === 'gram'
                                ? 'text-emerald-400'
                                : rType === 'spin'
                                  ? 'text-fuchsia-300'
                                  : 'text-zinc-400'
                            }`}
                          >
                            {rType === 'gram'
                              ? `+${formatGramDisplay(item.gramAmount)} GRAM`
                              : rType === 'spin'
                                ? `+${item.spinsAwarded || 1} Putaran`
                                : 'Coba Lagi'}
                          </span>
                        </div>
                      );
                    })
                  ))}

                {historyTab === 'claims' &&
                  ((wallet?.gramClaims ?? []).length === 0 ? (
                    <p className="text-xs text-violet-200/60 py-8 text-center">
                      {isId ? 'Belum ada pengajuan penarikan Token GRAM.' : 'No GRAM withdrawal requests yet.'}
                    </p>
                  ) : (
                    wallet!.gramClaims.map((cl) => (
                      <div
                        key={cl.id}
                        className="rounded-xl bg-[#1A1033] border border-violet-500/20 px-3.5 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div>
                          <p className="text-xs font-bold text-white">
                            {formatGramDisplay(cl.gramAmount)} GRAM ·{' '}
                            {cl.method === 'ton_wallet'
                              ? 'TON Wallet'
                              : cl.method === 'telegram_wallet'
                                ? 'Telegram Wallet'
                                : cl.method.toUpperCase()}
                          </p>
                          <p className="text-[11px] text-violet-200/65">
                            {cl.destinationAccount} · {formatMiniAppTimestamp(cl.createdAt, language)}
                          </p>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-violet-500/15 border border-violet-400/35 text-[10px] font-bold uppercase text-violet-200">
                          {cl.status}
                        </span>
                      </div>
                    ))
                  ))}
              </div>
            </section>
          </div>

          {/* Top Leaderboard (All-Time / Weekly / Daily, WIB / UTC) */}
          {(() => {
            const activeLeaderboard =
              leaderboard && leaderboard.period === leaderboardPeriod ? leaderboard : null;
            return (
              <section className="rounded-2xl border border-violet-500/30 bg-gradient-to-br from-[#160D2B] via-[#120B24] to-[#0D071B] p-5 space-y-4 font-sans select-none">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-white flex items-center gap-2">
                      <Crown className="w-4 h-4 text-amber-300" />
                      <span>{isId ? 'Top Leaderboard GRAM' : 'Top GRAM Leaderboard'}</span>
                    </h2>
                    <p className="text-[11px] text-violet-200/75 mt-0.5 tabular-nums">
                      {isId
                        ? `Peringkat perolehan Token GRAM & referral valid · Zona waktu ${activeLeaderboard?.timeZoneLabel || 'WIB'}`
                        : `Top GRAM earnings & valid referrals · Timezone ${activeLeaderboard?.timeZoneLabel || 'WIB'}`}
                    </p>
                    {leaderboardPeriod === 'weekly' && (
                      <p className="text-[11px] text-amber-200/90 mt-0.5">
                        {isId
                          ? '🏆 3 pengundang teratas minggu ini dapat Free Pass 24 jam · Peringkat 1 juga +3 Spin'
                          : '🏆 Top 3 referrers this week win a 24h Free Pass · Rank 1 also gets +3 spins'}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    {(
                      [
                        { id: 'all', label: isId ? 'Semua Waktu' : 'All-Time' },
                        { id: 'weekly', label: isId ? 'Mingguan' : 'Weekly' },
                        { id: 'daily', label: isId ? 'Harian' : 'Daily' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setLeaderboardPeriod(tab.id)}
                        className={`min-h-[34px] px-3 py-1 rounded-lg text-[11px] font-bold border transition-all ${
                          leaderboardPeriod === tab.id
                            ? 'bg-gradient-to-r from-violet-600 via-fuchsia-600 to-amber-500 text-white border-amber-300/60 shadow-sm'
                            : 'bg-[#1A1033] text-violet-200/80 border-violet-500/25 hover:border-violet-400/50'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>

                {activeLeaderboard?.currentUser && (
                  <div className="rounded-xl border border-amber-300/30 bg-gradient-to-r from-violet-950/80 via-[#1C1036] to-amber-950/35 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="inline-flex items-center justify-center min-w-[34px] h-8 px-2 rounded-lg bg-amber-400/15 border border-amber-300/40 text-xs font-extrabold text-amber-200 tabular-nums">
                        {activeLeaderboard.currentUser.rank
                          ? `#${activeLeaderboard.currentUser.rank}`
                          : '#—'}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white truncate">
                          {isId ? 'Posisi Kamu Saat Ini' : 'Your Current Rank'} ·{' '}
                          {activeLeaderboard.currentUser.maskedName}
                        </p>
                        <p className="text-[11px] text-violet-200/75 tabular-nums">
                          {activeLeaderboard.currentUser.rank
                            ? activeLeaderboard.currentUser.inTopTen
                              ? isId
                                ? `Masuk Top 10 dari ${activeLeaderboard.totalRankedUsers} peserta`
                                : `Inside Top 10 of ${activeLeaderboard.totalRankedUsers} players`
                              : isId
                                ? `Peringkat #${activeLeaderboard.currentUser.rank} dari ${activeLeaderboard.totalRankedUsers} peserta`
                                : `Ranked #${activeLeaderboard.currentUser.rank} of ${activeLeaderboard.totalRankedUsers} players`
                            : isId
                              ? 'Belum masuk peringkat — putar Spin atau undang teman!'
                              : 'Not ranked yet — spin the wheel or invite friends!'}
                        </p>
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <p className="text-xs font-extrabold text-amber-200">
                        {formatGramDisplay(activeLeaderboard.currentUser.gramEarned)} GRAM
                      </p>
                      <p className="text-[11px] text-violet-200/75">
                        {activeLeaderboard.currentUser.validReferrals}{' '}
                        {isId ? 'Ref Valid' : 'Valid Refs'}
                      </p>
                    </div>
                  </div>
                )}

                {!inTelegramApp ? (
                  <div className="rounded-xl border border-violet-500/20 bg-[#1A1033]/70 px-4 py-6 text-center space-y-1.5">
                    <Trophy className="w-6 h-6 text-amber-300/70 mx-auto" />
                    <p className="text-xs font-bold text-white">
                      {isId
                        ? 'Papan peringkat tersedia di Telegram Mini App'
                        : 'Leaderboard is available inside Telegram Mini App'}
                    </p>
                    <p className="text-[11px] text-violet-200/70">
                      {isId
                        ? 'Buka melalui bot Telegram LayarDrama untuk melihat peringkat Top 10 GRAM.'
                        : 'Open via LayarDrama Telegram bot to view live Top 10 GRAM rankings.'}
                    </p>
                  </div>
                ) : loadingLeaderboard && !activeLeaderboard ? (
                  <div className="flex items-center justify-center gap-2 py-8 text-xs text-violet-200/75">
                    <Loader2 className="w-4 h-4 animate-spin text-amber-300" />
                    <span>{isId ? 'Memuat papan peringkat...' : 'Loading leaderboard...'}</span>
                  </div>
                ) : leaderboardError ? (
                  <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-4 text-center space-y-2">
                    <p className="text-xs text-rose-200">{leaderboardError}</p>
                    <button
                      type="button"
                      onClick={() => void loadLeaderboard(leaderboardPeriod)}
                      className="px-3 py-1.5 rounded-lg bg-violet-600/80 text-white text-[11px] font-bold hover:bg-violet-500"
                    >
                      {isId ? 'Coba Lagi' : 'Try Again'}
                    </button>
                  </div>
                ) : !activeLeaderboard || activeLeaderboard.entries.length === 0 ? (
                  <div className="rounded-xl border border-violet-500/20 bg-[#1A1033]/70 px-4 py-8 text-center space-y-2">
                    <Trophy className="w-7 h-7 text-amber-300/60 mx-auto" />
                    <p className="text-xs font-bold text-white">
                      {isId ? 'Belum ada peserta' : 'No participants yet'}
                    </p>
                    <p className="text-[11px] text-violet-200/70 max-w-sm mx-auto">
                      {isId
                        ? 'Putar Roda Spin atau selesaikan referral 15 menit untuk menjadi juara #1 di LayarDrama.'
                        : 'Spin the wheel or complete 15-minute valid referrals to claim the #1 spot on LayarDrama.'}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {activeLeaderboard.entries.map((entry) => {
                  const isTop1 = entry.rank === 1;
                  const isTop2 = entry.rank === 2;
                  const isTop3 = entry.rank === 3;
                  return (
                    <div
                      key={`${entry.rank}:${entry.maskedName}`}
                      className={`rounded-xl px-3.5 py-2.5 border flex items-center justify-between gap-3 transition-colors ${
                        entry.isCurrentUser
                          ? 'bg-gradient-to-r from-violet-900/60 to-amber-900/25 border-amber-300/50'
                          : isTop1
                            ? 'bg-gradient-to-r from-[#261447] to-[#2B1B12]/60 border-amber-400/40'
                            : isTop2
                              ? 'bg-[#1D1238] border-slate-300/30'
                              : isTop3
                                ? 'bg-[#1C1134] border-amber-600/35'
                                : 'bg-[#1A1033]/85 border-violet-500/20'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`inline-flex items-center justify-center w-8 h-8 rounded-lg text-xs font-extrabold tabular-nums shrink-0 ${
                            isTop1
                              ? 'bg-amber-400/20 border border-amber-300/60 text-amber-200'
                              : isTop2
                                ? 'bg-slate-300/15 border border-slate-300/45 text-slate-200'
                                : isTop3
                                  ? 'bg-amber-700/25 border border-amber-500/45 text-amber-300'
                                  : 'bg-[#120B24] border border-violet-500/25 text-violet-200'
                          }`}
                        >
                          {isTop1 ? (
                            <Crown className="w-4 h-4 text-amber-300" />
                          ) : isTop2 || isTop3 ? (
                            <Medal className="w-4 h-4" />
                          ) : (
                            `#${entry.rank}`
                          )}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="text-xs font-bold text-white truncate">
                              {entry.maskedName}
                            </p>
                            {entry.isCurrentUser && (
                              <span className="px-1.5 py-0.5 rounded bg-amber-400/20 border border-amber-300/40 text-[9px] font-extrabold text-amber-200">
                                {isId ? 'KAMU' : 'YOU'}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-violet-200/70 tabular-nums">
                            {isTop1 || isTop2 || isTop3
                              ? `#${entry.rank} · ${entry.validReferrals} ${isId ? 'Ref Valid' : 'Valid Refs'}`
                              : `${entry.validReferrals} ${isId ? 'Ref Valid' : 'Valid Refs'}`}
                          </p>
                        </div>
                      </div>

                      <div className="text-right tabular-nums shrink-0">
                        <p className="text-xs sm:text-sm font-extrabold text-emerald-300 flex items-center justify-end gap-1">
                          <Award className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                          <span>{formatGramDisplay(entry.gramEarned)} GRAM</span>
                        </p>
                      </div>
                    </div>
                    );
                  })}
                  </div>
                )}
              </section>
            );
          })()}
        </div>
      )}

      {/* TAB 3: UNDANG & PROFIL (15-MINUTE VALID REFERRAL TRACKER + BIND CODE) */}
      {activeMiniTab === 'referral' && (
        <div className="space-y-5">
          <section className="rounded-2xl border border-violet-500/25 bg-[#120B24] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Users className="w-4 h-4 text-fuchsia-400" />
                  <span>
                    {isId
                      ? `Referral & Progres Nonton (${referralSpinQualifyMinutes} Menit = +1 Spin)`
                      : `Referrals & Watch Progress (${referralSpinQualifyMinutes} Min = +1 Spin)`}
                  </span>
                </h2>
                <p className="text-xs text-violet-200/75 mt-0.5">
                  {isId
                    ? `Setiap teman yang menonton video aktif minimal ${referralSpinQualifyMinutes} menit (${referralSpinQualifySeconds} detik) dihitung Valid Referral (+1 Spin, 1x per teman).`
                    : `Each invited friend reaching ${referralSpinQualifyMinutes} active watch minutes (${referralSpinQualifySeconds}s) becomes a Valid Referral (+1 Spin once per friend).`}
                </p>
              </div>

              {wallet && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyReferral()}
                    className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white text-xs font-extrabold hover:brightness-110 transition-all"
                  >
                    {copiedRef ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>
                      {copiedRef
                        ? isId
                          ? 'Link Disalin'
                          : 'Copied'
                        : isId
                          ? 'Salin Link Undang'
                          : 'Copy Invite Link'}
                    </span>
                  </button>
                  <a
                    href={telegramBotUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-500/15 border border-violet-400/35 text-violet-200 text-xs font-bold hover:bg-violet-500/25"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{isId ? 'Link Mini App' : 'Mini App Link'}</span>
                  </a>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="rounded-xl bg-[#1A1033] border border-violet-500/20 p-3">
                <p className="text-[11px] text-violet-200/70">{isId ? 'Total Masuk' : 'Invited'}</p>
                <p className="text-lg font-extrabold text-white tabular-nums mt-0.5">
                  {wallet?.referralStats?.totalInvited ?? 0}
                </p>
              </div>
              <div className="rounded-xl bg-[#1A1033] border border-violet-400/25 p-3">
                <p className="text-[11px] text-violet-200">
                  {isId ? `Masuk (<${referralSpinQualifyMinutes}m)` : `Joined (<${referralSpinQualifyMinutes}m)`}
                </p>
                <p className="text-lg font-extrabold text-violet-300 tabular-nums mt-0.5">
                  {pendingReferralCount}
                </p>
              </div>
              <div className="rounded-xl bg-[#1A1033] border border-fuchsia-500/30 p-3">
                <p className="text-[11px] text-fuchsia-300">
                  {`Valid (≥${referralSpinQualifyMinutes}m)`}
                </p>
                <p className="text-lg font-extrabold text-fuchsia-300 tabular-nums mt-0.5">
                  {wallet?.referralStats?.validSpinCount ?? 0}
                </p>
              </div>
              <div className="rounded-xl bg-[#1A1033] border border-emerald-500/30 p-3">
                <p className="text-[11px] text-emerald-300">{isId ? 'Spin Referral' : 'Referral Spins'}</p>
                <p className="text-lg font-extrabold text-emerald-400 tabular-nums mt-0.5">
                  +{wallet?.referralStats?.totalSpinsEarned ?? 0}
                </p>
              </div>
            </div>

            {rejectedReferralCount > 0 && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-[11px] text-rose-200 flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                <span>
                  {isId
                    ? `${rejectedReferralCount} undangan ditandai ditolak oleh anti-cheat (perangkat/profil browser identik dengan pengundang).`
                    : `${rejectedReferralCount} referral(s) rejected by anti-cheat (identical device/browser profile).`}
                </span>
              </div>
            )}

            <div className="space-y-2 max-h-[320px] overflow-y-auto pr-1">
              {(wallet?.referrals ?? []).length === 0 ? (
                <p className="text-xs text-violet-200/65 py-6 text-center">
                  {isId
                    ? 'Belum ada teman yang diundang. Bagikan link referral atau link film untuk dapatkan +1 Spin saat teman menonton 15 menit!'
                    : 'No invited friends yet. Share your referral or film link to earn +1 Spin when a friend watches 15 minutes!'}
                </p>
              ) : (
                wallet!.referrals.map((ref) => {
                  const watchedSec = Math.max(0, ref.watchSeconds || 0);
                  const mins = Math.floor(watchedSec / 60);
                  const secs = watchedSec % 60;
                  const targetSec = Math.max(60, ref.spinQualifySeconds || referralSpinQualifySeconds);
                  const targetMin = Math.max(1, Math.round(targetSec / 60));
                  const isRejected = ref.status === 'rejected_fraud';
                  const isValidSpin =
                    !isRejected && Boolean(ref.spinRewardGranted || watchedSec >= targetSec);
                  const pct = isValidSpin
                    ? 100
                    : Math.min(99, Math.round((watchedSec / targetSec) * 100));
                  const friendName = ref.maskedReferee || ref.refereeDisplayName || 'Friend';
                  return (
                    <div
                      key={ref.id}
                      className={`rounded-xl bg-[#1A1033] border p-3 space-y-2 ${
                        isRejected ? 'border-rose-500/30' : 'border-violet-500/20'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="text-xs font-bold text-white truncate block">
                            {friendName}
                          </span>
                          {ref.createdAt && (
                            <span className="text-[10px] text-violet-200/55">
                              {formatMiniAppTimestamp(ref.createdAt, language)}
                            </span>
                          )}
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold tabular-nums shrink-0 ${
                            isRejected
                              ? 'bg-rose-500/15 border border-rose-400/35 text-rose-300'
                              : isValidSpin
                                ? 'bg-emerald-500/15 border border-emerald-400/35 text-emerald-300'
                                : 'bg-violet-500/15 border border-violet-400/35 text-violet-200'
                          }`}
                        >
                          {isRejected
                            ? isId
                              ? 'Ditolak · Anti-Cheat'
                              : 'Rejected · Anti-Cheat'
                            : isValidSpin
                              ? 'Valid Referral · +1 Spin'
                              : isId
                                ? `Masuk · ${mins}m ${secs}d / ${targetMin}m`
                                : `Joined · ${mins}m ${secs}s / ${targetMin}m`}
                        </span>
                      </div>
                      {isRejected ? (
                        <p className="text-[11px] text-rose-200/80">
                          {ref.suspiciousReason ||
                            (isId
                              ? 'Terdeteksi perangkat/browser yang sama dengan akun pengundang.'
                              : 'Detected same device/browser as inviter.')}
                        </p>
                      ) : (
                        <div className="w-full h-1.5 rounded-full bg-violet-950/90 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              isValidSpin ? 'bg-emerald-400' : 'bg-gradient-to-r from-violet-500 to-fuchsia-500'
                            }`}
                            style={{ width: `${Math.max(4, pct)}%` }}
                          />
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Bind Referral Code (Tracks 15m watch toward inviter's +1 Spin) */}
          <section className="rounded-2xl border border-violet-500/25 bg-[#120B24] p-5 space-y-3">
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Link2 className="w-4 h-4 text-violet-400" />
              <span>{isId ? 'Hubungkan Kode Referral Teman' : 'Link Friend Referral Code'}</span>
            </h2>

            {wallet?.hasReferrer ? (
              <div
                className={`rounded-xl p-4 flex items-start gap-2.5 text-xs border ${
                  wallet.referredByStatus === 'rejected_fraud'
                    ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                }`}
              >
                {wallet.referredByStatus === 'rejected_fraud' ? (
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                )}
                <span>
                  {wallet.referredByStatus === 'rejected_fraud'
                    ? isId
                      ? `Kode ${wallet.referredByCode || ''} ditolak oleh sistem anti-cheat${wallet.referredByReason ? ` (${wallet.referredByReason})` : ''}.`
                      : `Code ${wallet.referredByCode || ''} was rejected by anti-cheat.`
                    : wallet.referredByStatus === 'qualified'
                      ? isId
                        ? `Akun terhubung ke kode ${wallet.referredByCode || 'pengundang'} · Status Valid (+1 Spin sudah terkirim ke pengundang).`
                        : `Connected to inviter code ${wallet.referredByCode || ''} · Qualified (+1 Spin granted).`
                      : isId
                        ? `Akun sudah masuk & terhubung ke kode ${wallet.referredByCode || 'pengundang'}. Tonton video aktif ${referralSpinQualifyMinutes} menit agar pengundang mendapat +1 Spin.`
                        : `Connected to inviter code ${wallet.referredByCode || ''}. Watch ${referralSpinQualifyMinutes} min actively to award +1 Spin.`}
                </span>
              </div>
            ) : (
              <form onSubmit={(e) => void handleManualBindReferral(e)} className="space-y-3">
                <p className="text-xs text-violet-200/75">
                  {isId
                    ? `Masukkan kode referral teman (misalnya LDXXXXXXXX) satu kali agar durasi nontonmu (${referralSpinQualifyMinutes} menit) memberi mereka +1 Tiket Spin.`
                    : `Enter an inviter referral code once so your ${referralSpinQualifyMinutes}-minute watch time grants them +1 Spin Ticket.`}
                </p>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={bindCodeInput}
                    onChange={(e) => setBindCodeInput(e.target.value.toUpperCase())}
                    placeholder="LDXXXXXXXX"
                    maxLength={20}
                    className="flex-1 min-w-0 min-h-[42px] px-3 py-2 rounded-lg bg-[#0B0618] border border-violet-500/30 text-xs font-mono text-white uppercase focus:outline-none focus:border-fuchsia-400"
                  />
                  <button
                    type="submit"
                    disabled={bindingRef || !bindCodeInput.trim()}
                    className="min-h-[42px] px-4 py-2 rounded-lg bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:brightness-110 text-white text-xs font-extrabold disabled:opacity-50 shrink-0"
                  >
                    {bindingRef ? '...' : isId ? 'Hubungkan' : 'Connect'}
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      )}

      {/* Jackpot Celebration Modal (3 GRAM, 10 GRAM JACKPOT, 100 GRAM MEGA JACKPOT) */}
      {jackpotCelebration && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
        >
          <div
            className={`relative w-full max-w-sm overflow-hidden rounded-2xl border p-6 text-center space-y-4 ${
              jackpotCelebration.segmentId === 'gram_100'
                ? 'bg-gradient-to-b from-[#3A0B0B] via-[#1B091D] to-[#0D0519] border-amber-300 jackpot-modal-glow'
                : jackpotCelebration.segmentId === 'gram_10'
                  ? 'bg-gradient-to-b from-[#2B1907] via-[#190A2B] to-[#0D0519] border-yellow-300 jackpot-modal-glow'
                  : 'bg-gradient-to-b from-[#241608] via-[#160B2A] to-[#0D0519] border-yellow-400/80'
            }`}
          >
            {(jackpotCelebration.segmentId === 'gram_10' ||
              jackpotCelebration.segmentId === 'gram_100') && (
              <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
                {JACKPOT_CONFETTI_ITEMS.map((c, idx) => (
                  <span
                    key={idx}
                    className="jackpot-confetti-piece absolute top-0 w-2 h-3 rounded-sm"
                    style={
                      {
                        left: c.left,
                        backgroundColor: c.bg,
                        '--confetti-x': c.x,
                        '--confetti-dur': c.dur,
                        '--confetti-delay': c.delay,
                      } as React.CSSProperties
                    }
                  />
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => setJackpotCelebration(null)}
              aria-label={isId ? 'Tutup modal jackpot' : 'Close jackpot modal'}
              className="absolute top-3 right-3 z-10 w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="relative z-10 mx-auto w-14 h-14 rounded-2xl bg-gradient-to-br from-amber-300 via-yellow-400 to-amber-600 text-amber-950 flex items-center justify-center shadow-[0_0_24px_rgba(250,204,21,0.6)]">
              {jackpotCelebration.segmentId === 'gram_100' ? (
                <Crown className="w-8 h-8" />
              ) : (
                <Trophy className="w-8 h-8" />
              )}
            </div>

            <div className="relative z-10 space-y-1.5">
              <p className="text-[11px] font-black uppercase tracking-[0.2em] text-amber-300">
                {jackpotCelebration.segmentId === 'gram_100'
                  ? 'MEGA JACKPOT'
                  : jackpotCelebration.segmentId === 'gram_10'
                    ? 'JACKPOT'
                    : 'JACKPOT REWARD'}
              </p>
              <h3 className="text-2xl font-black text-white tracking-tight">
                {jackpotCelebration.segmentId === 'gram_100'
                  ? 'MEGA JACKPOT 100 GRAM!'
                  : jackpotCelebration.segmentId === 'gram_10'
                    ? 'JACKPOT 10 GRAM!'
                    : 'JACKPOT 3 GRAM!'}
              </h3>
              <p className="text-sm font-bold text-amber-200 tabular-nums">
                {`+${formatGramDisplay(jackpotCelebration.gramAmount)} GRAM`}
              </p>
              <p className="text-xs text-violet-100/85 tabular-nums pt-1">
                {isId
                  ? `Saldo baru kamu: ${formatGramDisplay(jackpotCelebration.newBalance)} GRAM`
                  : `Your new balance: ${formatGramDisplay(jackpotCelebration.newBalance)} GRAM`}
              </p>
            </div>

            <button
              type="button"
              onClick={() => setJackpotCelebration(null)}
              className="relative z-10 w-full min-h-[42px] rounded-xl bg-gradient-to-r from-amber-400 via-yellow-400 to-amber-500 text-amber-950 font-black text-xs uppercase tracking-wider hover:brightness-110"
            >
              {isId ? 'Mantap, Lanjutkan' : 'Awesome, Continue'}
            </button>
          </div>
        </div>
      )}
      {freePassPopupOpen && (
        <TelegramFreePassPopup
          authToken={authToken}
          onClose={() => setFreePassPopupOpen(false)}
        />
      )}
    </div>
  );
};

export default TelegramMiniAppView;
