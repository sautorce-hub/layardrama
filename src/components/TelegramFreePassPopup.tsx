import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  Play,
  Send,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import {
  claimFreePassApi,
  fetchFreePassStatusApi,
  fetchTelegramConfig,
  getTelegramBotUsername,
  isTelegramMiniAppContext,
  type FreePassStatusPayload,
} from '../config/auth';
import { useDramaContext } from '../context/DramaContext';
import {
  FREE_PASS_CHANNEL_URL,
  formatFreePassUntil,
  hasClaimedFreePassLocally,
  markFreePassClaimedLocally,
  persistFreePassPopupState,
} from '../utils/tgFreePassPopup';
import { isBotOrAutomatedBrowser } from '../utils/tgJoinPopup';

export {
  FREE_PASS_CHANNEL_URL,
  formatFreePassUntil,
  hasClaimedFreePassLocally,
  markFreePassClaimedLocally,
  persistFreePassPopupState,
};

type FreePassPhase = 'checking' | 'ready' | 'claiming' | 'success' | 'already' | 'active';

interface TelegramFreePassPopupProps {
  /** Telegram Mini App session token. Falls back to the DramaContext token. */
  authToken?: string | null;
  onClose: () => void;
  onClaimed?: (freePassUntil: string) => void;
}

/**
 * "Watch Ad-Free for 24 Hours!" promo popup (English-only, premium dark design).
 *
 * Two modes:
 * - Inside the Telegram Mini App (window.Telegram.WebApp.initData present):
 *   the "I've Joined — Claim My Ad-Free 24 Hours" button calls
 *   POST /api/tg/claim-free-pass with the verified Mini App session. The
 *   server verifies channel membership via the Bot API and grants the pass
 *   exactly once.
 * - Plain web (no Telegram session): there is no Telegram uid to claim for,
 *   so the popup directs the visitor into Telegram instead — "Claim in
 *   Telegram" opens the bot Mini App with startapp=freepass, which re-opens
 *   this popup inside Telegram where the claim can execute.
 *
 * The popup never shows when the pass is already active or already claimed:
 * in Mini App mode the status endpoint is checked on mount, and a successful
 * claim is remembered in localStorage for the web.
 */
