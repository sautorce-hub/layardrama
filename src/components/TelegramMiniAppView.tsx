import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Coins,
  Copy,
  ExternalLink,
  Film,
  Flame,
  Gem,
  Gift,
  History,
  Info,
  Link2,
  Loader2,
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
  claimGramBalanceApi,
  claimMiniAppTaskApi,
  exchangePointsForSpinsApi,
  fetchTelegramConfig,
  fetchTelegramWallet,
  getPendingReferralCode,
  getProductionReferralUrl,
  getTelegramMiniAppLink,
  PRODUCTION_SITE_ORIGIN,
  readTelegramDramaLaunchTarget,
  spinLuckyWheelApi,
  verifyTelegramChannelApi,
} from '../config/auth';
import { formatCanonicalTime } from '../i18n/helpers';
import { toBrowserPosterUrl } from '../utils/posterUrl';
import { getDramaPath } from '../utils/seo';
import type {
  DramaItem,
  LanguageCode,
  SpinSegmentItem,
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
  onOpenRewards: () => void;
  onWatchDrama?: (
    drama: DramaItem,
    episode?: number,
    resumeTimeSec?: number
  ) => void;
  catalogItems?: DramaItem[];
}

type MiniAppTabId = 'drama' | 'tasks' | 'spin' | 'referral';

const DEFAULT_SEGMENTS: SpinSegmentItem[] = [
  { id: 'gram_001', label: '0.01 GRAM', rewardType: 'gram', gramMicros: 10000, weight: 29, color: '#1E1B4B', accent: '#A855F7' },
  { id: 'free_spin_1', label: '+1 Putaran', rewardType: 'spin', gramMicros: 0, spinsReward: 1, weight: 12, color: '#3B0764', accent: '#F472B6' },
  { id: 'gram_002', label: '0.02 GRAM', rewardType: 'gram', gramMicros: 20000, weight: 18, color: '#2E1065', accent: '#C084FC' },
  { id: 'points_200', label: '+200 Poin', rewardType: 'points', gramMicros: 0, pointsReward: 200, weight: 16, color: '#311042', accent: '#FDE047' },
  { id: 'gram_005', label: '0.05 GRAM', rewardType: 'gram', gramMicros: 50000, weight: 11, color: '#4C1D95', accent: '#F472B6' },
  { id: 'retry', label: 'Coba Lagi', rewardType: 'retry', gramMicros: 0, weight: 9, color: '#18122B', accent: '#94A3B8' },
  { id: 'gram_05', label: '0.5 GRAM', rewardType: 'gram', gramMicros: 500000, weight: 4, color: '#581C87', accent: '#FBBF24' },
  { id: 'gram_1', label: '1 GRAM', rewardType: 'gram', gramMicros: 1000000, weight: 1, color: '#701A75', accent: '#FDE047' },
];

// Clockwise outer perimeter indices around center cell (-1) in a 3x3 grid
const GRID_RING_POSITIONS = [0, 1, 2, 7, -1, 3, 6, 5, 4] as const;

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
  const target = readTelegramDramaLaunchTarget();
  if (target?.dramaId) return 'drama';
  const tabParam = (new URLSearchParams(window.location.search).get('tab') || '')
    .trim()
    .toLowerCase();
  if (tabParam === 'drama' || tabParam === 'tasks' || tabParam === 'spin' || tabParam === 'referral') {
    return tabParam;
  }
  return 'spin';
}

