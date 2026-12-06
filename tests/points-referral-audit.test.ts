import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import type { AddressInfo } from 'node:net';

process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.ADMIN_PAYOUT_SECRET = 'test-admin-secret-999';
process.env.STREAM_SIGNING_SECRET = 'test-signing-secret-abc';
process.env.SITE_URL = 'https://layar-drama.xyz';
delete process.env.DATABASE_URL;

import {
  _setDbPoolForTest,
  getJakartaDateKey,
  getPayoutRuntimeConfig,
  recordWatchHeartbeatInDb,
  startWatchSessionInDb,
} from '../server/db';
import { createServerApp, signAuthSessionToken } from '../server';
import { getTelegramAdminChatId } from '../server/config';
import {
  clearTelegramThrottleCacheForTests,
  formatTelegramWithdrawMessage,
  maskTelegramEmail,
  notifyAdminTelegramCriticalError,
  notifyAdminTelegramNewUser,
  notifyAdminTelegramNewWithdrawal,
  notifyAdminTelegramPointsEarned,
  notifyAdminTelegramReferralQualified,
} from '../server/telegramNotify';
import { parseTelegramStartParam } from '../server/tgMiniApp';
import {
  buildTelegramDramaDeepLink,
  getProductionReferralUrl,
} from '../src/config/auth';
import { generateMetadata } from '../src/i18n/helpers';

interface MemUser {
  uid: string;
  email: string;
  display_name: string;
  referral_code: string;
  referred_by: string | null;
  streak_count: number;
  last_visit_date: string;
  is_vip: boolean;
  spin_tickets?: number;
  gram_balance_micros?: number;
  photo_url?: string | null;
  telegram_id?: number | null;
  telegram_username?: string;
}

interface MemLedger {
  id: string;
  user_id: string;
  type: 'earn' | 'redeem';
  points: number;
  description: string;
  event_code?: string;
  event_meta?: unknown;
  reference_id: string;
  balance_after: number | null;
  created_at: Date;
}

interface MemPayout {
  id: string;
  user_id: string;
  points_spent: number;
  usd_amount: string;
  idr_amount: string;
  fx_rate_used: string;
  currency: string;
  method: string;
  bank_code: string;
  network: string;
  destination_account: string;
  account_holder_name: string;
  status: string;
  admin_note: string;
  idempotency_key: string | null;
  risk_flag: string;
  suspicious_reason: string;
  created_at: Date;
  updated_at: Date;
}

interface MemCheckin {
  user_id: string;
  checkin_date: string;
  streak_day: number;
  points_awarded: number;
  ledger_id: string;
  created_at: Date;
}

interface MemRewardedEpisode {
  user_id: string;
  provider: string;
  drama_id: string;
  episode_number: number;
  points_awarded: number;
  session_token: string;
  ledger_id: string;
  created_at: Date;
}

interface MemWatchSession {
  session_token: string;
  user_id: string;
  media_key: string;
  provider: string;
  drama_id: string;
  episode_number: number;
  device_hash: string;
  started_at: Date;
  last_heartbeat_at: Date | null;
  last_video_time_sec: number;
  accumulated_sec: number;
  last_seq: number;
  is_active: boolean;
  expires_at: Date;
  updated_at: Date;
}

interface MemWatchTelemetry {
  user_id: string;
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
  updated_at: Date;
}

interface MemSecuritySignal {
  user_id: string;
  ip_hash: string;
  subnet_hash: string;
  ua_hash: string;
  device_hash: string;
  risk_flag: string;
  suspicious_reason: string;
  first_seen_at?: Date;
  last_seen_at: Date;
}