export const TelegramFreePassPopup: React.FC<TelegramFreePassPopupProps> = ({
  authToken: authTokenProp,
  onClose,
  onClaimed,
}) => {
  const { authToken: contextAuthToken } = useDramaContext();
  const authToken = authTokenProp ?? contextAuthToken;
  const inTelegram = isTelegramMiniAppContext();

  const [botUsername, setBotUsername] = useState<string>(() => getTelegramBotUsername());
  const [channelUrl, setChannelUrl] = useState<string>(FREE_PASS_CHANNEL_URL);
  const [phase, setPhase] = useState<FreePassPhase>(inTelegram ? 'checking' : 'ready');
  const [status, setStatus] = useState<FreePassStatusPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [claimedUntil, setClaimedUntil] = useState<string>('');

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

  useEffect(() => {
    if (!inTelegram) return;
    let active = true;
    fetchFreePassStatusApi(authToken)
      .then((res) => {
        if (!active) return;
        setStatus(res);
        if (res.active && res.freePassUntil) {
          setClaimedUntil(res.freePassUntil);
          setPhase('active');
        } else if (res.claimed) {
          setClaimedUntil(res.freePassUntil || '');
          setPhase('already');
        } else {
          setPhase('ready');
        }
      })
      .catch(() => {
        // Status check is best-effort: the claim attempt surfaces the real error.
        if (active) setPhase('ready');
      });
    return () => {
      active = false;
    };
  }, [inTelegram, authToken]);

  const handleDismiss = useCallback(
    (action: 'claimed' | 'closed') => {
      persistFreePassPopupState(action);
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

  const handleClaim = useCallback(async () => {
    if (!inTelegram) return;
    setError(null);
    setPhase('claiming');
    try {
      const res = await claimFreePassApi(authToken);
      if (res.ok && res.freePassUntil) {
        setClaimedUntil(res.freePassUntil);
        setStatus(res);
        markFreePassClaimedLocally();
        setPhase('success');
        window.dispatchEvent(
          new CustomEvent('ld:freepass-claimed', { detail: { freePassUntil: res.freePassUntil } })
        );
        onClaimed?.(res.freePassUntil);
        return;
      }
      if (res.reason === 'already_claimed') {
        setClaimedUntil(res.freePassUntil || '');
        setPhase('already');
        return;
      }
      if (res.reason === 'not_joined') {
        setError('Please join the channel first — tap Join Channel above, then try again.');
        setPhase('ready');
        return;
      }
      if (res.reason === 'telegram_not_linked') {
        setError('Please open LayarDrama via the Telegram Mini App first, then claim.');
        setPhase('ready');
        return;
      }
      setError(res.error || 'Could not claim your free pass. Please try again.');
      setPhase('ready');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not claim your free pass. Please try again.');
      setPhase('ready');
    }
  }, [inTelegram, authToken, onClaimed]);

  if (isBotOrAutomatedBrowser()) {
    return null;
  }

  const miniAppClaimUrl = `https://t.me/${botUsername}?startapp=freepass`;
  const untilLabel = formatFreePassUntil(claimedUntil || status?.freePassUntil);
  const claiming = phase === 'claiming';

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby="ld-tg-freepass-title"
      aria-describedby="ld-tg-freepass-desc"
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
                <Zap className="w-5 h-5 text-amber-200" />
              </div>
              <div className="min-w-0">
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-violet-500/20 border border-amber-300/30 text-[10px] font-bold tracking-wide text-amber-200">
                  <Sparkles className="w-3 h-3 text-amber-300 shrink-0" />
                  <span className="truncate">Limited Offer · Telegram Exclusive</span>
                </span>
                <h2
                  id="ld-tg-freepass-title"
                  className="mt-1 text-lg sm:text-xl font-extrabold text-white leading-snug"
                >
                  Watch Ad-Free for 24 Hours!
                </h2>
              </div>
            </div>

            <button
              type="button"
              onClick={() => handleDismiss('closed')}
              aria-label="Close"
              title="Close"
              className="inline-flex items-center justify-center w-10 h-10 -mt-1 -mr-1 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 text-white shadow-sm transition-colors shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {phase === 'checking' ? (
            <div className="flex items-center gap-2.5 py-6 text-sm text-violet-100/85">
              <Loader2 className="w-4 h-4 animate-spin text-amber-300" />
              <span>Checking your free pass status…</span>
            </div>
          ) : phase === 'success' || phase === 'active' ? (
            <>
              <div className="rounded-2xl bg-emerald-500/10 border border-emerald-400/35 p-4 space-y-2">
                <p className="flex items-center gap-2 text-sm font-extrabold text-emerald-300">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    {phase === 'success'
                      ? "You're watching ad-free for 24 hours!"
                      : 'Your free pass is active!'}
                  </span>
                </p>
                <p className="flex items-center gap-2 text-xs text-emerald-100/90">
                  <Clock className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Ad-free until <strong>{untilLabel || 'soon'}</strong> — every episode,
                    no ad gate.
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleDismiss('claimed')}
                className="w-full min-h-[46px] px-5 py-3 rounded-2xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-amber-500 text-white font-extrabold text-sm shadow-[0_12px_32px_rgba(168,85,247,0.4)] hover:brightness-110 active:scale-[0.98] transition-all flex items-center justify-center gap-2"
              >
                <Play className="w-4 h-4 shrink-0" />
                <span>Start Watching</span>
              </button>
            </>
          ) : phase === 'already' ? (
            <>
              <div className="rounded-2xl bg-[#0D071D]/90 border border-violet-500/25 p-4 space-y-2">
                <p className="flex items-center gap-2 text-sm font-extrabold text-white">
                  <CheckCircle2 className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>You already claimed your 24 free hours</span>
                </p>
                <p className="text-xs text-violet-100/85 leading-relaxed">
                  {untilLabel
                    ? `Your one-time free pass ended on ${untilLabel}.`
                    : 'The 24-hour free pass can only be claimed once per account.'}{' '}
                  Keep watching with the usual 2 sponsor ads per 4 episodes, or join the
                  channel for daily Spin rewards.
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleDismiss('closed')}
                className="w-full min-h-[46px] px-5 py-3 rounded-2xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-amber-500 text-white font-extrabold text-sm shadow-[0_12px_32px_rgba(168,85,247,0.4)] hover:brightness-110 active:scale-[0.98] transition-all flex items-center justify-center gap-2"
              >
                <Play className="w-4 h-4 shrink-0" />
                <span>Keep Watching</span>
              </button>
            </>
          ) : (
            <>
              <p
                id="ld-tg-freepass-desc"
                className="text-xs sm:text-sm text-violet-100/85 leading-relaxed"
              >
                Join our Telegram channel and unlock{' '}
                <strong className="text-amber-200">24 full hours with zero ads</strong> — every
                episode, no sponsor gate. One claim per account, ever.
              </p>

              <ul className="rounded-2xl bg-[#0D071D]/90 border border-violet-500/25 p-3.5 space-y-2.5 text-xs text-violet-100/90">
                <li className="flex items-center gap-2.5">
                  <Zap className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>No sponsor ads on any episode for 24 hours</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
                  <span>Every locked episode block opens instantly</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <Clock className="w-4 h-4 text-violet-300 shrink-0" />
                  <span>Claim once — 24 full hours, starting the moment you claim</span>
                </li>
              </ul>

              {error && (
                <p role="alert" className="rounded-xl bg-rose-500/10 border border-rose-400/40 px-3.5 py-2.5 text-xs font-semibold text-rose-200">
                  {error}
                </p>
              )}

              <div className="space-y-2.5 pt-1">
                <a
                  href={channelUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[46px] px-5 py-3 rounded-2xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-amber-500 text-white font-extrabold text-sm shadow-[0_12px_32px_rgba(168,85,247,0.4)] hover:brightness-110 active:scale-[0.98] transition-all flex items-center justify-center gap-2"
                >
                  <Send className="w-4 h-4 shrink-0" />
                  <span>Join Channel</span>
                  <ExternalLink className="w-3.5 h-3.5 opacity-90 shrink-0" />
                </a>

                {inTelegram ? (
                  <button
                    type="button"
                    disabled={claiming}
                    onClick={() => void handleClaim()}
                    className="w-full min-h-[46px] px-5 py-3 rounded-2xl bg-white/10 border border-amber-300/50 text-amber-100 font-extrabold text-sm hover:bg-white/15 active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    {claiming ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    )}
                    <span>
                      {claiming
                        ? 'Claiming your free pass…'
                        : "I've Joined — Claim My Ad-Free 24 Hours"}
                    </span>
                  </button>
                ) : (
                  <a
                    href={miniAppClaimUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[46px] px-5 py-3 rounded-2xl bg-white/10 border border-amber-300/50 text-amber-100 font-extrabold text-sm hover:bg-white/15 active:scale-[0.98] transition-all flex items-center justify-center gap-2"
                  >
                    <Send className="w-4 h-4 shrink-0" />
                    <span>Claim in Telegram</span>
                    <ExternalLink className="w-3.5 h-3.5 opacity-90 shrink-0" />
                  </a>
                )}

                <p className="text-center text-[11px] leading-relaxed text-violet-200/60">
                  {inTelegram
                    ? 'We check your channel membership automatically — no screenshot needed.'
                    : 'Claiming happens inside the Telegram Mini App, where your Telegram account is verified.'}
                </p>

                <button
                  type="button"
                  onClick={() => handleDismiss('closed')}
                  className="w-full min-h-[38px] px-4 py-1.5 rounded-xl text-xs font-medium text-violet-200/70 hover:text-white hover:bg-white/5 transition-colors"
                >
                  Maybe later
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default TelegramFreePassPopup;