export const TelegramMiniAppView: React.FC<TelegramMiniAppViewProps> = ({
  onBackToHome,
  onOpenRewards,
  onWatchDrama,
  catalogItems = [],
}) => {
  const {
    user,
    authToken,
    language,
    openAuthModal,
    applyTelegramAuthSession,
    refreshPointsBalance,
    pushToast,
    watchHistory,
    todayWatchSeconds,
    dailyMissionMaxWatchSeconds,
    getAuthHeaders,
  } = useDramaContext();

  const isId = language === 'id';

  const [activeMiniTab, setActiveMiniTab] = useState<MiniAppTabId>(readInitialMiniAppTab);
  const [config, setConfig] = useState<TgRuntimeConfig | null>(null);
  const [wallet, setWallet] = useState<TgWalletSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [authMode, setAuthMode] = useState<'telegram_webapp' | 'web_session' | 'guest'>('guest');
  const [authError, setAuthError] = useState<string | null>(null);

  const [spinCountInput, setSpinCountInput] = useState<number>(1);
  const [exchanging, setExchanging] = useState(false);

  const [spinning, setSpinning] = useState(false);
  const [spinMode, setSpinMode] = useState<'grid' | 'wheel'>('grid');
  const [highlightedTileIdx, setHighlightedTileIdx] = useState<number | null>(null);
  const [autoSpinActive, setAutoSpinActive] = useState(false);
  const [hadiahModalOpen, setHadiahModalOpen] = useState(false);
  const [wheelAngle, setWheelAngle] = useState(0);
  const [lastSpinOutcome, setLastSpinOutcome] = useState<{
    label: string;
    rewardType: string;
    gramAmount: number;
    pointsAwarded: number;
    spinsAwarded: number;
    isWin: boolean;
  } | null>(null);

  const [claimingTask, setClaimingTask] = useState<'daily_checkin' | 'daily_social_share' | null>(null);
  const [verifyingChannel, setVerifyingChannel] = useState(false);
  const [copiedRef, setCopiedRef] = useState(false);
  const [copiedFilmId, setCopiedFilmId] = useState<string | null>(null);

  const [bindCodeInput, setBindCodeInput] = useState('');
  const [bindingRef, setBindingRef] = useState(false);

  const [claimMethod, setClaimMethod] = useState<string>('telegram_wallet');
  const [claimGramInput, setClaimGramInput] = useState<string>('5');
  const [claimDestination, setClaimDestination] = useState<string>('');
  const [claimHolder, setClaimHolder] = useState<string>('');
  const [submittingClaim, setSubmittingClaim] = useState(false);

  const [historyTab, setHistoryTab] = useState<'spins' | 'exchanges' | 'claims'>('spins');

  const [deepLinkSpotlight, setDeepLinkSpotlight] = useState<{
    drama: DramaItem;
    episode: number;
    referralCode?: string;
  } | null>(null);
  const [resolvingDeepLink, setResolvingDeepLink] = useState(false);

  const spinTimeoutRef = useRef<number | null>(null);
  const gridIntervalRef = useRef<number | null>(null);
  const autoSpinTimerRef = useRef<number | null>(null);
  const autoSpinEnabledRef = useRef(false);
  const spinningRef = useRef(false);
  const telegramAuthAttemptedRef = useRef(false);
  const autoLaunchedDeepLinkRef = useRef(false);

  const segments = useMemo<SpinSegmentItem[]>(() => {
    if (wallet?.segments && wallet.segments.length > 0) return wallet.segments;
    if (config?.segments && config.segments.length > 0) return config.segments;
    return DEFAULT_SEGMENTS;
  }, [wallet?.segments, config?.segments]);

  const spinCostPoints = wallet?.spinCostPoints || config?.spinCostPoints || 1000;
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

  const tgWebApp =
    typeof window !== 'undefined' ? window.Telegram?.WebApp : undefined;
  const tgInitData = (tgWebApp?.initData || '').trim();
  const inTelegramApp = Boolean(tgInitData);

  // Sync watch progress metrics between Context & Mini App Wallet
  const effectiveTodayWatchSeconds = Math.max(
    todayWatchSeconds,
    wallet?.todayWatchSeconds ?? 0
  );
  const effectiveMaxWatchSeconds = Math.max(
    300,
    wallet?.dailyMissionMaxWatchSeconds || dailyMissionMaxWatchSeconds || 3600
  );
  const todayWatchMinutes = Math.floor(effectiveTodayWatchSeconds / 60);
  const maxWatchMinutes = Math.round(effectiveMaxWatchSeconds / 60);
  const watchProgressPct = Math.min(
    100,
    Math.round((effectiveTodayWatchSeconds / effectiveMaxWatchSeconds) * 100)
  );

  // Resolve composite Telegram drama deep link (?startapp=drama_<id>_ep_<ep>_ref_<code>)
  useEffect(() => {
    captureReferralCodeFromUrl();
    const target = readTelegramDramaLaunchTarget();
    if (!target?.dramaId) return;

    setActiveMiniTab('drama');

    const localMatch =
      catalogItems.find((d) => d.bookId === target.dramaId) ||
      watchHistory.find((h) => h.bookId === target.dramaId)?.drama ||
      null;
    if (localMatch) {
      setDeepLinkSpotlight({
        drama: localMatch,
        episode: target.episodeNumber,
        referralCode: target.referralCode,
      });
      if (!autoLaunchedDeepLinkRef.current && onWatchDrama) {
        autoLaunchedDeepLinkRef.current = true;
        onWatchDrama(localMatch, target.episodeNumber);
      }
      return;
    }

    let cancelled = false;
    setResolvingDeepLink(true);
    fetch(`/api/drama/resolve?bookId=${encodeURIComponent(target.dramaId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { ok?: boolean; drama?: DramaItem } | null) => {
        if (cancelled || !data?.ok || !data.drama) return;
        const resolved = data.drama;
        setDeepLinkSpotlight({
          drama: resolved,
          episode: target.episodeNumber,
          referralCode: target.referralCode,
        });
        if (!autoLaunchedDeepLinkRef.current && onWatchDrama) {
          autoLaunchedDeepLinkRef.current = true;
          onWatchDrama(resolved, target.episodeNumber);
        }
      })
      .catch(() => {
        // Ignore silent deep link fallback errors
      })
      .finally(() => {
        if (!cancelled) setResolvingDeepLink(false);
      });

    return () => {
      cancelled = true;
    };
  }, [catalogItems, watchHistory, onWatchDrama]);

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
        spinCostPoints: runtimeCfg.spinCostPoints || 1000,
        minClaimGramMicros: runtimeCfg.minClaimGramMicros || 5000000,
        minClaimGram: resolvedMinGram,
        minGramWithdraw: resolvedMinGram,
        gramClaimMethods: runtimeCfg.gramClaimMethods || ['telegram_wallet', 'ton_wallet'],
        referralSpinQualifySeconds: runtimeCfg.referralSpinQualifySeconds || 900,
        segments: runtimeCfg.segments || DEFAULT_SEGMENTS,
        botTokenConfigured: Boolean(runtimeCfg.botTokenConfigured),
        dbConnected: Boolean(runtimeCfg.dbConnected),
      });

      if (tgInitData && !telegramAuthAttemptedRef.current) {
        telegramAuthAttemptedRef.current = true;
        const startParam = (tgWebApp?.initDataUnsafe?.start_param || '').trim();
        const refCode = getPendingReferralCode() || startParam || undefined;
        const authRes = await authenticateTelegramMiniApp(
          tgInitData,
          refCode,
          authToken
        );
        applyTelegramAuthSession({
          user: authRes.user!,
          sessionToken: authRes.sessionToken,
          pointsBalance: authRes.wallet?.pointsBalance ?? null,
        });
        setWallet(authRes.wallet!);
        setAuthMode('telegram_webapp');
        if (authRes.firstLoginBonusAwarded && authRes.firstLoginBonusAwarded > 0) {
          pushToast(
            isId
              ? `Bonus login pertama +${authRes.firstLoginBonusAwarded.toLocaleString('id-ID')} poin masuk!`
              : `First login bonus +${authRes.firstLoginBonusAwarded.toLocaleString()} pts credited!`,
            'gold'
          );
        }
        return;
      }

      if (user || tgInitData) {
        const loadedWallet = await fetchTelegramWallet(authToken);
        setWallet(loadedWallet);
        setAuthMode(tgInitData ? 'telegram_webapp' : 'web_session');
      } else {
        setWallet(null);
        setAuthMode('guest');
      }
    } catch (err) {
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
    authToken,
    applyTelegramAuthSession,
    isId,
    pushToast,
    tgInitData,
    tgWebApp?.initDataUnsafe?.start_param,
    user,
  ]);

  useEffect(() => {
    if (tgWebApp) {
      try {
        tgWebApp.ready?.();
        tgWebApp.expand?.();
        tgWebApp.setHeaderColor?.('#090706');
        tgWebApp.setBackgroundColor?.('#090706');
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

  useEffect(() => {
    if (wallet?.displayName && !claimHolder) {
      setClaimHolder(wallet.displayName);
    }
  }, [wallet?.displayName, claimHolder]);

  useEffect(() => {
    if (!hadiahModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHadiahModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hadiahModalOpen]);

  const handleVerifyTelegramChannel = async () => {
    if (!wallet) {
      openAuthModal();
      return;
    }
    setVerifyingChannel(true);
    try {
      const res = await verifyTelegramChannelApi(authToken);
      if (res.wallet) {
        setWallet(res.wallet);
      }
      pushToast(
        isId
          ? `Terverifikasi! Kamu sudah bergabung di @${channelUsername}.`
          : `Verified! You are a member of @${channelUsername}.`,
        'gold'
      );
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

  const handleExchangeSpins = async () => {
    if (!wallet) {
      openAuthModal();
      return;
    }
    const count = Math.max(1, Math.floor(spinCountInput));
    const neededPts = count * spinCostPoints;
    if (wallet.pointsBalance < neededPts) {
      pushToast(
        isId
          ? `Poin tidak cukup. Butuh ${neededPts.toLocaleString('id-ID')} poin.`
          : `Insufficient points. Need ${neededPts.toLocaleString()} pts.`,
        'error'
      );
      return;
    }
    setExchanging(true);
    try {
      const res = await exchangePointsForSpinsApi(count, authToken);
      setWallet(res.wallet!);
      await refreshPointsBalance();
      pushToast(
        isId
          ? `Berhasil tukar ${(count * spinCostPoints).toLocaleString('id-ID')} poin menjadi ${count}x Tiket Spin!`
          : `Exchanged ${(count * spinCostPoints).toLocaleString()} pts for ${count}x Spin Ticket!`,
        'gold'
      );
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : isId
            ? 'Gagal menukar poin.'
            : 'Point exchange failed.',
        'error'
      );
    } finally {
      setExchanging(false);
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
          ? 'Tiket Spin habis. Tukarkan poin atau undang teman terlebih dahulu!'
          : 'No Spin Tickets left. Swap points or invite friends first!',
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
        const desiredMod = (360 - targetSliceCenter) % 360;
        const currentMod = ((wheelAngle % 360) + 360) % 360;
        let delta = desiredMod - currentMod;
        if (delta <= 0) delta += 360;
        const nextAngle = wheelAngle + 360 * 6 + delta;
        setWheelAngle(nextAngle);
      }

      const wonSpin = res.spin!;
      const updatedWallet = res.wallet!;
      const rewardType =
        wonSpin.rewardType ||
        (wonSpin.spinsAwarded && wonSpin.spinsAwarded > 0
          ? 'spin'
          : wonSpin.pointsAwarded && wonSpin.pointsAwarded > 0
            ? 'points'
            : wonSpin.gramMicros > 0
              ? 'gram'
              : 'retry');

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
        setLastSpinOutcome({
          label: wonSpin.segmentLabel,
          rewardType,
          gramAmount: wonSpin.gramAmount || 0,
          pointsAwarded: wonSpin.pointsAwarded || 0,
          spinsAwarded: wonSpin.spinsAwarded || 0,
          isWin: Boolean(wonSpin.isWin),
        });

        if (rewardType === 'points') {
          void refreshPointsBalance();
        }

        if (wonSpin.isWin) {
          pushToast(
            isId
              ? `Selamat! Kamu mendapatkan ${wonSpin.segmentLabel}!`
              : `Congrats! You won ${wonSpin.segmentLabel}!`,
            'gold'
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
    refreshPointsBalance,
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
          ? 'Tiket Spin habis. Tukar poin ke tiket Spin dulu!'
          : 'No Spin Tickets left. Swap points first!',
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

  const handleMiniAppTask = async (action: 'daily_checkin' | 'daily_social_share') => {
    if (!wallet) {
      openAuthModal();
      return;
    }
    setClaimingTask(action);
    try {
      if (action === 'daily_social_share') {
        const shareText = encodeURIComponent(
          isId
            ? 'Nonton drama pendek gratis & kumpulkan hadiah Token GRAM Telegram di LayarDrama!'
            : 'Watch free short dramas & earn Telegram GRAM Token rewards on LayarDrama!'
        );
        const refUrl = encodeURIComponent(getProductionReferralUrl(wallet.referralCode));
        const tgShareUrl = `https://t.me/share/url?url=${refUrl}&text=${shareText}`;
        if (tgWebApp?.openTelegramLink) {
          tgWebApp.openTelegramLink(tgShareUrl);
        }
      }
      const res = await claimMiniAppTaskApi(action, authToken);
      setWallet(res.wallet!);
      await refreshPointsBalance();
      pushToast(
        isId
          ? `Tugas selesai! +${(res.pointsAwarded || 500).toLocaleString('id-ID')} poin masuk.`
          : `Task completed! +${(res.pointsAwarded || 500).toLocaleString()} pts credited.`,
        'gold'
      );
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : isId
            ? 'Tugas sudah diklaim atau gagal diproses.'
            : 'Task already claimed or failed.',
        'error'
      );
    } finally {
      setClaimingTask(null);
    }
  };

  const handleManualBindReferral = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wallet) {
      openAuthModal();
      return;
    }
    const cleanCode = bindCodeInput.trim().toUpperCase();
    if (!cleanCode) return;
    setBindingRef(true);
    try {
      const res = await fetch('/api/referrals/bind', {
        method: 'POST',
        credentials: 'include',
        headers: getAuthHeaders({
          'Content-Type': 'application/json',
          'X-Requested-With': 'LayarDrama',
        }),
        body: JSON.stringify({ referralCode: cleanCode }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok || !data?.bound) {
        throw new Error(
          data?.reason ||
            data?.error ||
            (isId ? 'Kode referral tidak valid atau sudah terikat.' : 'Invalid or already bound code.')
        );
      }
      setBindCodeInput('');
      const refreshed = await fetchTelegramWallet(authToken);
      setWallet(refreshed);
      await refreshPointsBalance();
      pushToast(
        isId
          ? `Berhasil bind kode ${cleanCode}! +${(data.bindBonusAwarded || 200).toLocaleString('id-ID')} poin.`
          : `Bound code ${cleanCode}! +${(data.bindBonusAwarded || 200).toLocaleString()} pts.`,
        'gold'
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
    if (!wallet) return;
    const link = getProductionReferralUrl(wallet.referralCode);
    try {
      await navigator.clipboard.writeText(link);
      setCopiedRef(true);
      pushToast(
        isId ? 'Tautan referral LayarDrama disalin!' : 'LayarDrama referral link copied!',
        'gold'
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
        'gold'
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
          : `Minimum GRAM claim is ${minClaimGram} GRAM.`,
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
          ? 'Lengkapi alamat wallet/rekening tujuan dan nama penerima.'
          : 'Please complete wallet/account destination and holder name.',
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
          ? `Pengajuan klaim ${parsedGram} Token GRAM berhasil dikirim!`
          : `Claim request for ${parsedGram} GRAM Tokens submitted!`,
        'gold'
      );
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : isId
            ? 'Gagal mengajukan klaim Token GRAM.'
            : 'Failed to submit GRAM claim.',
        'error'
      );
    } finally {
      setSubmittingClaim(false);
    }
  };

  const maxAffordableSpins = wallet
    ? Math.max(1, Math.floor(wallet.pointsBalance / spinCostPoints))
    : 1;

  const telegramBotUrl = getTelegramMiniAppLink(wallet?.referralCode);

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

  const checkinDay = wallet?.checkinStreakDay ? ((wallet.checkinStreakDay - 1) % 7) + 1 : 1;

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
      id: 'tasks',
      label: isId ? 'Tugas & Poin' : 'Tasks & Pts',
      icon: <Gift className="w-4 h-4" />,
    },
    {
      id: 'spin',
      label: 'Spin GRAM',
      icon: <Gem className="w-4 h-4" />,
      badge: (wallet?.spinTickets ?? 0) > 0 ? `${wallet!.spinTickets}x` : undefined,
    },
    {
      id: 'referral',
      label: isId ? 'Undang & Profil' : 'Invite & Profile',
      icon: <Users className="w-4 h-4" />,
      badge:
        (wallet?.referralStats?.validSpinCount ?? 0) > 0
          ? String(wallet!.referralStats.validSpinCount)
          : undefined,
    },
  ];

  return (
    <div className="max-w-[1160px] mx-auto px-4 md:px-6 py-4 md:py-7 space-y-5">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBackToHome}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-xl bg-[#1C1612] border border-[#2D231C] text-xs font-semibold text-[#E5E0DA] hover:border-amber-500/40 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{isId ? 'Beranda' : 'Home'}</span>
          </button>
          <button
            type="button"
            onClick={onOpenRewards}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-xl bg-[#1C1612] border border-[#2D231C] text-xs font-semibold text-amber-300 hover:border-amber-500/40 transition-colors"
          >
            <Coins className="w-3.5 h-3.5" />
            <span>{isId ? 'Poin & Klaim Web' : 'Web Rewards'}</span>
          </button>
        </div>

        <a
          href={telegramBotUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-xl bg-sky-500/15 border border-sky-400/35 text-xs font-semibold text-sky-300 hover:bg-sky-500/25 transition-colors"
        >
          <Send className="w-3.5 h-3.5" />
          <span>@{botUsername}</span>
          <ExternalLink className="w-3 h-3 opacity-80" />
        </a>
      </div>

      {/* FreeDrama-styled Compact Hero & Account Sync Header (Single H1) */}
      <section className="relative overflow-hidden rounded-2xl border border-amber-500/25 bg-[#120D09]">
        <div className="absolute inset-0">
          <img
            src="/layardrama-spin-hero.jpg"
            alt="LayarDrama Spin Gram Mini App"
            className="w-full h-full object-cover opacity-25"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#090706] via-[#090706]/88 to-[#090706]/65" />
        </div>

        <div className="relative p-4 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-2 max-w-xl">
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-amber-500/15 border border-amber-500/30 text-[11px] font-semibold uppercase tracking-wider text-amber-300">
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                {inTelegramApp
                  ? isId
                    ? 'Terhubung via Telegram WebApp'
                    : 'Connected via Telegram WebApp'
                  : isId
                    ? 'FreeDrama Mode · Sinkron Web & Mini App'
                    : 'FreeDrama Mode · Web & Mini App Synced'}
              </span>
            </div>

            <h1 className="text-xl sm:text-2xl md:text-3xl font-extrabold tracking-tight text-white">
              LayarDrama Token GRAM Spin
            </h1>

            <p className="text-xs md:text-sm text-[#D1C9C0] leading-relaxed">
              {isId
                ? `Nonton drama pendek gratis, tukar ${spinCostPoints.toLocaleString('id-ID')} poin jadi 1x Tiket Spin, atau undang teman menonton min. ${referralSpinQualifyMinutes} menit (+1 Spin) untuk menangkan hingga 1 GRAM Telegram.`
                : `Watch free short dramas, swap ${spinCostPoints.toLocaleString()} pts for 1x Spin Ticket, or invite friends to watch ${referralSpinQualifyMinutes}+ min (+1 Spin) and win up to 1 Telegram GRAM.`}
            </p>
          </div>

          <div className="shrink-0 rounded-xl bg-[#18120E]/92 border border-[#2F241D] p-3.5 min-w-[235px]">
            {loading ? (
              <div className="flex items-center gap-2 text-xs text-amber-300">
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
                <p className="text-[11px] text-[#A99F94]">
                  {wallet.telegramLinked && wallet.telegramUsername
                    ? `Telegram @${wallet.telegramUsername}`
                    : wallet.telegramLinked
                      ? `Telegram ID ${wallet.telegramId}`
                      : authMode === 'web_session'
                        ? isId
                          ? 'Akun Web Terhubung · Saldo Sinkron'
                          : 'Web Account Connected · Synced'
                        : 'Synced'}
                </p>
                <div className="pt-1 flex items-center gap-2">
                  <span className="text-[11px] font-mono text-amber-300 bg-amber-500/10 border border-amber-500/25 px-2 py-0.5 rounded">
                    REF: {wallet.referralCode}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyReferral()}
                    className="inline-flex items-center gap-1 text-[11px] text-[#E5E0DA] hover:text-amber-300"
                  >
                    {copiedRef ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedRef ? (isId ? 'Disalin' : 'Copied') : (isId ? 'Salin' : 'Copy')}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-xs text-[#D1C9C0]">
                  {isId
                    ? 'Masuk untuk bonus +10.000 poin & klaim token GRAM.'
                    : 'Sign in for +10,000 pts bonus & GRAM rewards.'}
                </p>
                <button
                  type="button"
                  onClick={() => openAuthModal()}
                  className="w-full min-h-[40px] py-2 px-3 rounded-lg bg-gradient-to-r from-amber-500 to-yellow-500 text-xs font-bold text-black hover:brightness-110 transition-all"
                >
                  {isId ? 'Masuk / Daftar (+10.000 Poin)' : 'Sign In / Register (+10,000 Pts)'}
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {authError && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span>{authError}</span>
          <button
            type="button"
            onClick={() => void loadRuntimeAndWallet()}
            className="px-2.5 py-1 rounded bg-rose-500/20 border border-rose-400/30 font-semibold hover:bg-rose-500/30"
          >
            {isId ? 'Coba Lagi' : 'Retry'}
          </button>
        </div>
      )}

      {/* 3 Live Balance Cards */}
      <section className="grid grid-cols-3 gap-2.5 sm:gap-3.5">
        <div className="rounded-xl border border-[#2C221B] bg-[#140F0C] p-3 sm:p-4 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] sm:text-[11px] uppercase tracking-wider text-[#9E9488] font-semibold truncate">
              {isId ? 'Poin' : 'Points'}
            </p>
            <p className="mt-1 text-base sm:text-2xl font-extrabold text-amber-400 tabular-nums truncate">
              {(wallet?.pointsBalance ?? 0).toLocaleString(isId ? 'id-ID' : 'en-US')}
            </p>
          </div>
          <div className="hidden sm:flex w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 items-center justify-center text-amber-400 shrink-0">
            <Coins className="w-4 h-4" />
          </div>
        </div>

        <div className="rounded-xl border border-[#2C221B] bg-[#140F0C] p-3 sm:p-4 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] sm:text-[11px] uppercase tracking-wider text-[#9E9488] font-semibold truncate">
              {isId ? 'Tiket Spin' : 'Spin'}
            </p>
            <p className="mt-1 text-base sm:text-2xl font-extrabold text-sky-400 tabular-nums">
              {wallet?.spinTickets ?? 0}x
            </p>
          </div>
          <div className="hidden sm:flex w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/30 items-center justify-center text-sky-400 shrink-0">
            <Ticket className="w-4 h-4" />
          </div>
        </div>

        <div className="rounded-xl border border-amber-500/30 bg-gradient-to-br from-[#1C140B] to-[#120D09] p-3 sm:p-4 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[10px] sm:text-[11px] uppercase tracking-wider text-amber-200/80 font-semibold truncate">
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

      {/* FreeDrama.ai Segmented Navigation Tabs */}
      <nav
        aria-label={isId ? 'Navigasi Mini App Telegram' : 'Telegram Mini App Navigation'}
        className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-1.5 rounded-2xl bg-[#130E0B] border border-[#2C221B]"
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
                  ? 'bg-gradient-to-r from-[#E11D48] to-amber-500 text-white shadow-md'
                  : 'text-[#CFC6BC] hover:bg-[#1E1712] hover:text-white'
              }`}
            >
              {tab.icon}
              <span className="truncate">{tab.label}</span>
              {tab.badge && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-extrabold tabular-nums ${
                    active ? 'bg-black/25 text-white' : 'bg-white/10 text-amber-300'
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
            <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-4 flex items-center gap-2.5 text-xs text-sky-200">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>
                {isId
                  ? 'Membuka drama dari tautan Telegram...'
                  : 'Opening drama from Telegram deep link...'}
              </span>
            </div>
          )}

          {deepLinkSpotlight && (
            <section className="rounded-2xl border border-sky-400/35 bg-gradient-to-r from-[#131924] via-[#171216] to-[#1D140E] p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-16 h-24 rounded-xl overflow-hidden bg-[#1D1612] border border-white/10 shrink-0">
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
                      <Film className="w-6 h-6 text-amber-300" />
                    </div>
                  )}
                </div>
                <div className="min-w-0 space-y-1">
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-sky-300">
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
                  <p className="text-xs text-[#C8C2BA] line-clamp-2">
                    {deepLinkSpotlight.drama.description || deepLinkSpotlight.drama.provider}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() =>
                    onWatchDrama?.(
                      deepLinkSpotlight.drama,
                      deepLinkSpotlight.episode
                    )
                  }
                  className="flex-1 sm:flex-initial min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#E11D48] to-amber-500 text-white text-xs font-extrabold shadow-lg hover:brightness-110 transition-all"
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

          {/* Watch-to-Earn Mini Progress Banner */}
          <section className="rounded-2xl border border-[#2C221B] bg-[#140F0C] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1.5 flex-1">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-white flex items-center gap-1.5">
                  <Flame className="w-4 h-4 text-rose-400" />
                  <span>
                    {isId
                      ? 'Misi Nonton Harian (Watch-to-Earn)'
                      : 'Daily Watch-to-Earn Progress'}
                  </span>
                </span>
                <span className="font-bold text-amber-300 tabular-nums">
                  {todayWatchMinutes} / {maxWatchMinutes} {isId ? 'mnt' : 'min'}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-rose-500 to-amber-400 transition-all"
                  style={{ width: `${Math.max(4, watchProgressPct)}%` }}
                />
              </div>
              <p className="text-[11px] text-[#9E9488]">
                {isId
                  ? 'Nonton video aktif di player untuk mengumpulkan poin otomatis & membuka milestone harian.'
                  : 'Watch active video in the player to collect points automatically and unlock daily milestones.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveMiniTab('tasks')}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#1F1813] border border-[#342820] text-xs font-bold text-amber-300 hover:border-amber-500/40 shrink-0"
            >
              {isId ? 'Lihat Tugas & Poin' : 'View Tasks'}
            </button>
          </section>

          {/* Lanjut Nonton (Continue Watching) */}
          {watchHistory.length > 0 && (
            <section className="rounded-2xl border border-[#2C221B] bg-[#140F0C] p-4 sm:p-5 space-y-3">
              <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                <PlayCircle className="w-4 h-4 text-amber-400" />
                <span>{isId ? 'Lanjut Nonton' : 'Continue Watching'}</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {watchHistory.slice(0, 6).map((entry) => (
                  <div
                    key={`${entry.provider}:${entry.bookId}`}
                    className="rounded-xl bg-[#1A130F] border border-[#2D221B] p-3 flex items-center gap-3"
                  >
                    <div className="w-14 aspect-[2/3] rounded-lg overflow-hidden bg-[#0E0A08] shrink-0">
                      {entry.cover ? (
                        <img
                          src={toBrowserPosterUrl(entry.cover, entry.provider, {
                            bookId: entry.bookId,
                          })}
                          alt={entry.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <Film className="w-4 h-4 text-[#71717A]" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <p className="text-xs font-bold text-white truncate">
                        {entry.title}
                      </p>
                      <p className="text-[11px] text-[#A99F94] tabular-nums">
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
                          className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#E11D48] hover:bg-[#F43F5E] text-white text-[11px] font-bold"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          <span>{isId ? 'Tonton & Klaim' : 'Watch & Earn'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleShareDramaLink(entry.drama, entry.episode || 1)}
                          aria-label={isId ? 'Salin link film' : 'Copy film link'}
                          className="min-h-[34px] px-2 py-1 rounded-lg bg-[#241C16] border border-[#362920] text-[#E5E0DA] hover:text-amber-300"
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
          <section className="rounded-2xl border border-[#2C221B] bg-[#140F0C] p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                <Film className="w-4 h-4 text-rose-400" />
                <span>{isId ? 'Drama Pendek Populer' : 'Popular Short Dramas'}</span>
              </h2>
              <button
                type="button"
                onClick={onBackToHome}
                className="text-xs font-semibold text-amber-300 hover:underline"
              >
                {isId ? 'Jelajahi Katalog Lengkap' : 'Browse Full Catalog'}
              </button>
            </div>

            {popularMiniDramas.length === 0 ? (
              <p className="text-xs text-[#9E9488] py-4">
                {isId
                  ? 'Buka halaman Beranda untuk memuat katalog drama terbaru.'
                  : 'Open Home to load the latest drama catalog.'}
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {popularMiniDramas.map((item) => (
                  <div
                    key={`${item.provider}:${item.bookId}`}
                    className="rounded-xl bg-[#1A130F] border border-[#2D221B] overflow-hidden flex flex-col"
                  >
                    <div className="aspect-[2/3] bg-[#0D0A08] relative">
                      {item.cover ? (
                        <img
                          src={toBrowserPosterUrl(item.cover, item.provider, {
                            bookId: item.bookId,
                          })}
                          alt={item.title}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <Film className="w-6 h-6 text-[#52525B]" />
                        </div>
                      )}
                      <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-semibold text-amber-300">
                        {item.chapterCount || 1} Ep
                      </span>
                    </div>
                    <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                      <p className="text-xs font-bold text-white line-clamp-2 leading-snug">
                        {item.title}
                      </p>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onWatchDrama?.(item, 1)}
                          className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-[#E11D48] hover:bg-[#F43F5E] text-white text-[11px] font-bold"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          <span>{isId ? 'Tonton' : 'Watch'}</span>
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
                          className="min-h-[36px] px-2 inline-flex items-center justify-center rounded-lg bg-sky-500/15 border border-sky-400/35 text-sky-300"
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

      {/* TAB 2: TUGAS & POIN (FREEDRAMA MISSIONS + WATCH-TO-EARN + BIND CODE) */}
      {activeMiniTab === 'tasks' && (
        <div className="space-y-5">
          {/* Daily Watch-to-Earn Progress */}
          <section className="rounded-2xl border border-[#2C221B] bg-[#140F0C] p-5 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <PlayCircle className="w-4 h-4 text-rose-400" />
                  <span>
                    {isId ? 'Misi Nonton Drama (Watch-to-Earn)' : 'Watch-to-Earn Missions'}
                  </span>
                </h2>
                <p className="text-xs text-[#9E9488] mt-0.5">
                  {isId
                    ? `Durasi nonton aktif hari ini: ${todayWatchMinutes} / ${maxWatchMinutes} menit (reset 00.00 WIB)`
                    : `Active watch duration today: ${todayWatchMinutes} / ${maxWatchMinutes} min (resets 17:00 UTC)`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveMiniTab('drama')}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#E11D48] to-amber-500 text-white text-xs font-extrabold shadow"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{isId ? 'Tonton & Klaim' : 'Watch & Claim'}</span>
              </button>
            </div>

            <div className="w-full h-2.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-rose-500 to-amber-400 transition-all"
                style={{ width: `${Math.max(4, watchProgressPct)}%` }}
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
              {[
                { min: 5, pts: 150 },
                { min: 15, pts: 400 },
                { min: 30, pts: 800 },
                { min: 60, pts: 1500 },
              ].map((m) => {
                const done = todayWatchMinutes >= m.min;
                return (
                  <div
                    key={m.min}
                    className={`rounded-xl p-3 border text-xs ${
                      done
                        ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-200'
                        : 'bg-[#1A130F] border-[#2D221B] text-[#D7CFC7]'
                    }`}
                  >
                    <p className="font-bold tabular-nums">
                      {m.min} {isId ? 'Menit' : 'Min'}
                    </p>
                    <p className="text-[11px] font-extrabold text-amber-300 tabular-nums mt-0.5">
                      +{m.pts.toLocaleString(isId ? 'id-ID' : 'en-US')} {isId ? 'Poin' : 'Pts'}
                    </p>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 7-Day Daily Check-in Streak */}
          <section className="rounded-2xl border border-[#2C221B] bg-[#140F0C] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Gift className="w-4 h-4 text-amber-400" />
                  <span>{isId ? 'Check-in Harian (Streak 7 Hari)' : '7-Day Check-in Streak'}</span>
                </h2>
                <p className="text-xs text-[#9E9488]">
                  {isId
                    ? 'Hari 1–6: +500 poin · Hari 7: +2.000 poin (reset 00.00 WIB)'
                    : 'Days 1–6: +500 pts · Day 7: +2,000 pts (resets 17:00 UTC)'}
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-[#1F1813] border border-[#342820] text-xs font-bold text-amber-300 tabular-nums">
                Streak {wallet?.checkinStreakDay ?? 0} {isId ? 'Hari' : 'Days'}
              </span>
            </div>

            <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
              {[1, 2, 3, 4, 5, 6, 7].map((dayNum) => {
                const isToday = dayNum === checkinDay;
                const pts = dayNum === 7 ? 2000 : 500;
                return (
                  <div
                    key={dayNum}
                    className={`rounded-xl py-2.5 px-1 border text-center space-y-1 ${
                      isToday
                        ? 'bg-[#E11D48]/90 border-rose-300/60 text-white'
                        : 'bg-[#1A130F] border-[#2D221B] text-[#D7CFC7]'
                    }`}
                  >
                    <p className="text-[10px] font-semibold">
                      {isId ? `H-${dayNum}` : `D${dayNum}`}
                    </p>
                    <p className="text-[11px] font-extrabold text-amber-300 tabular-nums">
                      +{pts.toLocaleString()}
                    </p>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              disabled={claimingTask !== null || Boolean(wallet?.dailyCheckinClaimedToday)}
              onClick={() => void handleMiniAppTask('daily_checkin')}
              className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-extrabold text-xs sm:text-sm disabled:opacity-50 transition-colors"
            >
              {wallet?.dailyCheckinClaimedToday
                ? isId
                  ? 'Check-in Hari Ini Sudah Diklaim'
                  : 'Checked In Today'
                : claimingTask === 'daily_checkin'
                  ? '...'
                  : isId
                    ? `Klaim Check-in Hari Ini (+${checkinDay === 7 ? '2.000' : '500'} Poin)`
                    : `Claim Daily Check-in (+${checkinDay === 7 ? '2,000' : '500'} Pts)`}
            </button>
          </section>

          {/* Daily Social Share + First Login + Manual Bind Referral */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <section className="rounded-2xl border border-[#2C221B] bg-[#140F0C] p-5 space-y-3">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Share2 className="w-4 h-4 text-emerald-400" />
                <span>{isId ? 'Tugas Harian & Bonus Akun' : 'Daily Tasks & Account Bonus'}</span>
              </h2>

              <div className="rounded-xl bg-[#1A130F] border border-[#2D221B] p-3.5 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-white">
                    {isId ? 'Share Link Film / Referral' : 'Daily Social Share'}
                  </p>
                  <p className="text-[11px] text-[#9E9488]">
                    {isId
                      ? '+500 poin / hari (reset 00.00 WIB)'
                      : '+500 pts / day (resets 17:00 UTC)'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={claimingTask !== null || Boolean(wallet?.dailySocialShareClaimedToday)}
                  onClick={() => void handleMiniAppTask('daily_social_share')}
                  className="shrink-0 min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500 text-black text-xs font-bold disabled:opacity-50"
                >
                  <Share2 className="w-3 h-3" />
                  <span>
                    {wallet?.dailySocialShareClaimedToday
                      ? isId
                        ? 'Sudah'
                        : 'Claimed'
                      : claimingTask === 'daily_social_share'
                        ? '...'
                        : '+500'}
                  </span>
                </button>
              </div>

              <div className="rounded-xl bg-[#1A130F] border border-[#2D221B] p-3.5 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-white">
                    {isId ? `Gabung Channel Telegram (@${channelUsername})` : `Join Telegram Channel (@${channelUsername})`}
                  </p>
                  <p className="text-[11px] text-[#9E9488]">
                    {wallet?.telegramChannelJoined
                      ? isId
                        ? 'Terverifikasi · Akun siap klaim token GRAM'
                        : 'Verified · Ready to withdraw GRAM tokens'
                      : isId
                        ? 'Wajib gabung & verifikasi via bot untuk membuka klaim GRAM'
                        : 'Required to unlock GRAM token withdrawals'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <a
                    href={channelUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500/15 border border-sky-400/35 text-sky-300 text-[11px] font-bold"
                  >
                    <Send className="w-3 h-3" />
                    <span>{isId ? 'Gabung' : 'Join'}</span>
                  </a>
                  <button
                    type="button"
                    disabled={verifyingChannel || Boolean(wallet?.telegramChannelJoined)}
                    onClick={() => void handleVerifyTelegramChannel()}
                    className={`min-h-[36px] px-2.5 py-1.5 rounded-lg text-[11px] font-bold disabled:opacity-70 ${
                      wallet?.telegramChannelJoined
                        ? 'bg-emerald-500/15 border border-emerald-500/35 text-emerald-300'
                        : 'bg-amber-500 text-black hover:bg-amber-400'
                    }`}
                  >
                    {verifyingChannel
                      ? '...'
                      : wallet?.telegramChannelJoined
                        ? isId
                          ? 'Terverifikasi'
                          : 'Verified'
                        : isId
                          ? 'Verifikasi'
                          : 'Verify'}
                  </button>
                </div>
              </div>

              <div className="rounded-xl bg-[#1A130F] border border-[#2D221B] p-3.5 flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-white">
                    {isId ? 'Bonus Login Pertama' : 'First Login Bonus'}
                  </p>
                  <p className="text-[11px] text-[#9E9488]">
                    {isId
                      ? 'Otomatis +10.000 poin saat akun pertama kali masuk'
                      : 'Automatic +10,000 pts upon first sign-in'}
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-[11px] font-bold text-amber-300 tabular-nums shrink-0">
                  +10.000
                </span>
              </div>
            </section>

            {/* Manual Bind Referral (+200 Points) */}
            <section className="rounded-2xl border border-[#2C221B] bg-[#140F0C] p-5 space-y-3">
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Link2 className="w-4 h-4 text-sky-400" />
                <span>{isId ? 'Ikat Kode Referral (+200 Poin)' : 'Bind Referral Code (+200 Pts)'}</span>
              </h2>

              {wallet?.hasReferrer ? (
                <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-4 flex items-center gap-2.5 text-xs text-emerald-200">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    {isId
                      ? `Akun sudah terhubung ke kode ${wallet.referredByCode || 'pengundang'} (+200 poin).`
                      : `Bound to inviter code ${wallet.referredByCode || ''} (+200 pts).`}
                  </span>
                </div>
              ) : (
                <form onSubmit={(e) => void handleManualBindReferral(e)} className="space-y-3">
                  <p className="text-xs text-[#9E9488]">
                    {isId
                      ? 'Masukkan kode referral teman (misalnya LDXXXXXXXX) satu kali untuk mendapatkan bonus +200 poin.'
                      : 'Enter an inviter referral code once to receive +200 bonus points.'}
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={bindCodeInput}
                      onChange={(e) => setBindCodeInput(e.target.value.toUpperCase())}
                      placeholder="LDXXXXXXXX"
                      maxLength={20}
                      className="flex-1 min-w-0 min-h-[42px] px-3 py-2 rounded-lg bg-[#0D0A08] border border-[#322720] text-xs font-mono text-white uppercase focus:outline-none focus:border-amber-500"
                    />
                    <button
                      type="submit"
                      disabled={bindingRef || !bindCodeInput.trim()}
                      className="min-h-[42px] px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-black text-xs font-extrabold disabled:opacity-50 shrink-0"
                    >
                      {bindingRef ? '...' : 'Bind +200'}
                    </button>
                  </div>
                </form>
              )}
            </section>
          </div>
        </div>
      )}

      {/* TAB 3: LAYAR PUTAR (DARK PURPLE-NEON PUTAR 3x3 GRID & RODA + SWAP + KLAIM GRAM) */}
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
                      ? 'Menangkan Token GRAM, +1 Putaran gratis, dan bonus Poin.'
                      : 'Win GRAM Tokens, +1 Free Spin, and bonus Points.'}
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

              {/* Compact Balance & +1 Spin Bonus Progress Bar */}
              <div className="w-full rounded-xl bg-[#0B0517]/90 border border-violet-500/30 p-3 space-y-2.5">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-lg bg-[#160B2B] border border-violet-500/25 px-2 py-1.5">
                    <p className="text-[10px] uppercase tracking-wider text-violet-300/80">
                      {isId ? 'Poin' : 'Points'}
                    </p>
                    <p className="text-xs sm:text-sm font-extrabold text-amber-300 tabular-nums">
                      {(wallet?.pointsBalance ?? 0).toLocaleString(isId ? 'id-ID' : 'en-US')}
                    </p>
                  </div>
                  <div className="rounded-lg bg-[#160B2B] border border-fuchsia-500/30 px-2 py-1.5">
                    <p className="text-[10px] uppercase tracking-wider text-fuchsia-200/85">
                      {isId ? 'Tiket Spin' : 'Spin'}
                    </p>
                    <p className="text-xs sm:text-sm font-extrabold text-fuchsia-300 tabular-nums">
                      {wallet?.spinTickets ?? 0}x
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

                {(() => {
                  const pts = wallet?.pointsBalance ?? 0;
                  const readySpins = Math.floor(pts / spinCostPoints);
                  const pctToNext =
                    readySpins > 0
                      ? 100
                      : Math.min(100, Math.round((pts / Math.max(1, spinCostPoints)) * 100));
                  return (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-violet-200/90 font-semibold">
                          {isId
                            ? `Progres +1 Bonus Spin (${spinCostPoints.toLocaleString('id-ID')} poin atau referral ${referralSpinQualifyMinutes} mnt)`
                            : `+1 Bonus Spin progress (${spinCostPoints.toLocaleString()} pts or ${referralSpinQualifyMinutes}m referral)`}
                        </span>
                        <span className="font-bold text-fuchsia-300 tabular-nums">
                          {readySpins > 0
                            ? isId
                              ? `Siap tukar ${readySpins}x`
                              : `${readySpins}x ready`
                            : `${pctToNext}%`}
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-violet-950/90 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-violet-500 via-fuchsia-500 to-amber-400 transition-all"
                          style={{ width: `${Math.max(5, pctToNext)}%` }}
                        />
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Mode 1: Putar 3x3 Neon Prize Grid */}
              {spinMode === 'grid' ? (
                <div className="w-full max-w-[360px] grid grid-cols-3 gap-2.5 p-3 rounded-2xl bg-[#0A0416] border border-violet-500/35 shadow-[inset_0_0_30px_rgba(139,92,246,0.2)]">
                  {GRID_RING_POSITIONS.map((segIdx, cellIdx) => {
                    if (segIdx === -1) {
                      return (
                        <button
                          key={`center-${cellIdx}`}
                          type="button"
                          onClick={() => void handleSpinWheel()}
                          disabled={spinning}
                          className="aspect-square rounded-2xl bg-gradient-to-br from-fuchsia-600 via-violet-600 to-indigo-700 border-2 border-fuchsia-300/75 shadow-[0_0_24px_rgba(217,70,239,0.5)] flex flex-col items-center justify-center gap-1 p-2 text-center hover:brightness-110 active:scale-95 disabled:opacity-65 transition-all"
                        >
                          {spinning ? (
                            <Loader2 className="w-6 h-6 text-white animate-spin" />
                          ) : (
                            <RotateCw className="w-5 h-5 text-white" />
                          )}
                          <span className="text-xs font-black tracking-wider text-white uppercase">
                            {spinning ? '...' : 'PUTAR'}
                          </span>
                          <span className="text-[10px] font-bold text-amber-200 tabular-nums">
                            {wallet?.spinTickets ?? 0}x
                          </span>
                        </button>
                      );
                    }

                    const seg = segments[segIdx] || segments[0];
                    const isActive = highlightedTileIdx === segIdx;
                    const rType =
                      seg?.rewardType ||
                      (seg?.spinsReward
                        ? 'spin'
                        : seg?.pointsReward
                          ? 'points'
                          : seg?.gramMicros > 0
                            ? 'gram'
                            : 'retry');
                    return (
                      <div
                        key={seg?.id || `tile-${cellIdx}`}
                        className={`aspect-square rounded-2xl p-2 border flex flex-col items-center justify-center text-center gap-1 transition-all duration-150 ${
                          isActive
                            ? 'bg-gradient-to-br from-fuchsia-600/45 to-violet-700/55 border-amber-300 ring-2 ring-amber-300/80 shadow-[0_0_22px_rgba(251,191,36,0.5)] scale-[1.03]'
                            : 'bg-[#170D2D] border-violet-500/30'
                        }`}
                      >
                        <div
                          className={`w-7 h-7 rounded-lg flex items-center justify-center ${
                            rType === 'gram'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : rType === 'spin'
                                ? 'bg-fuchsia-500/20 text-fuchsia-300'
                                : rType === 'points'
                                  ? 'bg-amber-500/20 text-amber-300'
                                  : 'bg-slate-500/20 text-slate-300'
                          }`}
                        >
                          {rType === 'gram' ? (
                            <Gem className="w-4 h-4" />
                          ) : rType === 'spin' ? (
                            <Ticket className="w-4 h-4" />
                          ) : rType === 'points' ? (
                            <Coins className="w-4 h-4" />
                          ) : (
                            <RotateCw className="w-3.5 h-3.5" />
                          )}
                        </div>
                        <span className="text-[11px] font-extrabold text-white leading-tight line-clamp-2 tabular-nums">
                          {seg?.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                /* Mode 2: Roda Melingkar 8 Segmen */
                <div className="relative w-[290px] h-[290px] sm:w-[340px] sm:h-[340px] my-1 select-none">
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center">
                    <div className="w-0 h-0 border-l-[12px] border-l-transparent border-r-[12px] border-r-transparent border-t-[22px] border-t-fuchsia-400 drop-shadow-[0_2px_8px_rgba(232,121,249,0.9)]" />
                  </div>

                  <div className="w-full h-full rounded-full p-2 bg-gradient-to-b from-fuchsia-400 via-violet-600 to-purple-950 shadow-[0_0_45px_rgba(192,132,252,0.3)]">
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
                        {segments.map((seg, idx) => {
                          const sliceDeg = 360 / segments.length;
                          const startAngle = idx * sliceDeg;
                          const endAngle = startAngle + sliceDeg;
                          const midAngle = startAngle + sliceDeg / 2;
                          const textPos = polarToCartesian(160, 160, 102, midAngle);
                          const isJackpot = seg.gramMicros >= 500000;
                          return (
                            <g key={seg.id}>
                              <path
                                d={describeWheelSlice(160, 160, 158, startAngle, endAngle)}
                                fill={seg.color || (idx % 2 === 0 ? '#1E1B4B' : '#3B0764')}
                                stroke="#A855F7"
                                strokeWidth="1.5"
                              />
                              <text
                                x={textPos.x}
                                y={textPos.y}
                                fill={
                                  seg.rewardType === 'retry'
                                    ? '#CBD5E1'
                                    : isJackpot
                                      ? '#FDE047'
                                      : '#F5F3FF'
                                }
                                fontSize="9.8"
                                fontWeight="800"
                                textAnchor="middle"
                                dominantBaseline="middle"
                                transform={`rotate(${midAngle - 90}, ${textPos.x}, ${textPos.y})`}
                              >
                                {seg.label}
                              </text>
                            </g>
                          );
                        })}
                        <circle cx="160" cy="160" r="30" fill="#120624" stroke="#E879F9" strokeWidth="3" />
                      </svg>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleSpinWheel()}
                    disabled={spinning}
                    className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-10 w-16 h-16 rounded-full bg-gradient-to-b from-fuchsia-400 via-violet-600 to-purple-900 text-white font-black text-[11px] tracking-wider shadow-lg border-2 border-fuchsia-200 hover:scale-105 active:scale-95 disabled:opacity-60 transition-transform"
                  >
                    {spinning ? '...' : 'PUTAR'}
                  </button>
                </div>
              )}

              {/* Bottom Action Bar: PUTAR + OTOMATIS + Hadiah */}
              <div className="w-full flex flex-wrap sm:flex-nowrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleSpinWheel()}
                  disabled={spinning || (wallet !== null && wallet.spinTickets <= 0)}
                  className="flex-1 min-w-[160px] min-h-[46px] py-2.5 px-5 rounded-xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-pink-600 text-white font-black text-sm tracking-wide shadow-[0_0_25px_rgba(217,70,239,0.45)] hover:brightness-110 disabled:opacity-50 transition-all flex items-center justify-center gap-2"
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
                      ? 'bg-amber-400 text-[#09090B] border-amber-300 shadow-[0_0_18px_rgba(251,191,36,0.45)]'
                      : 'bg-[#1B0E33] border-violet-500/40 text-violet-100 hover:border-fuchsia-400'
                  }`}
                >
                  <Repeat className={`w-3.5 h-3.5 ${autoSpinActive ? 'animate-spin' : ''}`} />
                  <span>OTOMATIS</span>
                </button>

                <button
                  type="button"
                  onClick={() => setHadiahModalOpen(true)}
                  className="min-h-[46px] px-4 py-2.5 rounded-xl bg-[#1B0E33] border border-violet-500/40 text-violet-100 hover:border-amber-400 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Info className="w-3.5 h-3.5 text-amber-300" />
                  <span>{isId ? 'Hadiah' : 'Prizes'}</span>
                </button>
              </div>

              {lastSpinOutcome && (
                <div
                  className={`w-full rounded-xl border p-3.5 text-center ${
                    lastSpinOutcome.isWin
                      ? 'border-emerald-400/45 bg-emerald-500/12 text-emerald-200'
                      : 'border-violet-500/30 bg-[#140A26] text-violet-200'
                  }`}
                >
                  <p className="text-sm font-bold">
                    {lastSpinOutcome.isWin
                      ? isId
                        ? `Hadiah Masuk: ${lastSpinOutcome.label}!`
                        : `Prize Won: ${lastSpinOutcome.label}!`
                      : isId
                        ? 'Hasil Putaran: Coba Lagi'
                        : 'Spin Result: Try Again'}
                  </p>
                </div>
              )}
            </section>

            {/* Right: Swap Points to Spin + Join Telegram Channel Verification */}
            <div className="lg:col-span-5 space-y-5">
              <section className="rounded-2xl border border-violet-500/30 bg-[#140B24] p-5 space-y-4">
                <div>
                  <h2 className="text-base font-bold text-white flex items-center gap-2">
                    <Ticket className="w-4 h-4 text-fuchsia-400" />
                    <span>{isId ? 'Tukar Poin ke Tiket Spin' : 'Swap Points for Spins'}</span>
                  </h2>
                  <p className="text-xs text-violet-200/75 mt-0.5">
                    {isId
                      ? `Tarif tetap: ${spinCostPoints.toLocaleString('id-ID')} poin = 1x Tiket Spin.`
                      : `Rate: ${spinCostPoints.toLocaleString()} points = 1x Spin Ticket.`}
                  </p>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  {[1, 3, 5, 10].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setSpinCountInput(preset)}
                      className={`min-h-[40px] py-2 rounded-lg text-xs font-bold border transition-colors ${
                        spinCountInput === preset
                          ? 'bg-fuchsia-500 text-white border-fuchsia-400'
                          : 'bg-[#1C1031] text-violet-100 border-violet-500/30 hover:border-fuchsia-400'
                      }`}
                    >
                      {preset}x
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={spinCountInput}
                    onChange={(e) =>
                      setSpinCountInput(Math.max(1, Math.min(100, Math.floor(Number(e.target.value) || 1))))
                    }
                    className="w-24 min-h-[40px] px-3 py-2 rounded-lg bg-[#0A0514] border border-violet-500/35 text-sm font-bold text-white tabular-nums focus:outline-none focus:border-fuchsia-400"
                  />
                  <button
                    type="button"
                    onClick={() => setSpinCountInput(Math.min(100, maxAffordableSpins))}
                    className="min-h-[40px] px-3 py-2 rounded-lg bg-[#1C1031] border border-violet-500/30 text-xs font-semibold text-amber-300 hover:border-amber-400/50"
                  >
                    Max ({Math.min(100, maxAffordableSpins)}x)
                  </button>
                  <div className="flex-1 text-right text-xs text-violet-200/80 tabular-nums">
                    {(spinCountInput * spinCostPoints).toLocaleString(isId ? 'id-ID' : 'en-US')}{' '}
                    {isId ? 'poin' : 'pts'}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleExchangeSpins()}
                  disabled={exchanging}
                  className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-600 hover:brightness-110 text-white font-bold text-xs md:text-sm disabled:opacity-60 transition-all flex items-center justify-center gap-2"
                >
                  {exchanging && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {isId
                      ? `Tukar ${(spinCountInput * spinCostPoints).toLocaleString('id-ID')} Poin → ${spinCountInput}x Spin`
                      : `Swap ${(spinCountInput * spinCostPoints).toLocaleString()} Pts → ${spinCountInput}x Spin`}
                  </span>
                </button>
              </section>

              {/* Join Official Telegram Channel Card */}
              <section className="rounded-2xl border border-sky-500/30 bg-[#0E1525] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-sky-300 flex items-center gap-1.5">
                    <Send className="w-3.5 h-3.5" />
                    <span>
                      {isId
                        ? `Wajib Gabung Channel @${channelUsername}`
                        : `Join Official Channel @${channelUsername}`}
                    </span>
                  </p>
                  {wallet?.telegramChannelJoined && (
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-bold text-emerald-300">
                      {isId ? 'Terverifikasi' : 'Verified'}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[#C8C2BA] leading-relaxed">
                  {isId
                    ? `Gabung ke channel Telegram resmi (@${channelUsername}) lalu tekan Verifikasi untuk membuka penarikan Token GRAM (minimal ${minClaimGram} GRAM).`
                    : `Join our official Telegram channel (@${channelUsername}) and click Verify to unlock GRAM Token withdrawals (minimum ${minClaimGram} GRAM).`}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={channelUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-500/15 border border-sky-400/35 text-xs font-bold text-sky-200 hover:bg-sky-500/25"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{isId ? 'Buka Channel Telegram' : 'Open Telegram Channel'}</span>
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
                          ? 'Keanggotaan Terverifikasi'
                          : 'Membership Verified'
                        : isId
                          ? 'Verifikasi Gabung'
                          : 'Verify Membership'}
                    </span>
                  </button>
                </div>
              </section>

              {/* Quick Invite Shortcut Card */}
              <section className="rounded-2xl border border-violet-500/25 bg-[#120A21] p-4 space-y-2.5">
                <p className="text-xs font-bold text-violet-300">
                  {isId ? 'Cara Cepat Dapat +1 Spin Gratis' : 'Fast Way to Earn +1 Free Spin'}
                </p>
                <p className="text-[11px] text-[#C8C2BA] leading-relaxed">
                  {isId
                    ? `Setiap teman yang menonton minimal ${referralSpinQualifyMinutes} menit lewat link referral Anda otomatis memberi +1 Tiket Spin.`
                    : `Each friend watching ${referralSpinQualifyMinutes}+ active minutes via your referral link grants +1 Spin Ticket automatically.`}
                </p>
                <button
                  type="button"
                  onClick={() => setActiveMiniTab('referral')}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-violet-500/15 border border-violet-400/35 text-xs font-bold text-violet-200 hover:bg-violet-500/25"
                >
                  {isId ? 'Lihat Progres Referral 15 Menit' : 'View 15m Referral Progress'}
                </button>
              </section>
            </div>
          </div>

          {/* Claim / Withdrawal Token GRAM (Telegram Wallet / TON Only, Min 5 GRAM) + History */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <section className="lg:col-span-5 rounded-2xl border border-[#2C221B] bg-[#140F0C] p-5 space-y-4">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-emerald-400" />
                  <span>{isId ? 'Penarikan Token GRAM Telegram' : 'Withdraw Telegram GRAM Tokens'}</span>
                </h2>
                <p className="text-xs text-[#9E9488] mt-0.5">
                  {isId
                    ? `Minimal penarikan ${minClaimGram} GRAM khusus ke Telegram Wallet atau TON Wallet.`
                    : `Minimum withdrawal is ${minClaimGram} GRAM exclusively to Telegram Wallet or TON Wallet.`}
                </p>
              </div>

              <form onSubmit={(e) => void handleSubmitGramClaim(e)} className="space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold text-[#BDB3A8] mb-1">
                    {isId ? 'Metode Penarikan GRAM' : 'GRAM Withdrawal Method'}
                  </label>
                  <select
                    value={claimMethod}
                    onChange={(e) => setClaimMethod(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0D0A08] border border-[#322720] text-xs text-white focus:outline-none focus:border-amber-500"
                  >
                    {CLAIM_METHOD_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#BDB3A8] mb-1">
                    {isId ? `Jumlah Token GRAM (Min ${minClaimGram})` : `GRAM Amount (Min ${minClaimGram})`}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min={minClaimGram}
                    value={claimGramInput}
                    onChange={(e) => setClaimGramInput(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0D0A08] border border-[#322720] text-xs text-white tabular-nums focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#BDB3A8] mb-1">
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
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0D0A08] border border-[#322720] text-xs text-white focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#BDB3A8] mb-1">
                    {isId ? 'Nama Pemilik Wallet' : 'Wallet Owner Name'}
                  </label>
                  <input
                    type="text"
                    value={claimHolder}
                    onChange={(e) => setClaimHolder(e.target.value)}
                    placeholder={isId ? 'Nama sesuai Telegram / TON wallet' : 'Name on Telegram / TON wallet'}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg bg-[#0D0A08] border border-[#322720] text-xs text-white focus:outline-none focus:border-amber-500"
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

            {/* History Tabs */}
            <section className="lg:col-span-7 rounded-2xl border border-[#2C221B] bg-[#140F0C] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <History className="w-4 h-4 text-amber-400" />
                  <span>{isId ? 'Riwayat Transaksi Mini App' : 'Mini App History'}</span>
                </h2>

                <div className="flex items-center gap-1.5">
                  {(
                    [
                      { id: 'spins', label: isId ? 'Hadiah Spin' : 'Spin Wins' },
                      { id: 'exchanges', label: isId ? 'Tukar Poin' : 'Exchanges' },
                      { id: 'claims', label: isId ? 'Klaim GRAM' : 'GRAM Claims' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setHistoryTab(tab.id)}
                      className={`min-h-[36px] px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                        historyTab === tab.id
                          ? 'bg-amber-500 text-black border-amber-400'
                          : 'bg-[#1D1611] text-[#BFB5AA] border-[#31261E] hover:border-amber-500/35'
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
                    <p className="text-xs text-[#8E8478] py-8 text-center">
                      {isId ? 'Belum ada riwayat putaran Spin.' : 'No spin history yet.'}
                    </p>
                  ) : (
                    wallet!.spinHistory.map((item) => {
                      const rType =
                        item.rewardType ||
                        (item.spinsAwarded && item.spinsAwarded > 0
                          ? 'spin'
                          : item.pointsAwarded && item.pointsAwarded > 0
                            ? 'points'
                            : item.gramMicros > 0
                              ? 'gram'
                              : 'retry');
                      return (
                        <div
                          key={item.id}
                          className="rounded-xl bg-[#1A130F] border border-[#2A2019] px-3.5 py-2.5 flex items-center justify-between gap-3"
                        >
                          <div>
                            <p className="text-xs font-bold text-white">{item.segmentLabel}</p>
                            <p className="text-[11px] text-[#8E8478]">
                              {formatMiniAppTimestamp(item.createdAt, language)}
                            </p>
                          </div>
                          <span
                            className={`text-xs font-extrabold tabular-nums ${
                              rType === 'gram'
                                ? 'text-emerald-400'
                                : rType === 'spin'
                                  ? 'text-fuchsia-300'
                                  : rType === 'points'
                                    ? 'text-amber-300'
                                    : 'text-zinc-400'
                            }`}
                          >
                            {rType === 'gram'
                              ? `+${formatGramDisplay(item.gramAmount)} GRAM`
                              : rType === 'spin'
                                ? `+${item.spinsAwarded || 1} Putaran`
                                : rType === 'points'
                                  ? `+${(item.pointsAwarded || 0).toLocaleString()} Poin`
                                  : 'Coba Lagi'}
                          </span>
                        </div>
                      );
                    })
                  ))}

                {historyTab === 'exchanges' &&
                  ((wallet?.exchanges ?? []).length === 0 ? (
                    <p className="text-xs text-[#8E8478] py-8 text-center">
                      {isId ? 'Belum ada penukaran Poin ke Spin.' : 'No point exchanges yet.'}
                    </p>
                  ) : (
                    wallet!.exchanges.map((ex) => (
                      <div
                        key={ex.id}
                        className="rounded-xl bg-[#1A130F] border border-[#2A2019] px-3.5 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div>
                          <p className="text-xs font-bold text-white">
                            +{ex.spinsPurchased}x Tiket Spin
                          </p>
                          <p className="text-[11px] text-[#8E8478]">
                            {formatMiniAppTimestamp(ex.createdAt, language)}
                          </p>
                        </div>
                        <span className="text-xs font-bold text-amber-300 tabular-nums">
                          -{ex.pointsSpent.toLocaleString(isId ? 'id-ID' : 'en-US')}{' '}
                          {isId ? 'Poin' : 'Pts'}
                        </span>
                      </div>
                    ))
                  ))}

                {historyTab === 'claims' &&
                  ((wallet?.gramClaims ?? []).length === 0 ? (
                    <p className="text-xs text-[#8E8478] py-8 text-center">
                      {isId ? 'Belum ada pengajuan klaim Token GRAM.' : 'No GRAM claim requests yet.'}
                    </p>
                  ) : (
                    wallet!.gramClaims.map((cl) => (
                      <div
                        key={cl.id}
                        className="rounded-xl bg-[#1A130F] border border-[#2A2019] px-3.5 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div>
                          <p className="text-xs font-bold text-white">
                            {formatGramDisplay(cl.gramAmount)} GRAM · {cl.method.toUpperCase()}
                          </p>
                          <p className="text-[11px] text-[#8E8478]">
                            {cl.destinationAccount} · {formatMiniAppTimestamp(cl.createdAt, language)}
                          </p>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[10px] font-bold uppercase text-amber-300">
                          {cl.status}
                        </span>
                      </div>
                    ))
                  ))}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* Modal Hadiah (Spin Prize Table Modal) */}
      {hadiahModalOpen && (
        <div
          className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="hadiah-modal-title"
          onClick={() => setHadiahModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-violet-500/40 bg-gradient-to-b from-[#1A0C33] to-[#0E061E] p-5 sm:p-6 shadow-[0_0_50px_rgba(168,85,247,0.3)] space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-fuchsia-500/20 border border-fuchsia-400/40 flex items-center justify-center text-fuchsia-300">
                  <Gift className="w-4 h-4" />
                </div>
                <div>
                  <h3 id="hadiah-modal-title" className="text-base font-extrabold text-white">
                    {isId ? 'Daftar Hadiah Layar Putar' : 'Spin Arena Prize Pool'}
                  </h3>
                  <p className="text-[11px] text-violet-200/75">
                    {isId
                      ? 'Hadiah diundi acak oleh server (RNG atomic)'
                      : 'Server-side randomized rewards (atomic RNG)'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setHadiahModalOpen(false)}
                aria-label={isId ? 'Tutup modal hadiah' : 'Close prizes modal'}
                className="p-1.5 rounded-lg text-violet-200 hover:text-white hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="divide-y divide-violet-500/20 rounded-xl bg-[#0A0416] border border-violet-500/25 overflow-hidden">
              {segments.map((seg) => {
                const rType =
                  seg.rewardType ||
                  (seg.spinsReward
                    ? 'spin'
                    : seg.pointsReward
                      ? 'points'
                      : seg.gramMicros > 0
                        ? 'gram'
                        : 'retry');
                return (
                  <div key={seg.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                          rType === 'gram'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : rType === 'spin'
                              ? 'bg-fuchsia-500/20 text-fuchsia-300'
                              : rType === 'points'
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-slate-500/20 text-slate-300'
                        }`}
                      >
                        {rType === 'gram' ? (
                          <Gem className="w-3.5 h-3.5" />
                        ) : rType === 'spin' ? (
                          <Ticket className="w-3.5 h-3.5" />
                        ) : rType === 'points' ? (
                          <Coins className="w-3.5 h-3.5" />
                        ) : (
                          <RotateCw className="w-3.5 h-3.5" />
                        )}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white truncate">{seg.label}</p>
                        <p className="text-[10px] text-violet-200/70">
                          {rType === 'gram'
                            ? isId
                              ? 'Langsung masuk ke Saldo Token GRAM'
                              : 'Credited directly to GRAM balance'
                            : rType === 'spin'
                              ? isId
                                ? 'Bonus +1 Putaran gratis'
                                : 'Bonus +1 Free Spin ticket'
                              : rType === 'points'
                                ? isId
                                  ? 'Langsung menambah saldo Poin'
                                  : 'Credited directly to Points balance'
                                : isId
                                  ? 'Putar lagi untuk kesempatan berikutnya'
                                  : 'Better luck on your next spin'}
                        </p>
                      </div>
                    </div>
                    <span className="text-[11px] font-bold text-violet-300 tabular-nums shrink-0">
                      {seg.weight}%
                    </span>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setHadiahModalOpen(false)}
              className="w-full min-h-[42px] py-2 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 text-xs font-extrabold text-white"
            >
              {isId ? 'Tutup & Mulai Putar' : 'Close & Spin'}
            </button>
          </div>
        </div>
      )}

      {/* TAB 4: UNDANG & PROFIL (15-MINUTE VALID REFERRAL TRACKER) */}
      {activeMiniTab === 'referral' && (
        <div className="space-y-5">
          <section className="rounded-2xl border border-[#2C221B] bg-[#140F0C] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-white flex items-center gap-2">
                  <Users className="w-4 h-4 text-sky-400" />
                  <span>
                    {isId
                      ? `Referral & Progres Nonton (${referralSpinQualifyMinutes} Menit = +1 Spin)`
                      : `Referrals & Watch Progress (${referralSpinQualifyMinutes} Min = +1 Spin)`}
                  </span>
                </h2>
                <p className="text-xs text-[#9E9488] mt-0.5">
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
                    className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 text-black text-xs font-extrabold hover:brightness-110 transition-all"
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
                    className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-sky-500/15 border border-sky-400/35 text-sky-300 text-xs font-bold hover:bg-sky-500/25"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{isId ? 'Link Mini App' : 'Mini App Link'}</span>
                  </a>
                </div>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-xl bg-[#1A130F] border border-[#2A2019] p-3">
                <p className="text-[11px] text-[#9E9488]">{isId ? 'Total Diundang' : 'Invited'}</p>
                <p className="text-lg font-extrabold text-white tabular-nums mt-0.5">
                  {wallet?.referralStats?.totalInvited ?? 0}
                </p>
              </div>
              <div className="rounded-xl bg-[#1A130F] border border-sky-500/25 p-3">
                <p className="text-[11px] text-sky-300">
                  {`Valid (≥${referralSpinQualifyMinutes}m)`}
                </p>
                <p className="text-lg font-extrabold text-sky-400 tabular-nums mt-0.5">
                  {wallet?.referralStats?.validSpinCount ?? 0}
                </p>
              </div>
              <div className="rounded-xl bg-[#1A130F] border border-emerald-500/25 p-3">
                <p className="text-[11px] text-emerald-300">{isId ? 'Spin Referral' : 'Referral Spins'}</p>
                <p className="text-lg font-extrabold text-emerald-400 tabular-nums mt-0.5">
                  +{wallet?.referralStats?.totalSpinsEarned ?? 0}
                </p>
              </div>
            </div>

            <div className="space-y-2 max-h-[320px] overflow-y-auto pr-1">
              {(wallet?.referrals ?? []).length === 0 ? (
                <p className="text-xs text-[#8E8478] py-6 text-center">
                  {isId
                    ? 'Belum ada teman yang diundang. Bagikan link referral atau link film untuk dapatkan +1 Spin & +5.000 Poin!'
                    : 'No invited friends yet. Share your referral or film link to earn +1 Spin & +5,000 Pts!'}
                </p>
              ) : (
                wallet!.referrals.map((ref) => {
                  const watchedSec = Math.max(0, ref.watchSeconds || 0);
                  const mins = Math.floor(watchedSec / 60);
                  const secs = watchedSec % 60;
                  const targetSec = Math.max(60, ref.spinQualifySeconds || referralSpinQualifySeconds);
                  const targetMin = Math.max(1, Math.round(targetSec / 60));
                  const isValidSpin = Boolean(ref.spinRewardGranted || watchedSec >= targetSec);
                  const pct = isValidSpin
                    ? 100
                    : Math.min(99, Math.round((watchedSec / targetSec) * 100));
                  const friendName = ref.maskedReferee || ref.refereeDisplayName || 'Friend';
                  return (
                    <div
                      key={ref.id}
                      className="rounded-xl bg-[#1A130F] border border-[#2A2019] p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-white truncate">
                          {friendName}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold tabular-nums ${
                            isValidSpin
                              ? 'bg-sky-500/15 border border-sky-400/35 text-sky-300'
                              : 'bg-amber-500/15 border border-amber-500/30 text-amber-300'
                          }`}
                        >
                          {isValidSpin
                            ? 'Valid Referral · +1 Spin'
                            : `${mins}m ${secs}d / ${targetMin}m`}
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            isValidSpin ? 'bg-sky-400' : 'bg-amber-400'
                          }`}
                          style={{ width: `${Math.max(4, pct)}%` }}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};

export default TelegramMiniAppView;
