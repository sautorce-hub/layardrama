import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Film, Layers, Search, X } from 'lucide-react';
import { useDramaContext } from '../context/DramaContext';
import { DEFAULT_SITE_ORIGIN } from '../i18n/helpers';
import {
  getProviderRouteSlug,
  getSyncedPlatformLogosSnapshot,
  loadSyncedPlatformLogos,
} from '../constants/providerLogos';
import {
  PROVIDER_DIRECTORY_ITEMS,
  ProviderBrandLogo,
} from './ProviderHubModal';
import type { ProviderName } from '../types/drama';

interface ProviderDirectoryViewProps {
  counts: { all: number } & Partial<Record<ProviderName, number>>;
  onSelectProvider: (provider: ProviderName) => void;
  onNavigateMovies: () => void;
  onBackHome: () => void;
}

export const ProviderDirectoryView: React.FC<ProviderDirectoryViewProps> = ({
  counts,
  onSelectProvider,
  onNavigateMovies,
  onBackHome,
}) => {
  const { t } = useDramaContext();
  const [searchQuery, setSearchQuery] = useState('');
  const [liveLogos, setLiveLogos] = useState<Record<string, string>>(
    () => getSyncedPlatformLogosSnapshot() ?? {}
  );

  useEffect(() => {
    let active = true;
    void loadSyncedPlatformLogos().then((map) => {
      if (active && Object.keys(map).length > 0) {
        setLiveLogos(map);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const filteredProviders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return PROVIDER_DIRECTORY_ITEMS;
    return PROVIDER_DIRECTORY_ITEMS.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        item.tagline.toLowerCase().includes(q)
    );
  }, [searchQuery]);

  return (
    <section
      className="max-w-[1440px] mx-auto px-4 md:px-8 py-6 md:py-8 space-y-6"
      aria-label={t.providers.hubTitle}
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl cd-accent-bg flex items-center justify-center text-white shadow-md shrink-0">
              <Layers className="w-4 h-4" />
            </span>
            <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
              {t.providers.hubTitle}
            </h1>
            <span className="px-2.5 py-0.5 rounded-full bg-white/10 text-[11px] font-semibold text-[#E4E4E7] tabular-nums">
              {PROVIDER_DIRECTORY_ITEMS.length}
            </span>
          </div>
          <p className="ld-description text-[13px] sm:text-sm text-[#C4C2D2]">
            {t.providers.hubSubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <a
            href={`${DEFAULT_SITE_ORIGIN}/movies`}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              onNavigateMovies();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-full bg-[var(--cd-surface)] border border-[var(--cd-border)] hover:border-[var(--cd-accent)] text-xs font-semibold text-[#E4E4E7] hover:text-white transition-colors"
          >
            <Film className="w-3.5 h-3.5 cd-accent-text" />
            <span>{t.nav.movies}</span>
          </a>
          <a
            href={`${DEFAULT_SITE_ORIGIN}/`}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              onBackHome();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-full bg-[var(--cd-surface)] border border-[var(--cd-border)] hover:border-white/30 text-xs font-semibold text-[#E4E4E7] hover:text-white transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{t.nav.home}</span>
          </a>
        </div>
      </div>

      {/* Search Bar */}
      <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-2xl bg-[#120B24] border border-violet-500/20 focus-within:border-[var(--cd-accent)] max-w-xl">
        <Search className="w-4 h-4 cd-accent-text shrink-0" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={t.providers.searchPlaceholder}
          className="w-full bg-transparent text-sm text-white placeholder-[#71717A] focus:outline-none"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            aria-label="Clear provider search"
            className="text-[#A1A1AA] hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Directory Grid */}
      {filteredProviders.length === 0 ? (
        <div className="py-16 px-6 rounded-2xl bg-[var(--cd-surface)] border border-white/10 text-center space-y-2">
          <Layers className="w-8 h-8 cd-accent-text mx-auto opacity-70" />
          <p className="text-sm font-medium text-[#A1A1AA]">
            {t.providers.noMatches}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {filteredProviders.map((prov) => {
            const count = counts[prov.id] ?? 0;
            const routeSlug = getProviderRouteSlug(prov.id);
            return (
              <a
                key={prov.id}
                href={`${DEFAULT_SITE_ORIGIN}/provider/${routeSlug}`}
                onClick={(e) => {
                  if (
                    e.metaKey ||
                    e.ctrlKey ||
                    e.shiftKey ||
                    e.altKey ||
                    e.button !== 0
                  ) {
                    return;
                  }
                  e.preventDefault();
                  onSelectProvider(prov.id);
                }}
                className="group p-4 rounded-2xl bg-[#120B24] border border-violet-500/20 hover:border-[var(--cd-accent)] hover:bg-[#1A1033] transition-all flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3.5 min-w-0 flex-1">
                  <ProviderBrandLogo
                    providerId={prov.id}
                    name={prov.name}
                    overrideLogoUrl={liveLogos[prov.id]}
                  />
                  <div className="min-w-0 flex-1">
                    <h2 className="text-sm font-bold text-white group-hover:cd-accent-text truncate transition-colors">
                      {prov.name}
                    </h2>
                    <p className="text-[12.5px] text-[#C4C2D2] truncate mt-0.5 leading-snug">
                      {prov.tagline}
                    </p>
                  </div>
                </div>
                <span className="text-[11px] font-semibold text-[#D4D4D8] tabular-nums whitespace-nowrap shrink-0 px-2.5 py-1 rounded-full bg-white/5 border border-white/10">
                  {count} {t.providers.titlesLoaded}
                </span>
              </a>
            );
          })}
        </div>
      )}
    </section>
  );
};

export default ProviderDirectoryView;
