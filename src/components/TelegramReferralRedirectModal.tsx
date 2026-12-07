import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  ExternalLink,
  Gem,
  Pause,
  Play,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import {
  fetchTelegramConfig,
  getTelegramBotUsername,
  getTelegramDeepResolveUrl,
  getTelegramMiniAppLink,
  normalizeReferralCodeValue,
} from '../config/auth';
import { formatCanonicalTime } from '../i18n/helpers';
import type { LanguageCode } from '../types/drama';

interface TelegramReferralRedirectModalProps {
  referralCode: string;
  language: LanguageCode;
  onClose: () => void;
  onCopied?: (message: string) => void;
}

interface ReferralPopupStrings {
  badge: string;
  title: string;
  subtitle: string;
  codeLabel: string;
  countdownActive: (sec: number) => string;
  countdownPaused: string;
  countdownTriggered: string;
  openNowBtn: string;
  copyBtn: string;
  copiedBtn: string;
  pauseBtn: string;
  resumeBtn: string;
  stayWebBtn: string;
  tzLabel: string;
  blockerHint: string;
}

function getPopupStrings(lang: LanguageCode, botUsername: string): ReferralPopupStrings {
  switch (lang) {
    case 'id':
      return {
        badge: 'Undangan VIP Telegram Spin',
        title: 'Lanjutkan di Telegram Mini App',
        subtitle: `Kamu diundang ke LayarDrama (@${botUsername}). Buka via Telegram untuk mengikat referral, putar GRAM, dan klaim bonus tonton.`,
        codeLabel: 'Kode Referral',
        countdownActive: (s) => `Membuka Telegram otomatis dalam ${s} detik...`,
        countdownPaused: 'Pembukaan otomatis dijeda. Gunakan tombol di bawah kapan saja.',
        countdownTriggered: 'Memicu Telegram... Jika belum terbuka, klik tombol manual di bawah.',
        openNowBtn: 'Buka di Telegram Sekarang',
        copyBtn: 'Salin Link',
        copiedBtn: 'Link Disalin!',
        pauseBtn: 'Jeda Timer',
        resumeBtn: 'Lanjut Timer',
        stayWebBtn: 'Tutup & Tonton di Web',
        tzLabel: 'Waktu Server Aktif',
        blockerHint: 'Popup diblokir browser? Gunakan tombol Buka di Telegram atau Salin Link.',
      };
    case 'cn':
      return {
        badge: 'VIP Telegram 抽奖邀请',
        title: '在 Telegram 小程序中打开',
        subtitle: `您已受邀加入 LayarDrama (@${botUsername})。在 Telegram 中打开即可绑定推荐码并赢取 GRAM 奖励。`,
        codeLabel: '推荐码',
        countdownActive: (s) => `${s} 秒后自动尝试打开 Telegram...`,
        countdownPaused: '已暂停自动跳转，可随时点击下方按钮打开。',
        countdownTriggered: '正在唤起 Telegram... 如未弹出，请点击下方手动按钮。',
        openNowBtn: '立即在 Telegram 打开',
        copyBtn: '复制链接',
        copiedBtn: '已复制!',
        pauseBtn: '暂停倒计时',
        resumeBtn: '继续倒计时',
        stayWebBtn: '留在网页观看',
        tzLabel: '当前时间',
        blockerHint: '浏览器拦截跳转？请点击下方按钮或复制链接在 Telegram 中打开。',
      };
    case 'ms':
      return {
        badge: 'Jemputan VIP Telegram Spin',
        title: 'Buka di Telegram Mini App',
        subtitle: `Anda dijemput ke LayarDrama (@${botUsername}). Buka dalam Telegram untuk pautkan kod rujukan dan putar ganjaran GRAM.`,
        codeLabel: 'Kod Rujukan',
        countdownActive: (s) => `Membuka Telegram secara automatik dalam ${s}s...`,
        countdownPaused: 'Auto-buka dijeda. Gunakan butang di bawah bila-bila masa.',
        countdownTriggered: 'Membuka Telegram... Jika tidak terbuka, klik butang manual di bawah.',
        openNowBtn: 'Buka di Telegram Sekarang',
        copyBtn: 'Salin Pautan',
        copiedBtn: 'Disalin!',
        pauseBtn: 'Jeda Pemasa',
        resumeBtn: 'Sambung',
        stayWebBtn: 'Teruskan di Web',
        tzLabel: 'Masa Rujukan',
        blockerHint: 'Disekat pelayar? Klik Buka di Telegram atau Salin Pautan.',
      };
    case 'vi':
      return {
        badge: 'Lời mời Telegram Spin VIP',
        title: 'Mở trong Telegram Mini App',
        subtitle: `Bạn được mời tham gia LayarDrama (@${botUsername}). Mở trên Telegram để gắn mã giới thiệu và nhận thưởng GRAM.`,
        codeLabel: 'Mã giới thiệu',
        countdownActive: (s) => `Tự động mở Telegram sau ${s} giây...`,
        countdownPaused: 'Đã tạm dừng tự động mở. Dùng nút bên dưới bất cứ lúc nào.',
        countdownTriggered: 'Đang kích hoạt Telegram... Nếu chưa mở, bấm nút thủ công bên dưới.',
        openNowBtn: 'Mở trong Telegram ngay',
        copyBtn: 'Sao chép liên kết',
        copiedBtn: 'Đã sao chép!',
        pauseBtn: 'Tạm dừng',
        resumeBtn: 'Tiếp tục',
        stayWebBtn: 'Xem trên trình duyệt',
        tzLabel: 'Giờ hệ thống',
        blockerHint: 'Trình duyệt chặn mở tự động? Hãy bấm nút mở hoặc sao chép liên kết.',
      };
    default:
      return {
        badge: 'VIP Telegram Spin Invite',
        title: 'Continue in Telegram Mini App',
        subtitle: `You were invited to LayarDrama (@${botUsername}). Open in Telegram to bind this referral code, unlock Spin tickets, and earn GRAM rewards.`,
        codeLabel: 'Referral Code',
        countdownActive: (s) => `Opening Telegram automatically in ${s}s...`,
        countdownPaused: 'Auto-launch paused. Use the manual buttons below anytime.',
        countdownTriggered: 'Launching Telegram... If it did not open, tap the manual button below.',
        openNowBtn: 'Open in Telegram Now',
        copyBtn: 'Copy Link',
        copiedBtn: 'Link Copied!',
        pauseBtn: 'Pause Timer',
        resumeBtn: 'Resume',
        stayWebBtn: 'Continue on Web',
        tzLabel: 'Canonical Time',
        blockerHint: 'Popup blocked by browser? Tap Open in Telegram Now or Copy Link.',
      };
  }
}

