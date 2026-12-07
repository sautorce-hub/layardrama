import React, { useEffect, useState } from 'react';
import { Clapperboard, Clock, ExternalLink, Loader2, Play, Sparkles, Unlock, X } from 'lucide-react';
import { useDramaContext } from '../context/DramaContext';
import { formatCanonicalTime } from '../i18n/helpers';
import { getEpisodeAdBlockRange, MANDATORY_AD_URLS } from '../utils/adMonetization';
import type { DramaItem, LanguageCode } from '../types/drama';

interface EpisodeSupportModalProps {
  open: boolean;
  drama: DramaItem | null;
  targetEpisode: number;
  totalEpisodes?: number;
  adUrl: string;
  unlocking?: boolean;
  unlockError?: string | null;
  onConfirmContinue: (adUrl: string) => void | Promise<void>;
  onCancel: () => void;
}

interface SupportModalCopy {
  brandTag: string;
  freeBlockBadge: (start: number, end: number) => string;
  headingPrefix: (start: number, end: number) => string;
  episodeLabel: string;
  ofEpisodes: (total: number) => string;
  message: (start: number, end: number) => string;
  subNote: string;
  continueBtn: (start: number, end: number) => string;
  unlockingBtn: string;
  cancelBtn: string;
  closeLabel: string;
}

