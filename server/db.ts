import crypto from 'node:crypto';
import dns from 'node:dns';
import dnsPromises from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { Pool, type PoolClient, type PoolConfig, type QueryResult, type QueryResultRow } from 'pg';
import {
  ANTI_CHEAT_DEFAULTS,
  getDatabaseUrl,
  getRewardsRuntimeValues,
  isPgSslRequired,
} from './config.ts';
import { clearPublicSsrPageCache } from './perfCache.ts';
import { getProviderRouteSlug } from '../src/constants/providerLogos.ts';
import {
  extractLegacySlugLookupCandidates,
  isCanonicalProviderDisambiguatedSlug,
  isLikelyIdSuffixTail,
  resolveCanonicalDramaSlug,
  slugifyDramaTitle,
  truncateSynopsisAtSentenceBoundary,
} from '../src/utils/seo.ts';

try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // Ignore on runtimes that disallow changing DNS result order
}

export { getDatabaseUrl };

let pool: Pool | null = null;
let poolConnectionString: string | null = null;
let schemaReadyPromise: Promise<boolean> | null = null;
let dbAvailable = false;
let connectionVerified = false;
let schemaVerified = false;
let lastDbFailureReason: string | null = null;
let lastDbFailureAt = 0;
let hasLoggedOfflineFallback = false;
let sitemapCatalogVersion = 1;
const DB_RETRY_COOLDOWN_MS = 60_000;

export interface DatabaseStatus {
  enabled: boolean;
  source: 'database' | 'none';
  connectionVerified: boolean;
  schemaVerified: boolean;
  fallbackUsed: boolean;
  reason: string | null;
}

export function sanitizeDbErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Database error');
  const redacted = raw
    .replace(/postgres(?:ql)?:\/\/[^\s'"`]+/gi, '[REDACTED_DB_URL]')
    .replace(/\b(password|pass|pwd|token|secret|api_key|apikey)\s*=\s*[^\s;&'"`]+/gi, '$1=[REDACTED]')
    .replace(/:\S+@/g, ':[REDACTED]@')
    .trim();
  return redacted || 'Database error';
}

export function getSitemapCatalogVersion(): number {
  return sitemapCatalogVersion;
}

export function bumpSitemapCatalogVersion(): number {
  sitemapCatalogVersion += 1;
  return sitemapCatalogVersion;
}

const DEFAULT_FALLBACK_TIMEZONE = 'Asia/Jakarta';
const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();

export function normalizeIanaTimeZone(rawTz?: string | null): string | null {
  if (typeof rawTz !== 'string') return null;
  const trimmed = rawTz.trim();
  if (trimmed.length < 2 || trimmed.length > 64) return null;
  if (!/^[A-Za-z0-9_+/.-]+$/.test(trimmed)) return null;
  try {
    let fmt = dateFormatterCache.get(trimmed);
    if (!fmt) {
      fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: trimmed,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
      if (dateFormatterCache.size >= 120) {
        const firstKey = dateFormatterCache.keys().next().value;
        if (firstKey) dateFormatterCache.delete(firstKey);
      }
      dateFormatterCache.set(trimmed, fmt);
    }
    return fmt.resolvedOptions().timeZone || trimmed;
  } catch {
    return null;
  }
}

export function getDateKeyInTimeZone(
  date: Date = new Date(),
  rawTimeZone?: string | null
): string {
  const tz = normalizeIanaTimeZone(rawTimeZone) || DEFAULT_FALLBACK_TIMEZONE;
  let fmt = dateFormatterCache.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dateFormatterCache.set(tz, fmt);
  }
  const parts = fmt.formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  if (year && month && day) {
    return `${year}-${month}-${day}`;
  }
  return fmt.format(date);
}

export const CANONICAL_REWARDS_TIMEZONE = DEFAULT_FALLBACK_TIMEZONE;

export interface CanonicalResetPeriod {
  timeZone: string;
  periodKey: string;
  previousPeriodKey: string;
  periodStartAt: Date;
  nextResetAt: Date;
}

/**
 * Returns the single authoritative server reset cycle (00:00 WIB / 17:00 UTC every 24h)
 * regardless of client display timezone (UTC vs WIB).
 */
export function getCanonicalResetPeriod(now: Date = new Date()): CanonicalResetPeriod {
  const periodKey = getDateKeyInTimeZone(now, CANONICAL_REWARDS_TIMEZONE);
  const [y, m, d] = periodKey.split('-').map((n) => Number(n));
  const periodStartMs =
    Number.isFinite(y) && Number.isFinite(m) && Number.isFinite(d)
      ? Date.UTC(y, m - 1, d, 0, 0, 0, 0) - 7 * 3600_000
      : now.getTime() - (now.getTime() % 86_400_000);
  const nextResetMs = periodStartMs + 86_400_000;
  const previousPeriodKey = getDateKeyInTimeZone(
    new Date(periodStartMs - 12 * 3600_000),
    CANONICAL_REWARDS_TIMEZONE
  );
  return {
    timeZone: CANONICAL_REWARDS_TIMEZONE,
    periodKey,
    previousPeriodKey,
    periodStartAt: new Date(periodStartMs),
    nextResetAt: new Date(nextResetMs),
  };
}

/**
 * Backward-compatible alias returning YYYY-MM-DD in Asia/Jakarta or provided timezone.
 */
export function getJakartaDateKey(date: Date = new Date()): string {
  return getDateKeyInTimeZone(date, DEFAULT_FALLBACK_TIMEZONE);
}

function buildPoolConfig(
  connectionString: string,
  sslServerName?: string
): PoolConfig {
  const needsSsl = isPgSslRequired(connectionString);

  return {
    connectionString,
    ssl: needsSsl
      ? {
          rejectUnauthorized: false,
          ...(sslServerName ? { servername: sslServerName } : {}),
        }
      : undefined,
    max: 10,
    min: 0,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 15_000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
    query_timeout: 20_000,
    statement_timeout: 20_000,
    allowExitOnIdle: true,
  };
}

async function resolveIpv4PoolConnectionString(
  rawConnectionString: string
): Promise<{ connectionString: string; sslServerName?: string } | null> {
  try {
    if (!rawConnectionString || rawConnectionString.includes('/cloudsql/')) {
      return null;
    }
    const parsed = new URL(rawConnectionString);
    const originalHost = (parsed.hostname || '').trim();
    if (
      !originalHost ||
      originalHost.startsWith('/') ||
      net.isIP(originalHost) !== 0
    ) {
      return null;
    }
    const ipv4List = await Promise.race<string[]>([
      dnsPromises.resolve4(originalHost),
      new Promise<string[]>((resolve) =>
        setTimeout(() => resolve([]), 2000)
      ),
    ]);
    const ipv4 = ipv4List.find((ip) => net.isIPv4(ip));
    if (!ipv4) return null;
    parsed.hostname = ipv4;
    return {
      connectionString: parsed.toString(),
      sslServerName: originalHost,
    };
  } catch {
    return null;
  }
}

function isNetworkUnreachableReason(reason: string | null | undefined): boolean {
  const msg = String(reason || '').toUpperCase();
  return (
    msg.includes('ECONNREFUSED') ||
    msg.includes('ENETUNREACH') ||
    msg.includes('EHOSTUNREACH') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('ENOTFOUND') ||
    msg.includes('TIMEOUT EXCEEDED WHEN TRYING TO CONNECT') ||
    msg.includes('DATABASE_URL IS MISSING')
  );
}

function isTransientPoolError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const msg =
    err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  const code = String((err as { code?: unknown }).code || '').toUpperCase();
  return (
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'EPIPE' ||
    code === 'ENOTFOUND' ||
    code === '57P01' ||
    code === '08006' ||
    code === '08003' ||
    msg.includes('connection terminated unexpectedly') ||
    msg.includes('client has encountered a connection error') ||
    msg.includes('timeout exceeded when trying to connect') ||
    msg.includes('connection timeout') ||
    msg.includes('socket hang up')
  );
}

let testPoolOverride: Pool | null = null;

export class DatabaseUnavailableError extends Error {
  public readonly code: 'DATABASE_NOT_CONFIGURED' | 'DATABASE_UNAVAILABLE';
  public readonly statusCode = 503;
  public readonly requiredConfig = ['DATABASE_URL'];

  constructor(
    code: 'DATABASE_NOT_CONFIGURED' | 'DATABASE_UNAVAILABLE' = 'DATABASE_NOT_CONFIGURED',
    message?: string
  ) {
    super(
      message ||
        (code === 'DATABASE_NOT_CONFIGURED'
          ? 'Database PostgreSQL (DATABASE_URL) belum dikonfigurasi. Data poin, referral, dan penarikan membutuhkan database permanen.'
          : 'Koneksi database PostgreSQL sedang tidak tersedia. Silakan coba lagi atau periksa konfigurasi DATABASE_URL.')
    );
    this.name = 'DatabaseUnavailableError';
    this.code = code;
  }
}

export function _setDbPoolForTest(customPool: Pool | null): void {
  testPoolOverride = customPool;
  lastDbFailureAt = 0;
  hasLoggedOfflineFallback = false;
  if (customPool) {
    dbAvailable = true;
    connectionVerified = true;
    schemaVerified = true;
    lastDbFailureReason = null;
    schemaReadyPromise = null;
  } else {
    dbAvailable = false;
    connectionVerified = false;
    schemaVerified = false;
    lastDbFailureReason = null;
    schemaReadyPromise = null;
  }
}

export function getPool(): Pool | null {
  if (testPoolOverride) return testPoolOverride;
  const conn = getDatabaseUrl();
  if (!conn) {
    if (pool) {
      void pool.end().catch(() => {});
      pool = null;
      poolConnectionString = null;
    }
    return null;
  }
  if (pool && poolConnectionString === conn) return pool;

  if (pool && poolConnectionString !== conn) {
    void pool.end().catch(() => {});
    pool = null;
    poolConnectionString = null;
    dbAvailable = false;
    connectionVerified = false;
    schemaVerified = false;
    lastDbFailureAt = 0;
    hasLoggedOfflineFallback = false;
  }

  try {
    pool = new Pool(buildPoolConfig(conn));
    poolConnectionString = conn;
    pool.on('error', (err) => {
      console.warn(
        '[PostgreSQL] Idle client pool error:',
        sanitizeDbErrorMessage(err)
      );
    });
    return pool;
  } catch (err) {
    lastDbFailureReason = `Pool creation failed: ${sanitizeDbErrorMessage(err)}`;
    console.warn('[PostgreSQL] Pool creation failed:', sanitizeDbErrorMessage(err));
    pool = null;
    poolConnectionString = null;
    return null;
  }
}

export function getDatabasePool(): Pool | null {
  return getPool();
}

export function isDatabaseEnabled(): boolean {
  return (
    Boolean(testPoolOverride || getDatabaseUrl()) &&
    dbAvailable &&
    connectionVerified &&
    schemaVerified
  );
}

export function getDatabaseStatus(): DatabaseStatus {
  const hasConfig = Boolean(testPoolOverride || getDatabaseUrl());
  if (isDatabaseEnabled()) {
    return {
      enabled: true,
      source: 'database',
      connectionVerified: true,
      schemaVerified: true,
      fallbackUsed: false,
      reason: null,
    };
  }
  return {
    enabled: false,
    source: 'none',
    connectionVerified,
    schemaVerified,
    fallbackUsed: false,
    reason: !hasConfig
      ? 'DATABASE_URL is missing'
      : lastDbFailureReason || 'Database connection has not been verified',
  };
}

async function verifyRequiredSchemaReadOnly(
  runQuery: <T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params?: unknown[]
  ) => Promise<QueryResult<T>>
): Promise<void> {
  if (!testPoolOverride) {
    const regRes = await runQuery<{
      drama_catalog: string | null;
      movies: string | null;
    }>(
      `SELECT to_regclass('public.drama_catalog') AS drama_catalog, to_regclass('public.movies') AS movies`
    );
    const row = regRes.rows?.[0];
    if (!row?.drama_catalog || !row?.movies) {
      throw new Error(
        `Required database tables missing (drama_catalog=${Boolean(row?.drama_catalog)}, movies=${Boolean(row?.movies)})`
      );
    }
  }
  await runQuery(
    `SELECT drama_id, provider, slug, title, description, cover, chapter_count, genres, updated_at FROM drama_catalog LIMIT 0`
  );
  await runQuery(
    `SELECT slug, title, synopsis, cover, cover_hz, poster, movie_type, genres, updated_at, is_available, detail_verified FROM movies LIMIT 0`
  );
}

export async function verifyDatabaseConnection(options?: {
  allowSchemaCreation?: boolean;
}): Promise<DatabaseStatus> {
  const hasConfig = Boolean(testPoolOverride || getDatabaseUrl());
  if (!hasConfig) {
    dbAvailable = false;
    connectionVerified = false;
    schemaVerified = false;
    lastDbFailureReason = 'DATABASE_URL is missing';
    return getDatabaseStatus();
  }

  const activePool = getDatabasePool();
  if (!activePool) {
    dbAvailable = false;
    connectionVerified = false;
    schemaVerified = false;
    lastDbFailureReason = lastDbFailureReason || 'Database pool initialization failed';
    return getDatabaseStatus();
  }

  let client: PoolClient | null = null;
  let step: 'connect' | 'ping' | 'schema' = 'connect';
  try {
    const hasConnect = typeof activePool.connect === 'function';
    if (hasConnect) {
      client = await activePool.connect();
    }
    const runQuery = <T extends QueryResultRow = QueryResultRow>(
      sql: string,
      params: unknown[] = []
    ): Promise<QueryResult<T>> =>
      client
        ? client.query<T>(sql, params)
        : activePool.query<T>(sql, params);

    step = 'ping';
    const pingRes = await runQuery<{ ok?: number }>('SELECT 1 AS ok');
    if (!pingRes || !Array.isArray(pingRes.rows) || pingRes.rows.length === 0) {
      throw new Error('SELECT 1 verification returned empty result');
    }
    connectionVerified = true;

    step = 'schema';
    if (options?.allowSchemaCreation && !testPoolOverride) {
      for (const stmt of SCHEMA_STATEMENTS) {
        await runQuery(stmt);
      }
    }
    await verifyRequiredSchemaReadOnly(runQuery);

    schemaVerified = true;
    dbAvailable = true;
    lastDbFailureReason = null;
    return {
      enabled: true,
      source: 'database',
      connectionVerified: true,
      schemaVerified: true,
      fallbackUsed: false,
      reason: null,
    };
  } catch (err) {
    const safeMsg = sanitizeDbErrorMessage(err);
    dbAvailable = false;
    if (step === 'schema') {
      schemaVerified = false;
      lastDbFailureReason = `Schema verification failed: ${safeMsg}`;
    } else {
      connectionVerified = false;
      schemaVerified = false;
      lastDbFailureReason = `Database connection failed: ${safeMsg}`;
    }
    return {
      enabled: false,
      source: 'none',
      connectionVerified,
      schemaVerified,
      fallbackUsed: false,
      reason: lastDbFailureReason,
    };
  } finally {
    try {
      client?.release();
    } catch {
      // Ignore release errors on broken connections
    }
  }
}

async function requirePointsDbPool(): Promise<Pool> {
  if (testPoolOverride) {
    return testPoolOverride;
  }
  const conn = getDatabaseUrl();
  if (!conn) {
    throw new DatabaseUnavailableError('DATABASE_NOT_CONFIGURED');
  }
  const activePool = getPool();
  if (!activePool || !(await ensureDatabaseReady()) || !dbAvailable) {
    throw new DatabaseUnavailableError('DATABASE_UNAVAILABLE');
  }
  return activePool;
}

export async function dbQuery<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = []
): Promise<QueryResult<T> | null> {
  const activePool = getPool();
  if (!activePool) return null;
  await ensureDatabaseReady();
  if (!dbAvailable) return null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await activePool.query<T>(sql, params);
    } catch (err) {
      if (attempt === 0 && isTransientPoolError(err)) {
        await new Promise((r) => setTimeout(r, 140));
        continue;
      }
      if (isTransientPoolError(err)) {
        dbAvailable = false;
        connectionVerified = false;
      }
      console.warn('[PostgreSQL] Query error:', sanitizeDbErrorMessage(err));
      return null;
    }
  }
  return null;
}

async function dbQueryStrict<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = [],
  contextLabel = 'query'
): Promise<QueryResult<T>> {
  const status = await verifyDatabaseConnection({ allowSchemaCreation: false });
  if (!status.enabled) {
    throw new Error(status.reason || 'Database is not available');
  }
  const activePool = getDatabasePool();
  if (!activePool) {
    throw new Error('Database pool is unavailable');
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await activePool.query<T>(sql, params);
    } catch (err) {
      if (attempt === 0 && isTransientPoolError(err)) {
        await new Promise((r) => setTimeout(r, 140));
        continue;
      }
      throw new Error(`${contextLabel} failed: ${sanitizeDbErrorMessage(err)}`);
    }
  }
  throw new Error(`${contextLabel} failed`);
}

const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS home_cache (
    cache_key TEXT PRIMARY KEY,
    payload_json JSONB NOT NULL,
    updated_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_home_cache_updated_at ON home_cache (updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_home_cache_expires_at ON home_cache (expires_at)`,

  `CREATE TABLE IF NOT EXISTS api_response_cache (
    cache_key TEXT PRIMARY KEY,
    status_code INTEGER NOT NULL,
    payload_json TEXT NOT NULL,
    updated_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_api_cache_expires_at ON api_response_cache (expires_at)`,
  `CREATE INDEX IF NOT EXISTS idx_api_cache_updated_at ON api_response_cache (updated_at DESC)`,

  `CREATE TABLE IF NOT EXISTS users (
    uid TEXT PRIMARY KEY,
    email TEXT NOT NULL DEFAULT '',
    display_name TEXT NOT NULL DEFAULT 'Layar Viewer',
    photo_url TEXT,
    avatar_initials TEXT NOT NULL DEFAULT 'LD',
    avatar_color TEXT NOT NULL DEFAULT '#8B5CF6',
    streak_count INTEGER NOT NULL DEFAULT 1,
    last_visit_date TEXT NOT NULL DEFAULT '',
    is_vip BOOLEAN NOT NULL DEFAULT FALSE,
    bio TEXT NOT NULL DEFAULT '',
    preferred_language TEXT NOT NULL DEFAULT 'en',
    preferences_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS preferred_language TEXT NOT NULL DEFAULT 'en'`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS preferences_json JSONB NOT NULL DEFAULT '{}'::jsonb`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_id BIGINT`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_username TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS spin_tickets INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS gram_balance_micros BIGINT NOT NULL DEFAULT 0`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_channel_joined BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_channel_joined_at TIMESTAMPTZ`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_channel_spin_granted BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_channel_spin_granted_at TIMESTAMPTZ`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS free_pass_until TIMESTAMPTZ`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS free_pass_claimed_at TIMESTAMPTZ`,
  `CREATE INDEX IF NOT EXISTS idx_users_email ON users (email)`,
  `CREATE INDEX IF NOT EXISTS idx_users_created_at ON users (created_at DESC)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_telegram_id_unique ON users (telegram_id) WHERE telegram_id IS NOT NULL`,

  `CREATE TABLE IF NOT EXISTS comments (
    id TEXT PRIMARY KEY,
    drama_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    episode_number INTEGER NOT NULL DEFAULT 1,
    user_id TEXT,
    author_name TEXT NOT NULL,
    author_email TEXT,
    author_photo_url TEXT,
    author_badge TEXT,
    author_initials TEXT,
    author_color TEXT,
    content TEXT NOT NULL,
    video_timestamp_sec INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_comments_drama_ep_created ON comments (drama_id, provider, episode_number, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_comments_user_id ON comments (user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_comments_created_at ON comments (created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS likes (
    user_id TEXT NOT NULL,
    drama_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, drama_id, provider)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_likes_drama ON likes (drama_id, provider, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_likes_user ON likes (user_id, created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS favorites (
    user_id TEXT NOT NULL,
    drama_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    folder_id TEXT NOT NULL DEFAULT 'all',
    title TEXT NOT NULL DEFAULT '',
    cover TEXT NOT NULL DEFAULT '',
    drama_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, drama_id, provider)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_favorites_user_created ON favorites (user_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_favorites_drama ON favorites (drama_id, provider)`,

  `CREATE TABLE IF NOT EXISTS video_stats (
    drama_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    episode_number INTEGER NOT NULL DEFAULT 0,
    stat_date DATE NOT NULL DEFAULT CURRENT_DATE,
    daily_views BIGINT NOT NULL DEFAULT 0,
    total_views BIGINT NOT NULL DEFAULT 0,
    likes_count BIGINT NOT NULL DEFAULT 0,
    comments_count BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (drama_id, provider, episode_number, stat_date)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_video_stats_date_views ON video_stats (stat_date, daily_views DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_video_stats_drama ON video_stats (drama_id, provider)`,

  `CREATE TABLE IF NOT EXISTS daily_site_stats (
    stat_date DATE PRIMARY KEY,
    today_visitors BIGINT NOT NULL DEFAULT 0,
    total_views BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS site_counter_totals (
    id INTEGER PRIMARY KEY DEFAULT 1,
    total_visitors BIGINT NOT NULL DEFAULT 0,
    total_views BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `INSERT INTO site_counter_totals (id, total_visitors, total_views) VALUES (1, 0, 0) ON CONFLICT (id) DO NOTHING`,

  `CREATE TABLE IF NOT EXISTS known_visitors (
    visitor_id TEXT PRIMARY KEY,
    first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS daily_visitors (
    stat_date DATE NOT NULL DEFAULT CURRENT_DATE,
    visitor_id TEXT NOT NULL,
    first_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (stat_date, visitor_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_daily_visitors_date ON daily_visitors (stat_date)`,

  `CREATE TABLE IF NOT EXISTS viewed_sessions (
    session_id TEXT PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_viewed_sessions_created ON viewed_sessions (created_at)`,

  `CREATE TABLE IF NOT EXISTS active_sessions (
    session_id TEXT PRIMARY KEY,
    visitor_id TEXT NOT NULL,
    last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_active_sessions_last_seen ON active_sessions (last_seen)`,

  `CREATE TABLE IF NOT EXISTS watch_history (
    user_id TEXT NOT NULL,
    drama_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    episode_number INTEGER NOT NULL DEFAULT 1,
    current_time_sec INTEGER NOT NULL DEFAULT 0,
    duration_sec INTEGER NOT NULL DEFAULT 0,
    progress_pct INTEGER NOT NULL DEFAULT 0,
    drama_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, drama_id, provider)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_watch_history_user_updated ON watch_history (user_id, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_watch_history_drama ON watch_history (drama_id, provider)`,

  `CREATE TABLE IF NOT EXISTS drama_catalog (
    drama_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    slug TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    cover TEXT NOT NULL DEFAULT '',
    chapter_count INTEGER NOT NULL DEFAULT 1,
    genres TEXT[] NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'Completed',
    popularity_score BIGINT NOT NULL DEFAULT 0,
    rating NUMERIC(3,2) NOT NULL DEFAULT 4.80,
    play_count TEXT,
    is_vip BOOLEAN NOT NULL DEFAULT FALSE,
    drama_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (drama_id, provider)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_drama_catalog_slug ON drama_catalog (slug)`,
  `CREATE INDEX IF NOT EXISTS idx_drama_catalog_genres_gin ON drama_catalog USING GIN (genres)`,
  `CREATE INDEX IF NOT EXISTS idx_drama_catalog_filter ON drama_catalog (provider, status, popularity_score DESC, rating DESC, updated_at DESC)`,

  `CREATE TABLE IF NOT EXISTS seo_indexing_log (
    url TEXT PRIMARY KEY,
    entity_type TEXT NOT NULL DEFAULT 'drama',
    entity_id TEXT NOT NULL DEFAULT '',
    provider TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL DEFAULT 'URL_UPDATED',
    status TEXT NOT NULL DEFAULT 'queued',
    response_code INTEGER NOT NULL DEFAULT 0,
    response_body TEXT NOT NULL DEFAULT '',
    last_pinged_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_seo_indexing_log_pinged ON seo_indexing_log (last_pinged_at DESC)`,

  // Strict media_type separation ('drama' vs 'movie') across user interaction & telemetry tables
  `ALTER TABLE comments ADD COLUMN IF NOT EXISTS media_type TEXT NOT NULL DEFAULT 'drama'`,
  `ALTER TABLE likes ADD COLUMN IF NOT EXISTS media_type TEXT NOT NULL DEFAULT 'drama'`,
  `ALTER TABLE favorites ADD COLUMN IF NOT EXISTS media_type TEXT NOT NULL DEFAULT 'drama'`,
  `CREATE INDEX IF NOT EXISTS idx_favorites_user_media ON favorites (user_id, media_type, created_at DESC)`,
  `ALTER TABLE video_stats ADD COLUMN IF NOT EXISTS media_type TEXT NOT NULL DEFAULT 'drama'`,
  `ALTER TABLE watch_history ADD COLUMN IF NOT EXISTS media_type TEXT NOT NULL DEFAULT 'drama'`,
  `CREATE INDEX IF NOT EXISTS idx_watch_history_media_type ON watch_history (user_id, media_type, updated_at DESC)`,

  // Dedicated LK21 Movies & Series tables (100% isolated from drama_catalog & home_cache)
  `CREATE TABLE IF NOT EXISTS movies (
    slug TEXT PRIMARY KEY,
    movie_id TEXT NOT NULL,
    title TEXT NOT NULL,
    cover TEXT NOT NULL DEFAULT '',
    cover_hz TEXT NOT NULL DEFAULT '',
    poster TEXT NOT NULL DEFAULT '',
    synopsis TEXT NOT NULL DEFAULT '',
    year TEXT NOT NULL DEFAULT '',
    area TEXT NOT NULL DEFAULT '',
    director TEXT NOT NULL DEFAULT '',
    actors TEXT[] NOT NULL DEFAULT '{}',
    genres TEXT[] NOT NULL DEFAULT '{}',
    rating TEXT NOT NULL DEFAULT '',
    quality TEXT NOT NULL DEFAULT '',
    badge TEXT NOT NULL DEFAULT '',
    movie_type TEXT NOT NULL DEFAULT 'movie',
    update_info TEXT NOT NULL DEFAULT '',
    providers_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    recommendations_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    movie_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    popularity_score BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE movies ADD COLUMN IF NOT EXISTS is_available BOOLEAN NOT NULL DEFAULT TRUE`,
  `ALTER TABLE movies ADD COLUMN IF NOT EXISTS detail_verified BOOLEAN NOT NULL DEFAULT FALSE`,
  `CREATE INDEX IF NOT EXISTS idx_movies_popularity ON movies (popularity_score DESC, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_movies_available_sitemap ON movies (is_available, detail_verified DESC, popularity_score DESC, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_movies_genres_gin ON movies USING GIN (genres)`,
  `CREATE INDEX IF NOT EXISTS idx_movies_type ON movies (movie_type, updated_at DESC)`,

  `CREATE TABLE IF NOT EXISTS movie_episodes (
    slug TEXT NOT NULL,
    episode_number INTEGER NOT NULL,
    vid TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    episode_label TEXT NOT NULL DEFAULT '',
    stream_url TEXT NOT NULL DEFAULT '',
    raw_url TEXT NOT NULL DEFAULT '',
    stream_type TEXT NOT NULL DEFAULT 'hls',
    subtitles_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    episode_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (slug, episode_number)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_movie_episodes_vid ON movie_episodes (vid)`,

  `CREATE TABLE IF NOT EXISTS movie_sources (
    id SERIAL PRIMARY KEY,
    slug TEXT NOT NULL,
    episode_number INTEGER NOT NULL DEFAULT 1,
    vid TEXT NOT NULL DEFAULT '',
    source_name TEXT NOT NULL DEFAULT 'LK21',
    source_type TEXT NOT NULL DEFAULT 'hls',
    quality TEXT NOT NULL DEFAULT 'HD',
    stream_url TEXT NOT NULL DEFAULT '',
    raw_url TEXT NOT NULL DEFAULT '',
    embed_url TEXT NOT NULL DEFAULT '',
    subtitles_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    headers_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (slug, episode_number, source_name, quality)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_movie_sources_slug ON movie_sources (slug, episode_number)`,
  `CREATE INDEX IF NOT EXISTS idx_movie_sources_vid ON movie_sources (vid)`,

  `CREATE TABLE IF NOT EXISTS lk21_cache (
    cache_key TEXT PRIMARY KEY,
    endpoint TEXT NOT NULL,
    payload_json JSONB NOT NULL,
    updated_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_lk21_cache_expires ON lk21_cache (expires_at)`,

  `CREATE TABLE IF NOT EXISTS gmail_login_accounts (
    account_key TEXT PRIMARY KEY,
    uid TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    email_verified BOOLEAN NOT NULL DEFAULT TRUE,
    login_count BIGINT NOT NULL DEFAULT 1,
    first_login_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_login_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE gmail_login_accounts ADD COLUMN IF NOT EXISTS login_count BIGINT NOT NULL DEFAULT 1`,
  `CREATE INDEX IF NOT EXISTS idx_gmail_login_accounts_last ON gmail_login_accounts (last_login_at DESC)`,
  `INSERT INTO gmail_login_accounts (account_key, uid, email, email_verified, login_count, first_login_at, last_login_at)
   SELECT
     COALESCE(NULLIF(LOWER(TRIM(email)), ''), 'uid:' || uid),
     uid,
     LOWER(TRIM(email)),
     TRUE,
     1,
     created_at,
     updated_at
   FROM users
   WHERE COALESCE(NULLIF(LOWER(TRIM(email)), ''), uid) <> ''
   ON CONFLICT (account_key) DO NOTHING`,

  `CREATE TABLE IF NOT EXISTS points_ledger (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('earn', 'redeem')),
    points INTEGER NOT NULL CHECK (points > 0),
    description TEXT NOT NULL DEFAULT '',
    event_code TEXT NOT NULL DEFAULT '',
    event_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
    reference_id TEXT UNIQUE NOT NULL,
    balance_after INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE points_ledger ADD COLUMN IF NOT EXISTS balance_after INTEGER`,
  `ALTER TABLE points_ledger ADD COLUMN IF NOT EXISTS event_code TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE points_ledger ADD COLUMN IF NOT EXISTS event_meta JSONB NOT NULL DEFAULT '{}'::jsonb`,
  `CREATE INDEX IF NOT EXISTS idx_points_ledger_user_created ON points_ledger (user_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_points_ledger_user_type_created ON points_ledger (user_id, type, created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS payout_requests (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    points_spent INTEGER NOT NULL CHECK (points_spent > 0),
    usd_amount NUMERIC(12, 2) NOT NULL CHECK (usd_amount > 0),
    idr_amount BIGINT NOT NULL CHECK (idr_amount > 0),
    fx_rate_used NUMERIC(12, 2) NOT NULL CHECK (fx_rate_used > 0),
    currency TEXT NOT NULL CHECK (currency IN ('USD', 'IDR')),
    method TEXT NOT NULL,
    bank_code TEXT NOT NULL DEFAULT '',
    network TEXT NOT NULL DEFAULT '',
    destination_account TEXT NOT NULL,
    account_holder_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    admin_note TEXT NOT NULL DEFAULT '',
    idempotency_key TEXT,
    risk_flag TEXT NOT NULL DEFAULT '',
    suspicious_reason TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS risk_flag TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS suspicious_reason TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS bank_code TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS network TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS idempotency_key TEXT`,
  `ALTER TABLE payout_requests DROP CONSTRAINT IF EXISTS payout_requests_method_check`,
  `ALTER TABLE payout_requests DROP CONSTRAINT IF EXISTS payout_requests_status_check`,
  `DO $$
   BEGIN
     IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payout_requests_method_check') THEN
       ALTER TABLE payout_requests ADD CONSTRAINT payout_requests_method_check
         CHECK (method IN ('paypal', 'usdt_polygon', 'usdt_trc20', 'usdt_bep20', 'usdt_erc20', 'wise', 'dana', 'ovo', 'gopay', 'shopeepay', 'linkaja', 'bank_transfer'));
     END IF;
     IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payout_requests_status_check') THEN
       ALTER TABLE payout_requests ADD CONSTRAINT payout_requests_status_check
         CHECK (status IN ('pending', 'processing', 'approved', 'paid', 'completed', 'rejected', 'failed'));
     END IF;
   END $$`,
  `CREATE INDEX IF NOT EXISTS idx_payout_requests_user_created ON payout_requests (user_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_payout_requests_status_created ON payout_requests (status, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_payout_requests_dest_lower ON payout_requests (LOWER(destination_account))`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_payout_requests_idempotency ON payout_requests (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL AND idempotency_key <> ''`,

  `ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_code TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS timezone_updated_at TIMESTAMPTZ`,
  `CREATE INDEX IF NOT EXISTS idx_users_referral_code ON users (referral_code)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_referral_code_unique ON users (UPPER(referral_code)) WHERE referral_code <> ''`,

  `CREATE TABLE IF NOT EXISTS referrals (
    id TEXT PRIMARY KEY,
    referrer_uid TEXT NOT NULL,
    referee_uid TEXT UNIQUE NOT NULL,
    referral_code TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending_watch' CHECK (status IN ('pending_watch', 'qualified', 'rejected_fraud')),
    bonus_points INTEGER NOT NULL DEFAULT 5000,
    referee_ip_hash TEXT NOT NULL DEFAULT '',
    referee_subnet_hash TEXT NOT NULL DEFAULT '',
    referee_ua_hash TEXT NOT NULL DEFAULT '',
    referee_device_hash TEXT NOT NULL DEFAULT '',
    risk_flag TEXT NOT NULL DEFAULT '',
    suspicious_reason TEXT NOT NULL DEFAULT '',
    qualified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE referrals ALTER COLUMN bonus_points SET DEFAULT 5000`,
  `ALTER TABLE referrals ADD COLUMN IF NOT EXISTS ongoing_bonus_points INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE referrals ADD COLUMN IF NOT EXISTS ongoing_steps_awarded INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE referrals ADD COLUMN IF NOT EXISTS watch_seconds INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE referrals ADD COLUMN IF NOT EXISTS spin_reward_granted BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE referrals ADD COLUMN IF NOT EXISTS spin_reward_granted_at TIMESTAMPTZ`,
  `CREATE INDEX IF NOT EXISTS idx_referrals_referrer_created ON referrals (referrer_uid, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_referrals_referrer_status ON referrals (referrer_uid, status, qualified_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_referrals_code ON referrals (referral_code)`,

  `CREATE TABLE IF NOT EXISTS referral_spin_logs (
    id TEXT PRIMARY KEY,
    referral_id TEXT UNIQUE NOT NULL,
    referrer_uid TEXT NOT NULL,
    referee_uid TEXT UNIQUE NOT NULL,
    watch_seconds_at_grant INTEGER NOT NULL DEFAULT 900,
    spins_granted INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_referral_spin_logs_referrer_created ON referral_spin_logs (referrer_uid, created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS daily_share_spins (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    share_date TEXT NOT NULL,
    spins_granted INTEGER NOT NULL DEFAULT 1,
    channel TEXT NOT NULL DEFAULT 'telegram',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, share_date)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_daily_share_spins_user_date ON daily_share_spins (user_id, share_date DESC)`,

  `CREATE TABLE IF NOT EXISTS daily_watch_spin_claims (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    claim_date TEXT NOT NULL,
    watch_seconds_at_claim INTEGER NOT NULL DEFAULT 900,
    spins_granted INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, claim_date)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_daily_watch_spin_claims_user_date ON daily_watch_spin_claims (user_id, claim_date DESC)`,

  `CREATE TABLE IF NOT EXISTS daily_checkin_spins (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    checkin_date TEXT NOT NULL,
    spins_granted INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, checkin_date)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_daily_checkin_spins_user_date ON daily_checkin_spins (user_id, checkin_date DESC)`,

  `CREATE TABLE IF NOT EXISTS referral_milestone_spin_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    milestone_count INTEGER NOT NULL,
    spins_granted INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, milestone_count)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_referral_milestone_spin_logs_user ON referral_milestone_spin_logs (user_id, milestone_count DESC)`,

  `CREATE TABLE IF NOT EXISTS referral_weekly_prize_logs (
    id TEXT PRIMARY KEY,
    week_start DATE NOT NULL,
    user_uid TEXT NOT NULL,
    rank INTEGER NOT NULL,
    prize TEXT NOT NULL,
    spins_granted INTEGER NOT NULL DEFAULT 0,
    free_pass_until TIMESTAMPTZ,
    granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_uid, week_start)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_referral_weekly_prize_logs_week ON referral_weekly_prize_logs (week_start, rank)`, 

  `CREATE TABLE IF NOT EXISTS watch_telemetry (
    user_id TEXT PRIMARY KEY,
    verified_watch_seconds INTEGER NOT NULL DEFAULT 0,
    today_watch_seconds INTEGER NOT NULL DEFAULT 0,
    today_date_key TEXT NOT NULL DEFAULT '',
    active_stream_session_id TEXT NOT NULL DEFAULT '',
    active_stream_media_key TEXT NOT NULL DEFAULT '',
    last_heartbeat_at TIMESTAMPTZ,
    last_video_time_sec NUMERIC(10, 2) NOT NULL DEFAULT 0,
    fast_delta_strikes INTEGER NOT NULL DEFAULT 0,
    concurrent_tab_strikes INTEGER NOT NULL DEFAULT 0,
    risk_flag TEXT NOT NULL DEFAULT '',
    suspicious_reason TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS daily_checkins (
    user_id TEXT NOT NULL,
    checkin_date DATE NOT NULL,
    streak_day INTEGER NOT NULL DEFAULT 1,
    points_awarded INTEGER NOT NULL DEFAULT 500,
    ledger_id TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, checkin_date)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_daily_checkins_user_date ON daily_checkins (user_id, checkin_date DESC)`,

  `CREATE TABLE IF NOT EXISTS spin_exchanges (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    spins_purchased INTEGER NOT NULL CHECK (spins_purchased > 0),
    points_spent INTEGER NOT NULL CHECK (points_spent > 0),
    rate_per_spin INTEGER NOT NULL CHECK (rate_per_spin > 0),
    ledger_id TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_spin_exchanges_user_created ON spin_exchanges (user_id, created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS spin_history (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    segment_id TEXT NOT NULL,
    segment_label TEXT NOT NULL,
    reward_type TEXT NOT NULL DEFAULT 'gram',
    gram_micros BIGINT NOT NULL DEFAULT 0,
    points_awarded INTEGER NOT NULL DEFAULT 0,
    spins_awarded INTEGER NOT NULL DEFAULT 0,
    is_win BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE spin_history ADD COLUMN IF NOT EXISTS reward_type TEXT NOT NULL DEFAULT 'gram'`,
  `ALTER TABLE spin_history ADD COLUMN IF NOT EXISTS points_awarded INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE spin_history ADD COLUMN IF NOT EXISTS spins_awarded INTEGER NOT NULL DEFAULT 0`,
  `CREATE INDEX IF NOT EXISTS idx_spin_history_user_created ON spin_history (user_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_spin_history_segment_created ON spin_history (segment_id, created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS gram_claims (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    gram_micros BIGINT NOT NULL CHECK (gram_micros > 0),
    method TEXT NOT NULL DEFAULT 'telegram_wallet',
    destination_account TEXT NOT NULL,
    account_holder_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    note TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_gram_claims_user_created ON gram_claims (user_id, created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS rewarded_episodes (
    user_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    drama_id TEXT NOT NULL,
    episode_number INTEGER NOT NULL,
    points_awarded INTEGER NOT NULL DEFAULT 500,
    session_token TEXT NOT NULL DEFAULT '',
    ledger_id TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, provider, drama_id, episode_number)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_rewarded_episodes_user_created ON rewarded_episodes (user_id, created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS watch_sessions (
    session_token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    media_key TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'DramaBoxV2',
    drama_id TEXT NOT NULL DEFAULT '',
    episode_number INTEGER NOT NULL DEFAULT 1,
    device_hash TEXT NOT NULL DEFAULT '',
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_heartbeat_at TIMESTAMPTZ,
    last_video_time_sec NUMERIC(10, 2) NOT NULL DEFAULT -1,
    accumulated_sec INTEGER NOT NULL DEFAULT 0,
    last_seq INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    expires_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_watch_sessions_user_active ON watch_sessions (user_id, is_active, updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_watch_sessions_user_media ON watch_sessions (user_id, media_key, updated_at DESC)`,

  `CREATE TABLE IF NOT EXISTS user_security_signals (
    user_id TEXT PRIMARY KEY,
    ip_hash TEXT NOT NULL DEFAULT '',
    subnet_hash TEXT NOT NULL DEFAULT '',
    ua_hash TEXT NOT NULL DEFAULT '',
    device_hash TEXT NOT NULL DEFAULT '',
    risk_flag TEXT NOT NULL DEFAULT '',
    suspicious_reason TEXT NOT NULL DEFAULT '',
    first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `ALTER TABLE user_security_signals ADD COLUMN IF NOT EXISTS first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `CREATE INDEX IF NOT EXISTS idx_security_signals_ip ON user_security_signals (ip_hash)`,
  `CREATE INDEX IF NOT EXISTS idx_security_signals_subnet ON user_security_signals (subnet_hash)`,
  `CREATE INDEX IF NOT EXISTS idx_security_signals_device ON user_security_signals (device_hash)`,

  `CREATE TABLE IF NOT EXISTS email_credentials (
    email TEXT PRIMARY KEY,
    uid TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT 'Layar Viewer',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_email_credentials_uid ON email_credentials (uid)`,

  `UPDATE user_security_signals
   SET risk_flag = ARRAY_TO_STRING(
         ARRAY_REMOVE(
           ARRAY_REMOVE(STRING_TO_ARRAY(risk_flag, ','), 'multi_account_subnet'),
           'self_referral_attempt'
         ),
         ','
       ),
       suspicious_reason = CASE
         WHEN (
           suspicious_reason LIKE '%IP subnet in 24h%'
           OR suspicious_reason LIKE '%IP address matches referrer%'
           OR suspicious_reason LIKE '%IP subnet + browser UA matches referrer%'
           OR suspicious_reason LIKE '%Device fingerprint matches referrer%'
           OR suspicious_reason LIKE '%Duplicate device referral blocked%'
         )
         AND ARRAY_TO_STRING(
           ARRAY_REMOVE(
             ARRAY_REMOVE(STRING_TO_ARRAY(risk_flag, ','), 'multi_account_subnet'),
             'self_referral_attempt'
           ),
           ','
         ) = ''
         THEN ''
         ELSE suspicious_reason
       END
   WHERE risk_flag LIKE '%multi_account_subnet%' OR risk_flag LIKE '%self_referral_attempt%'`,

  `UPDATE watch_telemetry
   SET risk_flag = ARRAY_TO_STRING(
         ARRAY_REMOVE(
           ARRAY_REMOVE(STRING_TO_ARRAY(risk_flag, ','), 'concurrent_streams'),
           'heartbeat_flood'
         ),
         ','
       ),
       suspicious_reason = CASE
         WHEN (
           suspicious_reason LIKE '%Multiple simultaneous watch streams%'
           OR suspicious_reason LIKE '%Rapid heartbeat flood%'
         )
         AND ARRAY_TO_STRING(
           ARRAY_REMOVE(
             ARRAY_REMOVE(STRING_TO_ARRAY(risk_flag, ','), 'concurrent_streams'),
             'heartbeat_flood'
           ),
           ','
         ) = ''
         THEN ''
         ELSE suspicious_reason
       END,
       fast_delta_strikes = 0,
       concurrent_tab_strikes = 0
   WHERE risk_flag LIKE '%concurrent_streams%' OR risk_flag LIKE '%heartbeat_flood%'`,

  `CREATE TABLE IF NOT EXISTS video_stats_items (
    drama_id TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT 'DramaBoxV2',
    media_type TEXT NOT NULL DEFAULT 'drama',
    title TEXT NOT NULL DEFAULT '',
    slug TEXT NOT NULL DEFAULT '',
    cover TEXT NOT NULL DEFAULT '',
    chapter_count INT NOT NULL DEFAULT 1,
    item_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (drama_id, provider)
  )`,

  `CREATE INDEX IF NOT EXISTS idx_video_stats_items_updated
   ON video_stats_items (updated_at DESC)`,

  `CREATE TABLE IF NOT EXISTS episode_ad_unlocks (
    actor_key TEXT NOT NULL,
    media_key TEXT NOT NULL,
    block_start INT NOT NULL,
    ad_url TEXT NOT NULL DEFAULT '',
    ad_url_2 TEXT NOT NULL DEFAULT '',
    ads_completed INT NOT NULL DEFAULT 0,
    ip_hash TEXT NOT NULL DEFAULT '',
    unlocked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours'),
    PRIMARY KEY (actor_key, media_key, block_start)
  )`,

  `ALTER TABLE episode_ad_unlocks ADD COLUMN IF NOT EXISTS ad_url_2 TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE episode_ad_unlocks ADD COLUMN IF NOT EXISTS ads_completed INT NOT NULL DEFAULT 0`,

  `CREATE INDEX IF NOT EXISTS idx_episode_ad_unlocks_expires
   ON episode_ad_unlocks (expires_at)`,

  `ALTER TABLE drama_catalog ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `CREATE INDEX IF NOT EXISTS idx_drama_catalog_created_at ON drama_catalog (created_at DESC)`,

  `CREATE TABLE IF NOT EXISTS telegram_digest_logs (
    id TEXT PRIMARY KEY,
    digest_date TEXT NOT NULL,
    slot TEXT NOT NULL CHECK (slot IN ('09', '13', '16', '17', '19', '21')),
    slot_name TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('sent', 'skipped', 'failed', 'dry_run')),
    drama_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
    primary_drama_key TEXT NOT NULL DEFAULT '',
    primary_drama_title TEXT NOT NULL DEFAULT '',
    message_id BIGINT,
    message_text TEXT NOT NULL DEFAULT '',
    error_message TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `DO $$
   BEGIN
     IF EXISTS (
       SELECT 1 FROM pg_constraint
       WHERE conname = 'telegram_digest_logs_slot_check'
         AND conrelid = 'telegram_digest_logs'::regclass
     ) THEN
       ALTER TABLE telegram_digest_logs DROP CONSTRAINT telegram_digest_logs_slot_check;
     END IF;
     ALTER TABLE telegram_digest_logs
       ADD CONSTRAINT telegram_digest_logs_slot_check
       CHECK (slot IN ('09', '13', '16', '17', '19', '21'));
   EXCEPTION
     WHEN duplicate_object THEN NULL;
   END $$`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_telegram_digest_logs_sent_unique
   ON telegram_digest_logs (digest_date, slot)
   WHERE status = 'sent'`,
  `CREATE INDEX IF NOT EXISTS idx_telegram_digest_logs_date_slot
   ON telegram_digest_logs (digest_date DESC, slot, created_at DESC)`,
];

export async function ensureDatabaseReady(): Promise<boolean> {
  if (testPoolOverride) {
    dbAvailable = true;
    connectionVerified = true;
    schemaVerified = true;
    lastDbFailureReason = null;
    lastDbFailureAt = 0;
    return true;
  }
  const conn = getDatabaseUrl();
  if (!conn) {
    dbAvailable = false;
    connectionVerified = false;
    schemaVerified = false;
    return false;
  }
  if (isDatabaseEnabled()) return true;
  if (
    poolConnectionString === conn &&
    lastDbFailureAt > 0 &&
    Date.now() - lastDbFailureAt < DB_RETRY_COOLDOWN_MS
  ) {
    return false;
  }
  if (schemaReadyPromise) return schemaReadyPromise;

  schemaReadyPromise = (async () => {
    try {
      const ipv4Override = await resolveIpv4PoolConnectionString(conn);
      if (ipv4Override) {
        if (pool) {
          void pool.end().catch(() => {});
        }
        pool = new Pool(
          buildPoolConfig(
            ipv4Override.connectionString,
            ipv4Override.sslServerName
          )
        );
        poolConnectionString = conn;
        pool.on('error', (err) => {
          console.warn(
            '[PostgreSQL] Idle client pool error:',
            sanitizeDbErrorMessage(err)
          );
        });
      } else if (!getPool()) {
        dbAvailable = false;
        connectionVerified = false;
        schemaVerified = false;
        lastDbFailureAt = Date.now();
        return false;
      }

      const status = await verifyDatabaseConnection({ allowSchemaCreation: true });
      if (status.enabled) {
        lastDbFailureAt = 0;
        hasLoggedOfflineFallback = false;
        console.log('[PostgreSQL] Connected and schema + indexes verified.');
        return true;
      }
      lastDbFailureAt = Date.now();
      const reason = status.reason || 'Database verification failed';
      if (isNetworkUnreachableReason(reason)) {
        if (!hasLoggedOfflineFallback) {
          hasLoggedOfflineFallback = true;
          console.log(
            `[PostgreSQL] External DB unreachable in current runtime (${reason}); using in-memory & upstream catalog fallback.`
          );
        }
      } else {
        console.warn('[PostgreSQL] Initialization failed:', reason);
      }
      return false;
    } catch (err) {
      dbAvailable = false;
      connectionVerified = false;
      schemaVerified = false;
      lastDbFailureAt = Date.now();
      const safeReason = sanitizeDbErrorMessage(err);
      if (isNetworkUnreachableReason(safeReason)) {
        if (!hasLoggedOfflineFallback) {
          hasLoggedOfflineFallback = true;
          console.log(
            `[PostgreSQL] External DB unreachable in current runtime (${safeReason}); using in-memory & upstream catalog fallback.`
          );
        }
      } else {
        console.warn('[PostgreSQL] Initialization failed:', safeReason);
      }
      return false;
    } finally {
      schemaReadyPromise = null;
    }
  })();

  return schemaReadyPromise;
}

export async function pingDb(): Promise<{
  ok: boolean;
  latencyMs: number;
  engine: 'postgresql' | 'disconnected';
}> {
  const start = Date.now();
  const activePool = getPool();
  if (!activePool) {
    return { ok: false, latencyMs: 0, engine: 'disconnected' };
  }
  try {
    await ensureDatabaseReady();
    if (!dbAvailable) {
      return { ok: false, latencyMs: Date.now() - start, engine: 'disconnected' };
    }
    await activePool.query('SELECT 1');
    return { ok: true, latencyMs: Date.now() - start, engine: 'postgresql' };
  } catch {
    dbAvailable = false;
    return { ok: false, latencyMs: Date.now() - start, engine: 'disconnected' };
  }
}

function getDateKeyUtc(offsetDays = 0): string {
  const d = new Date();
  if (offsetDays !== 0) {
    d.setUTCDate(d.getUTCDate() + offsetDays);
  }
  return d.toISOString().slice(0, 10);
}

export interface DbUserRecord {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  avatarInitials: string;
  avatarColor: string;
  streakCount: number;
  lastVisitDate: string;
  isVip: boolean;
  bio: string;
  preferredLanguage: string;
  preferences: Record<string, unknown>;
}

interface EmailCredentialFallbackRecord {
  email: string;
  uid: string;
  passwordHash: string;
  displayName: string;
  createdAt: string;
  updatedAt: string;
}

interface AuthFallbackStore {
  emailCredentials: Record<string, EmailCredentialFallbackRecord>;
  users: Record<string, DbUserRecord>;
}

const AUTH_FALLBACK_CACHE_PATH = path.resolve(
  process.cwd(),
  '.cache',
  'email-auth.json'
);
let authFallbackStore: AuthFallbackStore | null = null;
let authFallbackQueue: Promise<unknown> = Promise.resolve();

function withAuthFallbackLock<T>(fn: () => Promise<T> | T): Promise<T> {
  const next = authFallbackQueue.then(fn, fn);
  authFallbackQueue = next.catch(() => {});
  return next;
}

function loadAuthFallbackStore(): AuthFallbackStore {
  if (authFallbackStore) return authFallbackStore;
  try {
    if (fs.existsSync(AUTH_FALLBACK_CACHE_PATH)) {
      const parsed = JSON.parse(
        fs.readFileSync(AUTH_FALLBACK_CACHE_PATH, 'utf-8')
      ) as Partial<AuthFallbackStore>;
      authFallbackStore = {
        emailCredentials:
          parsed.emailCredentials && typeof parsed.emailCredentials === 'object'
            ? parsed.emailCredentials
            : {},
        users:
          parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
      };
      return authFallbackStore;
    }
  } catch {
    // Ignore corrupt snapshot and initialize clean store
  }
  authFallbackStore = { emailCredentials: {}, users: {} };
  return authFallbackStore;
}

function persistAuthFallbackStore(store: AuthFallbackStore): void {
  try {
    const dir = path.dirname(AUTH_FALLBACK_CACHE_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmp = `${AUTH_FALLBACK_CACHE_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf-8');
    fs.renameSync(tmp, AUTH_FALLBACK_CACHE_PATH);
  } catch (err) {
    console.warn(
      '[AuthFallback] Disk snapshot write failed:',
      sanitizeDbErrorMessage(err)
    );
  }
}

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

function scryptAsync(
  password: string,
  salt: string,
  keylen: number,
  options: crypto.ScryptOptions
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

export async function hashPasswordScrypt(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${derived.toString('hex')}`;
}

export async function verifyPasswordScrypt(
  password: string,
  storedHash: string
): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = parts[4];
  const expectedHex = parts[5];
  if (!salt || !expectedHex || !Number.isFinite(n) || !Number.isFinite(r) || !Number.isFinite(p)) {
    return false;
  }
  try {
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const derived = await scryptAsync(password, salt, expectedBuf.length, { N: n, r, p });
    return (
      derived.length === expectedBuf.length &&
      crypto.timingSafeEqual(derived, expectedBuf)
    );
  } catch {
    return false;
  }
}

function syncUserFallbackWithStatus(input: {
  uid: string;
  email?: string;
  displayName?: string;
  photoURL?: string | null;
  avatarInitials?: string;
  avatarColor?: string;
  visitDate?: string;
}): { user: DbUserRecord; isNewUser: boolean } {
  const store = loadAuthFallbackStore();
  const today = (input.visitDate || getDateKeyUtc()).slice(0, 10);
  const yesterday = getDateKeyUtc(-1);
  const prev = store.users[input.uid];

  let nextStreak = 1;
  if (prev) {
    const prevCount = Number(prev.streakCount) || 1;
    if (prev.lastVisitDate === today) {
      nextStreak = Math.max(1, prevCount);
    } else if (prev.lastVisitDate === yesterday) {
      nextStreak = Math.max(2, prevCount + 1);
    } else {
      nextStreak = 1;
    }
  }

  const email = (input.email || prev?.email || '').trim().slice(0, 180);
  const incomingName = (input.displayName || '').trim().slice(0, 120);
  const displayName =
    prev?.displayName && prev.displayName !== 'Layar Viewer'
      ? prev.displayName
      : incomingName || 'Layar Viewer';
  const record: DbUserRecord = {
    uid: input.uid,
    email,
    displayName,
    photoURL:
      input.photoURL !== undefined
        ? input.photoURL
          ? input.photoURL.trim().slice(0, 500)
          : null
        : prev?.photoURL ?? null,
    avatarInitials: (input.avatarInitials || prev?.avatarInitials || 'LD').trim().slice(0, 4),
    avatarColor: (input.avatarColor || prev?.avatarColor || '#8B5CF6').trim().slice(0, 24),
    streakCount: nextStreak,
    lastVisitDate: today,
    isVip: nextStreak >= 3,
    bio: prev?.bio || '',
    preferredLanguage: prev?.preferredLanguage || 'en',
    preferences: prev?.preferences || {},
  };

  store.users[input.uid] = record;
  persistAuthFallbackStore(store);

  return { user: record, isNewUser: !prev };
}

function syncUserFallback(input: {
  uid: string;
  email?: string;
  displayName?: string;
  photoURL?: string | null;
  avatarInitials?: string;
  avatarColor?: string;
  visitDate?: string;
}): DbUserRecord {
  return syncUserFallbackWithStatus(input).user;
}

export async function syncUserWithStatusInDb(input: {
  uid: string;
  email?: string;
  displayName?: string;
  photoURL?: string | null;
  avatarInitials?: string;
  avatarColor?: string;
  visitDate?: string;
}): Promise<{ user: DbUserRecord | null; isNewUser: boolean }> {
  const activePool = getPool();
  if (!activePool || !(await ensureDatabaseReady()) || !dbAvailable) {
    return withAuthFallbackLock(() => syncUserFallbackWithStatus(input));
  }

  const today = getJakartaDateKey();
  const yesterday = getJakartaDateKey(new Date(Date.now() - 86_400_000));

  try {
    const existingRes = await dbQuery<{
      streak_count: number;
      last_visit_date: string;
    }>('SELECT streak_count, last_visit_date FROM users WHERE uid = $1', [input.uid]);
    if (!existingRes) {
      return withAuthFallbackLock(() => syncUserFallbackWithStatus(input));
    }

    const isNewUser = existingRes.rows.length === 0;
    let nextStreak = 1;
    if (!isNewUser) {
      const prev = existingRes.rows[0];
      const prevCount = Number(prev.streak_count) || 1;
      if (prev.last_visit_date === today) {
        nextStreak = Math.max(1, prevCount);
      } else if (prev.last_visit_date === yesterday) {
        nextStreak = Math.max(2, prevCount + 1);
      } else {
        nextStreak = 1;
      }
    }

    const isVip = nextStreak >= 3;
    const email = (input.email || '').trim().slice(0, 180);
    const displayName = (input.displayName || 'Layar Viewer').trim().slice(0, 120);
    const photoURL = input.photoURL ? input.photoURL.trim().slice(0, 500) : null;
    const avatarInitials = (input.avatarInitials || 'LD').trim().slice(0, 4);
    const avatarColor = (input.avatarColor || '#8B5CF6').trim().slice(0, 24);
    const referralCode = buildReferralCodeForUser(input.uid);

    const upsertRes = await dbQuery<{
      uid: string;
      email: string;
      display_name: string;
      photo_url: string | null;
      avatar_initials: string;
      avatar_color: string;
      streak_count: number;
      last_visit_date: string;
      is_vip: boolean;
      bio: string;
      preferred_language: string;
      preferences_json: Record<string, unknown>;
    }>(
      `INSERT INTO users (
         uid, email, display_name, photo_url, avatar_initials, avatar_color,
         streak_count, last_visit_date, is_vip, referral_code, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW(), NOW())
       ON CONFLICT (uid) DO UPDATE SET
         email = CASE WHEN EXCLUDED.email <> '' THEN EXCLUDED.email ELSE users.email END,
         display_name = CASE WHEN users.display_name <> '' AND users.display_name <> 'Layar Viewer' THEN users.display_name ELSE EXCLUDED.display_name END,
         photo_url = COALESCE(EXCLUDED.photo_url, users.photo_url),
         avatar_initials = EXCLUDED.avatar_initials,
         avatar_color = EXCLUDED.avatar_color,
         streak_count = EXCLUDED.streak_count,
         last_visit_date = EXCLUDED.last_visit_date,
         is_vip = EXCLUDED.is_vip,
         referral_code = CASE WHEN users.referral_code = '' THEN EXCLUDED.referral_code ELSE users.referral_code END,
         updated_at = NOW()
       RETURNING uid, email, display_name, photo_url, avatar_initials, avatar_color, streak_count, last_visit_date, is_vip, bio, preferred_language, preferences_json`,
      [
        input.uid,
        email,
        displayName,
        photoURL,
        avatarInitials,
        avatarColor,
        nextStreak,
        today,
        isVip,
        referralCode,
      ]
    );

    const row = upsertRes?.rows[0];
    if (!row) {
      return withAuthFallbackLock(() => syncUserFallbackWithStatus(input));
    }
    return {
      isNewUser,
      user: {
        uid: row.uid,
        email: row.email,
        displayName: row.display_name,
        photoURL: row.photo_url,
        avatarInitials: row.avatar_initials,
        avatarColor: row.avatar_color,
        streakCount: Number(row.streak_count) || 1,
        lastVisitDate: row.last_visit_date,
        isVip: Boolean(row.is_vip),
        bio: row.bio || '',
        preferredLanguage: row.preferred_language || 'en',
        preferences: row.preferences_json || {},
      },
    };
  } catch {
    return withAuthFallbackLock(() => syncUserFallbackWithStatus(input));
  }
}

export async function syncUserInDb(input: {
  uid: string;
  email?: string;
  displayName?: string;
  photoURL?: string | null;
  avatarInitials?: string;
  avatarColor?: string;
  visitDate?: string;
}): Promise<DbUserRecord | null> {
  const res = await syncUserWithStatusInDb(input);
  return res.user;
}

export async function registerEmailAccountInDb(input: {
  email: string;
  password: string;
  displayName?: string;
  avatarInitials: string;
  avatarColor: string;
  visitDate?: string;
}): Promise<
  | { ok: true; user: DbUserRecord }
  | { ok: false; reason: 'email_exists' | 'invalid_input' }
> {
  const cleanEmail = input.email.trim().toLowerCase().slice(0, 180);
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail) ||
    input.password.length < 6 ||
    input.password.length > 128
  ) {
    return { ok: false, reason: 'invalid_input' };
  }

  const displayName = (
    (input.displayName || '').trim() ||
    cleanEmail.split('@')[0] ||
    'Layar Viewer'
  ).slice(0, 120);
  const uid = `email_${crypto
    .createHash('sha256')
    .update(cleanEmail)
    .digest('hex')
    .slice(0, 20)}`;
  const passwordHash = await hashPasswordScrypt(input.password);

  const activePool = getPool();
  if (activePool && (await ensureDatabaseReady()) && dbAvailable) {
    let client: PoolClient | null = null;
    try {
      client = await activePool.connect();
      await client.query('BEGIN');

      const existing = await client.query<{ email: string }>(
        `SELECT email FROM email_credentials WHERE email = $1 LIMIT 1`,
        [cleanEmail]
      );
      if (existing.rows.length > 0) {
        await client.query('COMMIT');
        return { ok: false, reason: 'email_exists' };
      }

      await client.query(
        `INSERT INTO email_credentials (email, uid, password_hash, display_name, created_at, updated_at)
         VALUES ($1, $2, $3, $4, NOW(), NOW())`,
        [cleanEmail, uid, passwordHash, displayName]
      );
      await client.query('COMMIT');
    } catch (err) {
      try {
        await client?.query('ROLLBACK');
      } catch {
        // Ignore rollback error
      }
      const pgCode = String((err as { code?: unknown })?.code || '');
      if (pgCode === '23505') {
        return { ok: false, reason: 'email_exists' };
      }
      console.warn(
        '[PostgreSQL] registerEmailAccountInDb failed, using fallback:',
        sanitizeDbErrorMessage(err)
      );
      client = null;
    } finally {
      client?.release();
    }

    if (dbAvailable) {
      const synced = await syncUserInDb({
        uid,
        email: cleanEmail,
        displayName,
        photoURL: null,
        avatarInitials: input.avatarInitials,
        avatarColor: input.avatarColor,
        visitDate: input.visitDate,
      });
      if (synced) {
        return { ok: true, user: synced };
      }
    }
  }

  return withAuthFallbackLock(() => {
    const store = loadAuthFallbackStore();
    if (store.emailCredentials[cleanEmail]) {
      return { ok: false as const, reason: 'email_exists' as const };
    }
    const nowIso = new Date().toISOString();
    store.emailCredentials[cleanEmail] = {
      email: cleanEmail,
      uid,
      passwordHash,
      displayName,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    persistAuthFallbackStore(store);
    const user = syncUserFallback({
      uid,
      email: cleanEmail,
      displayName,
      photoURL: null,
      avatarInitials: input.avatarInitials,
      avatarColor: input.avatarColor,
      visitDate: input.visitDate,
    });
    return { ok: true as const, user };
  });
}

export async function authenticateEmailAccountInDb(input: {
  email: string;
  password: string;
  avatarInitials: string;
  avatarColor: string;
  visitDate?: string;
}): Promise<
  | { ok: true; user: DbUserRecord }
  | { ok: false; reason: 'invalid_credentials' }
> {
  const cleanEmail = input.email.trim().toLowerCase().slice(0, 180);
  if (!cleanEmail || !input.password || input.password.length > 128) {
    return { ok: false, reason: 'invalid_credentials' };
  }

  const activePool = getPool();
  if (activePool && (await ensureDatabaseReady()) && dbAvailable) {
    const res = await dbQuery<{
      uid: string;
      password_hash: string;
      display_name: string;
    }>(
      `SELECT uid, password_hash, display_name
       FROM email_credentials
       WHERE email = $1
       LIMIT 1`,
      [cleanEmail]
    );
    const row = res?.rows[0];
    if (res) {
      if (!row) {
        return { ok: false, reason: 'invalid_credentials' };
      }
      const matched = await verifyPasswordScrypt(input.password, row.password_hash);
      if (!matched) {
        return { ok: false, reason: 'invalid_credentials' };
      }
      const synced = await syncUserInDb({
        uid: row.uid,
        email: cleanEmail,
        displayName: row.display_name,
        photoURL: null,
        avatarInitials: input.avatarInitials,
        avatarColor: input.avatarColor,
        visitDate: input.visitDate,
      });
      if (synced) {
        return { ok: true, user: synced };
      }
    }
  }

  return withAuthFallbackLock(async () => {
    const store = loadAuthFallbackStore();
    const cred = store.emailCredentials[cleanEmail];
    if (!cred) {
      return { ok: false as const, reason: 'invalid_credentials' as const };
    }
    const matched = await verifyPasswordScrypt(input.password, cred.passwordHash);
    if (!matched) {
      return { ok: false as const, reason: 'invalid_credentials' as const };
    }
    const user = syncUserFallback({
      uid: cred.uid,
      email: cleanEmail,
      displayName: cred.displayName,
      photoURL: null,
      avatarInitials: input.avatarInitials,
      avatarColor: input.avatarColor,
      visitDate: input.visitDate,
    });
    return { ok: true as const, user };
  });
}

export function buildGmailAccountKey(uid: string, email?: string): string {
  const cleanEmail = (email || '').trim().toLowerCase();
  if (cleanEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return cleanEmail.slice(0, 180);
  }
  const cleanUid = (uid || '').trim();
  return cleanUid ? `uid:${cleanUid.slice(0, 128)}` : '';
}

export async function recordGmailLoginInDb(input: {
  uid: string;
  email?: string;
  emailVerified?: boolean;
  isLoginEvent?: boolean;
}): Promise<number | null> {
  const activePool = getPool();
  if (!activePool) return null;
  await ensureDatabaseReady();
  if (!dbAvailable) return null;

  const accountKey = buildGmailAccountKey(input.uid, input.email);
  if (!accountKey) return null;
  const cleanEmail = (input.email || '').trim().toLowerCase().slice(0, 180);
  const verified = input.emailVerified !== false;
  const isLoginEvent = Boolean(input.isLoginEvent);

  try {
    await dbQuery(
      isLoginEvent
        ? `INSERT INTO gmail_login_accounts (
             account_key, uid, email, email_verified, login_count, first_login_at, last_login_at
           )
           VALUES ($1, $2, $3, $4, 1, NOW(), NOW())
           ON CONFLICT (account_key) DO UPDATE SET
             uid = EXCLUDED.uid,
             email = CASE WHEN EXCLUDED.email <> '' THEN EXCLUDED.email ELSE gmail_login_accounts.email END,
             email_verified = gmail_login_accounts.email_verified OR EXCLUDED.email_verified,
             login_count = COALESCE(gmail_login_accounts.login_count, 1) + 1,
             last_login_at = NOW()`
        : `INSERT INTO gmail_login_accounts (
             account_key, uid, email, email_verified, login_count, first_login_at, last_login_at
           )
           VALUES ($1, $2, $3, $4, 1, NOW(), NOW())
           ON CONFLICT (account_key) DO UPDATE SET
             uid = EXCLUDED.uid,
             email = CASE WHEN EXCLUDED.email <> '' THEN EXCLUDED.email ELSE gmail_login_accounts.email END,
             email_verified = gmail_login_accounts.email_verified OR EXCLUDED.email_verified,
             login_count = GREATEST(1, COALESCE(gmail_login_accounts.login_count, 1)),
             last_login_at = NOW()`,
      [accountKey, input.uid.trim().slice(0, 128), cleanEmail, verified]
    );
    return getUniqueGmailLoginCountFromDb();
  } catch (err) {
    console.warn(
      '[PostgreSQL] recordGmailLoginInDb failed:',
      sanitizeDbErrorMessage(err)
    );
    return null;
  }
}

export async function getUniqueGmailLoginCountFromDb(): Promise<number | null> {
  const activePool = getPool();
  if (!activePool) return null;
  await ensureDatabaseReady();
  if (!dbAvailable) return null;

  try {
    const res = await dbQuery<{ cnt: string }>(
      `SELECT COALESCE(SUM(GREATEST(1, COALESCE(login_count, 1))), 0)::text AS cnt
       FROM gmail_login_accounts`
    );
    if (!res || res.rows.length === 0) return null;
    return Math.max(0, Number(res.rows[0].cnt) || 0);
  } catch (err) {
    console.warn(
      '[PostgreSQL] getUniqueGmailLoginCountFromDb failed:',
      sanitizeDbErrorMessage(err)
    );
    return null;
  }
}

export async function getUserFromDb(uid: string): Promise<DbUserRecord | null> {
  const activePool = getPool();
  if (!activePool || !(await ensureDatabaseReady()) || !dbAvailable) {
    return withAuthFallbackLock(() => {
      const store = loadAuthFallbackStore();
      return store.users[uid] || null;
    });
  }
  const res = await dbQuery<{
    uid: string;
    email: string;
    display_name: string;
    photo_url: string | null;
    avatar_initials: string;
    avatar_color: string;
    streak_count: number;
    last_visit_date: string;
    is_vip: boolean;
    bio: string;
    preferred_language: string;
    preferences_json: Record<string, unknown>;
  }>(
    `SELECT uid, email, display_name, photo_url, avatar_initials, avatar_color, streak_count, last_visit_date, is_vip, bio, preferred_language, preferences_json
     FROM users WHERE uid = $1`,
    [uid]
  );
  const row = res?.rows[0];
  if (!row) {
    return withAuthFallbackLock(() => {
      const store = loadAuthFallbackStore();
      return store.users[uid] || null;
    });
  }
  return {
    uid: row.uid,
    email: row.email,
    displayName: row.display_name,
    photoURL: row.photo_url,
    avatarInitials: row.avatar_initials,
    avatarColor: row.avatar_color,
    streakCount: Number(row.streak_count) || 1,
    lastVisitDate: row.last_visit_date,
    isVip: Boolean(row.is_vip),
    bio: row.bio || '',
    preferredLanguage: row.preferred_language || 'en',
    preferences: row.preferences_json || {},
  };
}

export async function updateUserProfileInDb(input: {
  uid: string;
  displayName?: string;
  bio?: string;
  preferredLanguage?: string;
  preferences?: Record<string, unknown>;
}): Promise<DbUserRecord | null> {
  const activePool = getPool();
  if (!activePool || !(await ensureDatabaseReady()) || !dbAvailable) {
    return withAuthFallbackLock(() => {
      const store = loadAuthFallbackStore();
      const existing = store.users[input.uid] || syncUserFallback({ uid: input.uid });
      const nextName =
        typeof input.displayName === 'string' && input.displayName.trim()
          ? input.displayName.trim().slice(0, 120)
          : existing.displayName || 'Layar Viewer';
      const nextBio =
        typeof input.bio === 'string'
          ? input.bio.trim().slice(0, 320)
          : existing.bio || '';
      const nextLang =
        typeof input.preferredLanguage === 'string' &&
        ['en', 'id', 'cn', 'vi', 'es', 'ko', 'ja', 'th', 'ms', 'tl'].includes(
          input.preferredLanguage
        )
          ? input.preferredLanguage
          : existing.preferredLanguage || 'en';
      const mergedPrefs = {
        ...(existing.preferences || {}),
        ...(input.preferences || {}),
      };
      const updated: DbUserRecord = {
        ...existing,
        displayName: nextName,
        bio: nextBio,
        preferredLanguage: nextLang,
        preferences: mergedPrefs,
      };
      store.users[input.uid] = updated;
      persistAuthFallbackStore(store);
      return updated;
    });
  }

  const existing = await getUserFromDb(input.uid);
  const nextName =
    typeof input.displayName === 'string' && input.displayName.trim()
      ? input.displayName.trim().slice(0, 120)
      : existing?.displayName || 'Layar Viewer';
  const nextBio =
    typeof input.bio === 'string'
      ? input.bio.trim().slice(0, 320)
      : existing?.bio || '';
  const nextLang =
    typeof input.preferredLanguage === 'string' &&
    ['en', 'id', 'cn', 'vi', 'es', 'ko', 'ja', 'th', 'ms', 'tl'].includes(
      input.preferredLanguage
    )
      ? input.preferredLanguage
      : existing?.preferredLanguage || 'en';
  const mergedPrefs = {
    ...(existing?.preferences || {}),
    ...(input.preferences || {}),
  };

  const res = await dbQuery<{
    uid: string;
    email: string;
    display_name: string;
    photo_url: string | null;
    avatar_initials: string;
    avatar_color: string;
    streak_count: number;
    last_visit_date: string;
    is_vip: boolean;
    bio: string;
    preferred_language: string;
    preferences_json: Record<string, unknown>;
  }>(
    `INSERT INTO users (
       uid, display_name, bio, preferred_language, preferences_json, updated_at
     )
     VALUES ($1, $2, $3, $4, $5::jsonb, NOW())
     ON CONFLICT (uid) DO UPDATE SET
       display_name = EXCLUDED.display_name,
       bio = EXCLUDED.bio,
       preferred_language = EXCLUDED.preferred_language,
       preferences_json = EXCLUDED.preferences_json,
       updated_at = NOW()
     RETURNING uid, email, display_name, photo_url, avatar_initials, avatar_color, streak_count, last_visit_date, is_vip, bio, preferred_language, preferences_json`,
    [input.uid, nextName, nextBio, nextLang, JSON.stringify(mergedPrefs)]
  );

  const row = res?.rows[0];
  if (!row) return null;
  return {
    uid: row.uid,
    email: row.email,
    displayName: row.display_name,
    photoURL: row.photo_url,
    avatarInitials: row.avatar_initials,
    avatarColor: row.avatar_color,
    streakCount: Number(row.streak_count) || 1,
    lastVisitDate: row.last_visit_date,
    isVip: Boolean(row.is_vip),
    bio: row.bio || '',
    preferredLanguage: row.preferred_language || 'en',
    preferences: row.preferences_json || {},
  };
}

export interface DbCommentRecord {
  id: string;
  dramaId: string;
  provider: string;
  episodeNumber: number;
  authorUid?: string;
  author: string;
  authorEmail?: string;
  authorPhotoURL: string | null;
  authorBadge?: string;
  authorInitials?: string;
  authorColor?: string;
  text: string;
  videoTimestampSec: number;
  createdAt: number;
}

export async function listCommentsFromDb(
  dramaId: string,
  provider: string,
  episodeNumber: number,
  limitCount = 30,
  offsetCount = 0
): Promise<{ comments: DbCommentRecord[]; total: number }> {
  const safeLimit = Math.min(100, Math.max(1, Math.floor(limitCount)));
  const safeOffset = Math.max(0, Math.floor(offsetCount));
  const res = await dbQuery<{
    id: string;
    drama_id: string;
    provider: string;
    episode_number: number;
    user_id: string | null;
    author_name: string;
    author_email: string | null;
    author_photo_url: string | null;
    author_badge: string | null;
    author_initials: string | null;
    author_color: string | null;
    content: string;
    video_timestamp_sec: number;
    created_at: Date;
    total_count: string;
  }>(
    `SELECT id, drama_id, provider, episode_number, user_id, author_name, author_email,
            author_photo_url, author_badge, author_initials, author_color, content,
            video_timestamp_sec, created_at,
            COUNT(*) OVER()::text AS total_count
     FROM comments
     WHERE drama_id = $1 AND provider = $2 AND episode_number = $3
     ORDER BY created_at DESC
     LIMIT $4 OFFSET $5`,
    [dramaId, provider, episodeNumber, safeLimit, safeOffset]
  );

  if (!res || res.rows.length === 0) {
    return { comments: [], total: 0 };
  }

  const total = Number(res.rows[0].total_count) || res.rows.length;
  const comments: DbCommentRecord[] = res.rows.map((r) => ({
    id: r.id,
    dramaId: r.drama_id,
    provider: r.provider,
    episodeNumber: Number(r.episode_number) || 1,
    authorUid: r.user_id ?? undefined,
    author: r.author_name,
    authorEmail: r.author_email ?? undefined,
    authorPhotoURL: r.author_photo_url,
    authorBadge: r.author_badge ?? undefined,
    authorInitials: r.author_initials ?? undefined,
    authorColor: r.author_color ?? undefined,
    text: r.content,
    videoTimestampSec: Number(r.video_timestamp_sec) || 0,
    createdAt: r.created_at instanceof Date ? r.created_at.getTime() : Date.now(),
  }));

  return { comments, total };
}

export async function createCommentInDb(input: {
  id: string;
  dramaId: string;
  provider: string;
  episodeNumber: number;
  userId?: string;
  authorName: string;
  authorEmail?: string;
  authorPhotoURL?: string | null;
  authorBadge?: string;
  authorInitials?: string;
  authorColor?: string;
  content: string;
  videoTimestampSec?: number;
}): Promise<DbCommentRecord | null> {
  const safeTs = Math.max(0, Math.floor(Number(input.videoTimestampSec) || 0));
  const mediaType =
    input.provider === 'LK21' || input.provider === 'LookSeries'
      ? 'movie'
      : 'drama';
  const res = await dbQuery<{
    id: string;
    drama_id: string;
    provider: string;
    episode_number: number;
    user_id: string | null;
    author_name: string;
    author_email: string | null;
    author_photo_url: string | null;
    author_badge: string | null;
    author_initials: string | null;
    author_color: string | null;
    content: string;
    video_timestamp_sec: number;
    created_at: Date;
  }>(
    `INSERT INTO comments (
       id, drama_id, provider, media_type, episode_number, user_id, author_name, author_email,
       author_photo_url, author_badge, author_initials, author_color, content, video_timestamp_sec
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     ON CONFLICT (id) DO NOTHING
     RETURNING id, drama_id, provider, episode_number, user_id, author_name, author_email,
               author_photo_url, author_badge, author_initials, author_color, content,
               video_timestamp_sec, created_at`,
    [
      input.id,
      input.dramaId,
      input.provider,
      mediaType,
      input.episodeNumber,
      input.userId || null,
      input.authorName.slice(0, 120),
      input.authorEmail ? input.authorEmail.slice(0, 180) : null,
      input.authorPhotoURL ? input.authorPhotoURL.slice(0, 500) : null,
      input.authorBadge ? input.authorBadge.slice(0, 60) : null,
      input.authorInitials ? input.authorInitials.slice(0, 4) : null,
      input.authorColor ? input.authorColor.slice(0, 24) : null,
      input.content.slice(0, 400),
      safeTs,
    ]
  );

  // Atomically update comment count in video_stats (best-effort, keyed by WIB date)
  const wibDate = getJakartaDateKey();
  void dbQuery(
    `INSERT INTO video_stats (drama_id, provider, media_type, episode_number, stat_date, comments_count, updated_at)
     VALUES ($1, $2, $3, $4, $5::date, 1, NOW())
     ON CONFLICT (drama_id, provider, episode_number, stat_date)
     DO UPDATE SET comments_count = video_stats.comments_count + 1, media_type = EXCLUDED.media_type, updated_at = NOW()`,
    [input.dramaId, input.provider, mediaType, input.episodeNumber, wibDate]
  ).catch(() => {});

  const r = res?.rows[0];
  if (!r) return null;
  return {
    id: r.id,
    dramaId: r.drama_id,
    provider: r.provider,
    episodeNumber: Number(r.episode_number) || 1,
    authorUid: r.user_id ?? undefined,
    author: r.author_name,
    authorEmail: r.author_email ?? undefined,
    authorPhotoURL: r.author_photo_url,
    authorBadge: r.author_badge ?? undefined,
    authorInitials: r.author_initials ?? undefined,
    authorColor: r.author_color ?? undefined,
    text: r.content,
    videoTimestampSec: Number(r.video_timestamp_sec) || 0,
    createdAt: r.created_at instanceof Date ? r.created_at.getTime() : Date.now(),
  };
}

export async function listLikesFromDb(
  userId: string,
  limitCount = 100,
  offsetCount = 0
): Promise<{ items: Array<{ dramaId: string; provider: string; createdAt: number }>; total: number }> {
  const safeLimit = Math.min(200, Math.max(1, Math.floor(limitCount)));
  const safeOffset = Math.max(0, Math.floor(offsetCount));
  const res = await dbQuery<{
    drama_id: string;
    provider: string;
    created_at: Date;
    total_count: string;
  }>(
    `SELECT drama_id, provider, created_at, COUNT(*) OVER()::text AS total_count
     FROM likes
     WHERE user_id = $1
     ORDER BY created_at DESC
     LIMIT $2 OFFSET $3`,
    [userId, safeLimit, safeOffset]
  );

  if (!res || res.rows.length === 0) return { items: [], total: 0 };
  const total = Number(res.rows[0].total_count) || res.rows.length;
  return {
    items: res.rows.map((r) => ({
      dramaId: r.drama_id,
      provider: r.provider,
      createdAt: r.created_at instanceof Date ? r.created_at.getTime() : Date.now(),
    })),
    total,
  };
}

export async function toggleLikeInDb(
  userId: string,
  dramaId: string,
  provider: string
): Promise<{ liked: boolean; likesCount: number }> {
  const existing = await dbQuery(
    'SELECT 1 FROM likes WHERE user_id = $1 AND drama_id = $2 AND provider = $3',
    [userId, dramaId, provider]
  );

  const mediaType =
    provider === 'LK21' || provider === 'LookSeries' ? 'movie' : 'drama';
  let liked = false;
  if (existing && existing.rows.length > 0) {
    await dbQuery(
      'DELETE FROM likes WHERE user_id = $1 AND drama_id = $2 AND provider = $3',
      [userId, dramaId, provider]
    );
    liked = false;
  } else {
    await dbQuery(
      `INSERT INTO likes (user_id, drama_id, provider, media_type)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, drama_id, provider) DO NOTHING`,
      [userId, dramaId, provider, mediaType]
    );
    liked = true;
  }

  const countRes = await dbQuery<{ cnt: string }>(
    'SELECT COUNT(*)::text AS cnt FROM likes WHERE drama_id = $1 AND provider = $2',
    [dramaId, provider]
  );
  const likesCount = Number(countRes?.rows[0]?.cnt ?? (liked ? 1 : 0));

  const wibDate = getJakartaDateKey();
  void dbQuery(
    `INSERT INTO video_stats (drama_id, provider, media_type, episode_number, stat_date, likes_count, updated_at)
     VALUES ($1, $2, $3, 0, $4::date, $5, NOW())
     ON CONFLICT (drama_id, provider, episode_number, stat_date)
     DO UPDATE SET likes_count = $5, media_type = EXCLUDED.media_type, updated_at = NOW()`,
    [dramaId, provider, mediaType, wibDate, likesCount]
  ).catch(() => {});

  return { liked, likesCount };
}

export async function listFavoritesFromDb(
  userId: string,
  limitCount = 100,
  offsetCount = 0,
  mediaType?: 'movie' | 'drama'
): Promise<{
  items: Array<{
    dramaId: string;
    provider: string;
    mediaType: 'movie' | 'drama';
    folderId: string;
    drama: Record<string, unknown>;
    createdAt: number;
  }>;
  total: number;
}> {
  const safeLimit = Math.min(200, Math.max(1, Math.floor(limitCount)));
  const safeOffset = Math.max(0, Math.floor(offsetCount));
  const whereClause = mediaType
    ? 'WHERE user_id = $1 AND media_type = $4'
    : 'WHERE user_id = $1';
  const params: unknown[] = mediaType
    ? [userId, safeLimit, safeOffset, mediaType]
    : [userId, safeLimit, safeOffset];

  const res = await dbQuery<{
    drama_id: string;
    provider: string;
    media_type: string;
    folder_id: string;
    drama_json: Record<string, unknown>;
    created_at: Date;
    total_count: string;
  }>(
    `SELECT drama_id, provider, media_type, folder_id, drama_json, created_at, COUNT(*) OVER()::text AS total_count
     FROM favorites
     ${whereClause}
     ORDER BY created_at DESC
     LIMIT $2 OFFSET $3`,
    params
  );

  if (!res || res.rows.length === 0) return { items: [], total: 0 };
  const total = Number(res.rows[0].total_count) || res.rows.length;
  return {
    items: res.rows.map((r) => ({
      dramaId: r.drama_id,
      provider: r.provider,
      mediaType:
        r.media_type === 'movie' ||
        r.provider === 'LK21' ||
        r.provider === 'LookSeries'
          ? 'movie'
          : 'drama',
      folderId: r.folder_id || 'all',
      drama: r.drama_json || {},
      createdAt: r.created_at instanceof Date ? r.created_at.getTime() : Date.now(),
    })),
    total,
  };
}

export async function toggleFavoriteInDb(input: {
  userId: string;
  dramaId: string;
  provider: string;
  mediaType?: 'movie' | 'drama';
  folderId?: string;
  title?: string;
  cover?: string;
  drama?: Record<string, unknown>;
  forceSave?: boolean;
}): Promise<{ saved: boolean; folderId: string; mediaType: 'movie' | 'drama' }> {
  const existing = await dbQuery<{ folder_id: string }>(
    'SELECT folder_id FROM favorites WHERE user_id = $1 AND drama_id = $2 AND provider = $3',
    [input.userId, input.dramaId, input.provider]
  );

  const mediaType: 'movie' | 'drama' =
    input.mediaType === 'movie' || input.mediaType === 'drama'
      ? input.mediaType
      : input.provider === 'LK21' || input.provider === 'LookSeries'
      ? 'movie'
      : 'drama';

  if (existing && existing.rows.length > 0 && !input.forceSave) {
    await dbQuery(
      'DELETE FROM favorites WHERE user_id = $1 AND drama_id = $2 AND provider = $3',
      [input.userId, input.dramaId, input.provider]
    );
    return { saved: false, folderId: 'all', mediaType };
  }

  const folderId = (input.folderId || existing?.rows[0]?.folder_id || 'all').slice(0, 64);
  const title = (input.title || '').slice(0, 240);
  const cover = (input.cover || '').slice(0, 1000);
  const dramaJson = JSON.stringify(input.drama || { bookId: input.dramaId, provider: input.provider, title, cover, mediaType });

  await dbQuery(
    `INSERT INTO favorites (user_id, drama_id, provider, media_type, folder_id, title, cover, drama_json, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, NOW(), NOW())
     ON CONFLICT (user_id, drama_id, provider) DO UPDATE SET
       media_type = EXCLUDED.media_type,
       folder_id = EXCLUDED.folder_id,
       title = CASE WHEN EXCLUDED.title <> '' THEN EXCLUDED.title ELSE favorites.title END,
       cover = CASE WHEN EXCLUDED.cover <> '' THEN EXCLUDED.cover ELSE favorites.cover END,
       drama_json = EXCLUDED.drama_json,
       updated_at = NOW()`,
    [input.userId, input.dramaId, input.provider, mediaType, folderId, title, cover, dramaJson]
  );

  return { saved: true, folderId, mediaType };
}

export async function updateFavoriteFolderInDb(
  userId: string,
  dramaId: string,
  provider: string,
  folderId: string
): Promise<boolean> {
  const res = await dbQuery(
    `UPDATE favorites SET folder_id = $4, updated_at = NOW()
     WHERE user_id = $1 AND drama_id = $2 AND provider = $3`,
    [userId, dramaId, provider, folderId.slice(0, 64)]
  );
  return Boolean(res && (res.rowCount ?? 0) > 0);
}

export interface VideoStatsItemMetaInput {
  title?: string;
  slug?: string;
  cover?: string;
  description?: string;
  chapterCount?: number;
  tags?: string[];
  isVip?: boolean;
  mediaType?: 'drama' | 'movie';
  quality?: string;
  rating?: number;
  playCount?: string;
}

export interface MostWatchedVideoRecord {
  dramaId: string;
  provider: string;
  mediaType: 'drama' | 'movie';
  dailyViews: number;
  totalViews: number;
  likesCount: number;
  commentsCount: number;
  updatedAt: number;
  item: Record<string, unknown> | null;
}

interface FallbackVideoStatEntry {
  dramaId: string;
  provider: string;
  mediaType: 'drama' | 'movie';
  totalViews: number;
  dailyViewsByDate: Record<string, number>;
  updatedAt: number;
  item?: Record<string, unknown> | null;
}

const VIDEO_STATS_FALLBACK_PATH = path.resolve(
  process.cwd(),
  '.cache',
  'video-stats.json'
);
let videoStatsFallbackStore: Record<string, FallbackVideoStatEntry> | null = null;
let videoStatsPersistTimer: NodeJS.Timeout | null = null;

function isTestProcessForStats(): boolean {
  return (
    Boolean(process.env.NODE_TEST_CONTEXT) ||
    process.argv.some((a) => a.includes('.test.'))
  );
}

function loadVideoStatsFallbackStore(): Record<string, FallbackVideoStatEntry> {
  if (videoStatsFallbackStore) return videoStatsFallbackStore;
  if (!isTestProcessForStats()) {
    try {
      if (fs.existsSync(VIDEO_STATS_FALLBACK_PATH)) {
        const raw = JSON.parse(
          fs.readFileSync(VIDEO_STATS_FALLBACK_PATH, 'utf-8')
        ) as Record<string, FallbackVideoStatEntry>;
        if (raw && typeof raw === 'object') {
          videoStatsFallbackStore = raw;
          return videoStatsFallbackStore;
        }
      }
    } catch {
      // Ignore corrupt fallback cache
    }
  }
  videoStatsFallbackStore = {};
  return videoStatsFallbackStore;
}

function scheduleVideoStatsFallbackSave(): void {
  if (isTestProcessForStats()) return;
  if (videoStatsPersistTimer) return;
  videoStatsPersistTimer = setTimeout(() => {
    videoStatsPersistTimer = null;
    try {
      const store = loadVideoStatsFallbackStore();
      const dir = path.dirname(VIDEO_STATS_FALLBACK_PATH);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmp = `${VIDEO_STATS_FALLBACK_PATH}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(store), 'utf-8');
      fs.renameSync(tmp, VIDEO_STATS_FALLBACK_PATH);
    } catch (err) {
      console.warn(
        '[VideoStatsFallback] Disk snapshot write failed:',
        sanitizeDbErrorMessage(err)
      );
    }
  }, 400);
  videoStatsPersistTimer.unref();
}

function normalizeVideoItemMetaJson(
  dramaId: string,
  provider: string,
  mediaType: 'drama' | 'movie',
  meta?: VideoStatsItemMetaInput | null
): Record<string, unknown> | null {
  if (!meta) return null;
  const title = typeof meta.title === 'string' ? meta.title.trim() : '';
  const cover = typeof meta.cover === 'string' ? meta.cover.trim() : '';
  if (!title && !cover) return null;
  const chapterCount = Math.max(1, Number(meta.chapterCount) || 1);
  return {
    id: dramaId,
    bookId: dramaId,
    title: title || dramaId,
    ...(typeof meta.slug === 'string' && meta.slug.trim()
      ? { slug: meta.slug.trim() }
      : {}),
    cover,
    description:
      typeof meta.description === 'string' ? meta.description.trim() : '',
    chapterCount,
    episodes: chapterCount,
    tags: Array.isArray(meta.tags)
      ? meta.tags.filter((t) => typeof t === 'string' && t.trim()).slice(0, 8)
      : [],
    isVip: Boolean(meta.isVip),
    provider,
    mediaType,
    ...(typeof meta.quality === 'string' && meta.quality.trim()
      ? { quality: meta.quality.trim() }
      : {}),
    ...(typeof meta.rating === 'number' && Number.isFinite(meta.rating)
      ? { rating: meta.rating }
      : {}),
    ...(typeof meta.playCount === 'string' && meta.playCount.trim()
      ? { playCount: meta.playCount.trim() }
      : {}),
  };
}

export async function recordVideoViewInDb(
  dramaId: string,
  provider: string,
  episodeNumber = 1,
  itemMeta?: VideoStatsItemMetaInput | null
): Promise<{ dailyViews: number; totalViews: number; siteTotalViews: number }> {
  const safeEp = Math.max(1, Math.floor(Number(episodeNumber) || 1));
  const mediaType: 'drama' | 'movie' =
    itemMeta?.mediaType === 'movie' ||
    provider === 'LK21' ||
    provider === 'LookSeries'
      ? 'movie'
      : 'drama';
  const wibDate = getJakartaDateKey();
  const normalizedMeta = normalizeVideoItemMetaJson(
    dramaId,
    provider,
    mediaType,
    itemMeta
  );

  // Always keep fallback store synchronized so views persist even if DB is disconnected
  const fallbackStore = loadVideoStatsFallbackStore();
  const fallbackKey = `${provider}:${dramaId}`;
  const existingFallback = fallbackStore[fallbackKey] || {
    dramaId,
    provider,
    mediaType,
    totalViews: 0,
    dailyViewsByDate: {},
    updatedAt: Date.now(),
    item: null,
  };
  existingFallback.totalViews = (Number(existingFallback.totalViews) || 0) + 1;
  existingFallback.dailyViewsByDate[wibDate] =
    (Number(existingFallback.dailyViewsByDate[wibDate]) || 0) + 1;
  existingFallback.updatedAt = Date.now();
  existingFallback.mediaType = mediaType;
  if (normalizedMeta) {
    existingFallback.item = {
      ...(existingFallback.item || {}),
      ...normalizedMeta,
    };
  }
  fallbackStore[fallbackKey] = existingFallback;
  scheduleVideoStatsFallbackSave();

  const activePool = getPool();
  if (!activePool || !(await ensureDatabaseReady()) || !dbAvailable) {
    return {
      dailyViews: existingFallback.dailyViewsByDate[wibDate] || 1,
      totalViews: existingFallback.totalViews || 1,
      siteTotalViews: existingFallback.totalViews || 1,
    };
  }

  // Update both episode-level (episode_number = safeEp) and drama-level aggregate (episode_number = 0)
  await dbQuery(
    `INSERT INTO video_stats (drama_id, provider, media_type, episode_number, stat_date, daily_views, total_views, updated_at)
     VALUES ($1, $2, $3, $4, $5::date, 1, 1, NOW())
     ON CONFLICT (drama_id, provider, episode_number, stat_date)
     DO UPDATE SET
       media_type = EXCLUDED.media_type,
       daily_views = video_stats.daily_views + 1,
       total_views = video_stats.total_views + 1,
       updated_at = NOW()`,
    [dramaId, provider, mediaType, safeEp, wibDate]
  );

  await dbQuery(
    `INSERT INTO video_stats (drama_id, provider, media_type, episode_number, stat_date, daily_views, total_views, updated_at)
     VALUES ($1, $2, $3, 0, $4::date, 1, 1, NOW())
     ON CONFLICT (drama_id, provider, episode_number, stat_date)
     DO UPDATE SET
       media_type = EXCLUDED.media_type,
       daily_views = video_stats.daily_views + 1,
       total_views = video_stats.total_views + 1,
       updated_at = NOW()`,
    [dramaId, provider, mediaType, wibDate]
  );

  if (normalizedMeta) {
    await dbQuery(
      `INSERT INTO video_stats_items (
         drama_id, provider, media_type, title, slug, cover, chapter_count, item_json, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, NOW())
       ON CONFLICT (drama_id, provider)
       DO UPDATE SET
         media_type = EXCLUDED.media_type,
         title = CASE WHEN EXCLUDED.title <> '' THEN EXCLUDED.title ELSE video_stats_items.title END,
         slug = CASE WHEN EXCLUDED.slug <> '' THEN EXCLUDED.slug ELSE video_stats_items.slug END,
         cover = CASE WHEN EXCLUDED.cover <> '' THEN EXCLUDED.cover ELSE video_stats_items.cover END,
         chapter_count = GREATEST(video_stats_items.chapter_count, EXCLUDED.chapter_count),
         item_json = CASE
           WHEN EXCLUDED.title <> '' OR EXCLUDED.cover <> ''
             THEN video_stats_items.item_json || EXCLUDED.item_json
           ELSE video_stats_items.item_json
         END,
         updated_at = NOW()`,
      [
        dramaId,
        provider,
        mediaType,
        String(normalizedMeta.title || ''),
        String(normalizedMeta.slug || ''),
        String(normalizedMeta.cover || ''),
        Math.max(1, Number(normalizedMeta.chapterCount) || 1),
        JSON.stringify(normalizedMeta),
      ]
    );
  }

  // Also bump global site total_views (cumulative all-time, starting from 0)
  const siteTotRes = await dbQuery<{ total_views: string }>(
    `INSERT INTO site_counter_totals (id, total_visitors, total_views, updated_at)
     VALUES (1, 0, 1, NOW())
     ON CONFLICT (id) DO UPDATE SET
       total_views = site_counter_totals.total_views + 1,
       updated_at = NOW()
     RETURNING total_views::text`
  );

  await dbQuery(
    `INSERT INTO daily_site_stats (stat_date, today_visitors, total_views, updated_at)
     VALUES ($1::date, 0, 1, NOW())
     ON CONFLICT (stat_date)
     DO UPDATE SET
       total_views = daily_site_stats.total_views + 1,
       updated_at = NOW()`,
    [wibDate]
  );

  const aggRes = await dbQuery<{ daily_views: string; total_views: string }>(
    `SELECT
       COALESCE(SUM(CASE WHEN stat_date = $3::date THEN daily_views ELSE 0 END), 0)::text AS daily_views,
       COALESCE(SUM(total_views), 0)::text AS total_views
     FROM video_stats
     WHERE drama_id = $1 AND provider = $2 AND episode_number = 0`,
    [dramaId, provider, wibDate]
  );

  const aggRow = aggRes?.rows[0];
  const dbDaily = Number(aggRow?.daily_views ?? 1);
  const dbTotal = Number(aggRow?.total_views ?? 1);
  existingFallback.totalViews = Math.max(existingFallback.totalViews, dbTotal);
  existingFallback.dailyViewsByDate[wibDate] = Math.max(
    existingFallback.dailyViewsByDate[wibDate] || 0,
    dbDaily
  );
  scheduleVideoStatsFallbackSave();

  return {
    dailyViews: dbDaily,
    totalViews: dbTotal,
    siteTotalViews: Number(siteTotRes?.rows[0]?.total_views ?? 1),
  };
}

export async function getDramaStatsFromDb(
  dramaId: string,
  provider: string,
  userId?: string
): Promise<{
  dramaId: string;
  provider: string;
  dailyViews: number;
  totalViews: number;
  likesCount: number;
  commentsCount: number;
  userLiked?: boolean;
}> {
  const wibDate = getJakartaDateKey();
  const activePool = getPool();
  if (!activePool || !(await ensureDatabaseReady()) || !dbAvailable) {
    const store = loadVideoStatsFallbackStore();
    const entry = store[`${provider}:${dramaId}`];
    return {
      dramaId,
      provider,
      dailyViews: Number(entry?.dailyViewsByDate?.[wibDate] ?? 0),
      totalViews: Number(entry?.totalViews ?? 0),
      likesCount: 0,
      commentsCount: 0,
    };
  }

  const [viewsRes, likesRes, commentsRes, userLikedRes] = await Promise.all([
    dbQuery<{ daily_views: string; total_views: string }>(
      `SELECT
         COALESCE(SUM(CASE WHEN stat_date = $3::date THEN daily_views ELSE 0 END), 0)::text AS daily_views,
         COALESCE(SUM(total_views), 0)::text AS total_views
       FROM video_stats
       WHERE drama_id = $1 AND provider = $2 AND episode_number = 0`,
      [dramaId, provider, wibDate]
    ),
    dbQuery<{ cnt: string }>(
      'SELECT COUNT(*)::text AS cnt FROM likes WHERE drama_id = $1 AND provider = $2',
      [dramaId, provider]
    ),
    dbQuery<{ cnt: string }>(
      'SELECT COUNT(*)::text AS cnt FROM comments WHERE drama_id = $1 AND provider = $2',
      [dramaId, provider]
    ),
    userId
      ? dbQuery<{ ok: number }>(
          'SELECT 1 AS ok FROM likes WHERE user_id = $1 AND drama_id = $2 AND provider = $3 LIMIT 1',
          [userId, dramaId, provider]
        )
      : Promise.resolve(null),
  ]);

  return {
    dramaId,
    provider,
    dailyViews: Number(viewsRes?.rows[0]?.daily_views ?? 0),
    totalViews: Number(viewsRes?.rows[0]?.total_views ?? 0),
    likesCount: Number(likesRes?.rows[0]?.cnt ?? 0),
    commentsCount: Number(commentsRes?.rows[0]?.cnt ?? 0),
    ...(userId ? { userLiked: Boolean(userLikedRes && userLikedRes.rows.length > 0) } : {}),
  };
}

export async function getTopDailyStatsFromDb(
  limitCount = 20,
  offsetCount = 0
): Promise<
  Array<{
    dramaId: string;
    provider: string;
    dailyViews: number;
    totalViews: number;
    likesCount: number;
    commentsCount: number;
  }>
> {
  const safeLimit = Math.min(100, Math.max(1, Math.floor(limitCount)));
  const safeOffset = Math.max(0, Math.floor(offsetCount));
  const wibDate = getJakartaDateKey();

  const activePool = getPool();
  if (!activePool || !(await ensureDatabaseReady()) || !dbAvailable) {
    const store = loadVideoStatsFallbackStore();
    return Object.values(store)
      .filter((e) => (Number(e.totalViews) || 0) > 0)
      .sort((a, b) => {
        const totDiff = (Number(b.totalViews) || 0) - (Number(a.totalViews) || 0);
        if (totDiff !== 0) return totDiff;
        const aDaily = Number(a.dailyViewsByDate?.[wibDate] ?? 0);
        const bDaily = Number(b.dailyViewsByDate?.[wibDate] ?? 0);
        return bDaily - aDaily;
      })
      .slice(safeOffset, safeOffset + safeLimit)
      .map((e) => ({
        dramaId: e.dramaId,
        provider: e.provider,
        dailyViews: Number(e.dailyViewsByDate?.[wibDate] ?? 0),
        totalViews: Number(e.totalViews) || 0,
        likesCount: 0,
        commentsCount: 0,
      }));
  }

  const res = await dbQuery<{
    drama_id: string;
    provider: string;
    daily_views: string;
    total_views: string;
    likes_count: string;
    comments_count: string;
  }>(
    `SELECT
       drama_id,
       provider,
       COALESCE(SUM(CASE WHEN stat_date = $1::date THEN daily_views ELSE 0 END), 0)::text AS daily_views,
       COALESCE(SUM(total_views), 0)::text AS total_views,
       COALESCE(MAX(likes_count), 0)::text AS likes_count,
       COALESCE(SUM(comments_count), 0)::text AS comments_count
     FROM video_stats
     WHERE episode_number = 0
     GROUP BY drama_id, provider
     HAVING COALESCE(SUM(total_views), 0) > 0
     ORDER BY
       COALESCE(SUM(total_views), 0) DESC,
       COALESCE(SUM(CASE WHEN stat_date = $1::date THEN daily_views ELSE 0 END), 0) DESC,
       MAX(updated_at) DESC
     LIMIT $2 OFFSET $3`,
    [wibDate, safeLimit, safeOffset]
  );

  if (!res) return [];
  return res.rows.map((r) => ({
    dramaId: r.drama_id,
    provider: r.provider,
    dailyViews: Number(r.daily_views) || 0,
    totalViews: Number(r.total_views) || 0,
    likesCount: Number(r.likes_count) || 0,
    commentsCount: Number(r.comments_count) || 0,
  }));
}

export async function getMostWatchedVideosFromDb(
  limitCount = 24,
  offsetCount = 0,
  providerFilter = 'All'
): Promise<{ items: MostWatchedVideoRecord[]; total: number }> {
  const safeLimit = Math.min(100, Math.max(1, Math.floor(limitCount)));
  const safeOffset = Math.max(0, Math.floor(offsetCount));
  const cleanProv =
    providerFilter && providerFilter.trim().toLowerCase() !== 'all'
      ? providerFilter.trim()
      : '';
  const wibDate = getJakartaDateKey();

  const activePool = getPool();
  if (!activePool || !(await ensureDatabaseReady()) || !dbAvailable) {
    const store = loadVideoStatsFallbackStore();
    const filtered = Object.values(store)
      .filter((e) => {
        if ((Number(e.totalViews) || 0) <= 0) return false;
        if (cleanProv && e.provider.toLowerCase() !== cleanProv.toLowerCase()) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const totDiff = (Number(b.totalViews) || 0) - (Number(a.totalViews) || 0);
        if (totDiff !== 0) return totDiff;
        const aDaily = Number(a.dailyViewsByDate?.[wibDate] ?? 0);
        const bDaily = Number(b.dailyViewsByDate?.[wibDate] ?? 0);
        if (bDaily !== aDaily) return bDaily - aDaily;
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      });

    return {
      total: filtered.length,
      items: filtered.slice(safeOffset, safeOffset + safeLimit).map((e) => ({
        dramaId: e.dramaId,
        provider: e.provider,
        mediaType: e.mediaType,
        dailyViews: Number(e.dailyViewsByDate?.[wibDate] ?? 0),
        totalViews: Number(e.totalViews) || 0,
        likesCount: 0,
        commentsCount: 0,
        updatedAt: e.updatedAt || Date.now(),
        item: e.item || null,
      })),
    };
  }

  const res = await dbQuery<{
    drama_id: string;
    provider: string;
    media_type: string;
    daily_views: string;
    total_views: string;
    likes_count: string;
    comments_count: string;
    updated_at: Date;
    meta_json: Record<string, unknown> | null;
    catalog_json: Record<string, unknown> | null;
    movie_json: Record<string, unknown> | null;
    total_count: string;
  }>(
    `SELECT
       vs.drama_id,
       vs.provider,
       MAX(vs.media_type) AS media_type,
       COALESCE(SUM(CASE WHEN vs.stat_date = $1::date THEN vs.daily_views ELSE 0 END), 0)::text AS daily_views,
       COALESCE(SUM(vs.total_views), 0)::text AS total_views,
       COALESCE(MAX(vs.likes_count), 0)::text AS likes_count,
       COALESCE(SUM(vs.comments_count), 0)::text AS comments_count,
       MAX(vs.updated_at) AS updated_at,
       vsi.item_json AS meta_json,
       dc.drama_json AS catalog_json,
       mv.movie_json AS movie_json,
       COUNT(*) OVER()::text AS total_count
     FROM video_stats vs
     LEFT JOIN video_stats_items vsi
       ON vsi.drama_id = vs.drama_id AND vsi.provider = vs.provider
     LEFT JOIN drama_catalog dc
       ON dc.drama_id = vs.drama_id AND dc.provider = vs.provider
     LEFT JOIN movies mv
       ON (mv.slug = vs.drama_id OR mv.movie_id = vs.drama_id)
       AND vs.provider IN ('LK21', 'LookSeries')
     WHERE vs.episode_number = 0
       AND ($2 = '' OR LOWER(vs.provider) = LOWER($2))
     GROUP BY vs.drama_id, vs.provider, vsi.item_json, dc.drama_json, mv.movie_json
     HAVING COALESCE(SUM(vs.total_views), 0) > 0
     ORDER BY
       COALESCE(SUM(vs.total_views), 0) DESC,
       COALESCE(SUM(CASE WHEN vs.stat_date = $1::date THEN vs.daily_views ELSE 0 END), 0) DESC,
       MAX(vs.updated_at) DESC
     LIMIT $3 OFFSET $4`,
    [wibDate, cleanProv, safeLimit, safeOffset]
  );

  if (!res || res.rows.length === 0) {
    return { items: [], total: 0 };
  }

  const total = Number(res.rows[0].total_count) || res.rows.length;
  return {
    total,
    items: res.rows.map((r) => {
      const mergedItem =
        (r.catalog_json && typeof r.catalog_json === 'object' ? r.catalog_json : null) ||
        (r.movie_json && typeof r.movie_json === 'object' ? r.movie_json : null) ||
        (r.meta_json && typeof r.meta_json === 'object' ? r.meta_json : null);
      return {
        dramaId: r.drama_id,
        provider: r.provider,
        mediaType:
          r.media_type === 'movie' ||
          r.provider === 'LK21' ||
          r.provider === 'LookSeries'
            ? 'movie'
            : 'drama',
        dailyViews: Number(r.daily_views) || 0,
        totalViews: Number(r.total_views) || 0,
        likesCount: Number(r.likes_count) || 0,
        commentsCount: Number(r.comments_count) || 0,
        updatedAt:
          r.updated_at instanceof Date ? r.updated_at.getTime() : Date.now(),
        item: mergedItem,
      };
    }),
  };
}

export interface SiteVisitorStats {
  online: number;
  daily: number;
  total: number;
  onlineNow: number;
  todayVisitors: number;
  totalVisitors: number;
  totalViews: number;
  dayKey: string;
}

export const ACTIVE_VISITOR_TTL_SECONDS = 120;
let lastActiveSessionsPruneMs = 0;

function toSafeCount(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.floor(num);
}

export async function getSiteVisitorStatsFromDb(): Promise<SiteVisitorStats | null> {
  const wibDate = getJakartaDateKey();
  const [onlineRes, dailyRes, totalsRes] = await Promise.all([
    dbQuery<{ cnt: string }>(
      `SELECT COUNT(DISTINCT visitor_id)::text AS cnt
       FROM active_sessions
       WHERE last_seen >= NOW() - ($1 * INTERVAL '1 second')`,
      [ACTIVE_VISITOR_TTL_SECONDS]
    ),
    dbQuery<{ today_visitors: string }>(
      `SELECT COALESCE(today_visitors, 0)::text AS today_visitors
       FROM daily_site_stats
       WHERE stat_date = $1::date`,
      [wibDate]
    ),
    dbQuery<{ total_visitors: string; total_views: string }>(
      `SELECT total_visitors::text, total_views::text
       FROM site_counter_totals
       WHERE id = 1`
    ),
  ]);

  if (!onlineRes || !dailyRes || !totalsRes) return null;

  const onlineNow = toSafeCount(onlineRes.rows[0]?.cnt);
  const todayVisitors = toSafeCount(dailyRes.rows[0]?.today_visitors);
  const totalVisitors = toSafeCount(totalsRes.rows[0]?.total_visitors);
  const totalViews = toSafeCount(totalsRes.rows[0]?.total_views);

  return {
    online: onlineNow,
    daily: todayVisitors,
    total: totalVisitors,
    onlineNow,
    todayVisitors,
    totalVisitors,
    totalViews,
    dayKey: wibDate,
  };
}

export async function removeActiveVisitorSessionInDb(
  sessionId: string
): Promise<boolean> {
  const safeSession = sessionId.trim().slice(0, 128);
  if (!safeSession) return false;
  const res = await dbQuery(
    `DELETE FROM active_sessions WHERE session_id = $1`,
    [safeSession]
  );
  return Boolean(res);
}

export async function recordVisitorHeartbeatInDb(
  sessionId: string,
  visitorId: string,
  countSessionView = true
): Promise<SiteVisitorStats | null> {
  const activePool = getPool();
  if (!activePool) return null;
  await ensureDatabaseReady();
  if (!dbAvailable) return null;

  const safeSession = sessionId.trim().slice(0, 128);
  const safeVisitor = visitorId.trim().slice(0, 128);
  if (!safeSession || !safeVisitor) return null;

  const wibDate = getJakartaDateKey();
  const nowMs = Date.now();
  const shouldPrune = nowMs - lastActiveSessionsPruneMs >= 30_000;

  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    await client.query('BEGIN');

    // 1. Update live session heartbeat
    await client.query(
      `INSERT INTO active_sessions (session_id, visitor_id, last_seen)
       VALUES ($1, $2, NOW())
       ON CONFLICT (session_id) DO UPDATE SET
         visitor_id = EXCLUDED.visitor_id,
         last_seen = NOW()`,
      [safeSession, safeVisitor]
    );

    if (shouldPrune) {
      lastActiveSessionsPruneMs = nowMs;
      await client.query(
        `DELETE FROM active_sessions WHERE last_seen < NOW() - ($1 * INTERVAL '1 second')`,
        [ACTIVE_VISITOR_TTL_SECONDS]
      );
    }

    // 2. Count unique visitor across all time (cumulative, never resets)
    const newKnownRes = await client.query(
      `INSERT INTO known_visitors (visitor_id, first_seen)
       VALUES ($1, NOW())
       ON CONFLICT (visitor_id) DO NOTHING
       RETURNING 1`,
      [safeVisitor]
    );
    const isNewAllTimeVisitor = newKnownRes.rows.length > 0 ? 1 : 0;

    // 3. Count unique daily visitor keyed by Asia/Jakarta date (resets at 00:00 WIB)
    const newDailyRes = await client.query(
      `INSERT INTO daily_visitors (stat_date, visitor_id, first_seen)
       VALUES ($1::date, $2, NOW())
       ON CONFLICT (stat_date, visitor_id) DO NOTHING
       RETURNING 1`,
      [wibDate, safeVisitor]
    );
    const isNewDailyVisitor = newDailyRes.rows.length > 0 ? 1 : 0;

    // 4. Count 1 page view per unique tab session (only when allowed by view cooldown)
    let isNewSessionView = 0;
    if (countSessionView) {
      const newSessionViewRes = await client.query(
        `INSERT INTO viewed_sessions (session_id, created_at)
         VALUES ($1, NOW())
         ON CONFLICT (session_id) DO NOTHING
         RETURNING 1`,
        [safeSession]
      );
      isNewSessionView = newSessionViewRes.rows.length > 0 ? 1 : 0;
    }

    // 5. Persist atomic updates into daily_site_stats (WIB day) and site_counter_totals (all-time)
    const dailyRes = await client.query<{ today_visitors: string }>(
      `INSERT INTO daily_site_stats (stat_date, today_visitors, total_views, updated_at)
       VALUES ($1::date, $2, $3, NOW())
       ON CONFLICT (stat_date) DO UPDATE SET
         today_visitors = GREATEST(0, daily_site_stats.today_visitors + $2),
         total_views = GREATEST(0, daily_site_stats.total_views + $3),
         updated_at = NOW()
       RETURNING today_visitors::text`,
      [wibDate, isNewDailyVisitor, isNewSessionView]
    );

    const totalsRes = await client.query<{
      total_visitors: string;
      total_views: string;
    }>(
      `INSERT INTO site_counter_totals (id, total_visitors, total_views, updated_at)
       VALUES (1, $1, $2, NOW())
       ON CONFLICT (id) DO UPDATE SET
         total_visitors = GREATEST(0, site_counter_totals.total_visitors + $1),
         total_views = GREATEST(0, site_counter_totals.total_views + $2),
         updated_at = NOW()
       RETURNING total_visitors::text, total_views::text`,
      [isNewAllTimeVisitor, isNewSessionView]
    );

    const onlineRes = await client.query<{ cnt: string }>(
      `SELECT COUNT(DISTINCT visitor_id)::text AS cnt
       FROM active_sessions
       WHERE last_seen >= NOW() - ($1 * INTERVAL '1 second')`,
      [ACTIVE_VISITOR_TTL_SECONDS]
    );

    await client.query('COMMIT');

    const onlineNow = Math.max(1, toSafeCount(onlineRes.rows[0]?.cnt));
    const todayVisitors = toSafeCount(dailyRes.rows[0]?.today_visitors);
    const totalVisitors = toSafeCount(totalsRes.rows[0]?.total_visitors);
    const totalViews = toSafeCount(totalsRes.rows[0]?.total_views);

    return {
      online: onlineNow,
      daily: todayVisitors,
      total: totalVisitors,
      onlineNow,
      todayVisitors,
      totalVisitors,
      totalViews,
      dayKey: wibDate,
    };
  } catch (err) {
    try {
      await client?.query('ROLLBACK');
    } catch {
      // Ignore rollback error
    }
    if (isTransientPoolError(err)) {
      dbAvailable = false;
    }
    console.warn(
      '[PostgreSQL] Atomic visitor heartbeat transaction failed:',
      sanitizeDbErrorMessage(err)
    );
    return null;
  } finally {
    try {
      client?.release();
    } catch {
      // Ignore release error
    }
  }
}

export async function listUserCommentsFromDb(
  userId: string,
  limitCount = 40,
  offsetCount = 0
): Promise<{ comments: DbCommentRecord[]; total: number }> {
  const safeLimit = Math.min(100, Math.max(1, Math.floor(limitCount)));
  const safeOffset = Math.max(0, Math.floor(offsetCount));
  const res = await dbQuery<{
    id: string;
    drama_id: string;
    provider: string;
    episode_number: number;
    user_id: string | null;
    author_name: string;
    author_email: string | null;
    author_photo_url: string | null;
    author_badge: string | null;
    author_initials: string | null;
    author_color: string | null;
    content: string;
    video_timestamp_sec: number;
    created_at: Date;
    total_count: string;
  }>(
    `SELECT id, drama_id, provider, episode_number, user_id, author_name, author_email,
            author_photo_url, author_badge, author_initials, author_color, content,
            video_timestamp_sec, created_at,
            COUNT(*) OVER()::text AS total_count
     FROM comments
     WHERE user_id = $1
     ORDER BY created_at DESC
     LIMIT $2 OFFSET $3`,
    [userId, safeLimit, safeOffset]
  );

  if (!res || res.rows.length === 0) return { comments: [], total: 0 };
  const total = Number(res.rows[0].total_count) || res.rows.length;
  return {
    comments: res.rows.map((r) => ({
      id: r.id,
      dramaId: r.drama_id,
      provider: r.provider,
      episodeNumber: Number(r.episode_number) || 1,
      authorUid: r.user_id ?? undefined,
      author: r.author_name,
      authorEmail: r.author_email ?? undefined,
      authorPhotoURL: r.author_photo_url,
      authorBadge: r.author_badge ?? undefined,
      authorInitials: r.author_initials ?? undefined,
      authorColor: r.author_color ?? undefined,
      text: r.content,
      videoTimestampSec: Number(r.video_timestamp_sec) || 0,
      createdAt: r.created_at instanceof Date ? r.created_at.getTime() : Date.now(),
    })),
    total,
  };
}

// --- Watch History & Continue Watching Cloud Sync ---

export interface DbWatchHistoryRecord {
  bookId: string;
  provider: string;
  mediaType: 'drama' | 'movie';
  episode: number;
  currentTime: number;
  duration: number;
  progress: number;
  drama: Record<string, unknown>;
  updatedAt: number;
}

export async function listWatchHistoryFromDb(
  userId: string,
  limitCount = 24
): Promise<DbWatchHistoryRecord[]> {
  const safeLimit = Math.min(50, Math.max(1, Math.floor(limitCount)));
  const res = await dbQuery<{
    drama_id: string;
    provider: string;
    media_type: string;
    episode_number: number;
    current_time_sec: number;
    duration_sec: number;
    progress_pct: number;
    drama_json: Record<string, unknown>;
    updated_at: Date;
  }>(
    `SELECT drama_id, provider, media_type, episode_number, current_time_sec, duration_sec, progress_pct, drama_json, updated_at
     FROM watch_history
     WHERE user_id = $1
     ORDER BY updated_at DESC
     LIMIT $2`,
    [userId, safeLimit]
  );
  if (!res) return [];
  return res.rows.map((r) => ({
    bookId: r.drama_id,
    provider: r.provider,
    mediaType:
      r.media_type === 'movie' ||
      r.provider === 'LK21' ||
      r.provider === 'LookSeries'
        ? 'movie'
        : 'drama',
    episode: Number(r.episode_number) || 1,
    currentTime: Number(r.current_time_sec) || 0,
    duration: Number(r.duration_sec) || 0,
    progress: Number(r.progress_pct) || 0,
    drama: r.drama_json || {},
    updatedAt: r.updated_at instanceof Date ? r.updated_at.getTime() : Date.now(),
  }));
}

export async function upsertWatchHistoryInDb(input: {
  userId: string;
  dramaId: string;
  provider: string;
  mediaType?: 'drama' | 'movie';
  episodeNumber: number;
  currentTime: number;
  duration: number;
  progress: number;
  drama: Record<string, unknown>;
}): Promise<boolean> {
  const safeEp = Math.max(1, Math.floor(Number(input.episodeNumber) || 1));
  const safeTime = Math.max(0, Math.floor(Number(input.currentTime) || 0));
  const safeDuration = Math.max(0, Math.floor(Number(input.duration) || 0));
  const safeProgress = Math.min(100, Math.max(0, Math.floor(Number(input.progress) || 0)));
  const mediaType =
    input.mediaType === 'movie' ||
    input.provider === 'LK21' ||
    input.provider === 'LookSeries'
      ? 'movie'
      : 'drama';

  const res = await dbQuery(
    `INSERT INTO watch_history (
       user_id, drama_id, provider, media_type, episode_number, current_time_sec, duration_sec, progress_pct, drama_json, updated_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, NOW())
     ON CONFLICT (user_id, drama_id, provider) DO UPDATE SET
       media_type = EXCLUDED.media_type,
       episode_number = EXCLUDED.episode_number,
       current_time_sec = CASE
         WHEN EXCLUDED.current_time_sec > 0 OR EXCLUDED.episode_number <> watch_history.episode_number
         THEN EXCLUDED.current_time_sec
         ELSE watch_history.current_time_sec
       END,
       duration_sec = CASE WHEN EXCLUDED.duration_sec > 0 THEN EXCLUDED.duration_sec ELSE watch_history.duration_sec END,
       progress_pct = EXCLUDED.progress_pct,
       drama_json = CASE WHEN EXCLUDED.drama_json <> '{}'::jsonb THEN EXCLUDED.drama_json ELSE watch_history.drama_json END,
       updated_at = NOW()`,
    [
      input.userId.slice(0, 128),
      input.dramaId.slice(0, 128),
      input.provider.slice(0, 64),
      mediaType,
      safeEp,
      safeTime,
      safeDuration,
      safeProgress,
      JSON.stringify(input.drama || {}),
    ]
  );
  return Boolean(res);
}

export async function deleteWatchHistoryInDb(
  userId: string,
  dramaId: string,
  provider?: string
): Promise<boolean> {
  if (provider) {
    const res = await dbQuery(
      `DELETE FROM watch_history WHERE user_id = $1 AND drama_id = $2 AND provider = $3`,
      [userId, dramaId, provider]
    );
    return Boolean(res);
  }
  const res = await dbQuery(
    `DELETE FROM watch_history WHERE user_id = $1 AND drama_id = $2`,
    [userId, dramaId]
  );
  return Boolean(res);
}

// --- Indexed Drama Catalog & SEO Slug Resolution ---

export interface CatalogUpsertItem {
  dramaId: string;
  provider: string;
  slug: string;
  title: string;
  description: string;
  cover: string;
  chapterCount: number;
  genres: string[];
  status: 'Ongoing' | 'Completed';
  popularityScore: number;
  rating: number;
  playCount?: string;
  isVip: boolean;
  dramaJson: Record<string, unknown>;
}

export interface CatalogChangeNotification {
  dramaId: string;
  provider: string;
  slug: string;
  chapterCount: number;
  reason: 'new_drama' | 'new_episode';
}

export async function upsertDramaCatalogBatchInDb(
  items: CatalogUpsertItem[]
): Promise<CatalogChangeNotification[]> {
  const activePool = getPool();
  if (!activePool || items.length === 0) return [];
  await ensureDatabaseReady();
  if (!dbAvailable) return [];

  const notifications: CatalogChangeNotification[] = [];
  let catalogTouched = false;

  for (const item of items) {
    if (!item.dramaId || !item.title || !item.slug) continue;
    try {
      const prevRes = await activePool.query<{
        chapter_count: number;
        slug: string;
      }>(
        `SELECT chapter_count, slug FROM drama_catalog WHERE drama_id = $1 AND provider = $2 LIMIT 1`,
        [item.dramaId, item.provider]
      );
      const prevRow = prevRes.rows[0];

      const baseSlug = slugifyDramaTitle(item.title);
      const effectiveBaseSlug =
        baseSlug && baseSlug !== 'series'
          ? baseSlug
          : resolveCanonicalDramaSlug({
              title: item.title,
              slug: item.slug,
              bookId: item.dramaId,
              provider: item.provider,
            });
      const escapedBase = effectiveBaseSlug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const truncatedBase = effectiveBaseSlug.slice(0, 74).replace(/-+$/g, '');
      const escapedTruncBase = truncatedBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const prevCleanSlug = String(prevRow?.slug || '').trim().toLowerCase();
      const prevIsCleanCollision =
        Boolean(prevCleanSlug) &&
        (prevCleanSlug === effectiveBaseSlug ||
          new RegExp(`^${escapedBase}-([2-9]|[1-9]\\d{1,2})$`).test(prevCleanSlug) ||
          (truncatedBase.length >= 8 &&
            new RegExp(`^${escapedTruncBase}-([2-9]|[1-9]\\d{1,2})$`).test(prevCleanSlug)) ||
          isCanonicalProviderDisambiguatedSlug(prevCleanSlug, item.provider));

      // Keep clean title slug by default; only append disambiguation on genuine title collision
      let candidateSlug = (
        prevIsCleanCollision ? prevCleanSlug : effectiveBaseSlug
      ).slice(0, 110);
      const conflictCheck = await activePool.query<{ drama_id: string; provider: string }>(
        `SELECT drama_id, provider FROM drama_catalog WHERE LOWER(slug) = $1 LIMIT 1`,
        [candidateSlug]
      );
      const existingOwner = conflictCheck.rows[0];
      if (
        existingOwner &&
        (existingOwner.drama_id !== item.dramaId || existingOwner.provider !== item.provider)
      ) {
        let resolvedCollisionSlug = '';
        for (let collisionNum = 2; collisionNum <= 999; collisionNum += 1) {
          const numberedSlug = `${truncatedBase || effectiveBaseSlug.slice(0, 74)}-${collisionNum}`;
          const numCheck = await activePool.query<{ drama_id: string; provider: string }>(
            `SELECT drama_id, provider FROM drama_catalog WHERE LOWER(slug) = $1 LIMIT 1`,
            [numberedSlug]
          );
          const numOwner = numCheck.rows[0];
          if (
            !numOwner ||
            (numOwner.drama_id === item.dramaId && numOwner.provider === item.provider)
          ) {
            resolvedCollisionSlug = numberedSlug;
            break;
          }
        }
        if (!resolvedCollisionSlug) {
          const provSlug = getProviderRouteSlug(item.provider);
          const rawToken = item.dramaId.toLowerCase().replace(/[^a-z0-9]/g, '');
          const fallbackToken = (rawToken.slice(-8) || 'alt').padStart(2, '0');
          const suffix = `-${provSlug}-${fallbackToken}`;
          const maxBase = Math.max(8, Math.min(72, 110 - suffix.length));
          const prefixBase = effectiveBaseSlug.slice(0, maxBase).replace(/-+$/g, '') || 'series';
          resolvedCollisionSlug = `${prefixBase}${suffix}`;
        }
        candidateSlug = resolvedCollisionSlug;
      }

      const nextChapterCount = Math.max(1, item.chapterCount);
      const existingPrevSlugs = Array.isArray(item.dramaJson?.previousSlugs)
        ? (item.dramaJson.previousSlugs as unknown[])
            .map((s) => String(s || '').trim().toLowerCase())
            .filter(Boolean)
        : [];
      const mergedPrevSlugs =
        prevCleanSlug &&
        prevCleanSlug !== candidateSlug &&
        !prevCleanSlug.startsWith('__cleanup_tmp_')
          ? Array.from(new Set([...existingPrevSlugs, prevCleanSlug])).slice(-20)
          : existingPrevSlugs;
      const verifiedRating =
        typeof item.rating === 'number' && Number.isFinite(item.rating) && item.rating > 0
          ? Number(Math.min(5, Math.max(0.1, item.rating)).toFixed(2))
          : undefined;
      const dramaWithSlug = {
        ...item.dramaJson,
        slug: candidateSlug,
        ...(mergedPrevSlugs.length > 0 ? { previousSlugs: mergedPrevSlugs } : {}),
        status: item.status,
        ...(verifiedRating !== undefined ? { rating: verifiedRating } : {}),
      };

      const upsertRes = await activePool.query<{
        slug: string;
        chapter_count: number;
        was_inserted: boolean;
      }>(
        `INSERT INTO drama_catalog (
           drama_id, provider, slug, title, description, cover, chapter_count,
           genres, status, popularity_score, rating, play_count, is_vip, drama_json, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::text[], $9, $10, $11, $12, $13, $14::jsonb, NOW())
         ON CONFLICT (drama_id, provider) DO UPDATE SET
           slug = EXCLUDED.slug,
           title = CASE WHEN EXCLUDED.title <> '' THEN EXCLUDED.title ELSE drama_catalog.title END,
           description = CASE WHEN EXCLUDED.description <> '' THEN EXCLUDED.description ELSE drama_catalog.description END,
           cover = CASE WHEN EXCLUDED.cover <> '' THEN EXCLUDED.cover ELSE drama_catalog.cover END,
           chapter_count = GREATEST(drama_catalog.chapter_count, EXCLUDED.chapter_count),
           genres = CASE WHEN cardinality(EXCLUDED.genres) > 0 THEN EXCLUDED.genres ELSE drama_catalog.genres END,
           status = EXCLUDED.status,
           popularity_score = GREATEST(drama_catalog.popularity_score, EXCLUDED.popularity_score),
           rating = CASE WHEN EXCLUDED.rating > 0 THEN EXCLUDED.rating ELSE drama_catalog.rating END,
           play_count = COALESCE(EXCLUDED.play_count, drama_catalog.play_count),
           is_vip = EXCLUDED.is_vip,
           drama_json = jsonb_set(
             COALESCE(drama_catalog.drama_json, '{}'::jsonb) || EXCLUDED.drama_json,
             '{slug}',
             to_jsonb(EXCLUDED.slug),
             true
           ),
           updated_at = NOW()
         RETURNING slug, chapter_count, (xmax = 0) AS was_inserted`,
        [
          item.dramaId,
          item.provider,
          candidateSlug,
          item.title.slice(0, 240),
          truncateSynopsisAtSentenceBoundary(item.description, 1200),
          item.cover.slice(0, 1000),
          nextChapterCount,
          item.genres,
          item.status,
          Math.max(0, Math.floor(item.popularityScore)),
          verifiedRating ?? 0,
          item.playCount ? item.playCount.slice(0, 64) : null,
          item.isVip,
          JSON.stringify(dramaWithSlug),
        ]
      );

      const savedRow = upsertRes.rows[0];
      if (savedRow) {
        markDramaAvailability({
          dramaId: item.dramaId,
          provider: item.provider,
          slug: savedRow.slug,
          available: true,
        });
        catalogTouched = true;
        if (savedRow.was_inserted || !prevRow) {
          notifications.push({
            dramaId: item.dramaId,
            provider: item.provider,
            slug: savedRow.slug,
            chapterCount: Number(savedRow.chapter_count) || nextChapterCount,
            reason: 'new_drama',
          });
        } else if (
          prevRow &&
          Number(savedRow.chapter_count) > Number(prevRow.chapter_count)
        ) {
          notifications.push({
            dramaId: item.dramaId,
            provider: item.provider,
            slug: savedRow.slug,
            chapterCount: Number(savedRow.chapter_count),
            reason: 'new_episode',
          });
        }
      }
    } catch {
      // Skip duplicate slug race cleanly
    }
  }

  if (catalogTouched) {
    bumpSitemapCatalogVersion();
  }

  return notifications;
}

export async function resolveDramaBySlugFromDb(
  slug: string,
  provider?: string
): Promise<{
  dramaId: string;
  provider: string;
  slug: string;
  drama: Record<string, unknown>;
} | null> {
  const clean = slug.trim().toLowerCase();
  const rawTrimmed = slug.trim();
  const cleanProvider = (provider || '').trim();
  if (!clean) return null;

  const isValidCatalogRow = (row: {
    drama_id: string;
    provider: string;
    slug: string;
    drama_json: Record<string, unknown>;
  } | undefined): boolean => {
    if (!row || !row.drama_id || !row.slug) return false;
    const provUpper = String(row.provider || '').toUpperCase();
    if (provUpper === 'LK21' || provUpper === 'LOOKSERIES') return false;
    if (
      isDramaMarkedUnavailable({
        slug: row.slug,
        dramaId: row.drama_id,
        provider: row.provider,
      })
    ) {
      return false;
    }
    const json = row.drama_json || {};
    const title = String(
      json.title ?? json.bookName ?? json.name ?? json.dramaName ?? ''
    ).trim();
    return Boolean(title);
  };

  const normalizeDbRowResult = (r: {
    drama_id: string;
    provider: string;
    slug: string;
    title?: string;
    drama_json: Record<string, unknown>;
  }) => {
    const json = r.drama_json || {};
    const title = String(
      r.title ?? json.title ?? json.bookName ?? json.name ?? json.dramaName ?? ''
    ).trim();
    const canonicalSlug = resolveCanonicalDramaSlug({
      title,
      slug: r.slug,
      bookId: r.drama_id,
      provider: r.provider,
    });
    return {
      dramaId: r.drama_id,
      provider: r.provider,
      slug: canonicalSlug,
      drama: { ...json, slug: canonicalSlug },
    };
  };

  const lookupCandidates = extractLegacySlugLookupCandidates(clean, cleanProvider);
  const candidateList = lookupCandidates.length > 0 ? lookupCandidates : [clean];

  const exactRes = await dbQuery<{
    drama_id: string;
    provider: string;
    slug: string;
    title?: string;
    drama_json: Record<string, unknown>;
  }>(
    cleanProvider
      ? `SELECT drama_id, provider, slug, title, drama_json
         FROM drama_catalog
         WHERE (LOWER(slug) = ANY($1::text[]) OR drama_id = $2)
           AND UPPER(provider) NOT IN ('LK21', 'LOOKSERIES')
           AND COALESCE(TRIM(title), '') <> ''
         ORDER BY
           CASE WHEN LOWER(slug) = $3 THEN 0 WHEN drama_id = $2 THEN 1 ELSE 2 END,
           CASE WHEN LOWER(provider) = LOWER($4) THEN 0 ELSE 1 END,
           popularity_score DESC
         LIMIT 1`
      : `SELECT drama_id, provider, slug, title, drama_json
         FROM drama_catalog
         WHERE (LOWER(slug) = ANY($1::text[]) OR drama_id = $2)
           AND UPPER(provider) NOT IN ('LK21', 'LOOKSERIES')
           AND COALESCE(TRIM(title), '') <> ''
         ORDER BY
           CASE WHEN LOWER(slug) = $3 THEN 0 WHEN drama_id = $2 THEN 1 ELSE 2 END,
           popularity_score DESC
         LIMIT 1`,
    cleanProvider
      ? [candidateList, rawTrimmed, clean, cleanProvider]
      : [candidateList, rawTrimmed, clean]
  );
  const row = exactRes?.rows[0];
  const isStrongExactMatch =
    isValidCatalogRow(row) &&
    (row!.slug.toLowerCase() === clean ||
      String(row!.drama_id) === rawTrimmed ||
      !cleanProvider ||
      row!.provider.toLowerCase() === cleanProvider.toLowerCase());
  if (isStrongExactMatch) {
    return normalizeDbRowResult(row!);
  }

  // Historical previousSlugs redirect resolution (saved inside drama_json by safe SEO cleanup)
  const aliasRes = await dbQuery<{
    drama_id: string;
    provider: string;
    slug: string;
    title?: string;
    drama_json: Record<string, unknown>;
  }>(
    cleanProvider
      ? `SELECT drama_id, provider, slug, title, drama_json
         FROM drama_catalog
         WHERE COALESCE(drama_json->'previousSlugs', '[]'::jsonb) ?| $1::text[]
           AND UPPER(provider) NOT IN ('LK21', 'LOOKSERIES')
           AND COALESCE(TRIM(title), '') <> ''
         ORDER BY
           CASE WHEN LOWER(provider) = LOWER($2) THEN 0 ELSE 1 END,
           popularity_score DESC
         LIMIT 1`
      : `SELECT drama_id, provider, slug, title, drama_json
         FROM drama_catalog
         WHERE COALESCE(drama_json->'previousSlugs', '[]'::jsonb) ?| $1::text[]
           AND UPPER(provider) NOT IN ('LK21', 'LOOKSERIES')
           AND COALESCE(TRIM(title), '') <> ''
         ORDER BY popularity_score DESC
         LIMIT 1`,
    cleanProvider ? [candidateList, cleanProvider] : [candidateList]
  );
  const aliasRow = aliasRes?.rows[0];
  if (isValidCatalogRow(aliasRow)) {
    return normalizeDbRowResult(aliasRow!);
  }

  if (isValidCatalogRow(row)) {
    return normalizeDbRowResult(row!);
  }

  // Bidirectional ID-suffix fallback (both legacy DB rows and incoming legacy URLs)
  if (clean.length < 6) return null;
  const escapedClean = clean.slice(0, 64).replace(/[%_\\]/g, '\\$&');
  const prefixRes = await dbQuery<{
    drama_id: string;
    provider: string;
    slug: string;
    drama_json: Record<string, unknown>;
  }>(
    cleanProvider
      ? `SELECT drama_id, provider, slug, drama_json
         FROM drama_catalog
         WHERE (
             ($1 LIKE (LOWER(slug) || '-%') AND LENGTH(LOWER(slug)) >= 6)
             OR LOWER(slug) LIKE $2 ESCAPE '\\'
           )
           AND UPPER(provider) NOT IN ('LK21', 'LOOKSERIES')
           AND COALESCE(TRIM(title), '') <> ''
         ORDER BY CASE WHEN LOWER(provider) = LOWER($3) THEN 0 ELSE 1 END, popularity_score DESC
         LIMIT 8`
      : `SELECT drama_id, provider, slug, drama_json
         FROM drama_catalog
         WHERE (
             ($1 LIKE (LOWER(slug) || '-%') AND LENGTH(LOWER(slug)) >= 6)
             OR LOWER(slug) LIKE $2 ESCAPE '\\'
           )
           AND UPPER(provider) NOT IN ('LK21', 'LOOKSERIES')
           AND COALESCE(TRIM(title), '') <> ''
         ORDER BY popularity_score DESC
         LIMIT 8`,
    cleanProvider
      ? [clean, `${escapedClean}-%`, cleanProvider]
      : [clean, `${escapedClean}-%`]
  );
  for (const pRow of prefixRes?.rows ?? []) {
    if (!isValidCatalogRow(pRow)) continue;
    const rowSlug = String(pRow.slug || '').trim().toLowerCase();
    if (clean.startsWith(`${rowSlug}-`)) {
      const tail = clean.slice(rowSlug.length + 1);
      if (isLikelyIdSuffixTail(tail, pRow.provider, pRow.drama_id)) {
        return normalizeDbRowResult(pRow);
      }
    } else if (rowSlug.startsWith(`${clean}-`)) {
      const tail = rowSlug.slice(clean.length + 1);
      if (isLikelyIdSuffixTail(tail, pRow.provider, pRow.drama_id)) {
        return normalizeDbRowResult(pRow);
      }
    }
  }
  return null;
}

export async function filterCatalogFromDb(input: {
  genre?: string;
  status?: string;
  sort?: string;
  provider?: string;
  providers?: string[];
  excludeProviders?: string[];
  keywordsAny?: string[];
  matchMode?: 'and' | 'provider_or_keywords';
  requireSynopsis?: boolean;
  q?: string;
  limit?: number;
  offset?: number;
}): Promise<{
  items: Array<Record<string, unknown>>;
  total: number;
}> {
  const conditions: string[] = [
    `UPPER(provider) NOT IN ('LK21', 'LOOKSERIES')`,
  ];
  const params: unknown[] = [];

  if (input.provider && input.provider !== 'All') {
    params.push(input.provider);
    conditions.push(`LOWER(provider) = LOWER($${params.length})`);
  }

  const normalizedExcludeProviders = Array.isArray(input.excludeProviders)
    ? input.excludeProviders.map((p) => p.trim().toLowerCase()).filter(Boolean)
    : [];
  if (normalizedExcludeProviders.length > 0) {
    params.push(normalizedExcludeProviders);
    conditions.push(`LOWER(provider) <> ALL($${params.length}::text[])`);
  }

  const normalizedIncludeProviders = Array.isArray(input.providers)
    ? input.providers.map((p) => p.trim().toLowerCase()).filter(Boolean)
    : [];
  const normalizedKeywords = Array.isArray(input.keywordsAny)
    ? input.keywordsAny.map((k) => `%${k.trim()}%`).filter((k) => k.length > 2)
    : [];

  if (input.matchMode === 'provider_or_keywords' && (normalizedIncludeProviders.length > 0 || normalizedKeywords.length > 0)) {
    const orParts: string[] = [];
    if (normalizedIncludeProviders.length > 0) {
      params.push(normalizedIncludeProviders);
      orParts.push(`LOWER(provider) = ANY($${params.length}::text[])`);
    }
    if (normalizedKeywords.length > 0) {
      params.push(normalizedKeywords);
      const kwIdx = params.length;
      orParts.push(
        `(title ILIKE ANY($${kwIdx}::text[]) OR description ILIKE ANY($${kwIdx}::text[]) OR EXISTS (SELECT 1 FROM unnest(genres) AS g WHERE g ILIKE ANY($${kwIdx}::text[])))`
      );
    }
    if (orParts.length > 0) {
      conditions.push(`(${orParts.join(' OR ')})`);
    }
  } else {
    if (normalizedIncludeProviders.length > 0) {
      params.push(normalizedIncludeProviders);
      conditions.push(`LOWER(provider) = ANY($${params.length}::text[])`);
    }
    if (normalizedKeywords.length > 0 && !input.genre) {
      params.push(normalizedKeywords);
      const kwIdx = params.length;
      conditions.push(
        `(title ILIKE ANY($${kwIdx}::text[]) OR description ILIKE ANY($${kwIdx}::text[]) OR EXISTS (SELECT 1 FROM unnest(genres) AS g WHERE g ILIKE ANY($${kwIdx}::text[])))`
      );
    }
  }

  if (input.requireSynopsis) {
    conditions.push(
      `LENGTH(COALESCE(TRIM(description), '')) >= 28 AND COALESCE(description, '') !~* '^(Watch free .+ in vertical HD theater mode|Tonton gratis .+ dalam mode teater HD vertikal)'`
    );
  }

  if (input.status && input.status !== 'all') {
    params.push(input.status);
    conditions.push(`LOWER(status) = LOWER($${params.length})`);
  }

  if (input.genre && input.genre !== 'All' && input.genre !== 'all') {
    const gPattern = `%${input.genre.trim()}%`;
    params.push(gPattern);
    const idx = params.length;
    if (normalizedKeywords.length > 0) {
      params.push(normalizedKeywords);
      const kwIdx = params.length;
      conditions.push(
        `(EXISTS (SELECT 1 FROM unnest(genres) AS g WHERE g ILIKE $${idx} OR g ILIKE ANY($${kwIdx}::text[])) OR title ILIKE $${idx} OR description ILIKE $${idx} OR title ILIKE ANY($${kwIdx}::text[]) OR description ILIKE ANY($${kwIdx}::text[]))`
      );
    } else {
      conditions.push(
        `(EXISTS (SELECT 1 FROM unnest(genres) AS g WHERE g ILIKE $${idx}) OR title ILIKE $${idx} OR description ILIKE $${idx})`
      );
    }
  }

  if (input.q && input.q.trim()) {
    const qPattern = `%${input.q.trim()}%`;
    params.push(qPattern);
    const idx = params.length;
    conditions.push(
      `(title ILIKE $${idx} OR description ILIKE $${idx} OR EXISTS (SELECT 1 FROM unnest(genres) AS g WHERE g ILIKE $${idx}))`
    );
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const orderBy =
    input.sort === 'rating'
      ? `ORDER BY rating DESC, (CASE WHEN LOWER(status) = 'completed' THEN 1 ELSE 0 END) DESC, chapter_count DESC, (CASE WHEN LENGTH(COALESCE(description, '')) >= 28 THEN 1 ELSE 0 END) DESC, popularity_score DESC, title ASC`
      : input.sort === 'newest'
      ? `ORDER BY COALESCE(NULLIF(drama_json->>'updateTime',''), NULLIF(drama_json->>'publishTime',''), NULLIF(drama_json->>'releaseTime',''), to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) DESC, (CASE WHEN LOWER(status) = 'ongoing' THEN 1 ELSE 0 END) DESC, updated_at DESC, chapter_count ASC, popularity_score DESC`
      : `ORDER BY popularity_score DESC, rating DESC, chapter_count DESC, updated_at DESC`;

  const safeLimit = Math.min(120, Math.max(1, Math.floor(input.limit || 24)));
  const safeOffset = Math.max(0, Math.floor(input.offset || 0));

  params.push(safeLimit);
  const limitIdx = params.length;
  params.push(safeOffset);
  const offsetIdx = params.length;

  const res = await dbQuery<{
    drama_json: Record<string, unknown>;
    slug: string;
    status: string;
    rating: string | number;
    popularity_score: string | number;
    updated_at: string | Date;
    total_count: string;
  }>(
    `SELECT drama_json, slug, status, rating, popularity_score, updated_at, COUNT(*) OVER()::text AS total_count
     FROM drama_catalog
     ${whereClause}
     ${orderBy}
     LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    params
  );

  if (!res || res.rows.length === 0) {
    return { items: [], total: 0 };
  }

  const total = Number(res.rows[0].total_count) || res.rows.length;
  return {
    items: res.rows.map((r) => {
      const json = r.drama_json || {};
      const title = String(
        json.title ?? json.bookName ?? json.name ?? json.dramaName ?? ''
      ).trim();
      const provider = String(json.provider ?? '').trim();
      const bookId = String(json.bookId ?? json.id ?? '').trim();
      const canonicalSlug = resolveCanonicalDramaSlug({
        title,
        slug: r.slug,
        bookId,
        provider,
      });
      const numericRating = Number(r.rating);
      const numericPopularity = Number(r.popularity_score);
      const parsedUpdatedAt = r.updated_at ? new Date(r.updated_at).getTime() : NaN;
      return {
        ...json,
        slug: canonicalSlug,
        status: r.status,
        ...(Number.isFinite(numericPopularity) && numericPopularity > 0
          ? { popularityScore: numericPopularity }
          : {}),
        ...(Number.isFinite(parsedUpdatedAt) && parsedUpdatedAt > 0 && !json.updatedAt
          ? { updatedAt: parsedUpdatedAt }
          : {}),
        ...(Number.isFinite(numericRating) && numericRating > 0
          ? { rating: numericRating }
          : {}),
      };
    }),
    total,
  };
}

export interface SitemapCatalogDbRow {
  slug: string;
  dramaId: string;
  provider: string;
  title: string;
  description: string;
  cover: string;
  chapterCount: number;
  genres: string[];
  updatedAt: number;
}

export async function listCatalogForSitemapResultFromDb(
  limit = 500000,
  options?: { strict?: boolean }
): Promise<{
  ok: boolean;
  rows: SitemapCatalogDbRow[];
}> {
  const safeLimit = Math.min(1_000_000, Math.max(1, Math.floor(limit)));
  const sql = `SELECT slug, drama_id, provider, title, description, cover, chapter_count, genres, updated_at,
            COALESCE(
              NULLIF(drama_json->>'updateTime', ''),
              NULLIF(drama_json->>'updatedAt', ''),
              NULLIF(drama_json->>'update_time', ''),
              NULLIF(drama_json->>'updated_at', ''),
              NULLIF(drama_json->>'publishTime', ''),
              NULLIF(drama_json->>'publishedAt', ''),
              NULLIF(drama_json->>'shelfTime', ''),
              NULLIF(drama_json->>'releaseTime', ''),
              NULLIF(drama_json->>'createTime', ''),
              NULLIF(drama_json->>'createdAt', '')
            ) AS drama_json_ts
     FROM drama_catalog
     WHERE UPPER(provider) NOT IN ('LK21', 'LOOKSERIES')
       AND COALESCE(TRIM(slug), '') <> ''
       AND COALESCE(TRIM(drama_id), '') <> ''
       AND COALESCE(TRIM(title), '') <> ''
       AND COALESCE(chapter_count, 0) >= 1
       AND (COALESCE(TRIM(cover), '') <> '' OR COALESCE(TRIM(description), '') <> '')
     ORDER BY popularity_score DESC, updated_at DESC
     LIMIT $1`;
  type CatalogQueryRow = {
    slug: string;
    drama_id: string;
    provider: string;
    title: string;
    description: string;
    cover: string;
    chapter_count: number;
    genres: string[];
    drama_json?: Record<string, unknown> | null;
    drama_json_ts?: string | null;
    updated_at: Date;
  };
  const res = options?.strict
    ? await dbQueryStrict<CatalogQueryRow>(sql, [safeLimit], 'listCatalogForSitemapFromDb')
    : await dbQuery<CatalogQueryRow>(sql, [safeLimit]);
  if (!res) return { ok: false, rows: [] };
  const invalidSlugs = new Set(['watch-drama', 'series', 'drama', 'short-drama', 'unknown', 'null', 'undefined']);
  const parseCandidateTs = (raw: unknown): number | null => {
    if (raw === null || raw === undefined || raw === '') return null;
    const num = typeof raw === 'number' ? raw : /^\d{10,13}$/.test(String(raw).trim()) ? Number(raw) : NaN;
    const ms = Number.isFinite(num) && num > 0 ? (num < 1e11 ? num * 1000 : num) : Date.parse(String(raw));
    if (!Number.isFinite(ms)) return null;
    const yr = new Date(ms).getUTCFullYear();
    return yr >= 2020 && yr <= 2100 ? ms : null;
  };
  const resolveCatalogTimestamp = (
    dramaJsonTs: unknown,
    dramaJson: Record<string, unknown> | null | undefined,
    updatedAtVal: unknown
  ): number => {
    const dbMs =
      updatedAtVal instanceof Date
        ? updatedAtVal.getTime()
        : typeof updatedAtVal === 'number' && Number.isFinite(updatedAtVal)
        ? updatedAtVal
        : typeof updatedAtVal === 'string' && !Number.isNaN(Date.parse(updatedAtVal))
        ? Date.parse(updatedAtVal)
        : 0;
    const scalarTs = parseCandidateTs(dramaJsonTs);
    if (scalarTs !== null) return dbMs > 0 ? Math.max(scalarTs, dbMs) : scalarTs;
    if (dramaJson && typeof dramaJson === 'object') {
      for (const key of [
        'updateTime',
        'updatedAt',
        'update_time',
        'updated_at',
        'publishTime',
        'publishedAt',
        'shelfTime',
        'releaseTime',
        'createTime',
        'createdAt',
      ]) {
        const parsed = parseCandidateTs(dramaJson[key]);
        if (parsed !== null) return Math.max(parsed, dbMs);
      }
    }
    return dbMs;
  };
  const rows = res.rows
    .filter((r) => {
      const s = String(r.slug || '').trim().toLowerCase();
      const t = String(r.title || '').trim();
      return Boolean(s && t && !invalidSlugs.has(s));
    })
    .map((r) => ({
      slug: resolveCanonicalDramaSlug({
        title: r.title,
        slug: r.slug,
        bookId: r.drama_id,
        provider: r.provider,
      }),
      dramaId: r.drama_id,
      provider: r.provider,
      title: r.title,
      description: r.description || '',
      cover: r.cover || '',
      chapterCount: Number(r.chapter_count) || 1,
      genres: Array.isArray(r.genres) ? r.genres : [],
      updatedAt: resolveCatalogTimestamp(r.drama_json_ts, r.drama_json, r.updated_at),
    }));
  return { ok: true, rows };
}

export async function listCatalogForSitemapFromDb(
  limit = 2000,
  options?: { strict?: boolean }
): Promise<SitemapCatalogDbRow[]> {
  const { rows } = await listCatalogForSitemapResultFromDb(limit, options);
  return rows;
}

// --- Real-Time Trending & Hot Today Badge Stats (from video_stats) ---

export interface LiveDramaBadgeStat {
  dailyViews: number;
  totalViews: number;
  likesCount: number;
  commentsCount: number;
  trendBadge?: 'HOT' | 'TRENDING';
}

export async function getTrendingStatsMapFromDb(
  limit = 200
): Promise<Record<string, LiveDramaBadgeStat>> {
  const wibDate = getJakartaDateKey();
  const safeLimit = Math.min(500, Math.max(10, limit));
  const activePool = getPool();
  if (!activePool || !(await ensureDatabaseReady()) || !dbAvailable) {
    const store = loadVideoStatsFallbackStore();
    const sorted = Object.values(store)
      .filter((e) => (Number(e.totalViews) || 0) > 0)
      .sort((a, b) => {
        const totDiff = (Number(b.totalViews) || 0) - (Number(a.totalViews) || 0);
        if (totDiff !== 0) return totDiff;
        return (
          Number(b.dailyViewsByDate?.[wibDate] ?? 0) -
          Number(a.dailyViewsByDate?.[wibDate] ?? 0)
        );
      })
      .slice(0, safeLimit);

    const fallbackMap: Record<string, LiveDramaBadgeStat> = {};
    sorted.forEach((entry, index) => {
      const dailyViews = Number(entry.dailyViewsByDate?.[wibDate] ?? 0);
      const totalViews = Number(entry.totalViews) || 0;
      const key = `${entry.provider}:${entry.dramaId}`;
      let trendBadge: 'HOT' | 'TRENDING' | undefined;
      if (dailyViews > 0 && index < 12) {
        trendBadge = 'HOT';
      } else if (totalViews > 0 && index < 36) {
        trendBadge = 'TRENDING';
      }
      fallbackMap[key] = {
        dailyViews,
        totalViews,
        likesCount: 0,
        commentsCount: 0,
        trendBadge,
      };
    });
    return fallbackMap;
  }

  const res = await dbQuery<{
    drama_id: string;
    provider: string;
    daily_views: string;
    total_views: string;
    likes_count: string;
    comments_count: string;
  }>(
    `SELECT
       drama_id,
       provider,
       COALESCE(SUM(CASE WHEN stat_date = $2::date THEN daily_views ELSE 0 END), 0)::text AS daily_views,
       COALESCE(SUM(total_views), 0)::text AS total_views,
       COALESCE(MAX(likes_count), 0)::text AS likes_count,
       COALESCE(SUM(comments_count), 0)::text AS comments_count
     FROM video_stats
     WHERE episode_number = 0
     GROUP BY drama_id, provider
     HAVING COALESCE(SUM(total_views), 0) > 0
        OR COALESCE(SUM(CASE WHEN stat_date = $2::date THEN daily_views ELSE 0 END), 0) > 0
        OR COALESCE(MAX(likes_count), 0) > 0
     ORDER BY
       COALESCE(SUM(total_views), 0) DESC,
       COALESCE(SUM(CASE WHEN stat_date = $2::date THEN daily_views ELSE 0 END), 0) DESC
     LIMIT $1`,
    [safeLimit, wibDate]
  );

  const map: Record<string, LiveDramaBadgeStat> = {};
  if (!res || res.rows.length === 0) return map;

  res.rows.forEach((row, index) => {
    const dailyViews = Number(row.daily_views) || 0;
    const totalViews = Number(row.total_views) || 0;
    const likesCount = Number(row.likes_count) || 0;
    const commentsCount = Number(row.comments_count) || 0;
    const key = `${row.provider}:${row.drama_id}`;

    let trendBadge: 'HOT' | 'TRENDING' | undefined;
    if (dailyViews > 0 && index < 12) {
      trendBadge = 'HOT';
    } else if (totalViews > 0 && index < 36) {
      trendBadge = 'TRENDING';
    }

    map[key] = {
      dailyViews,
      totalViews,
      likesCount,
      commentsCount,
      trendBadge,
    };
  });

  return map;
}

export async function updateCatalogEpisodeCountIfHigherInDb(
  dramaId: string,
  provider: string,
  episodeCount: number
): Promise<{ slug: string; chapterCount: number; increased: boolean } | null> {
  const safeEp = Math.max(1, Math.floor(episodeCount));
  const prevRes = await dbQuery<{ slug: string; chapter_count: number }>(
    `SELECT slug, chapter_count FROM drama_catalog WHERE drama_id = $1 AND provider = $2 LIMIT 1`,
    [dramaId, provider]
  );
  const prev = prevRes?.rows[0];
  if (!prev) return null;
  if (safeEp <= Number(prev.chapter_count)) {
    return {
      slug: prev.slug,
      chapterCount: Number(prev.chapter_count),
      increased: false,
    };
  }
  await dbQuery(
    `UPDATE drama_catalog
     SET chapter_count = $3,
         drama_json = jsonb_set(drama_json, '{chapterCount}', to_jsonb($3::int), true),
         updated_at = NOW()
     WHERE drama_id = $1 AND provider = $2`,
    [dramaId, provider, safeEp]
  );
  bumpSitemapCatalogVersion();
  return { slug: prev.slug, chapterCount: safeEp, increased: true };
}

// --- Google Indexing API Audit & Deduplication Log ---

export async function getRecentlyPingedUrlsFromDb(
  urls: string[],
  windowMs: number
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!urls || urls.length === 0) return out;
  const cutoffIso = new Date(Date.now() - windowMs).toISOString();
  const res = await dbQuery<{ url: string; last_pinged_at: Date }>(
    `SELECT url, last_pinged_at
     FROM seo_indexing_log
     WHERE url = ANY($1::text[])
       AND status = 'submitted'
       AND last_pinged_at >= $2::timestamptz`,
    [urls, cutoffIso]
  );
  if (!res) return out;
  for (const row of res.rows) {
    out.set(
      row.url,
      row.last_pinged_at instanceof Date ? row.last_pinged_at.getTime() : Date.now()
    );
  }
  return out;
}

export async function upsertSeoIndexingLogInDb(input: {
  url: string;
  entityType: string;
  entityId: string;
  provider: string;
  action: string;
  status: string;
  responseCode: number;
  responseBody: string;
}): Promise<void> {
  await dbQuery(
    `INSERT INTO seo_indexing_log (
       url, entity_type, entity_id, provider, action, status, response_code, response_body, last_pinged_at, created_at
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW())
     ON CONFLICT (url) DO UPDATE SET
       entity_type = EXCLUDED.entity_type,
       entity_id = EXCLUDED.entity_id,
       provider = EXCLUDED.provider,
       action = EXCLUDED.action,
       status = EXCLUDED.status,
       response_code = EXCLUDED.response_code,
       response_body = EXCLUDED.response_body,
       last_pinged_at = NOW()`,
    [
      input.url.slice(0, 1000),
      input.entityType.slice(0, 32),
      input.entityId.slice(0, 128),
      input.provider.slice(0, 64),
      input.action.slice(0, 32),
      input.status.slice(0, 32),
      Math.floor(input.responseCode || 0),
      input.responseBody.slice(0, 800),
    ]
  ).catch(() => {});
}

export async function getSeoIndexingSummaryFromDb(limit = 25): Promise<{
  counts: { submitted: number; queued: number; error: number; total: number };
  recentLogs: Array<{
    url: string;
    entityType: string;
    entityId: string;
    provider: string;
    status: string;
    responseCode: number;
    responseBody: string;
    lastPingedAt: number;
  }>;
}> {
  const [countsRes, logsRes] = await Promise.all([
    dbQuery<{ status: string; cnt: string }>(
      `SELECT status, COUNT(*)::text AS cnt FROM seo_indexing_log GROUP BY status`
    ),
    dbQuery<{
      url: string;
      entity_type: string;
      entity_id: string;
      provider: string;
      status: string;
      response_code: number;
      response_body: string;
      last_pinged_at: Date;
    }>(
      `SELECT url, entity_type, entity_id, provider, status, response_code, response_body, last_pinged_at
       FROM seo_indexing_log
       ORDER BY last_pinged_at DESC
       LIMIT $1`,
      [Math.min(100, Math.max(1, limit))]
    ),
  ]);

  let submitted = 0;
  let queued = 0;
  let error = 0;
  for (const row of countsRes?.rows ?? []) {
    const c = Number(row.cnt) || 0;
    if (row.status === 'submitted') submitted += c;
    else if (row.status === 'error') error += c;
    else queued += c;
  }

  return {
    counts: {
      submitted,
      queued,
      error,
      total: submitted + queued + error,
    },
    recentLogs: (logsRes?.rows ?? []).map((r) => ({
      url: r.url,
      entityType: r.entity_type,
      entityId: r.entity_id,
      provider: r.provider,
      status: r.status,
      responseCode: Number(r.response_code) || 0,
      responseBody: r.response_body,
      lastPingedAt:
        r.last_pinged_at instanceof Date ? r.last_pinged_at.getTime() : Date.now(),
    })),
  };
}

// --- LK21 Dedicated Movies Database Layer (PostgreSQL) ---

export interface MovieUpsertInput {
  slug: string;
  movieId: string;
  title: string;
  cover?: string;
  coverHz?: string;
  poster?: string;
  synopsis?: string;
  year?: string;
  area?: string;
  director?: string;
  actors?: string[];
  genres?: string[];
  rating?: string;
  quality?: string;
  badge?: string;
  movieType?: string;
  updateInfo?: string;
  providers?: Array<{ name: string; url: string }>;
  recommendations?: Array<Record<string, unknown>>;
  movieJson?: Record<string, unknown>;
  popularityScore?: number;
  isAvailable?: boolean;
  detailVerified?: boolean;
}

const unavailableMovieSlugs = new Set<string>();
const verifiedMovieSlugs = new Set<string>();

const unavailableDramaKeys = new Set<string>();
const deletedDramaKeys = new Set<string>();

function buildDramaAvailabilityKeys(
  opts: {
    slug?: string | null;
    dramaId?: string | null;
    provider?: string | null;
  },
  forLookup = false
): string[] {
  const keys: string[] = [];
  const cleanSlug = (opts.slug || '').trim().toLowerCase();
  const cleanId = (opts.dramaId || '').trim();
  const cleanProv = (opts.provider || '').trim().toLowerCase();
  if (cleanSlug) {
    if (cleanProv) {
      keys.push(`slug:${cleanProv}:${cleanSlug}`);
      if (forLookup) {
        keys.push(`slug:${cleanSlug}`);
      }
    } else {
      keys.push(`slug:${cleanSlug}`);
    }
  }
  if (cleanId) {
    if (cleanProv) {
      keys.push(`id:${cleanProv}:${cleanId}`);
      if (forLookup) {
        keys.push(`id:*:${cleanId}`);
      }
    } else {
      keys.push(`id:*:${cleanId}`);
    }
  }
  return keys;
}

export function isDramaMarkedUnavailable(opts: {
  slug?: string | null;
  dramaId?: string | null;
  provider?: string | null;
}): boolean {
  if (unavailableDramaKeys.size === 0) return false;
  for (const key of buildDramaAvailabilityKeys(opts, true)) {
    if (unavailableDramaKeys.has(key)) return true;
  }
  return false;
}

export function isDramaMarkedDeleted(opts: {
  slug?: string | null;
  dramaId?: string | null;
  provider?: string | null;
}): boolean {
  if (deletedDramaKeys.size === 0) return false;
  for (const key of buildDramaAvailabilityKeys(opts, true)) {
    if (deletedDramaKeys.has(key)) return true;
  }
  return false;
}

export function markDramaAvailability(input: {
  slug?: string | null;
  dramaId?: string | null;
  provider?: string | null;
  available: boolean;
  deleted?: boolean;
}): void {
  const writeKeys = buildDramaAvailabilityKeys(input, false);
  if (writeKeys.length === 0) return;
  let changed = false;
  if (input.available) {
    for (const k of buildDramaAvailabilityKeys(input, true)) {
      if (unavailableDramaKeys.delete(k)) changed = true;
      if (deletedDramaKeys.delete(k)) changed = true;
    }
  } else {
    for (const k of writeKeys) {
      if (!unavailableDramaKeys.has(k)) {
        unavailableDramaKeys.add(k);
        changed = true;
      }
      if (input.deleted && !deletedDramaKeys.has(k)) {
        deletedDramaKeys.add(k);
        changed = true;
      }
    }
    const cleanSlug = (input.slug || '').trim().toLowerCase();
    if (cleanSlug) {
      clearPublicSsrPageCache(cleanSlug);
    }
  }
  if (changed) {
    bumpSitemapCatalogVersion();
  }
}

export async function removeDramaFromCatalogInDb(input: {
  dramaId?: string;
  provider?: string;
  slug?: string;
}): Promise<{ deletedCount: number; deletedSlugs: string[] }> {
  const cleanSlug = (input.slug || '').trim().toLowerCase();
  const cleanId = (input.dramaId || '').trim();
  const cleanProvider = (input.provider || '').trim();
  const deletedSlugs: string[] = cleanSlug ? [cleanSlug] : [];
  let deletedCount = 0;

  if (!cleanSlug && !cleanId) {
    return { deletedCount: 0, deletedSlugs: [] };
  }

  const activePool = getPool();
  if (activePool && (dbAvailable || testPoolOverride)) {
    try {
      let res: QueryResult<{ drama_id: string; provider: string; slug: string }> | null = null;
      if (cleanId && cleanProvider) {
        res = await activePool.query<{ drama_id: string; provider: string; slug: string }>(
          `DELETE FROM drama_catalog
           WHERE drama_id = $1 AND LOWER(provider) = LOWER($2)
           RETURNING drama_id, provider, slug`,
          [cleanId, cleanProvider]
        );
      } else if (cleanSlug && cleanProvider) {
        res = await activePool.query<{ drama_id: string; provider: string; slug: string }>(
          `DELETE FROM drama_catalog
           WHERE LOWER(slug) = $1 AND LOWER(provider) = LOWER($2)
           RETURNING drama_id, provider, slug`,
          [cleanSlug, cleanProvider]
        );
      } else if (cleanSlug) {
        res = await activePool.query<{ drama_id: string; provider: string; slug: string }>(
          `DELETE FROM drama_catalog
           WHERE LOWER(slug) = $1
           RETURNING drama_id, provider, slug`,
          [cleanSlug]
        );
      } else if (cleanId) {
        res = await activePool.query<{ drama_id: string; provider: string; slug: string }>(
          `DELETE FROM drama_catalog
           WHERE drama_id = $1
           RETURNING drama_id, provider, slug`,
          [cleanId]
        );
      }
      if (res && res.rows.length > 0) {
        deletedCount = res.rows.length;
        for (const row of res.rows) {
          const rowSlug = String(row.slug || '').trim().toLowerCase();
          if (rowSlug && !deletedSlugs.includes(rowSlug)) {
            deletedSlugs.push(rowSlug);
          }
          markDramaAvailability({
            dramaId: row.drama_id,
            provider: row.provider,
            slug: rowSlug,
            available: false,
            deleted: true,
          });
        }
      }
    } catch {
      // Non-fatal DB deletion
    }
  }

  markDramaAvailability({
    dramaId: cleanId || undefined,
    provider: cleanProvider || undefined,
    slug: cleanSlug || undefined,
    available: false,
    deleted: true,
  });
  bumpSitemapCatalogVersion();
  clearPublicSsrPageCache(cleanSlug || cleanId || undefined);

  return { deletedCount, deletedSlugs };
}

export function isMovieMarkedUnavailable(slug: string | undefined | null): boolean {
  const clean = (slug || '').trim().toLowerCase();
  return clean ? unavailableMovieSlugs.has(clean) : false;
}

export function markMovieAvailability(
  slug: string,
  available: boolean,
  detailVerified = false
): void {
  const clean = (slug || '').trim().toLowerCase();
  if (!clean) return;
  if (available) {
    unavailableMovieSlugs.delete(clean);
    if (detailVerified) {
      verifiedMovieSlugs.add(clean);
    }
  } else {
    unavailableMovieSlugs.add(clean);
    verifiedMovieSlugs.delete(clean);
    clearPublicSsrPageCache(clean);
  }
  bumpSitemapCatalogVersion();
}

export async function markMovieAvailabilityInDb(
  slug: string,
  available: boolean,
  detailVerified = true
): Promise<void> {
  const clean = (slug || '').trim().toLowerCase().slice(0, 180);
  if (!clean) return;
  markMovieAvailability(clean, available, detailVerified);

  const activePool = getPool();
  if (!activePool || !dbAvailable || testPoolOverride) return;

  try {
    await activePool.query(
      `UPDATE movies
       SET is_available = $2,
           detail_verified = $3,
           updated_at = NOW()
       WHERE slug = $1`,
      [clean, available, detailVerified]
    );
    if (!available) {
      await activePool.query(
        `DELETE FROM lk21_cache
         WHERE cache_key = $1 OR cache_key = $2`,
        [`lk21:detail:${clean}`, `lookseries:detail:${clean}`]
      );
      bumpSitemapCatalogVersion();
    }
  } catch {
    // Non-fatal DB update
  }
}

export interface MovieEpisodeUpsertInput {
  slug: string;
  episodeNumber: number;
  vid: string;
  title: string;
  episodeLabel: string;
  streamUrl?: string;
  rawUrl?: string;
  streamType?: string;
  subtitles?: Array<Record<string, unknown>>;
  episodeJson?: Record<string, unknown>;
}

export async function getLk21CacheFromDb(cacheKey: string): Promise<{
  payload: unknown;
  updatedAt: number;
  expiresAt: number;
} | null> {
  const res = await dbQuery<{
    payload_json: unknown;
    updated_at: string | number;
    expires_at: string | number;
  }>(
    `SELECT payload_json, updated_at, expires_at
     FROM lk21_cache
     WHERE cache_key = $1
     LIMIT 1`,
    [cacheKey]
  );
  const row = res?.rows[0];
  if (!row || row.payload_json === undefined || row.payload_json === null) {
    return null;
  }
  const payload =
    typeof row.payload_json === 'string'
      ? JSON.parse(row.payload_json)
      : row.payload_json;
  return {
    payload,
    updatedAt: Number(row.updated_at) || Date.now(),
    expiresAt: Number(row.expires_at) || 0,
  };
}

export async function setLk21CacheInDb(
  cacheKey: string,
  endpoint: string,
  payload: unknown,
  ttlMs: number
): Promise<void> {
  const now = Date.now();
  const expiresAt = now + ttlMs;
  await dbQuery(
    `INSERT INTO lk21_cache (cache_key, endpoint, payload_json, updated_at, expires_at)
     VALUES ($1, $2, $3::jsonb, $4, $5)
     ON CONFLICT (cache_key) DO UPDATE SET
       endpoint = EXCLUDED.endpoint,
       payload_json = EXCLUDED.payload_json,
       updated_at = EXCLUDED.updated_at,
       expires_at = EXCLUDED.expires_at`,
    [cacheKey.slice(0, 256), endpoint.slice(0, 64), JSON.stringify(payload), now, expiresAt]
  ).catch(() => {});
}

export async function upsertMoviesBatchInDb(
  items: MovieUpsertInput[]
): Promise<Array<{ slug: string; title: string; movieId: string }>> {
  if (!items || items.length === 0) return [];
  const activePool = getPool();
  if (!activePool) return [];
  await ensureDatabaseReady();
  if (!dbAvailable) return [];

  const newlyInserted: Array<{ slug: string; title: string; movieId: string }> = [];
  let moviesTouched = false;

  for (const item of items) {
    const cleanSlug = (item.slug || '').trim().toLowerCase().slice(0, 180);
    if (!cleanSlug || !item.title) continue;
    const isDetailVerified = Boolean(item.detailVerified);
    const isAvailable = item.isAvailable !== false;
    const hasImage = Boolean(
      (item.cover || '').trim() ||
        (item.coverHz || '').trim() ||
        (item.poster || '').trim()
    );
    if (!hasImage && !isDetailVerified) continue;
    if (unavailableMovieSlugs.has(cleanSlug) && !(isDetailVerified && isAvailable)) {
      continue;
    }
    try {
      const existing = await activePool.query<{ slug: string }>(
        `SELECT slug FROM movies WHERE slug = $1 LIMIT 1`,
        [cleanSlug]
      );
      const isNew = existing.rows.length === 0;

      await activePool.query(
        `INSERT INTO movies (
           slug, movie_id, title, cover, cover_hz, poster, synopsis, year, area, director,
           actors, genres, rating, quality, badge, movie_type, update_info,
           providers_json, recommendations_json, movie_json, popularity_score,
           is_available, detail_verified, updated_at
         )
         VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
           $11::text[], $12::text[], $13, $14, $15, $16, $17,
           $18::jsonb, $19::jsonb, $20::jsonb, $21,
           $22, $23, NOW()
         )
         ON CONFLICT (slug) DO UPDATE SET
           movie_id = COALESCE(NULLIF(EXCLUDED.movie_id, ''), movies.movie_id),
           title = COALESCE(NULLIF(EXCLUDED.title, ''), movies.title),
           cover = CASE WHEN EXCLUDED.cover <> '' THEN EXCLUDED.cover ELSE movies.cover END,
           cover_hz = CASE WHEN EXCLUDED.cover_hz <> '' THEN EXCLUDED.cover_hz ELSE movies.cover_hz END,
           poster = CASE WHEN EXCLUDED.poster <> '' THEN EXCLUDED.poster ELSE movies.poster END,
           synopsis = CASE WHEN EXCLUDED.synopsis <> '' THEN EXCLUDED.synopsis ELSE movies.synopsis END,
           year = CASE WHEN EXCLUDED.year <> '' THEN EXCLUDED.year ELSE movies.year END,
           area = CASE WHEN EXCLUDED.area <> '' THEN EXCLUDED.area ELSE movies.area END,
           director = CASE WHEN EXCLUDED.director <> '' THEN EXCLUDED.director ELSE movies.director END,
           actors = CASE WHEN array_length(EXCLUDED.actors, 1) > 0 THEN EXCLUDED.actors ELSE movies.actors END,
           genres = CASE WHEN array_length(EXCLUDED.genres, 1) > 0 THEN EXCLUDED.genres ELSE movies.genres END,
           rating = CASE WHEN EXCLUDED.rating <> '' THEN EXCLUDED.rating ELSE movies.rating END,
           quality = CASE WHEN EXCLUDED.quality <> '' THEN EXCLUDED.quality ELSE movies.quality END,
           badge = CASE WHEN EXCLUDED.badge <> '' THEN EXCLUDED.badge ELSE movies.badge END,
           movie_type = CASE WHEN EXCLUDED.movie_type <> '' THEN EXCLUDED.movie_type ELSE movies.movie_type END,
           update_info = CASE WHEN EXCLUDED.update_info <> '' THEN EXCLUDED.update_info ELSE movies.update_info END,
           providers_json = CASE WHEN EXCLUDED.providers_json <> '[]'::jsonb THEN EXCLUDED.providers_json ELSE movies.providers_json END,
           recommendations_json = CASE WHEN EXCLUDED.recommendations_json <> '[]'::jsonb THEN EXCLUDED.recommendations_json ELSE movies.recommendations_json END,
           movie_json = movies.movie_json || EXCLUDED.movie_json,
           popularity_score = GREATEST(movies.popularity_score, EXCLUDED.popularity_score),
           is_available = CASE WHEN EXCLUDED.detail_verified = TRUE THEN EXCLUDED.is_available ELSE movies.is_available END,
           detail_verified = movies.detail_verified OR EXCLUDED.detail_verified,
           updated_at = NOW()`,
        [
          cleanSlug,
          (item.movieId || cleanSlug).slice(0, 180),
          item.title.slice(0, 240),
          (item.cover || '').slice(0, 1000),
          (item.coverHz || item.cover || '').slice(0, 1000),
          (item.poster || item.cover || '').slice(0, 1000),
          (item.synopsis || '').slice(0, 4000),
          (item.year || '').slice(0, 16),
          (item.area || '').slice(0, 120),
          (item.director || '').slice(0, 240),
          (item.actors || []).slice(0, 24),
          (item.genres || []).slice(0, 12),
          (item.rating || '').slice(0, 16),
          (item.quality || '').slice(0, 48),
          (item.badge || '').slice(0, 48),
          (item.movieType || 'movie').slice(0, 32),
          (item.updateInfo || '').slice(0, 160),
          JSON.stringify(item.providers || []),
          JSON.stringify(item.recommendations || []),
          JSON.stringify(item.movieJson || {}),
          Math.max(0, Math.floor(item.popularityScore || 0)),
          isAvailable,
          isDetailVerified,
        ]
      );

      moviesTouched = true;
      if (isNew) {
        newlyInserted.push({
          slug: cleanSlug,
          title: item.title,
          movieId: item.movieId || cleanSlug,
        });
      }
    } catch {
      // Skip malformed row gracefully
    }
  }

  if (moviesTouched) {
    bumpSitemapCatalogVersion();
  }

  return newlyInserted;
}

export async function getMovieBySlugFromDb(slug: string): Promise<{
  slug: string;
  movieId: string;
  title: string;
  cover: string;
  coverHz: string;
  poster: string;
  synopsis: string;
  year: string;
  area: string;
  director: string;
  actors: string[];
  genres: string[];
  rating: string;
  quality: string;
  badge: string;
  movieType: string;
  updateInfo: string;
  providers: Array<{ name: string; url: string }>;
  recommendations: Array<Record<string, unknown>>;
  movieJson: Record<string, unknown>;
  updatedAt: number;
} | null> {
  const clean = slug.trim().toLowerCase();
  if (!clean || isMovieMarkedUnavailable(clean)) return null;
  const res = await dbQuery<{
    slug: string;
    movie_id: string;
    title: string;
    cover: string;
    cover_hz: string;
    poster: string;
    synopsis: string;
    year: string;
    area: string;
    director: string;
    actors: string[];
    genres: string[];
    rating: string;
    quality: string;
    badge: string;
    movie_type: string;
    update_info: string;
    providers_json: Array<{ name: string; url: string }>;
    recommendations_json: Array<Record<string, unknown>>;
    movie_json: Record<string, unknown>;
    updated_at: Date;
  }>(
    `SELECT slug, movie_id, title, cover, cover_hz, poster, synopsis, year, area, director,
            actors, genres, rating, quality, badge, movie_type, update_info,
            providers_json, recommendations_json, movie_json, updated_at
     FROM movies
     WHERE slug = $1 AND is_available = TRUE
     LIMIT 1`,
    [clean]
  );
  const row = res?.rows[0];
  if (!row) return null;
  return {
    slug: row.slug,
    movieId: row.movie_id,
    title: row.title,
    cover: row.cover,
    coverHz: row.cover_hz,
    poster: row.poster,
    synopsis: row.synopsis,
    year: row.year,
    area: row.area,
    director: row.director,
    actors: Array.isArray(row.actors) ? row.actors : [],
    genres: Array.isArray(row.genres) ? row.genres : [],
    rating: row.rating,
    quality: row.quality,
    badge: row.badge,
    movieType: row.movie_type,
    updateInfo: row.update_info,
    providers: Array.isArray(row.providers_json) ? row.providers_json : [],
    recommendations: Array.isArray(row.recommendations_json)
      ? row.recommendations_json
      : [],
    movieJson: row.movie_json || {},
    updatedAt: row.updated_at instanceof Date ? row.updated_at.getTime() : Date.now(),
  };
}

export async function upsertMovieEpisodesInDb(
  episodes: MovieEpisodeUpsertInput[]
): Promise<void> {
  if (!episodes || episodes.length === 0) return;
  for (const ep of episodes) {
    const cleanSlug = (ep.slug || '').trim().toLowerCase().slice(0, 180);
    const epNum = Math.max(1, Math.floor(ep.episodeNumber || 1));
    if (!cleanSlug) continue;
    await dbQuery(
      `INSERT INTO movie_episodes (
         slug, episode_number, vid, title, episode_label, stream_url, raw_url, stream_type, subtitles_json, episode_json, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, NOW())
       ON CONFLICT (slug, episode_number) DO UPDATE SET
         vid = CASE WHEN EXCLUDED.vid <> '' THEN EXCLUDED.vid ELSE movie_episodes.vid END,
         title = CASE WHEN EXCLUDED.title <> '' THEN EXCLUDED.title ELSE movie_episodes.title END,
         episode_label = CASE WHEN EXCLUDED.episode_label <> '' THEN EXCLUDED.episode_label ELSE movie_episodes.episode_label END,
         stream_url = CASE WHEN EXCLUDED.stream_url <> '' THEN EXCLUDED.stream_url ELSE movie_episodes.stream_url END,
         raw_url = CASE WHEN EXCLUDED.raw_url <> '' THEN EXCLUDED.raw_url ELSE movie_episodes.raw_url END,
         stream_type = CASE WHEN EXCLUDED.stream_type <> '' THEN EXCLUDED.stream_type ELSE movie_episodes.stream_type END,
         subtitles_json = CASE WHEN EXCLUDED.subtitles_json <> '[]'::jsonb THEN EXCLUDED.subtitles_json ELSE movie_episodes.subtitles_json END,
         episode_json = movie_episodes.episode_json || EXCLUDED.episode_json,
         updated_at = NOW()`,
      [
        cleanSlug,
        epNum,
        (ep.vid || cleanSlug).slice(0, 240),
        (ep.title || '').slice(0, 240),
        (ep.episodeLabel || `EP ${epNum}`).slice(0, 64),
        (ep.streamUrl || '').slice(0, 1500),
        (ep.rawUrl || '').slice(0, 1500),
        (ep.streamType || 'hls').slice(0, 32),
        JSON.stringify(ep.subtitles || []),
        JSON.stringify(ep.episodeJson || {}),
      ]
    ).catch(() => {});
  }
}

export async function getMovieEpisodesFromDb(slug: string): Promise<
  Array<{
    slug: string;
    episodeNumber: number;
    vid: string;
    title: string;
    episodeLabel: string;
    streamUrl: string;
    rawUrl: string;
    streamType: string;
    subtitles: Array<Record<string, unknown>>;
    updatedAt: number;
  }>
> {
  const clean = slug.trim().toLowerCase();
  if (!clean) return [];
  const res = await dbQuery<{
    slug: string;
    episode_number: number;
    vid: string;
    title: string;
    episode_label: string;
    stream_url: string;
    raw_url: string;
    stream_type: string;
    subtitles_json: Array<Record<string, unknown>>;
    updated_at: Date;
  }>(
    `SELECT slug, episode_number, vid, title, episode_label, stream_url, raw_url, stream_type, subtitles_json, updated_at
     FROM movie_episodes
     WHERE slug = $1
     ORDER BY episode_number ASC`,
    [clean]
  );
  if (!res) return [];
  return res.rows.map((r) => ({
    slug: r.slug,
    episodeNumber: Number(r.episode_number) || 1,
    vid: r.vid,
    title: r.title,
    episodeLabel: r.episode_label,
    streamUrl: r.stream_url,
    rawUrl: r.raw_url,
    streamType: r.stream_type || 'hls',
    subtitles: Array.isArray(r.subtitles_json) ? r.subtitles_json : [],
    updatedAt: r.updated_at instanceof Date ? r.updated_at.getTime() : Date.now(),
  }));
}

export async function findMovieEpisodeByVidOrSlugFromDb(
  vidOrSlug: string
): Promise<{
  slug: string;
  episodeNumber: number;
  vid: string;
  title: string;
  streamUrl: string;
  rawUrl: string;
  streamType: string;
  subtitles: Array<Record<string, unknown>>;
  updatedAt: number;
} | null> {
  const clean = vidOrSlug.trim().toLowerCase();
  if (!clean) return null;
  const res = await dbQuery<{
    slug: string;
    episode_number: number;
    vid: string;
    title: string;
    stream_url: string;
    raw_url: string;
    stream_type: string;
    subtitles_json: Array<Record<string, unknown>>;
    updated_at: Date;
  }>(
    `SELECT slug, episode_number, vid, title, stream_url, raw_url, stream_type, subtitles_json, updated_at
     FROM movie_episodes
     WHERE LOWER(vid) = $1 OR (slug = $1 AND episode_number = 1)
     LIMIT 1`,
    [clean]
  );
  const r = res?.rows[0];
  if (!r) return null;
  return {
    slug: r.slug,
    episodeNumber: Number(r.episode_number) || 1,
    vid: r.vid,
    title: r.title,
    streamUrl: r.stream_url,
    rawUrl: r.raw_url,
    streamType: r.stream_type || 'hls',
    subtitles: Array.isArray(r.subtitles_json) ? r.subtitles_json : [],
    updatedAt: r.updated_at instanceof Date ? r.updated_at.getTime() : Date.now(),
  };
}

export async function listMoviesForSitemapFromDb(
  limit = 2000,
  options?: { strict?: boolean }
): Promise<
  Array<{
    slug: string;
    title: string;
    description: string;
    cover: string;
    movieType: 'movie' | 'series';
    genres: string[];
    updatedAt: number;
  }>
> {
  const safeLimit = Math.min(1_000_000, Math.max(1, Math.floor(limit)));
  const sql = `SELECT slug, title, synopsis, cover, cover_hz, poster, movie_type, genres, updated_at
     FROM movies
     WHERE is_available = TRUE
       AND COALESCE(TRIM(slug), '') <> ''
       AND COALESCE(TRIM(title), '') <> ''
       AND (
         COALESCE(TRIM(poster), '') <> ''
         OR COALESCE(TRIM(cover), '') <> ''
         OR COALESCE(TRIM(cover_hz), '') <> ''
       )
       AND (
         detail_verified = TRUE
         OR LOWER(slug) LIKE 'ls-%'
         OR COALESCE(TRIM(director), '') <> ''
         OR COALESCE(array_length(actors, 1), 0) > 0
         OR providers_json <> '[]'::jsonb
       )
     ORDER BY detail_verified DESC, popularity_score DESC, updated_at DESC
     LIMIT $1`;
  type MovieQueryRow = {
    slug: string;
    title: string;
    synopsis?: string;
    description?: string;
    cover: string;
    cover_hz: string;
    poster: string;
    movie_type: string;
    genres: string[];
    updated_at: Date;
  };
  const res = options?.strict
    ? await dbQueryStrict<MovieQueryRow>(sql, [safeLimit], 'listMoviesForSitemapFromDb')
    : await dbQuery<MovieQueryRow>(sql, [safeLimit]);
  if (!res) return [];
  const invalidSlugs = new Set(['hd-movie', 'movie', 'unknown', 'null', 'undefined']);
  return res.rows
    .filter((r) => {
      const s = String(r.slug || '').trim().toLowerCase();
      const t = String(r.title || '').trim();
      const hasCover = Boolean(
        String(r.poster || r.cover || r.cover_hz || '').trim()
      );
      return Boolean(s && t && hasCover && !invalidSlugs.has(s) && !isMovieMarkedUnavailable(s));
    })
    .map((r) => ({
      slug: r.slug,
      title: r.title,
      description: String(r.synopsis || r.description || '').trim(),
      cover: r.poster || r.cover || r.cover_hz || '',
      movieType: r.movie_type === 'series' ? 'series' : 'movie',
      genres: Array.isArray(r.genres) ? r.genres : [],
      updatedAt: r.updated_at instanceof Date ? r.updated_at.getTime() : 0,
    }));
}

export async function listMoviesPaginatedFromDb(
  limit = 72,
  offset = 0
): Promise<{
  items: Array<{
    slug: string;
    title: string;
    description: string;
    cover: string;
    movieType: 'movie' | 'series';
    genres: string[];
    updatedAt: number;
  }>;
  total: number;
}> {
  const safeLimit = Math.min(120, Math.max(1, Math.floor(limit)));
  const safeOffset = Math.max(0, Math.floor(offset));
  const res = await dbQuery<{
    slug: string;
    title: string;
    synopsis?: string;
    description?: string;
    cover: string;
    cover_hz: string;
    poster: string;
    movie_type: string;
    genres: string[];
    updated_at: Date;
    total_count: string;
  }>(
    `SELECT slug, title, synopsis, cover, cover_hz, poster, movie_type, genres, updated_at,
            COUNT(*) OVER()::text AS total_count
     FROM movies
     WHERE is_available = TRUE
       AND COALESCE(TRIM(slug), '') <> ''
       AND COALESCE(TRIM(title), '') <> ''
       AND (
         COALESCE(TRIM(poster), '') <> ''
         OR COALESCE(TRIM(cover), '') <> ''
         OR COALESCE(TRIM(cover_hz), '') <> ''
       )
       AND (
         detail_verified = TRUE
         OR LOWER(slug) LIKE 'ls-%'
         OR COALESCE(TRIM(director), '') <> ''
         OR COALESCE(array_length(actors, 1), 0) > 0
         OR providers_json <> '[]'::jsonb
       )
     ORDER BY detail_verified DESC, popularity_score DESC, updated_at DESC
     LIMIT $1 OFFSET $2`,
    [safeLimit, safeOffset]
  );
  if (!res || res.rows.length === 0) return { items: [], total: 0 };
  const invalidSlugs = new Set(['hd-movie', 'movie', 'unknown', 'null', 'undefined']);
  const total = Number(res.rows[0].total_count) || res.rows.length;
  const items = res.rows
    .filter((r) => {
      const s = String(r.slug || '').trim().toLowerCase();
      const t = String(r.title || '').trim();
      const hasCover = Boolean(
        String(r.poster || r.cover || r.cover_hz || '').trim()
      );
      return Boolean(s && t && hasCover && !invalidSlugs.has(s) && !isMovieMarkedUnavailable(s));
    })
    .map((r) => ({
      slug: r.slug,
      title: r.title,
      description: String(r.synopsis || r.description || '').trim(),
      cover: r.poster || r.cover || r.cover_hz || '',
      movieType: r.movie_type === 'series' ? ('series' as const) : ('movie' as const),
      genres: Array.isArray(r.genres) ? r.genres : [],
      updatedAt: r.updated_at instanceof Date ? r.updated_at.getTime() : Date.now(),
    }));
  return { items, total };
}

export async function listMovieEpisodesAndSourcesForSitemapFromDb(
  limit = 100000
): Promise<{
  episodesBySlug: Map<string, Array<{ episodeNumber: number; title: string; updatedAt: number }>>;
  publicEmbedByKey: Map<string, string>;
  publicContentByKey: Map<string, string>;
}> {
  const safeLimit = Math.min(1_000_000, Math.max(1, Math.floor(limit)));
  const episodesBySlug = new Map<
    string,
    Array<{ episodeNumber: number; title: string; updatedAt: number }>
  >();
  const publicEmbedByKey = new Map<string, string>();
  const publicContentByKey = new Map<string, string>();

  const [epRes, srcRes] = await Promise.all([
    dbQuery<{
      slug: string;
      episode_number: number;
      title: string;
      stream_url?: string;
      raw_url?: string;
      updated_at: Date;
    }>(
      `SELECT me.slug, me.episode_number, me.title, me.stream_url, me.raw_url, me.updated_at
       FROM movie_episodes me
       INNER JOIN movies m ON m.slug = me.slug
       WHERE m.is_available = TRUE
         AND COALESCE(me.episode_number, 0) >= 1
       ORDER BY me.slug ASC, me.episode_number ASC
       LIMIT $1`,
      [safeLimit]
    ),
    dbQuery<{
      slug: string;
      episode_number: number;
      embed_url?: string;
      stream_url?: string;
      raw_url?: string;
      headers_json?: Record<string, unknown> | null;
    }>(
      `SELECT ms.slug, ms.episode_number, ms.embed_url, ms.stream_url, ms.raw_url, ms.headers_json
       FROM movie_sources ms
       INNER JOIN movies m ON m.slug = ms.slug
       WHERE m.is_available = TRUE
         AND ms.is_active = TRUE
         AND (
           COALESCE(TRIM(ms.embed_url), '') <> ''
           OR COALESCE(TRIM(ms.raw_url), '') <> ''
           OR COALESCE(TRIM(ms.stream_url), '') <> ''
         )
       ORDER BY ms.updated_at DESC
       LIMIT $1`,
      [safeLimit]
    ),
  ]);

  const isCandidateExternalEmbed = (rawUrl: string): boolean => {
    if (!rawUrl || !rawUrl.startsWith('https://')) return false;
    if (/\/api\/(?:stream|proxy|mola|lk21|lookseries)|api\.molatv\.id/i.test(rawUrl)) {
      return false;
    }
    try {
      const host = new URL(rawUrl).hostname.toLowerCase();
      if (host === 'layar-drama.xyz' || host.endsWith('.layar-drama.xyz')) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  };

  if (epRes) {
    for (const r of epRes.rows) {
      const slug = String(r.slug || '').trim().toLowerCase();
      const epNum = Math.floor(Number(r.episode_number) || 0);
      if (!slug || epNum < 1 || isMovieMarkedUnavailable(slug)) continue;
      const list = episodesBySlug.get(slug) || [];
      if (!list.some((item) => item.episodeNumber === epNum)) {
        list.push({
          episodeNumber: epNum,
          title: String(r.title || '').trim(),
          updatedAt: r.updated_at instanceof Date ? r.updated_at.getTime() : Date.now(),
        });
        episodesBySlug.set(slug, list);
      }
      // Note: LK21/LookSeries direct stream URLs (stream_url / raw_url) are proxy-wrapped or
      // Referer/header-gated CDNs, so only non-LookSeries clean direct .mp4 files in raw_url without
      // proxy wrappers are considered if ever explicitly provided.
    }
  }

  if (srcRes) {
    for (const r of srcRes.rows) {
      const slug = String(r.slug || '').trim().toLowerCase();
      const epNum = Math.max(1, Math.floor(Number(r.episode_number) || 1));
      const embedUrl = String(r.embed_url || '').trim();
      if (!slug || isMovieMarkedUnavailable(slug)) continue;
      const key = `${slug}:${epNum}`;
      if (embedUrl && !publicEmbedByKey.has(key) && isCandidateExternalEmbed(embedUrl)) {
        publicEmbedByKey.set(key, embedUrl);
      }
    }
  }

  return { episodesBySlug, publicEmbedByKey, publicContentByKey };
}

export async function listUnverifiedMoviesFromDb(limit = 40): Promise<
  Array<{ slug: string; popularityScore: number }>
> {
  const safeLimit = Math.min(100, Math.max(1, Math.floor(limit || 40)));
  const res = await dbQuery<{ slug: string; popularity_score: string | number }>(
    `SELECT slug, popularity_score
     FROM movies
     WHERE is_available = TRUE AND detail_verified = FALSE
     ORDER BY popularity_score DESC, updated_at DESC
     LIMIT $1`,
    [safeLimit]
  );
  if (!res) return [];
  return res.rows.map((r) => ({
    slug: String(r.slug || '').trim().toLowerCase(),
    popularityScore: Number(r.popularity_score) || 0,
  }));
}
export interface MovieSourceUpsertInput {
  slug: string;
  episodeNumber?: number;
  vid?: string;
  sourceName: string;
  sourceType?: string;
  quality?: string;
  streamUrl?: string;
  rawUrl?: string;
  embedUrl?: string;
  subtitles?: Array<Record<string, unknown>>;
  headers?: Record<string, unknown>;
  isActive?: boolean;
}

export async function upsertMovieSourcesInDb(
  sources: MovieSourceUpsertInput[]
): Promise<void> {
  if (!sources || sources.length === 0) return;
  for (const src of sources) {
    const cleanSlug = (src.slug || '').trim().toLowerCase().slice(0, 180);
    const epNum = Math.max(1, Math.floor(src.episodeNumber || 1));
    const sourceName = (src.sourceName || 'LK21').trim().slice(0, 80) || 'LK21';
    const quality = (src.quality || 'HD').trim().slice(0, 48) || 'HD';
    if (!cleanSlug) continue;
    await dbQuery(
      `INSERT INTO movie_sources (
         slug, episode_number, vid, source_name, source_type, quality,
         stream_url, raw_url, embed_url, subtitles_json, headers_json, is_active, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12, NOW())
       ON CONFLICT (slug, episode_number, source_name, quality) DO UPDATE SET
         vid = CASE WHEN EXCLUDED.vid <> '' THEN EXCLUDED.vid ELSE movie_sources.vid END,
         source_type = CASE WHEN EXCLUDED.source_type <> '' THEN EXCLUDED.source_type ELSE movie_sources.source_type END,
         stream_url = CASE WHEN EXCLUDED.stream_url <> '' THEN EXCLUDED.stream_url ELSE movie_sources.stream_url END,
         raw_url = CASE WHEN EXCLUDED.raw_url <> '' THEN EXCLUDED.raw_url ELSE movie_sources.raw_url END,
         embed_url = CASE WHEN EXCLUDED.embed_url <> '' THEN EXCLUDED.embed_url ELSE movie_sources.embed_url END,
         subtitles_json = CASE WHEN EXCLUDED.subtitles_json <> '[]'::jsonb THEN EXCLUDED.subtitles_json ELSE movie_sources.subtitles_json END,
         headers_json = movie_sources.headers_json || EXCLUDED.headers_json,
         is_active = EXCLUDED.is_active,
         updated_at = NOW()`,
      [
        cleanSlug,
        epNum,
        (src.vid || cleanSlug).slice(0, 240),
        sourceName,
        (src.sourceType || 'hls').slice(0, 32),
        quality,
        (src.streamUrl || '').slice(0, 1500),
        (src.rawUrl || '').slice(0, 1500),
        (src.embedUrl || '').slice(0, 1500),
        JSON.stringify(src.subtitles || []),
        JSON.stringify(src.headers || {}),
        src.isActive !== false,
      ]
    ).catch(() => {});
  }
}

export async function listMoviesFallbackFromDb(
  limit = 24,
  searchQuery?: string
): Promise<
  Array<{
    id: string;
    slug: string;
    title: string;
    cover: string;
    coverHz: string;
    coverVt: string;
    rating: string;
    quality: string;
    badge: string;
    description: string;
    genres: string[];
    updateInfo: string;
    movieType: string;
  }>
> {
  const safeLimit = Math.min(60, Math.max(1, Math.floor(limit || 24)));
  const cleanQ = (searchQuery || '').trim();
  const res = cleanQ
    ? await dbQuery<{
        movie_id: string;
        slug: string;
        title: string;
        cover: string;
        cover_hz: string;
        poster: string;
        rating: string;
        quality: string;
        badge: string;
        synopsis: string;
        genres: string[];
        update_info: string;
        movie_type: string;
      }>(
        `SELECT movie_id, slug, title, cover, cover_hz, poster, rating, quality, badge, synopsis, genres, update_info, movie_type
         FROM movies
         WHERE is_available = TRUE
           AND (
             COALESCE(TRIM(poster), '') <> ''
             OR COALESCE(TRIM(cover), '') <> ''
             OR COALESCE(TRIM(cover_hz), '') <> ''
           )
           AND (title ILIKE $1 OR synopsis ILIKE $1 OR EXISTS (SELECT 1 FROM unnest(genres) AS g WHERE g ILIKE $1))
         ORDER BY detail_verified DESC, popularity_score DESC, updated_at DESC
         LIMIT $2`,
        [`%${cleanQ}%`, safeLimit]
      )
    : await dbQuery<{
        movie_id: string;
        slug: string;
        title: string;
        cover: string;
        cover_hz: string;
        poster: string;
        rating: string;
        quality: string;
        badge: string;
        synopsis: string;
        genres: string[];
        update_info: string;
        movie_type: string;
      }>(
        `SELECT movie_id, slug, title, cover, cover_hz, poster, rating, quality, badge, synopsis, genres, update_info, movie_type
         FROM movies
         WHERE is_available = TRUE
           AND (
             COALESCE(TRIM(poster), '') <> ''
             OR COALESCE(TRIM(cover), '') <> ''
             OR COALESCE(TRIM(cover_hz), '') <> ''
           )
         ORDER BY detail_verified DESC, popularity_score DESC, updated_at DESC
         LIMIT $1`,
        [safeLimit]
      );

  if (!res) return [];
  return res.rows
    .filter((r) => !isMovieMarkedUnavailable(r.slug))
    .map((r) => ({
      id: r.movie_id || r.slug,
      slug: r.slug,
      title: r.title,
      cover: r.cover || r.poster,
      coverHz: r.cover_hz || r.cover,
      coverVt: r.poster || r.cover,
      rating: r.rating || '',
      quality: r.quality || 'HD',
      badge: r.badge || '',
      description: r.synopsis || '',
      genres: Array.isArray(r.genres) ? r.genres : [],
      updateInfo: r.update_info || '',
      movieType: r.movie_type || 'movie',
    }));
}

export async function getMovieSourcesFromDb(
  slug: string,
  episodeNumber?: number
): Promise<
  Array<{
    id: number;
    slug: string;
    episodeNumber: number;
    vid: string;
    sourceName: string;
    sourceType: string;
    quality: string;
    streamUrl: string;
    rawUrl: string;
    embedUrl: string;
    subtitles: Array<Record<string, unknown>>;
    headers: Record<string, unknown>;
    isActive: boolean;
    updatedAt: number;
  }>
> {
  const clean = slug.trim().toLowerCase();
  if (!clean) return [];
  const hasEp = typeof episodeNumber === 'number' && episodeNumber > 0;
  const res = await dbQuery<{
    id: number;
    slug: string;
    episode_number: number;
    vid: string;
    source_name: string;
    source_type: string;
    quality: string;
    stream_url: string;
    raw_url: string;
    embed_url: string;
    subtitles_json: Array<Record<string, unknown>>;
    headers_json: Record<string, unknown>;
    is_active: boolean;
    updated_at: Date;
  }>(
    hasEp
      ? `SELECT id, slug, episode_number, vid, source_name, source_type, quality,
                stream_url, raw_url, embed_url, subtitles_json, headers_json, is_active, updated_at
         FROM movie_sources
         WHERE slug = $1 AND episode_number = $2 AND is_active = TRUE
         ORDER BY updated_at DESC`
      : `SELECT id, slug, episode_number, vid, source_name, source_type, quality,
                stream_url, raw_url, embed_url, subtitles_json, headers_json, is_active, updated_at
         FROM movie_sources
         WHERE slug = $1 AND is_active = TRUE
         ORDER BY episode_number ASC, updated_at DESC`,
    hasEp ? [clean, Math.floor(episodeNumber!)] : [clean]
  );
  if (!res) return [];
  return res.rows.map((r) => ({
    id: Number(r.id) || 0,
    slug: r.slug,
    episodeNumber: Number(r.episode_number) || 1,
    vid: r.vid,
    sourceName: r.source_name,
    sourceType: r.source_type || 'hls',
    quality: r.quality || 'HD',
    streamUrl: r.stream_url,
    rawUrl: r.raw_url,
    embedUrl: r.embed_url,
    subtitles: Array.isArray(r.subtitles_json) ? r.subtitles_json : [],
    headers:
      r.headers_json && typeof r.headers_json === 'object'
        ? r.headers_json
        : {},
    isActive: Boolean(r.is_active),
    updatedAt: r.updated_at instanceof Date ? r.updated_at.getTime() : Date.now(),
  }));
}

// --- Points Ledger, Check-In Streaks, Watch Missions, Referrals & Payout Requests (PostgreSQL Single Source of Truth) ---

export type GramClaimMethod = 'telegram_wallet' | 'ton_wallet';

export type PayoutStatus =
  | 'pending'
  | 'processing'
  | 'approved'
  | 'paid'
  | 'completed'
  | 'rejected'
  | 'failed';
export interface PayoutRuntimeConfig {
  minGramWithdraw: number;
  minClaimGramMicros: number;
  telegramChannelUsername: string;
  telegramChannelUrl: string;
  referralSpinQualifySeconds: number;
  dailyWatchRequiredSeconds: number;
  referralSpinRewardTickets: number;
  maxDailyReferrals: number;
  maxWeeklyReferrals: number;
  maxDailyVerifiedWatchSeconds: number;
}

export interface GramClaimHistoryRecord {
  id: string;
  userId: string;
  gramMicros: number;
  gramAmount: number;
  currency: 'GRAM';
  method: GramClaimMethod;
  destinationAccount: string;
  destinationMasked?: string;
  accountHolderName: string;
  status: PayoutStatus;
  note: string;
  riskFlag?: string;
  suspiciousReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface LivePayoutFeedItem {
  id: string;
  maskedUser: string;
  countryCode: string;
  method: string;
  methodLabel: string;
  currency: 'GRAM';
  gramAmount: number;
  status: 'approved' | 'paid' | 'completed';
  createdAt: string;
  isReal: boolean;
}

export function getPayoutRuntimeConfig(): PayoutRuntimeConfig {
  return getRewardsRuntimeValues();
}

export function maskDisplayNameForFeed(rawName?: string | null): string {
  const cleaned = String(rawName || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!cleaned) return 'L***r';
  const token = cleaned.split(' ')[0] || cleaned;
  const chars = Array.from(token);
  if (chars.length <= 1) return `${chars[0].toUpperCase()}***r`;
  if (chars.length === 2) return `${chars[0].toUpperCase()}***${chars[1].toLowerCase()}`;
  return `${chars[0].toUpperCase()}***${chars[chars.length - 1].toLowerCase()}`;
}

export function maskDestinationAccount(rawAccount: string, _method?: string): string {
  const clean = String(rawAccount || '').trim();
  if (!clean) return '****';
  if (clean.startsWith('@')) {
    return clean.length <= 4 ? `${clean.slice(0, 2)}***` : `${clean.slice(0, 3)}***${clean.slice(-1)}`;
  }
  if (clean.includes('@')) {
    const [localPart, domain] = clean.split('@');
    const visibleLocal =
      localPart.length <= 2 ? `${localPart[0] || '*'}*` : `${localPart.slice(0, 2)}***`;
    return `${visibleLocal}@${domain || '***'}`;
  }
  if (clean.length <= 6) {
    return `${clean.slice(0, 2)}***${clean.slice(-1)}`;
  }
  if (
    clean.startsWith('UQ') ||
    clean.startsWith('EQ') ||
    clean.startsWith('0x') ||
    clean.startsWith('T')
  ) {
    return `${clean.slice(0, 6)}****${clean.slice(-4)}`;
  }
  return `${clean.slice(0, 4)}****${clean.slice(-3)}`;
}

export type ReferralStatus = 'pending_watch' | 'qualified' | 'rejected_fraud';

export interface ReferralRecord {
  id: string;
  referrerUid: string;
  refereeUid: string;
  referralCode: string;
  status: ReferralStatus;
  bonusPoints: number;
  refereeIpHash: string;
  refereeSubnetHash: string;
  refereeUaHash: string;
  refereeDeviceHash: string;
  riskFlag: string;
  suspiciousReason: string;
  qualifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WatchTelemetryRecord {
  userId: string;
  verifiedWatchSeconds: number;
  todayWatchSeconds: number;
  todayDateKey: string;
  activeStreamSessionId: string;
  activeStreamMediaKey: string;
  lastHeartbeatAt: string | null;
  lastVideoTimeSec: number;
  fastDeltaStrikes: number;
  concurrentTabStrikes: number;
  riskFlag: string;
  suspiciousReason: string;
  updatedAt: string;
}

export interface UserSecuritySignalRecord {
  userId: string;
  ipHash: string;
  subnetHash: string;
  uaHash: string;
  deviceHash: string;
  riskFlag: string;
  suspiciousReason: string;
  lastSeenAt: string;
}

export interface UserReferralItemView {
  id: string;
  maskedReferee: string;
  status: ReferralStatus;
  verifiedWatchSeconds: number;
  watchSeconds: number;
  spinQualifySeconds: number;
  spinRewardGranted: boolean;
  spinQualifiedAt: string | null;
  spinsAwarded: number;
  riskFlag?: string;
  suspiciousReason?: string;
  qualifiedAt: string | null;
  createdAt: string;
}

export interface UserReferralSummary {
  referralCode: string;
  referralSpinQualifySeconds: number;
  referralSpinRewardTickets: number;
  hasReferrer: boolean;
  referredBy: {
    status: ReferralStatus;
    referralCode: string;
    suspiciousReason?: string;
    createdAt: string;
  } | null;
  verifiedWatchSeconds: number;
  todayWatchSeconds: number;
  maxDailyVerifiedWatchSeconds: number;
  riskFlag: string;
  stats: {
    totalInvited: number;
    pendingCount: number;
    validSpinCount: number;
    rejectedCount: number;
    totalSpinsEarned: number;
  };
  referrals: UserReferralItemView[];
}

export function buildReferralCodeForUser(userId: string): string {
  const digest = crypto
    .createHash('sha256')
    .update(`ld-ref:${userId.trim()}`)
    .digest('hex')
    .toUpperCase();
  return `LD${digest.slice(0, 8)}`;
}


const VALID_PAYOUT_STATUSES: ReadonlySet<string> = new Set([
  'pending',
  'processing',
  'approved',
  'paid',
  'completed',
  'rejected',
  'failed',
]);

function mapGramClaimRow(
  r: {
    id: string;
    user_id: string;
    gram_micros: number | string;
    method: string;
    destination_account: string;
    account_holder_name: string;
    status: string;
    note?: string | null;
    created_at: Date | string;
    updated_at: Date | string;
  },
  maskSensitive = true
): GramClaimHistoryRecord {
  const method: GramClaimMethod =
    String(r.method || '').toLowerCase() === 'ton_wallet' ? 'ton_wallet' : 'telegram_wallet';
  const gramMicros = Math.max(0, Number(r.gram_micros) || 0);
  const gramAmount = Number((gramMicros / 1_000_000).toFixed(6));
  const masked = maskDestinationAccount(r.destination_account, method);
  return {
    id: r.id,
    userId: r.user_id,
    gramMicros,
    gramAmount,
    currency: 'GRAM',
    method,
    destinationAccount: maskSensitive ? masked : r.destination_account,
    destinationMasked: masked,
    accountHolderName: r.account_holder_name,
    status: (VALID_PAYOUT_STATUSES.has(r.status) ? r.status : 'pending') as PayoutStatus,
    note: r.note || '',
    createdAt:
      r.created_at instanceof Date
        ? r.created_at.toISOString()
        : String(r.created_at || new Date().toISOString()),
    updatedAt:
      r.updated_at instanceof Date
        ? r.updated_at.toISOString()
        : String(r.updated_at || new Date().toISOString()),
  };
}

function normalizeDateKeyString(
  val: Date | string | null | undefined,
  timeZone: string = DEFAULT_FALLBACK_TIMEZONE
): string {
  if (!val) return '';
  if (val instanceof Date) {
    return getDateKeyInTimeZone(val, timeZone);
  }
  const s = String(val).trim();
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return match ? match[1] : s;
}

const CHECKIN_MIN_GAP_MS = 20 * 60 * 60 * 1000;

async function resolveUserTimeZonePg(
  _client: PoolClient,
  _userId: string,
  _requestedTz?: string | null,
  _allowWrite = true
): Promise<{
  timeZone: string;
  todayKey: string;
  yesterdayKey: string;
  periodStartAt: Date;
  nextResetAt: Date;
}> {
  const canonical = getCanonicalResetPeriod();
  return {
    timeZone: canonical.timeZone,
    todayKey: canonical.periodKey,
    yesterdayKey: canonical.previousPeriodKey,
    periodStartAt: canonical.periodStartAt,
    nextResetAt: canonical.nextResetAt,
  };
}


export async function listUserGramClaimsFromDb(
  userId: string,
  limit = 15,
  offset = 0
): Promise<{ items: GramClaimHistoryRecord[]; total: number; limit: number; offset: number }> {
  const safeLimit = Math.min(100, Math.max(1, Number(limit) || 15));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const activePool = await requirePointsDbPool();
  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    const countRes = await client.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM gram_claims WHERE user_id = $1`,
      [userId]
    );
    const listRes = await client.query<{
      id: string;
      user_id: string;
      gram_micros: string | number;
      method: string;
      destination_account: string;
      account_holder_name: string;
      status: string;
      note: string;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT id, user_id, gram_micros, method, destination_account, account_holder_name,
              status, note, created_at, updated_at
       FROM gram_claims
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3`,
      [userId, safeLimit, safeOffset]
    );
    return {
      items: listRes.rows.map((r) => mapGramClaimRow(r, true)),
      total: Math.max(0, Number(countRes.rows[0]?.cnt) || listRes.rows.length),
      limit: safeLimit,
      offset: safeOffset,
    };
  } catch (err) {
    if (err instanceof DatabaseUnavailableError) throw err;
    console.warn(
      '[PostgreSQL] listUserGramClaimsFromDb failed:',
      sanitizeDbErrorMessage(err)
    );
    throw new DatabaseUnavailableError('DATABASE_UNAVAILABLE');
  } finally {
    client?.release();
  }
}



export interface AdminGramClaimView extends GramClaimHistoryRecord {
  userName?: string;
  userEmail?: string;
  verifiedWatchSeconds: number;
  fastDeltaStrikes: number;
  concurrentTabStrikes: number;
  signalRiskFlag?: string;
  signalSuspiciousReason?: string;
}

export async function listAdminGramClaimsFromDb(options?: {
  status?: string;
  limit?: number;
  offset?: number;
}): Promise<{ items: AdminGramClaimView[]; total: number }> {
  const safeStatus = String(options?.status || 'all').trim().toLowerCase();
  const hasFilter = VALID_PAYOUT_STATUSES.has(safeStatus);
  const safeLimit = Math.min(200, Math.max(1, Number(options?.limit) || 50));
  const safeOffset = Math.max(0, Number(options?.offset) || 0);

  const activePool = await requirePointsDbPool();
  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    const countRes = await client.query<{ cnt: string }>(
      hasFilter
        ? `SELECT COUNT(*)::text AS cnt FROM gram_claims WHERE status = $1`
        : `SELECT COUNT(*)::text AS cnt FROM gram_claims`,
      hasFilter ? [safeStatus] : []
    );
    const listRes = await client.query<{
      id: string;
      user_id: string;
      gram_micros: string | number;
      method: string;
      destination_account: string;
      account_holder_name: string;
      status: string;
      note: string;
      created_at: Date;
      updated_at: Date;
      user_name: string | null;
      user_email: string | null;
      verified_watch_seconds: number | null;
      fast_delta_strikes: number | null;
      concurrent_tab_strikes: number | null;
      signal_risk_flag: string | null;
      signal_suspicious_reason: string | null;
    }>(
      hasFilter
        ? `SELECT c.*,
                  u.display_name AS user_name,
                  u.email AS user_email,
                  COALESCE(t.verified_watch_seconds, 0) AS verified_watch_seconds,
                  COALESCE(t.fast_delta_strikes, 0) AS fast_delta_strikes,
                  COALESCE(t.concurrent_tab_strikes, 0) AS concurrent_tab_strikes,
                  COALESCE(NULLIF(s.risk_flag, ''), t.risk_flag, '') AS signal_risk_flag,
                  COALESCE(NULLIF(s.suspicious_reason, ''), t.suspicious_reason, '') AS signal_suspicious_reason
           FROM gram_claims c
           LEFT JOIN users u ON u.uid = c.user_id
           LEFT JOIN watch_telemetry t ON t.user_id = c.user_id
           LEFT JOIN user_security_signals s ON s.user_id = c.user_id
           WHERE c.status = $1
           ORDER BY c.created_at DESC
           LIMIT $2 OFFSET $3`
        : `SELECT c.*,
                  u.display_name AS user_name,
                  u.email AS user_email,
                  COALESCE(t.verified_watch_seconds, 0) AS verified_watch_seconds,
                  COALESCE(t.fast_delta_strikes, 0) AS fast_delta_strikes,
                  COALESCE(t.concurrent_tab_strikes, 0) AS concurrent_tab_strikes,
                  COALESCE(NULLIF(s.risk_flag, ''), t.risk_flag, '') AS signal_risk_flag,
                  COALESCE(NULLIF(s.suspicious_reason, ''), t.suspicious_reason, '') AS signal_suspicious_reason
           FROM gram_claims c
           LEFT JOIN users u ON u.uid = c.user_id
           LEFT JOIN watch_telemetry t ON t.user_id = c.user_id
           LEFT JOIN user_security_signals s ON s.user_id = c.user_id
           ORDER BY c.created_at DESC
           LIMIT $1 OFFSET $2`,
      hasFilter ? [safeStatus, safeLimit, safeOffset] : [safeLimit, safeOffset]
    );

    return {
      total: Number(countRes.rows[0]?.cnt) || listRes.rows.length,
      items: listRes.rows.map((r) => ({
        ...mapGramClaimRow(r, false),
        userName: r.user_name || undefined,
        userEmail: r.user_email || undefined,
        verifiedWatchSeconds: Math.max(0, Number(r.verified_watch_seconds) || 0),
        fastDeltaStrikes: Math.max(0, Number(r.fast_delta_strikes) || 0),
        concurrentTabStrikes: Math.max(0, Number(r.concurrent_tab_strikes) || 0),
        signalRiskFlag: r.signal_risk_flag || '',
        signalSuspiciousReason: r.signal_suspicious_reason || '',
      })),
    };
  } catch (err) {
    if (err instanceof DatabaseUnavailableError) throw err;
    console.warn(
      '[PostgreSQL] listAdminGramClaimsFromDb failed:',
      sanitizeDbErrorMessage(err)
    );
    throw new DatabaseUnavailableError('DATABASE_UNAVAILABLE');
  } finally {
    client?.release();
  }
}

const FINAL_PAYOUT_STATUSES: ReadonlySet<string> = new Set([
  'paid',
  'completed',
  'rejected',
  'failed',
]);

export async function updateAdminGramClaimStatusInDb(input: {
  claimId: string;
  status: 'processing' | 'approved' | 'paid' | 'completed' | 'rejected' | 'failed';
  adminNote?: string;
}): Promise<{
  ok: boolean;
  reason?: 'not_found' | 'already_finalized' | 'invalid_transition';
  payout?: GramClaimHistoryRecord;
  refunded?: boolean;
  idempotent?: boolean;
}> {
  const cleanNote = String(input.adminNote || '').trim().slice(0, 300);
  const activePool = await requirePointsDbPool();
  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    await client.query('BEGIN');

    const existingRes = await client.query<{
      id: string;
      user_id: string;
      gram_micros: string | number;
      method: string;
      destination_account: string;
      account_holder_name: string;
      status: string;
      note: string;
      created_at: Date;
      updated_at: Date;
    }>(`SELECT * FROM gram_claims WHERE id = $1 FOR UPDATE`, [
      input.claimId,
    ]);

    const row = existingRes.rows[0];
    if (!row) {
      await client.query('COMMIT');
      return { ok: false, reason: 'not_found' };
    }

    if (FINAL_PAYOUT_STATUSES.has(row.status)) {
      await client.query('COMMIT');
      return {
        ok: false,
        reason: 'already_finalized',
        payout: mapGramClaimRow(row, false),
      };
    }

    if (row.status === input.status) {
      await client.query('COMMIT');
      return {
        ok: true,
        payout: mapGramClaimRow(row, false),
        refunded: false,
        idempotent: true,
      };
    }

    if (row.status === 'approved' && input.status === 'processing') {
      await client.query('COMMIT');
      return {
        ok: false,
        reason: 'invalid_transition',
        payout: mapGramClaimRow(row, false),
      };
    }

    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
      `points:${row.user_id}`,
    ]);

    const updatedRes = await client.query<{
      id: string;
      user_id: string;
      gram_micros: string | number;
      method: string;
      destination_account: string;
      account_holder_name: string;
      status: string;
      note: string;
      created_at: Date;
      updated_at: Date;
    }>(
      `UPDATE gram_claims
       SET status = $2,
           note = CASE WHEN $3 <> '' THEN $3 ELSE note END,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [input.claimId, input.status, cleanNote]
    );

    let refunded = false;
    if (input.status === 'rejected' || input.status === 'failed') {
      const gramRefundMicros = Math.max(1, Number(row.gram_micros) || 0);
      const refundUser = await client.query(
        `UPDATE users
         SET gram_balance_micros = COALESCE(gram_balance_micros, 0) + $2,
             updated_at = NOW()
         WHERE uid = $1`,
        [row.user_id, gramRefundMicros]
      );
      refunded = (refundUser.rowCount ?? 0) > 0;
    }

    await client.query('COMMIT');
    return {
      ok: true,
      payout: updatedRes.rows[0] ? mapGramClaimRow(updatedRes.rows[0], false) : undefined,
      refunded,
    };
  } catch (err) {
    try {
      await client?.query('ROLLBACK');
    } catch {
      // Ignore rollback failure
    }
    if (err instanceof DatabaseUnavailableError) throw err;
    console.warn(
      '[PostgreSQL] updateAdminGramClaimStatusInDb failed:',
      sanitizeDbErrorMessage(err)
    );
    throw new DatabaseUnavailableError('DATABASE_UNAVAILABLE');
  } finally {
    client?.release();
  }
}

interface BaselineLiveGramSeed {
  id: string;
  maskedUser: string;
  method: 'telegram_wallet' | 'ton_wallet';
  gramAmount: number;
  status: 'approved' | 'paid' | 'completed';
  minutesAgo: number;
}

const BASELINE_LIVE_GRAM_SEEDS: readonly BaselineLiveGramSeed[] = [
  { id: 'ld-gm-01', maskedUser: 'R***a', method: 'telegram_wallet', gramAmount: 6.5, status: 'completed', minutesAgo: 7 },
  { id: 'ld-gm-02', maskedUser: 'D***n', method: 'ton_wallet', gramAmount: 5.2, status: 'paid', minutesAgo: 21 },
  { id: 'ld-gm-03', maskedUser: 'M***l', method: 'telegram_wallet', gramAmount: 8.4, status: 'completed', minutesAgo: 39 },
  { id: 'ld-gm-04', maskedUser: 'S***i', method: 'ton_wallet', gramAmount: 5.0, status: 'paid', minutesAgo: 58 },
  { id: 'ld-gm-05', maskedUser: 'A***r', method: 'telegram_wallet', gramAmount: 10.5, status: 'completed', minutesAgo: 84 },
  { id: 'ld-gm-06', maskedUser: 'J***n', method: 'telegram_wallet', gramAmount: 7.0, status: 'paid', minutesAgo: 112 },
  { id: 'ld-gm-07', maskedUser: 'N***a', method: 'ton_wallet', gramAmount: 5.8, status: 'approved', minutesAgo: 145 },
  { id: 'ld-gm-08', maskedUser: 'B***i', method: 'telegram_wallet', gramAmount: 9.2, status: 'completed', minutesAgo: 179 },
];

function getGramMethodLabel(method: string): { method: 'telegram_wallet' | 'ton_wallet'; label: string; countryCode: string } {
  if (method === 'ton_wallet') {
    return { method: 'ton_wallet', label: 'TON Wallet (GRAM)', countryCode: 'TG' };
  }
  return { method: 'telegram_wallet', label: 'Telegram Wallet (GRAM)', countryCode: 'TG' };
}

function buildBaselineLivePayoutFeed(
  cfg: PayoutRuntimeConfig,
  limit: number
): LivePayoutFeedItem[] {
  const now = Date.now();
  const items: LivePayoutFeedItem[] = [];
  for (const seed of BASELINE_LIVE_GRAM_SEEDS) {
    const gramAmount = Math.max(cfg.minGramWithdraw, seed.gramAmount);
    const meta = getGramMethodLabel(seed.method);
    items.push({
      id: seed.id,
      maskedUser: seed.maskedUser,
      countryCode: meta.countryCode,
      method: meta.method,
      methodLabel: meta.label,
      currency: 'GRAM',
      gramAmount: Number(gramAmount.toFixed(2)),
      status: seed.status,
      createdAt: new Date(now - seed.minutesAgo * 60_000).toISOString(),
      isReal: false,
    });
    if (items.length >= limit) break;
  }
  return items;
}

export async function listLivePayoutFeedFromDb(
  limit = 12
): Promise<LivePayoutFeedItem[]> {
  const safeLimit = Math.min(30, Math.max(1, Number(limit) || 12));
  const cfg = getPayoutRuntimeConfig();
  const realItems: LivePayoutFeedItem[] = [];

  let activePool: Pool | null = null;
  try {
    activePool = await requirePointsDbPool();
  } catch {
    return buildBaselineLivePayoutFeed(cfg, safeLimit);
  }

  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    const res = await client.query<{
      id: string;
      method: string;
      gram_micros: string | number;
      status: string;
      account_holder_name: string;
      user_name: string | null;
      updated_at: Date;
    }>(
      `SELECT c.id, c.method, c.gram_micros, c.status,
              c.account_holder_name, u.display_name AS user_name, c.updated_at
       FROM gram_claims c
       LEFT JOIN users u ON u.uid = c.user_id
       WHERE c.status IN ('approved', 'paid', 'completed')
       ORDER BY c.updated_at DESC
       LIMIT $1`,
      [safeLimit]
    );
    for (const r of res.rows) {
      const gramMicros = Math.max(0, Number(r.gram_micros) || 0);
      if (gramMicros < cfg.minClaimGramMicros) continue;
      const gramAmount = Number((gramMicros / 1_000_000).toFixed(4));
      const meta = getGramMethodLabel(r.method);
      realItems.push({
        id: r.id,
        maskedUser: maskDisplayNameForFeed(r.user_name || r.account_holder_name),
        countryCode: meta.countryCode,
        method: meta.method,
        methodLabel: meta.label,
        currency: 'GRAM',
        gramAmount,
        status:
          r.status === 'completed'
            ? 'completed'
            : r.status === 'paid'
            ? 'paid'
            : 'approved',
        createdAt:
          r.updated_at instanceof Date
            ? r.updated_at.toISOString()
            : new Date().toISOString(),
        isReal: true,
      });
    }
  } catch (err) {
    console.warn(
      '[PostgreSQL] listLivePayoutFeedFromDb fallback to baseline:',
      sanitizeDbErrorMessage(err)
    );
  } finally {
    client?.release();
  }

  if (realItems.length >= safeLimit) {
    return realItems.slice(0, safeLimit);
  }
  const baseline = buildBaselineLivePayoutFeed(cfg, safeLimit - realItems.length);
  return [...realItems, ...baseline].slice(0, safeLimit);
}

// --- Referral System (1-Hour Verified Active Watch) & Multi-Layer Anti-Cheat ---

const NON_BLOCKING_LEGACY_RISK_FLAGS = new Set([
  'multi_account_subnet',
  'self_referral_attempt',
  'concurrent_streams',
  'heartbeat_flood',
]);

export function getBlockingRiskFlagList(
  ...rawFlags: Array<string | null | undefined>
): string[] {
  const result: string[] = [];
  for (const raw of rawFlags) {
    if (!raw) continue;
    for (const part of String(raw).split(',')) {
      const cleaned = part.trim();
      if (!cleaned || NON_BLOCKING_LEGACY_RISK_FLAGS.has(cleaned)) continue;
      if (!result.includes(cleaned)) result.push(cleaned);
    }
  }
  return result;
}

export function hasBlockingAntiCheatRiskFlag(
  ...rawFlags: Array<string | null | undefined>
): boolean {
  return getBlockingRiskFlagList(...rawFlags).length > 0;
}

export async function recordUserSecuritySignalInDb(input: {
  userId: string;
  ipHash: string;
  subnetHash: string;
  uaHash: string;
  deviceHash: string;
  displayName?: string;
}): Promise<{ riskFlag: string; suspiciousReason: string; referralCode: string }> {
  const referralCode = buildReferralCodeForUser(input.userId);
  const activePool = await requirePointsDbPool();

  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    await client.query('BEGIN');

    await client.query(
      `UPDATE users
       SET referral_code = CASE WHEN referral_code = '' THEN $2 ELSE referral_code END
       WHERE uid = $1`,
      [input.userId, referralCode]
    );

    await client.query(
      `INSERT INTO user_security_signals (
         user_id, ip_hash, subnet_hash, ua_hash, device_hash, first_seen_at, last_seen_at
       )
       VALUES ($1, $2, $3, $4, $5, NOW(), NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         ip_hash = CASE WHEN EXCLUDED.ip_hash <> '' THEN EXCLUDED.ip_hash ELSE user_security_signals.ip_hash END,
         subnet_hash = CASE WHEN EXCLUDED.subnet_hash <> '' THEN EXCLUDED.subnet_hash ELSE user_security_signals.subnet_hash END,
         ua_hash = CASE WHEN EXCLUDED.ua_hash <> '' THEN EXCLUDED.ua_hash ELSE user_security_signals.ua_hash END,
         device_hash = CASE WHEN EXCLUDED.device_hash <> '' THEN EXCLUDED.device_hash ELSE user_security_signals.device_hash END,
         first_seen_at = COALESCE(user_security_signals.first_seen_at, NOW()),
         last_seen_at = NOW()`,
      [
        input.userId,
        input.ipHash.slice(0, 64),
        input.subnetHash.slice(0, 64),
        input.uaHash.slice(0, 64),
        input.deviceHash.slice(0, 64),
      ]
    );

    let riskFlag = '';
    let suspiciousReason = '';

    // Enforce 1 device = 1 primary account cleanly:
    // - Never block /24 IPv4 or /48 IPv6 CGNAT/Wi-Fi subnets.
    // - Keep the 1st/primary account on a device completely clean & able to earn normally.
    // - Only block 2nd+ secondary accounts detected on the exact same device fingerprint.
    if (input.deviceHash) {
      const devPrimary = await client.query<{ user_id: string }>(
        `SELECT user_id
         FROM user_security_signals
         WHERE device_hash = $1 AND last_seen_at >= NOW() - INTERVAL '30 days'
         ORDER BY first_seen_at ASC, user_id ASC
         LIMIT 1`,
        [input.deviceHash]
      );
      const primaryUid = devPrimary.rows[0]?.user_id || '';
      if (primaryUid && primaryUid !== input.userId) {
        riskFlag = 'multi_account_device';
        suspiciousReason = '1 device hanya boleh digunakan untuk 1 akun utama';
      } else if (primaryUid === input.userId) {
        await client.query(
          `UPDATE user_security_signals
           SET risk_flag = ARRAY_TO_STRING(ARRAY_REMOVE(STRING_TO_ARRAY(risk_flag, ','), 'multi_account_device'), ','),
               suspicious_reason = CASE
                 WHEN suspicious_reason LIKE '%sharing identical device fingerprint%'
                   OR suspicious_reason LIKE '%1 device hanya boleh%'
                 THEN ''
                 ELSE suspicious_reason
               END
           WHERE user_id = $1 AND risk_flag LIKE '%multi_account_device%'`,
          [input.userId]
        );
      }
    }

    if (riskFlag) {
      await client.query(
        `UPDATE user_security_signals
         SET risk_flag = CASE
               WHEN risk_flag = '' THEN $2
               WHEN risk_flag LIKE '%' || $2 || '%' THEN risk_flag
               ELSE risk_flag || ',' || $2
             END,
             suspicious_reason = CASE WHEN suspicious_reason = '' THEN $3 ELSE suspicious_reason END
         WHERE user_id = $1`,
        [input.userId, riskFlag, suspiciousReason]
      );
    }

    const finalRow = await client.query<{
      risk_flag: string;
      suspicious_reason: string;
    }>(
      `SELECT risk_flag, suspicious_reason FROM user_security_signals WHERE user_id = $1`,
      [input.userId]
    );

    await client.query('COMMIT');
    return {
      riskFlag: finalRow.rows[0]?.risk_flag || '',
      suspiciousReason: finalRow.rows[0]?.suspicious_reason || '',
      referralCode,
    };
  } catch (err) {
    try {
      await client?.query('ROLLBACK');
    } catch {
      // Ignore rollback
    }
    if (err instanceof DatabaseUnavailableError) throw err;
    console.warn(
      '[PostgreSQL] recordUserSecuritySignalInDb failed:',
      sanitizeDbErrorMessage(err)
    );
    throw new DatabaseUnavailableError('DATABASE_UNAVAILABLE');
  } finally {
    client?.release();
  }
}

export async function bindReferralForUserInDb(input: {
  refereeUid: string;
  referralCode: string;
  ipHash: string;
  subnetHash: string;
  uaHash: string;
  deviceHash: string;
  displayName?: string;
}): Promise<{
  bound: boolean;
  status?: ReferralStatus;
  reason?:
    | 'invalid_code'
    | 'self_referral'
    | 'already_referred'
    | 'account_not_new'
    | 'fraud_signal_match'
    | 'daily_limit'
    | 'weekly_limit';
}> {
  const cfg = getPayoutRuntimeConfig();
  const activePool = await requirePointsDbPool();

  const rawTrimmed = (input.referralCode || '').trim();
  const trailingMatch = /(?:^|_)ref_((?:LD|KD)[A-F0-9]{6,12})$/i.exec(rawTrimmed);
  const cleanCode = (
    trailingMatch?.[1] || rawTrimmed.replace(/^REF_/i, '')
  )
    .trim()
    .toUpperCase();
  if (!/^(?:LD|KD)[A-F0-9]{6,12}$/.test(cleanCode)) {
    return { bound: false, reason: 'invalid_code' };
  }

  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
      `referral:${input.refereeUid}`,
    ]);

    const existingRef = await client.query<{ status: string }>(
      `SELECT status FROM referrals WHERE referee_uid = $1 LIMIT 1`,
      [input.refereeUid]
    );
    if (existingRef.rows.length > 0) {
      await client.query('COMMIT');
      return {
        bound: false,
        reason: 'already_referred',
        status: existingRef.rows[0].status as ReferralStatus,
      };
    }

    const referrerRes = await client.query<{ uid: string; email: string }>(
      `SELECT uid, COALESCE(LOWER(TRIM(email)), '') AS email
       FROM users
       WHERE UPPER(referral_code) = $1
       LIMIT 1`,
      [cleanCode]
    );
    const referrerUid = referrerRes.rows[0]?.uid;
    if (!referrerUid) {
      await client.query('COMMIT');
      return { bound: false, reason: 'invalid_code' };
    }

    if (referrerUid === input.refereeUid) {
      await client.query('COMMIT');
      return { bound: false, reason: 'self_referral' };
    }

    const refereeUserRes = await client.query<{ email: string }>(
      `SELECT COALESCE(LOWER(TRIM(email)), '') AS email FROM users WHERE uid = $1 LIMIT 1`,
      [input.refereeUid]
    );
    const referrerEmail = referrerRes.rows[0]?.email || '';
    const refereeEmail = refereeUserRes.rows[0]?.email || '';
    if (referrerEmail && refereeEmail && referrerEmail === refereeEmail) {
      await client.query('COMMIT');
      return { bound: false, reason: 'self_referral' };
    }

    const activityCheck = await client.query<{
      watch_sec: number | null;
    }>(
      `SELECT verified_watch_seconds AS watch_sec FROM watch_telemetry WHERE user_id = $1`,
      [input.refereeUid]
    );
    if (
      (Number(activityCheck.rows[0]?.watch_sec) || 0) >= ANTI_CHEAT_DEFAULTS.newAccountMaxWatchSeconds
    ) {
      await client.query('COMMIT');
      return { bound: false, reason: 'account_not_new' };
    }

    const refSigRes = await client.query<{
      ip_hash: string;
      subnet_hash: string;
      ua_hash: string;
      device_hash: string;
    }>(
      `SELECT ip_hash, subnet_hash, ua_hash, device_hash
       FROM user_security_signals
       WHERE user_id = $1`,
      [referrerUid]
    );
    const refSig = refSigRes.rows[0];

    const sameIp = Boolean(input.ipHash && refSig?.ip_hash && input.ipHash === refSig.ip_hash);
    const sameDevice = Boolean(
      input.deviceHash && refSig?.device_hash && input.deviceHash === refSig.device_hash
    );
    const sameSubnetAndUa = Boolean(
      input.subnetHash &&
        refSig?.subnet_hash &&
        input.uaHash &&
        refSig?.ua_hash &&
        input.subnetHash === refSig.subnet_hash &&
        input.uaHash === refSig.ua_hash
    );

    const dupDeviceRef = input.deviceHash
      ? await client.query<{ id: string }>(
          `SELECT id FROM referrals WHERE referee_device_hash = $1 LIMIT 1`,
          [input.deviceHash]
        )
      : { rows: [] };

    const isTrueSelfSignal = Boolean(
      sameDevice || dupDeviceRef.rows.length > 0 || (sameIp && sameSubnetAndUa)
    );
    const isSharedNetworkDifferentDevice = Boolean(sameIp && !isTrueSelfSignal);

    if (isTrueSelfSignal) {
      const reasonText = sameDevice
        ? 'Device fingerprint matches referrer or existing referral'
        : sameIp && sameSubnetAndUa
        ? 'Same IP and identical browser/device profile matches referrer'
        : 'Duplicate device referral blocked';

      await client.query(
        `INSERT INTO referrals (
           id, referrer_uid, referee_uid, referral_code, status, bonus_points,
           referee_ip_hash, referee_subnet_hash, referee_ua_hash, referee_device_hash,
           risk_flag, suspicious_reason, created_at, updated_at
         )
         VALUES ($1, $2, $3, $4, 'rejected_fraud', 0, $5, $6, $7, $8, 'self_referral_signal_match', $9, NOW(), NOW())
         ON CONFLICT (referee_uid) DO NOTHING`,
        [
          crypto.randomUUID(),
          referrerUid,
          input.refereeUid,
          cleanCode,
          input.ipHash.slice(0, 64),
          input.subnetHash.slice(0, 64),
          input.uaHash.slice(0, 64),
          input.deviceHash.slice(0, 64),
          reasonText,
        ]
      );
      await client.query('COMMIT');
      return {
        bound: false,
        reason: 'fraud_signal_match',
        status: 'rejected_fraud',
      };
    }

    const canonical = getCanonicalResetPeriod();
    const refQuotaRes = await client.query<{
      daily_cnt: string;
      weekly_cnt: string;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE created_at >= $2 AND created_at < $3)::text AS daily_cnt,
         COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::text AS weekly_cnt
       FROM referrals
       WHERE referrer_uid = $1 AND status IN ('pending_watch', 'qualified')`,
      [referrerUid, canonical.periodStartAt, canonical.nextResetAt]
    );
    const refDailyCnt = Number(refQuotaRes.rows[0]?.daily_cnt) || 0;
    const refWeeklyCnt = Number(refQuotaRes.rows[0]?.weekly_cnt) || 0;
    if (refDailyCnt >= cfg.maxDailyReferrals) {
      await client.query('COMMIT');
      return { bound: false, reason: 'daily_limit' };
    }
    if (refWeeklyCnt >= cfg.maxWeeklyReferrals) {
      await client.query('COMMIT');
      return { bound: false, reason: 'weekly_limit' };
    }

    await client.query(
      `INSERT INTO referrals (
         id, referrer_uid, referee_uid, referral_code, status, bonus_points,
         referee_ip_hash, referee_subnet_hash, referee_ua_hash, referee_device_hash,
         risk_flag, suspicious_reason, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, 'pending_watch', 0, $5, $6, $7, $8, $9, '', NOW(), NOW())
       ON CONFLICT (referee_uid) DO NOTHING`,
      [
        crypto.randomUUID(),
        referrerUid,
        input.refereeUid,
        cleanCode,
        input.ipHash.slice(0, 64),
        input.subnetHash.slice(0, 64),
        input.uaHash.slice(0, 64),
        input.deviceHash.slice(0, 64),
        isSharedNetworkDifferentDevice ? 'shared_network_watch' : '',
      ]
    );

    await client.query('COMMIT');
    return { bound: true, status: 'pending_watch' };
  } catch (err) {
    try {
      await client?.query('ROLLBACK');
    } catch {
      // Ignore rollback
    }
    if (err instanceof DatabaseUnavailableError) throw err;
    console.warn(
      '[PostgreSQL] bindReferralForUserInDb failed:',
      sanitizeDbErrorMessage(err)
    );
    throw new DatabaseUnavailableError('DATABASE_UNAVAILABLE');
  } finally {
    client?.release();
  }
}



export async function startWatchSessionInDb(input: {
  userId: string;
  mediaKey: string;
  provider?: string;
  dramaId?: string;
  episodeNumber?: number;
  deviceHash?: string;
  previousSessionToken?: string;
}): Promise<{
  ok: boolean;
  sessionToken: string;
  expiresAt: string;
}> {
  const cleanMediaKey = String(input.mediaKey || '').trim().slice(0, 140);
  const cleanProvider = String(input.provider || 'DramaBoxV2').trim().slice(0, 60) || 'DramaBoxV2';
  const cleanDramaId = String(input.dramaId || '').trim().slice(0, 120);
  const epNum = Math.max(1, Math.floor(Number(input.episodeNumber) || 1));
  const cleanDev = String(input.deviceHash || '').trim().slice(0, 64);
  const prevToken = String(input.previousSessionToken || '').trim().slice(0, 80);

  const activePool = await requirePointsDbPool();
  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
      `watch:${input.userId}`,
    ]);

    if (prevToken) {
      await client.query(
        `UPDATE watch_sessions
         SET is_active = FALSE, updated_at = NOW()
         WHERE session_token = $1 AND user_id = $2`,
        [prevToken, input.userId]
      );
      await client.query(
        `UPDATE watch_telemetry
         SET active_stream_session_id = CASE WHEN active_stream_session_id = $2 THEN '' ELSE active_stream_session_id END,
             last_video_time_sec = -1,
             updated_at = NOW()
         WHERE user_id = $1`,
        [input.userId, prevToken]
      );
    }

    const sessionToken = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + ANTI_CHEAT_DEFAULTS.watchSessionTtlSec * 1000);
    await client.query(
      `INSERT INTO watch_sessions (
         session_token, user_id, media_key, provider, drama_id, episode_number,
         device_hash, started_at, last_heartbeat_at, last_video_time_sec,
         accumulated_sec, last_seq, is_active, expires_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NULL, -1, 0, 0, TRUE, $8, NOW())`,
      [
        sessionToken,
        input.userId,
        cleanMediaKey || `${cleanProvider}:${cleanDramaId}:ep${epNum}`,
        cleanProvider,
        cleanDramaId,
        epNum,
        cleanDev,
        expiresAt,
      ]
    );

    await client.query('COMMIT');
    return {
      ok: true,
      sessionToken,
      expiresAt: expiresAt.toISOString(),
    };
  } catch (err) {
    try {
      await client?.query('ROLLBACK');
    } catch {
      // Ignore rollback
    }
    if (err instanceof DatabaseUnavailableError) throw err;
    console.warn(
      '[PostgreSQL] startWatchSessionInDb failed:',
      sanitizeDbErrorMessage(err)
    );
    throw new DatabaseUnavailableError('DATABASE_UNAVAILABLE');
  } finally {
    client?.release();
  }
}

export async function recordWatchHeartbeatInDb(input: {
  userId: string;
  streamSessionId: string;
  mediaKey: string;
  currentTimeSec: number;
  isPlaying: boolean;
  isBuffering?: boolean;
  tabVisible: boolean;
  playbackRate: number;
  seq?: number;
  ipHash: string;
  subnetHash: string;
  uaHash: string;
  deviceHash: string;
  displayName?: string;
  timeZone?: string | null;
}): Promise<{
  ok: boolean;
  addedSeconds: number;
  sessionWatchSeconds?: number;
  verifiedWatchSeconds: number;
  todayWatchSeconds: number;
  referralSpinAwarded?: boolean;
  referralReferrerUid?: string;
  riskFlag: string;
  antiCheatBlocked?: boolean;
  reason?:
    | 'session_started'
    | 'paused_or_hidden'
    | 'buffering'
    | 'invalid_playback_speed'
    | 'concurrent_stream_detected'
    | 'heartbeat_too_fast'
    | 'video_not_advancing'
    | 'seek_jump_ignored'
    | 'replay_blocked'
    | 'invalid_session'
    | 'daily_watch_cap_reached'
    | 'anti_cheat_blocked'
    | 'counted';
}> {
  const cfg = getPayoutRuntimeConfig();
  const cleanSessionId = input.streamSessionId.trim().slice(0, 80);
  const cleanMediaKey = input.mediaKey.trim().slice(0, 140);
  const safeVideoTime = Math.max(0, Number(input.currentTimeSec) || 0);
  const safeRate = Number(input.playbackRate) || 1;
  const hasSeq = typeof input.seq === 'number' && Number.isFinite(input.seq);
  const incomingSeq = hasSeq ? Math.floor(input.seq as number) : 0;

  if (!cleanSessionId || !cleanMediaKey) {
    return {
      ok: false,
      addedSeconds: 0,
      verifiedWatchSeconds: 0,
      todayWatchSeconds: 0,
      riskFlag: '',
      reason: 'invalid_session',
    };
  }

  await recordUserSecuritySignalInDb({
    userId: input.userId,
    ipHash: input.ipHash,
    subnetHash: input.subnetHash,
    uaHash: input.uaHash,
    deviceHash: input.deviceHash,
    displayName: input.displayName,
  });

  const activePool = await requirePointsDbPool();
  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
      `watch:${input.userId}`,
    ]);

    const { todayKey, periodStartAt, nextResetAt } = await resolveUserTimeZonePg(
      client,
      input.userId,
      input.timeZone,
      true
    );

    const sessRes = await client.query<{
      session_token: string;
      accumulated_sec: number;
      last_seq: number;
      is_active: boolean;
      expires_at: Date;
    }>(
      `SELECT session_token, accumulated_sec, last_seq, is_active, expires_at
       FROM watch_sessions
       WHERE session_token = $1 AND user_id = $2
       FOR UPDATE`,
      [cleanSessionId, input.userId]
    );
    const sessRow = sessRes.rows[0];
    const nowMs = Date.now();
    if (
      !sessRow ||
      !sessRow.is_active ||
      (sessRow.expires_at instanceof Date && sessRow.expires_at.getTime() <= nowMs)
    ) {
      await client.query('COMMIT');
      return {
        ok: false,
        addedSeconds: 0,
        verifiedWatchSeconds: 0,
        todayWatchSeconds: 0,
        riskFlag: '',
        reason: 'invalid_session',
      };
    }

    const sessionAccumSec = Math.max(0, Number(sessRow.accumulated_sec) || 0);
    if (hasSeq && incomingSeq <= Math.max(0, Number(sessRow.last_seq) || 0)) {
      await client.query('COMMIT');
      return {
        ok: false,
        addedSeconds: 0,
        sessionWatchSeconds: sessionAccumSec,
        verifiedWatchSeconds: 0,
        todayWatchSeconds: 0,
        riskFlag: 'replay_attempt',
        reason: 'replay_blocked',
      };
    }

    if (hasSeq) {
      await client.query(
        `UPDATE watch_sessions SET last_seq = $2, updated_at = NOW() WHERE session_token = $1`,
        [cleanSessionId, incomingSeq]
      );
    }

    const telRes = await client.query<{
      verified_watch_seconds: number;
      today_watch_seconds: number;
      today_date_key: string;
      active_stream_session_id: string;
      active_stream_media_key: string;
      last_heartbeat_at: Date | null;
      last_video_time_sec: string;
      fast_delta_strikes: number;
      concurrent_tab_strikes: number;
      risk_flag: string;
      suspicious_reason: string;
    }>(`SELECT * FROM watch_telemetry WHERE user_id = $1 FOR UPDATE`, [
      input.userId,
    ]);

    const row = telRes.rows[0];
    let verifiedWatchSeconds = row ? Math.max(0, Number(row.verified_watch_seconds) || 0) : 0;
    let todayWatchSeconds =
      row && row.today_date_key === todayKey
        ? Math.max(0, Number(row.today_watch_seconds) || 0)
        : 0;
    let fastStrikes = row ? Math.max(0, Number(row.fast_delta_strikes) || 0) : 0;
    let concurrentStrikes = row ? Math.max(0, Number(row.concurrent_tab_strikes) || 0) : 0;
    let riskFlag = row?.risk_flag || '';
    let suspiciousReason = row?.suspicious_reason || '';

    const lastHbMs =
      row?.last_heartbeat_at instanceof Date ? row.last_heartbeat_at.getTime() : 0;
    const wallElapsedMs = lastHbMs > 0 ? Math.max(0, nowMs - lastHbMs) : 0;
    const wallElapsedSec = lastHbMs > 0 ? Math.round(wallElapsedMs / 1000) : 0;
    const lastSessionId = row?.active_stream_session_id || '';
    const lastMediaKey = row?.active_stream_media_key || '';
    const lastVideoSec = row ? Number(row.last_video_time_sec) || 0 : 0;

    if (
      lastSessionId &&
      lastSessionId !== cleanSessionId &&
      lastHbMs > 0 &&
      wallElapsedSec < ANTI_CHEAT_DEFAULTS.concurrentSessionWindowSec
    ) {
      concurrentStrikes += 1;
      if (
        concurrentStrikes >= ANTI_CHEAT_DEFAULTS.maxConcurrentStrikes &&
        !riskFlag.includes('concurrent_streams')
      ) {
        riskFlag = riskFlag ? `${riskFlag},concurrent_streams` : 'concurrent_streams';
        suspiciousReason = suspiciousReason
          ? `${suspiciousReason}; Multiple simultaneous watch streams detected`
          : 'Multiple simultaneous watch streams detected';
      }
      await client.query(
        `UPDATE watch_telemetry
         SET concurrent_tab_strikes = $2, risk_flag = $3, suspicious_reason = $4, updated_at = NOW()
         WHERE user_id = $1`,
        [input.userId, concurrentStrikes, riskFlag.slice(0, 120), suspiciousReason.slice(0, 300)]
      );
      await client.query('COMMIT');
      return {
        ok: false,
        addedSeconds: 0,
        sessionWatchSeconds: sessionAccumSec,
        verifiedWatchSeconds,
        todayWatchSeconds,
        riskFlag,
        reason: 'concurrent_stream_detected',
      };
    }

    if (input.isBuffering || !input.isPlaying || !input.tabVisible) {
      await client.query(
        `INSERT INTO watch_telemetry (
           user_id, verified_watch_seconds, today_watch_seconds, today_date_key,
           active_stream_session_id, active_stream_media_key, last_heartbeat_at,
           last_video_time_sec, fast_delta_strikes, concurrent_tab_strikes,
           risk_flag, suspicious_reason, updated_at
         )
         VALUES ($1, $2, $3, $4, '', $5, NOW(), -1, $6, $7, $8, $9, NOW())
         ON CONFLICT (user_id) DO UPDATE SET
           today_watch_seconds = EXCLUDED.today_watch_seconds,
           today_date_key = EXCLUDED.today_date_key,
           active_stream_session_id = '',
           active_stream_media_key = EXCLUDED.active_stream_media_key,
           last_heartbeat_at = NOW(),
           last_video_time_sec = -1,
           updated_at = NOW()`,
        [
          input.userId,
          verifiedWatchSeconds,
          todayWatchSeconds,
          todayKey,
          cleanMediaKey,
          fastStrikes,
          concurrentStrikes,
          riskFlag,
          suspiciousReason,
        ]
      );
      await client.query('COMMIT');
      return {
        ok: true,
        addedSeconds: 0,
        sessionWatchSeconds: sessionAccumSec,
        verifiedWatchSeconds,
        todayWatchSeconds,
        riskFlag,
        reason: input.isBuffering ? 'buffering' : 'paused_or_hidden',
      };
    }

    if (
      safeRate > ANTI_CHEAT_DEFAULTS.maxPlaybackRate ||
      safeRate < ANTI_CHEAT_DEFAULTS.minPlaybackRate
    ) {
      await client.query(
        `INSERT INTO watch_telemetry (
           user_id, verified_watch_seconds, today_watch_seconds, today_date_key,
           active_stream_session_id, active_stream_media_key, last_heartbeat_at,
           last_video_time_sec, fast_delta_strikes, concurrent_tab_strikes,
           risk_flag, suspicious_reason, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, NOW(), -1, $7, $8, $9, $10, NOW())
         ON CONFLICT (user_id) DO UPDATE SET
           last_heartbeat_at = NOW(),
           last_video_time_sec = -1,
           updated_at = NOW()`,
        [
          input.userId,
          verifiedWatchSeconds,
          todayWatchSeconds,
          todayKey,
          cleanSessionId,
          cleanMediaKey,
          fastStrikes,
          concurrentStrikes,
          riskFlag,
          suspiciousReason,
        ]
      );
      await client.query('COMMIT');
      return {
        ok: true,
        addedSeconds: 0,
        sessionWatchSeconds: sessionAccumSec,
        verifiedWatchSeconds,
        todayWatchSeconds,
        riskFlag,
        reason: 'invalid_playback_speed',
      };
    }

    if (
      !row ||
      lastSessionId !== cleanSessionId ||
      lastMediaKey !== cleanMediaKey ||
      lastHbMs <= 0 ||
      lastVideoSec < 0
    ) {
      await client.query(
        `INSERT INTO watch_telemetry (
           user_id, verified_watch_seconds, today_watch_seconds, today_date_key,
           active_stream_session_id, active_stream_media_key, last_heartbeat_at,
           last_video_time_sec, fast_delta_strikes, concurrent_tab_strikes,
           risk_flag, suspicious_reason, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7, $8, $9, $10, $11, NOW())
         ON CONFLICT (user_id) DO UPDATE SET
           today_watch_seconds = EXCLUDED.today_watch_seconds,
           today_date_key = EXCLUDED.today_date_key,
           active_stream_session_id = EXCLUDED.active_stream_session_id,
           active_stream_media_key = EXCLUDED.active_stream_media_key,
           last_heartbeat_at = NOW(),
           last_video_time_sec = EXCLUDED.last_video_time_sec,
           updated_at = NOW()`,
        [
          input.userId,
          verifiedWatchSeconds,
          todayWatchSeconds,
          todayKey,
          cleanSessionId,
          cleanMediaKey,
          safeVideoTime,
          fastStrikes,
          concurrentStrikes,
          riskFlag,
          suspiciousReason,
        ]
      );
      await client.query(
        `UPDATE watch_sessions
         SET last_heartbeat_at = NOW(), last_video_time_sec = $2, updated_at = NOW()
         WHERE session_token = $1`,
        [cleanSessionId, safeVideoTime]
      );
      await client.query('COMMIT');
      return {
        ok: true,
        addedSeconds: 0,
        sessionWatchSeconds: sessionAccumSec,
        verifiedWatchSeconds,
        todayWatchSeconds,
        riskFlag,
        reason: 'session_started',
      };
    }

    if (wallElapsedMs < ANTI_CHEAT_DEFAULTS.minHeartbeatIntervalSec * 1000 - 400) {
      if (wallElapsedMs < 8_000) {
        fastStrikes += 1;
        if (
          fastStrikes >= ANTI_CHEAT_DEFAULTS.maxFastDeltaStrikes &&
          !riskFlag.includes('heartbeat_flood')
        ) {
          riskFlag = riskFlag ? `${riskFlag},heartbeat_flood` : 'heartbeat_flood';
          suspiciousReason = suspiciousReason
            ? `${suspiciousReason}; Rapid heartbeat flood detected`
            : 'Rapid heartbeat flood detected';
        }
        await client.query(
          `UPDATE watch_telemetry
           SET fast_delta_strikes = $2, risk_flag = $3, suspicious_reason = $4, updated_at = NOW()
           WHERE user_id = $1`,
          [input.userId, fastStrikes, riskFlag.slice(0, 120), suspiciousReason.slice(0, 300)]
        );
      }
      await client.query('COMMIT');
      return {
        ok: false,
        addedSeconds: 0,
        sessionWatchSeconds: sessionAccumSec,
        verifiedWatchSeconds,
        todayWatchSeconds,
        riskFlag,
        reason: 'heartbeat_too_fast',
      };
    }

    const videoDeltaSec = safeVideoTime - lastVideoSec;
    if (videoDeltaSec <= ANTI_CHEAT_DEFAULTS.minVideoAdvanceSec) {
      await client.query(
        `UPDATE watch_telemetry
         SET last_heartbeat_at = NOW(), last_video_time_sec = $2, updated_at = NOW()
         WHERE user_id = $1`,
        [input.userId, safeVideoTime]
      );
      await client.query(
        `UPDATE watch_sessions
         SET last_heartbeat_at = NOW(), last_video_time_sec = $2, updated_at = NOW()
         WHERE session_token = $1`,
        [cleanSessionId, safeVideoTime]
      );
      await client.query('COMMIT');
      return {
        ok: true,
        addedSeconds: 0,
        sessionWatchSeconds: sessionAccumSec,
        verifiedWatchSeconds,
        todayWatchSeconds,
        riskFlag,
        reason: 'video_not_advancing',
      };
    }

    const maxAllowedVideoDelta = Math.max(
      10,
      wallElapsedSec * ANTI_CHEAT_DEFAULTS.maxSeekRatio + 6
    );
    if (videoDeltaSec > maxAllowedVideoDelta) {
      await client.query(
        `UPDATE watch_telemetry
         SET last_heartbeat_at = NOW(), last_video_time_sec = $2, updated_at = NOW()
         WHERE user_id = $1`,
        [input.userId, safeVideoTime]
      );
      await client.query(
        `UPDATE watch_sessions
         SET last_heartbeat_at = NOW(), last_video_time_sec = $2, updated_at = NOW()
         WHERE session_token = $1`,
        [cleanSessionId, safeVideoTime]
      );
      await client.query('COMMIT');
      return {
        ok: true,
        addedSeconds: 0,
        sessionWatchSeconds: sessionAccumSec,
        verifiedWatchSeconds,
        todayWatchSeconds,
        riskFlag,
        reason: 'seek_jump_ignored',
      };
    }

    if (todayWatchSeconds >= cfg.maxDailyVerifiedWatchSeconds) {
      await client.query(
        `UPDATE watch_telemetry
         SET last_heartbeat_at = NOW(), last_video_time_sec = $2, updated_at = NOW()
         WHERE user_id = $1`,
        [input.userId, safeVideoTime]
      );
      await client.query('COMMIT');
      return {
        ok: true,
        addedSeconds: 0,
        sessionWatchSeconds: sessionAccumSec,
        verifiedWatchSeconds,
        todayWatchSeconds,
        riskFlag,
        reason: 'daily_watch_cap_reached',
      };
    }

    const secCheckSelf = await client.query<{ risk_flag: string }>(
      `SELECT risk_flag FROM user_security_signals WHERE user_id = $1`,
      [input.userId]
    );
    const blockingRiskFlags = getBlockingRiskFlagList(
      riskFlag,
      secCheckSelf.rows[0]?.risk_flag
    );
    const hasRiskFlag = blockingRiskFlags.length > 0;

    if (hasRiskFlag) {
      await client.query(
        `UPDATE watch_telemetry
         SET active_stream_session_id = $2,
             active_stream_media_key = $3,
             last_heartbeat_at = NOW(),
             last_video_time_sec = $4,
             updated_at = NOW()
         WHERE user_id = $1`,
        [input.userId, cleanSessionId, cleanMediaKey, safeVideoTime]
      );
      await client.query('COMMIT');
      return {
        ok: false,
        addedSeconds: 0,
        sessionWatchSeconds: sessionAccumSec,
        verifiedWatchSeconds,
        todayWatchSeconds,
        riskFlag: blockingRiskFlags.join(','),
        antiCheatBlocked: true,
        reason: 'anti_cheat_blocked',
      };
    }

    const rawStep = Math.min(
      wallElapsedSec,
      Math.ceil(videoDeltaSec * 1.15),
      ANTI_CHEAT_DEFAULTS.maxHeartbeatStepSec
    );
    const remainingDaily = Math.max(0, cfg.maxDailyVerifiedWatchSeconds - todayWatchSeconds);
    const addedSeconds = Math.max(0, Math.min(rawStep, remainingDaily));
    verifiedWatchSeconds += addedSeconds;
    todayWatchSeconds += addedSeconds;
    const nextSessionSec = sessionAccumSec + addedSeconds;

    await client.query(
      `UPDATE watch_telemetry
       SET verified_watch_seconds = $2,
           today_watch_seconds = $3,
           today_date_key = $4,
           active_stream_session_id = $5,
           active_stream_media_key = $6,
           last_heartbeat_at = NOW(),
           last_video_time_sec = $7,
           fast_delta_strikes = GREATEST(0, fast_delta_strikes - 1),
           concurrent_tab_strikes = GREATEST(0, concurrent_tab_strikes - 1),
           risk_flag = CASE
             WHEN GREATEST(0, fast_delta_strikes - 1) = 0
              AND GREATEST(0, concurrent_tab_strikes - 1) = 0
              AND (risk_flag LIKE '%concurrent_streams%' OR risk_flag LIKE '%heartbeat_flood%')
             THEN ARRAY_TO_STRING(
               ARRAY_REMOVE(
                 ARRAY_REMOVE(STRING_TO_ARRAY(risk_flag, ','), 'concurrent_streams'),
                 'heartbeat_flood'
               ),
               ','
             )
             ELSE risk_flag
           END,
           updated_at = NOW()
       WHERE user_id = $1`,
      [
        input.userId,
        verifiedWatchSeconds,
        todayWatchSeconds,
        todayKey,
        cleanSessionId,
        cleanMediaKey,
        safeVideoTime,
      ]
    );
    await client.query(
      `UPDATE watch_sessions
       SET accumulated_sec = $2,
           last_heartbeat_at = NOW(),
           last_video_time_sec = $3,
           updated_at = NOW()
       WHERE session_token = $1`,
      [cleanSessionId, nextSessionSec, safeVideoTime]
    );

    if (addedSeconds > 0 && !hasRiskFlag) {
      await client.query(
        `UPDATE referrals
         SET watch_seconds = GREATEST(COALESCE(watch_seconds, 0), $2),
             updated_at = NOW()
         WHERE referee_uid = $1 AND status <> 'rejected_fraud'`,
        [input.userId, verifiedWatchSeconds]
      );
    }

    // Valid Referral Spin grant: minimum 60 seconds verified watch -> +1 Spin (once per referral)
    let referralSpinAwarded = false;
    let referralReferrerUid: string | undefined;

    if (
      !hasRiskFlag &&
      verifiedWatchSeconds >= cfg.referralSpinQualifySeconds
    ) {
      const spinRefRes = await client.query<{
        id: string;
        referrer_uid: string;
        status: string;
        spin_reward_granted: boolean | null;
      }>(
        `SELECT id, referrer_uid, status, COALESCE(spin_reward_granted, FALSE) AS spin_reward_granted
         FROM referrals
         WHERE referee_uid = $1
         FOR UPDATE`,
        [input.userId]
      );
      const spinRef = spinRefRes.rows[0];
      if (
        spinRef &&
        spinRef.status !== 'rejected_fraud' &&
        !spinRef.spin_reward_granted
      ) {
        const spinQuotaRes = await client.query<{
          daily_cnt: string;
          weekly_cnt: string;
        }>(
          `SELECT
             COUNT(*) FILTER (WHERE created_at >= $2 AND created_at < $3)::text AS daily_cnt,
             COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '7 days')::text AS weekly_cnt
           FROM referral_spin_logs
           WHERE referrer_uid = $1`,
          [spinRef.referrer_uid, periodStartAt, nextResetAt]
        );
        const dailySpinCnt = Number(spinQuotaRes.rows[0]?.daily_cnt) || 0;
        const weeklySpinCnt = Number(spinQuotaRes.rows[0]?.weekly_cnt) || 0;

        if (
          dailySpinCnt < cfg.maxDailyReferrals &&
          weeklySpinCnt < cfg.maxWeeklyReferrals
        ) {
          await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
            `spin:${spinRef.referrer_uid}`,
          ]);
          const spinLogIns = await client.query(
            `INSERT INTO referral_spin_logs (id, referral_id, referrer_uid, referee_uid, watch_seconds_at_grant, spins_granted, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, NOW())
             ON CONFLICT (referee_uid) DO NOTHING`,
            [
              crypto.randomUUID(),
              spinRef.id,
              spinRef.referrer_uid,
              input.userId,
              verifiedWatchSeconds,
              cfg.referralSpinRewardTickets,
            ]
          );
          if ((spinLogIns.rowCount ?? 0) > 0) {
            await client.query(
              `UPDATE referrals
               SET spin_reward_granted = TRUE,
                   spin_reward_granted_at = NOW(),
                   status = 'qualified',
                   qualified_at = COALESCE(qualified_at, NOW()),
                   watch_seconds = GREATEST(COALESCE(watch_seconds, 0), $2),
                   updated_at = NOW()
               WHERE id = $1`,
              [spinRef.id, verifiedWatchSeconds]
            );
            await client.query(
              `UPDATE users
               SET spin_tickets = COALESCE(spin_tickets, 0) + $2,
                   updated_at = NOW()
               WHERE uid = $1`,
              [spinRef.referrer_uid, cfg.referralSpinRewardTickets]
            );
            referralSpinAwarded = true;
            referralReferrerUid = spinRef.referrer_uid;
          }
        }
      }
    }

    await client.query('COMMIT');
    return {
      ok: true,
      addedSeconds,
      sessionWatchSeconds: nextSessionSec,
      verifiedWatchSeconds,
      todayWatchSeconds,
      referralSpinAwarded,
      ...(referralReferrerUid ? { referralReferrerUid } : {}),
      riskFlag,
      reason: 'counted',
    };
  } catch (err) {
    try {
      await client?.query('ROLLBACK');
    } catch {
      // Ignore rollback
    }
    if (err instanceof DatabaseUnavailableError) throw err;
    console.warn(
      '[PostgreSQL] recordWatchHeartbeatInDb failed:',
      sanitizeDbErrorMessage(err)
    );
    throw new DatabaseUnavailableError('DATABASE_UNAVAILABLE');
  } finally {
    client?.release();
  }
}

export async function getUserReferralSummaryFromDb(
  userId: string,
  timeZone?: string | null
): Promise<UserReferralSummary> {
  const cfg = getPayoutRuntimeConfig();
  const referralCode = buildReferralCodeForUser(userId);

  const activePool = await requirePointsDbPool();
  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    const { todayKey } = await resolveUserTimeZonePg(client, userId, timeZone, true);
    await client.query(
      `UPDATE users
       SET referral_code = CASE WHEN referral_code = '' THEN $2 ELSE referral_code END
       WHERE uid = $1`,
      [userId, referralCode]
    );

    const selfTel = await client.query<{
      verified_watch_seconds: number;
      today_watch_seconds: number;
      today_date_key: string;
      risk_flag: string;
      sig_risk: string | null;
    }>(
      `SELECT COALESCE(t.verified_watch_seconds, 0) AS verified_watch_seconds,
              COALESCE(t.today_watch_seconds, 0) AS today_watch_seconds,
              COALESCE(t.today_date_key, '') AS today_date_key,
              COALESCE(t.risk_flag, '') AS risk_flag,
              s.risk_flag AS sig_risk
       FROM (SELECT $1::text AS uid) base
       LEFT JOIN watch_telemetry t ON t.user_id = base.uid
       LEFT JOIN user_security_signals s ON s.user_id = base.uid`,
      [userId]
    );

    const refsRes = await client.query<{
      id: string;
      referee_uid: string;
      status: string;
      watch_seconds: number | null;
      spin_reward_granted: boolean | null;
      spin_reward_granted_at: Date | null;
      risk_flag: string;
      suspicious_reason: string;
      qualified_at: Date | null;
      created_at: Date;
      referee_name: string | null;
      verified_watch_seconds: number | null;
    }>(
      `SELECT r.id, r.referee_uid, r.status,
              COALESCE(r.watch_seconds, 0) AS watch_seconds,
              COALESCE(r.spin_reward_granted, FALSE) AS spin_reward_granted,
              r.spin_reward_granted_at,
              r.risk_flag, r.suspicious_reason, r.qualified_at, r.created_at,
              u.display_name AS referee_name,
              COALESCE(t.verified_watch_seconds, 0) AS verified_watch_seconds
       FROM referrals r
       LEFT JOIN users u ON u.uid = r.referee_uid
       LEFT JOIN watch_telemetry t ON t.user_id = r.referee_uid
       WHERE r.referrer_uid = $1
       ORDER BY r.created_at DESC
       LIMIT 50`,
      [userId]
    );

    const items: UserReferralItemView[] = refsRes.rows.map((r) => {
      const verifiedSec = Math.max(
        0,
        Number(r.verified_watch_seconds) || 0,
        Number(r.watch_seconds) || 0
      );
      const spinRewardGranted = Boolean(r.spin_reward_granted);
      const status: ReferralStatus =
        r.status === 'rejected_fraud'
          ? 'rejected_fraud'
          : spinRewardGranted || r.status === 'qualified'
          ? 'qualified'
          : 'pending_watch';
      return {
        id: r.id,
        maskedReferee: maskDisplayNameForFeed(r.referee_name || r.referee_uid),
        status,
        verifiedWatchSeconds: verifiedSec,
        watchSeconds: verifiedSec,
        spinQualifySeconds: cfg.referralSpinQualifySeconds,
        spinRewardGranted,
        spinQualifiedAt:
          r.spin_reward_granted_at instanceof Date
            ? r.spin_reward_granted_at.toISOString()
            : null,
        spinsAwarded: spinRewardGranted ? cfg.referralSpinRewardTickets : 0,
        riskFlag: r.risk_flag || undefined,
        suspiciousReason: r.suspicious_reason || undefined,
        qualifiedAt:
          r.qualified_at instanceof Date ? r.qualified_at.toISOString() : null,
        createdAt:
          r.created_at instanceof Date
            ? r.created_at.toISOString()
            : new Date().toISOString(),
      };
    });

    const selfReferredRes = await client.query<{
      status: string;
      referral_code: string;
      suspicious_reason: string | null;
      created_at: Date | string;
    }>(
      `SELECT status, referral_code, suspicious_reason, created_at
       FROM referrals
       WHERE referee_uid = $1
       LIMIT 1`,
      [userId]
    );
    const selfRefRow = selfReferredRes.rows[0] || null;

    const tRow = selfTel.rows[0];
    const validSpinItems = items.filter((i) => i.spinRewardGranted);
    const pendingItems = items.filter((i) => i.status === 'pending_watch');
    const rejectedItems = items.filter((i) => i.status === 'rejected_fraud');
    return {
      referralCode,
      referralSpinQualifySeconds: cfg.referralSpinQualifySeconds,
      referralSpinRewardTickets: cfg.referralSpinRewardTickets,
      hasReferrer: Boolean(selfRefRow),
      referredBy: selfRefRow
        ? {
            status: (['pending_watch', 'qualified', 'rejected_fraud'].includes(selfRefRow.status)
              ? selfRefRow.status
              : 'pending_watch') as ReferralStatus,
            referralCode: String(selfRefRow.referral_code || ''),
            ...(selfRefRow.suspicious_reason
              ? { suspiciousReason: String(selfRefRow.suspicious_reason) }
              : {}),
            createdAt:
              selfRefRow.created_at instanceof Date
                ? selfRefRow.created_at.toISOString()
                : new Date(String(selfRefRow.created_at || Date.now())).toISOString(),
          }
        : null,
      verifiedWatchSeconds: Math.max(0, Number(tRow?.verified_watch_seconds) || 0),
      todayWatchSeconds:
        tRow && tRow.today_date_key === todayKey
          ? Math.max(0, Number(tRow.today_watch_seconds) || 0)
          : 0,
      maxDailyVerifiedWatchSeconds: cfg.maxDailyVerifiedWatchSeconds,
      riskFlag: tRow?.sig_risk || tRow?.risk_flag || '',
      stats: {
        totalInvited: pendingItems.length + validSpinItems.length,
        pendingCount: pendingItems.length,
        validSpinCount: validSpinItems.length,
        rejectedCount: rejectedItems.length,
        totalSpinsEarned: validSpinItems.reduce((acc, i) => acc + i.spinsAwarded, 0),
      },
      referrals: items,
    };
  } catch (err) {
    if (err instanceof DatabaseUnavailableError) throw err;
    console.warn(
      '[PostgreSQL] getUserReferralSummaryFromDb failed:',
      sanitizeDbErrorMessage(err)
    );
    throw new DatabaseUnavailableError('DATABASE_UNAVAILABLE');
  } finally {
    client?.release();
  }
}

// --- Server-Verified 4-Episode Ad Block Unlocks ---

export const MANDATORY_AD_URLS = [
  'https://uplcm.com/4/12468744',
  'https://uplcm.com/4/12468752',
  'https://uplcm.com/4/12468757',
  'https://affectionatestorage.com/eb1kNq',
] as const;

const MANDATORY_AD_URL_SET = new Set<string>(MANDATORY_AD_URLS);
const AD_UNLOCK_TTL_MS = 24 * 60 * 60 * 1000;

interface AdUnlockFallbackEntry {
  blockStart: number;
  adUrl1: string;
  adUrl2: string;
  adsCompleted: 0 | 1 | 2;
  updatedAt: number;
  expiresAt: number;
}

export interface ServerAdBlockStatusResult {
  unlockedBlocks: number[];
  blockStart: number;
  blockEnd: number;
  adsCompleted: 0 | 1 | 2;
  allowed: boolean;
  adUrls: string[];
  lastAdUrl: string;
  /** True when the actor is a linked Telegram user with an active 24-hour free pass. */
  freePassActive?: boolean;
  /** ISO expiry of the active free pass, when freePassActive is true. */
  freePassUntil?: string | null;
}

const adUnlockMemoryFallback = new Map<string, AdUnlockFallbackEntry[]>();

export function _resetAdUnlockFallbackForTest(): void {
  adUnlockMemoryFallback.clear();
}

export function getEpisodeAdBlockStartServer(ep: number): number {
  if (!Number.isFinite(ep)) return 0;
  const n = Math.floor(ep);
  if (n < 2) return 0;
  return Math.floor((n - 2) / 4) * 4 + 2;
}

function clampServerAdsCompleted(value: unknown): 0 | 1 | 2 {
  const n = Number(value);
  if (n >= 2) return 2;
  if (n >= 1) return 1;
  return 0;
}

function pruneAndGetFallbackEntries(actorKey: string, mediaKey: string): AdUnlockFallbackEntry[] {
  const mapKey = `${actorKey}::${mediaKey}`;
  const now = Date.now();
  const list = adUnlockMemoryFallback.get(mapKey) || [];
  const valid = list.filter((item) => item.expiresAt > now);
  if (valid.length !== list.length) {
    if (valid.length > 0) adUnlockMemoryFallback.set(mapKey, valid);
    else adUnlockMemoryFallback.delete(mapKey);
  }
  return valid;
}

function getFallbackAdUnlockList(actorKey: string, mediaKey: string): number[] {
  const valid = pruneAndGetFallbackEntries(actorKey, mediaKey);
  return Array.from(
    new Set(valid.filter((item) => item.adsCompleted >= 2).map((item) => item.blockStart))
  ).sort((a, b) => a - b);
}

function getFallbackAdBlockStatus(
  actorKey: string,
  mediaKey: string,
  episodeNumber: number
): ServerAdBlockStatusResult {
  const valid = pruneAndGetFallbackEntries(actorKey, mediaKey);
  const unlockedBlocks = Array.from(
    new Set(valid.filter((item) => item.adsCompleted >= 2).map((item) => item.blockStart))
  ).sort((a, b) => a - b);
  const blockStart = getEpisodeAdBlockStartServer(episodeNumber);
  const blockEnd = blockStart > 0 ? blockStart + 3 : 1;
  const latestEntry = valid.reduce<AdUnlockFallbackEntry | null>(
    (best, cur) => (!best || cur.updatedAt > best.updatedAt ? cur : best),
    null
  );
  const lastAdUrl = latestEntry ? latestEntry.adUrl2 || latestEntry.adUrl1 || '' : '';

  if (blockStart === 0) {
    return {
      unlockedBlocks,
      blockStart: 0,
      blockEnd: 1,
      adsCompleted: 0,
      allowed: true,
      adUrls: [],
      lastAdUrl,
    };
  }

  const target = valid.find((item) => item.blockStart === blockStart);
  const adsCompleted: 0 | 1 | 2 = target ? target.adsCompleted : 0;
  const adUrls = target
    ? [target.adUrl1, target.adUrl2].filter((u) => Boolean(u && u.trim()))
    : [];
  return {
    unlockedBlocks,
    blockStart,
    blockEnd,
    adsCompleted,
    allowed: adsCompleted === 2,
    adUrls,
    lastAdUrl,
  };
}

export async function getUnlockedAdBlocksForActor(
  actorKey: string,
  mediaKey: string
): Promise<number[]> {
  const cleanActor = (actorKey || '').trim().slice(0, 140);
  const cleanMedia = (mediaKey || '').trim().slice(0, 160);
  if (!cleanActor || !cleanMedia) return [];

  const activePool = getPool();
  if (!activePool || !(await ensureDatabaseReady()) || !dbAvailable) {
    return getFallbackAdUnlockList(cleanActor, cleanMedia);
  }

  try {
    const res = await dbQuery<{ block_start: number }>(
      `SELECT block_start
       FROM episode_ad_unlocks
       WHERE actor_key = $1
         AND media_key = $2
         AND ads_completed >= 2
         AND expires_at > NOW()
       ORDER BY block_start ASC`,
      [cleanActor, cleanMedia]
    );
    if (!res) {
      return getFallbackAdUnlockList(cleanActor, cleanMedia);
    }
    return res.rows
      .map((r) => Number(r.block_start))
      .filter((n) => Number.isInteger(n) && n >= 2);
  } catch {
    return getFallbackAdUnlockList(cleanActor, cleanMedia);
  }
}

export async function getAdUnlockStatusForActor(
  actorKey: string,
  mediaKey: string,
  episodeNumber = 1
): Promise<ServerAdBlockStatusResult> {
  const cleanActor = (actorKey || '').trim().slice(0, 140);
  const cleanMedia = (mediaKey || '').trim().slice(0, 160);
  const blockStart = getEpisodeAdBlockStartServer(episodeNumber);
  const blockEnd = blockStart > 0 ? blockStart + 3 : 1;
  if (!cleanActor || !cleanMedia) {
    return {
      unlockedBlocks: [],
      blockStart,
      blockEnd,
      adsCompleted: 0,
      allowed: blockStart === 0,
      adUrls: [],
      lastAdUrl: '',
    };
  }

  const activePool = getPool();
  if (!activePool || !(await ensureDatabaseReady()) || !dbAvailable) {
    return getFallbackAdBlockStatus(cleanActor, cleanMedia, episodeNumber);
  }

  try {
    const res = await dbQuery<{
      block_start: number;
      ad_url: string;
      ad_url_2: string;
      ads_completed: number;
      unlocked_at: Date | string;
    }>(
      `SELECT block_start, ad_url, ad_url_2, ads_completed, unlocked_at
       FROM episode_ad_unlocks
       WHERE actor_key = $1
         AND media_key = $2
         AND expires_at > NOW()
       ORDER BY unlocked_at DESC`,
      [cleanActor, cleanMedia]
    );
    if (!res) {
      return getFallbackAdBlockStatus(cleanActor, cleanMedia, episodeNumber);
    }

    const rows = res.rows;
    const unlockedBlocks = rows
      .filter((r) => Number(r.ads_completed) >= 2 && Number.isInteger(Number(r.block_start)) && Number(r.block_start) >= 2)
      .map((r) => Number(r.block_start))
      .sort((a, b) => a - b);
    const latest = rows[0];
    const lastAdUrl = latest ? String(latest.ad_url_2 || latest.ad_url || '').trim() : '';

    // Free Pass: a signed-in user whose 24-hour Telegram free pass is still active
    // unlocks every episode block without watching sponsor ads. Only applies to
    // actor keys shaped `user:<uid>` (the auth session uid); anonymous ad actors
    // can never hold a pass. A lookup failure degrades to "no pass", never to a
    // broken ad gate.
    let freePassActive = false;
    let freePassUntil: string | null = null;
    if (cleanActor.startsWith('user:')) {
      const uid = cleanActor.slice('user:'.length);
      if (uid) {
        try {
          const passRes = await dbQuery<{ free_pass_until: Date | string | null }>(
            `SELECT free_pass_until FROM users WHERE uid = $1 AND free_pass_until > NOW() LIMIT 1`,
            [uid]
          );
          const rawUntil = passRes?.rows[0]?.free_pass_until;
          if (rawUntil) {
            freePassActive = true;
            freePassUntil =
              rawUntil instanceof Date ? rawUntil.toISOString() : String(rawUntil);
          }
        } catch {
          // Ignore: free-pass lookup must never break the ad gate.
        }
      }
    }
    const effectiveUnlockedBlocks =
      freePassActive && blockStart >= 2
        ? Array.from(new Set([...unlockedBlocks, blockStart])).sort((a, b) => a - b)
        : unlockedBlocks;

    if (blockStart === 0) {
      return {
        unlockedBlocks: effectiveUnlockedBlocks,
        blockStart: 0,
        blockEnd: 1,
        adsCompleted: 0,
        allowed: true,
        adUrls: [],
        lastAdUrl,
        freePassActive,
        freePassUntil,
      };
    }

    const target = rows.find((r) => Number(r.block_start) === blockStart);
    const adsCompleted: 0 | 1 | 2 =
      freePassActive && blockStart >= 2
        ? 2
        : target
          ? clampServerAdsCompleted(target.ads_completed)
          : 0;
    const adUrls = target
      ? [String(target.ad_url || '').trim(), String(target.ad_url_2 || '').trim()].filter(Boolean)
      : [];

    return {
      unlockedBlocks: effectiveUnlockedBlocks,
      blockStart,
      blockEnd,
      adsCompleted,
      allowed: freePassActive ? true : adsCompleted === 2,
      adUrls,
      lastAdUrl,
      freePassActive,
      freePassUntil,
    };
  } catch {
    return getFallbackAdBlockStatus(cleanActor, cleanMedia, episodeNumber);
  }
}

function recordAdBlockUnlockFallback(input: {
  actorKey: string;
  mediaKey: string;
  blockStart: number;
  blockEnd: number;
  adUrl: string;
  adStep: 1 | 2;
}): {
  ok: boolean;
  reason?: 'step1_required' | 'duplicate_ad_url';
  blockStart: number;
  blockEnd: number;
  adsCompleted: 0 | 1 | 2;
  allowed: boolean;
  adUrls: string[];
  lastAdUrl: string;
  unlockedBlocks: number[];
  source: 'memory';
} {
  const mapKey = `${input.actorKey}::${input.mediaKey}`;
  const now = Date.now();
  const list = pruneAndGetFallbackEntries(input.actorKey, input.mediaKey);
  const existingIdx = list.findIndex((item) => item.blockStart === input.blockStart);
  const existing = existingIdx >= 0 ? list[existingIdx] : null;
  const currentLastUrl =
    list.reduce<AdUnlockFallbackEntry | null>(
      (best, cur) => (!best || cur.updatedAt > best.updatedAt ? cur : best),
      null
    );
  const prevLastAdUrl = currentLastUrl ? currentLastUrl.adUrl2 || currentLastUrl.adUrl1 || '' : '';

  if (existing && existing.adsCompleted >= 2) {
    return {
      ok: true,
      blockStart: input.blockStart,
      blockEnd: input.blockEnd,
      adsCompleted: 2,
      allowed: true,
      adUrls: [existing.adUrl1, existing.adUrl2].filter(Boolean),
      lastAdUrl: prevLastAdUrl || existing.adUrl2 || existing.adUrl1,
      unlockedBlocks: getFallbackAdUnlockList(input.actorKey, input.mediaKey),
      source: 'memory',
    };
  }

  if (input.adStep === 2) {
    if (!existing || existing.adsCompleted < 1 || !existing.adUrl1) {
      return {
        ok: false,
        reason: 'step1_required',
        blockStart: input.blockStart,
        blockEnd: input.blockEnd,
        adsCompleted: 0,
        allowed: false,
        adUrls: [],
        lastAdUrl: prevLastAdUrl,
        unlockedBlocks: getFallbackAdUnlockList(input.actorKey, input.mediaKey),
        source: 'memory',
      };
    }
    if (existing.adUrl1 === input.adUrl) {
      return {
        ok: false,
        reason: 'duplicate_ad_url',
        blockStart: input.blockStart,
        blockEnd: input.blockEnd,
        adsCompleted: 1,
        allowed: false,
        adUrls: [existing.adUrl1],
        lastAdUrl: existing.adUrl1,
        unlockedBlocks: getFallbackAdUnlockList(input.actorKey, input.mediaKey),
        source: 'memory',
      };
    }
    const updated: AdUnlockFallbackEntry = {
      blockStart: input.blockStart,
      adUrl1: existing.adUrl1,
      adUrl2: input.adUrl,
      adsCompleted: 2,
      updatedAt: now,
      expiresAt: now + AD_UNLOCK_TTL_MS,
    };
    const nextList = list.filter((item) => item.blockStart !== input.blockStart);
    nextList.push(updated);
    adUnlockMemoryFallback.set(mapKey, nextList);
    return {
      ok: true,
      blockStart: input.blockStart,
      blockEnd: input.blockEnd,
      adsCompleted: 2,
      allowed: true,
      adUrls: [updated.adUrl1, updated.adUrl2],
      lastAdUrl: updated.adUrl2,
      unlockedBlocks: getFallbackAdUnlockList(input.actorKey, input.mediaKey),
      source: 'memory',
    };
  }

  // adStep === 1
  const entry1: AdUnlockFallbackEntry = {
    blockStart: input.blockStart,
    adUrl1: input.adUrl,
    adUrl2: '',
    adsCompleted: 1,
    updatedAt: now,
    expiresAt: now + AD_UNLOCK_TTL_MS,
  };
  const nextList = list.filter((item) => item.blockStart !== input.blockStart);
  nextList.push(entry1);
  if (adUnlockMemoryFallback.size > 10_000) {
    const oldestKey = adUnlockMemoryFallback.keys().next().value;
    if (oldestKey) adUnlockMemoryFallback.delete(oldestKey);
  }
  adUnlockMemoryFallback.set(mapKey, nextList);
  return {
    ok: true,
    blockStart: input.blockStart,
    blockEnd: input.blockEnd,
    adsCompleted: 1,
    allowed: false,
    adUrls: [entry1.adUrl1],
    lastAdUrl: entry1.adUrl1,
    unlockedBlocks: getFallbackAdUnlockList(input.actorKey, input.mediaKey),
    source: 'memory',
  };
}

export async function recordAdBlockUnlock(input: {
  actorKey: string;
  mediaKey: string;
  episodeNumber: number;
  adUrl: string;
  adStep?: number;
  ipHash?: string;
}): Promise<{
  ok: boolean;
  reason?:
    | 'invalid_ad_url'
    | 'invalid_input'
    | 'invalid_ad_step'
    | 'step1_required'
    | 'duplicate_ad_url';
  blockStart: number;
  blockEnd: number;
  adsCompleted: 0 | 1 | 2;
  allowed: boolean;
  adUrls: string[];
  lastAdUrl: string;
  unlockedBlocks: number[];
  source: 'database' | 'memory';
}> {
  const cleanActor = (input.actorKey || '').trim().slice(0, 140);
  const cleanMedia = (input.mediaKey || '').trim().slice(0, 160);
  const cleanUrl = (input.adUrl || '').trim();
  const blockStart = getEpisodeAdBlockStartServer(input.episodeNumber);
  if (!cleanActor || !cleanMedia) {
    return {
      ok: false,
      reason: 'invalid_input',
      blockStart: 0,
      blockEnd: 1,
      adsCompleted: 0,
      allowed: false,
      adUrls: [],
      lastAdUrl: '',
      unlockedBlocks: [],
      source: 'memory',
    };
  }
  if (blockStart === 0) {
    const status = await getAdUnlockStatusForActor(cleanActor, cleanMedia, 1);
    return {
      ok: true,
      blockStart: 0,
      blockEnd: 1,
      adsCompleted: 0,
      allowed: true,
      adUrls: [],
      lastAdUrl: status.lastAdUrl,
      unlockedBlocks: status.unlockedBlocks,
      source: 'memory',
    };
  }

  const parsedStep = input.adStep === undefined ? 0 : Math.floor(Number(input.adStep));
  if (parsedStep !== 1 && parsedStep !== 2) {
    const status = await getAdUnlockStatusForActor(cleanActor, cleanMedia, input.episodeNumber);
    return {
      ok: false,
      reason: 'invalid_ad_step',
      blockStart,
      blockEnd: blockStart + 3,
      adsCompleted: status.adsCompleted,
      allowed: status.allowed,
      adUrls: status.adUrls,
      lastAdUrl: status.lastAdUrl,
      unlockedBlocks: status.unlockedBlocks,
      source: 'memory',
    };
  }
  const adStep: 1 | 2 = parsedStep;

  if (!MANDATORY_AD_URL_SET.has(cleanUrl)) {
    const status = await getAdUnlockStatusForActor(cleanActor, cleanMedia, input.episodeNumber);
    return {
      ok: false,
      reason: 'invalid_ad_url',
      blockStart,
      blockEnd: blockStart + 3,
      adsCompleted: status.adsCompleted,
      allowed: status.allowed,
      adUrls: status.adUrls,
      lastAdUrl: status.lastAdUrl,
      unlockedBlocks: status.unlockedBlocks,
      source: 'memory',
    };
  }

  const blockEnd = blockStart + 3;
  const activePool = getPool();
  if (!activePool || !(await ensureDatabaseReady()) || !dbAvailable) {
    return recordAdBlockUnlockFallback({
      actorKey: cleanActor,
      mediaKey: cleanMedia,
      blockStart,
      blockEnd,
      adUrl: cleanUrl,
      adStep,
    });
  }

  let client: PoolClient | null = null;
  try {
    client = await activePool.connect();
    await client.query('BEGIN');

    const currentRes = await client.query<{
      ad_url: string;
      ad_url_2: string;
      ads_completed: number;
    }>(
      `SELECT ad_url, ad_url_2, ads_completed
       FROM episode_ad_unlocks
       WHERE actor_key = $1
         AND media_key = $2
         AND block_start = $3
         AND expires_at > NOW()
       FOR UPDATE`,
      [cleanActor, cleanMedia, blockStart]
    );
    const existingRow = currentRes.rows[0];
    const existingCompleted = existingRow ? clampServerAdsCompleted(existingRow.ads_completed) : 0;
    const existingUrl1 = existingRow ? String(existingRow.ad_url || '').trim() : '';
    const existingUrl2 = existingRow ? String(existingRow.ad_url_2 || '').trim() : '';

    const loadUnlocked = async (): Promise<number[]> => {
      const listRes = await client!.query<{ block_start: number }>(
        `SELECT block_start
         FROM episode_ad_unlocks
         WHERE actor_key = $1
           AND media_key = $2
           AND ads_completed >= 2
           AND expires_at > NOW()
         ORDER BY block_start ASC`,
        [cleanActor, cleanMedia]
      );
      return listRes.rows
        .map((r) => Number(r.block_start))
        .filter((n) => Number.isInteger(n) && n >= 2);
    };

    if (existingCompleted >= 2) {
      const unlockedBlocks = await loadUnlocked();
      await client.query('COMMIT');
      return {
        ok: true,
        blockStart,
        blockEnd,
        adsCompleted: 2,
        allowed: true,
        adUrls: [existingUrl1, existingUrl2].filter(Boolean),
        lastAdUrl: existingUrl2 || existingUrl1,
        unlockedBlocks,
        source: 'database',
      };
    }

    if (adStep === 2) {
      if (existingCompleted < 1 || !existingUrl1) {
        const unlockedBlocks = await loadUnlocked();
        await client.query('ROLLBACK');
        return {
          ok: false,
          reason: 'step1_required',
          blockStart,
          blockEnd,
          adsCompleted: 0,
          allowed: false,
          adUrls: [],
          lastAdUrl: '',
          unlockedBlocks,
          source: 'database',
        };
      }
      if (existingUrl1 === cleanUrl) {
        const unlockedBlocks = await loadUnlocked();
        await client.query('ROLLBACK');
        return {
          ok: false,
          reason: 'duplicate_ad_url',
          blockStart,
          blockEnd,
          adsCompleted: 1,
          allowed: false,
          adUrls: [existingUrl1],
          lastAdUrl: existingUrl1,
          unlockedBlocks,
          source: 'database',
        };
      }

      await client.query(
        `UPDATE episode_ad_unlocks
         SET ad_url_2 = $4,
             ads_completed = 2,
             ip_hash = $5,
             unlocked_at = NOW(),
             expires_at = NOW() + INTERVAL '24 hours'
         WHERE actor_key = $1
           AND media_key = $2
           AND block_start = $3`,
        [cleanActor, cleanMedia, blockStart, cleanUrl, (input.ipHash || '').slice(0, 128)]
      );
      const unlockedBlocks = await loadUnlocked();
      await client.query('COMMIT');
      return {
        ok: true,
        blockStart,
        blockEnd,
        adsCompleted: 2,
        allowed: true,
        adUrls: [existingUrl1, cleanUrl],
        lastAdUrl: cleanUrl,
        unlockedBlocks,
        source: 'database',
      };
    }

    // adStep === 1
    await client.query(
      `INSERT INTO episode_ad_unlocks (
         actor_key, media_key, block_start, ad_url, ad_url_2, ads_completed, ip_hash, unlocked_at, expires_at
       )
       VALUES ($1, $2, $3, $4, '', 1, $5, NOW(), NOW() + INTERVAL '24 hours')
       ON CONFLICT (actor_key, media_key, block_start) DO UPDATE SET
         ad_url = EXCLUDED.ad_url,
         ad_url_2 = '',
         ads_completed = 1,
         ip_hash = EXCLUDED.ip_hash,
         unlocked_at = NOW(),
         expires_at = NOW() + INTERVAL '24 hours'
       WHERE episode_ad_unlocks.ads_completed < 2
          OR episode_ad_unlocks.expires_at <= NOW()`,
      [cleanActor, cleanMedia, blockStart, cleanUrl, (input.ipHash || '').slice(0, 128)]
    );
    const unlockedBlocks = await loadUnlocked();
    await client.query('COMMIT');
    return {
      ok: true,
      blockStart,
      blockEnd,
      adsCompleted: 1,
      allowed: false,
      adUrls: [cleanUrl],
      lastAdUrl: cleanUrl,
      unlockedBlocks,
      source: 'database',
    };
  } catch (err) {
    if (client) {
      await client.query('ROLLBACK').catch(() => {});
    }
    console.warn(
      '[PostgreSQL] recordAdBlockUnlock failed, falling back to signed memory store:',
      sanitizeDbErrorMessage(err)
    );
    return recordAdBlockUnlockFallback({
      actorKey: cleanActor,
      mediaKey: cleanMedia,
      blockStart,
      blockEnd,
      adUrl: cleanUrl,
      adStep,
    });
  } finally {
    client?.release();
  }
}

// --- Telegram Channel Daily Digest Queries & Anti-Duplicate Logging ---

export type TelegramDigestSlot = '09' | '13' | '17' | '21';
export type TelegramDigestLogStatus = 'sent' | 'skipped' | 'failed' | 'dry_run';

export interface DigestDramaCandidate {
  dramaId: string;
  provider: string;
  slug: string;
  title: string;
  description: string;
  cover: string;
  rating: number | null;
  chapterCount: number;
  genres: string[];
  popularityScore: number;
  dailyViews: number;
  weeklyViews: number;
  totalViews: number;
  updatedAtMs: number;
  createdAtMs: number;
}

export interface TelegramDigestLogEntry {
  id: string;
  digestDate: string;
  slot: TelegramDigestSlot;
  slotName: string;
  channelId: string;
  status: TelegramDigestLogStatus;
  dramaKeys: string[];
  primaryDramaKey: string;
  primaryDramaTitle: string;
  messageId: number | null;
  messageText: string;
  errorMessage: string;
  createdAt: string;
  updatedAt: string;
}

export interface TelegramDigestContextState {
  dbHealthy: boolean;
  sentSlotsToday: Set<TelegramDigestSlot>;
  sentDramaKeysTodayFor13And21: Set<string>;
  yesterdayHotTodayKey: string | null;
  yesterdayNightPickKey: string | null;
}

const DIGEST_LOGS_FALLBACK_PATH = path.resolve(
  process.cwd(),
  '.cache',
  'telegram-digest-logs.json'
);
const MAX_FALLBACK_DIGEST_LOGS = 200;
let fallbackDigestLogs: TelegramDigestLogEntry[] | null = null;

function shouldUseDigestDiskFallback(): boolean {
  return (
    !isTestProcessForStats() &&
    process.env.KD_DISABLE_DISK_CACHE !== '1'
  );
}

function loadFallbackDigestLogs(): TelegramDigestLogEntry[] {
  if (fallbackDigestLogs) return fallbackDigestLogs;
  if (shouldUseDigestDiskFallback()) {
    try {
      if (fs.existsSync(DIGEST_LOGS_FALLBACK_PATH)) {
        const parsed = JSON.parse(
          fs.readFileSync(DIGEST_LOGS_FALLBACK_PATH, 'utf-8')
        );
        if (Array.isArray(parsed)) {
          fallbackDigestLogs = parsed.slice(-MAX_FALLBACK_DIGEST_LOGS);
          return fallbackDigestLogs;
        }
      }
    } catch {
      // Ignore corrupt fallback file
    }
  }
  fallbackDigestLogs = [];
  return fallbackDigestLogs;
}

function saveFallbackDigestLogs(entries: TelegramDigestLogEntry[]): void {
  if (!shouldUseDigestDiskFallback()) return;
  try {
    const dir = path.dirname(DIGEST_LOGS_FALLBACK_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmp = `${DIGEST_LOGS_FALLBACK_PATH}.tmp`;
    fs.writeFileSync(
      tmp,
      JSON.stringify(entries.slice(-MAX_FALLBACK_DIGEST_LOGS), null, 2),
      'utf-8'
    );
    fs.renameSync(tmp, DIGEST_LOGS_FALLBACK_PATH);
  } catch {
    // Non-fatal fallback persistence error
  }
}

export function _clearTelegramDigestLogFallbackForTest(): void {
  fallbackDigestLogs = [];
}

const DIGEST_DB_QUERY_TIMEOUT_MS = 8_000;

async function dbQueryDigestWithTimeout<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params: unknown[] = [],
  timeoutMs = DIGEST_DB_QUERY_TIMEOUT_MS
): Promise<{ ok: true; rows: T[] } | { ok: false; reason: string }> {
  const activePool = getPool();
  if (!activePool) {
    return { ok: false, reason: 'database_not_configured' };
  }
  const readyPromise = ensureDatabaseReady();
  const ready = await Promise.race<boolean>([
    readyPromise,
    new Promise<boolean>((resolve) =>
      setTimeout(() => resolve(false), timeoutMs)
    ),
  ]);
  if (!ready || !dbAvailable) {
    return {
      ok: false,
      reason: lastDbFailureReason
        ? `database_unavailable: ${lastDbFailureReason}`
        : 'database_unavailable_or_slow',
    };
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const res = await Promise.race<QueryResult<T> | null>([
      activePool.query<T>(sql, params),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
        timer.unref?.();
      }),
    ]);
    if (!res) {
      return { ok: false, reason: 'database_query_timeout' };
    }
    return { ok: true, rows: res.rows };
  } catch (err) {
    return {
      ok: false,
      reason: `database_query_error: ${sanitizeDbErrorMessage(err)}`,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function makeDigestDramaKey(provider: string, dramaId: string): string {
  return `${String(provider || '').trim().toLowerCase()}:${String(dramaId || '').trim()}`;
}

function normalizeDigestCandidateRow(raw: {
  drama_id: string;
  provider: string;
  slug?: string | null;
  title?: string | null;
  description?: string | null;
  cover?: string | null;
  rating?: number | string | null;
  chapter_count?: number | string | null;
  genres?: string[] | null;
  popularity_score?: number | string | null;
  daily_views?: number | string | null;
  weekly_views?: number | string | null;
  total_views?: number | string | null;
  updated_at?: Date | string | null;
  created_at?: Date | string | null;
  drama_json?: Record<string, unknown> | null;
  item_json?: Record<string, unknown> | null;
}): DigestDramaCandidate | null {
  const dramaId = String(raw.drama_id || '').trim();
  const provider = String(raw.provider || '').trim() || 'DramaBoxV2';
  if (!dramaId || /^(LK21|LOOKSERIES)$/i.test(provider)) return null;
  if (
    isDramaMarkedDeleted({ slug: raw.slug, dramaId, provider }) ||
    isDramaMarkedUnavailable({ slug: raw.slug, dramaId, provider })
  ) {
    return null;
  }

  const json =
    (raw.drama_json && typeof raw.drama_json === 'object' ? raw.drama_json : null) ||
    (raw.item_json && typeof raw.item_json === 'object' ? raw.item_json : null) ||
    {};

  const title = String(
    raw.title ||
      json.title ||
      json.bookName ||
      json.name ||
      json.dramaName ||
      ''
  ).trim();
  if (!title) return null;

  const slug = resolveCanonicalDramaSlug({
    title,
    slug: String(raw.slug || json.slug || '').trim(),
    bookId: dramaId,
    provider,
  });
  if (!slug) return null;

  const description = String(
    raw.description || json.description || json.introduction || json.synopsis || ''
  ).trim();

  const cover = String(
    raw.cover ||
      json.cover ||
      json.coverVt ||
      json.coverHz ||
      json.coverWap ||
      json.poster_url ||
      json.posterUrl ||
      json.poster ||
      json.thumbnail ||
      json.thumb ||
      json.image ||
      ''
  ).trim();

  const rawRating = Number(
    raw.rating ?? json.rating ?? json.score ?? json.star ?? NaN
  );
  const rating =
    Number.isFinite(rawRating) && rawRating > 0 && rawRating <= 10
      ? Number(rawRating.toFixed(1))
      : null;

  const chapterCount = Math.max(
    1,
    Number(raw.chapter_count || json.chapterCount || json.episodes || 1) || 1
  );

  const rawGenres = Array.isArray(raw.genres) && raw.genres.length > 0
    ? raw.genres
    : Array.isArray(json.tags)
      ? (json.tags as unknown[]).map((t) => String(t || '').trim())
      : Array.isArray(json.genres)
        ? (json.genres as unknown[]).map((t) => String(t || '').trim())
        : [];
  const genres = Array.from(
    new Set(rawGenres.map((g) => String(g || '').trim()).filter(Boolean))
  ).slice(0, 4);

  const updatedAtMs = raw.updated_at ? new Date(raw.updated_at).getTime() : 0;
  const createdAtMs = raw.created_at ? new Date(raw.created_at).getTime() : updatedAtMs;

  return {
    dramaId,
    provider,
    slug,
    title,
    description,
    cover,
    rating,
    chapterCount,
    genres,
    popularityScore: Math.max(0, Number(raw.popularity_score || json.popularityScore || 0) || 0),
    dailyViews: Math.max(0, Number(raw.daily_views || 0) || 0),
    weeklyViews: Math.max(0, Number(raw.weekly_views || 0) || 0),
    totalViews: Math.max(0, Number(raw.total_views || 0) || 0),
    updatedAtMs: Number.isFinite(updatedAtMs) ? updatedAtMs : 0,
    createdAtMs: Number.isFinite(createdAtMs) ? createdAtMs : 0,
  };
}

export async function getTelegramDigestContextFromDb(
  todayWib: string,
  yesterdayWib: string
): Promise<TelegramDigestContextState> {
  const sentSlotsToday = new Set<TelegramDigestSlot>();
  const sentDramaKeysTodayFor13And21 = new Set<string>();
  let yesterdayHotTodayKey: string | null = null;
  let yesterdayNightPickKey: string | null = null;

  const activePool = getPool();
  if (!activePool) {
    const logs = loadFallbackDigestLogs();
    for (const row of logs) {
      if (row.status !== 'sent') continue;
      const slotStr = String(row.slot);
      if (row.digestDate === todayWib) {
        sentSlotsToday.add(row.slot);
        if (slotStr === '13' || slotStr === '21' || slotStr === '19') {
          if (row.primaryDramaKey) sentDramaKeysTodayFor13And21.add(row.primaryDramaKey);
          for (const k of row.dramaKeys || []) {
            if (k) sentDramaKeysTodayFor13And21.add(k);
          }
        }
      } else if (row.digestDate === yesterdayWib) {
        if (slotStr === '13' && row.primaryDramaKey && !yesterdayHotTodayKey) {
          yesterdayHotTodayKey = row.primaryDramaKey;
        }
        if ((slotStr === '21' || slotStr === '19') && row.primaryDramaKey && !yesterdayNightPickKey) {
          yesterdayNightPickKey = row.primaryDramaKey;
        }
      }
    }
    return {
      dbHealthy: false,
      sentSlotsToday,
      sentDramaKeysTodayFor13And21,
      yesterdayHotTodayKey,
      yesterdayNightPickKey,
    };
  }

  const res = await dbQueryDigestWithTimeout<{
    digest_date: string;
    slot: TelegramDigestSlot;
    primary_drama_key: string;
    drama_keys: string[] | null;
  }>(
    `SELECT digest_date, slot, primary_drama_key, drama_keys
     FROM telegram_digest_logs
     WHERE status = 'sent'
       AND digest_date IN ($1, $2)
     ORDER BY created_at DESC`,
    [todayWib, yesterdayWib]
  );

  if (!res.ok) {
    return {
      dbHealthy: false,
      sentSlotsToday,
      sentDramaKeysTodayFor13And21,
      yesterdayHotTodayKey,
      yesterdayNightPickKey,
    };
  }

  for (const row of res.rows) {
    const slotStr = String(row.slot);
    if (row.digest_date === todayWib) {
      sentSlotsToday.add(row.slot);
      if (slotStr === '13' || slotStr === '21' || slotStr === '19') {
        if (row.primary_drama_key) {
          sentDramaKeysTodayFor13And21.add(row.primary_drama_key);
        }
        if (Array.isArray(row.drama_keys)) {
          for (const k of row.drama_keys) {
            if (k) sentDramaKeysTodayFor13And21.add(String(k));
          }
        }
      }
    } else if (row.digest_date === yesterdayWib) {
      if (slotStr === '13' && row.primary_drama_key && !yesterdayHotTodayKey) {
        yesterdayHotTodayKey = row.primary_drama_key;
      }
      if ((slotStr === '21' || slotStr === '19') && row.primary_drama_key && !yesterdayNightPickKey) {
        yesterdayNightPickKey = row.primary_drama_key;
      }
    }
  }

  return {
    dbHealthy: true,
    sentSlotsToday,
    sentDramaKeysTodayFor13And21,
    yesterdayHotTodayKey,
    yesterdayNightPickKey,
  };
}

export async function recordTelegramDigestLogInDb(input: {
  digestDate: string;
  slot: TelegramDigestSlot;
  slotName: string;
  channelId: string;
  status: TelegramDigestLogStatus;
  dramaKeys?: string[];
  primaryDramaKey?: string;
  primaryDramaTitle?: string;
  messageId?: number | null;
  messageText?: string;
  errorMessage?: string;
}): Promise<{ recorded: boolean; duplicateSent?: boolean; id: string }> {
  const id = `tdig_${input.digestDate}_${input.slot}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const dramaKeys = Array.from(new Set((input.dramaKeys || []).filter(Boolean))).slice(0, 20);
  const primaryDramaKey = (input.primaryDramaKey || '').trim();
  const primaryDramaTitle = (input.primaryDramaTitle || '').trim().slice(0, 240);
  const messageId =
    typeof input.messageId === 'number' && Number.isFinite(input.messageId)
      ? Math.floor(input.messageId)
      : null;
  const messageText = (input.messageText || '').slice(0, 4096);
  const errorMessage = (input.errorMessage || '').slice(0, 1000);

  const activePool = getPool();
  if (!activePool) {
    const logs = loadFallbackDigestLogs();
    if (
      input.status === 'sent' &&
      logs.some((l) => l.digestDate === input.digestDate && l.slot === input.slot && l.status === 'sent')
    ) {
      return { recorded: false, duplicateSent: true, id };
    }
    const nowIso = new Date().toISOString();
    logs.push({
      id,
      digestDate: input.digestDate,
      slot: input.slot,
      slotName: input.slotName,
      channelId: input.channelId,
      status: input.status,
      dramaKeys,
      primaryDramaKey,
      primaryDramaTitle,
      messageId,
      messageText,
      errorMessage,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    saveFallbackDigestLogs(logs);
    return { recorded: true, id };
  }

  const sql =
    input.status === 'sent'
      ? `INSERT INTO telegram_digest_logs (
           id, digest_date, slot, slot_name, channel_id, status,
           drama_keys, primary_drama_key, primary_drama_title,
           message_id, message_text, error_message, created_at, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, NOW(), NOW())
         ON CONFLICT (digest_date, slot) WHERE status = 'sent' DO NOTHING
         RETURNING id`
      : `INSERT INTO telegram_digest_logs (
           id, digest_date, slot, slot_name, channel_id, status,
           drama_keys, primary_drama_key, primary_drama_title,
           message_id, message_text, error_message, created_at, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, NOW(), NOW())
         RETURNING id`;

  const res = await dbQueryDigestWithTimeout<{ id: string }>(sql, [
    id,
    input.digestDate,
    input.slot,
    input.slotName,
    input.channelId,
    input.status,
    JSON.stringify(dramaKeys),
    primaryDramaKey,
    primaryDramaTitle,
    messageId,
    messageText,
    errorMessage,
  ]);

  if (!res.ok) {
    return { recorded: false, id };
  }
  if (input.status === 'sent' && res.rows.length === 0) {
    return { recorded: false, duplicateSent: true, id };
  }
  return { recorded: true, id };
}

export async function listTelegramDigestLogsFromDb(
  limitCount = 20,
  digestDate?: string
): Promise<TelegramDigestLogEntry[]> {
  const safeLimit = Math.min(100, Math.max(1, Math.floor(limitCount)));
  const cleanDate = (digestDate || '').trim();
  const activePool = getPool();
  if (!activePool) {
    const logs = loadFallbackDigestLogs();
    return logs
      .filter((l) => (!cleanDate ? true : l.digestDate === cleanDate))
      .slice(-safeLimit)
      .reverse();
  }

  const res = await dbQueryDigestWithTimeout<{
    id: string;
    digest_date: string;
    slot: TelegramDigestSlot;
    slot_name: string;
    channel_id: string;
    status: TelegramDigestLogStatus;
    drama_keys: string[] | null;
    primary_drama_key: string;
    primary_drama_title: string;
    message_id: string | number | null;
    message_text: string;
    error_message: string;
    created_at: Date | string;
    updated_at: Date | string;
  }>(
    `SELECT id, digest_date, slot, slot_name, channel_id, status,
            drama_keys, primary_drama_key, primary_drama_title,
            message_id, message_text, error_message, created_at, updated_at
     FROM telegram_digest_logs
     WHERE ($1 = '' OR digest_date = $1)
     ORDER BY created_at DESC
     LIMIT $2`,
    [cleanDate, safeLimit]
  );

  if (!res.ok) return [];
  return res.rows.map((r) => ({
    id: r.id,
    digestDate: r.digest_date,
    slot: r.slot,
    slotName: r.slot_name,
    channelId: r.channel_id,
    status: r.status,
    dramaKeys: Array.isArray(r.drama_keys) ? r.drama_keys.map(String) : [],
    primaryDramaKey: r.primary_drama_key || '',
    primaryDramaTitle: r.primary_drama_title || '',
    messageId: r.message_id !== null && r.message_id !== undefined ? Number(r.message_id) : null,
    messageText: r.message_text || '',
    errorMessage: r.error_message || '',
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : '',
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : '',
  }));
}

export async function queryNewDramasForDigestFromDb(
  todayWib: string,
  limit = 5
): Promise<{
  ok: boolean;
  reason?: string;
  items: DigestDramaCandidate[];
  todayCount: number;
  used7DayFallback: boolean;
}> {
  const safeLimit = Math.min(20, Math.max(1, Math.floor(limit)));

  const todaySql = `SELECT drama_id, provider, slug, title, description, cover, rating, chapter_count,
                           genres, popularity_score, updated_at, created_at, drama_json
                    FROM drama_catalog
                    WHERE UPPER(provider) NOT IN ('LK21', 'LOOKSERIES')
                      AND COALESCE(TRIM(title), '') <> ''
                      AND COALESCE(TRIM(slug), '') <> ''
                      AND COALESCE(chapter_count, 0) >= 1
                      AND (COALESCE(created_at, updated_at) AT TIME ZONE 'Asia/Jakarta')::date = $1::date
                    ORDER BY COALESCE(created_at, updated_at) DESC, popularity_score DESC, updated_at DESC
                    LIMIT $2`;

  const todayRes = await dbQueryDigestWithTimeout<{
    drama_id: string;
    provider: string;
    slug: string;
    title: string;
    description: string;
    cover: string | null;
    rating: string | number | null;
    chapter_count: number;
    genres: string[];
    popularity_score: string | number;
    updated_at: Date;
    created_at: Date;
    drama_json: Record<string, unknown> | null;
  }>(todaySql, [todayWib, safeLimit * 2]);

  if (!todayRes.ok) {
    return {
      ok: false,
      reason: todayRes.reason,
      items: [],
      todayCount: 0,
      used7DayFallback: false,
    };
  }

  const seen = new Set<string>();
  const items: DigestDramaCandidate[] = [];
  for (const row of todayRes.rows) {
    const norm = normalizeDigestCandidateRow(row);
    if (!norm) continue;
    const key = makeDigestDramaKey(norm.provider, norm.dramaId);
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(norm);
    if (items.length >= safeLimit) break;
  }

  const todayCount = items.length;
  if (items.length >= safeLimit) {
    return { ok: true, items, todayCount, used7DayFallback: false };
  }

  // Fallback to newest dramas from the last 7 days when fewer than `limit` new dramas exist today
  const sevenDaySql = `SELECT drama_id, provider, slug, title, description, cover, rating, chapter_count,
                              genres, popularity_score, updated_at, created_at, drama_json
                       FROM drama_catalog
                       WHERE UPPER(provider) NOT IN ('LK21', 'LOOKSERIES')
                         AND COALESCE(TRIM(title), '') <> ''
                         AND COALESCE(TRIM(slug), '') <> ''
                         AND COALESCE(chapter_count, 0) >= 1
                         AND (COALESCE(created_at, updated_at) AT TIME ZONE 'Asia/Jakarta')::date >= ($1::date - INTERVAL '6 days')::date
                       ORDER BY COALESCE(created_at, updated_at) DESC, popularity_score DESC
                       LIMIT $2`;

  const sevenDayRes = await dbQueryDigestWithTimeout<{
    drama_id: string;
    provider: string;
    slug: string;
    title: string;
    description: string;
    cover: string | null;
    rating: string | number | null;
    chapter_count: number;
    genres: string[];
    popularity_score: string | number;
    updated_at: Date;
    created_at: Date;
    drama_json: Record<string, unknown> | null;
  }>(sevenDaySql, [todayWib, safeLimit * 3]);

  if (!sevenDayRes.ok) {
    if (items.length > 0) {
      return { ok: true, items, todayCount, used7DayFallback: false };
    }
    return {
      ok: false,
      reason: sevenDayRes.reason,
      items: [],
      todayCount: 0,
      used7DayFallback: true,
    };
  }

  for (const row of sevenDayRes.rows) {
    const norm = normalizeDigestCandidateRow(row);
    if (!norm) continue;
    const key = makeDigestDramaKey(norm.provider, norm.dramaId);
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(norm);
    if (items.length >= safeLimit) break;
  }

  return {
    ok: true,
    items,
    todayCount,
    used7DayFallback: todayCount < safeLimit && items.length > todayCount,
  };
}

export async function queryHotTodayCandidatesFromDb(
  todayWib: string,
  limit = 10
): Promise<{
  ok: boolean;
  reason?: string;
  source: 'today_views' | 'weekly_views' | 'catalog_popular' | 'empty';
  items: DigestDramaCandidate[];
}> {
  const safeLimit = Math.min(30, Math.max(1, Math.floor(limit)));

  const todaySql = `SELECT vs.drama_id,
                           vs.provider,
                           dc.slug,
                           dc.title,
                           dc.description,
                           dc.cover,
                           dc.rating,
                           dc.chapter_count,
                           dc.genres,
                           dc.popularity_score,
                           dc.updated_at,
                           dc.created_at,
                           dc.drama_json,
                           vsi.item_json,
                           COALESCE(SUM(vs.daily_views), 0)::bigint AS daily_views,
                           COALESCE(SUM(vs.total_views), 0)::bigint AS total_views
                    FROM video_stats vs
                    LEFT JOIN drama_catalog dc
                      ON dc.drama_id = vs.drama_id AND dc.provider = vs.provider
                    LEFT JOIN video_stats_items vsi
                      ON vsi.drama_id = vs.drama_id AND vsi.provider = vs.provider
                    WHERE vs.episode_number = 0
                      AND vs.stat_date = $1::date
                      AND vs.daily_views > 0
                      AND UPPER(vs.provider) NOT IN ('LK21', 'LOOKSERIES')
                    GROUP BY vs.drama_id, vs.provider, dc.slug, dc.title, dc.description,
                             dc.cover, dc.rating, dc.chapter_count, dc.genres,
                             dc.popularity_score, dc.updated_at, dc.created_at,
                             dc.drama_json, vsi.item_json
                    ORDER BY SUM(vs.daily_views) DESC, SUM(vs.total_views) DESC, MAX(vs.updated_at) DESC
                    LIMIT $2`;

  const todayRes = await dbQueryDigestWithTimeout<{
    drama_id: string;
    provider: string;
    slug: string | null;
    title: string | null;
    description: string | null;
    cover: string | null;
    rating: string | number | null;
    chapter_count: number | null;
    genres: string[] | null;
    popularity_score: string | number | null;
    updated_at: Date | null;
    created_at: Date | null;
    drama_json: Record<string, unknown> | null;
    item_json: Record<string, unknown> | null;
    daily_views: string | number;
    total_views: string | number;
  }>(todaySql, [todayWib, safeLimit * 2]);

  if (!todayRes.ok) {
    return { ok: false, reason: todayRes.reason, source: 'empty', items: [] };
  }

  const todayItems: DigestDramaCandidate[] = [];
  const seen = new Set<string>();
  for (const row of todayRes.rows) {
    const norm = normalizeDigestCandidateRow(row);
    if (!norm) continue;
    const key = makeDigestDramaKey(norm.provider, norm.dramaId);
    if (seen.has(key)) continue;
    seen.add(key);
    todayItems.push(norm);
    if (todayItems.length >= safeLimit) break;
  }

  if (todayItems.length > 0) {
    return { ok: true, source: 'today_views', items: todayItems };
  }

  // Fallback to top viewed in the last 7 days if today has 0 tracked views yet
  const weeklyRes = await queryMostWatchedWeekFromDb(todayWib, safeLimit);
  if (!weeklyRes.ok) {
    return { ok: false, reason: weeklyRes.reason, source: 'empty', items: [] };
  }
  if (weeklyRes.items.length > 0) {
    return {
      ok: true,
      source: weeklyRes.items.some((i) => i.weeklyViews > 0)
        ? 'weekly_views'
        : 'catalog_popular',
      items: weeklyRes.items,
    };
  }

  return { ok: true, source: 'empty', items: [] };
}

export async function queryMostWatchedWeekFromDb(
  todayWib: string,
  limit = 10
): Promise<{
  ok: boolean;
  reason?: string;
  items: DigestDramaCandidate[];
}> {
  const safeLimit = Math.min(30, Math.max(1, Math.floor(limit)));

  const weeklySql = `SELECT vs.drama_id,
                            vs.provider,
                            dc.slug,
                            dc.title,
                            dc.description,
                            dc.cover,
                            dc.rating,
                            dc.chapter_count,
                            dc.genres,
                            dc.popularity_score,
                            dc.updated_at,
                            dc.created_at,
                            dc.drama_json,
                            vsi.item_json,
                            COALESCE(SUM(CASE WHEN vs.stat_date = $1::date THEN vs.daily_views ELSE 0 END), 0)::bigint AS daily_views,
                            COALESCE(SUM(vs.daily_views), 0)::bigint AS weekly_views,
                            COALESCE(SUM(vs.total_views), 0)::bigint AS total_views
                     FROM video_stats vs
                     LEFT JOIN drama_catalog dc
                       ON dc.drama_id = vs.drama_id AND dc.provider = vs.provider
                     LEFT JOIN video_stats_items vsi
                       ON vsi.drama_id = vs.drama_id AND vsi.provider = vs.provider
                     WHERE vs.episode_number = 0
                       AND vs.stat_date >= ($1::date - INTERVAL '6 days')::date
                       AND UPPER(vs.provider) NOT IN ('LK21', 'LOOKSERIES')
                     GROUP BY vs.drama_id, vs.provider, dc.slug, dc.title, dc.description,
                              dc.cover, dc.rating, dc.chapter_count, dc.genres,
                              dc.popularity_score, dc.updated_at, dc.created_at,
                              dc.drama_json, vsi.item_json
                     HAVING COALESCE(SUM(vs.daily_views), 0) > 0 OR COALESCE(SUM(vs.total_views), 0) > 0
                     ORDER BY SUM(vs.daily_views) DESC, SUM(vs.total_views) DESC, MAX(vs.updated_at) DESC
                     LIMIT $2`;

  const weeklyRes = await dbQueryDigestWithTimeout<{
    drama_id: string;
    provider: string;
    slug: string | null;
    title: string | null;
    description: string | null;
    cover: string | null;
    rating: string | number | null;
    chapter_count: number | null;
    genres: string[] | null;
    popularity_score: string | number | null;
    updated_at: Date | null;
    created_at: Date | null;
    drama_json: Record<string, unknown> | null;
    item_json: Record<string, unknown> | null;
    daily_views: string | number;
    weekly_views: string | number;
    total_views: string | number;
  }>(weeklySql, [todayWib, safeLimit * 2]);

  if (!weeklyRes.ok) {
    return { ok: false, reason: weeklyRes.reason, items: [] };
  }

  const seen = new Set<string>();
  const items: DigestDramaCandidate[] = [];
  for (const row of weeklyRes.rows) {
    const norm = normalizeDigestCandidateRow(row);
    if (!norm) continue;
    const key = makeDigestDramaKey(norm.provider, norm.dramaId);
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(norm);
    if (items.length >= safeLimit) break;
  }

  if (items.length >= safeLimit) {
    return { ok: true, items };
  }

  // Supplement from drama_catalog top popularity_score if fewer than `safeLimit` items have tracked views
  const catalogSql = `SELECT drama_id, provider, slug, title, description, cover, rating, chapter_count,
                             genres, popularity_score, updated_at, created_at, drama_json
                      FROM drama_catalog
                      WHERE UPPER(provider) NOT IN ('LK21', 'LOOKSERIES')
                        AND COALESCE(TRIM(title), '') <> ''
                        AND COALESCE(TRIM(slug), '') <> ''
                        AND COALESCE(chapter_count, 0) >= 1
                      ORDER BY popularity_score DESC, rating DESC, updated_at DESC
                      LIMIT $1`;

  const catRes = await dbQueryDigestWithTimeout<{
    drama_id: string;
    provider: string;
    slug: string;
    title: string;
    description: string;
    cover: string | null;
    rating: string | number | null;
    chapter_count: number;
    genres: string[];
    popularity_score: string | number;
    updated_at: Date;
    created_at: Date;
    drama_json: Record<string, unknown> | null;
  }>(catalogSql, [safeLimit * 3]);

  if (catRes.ok) {
    for (const row of catRes.rows) {
      const norm = normalizeDigestCandidateRow(row);
      if (!norm) continue;
      const key = makeDigestDramaKey(norm.provider, norm.dramaId);
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(norm);
      if (items.length >= safeLimit) break;
    }
  }

  return { ok: true, items };
}



