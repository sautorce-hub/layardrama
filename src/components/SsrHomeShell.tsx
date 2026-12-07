import React from 'react';
import type { LanguageCode } from '../types/drama';

export interface SsrHomeCardItem {
  title: string;
  href: string;
  watchHref: string;
  cover: string;
  description: string;
  providerLabel: string;
  chapterCount: number;
  tags: string[];
  isVip: boolean;
  rank?: number;
}

export interface SsrHomeLinkItem {
  title: string;
  href: string;
  providerLabel: string;
}

export interface SsrHomeShellProps {
  lang: LanguageCode;
  siteOrigin: string;
  h1: string;
  description: string;
  labels: {
    home: string;
    explore: string;
    movies: string;
    providers: string;
    trending: string;
    latest: string;
    vip: string;
    allProviders: string;
    watchNow: string;
    details: string;
    popularProviders: string;
    curatedGenres: string;
    subMenuTitle: string;
    popularTitle: string;
    catalogTitle: string;
    trendingSectionTitle: string;
    episodesLabel: string;
    page2Label: string;
    searchLabel: string;
  };
  heroItem: SsrHomeCardItem | null;
  trendingItems: SsrHomeCardItem[];
  catalogItems: SsrHomeCardItem[];
  dramaLinks: SsrHomeLinkItem[];
  movieLinks: SsrHomeLinkItem[];
  providerLinks: Array<{ name: string; slug: string }>;
  genreLinks: Array<{ slug: string; label: string }>;
  subMenuLinks: Array<{ slug: string; label: string }>;
  editorialHeading?: {
    heading: string;
    subheading: string;
    description: string;
  } | null;
  editorialSpotlights?: Array<{
    title: string;
    description: string;
    href: string;
  }>;
}

const SKELETON_SLOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