const SUPPORT_COPY: Record<LanguageCode, SupportModalCopy> = {
  id: {
    brandTag: 'Akses Gratis LayarDrama',
    freeBlockBadge: (start, end) => `Gratis 5 Episode (Ep ${start}–${end})`,
    headingPrefix: (start, end) => `Buka Episode ${start}–${end}`,
    episodeLabel: 'Episode',
    ofEpisodes: (total) => `${total} Eps`,
    message: (start, end) =>
      `Klik iklan sponsor di bawah ini sekali saja untuk membuka 5 episode beruntun gratis (Episode ${start} hingga ${end}) tanpa gangguan.`,
    subNote:
      'Iklan terbuka di tab baru melalui klik langsung. Setelah diklik, video langsung diputar dan 5 episode aktif tersimpan aman.',
    continueBtn: (start, end) => `Klik Iklan & Buka Ep ${start}–${end}`,
    unlockingBtn: 'Memverifikasi & Membuka 5 Episode...',
    cancelBtn: 'Tutup',
    closeLabel: 'Tutup',
  },
  en: {
    brandTag: 'LayarDrama Free Pass',
    freeBlockBadge: (start, end) => `5 Free Episodes (Ep ${start}–${end})`,
    headingPrefix: (start, end) => `Unlock Episodes ${start}–${end}`,
    episodeLabel: 'Episode',
    ofEpisodes: (total) => `${total} Eps`,
    message: (start, end) =>
      `Click the sponsor ad once below to unlock 5 consecutive episodes for free (Episodes ${start} to ${end}).`,
    subNote:
      'The ad opens safely in a new tab on your click, then playback resumes immediately with 5 episodes unlocked.',
    continueBtn: (start, end) => `Open Ad & Watch Ep ${start}–${end}`,
    unlockingBtn: 'Verifying & Unlocking 5 Episodes...',
    cancelBtn: 'Cancel',
    closeLabel: 'Close',
  },
  ms: {
    brandTag: 'Pas Percuma LayarDrama',
    freeBlockBadge: (start, end) => `Percuma 5 Episod (Ep ${start}–${end})`,
    headingPrefix: (start, end) => `Buka Episod ${start}–${end}`,
    episodeLabel: 'Episod',
    ofEpisodes: (total) => `${total} Eps`,
    message: (start, end) =>
      `Klik iklan penaja sekali di bawah untuk membuka 5 episod berturut-turut secara percuma (Episod ${start} hingga ${end}).`,
    subNote:
      'Iklan dibuka pada tab baharu melalui klik anda dan video terus dimainkan.',
    continueBtn: (start, end) => `Buka Iklan & Tonton Ep ${start}–${end}`,
    unlockingBtn: 'Mengesahkan & Membuka 5 Episod...',
    cancelBtn: 'Batal',
    closeLabel: 'Tutup',
  },
  cn: {
    brandTag: 'LayarDrama 免费观影',
    freeBlockBadge: (start, end) => `免费解锁 5 集 (第 ${start}–${end} 集)`,
    headingPrefix: (start, end) => `解锁第 ${start}–${end} 集`,
    episodeLabel: '第',
    ofEpisodes: (total) => `共 ${total} 集`,
    message: (start, end) =>
      `点击下方赞助广告一次，即可免费连续解锁 5 集（第 ${start} 至 ${end} 集）。`,
    subNote: '点击后将在新标签页打开广告，当前剧集将立即继续播放。',
    continueBtn: (start, end) => `点击广告并观看第 ${start}–${end} 集`,
    unlockingBtn: '正在验证并解锁 5 集...',
    cancelBtn: '取消',
    closeLabel: '关闭',
  },
  vi: {
    brandTag: 'Vé Miễn Phí LayarDrama',
    freeBlockBadge: (start, end) => `Miễn phí 5 Tập (Tập ${start}–${end})`,
    headingPrefix: (start, end) => `Mở khóa Tập ${start}–${end}`,
    episodeLabel: 'Tập',
    ofEpisodes: (total) => `${total} Tập`,
    message: (start, end) =>
      `Nhấn một lần vào liên kết tài trợ bên dưới để mở khóa miễn phí 5 tập liên tiếp (Tập ${start} đến ${end}).`,
    subNote:
      'Trang quảng cáo mở ở tab mới khi bạn nhấn và video sẽ phát ngay lập tức.',
    continueBtn: (start, end) => `Mở Quảng Cáo & Xem Tập ${start}–${end}`,
    unlockingBtn: 'Đang xác minh & mở khóa 5 tập...',
    cancelBtn: 'Hủy',
    closeLabel: 'Đóng',
  },
  es: {
    brandTag: 'Pase Gratis LayarDrama',
    freeBlockBadge: (start, end) => `5 Episodios Gratis (Ep ${start}–${end})`,
    headingPrefix: (start, end) => `Desbloquear Episodios ${start}–${end}`,
    episodeLabel: 'Episodio',
    ofEpisodes: (total) => `${total} Eps`,
    message: (start, end) =>
      `Haz clic una vez en el anuncio patrocinado para desbloquear gratis 5 episodios seguidos (Episodios ${start} al ${end}).`,
    subNote:
      'El anuncio se abre en una nueva pestaña y el video se reanudará inmediatamente.',
    continueBtn: (start, end) => `Abrir Anuncio y Ver Ep ${start}–${end}`,
    unlockingBtn: 'Verificando y desbloqueando 5 episodios...',
    cancelBtn: 'Cancelar',
    closeLabel: 'Cerrar',
  },
  ko: {
    brandTag: 'LayarDrama 무료 패스',
    freeBlockBadge: (start, end) => `5화 무료 잠금 해제 (${start}–${end}화)`,
    headingPrefix: (start, end) => `${start}–${end}화 잠금 해제`,
    episodeLabel: '에피소드',
    ofEpisodes: (total) => `총 ${total}화`,
    message: (start, end) =>
      `아래 스폰서 광고를 한 번 클릭하면 연속 5화(${start}화~${end}화)가 무료로 열립니다.`,
    subNote:
      '클릭 시 새 탭에서 광고가 열리며 선택한 에피소드가 즉시 재생됩니다.',
    continueBtn: (start, end) => `광고 열고 ${start}–${end}화 시청`,
    unlockingBtn: '5화 잠금 해제 확인 중...',
    cancelBtn: '취소',
    closeLabel: '닫기',
  },
  ja: {
    brandTag: 'LayarDrama 無料パス',
    freeBlockBadge: (start, end) => `5話無料アンロック (第${start}–${end}話)`,
    headingPrefix: (start, end) => `第${start}–${end}話をアンロック`,
    episodeLabel: 'エピソード',
    ofEpisodes: (total) => `全${total}話`,
    message: (start, end) =>
      `下のスポンサー広告を1回クリックすると、連続5話（第${start}〜${end}話）が無料で視聴できます。`,
    subNote:
      'クリックすると新しいタブで広告が開き、すぐに動画が再生されます。',
    continueBtn: (start, end) => `広告を開いて第${start}–${end}話を再生`,
    unlockingBtn: '5話アンロックを確認中...',
    cancelBtn: 'キャンセル',
    closeLabel: '閉じる',
  },
  th: {
    brandTag: 'สิทธิ์ชมฟรี LayarDrama',
    freeBlockBadge: (start, end) => `ฟรี 5 ตอน (ตอนที่ ${start}–${end})`,
    headingPrefix: (start, end) => `ปลดล็อกตอนที่ ${start}–${end}`,
    episodeLabel: 'ตอนที่',
    ofEpisodes: (total) => `${total} ตอน`,
    message: (start, end) =>
      `คลิกโฆษณาผู้สนับสนุนด้านล่างเพียงครั้งเดียวเพื่อปลดล็อกฟรี 5 ตอนต่อเนื่อง (ตอนที่ ${start} ถึง ${end})`,
    subNote:
      'โฆษณาจะเปิดในแท็บใหม่เมื่อคุณคลิก และวิดีโอจะเล่นต่อทันที',
    continueBtn: (start, end) => `เปิดโฆษณาและดูตอน ${start}–${end}`,
    unlockingBtn: 'กำลังตรวจสอบและปลดล็อก 5 ตอน...',
    cancelBtn: 'ยกเลิก',
    closeLabel: 'ปิด',
  },
  tl: {
    brandTag: 'LayarDrama Free Pass',
    freeBlockBadge: (start, end) => `5 Libreng Episode (Ep ${start}–${end})`,
    headingPrefix: (start, end) => `Buksan ang Episode ${start}–${end}`,
    episodeLabel: 'Episode',
    ofEpisodes: (total) => `${total} Eps`,
    message: (start, end) =>
      `I-click nang isang beses ang sponsor ad sa ibaba para mabuksan nang libre ang 5 magkakasunod na episode (Ep ${start} hanggang ${end}).`,
    subNote:
      'Magbubukas ang ad sa bagong tab kapag na-click at agad na magpe-play ang episode dito.',
    continueBtn: (start, end) => `Buksan ang Ad at Panoorin Ep ${start}–${end}`,
    unlockingBtn: 'Binubuksan ang 5 Episode...',
    cancelBtn: 'Kanselahin',
    closeLabel: 'Isara',
  },
};

