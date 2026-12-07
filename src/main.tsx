import React, { startTransition, useEffect, useState } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { SsrHomeShell, type SsrHomeShellProps } from './components/SsrHomeShell.tsx';
import { DramaProvider } from './context/DramaContext.tsx';
import {
  getDictionary,
  normalizeLanguageCode,
  readLanguageFromClientCookies,
} from './i18n/helpers.ts';
import './index.css';

declare global {
  interface Window {
    __INITIAL_SSR_SHELL__?: SsrHomeShellProps;
    __INITIAL_DATA__?: unknown;
  }
}

function isDynamicImportError(error: unknown): boolean {
  const msg =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : String(error || '');
  return (
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('Importing a module script failed') ||
    msg.includes('ChunkLoadError') ||
    msg.includes('Loading chunk')
  );
}

class RootErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; retryKey: number }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, retryKey: 0 };
  }

  static getDerivedStateFromError(): Partial<{ hasError: boolean }> {
    return { hasError: true };
  }

  componentDidCatch(error: unknown) {
    console.error('[LayarDrama] Render error caught by RootErrorBoundary:', error);
    if (isDynamicImportError(error) && typeof window !== 'undefined') {
      try {
        const key = 'ld_chunk_reload_once';
        if (window.sessionStorage.getItem(key) !== '1') {
          window.sessionStorage.setItem(key, '1');
          window.location.reload();
        }
      } catch {
        // Ignore sessionStorage errors
      }
    }
  }

  render() {
    if (this.state.hasError) {
      let componentError = 'Failed to load component. Please try again.';
      let retryLabel = 'Try Again';
      let reloadLabel = 'Reload';
      try {
        const cookieLang = readLanguageFromClientCookies().lang;
        const htmlLang =
          typeof document !== 'undefined' ? document.documentElement.lang : '';
        const storedLang =
          typeof window !== 'undefined'
            ? window.localStorage.getItem('layar_drama_lang_v3')
            : null;
        const urlLang =
          typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search).get('lang')
            : null;
        const lang =
          normalizeLanguageCode(urlLang || htmlLang || storedLang || cookieLang) ?? 'id';
        const dict = getDictionary(lang);
        componentError = dict.ui.componentLoadError;
        retryLabel = dict.ui.retry;
        reloadLabel = dict.ui.reloadPage || (lang === 'id' ? 'Muat Ulang' : 'Reload');
      } catch {
        // Ignore DOM/cookie/storage read errors
      }
      return (
        <div className="min-h-screen bg-[#080412] text-[#FAFAFA] flex items-center justify-center p-6 text-center">
          <div className="max-w-md space-y-4">
            <h1 className="text-xl font-bold">LayarDrama</h1>
            <p className="text-sm text-[#A1A1AA]">{componentError}</p>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() =>
                  this.setState((prev) => ({
                    hasError: false,
                    retryKey: prev.retryKey + 1,
                  }))
                }
                className="px-5 py-2.5 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-white text-sm font-semibold transition-colors"
              >
                {retryLabel}
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-5 py-2.5 rounded-full bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white text-sm font-semibold shadow-lg shadow-violet-950/50"
              >
                {reloadLabel}
              </button>
            </div>
          </div>
        </div>
      );
    }
    return (
      <React.Fragment key={this.state.retryKey}>
        {this.props.children}
      </React.Fragment>
    );
  }
}

try {
  if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
    if (import.meta.env.DEV) {
      // In development, do not intercept Vite ESM module fetches with a service worker
      void navigator.serviceWorker
        .getRegistrations()
        .then((registrations) =>
          Promise.all(registrations.map((r) => r.unregister().catch(() => false)))
        )
        .catch(() => {});
    } else {
      const expectedSwPath = '/pwa-sw-v2.js';

      registerSW({
        immediate: true,
        onRegisteredSW(_swUrl, registration) {
          if (registration) {
            void registration.update().catch(() => {});
          }
        },
      });

      // Clear stale icon caches from earlier brand versions once
      try {
        if ('caches' in window && window.localStorage.getItem('ld_icon_cache_v5') !== '1') {
          void caches
            .keys()
            .then((keys) =>
              Promise.all(
                keys
                  .filter(
                    (k) =>
                      k === 'poster-images-cache' ||
                      k === 'brand-icons-cache-v4' ||
                      k.includes('layar-drama-pwa-v1') ||
                      k.includes('layar-drama-pwa-v4')
                  )
                  .map((k) => caches.delete(k))
              )
            )
            .then(() => {
              try {
                window.localStorage.setItem('ld_icon_cache_v5', '1');
              } catch {
                // ignore storage errors
              }
            })
            .catch(() => {});
        }
      } catch {
        // ignore storage errors
      }

      // Ensure any legacy service workers (e.g. old /sw.js or push workers) are replaced cleanly
      void navigator.serviceWorker
        .getRegistrations()
        .then((registrations) =>
          Promise.all(
            registrations.map(async (registration) => {
              const scriptUrl =
                registration.active?.scriptURL ||
                registration.waiting?.scriptURL ||
                registration.installing?.scriptURL ||
                '';
              if (!scriptUrl) return;
              try {
                const parsedPath = new URL(scriptUrl).pathname;
                if (parsedPath !== expectedSwPath) {
                  await registration.unregister();
                } else {
                  await registration.update();
                }
              } catch {
                // Ignore malformed script URLs or transient SW update errors
              }
            })
          )
        )
        .catch(() => {});
    }
  }
} catch {
  // Ignore service worker security/storage restrictions in Incognito or embedded contexts
}

const HydratedHomeGate: React.FC<{ shellProps: SsrHomeShellProps }> = ({
  shellProps,
}) => {
  const [appReady, setAppReady] = useState(false);

  useEffect(() => {
    startTransition(() => {
      setAppReady(true);
    });
  }, []);

  if (!appReady) {
    return <SsrHomeShell {...shellProps} />;
  }

  return (
    <RootErrorBoundary>
      <DramaProvider>
        <App />
      </DramaProvider>
    </RootErrorBoundary>
  );
};

const rootEl = document.getElementById('root')!;
const hasHydratableHomeShell = Boolean(
  rootEl.firstElementChild?.getAttribute('data-ssr-hydrate') === 'home' &&
    typeof window !== 'undefined' &&
    window.__INITIAL_SSR_SHELL__
);

if (hasHydratableHomeShell && window.__INITIAL_SSR_SHELL__) {
  hydrateRoot(
    rootEl,
    <HydratedHomeGate shellProps={window.__INITIAL_SSR_SHELL__} />
  );
} else {
  createRoot(rootEl).render(
    <RootErrorBoundary>
      <DramaProvider>
        <App />
      </DramaProvider>
    </RootErrorBoundary>
  );
}
