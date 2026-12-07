import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  CheckCircle2,
  ExternalLink,
  Gift,
  Megaphone,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import {
  fetchTelegramConfig,
  getTelegramBotUsername,
  getTelegramMiniAppLink,
} from '../config/auth';
import {
  DEFAULT_TELEGRAM_CHANNEL_URL,
  TG_JOIN_DISMISS_TTL_MS,
  TG_JOIN_POPUP_STORAGE_KEY,
  TG_JOIN_SEEN_TTL_MS,
  hasActiveTelegramJoinSuppression,
  isBotOrAutomatedBrowser,
  isCrawlerUserAgent,
  markTelegramJoinPopupShownToday,
  persistTelegramJoinPopupState,
  type TelegramJoinDismissAction,
} from '../utils/tgJoinPopup';
import type { LanguageCode } from '../types/drama';

export {
  DEFAULT_TELEGRAM_CHANNEL_URL,
  TG_JOIN_DISMISS_TTL_MS,
  TG_JOIN_POPUP_STORAGE_KEY,
  TG_JOIN_SEEN_TTL_MS,
  hasActiveTelegramJoinSuppression,
  isBotOrAutomatedBrowser,
  isCrawlerUserAgent,
  markTelegramJoinPopupShownToday,
  persistTelegramJoinPopupState,
  type TelegramJoinDismissAction,
};

interface TelegramJoinPopupProps {
  language: LanguageCode;
  onClose: () => void;
}

interface JoinPopupCopy {
  badge: string;
  title: string;
  subtitle: string;
  benefit1: string;
  benefit2: string;
  benefit3: string;
  joinBotBtn: string;
  joinChannelBtn: string;
  alreadyJoinedBtn: string;
  laterBtn: string;
  closeLabel: string;
}

function getJoinPopupCopy(
  lang: LanguageCode,
  botUsername: string
): JoinPopupCopy {
  switch (lang) {
    case 'id':
      return {
        badge: 'Bot & Channel Resmi Telegram',
        title: 'Gabung Bot Telegram LayarDrama',
        subtitle: `Akses cepat drama pendek sub Indo langsung dari Telegram (@${botUsername}), dapat notifikasi episode baru & putar Spin berhadiah GRAM.`,
        benefit1: 'Update episode drama & film terbaru setiap hari',
        benefit2: 'Klaim tiket Spin harian & kumpulkan saldo GRAM',
        benefit3: 'Simpan riwayat tontonan lebih praktis di Mini App',
        joinBotBtn: `Gabung Bot @${botUsername}`,
        joinChannelBtn: 'Gabung Channel',
        alreadyJoinedBtn: 'Sudah Gabung',
        laterBtn: 'Nanti Saja',
        closeLabel: 'Tutup',
      };
    case 'ms':
      return {
        badge: 'Bot & Saluran Rasmi Telegram',
        title: 'Sertai Bot Telegram LayarDrama',
        subtitle: `Tonton drama pendek terus dari Telegram (@${botUsername}), terima notifikasi episod baharu & putar ganjaran GRAM.`,
        benefit1: 'Kemas kini episod & drama baharu setiap hari',
        benefit2: 'Tebus tiket Spin harian & kumpul ganjaran GRAM',
        benefit3: 'Akses pantas terus melalui Telegram Mini App',
        joinBotBtn: `Sertai Bot @${botUsername}`,
        joinChannelBtn: 'Sertai Saluran',
        alreadyJoinedBtn: 'Sudah Sertai',
        laterBtn: 'Nanti Sahaja',
        closeLabel: 'Tutup',
      };
    case 'cn':
      return {
        badge: 'Telegram 官方机器人与频道',
        title: '加入 LayarDrama Telegram 机器人',
        subtitle: `通过 Telegram (@${botUsername}) 极速追更热门短剧，第一时间获取更新提醒并参与每日 GRAM 幸运抽奖。`,
        benefit1: '每日热门短剧与新集更新实时推送',
        benefit2: '领取每日 Spin 抽奖次数并赢取 GRAM 奖励',
        benefit3: '在 Telegram 小程序中同步记录与收藏',
        joinBotBtn: `立即加入 @${botUsername}`,
        joinChannelBtn: '加入官方频道',
        alreadyJoinedBtn: '我已加入',
        laterBtn: '以后再说',
        closeLabel: '关闭',
      };
    case 'vi':
      return {
        badge: 'Bot & Kênh Telegram Chính Thức',
        title: 'Tham gia Bot Telegram LayarDrama',
        subtitle: `Xem nhanh phim ngắn ngay trên Telegram (@${botUsername}), nhận thông báo tập mới & quay thưởng GRAM mỗi ngày.`,
        benefit1: 'Cập nhật tập phim & bộ mới mỗi ngày',
        benefit2: 'Nhận lượt Spin miễn phí và tích lũy thưởng GRAM',
        benefit3: 'Mở nhanh trong Telegram Mini App mọi lúc',
        joinBotBtn: `Tham gia Bot @${botUsername}`,
        joinChannelBtn: 'Vào Kênh',
        alreadyJoinedBtn: 'Đã Tham Gia',
        laterBtn: 'Để Sau',
        closeLabel: 'Đóng',
      };
    default:
      return {
        badge: 'Official Telegram Bot & Channel',
        title: 'Join LayarDrama Telegram Bot',
        subtitle: `Stream short dramas directly in Telegram (@${botUsername}), get instant new-episode alerts, and spin for daily GRAM rewards.`,
        benefit1: 'Daily alerts for trending dramas & new episodes',
        benefit2: 'Free daily Spin tickets & GRAM reward drops',
        benefit3: 'Instant watch history sync in Telegram Mini App',
        joinBotBtn: `Join Bot @${botUsername}`,
        joinChannelBtn: 'Join Channel',
        alreadyJoinedBtn: 'Already Joined',
        laterBtn: 'Maybe Later',
        closeLabel: 'Close',
      };
  }
}

