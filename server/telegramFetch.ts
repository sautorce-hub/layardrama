/**
 * IPv4-only transport for the Telegram Bot API (https://api.telegram.org).
 *
 * WHY THIS EXISTS
 * ---------------
 * IPv6 on this VPS is broken: `curl -6` to api.telegram.org fails instantly,
 * and Node's global fetch (undici) to api.telegram.org hangs until it times
 * out (ETIMEDOUT) even with `dns.setDefaultResultOrder('ipv4first')` /
 * `--dns-result-order=ipv4first`. Plain `node:https` with `family: 4` works
 * fine (verified live: getMe returns 200 in <1s).
 *
 * This helper mirrors the fetch API (`Response` with `ok`, `status`,
 * `statusText`, `headers`, `text()`, `json()`, plus `method`, `headers`,
 * `body` as a JSON string or multipart FormData, and `signal` for
 * abort/timeout), but performs the request with `node:https` and IPv4
 * forced in the request options. The returned value is a real `Response`
 * object built from the raw bytes, so call sites can keep using it exactly
 * like the result of `fetch` (including `res.headers.get('retry-after')`).
 *
 * NOTE: a custom `lookup` must NOT be used here — Node calls it with
 * `{ all: true }` and expects an array of addresses back, so a lookup that
 * returns a single string breaks with `TypeError: Invalid IP address:
 * undefined`. Passing `family: 4` directly is the correct, verified way.
 *
 * RULES
 * -----
 * - Never log the bot token or the full request URL (it embeds the token).
 * - Only ever used for https://api.telegram.org.
 * - Callers may still inject a mock `fetchImpl` in tests; this helper is only
 *   the production default.
 */
import https from 'node:https';

const DEFAULT_TIMEOUT_MS = 10_000;
const HARD_TIMEOUT_MS = 30_000;

type TelegramFetchOverride = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>;
let testOverride: TelegramFetchOverride | null = null;

/**
 * Test-only seam: lets tests substitute the Telegram transport without
 * touching the network. Tests used to stub `globalThis.fetch` to mock the
 * Bot API, but this helper intentionally bypasses global fetch in
 * production — so tests must set the override instead. Never called in
 * production code.
 */
export function __setTelegramFetchOverrideForTests(
  impl: TelegramFetchOverride | null
): void {
  testOverride = impl;
}

function normalizeHeaders(
  input: RequestInit['headers']
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input) return out;
  if (input instanceof Headers) {
    input.forEach((value, key) => {
      out[key] = value;
    });
    return out;
  }
  if (Array.isArray(input)) {
    for (const [key, value] of input) out[key] = value;
    return out;
  }
  for (const [key, value] of Object.entries(input)) out[key] = value;
  return out;
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  const wanted = name.toLowerCase();
  return Object.keys(headers).some((k) => k.toLowerCase() === wanted);
}

async function serializeBody(
  body: RequestInit['body']
): Promise<{ buffer: Buffer | null; contentType: string | null }> {
  if (body === undefined || body === null) {
    return { buffer: null, contentType: null };
  }
  if (typeof body === 'string') {
    return { buffer: Buffer.from(body, 'utf8'), contentType: null };
  }
  if (body instanceof URLSearchParams) {
    return {
      buffer: Buffer.from(body.toString(), 'utf8'),
      contentType: 'application/x-www-form-urlencoded;charset=UTF-8',
    };
  }
  if (body instanceof ArrayBuffer) {
    return { buffer: Buffer.from(body), contentType: null };
  }
  if (ArrayBuffer.isView(body)) {
    return {
      buffer: Buffer.from(
        body.buffer as ArrayBuffer,
        body.byteOffset,
        body.byteLength
      ),
      contentType: null,
    };
  }
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    return {
      buffer: Buffer.from(await body.arrayBuffer()),
      contentType: body.type || null,
    };
  }
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    const boundary = `----telegramfetch${Date.now().toString(36)}${Math.random()
      .toString(36)
      .slice(2)}`;
    const chunks: Buffer[] = [];
    for (const [key, value] of body.entries()) {
      chunks.push(Buffer.from(`--${boundary}\r\n`, 'utf8'));
      if (typeof value === 'string') {
        chunks.push(
          Buffer.from(
            `Content-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`,
            'utf8'
          )
        );
      } else {
        const file = value as File;
        const fileBuffer = Buffer.from(await file.arrayBuffer());
        const filename = file.name || 'file';
        const type = file.type || 'application/octet-stream';
        chunks.push(
          Buffer.from(
            `Content-Disposition: form-data; name="${key}"; filename="${filename}"\r\n` +
              `Content-Type: ${type}\r\n\r\n`,
            'utf8'
          )
        );
        chunks.push(fileBuffer);
        chunks.push(Buffer.from('\r\n', 'utf8'));
      }
    }
    chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
    return {
      buffer: Buffer.concat(chunks),
      contentType: `multipart/form-data; boundary=${boundary}`,
    };
  }
  throw new TypeError(
    `telegramFetch: unsupported body type (${Object.prototype.toString.call(body)})`
  );
}