const INITIAL_COUNTDOWN_SEC = 4;

export const TelegramReferralRedirectModal: React.FC<TelegramReferralRedirectModalProps> = ({
  referralCode,
  language,
  onClose,
  onCopied,
}) => {
  const cleanCode = useMemo(() => normalizeReferralCodeValue(referralCode), [referralCode]);
  const [botUsername, setBotUsername] = useState<string>(() => getTelegramBotUsername());
  const [countdown, setCountdown] = useState<number>(INITIAL_COUNTDOWN_SEC);
  const [paused, setPaused] = useState<boolean>(false);
  const [triggered, setTriggered] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);
  const [nowTick, setNowTick] = useState<Date>(() => new Date());
  const deepLinkAnchorRef = useRef<HTMLAnchorElement | null>(null);
  const autoLaunchedRef = useRef<boolean>(false);

  const strings = useMemo(
    () => getPopupStrings(language, botUsername),
    [language, botUsername]
  );

  const telegramHttpsUrl = useMemo(
    () => getTelegramMiniAppLink(cleanCode, botUsername),
    [cleanCode, botUsername]
  );
  const telegramDeepUrl = useMemo(
    () => getTelegramDeepResolveUrl(cleanCode, botUsername),
    [cleanCode, botUsername]
  );

  const canonicalTimeText = useMemo(
    () => formatCanonicalTime(nowTick, language, true),
    [nowTick, language]
  );

  useEffect(() => {
    let active = true;
    fetchTelegramConfig()
      .then((cfg) => {
        if (!active) return;
        const serverBot = (cfg.botUsername || '').trim().replace(/^@+/, '');
        if (serverBot) setBotUsername(serverBot);
      })
      .catch(() => {
        // Keep Vite/fallback bot username
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const triggerTelegramDeepLink = useCallback(() => {
    if (autoLaunchedRef.current) return;
    autoLaunchedRef.current = true;
    setTriggered(true);
    try {
      deepLinkAnchorRef.current?.click();
    } catch {
      // Manual buttons remain visible as pop-up blocker fallback
    }
  }, []);

  useEffect(() => {
    if (!cleanCode || paused || triggered) return;
    if (countdown <= 0) {
      triggerTelegramDeepLink();
      return;
    }
    const timerId = window.setTimeout(() => {
      setCountdown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timerId);
  }, [cleanCode, paused, triggered, countdown, triggerTelegramDeepLink]);

  const handleCopyLink = async () => {
    setPaused(true);
    try {
      await navigator.clipboard.writeText(telegramHttpsUrl);
      setCopied(true);
      onCopied?.(
        language === 'id'
          ? 'Link referral Telegram disalin!'
          : 'Telegram referral link copied!'
      );
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      onCopied?.(telegramHttpsUrl);
    }
  };

  if (!cleanCode) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="tg-referral-popup-title"
      className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-[#05020C]/80 backdrop-blur-xl font-sans"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Hidden native tg:// protocol trigger for direct Telegram app launch */}
      <a
        ref={deepLinkAnchorRef}
        href={telegramDeepUrl}
        tabIndex={-1}
        aria-hidden="true"
        className="hidden"
      >
        Telegram
      </a>

      <div className="relative w-full max-w-[440px] rounded-3xl p-[1px] bg-gradient-to-br from-violet-500/75 via-amber-300/45 to-fuchsia-600/70 shadow-[0_24px_80px_rgba(88,28,135,0.55)]">
        <div className="relative rounded-[23px] bg-gradient-to-b from-[#170B2E]/95 via-[#100622]/96 to-[#080312]/98 backdrop-blur-2xl p-6 sm:p-7 overflow-hidden">
          {/* Subtle Ambient Purple-Gold Glow */}
          <div className="pointer-events-none absolute -top-24 -right-20 w-56 h-56 rounded-full bg-amber-400/10 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-24 -left-20 w-56 h-56 rounded-full bg-fuchsia-600/18 blur-3xl" />

          {/* Close Button */}
          <button
            type="button"
            onClick={onClose}
            aria-label={strings.stayWebBtn}
            className="absolute top-4 right-4 w-9 h-9 rounded-full bg-white/5 border border-violet-400/25 flex items-center justify-center text-violet-200 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="relative space-y-5">
            {/* Header Badge & Brand Emblem */}
            <div className="flex flex-col items-center text-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-violet-600/40 via-fuchsia-600/35 to-amber-400/30 border border-amber-300/40 flex items-center justify-center shadow-[0_0_28px_rgba(217,70,239,0.35)]">
                <Send className="w-6 h-6 text-amber-200" />
              </div>

              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-gradient-to-r from-violet-500/20 via-fuchsia-500/15 to-amber-400/20 border border-amber-300/35 text-[11px] font-bold tracking-wide text-amber-200">
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                <span>{strings.badge}</span>
              </span>

              <h2
                id="tg-referral-popup-title"
                className="text-xl sm:text-2xl font-extrabold tracking-tight text-white leading-snug"
              >
                {strings.title}
              </h2>

              <p className="text-xs sm:text-sm text-violet-100/80 leading-relaxed max-w-sm">
                {strings.subtitle}
              </p>
            </div>

            {/* Referral Code & Canonical WIB/UTC Time Pill */}
            <div className="rounded-2xl bg-[#1A0E35]/85 border border-violet-400/25 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-violet-200/75 flex items-center gap-1.5">
                  <Gem className="w-3.5 h-3.5 text-amber-300" />
                  <span>{strings.codeLabel}</span>
                </span>
                <span className="px-2.5 py-0.5 rounded-lg bg-amber-400/12 border border-amber-300/35 font-mono text-xs font-extrabold tracking-wider text-amber-200">
                  ref_{cleanCode}
                </span>
              </div>

              <div className="pt-2 border-t border-violet-400/15 flex items-center justify-between gap-2 text-[11px]">
                <span className="text-violet-200/70 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5 text-violet-300" />
                  <span>{strings.tzLabel}</span>
                </span>
                <span className="font-bold text-violet-100 tabular-nums">
                  {canonicalTimeText}
                </span>
              </div>
            </div>

            {/* Countdown Banner */}
            <div className="rounded-xl bg-[#0D061D]/90 border border-amber-300/25 px-3.5 py-2.5 flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-amber-100/95 leading-snug">
                {triggered
                  ? strings.countdownTriggered
                  : paused
                    ? strings.countdownPaused
                    : strings.countdownActive(countdown)}
              </p>
              {!triggered && (
                <button
                  type="button"
                  onClick={() => setPaused((p) => !p)}
                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-500/20 border border-violet-400/30 text-[11px] font-bold text-violet-100 hover:bg-violet-500/30 transition-colors"
                >
                  {paused ? (
                    <>
                      <Play className="w-3 h-3" />
                      <span>{strings.resumeBtn}</span>
                    </>
                  ) : (
                    <>
                      <Pause className="w-3 h-3" />
                      <span>{strings.pauseBtn}</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {/* Primary & Secondary Action Buttons (Always Clickable Even if Popup Blocker Prevents Auto-Trigger) */}
            <div className="space-y-2.5">
              <a
                href={telegramHttpsUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setPaused(true)}
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-amber-500 text-white text-sm font-extrabold shadow-[0_8px_28px_rgba(168,85,247,0.45)] hover:brightness-110 active:scale-[0.99] transition-all"
              >
                <Send className="w-4 h-4" />
                <span>{strings.openNowBtn}</span>
                <ExternalLink className="w-3.5 h-3.5 opacity-90" />
              </a>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1C1036] border border-amber-300/30 text-amber-100 text-xs font-bold hover:border-amber-300/60 hover:bg-[#241545] transition-colors"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-amber-300" />
                  )}
                  <span>{copied ? strings.copiedBtn : strings.copyBtn}</span>
                </button>

                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/5 border border-violet-400/25 text-violet-200 text-xs font-semibold hover:text-white hover:bg-white/10 transition-colors"
                >
                  <span>{strings.stayWebBtn}</span>
                </button>
              </div>
            </div>

            <p className="text-[11px] text-center text-violet-200/65 leading-relaxed">
              {strings.blockerHint}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default TelegramReferralRedirectModal;
