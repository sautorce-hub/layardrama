import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import compression from 'compression';
import express, { type NextFunction, type Request, type RequestHandler, type Response } from 'express';

const COMPRESSIBLE_MIME_RE =
  /^(?:text\/|application\/(?:javascript|x-javascript|json|ld\+json|xml|rss\+xml|atom\+xml|manifest\+json)|image\/svg\+xml)/i;

const HASHED_ASSET_RE =
  /(?:^\/assets\/|-[A-Za-z0-9_-]{6,}\.(?:js|mjs|css|woff2?|ttf|eot|png|jpe?g|webp|avif|gif|svg|ico)$)/i;

const NO_CACHE_SW_OR_MANIFEST_RE =
  /^\/(?:sw\.js|pwa-sw-v2\.js|dev-sw\.js|manifest\.json|manifest\.webmanifest)$/i;

function appendVaryHeader(res: Response, headerName: string): void {
  const existing = res.getHeader('Vary');
  if (!existing) {
    res.setHeader('Vary', headerName);
    return;
  }
  const current = Array.isArray(existing) ? existing.join(', ') : String(existing);
  const parts = current
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.some((p) => p.toLowerCase() === headerName.toLowerCase())) {
    res.setHeader('Vary', [...parts, headerName].join(', '));
  }
}

function shouldSkipCompression(req: Request): boolean {
  if (req.method === 'HEAD' || req.method === 'OPTIONS') return true;
  if (req.headers['x-no-compression'] || req.headers.range) return true;
  if (req.path.startsWith('/api/stream')) return true;
  return false;
}

/**
 * Serves Brotli (`br`) first when supported by the client on compressible responses >= 1024 bytes,
 * and falls back cleanly to gzip/deflate via `compression`.
 */
export function createBrotliAndGzipMiddlewares(): RequestHandler[] {
  const brotliMiddleware: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    if (shouldSkipCompression(req) || !/\bbr\b/i.test(acceptEncoding)) {
      next();
      return;
    }

    const origWrite = res.write.bind(res) as Response['write'];
    const origEnd = res.end.bind(res) as Response['end'];
    const origWriteHead = res.writeHead.bind(res) as Response['writeHead'];

    let decided = false;
    let brotliStream: zlib.BrotliCompress | null = null;

    const cleanupStream = () => {
      if (brotliStream) {
        try {
          brotliStream.destroy();
        } catch {
          // Ignore stream cleanup error
        }
        brotliStream = null;
      }
    };
    res.on('close', cleanupStream);

    const decide = (firstChunkLen: number | null, isFinalSingleChunk: boolean): boolean => {
      if (decided) return Boolean(brotliStream);
      decided = true;

      if (res.statusCode !== 200 || res.getHeader('Content-Encoding')) {
        return false;
      }

      const contentType = String(res.getHeader('Content-Type') || '');
      if (!COMPRESSIBLE_MIME_RE.test(contentType)) {
        return false;
      }

      const headerLen = Number(res.getHeader('Content-Length'));
      const knownLen =
        Number.isFinite(headerLen) && headerLen >= 0
          ? headerLen
          : isFinalSingleChunk && firstChunkLen !== null
            ? firstChunkLen
            : null;
      if (knownLen !== null && knownLen < 1024) {
        return false;
      }

      appendVaryHeader(res, 'Accept-Encoding');
      res.removeHeader('Content-Length');
      res.setHeader('Content-Encoding', 'br');

      brotliStream = zlib.createBrotliCompress({
        params: {
          [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
        },
      });

      brotliStream.on('data', (compressedChunk: Buffer) => {
        origWrite(compressedChunk);
      });
      brotliStream.on('end', () => {
        origEnd();
      });
      brotliStream.on('error', () => {
        cleanupStream();
        try {
          origEnd();
        } catch {
          // Ignore double-end error
        }
      });

      return true;
    };

    res.writeHead = ((
      statusCode: number,
      statusMessage?: string | Record<string, unknown>,
      headers?: Record<string, unknown>
    ) => {
      if (statusCode !== 200) {
        decided = true;
      }
      if (typeof statusMessage === 'object' && statusMessage !== null) {
        for (const [k, v] of Object.entries(statusMessage)) {
          if (v !== undefined) res.setHeader(k, v as string | number | readonly string[]);
        }
        return origWriteHead(statusCode);
      }
      if (headers && typeof headers === 'object') {
        for (const [k, v] of Object.entries(headers)) {
          if (v !== undefined) res.setHeader(k, v as string | number | readonly string[]);
        }
      }
      if (typeof statusMessage === 'string') {
        return origWriteHead(statusCode, statusMessage);
      }
      return origWriteHead(statusCode);
    }) as Response['writeHead'];

    res.write = ((
      chunk: unknown,
      encoding?: BufferEncoding | ((error: Error | null | undefined) => void),
      cb?: (error: Error | null | undefined) => void
    ) => {
      const buf =
        typeof chunk === 'string'
          ? Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf-8')
          : Buffer.isBuffer(chunk)
            ? chunk
            : chunk instanceof Uint8Array
              ? Buffer.from(chunk)
              : Buffer.alloc(0);

      const useBr = decide(buf.length, false);
      if (useBr && brotliStream) {
        const callback = typeof encoding === 'function' ? encoding : cb;
        const ok = brotliStream.write(buf);
        if (callback) callback(null);
        return ok;
      }
      if (typeof encoding === 'function') {
        return origWrite(chunk as string | Buffer, encoding);
      }
      return origWrite(chunk as string | Buffer, encoding as BufferEncoding, cb);
    }) as Response['write'];

    res.end = ((
      chunk?: unknown,
      encoding?: BufferEncoding | (() => void),
      cb?: () => void
    ) => {
      const hasChunk = chunk !== undefined && chunk !== null && typeof chunk !== 'function';
      const buf = !hasChunk
        ? null
        : typeof chunk === 'string'
          ? Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf-8')
          : Buffer.isBuffer(chunk)
            ? chunk
            : chunk instanceof Uint8Array
              ? Buffer.from(chunk)
              : Buffer.from(String(chunk));

      const useBr = decide(buf ? buf.length : 0, !decided);
      if (useBr && brotliStream) {
        const callback =
          typeof chunk === 'function'
            ? (chunk as () => void)
            : typeof encoding === 'function'
              ? encoding
              : cb;
        if (callback) {
          brotliStream.once('end', callback);
        }
        if (buf && buf.length > 0) {
          brotliStream.end(buf);
        } else {
          brotliStream.end();
        }
        return res;
      }

      if (typeof chunk === 'function') {
        return origEnd(chunk as () => void);
      }
      if (typeof encoding === 'function') {
        return origEnd(chunk as string | Buffer, encoding);
      }
      return origEnd(chunk as string | Buffer, encoding as BufferEncoding, cb);
    }) as Response['end'];

    next();
  };

  const gzipMiddleware = compression({
    threshold: 1024,
    filter: (req, res) => {
      if (shouldSkipCompression(req)) return false;
      if (res.getHeader('Content-Encoding')) return false;
      return compression.filter(req, res);
    },
  });

  return [brotliMiddleware, gzipMiddleware];
}

