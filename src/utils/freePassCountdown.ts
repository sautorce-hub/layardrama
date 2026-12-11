import type { LanguageCode } from '../types/drama';

/**
 * Label badge "Bebas Iklan" per bahasa situs.
 * Dipakai FreePassBadge; fallback ke Inggris kalau bahasa tidak ada di peta.
 */
export const AD_FREE_LABEL: Record<LanguageCode, string> = {
  id: 'Bebas Iklan',
  en: 'Ad-Free',
  cn: '无广告',
  vi: 'Không quảng cáo',
  es: 'Sin anuncios',
  pt: 'Sem anúncios',
  ko: '광고 없음',
  ja: '広告なし',
  th: 'ไม่มีโฆษณา',
  ar: 'بدون إعلانات',
  ms: 'Tiada Iklan',
  tl: 'Walang Ads',
};

const DAY_WORD: Record<LanguageCode, string> = {
  id: 'hari',
  en: 'day',
  cn: '天',
  vi: 'ngày',
  es: 'día',
  pt: 'dia',
  ko: '일',
  ja: '日',
  th: 'วัน',
  ar: 'يوم',
  ms: 'hari',
  tl: 'araw',
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Format sisa waktu free pass jadi countdown JJ:MM:DD.
 * Kalau sisa >= 24 jam, tampilkan "N hari JJ:MM:DD"
 * (misal "1 hari 01:00:00" / "1 day 01:00:00").
 */
export function formatFreePassCountdown(remainingMs: number, language: LanguageCode): string {
  const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const clock = `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`;
  if (days <= 0) return clock;
  const dayWord = DAY_WORD[language] ?? 'day';
  const plural = days > 1 && language === 'en' ? 's' : '';
  return `${days} ${dayWord}${plural} ${clock}`;
}
