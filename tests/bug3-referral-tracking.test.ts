import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import type { Pool } from 'pg';

process.env.KD_DISABLE_AUTO_LISTEN = '1';
process.env.KD_DISABLE_DISK_CACHE = '1';
process.env.KD_SKIP_DOTENV = '1';
process.env.STREAM_SIGNING_SECRET = 'test-signing-secret-bug3-referral';
process.env.SITE_URL = 'https://layar-drama.xyz';
process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_BOT_TOKEN_FOR_BUG3';
process.env.TELEGRAM_BOT_USERNAME = 'LayarDramaBot';
process.env.TELEGRAM_CHANNEL_USERNAME = 'LayarDramaChannel';
delete process.env.DATABASE_URL;

import { createServerApp } from '../server.ts';
import {
  _setDbPoolForTest,
  buildReferralCodeForUser,
  getCanonicalResetPeriod,
  getUserReferralSummaryFromDb,
  recordWatchHeartbeatInDb,
  startWatchSessionInDb,
} from '../server/db.ts';
import { getTelegramWalletSummary } from '../server/tgMiniApp.ts';
import {
  captureReferralCodeFromUrl,
  formatReferralBindReasonMessage,
  isOwnReferralCode,
  normalizeReferralCodeValue,
  parseTelegramStartParam,
  rememberOwnReferralCode,
  shouldClearPendingReferralReason,
} from '../src/config/auth.ts';