function applyStaticCacheHeaders(res: Response, filePath: string, distDir: string): void {
  const normalizedPath = filePath.replace(/\\/g, '/');
  const distPrefix = distDir.replace(/\\/g, '/');
  const relPath = normalizedPath.startsWith(distPrefix)
    ? normalizedPath.slice(distPrefix.length)
    : `/${path.basename(normalizedPath)}`;

  if (NO_CACHE_SW_OR_MANIFEST_RE.test(relPath)) {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    return;
  }

  if (HASHED_ASSET_RE.test(relPath)) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    return;
  }

  if (/\.html?$/i.test(relPath)) {
    res.setHeader('Cache-Control', 'public, no-cache, must-revalidate');
    return;
  }

  res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
}

export function createStaticAssetMiddlewares(distDir: string, publicDir: string): RequestHandler[] {
  const middlewares: RequestHandler[] = [];
  if (fs.existsSync(distDir)) {
    middlewares.push(
      express.static(distDir, {
        index: false,
        etag: true,
        lastModified: true,
        setHeaders: (res, filePath) => applyStaticCacheHeaders(res, filePath, distDir),
      })
    );
  }
  if (fs.existsSync(publicDir)) {
    middlewares.push(
      express.static(publicDir, {
        index: false,
        etag: true,
        lastModified: true,
        setHeaders: (res, filePath) => applyStaticCacheHeaders(res, filePath, publicDir),
      })
    );
  }
  return middlewares;
}

const templateCache = new Map<string, { mtimeMs: number; html: string }>();

export function readCachedHtmlTemplate(htmlPath: string, isProd: boolean): string {
  const cached = templateCache.get(htmlPath);
  if (isProd && cached) {
    return cached.html;
  }
  const stat = fs.statSync(htmlPath);
  if (cached && cached.mtimeMs === stat.mtimeMs) {
    return cached.html;
  }
  const html = fs.readFileSync(htmlPath, 'utf-8');
  templateCache.set(htmlPath, { mtimeMs: stat.mtimeMs, html });
  return html;
}

