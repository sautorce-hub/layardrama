import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Coins,
  Copy,
  ExternalLink,
  Gem,
  Gift,
  History,
  Loader2,
  Send,
  Share2,
  ShieldCheck,
  Sparkles,
  Ticket,
  Trophy,
  Wallet,
} from 'lucide-react';
import { useDramaContext } from '../context/DramaContext';
import {
  authenticateTelegramMiniApp,
  claimGramBalanceApi,
  claimMiniAppTaskApi,
  exchangePointsForSpinsApi,
  fetchTelegramConfig,
  fetchTelegramWallet,
  getPendingReferralCode,
  getProductionReferralUrl,
  getTelegramMiniAppLink,
  spinLuckyWheelApi,
} from '../config/auth';
import type {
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
}

const DEFAULT_SEGMENTS: SpinSegmentItem[] = [
  { id: 'gram_0_001', label: '0.001 Gram', gramMicros: 1000, weight: 32, color: '#1E293B', accent: '#F59E0B' },
  { id: 'gram_0_002', label: '0.002 Gram', gramMicros: 2000, weight: 22, color: '#271E12', accent: '#FBBF24' },
  { id: 'try_again', label: 'Coba Lagi', gramMicros: 0, weight: 25, color: '#18181B', accent: '#71717A' },
  { id: 'gram_0_005', label: '0.005 Gram', gramMicros: 5000, weight: 12, color: '#1C1917', accent: '#FDE68A' },
  { id: 'gram_0_01', label: '0.01 Gram', gramMicros: 10000, weight: 6, color: '#2E1E0F', accent: '#F59E0B' },
  { id: 'gram_0_05', label: '0.05 Gram', gramMicros: 50000, weight: 2.5, color: '#3B2314', accent: '#FBBF24' },
  { id: 'gram_0_1', label: '0.1 Gram', gramMicros: 100000, weight: 0.5, color: '#451A03', accent: '#FDE047' },
];

const CLAIM_METHOD_OPTIONS = [
  { id: 'dana', label: 'DANA' },
  { id: 'ovo', label: 'OVO' },
  { id: 'gopay', label: 'GoPay' },
  { id: 'shopeepay', label: 'ShopeePay' },
  { id: 'bank_transfer', label: 'Transfer Bank' },
  { id: 'usdt', label: 'USDT (BEP20 / TRC20)' },
  { id: 'emas_fisik', label: 'Emas / Antam Logam Mulia' },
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
  if (!Number.isFinite(grams) || grams <= 0) return '0.000000';
  return grams.toFixed(6).replace(/0+$/, '').replace(/\.$/, '') || '0';
}

function formatMiniAppTimestamp(iso: string, isId: boolean): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  if (isId) {
    const formatted = new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
    return `${formatted} WIB`;
  }
  const formatted = new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
  return `${formatted} UTC`;
}