export const SsrHomeShell: React.FC<SsrHomeShellProps> = ({
  siteOrigin,
  h1,
  description,
  labels,
  heroItem,
  trendingItems,
  catalogItems,
  dramaLinks,
  movieLinks,
  providerLinks,
  genreLinks,
  subMenuLinks,
  editorialHeading,
  editorialSpotlights,
}) => {
  const showSkeletonTrending = trendingItems.length === 0;
  const showSkeletonCatalog = catalogItems.length === 0;

  return (
    <div className="ld-ssr-shell" data-ssr-hydrate="home">
      <header className="ld-ssr-navbar">
        <div className="ld-ssr-navbar-inner">
          <a href={`${siteOrigin}/`} className="ld-ssr-brand">
            <span className="ld-ssr-brand-dot" aria-hidden="true" />
            <span>LayarDrama</span>
          </a>
          <nav className="ld-ssr-top-nav" aria-label="Primary">
            <a href={`${siteOrigin}/`} className="ld-ssr-top-link ld-ssr-top-link-active">
              {labels.home}
            </a>
            <a href={`${siteOrigin}/explore`} className="ld-ssr-top-link">
              {labels.explore}
            </a>
            <a href={`${siteOrigin}/movies`} className="ld-ssr-top-link">
              {labels.movies}
            </a>
            <a href={`${siteOrigin}/providers`} className="ld-ssr-top-link">
              {labels.providers}
            </a>
            <a href={`${siteOrigin}/trending`} className="ld-ssr-top-link">
              {labels.trending}
            </a>
          </nav>
          <a
            href={`${siteOrigin}/explore`}
            className="ld-ssr-search-pill"
            aria-label={labels.searchLabel}
          >
            <span>{labels.searchLabel}</span>
          </a>
        </div>
      </header>

      <main className="ld-ssr-main">
        <section className="ld-ssr-hero-wrap" aria-label={h1}>
          <div className="ld-ssr-hero">
            {heroItem && heroItem.cover ? (
              <img
                src={heroItem.cover}
                alt={heroItem.title}
                className="ld-ssr-hero-bg"
                loading="eager"
                decoding="async"
                fetchPriority="high"
              />
            ) : null}
            <div className="ld-ssr-hero-overlay" aria-hidden="true" />
            <div className="ld-ssr-hero-content">
              <div className="ld-ssr-hero-badges">
                <span className="ld-ssr-badge-primary">
                  {heroItem ? heroItem.providerLabel : 'LayarDrama HD'}
                </span>
                {heroItem && heroItem.chapterCount > 0 ? (
                  <span className="ld-ssr-badge-muted">
                    {heroItem.chapterCount} {labels.episodesLabel}
                  </span>
                ) : null}
              </div>
              <h1 className="ld-ssr-h1">{h1}</h1>
              {heroItem ? (
                <p className="ld-ssr-hero-subtitle">
                  <strong>{heroItem.title}</strong>
                  {heroItem.description ? ` — ${heroItem.description}` : ''}
                </p>
              ) : (
                <p className="ld-ssr-hero-subtitle">{description}</p>
              )}
              <div className="ld-ssr-hero-actions">
                <a
                  href={heroItem ? heroItem.watchHref : `${siteOrigin}/explore`}
                  className="ld-ssr-btn-primary"
                >
                  {labels.watchNow}
                </a>
                <a
                  href={heroItem ? heroItem.href : `${siteOrigin}/movies`}
                  className="ld-ssr-btn-secondary"
                >
                  {heroItem ? labels.details : labels.movies}
                </a>
              </div>
            </div>
          </div>
        </section>

        <nav className="ld-ssr-pills-wrap" aria-label="Provider quick filter">
          <div className="ld-ssr-pills">
            <a href={`${siteOrigin}/`} className="ld-ssr-pill ld-ssr-pill-active">
              {labels.allProviders}
            </a>
            {providerLinks.map((p) => (
              <a
                key={p.slug}
                href={`${siteOrigin}/provider/${p.slug}`}
                className="ld-ssr-pill"
              >
                {p.name}
              </a>
            ))}
            <a href={`${siteOrigin}/explore`} className="ld-ssr-pill ld-ssr-pill-accent">
              {labels.explore}
            </a>
          </div>
        </nav>

        <section className="ld-ssr-section" aria-label={labels.trendingSectionTitle}>
          <div className="ld-ssr-section-head">
            <h2 className="ld-ssr-section-title">{labels.trendingSectionTitle}</h2>
            <a href={`${siteOrigin}/trending`} className="ld-ssr-see-all">
              {labels.trending}
            </a>
          </div>
          <div className="ld-ssr-row">
            {showSkeletonTrending
              ? SKELETON_SLOTS.slice(0, 6).map((slot) => (
                  <div key={slot} className="ld-ssr-card ld-ssr-card-row" aria-hidden="true">
                    <div className="ld-ssr-poster ld-ssr-skeleton" />
                    <div className="ld-ssr-line ld-ssr-skeleton" />
                    <div className="ld-ssr-line-sm ld-ssr-skeleton" />
                  </div>
                ))
              : trendingItems.slice(0, 12).map((item, idx) => (
                  <a
                    key={`tr-${idx}-${item.href}`}
                    href={item.href}
                    className="ld-ssr-card ld-ssr-card-row"
                  >
                    <div className="ld-ssr-poster-wrap">
                      {item.cover ? (
                        <img
                          src={item.cover}
                          alt={item.title}
                          className="ld-ssr-poster"
                          loading={idx < 4 ? 'eager' : 'lazy'}
                          decoding="async"
                          width={180}
                          height={270}
                        />
                      ) : (
                        <div className="ld-ssr-poster ld-ssr-skeleton" />
                      )}
                      <span className="ld-ssr-rank-badge">#{item.rank || idx + 1}</span>
                    </div>
                    <div className="ld-ssr-card-meta">
                      <span className="ld-ssr-card-title">{item.title}</span>
                      <span className="ld-ssr-card-sub">
                        {item.providerLabel}
                        {item.chapterCount > 0
                          ? ` · ${item.chapterCount} ${labels.episodesLabel}`
                          : ''}
                      </span>
                    </div>
                  </a>
                ))}
          </div>
        </section>

        <section className="ld-ssr-section" aria-label={labels.catalogTitle}>
          <div className="ld-ssr-section-head">
            <h2 className="ld-ssr-section-title">{labels.catalogTitle}</h2>
            <a href={`${siteOrigin}/explore`} className="ld-ssr-see-all">
              {labels.explore}
            </a>
          </div>
          <div className="ld-ssr-grid">
            {showSkeletonCatalog
              ? SKELETON_SLOTS.map((slot) => (
                  <div key={slot} className="ld-ssr-card ld-ssr-card-grid" aria-hidden="true">
                    <div className="ld-ssr-poster ld-ssr-skeleton" />
                    <div className="ld-ssr-line ld-ssr-skeleton" />
                    <div className="ld-ssr-line-sm ld-ssr-skeleton" />
                  </div>
                ))
              : catalogItems.slice(0, 20).map((item, idx) => (
                  <a
                    key={`cat-${idx}-${item.href}`}
                    href={item.href}
                    className="ld-ssr-card ld-ssr-card-grid"
                  >
                    <div className="ld-ssr-poster-wrap">
                      {item.cover ? (
                        <img
                          src={item.cover}
                          alt={item.title}
                          className="ld-ssr-poster"
                          loading={idx < 4 ? 'eager' : 'lazy'}
                          decoding="async"
                          width={180}
                          height={270}
                        />
                      ) : (
                        <div className="ld-ssr-poster ld-ssr-skeleton" />
                      )}
                    </div>
                    <div className="ld-ssr-card-meta">
                      <span className="ld-ssr-card-title">{item.title}</span>
                      <span className="ld-ssr-card-sub">
                        {item.providerLabel}
                        {item.chapterCount > 0
                          ? ` · ${item.chapterCount} ${labels.episodesLabel}`
                          : ''}
                      </span>
                    </div>
                  </a>
                ))}
          </div>
        </section>

        <section className="ld-ssr-directory" aria-label={labels.popularTitle}>
          <p className="ld-ssr-dir-desc">{description}</p>

          <nav className="ld-ssr-dir-group" aria-label="Main Categories">
            <h2 className="ld-ssr-dir-heading">{labels.home}</h2>
            <div className="ld-ssr-dir-links">
              <a href={`${siteOrigin}/`}>{labels.home}</a>
              <a href={`${siteOrigin}/explore`}>{labels.explore}</a>
              <a href={`${siteOrigin}/movies`}>{labels.movies}</a>
              <a href={`${siteOrigin}/providers`}>{labels.providers}</a>
              <a href={`${siteOrigin}/trending`}>{labels.trending}</a>
              <a href={`${siteOrigin}/latest`}>{labels.latest}</a>
              <a href={`${siteOrigin}/vip`}>{labels.vip}</a>
              <a href={`${siteOrigin}/explore?page=2`}>
                {labels.explore} ({labels.page2Label})
              </a>
              <a href={`${siteOrigin}/trending?page=2`}>
                {labels.trending} ({labels.page2Label})
              </a>
              <a href={`${siteOrigin}/latest?page=2`}>
                {labels.latest} ({labels.page2Label})
              </a>
            </div>
          </nav>

          <nav className="ld-ssr-dir-group" aria-label="Drama Providers">
            <h2 className="ld-ssr-dir-heading">{labels.popularProviders}</h2>
            <div className="ld-ssr-dir-links">
              {providerLinks.map((p) => (
                <a key={`dir-${p.slug}`} href={`${siteOrigin}/provider/${p.slug}`}>
                  {p.name}
                </a>
              ))}
            </div>
          </nav>

          <nav className="ld-ssr-dir-group" aria-label="Genres">
            <h2 className="ld-ssr-dir-heading">{labels.curatedGenres}</h2>
            <div className="ld-ssr-dir-links">
              {genreLinks.map((g) => (
                <a key={g.slug} href={`${siteOrigin}/genre/${encodeURIComponent(g.slug)}`}>
                  {g.label}
                </a>
              ))}
            </div>
          </nav>

          <nav className="ld-ssr-dir-group" aria-label={labels.subMenuTitle}>
            <h2 className="ld-ssr-dir-heading">{labels.subMenuTitle}</h2>
            <div className="ld-ssr-dir-links">
              {subMenuLinks.map((s) => (
                <a key={s.slug} href={`${siteOrigin}/sub-menu/${encodeURIComponent(s.slug)}`}>
                  {s.label}
                </a>
              ))}
            </div>
          </nav>

          {dramaLinks.length > 0 || movieLinks.length > 0 ? (
            <div className="ld-ssr-dir-group">
              <h2 className="ld-ssr-dir-heading">{labels.popularTitle}</h2>
              <div className="ld-ssr-dir-links">
                {dramaLinks.map((d, idx) => (
                  <a key={`dl-${idx}-${d.href}`} href={d.href}>
                    {d.title}
                  </a>
                ))}
                {movieLinks.map((m, idx) => (
                  <a key={`ml-${idx}-${m.href}`} href={m.href}>
                    {m.title}
                  </a>
                ))}
              </div>
            </div>
          ) : null}

          {editorialHeading && editorialSpotlights && editorialSpotlights.length > 0 ? (
            <div className="ld-ssr-dir-group">
              <h2 className="ld-ssr-dir-heading">{editorialHeading.heading}</h2>
              <p className="ld-ssr-dir-desc">{editorialHeading.subheading}</p>
              <p className="ld-ssr-dir-desc">{editorialHeading.description}</p>
              <div className="ld-ssr-editorial-grid">
                {editorialSpotlights.map((item) => (
                  <a key={item.title} href={item.href} className="ld-ssr-editorial-card">
                    <strong>{item.title}</strong>
                    <span>{item.description}</span>
                  </a>
                ))}
              </div>
            </div>
          ) : null}
        </section>
      </main>
    </div>
  );
};

export default SsrHomeShell;
