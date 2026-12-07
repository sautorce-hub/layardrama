import React from 'react';
import type { LanguageCode } from '../types/drama.ts';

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
const e = React.createElement;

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

  return e(
    'div',
    { className: 'ld-ssr-shell', 'data-ssr-hydrate': 'home' },
    e(
      'header',
      { className: 'ld-ssr-navbar' },
      e(
        'div',
        { className: 'ld-ssr-navbar-inner' },
        e(
          'a',
          { href: `${siteOrigin}/`, className: 'ld-ssr-brand' },
          e('span', { className: 'ld-ssr-brand-dot', 'aria-hidden': 'true' }),
          e('span', null, 'LayarDrama')
        ),
        e(
          'nav',
          { className: 'ld-ssr-top-nav', 'aria-label': 'Primary' },
          e(
            'a',
            { href: `${siteOrigin}/`, className: 'ld-ssr-top-link ld-ssr-top-link-active' },
            labels.home
          ),
          e('a', { href: `${siteOrigin}/explore`, className: 'ld-ssr-top-link' }, labels.explore),
          e('a', { href: `${siteOrigin}/movies`, className: 'ld-ssr-top-link' }, labels.movies),
          e(
            'a',
            { href: `${siteOrigin}/providers`, className: 'ld-ssr-top-link' },
            labels.providers
          ),
          e('a', { href: `${siteOrigin}/trending`, className: 'ld-ssr-top-link' }, labels.trending)
        ),
        e(
          'a',
          {
            href: `${siteOrigin}/explore`,
            className: 'ld-ssr-search-pill',
            'aria-label': labels.searchLabel,
          },
          e('span', null, labels.searchLabel)
        )
      )
    ),
    e(
      'main',
      { className: 'ld-ssr-main' },
      e(
        'section',
        { className: 'ld-ssr-hero-wrap', 'aria-label': h1 },
        e(
          'div',
          { className: 'ld-ssr-hero' },
          heroItem && heroItem.cover
            ? e('img', {
                src: heroItem.cover,
                alt: heroItem.title,
                className: 'ld-ssr-hero-bg',
                loading: 'eager',
                decoding: 'async',
                fetchPriority: 'high',
              })
            : null,
          e('div', { className: 'ld-ssr-hero-overlay', 'aria-hidden': 'true' }),
          e(
            'div',
            { className: 'ld-ssr-hero-content' },
            e(
              'div',
              { className: 'ld-ssr-hero-badges' },
              e(
                'span',
                { className: 'ld-ssr-badge-primary' },
                heroItem ? heroItem.providerLabel : 'LayarDrama HD'
              ),
              heroItem && heroItem.chapterCount > 0
                ? e(
                    'span',
                    { className: 'ld-ssr-badge-muted' },
                    `${heroItem.chapterCount} ${labels.episodesLabel}`
                  )
                : null
            ),
            e('h1', { className: 'ld-ssr-h1' }, h1),
            heroItem
              ? e(
                  'p',
                  { className: 'ld-ssr-hero-subtitle' },
                  e('strong', null, heroItem.title),
                  heroItem.description ? ` — ${heroItem.description}` : ''
                )
              : e('p', { className: 'ld-ssr-hero-subtitle' }, description),
            e(
              'div',
              { className: 'ld-ssr-hero-actions' },
              e(
                'a',
                {
                  href: heroItem ? heroItem.watchHref : `${siteOrigin}/explore`,
                  className: 'ld-ssr-btn-primary',
                },
                labels.watchNow
              ),
              e(
                'a',
                {
                  href: heroItem ? heroItem.href : `${siteOrigin}/movies`,
                  className: 'ld-ssr-btn-secondary',
                },
                heroItem ? labels.details : labels.movies
              )
            )
          )
        )
      ),
      e(
        'nav',
        { className: 'ld-ssr-pills-wrap', 'aria-label': 'Provider quick filter' },
        e(
          'div',
          { className: 'ld-ssr-pills' },
          e(
            'a',
            { href: `${siteOrigin}/`, className: 'ld-ssr-pill ld-ssr-pill-active' },
            labels.allProviders
          ),
          ...providerLinks.map((p) =>
            e(
              'a',
              {
                key: p.slug,
                href: `${siteOrigin}/provider/${p.slug}`,
                className: 'ld-ssr-pill',
              },
              p.name
            )
          ),
          e(
            'a',
            { href: `${siteOrigin}/explore`, className: 'ld-ssr-pill ld-ssr-pill-accent' },
            labels.explore
          )
        )
      ),
      e(
        'section',
        { className: 'ld-ssr-section', 'aria-label': labels.trendingSectionTitle },
        e(
          'div',
          { className: 'ld-ssr-section-head' },
          e('h2', { className: 'ld-ssr-section-title' }, labels.trendingSectionTitle),
          e('a', { href: `${siteOrigin}/trending`, className: 'ld-ssr-see-all' }, labels.trending)
        ),
        e(
          'div',
          { className: 'ld-ssr-row' },
          ...(showSkeletonTrending
            ? SKELETON_SLOTS.slice(0, 6).map((slot) =>
                e(
                  'div',
                  { key: slot, className: 'ld-ssr-card ld-ssr-card-row', 'aria-hidden': 'true' },
                  e('div', { className: 'ld-ssr-poster ld-ssr-skeleton' }),
                  e('div', { className: 'ld-ssr-line ld-ssr-skeleton' }),
                  e('div', { className: 'ld-ssr-line-sm ld-ssr-skeleton' })
                )
              )
            : trendingItems.slice(0, 12).map((item, idx) =>
                e(
                  'a',
                  {
                    key: `tr-${idx}-${item.href}`,
                    href: item.href,
                    className: 'ld-ssr-card ld-ssr-card-row',
                  },
                  e(
                    'div',
                    { className: 'ld-ssr-poster-wrap' },
                    item.cover
                      ? e('img', {
                          src: item.cover,
                          alt: item.title,
                          className: 'ld-ssr-poster',
                          loading: idx < 4 ? 'eager' : 'lazy',
                          decoding: 'async',
                          width: 180,
                          height: 270,
                        })
                      : e('div', { className: 'ld-ssr-poster ld-ssr-skeleton' }),
                    e('span', { className: 'ld-ssr-rank-badge' }, `#${item.rank || idx + 1}`)
                  ),
                  e(
                    'div',
                    { className: 'ld-ssr-card-meta' },
                    e('span', { className: 'ld-ssr-card-title' }, item.title),
                    e(
                      'span',
                      { className: 'ld-ssr-card-sub' },
                      item.providerLabel,
                      item.chapterCount > 0 ? ` · ${item.chapterCount} ${labels.episodesLabel}` : ''
                    )
                  )
                )
              ))
        )
      ),
      e(
        'section',
        { className: 'ld-ssr-section', 'aria-label': labels.catalogTitle },
        e(
          'div',
          { className: 'ld-ssr-section-head' },
          e('h2', { className: 'ld-ssr-section-title' }, labels.catalogTitle),
          e('a', { href: `${siteOrigin}/explore`, className: 'ld-ssr-see-all' }, labels.explore)
        ),
        e(
          'div',
          { className: 'ld-ssr-grid' },
          ...(showSkeletonCatalog
            ? SKELETON_SLOTS.map((slot) =>
                e(
                  'div',
                  { key: slot, className: 'ld-ssr-card ld-ssr-card-grid', 'aria-hidden': 'true' },
                  e('div', { className: 'ld-ssr-poster ld-ssr-skeleton' }),
                  e('div', { className: 'ld-ssr-line ld-ssr-skeleton' }),
                  e('div', { className: 'ld-ssr-line-sm ld-ssr-skeleton' })
                )
              )
            : catalogItems.slice(0, 20).map((item, idx) =>
                e(
                  'a',
                  {
                    key: `cat-${idx}-${item.href}`,
                    href: item.href,
                    className: 'ld-ssr-card ld-ssr-card-grid',
                  },
                  e(
                    'div',
                    { className: 'ld-ssr-poster-wrap' },
                    item.cover
                      ? e('img', {
                          src: item.cover,
                          alt: item.title,
                          className: 'ld-ssr-poster',
                          loading: idx < 4 ? 'eager' : 'lazy',
                          decoding: 'async',
                          width: 180,
                          height: 270,
                        })
                      : e('div', { className: 'ld-ssr-poster ld-ssr-skeleton' })
                  ),
                  e(
                    'div',
                    { className: 'ld-ssr-card-meta' },
                    e('span', { className: 'ld-ssr-card-title' }, item.title),
                    e(
                      'span',
                      { className: 'ld-ssr-card-sub' },
                      item.providerLabel,
                      item.chapterCount > 0 ? ` · ${item.chapterCount} ${labels.episodesLabel}` : ''
                    )
                  )
                )
              ))
        )
      ),
      e(
        'section',
        { className: 'ld-ssr-directory', 'aria-label': labels.popularTitle },
        e('p', { className: 'ld-ssr-dir-desc' }, description),
        e(
          'nav',
          { className: 'ld-ssr-dir-group', 'aria-label': 'Main Categories' },
          e('h2', { className: 'ld-ssr-dir-heading' }, labels.home),
          e(
            'div',
            { className: 'ld-ssr-dir-links' },
            e('a', { href: `${siteOrigin}/` }, labels.home),
            e('a', { href: `${siteOrigin}/explore` }, labels.explore),
            e('a', { href: `${siteOrigin}/movies` }, labels.movies),
            e('a', { href: `${siteOrigin}/providers` }, labels.providers),
            e('a', { href: `${siteOrigin}/trending` }, labels.trending),
            e('a', { href: `${siteOrigin}/latest` }, labels.latest),
            e('a', { href: `${siteOrigin}/vip` }, labels.vip),
            e(
              'a',
              { href: `${siteOrigin}/explore?page=2` },
              `${labels.explore} (${labels.page2Label})`
            ),
            e(
              'a',
              { href: `${siteOrigin}/trending?page=2` },
              `${labels.trending} (${labels.page2Label})`
            ),
            e(
              'a',
              { href: `${siteOrigin}/latest?page=2` },
              `${labels.latest} (${labels.page2Label})`
            )
          )
        ),
        e(
          'nav',
          { className: 'ld-ssr-dir-group', 'aria-label': 'Drama Providers' },
          e('h2', { className: 'ld-ssr-dir-heading' }, labels.popularProviders),
          e(
            'div',
            { className: 'ld-ssr-dir-links' },
            ...providerLinks.map((p) =>
              e('a', { key: `dir-${p.slug}`, href: `${siteOrigin}/provider/${p.slug}` }, p.name)
            )
          )
        ),
        e(
          'nav',
          { className: 'ld-ssr-dir-group', 'aria-label': 'Genres' },
          e('h2', { className: 'ld-ssr-dir-heading' }, labels.curatedGenres),
          e(
            'div',
            { className: 'ld-ssr-dir-links' },
            ...genreLinks.map((g) =>
              e(
                'a',
                { key: g.slug, href: `${siteOrigin}/genre/${encodeURIComponent(g.slug)}` },
                g.label
              )
            )
          )
        ),
        e(
          'nav',
          { className: 'ld-ssr-dir-group', 'aria-label': labels.subMenuTitle },
          e('h2', { className: 'ld-ssr-dir-heading' }, labels.subMenuTitle),
          e(
            'div',
            { className: 'ld-ssr-dir-links' },
            ...subMenuLinks.map((s) =>
              e(
                'a',
                { key: s.slug, href: `${siteOrigin}/sub-menu/${encodeURIComponent(s.slug)}` },
                s.label
              )
            )
          )
        ),
        dramaLinks.length > 0 || movieLinks.length > 0
          ? e(
              'div',
              { className: 'ld-ssr-dir-group' },
              e('h2', { className: 'ld-ssr-dir-heading' }, labels.popularTitle),
              e(
                'div',
                { className: 'ld-ssr-dir-links' },
                ...dramaLinks.map((d, idx) =>
                  e('a', { key: `dl-${idx}-${d.href}`, href: d.href }, d.title)
                ),
                ...movieLinks.map((m, idx) =>
                  e('a', { key: `ml-${idx}-${m.href}`, href: m.href }, m.title)
                )
              )
            )
          : null,
        editorialHeading && editorialSpotlights && editorialSpotlights.length > 0
          ? e(
              'div',
              { className: 'ld-ssr-dir-group' },
              e('h2', { className: 'ld-ssr-dir-heading' }, editorialHeading.heading),
              e('p', { className: 'ld-ssr-dir-desc' }, editorialHeading.subheading),
              e('p', { className: 'ld-ssr-dir-desc' }, editorialHeading.description),
              e(
                'div',
                { className: 'ld-ssr-editorial-grid' },
                ...editorialSpotlights.map((item) =>
                  e(
                    'a',
                    { key: item.title, href: item.href, className: 'ld-ssr-editorial-card' },
                    e('strong', null, item.title),
                    e('span', null, item.description)
                  )
                )
              )
            )
          : null
      )
    )
  );
};

export default SsrHomeShell;