interface MemReferral {
  id: string;
  referrer_uid: string;
  referee_uid: string;
  referral_code: string;
  status: 'pending_watch' | 'qualified' | 'rejected_fraud';
  bonus_points: number;
  ongoing_bonus_points: number;
  ongoing_steps_awarded: number;
  watch_seconds?: number;
  spin_reward_granted?: boolean;
  spin_reward_granted_at?: Date | null;
  referee_ip_hash: string;
  referee_subnet_hash: string;
  referee_ua_hash: string;
  referee_device_hash: string;
  risk_flag: string;
  suspicious_reason: string;
  qualified_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

function createStatefulPgMock() {
  const state = {
    users: new Map<string, MemUser>(),
    emailCredentials: new Map<
      string,
      { email: string; uid: string; password_hash: string; display_name: string }
    >(),
    gmailLogins: new Map<
      string,
      { account_key: string; uid: string; email: string; login_count: number }
    >(),
    ledger: [] as MemLedger[],
    payouts: [] as MemPayout[],
    checkins: [] as MemCheckin[],
    rewardedEpisodes: [] as MemRewardedEpisode[],
    watchSessions: new Map<string, MemWatchSession>(),
    telemetry: new Map<string, MemWatchTelemetry>(),
    securitySignals: new Map<string, MemSecuritySignal>(),
    referrals: [] as MemReferral[],
    referralSpinLogs: [] as Array<{
      id: string;
      referral_id: string;
      referrer_uid: string;
      referee_uid: string;
      watch_seconds_at_grant: number;
      spins_granted: number;
      created_at: Date;
    }>,
    spinExchanges: [] as Array<{
      id: string;
      user_id: string;
      spins_purchased: number;
      points_spent: number;
      rate_per_spin: number;
      ledger_id: string;
      created_at: Date;
    }>,
    spinHistory: [] as Array<{
      id: string;
      user_id: string;
      segment_id: string;
      segment_label: string;
      gram_micros: number;
      is_win: boolean;
      created_at: Date;
    }>,
    gramClaims: [] as Array<{
      id: string;
      user_id: string;
      gram_micros: number;
      method: string;
      destination_account: string;
      account_holder_name: string;
      status: string;
      note: string;
      created_at: Date;
    }>,
  };

  function userBalance(uid: string): number {
    let earn = 0;
    let redeem = 0;
    for (const r of state.ledger) {
      if (r.user_id !== uid) continue;
      if (r.type === 'earn') earn += r.points;
      else redeem += r.points;
    }
    return earn - redeem;
  }

  function runQuery(sqlRaw: string, params: any[] = []) {
    const sql = sqlRaw.replace(/\s+/g, ' ').trim();

    if (
      sql === 'BEGIN' ||
      sql === 'COMMIT' ||
      sql === 'ROLLBACK' ||
      sql.startsWith('SELECT pg_advisory_xact_lock')
    ) {
      return { rows: [], rowCount: 0 };
    }

    // 1. User security signals
    if (sql.startsWith('INSERT INTO user_security_signals')) {
      const uid = String(params[0]);
      const existing = state.securitySignals.get(uid);
      if (params.length === 4 || params.length === 3) {
        const risk = String(params[1] || '');
        const reason = String(params[2] || '');
        if (!existing) {
          state.securitySignals.set(uid, {
            user_id: uid,
            ip_hash: '',
            subnet_hash: '',
            ua_hash: '',
            device_hash: '',
            risk_flag: risk,
            suspicious_reason: reason,
            first_seen_at: new Date(),
            last_seen_at: new Date(),
          });
        } else {
          existing.risk_flag = existing.risk_flag
            ? `${existing.risk_flag},${risk}`
            : risk;
          existing.suspicious_reason = existing.suspicious_reason
            ? `${existing.suspicious_reason}; ${reason}`
            : reason;
          existing.last_seen_at = new Date();
        }
      } else {
        state.securitySignals.set(uid, {
          user_id: uid,
          ip_hash: String(params[1] || existing?.ip_hash || ''),
          subnet_hash: String(params[2] || existing?.subnet_hash || ''),
          ua_hash: String(params[3] || existing?.ua_hash || ''),
          device_hash: String(params[4] || existing?.device_hash || ''),
          risk_flag: String(params[5] || existing?.risk_flag || ''),
          suspicious_reason: String(params[6] || existing?.suspicious_reason || ''),
          first_seen_at: existing?.first_seen_at ?? new Date(),
          last_seen_at: new Date(),
        });
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.includes('FROM user_security_signals WHERE user_id = $1 AND user_id <> $2') ||
        sql.includes('FROM user_security_signals WHERE user_id = $1 AND device_hash')) {
      const targetUid = String(params[0]);
      const devHash = String(params[1] || '');
      const ipHash = String(params[2] || '');
      const sig = state.securitySignals.get(targetUid);
      if (!sig) return { rows: [], rowCount: 0 };
      const matchDev = Boolean(devHash && sig.device_hash === devHash);
      const matchIp = Boolean(ipHash && sig.ip_hash === ipHash);
      return matchDev || matchIp
        ? { rows: [sig], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }

    if (sql.includes('SELECT risk_flag, suspicious_reason FROM user_security_signals WHERE user_id = $1')) {
      const sig = state.securitySignals.get(String(params[0]));
      return { rows: sig ? [{ risk_flag: sig.risk_flag, suspicious_reason: sig.suspicious_reason }] : [], rowCount: sig ? 1 : 0 };
    }

    if (sql.includes('SELECT risk_flag FROM user_security_signals WHERE user_id = $1')) {
      const sig = state.securitySignals.get(String(params[0]));
      return { rows: sig ? [{ risk_flag: sig.risk_flag }] : [], rowCount: sig ? 1 : 0 };
    }

    if (sql.includes('SELECT ip_hash, subnet_hash, ua_hash, device_hash FROM user_security_signals WHERE user_id = $1')) {
      const sig = state.securitySignals.get(String(params[0]));
      return {
        rows: sig
          ? [
              {
                ip_hash: sig.ip_hash,
                subnet_hash: sig.subnet_hash,
                ua_hash: sig.ua_hash,
                device_hash: sig.device_hash,
              },
            ]
          : [],
        rowCount: sig ? 1 : 0,
      };
    }

    if (sql.includes('SELECT user_id FROM user_security_signals WHERE device_hash = $1')) {
      const devHash = String(params[0] || '');
      const cutoffMs = Date.now() - 30 * 86_400_000;
      const matches = Array.from(state.securitySignals.values())
        .filter((s) => s.device_hash === devHash && s.last_seen_at.getTime() >= cutoffMs)
        .sort((a, b) => {
          const tA = (a.first_seen_at ?? a.last_seen_at).getTime();
          const tB = (b.first_seen_at ?? b.last_seen_at).getTime();
          if (tA !== tB) return tA - tB;
          return a.user_id.localeCompare(b.user_id);
        });
      return {
        rows: matches[0] ? [{ user_id: matches[0].user_id }] : [],
        rowCount: matches[0] ? 1 : 0,
      };
    }

    if (sql.includes('COUNT(DISTINCT user_id)::text AS cnt FROM user_security_signals')) {
      const hashVal = String(params[0] || '');
      const isDev = sql.includes('WHERE device_hash = $1');
      const users = new Set<string>();
      for (const s of state.securitySignals.values()) {
        if (isDev ? s.device_hash === hashVal : s.subnet_hash === hashVal) {
          users.add(s.user_id);
        }
      }
      return { rows: [{ cnt: String(users.size) }], rowCount: 1 };
    }

    if (sql.includes('COUNT(*)::text AS cnt FROM user_security_signals')) {
      const targetUid = String(params[0]);
      const dev = String(params[1] || '');
      const ip = String(params[2] || '');
      let cnt = 0;
      for (const s of state.securitySignals.values()) {
        if (s.user_id !== targetUid && ((dev && s.device_hash === dev) || (ip && s.ip_hash === ip))) {
          cnt++;
        }
      }
      return { rows: [{ cnt: String(cnt) }], rowCount: 1 };
    }

    if (sql.startsWith('UPDATE user_security_signals SET risk_flag')) {
      const sig = state.securitySignals.get(String(params[0]));
      if (sig) {
        if (sql.includes("ARRAY_REMOVE(STRING_TO_ARRAY(risk_flag, ','), 'multi_account_device')")) {
          const nextFlags = sig.risk_flag
            .split(',')
            .map((p) => p.trim())
            .filter((p) => p && p !== 'multi_account_device');
          sig.risk_flag = nextFlags.join(',');
          if (!sig.risk_flag) sig.suspicious_reason = '';
        } else {
          const flag = String(params[1] || '');
          const parts = sig.risk_flag
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean);
          if (flag && !parts.includes(flag)) parts.push(flag);
          sig.risk_flag = parts.join(',');
          if (!sig.suspicious_reason) sig.suspicious_reason = String(params[2] || '');
        }
      }
      return { rows: [], rowCount: 1 };
    }

    // 2. Users queries
    if (sql.includes('SELECT uid, COALESCE(LOWER(TRIM(email))') ||
        sql.includes('FROM users WHERE referral_code = $1')) {
      const code = String(params[0]).toUpperCase();
      for (const u of state.users.values()) {
        if (u.referral_code.toUpperCase() === code) {
          return { rows: [{ uid: u.uid, email: u.email.toLowerCase() }], rowCount: 1 };
        }
      }
      return { rows: [], rowCount: 0 };
    }

    if (sql.includes('SELECT COALESCE(LOWER(TRIM(email))') && sql.includes('FROM users WHERE uid = $1')) {
      const u = state.users.get(String(params[0]));
      return { rows: u ? [{ email: u.email.toLowerCase() }] : [{ email: '' }], rowCount: 1 };
    }

    if (sql.includes('UPDATE users SET referral_code')) {
      const uid = String(params[0]);
      const code = String(params[1]);
      const u = state.users.get(uid);
      if (u && !u.referral_code) u.referral_code = code;
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith('UPDATE users SET streak_count')) {
      const uid = String(params[0]);
      const u = state.users.get(uid);
      if (u) {
        u.streak_count = Number(params[1]);
        u.last_visit_date = String(params[2]);
        if (u.streak_count >= 3) u.is_vip = true;
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith('UPDATE users SET referred_by')) {
      const uid = String(params[0]);
      const refUid = String(params[1]);
      const u = state.users.get(uid);
      if (u) u.referred_by = refUid;
      return { rows: [], rowCount: 1 };
    }

    if (sql === 'SELECT streak_count, last_visit_date FROM users WHERE uid = $1') {
      const u = state.users.get(String(params[0]));
      return {
        rows: u ? [{ streak_count: u.streak_count, last_visit_date: u.last_visit_date }] : [],
        rowCount: u ? 1 : 0,
      };
    }

    if (sql.includes('SELECT uid, display_name, photo_url, telegram_id, telegram_username, referral_code, spin_tickets, gram_balance_micros FROM users WHERE uid = $1')) {
      const u = state.users.get(String(params[0]));
      return {
        rows: u
          ? [
              {
                uid: u.uid,
                display_name: u.display_name,
                photo_url: u.photo_url ?? null,
                telegram_id: u.telegram_id ?? null,
                telegram_username: u.telegram_username ?? '',
                referral_code: u.referral_code,
                spin_tickets: u.spin_tickets ?? 0,
                gram_balance_micros: u.gram_balance_micros ?? 0,
              },
            ]
          : [],
        rowCount: u ? 1 : 0,
      };
    }

    if (sql === 'SELECT spin_tickets FROM users WHERE uid = $1 FOR UPDATE') {
      const u = state.users.get(String(params[0]));
      return {
        rows: u ? [{ spin_tickets: u.spin_tickets ?? 0 }] : [],
        rowCount: u ? 1 : 0,
      };
    }

    if (sql === 'SELECT spin_tickets, gram_balance_micros FROM users WHERE uid = $1 FOR UPDATE') {
      const u = state.users.get(String(params[0]));
      return {
        rows: u
          ? [
              {
                spin_tickets: u.spin_tickets ?? 0,
                gram_balance_micros: u.gram_balance_micros ?? 0,
              },
            ]
          : [],
        rowCount: u ? 1 : 0,
      };
    }

    if (sql === 'SELECT gram_balance_micros FROM users WHERE uid = $1 FOR UPDATE') {
      const u = state.users.get(String(params[0]));
      return {
        rows: u ? [{ gram_balance_micros: u.gram_balance_micros ?? 0 }] : [],
        rowCount: u ? 1 : 0,
      };
    }

    if (sql.startsWith('UPDATE users SET spin_tickets = COALESCE(spin_tickets, 0) + $2')) {
      const u = state.users.get(String(params[0]));
      const delta = Number(params[1] || 0);
      if (u) {
        u.spin_tickets = Math.max(0, (u.spin_tickets ?? 0) + delta);
      }
      return {
        rows: u ? [{ spin_tickets: u.spin_tickets ?? 0 }] : [],
        rowCount: u ? 1 : 0,
      };
    }

    if (sql.startsWith('UPDATE users SET spin_tickets = spin_tickets - 1')) {
      const u = state.users.get(String(params[0]));
      const gramDelta = Number(params[1] || 0);
      if (u) {
        u.spin_tickets = Math.max(0, (u.spin_tickets ?? 0) - 1);
        u.gram_balance_micros = Math.max(0, (u.gram_balance_micros ?? 0) + gramDelta);
      }
      return {
        rows: u
          ? [
              {
                spin_tickets: u.spin_tickets ?? 0,
                gram_balance_micros: u.gram_balance_micros ?? 0,
              },
            ]
          : [],
        rowCount: u ? 1 : 0,
      };
    }

    if (sql.startsWith('UPDATE users SET gram_balance_micros = gram_balance_micros - $2')) {
      const u = state.users.get(String(params[0]));
      const deduct = Number(params[1] || 0);
      if (u) {
        u.gram_balance_micros = Math.max(0, (u.gram_balance_micros ?? 0) - deduct);
      }
      return {
        rows: u ? [{ gram_balance_micros: u.gram_balance_micros ?? 0 }] : [],
        rowCount: u ? 1 : 0,
      };
    }

    if (sql.startsWith('INSERT INTO users (')) {
      const uid = String(params[0]);
      const existing = state.users.get(uid);
      if (sql.includes('ON CONFLICT (uid) DO NOTHING') && existing) {
        return { rows: [], rowCount: 0 };
      }
      const isShortInsert = params.length <= 3;
      const email = isShortInsert ? '' : String(params[1] || '');
      const displayName = isShortInsert
        ? String(params[1] || 'Layar Viewer')
        : String(params[2] || 'Layar Viewer');
      const streakCount = isShortInsert ? 1 : Number(params[6] || 1);
      const lastVisitDate = isShortInsert ? '' : String(params[7] || '');
      const isVip = isShortInsert ? false : Boolean(params[8]);
      const referralCode =
        params.length === 3 ? String(params[2] || '') : isShortInsert ? '' : String(params[9] || '');
      const nextDisplay =
        existing && existing.display_name && existing.display_name !== 'Layar Viewer'
          ? existing.display_name
          : displayName;
      const nextEmail = email || existing?.email || '';
      const nextRefCode = existing?.referral_code || referralCode;
      const nextUser: MemUser = {
        uid,
        email: nextEmail,
        display_name: nextDisplay,
        referral_code: nextRefCode,
        referred_by: existing?.referred_by ?? null,
        streak_count: streakCount,
        last_visit_date: lastVisitDate,
        is_vip: isVip,
        spin_tickets: existing?.spin_tickets ?? 0,
        gram_balance_micros: existing?.gram_balance_micros ?? 0,
      };
      state.users.set(uid, nextUser);
      return {
        rows: [
          {
            uid: nextUser.uid,
            email: nextUser.email,
            display_name: nextUser.display_name,
            photo_url: params[3] ? String(params[3]) : null,
            avatar_initials: String(params[4] || 'LD'),
            avatar_color: String(params[5] || '#EF4444'),
            streak_count: nextUser.streak_count,
            last_visit_date: nextUser.last_visit_date,
            is_vip: nextUser.is_vip,
            bio: '',
            preferred_language: 'en',
            preferences_json: {},
          },
        ],
        rowCount: 1,
      };
    }

    if (sql === 'SELECT email FROM email_credentials WHERE email = $1 LIMIT 1') {
      const hit = state.emailCredentials.get(String(params[0]).toLowerCase());
      return { rows: hit ? [{ email: hit.email }] : [], rowCount: hit ? 1 : 0 };
    }

    if (sql.startsWith('INSERT INTO email_credentials')) {
      const email = String(params[0]).toLowerCase();
      if (state.emailCredentials.has(email)) {
        const err = new Error('duplicate key') as Error & { code?: string };
        err.code = '23505';
        throw err;
      }
      state.emailCredentials.set(email, {
        email,
        uid: String(params[1]),
        password_hash: String(params[2]),
        display_name: String(params[3]),
      });
      return { rows: [], rowCount: 1 };
    }

    if (sql === 'SELECT uid, password_hash, display_name FROM email_credentials WHERE email = $1 LIMIT 1') {
      const hit = state.emailCredentials.get(String(params[0]).toLowerCase());
      return {
        rows: hit
          ? [{ uid: hit.uid, password_hash: hit.password_hash, display_name: hit.display_name }]
          : [],
        rowCount: hit ? 1 : 0,
      };
    }

    if (sql.startsWith('INSERT INTO gmail_login_accounts')) {
      const accountKey = String(params[0]);
      const uid = String(params[1]);
      const email = String(params[2] || '');
      const existing = state.gmailLogins.get(accountKey);
      const isIncrement = sql.includes('login_count, 1) + 1');
      if (!existing) {
        state.gmailLogins.set(accountKey, {
          account_key: accountKey,
          uid,
          email,
          login_count: 1,
        });
      } else {
        existing.uid = uid;
        if (email) existing.email = email;
        existing.login_count = isIncrement ? existing.login_count + 1 : Math.max(1, existing.login_count);
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.includes('FROM gmail_login_accounts')) {
      let sum = 0;
      for (const g of state.gmailLogins.values()) {
        sum += Math.max(1, g.login_count);
      }
      return { rows: [{ cnt: String(sum) }], rowCount: 1 };
    }

    // 3. Account age / watch check during bindReferral
    if (sql.includes('(SELECT COUNT(*)::text FROM points_ledger') && sql.includes('AS ledger_cnt')) {
      const uid = String(params[0]);
      const ledgerCnt = state.ledger.filter((l) => l.user_id === uid).length;
      const tel = state.telemetry.get(uid);
      return {
        rows: [
          {
            created_at: new Date(),
            ledger_cnt: String(ledgerCnt),
            watch_sec: tel?.verified_watch_seconds ?? 0,
          },
        ],
        rowCount: 1,
      };
    }

    // 4. Daily Check-in queries
    if (sql.includes('FROM daily_checkins WHERE user_id = $1 AND (checkin_date = $2::date') ||
        sql.startsWith('SELECT user_id FROM daily_checkins WHERE user_id = $1 AND checkin_date = $2::date')) {
      const uid = String(params[0]);
      const dt = String(params[1]);
      const pStart = params[2] instanceof Date ? params[2].getTime() : null;
      const pEnd = params[3] instanceof Date ? params[3].getTime() : null;
      const hit = state.checkins.find((c) => {
        if (c.user_id !== uid) return false;
        if (c.checkin_date === dt) return true;
        if (pStart !== null && pEnd !== null) {
          const ts = c.created_at.getTime();
          return ts >= pStart && ts < pEnd;
        }
        return false;
      });
      return { rows: hit ? [{ user_id: uid }] : [], rowCount: hit ? 1 : 0 };
    }

    if (sql.startsWith('SELECT streak_day FROM daily_checkins WHERE user_id = $1 AND checkin_date = $2::date')) {
      const uid = String(params[0]);
      const dt = String(params[1]);
      const hit = state.checkins.find((c) => c.user_id === uid && c.checkin_date === dt);
      return { rows: hit ? [{ streak_day: hit.streak_day }] : [], rowCount: hit ? 1 : 0 };
    }

    if (sql.startsWith('SELECT MAX(created_at) AS last_at FROM daily_checkins WHERE user_id = $1')) {
      const uid = String(params[0]);
      let latest: Date | null = null;
      for (const c of state.checkins) {
        if (c.user_id === uid && (!latest || c.created_at > latest)) {
          latest = c.created_at;
        }
      }
      return { rows: [{ last_at: latest }], rowCount: 1 };
    }

    if (sql.startsWith('INSERT INTO daily_checkins')) {
      const uid = String(params[0]);
      const dt = String(params[1]);
      const exists = state.checkins.some((c) => c.user_id === uid && c.checkin_date === dt);
      if (!exists) {
        state.checkins.push({
          user_id: uid,
          checkin_date: dt,
          streak_day: Number(params[2]),
          points_awarded: Number(params[3]),
          ledger_id: String(params[4]),
          created_at: new Date(),
        });
      }
      return { rows: [], rowCount: exists ? 0 : 1 };
    }

    if (sql.includes('FROM daily_checkins WHERE user_id = $1 ORDER BY checkin_date DESC')) {
      const uid = String(params[0]);
      const rows = state.checkins
        .filter((c) => c.user_id === uid)
        .sort((a, b) => b.checkin_date.localeCompare(a.checkin_date))
        .slice(0, 14)
        .map((c) => ({
          checkin_date: c.checkin_date,
          streak_day: c.streak_day,
          created_at: c.created_at,
        }));
      return { rows, rowCount: rows.length };
    }

    // 5. Rewarded episodes queries
    if (sql.includes('COUNT(*)::text AS cnt FROM rewarded_episodes WHERE user_id = $1')) {
      const uid = String(params[0]);
      const pStart = params[1] instanceof Date ? params[1].getTime() : 0;
      const pEnd = params[2] instanceof Date ? params[2].getTime() : Number.MAX_SAFE_INTEGER;
      const cnt = state.rewardedEpisodes.filter((r) => {
        const ts = r.created_at.getTime();
        return r.user_id === uid && ts >= pStart && ts < pEnd;
      }).length;
      return { rows: [{ cnt: String(cnt) }], rowCount: 1 };
    }

    if (sql.includes('FROM rewarded_episodes WHERE user_id = $1')) {
      const uid = String(params[0]);
      const prov = String(params[1]).toLowerCase();
      const did = String(params[2]);
      const ep = Number(params[3]);
      const hit = state.rewardedEpisodes.find(
        (r) =>
          r.user_id === uid &&
          r.provider.toLowerCase() === prov &&
          r.drama_id === did &&
          r.episode_number === ep
      );
      return { rows: hit ? [{ user_id: uid }] : [], rowCount: hit ? 1 : 0 };
    }

    if (sql.startsWith('INSERT INTO rewarded_episodes')) {
      const rec: MemRewardedEpisode = {
        user_id: String(params[0]),
        provider: String(params[1]),
        drama_id: String(params[2]),
        episode_number: Number(params[3]),
        points_awarded: Number(params[4]),
        session_token: String(params[5]),
        ledger_id: String(params[6]),
        created_at: new Date(),
      };
      const dup = state.rewardedEpisodes.some(
        (r) =>
          r.user_id === rec.user_id &&
          r.provider === rec.provider &&
          r.drama_id === rec.drama_id &&
          r.episode_number === rec.episode_number
      );
      if (!dup) state.rewardedEpisodes.push(rec);
      return { rows: [], rowCount: dup ? 0 : 1 };
    }

    // 6. Watch sessions
    if (sql.startsWith('UPDATE watch_sessions SET is_active = FALSE')) {
      const sess = state.watchSessions.get(String(params[0]));
      if (sess && sess.user_id === String(params[1])) {
        sess.is_active = false;
      }
      return { rows: [], rowCount: sess ? 1 : 0 };
    }

    if (sql.startsWith('INSERT INTO watch_sessions')) {
      const tok = String(params[0]);
      state.watchSessions.set(tok, {
        session_token: tok,
        user_id: String(params[1]),
        media_key: String(params[2]),
        provider: String(params[3]),
        drama_id: String(params[4]),
        episode_number: Number(params[5]),
        device_hash: String(params[6] || ''),
        started_at: new Date(),
        last_heartbeat_at: null,
        last_video_time_sec: -1,
        accumulated_sec: 0,
        last_seq: 0,
        is_active: true,
        expires_at: params[7] instanceof Date ? params[7] : new Date(params[7]),
        updated_at: new Date(),
      });
      return { rows: [], rowCount: 1 };
    }

    if (sql.includes('FROM watch_sessions WHERE session_token = $1 AND user_id = $2')) {
      const sess = state.watchSessions.get(String(params[0]));
      if (!sess || sess.user_id !== String(params[1])) {
        return { rows: [], rowCount: 0 };
      }
      return {
        rows: [
          {
            session_token: sess.session_token,
            accumulated_sec: sess.accumulated_sec,
            last_seq: sess.last_seq,
            is_active: sess.is_active,
            expires_at: sess.expires_at,
          },
        ],
        rowCount: 1,
      };
    }

    if (sql.includes('FROM watch_sessions WHERE user_id = $1 AND (')) {
      const uid = String(params[0]);
      const tok = String(params[1] || '');
      const prov = String(params[2] || '').toLowerCase();
      const did = String(params[3] || '');
      const ep = Number(params[4] || 0);
      const mk = String(params[5] || '').toLowerCase();
      const matches = Array.from(state.watchSessions.values())
        .filter(
          (s) =>
            s.user_id === uid &&
            ((tok && s.session_token === tok) ||
              (s.provider.toLowerCase() === prov && s.drama_id === did && s.episode_number === ep) ||
              s.media_key.toLowerCase() === mk)
        )
        .sort((a, b) => b.accumulated_sec - a.accumulated_sec);
      return {
        rows: matches[0]
          ? [
              {
                session_token: matches[0].session_token,
                accumulated_sec: matches[0].accumulated_sec,
              },
            ]
          : [],
        rowCount: matches[0] ? 1 : 0,
      };
    }

    if (sql.startsWith('UPDATE watch_sessions SET last_seq = $2')) {
      const s = state.watchSessions.get(String(params[0]));
      if (s) {
        s.last_seq = Number(params[1]);
        s.updated_at = new Date();
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith('UPDATE watch_sessions SET accumulated_sec = $2')) {
      const s = state.watchSessions.get(String(params[0]));
      if (s) {
        s.accumulated_sec = Number(params[1]);
        s.last_heartbeat_at = new Date();
        s.last_video_time_sec = Number(params[2]);
        s.updated_at = new Date();
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith('UPDATE watch_sessions SET last_heartbeat_at = NOW(), last_video_time_sec = $2')) {
      const s = state.watchSessions.get(String(params[0]));
      if (s) {
        s.last_heartbeat_at = new Date();
        s.last_video_time_sec = Number(params[1]);
        s.updated_at = new Date();
      }
      return { rows: [], rowCount: 1 };
    }

    // 7. Watch telemetry
    if (sql.includes('SELECT * FROM watch_telemetry WHERE user_id = $1 FOR UPDATE')) {
      const t = state.telemetry.get(String(params[0]));
      return { rows: t ? [t] : [], rowCount: t ? 1 : 0 };
    }

    if (sql.includes('SELECT today_watch_seconds, today_date_key FROM watch_telemetry')) {
      const t = state.telemetry.get(String(params[0]));
      return {
        rows: t
          ? [{ today_watch_seconds: t.today_watch_seconds, today_date_key: t.today_date_key }]
          : [],
        rowCount: t ? 1 : 0,
      };
    }

    if (sql.includes('SELECT verified_watch_seconds, today_watch_seconds, today_date_key, risk_flag FROM watch_telemetry')) {
      const t = state.telemetry.get(String(params[0]));
      return {
        rows: t
          ? [
              {
                verified_watch_seconds: t.verified_watch_seconds,
                today_watch_seconds: t.today_watch_seconds,
                today_date_key: t.today_date_key,
                risk_flag: t.risk_flag,
              },
            ]
          : [],
        rowCount: t ? 1 : 0,
      };
    }

    if (sql.includes('SELECT risk_flag FROM watch_telemetry WHERE user_id = $1')) {
      const t = state.telemetry.get(String(params[0]));
      return { rows: t ? [{ risk_flag: t.risk_flag }] : [], rowCount: t ? 1 : 0 };
    }

    if (sql.startsWith('UPDATE watch_telemetry SET active_stream_session_id')) {
      const t = state.telemetry.get(String(params[0]));
      if (t) {
        if (t.active_stream_session_id === String(params[1])) {
          t.active_stream_session_id = '';
        }
        t.last_video_time_sec = '-1';
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith('INSERT INTO watch_telemetry')) {
      const uid = String(params[0]);
      // Differentiate variants cleanly via parameter length / column list
      if (sql.includes("active_stream_session_id, active_stream_media_key, last_heartbeat_at, last_video_time_sec") &&
          sql.includes("VALUES ($1, $2, $3, $4, '', $5, NOW(), -1")) {
        state.telemetry.set(uid, {
          user_id: uid,
          verified_watch_seconds: Number(params[1]),
          today_watch_seconds: Number(params[2]),
          today_date_key: String(params[3]),
          active_stream_session_id: '',
          active_stream_media_key: String(params[4]),
          last_heartbeat_at: new Date(),
          last_video_time_sec: '-1',
          fast_delta_strikes: Number(params[5]),
          concurrent_tab_strikes: Number(params[6]),
          risk_flag: String(params[7]),
          suspicious_reason: String(params[8]),
          updated_at: new Date(),
        });
      } else if (params.length === 10) {
        const cur = state.telemetry.get(uid);
        state.telemetry.set(uid, {
          user_id: uid,
          verified_watch_seconds: Number(params[1]),
          today_watch_seconds: Number(params[2]),
          today_date_key: String(params[3]),
          active_stream_session_id: String(params[4]),
          active_stream_media_key: String(params[5]),
          last_heartbeat_at: new Date(),
          last_video_time_sec: '-1',
          fast_delta_strikes: Number(params[6]),
          concurrent_tab_strikes: Number(params[7]),
          risk_flag: String(params[8]),
          suspicious_reason: String(params[9]),
          updated_at: new Date(),
        });
        void cur;
      } else {
        state.telemetry.set(uid, {
          user_id: uid,
          verified_watch_seconds: Number(params[1]),
          today_watch_seconds: Number(params[2]),
          today_date_key: String(params[3]),
          active_stream_session_id: String(params[4]),
          active_stream_media_key: String(params[5]),
          last_heartbeat_at: new Date(),
          last_video_time_sec: String(params[6]),
          fast_delta_strikes: Number(params[7]),
          concurrent_tab_strikes: Number(params[8]),
          risk_flag: String(params[9]),
          suspicious_reason: String(params[10]),
          updated_at: new Date(),
        });
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith('UPDATE watch_telemetry SET concurrent_tab_strikes')) {
      const t = state.telemetry.get(String(params[0]));
      if (t) {
        t.concurrent_tab_strikes = Number(params[1]);
        t.risk_flag = String(params[2]);
        t.suspicious_reason = String(params[3]);
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith('UPDATE watch_telemetry SET fast_delta_strikes')) {
      const t = state.telemetry.get(String(params[0]));
      if (t) {
        t.fast_delta_strikes = Number(params[1]);
        t.risk_flag = String(params[2]);
        t.suspicious_reason = String(params[3]);
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith('UPDATE watch_telemetry SET last_heartbeat_at = NOW(), last_video_time_sec = $2')) {
      const t = state.telemetry.get(String(params[0]));
      if (t) {
        t.last_heartbeat_at = new Date();
        t.last_video_time_sec = String(params[1]);
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith('UPDATE watch_telemetry SET active_stream_session_id = $2')) {
      const t = state.telemetry.get(String(params[0]));
      if (t) {
        t.active_stream_session_id = String(params[1]);
        t.active_stream_media_key = String(params[2]);
        t.last_heartbeat_at = new Date();
        t.last_video_time_sec = String(params[3]);
      }
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith('UPDATE watch_telemetry SET verified_watch_seconds = $2')) {
      const t = state.telemetry.get(String(params[0]));
      if (t) {
        t.verified_watch_seconds = Number(params[1]);
        t.today_watch_seconds = Number(params[2]);
        t.today_date_key = String(params[3]);
        t.active_stream_session_id = String(params[4]);
        t.active_stream_media_key = String(params[5]);
        t.last_heartbeat_at = new Date();
        t.last_video_time_sec = String(params[6]);
        if (sql.includes('fast_delta_strikes = GREATEST(0')) {
          t.fast_delta_strikes = Math.max(0, (t.fast_delta_strikes || 0) - 1);
        }
        if (sql.includes('concurrent_tab_strikes = GREATEST(0')) {
          t.concurrent_tab_strikes = Math.max(0, (t.concurrent_tab_strikes || 0) - 1);
        }
        if (t.fast_delta_strikes === 0 && t.concurrent_tab_strikes === 0 && t.risk_flag) {
          t.risk_flag = t.risk_flag
            .split(',')
            .map((p) => p.trim())
            .filter((p) => p && p !== 'concurrent_streams' && p !== 'heartbeat_flood')
            .join(',');
        }
      }
      return { rows: [], rowCount: 1 };
    }

    // 8. Points Ledger queries
    if (sql.startsWith('SELECT id FROM points_ledger WHERE reference_id = $1')) {
      const ref = String(params[0]);
      const hit = state.ledger.find((l) => l.reference_id === ref);
      return { rows: hit ? [{ id: hit.id }] : [], rowCount: hit ? 1 : 0 };
    }

    if (sql.startsWith('SELECT id FROM points_ledger WHERE user_id = $1 AND ( reference_id = $2') ||
        sql.includes('FROM points_ledger WHERE user_id = $1 AND ( reference_id = $2')) {
      const uid = String(params[0]);
      const exactRef = String(params[1] || '');
      const likePat = String(params[2] || '');
      const toLikeRegex = (pat: string) =>
        new RegExp('^' + pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*') + '$');
      const re = toLikeRegex(likePat);
      const pStart = params[3] instanceof Date ? params[3].getTime() : 0;
      const pEnd = params[4] instanceof Date ? params[4].getTime() : Number.MAX_SAFE_INTEGER;
      const hit = state.ledger.find((l) => {
        if (l.user_id !== uid) return false;
        if (l.reference_id === exactRef) return true;
        const ts = l.created_at.getTime();
        return re.test(l.reference_id) && ts >= pStart && ts < pEnd;
      });
      return { rows: hit ? [{ id: hit.id }] : [], rowCount: hit ? 1 : 0 };
    }

    if (sql.startsWith("SELECT reference_id FROM points_ledger WHERE user_id = $1 AND reference_id LIKE 'mission:%'")) {
      const uid = String(params[0]);
      const dayKey = String(params[1]);
      const rows = state.ledger
        .filter((l) => l.user_id === uid && l.reference_id.startsWith(`mission:${uid}:${dayKey}:`))
        .map((l) => ({ reference_id: l.reference_id }));
      return { rows, rowCount: rows.length };
    }

    if (sql.includes('FROM points_ledger WHERE user_id = $1') && sql.includes('reference_id = ANY')) {
      const uid = String(params[0]);
      const refs: string[] = params[1] || [];
      const toLikeRegex = (pat: string) =>
        new RegExp('^' + pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*') + '$');
      const re = params[2] ? toLikeRegex(String(params[2])) : null;
      const pStart = params[3] instanceof Date ? params[3].getTime() : null;
      const pEnd = params[4] instanceof Date ? params[4].getTime() : null;
      const rows = state.ledger
        .filter((l) => {
          if (l.user_id !== uid) return false;
          if (refs.includes(l.reference_id)) return true;
          if (re && pStart !== null && pEnd !== null) {
            const ts = l.created_at.getTime();
            return re.test(l.reference_id) && ts >= pStart && ts < pEnd;
          }
          return false;
        })
        .map((l) => ({
          reference_id: l.reference_id,
          event_meta: l.event_meta,
          created_at: l.created_at,
        }));
      return { rows, rowCount: rows.length };
    }

    if (sql.includes('FROM points_ledger WHERE user_id = $1') && sql.includes('reference_id LIKE $2')) {
      const uid = String(params[0]);
      const toLikeRegex = (pat: string) =>
        new RegExp('^' + pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*') + '$');
      const re1 = toLikeRegex(String(params[1] || ''));
      const re2 = params.length >= 3 && params[2] ? toLikeRegex(String(params[2])) : null;
      const pStart = params.length >= 5 && params[3] instanceof Date ? params[3].getTime() : null;
      const pEnd = params.length >= 5 && params[4] instanceof Date ? params[4].getTime() : null;
      const rows = state.ledger
        .filter((l) => {
          if (l.user_id !== uid) return false;
          if (re1.test(l.reference_id)) return true;
          if (re2 && re2.test(l.reference_id)) {
            if (pStart !== null && pEnd !== null) {
              const ts = l.created_at.getTime();
              return ts >= pStart && ts < pEnd;
            }
            return true;
          }
          return false;
        })
        .map((l) => ({ reference_id: l.reference_id, created_at: l.created_at }));
      return { rows, rowCount: rows.length };
    }

    if (sql.includes('FROM points_ledger WHERE user_id = $1') && sql.includes('AS today_earned')) {
      const uid = String(params[0]);
      const dateArgs = params.filter((p) => p instanceof Date) as Date[];
      const pStart = dateArgs.length >= 2 ? dateArgs[0].getTime() : null;
      const pEnd = dateArgs.length >= 2 ? dateArgs[1].getTime() : null;
      const checkinExact =
        typeof params[1] === 'string' && params[1].startsWith('checkin:') ? params[1] : null;
      const dayKey = getJakartaDateKey();

      let totalEarn = 0;
      let lifetimeEarnedForLevel = 0;
      let totalRedeem = 0;
      let todayEarned = 0;
      let todayWatchPts = 0;
      let lastClaim: Date | null = null;
      let lastWatchMission: Date | null = null;
      let checkinToday = false;
      let ledgerCount = 0;

      for (const l of state.ledger) {
        if (l.user_id !== uid) continue;
        ledgerCount += 1;
        const ts = l.created_at.getTime();
        const inCurrentPeriod =
          pStart !== null && pEnd !== null
            ? ts >= pStart && ts < pEnd
            : getJakartaDateKey(l.created_at) === dayKey;
        if (l.type === 'earn') {
          totalEarn += l.points;
          if (!l.reference_id.startsWith('refund:payout:')) {
            lifetimeEarnedForLevel += l.points;
            if (inCurrentPeriod && !l.reference_id.startsWith('welcome_login:')) {
              todayEarned += l.points;
            }
          }
          if (
            (l.reference_id.startsWith('mission_') ||
              l.reference_id.startsWith('mission:') ||
              l.reference_id.startsWith('watch_min:') ||
              l.reference_id.startsWith('watchmin:')) &&
            inCurrentPeriod
          ) {
            todayWatchPts += l.points;
            if (!lastWatchMission || l.created_at > lastWatchMission) {
              lastWatchMission = l.created_at;
            }
          }
          if (l.reference_id.startsWith('checkin:')) {
            if (!lastClaim || l.created_at > lastClaim) {
              lastClaim = l.created_at;
            }
          }
          if (
            (checkinExact && l.reference_id === checkinExact) ||
            (l.reference_id.startsWith(`checkin:${uid}:`) && inCurrentPeriod)
          ) {
            checkinToday = true;
          }
        } else {
          totalRedeem += l.points;
        }
      }

      return {
        rows: [
          {
            balance: String(totalEarn - totalRedeem),
            total_earned: String(totalEarn),
            lifetime_earned_for_level: String(lifetimeEarnedForLevel),
            total_redeemed: String(totalRedeem),
            today_earned: String(todayEarned),
            today_watch_points: String(todayWatchPts),
            today_watch_points_earned: String(todayWatchPts),
            last_claim_at: lastClaim,
            last_watch_mission_at: lastWatchMission,
            checkin_today: checkinToday,
            ledger_total: String(ledgerCount),
          },
        ],
        rowCount: 1,
      };
    }

    if (sql.includes('AS balance FROM points_ledger WHERE user_id = $1') ||
        sql.includes('::text AS balance FROM points_ledger WHERE user_id = $1')) {
      return {
        rows: [{ balance: String(userBalance(String(params[0]))) }],
        rowCount: 1,
      };
    }

    if (sql.startsWith('SELECT COUNT(*)::text AS cnt FROM points_ledger WHERE user_id = $1')) {
      const uid = String(params[0]);
      return {
        rows: [{ cnt: String(state.ledger.filter((l) => l.user_id === uid).length) }],
        rowCount: 1,
      };
    }

    if (sql.includes('FROM points_ledger WHERE user_id = $1 ORDER BY created_at DESC')) {
      const uid = String(params[0]);
      const limit = Number(params[1] || 20);
      const offset = Number(params[2] || 0);
      const rows = state.ledger
        .filter((l) => l.user_id === uid)
        .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
        .slice(offset, offset + limit);
      return { rows, rowCount: rows.length };
    }

    if (sql.startsWith('INSERT INTO points_ledger')) {
      const type = sql.includes(", 'redeem',") ? 'redeem' : 'earn';
      const eventMatch = /,\s*'([a-z_]+)',\s*\$5::jsonb/i.exec(sql);
      const eventCode = eventMatch?.[1] || '';
      let parsedMeta: unknown = {};
      try {
        parsedMeta = params[4] ? JSON.parse(String(params[4])) : {};
      } catch {
        parsedMeta = {};
      }
      const refId = String(params[5] || '');
      if (
        sql.includes('ON CONFLICT (reference_id) DO NOTHING') &&
        state.ledger.some((l) => l.reference_id === refId)
      ) {
        return { rows: [], rowCount: 0 };
      }
      const row: MemLedger = {
        id: String(params[0]),
        user_id: String(params[1]),
        type,
        points: Number(params[2]),
        description: String(params[3]),
        event_code: eventCode,
        event_meta: parsedMeta,
        reference_id: refId,
        balance_after: Number(params[6]),
        created_at: new Date(),
      };
      state.ledger.push(row);
      return { rows: [row], rowCount: 1 };
    }

    // 9. Payout Requests queries
    if (sql.includes('FROM payout_requests WHERE user_id = $1 AND idempotency_key = $2')) {
      const hit = state.payouts.find(
        (p) => p.user_id === String(params[0]) && p.idempotency_key === String(params[1])
      );
      return { rows: hit ? [hit] : [], rowCount: hit ? 1 : 0 };
    }

    if (sql.includes('COALESCE(SUM(CASE WHEN status IN')) {
      const uid = String(params[0]);
      let held = 0;
      let withdrawn = 0;
      for (const p of state.payouts) {
        if (p.user_id !== uid) continue;
        if (['pending', 'processing', 'approved'].includes(p.status)) held += p.points_spent;
        if (['paid', 'completed'].includes(p.status)) withdrawn += p.points_spent;
      }
      return { rows: [{ total_held: String(held), total_withdrawn: String(withdrawn) }], rowCount: 1 };
    }

    if (sql.startsWith('SELECT COUNT(*)::text AS cnt FROM payout_requests WHERE user_id = $1')) {
      const uid = String(params[0]);
      return {
        rows: [{ cnt: String(state.payouts.filter((p) => p.user_id === uid).length) }],
        rowCount: 1,
      };
    }

    if (sql.includes('FROM payout_requests WHERE user_id = $1 ORDER BY created_at DESC')) {
      const uid = String(params[0]);
      const limit = Number(params[1] || 15);
      const offset = Number(params[2] || 0);
      const rows = state.payouts
        .filter((p) => p.user_id === uid)
        .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
        .slice(offset, offset + limit);
      return { rows, rowCount: rows.length };
    }

    if (sql.includes('SELECT DISTINCT user_id FROM payout_requests WHERE LOWER(destination_account)')) {
      const dest = String(params[0]).toLowerCase();
      const uid = String(params[1]);
      const hits = Array.from(
        new Set(
          state.payouts
            .filter((p) => p.destination_account.toLowerCase() === dest && p.user_id !== uid)
            .map((p) => p.user_id)
        )
      ).map((u) => ({ user_id: u }));
      return { rows: hits, rowCount: hits.length };
    }

    if (sql.startsWith('INSERT INTO payout_requests')) {
      const rec: MemPayout = {
        id: String(params[0]),
        user_id: String(params[1]),
        points_spent: Number(params[2]),
        usd_amount: String(params[3]),
        idr_amount: String(params[4]),
        fx_rate_used: String(params[5]),
        currency: String(params[6]),
        method: String(params[7]),
        bank_code: String(params[8]),
        network: String(params[9]),
        destination_account: String(params[10]),
        account_holder_name: String(params[11]),
        status: 'pending',
        admin_note: '',
        idempotency_key: params[12] ? String(params[12]) : null,
        risk_flag: String(params[13] || ''),
        suspicious_reason: String(params[14] || ''),
        created_at: new Date(),
        updated_at: new Date(),
      };
      state.payouts.push(rec);
      return { rows: [rec], rowCount: 1 };
    }

    if (sql === 'SELECT * FROM payout_requests WHERE id = $1 FOR UPDATE') {
      const p = state.payouts.find((x) => x.id === String(params[0]));
      return { rows: p ? [p] : [], rowCount: p ? 1 : 0 };
    }

    if (sql.startsWith('UPDATE payout_requests SET status = $2')) {
      const p = state.payouts.find((x) => x.id === String(params[0]));
      if (!p) return { rows: [], rowCount: 0 };
      p.status = String(params[1]);
      if (params[2]) p.admin_note = String(params[2]);
      p.updated_at = new Date();
      return { rows: [p], rowCount: 1 };
    }

    if (sql.startsWith('SELECT COUNT(*)::text AS cnt FROM payout_requests WHERE status = $1')) {
      const targetStatus = String(params[0]);
      return {
        rows: [{ cnt: String(state.payouts.filter((p) => p.status === targetStatus).length) }],
        rowCount: 1,
      };
    }

    if (sql === 'SELECT COUNT(*)::text AS cnt FROM payout_requests') {
      return {
        rows: [{ cnt: String(state.payouts.length) }],
        rowCount: 1,
      };
    }

    if (sql.includes('FROM payout_requests p LEFT JOIN users u')) {
      if (sql.includes('SELECT p.*,')) {
        const hasStatusFilter = sql.includes('WHERE p.status = $1');
        const targetStatus = hasStatusFilter ? String(params[0]) : null;
        const limit = Number(hasStatusFilter ? params[1] : params[0]) || 50;
        const offset = Number(hasStatusFilter ? params[2] : params[1]) || 0;
        const rows = state.payouts
          .filter((p) => !targetStatus || p.status === targetStatus)
          .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
          .slice(offset, offset + limit)
          .map((p) => {
            const u = state.users.get(p.user_id);
            const tel = state.telemetry.get(p.user_id);
            const sig = state.securitySignals.get(p.user_id);
            return {
              ...p,
              user_name: u?.display_name || null,
              user_email: u?.email || null,
              verified_watch_seconds: tel?.verified_watch_seconds ?? 0,
              fast_delta_strikes: tel?.fast_delta_strikes ?? 0,
              concurrent_tab_strikes: tel?.concurrent_tab_strikes ?? 0,
              signal_risk_flag: sig?.risk_flag || tel?.risk_flag || '',
              signal_suspicious_reason: sig?.suspicious_reason || tel?.suspicious_reason || '',
            };
          });
        return { rows, rowCount: rows.length };
      }

      const rows = state.payouts
        .filter((p) => ['approved', 'paid', 'completed'].includes(p.status))
        .sort((a, b) => b.updated_at.getTime() - a.updated_at.getTime())
        .map((p) => ({
          ...p,
          user_name: state.users.get(p.user_id)?.display_name || 'User',
          display_name: state.users.get(p.user_id)?.display_name || 'User',
        }));
      return { rows, rowCount: rows.length };
    }

    // 10. Referrals queries
    if (sql.startsWith('SELECT status FROM referrals WHERE referee_uid = $1')) {
      const hit = state.referrals.find((r) => r.referee_uid === String(params[0]));
      return { rows: hit ? [{ status: hit.status }] : [], rowCount: hit ? 1 : 0 };
    }

    if (sql.startsWith('SELECT id FROM referrals WHERE referee_device_hash = $1')) {
      const hit = state.referrals.find((r) => r.referee_device_hash === String(params[0]));
      return { rows: hit ? [{ id: hit.id }] : [], rowCount: hit ? 1 : 0 };
    }

    if (sql.includes('AS daily_cnt,') && sql.includes('FROM referrals WHERE referrer_uid = $1')) {
      const refUid = String(params[0]);
      const pStart = params[1] instanceof Date ? params[1].getTime() : Date.now() - 86_400_000;
      const pEnd = params[2] instanceof Date ? params[2].getTime() : Date.now() + 86_400_000;
      const weekStart = Date.now() - 7 * 86_400_000;
      const qualifiedOnly = sql.includes("status = 'qualified'");
      const eligible = state.referrals.filter((r) => {
        if (r.referrer_uid !== refUid) return false;
        if (qualifiedOnly) return r.status === 'qualified';
        return r.status === 'pending_watch' || r.status === 'qualified';
      });
      const daily = eligible.filter((r) => {
        const ts = (qualifiedOnly ? r.qualified_at : r.created_at)?.getTime() ?? 0;
        return ts >= pStart && ts < pEnd;
      }).length;
      const weekly = eligible.filter((r) => {
        const ts = (qualifiedOnly ? r.qualified_at : r.created_at)?.getTime() ?? 0;
        return ts >= weekStart;
      }).length;
      return { rows: [{ daily_cnt: String(daily), weekly_cnt: String(weekly) }], rowCount: 1 };
    }

    if (sql.startsWith('INSERT INTO referrals')) {
      const rec: MemReferral = {
        id: String(params[0]),
        referrer_uid: String(params[1]),
        referee_uid: String(params[2]),
        referral_code: String(params[3]),
        status: sql.includes("'rejected_fraud'") ? 'rejected_fraud' : 'pending_watch',
        bonus_points: Number(params[4]),
        ongoing_bonus_points: 0,
        ongoing_steps_awarded: 0,
        watch_seconds: 0,
        spin_reward_granted: false,
        spin_reward_granted_at: null,
        referee_ip_hash: String(params[5] || ''),
        referee_subnet_hash: String(params[6] || ''),
        referee_ua_hash: String(params[7] || ''),
        referee_device_hash: String(params[8] || ''),
        risk_flag: sql.includes("'rejected_fraud'") ? String(params[9] || '') : '',
        suspicious_reason: sql.includes("'rejected_fraud'") ? String(params[10] || '') : '',
        qualified_at: null,
        created_at: new Date(),
        updated_at: new Date(),
      };
      state.referrals.push(rec);
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith('UPDATE referrals SET watch_seconds = GREATEST')) {
      const refereeUid = String(params[0]);
      const ws = Number(params[1] || 0);
      let updated = 0;
      for (const r of state.referrals) {
        if (r.referee_uid === refereeUid && r.status !== 'rejected_fraud') {
          r.watch_seconds = Math.max(r.watch_seconds ?? 0, ws);
          r.updated_at = new Date();
          updated += 1;
        }
      }
      return { rows: [], rowCount: updated };
    }

    if (sql.includes('COALESCE(spin_reward_granted, FALSE) AS spin_reward_granted FROM referrals WHERE referee_uid = $1')) {
      const r = state.referrals.find((x) => x.referee_uid === String(params[0]));
      return {
        rows: r
          ? [
              {
                id: r.id,
                referrer_uid: r.referrer_uid,
                status: r.status,
                spin_reward_granted: Boolean(r.spin_reward_granted),
              },
            ]
          : [],
        rowCount: r ? 1 : 0,
      };
    }

    if (sql.includes('FROM referral_spin_logs WHERE referrer_uid = $1')) {
      const refUid = String(params[0]);
      const pStart = params[1] instanceof Date ? params[1].getTime() : Date.now() - 86_400_000;
      const pEnd = params[2] instanceof Date ? params[2].getTime() : Date.now() + 86_400_000;
      const weekStart = Date.now() - 7 * 86_400_000;
      const logs = state.referralSpinLogs.filter((l) => l.referrer_uid === refUid);
      const daily = logs.filter((l) => l.created_at.getTime() >= pStart && l.created_at.getTime() < pEnd).length;
      const weekly = logs.filter((l) => l.created_at.getTime() >= weekStart).length;
      return { rows: [{ daily_cnt: String(daily), weekly_cnt: String(weekly) }], rowCount: 1 };
    }

    if (sql.startsWith('INSERT INTO referral_spin_logs')) {
      const refereeUid = String(params[3]);
      if (state.referralSpinLogs.some((l) => l.referee_uid === refereeUid)) {
        return { rows: [], rowCount: 0 };
      }
      state.referralSpinLogs.push({
        id: String(params[0]),
        referral_id: String(params[1]),
        referrer_uid: String(params[2]),
        referee_uid: refereeUid,
        watch_seconds_at_grant: Number(params[4] || 900),
        spins_granted: Number(params[5] || 1),
        created_at: new Date(),
      });
      return { rows: [], rowCount: 1 };
    }

    if (sql.startsWith('UPDATE referrals SET spin_reward_granted = TRUE')) {
      const r = state.referrals.find((x) => x.id === String(params[0]));
      if (r) {
        r.spin_reward_granted = true;
        r.spin_reward_granted_at = new Date();
        r.watch_seconds = Math.max(r.watch_seconds ?? 0, Number(params[1] || 0));
        r.updated_at = new Date();
      }
      return { rows: [], rowCount: r ? 1 : 0 };
    }

    if (sql.includes("FROM referrals WHERE referee_uid = $1 AND status = 'pending_watch'")) {
      const r = state.referrals.find(
        (x) => x.referee_uid === String(params[0]) && x.status === 'pending_watch'
      );
      return {
        rows: r ? [{ id: r.id, referrer_uid: r.referrer_uid, bonus_points: r.bonus_points }] : [],
        rowCount: r ? 1 : 0,
      };
    }

    if (sql.includes("FROM referrals WHERE referee_uid = $1 AND status = 'qualified'")) {
      const r = state.referrals.find(
        (x) => x.referee_uid === String(params[0]) && x.status === 'qualified'
      );
      return {
        rows: r
          ? [
              {
                id: r.id,
                referrer_uid: r.referrer_uid,
                ongoing_bonus_points: r.ongoing_bonus_points,
                ongoing_steps_awarded: r.ongoing_steps_awarded,
              },
            ]
          : [],
        rowCount: r ? 1 : 0,
      };
    }

    if (sql.startsWith('UPDATE referrals SET ongoing_steps_awarded = $2')) {
      const r = state.referrals.find((x) => x.id === String(params[0]));
      if (r) {
        r.ongoing_steps_awarded = Number(params[1]);
        r.ongoing_bonus_points = Number(params[2]);
        r.updated_at = new Date();
      }
      return { rows: [], rowCount: r ? 1 : 0 };
    }

    if (sql.includes('FROM referrals WHERE referee_uid = $1 LIMIT 1')) {
      const r = state.referrals.find((x) => x.referee_uid === String(params[0]));
      return { rows: r ? [r] : [], rowCount: r ? 1 : 0 };
    }

    if (sql.startsWith('UPDATE referrals SET status = $2') ||
        sql.includes("UPDATE referrals SET status = 'qualified'")) {
      const r = state.referrals.find((x) => x.id === String(params[0]));
      if (r) {
        const nextStatus = sql.includes("status = 'qualified'") ? 'qualified' : params[1];
        r.status = nextStatus;
        if (nextStatus === 'qualified') {
          r.qualified_at = new Date();
        } else {
          r.risk_flag = String(params[2] || params[1] || '');
          r.suspicious_reason = String(params[3] || '');
        }
        r.updated_at = new Date();
      }
      return { rows: [], rowCount: r ? 1 : 0 };
    }

    if (sql.startsWith("UPDATE referrals SET status = 'rejected_fraud'")) {
      const r = state.referrals.find((x) => x.id === String(params[0]));
      if (r) {
        r.status = 'rejected_fraud';
        r.risk_flag = String(params[1] || '');
        r.updated_at = new Date();
      }
      return { rows: [], rowCount: r ? 1 : 0 };
    }

    if (sql.includes('FROM referrals r LEFT JOIN users u ON u.uid = r.referee_uid')) {
      const uid = String(params[0]);
      const rows = state.referrals
        .filter((r) => r.referrer_uid === uid)
        .map((r) => ({
          id: r.id,
          referee_uid: r.referee_uid,
          referee_name: state.users.get(r.referee_uid)?.display_name || 'Viewer',
          status: r.status,
          bonus_points: r.bonus_points,
          ongoing_bonus_points: r.ongoing_bonus_points ?? 0,
          ongoing_steps_awarded: r.ongoing_steps_awarded ?? 0,
          watch_seconds: r.watch_seconds ?? state.telemetry.get(r.referee_uid)?.verified_watch_seconds ?? 0,
          spin_reward_granted: Boolean(r.spin_reward_granted),
          spin_reward_granted_at: r.spin_reward_granted_at ?? null,
          verified_watch_seconds: state.telemetry.get(r.referee_uid)?.verified_watch_seconds ?? 0,
          risk_flag: r.risk_flag,
          qualified_at: r.qualified_at,
          created_at: r.created_at,
        }));
      return { rows, rowCount: rows.length };
    }

    // Mini App spin / exchange / claim queries
    if (sql === 'SELECT id FROM points_ledger WHERE user_id = $1 AND reference_id = $2 LIMIT 1') {
      const hit = state.ledger.find(
        (l) => l.user_id === String(params[0]) && l.reference_id === String(params[1])
      );
      return { rows: hit ? [{ id: hit.id }] : [], rowCount: hit ? 1 : 0 };
    }

    if (sql.includes('FROM spin_exchanges WHERE user_id = $1')) {
      const uid = String(params[0]);
      const rows = state.spinExchanges.filter((e) => e.user_id === uid);
      return { rows, rowCount: rows.length };
    }

    if (sql.startsWith('INSERT INTO spin_exchanges')) {
      const rec = {
        id: String(params[0]),
        user_id: String(params[1]),
        spins_purchased: Number(params[2]),
        points_spent: Number(params[3]),
        rate_per_spin: Number(params[4]),
        ledger_id: String(params[5]),
        created_at: new Date(),
      };
      state.spinExchanges.unshift(rec);
      return { rows: [{ created_at: rec.created_at }], rowCount: 1 };
    }

    if (sql.includes('FROM spin_history WHERE user_id = $1')) {
      const uid = String(params[0]);
      const rows = state.spinHistory.filter((s) => s.user_id === uid);
      return { rows, rowCount: rows.length };
    }

    if (sql.startsWith('INSERT INTO spin_history')) {
      const rec = {
        id: String(params[0]),
        user_id: String(params[1]),
        segment_id: String(params[2]),
        segment_label: String(params[3]),
        gram_micros: Number(params[4]),
        is_win: Boolean(params[5]),
        created_at: new Date(),
      };
      state.spinHistory.unshift(rec);
      return { rows: [{ created_at: rec.created_at }], rowCount: 1 };
    }

    if (sql.includes('FROM gram_claims WHERE user_id = $1')) {
      const uid = String(params[0]);
      const rows = state.gramClaims.filter((c) => c.user_id === uid);
      return { rows, rowCount: rows.length };
    }

    if (sql.startsWith('INSERT INTO gram_claims')) {
      const rec = {
        id: String(params[0]),
        user_id: String(params[1]),
        gram_micros: Number(params[2]),
        method: String(params[3]),
        destination_account: String(params[4]),
        account_holder_name: String(params[5]),
        status: 'pending',
        note: '',
        created_at: new Date(),
      };
      state.gramClaims.unshift(rec);
      return { rows: [{ created_at: rec.created_at }], rowCount: 1 };
    }

    // Left joins in createPayoutRequest / referral lookup
    if (sql.includes('FROM (SELECT $1::text AS uid) base')) {
      const uid = String(params[0]);
      const s = state.securitySignals.get(uid);
      const t = state.telemetry.get(uid);
      return {
        rows: [
          {
            sec_risk: s?.risk_flag ?? null,
            sec_reason: s?.suspicious_reason ?? null,
            tel_risk: t?.risk_flag ?? null,
            tel_reason: t?.suspicious_reason ?? null,
          },
        ],
        rowCount: 1,
      };
    }

    // Non-points catalog/cache/SSR background reads return empty rows cleanly
    if (
      sql.includes('FROM drama_catalog') ||
      sql.includes('FROM movies') ||
      sql.includes('FROM home_cache') ||
      sql.includes('FROM api_response_cache') ||
      sql.includes('FROM lk21_cache') ||
      sql.includes('FROM video_stats')
    ) {
      return { rows: [], rowCount: 0 };
    }

    throw new Error(`Unexpected SQL in mock: ${sql}`);
  }

  const mockPool: any = {
    query: async (sql: string, params?: any[]) => runQuery(sql, params),
    connect: async () => ({
      query: async (sql: string, params?: any[]) => runQuery(sql, params),
      release: () => {},
    }),
  };

  return { state, mockPool };
}

test('LayarDrama Points, Anti-Cheat, Referral, Withdrawal & SEO Full Audit', async (t) => {
  const { app } = await createServerApp({ enableVite: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(() => {
    _setDbPoolForTest(null);
    server.close();
  });

  const aliceToken = signAuthSessionToken({
    uid: 'user-alice',
    email: 'alice@example.com',
    displayName: 'Alice Drama',
    photoURL: null,
  });
  const bobToken = signAuthSessionToken({
    uid: 'user-bob',
    email: 'bob@example.com',
    displayName: 'Bob Viewer',
    photoURL: null,
  });
  const sameEmailCloneToken = signAuthSessionToken({
    uid: 'user-alice-clone',
    email: 'ALICE@example.com',
    displayName: 'Alice Clone',
    photoURL: null,
  });
  const eveToken = signAuthSessionToken({
    uid: 'user-eve',
    email: 'eve@example.com',
    displayName: 'Eve Intruder',
    photoURL: null,
  });

  await t.test('1. Honest HTTP 503 diagnostic response when PostgreSQL is unconfigured', async () => {
    _setDbPoolForTest(null);

    const cfgRes = await fetch(`${baseUrl}/api/points/config`).then((r) => r.json());
    assert.equal(cfgRes.ok, true);
    assert.equal(cfgRes.dbConnected, false);
    assert.equal(cfgRes.banks.length, 10);
    assert.equal(cfgRes.usdtNetworks.length, 4);

    const meRes = await fetch(`${baseUrl}/api/points/me`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    assert.equal(meRes.status, 503);
    const meJson = await meRes.json();
    assert.equal(meJson.ok, false);
    assert.equal(meJson.code, 'DATABASE_NOT_CONFIGURED');
    assert.deepEqual(meJson.requiredConfig, ['DATABASE_URL']);

    const checkinRes = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ action: 'daily_checkin' }),
    });
    assert.equal(checkinRes.status, 503);
  });

  await t.test('2. Permanent DB Check-in, WIB Streak Progression & Duplicate Prevention', async () => {
    const { state, mockPool } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    state.users.set('user-alice', {
      uid: 'user-alice',
      email: 'alice@example.com',
      display_name: 'Alice Drama',
      referral_code: 'KDA11CE01',
      referred_by: null,
      streak_count: 1,
      last_visit_date: '',
      is_vip: false,
    });

    // Seed yesterday check-in with streak 6 -> today should advance to streak 7
    const yestKey = getJakartaDateKey(new Date(Date.now() - 86_400_000));
    state.checkins.push({
      user_id: 'user-alice',
      checkin_date: yestKey,
      streak_day: 6,
      points_awarded: 100,
      ledger_id: 'prev-checkin',
      created_at: new Date(Date.now() - 86_400_000),
    });

    const first = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ action: 'daily_checkin' }),
    });
    assert.equal(first.status, 200);
    const firstBody = await first.json();
    assert.equal(firstBody.ok, true);
    assert.equal(firstBody.awardedPoints, 2000);
    assert.equal(firstBody.streakDay, 7);
    assert.equal(firstBody.summary.balance, 2000);

    // Duplicate same WIB day must fail cleanly with 409
    const dup = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ action: 'daily_checkin' }),
    });
    assert.equal(dup.status, 409);
    const dupBody = await dup.json();
    assert.equal(dupBody.reason, 'duplicate_claim');
  });

  await t.test('3. Watch Session, Anti-Cheat Telemetry, Buffering/Speed/Seek/Replay/Multi-Tab & Episode Bonus Uniqueness', async () => {
    const { state, mockPool } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    // Issue watch session token
    const sessRes = await fetch(`${baseUrl}/api/watch/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        dramaId: 'd-101',
        provider: 'DramaBox',
        episodeNumber: 3,
      }),
    });
    assert.equal(sessRes.status, 201);
    const sessJson = await sessRes.json();
    assert.ok(sessJson.sessionToken);

    // Episode finish bonus requires >= 20s verified watch time on the episode (400)
    const prematureEpClaim = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        action: 'watch_episode',
        dramaId: 'd-101',
        provider: 'DramaBox',
        episodeNumber: 3,
        sessionToken: sessJson.sessionToken,
      }),
    });
    assert.equal(prematureEpClaim.status, 400);
    assert.equal((await prematureEpClaim.json()).reason, 'watch_duration_insufficient');

    // Baseline heartbeat seq=1
    const hb1 = await fetch(`${baseUrl}/api/watch/heartbeat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        sessionToken: sessJson.sessionToken,
        seq: 1,
        dramaId: 'd-101',
        provider: 'DramaBox',
        episodeNumber: 3,
        currentTimeSec: 5,
        isPlaying: true,
        isBuffering: false,
        tabVisible: true,
        playbackRate: 1,
      }),
    });
    assert.equal(hb1.status, 200);
    assert.equal((await hb1.json()).reason, 'session_started');

    // Replay attack: repeating seq=1 blocked (409)
    const replay = await fetch(`${baseUrl}/api/watch/heartbeat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        sessionToken: sessJson.sessionToken,
        seq: 1,
        dramaId: 'd-101',
        provider: 'DramaBox',
        episodeNumber: 3,
        currentTimeSec: 15,
        isPlaying: true,
        isBuffering: false,
        tabVisible: true,
        playbackRate: 1,
      }),
    });
    assert.equal(replay.status, 409);

    // Multi-tab concurrent stream attempt blocked (429)
    const tab2 = await startWatchSessionInDb({
      userId: 'user-alice',
      mediaKey: 'DramaBox:d-202:ep1',
      provider: 'DramaBox',
      dramaId: 'd-202',
      episodeNumber: 1,
    });
    const concurrentRes = await fetch(`${baseUrl}/api/watch/heartbeat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        sessionToken: tab2.sessionToken,
        seq: 1,
        dramaId: 'd-202',
        provider: 'DramaBox',
        episodeNumber: 1,
        currentTimeSec: 5,
        isPlaying: true,
        isBuffering: false,
        tabVisible: true,
        playbackRate: 1,
      }),
    });
    assert.equal(concurrentRes.status, 429);
    assert.equal((await concurrentRes.json()).reason, 'concurrent_stream_detected');

    // Simulate 20s elapsed wall clock -> seek jump (+300s forward) must award 0s
    const tel = state.telemetry.get('user-alice')!;
    tel.last_heartbeat_at = new Date(Date.now() - 20_000);
    const seekRes = await recordWatchHeartbeatInDb({
      userId: 'user-alice',
      streamSessionId: sessJson.sessionToken,
      mediaKey: 'DramaBox:d-101:ep3',
      currentTimeSec: 325,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 2,
      ipHash: 'ip1',
      subnetHash: 'sub1',
      uaHash: 'ua1',
      deviceHash: 'dev1',
    });
    assert.equal(seekRes.reason, 'seek_jump_ignored');
    assert.equal(seekRes.addedSeconds, 0);

    // Speed manipulation (2.0x) rejected cleanly with 0s
    const fastSpeedRes = await recordWatchHeartbeatInDb({
      userId: 'user-alice',
      streamSessionId: sessJson.sessionToken,
      mediaKey: 'DramaBox:d-101:ep3',
      currentTimeSec: 340,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 2.0,
      seq: 3,
      ipHash: 'ip1',
      subnetHash: 'sub1',
      uaHash: 'ua1',
      deviceHash: 'dev1',
    });
    assert.equal(fastSpeedRes.reason, 'invalid_playback_speed');
    assert.equal(fastSpeedRes.addedSeconds, 0);

    // Buffering pauses counter with 0s
    const bufRes = await recordWatchHeartbeatInDb({
      userId: 'user-alice',
      streamSessionId: sessJson.sessionToken,
      mediaKey: 'DramaBox:d-101:ep3',
      currentTimeSec: 340,
      isPlaying: true,
      isBuffering: true,
      tabVisible: true,
      playbackRate: 1,
      seq: 4,
      ipHash: 'ip1',
      subnetHash: 'sub1',
      uaHash: 'ua1',
      deviceHash: 'dev1',
    });
    assert.equal(bufRes.reason, 'buffering');
    assert.equal(bufRes.addedSeconds, 0);

    // Re-anchor + legitimate 20s playback -> awards 20s and unlocks episode claim
    await recordWatchHeartbeatInDb({
      userId: 'user-alice',
      streamSessionId: sessJson.sessionToken,
      mediaKey: 'DramaBox:d-101:ep3',
      currentTimeSec: 340,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 5,
      ipHash: 'ip1',
      subnetHash: 'sub1',
      uaHash: 'ua1',
      deviceHash: 'dev1',
    });
    state.telemetry.get('user-alice')!.last_heartbeat_at = new Date(Date.now() - 20_000);
    const valid20 = await recordWatchHeartbeatInDb({
      userId: 'user-alice',
      streamSessionId: sessJson.sessionToken,
      mediaKey: 'DramaBox:d-101:ep3',
      currentTimeSec: 360,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 6,
      ipHash: 'ip1',
      subnetHash: 'sub1',
      uaHash: 'ua1',
      deviceHash: 'dev1',
    });
    assert.equal(valid20.reason, 'counted');
    assert.equal(valid20.addedSeconds, 20);

    // Claiming watch_episode after >= 20s verified watch grants +500 pts once per episode (max 3/day)
    const epClaimAfterWatch = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        action: 'watch_episode',
        dramaId: 'd-101',
        provider: 'DramaBox',
        episodeNumber: 3,
        title: 'Episode Tiga',
        sessionToken: sessJson.sessionToken,
      }),
    });
    assert.equal(epClaimAfterWatch.status, 200);
    const epClaimJson = await epClaimAfterWatch.json();
    assert.equal(epClaimJson.ok, true);
    assert.equal(epClaimJson.awardedPoints, 500);
    assert.equal(epClaimJson.summary.todayEpisodeBonusCount, 1);
    assert.equal(epClaimJson.summary.ledger[0].eventCode, 'watch_episode');

    // Duplicate episode claim blocked cleanly (409)
    const dupEpClaim = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        action: 'watch_episode',
        dramaId: 'd-101',
        provider: 'DramaBox',
        episodeNumber: 3,
        sessionToken: sessJson.sessionToken,
      }),
    });
    assert.equal(dupEpClaim.status, 409);
    assert.equal((await dupEpClaim.json()).reason, 'duplicate_claim');

    // Daily episode bonus cap (max 3/day) blocks 4th episode cleanly (429)
    for (const epNum of [4, 5, 6]) {
      const s = await startWatchSessionInDb({
        userId: 'user-alice',
        mediaKey: `DramaBox:d-101:ep${epNum}`,
        provider: 'DramaBox',
        dramaId: 'd-101',
        episodeNumber: epNum,
      });
      state.watchSessions.get(s.sessionToken)!.accumulated_sec = 30;
    }
    for (const epNum of [4, 5]) {
      const res = await fetch(`${baseUrl}/api/points/claim`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${aliceToken}`,
        },
        body: JSON.stringify({
          action: 'watch_episode',
          dramaId: 'd-101',
          provider: 'DramaBox',
          episodeNumber: epNum,
        }),
      });
      assert.equal(res.status, 200);
    }
    const fourthEpRes = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        action: 'watch_episode',
        dramaId: 'd-101',
        provider: 'DramaBox',
        episodeNumber: 6,
      }),
    });
    assert.equal(fourthEpRes.status, 429);
    assert.equal((await fourthEpRes.json()).reason, 'daily_episode_cap_reached');
  });

  await t.test('4. Production Referral URL, Self/Clone Referral Block & 1h Verification Bonus', async () => {
    const { state, mockPool } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    assert.equal(
      getProductionReferralUrl('KDA11CE01'),
      'https://layar-drama.xyz/?ref=KDA11CE01'
    );

    state.users.set('user-alice', {
      uid: 'user-alice',
      email: 'alice@example.com',
      display_name: 'Alice Drama',
      referral_code: 'KDA11CE01',
      referred_by: null,
      streak_count: 1,
      last_visit_date: '',
      is_vip: false,
    });
    state.users.set('user-alice-clone', {
      uid: 'user-alice-clone',
      email: 'alice@example.com',
      display_name: 'Alice Clone',
      referral_code: 'KDC10AE01',
      referred_by: null,
      streak_count: 1,
      last_visit_date: '',
      is_vip: false,
    });
    state.users.set('user-bob', {
      uid: 'user-bob',
      email: 'bob@example.com',
      display_name: 'Bob Viewer',
      referral_code: 'KDB0B0001',
      referred_by: null,
      streak_count: 1,
      last_visit_date: '',
      is_vip: false,
    });

    // Record distinct baseline fingerprint for Alice
    await fetch(`${baseUrl}/api/points/me`, {
      headers: {
        Authorization: `Bearer ${aliceToken}`,
        'X-Forwarded-For': '203.0.113.10',
        'User-Agent': 'AliceDevice/1.0',
        'x-device-fingerprint': 'fp-alice-device-001',
      },
    });

    // Self-referral blocked
    const selfRes = await fetch(`${baseUrl}/api/referrals/bind`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
        'X-Forwarded-For': '203.0.113.10',
        'x-device-fingerprint': 'fp-alice-device-001',
      },
      body: JSON.stringify({ referralCode: 'KDA11CE01' }),
    }).then((r) => r.json());
    assert.equal(selfRes.bound, false);
    assert.equal(selfRes.reason, 'self_referral');

    // Same email clone blocked
    const cloneRes = await fetch(`${baseUrl}/api/referrals/bind`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sameEmailCloneToken}`,
        'X-Forwarded-For': '198.51.100.77',
        'x-device-fingerprint': 'fp-clone-device-002',
      },
      body: JSON.stringify({ referralCode: 'KDA11CE01' }),
    }).then((r) => r.json());
    assert.equal(cloneRes.bound, false);
    assert.equal(cloneRes.reason, 'self_referral');

    // Legitimate friend Bob on distinct IP/device binds cleanly
    const bobBind = await fetch(`${baseUrl}/api/referrals/bind`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bobToken}`,
        'X-Forwarded-For': '198.51.100.88',
        'User-Agent': 'BobDevice/2.0',
        'x-device-fingerprint': 'fp-bob-device-003',
      },
      body: JSON.stringify({ referralCode: 'KDA11CE01' }),
    }).then((r) => r.json());
    assert.equal(bobBind.bound, true);
    assert.equal(bobBind.status, 'pending_watch');
    assert.equal(bobBind.bindBonusAwarded, 200);

    const bobAfterBind = await fetch(`${baseUrl}/api/points/me`, {
      headers: { Authorization: `Bearer ${bobToken}` },
    }).then((r) => r.json());
    assert.equal(bobAfterBind.summary.balance, 200);
    assert.ok(
      bobAfterBind.summary.ledger.some(
        (l: any) => l.eventCode === 'referral_bind' && l.points === 200
      )
    );

    // Simulate Bob crossing 3600s verified watch time
    const bobSess = await startWatchSessionInDb({
      userId: 'user-bob',
      mediaKey: 'DramaBoxV2:d-99:ep1',
      provider: 'DramaBoxV2',
      dramaId: 'd-99',
      episodeNumber: 1,
    });
    const todayKey = getJakartaDateKey();
    state.telemetry.set('user-bob', {
      user_id: 'user-bob',
      verified_watch_seconds: 3590,
      today_watch_seconds: 3590,
      today_date_key: todayKey,
      active_stream_session_id: bobSess.sessionToken,
      active_stream_media_key: 'DramaBoxV2:d-99:ep1',
      last_heartbeat_at: new Date(Date.now() - 20_000),
      last_video_time_sec: '100',
      fast_delta_strikes: 0,
      concurrent_tab_strikes: 0,
      risk_flag: '',
      suspicious_reason: '',
      updated_at: new Date(),
    });
    const qualHb = await recordWatchHeartbeatInDb({
      userId: 'user-bob',
      streamSessionId: bobSess.sessionToken,
      mediaKey: 'DramaBoxV2:d-99:ep1',
      currentTimeSec: 120,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 1,
      ipHash: 'bob-ip',
      subnetHash: 'bob-sub',
      uaHash: 'bob-ua',
      deviceHash: 'bob-dev',
    });
    assert.equal(qualHb.referralQualified, true);

    // Verify Alice received +5,000 referral bonus AND Bob received +200 bind + auto 40 pts/min (2,400 pts) with milestones ready to claim
    const aliceMe = await fetch(`${baseUrl}/api/points/me`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    }).then((r) => r.json());
    assert.equal(aliceMe.summary.balance, 5000);
    assert.equal(aliceMe.summary.ledger[0].eventCode, 'referral_qualify');

    const bobMe = await fetch(`${baseUrl}/api/points/me`, {
      headers: { Authorization: `Bearer ${bobToken}` },
    }).then((r) => r.json());
    assert.equal(bobMe.summary.todayWatchPointsEarned, 2400);
    assert.equal(bobMe.summary.balance, 2600);
    assert.ok(bobMe.summary.ledgerTotal >= 61);
    assert.ok(bobMe.summary.milestones.every((m: any) => m.reached === true && m.claimed === false));
  });

  await t.test('5. Withdrawals, Idempotency, Bank/USDT Validation, IDOR & Admin Single-Refund', async () => {
    const { state, mockPool } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    state.users.set('user-alice', {
      uid: 'user-alice',
      email: 'alice@example.com',
      display_name: 'Alice Drama',
      referral_code: 'KDALICE01',
      referred_by: null,
      streak_count: 1,
      last_visit_date: '',
      is_vip: false,
    });
    state.ledger.push({
      id: 'seed-600k',
      user_id: 'user-alice',
      type: 'earn',
      points: 600_000,
      description: 'Seed verified balance',
      reference_id: 'seed:alice:1',
      balance_after: 600_000,
      created_at: new Date(),
    });

    // IDOR guard: Eve cannot read Alice's ledger or payouts
    const idorLedger = await fetch(
      `${baseUrl}/api/points/ledger?userId=user-alice`,
      { headers: { Authorization: `Bearer ${eveToken}` } }
    );
    assert.equal(idorLedger.status, 403);

    // Invalid BCA digit count (8 digits instead of 10) rejected
    const badBank = await fetch(`${baseUrl}/api/points/redeem`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        method: 'bank_transfer',
        bankCode: 'BCA',
        pointsSpent: 274726,
        destinationAccount: '12345678',
        accountHolderName: 'Alice Drama',
        idempotencyKey: 'wd-bad-bank',
      }),
    });
    assert.equal(badBank.status, 400);

    // Valid BCA 10 digits withdrawal with idempotency key succeeds (201)
    const goodBank = await fetch(`${baseUrl}/api/points/redeem`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        method: 'bank_transfer',
        bankCode: 'BCA',
        pointsSpent: 300000,
        destinationAccount: '1234567890',
        accountHolderName: 'Alice Drama',
        idempotencyKey: 'wd-bca-idem-1',
      }),
    });
    assert.equal(goodBank.status, 201);
    const goodBankJson = await goodBank.json();
    assert.equal(goodBankJson.payout.status, 'pending');
    assert.equal(goodBankJson.summary.balance, 300000);
    assert.equal(goodBankJson.summary.totalHeld, 300000);

    // Double-submit with same idempotencyKey returns deduplicated 200 without second debit
    const replayBank = await fetch(`${baseUrl}/api/points/redeem`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        method: 'bank_transfer',
        bankCode: 'BCA',
        pointsSpent: 300000,
        destinationAccount: '1234567890',
        accountHolderName: 'Alice Drama',
        idempotencyKey: 'wd-bca-idem-1',
      }),
    });
    assert.equal(replayBank.status, 200);
    const replayBankJson = await replayBank.json();
    assert.equal(replayBankJson.deduplicated, true);
    assert.equal(replayBankJson.summary.balance, 300000);

    // Admin transitions pending -> processing -> failed (atomic single refund)
    const payoutId = goodBankJson.payout.id;
    const stepProc = await fetch(`${baseUrl}/api/admin/payouts/${payoutId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-secret': 'test-admin-secret-999',
      },
      body: JSON.stringify({ status: 'processing', adminNote: 'Disbursing BCA' }),
    });
    assert.equal(stepProc.status, 200);

    const stepFail = await fetch(`${baseUrl}/api/admin/payouts/${payoutId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-secret': 'test-admin-secret-999',
      },
      body: JSON.stringify({ status: 'failed', adminNote: 'Invalid beneficiary' }),
    });
    assert.equal(stepFail.status, 200);
    const failJson = await stepFail.json();
    assert.equal(failJson.refunded, true);

    // Repeated terminal transition blocked (409 already_finalized) & balance back to 600,000
    const repeatFail = await fetch(`${baseUrl}/api/admin/payouts/${payoutId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-secret': 'test-admin-secret-999',
      },
      body: JSON.stringify({ status: 'rejected' }),
    });
    assert.equal(repeatFail.status, 409);

    const finalMe = await fetch(`${baseUrl}/api/points/me`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    }).then((r) => r.json());
    assert.equal(finalMe.summary.balance, 600000);
    assert.equal(finalMe.summary.totalHeld, 0);
  });

  await t.test('6. Public /rewards SEO Indexability, Canonical Stripping, 301 /referral, & Private /account noindex', async () => {
    const { mockPool } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    const rewardsRes = await fetch(`${baseUrl}/rewards`);
    assert.equal(rewardsRes.status, 200);
    const rewardsHtml = await rewardsRes.text();
    assert.match(rewardsHtml, /rel="canonical" href="https:\/\/layar-drama\.xyz\/rewards"/);
    assert.match(rewardsHtml, /name="robots" content="index, follow/);
    assert.match(rewardsHtml, /"@type":"FAQPage"/);
    assert.equal(rewardsRes.headers.get('x-robots-tag'), null);

    // Query parameter ?ref=... stripped from canonical URL
    const refHomeRes = await fetch(`${baseUrl}/?ref=KDA11CE01`);
    assert.equal(refHomeRes.status, 200);
    const refHomeHtml = await refHomeRes.text();
    assert.match(refHomeHtml, /rel="canonical" href="https:\/\/layar-drama\.xyz\/"/);

    // Legacy /referral redirects 301 to /rewards (and to https://layar-drama.xyz/rewards on prod host)
    const legacyRefRes = await fetch(`${baseUrl}/referral`, { redirect: 'manual' });
    assert.equal(legacyRefRes.status, 301);
    assert.equal(legacyRefRes.headers.get('location'), '/rewards');

    const prodLegacyRefRes = await fetch(`${baseUrl}/referral`, {
      redirect: 'manual',
      headers: { 'X-Forwarded-Host': 'layar-drama.xyz' },
    });
    assert.equal(prodLegacyRefRes.status, 301);
    assert.equal(
      prodLegacyRefRes.headers.get('location'),
      'https://layar-drama.xyz/rewards'
    );

    const oldDomainRes = await fetch(`${baseUrl}/explore`, {
      redirect: 'manual',
      headers: { 'X-Forwarded-Host': 'www.layar-drama.xyz' },
    });
    assert.equal(oldDomainRes.status, 301);
    assert.equal(
      oldDomainRes.headers.get('location'),
      'https://layar-drama.xyz/explore'
    );

    // Private /account stays noindex, nofollow
    const accountRes = await fetch(`${baseUrl}/account`);
    assert.equal(accountRes.status, 200);
    assert.equal(accountRes.headers.get('x-robots-tag'), 'noindex, nofollow');
    const accountHtml = await accountRes.text();
    assert.match(accountHtml, /name="robots" content="noindex, nofollow"/);

    // robots.txt allows /rewards & /sitemaps/ and /sitemap.xml + /sitemaps/static.xml list /rewards on layar-drama.xyz
    const robotsTxt = await fetch(`${baseUrl}/robots.txt`).then((r) => r.text());
    assert.match(robotsTxt, /Allow:\s*\/rewards/);
    assert.match(robotsTxt, /Allow:\s*\/sitemaps\//);
    assert.match(robotsTxt, /Sitemap:\s*https:\/\/layar-drama\.xyz\/sitemap\.xml/);

    const sitemapIndexXml = await fetch(`${baseUrl}/sitemap.xml`).then((r) => r.text());
    assert.match(sitemapIndexXml, /https:\/\/layar-drama\.xyz\/sitemaps\/static\.xml/);
    const staticSitemapXml = await fetch(`${baseUrl}/sitemaps/static.xml`).then((r) => r.text());
    assert.match(staticSitemapXml, /https:\/\/layar-drama\.xyz\/rewards/);
    const sitemapPart1Xml = await fetch(`${baseUrl}/sitemap-part-1.xml`).then((r) => r.text());
    assert.match(sitemapPart1Xml, /https:\/\/layar-drama\.xyz\/rewards/);

    const cfg = getPayoutRuntimeConfig();
    assert.equal(cfg.pointsPerUsd, 100000);
    assert.equal(cfg.minPayoutIdr, 50000);
    assert.equal(cfg.minPayoutUsd, 5);
    assert.equal(cfg.firstLoginBonusPoints, 10000);
    assert.equal(cfg.bindReferralBonusPoints, 200);
    assert.equal(cfg.dailyCheckinPoints, 500);
    assert.equal(cfg.dailyCheckinDay7Points, 2000);
    assert.equal(cfg.watchMinutePoints, 40);
    assert.equal(cfg.episodeBonusPoints, 500);
    assert.equal(cfg.maxDailyEpisodeBonusCount, 3);
    assert.equal(cfg.dailySocialSharePoints, 500);
    assert.equal(cfg.referralBonusPoints, 5000);
    assert.equal(cfg.referralOngoingBonusPoints, 500);
    assert.equal(cfg.referralOngoingMaxSteps, 10);
    assert.equal(cfg.maxDailyWatchPoints, 5500);
    assert.equal(cfg.maxDailyEarnPoints, 25000);
    assert.deepEqual(cfg.dailyMissionMilestones, [
      { minutes: 15, bonusPoints: 300 },
      { minutes: 30, bonusPoints: 600 },
      { minutes: 60, bonusPoints: 1200 },
    ]);
    assert.equal(cfg.levelTiers.length, 4);
  });

  await t.test('7. Tiered Account Level System scales check-in, episode, and watch points authoritatively on server', async () => {
    const { mockPool, state } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    const silverUid = 'u-silver-1';
    const silverToken = signAuthSessionToken({
      uid: silverUid,
      email: 'silver@example.com',
      displayName: 'Silver Member',
      photoURL: null,
    });
    state.users.set(silverUid, {
      uid: silverUid,
      email: 'silver@example.com',
      display_name: 'Silver Member',
      referral_code: 'KDSILV01',
      referred_by: null,
      streak_count: 1,
      last_visit_date: '',
      is_vip: false,
    });
    // Seed 35,000 lifetime points yesterday -> qualifies for Lv.2 Silver (1.2x)
    const twoDaysAgo = new Date(Date.now() - 86_400_000 * 2);
    state.ledger.push({
      id: 'seed-silver-1',
      user_id: silverUid,
      type: 'earn',
      points: 35000,
      description: 'Seed Silver Level',
      reference_id: 'seed:silver:1',
      balance_after: 35000,
      created_at: twoDaysAgo,
    });

    const silverMe = await fetch(`${baseUrl}/api/points/me`, {
      headers: { Authorization: `Bearer ${silverToken}` },
    }).then((r) => r.json());
    assert.equal(silverMe.ok, true);
    assert.equal(silverMe.summary.levelInfo.tierId, 'silver');
    assert.equal(silverMe.summary.levelInfo.multiplier, 1.2);
    assert.equal(silverMe.summary.levelInfo.dailyCheckinPoints, 600);
    assert.equal(silverMe.summary.levelInfo.dailyCheckinDay7Points, 2400);
    assert.equal(silverMe.summary.levelInfo.watchMinutePoints, 48);

    // Claim daily check-in at Silver -> server grants +600 pts (ignores any client input)
    const silverCheckin = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${silverToken}`,
      },
      body: JSON.stringify({ action: 'daily_checkin', multiplier: 99, points: 9999 }),
    }).then((r) => r.json());
    assert.equal(silverCheckin.ok, true);
    assert.equal(silverCheckin.awardedPoints, 600);

    // Seed Platinum account (160,000 lifetime points) -> Lv.4 Platinum (1.6x)
    const platUid = 'u-plat-1';
    const platToken = signAuthSessionToken({
      uid: platUid,
      email: 'platinum@example.com',
      displayName: 'Platinum Member',
      photoURL: null,
    });
    state.users.set(platUid, {
      uid: platUid,
      email: 'platinum@example.com',
      display_name: 'Platinum Member',
      referral_code: 'KDPLAT01',
      referred_by: null,
      streak_count: 1,
      last_visit_date: '',
      is_vip: false,
    });
    state.ledger.push({
      id: 'seed-plat-1',
      user_id: platUid,
      type: 'earn',
      points: 160000,
      description: 'Seed Platinum Level',
      reference_id: 'seed:plat:1',
      balance_after: 160000,
      created_at: twoDaysAgo,
    });

    const platCheckin = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${platToken}`,
      },
      body: JSON.stringify({ action: 'daily_checkin' }),
    }).then((r) => r.json());
    assert.equal(platCheckin.ok, true);
    assert.equal(platCheckin.awardedPoints, 800);
    assert.equal(platCheckin.summary.levelInfo.tierId, 'platinum');
    assert.equal(platCheckin.summary.levelInfo.watchMinutePoints, 64);
    assert.equal(platCheckin.summary.levelInfo.dailyCheckinDay7Points, 3200);
  });

  await t.test('8. Hybrid Daily Watching Bonus: Auto Per-Minute Points, Claimable Milestones, Double-Claim Guard & Daily Watch Cap', async () => {
    const { mockPool, state } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    state.users.set('user-alice', {
      uid: 'user-alice',
      email: 'alice@example.com',
      display_name: 'Alice Drama',
      referral_code: 'KDALICE01',
      referred_by: null,
      streak_count: 1,
      last_visit_date: '',
      is_vip: false,
    });

    // 1. Simulate reaching 15m (880s + 20s heartbeat = 900s) -> auto 15*40 = 600 pts, milestones still unclaimed
    const sess = await startWatchSessionInDb({
      userId: 'user-alice',
      mediaKey: 'DramaBoxV2:d-808:ep1',
      provider: 'DramaBoxV2',
      dramaId: 'd-808',
      episodeNumber: 1,
    });
    const todayKey = getJakartaDateKey();
    state.telemetry.set('user-alice', {
      user_id: 'user-alice',
      verified_watch_seconds: 880,
      today_watch_seconds: 880,
      today_date_key: todayKey,
      active_stream_session_id: sess.sessionToken,
      active_stream_media_key: 'DramaBoxV2:d-808:ep1',
      last_heartbeat_at: new Date(Date.now() - 20_000),
      last_video_time_sec: '20',
      fast_delta_strikes: 0,
      concurrent_tab_strikes: 0,
      risk_flag: '',
      suspicious_reason: '',
      updated_at: new Date(),
    });

    const hb15 = await recordWatchHeartbeatInDb({
      userId: 'user-alice',
      streamSessionId: sess.sessionToken,
      mediaKey: 'DramaBoxV2:d-808:ep1',
      currentTimeSec: 40,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 1,
      ipHash: 'ip-a',
      subnetHash: 'sub-a',
      uaHash: 'ua-a',
      deviceHash: 'dev-a',
    });
    assert.equal(hb15.awardedWatchPoints, 600);
    assert.equal(hb15.todayWatchPointsEarned, 600);

    // 2. Premature 30m milestone claim fails (400 milestone_not_reached)
    const premature30 = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ action: 'watch_milestone', milestoneMinutes: 30 }),
    });
    assert.equal(premature30.status, 400);
    assert.equal((await premature30.json()).reason, 'milestone_not_reached');

    // 3. Valid 15m milestone claim succeeds (+300 pts)
    const claim15 = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ action: 'watch_milestone', milestoneMinutes: 15 }),
    });
    assert.equal(claim15.status, 200);
    const claim15Json = await claim15.json();
    assert.equal(claim15Json.ok, true);
    assert.equal(claim15Json.awardedPoints, 300);
    assert.equal(claim15Json.summary.todayWatchPointsEarned, 900);
    assert.equal(claim15Json.summary.milestones[0].claimed, true);
    assert.equal(claim15Json.summary.milestones[1].reached, false);

    // 4. Duplicate 15m milestone claim blocked (409 duplicate_claim)
    const dup15 = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ action: 'watch_milestone', milestoneMinutes: 15 }),
    });
    assert.equal(dup15.status, 409);
    assert.equal((await dup15.json()).reason, 'duplicate_claim');

    // 5. Advance watch time to 60m -> auto awards remaining 45m (1,800 pts), 30m & 60m ready to claim back-to-back
    const aliceTel = state.telemetry.get('user-alice')!;
    aliceTel.verified_watch_seconds = 3580;
    aliceTel.today_watch_seconds = 3580;
    aliceTel.last_heartbeat_at = new Date(Date.now() - 20_000);
    const hb60 = await recordWatchHeartbeatInDb({
      userId: 'user-alice',
      streamSessionId: sess.sessionToken,
      mediaKey: 'DramaBoxV2:d-808:ep1',
      currentTimeSec: 60,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 2,
      ipHash: 'ip-a',
      subnetHash: 'sub-a',
      uaHash: 'ua-a',
      deviceHash: 'dev-a',
    });
    assert.equal(hb60.awardedWatchPoints, 1800);

    const claim30 = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ action: 'watch_milestone', milestoneMinutes: 30 }),
    });
    assert.equal(claim30.status, 200);
    assert.equal((await claim30.json()).awardedPoints, 600);

    const claim60 = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({ action: 'watch_milestone', milestoneMinutes: 60 }),
    });
    assert.equal(claim60.status, 200);
    const claim60Json = await claim60.json();
    assert.equal(claim60Json.awardedPoints, 1200);
    assert.equal(claim60Json.summary.todayWatchPointsEarned, 4500);
    assert.ok(claim60Json.summary.milestones.every((m: any) => m.reached && m.claimed));

    // 6. Enforce MAX_DAILY_WATCH_POINTS (5500) cap cleanly with 429
    state.users.set('user-bob', {
      uid: 'user-bob',
      email: 'bob@example.com',
      display_name: 'Bob Viewer',
      referral_code: 'KDBOB01',
      referred_by: null,
      streak_count: 1,
      last_visit_date: '',
      is_vip: false,
    });
    state.telemetry.set('user-bob', {
      user_id: 'user-bob',
      verified_watch_seconds: 1000,
      today_watch_seconds: 1000,
      today_date_key: todayKey,
      active_stream_session_id: '',
      active_stream_media_key: 'DramaBoxV2:d-808:ep1',
      last_heartbeat_at: new Date(),
      last_video_time_sec: '20',
      fast_delta_strikes: 0,
      concurrent_tab_strikes: 0,
      risk_flag: '',
      suspicious_reason: '',
      updated_at: new Date(),
    });
    state.ledger.push({
      id: 'seed-bob-watch-cap',
      user_id: 'user-bob',
      type: 'earn',
      points: 5400,
      description: 'Seed near daily watch cap',
      reference_id: `watch_min:user-bob:${todayKey}:m99`,
      balance_after: 5400,
      created_at: new Date(),
    });
    const capRes = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bobToken}`,
      },
      body: JSON.stringify({ action: 'watch_milestone', milestoneMinutes: 15 }),
    });
    assert.equal(capRes.status, 429);
    assert.equal((await capRes.json()).reason, 'daily_watch_cap_reached');
  });

  await t.test('9. Canonical Reset Period Lock prevents re-claiming when switching between UTC and WIB display timezones', async () => {
    const { mockPool, state } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    state.users.set('user-alice', {
      uid: 'user-alice',
      email: 'alice@example.com',
      display_name: 'Alice Drama',
      referral_code: 'KDALICE01',
      referred_by: null,
      streak_count: 1,
      last_visit_date: '',
      is_vip: false,
    });

    // 1. User starts in EN mode (X-User-Timezone: UTC) and claims daily check-in
    const utcCheckin = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
        'X-User-Timezone': 'UTC',
      },
      body: JSON.stringify({ action: 'daily_checkin' }),
    });
    assert.equal(utcCheckin.status, 200);
    const utcCheckinJson = await utcCheckin.json();
    assert.equal(utcCheckinJson.awardedPoints, 500);
    assert.ok(utcCheckinJson.summary.resetPeriodKey);
    assert.ok(utcCheckinJson.summary.nextResetAt);

    // 2. Simulate 15m watch and claim 15m milestone while in UTC mode
    const sess = await startWatchSessionInDb({
      userId: 'user-alice',
      mediaKey: 'DramaBoxV2:d-909:ep1',
      provider: 'DramaBoxV2',
      dramaId: 'd-909',
      episodeNumber: 1,
    });
    const canonicalKey = utcCheckinJson.summary.resetPeriodKey as string;
    state.telemetry.set('user-alice', {
      user_id: 'user-alice',
      verified_watch_seconds: 880,
      today_watch_seconds: 880,
      today_date_key: canonicalKey,
      active_stream_session_id: sess.sessionToken,
      active_stream_media_key: 'DramaBoxV2:d-909:ep1',
      last_heartbeat_at: new Date(Date.now() - 20_000),
      last_video_time_sec: '20',
      fast_delta_strikes: 0,
      concurrent_tab_strikes: 0,
      risk_flag: '',
      suspicious_reason: '',
      updated_at: new Date(),
    });
    const hbUtc = await recordWatchHeartbeatInDb({
      userId: 'user-alice',
      streamSessionId: sess.sessionToken,
      mediaKey: 'DramaBoxV2:d-909:ep1',
      currentTimeSec: 40,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 1,
      ipHash: 'ip-tz',
      subnetHash: 'sub-tz',
      uaHash: 'ua-tz',
      deviceHash: 'dev-tz',
      timeZone: 'UTC',
    });
    assert.equal(hbUtc.awardedWatchPoints, 600);

    const claim15Utc = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
        'X-User-Timezone': 'UTC',
      },
      body: JSON.stringify({ action: 'watch_milestone', milestoneMinutes: 15 }),
    });
    assert.equal(claim15Utc.status, 200);
    assert.equal((await claim15Utc.json()).awardedPoints, 300);

    // 3. Switch display timezone header to WIB (Asia/Jakarta): UI status MUST stay locked & claims MUST return 409
    const meWib = await fetch(`${baseUrl}/api/points/me`, {
      headers: {
        Authorization: `Bearer ${aliceToken}`,
        'X-User-Timezone': 'Asia/Jakarta',
      },
    }).then((r) => r.json());
    assert.equal(meWib.summary.resetPeriodKey, canonicalKey);
    assert.equal(meWib.summary.dailyCheckinClaimedToday, true);
    assert.equal(meWib.summary.milestones[0].claimed, true);
    assert.equal(meWib.summary.todayWatchPointsEarned, 900);
    assert.equal(meWib.summary.todayEarned, 1400);
    assert.equal(meWib.summary.balance, 1400);

    const wibReCheckin = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
        'X-User-Timezone': 'Asia/Jakarta',
      },
      body: JSON.stringify({ action: 'daily_checkin' }),
    });
    assert.equal(wibReCheckin.status, 409);
    assert.equal((await wibReCheckin.json()).reason, 'duplicate_claim');

    const wibReMilestone = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
        'X-User-Timezone': 'Asia/Jakarta',
      },
      body: JSON.stringify({ action: 'watch_milestone', milestoneMinutes: 15 }),
    });
    assert.equal(wibReMilestone.status, 409);
    assert.equal((await wibReMilestone.json()).reason, 'duplicate_claim');

    // Subsequent watch heartbeat under Asia/Jakarta must NOT double-credit minutes already granted under UTC
    state.telemetry.get('user-alice')!.last_heartbeat_at = new Date(Date.now() - 20_000);
    const hbWib = await recordWatchHeartbeatInDb({
      userId: 'user-alice',
      streamSessionId: sess.sessionToken,
      mediaKey: 'DramaBoxV2:d-909:ep1',
      currentTimeSec: 60,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 2,
      ipHash: 'ip-tz',
      subnetHash: 'sub-tz',
      uaHash: 'ua-tz',
      deviceHash: 'dev-tz',
      timeZone: 'Asia/Jakarta',
    });
    assert.equal(hbWib.awardedWatchPoints, 0);

    // 4. Even a legacy/mismatched-date claim created within the current canonical period window locks across UTC <-> WIB
    state.users.set('user-bob', {
      uid: 'user-bob',
      email: 'bob@example.com',
      display_name: 'Bob Viewer',
      referral_code: 'KDBOB01',
      referred_by: null,
      streak_count: 1,
      last_visit_date: '',
      is_vip: false,
    });
    state.telemetry.set('user-bob', {
      user_id: 'user-bob',
      verified_watch_seconds: 1800,
      today_watch_seconds: 1800,
      today_date_key: canonicalKey,
      active_stream_session_id: '',
      active_stream_media_key: 'DramaBoxV2:d-909:ep1',
      last_heartbeat_at: new Date(),
      last_video_time_sec: '20',
      fast_delta_strikes: 0,
      concurrent_tab_strikes: 0,
      risk_flag: '',
      suspicious_reason: '',
      updated_at: new Date(),
    });
    // Simulate a prior claim stamped with an alternate calendar date inside the same canonical reset window
    state.ledger.push({
      id: 'legacy-utc-checkin',
      user_id: 'user-bob',
      type: 'earn',
      points: 500,
      description: 'Legacy UTC Check-in',
      reference_id: 'checkin:user-bob:1999-12-31',
      balance_after: 500,
      created_at: new Date(),
    });
    state.ledger.push({
      id: 'legacy-utc-m30',
      user_id: 'user-bob',
      type: 'earn',
      points: 200,
      description: 'Legacy UTC Milestone 30m',
      reference_id: 'mission_30m:user-bob:1999-12-31',
      balance_after: 700,
      created_at: new Date(),
    });

    const bobMeWib = await fetch(`${baseUrl}/api/points/me`, {
      headers: {
        Authorization: `Bearer ${bobToken}`,
        'X-User-Timezone': 'Asia/Jakarta',
      },
    }).then((r) => r.json());
    assert.equal(bobMeWib.summary.dailyCheckinClaimedToday, true);
    assert.equal(bobMeWib.summary.milestones[1].claimed, true);

    const bobReCheckin = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bobToken}`,
        'X-User-Timezone': 'Asia/Jakarta',
      },
      body: JSON.stringify({ action: 'daily_checkin' }),
    });
    assert.equal(bobReCheckin.status, 409);

    const bobReM30 = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bobToken}`,
        'X-User-Timezone': 'Asia/Jakarta',
      },
      body: JSON.stringify({ action: 'watch_milestone', milestoneMinutes: 30 }),
    });
    assert.equal(bobReM30.status, 409);
  });

  await t.test('10. Automatic Per-Minute Watch Points credit automatically at every 60s across 15s heartbeats', async () => {
    const { mockPool, state } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    state.users.set('user-alice', {
      uid: 'user-alice',
      email: 'alice@example.com',
      display_name: 'Alice Drama',
      referral_code: 'KDALICE01',
      referred_by: null,
      streak_count: 1,
      last_visit_date: '',
      is_vip: false,
    });

    const sess = await startWatchSessionInDb({
      userId: 'user-alice',
      mediaKey: 'DramaBoxV2:d-1010:ep1',
      provider: 'DramaBoxV2',
      dramaId: 'd-1010',
      episodeNumber: 1,
    });

    // Baseline heartbeat at t=0.25s -> 0 pts
    const hb0 = await recordWatchHeartbeatInDb({
      userId: 'user-alice',
      streamSessionId: sess.sessionToken,
      mediaKey: 'DramaBoxV2:d-1010:ep1',
      currentTimeSec: 0.25,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 1,
      ipHash: 'ip-m',
      subnetHash: 'sub-m',
      uaHash: 'ua-m',
      deviceHash: 'dev-m',
    });
    assert.equal(hb0.reason, 'session_started');
    assert.equal(hb0.awardedWatchPoints, 0);

    // Simulate 8 consecutive 15-second heartbeats (minute 1 at t=60s, minute 2 at t=120s)
    // Include slight 300ms RTT jitter (14.7s) on step 1 to verify rounding preserves exact 60s mark
    const steps = [
      { videoSec: 15.25, elapsedMs: 14_700, expectedTotalSec: 15, expectedAward: 0, expectedBal: 0 },
      { videoSec: 30.25, elapsedMs: 15_000, expectedTotalSec: 30, expectedAward: 0, expectedBal: 0 },
      { videoSec: 45.25, elapsedMs: 15_000, expectedTotalSec: 45, expectedAward: 0, expectedBal: 0 },
      { videoSec: 60.25, elapsedMs: 15_000, expectedTotalSec: 60, expectedAward: 40, expectedBal: 40 },
      { videoSec: 75.25, elapsedMs: 15_000, expectedTotalSec: 75, expectedAward: 0, expectedBal: 40 },
      { videoSec: 90.25, elapsedMs: 15_000, expectedTotalSec: 90, expectedAward: 0, expectedBal: 40 },
      { videoSec: 105.25, elapsedMs: 15_000, expectedTotalSec: 105, expectedAward: 0, expectedBal: 40 },
      { videoSec: 120.25, elapsedMs: 15_000, expectedTotalSec: 120, expectedAward: 40, expectedBal: 80 },
    ];

    let seq = 1;
    for (const step of steps) {
      seq += 1;
      state.telemetry.get('user-alice')!.last_heartbeat_at = new Date(
        Date.now() - step.elapsedMs
      );
      const hb = await recordWatchHeartbeatInDb({
        userId: 'user-alice',
        streamSessionId: sess.sessionToken,
        mediaKey: 'DramaBoxV2:d-1010:ep1',
        currentTimeSec: step.videoSec,
        isPlaying: true,
        isBuffering: false,
        tabVisible: true,
        playbackRate: 1,
        seq,
        ipHash: 'ip-m',
        subnetHash: 'sub-m',
        uaHash: 'ua-m',
        deviceHash: 'dev-m',
      });
      assert.equal(hb.todayWatchSeconds, step.expectedTotalSec);
      assert.equal(hb.awardedWatchPoints, step.expectedAward);
      assert.equal(hb.pointsBalance, step.expectedBal);
      assert.equal(hb.todayWatchPointsEarned, step.expectedBal);
    }
  });

  await t.test('11. Provider V2 Consolidation, Legacy V1 Blocking (410/301), Brand & Sitemap Compliance', async () => {
    const { mockPool } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    // Legacy V1 API gateway paths must return HTTP 410 (melolo is active canonical upstream /api/melolo/*)
    for (const v1Path of [
      '/api/mola/dramabox/ranking',
      '/api/mola/storyreel/home',
      '/api/mola/vibeshort/home',
      '/api/mola/shortmax/home',
      '/api/mola/idrama/home',
      '/api/mola/reelshort/home',
    ]) {
      const res = await fetch(`${baseUrl}${v1Path}`);
      assert.equal(res.status, 410, `Expected 410 for ${v1Path}`);
    }

    const meloloGatewayRes = await fetch(`${baseUrl}/api/mola/melolo/rank?page=1&page_size=18`);
    assert.notEqual(meloloGatewayRes.status, 410, '/api/mola/melolo/* must stay active');

    // Legacy V1 provider hub URLs 301 redirect to canonical V2 hub URLs
    const v1ToV2Hubs: Array<[string, string]> = [
      ['/provider/dramabox', '/provider/dramaboxv2'],
      ['/provider/melolo', '/provider/melolov2'],
      ['/provider/storyreel', '/provider/storyreelv2'],
      ['/provider/vibeshort', '/provider/vibeshortv2'],
      ['/provider/shortmax', '/provider/shortmaxv2'],
      ['/provider/idrama', '/provider/idramav2'],
      ['/provider/reelshort', '/provider/reelshortv2'],
    ];
    for (const [legacyHub, canonicalHub] of v1ToV2Hubs) {
      const res = await fetch(`${baseUrl}${legacyHub}`, { redirect: 'manual' });
      assert.equal(res.status, 301, `Expected 301 for ${legacyHub}`);
      assert.equal(res.headers.get('location'), canonicalHub);
    }

    // Deprecated /video-sitemap.xml, /embed/*, empty routes & unknown paths return 404 + noindex, nofollow
    for (const deadUrl of [
      '/video-sitemap.xml',
      '/embed/123',
      '/dramaboxv2/detail',
      '/movie',
      '/drama/non-existent-audit-slug-999',
      '/halaman-tidak-ada-seo-404',
      '/genre/null',
    ]) {
      const res = await fetch(`${baseUrl}${deadUrl}`, { redirect: 'manual' });
      assert.equal(res.status, 404, `Expected 404 for ${deadUrl}`);
      assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
    }

    // /llms.txt, /ai-catalog.json, /sitemap-part-1.xml are clean of V1/old brand/old domain/VideoObject
    const [llmsRes, aiJsonRes, sitemapRes, rewardsResEn, rewardsResDefault, rewardsResId, homeHtmlRes] = await Promise.all([
      fetch(`${baseUrl}/llms.txt`).then((r) => r.text()),
      fetch(`${baseUrl}/ai-catalog.json`).then((r) => r.json()),
      fetch(`${baseUrl}/sitemap-part-1.xml`).then((r) => r.text()),
      fetch(`${baseUrl}/rewards?lang=en`).then((r) => r.text()),
      fetch(`${baseUrl}/rewards`).then((r) => r.text()),
      fetch(`${baseUrl}/rewards?lang=id`).then((r) => r.text()),
      fetch(`${baseUrl}/`).then((r) => r.text()),
    ]);
    assert.match(llmsRes, /82\+/);
    assert.match(llmsRes, /https:\/\/layar-drama\.xyz/);
    assert.doesNotMatch(llmsRes, /old-legacy-mirror\.example|LegacyMirror|legacy-mirror\.xyz|legacy-mirror\.web\.id|LegacyCoffee|89\+/i);

    assert.equal(aiJsonRes.url, 'https://layar-drama.xyz');
    assert.equal(aiJsonRes.providerDirectory.length, 82);
    assert.doesNotMatch(JSON.stringify(aiJsonRes), /old-legacy-mirror\.example|LegacyMirror|legacy-mirror\.xyz|legacy-mirror\.web\.id/i);
    assert.ok(
      aiJsonRes.providerDirectory.every(
        (p: { slug: string }) =>
          !['dramabox', 'melolo', 'storyreel', 'vibeshort', 'shortmax', 'idrama', 'reelshort'].includes(
            p.slug
          )
      )
    );

    assert.doesNotMatch(sitemapRes, /old-legacy-mirror\.example|VideoObject|\/embed\/|<\/?video:/i);
    assert.doesNotMatch(
      sitemapRes,
      /\/provider\/(?:dramabox|melolo|storyreel|vibeshort|shortmax|idrama|reelshort)<\/loc>/i
    );
    // Explicit EN /rewards?lang=en must strictly use UTC (no WIB), updated proportional rates, and USDT-only estimation (no IDR)
    assert.match(rewardsResEn, /\+300 points \(15 min\), \+600 points \(30 min\), and \+1,200 points \(60 min\)/);
    assert.match(rewardsResEn, /17:00 UTC/);
    assert.doesNotMatch(rewardsResEn, /\bWIB\b/);
    assert.doesNotMatch(rewardsResEn, /Rp\s*18[.,]200|Rp\s*50[.,]000/i);
    assert.doesNotMatch(rewardsResEn, /old-legacy-mirror\.example|LegacyMirror|legacy-mirror\.xyz|legacy-mirror\.web\.id|LegacyCoffee/i);
    // Default /rewards (no ?lang=) and /rewards?lang=id both default to Indonesian + WIB
    assert.match(rewardsResDefault, /<html[^>]+lang="id"/i);
    assert.match(rewardsResDefault, /00\.00 WIB/);
    assert.match(rewardsResId, /\+300 poin \(15 menit\), \+600 poin \(30 menit\), dan \+1\.200 poin \(60 menit\)/);
    assert.match(rewardsResId, /00\.00 WIB/);
    assert.match(homeHtmlRes, /<html[^>]+lang="id"/i);
    assert.doesNotMatch(homeHtmlRes, /old-legacy-mirror\.example|LegacyMirror|legacy-mirror\.xyz|legacy-mirror\.web\.id/i);
    assert.match(homeHtmlRes, /rel="canonical" href="https:\/\/layar-drama\.xyz\/"/);
  });

  await t.test('12. IDOR & Auth Guard on /api/favorites, /api/watch-history, /api/likes, and /api/comments', async () => {
    const { mockPool } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    // 1. /api/favorites requires session token and rejects mismatched userId
    const favUnauth = await fetch(`${baseUrl}/api/favorites?userId=user-alice`);
    assert.equal(favUnauth.status, 401);
    const favIdor = await fetch(`${baseUrl}/api/favorites?userId=user-alice`, {
      headers: { Authorization: `Bearer ${eveToken}` },
    });
    assert.equal(favIdor.status, 403);
    const favToggleIdor = await fetch(`${baseUrl}/api/favorites/toggle`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${eveToken}`,
      },
      body: JSON.stringify({ userId: 'user-alice', dramaId: 'd-1', provider: 'LK21' }),
    });
    assert.equal(favToggleIdor.status, 403);

    // 2. /api/watch-history & /api/likes block unauthenticated non-guest UIDs (401) and cross-user reads (403)
    const whUnauth = await fetch(`${baseUrl}/api/watch-history?userId=user-alice`);
    assert.equal(whUnauth.status, 401);
    const whIdor = await fetch(`${baseUrl}/api/watch-history?userId=user-alice`, {
      headers: { Authorization: `Bearer ${eveToken}` },
    });
    assert.equal(whIdor.status, 403);
    const likesUnauth = await fetch(`${baseUrl}/api/likes?userId=user-alice`);
    assert.equal(likesUnauth.status, 401);
    const likesIdor = await fetch(`${baseUrl}/api/likes?userId=user-alice`, {
      headers: { Authorization: `Bearer ${eveToken}` },
    });
    assert.equal(likesIdor.status, 403);

    // 3. /api/comments user history and comment creation enforce auth + IDOR
    const commUserUnauth = await fetch(`${baseUrl}/api/comments?userId=user-alice`);
    assert.equal(commUserUnauth.status, 401);
    const commUserIdor = await fetch(`${baseUrl}/api/comments?userId=user-alice`, {
      headers: { Authorization: `Bearer ${eveToken}` },
    });
    assert.equal(commUserIdor.status, 403);
    const commPostUnauth = await fetch(`${baseUrl}/api/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dramaId: 'd-1',
        provider: 'DramaBoxV2',
        episodeNumber: 1,
        text: 'Unauthorized spoof',
      }),
    });
    assert.equal(commPostUnauth.status, 401);
    const commPostIdor = await fetch(`${baseUrl}/api/comments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${eveToken}`,
      },
      body: JSON.stringify({
        dramaId: 'd-1',
        provider: 'DramaBoxV2',
        episodeNumber: 1,
        userId: 'user-alice',
        text: 'Spoofed authorUid',
      }),
    });
    assert.equal(commPostIdor.status, 403);
  });

  await t.test('13. First-login bonus awards +10,000 points once per account without consuming daily earn cap', async () => {
    const { mockPool } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    const cfgRes = await fetch(`${baseUrl}/api/points/config`).then((r) => r.json());
    assert.equal(cfgRes.config.firstLoginBonusPoints, 10000);
    assert.equal(cfgRes.config.bindReferralBonusPoints, 200);
    assert.equal(cfgRes.config.dailyCheckinPoints, 500);
    assert.equal(cfgRes.config.dailyCheckinDay7Points, 2000);

    // 1. First registration via email grants +10,000 first-login bonus
    const regRes = await fetch(`${baseUrl}/api/auth/email/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'newbie@example.com',
        password: 'password123',
        displayName: 'Newbie Viewer',
      }),
    });
    assert.equal(regRes.status, 201);
    const regBody = await regRes.json();
    assert.equal(regBody.ok, true);
    assert.equal(regBody.firstLoginBonusAwarded, 10000);
    const newbieToken = regBody.sessionToken as string;
    assert.ok(newbieToken);

    // 2. Subsequent login for the same account must NOT re-award first-login bonus
    const loginRes = await fetch(`${baseUrl}/api/auth/email/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'newbie@example.com',
        password: 'password123',
      }),
    });
    assert.equal(loginRes.status, 200);
    const loginBody = await loginRes.json();
    assert.equal(loginBody.ok, true);
    assert.equal(loginBody.firstLoginBonusAwarded, 0);

    // 3. Points summary reflects 10,000 balance, 0 todayEarned, and structured welcome_login eventCode
    const meBefore = await fetch(`${baseUrl}/api/points/me`, {
      headers: { Authorization: `Bearer ${newbieToken}` },
    }).then((r) => r.json());
    assert.equal(meBefore.ok, true);
    assert.equal(meBefore.summary.balance, 10000);
    assert.equal(meBefore.summary.totalEarned, 10000);
    assert.equal(meBefore.summary.todayEarned, 0);
    assert.equal(meBefore.summary.ledger[0].eventCode, 'welcome_login');

    // 4. Daily check-in awards +500 points cleanly -> total balance 10,500
    const checkinRes = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${newbieToken}`,
      },
      body: JSON.stringify({ action: 'daily_checkin' }),
    }).then((r) => r.json());
    assert.equal(checkinRes.ok, true);
    assert.equal(checkinRes.awardedPoints, 500);
    assert.equal(checkinRes.summary.balance, 10500);
    assert.equal(checkinRes.summary.todayEarned, 500);

    // 5. /api/users/sync with isLoginEvent=true grants +10,000 once for first-time OAuth sync and 0 on repeat
    const syncFirst = await fetch(`${baseUrl}/api/users/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bobToken}`,
      },
      body: JSON.stringify({ isLoginEvent: true, displayName: 'Bob Viewer' }),
    }).then((r) => r.json());
    assert.equal(syncFirst.ok, true);
    assert.equal(syncFirst.firstLoginBonusAwarded, 10000);

    const syncSecond = await fetch(`${baseUrl}/api/users/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bobToken}`,
      },
      body: JSON.stringify({ isLoginEvent: true, displayName: 'Bob Viewer' }),
    }).then((r) => r.json());
    assert.equal(syncSecond.ok, true);
    assert.equal(syncSecond.firstLoginBonusAwarded, 0);
  });

  await t.test('14. Telegram Withdraw Notification & Admin Payout Queue (/api/admin/payouts, /approve, /reject) + Live Feed Privacy', async () => {
    const { mockPool, state } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    // Seed Alice with 1,000,000 points
    state.users.set('user-alice', {
      uid: 'user-alice',
      email: 'alice@example.com',
      display_name: 'Alice Drama',
      referral_code: 'KDA11CE01',
      referred_by: null,
      streak_count: 1,
      last_visit_date: getJakartaDateKey(),
      is_vip: false,
    });
    state.ledger.push({
      id: 'seed-tg-1',
      user_id: 'user-alice',
      type: 'earn',
      points: 1000000,
      description: 'Seed earn for Telegram & Admin Queue test',
      reference_id: 'seed:tg-admin:1',
      balance_after: 1000000,
      created_at: new Date(),
    });

    // A. Safe skip when TELEGRAM_BOT_TOKEN / TELEGRAM_ADMIN_CHAT_ID are empty
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_ADMIN_CHAT_ID;
    let telegramCalls = 0;
    const skippedRes = await notifyAdminTelegramNewWithdrawal(
      {
        payout: {
          id: 'payout-skip-1',
          userId: 'user-alice',
          pointsSpent: 300000,
          usdAmount: 3,
          idrAmount: 54600,
          fxRateUsed: 18200,
          currency: 'IDR',
          method: 'dana',
          bankCode: '',
          network: '',
          destinationAccount: '0812****890',
          destinationMasked: '0812****890',
          accountHolderName: 'Alice Drama',
          status: 'pending',
          adminNote: '',
          idempotencyKey: '',
          riskFlag: '',
          suspiciousReason: '',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        destinationAccountRaw: '081234567890',
        userId: 'user-alice',
        userEmail: 'alice@example.com',
        userDisplayName: 'Alice Drama',
        levelInfo: { level: 2, tierName: 'Silver', multiplier: 1.2 },
      },
      {
        fetchImpl: async () => {
          telegramCalls += 1;
          return new Response('{"ok":true}', { status: 200 });
        },
      }
    );
    assert.equal(skippedRes.sent, false);
    assert.equal(skippedRes.skipped, true);
    assert.equal(telegramCalls, 0);

    // B. Sends formatted message via Telegram Bot API when configured & handles network errors safely
    process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_BOT_TOKEN';
    process.env.TELEGRAM_ADMIN_CHAT_ID = '-10099887766';
    let capturedEndpoint = '';
    let capturedBody: Record<string, unknown> = {};
    const sentRes = await notifyAdminTelegramNewWithdrawal(
      {
        payout: {
          id: 'payout-msg-1',
          userId: 'user-alice',
          pointsSpent: 300000,
          usdAmount: 3,
          idrAmount: 54600,
          fxRateUsed: 18200,
          currency: 'IDR',
          method: 'bank_transfer',
          bankCode: 'BCA',
          network: '',
          destinationAccount: 'BCA ****890',
          destinationMasked: 'BCA ****890',
          accountHolderName: 'Alice <Drama> & Co',
          status: 'pending',
          adminNote: '',
          idempotencyKey: '',
          riskFlag: '',
          suspiciousReason: '',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        destinationAccountRaw: 'BCA - 1234567890',
        userId: 'user-alice',
        userEmail: 'alice@example.com',
        userDisplayName: 'Alice Drama',
        levelInfo: { level: 3, tierName: 'Gold', multiplier: 1.4 },
      },
      {
        fetchImpl: async (url, init) => {
          capturedEndpoint = String(url);
          capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
          return new Response('{"ok":true}', { status: 200 });
        },
      }
    );
    assert.equal(sentRes.sent, true);
    assert.equal(
      capturedEndpoint,
      'https://api.telegram.org/bot123456%3ATEST_BOT_TOKEN/sendMessage'
    );
    assert.equal(capturedBody.chat_id, '-10099887766');
    assert.equal(capturedBody.parse_mode, 'HTML');
    const msgText = String(capturedBody.text || '');
    assert.match(msgText, /LayarDrama — Pengajuan Withdraw Baru/);
    assert.match(msgText, /payout-msg-1/);
    assert.match(msgText, /user-alice/);
    assert.match(msgText, /alice@example\.com/);
    assert.match(msgText, /Lv\.3 Gold \(1\.4x\)/);
    assert.match(msgText, /300\.000 poin/);
    assert.match(msgText, /Rp 54\.600/);
    assert.match(msgText, /BCA - 1234567890/);
    assert.match(msgText, /Alice &lt;Drama&gt; &amp; Co/);

    // Network/API error from Telegram must never throw
    const failedTg = await notifyAdminTelegramNewWithdrawal(
      {
        payout: {
          id: 'payout-err-1',
          userId: 'user-alice',
          pointsSpent: 500000,
          usdAmount: 5,
          idrAmount: 91000,
          fxRateUsed: 18200,
          currency: 'USD',
          method: 'usdt_trc20',
          bankCode: '',
          network: 'TRC20',
          destinationAccount: 'T9yD14****789a',
          destinationMasked: 'T9yD14****789a',
          accountHolderName: 'Alice Drama',
          status: 'pending',
          adminNote: '',
          idempotencyKey: '',
          riskFlag: '',
          suspiciousReason: '',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        userId: 'user-alice',
        userEmail: 'alice@example.com',
        userDisplayName: 'Alice Drama',
        levelInfo: { level: 1, tierName: 'Bronze', multiplier: 1 },
      },
      {
        fetchImpl: async () => {
          throw new Error('Simulated Telegram outage');
        },
      }
    );
    assert.equal(failedTg.sent, false);

    // B2. New user registration, referral qualified, and throttled critical error notifications
    clearTelegramThrottleCacheForTests();
    assert.equal(maskTelegramEmail('alice.drama@gmail.com'), 'al***@gmail.com');
    assert.equal(maskTelegramEmail('ab@example.com'), 'a***@example.com');

    let regBody: Record<string, unknown> = {};
    const regTg = await notifyAdminTelegramNewUser(
      {
        userId: 'google_100200300',
        email: 'alice.drama@gmail.com',
        displayName: 'Alice <New>',
        authMethod: 'Google',
        referralCodeApplied: 'KDREF99',
        referralBound: true,
        bindBonusAwarded: 200,
        firstLoginBonusAwarded: 25000,
      },
      {
        fetchImpl: async (_url, init) => {
          regBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
          return new Response('{"ok":true}', { status: 200 });
        },
      }
    );
    assert.equal(regTg.sent, true);
    const regText = String(regBody.text || '');
    assert.match(regText, /LayarDrama — Pendaftaran Pengguna Baru/);
    assert.match(regText, /Google/);
    assert.match(regText, /google_100200300/);
    assert.match(regText, /Alice &lt;New&gt;/);
    assert.match(regText, /al\*\*\*@gmail\.com/);
    assert.equal(regText.includes('alice.drama@gmail.com'), false);
    assert.match(regText, /Terikat \(KDREF99\) · \+200 poin/);
    assert.match(regText, /\+25\.000 poin/);

    // Duplicate registration alert for same UID is deduplicated/throttled
    const regDupTg = await notifyAdminTelegramNewUser(
      {
        userId: 'google_100200300',
        email: 'alice.drama@gmail.com',
        displayName: 'Alice <New>',
        authMethod: 'Google',
      },
      {
        fetchImpl: async () => new Response('{"ok":true}', { status: 200 }),
      }
    );
    assert.equal(regDupTg.sent, false);
    assert.equal(regDupTg.throttled, true);

    // Referral qualified notification
    let qualBody: Record<string, unknown> = {};
    const qualTg = await notifyAdminTelegramReferralQualified(
      {
        refereeUid: 'email_ref_01',
        refereeDisplayName: 'Budi Referee',
        verifiedWatchSeconds: 3615,
        bonusPoints: 5000,
      },
      {
        fetchImpl: async (_url, init) => {
          qualBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
          return new Response('{"ok":true}', { status: 200 });
        },
      }
    );
    assert.equal(qualTg.sent, true);
    const qualText = String(qualBody.text || '');
    assert.match(qualText, /LayarDrama — Referral Valid Tercapai/);
    assert.match(qualText, /email_ref_01/);
    assert.match(qualText, /3\.615 detik/);
    assert.match(qualText, /\+5\.000 poin/);

    // Critical error notification sanitizes secrets & throttles repeated identical errors
    let errCalls = 0;
    let errBody: Record<string, unknown> = {};
    const err1 = await notifyAdminTelegramCriticalError(
      {
        scope: 'postgres',
        statusCode: 503,
        message: 'Connection failed postgres://user:secret@db.internal:5432/app bot123:SECRET_TOKEN',
      },
      {
        fetchImpl: async (_url, init) => {
          errCalls += 1;
          errBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
          return new Response('{"ok":true}', { status: 200 });
        },
      }
    );
    assert.equal(err1.sent, true);
    const errText = String(errBody.text || '');
    assert.match(errText, /LayarDrama — Peringatan Error Kritis/);
    assert.equal(errText.includes('secret@db.internal'), false);
    assert.equal(errText.includes('SECRET_TOKEN'), false);

    const err2 = await notifyAdminTelegramCriticalError(
      {
        scope: 'postgres',
        statusCode: 503,
        message: 'Connection failed postgres://user:secret@db.internal:5432/app bot123:SECRET_TOKEN',
      },
      {
        fetchImpl: async () => {
          errCalls += 1;
          return new Response('{"ok":true}', { status: 200 });
        },
      }
    );
    assert.equal(err2.sent, false);
    assert.equal(err2.throttled, true);
    assert.equal(errCalls, 1);

    // Restore empty Telegram env before E2E HTTP withdraw tests (must work silently)
    delete process.env.TELEGRAM_BOT_TOKEN;
    delete process.env.TELEGRAM_ADMIN_CHAT_ID;

    // C. Submit two withdrawals (1 for approve flow, 1 for reject + refund flow)
    const wd1 = await fetch(`${baseUrl}/api/points/redeem`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        method: 'dana',
        pointsSpent: 300000,
        destinationAccount: '081234567890',
        accountHolderName: 'Alice Drama',
        idempotencyKey: 'tg-wd-1',
      }),
    });
    assert.equal(wd1.status, 201);
    const wd1Json = await wd1.json();
    const payoutApproveId = wd1Json.payout.id as string;

    const wd2 = await fetch(`${baseUrl}/api/points/redeem`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${aliceToken}`,
      },
      body: JSON.stringify({
        method: 'paypal',
        pointsSpent: 500000,
        destinationAccount: 'alice.secret@example.com',
        accountHolderName: 'Alice Secret',
        idempotencyKey: 'tg-wd-2',
      }),
    });
    assert.equal(wd2.status, 201);
    const wd2Json = await wd2.json();
    const payoutRejectId = wd2Json.payout.id as string;

    // D. Admin endpoints strictly enforce ADMIN_PAYOUT_SECRET
    const unauthQueue = await fetch(`${baseUrl}/api/admin/payouts`);
    assert.equal(unauthQueue.status, 401);
    assert.equal(unauthQueue.headers.get('x-robots-tag'), 'noindex, nofollow');

    const badSecretApprove = await fetch(
      `${baseUrl}/api/admin/payouts/${payoutApproveId}/approve`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-secret': 'wrong-secret',
        },
        body: JSON.stringify({}),
      }
    );
    assert.equal(badSecretApprove.status, 401);

    // E. Admin lists pending queue with full details
    const queueRes = await fetch(`${baseUrl}/api/admin/payouts?status=pending`, {
      headers: { Authorization: 'Bearer test-admin-secret-999' },
    });
    assert.equal(queueRes.status, 200);
    const queueJson = await queueRes.json();
    assert.equal(queueJson.ok, true);
    assert.ok(queueJson.items.some((p: { id: string }) => p.id === payoutApproveId));
    assert.ok(queueJson.items.some((p: { id: string }) => p.id === payoutRejectId));

    // F. Approve endpoint transitions pending -> approved and is idempotent on repeat
    const approve1 = await fetch(
      `${baseUrl}/api/admin/payouts/${payoutApproveId}/approve`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-secret': 'test-admin-secret-999',
        },
        body: JSON.stringify({ adminNote: 'Verified & approved' }),
      }
    );
    assert.equal(approve1.status, 200);
    const approve1Json = await approve1.json();
    assert.equal(approve1Json.ok, true);
    assert.equal(approve1Json.payout.status, 'approved');
    assert.equal(approve1Json.refunded, false);

    const approveRepeat = await fetch(
      `${baseUrl}/api/admin/payouts/${payoutApproveId}/approve`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-secret': 'test-admin-secret-999',
        },
        body: JSON.stringify({}),
      }
    );
    assert.equal(approveRepeat.status, 200);
    const approveRepeatJson = await approveRepeat.json();
    assert.equal(approveRepeatJson.idempotent, true);
    assert.equal(approveRepeatJson.payout.status, 'approved');

    // Backwards transition approved -> processing is blocked (409)
    const regressRes = await fetch(`${baseUrl}/api/admin/payouts/${payoutApproveId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-secret': 'test-admin-secret-999',
      },
      body: JSON.stringify({ status: 'processing' }),
    });
    assert.equal(regressRes.status, 409);

    // G. Live Payout History is never empty, enforces >= minimum payout, and exposes zero PII
    const liveFeedRes = await fetch(`${baseUrl}/api/payouts/live?limit=12`);
    assert.equal(liveFeedRes.status, 200);
    const liveFeedJson = await liveFeedRes.json();
    assert.equal(liveFeedJson.ok, true);
    assert.equal(liveFeedJson.items.length, 12);
    for (const item of liveFeedJson.items) {
      if (item.currency === 'IDR') {
        assert.ok(item.idrAmount >= 50000, `IDR payout below min: ${item.idrAmount}`);
      } else {
        assert.ok(item.usdAmount >= 5, `USD payout below min: ${item.usdAmount}`);
      }
      assert.doesNotMatch(String(item.maskedUser || ''), /dummy|fake|test|sample|simulasi/i);
    }
    const liveEntry = liveFeedJson.items.find(
      (item: { id: string }) => item.id === payoutApproveId
    );
    assert.ok(liveEntry);
    assert.equal(liveEntry.maskedUser, 'A***e');
    assert.equal(liveEntry.status, 'approved');
    assert.equal(liveEntry.userId, undefined);
    assert.equal(liveEntry.userEmail, undefined);
    assert.equal(liveEntry.destinationAccount, undefined);
    assert.equal(liveEntry.accountHolderName, undefined);

    // H. Reject endpoint transitions pending -> rejected, refunds 500,000 points once, and blocks repeat (409)
    const reject1 = await fetch(
      `${baseUrl}/api/admin/payouts/${payoutRejectId}/reject`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-secret': 'test-admin-secret-999',
        },
        body: JSON.stringify({ reason: 'Invalid beneficiary details' }),
      }
    );
    assert.equal(reject1.status, 200);
    const reject1Json = await reject1.json();
    assert.equal(reject1Json.ok, true);
    assert.equal(reject1Json.payout.status, 'rejected');
    assert.equal(reject1Json.refunded, true);

    const rejectRepeat = await fetch(
      `${baseUrl}/api/admin/payouts/${payoutRejectId}/reject`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-secret': 'test-admin-secret-999',
        },
        body: JSON.stringify({ reason: 'Retry reject' }),
      }
    );
    assert.equal(rejectRepeat.status, 409);

    // Alice started with 1,000,000, spent 300,000 (approved) + 500,000 (rejected & refunded) -> balance 700,000
    const aliceSummary = await fetch(`${baseUrl}/api/points/me`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    }).then((r) => r.json());
    assert.equal(aliceSummary.summary.balance, 700000);
    assert.equal(aliceSummary.summary.totalHeld, 300000);

    // Ensure formatTelegramWithdrawMessage is usable directly
    const formattedSample = formatTelegramWithdrawMessage({
      payout: wd1Json.payout,
      destinationAccountRaw: '081234567890',
      userId: 'user-alice',
      userEmail: 'alice@example.com',
      userDisplayName: 'Alice Drama',
      levelInfo: { level: 1, tierName: 'Bronze', multiplier: 1 },
    });
    assert.match(formattedSample, /LayarDrama — Pengajuan Withdraw Baru/);
  });

  await t.test('15. Daily Social Media Share (+500 pts/day) enforces canonical WIB/UTC reset, channel allowlist, and anti-cheat', async () => {
    const { mockPool, state } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    const shareUid = 'user-share-1';
    const shareToken = signAuthSessionToken({
      uid: shareUid,
      email: 'sharer@example.com',
      displayName: 'Social Sharer',
      photoURL: null,
    });

    // 1. Invalid channel returns 400
    const badChannelRes = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${shareToken}`,
      },
      body: JSON.stringify({ action: 'daily_social_share', channel: 'unknown_app', lang: 'en' }),
    });
    assert.equal(badChannelRes.status, 400);

    // 2. First claim via WhatsApp grants +500 pts and marks dailySocialShareClaimedToday
    const claim1Res = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${shareToken}`,
      },
      body: JSON.stringify({ action: 'daily_social_share', channel: 'whatsapp', lang: 'en' }),
    });
    assert.equal(claim1Res.status, 200);
    const claim1Body = await claim1Res.json();
    assert.equal(claim1Body.ok, true);
    assert.equal(claim1Body.awardedPoints, 500);
    assert.equal(claim1Body.channel, 'whatsapp');
    assert.equal(claim1Body.summary.balance, 500);
    assert.equal(claim1Body.summary.todayEarned, 500);
    assert.equal(claim1Body.summary.dailySocialShareClaimedToday, true);
    assert.equal(claim1Body.summary.dailySocialShareChannel, 'whatsapp');
    assert.equal(claim1Body.summary.ledger[0].eventCode, 'daily_social_share');
    assert.equal(claim1Body.summary.ledger[0].eventMeta.shareChannel, 'whatsapp');

    // 3. Second claim in the same canonical daily period fails (409) with UTC copy in EN (zero WIB) and WIB copy in ID
    const dupEnRes = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${shareToken}`,
      },
      body: JSON.stringify({ action: 'daily_social_share', channel: 'telegram', lang: 'en' }),
    });
    assert.equal(dupEnRes.status, 409);
    const dupEnBody = await dupEnRes.json();
    assert.equal(dupEnBody.reason, 'duplicate_claim');
    assert.match(dupEnBody.error, /17:00 UTC/);
    assert.doesNotMatch(dupEnBody.error, /\bWIB\b/);

    const dupIdRes = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${shareToken}`,
      },
      body: JSON.stringify({ action: 'daily_social_share', channel: 'x', lang: 'id' }),
    });
    assert.equal(dupIdRes.status, 409);
    const dupIdBody = await dupIdRes.json();
    assert.match(dupIdBody.error, /00:00 WIB/);

    // 4. Anti-cheat risk flag blocks daily social share
    const flaggedUid = 'user-share-flagged';
    const flaggedToken = signAuthSessionToken({
      uid: flaggedUid,
      email: 'flagged@example.com',
      displayName: 'Flagged User',
      photoURL: null,
    });
    state.securitySignals.set(flaggedUid, {
      user_id: flaggedUid,
      ip_hash: 'h1',
      subnet_hash: 's1',
      ua_hash: 'u1',
      device_hash: 'd1',
      risk_flag: 'shared_device_abuse',
      suspicious_reason: 'flagged',
      last_seen_at: new Date(),
    });
    const blockedRes = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${flaggedToken}`,
      },
      body: JSON.stringify({ action: 'daily_social_share', channel: 'facebook', lang: 'en' }),
    });
    assert.equal(blockedRes.status, 403);
    const blockedBody = await blockedRes.json();
    assert.equal(blockedBody.reason, 'anti_cheat_blocked');

    // 5. Reset boundary: previous day's share entry does not block today's claim
    for (const row of state.ledger) {
      if (row.user_id === shareUid && row.reference_id.startsWith('social_share:')) {
        row.reference_id = `social_share:${shareUid}:2020-01-01`;
        row.created_at = new Date(Date.now() - 48 * 3600 * 1000);
      }
    }
    const nextDayRes = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${shareToken}`,
      },
      body: JSON.stringify({ action: 'daily_social_share', channel: 'copy_link', lang: 'en' }),
    });
    assert.equal(nextDayRes.status, 200);
    const nextDayBody = await nextDayRes.json();
    assert.equal(nextDayBody.summary.balance, 1000);
    assert.equal(nextDayBody.summary.dailySocialShareChannel, 'copy_link');
  });

  await t.test('16. Referral (+5,000 pts) vs Bind Referral (+200 pts) separation across auto-link signup and manual bind', async () => {
    const { mockPool, state } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    state.users.set('user-alice', {
      uid: 'user-alice',
      email: 'alice@example.com',
      display_name: 'Alice Inviter',
      referral_code: 'KDA11CE01',
      referred_by: null,
      streak_count: 1,
      last_visit_date: '',
      is_vip: false,
    });

    // 1. Registering via ?ref=KDA11CE01 auto-binds and grants +200 Bind Referral bonus (+10,000 first login = 10,200)
    const regAutoRes = await fetch(`${baseUrl}/api/auth/email/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'invited-via-link@example.com',
        password: 'password123',
        displayName: 'Link Invitee',
        referralCode: 'KDA11CE01',
        deviceFingerprint: 'fp-link-invitee-1',
      }),
    });
    assert.equal(regAutoRes.status, 201);
    const regAutoBody = await regAutoRes.json();
    assert.equal(regAutoBody.ok, true);
    assert.equal(regAutoBody.firstLoginBonusAwarded, 10000);
    assert.deepEqual(regAutoBody.referralBindResult, {
      bound: true,
      bindBonusAwarded: 200,
    });
    const linkToken = regAutoBody.sessionToken as string;

    const linkPointsMe = await fetch(`${baseUrl}/api/points/me`, {
      headers: { Authorization: `Bearer ${linkToken}` },
    }).then((r) => r.json());
    assert.equal(linkPointsMe.summary.balance, 10200);
    assert.ok(
      linkPointsMe.summary.ledger.some(
        (row: { eventCode?: string; points?: number }) =>
          row.eventCode === 'referral_bind' && row.points === 200
      )
    );
    assert.ok(
      linkPointsMe.summary.ledger.some(
        (row: { eventCode?: string; points?: number }) =>
          row.eventCode === 'welcome_login' && row.points === 10000
      )
    );

    const linkRefMe = await fetch(`${baseUrl}/api/referrals/me`, {
      headers: { Authorization: `Bearer ${linkToken}` },
    }).then((r) => r.json());
    assert.equal(linkRefMe.referralSummary.referralBonusPoints, 5000);
    assert.equal(linkRefMe.referralSummary.bindReferralBonusPoints, 200);
    assert.equal(linkRefMe.referralSummary.hasReferrer, true);
    assert.equal(linkRefMe.referralSummary.referredBy.referralCode, 'KDA11CE01');
    assert.equal(linkRefMe.referralSummary.referredBy.bindBonusAwarded, true);

    // Second bind attempt on same account must be blocked
    const rebindRes = await fetch(`${baseUrl}/api/referrals/bind`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${linkToken}`,
      },
      body: JSON.stringify({ referralCode: 'KDA11CE01' }),
    }).then((r) => r.json());
    assert.equal(rebindRes.bound, false);
    assert.equal(rebindRes.reason, 'already_referred');

    // 2. Registering WITHOUT ?ref= allows 1-time manual bind (+200), then 1h watch unlocks +5,000 for Alice
    const regDirectRes = await fetch(`${baseUrl}/api/auth/email/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'direct-signup@example.com',
        password: 'password123',
        displayName: 'Direct User',
        deviceFingerprint: 'fp-direct-user-2',
      }),
    });
    assert.equal(regDirectRes.status, 201);
    const regDirectBody = await regDirectRes.json();
    const directToken = regDirectBody.sessionToken as string;
    const directUid = regDirectBody.user.uid as string;

    const directRefBefore = await fetch(`${baseUrl}/api/referrals/me`, {
      headers: { Authorization: `Bearer ${directToken}` },
    }).then((r) => r.json());
    assert.equal(directRefBefore.referralSummary.hasReferrer, false);
    assert.equal(directRefBefore.referralSummary.referredBy, null);

    const manualBindRes = await fetch(`${baseUrl}/api/referrals/bind`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${directToken}`,
      },
      body: JSON.stringify({
        referralCode: 'KDA11CE01',
        deviceFingerprint: 'fp-direct-user-2',
      }),
    }).then((r) => r.json());
    assert.equal(manualBindRes.bound, true);
    assert.equal(manualBindRes.bindBonusAwarded, 200);

    // Simulate 3,600s verified watch heartbeat -> Alice gets +5,000 Referral Bonus
    const sess = await startWatchSessionInDb({
      userId: directUid,
      mediaKey: 'DramaBoxV2:d-ref-5000:ep1',
      provider: 'DramaBoxV2',
      dramaId: 'd-ref-5000',
      episodeNumber: 1,
      deviceHash: 'fp-direct-user-2',
    });
    const todayKey = getJakartaDateKey();
    state.telemetry.set(directUid, {
      user_id: directUid,
      verified_watch_seconds: 3590,
      today_watch_seconds: 3590,
      today_date_key: todayKey,
      active_stream_session_id: sess.sessionToken,
      active_stream_media_key: 'DramaBoxV2:d-ref-5000:ep1',
      last_heartbeat_at: new Date(Date.now() - 20_000),
      last_video_time_sec: '100',
      fast_delta_strikes: 0,
      concurrent_tab_strikes: 0,
      risk_flag: '',
      suspicious_reason: '',
      updated_at: new Date(),
    });
    const qual = await recordWatchHeartbeatInDb({
      userId: directUid,
      streamSessionId: sess.sessionToken,
      mediaKey: 'DramaBoxV2:d-ref-5000:ep1',
      currentTimeSec: 120,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 1,
      ipHash: 'dir-ip',
      subnetHash: 'dir-sub',
      uaHash: 'dir-ua',
      deviceHash: 'fp-direct-user-2',
    });
    assert.equal(qual.referralQualified, true);

    const aliceSummary = await fetch(`${baseUrl}/api/points/me`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    }).then((r) => r.json());
    assert.equal(aliceSummary.summary.balance, 5000);
    assert.equal(aliceSummary.summary.ledger[0].eventCode, 'referral_qualify');
  });

  await t.test('17. Static /og-image.jpg and HTML og:image meta tags serve valid JPEG directly', async () => {
    const { mockPool } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    const [ogGetRes, ogHeadRes, homeHtml, rewardsHtml] = await Promise.all([
      fetch(`${baseUrl}/og-image.jpg`, { redirect: 'manual' }),
      fetch(`${baseUrl}/og-image.jpg`, { method: 'HEAD', redirect: 'manual' }),
      fetch(`${baseUrl}/`).then((r) => r.text()),
      fetch(`${baseUrl}/rewards`).then((r) => r.text()),
    ]);

    assert.equal(ogGetRes.status, 200);
    assert.equal(ogGetRes.headers.get('content-type'), 'image/jpeg');
    const buf = new Uint8Array(await ogGetRes.arrayBuffer());
    assert.ok(buf.length > 10_000, `Expected non-empty JPEG, got ${buf.length} bytes`);
    assert.equal(buf[0], 0xff);
    assert.equal(buf[1], 0xd8);

    assert.equal(ogHeadRes.status, 200);
    assert.equal(ogHeadRes.headers.get('content-type'), 'image/jpeg');

    for (const html of [homeHtml, rewardsHtml]) {
      assert.match(html, /property="og:image" content="https:\/\/layar-drama\.xyz\/og-image\.jpg"/);
      assert.match(html, /property="og:image:secure_url" content="https:\/\/layar-drama\.xyz\/og-image\.jpg"/);
      assert.match(html, /name="twitter:image" content="https:\/\/layar-drama\.xyz\/og-image\.jpg"/);
    }
  });

  await t.test('18. Upgraded SEO title, meta description, Open Graph, and Twitter metadata across Home, Provider, Rewards, Account, Detail, and Watch', async () => {
    const { mockPool } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    const [
      homeIdHtml,
      homeEnHtml,
      providersIdHtml,
      provHubIdHtml,
      provHubEnHtml,
      rewardsIdHtml,
      rewardsEnHtml,
      accountIdHtml,
      accountEnHtml,
      providerRedirectRes,
    ] = await Promise.all([
      fetch(`${baseUrl}/?lang=id`).then((r) => r.text()),
      fetch(`${baseUrl}/?lang=en`).then((r) => r.text()),
      fetch(`${baseUrl}/providers?lang=id`).then((r) => r.text()),
      fetch(`${baseUrl}/provider/dramaboxv2?lang=id`).then((r) => r.text()),
      fetch(`${baseUrl}/provider/dramaboxv2?lang=en`).then((r) => r.text()),
      fetch(`${baseUrl}/rewards?lang=id`).then((r) => r.text()),
      fetch(`${baseUrl}/rewards?lang=en`).then((r) => r.text()),
      fetch(`${baseUrl}/account?lang=id`).then((r) => r.text()),
      fetch(`${baseUrl}/account?lang=en`).then((r) => r.text()),
      fetch(`${baseUrl}/provider`, { redirect: 'manual' }),
    ]);

    assert.equal(providerRedirectRes.status, 301);
    assert.equal(providerRedirectRes.headers.get('location'), '/providers');

    const extractMeta = (html: string) => ({
      title: html.match(/<title>([^<]+)<\/title>/i)?.[1] ?? '',
      desc: html.match(/<meta\s+name="description"\s+content="([^"]+)"/i)?.[1] ?? '',
      ogTitle: html.match(/<meta\s+property="og:title"\s+content="([^"]+)"/i)?.[1] ?? '',
      ogDesc: html.match(/<meta\s+property="og:description"\s+content="([^"]+)"/i)?.[1] ?? '',
      twTitle: html.match(/<meta\s+name="twitter:title"\s+content="([^"]+)"/i)?.[1] ?? '',
      twDesc: html.match(/<meta\s+name="twitter:description"\s+content="([^"]+)"/i)?.[1] ?? '',
      canonical: html.match(/<link\s+rel="canonical"\s+href="([^"]+)"/i)?.[1] ?? '',
    });

    const hId = extractMeta(homeIdHtml);
    assert.equal(hId.title, 'Nonton drama pendek sub indo streaming drama asia Seru! | LayarDrama HD');
    assert.equal(
      hId.desc,
      'Nikmati nonton drama pendek dan drama pendek sub indo di LayarDrama. Streaming drama asia, saksikan CEO rahasia membalikkan hinaan di pesta.'
    );
    assert.ok(!hId.desc.endsWith('...'), 'Home ID description must not be truncated');
    assert.equal(hId.ogTitle, hId.title);
    assert.equal(hId.ogDesc, hId.desc);
    assert.equal(hId.twTitle, hId.title);
    assert.equal(hId.twDesc, hId.desc);
    assert.equal(hId.canonical, 'https://layar-drama.xyz/');

    const hEn = extractMeta(homeEnHtml);
    assert.match(hEn.title, /Short Dramas.*Asian Series.*HD Movies Ad-Free/i);
    assert.match(hEn.desc, /without ads/i);
    assert.match(hEn.desc, /daily rewards/i);
    assert.ok(!hEn.desc.endsWith('...'), 'Home EN description must not be truncated');
    assert.doesNotMatch(hEn.desc, /\bWIB\b/);

    const pDirId = extractMeta(providersIdHtml);
    assert.match(pDirId.title, /82\+ Provider Drama Pendek/i);
    assert.match(pDirId.desc, /DramaBox V2/i);
    assert.equal(pDirId.canonical, 'https://layar-drama.xyz/providers');

    const pId = extractMeta(provHubIdHtml);
    assert.match(pId.title, /DramaBox V2.*Sub Indo/i);
    assert.match(pId.desc, /DramaBox V2.*tanpa iklan/i);
    assert.equal(pId.canonical, 'https://layar-drama.xyz/provider/dramaboxv2');

    const pEn = extractMeta(provHubEnHtml);
    assert.match(pEn.title, /DramaBox V2.*Ad-Free/i);
    assert.match(pEn.desc, /DramaBox V2.*without ads/i);

    const rId = extractMeta(rewardsIdHtml);
    assert.match(rId.title, /Poin &amp; Reward.*DANA.*USDT/i);
    assert.ok(!rId.desc.endsWith('...'), `Rewards ID description truncated: ${rId.desc}`);
    assert.match(rId.desc, /\+5\.000/);
    assert.match(rId.desc, /DANA, Bank &amp; USDT/i);

    const rEn = extractMeta(rewardsEnHtml);
    assert.match(rEn.title, /Earn Points.*PayPal, Wise &amp; USDT/i);
    assert.ok(!rEn.desc.endsWith('...'), `Rewards EN description truncated: ${rEn.desc}`);
    assert.match(rEn.desc, /\+5,000/);
    assert.doesNotMatch(rEn.desc, /\bWIB\b|Rp\s*50/i);

    const aId = extractMeta(accountIdHtml);
    assert.match(aId.title, /Akun Saya.*Riwayat Tontonan.*Saldo Poin/i);
    assert.match(aId.desc, /profil LayarDrama.*penarikan poin/i);
    assert.equal(aId.canonical, 'https://layar-drama.xyz/account');

    const aEn = extractMeta(accountEnHtml);
    assert.match(aEn.title, /My Account.*Watch History.*Points Balance/i);
    assert.match(aEn.desc, /profile.*points balance/i);

    const detailId = generateMetadata({
      page: 'drama',
      lang: 'id',
      pathname: '/dramaboxv2/detail/pewaris-kopi-malam',
      title: 'Pewaris Kopi Malam',
      providerName: 'DramaBoxV2',
      episodeCount: 68,
    });
    assert.equal(detailId.title, 'Pewaris Kopi Malam | LayarDrama');
    assert.match(detailId.description, /^Pewaris Kopi Malam — tayangan DramaBox V2, 68 episode\./);
    assert.doesNotMatch(detailId.description, /subtitle Indonesia/i);
    assert.equal(detailId.canonicalUrl, 'https://layar-drama.xyz/dramaboxv2/detail/pewaris-kopi-malam');

    const watchEn = generateMetadata({
      page: 'drama',
      lang: 'en',
      pathname: '/dramaboxv2/detail/pewaris-kopi-malam',
      title: 'Night Coffee Heiress',
      providerName: 'DramaBoxV2',
      episodeCount: 68,
      episodeNumber: 12,
      episodeTitle: 'The Secret Ledger',
    });
    assert.match(watchEn.title, /Watch Night Coffee Heiress Episode 12 Ad-Free HD \(68 Eps\) \| LayarDrama/);
    assert.match(watchEn.description, /Episode 12 of 68 — The Secret Ledger.*DramaBox V2/);
    assert.equal(watchEn.openGraph.title, watchEn.title);
    assert.equal(watchEn.twitter.description, watchEn.description);
  });

  await t.test('19. Ongoing Qualified Referral Watch Rewards (+500 pts/extra hour up to 10 steps) & Anti-Cheat Guards', async () => {
    const { mockPool, state } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    state.users.set('user-alice', {
      uid: 'user-alice',
      email: 'alice@example.com',
      display_name: 'Alice Inviter',
      referral_code: 'KDA11CE01',
      referred_by: null,
      streak_count: 1,
      last_visit_date: '',
      is_vip: false,
    });
    state.users.set('user-bob', {
      uid: 'user-bob',
      email: 'bob@example.com',
      display_name: 'Bob Viewer',
      referral_code: 'KDB0B0001',
      referred_by: 'user-alice',
      streak_count: 1,
      last_visit_date: '',
      is_vip: false,
    });
    state.referrals.push({
      id: 'ref-alice-bob',
      referrer_uid: 'user-alice',
      referee_uid: 'user-bob',
      referral_code: 'KDA11CE01',
      status: 'qualified',
      bonus_points: 5000,
      ongoing_bonus_points: 0,
      ongoing_steps_awarded: 0,
      referee_ip_hash: 'ip-b',
      referee_subnet_hash: 'sub-b',
      referee_ua_hash: 'ua-b',
      referee_device_hash: 'dev-b',
      risk_flag: '',
      suspicious_reason: '',
      qualified_at: new Date(),
      created_at: new Date(),
      updated_at: new Date(),
    });
    state.ledger.push({
      id: 'seed-ref-qual-alice',
      user_id: 'user-alice',
      type: 'earn',
      points: 5000,
      description: 'Main referral bonus',
      event_code: 'referral_qualify',
      event_meta: {},
      reference_id: 'referral:user-bob',
      balance_after: 5000,
      created_at: new Date(),
    });

    const bobSess = await startWatchSessionInDb({
      userId: 'user-bob',
      mediaKey: 'DramaBoxV2:d-ongoing:ep1',
      provider: 'DramaBoxV2',
      dramaId: 'd-ongoing',
      episodeNumber: 1,
    });
    const todayKey = getJakartaDateKey();

    // Step 1: Bob reaches 7200s (2h verified watch) -> Alice receives +500 ongoing step 1
    state.telemetry.set('user-bob', {
      user_id: 'user-bob',
      verified_watch_seconds: 7180,
      today_watch_seconds: 1000,
      today_date_key: todayKey,
      active_stream_session_id: bobSess.sessionToken,
      active_stream_media_key: 'DramaBoxV2:d-ongoing:ep1',
      last_heartbeat_at: new Date(Date.now() - 20_000),
      last_video_time_sec: '20',
      fast_delta_strikes: 0,
      concurrent_tab_strikes: 0,
      risk_flag: '',
      suspicious_reason: '',
      updated_at: new Date(),
    });
    const hbStep1 = await recordWatchHeartbeatInDb({
      userId: 'user-bob',
      streamSessionId: bobSess.sessionToken,
      mediaKey: 'DramaBoxV2:d-ongoing:ep1',
      currentTimeSec: 40,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 1,
      ipHash: 'ip-b',
      subnetHash: 'sub-b',
      uaHash: 'ua-b',
      deviceHash: 'dev-b',
    });
    assert.equal(hbStep1.referralOngoingBonusAwarded, 500);

    // Step 2 & 3 catch-up: Bob reaches 14400s (4h) -> Alice receives +1,000 pts across steps 2 & 3
    state.telemetry.get('user-bob')!.verified_watch_seconds = 14380;
    state.telemetry.get('user-bob')!.last_heartbeat_at = new Date(Date.now() - 20_000);
    const hbCatchup = await recordWatchHeartbeatInDb({
      userId: 'user-bob',
      streamSessionId: bobSess.sessionToken,
      mediaKey: 'DramaBoxV2:d-ongoing:ep1',
      currentTimeSec: 60,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 2,
      ipHash: 'ip-b',
      subnetHash: 'sub-b',
      uaHash: 'ua-b',
      deviceHash: 'dev-b',
    });
    assert.equal(hbCatchup.referralOngoingBonusAwarded, 1000);

    // Verify /api/referrals/me and /api/points/me report ongoing progress & ledger eventCode accurately
    const [aliceRefMe, alicePointsMe] = await Promise.all([
      fetch(`${baseUrl}/api/referrals/me`, {
        headers: { Authorization: `Bearer ${aliceToken}` },
      }).then((r) => r.json()),
      fetch(`${baseUrl}/api/points/me`, {
        headers: { Authorization: `Bearer ${aliceToken}` },
      }).then((r) => r.json()),
    ]);
    assert.equal(aliceRefMe.referralSummary.stats.mainBonusEarned, 5000);
    assert.equal(aliceRefMe.referralSummary.stats.ongoingBonusEarned, 1500);
    assert.equal(aliceRefMe.referralSummary.stats.totalBonusEarned, 6500);
    assert.equal(aliceRefMe.referralSummary.referrals[0].ongoingStepsAwarded, 3);
    assert.equal(aliceRefMe.referralSummary.referrals[0].ongoingBonusEarned, 1500);
    assert.equal(aliceRefMe.referralSummary.referrals[0].nextOngoingTargetSeconds, 18000);
    assert.equal(alicePointsMe.summary.balance, 6500);
    assert.equal(alicePointsMe.summary.ledger[0].eventCode, 'referral_ongoing');

    // Anti-cheat guard: flagged referrer blocks ongoing payout even when referee crosses step 4
    state.securitySignals.set('user-alice', {
      user_id: 'user-alice',
      ip_hash: 'ip-a',
      subnet_hash: 'sub-a',
      ua_hash: 'ua-a',
      device_hash: 'dev-a',
      risk_flag: 'shared_device_abuse',
      suspicious_reason: 'flagged referrer',
      last_seen_at: new Date(),
    });
    state.telemetry.get('user-bob')!.verified_watch_seconds = 17980;
    state.telemetry.get('user-bob')!.last_heartbeat_at = new Date(Date.now() - 20_000);
    const hbFlaggedReferrer = await recordWatchHeartbeatInDb({
      userId: 'user-bob',
      streamSessionId: bobSess.sessionToken,
      mediaKey: 'DramaBoxV2:d-ongoing:ep1',
      currentTimeSec: 80,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 3,
      ipHash: 'ip-b',
      subnetHash: 'sub-b',
      uaHash: 'ua-b',
      deviceHash: 'dev-b',
    });
    assert.equal(hbFlaggedReferrer.referralOngoingBonusAwarded, 0);

    // Clear flag and advance past 15h (54,000s) -> capped strictly at 10 total steps (7 remaining steps = 3,500 pts)
    state.securitySignals.delete('user-alice');
    state.telemetry.get('user-bob')!.verified_watch_seconds = 60000;
    state.telemetry.get('user-bob')!.last_heartbeat_at = new Date(Date.now() - 20_000);
    const hbMaxCap = await recordWatchHeartbeatInDb({
      userId: 'user-bob',
      streamSessionId: bobSess.sessionToken,
      mediaKey: 'DramaBoxV2:d-ongoing:ep1',
      currentTimeSec: 100,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 4,
      ipHash: 'ip-b',
      subnetHash: 'sub-b',
      uaHash: 'ua-b',
      deviceHash: 'dev-b',
    });
    assert.equal(hbMaxCap.referralOngoingBonusAwarded, 3500);

    const aliceFinalRefMe = await fetch(`${baseUrl}/api/referrals/me`, {
      headers: { Authorization: `Bearer ${aliceToken}` },
    }).then((r) => r.json());
    assert.equal(aliceFinalRefMe.referralSummary.referrals[0].ongoingStepsAwarded, 10);
    assert.equal(aliceFinalRefMe.referralSummary.referrals[0].ongoingBonusEarned, 5000);
    assert.equal(aliceFinalRefMe.referralSummary.referrals[0].nextOngoingTargetSeconds, null);
    assert.equal(aliceFinalRefMe.referralSummary.stats.totalBonusEarned, 10000);
  });

  await t.test('20. Telegram Env Fallback (TELEGRAM_CHAT_ID), 429 Queue Retry & E2E Notifications Across Registration, All Earning Events & Withdraw', async () => {
    const { mockPool, state } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);
    clearTelegramThrottleCacheForTests();

    // A. Env lookup reads TELEGRAM_ADMIN_CHAT_ID or falls back to TELEGRAM_CHAT_ID after trim()
    delete process.env.TELEGRAM_ADMIN_CHAT_ID;
    delete process.env.TELEGRAM_CHAT_ID;
    assert.equal(getTelegramAdminChatId(), '');

    process.env.TELEGRAM_ADMIN_CHAT_ID = '   ';
    process.env.TELEGRAM_CHAT_ID = '  -100777888999  ';
    assert.equal(getTelegramAdminChatId(), '-100777888999');

    process.env.TELEGRAM_ADMIN_CHAT_ID = '  -100111222333  ';
    assert.equal(getTelegramAdminChatId(), '-100111222333');

    // B. Queue handles HTTP 429 with retry_after cleanly and logs/recovers without throwing
    process.env.TELEGRAM_BOT_TOKEN = '999888:TEST_QUEUE_TOKEN';
    delete process.env.TELEGRAM_ADMIN_CHAT_ID;
    process.env.TELEGRAM_CHAT_ID = '-100777888999';

    let attempt429 = 0;
    const retryRes = await notifyAdminTelegramPointsEarned(
      {
        userId: 'user-retry',
        userDisplayName: 'Retry Tester',
        userEmail: 'retry.user@gmail.com',
        eventType: 'daily_checkin',
        points: 1000,
        balanceAfter: 26000,
        streakDay: 1,
        levelInfo: { level: 1, tierName: 'Bronze', multiplier: 1 },
      },
      {
        minIntervalMs: 0,
        fetchImpl: async () => {
          attempt429 += 1;
          if (attempt429 === 1) {
            return new Response(
              JSON.stringify({ ok: false, error_code: 429, parameters: { retry_after: 1 } }),
              { status: 429, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response(
            JSON.stringify({ ok: true, result: { message_id: 501 } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        },
      }
    );
    assert.equal(attempt429, 2);
    assert.equal(retryRes.sent, true);

    // B2. Transient network error ('fetch failed' with err.cause) retries up to 2 times, logs cause, and passes AbortSignal
    let attemptNet = 0;
    let sawAbortSignal = false;
    const origConsoleError = console.error;
    const capturedErrorLogs: string[] = [];
    console.error = (...args: unknown[]) => {
      capturedErrorLogs.push(args.map((a) => String(a)).join(' '));
      origConsoleError(...args);
    };
    try {
      const netRetryRes = await notifyAdminTelegramPointsEarned(
        {
          userId: 'user-net-retry',
          userDisplayName: 'Net Retry',
          eventType: 'daily_social_share',
          points: 1000,
          channel: 'telegram',
        },
        {
          minIntervalMs: 0,
          retryDelayMs: 20,
          fetchImpl: async (_url, init) => {
            if (init?.signal instanceof AbortSignal) sawAbortSignal = true;
            attemptNet += 1;
            if (attemptNet <= 2) {
              const causeErr = Object.assign(new Error('connect ETIMEDOUT 149.154.167.220:443'), {
                code: 'ETIMEDOUT',
              });
              throw new TypeError('fetch failed', { cause: causeErr });
            }
            return new Response(
              JSON.stringify({ ok: true, result: { message_id: 502 } }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          },
        }
      );
      assert.equal(sawAbortSignal, true);
      assert.equal(attemptNet, 3);
      assert.equal(netRetryRes.sent, true);
      assert.ok(
        capturedErrorLogs.some((line) => /fetch failed/.test(line) && /ETIMEDOUT/.test(line)),
        'Error log must include fetch failed and err.cause detail'
      );
    } finally {
      console.error = origConsoleError;
    }

    // B3. Transient HTTP 5xx (502 Bad Gateway) retries and succeeds
    let attempt5xx = 0;
    const fiveXxRes = await notifyAdminTelegramPointsEarned(
      {
        userId: 'user-5xx-retry',
        userDisplayName: '5xx Retry',
        eventType: 'watch_episode',
        points: 500,
        provider: 'DramaBoxV2',
        dramaId: 'd-5xx',
        episodeNumber: 1,
      },
      {
        minIntervalMs: 0,
        retryDelayMs: 20,
        fetchImpl: async () => {
          attempt5xx += 1;
          if (attempt5xx === 1) {
            return new Response('Bad Gateway', { status: 502, statusText: 'Bad Gateway' });
          }
          return new Response(
            JSON.stringify({ ok: true, result: { message_id: 503 } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        },
      }
    );
    assert.equal(attempt5xx, 2);
    assert.equal(fiveXxRes.sent, true);

    // C. E2E HTTP route triggers (registration +25k, check-in, share, watch minute, milestone, episode, bind referral, referral qualify, ongoing referral, withdraw)
    clearTelegramThrottleCacheForTests();
    const capturedTelegramMessages: Array<{ chatId: string; text: string }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('https://api.telegram.org/bot')) {
        const body = JSON.parse(String(init?.body || '{}')) as { chat_id?: string; text?: string };
        capturedTelegramMessages.push({
          chatId: String(body.chat_id || ''),
          text: String(body.text || ''),
        });
        return new Response(
          JSON.stringify({ ok: true, result: { message_id: capturedTelegramMessages.length } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    try {
      // Seed Referrer Alice
      state.users.set('user-alice-tg', {
        uid: 'user-alice-tg',
        email: 'alice.tg@gmail.com',
        display_name: 'Alice Referrer',
        referral_code: 'KDA11CE99',
        referred_by: null,
        streak_count: 1,
        last_visit_date: getJakartaDateKey(),
        is_vip: false,
      });

      // 1. Register Bob via /api/auth/email/register -> triggers NewUser (+25,000 welcome bonus)
      const regRes = await fetch(`${baseUrl}/api/auth/email/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-forwarded-for': '203.0.113.10',
          'user-agent': 'LayarTestBrowser/1.0',
          'x-device-fingerprint': 'dev-bob-tg-e2e',
        },
        body: JSON.stringify({
          email: 'bob.tg.e2e@gmail.com',
          password: 'password123',
          displayName: 'Bob E2E',
        }),
      });
      assert.equal(regRes.status, 201);
      const regJson = await regRes.json();
      assert.equal(regJson.firstLoginBonusAwarded, 10000);
      const bobUid = regJson.user.uid as string;
      const bobToken = regJson.sessionToken as string;

      // 2. Bind Referral via /api/referrals/bind -> triggers +200 bind referral notification
      const bindRes = await fetch(`${baseUrl}/api/referrals/bind`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bobToken}`,
          'x-forwarded-for': '203.0.113.10',
          'user-agent': 'LayarTestBrowser/1.0',
          'x-device-fingerprint': 'dev-bob-tg-e2e',
        },
        body: JSON.stringify({ referralCode: 'KDA11CE99' }),
      });
      assert.equal(bindRes.status, 200);
      assert.equal((await bindRes.json()).bindBonusAwarded, 200);

      // 3. Daily Check-in -> triggers +1,000 checkin notification
      const checkinRes = await fetch(`${baseUrl}/api/points/claim`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bobToken}`,
        },
        body: JSON.stringify({ action: 'daily_checkin' }),
      });
      assert.equal(checkinRes.status, 200);

      // 4. Daily Social Share -> triggers +1,000 share notification
      const shareRes = await fetch(`${baseUrl}/api/points/claim`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bobToken}`,
        },
        body: JSON.stringify({ action: 'daily_social_share', channel: 'telegram' }),
      });
      assert.equal(shareRes.status, 200);

      // 5. Watch session + heartbeats -> triggers +40 watch_minute, +300 watch_milestone, +500 watch_episode, +5,000 referral_qualify, +500 referral_ongoing
      const sessRes = await fetch(`${baseUrl}/api/watch/session`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bobToken}`,
        },
        body: JSON.stringify({
          dramaId: 'd-tg-1',
          provider: 'DramaBoxV2',
          episodeNumber: 1,
        }),
      });
      assert.equal(sessRes.status, 201);
      const { sessionToken: watchSess } = await sessRes.json();

      // Baseline heartbeat
      await fetch(`${baseUrl}/api/watch/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bobToken}`,
        },
        body: JSON.stringify({
          sessionToken: watchSess,
          seq: 1,
          dramaId: 'd-tg-1',
          provider: 'DramaBoxV2',
          episodeNumber: 1,
          currentTimeSec: 5,
          isPlaying: true,
          isBuffering: false,
          tabVisible: true,
          playbackRate: 1,
        }),
      });

      // Advance 65s -> crosses 1st minute (+40 pts) & >= 20s episode threshold
      state.telemetry.get(bobUid)!.last_heartbeat_at = new Date(Date.now() - 65_000);
      const hbMinRes = await fetch(`${baseUrl}/api/watch/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bobToken}`,
        },
        body: JSON.stringify({
          sessionToken: watchSess,
          seq: 2,
          dramaId: 'd-tg-1',
          provider: 'DramaBoxV2',
          episodeNumber: 1,
          currentTimeSec: 70,
          isPlaying: true,
          isBuffering: false,
          tabVisible: true,
          playbackRate: 1,
        }),
      });
      assert.equal(hbMinRes.status, 200);
      const hbMinJson = await hbMinRes.json();
      assert.equal(hbMinJson.awardedWatchPoints, 40);

      // Claim Episode Bonus (+500 pts)
      const epClaimRes = await fetch(`${baseUrl}/api/points/claim`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bobToken}`,
        },
        body: JSON.stringify({
          action: 'watch_episode',
          dramaId: 'd-tg-1',
          provider: 'DramaBoxV2',
          episodeNumber: 1,
          title: 'CEO Secret Wife',
          sessionToken: watchSess,
        }),
      });
      assert.equal(epClaimRes.status, 200);

      // Advance today_watch_seconds >= 900 (15m) & verified_watch_seconds >= 7190 so next heartbeat triggers referral_qualify + referral_ongoing
      state.telemetry.get(bobUid)!.today_watch_seconds = 900;
      state.telemetry.get(bobUid)!.verified_watch_seconds = 7190;
      state.telemetry.get(bobUid)!.last_heartbeat_at = new Date(Date.now() - 25_000);
      const hbRefRes = await fetch(`${baseUrl}/api/watch/heartbeat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bobToken}`,
        },
        body: JSON.stringify({
          sessionToken: watchSess,
          seq: 3,
          dramaId: 'd-tg-1',
          provider: 'DramaBoxV2',
          episodeNumber: 1,
          currentTimeSec: 95,
          isPlaying: true,
          isBuffering: false,
          tabVisible: true,
          playbackRate: 1,
        }),
      });
      assert.equal(hbRefRes.status, 200);
      const hbRefJson = await hbRefRes.json();
      assert.equal(hbRefJson.referralQualified, true);
      assert.equal(hbRefJson.referralOngoingBonusAwarded, 500);

      // Claim 15m Watch Milestone (+300 pts)
      const msClaimRes = await fetch(`${baseUrl}/api/points/claim`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bobToken}`,
        },
        body: JSON.stringify({ action: 'watch_milestone', milestoneMinutes: 15 }),
      });
      assert.equal(msClaimRes.status, 200);

      // Seed extra balance so Bob can submit a valid IDR withdrawal >= Rp 50.000
      state.ledger.push({
        id: 'seed-bob-wd',
        user_id: bobUid,
        type: 'earn',
        points: 300000,
        description: 'Seed for withdraw notification test',
        reference_id: 'seed:bob-wd:1',
        balance_after: 330000,
        created_at: new Date(),
      });

      const wdRes = await fetch(`${baseUrl}/api/points/redeem`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${bobToken}`,
        },
        body: JSON.stringify({
          method: 'dana',
          pointsSpent: 300000,
          destinationAccount: '081234567890',
          accountHolderName: 'Bob E2E',
          idempotencyKey: 'tg-e2e-wd-1',
        }),
      });
      assert.equal(wdRes.status, 201);

      // Wait for serialized Telegram FIFO queue (11 messages * 1.1s spacing -> poll up to 18s)
      const deadline = Date.now() + 18_000;
      while (capturedTelegramMessages.length < 11 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 150));
      }

      const allTexts = capturedTelegramMessages.map((m) => m.text);
      assert.ok(
        capturedTelegramMessages.length >= 11 &&
          capturedTelegramMessages.every((m) => m.chatId === '-100777888999'),
        'All messages must target TELEGRAM_CHAT_ID fallback'
      );
      assert.ok(allTexts.some((t) => /Pendaftaran Pengguna Baru/.test(t) && /\+10\.000 poin/.test(t)), 'Missing NewUser +10.000 notification');
      assert.ok(allTexts.some((t) => /Bonus Bind Kode Referral/.test(t) && /\+200 poin/.test(t)), 'Missing Bind Referral +200 notification');
      assert.ok(allTexts.some((t) => /Check-in Harian/.test(t) && /\+500 poin/.test(t)), 'Missing Check-in notification');
      assert.ok(allTexts.some((t) => /Tugas Harian Share Sosmed/.test(t) && /\+500 poin/.test(t)), 'Missing Social Share notification');
      assert.ok(allTexts.some((t) => /Poin Nonton Aktif/.test(t) && /\+40 poin/.test(t)), 'Missing Watch Minute +40 notification');
      assert.ok(allTexts.some((t) => /Bonus Selesai Episode/.test(t) && /\+500 poin/.test(t)), 'Missing Episode Bonus +500 notification');
      assert.ok(allTexts.some((t) => /Referral Valid Tercapai/.test(t) && /\+5\.000 poin/.test(t)), 'Missing Referral Qualified +5.000 notification');
      assert.ok(allTexts.some((t) => /Bonus Lanjutan Referral Valid/.test(t) && /\+500 poin/.test(t)), 'Missing Ongoing Referral +500 notification');
      assert.ok(allTexts.some((t) => /Milestone Nonton Aktif/.test(t) && /\+(300|360) poin/.test(t)), 'Missing Watch Milestone notification');
      assert.ok(allTexts.some((t) => /Pengajuan Withdraw Baru/.test(t) && /300\.000 poin/.test(t)), 'Missing Withdraw notification');
    } finally {
      globalThis.fetch = originalFetch;
      delete process.env.TELEGRAM_BOT_TOKEN;
      delete process.env.TELEGRAM_ADMIN_CHAT_ID;
      delete process.env.TELEGRAM_CHAT_ID;
      clearTelegramThrottleCacheForTests();
    }
  });

  await t.test('21. CGNAT /24 Subnet False-Positive Fix, Legacy Flag Healing, Heartbeat RTT Jitter Tolerance & Reload Session Handoff', async () => {
    const { mockPool, state } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    // 1. Simulate 6 distinct mobile CGNAT users sharing 114.122.50.x/24 with unique device fingerprints
    const cgnatTokens: Array<{ uid: string; token: string }> = [];
    for (let i = 1; i <= 6; i += 1) {
      const uid = `cgnat-user-${i}`;
      const token = signAuthSessionToken({
        uid,
        email: `cgnat${i}@example.com`,
        displayName: `Viewer CGNAT ${i}`,
        photoURL: null,
      });
      cgnatTokens.push({ uid, token });
      const syncRes = await fetch(`${baseUrl}/api/users/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'cf-connecting-ip': `114.122.50.${10 + i}`,
          'x-device-fingerprint': `fp-cgnat-device-${i}`,
          'user-agent': `MobileBrowser/${i}.0`,
        },
        body: JSON.stringify({ isLoginEvent: true, displayName: `Viewer CGNAT ${i}` }),
      });
      assert.equal(syncRes.status, 200);
    }

    // Verify none of the 6 CGNAT users received multi_account_subnet
    const sixthUid = cgnatTokens[5].uid;
    const sixthToken = cgnatTokens[5].token;
    assert.equal(state.securitySignals.get(sixthUid)?.risk_flag || '', '');

    // Verify 6th CGNAT user receives +40 pts/min watch reward & +1,000 daily social share reward
    const s6 = await startWatchSessionInDb({
      userId: sixthUid,
      mediaKey: 'DramaBoxV2:d-cgnat:ep1',
      provider: 'DramaBoxV2',
      dramaId: 'd-cgnat',
      episodeNumber: 1,
    });
    await recordWatchHeartbeatInDb({
      userId: sixthUid,
      streamSessionId: s6.sessionToken,
      mediaKey: 'DramaBoxV2:d-cgnat:ep1',
      currentTimeSec: 5,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 1,
      ipHash: 'h-ip-6',
      subnetHash: 'h-sub-shared',
      uaHash: 'h-ua-6',
      deviceHash: 'h-dev-6',
    });
    state.telemetry.get(sixthUid)!.last_heartbeat_at = new Date(Date.now() - 62_000);
    const hb6 = await recordWatchHeartbeatInDb({
      userId: sixthUid,
      streamSessionId: s6.sessionToken,
      mediaKey: 'DramaBoxV2:d-cgnat:ep1',
      currentTimeSec: 67,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 2,
      ipHash: 'h-ip-6',
      subnetHash: 'h-sub-shared',
      uaHash: 'h-ua-6',
      deviceHash: 'h-dev-6',
    });
    assert.equal(hb6.ok, true);
    assert.equal(hb6.awardedWatchPoints, 40);

    const share6 = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sixthToken}`,
      },
      body: JSON.stringify({ action: 'daily_social_share', channel: 'whatsapp' }),
    });
    assert.equal(share6.status, 200);
    const share6Json = await share6.json();
    assert.equal(share6Json.ok, true);
    assert.equal(share6Json.awardedPoints, 500);

    // 2. Legacy pre-existing 'multi_account_subnet' flag in DB must NOT block watch or daily share,
    // while genuine abuse flags ('shared_device_abuse') MUST still block cleanly (403).
    const fifthUid = cgnatTokens[4].uid;
    const fifthToken = cgnatTokens[4].token;
    state.securitySignals.get(fifthUid)!.risk_flag = 'multi_account_subnet';

    const share5 = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fifthToken}`,
      },
      body: JSON.stringify({ action: 'daily_social_share', channel: 'copy_link' }),
    });
    assert.equal(share5.status, 200);
    assert.equal((await share5.json()).awardedPoints, 500);

    const s5 = await startWatchSessionInDb({
      userId: fifthUid,
      mediaKey: 'DramaBoxV2:d-cgnat:ep2',
      provider: 'DramaBoxV2',
      dramaId: 'd-cgnat',
      episodeNumber: 2,
    });
    await recordWatchHeartbeatInDb({
      userId: fifthUid,
      streamSessionId: s5.sessionToken,
      mediaKey: 'DramaBoxV2:d-cgnat:ep2',
      currentTimeSec: 2,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 1,
      ipHash: 'h-ip-5',
      subnetHash: 'h-sub-shared',
      uaHash: 'h-ua-5',
      deviceHash: 'h-dev-5',
    });
    state.telemetry.get(fifthUid)!.last_heartbeat_at = new Date(Date.now() - 62_000);
    const hb5 = await recordWatchHeartbeatInDb({
      userId: fifthUid,
      streamSessionId: s5.sessionToken,
      mediaKey: 'DramaBoxV2:d-cgnat:ep2',
      currentTimeSec: 64,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 2,
      ipHash: 'h-ip-5',
      subnetHash: 'h-sub-shared',
      uaHash: 'h-ua-5',
      deviceHash: 'h-dev-5',
    });
    assert.equal(hb5.awardedWatchPoints, 40);

    // Genuine abuse flag still blocks daily social share with 403
    state.securitySignals.get(fifthUid)!.risk_flag = 'shared_device_abuse';
    const fourthUid = cgnatTokens[3].uid;
    const fourthToken = cgnatTokens[3].token;
    state.securitySignals.get(fourthUid)!.risk_flag = 'shared_device_abuse';
    const blockedShare = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fourthToken}`,
      },
      body: JSON.stringify({ action: 'daily_social_share', channel: 'telegram' }),
    });
    assert.equal(blockedShare.status, 403);
    assert.equal((await blockedShare.json()).reason, 'anti_cheat_blocked');

    // 3. Moderate RTT jitter (9.5s) returns heartbeat_too_fast without adding fast_delta_strikes,
    // and counted heartbeats decay existing strikes.
    const sixthTel = state.telemetry.get(sixthUid)!;
    sixthTel.fast_delta_strikes = 1;
    sixthTel.concurrent_tab_strikes = 1;
    sixthTel.last_heartbeat_at = new Date(Date.now() - 9_500);
    const jitterHb = await recordWatchHeartbeatInDb({
      userId: sixthUid,
      streamSessionId: s6.sessionToken,
      mediaKey: 'DramaBoxV2:d-cgnat:ep1',
      currentTimeSec: 76,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 3,
      ipHash: 'h-ip-6',
      subnetHash: 'h-sub-shared',
      uaHash: 'h-ua-6',
      deviceHash: 'h-dev-6',
    });
    assert.equal(jitterHb.ok, false);
    assert.equal(jitterHb.reason, 'heartbeat_too_fast');
    assert.equal(sixthTel.fast_delta_strikes, 1);

    // Valid counted heartbeat decays strikes down to 0
    sixthTel.last_heartbeat_at = new Date(Date.now() - 16_000);
    const decayHb = await recordWatchHeartbeatInDb({
      userId: sixthUid,
      streamSessionId: s6.sessionToken,
      mediaKey: 'DramaBoxV2:d-cgnat:ep1',
      currentTimeSec: 83,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1,
      seq: 4,
      ipHash: 'h-ip-6',
      subnetHash: 'h-sub-shared',
      uaHash: 'h-ua-6',
      deviceHash: 'h-dev-6',
    });
    assert.equal(decayHb.ok, true);
    assert.equal(decayHb.reason, 'counted');
    assert.equal(sixthTel.fast_delta_strikes, 0);
    assert.equal(sixthTel.concurrent_tab_strikes, 0);

    // 4. Reload handoff via previousSessionToken cleanly deactivates prior session without triggering concurrent_stream_detected
    const reloadSess = await fetch(`${baseUrl}/api/watch/session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sixthToken}`,
      },
      body: JSON.stringify({
        dramaId: 'd-cgnat',
        provider: 'DramaBoxV2',
        episodeNumber: 1,
        previousSessionToken: s6.sessionToken,
      }),
    });
    assert.equal(reloadSess.status, 201);
    const reloadJson = await reloadSess.json();
    const reloadHb = await fetch(`${baseUrl}/api/watch/heartbeat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sixthToken}`,
      },
      body: JSON.stringify({
        sessionToken: reloadJson.sessionToken,
        seq: 1,
        dramaId: 'd-cgnat',
        provider: 'DramaBoxV2',
        episodeNumber: 1,
        currentTimeSec: 85,
        isPlaying: true,
        isBuffering: false,
        tabVisible: true,
        playbackRate: 1,
      }),
    });
    assert.equal(reloadHb.status, 200);
    assert.equal((await reloadHb.json()).reason, 'session_started');
  });

  await t.test('22. Balanced 1-Device-1-Account Anti-Cheat: Primary Account Always Earns Normally While Same-Device Clone Account Is Blocked', async () => {
    const { mockPool, state } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    // Seed an existing referrer on the same shared Wi-Fi IP as our primary user
    state.users.set('user-alice', {
      uid: 'user-alice',
      email: 'alice@example.com',
      display_name: 'Alice Referrer',
      referral_code: 'KDA11CE01',
      referred_by: null,
      streak_count: 1,
      last_visit_date: '',
      is_vip: false,
    });
    state.securitySignals.set('user-alice', {
      user_id: 'user-alice',
      ip_hash: 'shared-wifi-ip',
      subnet_hash: 'shared-wifi-sub',
      ua_hash: 'alice-ua',
      device_hash: 'fp-alice-phone',
      risk_flag: '',
      suspicious_reason: '',
      first_seen_at: new Date(Date.now() - 86_400_000),
      last_seen_at: new Date(),
    });

    // 1. Primary 1-device-1-account user registers on fp-single-phone-001 (same public Wi-Fi IP as Alice)
    const regPrimary = await fetch(`${baseUrl}/api/auth/email/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'cf-connecting-ip': '203.0.113.55',
        'x-device-fingerprint': 'fp-single-phone-001',
      },
      body: JSON.stringify({
        email: 'primary-user@example.com',
        password: 'password123',
        displayName: 'Primary User',
        deviceFingerprint: 'fp-single-phone-001',
      }),
    });
    assert.equal(regPrimary.status, 201);
    const primaryBody = await regPrimary.json();
    const primaryUid = primaryBody.user.uid as string;
    const primaryToken = primaryBody.sessionToken as string;
    assert.equal(primaryBody.firstLoginBonusAwarded, 10000);
    assert.equal(state.securitySignals.get(primaryUid)?.risk_flag || '', '');

    // Make first_seen_at older so primary precedes any future secondary account cleanly
    state.securitySignals.get(primaryUid)!.first_seen_at = new Date(Date.now() - 60_000);

    // 2. Rejected referral bind (shared IP/Wi-Fi) rejects ONLY the referral bind, NEVER poisoning primary user's personal earnings
    state.securitySignals.get('user-alice')!.ip_hash = state.securitySignals.get(primaryUid)!.ip_hash;
    const sharedWifiBind = await fetch(`${baseUrl}/api/referrals/bind`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${primaryToken}`,
        'cf-connecting-ip': '203.0.113.55',
        'x-device-fingerprint': 'fp-single-phone-001',
      },
      body: JSON.stringify({
        referralCode: 'KDA11CE01',
        deviceFingerprint: 'fp-single-phone-001',
      }),
    }).then((r) => r.json());
    assert.equal(sharedWifiBind.bound, false);
    assert.equal(sharedWifiBind.reason, 'fraud_signal_match');
    assert.equal(state.securitySignals.get(primaryUid)?.risk_flag || '', '');

    // 3. Even if legacy non-blocking flags (self_referral_attempt, concurrent_streams, heartbeat_flood) exist in DB,
    // primary user still earns watch points (+40/min at 1.25x), check-in (+1,000), and daily social share (+1,000) normally!
    state.securitySignals.get(primaryUid)!.risk_flag = 'self_referral_attempt,multi_account_device';
    // Re-syncing primary user on its own device auto-clears stale multi_account_device too
    await fetch(`${baseUrl}/api/users/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${primaryToken}`,
        'x-device-fingerprint': 'fp-single-phone-001',
      },
      body: JSON.stringify({ isLoginEvent: false, displayName: 'Primary User' }),
    });
    assert.equal(state.securitySignals.get(primaryUid)?.risk_flag, 'self_referral_attempt');

    const checkinPrimary = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${primaryToken}`,
        'x-device-fingerprint': 'fp-single-phone-001',
      },
      body: JSON.stringify({ action: 'daily_checkin' }),
    });
    assert.equal(checkinPrimary.status, 200);

    const sharePrimary = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${primaryToken}`,
        'x-device-fingerprint': 'fp-single-phone-001',
      },
      body: JSON.stringify({ action: 'daily_social_share', channel: 'whatsapp' }),
    });
    assert.equal(sharePrimary.status, 200);
    assert.equal((await sharePrimary.json()).awardedPoints, 500);

    const sessPrimary = await startWatchSessionInDb({
      userId: primaryUid,
      mediaKey: 'DramaBoxV2:d-balanced:ep1',
      provider: 'DramaBoxV2',
      dramaId: 'd-balanced',
      episodeNumber: 1,
      deviceHash: 'fp-single-phone-001',
    });
    await recordWatchHeartbeatInDb({
      userId: primaryUid,
      streamSessionId: sessPrimary.sessionToken,
      mediaKey: 'DramaBoxV2:d-balanced:ep1',
      currentTimeSec: 1,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1.25,
      seq: 1,
      ipHash: 'p-ip',
      subnetHash: 'p-sub',
      uaHash: 'p-ua',
      deviceHash: state.securitySignals.get(primaryUid)!.device_hash,
    });
    // Mark legacy transient telemetry flags on primary user
    const primaryTel = state.telemetry.get(primaryUid)!;
    primaryTel.risk_flag = 'concurrent_streams,heartbeat_flood';
    primaryTel.fast_delta_strikes = 1;
    primaryTel.concurrent_tab_strikes = 1;
    primaryTel.last_heartbeat_at = new Date(Date.now() - 62_000);

    const hbPrimary = await recordWatchHeartbeatInDb({
      userId: primaryUid,
      streamSessionId: sessPrimary.sessionToken,
      mediaKey: 'DramaBoxV2:d-balanced:ep1',
      currentTimeSec: 78.5, // 62s * 1.25x = 77.5s -> normal 1.25x speed accepted
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1.25,
      seq: 2,
      ipHash: 'p-ip',
      subnetHash: 'p-sub',
      uaHash: 'p-ua',
      deviceHash: state.securitySignals.get(primaryUid)!.device_hash,
    });
    assert.equal(hbPrimary.ok, true);
    assert.equal(hbPrimary.awardedWatchPoints, 40);
    assert.equal(primaryTel.risk_flag, '');

    // 4. Secondary clone account registering on the EXACT SAME device fingerprint is blocked (0 welcome bonus, 403 on tasks),
    // while Primary Account continues working normally
    const regClone = await fetch(`${baseUrl}/api/auth/email/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'cf-connecting-ip': '203.0.113.55',
        'x-device-fingerprint': 'fp-single-phone-001',
      },
      body: JSON.stringify({
        email: 'second-account-same-phone@example.com',
        password: 'password123',
        displayName: 'Clone Account',
        deviceFingerprint: 'fp-single-phone-001',
      }),
    });
    assert.equal(regClone.status, 201);
    const cloneBody = await regClone.json();
    const cloneUid = cloneBody.user.uid as string;
    const cloneToken = cloneBody.sessionToken as string;
    assert.equal(cloneBody.firstLoginBonusAwarded, 0);
    assert.match(state.securitySignals.get(cloneUid)?.risk_flag || '', /multi_account_device/);

    const cloneCheckin = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cloneToken}`,
        'x-device-fingerprint': 'fp-single-phone-001',
      },
      body: JSON.stringify({ action: 'daily_checkin' }),
    });
    assert.equal(cloneCheckin.status, 403);
    assert.equal((await cloneCheckin.json()).reason, 'anti_cheat_blocked');

    const cloneShare = await fetch(`${baseUrl}/api/points/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cloneToken}`,
        'x-device-fingerprint': 'fp-single-phone-001',
      },
      body: JSON.stringify({ action: 'daily_social_share', channel: 'telegram' }),
    });
    assert.equal(cloneShare.status, 403);
    assert.equal((await cloneShare.json()).reason, 'anti_cheat_blocked');

    // Primary user continues earning normally after clone attempt
    primaryTel.last_heartbeat_at = new Date(Date.now() - 62_000);
    const hbPrimaryAfterClone = await recordWatchHeartbeatInDb({
      userId: primaryUid,
      streamSessionId: sessPrimary.sessionToken,
      mediaKey: 'DramaBoxV2:d-balanced:ep1',
      currentTimeSec: 140.5,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1.0,
      seq: 3,
      ipHash: 'p-ip',
      subnetHash: 'p-sub',
      uaHash: 'p-ua',
      deviceHash: state.securitySignals.get(primaryUid)!.device_hash,
    });
    assert.equal(hbPrimaryAfterClone.ok, true);
    assert.equal(hbPrimaryAfterClone.awardedWatchPoints, 40);
  });

  await t.test('17. 15-Minute Valid Referral (+1 Spin, Anti-Double-Grant) & Token GRAM Spin/Swap', async () => {
    const { state, mockPool } = createStatefulPgMock();
    _setDbPoolForTest(mockPool);

    const inviterUid = 'user-spin-inviter';
    const refereeUid = 'user-spin-referee';
    const inviterToken = signAuthSessionToken({
      uid: inviterUid,
      email: 'inviter@example.com',
      displayName: 'Spin Inviter',
      photoURL: null,
    });
    const refereeToken = signAuthSessionToken({
      uid: refereeUid,
      email: 'referee@example.com',
      displayName: 'Spin Referee',
      photoURL: null,
    });

    state.users.set(inviterUid, {
      uid: inviterUid,
      email: 'inviter@example.com',
      display_name: 'Spin Inviter',
      referral_code: 'LDAA11BB22',
      referred_by: null,
      streak_count: 1,
      last_visit_date: '',
      is_vip: false,
      spin_tickets: 0,
      gram_balance_micros: 0,
    });
    state.users.set(refereeUid, {
      uid: refereeUid,
      email: 'referee@example.com',
      display_name: 'Spin Referee',
      referral_code: 'LDCC33DD44',
      referred_by: null,
      streak_count: 1,
      last_visit_date: '',
      is_vip: false,
      spin_tickets: 0,
      gram_balance_micros: 0,
    });
    state.securitySignals.set(inviterUid, {
      user_id: inviterUid,
      ip_hash: 'inv-ip',
      subnet_hash: 'inv-sub',
      ua_hash: 'inv-ua',
      device_hash: 'inv-dev',
      risk_flag: '',
      suspicious_reason: '',
      last_seen_at: new Date(),
    });
    state.securitySignals.set(refereeUid, {
      user_id: refereeUid,
      ip_hash: 'ref-ip',
      subnet_hash: 'ref-sub',
      ua_hash: 'ref-ua',
      device_hash: 'ref-dev',
      risk_flag: '',
      suspicious_reason: '',
      last_seen_at: new Date(),
    });

    // Give inviter 2,000 points for swap test later
    state.ledger.push({
      id: 'seed-pts-1',
      user_id: inviterUid,
      type: 'earn',
      points: 2000,
      description: 'Seed points',
      reference_id: 'seed:inviter',
      balance_after: 2000,
      created_at: new Date(),
    });

    // Referee binds inviter referral code
    const bindRes = await fetch(`${baseUrl}/api/referrals/bind`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${refereeToken}`,
        'cf-connecting-ip': '198.51.100.77',
        'x-device-fingerprint': 'ref-dev-spin-unique',
      },
      body: JSON.stringify({ referralCode: 'LDAA11BB22' }),
    });
    assert.equal(bindRes.status, 200);
    const bindBody = await bindRes.json();
    assert.equal(bindBody.bound, true, `Expected bound=true, got ${JSON.stringify(bindBody)}`);

    // Watch session for referee: simulate 14 minutes (< 900s) -> NO spin awarded yet
    const sess = await startWatchSessionInDb({
      userId: refereeUid,
      mediaKey: 'DramaBoxV2:d-spin:ep1',
      provider: 'DramaBoxV2',
      dramaId: 'd-spin',
      episodeNumber: 1,
      deviceHash: 'ref-dev',
    });
    await recordWatchHeartbeatInDb({
      userId: refereeUid,
      streamSessionId: sess.sessionToken,
      mediaKey: 'DramaBoxV2:d-spin:ep1',
      currentTimeSec: 1,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1.0,
      seq: 1,
      ipHash: 'ref-ip',
      subnetHash: 'ref-sub',
      uaHash: 'ref-ua',
      deviceHash: 'ref-dev',
    });
    const refTel = state.telemetry.get(refereeUid)!;
    refTel.verified_watch_seconds = 840;
    refTel.last_heartbeat_at = new Date(Date.now() - 20_000);
    const hbBefore15m = await recordWatchHeartbeatInDb({
      userId: refereeUid,
      streamSessionId: sess.sessionToken,
      mediaKey: 'DramaBoxV2:d-spin:ep1',
      currentTimeSec: 21,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1.0,
      seq: 2,
      ipHash: 'ref-ip',
      subnetHash: 'ref-sub',
      uaHash: 'ref-ua',
      deviceHash: 'ref-dev',
    });
    assert.equal(hbBefore15m.ok, true);
    assert.equal(hbBefore15m.verifiedWatchSeconds, 860);
    assert.equal(Boolean(hbBefore15m.referralSpinAwarded), false);
    assert.equal(state.users.get(inviterUid)?.spin_tickets, 0);
    assert.equal(state.referralSpinLogs.length, 0);

    // Push past 15 minutes (>= 900s) -> grants exactly +1 Spin once
    refTel.last_heartbeat_at = new Date(Date.now() - 50_000);
    const hbReach15m = await recordWatchHeartbeatInDb({
      userId: refereeUid,
      streamSessionId: sess.sessionToken,
      mediaKey: 'DramaBoxV2:d-spin:ep1',
      currentTimeSec: 71,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1.0,
      seq: 3,
      ipHash: 'ref-ip',
      subnetHash: 'ref-sub',
      uaHash: 'ref-ua',
      deviceHash: 'ref-dev',
    });
    assert.equal(hbReach15m.ok, true);
    assert.ok(hbReach15m.verifiedWatchSeconds >= 900);
    assert.equal(hbReach15m.referralSpinAwarded, true);
    assert.equal(state.users.get(inviterUid)?.spin_tickets, 1);
    assert.equal(state.referralSpinLogs.length, 1);
    assert.equal(state.referrals[0]?.spin_reward_granted, true);
    assert.ok((state.referrals[0]?.watch_seconds ?? 0) >= 900);

    // Subsequent heartbeat must NEVER double-grant spin
    refTel.last_heartbeat_at = new Date(Date.now() - 30_000);
    const hbAfter15m = await recordWatchHeartbeatInDb({
      userId: refereeUid,
      streamSessionId: sess.sessionToken,
      mediaKey: 'DramaBoxV2:d-spin:ep1',
      currentTimeSec: 101,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1.0,
      seq: 4,
      ipHash: 'ref-ip',
      subnetHash: 'ref-sub',
      uaHash: 'ref-ua',
      deviceHash: 'ref-dev',
    });
    assert.equal(hbAfter15m.ok, true);
    assert.equal(Boolean(hbAfter15m.referralSpinAwarded), false);
    assert.equal(state.users.get(inviterUid)?.spin_tickets, 1);
    assert.equal(state.referralSpinLogs.length, 1);

    // Referral summary API exposes watchSeconds + validSpinCount + totalSpinsEarned
    const refSummaryRes = await fetch(`${baseUrl}/api/referrals/me`, {
      headers: { Authorization: `Bearer ${inviterToken}` },
    }).then((r) => r.json());
    assert.equal(refSummaryRes.ok, true);
    assert.equal(refSummaryRes.referralSummary.stats.validSpinCount, 1);
    assert.equal(refSummaryRes.referralSummary.stats.totalSpinsEarned, 1);
    assert.equal(refSummaryRes.referralSummary.referrals[0].spinRewardGranted, true);
    assert.ok(refSummaryRes.referralSummary.referrals[0].watchSeconds >= 900);

    // Config exposes Token GRAM segments (0.01 .. 1 GRAM + Coba Lagi)
    const tgCfg = await fetch(`${baseUrl}/api/tg/config`).then((r) => r.json());
    assert.equal(tgCfg.ok, true);
    assert.equal(tgCfg.referralSpinQualifySeconds, 900);
    assert.ok(tgCfg.segments.some((s: { label: string }) => s.label === '0.01 GRAM'));
    assert.ok(tgCfg.segments.some((s: { label: string }) => s.label === '0.5 GRAM'));
    assert.ok(tgCfg.segments.some((s: { label: string }) => s.label === '1 GRAM'));

    // Swap 1,000 points for 1x additional Spin Ticket (1 + 1 = 2 tickets, 1,000 points left)
    const swapRes = await fetch(`${baseUrl}/api/tg/exchange`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${inviterToken}`,
      },
      body: JSON.stringify({ spinCount: 1 }),
    });
    assert.equal(swapRes.status, 201);
    const swapJson = await swapRes.json();
    assert.equal(swapJson.ok, true);
    assert.equal(swapJson.pointsBalance, 1000);
    assert.equal(swapJson.spinTickets, 2);

    // Execute Lucky Spin -> atomic ticket deduction & Token GRAM history log
    const spinRes = await fetch(`${baseUrl}/api/tg/spin`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${inviterToken}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(spinRes.status, 200);
    const spinJson = await spinRes.json();
    assert.equal(spinJson.ok, true);
    assert.equal(spinJson.spinTickets, 1);
    assert.equal(state.spinHistory.length, 1);
  });

  test('composite Telegram drama deep link start_param parses dramaId, episodeNumber, and referralCode', () => {
    const deepUrl = buildTelegramDramaDeepLink({
      bookId: '410001234',
      episodeNumber: 7,
      referralCode: 'LDAA11BB22',
      botUsername: 'LayarDramaBot',
    });
    assert.equal(
      deepUrl,
      'https://t.me/LayarDramaBot?startapp=drama_410001234_ep_7_ref_LDAA11BB22'
    );

    const parsedComposite = parseTelegramStartParam('drama_410001234_ep_7_ref_LDAA11BB22');
    assert.equal(parsedComposite.dramaId, '410001234');
    assert.equal(parsedComposite.episodeNumber, 7);
    assert.equal(parsedComposite.referralCode, 'LDAA11BB22');

    const parsedPlainRef = parseTelegramStartParam('LDAA11BB22');
    assert.equal(parsedPlainRef.referralCode, 'LDAA11BB22');
    assert.equal(parsedPlainRef.dramaId, undefined);
  });
});