export const TelegramJoinPopup: React.FC<TelegramJoinPopupProps> = ({
  language,
  onClose,
}) => {
  const [botUsername, setBotUsername] = useState<string>(() =>
    getTelegramBotUsername()
  );
  const [channelUrl, setChannelUrl] = useState<string>(
    DEFAULT_TELEGRAM_CHANNEL_URL
  );

  useEffect(() => {
    let active = true;
    fetchTelegramConfig()
      .then((cfg) => {
        if (!active) return;
        const serverBot = (cfg.botUsername || '').trim().replace(/^@+/, '');
        if (serverBot) setBotUsername(serverBot);
        const serverChannel = (cfg.telegramChannelUrl || '').trim();
        if (serverChannel && /^https?:\/\//i.test(serverChannel)) {
          setChannelUrl(serverChannel);
        }
      })
      .catch(() => {
        // Keep local defaults when /api/tg/config is unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  const handleDismiss = useCallback(
    (action: TelegramJoinDismissAction) => {
      persistTelegramJoinPopupState(action);
      onClose();
    },
    [onClose]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleDismiss('closed');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleDismiss]);

  const copy = useMemo(
    () => getJoinPopupCopy(language, botUsername),
    [language, botUsername]
  );
  const botUrl = useMemo(
    () => getTelegramMiniAppLink(undefined, botUsername),
    [botUsername]
  );

  if (isBotOrAutomatedBrowser()) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby="ld-tg-join-title"
      aria-describedby="ld-tg-join-desc"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleDismiss('closed');
      }}
      className="fixed inset-0 z-[105] flex items-end sm:items-center justify-center sm:p-6 bg-[#06020E]/75 backdrop-blur-sm touch-pan-y animate-in fade-in duration-150 font-['Plus_Jakarta_Sans',sans-serif]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-gradient-to-b from-[#1A0E33] via-[#120B24] to-[#0B0618] border-t sm:border border-violet-500/35 shadow-[0_24px_70px_rgba(0,0,0,0.92)] overflow-hidden"
      >
        <div
          aria-hidden="true"
          className="h-[2px] w-full bg-gradient-to-r from-violet-500 via-amber-300 to-fuchsia-500 opacity-90"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-44 bg-[radial-gradient(ellipse_at_top,rgba(139,92,246,0.28)_0%,transparent_72%)]"
        />
        <div
          aria-hidden="true"
          className="sm:hidden w-10 h-1 rounded-full bg-white/25 mx-auto mt-3"
        />

        <div className="relative z-10 p-5 sm:p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-violet-600/45 via-fuchsia-600/35 to-amber-400/30 border border-amber-300/40 flex items-center justify-center shadow-[0_0_24px_rgba(168,85,247,0.35)] shrink-0">
                <Send className="w-5 h-5 text-amber-200" />
              </div>
              <div className="min-w-0">
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-violet-500/20 border border-amber-300/30 text-[10px] font-bold tracking-wide text-amber-200">
                  <Sparkles className="w-3 h-3 text-amber-300 shrink-0" />
                  <span className="truncate">{copy.badge}</span>
                </span>
                <h2
                  id="ld-tg-join-title"
                  className="mt-1 text-lg sm:text-xl font-extrabold text-white leading-snug"
                >
                  {copy.title}
                </h2>
              </div>
            </div>

            <button
              type="button"
              onClick={() => handleDismiss('closed')}
              aria-label={copy.closeLabel}
              title={copy.closeLabel}
              className="inline-flex items-center justify-center w-10 h-10 -mt-1 -mr-1 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 text-white shadow-sm transition-colors shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <p
            id="ld-tg-join-desc"
            className="text-xs sm:text-sm text-violet-100/85 leading-relaxed"
          >
            {copy.subtitle}
          </p>

          <ul className="rounded-2xl bg-[#0D071D]/90 border border-violet-500/25 p-3.5 space-y-2.5 text-xs text-violet-100/90">
            <li className="flex items-center gap-2.5">
              <BellRing className="w-4 h-4 text-violet-300 shrink-0" />
              <span>{copy.benefit1}</span>
            </li>
            <li className="flex items-center gap-2.5">
              <Gift className="w-4 h-4 text-amber-300 shrink-0" />
              <span>{copy.benefit2}</span>
            </li>
            <li className="flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
              <span>{copy.benefit3}</span>
            </li>
          </ul>

          <div className="space-y-2.5 pt-1">
            <a
              href={botUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => handleDismiss('joined')}
              className="w-full min-h-[46px] px-5 py-3 rounded-2xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-amber-500 text-white font-extrabold text-sm shadow-[0_12px_32px_rgba(168,85,247,0.4)] hover:brightness-110 active:scale-[0.98] transition-all flex items-center justify-center gap-2"
            >
              <Send className="w-4 h-4 shrink-0" />
              <span>{copy.joinBotBtn}</span>
              <ExternalLink className="w-3.5 h-3.5 opacity-90 shrink-0" />
            </a>

            <div className="grid grid-cols-2 gap-2">
              <a
                href={channelUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => handleDismiss('joined')}
                className="min-h-[42px] px-3 py-2 rounded-xl bg-[#1C1036] border border-violet-400/30 text-violet-100 text-xs font-bold hover:border-violet-300/60 hover:bg-[#241545] transition-colors flex items-center justify-center gap-1.5"
              >
                <Megaphone className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span>{copy.joinChannelBtn}</span>
              </a>

              <button
                type="button"
                onClick={() => handleDismiss('already_joined')}
                className="min-h-[42px] px-3 py-2 rounded-xl bg-white/5 border border-violet-400/25 text-violet-100 text-xs font-semibold hover:text-white hover:bg-white/10 transition-colors flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                <span>{copy.alreadyJoinedBtn}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => handleDismiss('closed')}
              className="w-full min-h-[38px] px-4 py-1.5 rounded-xl text-xs font-medium text-violet-200/70 hover:text-white hover:bg-white/5 transition-colors"
            >
              {copy.laterBtn}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default TelegramJoinPopup;
