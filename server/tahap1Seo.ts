import type { Request } from 'express';

export const NOINDEX_QUERY_KEYS = [
  'q',
  'filter',
  'sort',
  'status',
  'genre',
  'tag',
  'provider',
  'category',
] as const;

const STATIC_OR_DEV_PATH_PREFIX_RE =
  /^\/(?:api|assets|sitemaps|_serverFn|@vite|@fs|@id|node_modules|src)\b/i;

const STATIC_ASSET_EXT_RE =
  /\.(?:js|mjs|cjs|css|map|png|jpg|jpeg|webp|gif|svg|ico|xml|txt|json|woff2?|ttf|eot|otf|m3u8|mp4|webm|ts|tsx|jsx)$/i;

const PRIVATE_NOINDEX_PATH_RE =
  /^\/(?:search|login|auth|admin|rewards|account|dashboard|watchlist|tg|telegram|spin|referral|watch|seo-status)(?:\/|$)/i;

const PRIVATE_WATCH_SEGMENT_RE = /^\/[^/]+\/watch(?:\/|$)/i;

export interface Popular404Link {
  title: string;
  href: string;
}

function escapeHtmlAttrLocal(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function isLocalRequestHostHeader(req: Request): boolean {
  const rawHost = (
    (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim() ||
    req.get('host') ||
    ''
  )
    .trim()
    .toLowerCase();
  if (!rawHost) return true;
  return /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?$/i.test(rawHost);
}

export function hasSearchOrFilterQueryParams(
  query: Record<string, unknown> | undefined | null,
  options?: { allowSingleDramaDeepLink?: boolean }
): boolean {
  if (!query || typeof query !== 'object') return false;
  const hasBookId = Boolean(
    String(query.book_id ?? query.bookId ?? query.drama ?? query.id ?? '').trim()
  );
  for (const key of NOINDEX_QUERY_KEYS) {
    const raw = query[key];
    const val = Array.isArray(raw) ? raw.join('').trim() : String(raw ?? '').trim();
    if (!val) continue;
    if (key === 'provider' && options?.allowSingleDramaDeepLink && hasBookId) {
      continue;
    }
    return true;
  }
  return false;
}

export function isPrivateNoindexRoute(pathname: string): boolean {
  const clean = (pathname || '/').replace(/\/{2,}/g, '/');
  return PRIVATE_NOINDEX_PATH_RE.test(clean) || PRIVATE_WATCH_SEGMENT_RE.test(clean);
}

export function computeSingleHopCanonicalRedirect(
  req: Request,
  keywordSubmenuSlugSet: ReadonlySet<string>,
  defaultSiteOrigin: string
): { redirectUrl: string; cacheControl: string } | null {
  if (req.method !== 'GET' && req.method !== 'HEAD') return null;
  const rawReqPath = req.path || '/';
  if (STATIC_OR_DEV_PATH_PREFIX_RE.test(rawReqPath)) return null;
  if (STATIC_ASSET_EXT_RE.test(rawReqPath) && rawReqPath.toLowerCase() !== '/index.html') {
    return null;
  }

  const rawHostHeader = (
    (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim() ||
    req.get('host') ||
    ''
  ).trim();
  const rawHost = rawHostHeader.split(':')[0].trim().toLowerCase();
  const rawProto = (
    (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim() ||
    req.protocol ||
    'https'
  ).toLowerCase();
  const isLocal = isLocalRequestHostHeader(req);

  const collapsed = rawReqPath.replace(/\/{2,}/g, '/') || '/';
  const noTrailing =
    collapsed.length > 1 ? collapsed.replace(/\/+$/, '') || '/' : collapsed;
  let targetPath = noTrailing.toLowerCase();
  let cacheControl = 'public, max-age=3600';

  if (targetPath === '/index.html') {
    targetPath = '/';
  } else if (
    targetPath === '/dashboard' ||
    targetPath.startsWith('/dashboard/') ||
    targetPath === '/watchlist' ||
    targetPath.startsWith('/watchlist/')
  ) {
    targetPath = '/account';
    cacheControl = 'no-store, max-age=0';
  } else if (targetPath === '/referral' || targetPath.startsWith('/referral/')) {
    targetPath = '/tg';
  } else if (targetPath === '/provider') {
    targetPath = '/providers';
  } else {
    const bareMatch = targetPath.match(/^\/([^/]+)$/);
    if (bareMatch) {
      let decodedSlug = bareMatch[1];
      try {
        decodedSlug = decodeURIComponent(bareMatch[1]).trim().toLowerCase();
      } catch {
        decodedSlug = bareMatch[1].trim().toLowerCase();
      }
      if (keywordSubmenuSlugSet.has(decodedSlug)) {
        targetPath = `/sub-menu/${decodedSlug}`;
      }
    }
  }

  const isLegacyDetailOrWatchPath =
    /^(?:\/[a-z0-9_]+)?\/(?:detail|watch)\/(?:\d+|.+-[a-z]{4}-[a-z0-9]{3,})$/i.test(
      targetPath
    ) ||
    /^\/movie\/[^/]+$/i.test(targetPath) ||
    /^\/drama\/[^/]+(?:\/[^/]+)?$/i.test(targetPath);

  const originalUrl = req.originalUrl || rawReqPath;
  const qIdx = originalUrl.indexOf('?');
  const rawQuery = qIdx >= 0 ? originalUrl.slice(qIdx) : '';

  const pathChanged = rawReqPath !== targetPath;
  const hostNeedsWwwStrip = !isLocal && rawHost === 'www.layar-drama.xyz';
  const protoNeedsHttps = !isLocal && rawProto === 'http';

  if (isLegacyDetailOrWatchPath && !hostNeedsWwwStrip && !protoNeedsHttps) {
    return null;
  }

  if (!pathChanged && !hostNeedsWwwStrip && !protoNeedsHttps) {
    return null;
  }

  const relativeTarget = `${targetPath}${rawQuery}`;
  if (isLocal) {
    return { redirectUrl: relativeTarget, cacheControl };
  }
  const cleanOrigin = defaultSiteOrigin.replace(/\/+$/, '');
  return { redirectUrl: `${cleanOrigin}${relativeTarget}`, cacheControl };
}

export function buildBoundedPaginatedTitle(
  baseTitle: string,
  page: number,
  lang: string
): string {
  const brandSuffix = ' | LayarDrama';
  const stripped = baseTitle.replace(/\s*\|\s*Layar\s?Drama\s*$/i, '').trim();
  const safePage = Number.isFinite(page) && page > 1 ? Math.floor(page) : 1;
  const pageTag =
    safePage > 1
      ? lang === 'id'
        ? ` - Halaman ${safePage}`
        : ` - Page ${safePage}`
      : '';
  const maxCoreLen = Math.max(12, 60 - brandSuffix.length - pageTag.length);
  let core = stripped;
  if (core.length > maxCoreLen) {
    const slice = core.slice(0, maxCoreLen);
    const cutAt = slice.lastIndexOf(' ');
    core = (cutAt >= Math.floor(maxCoreLen * 0.55) ? slice.slice(0, cutAt) : slice)
      .replace(/[,:;.\-–—\s]+$/, '')
      .trim();
  }
  return `${core || stripped.slice(0, maxCoreLen).trim()}${pageTag}${brandSuffix}`;
}

export function injectNoindexRobotsMeta(html: string): string {
  const robotsRe = /<meta\b[^>]*\bname=["']robots["'][^>]*>/i;
  const replacement = '<meta name="robots" content="noindex, nofollow" />';
  if (robotsRe.test(html)) {
    return html.replace(robotsRe, replacement);
  }
  return html.replace('</head>', `    ${replacement}\n  </head>`);
}

export function injectGoogleSiteVerificationMeta(
  html: string,
  token: string
): string {
  const cleanToken = String(token || '').trim();
  const stripped = html.replace(
    /\s*<meta\b[^>]*\bname=["']google-site-verification["'][^>]*>/gi,
    ''
  );
  if (!cleanToken) return stripped;
  const tag = `<meta name="google-site-verification" content="${escapeHtmlAttrLocal(cleanToken)}" />`;
  return stripped.replace('</head>', `    ${tag}\n  </head>`);
}

export function buildPopularDramas404Section(
  popularLinks: Popular404Link[],
  lang: string,
  siteOrigin: string
): string {
  const isId = lang === 'id';
  const heading = isId ? 'Drama Populer Hari Ini' : 'Popular Dramas Today';
  const trendingHref = `${siteOrigin.replace(/\/+$/, '')}/trending`;
  const listHtml =
    popularLinks.length > 0
      ? `<ul>${popularLinks
          .slice(0, 8)
          .map(
            (item) =>
              `<li><a href="${escapeHtmlAttrLocal(item.href)}">${escapeHtmlAttrLocal(item.title)}</a></li>`
          )
          .join('')}</ul>`
      : '';
  return `<section aria-label="${escapeHtmlAttrLocal(heading)}">
      <h2>${escapeHtmlAttrLocal(heading)}</h2>
      ${listHtml}
      <p><a href="${escapeHtmlAttrLocal(trendingHref)}">${
        isId ? 'Lihat Semua Drama Populer' : 'Browse All Popular Dramas'
      }</a></p>
    </section>`;
}

export function buildPrivateRouteSsrHtml(params: {
  html: string;
  routeKind: 'search' | 'login' | 'auth';
  lang: string;
  siteOrigin: string;
  canonicalPath: string;
}): string {
  const isId = params.lang === 'id';
  const origin = params.siteOrigin.replace(/\/+$/, '');
  const cleanPath = params.canonicalPath.startsWith('/')
    ? params.canonicalPath
    : `/${params.canonicalPath}`;
  const canonicalUrl = `${origin}${cleanPath}`;
  const ogImage = `${origin}/og-image.jpg`;

  const copy =
    params.routeKind === 'search'
      ? {
          title: isId ? 'Pencarian Drama | LayarDrama' : 'Search Dramas | LayarDrama',
          description: isId
            ? 'Cari drama pendek sub Indo, serial Asia, dan film HD di LayarDrama.'
            : 'Search vertical short dramas, Asian series, and HD movies on LayarDrama.',
          h1: isId ? 'Pencarian Drama Pendek' : 'Search Short Dramas',
          lead: isId
            ? 'Gunakan kolom pencarian di LayarDrama atau jelajahi katalog utama kami di bawah ini.'
            : 'Use the search bar on LayarDrama or explore our curated drama directories below.',
        }
      : {
          title: isId ? 'Masuk ke Akun | LayarDrama' : 'Sign In | LayarDrama',
          description: isId
            ? 'Masuk ke akun LayarDrama untuk menyinkronkan watchlist dan riwayat tontonan Anda.'
            : 'Sign in to your LayarDrama account to sync your watchlist and watch history.',
          h1: isId ? 'Masuk ke Akun LayarDrama' : 'Sign In to LayarDrama',
          lead: isId
            ? 'Akses daftar tontonan tersimpan dan progres episode lintas perangkat di LayarDrama.'
            : 'Access your saved watchlist and cross-device episode progress on LayarDrama.',
        };

  const stripped = params.html
    .replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, '')
    .replace(/<meta\b[^>]*\bname=["'](?:robots|description|keywords|twitter:[^"']+)["'][^>]*>/gi, '')
    .replace(/<meta\b[^>]*\bproperty=["']og:[^"']+["'][^>]*>/gi, '')
    .replace(/<link\b[^>]*\brel=["']canonical["'][^>]*>/gi, '')
    .replace(/<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi, '');

  const headTags = `
    <title>${escapeHtmlAttrLocal(copy.title)}</title>
    <meta name="description" content="${escapeHtmlAttrLocal(copy.description)}" />
    <meta name="robots" content="noindex, nofollow" />
    <link rel="canonical" href="${escapeHtmlAttrLocal(canonicalUrl)}" />
    <meta property="og:site_name" content="LayarDrama" />
    <meta property="og:locale" content="${isId ? 'id_ID' : 'en_US'}" />
    <meta property="og:type" content="website" />
    <meta property="og:title" content="${escapeHtmlAttrLocal(copy.title)}" />
    <meta property="og:description" content="${escapeHtmlAttrLocal(copy.description)}" />
    <meta property="og:url" content="${escapeHtmlAttrLocal(canonicalUrl)}" />
    <meta property="og:image" content="${escapeHtmlAttrLocal(ogImage)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtmlAttrLocal(copy.title)}" />
    <meta name="twitter:description" content="${escapeHtmlAttrLocal(copy.description)}" />
    <meta name="twitter:image" content="${escapeHtmlAttrLocal(ogImage)}" />
    <meta name="twitter:url" content="${escapeHtmlAttrLocal(canonicalUrl)}" />
  `;

  const bodyMarkup = `<main class="max-w-3xl mx-auto px-4 py-12 text-[#FAFAFA]">
    <h1>${escapeHtmlAttrLocal(copy.h1)}</h1>
    <p>${escapeHtmlAttrLocal(copy.lead)}</p>
    <nav aria-label="Navigation">
      <a href="${origin}/">${isId ? 'Beranda' : 'Home'}</a> ·
      <a href="${origin}/explore">${isId ? 'Jelajahi Drama' : 'Explore Dramas'}</a> ·
      <a href="${origin}/trending">Trending</a> ·
      <a href="${origin}/movies">${isId ? 'Film HD' : 'Movies'}</a>
    </nav>
  </main>`;

  const withHead = stripped.replace('</head>', `${headTags}\n  </head>`);
  return withHead.replace(
    /<div\s+id=["']root["']\s*>[\s\S]*?<\/div>(?=\s*(?:<script\b|<\/body>|<!--))/i,
    `<div id="root">${bodyMarkup}</div>`
  );
}