export function _clearTemplateAndSsrPageCacheForTest(): void {
  templateCache.clear();
  ssrPublicPageCache.clear();
}

interface CachedSsrPageEntry {
  html: string;
  status: number;
  xRobotsTag?: string;
  freshUntil: number;
  expiresAt: number;
}

export interface CachedSsrPageLookupResult extends CachedSsrPageEntry {
  isStale: boolean;
}

const SSR_PUBLIC_PAGE_CACHE_MAX = 1000;
const ssrPublicPageCache = new Map<string, CachedSsrPageEntry>();

const PRIVATE_OR_DYNAMIC_PATH_RE =
  /^\/(?:api|admin|login|auth|account|dashboard|watchlist|tg|telegram|spin|rewards|referral|_serverFn|watch|seo-status)(?:\/|$)/i;

const PRIVATE_WATCH_ROUTE_RE = /^\/[a-z0-9_]+\/watch(?:\/|$)/i;

const NON_CACHEABLE_QUERY_KEYS = [
  'q',
  'filter',
  'sort',
  'status',
  'genre',
  'tag',
  'provider',
  'category',
  'refresh',
  'force',
  'bookId',
  'autoplay',
  'token',
  'st',
  'ref',
  'ep',
  'start',
  'tgWebAppData',
  'tgWebAppStartParam',
];

export function isCacheablePublicSsrRequest(req: Request): boolean {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  const cleanPath = (req.path || '/').replace(/\/{2,}/g, '/');
  if (PRIVATE_OR_DYNAMIC_PATH_RE.test(cleanPath) || PRIVATE_WATCH_ROUTE_RE.test(cleanPath)) {
    return false;
  }
  if (req.get('authorization')) return false;
  const cookieHeader = String(req.get('cookie') || '');
  if (/(?:^|;\s*)(?:ld_session|kd_session)=/i.test(cookieHeader)) {
    return false;
  }
  const q = req.query as Record<string, unknown>;
  for (const key of NON_CACHEABLE_QUERY_KEYS) {
    if (q[key] !== undefined && String(q[key]).trim() !== '') {
      return false;
    }
  }
  return true;
}

export function buildPublicSsrPageCacheKey(params: {
  isProd: boolean;
  lang: string;
  cleanPath: string;
  page?: number;
}): string {
  const normPath = (params.cleanPath || '/').toLowerCase() || '/';
  const pageSuffix = params.page && params.page > 1 ? `?page=${params.page}` : '';
  return `${params.isProd ? 'prod' : 'dev'}:ssr:${params.lang}:${normPath}${pageSuffix}`;
}

export function getCachedPublicSsrPage(key: string): CachedSsrPageLookupResult | null {
  const hit = ssrPublicPageCache.get(key);
  if (!hit) return null;
  const now = Date.now();
  if (now > hit.expiresAt) {
    ssrPublicPageCache.delete(key);
    return null;
  }
  // Refresh LRU recency
  ssrPublicPageCache.delete(key);
  ssrPublicPageCache.set(key, hit);
  return {
    ...hit,
    isStale: now > hit.freshUntil,
  };
}

export function setCachedPublicSsrPage(
  key: string,
  entry: Omit<CachedSsrPageEntry, 'freshUntil' | 'expiresAt'>,
  freshTtlMs: number,
  staleTtlMs = Math.max(freshTtlMs * 5, 600_000)
): void {
  if (entry.status !== 200 || !entry.html || freshTtlMs <= 0) return;
  const now = Date.now();
  if (ssrPublicPageCache.size >= SSR_PUBLIC_PAGE_CACHE_MAX) {
    const oldestKey = ssrPublicPageCache.keys().next().value;
    if (oldestKey) ssrPublicPageCache.delete(oldestKey);
  }
  ssrPublicPageCache.set(key, {
    ...entry,
    freshUntil: now + freshTtlMs,
    expiresAt: now + Math.max(freshTtlMs, staleTtlMs),
  });
}

export function clearPublicSsrPageCache(matchSlug?: string): void {
  const clean = (matchSlug || '').trim().toLowerCase();
  if (!clean) {
    ssrPublicPageCache.clear();
    return;
  }
  for (const key of ssrPublicPageCache.keys()) {
    if (key.includes(clean)) {
      ssrPublicPageCache.delete(key);
    }
  }
}
