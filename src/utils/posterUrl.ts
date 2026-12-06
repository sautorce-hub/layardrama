const MELOLO_CDN_HOST_RE =
  /(?:^|\.)(?:fizzopic\.org|fizzopic\.net|melolostatic\.com|melolo\.com|melolo\.net|ibyteimg\.com|ibytedtos\.com|byteoversea\.com|bytedance\.com|byteimg\.com|pstatp\.com|tiktokcdn\.com|ttwstatic\.com|snssdk\.com|toutiaovod\.com|bytegecko\.com|byteeffecttos\.com)$/i;

const ALWAYS_PROXY_IMAGE_HOST_RE =
  /(?:^|\.)(?:fizzopic\.org|fizzopic\.net|melolostatic\.com)$/i;

const HEIC_URL_RE = /(?:\.heic|\.heif)(?:$|[?#&~:!])/i;
const SIGNED_EXPIRES_PARAM_RE = /[?&](?:x-expires|expires)=(\d{10})(?:&|$)/i;

function normalizeInputUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`;
  }
  return trimmed;
}

export function unwrapProxiedPosterUrl(rawUrl: string): string {
  const clean = normalizeInputUrl(rawUrl);
  if (!clean) return '';
  if (clean.startsWith('/api/proxy?') || clean.includes('/api/proxy?')) {
    try {
      const parsed = new URL(clean, 'https://layar-drama.xyz');
      if (parsed.pathname === '/api/proxy') {
        const inner = parsed.searchParams.get('url');
        if (inner) return normalizeInputUrl(inner);
      }
    } catch {
      return clean;
    }
  }
  return clean;
}

export function isExpiredSignedPosterUrl(
  rawUrl: string,
  nowEpochSec: number = Math.floor(Date.now() / 1000)
): boolean {
  const unwrapped = unwrapProxiedPosterUrl(rawUrl);
  if (!unwrapped) return false;
  const match = unwrapped.match(SIGNED_EXPIRES_PARAM_RE);
  if (!match) return false;
  const expSec = Number(match[1]);
  if (!Number.isFinite(expSec) || expSec <= 0) return false;
  return expSec < nowEpochSec - 60;
}

export function needsBrowserPosterProxy(
  rawUrl: string,
  provider?: string
): boolean {
  const clean = normalizeInputUrl(rawUrl);
  if (!clean) return false;
  if (
    clean.startsWith('/api/proxy') ||
    clean.startsWith('/api/og') ||
    clean.startsWith('/assets/') ||
    clean.startsWith('data:') ||
    clean.startsWith('blob:') ||
    (clean.startsWith('/') && !clean.startsWith('//'))
  ) {
    return false;
  }
  if (!/^https?:\/\//i.test(clean)) return false;
  if (clean.toLowerCase().startsWith('http://')) return true;
  if (HEIC_URL_RE.test(clean)) return true;

  let host = '';
  try {
    host = new URL(clean).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (ALWAYS_PROXY_IMAGE_HOST_RE.test(host)) return true;

  const normProv = String(provider || '')
    .trim()
    .toLowerCase();
  const isMeloloProvider =
    normProv === 'melolov2' ||
    normProv === 'melolo' ||
    normProv === 'melolo v2' ||
    normProv === 'melolo_v2';
  if (isMeloloProvider && MELOLO_CDN_HOST_RE.test(host)) {
    return true;
  }

  return false;
}

export function toBrowserPosterUrl(
  rawUrl: string,
  provider?: string,
  meta?: { bookId?: string }
): string {
  const clean = normalizeInputUrl(rawUrl);
  if (!clean) return '';

  const safeProvider = String(provider || '').trim();
  const safeBookId = String(meta?.bookId || '').trim();
  const expired = isExpiredSignedPosterUrl(clean);

  if (clean.startsWith('/api/proxy?')) {
    if (expired && safeProvider && safeBookId) {
      try {
        const parsed = new URL(clean, 'https://layar-drama.xyz');
        if (!parsed.searchParams.has('provider')) {
          parsed.searchParams.set('provider', safeProvider);
        }
        if (!parsed.searchParams.has('bookId')) {
          parsed.searchParams.set('bookId', safeBookId);
        }
        if (!parsed.searchParams.has('refresh')) {
          parsed.searchParams.set('refresh', '1');
        }
        return `${parsed.pathname}${parsed.search}`;
      } catch {
        return clean;
      }
    }
    return clean;
  }

  if (needsBrowserPosterProxy(clean, provider) || (expired && /^https?:\/\//i.test(clean))) {
    const base = `/api/proxy?url=${encodeURIComponent(clean)}`;
    if (expired && safeProvider && safeBookId) {
      return `${base}&provider=${encodeURIComponent(safeProvider)}&bookId=${encodeURIComponent(safeBookId)}&refresh=1`;
    }
    return base;
  }

  return clean;
}

export function buildPosterRecoveryUrl(
  currentUrl: string,
  provider?: string,
  bookId?: string
): string | null {
  const cleanCurrent = normalizeInputUrl(currentUrl);
  if (!cleanCurrent) return null;

  const targetRaw = unwrapProxiedPosterUrl(cleanCurrent);
  const safeProvider = String(provider || '').trim();
  const safeBookId = String(bookId || '').trim();

  if (!cleanCurrent.startsWith('/api/proxy?') && /^https?:\/\//i.test(targetRaw)) {
    const base = `/api/proxy?url=${encodeURIComponent(targetRaw)}`;
    if (safeProvider && safeBookId) {
      const refreshPart = isExpiredSignedPosterUrl(targetRaw) ? '&refresh=1' : '';
      return `${base}&provider=${encodeURIComponent(safeProvider)}&bookId=${encodeURIComponent(safeBookId)}${refreshPart}`;
    }
    return base;
  }

  if (cleanCurrent.startsWith('/api/proxy?') && safeProvider && safeBookId) {
    try {
      const parsed = new URL(cleanCurrent, 'https://layar-drama.xyz');
      if (parsed.searchParams.get('refresh') === '1') {
        return null;
      }
      parsed.searchParams.set('provider', safeProvider);
      parsed.searchParams.set('bookId', safeBookId);
      parsed.searchParams.set('refresh', '1');
      return `${parsed.pathname}${parsed.search}`;
    } catch {
      return null;
    }
  }

  return null;
}