export const EpisodeSupportModal: React.FC<EpisodeSupportModalProps> = ({
  open,
  drama,
  targetEpisode,
  totalEpisodes = 0,
  adUrl,
  unlocking = false,
  unlockError = null,
  onConfirmContinue,
  onCancel,
}) => {
  const { language } = useDramaContext();
  const [thumbBroken, setThumbBroken] = useState(false);

  useEffect(() => {
    setThumbBroken(false);
  }, [drama?.bookId, drama?.cover]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [open, onCancel]);

  if (!open || !drama) return null;

  const copy = SUPPORT_COPY[language] || SUPPORT_COPY.en;
  const effectiveTotal = totalEpisodes > 0 ? totalEpisodes : drama.chapterCount;
  const { start, end } = getEpisodeAdBlockRange(targetEpisode, effectiveTotal);
  const resolvedAdUrl = adUrl || MANDATORY_AD_URLS[0];
  const canonicalClock = formatCanonicalTime(Date.now(), language);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="kd-episode-support-title"
      aria-describedby="kd-episode-support-desc"
      data-hud-control="true"
      onClick={(e) => {
        e.stopPropagation();
        onCancel();
      }}
      className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center sm:p-6 bg-[#06020E]/85 backdrop-blur-md animate-in fade-in duration-150 font-['Plus_Jakarta_Sans',sans-serif]"
    >
      <div
        data-hud-control="true"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-gradient-to-b from-[#1A0E33] via-[#120B24] to-[#0B0618] border-t sm:border border-violet-500/35 shadow-[0_24px_70px_rgba(0,0,0,0.92)] overflow-hidden"
      >
        {/* Top violet-gold accent hairline & radial glow */}
        <div
          aria-hidden="true"
          className="h-[2px] w-full bg-gradient-to-r from-violet-500 via-amber-300 to-fuchsia-500 opacity-90"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-48 bg-[radial-gradient(ellipse_at_top,rgba(139,92,246,0.28)_0%,transparent_72%)]"
        />

        {/* Mobile bottom-sheet drag handle */}
        <div
          aria-hidden="true"
          className="sm:hidden w-10 h-1 rounded-full bg-white/25 mx-auto mt-3"
        />

        <div className="relative z-10 p-5 sm:p-6 space-y-5">
          {/* Header Row: Poster + Title + Block Metadata + Close */}
          <div className="flex items-start gap-3.5">
            <div className="w-14 aspect-[2/3] rounded-xl overflow-hidden bg-[#1A1033] ring-1 ring-violet-400/25 shadow-lg shrink-0">
              {drama.cover && !thumbBroken ? (
                <img
                  src={drama.cover}
                  alt={drama.title}
                  draggable={false}
                  referrerPolicy="no-referrer"
                  onError={() => setThumbBroken(true)}
                  className="w-full h-full object-cover object-top select-none"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#2B154C] to-[#120B24]">
                  <Clapperboard className="w-5 h-5 text-violet-300 opacity-80" />
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 pt-0.5 space-y-1 select-none">
              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-200">
                <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span className="truncate">{copy.brandTag}</span>
              </div>

              <p className="text-sm sm:text-base font-bold text-white line-clamp-2 leading-snug">
                {drama.title}
              </p>

              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-violet-200/75 tabular-nums">
                <span className="px-2 py-0.5 rounded bg-violet-500/20 border border-violet-400/35 text-[11px] font-bold text-violet-100">
                  {copy.freeBlockBadge(start, end)}
                </span>
                {effectiveTotal > 1 && (
                  <span>{copy.ofEpisodes(effectiveTotal)}</span>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={onCancel}
              aria-label={copy.closeLabel}
              className="inline-flex items-center justify-center w-11 h-11 -mt-1.5 -mr-1.5 rounded-full text-violet-200/70 hover:text-white hover:bg-white/10 transition-colors duration-150 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Copy + Canonical Time */}
          <div className="space-y-2.5 border-t border-violet-500/20 pt-4 select-none">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="kd-episode-support-title"
                className="text-lg sm:text-xl font-extrabold text-white tracking-tight leading-snug tabular-nums"
                style={{ textWrap: 'balance' }}
              >
                {copy.headingPrefix(start, end)}
              </h2>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0B0618] border border-violet-500/25 text-[10px] font-semibold text-violet-200/80 tabular-nums">
                <Clock className="w-3 h-3 text-amber-300" />
                <span>{canonicalClock}</span>
              </span>
            </div>

            <p
              id="kd-episode-support-desc"
              className="text-sm text-violet-100/90 leading-relaxed"
            >
              {copy.message(start, end)}
            </p>
            <p className="text-xs text-violet-200/70 leading-relaxed">
              {copy.subNote}
            </p>

            {unlockError && (
              <p className="text-xs font-semibold text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
                {unlockError}
              </p>
            )}
          </div>

          {/* Primary Native Anchor Ad CTA (Zero window.open) & Cancel */}
          <div className="space-y-2.5 pt-1">
            <a
              href={resolvedAdUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-support-continue="true"
              onClick={(e) => {
                if (unlocking) {
                  e.preventDefault();
                  return;
                }
                void onConfirmContinue(resolvedAdUrl);
              }}
              className="w-full min-h-[48px] px-6 py-3 rounded-2xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-amber-500 text-white font-extrabold text-sm shadow-[0_12px_32px_rgba(168,85,247,0.4)] hover:brightness-110 active:scale-[0.98] transition-all duration-150 flex items-center justify-center gap-2 whitespace-nowrap tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
            >
              {unlocking ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>{copy.unlockingBtn}</span>
                </>
              ) : (
                <>
                  <Unlock className="w-4 h-4 shrink-0" />
                  <span>{copy.continueBtn(start, end)}</span>
                  <ExternalLink className="w-3.5 h-3.5 opacity-90 shrink-0" />
                </>
              )}
            </a>

            <button
              type="button"
              data-support-cancel="true"
              onClick={onCancel}
              className="w-full min-h-[44px] px-5 py-2.5 rounded-2xl bg-white/8 hover:bg-white/14 border border-violet-400/20 text-xs sm:text-sm font-semibold text-violet-100 transition-colors duration-150 whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 flex items-center justify-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5 opacity-75" />
              <span>{copy.cancelBtn}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
