import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Zap } from 'lucide-react';
import { fetchFreePassStatusApi } from '../config/auth';
import { useDramaContext } from '../context/DramaContext';
import { AD_FREE_LABEL, formatFreePassCountdown } from '../utils/freePassCountdown';

/**
 * Event yang di-dispatch TelegramFreePassPopup saat klaim berhasil,
 * supaya badge langsung refresh tanpa reload halaman.
 */
export const FREE_PASS_CLAIMED_EVENT = 'ld:freepass-claimed';

const STATUS_REFRESH_MS = 60_000;
const TICK_MS = 1_000;

/**
 * Badge "Bebas Iklan" + timer countdown hidup untuk Free Pass 24 jam.
 *
 * - Hanya tampil saat free pass AKTIF (active=true dan freePassUntil di
 *   masa depan). Selain itu render null — tidak ada badge "tidak aktif".
 * - Countdown diperbarui tiap detik; saat mencapai 0, badge hilang dan
 *   status di-refresh sekali dari server.
 * - Status diambil dari fetchFreePassStatusApi() yang sudah ada (GET
 *   /api/tg/free-pass). Tanpa sesi (401) atau offline, badge diam-diam
 *   sembunyi — tidak pernah menampilkan error.
 */
export const FreePassBadge: React.FC<{ className?: string }> = ({ className = '' }) => {
  const { language, authToken } = useDramaContext();
  const [untilMs, setUntilMs] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const expiredRef = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const res = await fetchFreePassStatusApi(authToken ?? undefined);
      const until =
        res.active && res.freePassUntil ? new Date(res.freePassUntil).getTime() : Number.NaN;
      setUntilMs(Number.isFinite(until) && until > Date.now() ? until : null);
    } catch {
      // Tanpa sesi / offline / server error: badge tetap sembunyi.
      setUntilMs(null);
    }
  }, [authToken]);

  useEffect(() => {
    let alive = true;
    void refresh();
    const statusTimer = window.setInterval(() => {
      if (alive) void refresh();
    }, STATUS_REFRESH_MS);
    const tickTimer = window.setInterval(() => {
      if (alive) setNowMs(Date.now());
    }, TICK_MS);
    const onClaimed = () => {
      if (alive) void refresh();
    };
    window.addEventListener(FREE_PASS_CLAIMED_EVENT, onClaimed);
    return () => {
      alive = false;
      window.clearInterval(statusTimer);
      window.clearInterval(tickTimer);
      window.removeEventListener(FREE_PASS_CLAIMED_EVENT, onClaimed);
    };
  }, [refresh]);

  // Pass habis: sembunyikan badge dan refresh sekali dari server.
  useEffect(() => {
    if (untilMs === null) {
      expiredRef.current = false;
      return;
    }
    if (untilMs - nowMs <= 0 && !expiredRef.current) {
      expiredRef.current = true;
      setUntilMs(null);
      void refresh();
    }
  }, [untilMs, nowMs, refresh]);

  if (untilMs === null) return null;
  const remainingMs = untilMs - nowMs;
  if (remainingMs <= 0) return null;

  const label = AD_FREE_LABEL[language] ?? 'Ad-Free';
  const countdown = formatFreePassCountdown(remainingMs, language);
  return (
    <span
      role="status"
      aria-label={`${label} — ${countdown}`}
      title={`${label} — ${countdown}`}
      className={`inline-flex items-center gap-1.5 rounded-full border border-amber-300/50 bg-amber-400/15 px-2.5 py-1 text-[11px] font-bold text-amber-200 whitespace-nowrap shrink-0 ${className}`}
    >
      <Zap className="w-3.5 h-3.5 text-amber-300 fill-amber-300 shrink-0" />
      <span className="hidden sm:inline">{label}</span>
      <span className="tabular-nums">{countdown}</span>
    </span>
  );
};