export async function telegramFetch(
  input: string | URL,
  init: RequestInit = {}
): Promise<Response> {
  if (testOverride) {
    return testOverride(input, init);
  }
  const url = new URL(input);
  if (url.protocol !== 'https:') {
    throw new TypeError('telegramFetch only supports https URLs');
  }

  const { buffer: bodyBuffer, contentType } = await serializeBody(init.body);
  const headers = normalizeHeaders(init.headers);
  if (contentType && !hasHeader(headers, 'content-type')) {
    headers['Content-Type'] = contentType;
  }
  if (bodyBuffer && !hasHeader(headers, 'content-length')) {
    headers['Content-Length'] = String(bodyBuffer.length);
  }
  const method = (init.method || (bodyBuffer ? 'POST' : 'GET')).toUpperCase();
  const signal = init.signal as AbortSignal | undefined | null;

  return new Promise<Response>((resolve, reject) => {
    let settled = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (fallbackTimer) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };
    const settleReject = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const settleResolve = (value: Response) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };

    const onAbort = () => {
      const reason = (signal?.reason ?? new Error('Aborted')) as Error;
      const err =
        reason instanceof Error ? reason : new Error(String(reason));
      req.destroy(err);
    };

    const req = https.request(
      url,
      {
        method,
        headers,
        // Force IPv4: IPv6 on this VPS is broken and makes undici/fetch to
        // api.telegram.org hang until timeout. `family: 4` makes Node resolve
        // and connect over IPv4 only (verified live against api.telegram.org).
        family: 4,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer | string) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on('end', () => {
          const rawText = Buffer.concat(chunks).toString('utf8');
          const status = res.statusCode ?? 0;
          if (status < 200 || status > 599) {
            settleReject(
              new Error(`telegramFetch: unexpected HTTP status ${status}`)
            );
            return;
          }
          const responseHeaders: Record<string, string> = {};
          for (const [key, value] of Object.entries(res.headers)) {
            if (value === undefined) continue;
            responseHeaders[key] = Array.isArray(value)
              ? value.join(', ')
              : String(value);
          }
          settleResolve(
            new Response(status === 204 || status === 304 ? null : rawText, {
              status,
              statusText: res.statusMessage ?? '',
              headers: responseHeaders,
            })
          );
        });
        res.on('error', (err: Error) => settleReject(err));
      }
    );

    req.on('error', (err: Error) => settleReject(err));

    if (signal) {
      if (signal.aborted) {
        const reason = (signal.reason ?? new Error('Aborted')) as Error;
        settleReject(
          reason instanceof Error ? reason : new Error(String(reason))
        );
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      // Safety net in case the caller's signal never fires.
      fallbackTimer = setTimeout(() => {
        req.destroy(
          Object.assign(new Error('telegramFetch timed out'), {
            name: 'TimeoutError',
          })
        );
      }, HARD_TIMEOUT_MS);
    } else {
      fallbackTimer = setTimeout(() => {
        req.destroy(
          Object.assign(new Error('telegramFetch timed out'), {
            name: 'TimeoutError',
          })
        );
      }, DEFAULT_TIMEOUT_MS);
    }

    if (bodyBuffer) {
      req.write(bodyBuffer);
    }
    req.end();
  });
}
