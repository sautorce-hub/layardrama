import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Heart,
  Bookmark,
  Clapperboard,
  HelpCircle,
  LogOut,
  CheckCircle2,
  Sparkles,
  ChevronRight,
  Flame,
  Crown,
  Loader2,
  AlertCircle,
  LayoutDashboard,
  Mail,
  Lock,
  Eye,
  EyeOff,
  UserPlus,
  LogIn,
  Gift,
  History,
  MessageSquare,
} from 'lucide-react';
import { isTelegramMiniAppContext, renderGoogleCredentialButton } from '../config/auth';
import { useDramaContext } from '../context/DramaContext';

const EMAIL_INPUT_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function GoogleGIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.1.74-2.51 1.18-4.22 1.18-3.24 0-5.99-2.19-6.97-5.13H1.03v3.14C3.04 21.19 7.21 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.03 14.04c-.25-.74-.39-1.54-.39-2.36 0-.82.14-1.62.39-2.36V6.18H1.03A11.98 11.98 0 0 0 0 11.68c0 1.93.46 3.76 1.03 5.5l4-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.04 2.81 1.03 6.82l4 3.14C6.01 6.94 8.76 4.75 12 4.75Z"
      />
    </svg>
  );
}

export const AuthProfileModal: React.FC = () => {
  const {
    t,
    language,
    user,
    authLoading,
    authError,
    authModalOpen,
    authPromptReason,
    closeAuthModal,
    signInWithGoogle,
    signInWithEmail,
    registerAccountWithEmail,
    completeGoogleSignIn,
    signOut,
    streak,
    likedDramaIds,
    dramaWatchlistItems,
    movieWatchlistItems,
    setHelpModalOpen,
  } = useDramaContext();

  const [avatarBroken, setAvatarBroken] = useState(false);
  const [gsiFallbackError, setGsiFallbackError] = useState<string | null>(null);
  const [authTab, setAuthTab] = useState<'login' | 'register'>('login');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [displayNameInput, setDisplayNameInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const gsiBtnContainerRef = useRef<HTMLDivElement | null>(null);

  const isId = language === 'id';

  useEffect(() => {
    setAvatarBroken(false);
  }, [user?.photoURL]);

  useEffect(() => {
    if (!authModalOpen) {
      setGsiFallbackError(null);
      setLocalError(null);
      setPasswordInput('');
      setShowPassword(false);
      setConfirmSignOut(false);
      setSigningOut(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirmSignOut) {
          setConfirmSignOut(false);
        } else {
          closeAuthModal();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [authModalOpen, closeAuthModal, confirmSignOut]);

  useEffect(() => {
    if (user) {
      setPasswordInput('');
      setLocalError(null);
      setGsiFallbackError(null);
      setConfirmSignOut(false);
      setSigningOut(false);
    }
  }, [user]);

  useEffect(() => {
    if (!authModalOpen || user || !authError || !gsiBtnContainerRef.current) return;
    let active = true;
    void renderGoogleCredentialButton(
      gsiBtnContainerRef.current,
      (result) => {
        if (active) completeGoogleSignIn(result);
      },
      (errMsg) => {
        if (active) setGsiFallbackError(errMsg);
      }
    );
    return () => {
      active = false;
    };
  }, [authModalOpen, user, authError, completeGoogleSignIn]);

  if (!authModalOpen) return null;

  const daysRemaining = Math.max(0, 3 - streak.count);
  const combinedError = localError || gsiFallbackError || authError;

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setGsiFallbackError(null);

    const normalizedEmail = emailInput.trim().toLowerCase();
    if (!EMAIL_INPUT_REGEX.test(normalizedEmail)) {
      setLocalError(
        isId
          ? 'Masukkan alamat email yang valid (contoh: nama@email.com).'
          : 'Please enter a valid email address.'
      );
      return;
    }
    if (passwordInput.length < 6 || passwordInput.length > 128) {
      setLocalError(
        isId
          ? 'Kata sandi wajib 6 hingga 128 karakter.'
          : 'Password must be between 6 and 128 characters.'
      );
      return;
    }

    if (authTab === 'register') {
      const cleanName = displayNameInput.trim();
      const signedIn = await registerAccountWithEmail(
        normalizedEmail,
        passwordInput,
        cleanName || undefined
      );
      if (signedIn) {
        setPasswordInput('');
      }
    } else {
      const signedIn = await signInWithEmail(normalizedEmail, passwordInput);
      if (signedIn) {
        setPasswordInput('');
      }
    }
  };

  const openDashboardWatchlist = (category: 'movie' | 'drama') => {
    closeAuthModal();
    window.dispatchEvent(
      new CustomEvent('kd:navigate', {
        detail: {
          tab: 'dashboard',
          subTab: 'watchlist',
          watchlistCategory: category,
        },
      })
    );
  };

  return (
    <div
      onClick={closeAuthModal}
      className="fixed inset-0 z-[85] flex items-end sm:items-center justify-center sm:p-4 bg-black/80 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={user ? t.auth.profileTitle : t.auth.signInTitle}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="spotlight-card-enter relative w-full sm:max-w-md max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-[#100822]/98 backdrop-blur-2xl border-t sm:border border-violet-500/30 shadow-[0_28px_90px_rgba(8,4,18,0.92)]"
      >
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-32 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse at 50% 0%, rgba(139,92,246,0.22) 0%, rgba(217,70,239,0.08) 55%, transparent 82%)',
          }}
        />
        {/* Top Bar */}
        <div className="sticky top-0 z-10 bg-[#100822]/95 backdrop-blur-xl px-5 py-4 border-b border-violet-500/20 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-white flex items-center justify-center shadow-sm">
              {user && !user.uid.startsWith('google_') ? (
                <Mail className="w-4 h-4 text-[#080412]" />
              ) : (
                <GoogleGIcon className="w-4 h-4" />
              )}
            </div>
            <div>
              <h2 className="text-base font-bold text-white leading-tight">
                {user
                  ? confirmSignOut
                    ? isId
                      ? 'Konfirmasi Keluar Akun'
                      : 'Confirm Sign Out'
                    : t.auth.profileTitle
                  : t.auth.signInTitle}
              </h2>
              <p className="text-xs text-violet-200/85 leading-snug">
                {user
                  ? confirmSignOut
                    ? user.email
                    : t.auth.signedInAs
                  : isId
                  ? 'Sinkronisasi Riwayat Tontonan, Watchlist & Komentar'
                  : 'Sync Watch History, Watchlist & Comments'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={closeAuthModal}
            aria-label="Close account modal"
            className="min-w-[44px] min-h-[44px] rounded-full bg-white/5 hover:bg-white/12 text-white flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!user ? (
          <div className="relative p-5 space-y-4 pb-[max(24px,env(safe-area-inset-bottom))]">
            {/* Google / Email Account Scope Callout */}
            <div className="p-4 rounded-2xl bg-[#1A1033] border border-violet-500/30 flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-violet-500/20 border border-violet-400/35 flex items-center justify-center shrink-0">
                <Sparkles className="w-4 h-4 text-violet-300" />
              </div>
              <div className="space-y-1">
                <p className="text-xs font-bold text-white">
                  {isId ? 'Masuk dengan Google atau Email' : 'Sign in with Google or Email'}
                </p>
                <p className="text-[11px] text-[#D4D4D8] leading-relaxed">
                  {isId
                    ? 'Simpan riwayat tontonan lintas perangkat, kelola daftar favorit/watchlist, serta kirim komentar & reaksi di tiap episode.'
                    : 'Save watch history across devices, organize your favorites/watchlist, and post comments & reactions on every episode.'}
                </p>
              </div>
            </div>

            {combinedError && (
              <div className="space-y-2.5">
                <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/35 flex items-start gap-2 text-xs text-red-200">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{combinedError}</span>
                </div>
                {authError && (
                  <div ref={gsiBtnContainerRef} className="flex justify-center min-h-[42px]" />
                )}
              </div>
            )}

            {/* Primary Google Sign-In Button */}
            <button
              type="button"
              disabled={authLoading}
              onClick={() => {
                setLocalError(null);
                setGsiFallbackError(null);
                void signInWithGoogle();
              }}
              className="w-full min-h-[46px] py-2.5 px-4 rounded-full bg-white hover:bg-[#F4F4F5] disabled:opacity-60 text-[#09090B] text-sm font-bold flex items-center justify-center gap-2.5 shadow-xl transition-all active:scale-[0.98]"
            >
              {authLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[#09090B]" />
                  <span>{t.auth.signingIn}</span>
                </>
              ) : (
                <>
                  <GoogleGIcon className="w-5 h-5" />
                  <span>{t.auth.continueBtn}</span>
                </>
              )}
            </button>

            <div className="flex items-center gap-3 text-[11px] text-[#71717A]">
              <span className="h-px flex-1 bg-white/10" />
              <span>{isId ? 'atau dengan Email' : 'or with Email'}</span>
              <span className="h-px flex-1 bg-white/10" />
            </div>

            {/* Masuk / Daftar Email Tabs */}
            <div
              role="tablist"
              aria-label="Email authentication mode"
              className="grid grid-cols-2 p-1 rounded-2xl bg-[#1A1033] border border-violet-500/25"
            >
              <button
                type="button"
                role="tab"
                aria-selected={authTab === 'login'}
                disabled={authLoading}
                onClick={() => {
                  setAuthTab('login');
                  setLocalError(null);
                }}
                className={`min-h-[38px] rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all ${
                  authTab === 'login'
                    ? 'cd-accent-bg text-white shadow'
                    : 'text-[#A1A1AA] hover:text-white'
                }`}
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>{isId ? 'Masuk' : 'Sign In'}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={authTab === 'register'}
                disabled={authLoading}
                onClick={() => {
                  setAuthTab('register');
                  setLocalError(null);
                }}
                className={`min-h-[38px] rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all ${
                  authTab === 'register'
                    ? 'cd-accent-bg text-white shadow'
                    : 'text-[#A1A1AA] hover:text-white'
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>{isId ? 'Daftar' : 'Register'}</span>
              </button>
            </div>

            {/* Email + Password Form */}
            <form onSubmit={handleEmailSubmit} className="space-y-3" noValidate>
              {authTab === 'register' && (
                <div className="space-y-1">
                  <label
                    htmlFor="layar-auth-name"
                    className="block text-[11px] font-semibold text-[#D4D4D8]"
                  >
                    {isId ? 'Nama Tampilan (opsional)' : 'Display Name (optional)'}
                  </label>
                  <input
                    id="layar-auth-name"
                    type="text"
                    maxLength={60}
                    autoComplete="name"
                    value={displayNameInput}
                    onChange={(e) => setDisplayNameInput(e.target.value)}
                    disabled={authLoading}
                    placeholder={isId ? 'Contoh: Raka Drama' : 'e.g. Layar Viewer'}
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-[#0D0C10] border border-white/10 focus:border-[var(--cd-accent)] focus:outline-none text-sm text-white disabled:opacity-60"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label
                  htmlFor="layar-auth-email"
                  className="block text-[11px] font-semibold text-[#D4D4D8]"
                >
                  Email
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#71717A] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="layar-auth-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    disabled={authLoading}
                    placeholder="nama@email.com"
                    className="w-full min-h-[42px] pl-10 pr-3.5 py-2 rounded-xl bg-[#0D0C10] border border-white/10 focus:border-[var(--cd-accent)] focus:outline-none text-sm text-white disabled:opacity-60"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="layar-auth-password"
                  className="block text-[11px] font-semibold text-[#D4D4D8]"
                >
                  {isId ? 'Kata Sandi' : 'Password'}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#71717A] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="layar-auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    maxLength={128}
                    autoComplete={authTab === 'register' ? 'new-password' : 'current-password'}
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    disabled={authLoading}
                    placeholder={isId ? 'Minimal 6 karakter' : 'At least 6 characters'}
                    className="w-full min-h-[42px] pl-10 pr-10 py-2 rounded-xl bg-[#0D0C10] border border-white/10 focus:border-[var(--cd-accent)] focus:outline-none text-sm text-white disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="p-1.5 rounded-lg text-[#A1A1AA] hover:text-white absolute right-2 top-1/2 -translate-y-1/2 transition-colors"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={authLoading}
                className="w-full min-h-[44px] py-2.5 px-4 rounded-full cd-accent-bg hover:brightness-110 disabled:opacity-60 text-white text-sm font-bold flex items-center justify-center gap-2 shadow-lg transition-all active:scale-[0.98]"
              >
                {authLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{t.auth.signingIn}</span>
                  </>
                ) : authTab === 'register' ? (
                  <>
                    <UserPlus className="w-4 h-4" />
                    <span>{isId ? 'Daftar dengan Email' : 'Create Email Account'}</span>
                  </>
                ) : (
                  <>
                    <LogIn className="w-4 h-4" />
                    <span>{isId ? 'Masuk dengan Email' : 'Sign In with Email'}</span>
                  </>
                )}
              </button>
            </form>

            <div className="pt-2 border-t border-white/10 space-y-2">
              {isTelegramMiniAppContext() && (
                <button
                  type="button"
                  onClick={() => {
                    closeAuthModal();
                    window.dispatchEvent(
                      new CustomEvent('kd:navigate-path', {
                        detail: { path: '/tg' },
                      })
                    );
                  }}
                  className="w-full min-h-[42px] px-4 py-2 rounded-2xl bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/40 text-xs font-bold text-violet-200 flex items-center justify-between transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-violet-400" />
                    <span>
                      {isId ? 'Putar Spin GRAM Telegram' : 'Telegram GRAM Spin'}
                    </span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-violet-400" />
                </button>
              )}

              <button
                type="button"
                onClick={() => openDashboardWatchlist('drama')}
                className="w-full min-h-[42px] px-4 py-2 rounded-2xl bg-[#1A1033] hover:bg-[#241646] border border-violet-500/20 text-xs font-semibold text-white flex items-center justify-between transition-colors"
              >
                <span className="inline-flex items-center gap-2">
                  <Bookmark className="w-4 h-4 text-violet-400" />
                  <span>
                    {t.auth.dramaWatchlistCount} ({dramaWatchlistItems.length})
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 text-[#A1A1AA]" />
              </button>
            </div>
          </div>
        ) : confirmSignOut ? (
          <div className="relative p-6 space-y-5 pb-[max(24px,env(safe-area-inset-bottom))]">
            <div className="flex flex-col items-center text-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-red-500/15 border border-red-500/35 flex items-center justify-center text-red-400">
                <LogOut className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h3 className="text-lg font-bold text-white">
                  {isId ? 'Keluar dari akun ini?' : 'Sign out of this account?'}
                </h3>
                <p className="text-xs text-[#A1A1AA] leading-relaxed">
                  {isId
                    ? 'Riwayat tontonan, daftar favorit/watchlist, dan komentar kamu tetap tersimpan aman di akun ini.'
                    : 'Your watch history, favorites/watchlist, and episode comments remain safely saved.'}
                </p>
              </div>
            </div>

            <div className="border-t border-white/10 pt-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[#A1A1AA]">{isId ? 'Akun Aktif' : 'Active Account'}</span>
                <span className="font-semibold text-white truncate max-w-[210px]">
                  {user.email}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                disabled={signingOut}
                onClick={() => setConfirmSignOut(false)}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-white transition-colors"
              >
                {isId ? 'Batal' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={signingOut}
                onClick={async () => {
                  setSigningOut(true);
                  try {
                    await signOut();
                  } finally {
                    setSigningOut(false);
                  }
                }}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-red-500/90 hover:bg-red-500 disabled:opacity-60 text-xs font-bold text-white inline-flex items-center justify-center gap-2 transition-colors"
              >
                {signingOut ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <LogOut className="w-4 h-4" />
                )}
                <span>{isId ? 'Ya, Keluar' : 'Yes, Sign Out'}</span>
              </button>
            </div>
          </div>
        ) : (
          /* Signed-in Google / Email Profile: Watch History, Watchlist, Comments & Reactions */
          <div className="relative p-5 space-y-4 pb-[max(24px,env(safe-area-inset-bottom))]">
            <div className="p-4 rounded-2xl bg-[#1A1033] border border-violet-500/25 flex items-center gap-3.5">
              {user.photoURL && !avatarBroken ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarBroken(true)}
                  className="w-12 h-12 rounded-full object-cover shrink-0 border-2 border-violet-300/40 shadow-lg"
                />
              ) : (
                <div
                  className="w-12 h-12 rounded-full flex items-center justify-center text-sm font-extrabold text-white shrink-0 border-2 border-violet-300/40 shadow-lg"
                  style={{ backgroundColor: user.avatarColor || '#8B5CF6' }}
                >
                  {user.avatarInitials}
                </div>
              )}

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="text-sm font-bold text-white truncate">
                    {user.displayName}
                  </p>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                </div>
                <p className="text-xs text-[#A1A1AA] truncate">{user.email}</p>
                {streak.isVipLayarLover && (
                  <p className="mt-1 inline-flex items-center gap-1 text-fuchsia-300 text-[11px] font-semibold">
                    <Crown className="w-3 h-3 text-fuchsia-400" />
                    <span>{t.retention.vipLayarLover}</span>
                  </p>
                )}
              </div>
            </div>

            {/* Daily Watch Streak Card */}
            <div className="p-3.5 rounded-2xl bg-gradient-to-r from-[#1D0F3A] to-[#140A29] border border-violet-500/30 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white">
                  <Flame className="w-4 h-4 text-fuchsia-400 fill-fuchsia-400" />
                  <span>
                    {t.retention.streakBadge} {Math.max(1, streak.count)}{' '}
                    {streak.count === 1 ? t.ui.daySingular : t.ui.dayPlural}
                  </span>
                </span>
                {streak.isVipLayarLover ? (
                  <span className="text-[11px] font-bold text-fuchsia-300">
                    {t.ui.activeVipBadge}
                  </span>
                ) : (
                  <span className="text-[11px] text-violet-200/75 tabular-nums">
                    {daysRemaining} {t.retention.streakProgress}
                  </span>
                )}
              </div>
              <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-violet-500 to-fuchsia-500 rounded-full transition-all"
                  style={{
                    width: `${Math.min(100, Math.round((Math.max(1, streak.count) / 3) * 100))}%`,
                  }}
                />
              </div>
              <p className="text-[11px] text-violet-200/75 leading-relaxed">
                {t.retention.streakRule}
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div className="p-3 rounded-2xl bg-[#1A1033] border border-violet-500/20">
                <div className="flex items-center gap-1 text-[10px] text-violet-200/75">
                  <Heart className="w-3 h-3 text-fuchsia-400 shrink-0" />
                  <span className="truncate">{t.auth.likedCount}</span>
                </div>
                <p className="text-lg font-extrabold text-white mt-1 tabular-nums">
                  {likedDramaIds.length}
                </p>
              </div>

              <button
                type="button"
                onClick={() => openDashboardWatchlist('movie')}
                className="p-3 rounded-2xl bg-[#1A1033] hover:bg-[#241645] border border-violet-500/20 hover:border-violet-400/60 text-left transition-colors"
              >
                <div className="flex items-center gap-1 text-[10px] text-violet-200/75">
                  <Clapperboard className="w-3 h-3 text-violet-400 shrink-0" />
                  <span className="truncate">{t.auth.savedCount}</span>
                </div>
                <p className="text-lg font-extrabold text-white mt-1 tabular-nums">
                  {movieWatchlistItems.length}
                </p>
              </button>

              <button
                type="button"
                onClick={() => openDashboardWatchlist('drama')}
                className="p-3 rounded-2xl bg-[#1A1033] hover:bg-[#241645] border border-violet-500/20 hover:border-fuchsia-400/60 text-left transition-colors"
              >
                <div className="flex items-center gap-1 text-[10px] text-violet-200/75">
                  <Bookmark className="w-3 h-3 text-fuchsia-400 shrink-0" />
                  <span className="truncate">{t.auth.dramaWatchlistCount}</span>
                </div>
                <p className="text-lg font-extrabold text-white mt-1 tabular-nums">
                  {dramaWatchlistItems.length}
                </p>
              </button>
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  closeAuthModal();
                  window.dispatchEvent(
                    new CustomEvent('kd:navigate', {
                      detail: { tab: 'dashboard', subTab: 'history' },
                    })
                  );
                }}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#1A1033] hover:bg-[#241645] border border-violet-500/30 text-xs font-bold text-white flex items-center justify-between transition-all"
              >
                <span className="inline-flex items-center gap-2.5">
                  <History className="w-4 h-4 text-violet-400" />
                  <span>{t.dashboard.tabHistory}</span>
                </span>
                <ChevronRight className="w-4 h-4 text-violet-300" />
              </button>

              <button
                type="button"
                onClick={() => openDashboardWatchlist('movie')}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#1A1033] hover:bg-[#241645] border border-violet-500/30 text-xs font-bold text-white flex items-center justify-between transition-all"
              >
                <span className="inline-flex items-center gap-2.5">
                  <Clapperboard className="w-4 h-4 text-violet-400" />
                  <span>
                    {t.moviesPage.watchlistTitle} ({movieWatchlistItems.length})
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 text-violet-300" />
              </button>

              <button
                type="button"
                onClick={() => openDashboardWatchlist('drama')}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#1A1033] hover:bg-[#241645] border border-fuchsia-500/30 text-xs font-bold text-white flex items-center justify-between transition-all"
              >
                <span className="inline-flex items-center gap-2.5">
                  <Bookmark className="w-4 h-4 text-fuchsia-400" />
                  <span>
                    {t.sections.dramaWatchlistTitle} ({dramaWatchlistItems.length})
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 text-fuchsia-300" />
              </button>

              <button
                type="button"
                onClick={() => {
                  closeAuthModal();
                  window.dispatchEvent(
                    new CustomEvent('kd:navigate', {
                      detail: { tab: 'dashboard', subTab: 'comments' },
                    })
                  );
                }}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#1A1033] hover:bg-[#241645] border border-violet-500/25 text-xs font-bold text-white flex items-center justify-between transition-all"
              >
                <span className="inline-flex items-center gap-2.5">
                  <MessageSquare className="w-4 h-4 text-violet-300" />
                  <span>{t.dashboard.tabComments}</span>
                </span>
                <ChevronRight className="w-4 h-4 text-violet-300" />
              </button>

              {isTelegramMiniAppContext() && (
                <button
                  type="button"
                  onClick={() => {
                    closeAuthModal();
                    window.dispatchEvent(
                      new CustomEvent('kd:navigate', {
                        detail: { tab: 'tg' },
                      })
                    );
                  }}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-gradient-to-r from-violet-900/60 to-fuchsia-900/40 hover:brightness-110 border border-violet-400/40 text-xs font-bold text-violet-100 flex items-center justify-between transition-all"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Gift className="w-4 h-4 text-fuchsia-400" />
                    <span>{t.nav.tgMiniApp}</span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-fuchsia-300" />
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  closeAuthModal();
                  window.dispatchEvent(
                    new CustomEvent('kd:navigate', {
                      detail: { tab: 'dashboard', subTab: 'profile' },
                    })
                  );
                }}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-[var(--cd-accent-soft)] hover:brightness-110 border border-[var(--cd-accent)]/40 text-xs font-bold text-white flex items-center justify-between transition-all"
              >
                <span className="inline-flex items-center gap-2.5">
                  <LayoutDashboard className="w-4 h-4 cd-accent-text" />
                  <span>{t.dashboard.title}</span>
                </span>
                <ChevronRight className="w-4 h-4 text-white/80" />
              </button>

              <button
                type="button"
                onClick={() => {
                  closeAuthModal();
                  setHelpModalOpen(true);
                }}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#1A1033] hover:bg-[#241645] border border-violet-500/20 text-xs font-semibold text-white flex items-center justify-between transition-colors"
              >
                <span className="inline-flex items-center gap-2.5">
                  <HelpCircle className="w-4 h-4 text-violet-300" />
                  <span>{t.auth.openHelpCenter}</span>
                </span>
                <ChevronRight className="w-4 h-4 text-[#A1A1AA]" />
              </button>

              <button
                type="button"
                onClick={() => setConfirmSignOut(true)}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-red-500/12 hover:bg-red-500/22 border border-red-500/35 text-xs font-bold text-red-300 flex items-center justify-center gap-2 transition-colors"
              >
                <LogOut className="w-4 h-4" />
                <span>{t.auth.signOut}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
