import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  LogOut,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import type { ToastItem } from '../types/drama';

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export const ToastContainer: React.FC<ToastContainerProps> = ({
  toasts,
  onDismiss,
}) => {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-20 md:bottom-6 right-4 sm:right-6 z-[90] flex flex-col gap-2.5 w-[calc(100vw-2rem)] sm:w-[360px] max-w-[360px] pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((toast) => {
        const variant =
          toast.variant ||
          (toast.tone === 'error' ? 'error' : 'default');
        const durationMs = toast.durationMs ?? 3800;

        const frameToneClass =
          toast.tone === 'purple'
            ? 'border-violet-400/40'
            : variant === 'signin'
            ? 'border-emerald-400/35'
            : variant === 'blocked' || variant === 'error'
            ? 'border-red-500/40'
            : 'border-violet-500/25';

        const radialGlow =
          toast.tone === 'purple'
            ? 'radial-gradient(circle at 10% 15%, rgba(168,85,247,0.22), transparent 62%)'
            : variant === 'signin'
            ? 'radial-gradient(circle at 10% 15%, rgba(16,185,129,0.16), transparent 62%)'
            : variant === 'blocked' || variant === 'error'
            ? 'radial-gradient(circle at 10% 15%, rgba(239,68,68,0.16), transparent 62%)'
            : 'radial-gradient(circle at 10% 15%, rgba(139,92,246,0.12), transparent 62%)';

        const sweepBarColor =
          toast.tone === 'purple'
            ? 'bg-gradient-to-r from-violet-400 to-fuchsia-500'
            : variant === 'signin'
            ? 'bg-gradient-to-r from-emerald-300 to-emerald-500'
            : variant === 'blocked' || variant === 'error'
            ? 'bg-gradient-to-r from-red-400 to-red-600'
            : 'bg-violet-400/45';

        return (
          <div
            key={toast.id}
            role="status"
            className={`toast-hud-enter pointer-events-auto relative overflow-hidden rounded-2xl bg-[#120B24]/96 backdrop-blur-2xl shadow-[0_18px_48px_rgba(8,4,18,0.88)] border ${frameToneClass}`}
          >
            <div
              aria-hidden="true"
              className="absolute inset-0 pointer-events-none"
              style={{ background: radialGlow }}
            />

            <div className="relative flex items-center gap-3 px-4 py-3">
              {variant === 'signin' ? (
                <div className="relative w-10 h-10 shrink-0">
                  {toast.photoURL ? (
                    <img
                      src={toast.photoURL}
                      alt={toast.userName || 'Account'}
                      referrerPolicy="no-referrer"
                      className="w-10 h-10 rounded-full object-cover border border-emerald-400/50"
                    />
                  ) : (
                    <div
                      className="w-10 h-10 rounded-full flex items-center justify-center text-xs font-extrabold text-white border border-emerald-400/50"
                      style={{ backgroundColor: toast.avatarColor || '#8B5CF6' }}
                    >
                      {toast.avatarInitials || 'LD'}
                    </div>
                  )}
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 bg-[#120B24] rounded-full absolute -bottom-0.5 -right-0.5" />
                </div>
              ) : variant === 'signout' ? (
                <div className="w-10 h-10 rounded-xl bg-violet-500/15 border border-violet-400/25 flex items-center justify-center shrink-0 text-violet-100">
                  <LogOut className="w-4 h-4" />
                </div>
              ) : variant === 'blocked' ? (
                <div className="w-10 h-10 rounded-xl bg-red-500/15 border border-red-500/35 flex items-center justify-center shrink-0 text-red-400">
                  <ShieldAlert className="w-4 h-4" />
                </div>
              ) : variant === 'error' ? (
                <div className="w-10 h-10 rounded-xl bg-red-500/15 border border-red-500/35 flex items-center justify-center shrink-0 text-red-400">
                  <AlertTriangle className="w-4 h-4" />
                </div>
              ) : (
                <div className="w-9 h-9 rounded-xl bg-violet-500/20 border border-violet-400/35 flex items-center justify-center shrink-0 text-violet-300">
                  <Sparkles className="w-4 h-4" />
                </div>
              )}

              <div className="min-w-0 flex-1">
                {variant === 'signin' ? (
                  <>
                    <p className="text-[11px] font-semibold text-emerald-300 truncate">
                      {toast.title || 'Masuk Akun Berhasil'}
                    </p>
                    <p className="text-sm font-bold text-white truncate">
                      {toast.userName || toast.message}
                    </p>
                    {(toast.subtitle || toast.userEmail) && (
                      <p className="text-[11px] text-violet-200/75 truncate">
                        {toast.subtitle || toast.userEmail}
                      </p>
                    )}
                  </>
                ) : variant === 'signout' ? (
                  <>
                    <p className="text-xs font-bold text-white truncate">
                      {toast.title || toast.message}
                    </p>
                    {toast.subtitle && (
                      <p className="text-[11px] text-violet-200/75 leading-snug mt-0.5">
                        {toast.subtitle}
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    {toast.title && (
                      <p
                        className={`text-xs font-bold truncate ${
                          variant === 'blocked' || variant === 'error'
                            ? 'text-red-300'
                            : 'text-white'
                        }`}
                      >
                        {toast.title}
                      </p>
                    )}
                    <p
                      className={`leading-snug ${
                        toast.title
                          ? 'text-[11px] text-violet-100/85 mt-0.5'
                          : 'text-xs font-medium text-[#FAFAFA]'
                      }`}
                    >
                      {toast.subtitle || toast.message}
                    </p>
                  </>
                )}
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {toast.actionLabel && toast.onAction && (
                  <button
                    type="button"
                    onClick={() => {
                      toast.onAction?.();
                      onDismiss(toast.id);
                    }}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg bg-violet-500/20 hover:bg-violet-500/35 text-[11px] font-semibold text-white transition-colors whitespace-nowrap"
                  >
                    {toast.actionLabel}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onDismiss(toast.id)}
                  aria-label="Dismiss notification"
                  className="min-w-[34px] min-h-[34px] rounded-lg hover:bg-white/10 text-violet-200/70 hover:text-white flex items-center justify-center transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="h-[2px] w-full bg-white/5 overflow-hidden">
              <div
                className={`toast-sweep-bar h-full w-full ${sweepBarColor}`}
                style={{ animationDuration: `${durationMs}ms` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};