function buildReferralMockDb() {
  interface MockUserRow {
    uid: string;
    email: string;
    display_name: string;
    photo_url: string | null;
    avatar_initials: string;
    avatar_color: string;
    referral_code: string;
    streak_count: number;
    last_visit_date: string;
    is_vip: boolean;
    bio: string;
    preferred_language: string;
    preferences_json: Record<string, unknown>;
    spin_tickets: number;
    gram_balance_micros: number;
    telegram_id: number | null;
    telegram_username: string;
    telegram_channel_joined: boolean;
    telegram_channel_joined_at: Date | null;
    telegram_channel_spin_granted: boolean;
    timezone: string;
  }

  interface MockReferralRow {
    id: string;
    referrer_uid: string;
    referee_uid: string;
    referral_code: string;
    status: 'pending_watch' | 'qualified' | 'rejected_fraud';
    bonus_points: number;
    watch_seconds: number;
    spin_reward_granted: boolean;
    spin_reward_granted_at: Date | null;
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

  interface MockWatchSessionRow {
    session_token: string;
    user_id: string;
    media_key: string;
    provider: string;
    drama_id: string;
    episode_number: number;
    accumulated_sec: number;
    last_video_time_sec: number;
    last_seq: number;
    is_active: boolean;
    device_hash: string;
    last_heartbeat_at: Date | null;
    expires_at: Date;
  }

  interface MockTelemetryRow {
    user_id: string;
    verified_watch_seconds: number;
    today_watch_seconds: number;
    today_date_key: string;
    active_stream_session_id: string;
    active_stream_media_key: string;
    last_heartbeat_at: Date | null;
    last_video_time_sec: number;
    fast_delta_strikes: number;
    concurrent_tab_strikes: number;
    risk_flag: string;
    suspicious_reason: string;
  }

  const users = new Map<string, MockUserRow>();
  const emailCreds = new Map<string, { email: string; uid: string; password_hash: string; display_name: string }>();
  const signals = new Map<
    string,
    {
      user_id: string;
      ip_hash: string;
      subnet_hash: string;
      ua_hash: string;
      device_hash: string;
      risk_flag: string;
      suspicious_reason: string;
      first_seen_at: Date;
      last_seen_at: Date;
    }
  >();
  const referrals: MockReferralRow[] = [];
  const referralSpinLogs: Array<{
    id: string;
    referral_id: string;
    referrer_uid: string;
    referee_uid: string;
    created_at: Date;
  }> = [];
  const watchSessions = new Map<string, MockWatchSessionRow>();
  const telemetry = new Map<string, MockTelemetryRow>();
  const todayKey = getCanonicalResetPeriod().periodKey;

  const query = async (sqlText: string, params: unknown[] = []) => {
    const sql = sqlText.replace(/\s+/g, ' ').trim();

    if (
      sql === 'BEGIN' ||
      sql === 'COMMIT' ||
      sql === 'ROLLBACK' ||
      sql.startsWith('SELECT pg_advisory_xact_lock') ||
      sql.startsWith('CREATE ') ||
      sql.startsWith('ALTER ') ||
      sql.startsWith('DO $$')
    ) {
      return { rows: [], rowCount: 0 };
    }

    // Schema check queries
    if (sql.includes('SELECT to_regclass')) {
      return { rows: [{ to_regclass: 'users' }], rowCount: 1 };
    }

    // Timezone lookup
    if (sql.startsWith('SELECT timezone FROM users WHERE uid = $1')) {
      const u = users.get(String(params[0]));
      return { rows: u ? [{ timezone: u.timezone || 'Asia/Jakarta' }] : [] };
    }
    if (sql.startsWith('UPDATE users SET timezone = $2')) {
      const u = users.get(String(params[0]));
      if (u) u.timezone = String(params[1] || 'Asia/Jakarta');
      return { rows: [], rowCount: u ? 1 : 0 };
    }

    // Email credentials
    if (sql.startsWith('SELECT email FROM email_credentials WHERE email = $1')) {
      const hit = emailCreds.get(String(params[0]));
      return { rows: hit ? [{ email: hit.email }] : [] };
    }
    if (sql.startsWith('INSERT INTO email_credentials')) {
      const email = String(params[0]);
      emailCreds.set(email, {
        email,
        uid: String(params[1]),
        password_hash: String(params[2]),
        display_name: String(params[3]),
      });
      return { rows: [], rowCount: 1 };
    }

    // User lookup / upsert
    if (sql.startsWith('SELECT streak_count, last_visit_date, is_vip, display_name FROM users WHERE uid = $1')) {
      const u = users.get(String(params[0]));
      return { rows: u ? [u] : [] };
    }
    if (sql.includes('INSERT INTO users ( uid, email, display_name, photo_url, avatar_initials, avatar_color, streak_count, last_visit_date, is_vip, referral_code')) {
      const uid = String(params[0]);
      const existing = users.get(uid);
      const row: MockUserRow = existing
        ? {
            ...existing,
            email: String(params[1] || existing.email),
            display_name:
              existing.display_name && existing.display_name !== 'Layar Viewer'
                ? existing.display_name
                : String(params[2]),
            referral_code: existing.referral_code || String(params[9] || buildReferralCodeForUser(uid)),
          }
        : {
            uid,
            email: String(params[1] || ''),
            display_name: String(params[2] || 'Layar Viewer'),
            photo_url: (params[3] as string | null) ?? null,
            avatar_initials: String(params[4] || 'LV'),
            avatar_color: String(params[5] || '#8B5CF6'),
            streak_count: Number(params[6]) || 1,
            last_visit_date: String(params[7] || todayKey),
            is_vip: Boolean(params[8]),
            referral_code: String(params[9] || buildReferralCodeForUser(uid)),
            bio: '',
            preferred_language: 'id',
            preferences_json: {},
            spin_tickets: 0,
            gram_balance_micros: 0,
            telegram_id: null,
            telegram_username: '',
            telegram_channel_joined: false,
            telegram_channel_joined_at: null,
            telegram_channel_spin_granted: false,
            timezone: 'Asia/Jakarta',
          };
      users.set(uid, row);
      return { rows: [row], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO users (uid, email, display_name, referral_code')) {
      const uid = String(params[0]);
      if (!users.has(uid)) {
        users.set(uid, {
          uid,
          email: '',
          display_name: String(params[1] || 'Layar Viewer'),
          photo_url: null,
          avatar_initials: 'LV',
          avatar_color: '#8B5CF6',
          referral_code: String(params[2] || buildReferralCodeForUser(uid)),
          streak_count: 1,
          last_visit_date: todayKey,
          is_vip: false,
          bio: '',
          preferred_language: 'id',
          preferences_json: {},
          spin_tickets: 0,
          gram_balance_micros: 0,
          telegram_id: null,
          telegram_username: '',
          telegram_channel_joined: false,
          telegram_channel_joined_at: null,
          telegram_channel_spin_granted: false,
          timezone: 'Asia/Jakarta',
        });
      }
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE users SET referral_code = CASE WHEN referral_code')) {
      const u = users.get(String(params[0]));
      if (u && !u.referral_code) u.referral_code = String(params[1]);
      return { rows: [], rowCount: u ? 1 : 0 };
    }
    if (sql.startsWith('SELECT COUNT(*)::int AS cnt FROM users')) {
      return { rows: [{ cnt: users.size }] };
    }
    if (sql.includes('FROM users WHERE uid = $1 LIMIT 1')) {
      const u = users.get(String(params[0]));
      return { rows: u ? [u] : [] };
    }
    if (sql.includes('FROM users WHERE UPPER(referral_code) = $1 LIMIT 1')) {
      const code = String(params[0]).toUpperCase();
      const hit = Array.from(users.values()).find((u) => u.referral_code.toUpperCase() === code);
      return { rows: hit ? [{ uid: hit.uid, email: hit.email.toLowerCase() }] : [] };
    }

    // Security signals
    if (sql.startsWith('INSERT INTO user_security_signals')) {
      const uid = String(params[0]);
      const prev = signals.get(uid);
      signals.set(uid, {
        user_id: uid,
        ip_hash: String(params[1] || prev?.ip_hash || ''),
        subnet_hash: String(params[2] || prev?.subnet_hash || ''),
        ua_hash: String(params[3] || prev?.ua_hash || ''),
        device_hash: String(params[4] || prev?.device_hash || ''),
        risk_flag: prev?.risk_flag || '',
        suspicious_reason: prev?.suspicious_reason || '',
        first_seen_at: prev?.first_seen_at || new Date(),
        last_seen_at: new Date(),
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM user_security_signals WHERE device_hash = $1')) {
      const dev = String(params[0]);
      const matches = Array.from(signals.values())
        .filter((s) => s.device_hash === dev)
        .sort((a, b) => a.first_seen_at.getTime() - b.first_seen_at.getTime());
      return { rows: matches.length ? [{ user_id: matches[0].user_id }] : [] };
    }
    if (sql.startsWith('UPDATE user_security_signals SET risk_flag =')) {
      const uid = String(params[0]);
      const sig = signals.get(uid);
      if (sig) {
        if (sql.includes('ARRAY_REMOVE')) {
          sig.risk_flag = sig.risk_flag
            .split(',')
            .filter((f) => f && f !== 'multi_account_device')
            .join(',');
        } else {
          const flag = String(params[1] || '');
          const reason = String(params[2] || '');
          if (flag && !sig.risk_flag.includes(flag)) {
            sig.risk_flag = sig.risk_flag ? `${sig.risk_flag},${flag}` : flag;
          }
          if (!sig.suspicious_reason && reason) sig.suspicious_reason = reason;
        }
      }
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('SELECT risk_flag, suspicious_reason FROM user_security_signals WHERE user_id = $1')) {
      const sig = signals.get(String(params[0]));
      return { rows: sig ? [{ risk_flag: sig.risk_flag, suspicious_reason: sig.suspicious_reason }] : [] };
    }
    if (sql.startsWith('SELECT ip_hash, subnet_hash, ua_hash, device_hash FROM user_security_signals WHERE user_id = $1')) {
      const sig = signals.get(String(params[0]));
      return { rows: sig ? [sig] : [] };
    }
    if (sql.startsWith('SELECT risk_flag FROM user_security_signals WHERE user_id = $1')) {
      const sig = signals.get(String(params[0]));
      return { rows: sig ? [{ risk_flag: sig.risk_flag }] : [] };
    }

    // Referrals queries
    if (sql.startsWith('SELECT status FROM referrals WHERE referee_uid = $1')) {
      const row = referrals.find((r) => r.referee_uid === String(params[0]));
      return { rows: row ? [{ status: row.status }] : [] };
    }
    if (sql.startsWith('SELECT id FROM referrals WHERE referee_device_hash = $1')) {
      const row = referrals.find((r) => r.referee_device_hash === String(params[0]));
      return { rows: row ? [{ id: row.id }] : [] };
    }
    if (sql.includes('FROM referrals WHERE referrer_uid = $1 AND status IN (\'pending_watch\', \'qualified\')')) {
      const uid = String(params[0]);
      const matching = referrals.filter(
        (r) => r.referrer_uid === uid && (r.status === 'pending_watch' || r.status === 'qualified')
      );
      return {
        rows: [{ daily_cnt: String(matching.length), weekly_cnt: String(matching.length) }],
      };
    }
    if (sql.startsWith('INSERT INTO referrals')) {
      const refereeUid = String(params[2]);
      if (referrals.some((r) => r.referee_uid === refereeUid)) {
        return { rows: [], rowCount: 0 };
      }
      const isRejected = sql.includes("'rejected_fraud'");
      referrals.push({
        id: String(params[0]),
        referrer_uid: String(params[1]),
        referee_uid: refereeUid,
        referral_code: String(params[3]),
        status: isRejected ? 'rejected_fraud' : 'pending_watch',
        bonus_points: 0,
        watch_seconds: 0,
        spin_reward_granted: false,
        spin_reward_granted_at: null,
        referee_ip_hash: String(params[4] || ''),
        referee_subnet_hash: String(params[5] || ''),
        referee_ua_hash: String(params[6] || ''),
        referee_device_hash: String(params[7] || ''),
        risk_flag: isRejected ? 'self_referral_signal_match' : String(params[8] || ''),
        suspicious_reason: isRejected ? String(params[8] || '') : '',
        qualified_at: null,
        created_at: new Date(),
        updated_at: new Date(),
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM referrals r LEFT JOIN users u')) {
      const referrerUid = String(params[0]);
      const rows = referrals
        .filter((r) => r.referrer_uid === referrerUid)
        .map((r) => {
          const u = users.get(r.referee_uid);
          const t = telemetry.get(r.referee_uid);
          return {
            ...r,
            referee_name: u?.display_name ?? null,
            verified_watch_seconds: t?.verified_watch_seconds ?? 0,
          };
        });
      return { rows };
    }
    if (sql.startsWith('SELECT status, referral_code, suspicious_reason, created_at FROM referrals WHERE referee_uid = $1') ||
        sql.startsWith('SELECT referral_code, status, suspicious_reason, created_at FROM referrals WHERE referee_uid = $1')) {
      const r = referrals.find((x) => x.referee_uid === String(params[0]));
      return { rows: r ? [r] : [] };
    }
    if (sql.includes('active_invited') && sql.includes('FROM referrals WHERE referrer_uid = $1')) {
      const uid = String(params[0]);
      const mine = referrals.filter((r) => r.referrer_uid === uid);
      return {
        rows: [
          {
            active_invited: mine.filter((r) => r.status === 'pending_watch' || r.status === 'qualified').length,
            pending_count: mine.filter((r) => r.status === 'pending_watch' && !r.spin_reward_granted).length,
            valid_spin_count: mine.filter((r) => r.spin_reward_granted || r.status === 'qualified').length,
            rejected_count: mine.filter((r) => r.status === 'rejected_fraud').length,
          },
        ],
      };
    }

    // Watch session + telemetry + heartbeat
    if (sql.startsWith('UPDATE watch_sessions SET expires_at = NOW()')) {
      return { rows: [], rowCount: 0 };
    }
    if (sql.startsWith('INSERT INTO watch_sessions')) {
      const token = String(params[0]);
      watchSessions.set(token, {
        session_token: token,
        user_id: String(params[1]),
        media_key: String(params[2]),
        provider: String(params[3]),
        drama_id: String(params[4]),
        episode_number: Number(params[5]) || 1,
        accumulated_sec: 0,
        last_video_time_sec: -1,
        last_seq: 0,
        is_active: true,
        device_hash: String(params[6] || ''),
        last_heartbeat_at: null,
        expires_at: params[7] as Date,
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM watch_telemetry t LEFT JOIN user_security_signals')) {
      const uid = String(params[0]);
      const t = telemetry.get(uid);
      const s = signals.get(uid);
      return {
        rows: [
          {
            verified_watch_seconds: t?.verified_watch_seconds ?? 0,
            today_watch_seconds: t?.today_watch_seconds ?? 0,
            today_date_key: t?.today_date_key ?? '',
            risk_flag: t?.risk_flag ?? '',
            sig_risk: s?.risk_flag ?? null,
          },
        ],
      };
    }
    if (sql.includes('FROM watch_sessions WHERE session_token = $1')) {
      const sess = watchSessions.get(String(params[0]));
      const uidFilter = params[1] ? String(params[1]) : null;
      const matched = sess && (!uidFilter || sess.user_id === uidFilter) ? sess : null;
      return { rows: matched ? [matched] : [] };
    }
    if (sql.startsWith('UPDATE watch_sessions SET last_seq = $2')) {
      const s = watchSessions.get(String(params[0]));
      if (s) s.last_seq = Number(params[1]) || 0;
      return { rows: [], rowCount: s ? 1 : 0 };
    }
    if (sql.startsWith('UPDATE watch_sessions SET last_heartbeat_at = NOW()')) {
      const s = watchSessions.get(String(params[0]));
      if (s) {
        s.last_heartbeat_at = new Date();
        s.last_video_time_sec = Number(params[1]) || 0;
      }
      return { rows: [], rowCount: s ? 1 : 0 };
    }
    if (sql.startsWith('INSERT INTO watch_telemetry')) {
      const uid = String(params[0]);
      const isPausedInsert = sql.includes("VALUES ($1, $2, $3, $4, '', $5");
      const existing = telemetry.get(uid);
      if (isPausedInsert) {
        telemetry.set(uid, {
          user_id: uid,
          verified_watch_seconds: existing ? existing.verified_watch_seconds : Number(params[1]) || 0,
          today_watch_seconds: Number(params[2]) || 0,
          today_date_key: String(params[3] || todayKey),
          active_stream_session_id: '',
          active_stream_media_key: String(params[4] || ''),
          last_heartbeat_at: new Date(),
          last_video_time_sec: -1,
          fast_delta_strikes: existing ? existing.fast_delta_strikes : Number(params[5]) || 0,
          concurrent_tab_strikes: existing ? existing.concurrent_tab_strikes : Number(params[6]) || 0,
          risk_flag: existing ? existing.risk_flag : String(params[7] || ''),
          suspicious_reason: existing ? existing.suspicious_reason : String(params[8] || ''),
        });
      } else {
        telemetry.set(uid, {
          user_id: uid,
          verified_watch_seconds: existing ? existing.verified_watch_seconds : Number(params[1]) || 0,
          today_watch_seconds: Number(params[2]) || 0,
          today_date_key: String(params[3] || todayKey),
          active_stream_session_id: String(params[4] || ''),
          active_stream_media_key: String(params[5] || ''),
          last_heartbeat_at: new Date(),
          last_video_time_sec: Number(params[6]) || 0,
          fast_delta_strikes: existing ? existing.fast_delta_strikes : Number(params[7]) || 0,
          concurrent_tab_strikes: existing ? existing.concurrent_tab_strikes : Number(params[8]) || 0,
          risk_flag: existing ? existing.risk_flag : String(params[9] || ''),
          suspicious_reason: existing ? existing.suspicious_reason : String(params[10] || ''),
        });
      }
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('SELECT * FROM watch_telemetry WHERE user_id = $1 FOR UPDATE')) {
      const t = telemetry.get(String(params[0]));
      return { rows: t ? [t] : [] };
    }
    if (sql.startsWith('UPDATE watch_telemetry SET verified_watch_seconds = $2')) {
      const t = telemetry.get(String(params[0]));
      if (t) {
        t.verified_watch_seconds = Number(params[1]);
        t.today_watch_seconds = Number(params[2]);
        t.today_date_key = String(params[3]);
        t.active_stream_session_id = String(params[4]);
        t.active_stream_media_key = String(params[5]);
        t.last_video_time_sec = Number(params[6]);
        t.fast_delta_strikes = Math.max(0, t.fast_delta_strikes - 1);
        t.concurrent_tab_strikes = Math.max(0, t.concurrent_tab_strikes - 1);
        t.last_heartbeat_at = new Date();
      }
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE watch_sessions SET accumulated_sec = $2')) {
      const s = watchSessions.get(String(params[0]));
      if (s) {
        s.accumulated_sec = Number(params[1]);
        s.last_video_time_sec = Number(params[2]);
        s.last_heartbeat_at = new Date();
      }
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE referrals SET watch_seconds = GREATEST')) {
      const r = referrals.find((x) => x.referee_uid === String(params[0]) && x.status !== 'rejected_fraud');
      if (r) {
        r.watch_seconds = Math.max(r.watch_seconds, Number(params[1]) || 0);
        r.updated_at = new Date();
      }
      return { rows: [], rowCount: r ? 1 : 0 };
    }
    if (sql.startsWith('SELECT id, referrer_uid, status, COALESCE(spin_reward_granted, FALSE) AS spin_reward_granted FROM referrals WHERE referee_uid = $1')) {
      const r = referrals.find((x) => x.referee_uid === String(params[0]));
      return { rows: r ? [r] : [] };
    }
    if (sql.includes('FROM referral_spin_logs WHERE referrer_uid = $1')) {
      const uid = String(params[0]);
      const cnt = referralSpinLogs.filter((l) => l.referrer_uid === uid).length;
      return { rows: [{ daily_cnt: String(cnt), weekly_cnt: String(cnt) }] };
    }
    if (sql.startsWith('INSERT INTO referral_spin_logs')) {
      const refereeUid = String(params[3]);
      if (referralSpinLogs.some((l) => l.referee_uid === refereeUid)) {
        return { rows: [], rowCount: 0 };
      }
      referralSpinLogs.push({
        id: String(params[0]),
        referral_id: String(params[1]),
        referrer_uid: String(params[2]),
        referee_uid: refereeUid,
        created_at: new Date(),
      });
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE referrals SET spin_reward_granted = TRUE')) {
      const r = referrals.find((x) => x.id === String(params[0]));
      if (r) {
        r.spin_reward_granted = true;
        r.spin_reward_granted_at = new Date();
        r.status = 'qualified';
        r.qualified_at = r.qualified_at || new Date();
        r.watch_seconds = Math.max(r.watch_seconds, Number(params[1]) || 0);
      }
      return { rows: [], rowCount: r ? 1 : 0 };
    }
    if (sql.startsWith('UPDATE users SET spin_tickets = COALESCE(spin_tickets, 0) + $2')) {
      const u = users.get(String(params[0]));
      if (u) {
        u.spin_tickets += Number(params[1]) || 0;
      }
      return { rows: [], rowCount: u ? 1 : 0 };
    }
    if (sql.startsWith('SELECT verified_watch_seconds AS watch_sec FROM watch_telemetry')) {
      const t = telemetry.get(String(params[0]));
      return { rows: t ? [{ watch_sec: t.verified_watch_seconds }] : [] };
    }
    if (sql.startsWith('SELECT today_watch_seconds, today_date_key FROM watch_telemetry WHERE user_id = $1')) {
      const t = telemetry.get(String(params[0]));
      return { rows: t ? [t] : [] };
    }

    return { rows: [], rowCount: 0 };
  };

  const mockPool = {
    query,
    connect: async () => ({
      query,
      release: () => {},
    }),
  } as unknown as Pool;

  return { mockPool, users, referrals, telemetry, signals, referralSpinLogs };
}

test('Bug 3.1: Client helpers normalize ref_ codes and only clear pending codes on terminal outcomes', () => {
  assert.equal(normalizeReferralCodeValue('ref_ldab12cd34'), 'LDAB12CD34');
  assert.equal(normalizeReferralCodeValue('  kd12345678  '), 'KD12345678');
  assert.equal(parseTelegramStartParam('drama_42_ep_3_ref_LDA1B2C3D4').referralCode, 'LDA1B2C3D4');

  // Terminal reasons clear pending referral code
  assert.equal(shouldClearPendingReferralReason('already_referred'), true);
  assert.equal(shouldClearPendingReferralReason('self_referral'), true);
  assert.equal(shouldClearPendingReferralReason('invalid_code'), true);
  assert.equal(shouldClearPendingReferralReason('fraud_signal_match'), true);

  // Transient reasons MUST keep pending referral code for retry
  assert.equal(shouldClearPendingReferralReason('db_unavailable'), false);
  assert.equal(shouldClearPendingReferralReason('daily_limit'), false);
  assert.equal(shouldClearPendingReferralReason('weekly_limit'), false);
  assert.equal(shouldClearPendingReferralReason(undefined), false);

  assert.equal(formatReferralBindReasonMessage('fraud_signal_match', true).includes('perangkat'), true);
  assert.equal(formatReferralBindReasonMessage('db_unavailable', true).includes('mencoba'), true);
});

test('Bug 3.2: New invite immediately records Masuk (pending_watch), differentiates shared WiFi vs self-referral, and grants +1 Spin after 15m', async () => {
  const { mockPool, users, referrals, telemetry } = buildReferralMockDb();
  process.env.DATABASE_URL = 'postgresql://mock:mock@127.0.0.1:5432/layardrama';
  _setDbPoolForTest(mockPool);

  const { app } = await createServerApp({ enableVite: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Inviter registers on phone 1 (WiFi IP 203.0.113.55)
    const inviterRes = await fetch(`${baseUrl}/api/auth/email/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'cf-connecting-ip': '203.0.113.55',
        'User-Agent': 'InviterSafari/17.0 (iPhone)',
        'x-device-fingerprint': 'fp-inviter-phone-1',
      },
      body: JSON.stringify({
        email: 'inviter@example.com',
        password: 'password123',
        displayName: 'Budi Inviter',
        deviceFingerprint: 'fp-inviter-phone-1',
      }),
    });
    assert.equal(inviterRes.status, 201);
    const inviterBody = (await inviterRes.json()) as {
      sessionToken: string;
      user: { uid: string; referralCode: string };
    };
    const inviterCode = inviterBody.user.referralCode;
    assert.match(inviterCode, /^LD[A-F0-9]{8}$/);

    // 2. Friend 1 registers via ?ref= (with ref_ prefix & lowercase) on different network -> immediately Masuk (pending_watch)
    const friend1Res = await fetch(`${baseUrl}/api/auth/email/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'cf-connecting-ip': '198.51.100.22',
        'User-Agent': 'FriendAndroid/14.0 (Pixel 8)',
        'x-device-fingerprint': 'fp-friend-1-pixel',
      },
      body: JSON.stringify({
        email: 'friend1@example.com',
        password: 'password123',
        displayName: 'Siti Friend',
        deviceFingerprint: 'fp-friend-1-pixel',
        referralCode: `ref_${inviterCode.toLowerCase()}`,
      }),
    });
    assert.equal(friend1Res.status, 201);
    const friend1Body = (await friend1Res.json()) as {
      user: { uid: string };
      referralBindResult?: { bound: boolean; status?: string; reason?: string };
    };
    assert.deepEqual(friend1Body.referralBindResult, {
      bound: true,
      status: 'pending_watch',
    });

    // 3. Friend 2 registers on SAME WiFi IP (203.0.113.55), DIFFERENT device fingerprint & UA -> allowed as Masuk (pending_watch)
    const friend2Res = await fetch(`${baseUrl}/api/auth/email/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'cf-connecting-ip': '203.0.113.55',
        'User-Agent': 'Friend2Chrome/125.0 (Samsung Galaxy)',
        'x-device-fingerprint': 'fp-friend-2-samsung',
      },
      body: JSON.stringify({
        email: 'friend2@example.com',
        password: 'password123',
        displayName: 'Andi SharedWifi',
        deviceFingerprint: 'fp-friend-2-samsung',
        referralCode: inviterCode,
      }),
    });
    assert.equal(friend2Res.status, 201);
    const friend2Body = (await friend2Res.json()) as {
      referralBindResult?: { bound: boolean; status?: string };
    };
    assert.equal(friend2Body.referralBindResult?.bound, true);
    assert.equal(friend2Body.referralBindResult?.status, 'pending_watch');

    // 4. Inviter immediately sees BOTH friends in /api/referrals/me AND getTelegramWalletSummary as pending_watch ("Masuk")
    const summaryRes = await fetch(`${baseUrl}/api/referrals/me`, {
      headers: { Authorization: `Bearer ${inviterBody.sessionToken}` },
    }).then((r) => r.json() as Promise<{ ok: boolean; referralSummary: Awaited<ReturnType<typeof getUserReferralSummaryFromDb>> }>);
    assert.equal(summaryRes.ok, true);
    assert.equal(summaryRes.referralSummary.stats.totalInvited, 2);
    assert.equal(summaryRes.referralSummary.stats.pendingCount, 2);
    assert.equal(summaryRes.referralSummary.stats.validSpinCount, 0);
    assert.equal(summaryRes.referralSummary.referrals.length, 2);
    assert.equal(summaryRes.referralSummary.referrals[0].status, 'pending_watch');

    const wallet = await getTelegramWalletSummary(inviterBody.user.uid);
    assert.equal(wallet.referralStats.totalInvited, 2);
    assert.equal(wallet.referralStats.pendingCount, 2);
    assert.equal(wallet.referralStats.validSpinCount, 0);
    assert.equal(wallet.referrals.length, 2);

    // 5. Same-device clone OR same IP+UA incognito self-referral -> rejected as fraud_signal_match
    const selfIncognitoRes = await fetch(`${baseUrl}/api/auth/email/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'cf-connecting-ip': '203.0.113.55',
        'User-Agent': 'InviterSafari/17.0 (iPhone)',
        'x-device-fingerprint': 'fp-incognito-fresh',
      },
      body: JSON.stringify({
        email: 'clone@example.com',
        password: 'password123',
        displayName: 'Clone Incognito',
        deviceFingerprint: 'fp-incognito-fresh',
        referralCode: inviterCode,
      }),
    });
    assert.equal(selfIncognitoRes.status, 201);
    const selfIncognitoBody = (await selfIncognitoRes.json()) as {
      referralBindResult?: { bound: boolean; status?: string; reason?: string };
    };
    assert.equal(selfIncognitoBody.referralBindResult?.bound, false);
    assert.equal(selfIncognitoBody.referralBindResult?.reason, 'fraud_signal_match');
    assert.equal(selfIncognitoBody.referralBindResult?.status, 'rejected_fraud');

    // 6. Friend 1 watches 15 minutes (900s) -> transitions to qualified and grants +1 Spin
    const sess = await startWatchSessionInDb({
      userId: friend1Body.user.uid,
      mediaKey: 'DramaBoxV2:d-100:ep1',
      provider: 'DramaBoxV2',
      dramaId: 'd-100',
      episodeNumber: 1,
      deviceHash: 'fp-friend-1-pixel',
    });
    await recordWatchHeartbeatInDb({
      userId: friend1Body.user.uid,
      streamSessionId: sess.sessionToken,
      mediaKey: 'DramaBoxV2:d-100:ep1',
      currentTimeSec: 1,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1.0,
      seq: 1,
      ipHash: 'f1-ip',
      subnetHash: 'f1-sub',
      uaHash: 'f1-ua',
      deviceHash: 'fp-friend-1-pixel',
    });
    const tel = telemetry.get(friend1Body.user.uid)!;
    tel.verified_watch_seconds = 860;
    tel.last_heartbeat_at = new Date(Date.now() - 45_000);
    const hb = await recordWatchHeartbeatInDb({
      userId: friend1Body.user.uid,
      streamSessionId: sess.sessionToken,
      mediaKey: 'DramaBoxV2:d-100:ep1',
      currentTimeSec: 46,
      isPlaying: true,
      isBuffering: false,
      tabVisible: true,
      playbackRate: 1.0,
      seq: 2,
      ipHash: 'f1-ip',
      subnetHash: 'f1-sub',
      uaHash: 'f1-ua',
      deviceHash: 'fp-friend-1-pixel',
    });
    assert.equal(hb.ok, true);
    assert.equal(hb.referralSpinAwarded, true);
    assert.equal(users.get(inviterBody.user.uid)?.spin_tickets, 1);

    const walletAfter = await getTelegramWalletSummary(inviterBody.user.uid);
    assert.equal(walletAfter.referralStats.totalInvited, 2);
    assert.equal(walletAfter.referralStats.pendingCount, 1);
    assert.equal(walletAfter.referralStats.validSpinCount, 1);
    assert.equal(walletAfter.referralStats.rejectedCount, 1);
    assert.equal(walletAfter.referralStats.totalSpinsEarned, 1);
    assert.ok(referrals.some((r) => r.referee_uid === friend1Body.user.uid && r.status === 'qualified'));
  } finally {
    _setDbPoolForTest(null);
    delete process.env.DATABASE_URL;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Bug 3.3: Transient DB failure during login/auth returns db_unavailable instead of silently dropping referralBindResult', async () => {
  // Without DATABASE_URL, auth falls back to local file store while bindReferralForUserInDb throws DatabaseUnavailableError.
  // Verify /api/auth/email/register returns referralBindResult.reason = 'db_unavailable' instead of null.
  delete process.env.DATABASE_URL;
  _setDbPoolForTest(null);

  const { app } = await createServerApp({ enableVite: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  try {
    const email = `offline_${crypto.randomBytes(4).toString('hex')}@example.com`;
    const res = await fetch(`http://127.0.0.1:${port}/api/auth/email/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password: 'password123',
        displayName: 'Offline Test',
        referralCode: 'LDAB12CD34',
      }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as {
      referralBindResult?: { bound: boolean; reason?: string } | null;
    };
    assert.equal(body.referralBindResult?.bound, false);
    assert.equal(body.referralBindResult?.reason, 'db_unavailable');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Bug 3.4: DramaContext & TelegramMiniAppView contain pending referral safety and Masuk UI badges', () => {
  const ctxSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/context/DramaContext.tsx'), 'utf8');
  assert.equal(ctxSrc.includes('shouldClearPendingReferralReason'), true);
  assert.equal(ctxSrc.includes("reason: 'db_unavailable'"), true);

  const tgSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/TelegramMiniAppView.tsx'),
    'utf8'
  );
  assert.equal(tgSrc.includes('pendingReferralCount'), true);
  assert.equal(tgSrc.includes('fetchTelegramWallet'), true);
  assert.equal(tgSrc.includes('fetchReferralSummaryApi'), true);
  assert.equal(tgSrc.includes('formatReferralBindReasonMessage'), true);
  assert.equal(tgSrc.includes('getProductionReferralUrl'), false);
  assert.equal(tgSrc.includes('isOwnReferralCode'), true);
  assert.equal(tgSrc.includes('telegramAuthInFlightRef'), true);
  assert.equal(ctxSrc.includes('recentToastTimestampsRef'), true);
});

test('Bug 3.5: Self-referral code is cleared before API bind, remembered across uid/telegramId, and /api/tg/auth returns self_referral without DB failure', async () => {
  // Simulate browser localStorage + window.location with Kenza's own referral link
  const memStorage = new Map<string, string>();
  const origWindow = (globalThis as { window?: unknown }).window;
  const origLocalStorage = (globalThis as { localStorage?: unknown }).localStorage;

  const mockStorage = {
    getItem: (k: string) => memStorage.get(k) ?? null,
    setItem: (k: string, v: string) => {
      memStorage.set(k, String(v));
    },
    removeItem: (k: string) => {
      memStorage.delete(k);
    },
  };

  (globalThis as Record<string, unknown>).localStorage = mockStorage;
  (globalThis as Record<string, unknown>).window = {
    location: {
      search: '?startapp=ref_LDC27CA3F6',
      hash: '',
    },
    Telegram: {
      WebApp: {
        initDataUnsafe: {
          user: { id: 888999111 },
          start_param: 'ref_LDC27CA3F6',
        },
      },
    },
  };

  try {
    rememberOwnReferralCode('LDC27CA3F6', 'tg_888999111');
    assert.equal(isOwnReferralCode('ref_ldc27ca3f6', 888999111), true);
    assert.equal(isOwnReferralCode('LDC27CA3F6', 'tg_888999111'), true);
    const captured = captureReferralCodeFromUrl(888999111, 'LDC27CA3F6');
    assert.equal(captured, '');
    assert.equal(memStorage.get('layardrama_pending_ref'), undefined);
  } finally {
    if (origWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = origWindow;
    }
    if (origLocalStorage === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      (globalThis as Record<string, unknown>).localStorage = origLocalStorage;
    }
  }

  // Server-side /api/tg/auth with own referral code short-circuits as self_referral
  delete process.env.DATABASE_URL;
  _setDbPoolForTest(null);
  const { app } = await createServerApp({ enableVite: false });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  try {
    const tgUid = 'tg_888999111';
    const kenzaCode = buildReferralCodeForUser(tgUid);
    const authDate = Math.floor(Date.now() / 1000);
    const kv = new URLSearchParams();
    kv.set('auth_date', String(authDate));
    kv.set('query_id', 'AAH-KENZA');
    kv.set('start_param', `ref_${kenzaCode}`);
    kv.set(
      'user',
      JSON.stringify({ id: 888999111, first_name: 'Kenza', username: 'kenz_saa' })
    );
    const dataCheckString = Array.from(kv.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const secretKey = crypto
      .createHmac('sha256', 'WebAppData')
      .update(process.env.TELEGRAM_BOT_TOKEN!)
      .digest();
    const hash = crypto
      .createHmac('sha256', secretKey)
      .update(dataCheckString)
      .digest('hex');
    kv.set('hash', hash);

    const res = await fetch(`http://127.0.0.1:${port}/api/tg/auth`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'LayarDrama',
      },
      body: JSON.stringify({
        initData: kv.toString(),
        referralCode: kenzaCode,
      }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      ok: boolean;
      referralBindResult?: { bound: boolean; reason?: string } | null;
    };
    assert.equal(body.ok, true);
    assert.equal(body.referralBindResult?.bound, false);
    assert.equal(body.referralBindResult?.reason, 'self_referral');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