export const TelegramMiniAppView: React.FC<TelegramMiniAppViewProps> = ({
  onBackToHome,
  onOpenRewards,
}) => {
  const {
    user,
    authToken,
    language,
    openAuthModal,
    applyTelegramAuthSession,
    refreshPointsBalance,
    pushToast,
  } = useDramaContext();

  const isId = language === 'id';

  const [config, setConfig] = useState<TgRuntimeConfig | null>(null);
  const [wallet, setWallet] = useState<TgWalletSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [authMode, setAuthMode] = useState<'telegram_webapp' | 'web_session' | 'guest'>('guest');
  const [authError, setAuthError] = useState<string | null>(null);

  const [spinCountInput, setSpinCountInput] = useState<number>(1);
  const [exchanging, setExchanging] = useState(false);

  const [spinning, setSpinning] = useState(false);
  const [wheelAngle, setWheelAngle] = useState(0);
  const [lastSpinOutcome, setLastSpinOutcome] = useState<{
    label: string;
    gramAmount: number;
    isWin: boolean;
  } | null>(null);

  const [claimingTask, setClaimingTask] = useState<'daily_checkin' | 'daily_social_share' | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);

  const [claimMethod, setClaimMethod] = useState<string>('dana');
  const [claimGramInput, setClaimGramInput] = useState<string>('0.05');
  const [claimDestination, setClaimDestination] = useState<string>('');
  const [claimHolder, setClaimHolder] = useState<string>('');
  const [submittingClaim, setSubmittingClaim] = useState(false);

  const [historyTab, setHistoryTab] = useState<'spins' | 'exchanges' | 'claims'>('spins');

  const spinTimeoutRef = useRef<number | null>(null);
  const telegramAuthAttemptedRef = useRef(false);

  const segments = useMemo<SpinSegmentItem[]>(() => {
    if (wallet?.segments && wallet.segments.length > 0) return wallet.segments;
    if (config?.segments && config.segments.length > 0) return config.segments;
    return DEFAULT_SEGMENTS;
  }, [wallet?.segments, config?.segments]);

  const spinCostPoints = wallet?.spinCostPoints || config?.spinCostPoints || 1000;
  const minClaimGram = wallet?.minClaimGram || config?.minClaimGram || 0.05;
  const botUsername = wallet?.botUsername || config?.botUsername || 'LayarDramaBot';

  const tgWebApp =
    typeof window !== 'undefined' ? window.Telegram?.WebApp : undefined;
  const tgInitData = (tgWebApp?.initData || '').trim();
  const inTelegramApp = Boolean(tgInitData);

  const loadRuntimeAndWallet = useCallback(async () => {
    setLoading(true);
    setAuthError(null);
    try {
      const runtimeCfg = await fetchTelegramConfig();
      setConfig({
        botUsername: runtimeCfg.botUsername || 'LayarDramaBot',
        webAppUrl: runtimeCfg.webAppUrl || 'https://layar-drama.xyz/tg',
        spinCostPoints: runtimeCfg.spinCostPoints || 1000,
        minClaimGramMicros: runtimeCfg.minClaimGramMicros || 50000,
        minClaimGram: runtimeCfg.minClaimGram || 0.05,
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

  useEffect(() => {
    void loadRuntimeAndWallet();
    return () => {
      if (spinTimeoutRef.current) {
        window.clearTimeout(spinTimeoutRef.current);
      }
    };
  }, [loadRuntimeAndWallet]);

  useEffect(() => {
    if (wallet?.displayName && !claimHolder) {
      setClaimHolder(wallet.displayName);
    }
  }, [wallet?.displayName, claimHolder]);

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

  const handleSpinWheel = async () => {
    if (!wallet) {
      openAuthModal();
      return;
    }
    if (spinning) return;
    if (wallet.spinTickets <= 0) {
      pushToast(
        isId
          ? 'Tiket Spin habis. Tukarkan 1.000 poin terlebih dahulu!'
          : 'No Spin Tickets left. Exchange 1,000 pts first!',
        'error'
      );
      return;
    }
    setSpinning(true);
    setLastSpinOutcome(null);
    try {
      const res = await spinLuckyWheelApi(authToken);
      const targetIndex = Math.max(0, Math.min(segments.length - 1, res.segmentIndex!));
      const sliceDeg = 360 / segments.length;
      const targetSliceCenter = targetIndex * sliceDeg + sliceDeg / 2;
      const desiredMod = (360 - targetSliceCenter) % 360;
      const currentMod = ((wheelAngle % 360) + 360) % 360;
      let delta = desiredMod - currentMod;
      if (delta <= 0) delta += 360;
      const nextAngle = wheelAngle + 360 * 6 + delta;
      setWheelAngle(nextAngle);

      const wonSpin = res.spin!;
      const updatedWallet = res.wallet!;
      spinTimeoutRef.current = window.setTimeout(() => {
        setSpinning(false);
        setWallet(updatedWallet);
        setLastSpinOutcome({
          label: wonSpin.segmentLabel,
          gramAmount: wonSpin.gramAmount,
          isWin: wonSpin.isWin,
        });
        if (wonSpin.isWin) {
          pushToast(
            isId
              ? `Selamat! Kamu memenangkan ${wonSpin.segmentLabel}!`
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
      }, 4300);
    } catch (err) {
      setSpinning(false);
      pushToast(
        err instanceof Error
          ? err.message
          : isId
            ? 'Gagal memutar roda spin.'
            : 'Spin failed.',
        'error'
      );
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
            ? 'Nonton drama pendek gratis & kumpulkan hadiah Gram di LayarDrama!'
            : 'Watch free short dramas & earn Gram rewards on LayarDrama!'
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
          ? `Minimal penarikan Gram adalah ${minClaimGram} Gram.`
          : `Minimum Gram claim is ${minClaimGram} Gram.`,
        'error'
      );
      return;
    }
    if (parsedGram > wallet.gramBalance + 1e-9) {
      pushToast(
        isId ? 'Saldo Gram Anda tidak mencukupi.' : 'Insufficient Gram balance.',
        'error'
      );
      return;
    }
    if (!claimDestination.trim() || !claimHolder.trim()) {
      pushToast(
        isId
          ? 'Lengkapi nomor tujuan dan nama pemilik rekening.'
          : 'Please complete account destination and holder name.',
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
          ? `Pengajuan klaim ${parsedGram} Gram berhasil dikirim!`
          : `Gram claim request for ${parsedGram} Gram submitted!`,
        'gold'
      );
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : isId
            ? 'Gagal mengajukan klaim Gram.'
            : 'Failed to submit Gram claim.',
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

  return (
    <div className="max-w-[1160px] mx-auto px-4 md:px-6 py-5 md:py-8 space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBackToHome}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1C1612] border border-[#2D231C] text-xs font-medium text-[#E5E0DA] hover:border-amber-500/40 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{isId ? 'Beranda' : 'Home'}</span>
          </button>
          <button
            type="button"
            onClick={onOpenRewards}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1C1612] border border-[#2D231C] text-xs font-medium text-amber-300 hover:border-amber-500/40 transition-colors"
          >
            <Coins className="w-3.5 h-3.5" />
            <span>{isId ? 'Dompet Poin Web' : 'Web Rewards'}</span>
          </button>
        </div>

        <a
          href={telegramBotUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-500/15 border border-sky-400/35 text-xs font-semibold text-sky-300 hover:bg-sky-500/25 transition-colors"
        >
          <Send className="w-3.5 h-3.5" />
          <span>@{botUsername}</span>
          <ExternalLink className="w-3 h-3 opacity-80" />
        </a>
      </div>

      {/* Hero Header Card (Single H1) */}
      <section className="relative overflow-hidden rounded-2xl border border-amber-500/25 bg-[#120D09]">
        <div className="absolute inset-0">
          <img
            src="/layardrama-spin-hero.jpg"
            alt="LayarDrama Spin Gram Mini App"
            className="w-full h-full object-cover opacity-30"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#090706] via-[#090706]/85 to-[#090706]/55" />
        </div>

        <div className="relative p-5 md:p-7 flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="space-y-2.5 max-w-xl">
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-amber-500/15 border border-amber-500/30 text-[11px] font-semibold uppercase tracking-wider text-amber-300">
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                {inTelegramApp
                  ? isId
                    ? 'Terhubung via Telegram WebApp'
                    : 'Connected via Telegram WebApp'
                  : isId
                    ? 'Sinkron Web & Telegram Mini App'
                    : 'Synced Web & Telegram Mini App'}
              </span>
            </div>

            <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-white">
              LayarDrama Spin Gram
            </h1>

            <p className="text-xs md:text-sm text-[#D1C9C0] leading-relaxed">
              {isId
                ? `Tukar ${spinCostPoints.toLocaleString('id-ID')} poin menjadi 1x Tiket Lucky Spin, putar roda hadiah berhadiah hingga 0.1 Gram, dan sinkronkan saldo Poin & Gram secara otomatis antara Web dan Telegram.`
                : `Exchange ${spinCostPoints.toLocaleString()} points for 1x Lucky Spin Ticket, spin for up to 0.1 Gram rewards, and keep Points & Gram synced across Web and Telegram.`}
            </p>
          </div>

          {/* Account Sync Box */}
          <div className="shrink-0 rounded-xl bg-[#18120E]/90 border border-[#2F241D] p-4 min-w-[240px]">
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
                    ? `Telegram @${wallet.telegramUsername} (ID ${wallet.telegramId})`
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
                    onClick={handleCopyReferral}
                    className="inline-flex items-center gap-1 text-[11px] text-[#E5E0DA] hover:text-amber-300"
                  >
                    {copiedRef ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedRef ? (isId ? 'Disalin' : 'Copied') : (isId ? 'Salin' : 'Copy')}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <p className="text-xs text-[#D1C9C0]">
                  {isId
                    ? 'Masuk untuk mulai menukar poin & klaim hadiah Gram.'
                    : 'Sign in to exchange points & claim Gram rewards.'}
                </p>
                <button
                  type="button"
                  onClick={openAuthModal}
                  className="w-full py-2 px-3 rounded-lg bg-gradient-to-r from-amber-500 to-yellow-500 text-xs font-bold text-black hover:brightness-110 transition-all"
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

      {/* 3 Real-Time Balance Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="rounded-xl border border-[#2C221B] bg-[#140F0C] p-4 flex items-center justify-between">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-[#9E9488] font-semibold">
              {isId ? 'Saldo Poin' : 'Points Balance'}
            </p>
            <p className="mt-1 text-2xl font-extrabold text-amber-400 tabular-nums">
              {(wallet?.pointsBalance ?? 0).toLocaleString(isId ? 'id-ID' : 'en-US')}
            </p>
            <p className="text-[11px] text-[#8E8478] mt-0.5">
              {isId ? 'Sinkron Web & Telegram' : 'Synced Web & Telegram'}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
            <Coins className="w-5 h-5" />
          </div>
        </div>

        <div className="rounded-xl border border-[#2C221B] bg-[#140F0C] p-4 flex items-center justify-between">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-[#9E9488] font-semibold">
              {isId ? 'Tiket Lucky Spin' : 'Spin Tickets'}
            </p>
            <p className="mt-1 text-2xl font-extrabold text-sky-400 tabular-nums">
              {wallet?.spinTickets ?? 0}x
            </p>
            <p className="text-[11px] text-[#8E8478] mt-0.5">
              1x Spin = {spinCostPoints.toLocaleString(isId ? 'id-ID' : 'en-US')} {isId ? 'Poin' : 'Pts'}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400">
            <Ticket className="w-5 h-5" />
          </div>
        </div>

        <div className="rounded-xl border border-amber-500/30 bg-gradient-to-br from-[#1C140B] to-[#120D09] p-4 flex items-center justify-between">
          <div>
            <p className="text-[11px] uppercase tracking-wider text-amber-200/80 font-semibold">
              {isId ? 'Saldo Hadiah Gram' : 'Gram Balance'}
            </p>
            <p className="mt-1 text-2xl font-extrabold text-emerald-400 tabular-nums">
              {formatGramDisplay(wallet?.gramBalance ?? 0)}{' '}
              <span className="text-sm font-bold text-emerald-300">Gram</span>
            </p>
            <p className="text-[11px] text-[#9E9488] mt-0.5">
              {isId ? `Min. klaim ${minClaimGram} Gram` : `Min. claim ${minClaimGram} Gram`}
            </p>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <Gem className="w-5 h-5" />
          </div>
        </div>
      </section>

      {/* Main Interactive Grid: Spin Wheel + Exchange & Tasks */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Lucky Spin Wheel */}
        <section className="lg:col-span-7 rounded-2xl border border-[#2C221B] bg-[#140F0C] p-5 md:p-6 flex flex-col items-center">
          <div className="w-full flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base md:text-lg font-bold text-white flex items-center gap-2">
                <Trophy className="w-4 h-4 text-amber-400" />
                <span>{isId ? 'Roda Keberuntungan Gram' : 'Gram Lucky Spin Wheel'}</span>
              </h2>
              <p className="text-xs text-[#9E9488]">
                {isId
                  ? 'Probabilitas & hadiah dihitung aman oleh server.'
                  : 'Odds and rewards are verified securely server-side.'}
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-md bg-[#1F1813] border border-[#342820] text-xs font-semibold text-amber-300 tabular-nums">
              {wallet?.spinTickets ?? 0} {isId ? 'Tiket' : 'Tickets'}
            </span>
          </div>

          {/* Wheel Container */}
          <div className="relative w-[290px] h-[290px] sm:w-[340px] sm:h-[340px] my-2 select-none">
            {/* Top Pointer */}
            <div className="absolute -top-3 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center">
              <div className="w-0 h-0 border-l-[12px] border-l-transparent border-r-[12px] border-r-transparent border-t-[22px] border-t-amber-400 drop-shadow-[0_2px_6px_rgba(245,158,11,0.75)]" />
            </div>

            {/* Outer Rim */}
            <div className="w-full h-full rounded-full p-2 bg-gradient-to-b from-amber-400 via-amber-600 to-amber-900 shadow-[0_0_40px_rgba(245,158,11,0.2)]">
              <div
                className="w-full h-full rounded-full overflow-hidden bg-[#0E0A08]"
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
                    const isJackpot = seg.gramMicros >= 50000;
                    return (
                      <g key={seg.id}>
                        <path
                          d={describeWheelSlice(160, 160, 158, startAngle, endAngle)}
                          fill={seg.color || '#1C1917'}
                          stroke="#D97706"
                          strokeWidth="1.5"
                        />
                        <text
                          x={textPos.x}
                          y={textPos.y}
                          fill={seg.gramMicros === 0 ? '#A1A1AA' : isJackpot ? '#FDE047' : '#FEF3C7'}
                          fontSize="11"
                          fontWeight="700"
                          textAnchor="middle"
                          dominantBaseline="middle"
                          transform={`rotate(${midAngle - 90}, ${textPos.x}, ${textPos.y})`}
                        >
                          {seg.label}
                        </text>
                      </g>
                    );
                  })}
                  <circle cx="160" cy="160" r="30" fill="#140F0C" stroke="#F59E0B" strokeWidth="3" />
                </svg>
              </div>
            </div>

            {/* Center Spin Trigger */}
            <button
              type="button"
              onClick={() => void handleSpinWheel()}
              disabled={spinning}
              className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-10 w-16 h-16 rounded-full bg-gradient-to-b from-amber-300 via-amber-500 to-amber-700 text-black font-black text-xs tracking-wider shadow-lg border-2 border-amber-100 hover:scale-105 active:scale-95 disabled:opacity-60 transition-transform"
            >
              {spinning ? '...' : 'SPIN'}
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleSpinWheel()}
            disabled={spinning || (Boolean(wallet) && wallet.spinTickets <= 0)}
            className="mt-4 w-full max-w-sm py-3 px-5 rounded-xl bg-gradient-to-r from-amber-500 via-yellow-500 to-amber-500 text-black font-extrabold text-sm shadow-lg hover:brightness-110 disabled:opacity-50 transition-all flex items-center justify-center gap-2"
          >
            {spinning ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{isId ? 'Memutar Roda Hadiah...' : 'Spinning the Wheel...'}</span>
              </>
            ) : !wallet ? (
              <span>{isId ? 'Masuk untuk Putar Spin' : 'Sign In to Spin'}</span>
            ) : wallet.spinTickets > 0 ? (
              <span>{isId ? `Putar Spin Sekarang (${wallet.spinTickets}x)` : `Spin Now (${wallet.spinTickets}x)`}</span>
            ) : (
              <span>{isId ? 'Tukar Poin ke Tiket Spin Dulu' : 'Exchange Points for Spin First'}</span>
            )}
          </button>

          {lastSpinOutcome && (
            <div
              className={`mt-4 w-full rounded-xl border p-3.5 text-center ${
                lastSpinOutcome.isWin
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  : 'border-zinc-700 bg-zinc-900/70 text-zinc-300'
              }`}
            >
              <p className="text-sm font-bold">
                {lastSpinOutcome.isWin
                  ? isId
                    ? `Hadiah Masuk: +${lastSpinOutcome.label}!`
                    : `Prize Won: +${lastSpinOutcome.label}!`
                  : isId
                    ? 'Hasil Spin: Coba Lagi'
                    : 'Spin Result: Try Again'}
              </p>
            </div>
          )}
        </section>

        {/* Right: Points-to-Spin Exchange + Daily Tasks */}
        <div className="lg:col-span-5 space-y-5">
          {/* Exchange Card */}
          <section className="rounded-2xl border border-[#2C221B] bg-[#140F0C] p-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <Ticket className="w-4 h-4 text-sky-400" />
                <span>{isId ? 'Tukar Poin ke Tiket Spin' : 'Exchange Points for Spins'}</span>
              </h2>
              <p className="text-xs text-[#9E9488] mt-0.5">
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
                  className={`py-2 rounded-lg text-xs font-bold border transition-colors ${
                    spinCountInput === preset
                      ? 'bg-amber-500 text-black border-amber-400'
                      : 'bg-[#1D1611] text-[#D7CFC7] border-[#31261E] hover:border-amber-500/40'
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
                className="w-24 px-3 py-2 rounded-lg bg-[#0D0A08] border border-[#322720] text-sm font-bold text-white tabular-nums focus:outline-none focus:border-amber-500"
              />
              <button
                type="button"
                onClick={() => setSpinCountInput(Math.min(100, maxAffordableSpins))}
                className="px-3 py-2 rounded-lg bg-[#1D1611] border border-[#31261E] text-xs font-semibold text-amber-300 hover:border-amber-500/40"
              >
                Max ({Math.min(100, maxAffordableSpins)}x)
              </button>
              <div className="flex-1 text-right text-xs text-[#A89E93] tabular-nums">
                {(spinCountInput * spinCostPoints).toLocaleString(isId ? 'id-ID' : 'en-US')}{' '}
                {isId ? 'poin' : 'pts'}
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleExchangeSpins()}
              disabled={exchanging}
              className="w-full py-2.5 px-4 rounded-xl bg-sky-500 hover:bg-sky-400 text-black font-bold text-xs md:text-sm disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
            >
              {exchanging && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {isId
                  ? `Tukar ${(spinCountInput * spinCostPoints).toLocaleString('id-ID')} Poin → ${spinCountInput}x Spin`
                  : `Exchange ${(spinCountInput * spinCostPoints).toLocaleString()} Pts → ${spinCountInput}x Spin`}
              </span>
            </button>
          </section>

          {/* Quick Tasks */}
          <section className="rounded-2xl border border-[#2C221B] bg-[#140F0C] p-5 space-y-3">
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Gift className="w-4 h-4 text-emerald-400" />
              <span>{isId ? 'Tugas Harian Mini App' : 'Mini App Daily Tasks'}</span>
            </h2>

            <div className="rounded-xl bg-[#1A130F] border border-[#2D221B] p-3.5 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-white">
                  {isId ? 'Check-in Harian' : 'Daily Check-in'}
                </p>
                <p className="text-[11px] text-[#9E9488]">
                  {isId
                    ? 'H1–6 +500 poin · H7 +2.000 poin (reset 00.00 WIB)'
                    : 'Days 1–6 +500 pts · Day 7 +2,000 pts (resets 17:00 UTC)'}
                </p>
              </div>
              <button
                type="button"
                disabled={
                  claimingTask !== null || Boolean(wallet?.dailyCheckinClaimedToday)
                }
                onClick={() => void handleMiniAppTask('daily_checkin')}
                className="shrink-0 px-3 py-1.5 rounded-lg bg-amber-500 text-black text-xs font-bold disabled:opacity-50"
              >
                {wallet?.dailyCheckinClaimedToday
                  ? isId
                    ? 'Sudah'
                    : 'Claimed'
                  : claimingTask === 'daily_checkin'
                    ? '...'
                    : '+500'}
              </button>
            </div>

            <div className="rounded-xl bg-[#1A130F] border border-[#2D221B] p-3.5 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-white">
                  {isId ? 'Share Media Sosial' : 'Daily Social Share'}
                </p>
                <p className="text-[11px] text-[#9E9488]">
                  {isId
                    ? '+500 poin / hari (reset 00.00 WIB)'
                    : '+500 pts / day (resets 17:00 UTC)'}
                </p>
              </div>
              <button
                type="button"
                disabled={
                  claimingTask !== null || Boolean(wallet?.dailySocialShareClaimedToday)
                }
                onClick={() => void handleMiniAppTask('daily_social_share')}
                className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500 text-black text-xs font-bold disabled:opacity-50"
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
          </section>
        </div>
      </div>

      {/* Claim / Withdrawal Gram + Real-time History */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Claim Gram Form */}
        <section className="lg:col-span-5 rounded-2xl border border-[#2C221B] bg-[#140F0C] p-5 space-y-4">
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2">
              <Wallet className="w-4 h-4 text-emerald-400" />
              <span>{isId ? 'Klaim & Penarikan Saldo Gram' : 'Claim & Withdraw Gram'}</span>
            </h2>
            <p className="text-xs text-[#9E9488] mt-0.5">
              {isId
                ? `Minimal klaim ${minClaimGram} Gram. Saldo dipotong aman dan dicek admin.`
                : `Minimum claim is ${minClaimGram} Gram. Requests are processed securely.`}
            </p>
          </div>

          <form onSubmit={(e) => void handleSubmitGramClaim(e)} className="space-y-3">
            <div>
              <label className="block text-[11px] font-semibold text-[#BDB3A8] mb-1">
                {isId ? 'Metode Klaim' : 'Claim Method'}
              </label>
              <select
                value={claimMethod}
                onChange={(e) => setClaimMethod(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0D0A08] border border-[#322720] text-xs text-white focus:outline-none focus:border-amber-500"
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
                {isId ? 'Jumlah Gram' : 'Gram Amount'}
              </label>
              <input
                type="number"
                step="0.001"
                min={minClaimGram}
                value={claimGramInput}
                onChange={(e) => setClaimGramInput(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0D0A08] border border-[#322720] text-xs text-white tabular-nums focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#BDB3A8] mb-1">
                {isId ? 'Nomor E-Wallet / Rekening / Alamat Wallet' : 'Account / Wallet Address'}
              </label>
              <input
                type="text"
                value={claimDestination}
                onChange={(e) => setClaimDestination(e.target.value)}
                placeholder={isId ? 'Contoh: 081234567890' : 'e.g. 0x... or account number'}
                className="w-full px-3 py-2 rounded-lg bg-[#0D0A08] border border-[#322720] text-xs text-white focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#BDB3A8] mb-1">
                {isId ? 'Nama Pemilik Akun' : 'Account Holder Name'}
              </label>
              <input
                type="text"
                value={claimHolder}
                onChange={(e) => setClaimHolder(e.target.value)}
                placeholder={isId ? 'Nama sesuai rekening' : 'Full legal name'}
                className="w-full px-3 py-2 rounded-lg bg-[#0D0A08] border border-[#322720] text-xs text-white focus:outline-none focus:border-amber-500"
              />
            </div>

            <button
              type="submit"
              disabled={submittingClaim || !wallet}
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs md:text-sm disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
            >
              {submittingClaim && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{isId ? 'Ajukan Klaim Gram' : 'Submit Gram Claim'}</span>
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
                  { id: 'claims', label: isId ? 'Klaim Gram' : 'Gram Claims' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setHistoryTab(tab.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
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
                wallet!.spinHistory.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl bg-[#1A130F] border border-[#2A2019] px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-xs font-bold text-white">{item.segmentLabel}</p>
                      <p className="text-[11px] text-[#8E8478]">
                        {formatMiniAppTimestamp(item.createdAt, isId)}
                      </p>
                    </div>
                    <span
                      className={`text-xs font-extrabold tabular-nums ${
                        item.isWin ? 'text-emerald-400' : 'text-zinc-400'
                      }`}
                    >
                      {item.isWin ? `+${formatGramDisplay(item.gramAmount)} Gram` : 'Coba Lagi'}
                    </span>
                  </div>
                ))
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
                        {formatMiniAppTimestamp(ex.createdAt, isId)}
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
                  {isId ? 'Belum ada pengajuan klaim Gram.' : 'No Gram claim requests yet.'}
                </p>
              ) : (
                wallet!.gramClaims.map((cl) => (
                  <div
                    key={cl.id}
                    className="rounded-xl bg-[#1A130F] border border-[#2A2019] px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-xs font-bold text-white">
                        {formatGramDisplay(cl.gramAmount)} Gram · {cl.method.toUpperCase()}
                      </p>
                      <p className="text-[11px] text-[#8E8478]">
                        {cl.destinationAccount} · {formatMiniAppTimestamp(cl.createdAt, isId)}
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
  );
};

export default TelegramMiniAppView;
