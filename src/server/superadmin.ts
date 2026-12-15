/**
 * Native Node.js v24/v25 Isolated Super Admin Control Center API (`/api/superadmin/*`).
 *
 * Strictly isolated from User App:
 * - Dedicated HttpOnly cookie `cfg_sa_session` + `admin_sessions` table.
 * - Enforces `role === 'super_admin'`, `status === 'active'`, TOTP MFA when enabled, and CSRF.
 * - Regular users/admins are strictly denied (HTTP 403) and logged to immutable SHA-256 `audit_logs`.
 */
import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import {
  ADMIN_SESSION_HOURS,
  appendAuditLog,
  buildCookieHeader,
  buildOtpauthUri,
  checkRateLimit,
  clientIp,
  env,
  generateTotpSecret,
  getDb,
  getDbPath,
  getTelemetry,
  isSecureCookie,
  isValidEmail,
  normalizeEmail,
  nowUtcIso,
  parseBoundedInt,
  parseCookies,
  parseDeviceLabel,
  randomHex,
  randomToken,
  sha256Hex,
  SUPERADMIN_COOKIE_NAME,
  verifyAuditChain,
  verifyPassword,
  verifyTotpCode,
} from "./db";
import { getPublicGoogleStatus, getPublicVietQrCallbackStatus } from "./auth-vietqr";
import { computeCashflowSnapshot } from "./cashflow";

function jsonRes(body: unknown, status = 200, extraHeaders?: Record<string, string>) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...(extraHeaders || {}) },
  });
}

function loadActiveAdminSession(req: Request) {
  const db = getDb();
  const cookies = parseCookies(req);
  const raw = cookies[SUPERADMIN_COOKIE_NAME];
  if (!raw) return null;
  const row = db
    .prepare(
      `SELECT s.*, u.id AS u_id, u.email, u.full_name, u.avatar_url, u.role, u.status, u.last_login_at
       FROM admin_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_sha256 = ? AND s.revoked_at IS NULL`,
    )
    .get(sha256Hex(raw)) as Record<string, unknown> | undefined;
  if (!row) return null;
  const nowIso = nowUtcIso();
  if (String(row.expires_at) <= nowIso || row.role !== "super_admin" || row.status !== "active") return null;
  const mfa = db.prepare("SELECT enabled FROM admin_mfa WHERE user_id = ?").get(String(row.u_id)) as { enabled: number } | undefined;
  db.prepare("UPDATE admin_sessions SET last_active_at = ? WHERE session_id = ?").run(nowIso, String(row.session_id));
  return {
    session_id: String(row.session_id),
    user_id: String(row.u_id),
    email: String(row.email || ""),
    full_name: String(row.full_name || "Super Admin"),
    role: "SUPER_ADMIN",
    csrf_token: String(row.csrf_token),
    mfa_enabled: Boolean(mfa?.enabled),
    mfa_verified: Boolean(row.mfa_verified),
    last_login_at: row.last_login_at || null,
  };
}

function requireSuperAdmin(req: Request): { sa: NonNullable<ReturnType<typeof loadActiveAdminSession>>; err: null } | { sa: null; err: NextResponse } {
  const db = getDb();
  const ip = clientIp(req);
  const blocked = db.prepare("SELECT expires_at FROM blocked_ips WHERE ip_address = ?").get(ip) as { expires_at?: string | null } | undefined;
  if (blocked && (!blocked.expires_at || blocked.expires_at > nowUtcIso())) {
    return { sa: null, err: jsonRes({ detail: "Địa chỉ IP này hiện đang bị hạn chế truy cập quản trị." }, 403) };
  }
  const sa = loadActiveAdminSession(req);
  if (!sa) return { sa: null, err: jsonRes({ detail: "Phiên Super Admin không hợp lệ hoặc đã hết hạn." }, 401) };
  if (sa.mfa_enabled && !sa.mfa_verified) {
    return { sa: null, err: jsonRes({ detail: "Phiên quản trị chưa hoàn tất xác thực 2 lớp (MFA)." }, 403) };
  }
  if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS") {
    const provided = (req.headers.get("x-csrf-token") || "").trim();
    if (!provided || provided !== sa.csrf_token) {
      return { sa: null, err: jsonRes({ detail: "Thiếu hoặc sai X-CSRF-Token quản trị." }, 403) };
    }
  }
  return { sa, err: null };
}

function createAdminSession(userId: string, mfaVerified: boolean, req: Request) {
  const db = getDb();
  const raw = randomToken(36);
  const csrf = randomToken(24);
  const sid = `SASES-${randomHex(7)}`;
  const maxAge = ADMIN_SESSION_HOURS * 3600;
  const nowIso = nowUtcIso();
  const expIso = new Date(Date.now() + maxAge * 1000).toISOString();
  const ua = (req.headers.get("user-agent") || "").slice(0, 300);
  db.prepare(
    `INSERT INTO admin_sessions (session_id, user_id, token_sha256, csrf_token, mfa_verified, user_agent, device_label, ip_address, created_at, last_active_at, expires_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
  ).run(sid, userId, sha256Hex(raw), csrf, mfaVerified ? 1 : 0, ua, parseDeviceLabel(ua), clientIp(req), nowIso, nowIso, expIso);
  db.prepare("UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?").run(nowIso, nowIso, userId);
  return { token: raw, csrf_token: csrf, session_id: sid, maxAge };
}

function formatAdminProfile(sa: NonNullable<ReturnType<typeof loadActiveAdminSession>>) {
  return {
    id: sa.user_id,
    email: sa.email,
    full_name: sa.full_name,
    role: "SUPER_ADMIN",
    mfa_enabled: sa.mfa_enabled,
    last_login_at: sa.last_login_at,
  };
}

export async function handleSuperAdminRoute(req: Request, subSegments: string[]): Promise<NextResponse> {
  const subPath = "/" + subSegments.join("/");
  const method = req.method.toUpperCase();
  const db = getDb();
  const url = new URL(req.url);
  const ip = clientIp(req);
  const ua = req.headers.get("user-agent");

  // --- Public Super Admin Auth Endpoints ---
  if (method === "GET" && subPath === "/auth/status") {
    const cnt = (db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'super_admin' AND status = 'active'").get() as { c: number }).c;
    return jsonRes({ superadmin_initialized: cnt > 0 });
  }

  if (method === "GET" && subPath === "/auth/me") {
    const sa = loadActiveAdminSession(req);
    if (!sa) return jsonRes({ authenticated: false, csrf_token: null, admin: null });
    return jsonRes({
      authenticated: true,
      csrf_token: sa.csrf_token,
      session_id: sa.session_id,
      admin: formatAdminProfile(sa),
    });
  }

  if (method === "POST" && subPath === "/auth/login") {
    const blocked = db.prepare("SELECT expires_at FROM blocked_ips WHERE ip_address = ?").get(ip) as { expires_at?: string | null } | undefined;
    if (blocked && (!blocked.expires_at || blocked.expires_at > nowUtcIso())) {
      return jsonRes({ detail: "Địa chỉ IP này hiện đang bị hạn chế truy cập quản trị." }, 403);
    }
    if (!checkRateLimit(`sa_login:${ip}`, 20, 300)) {
      return jsonRes({ detail: "Quá nhiều lần thử đăng nhập quản trị. Vui lòng thử lại sau." }, 429);
    }
    const body = (await req.json().catch(() => ({}))) as { email?: string; password?: string };
    const email = normalizeEmail(body.email || "");
    const user = db.prepare("SELECT * FROM users WHERE LOWER(email) = ?").get(email) as Record<string, unknown> | undefined;

    if (!user || !verifyPassword(body.password || "", user.password_hash as string | null)) {
      appendAuditLog(db, {
        actor_id: user ? String(user.id) : null,
        actor_role: "ANONYMOUS",
        action: "superadmin_login_failed",
        target_type: "auth",
        target_id: email,
        reason: "Sai thông tin đăng nhập cổng Super Admin.",
        ip_address: ip,
        user_agent: ua,
      });
      return jsonRes({ detail: "Thông tin đăng nhập Super Admin không hợp lệ." }, 401);
    }

    if (user.role !== "super_admin") {
      appendAuditLog(db, {
        actor_id: String(user.id),
        actor_role: String(user.role).toUpperCase(),
        action: "superadmin_login_denied_role",
        target_type: "auth",
        target_id: String(user.id),
        reason: "Tài khoản không có quyền SUPER_ADMIN cố truy cập cổng quản trị.",
        ip_address: ip,
        user_agent: ua,
      });
      return jsonRes({ detail: "Tài khoản này không có quyền truy cập Super Admin Control Center." }, 403);
    }

    if (user.status !== "active") {
      return jsonRes({ detail: "Tài khoản quản trị đang bị khóa hoặc vô hiệu hóa." }, 403);
    }

    const mfa = db.prepare("SELECT enabled FROM admin_mfa WHERE user_id = ?").get(String(user.id)) as { enabled: number } | undefined;
    if (mfa?.enabled) {
      const challenge = randomToken(32);
      const nowIso = nowUtcIso();
      const expIso = new Date(Date.now() + 5 * 60 * 1000).toISOString();
      db.prepare(
        "INSERT INTO admin_mfa_challenges (token_sha256, user_id, ip_address, user_agent, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?)",
      ).run(sha256Hex(challenge), String(user.id), ip, (ua || "").slice(0, 300), expIso, nowIso);
      return jsonRes({
        authenticated: false,
        mfa_required: true,
        challenge_token: challenge,
        message: "Vui lòng nhập mã xác thực 6 số TOTP hoặc mã dự phòng để hoàn tất đăng nhập.",
      });
    }

    const sess = createAdminSession(String(user.id), false, req);
    appendAuditLog(db, {
      actor_id: String(user.id),
      actor_role: "SUPER_ADMIN",
      action: "superadmin_login_success",
      target_type: "session",
      target_id: sess.session_id,
      reason: "Đăng nhập thành công vào Super Admin Control Center.",
      ip_address: ip,
      user_agent: ua,
    });
    return jsonRes(
      {
        authenticated: true,
        mfa_required: false,
        csrf_token: sess.csrf_token,
        session_id: sess.session_id,
        admin: {
          id: String(user.id),
          email: String(user.email),
          full_name: String(user.full_name),
          role: "SUPER_ADMIN",
          mfa_enabled: false,
          last_login_at: nowUtcIso(),
        },
      },
      200,
      { "Set-Cookie": buildCookieHeader(SUPERADMIN_COOKIE_NAME, sess.token, { maxAge: sess.maxAge, secure: isSecureCookie(req), sameSite: "Strict" }) },
    );
  }

  if (method === "POST" && subPath === "/auth/verify-mfa") {
    if (!checkRateLimit(`sa_mfa:${ip}`, 15, 300)) {
      return jsonRes({ detail: "Quá nhiều lần thử mã MFA. Vui lòng thử lại sau." }, 429);
    }
    const body = (await req.json().catch(() => ({}))) as { challenge_token?: string; code?: string };
    const ch = db
      .prepare("SELECT * FROM admin_mfa_challenges WHERE token_sha256 = ? AND used_at IS NULL")
      .get(sha256Hex(body.challenge_token || "")) as Record<string, unknown> | undefined;
    if (!ch || String(ch.expires_at) <= nowUtcIso()) {
      return jsonRes({ detail: "Phiên xác thực MFA đã hết hạn." }, 401);
    }
    const uid = String(ch.user_id);
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(uid) as Record<string, unknown> | undefined;
    if (!user || user.role !== "super_admin" || user.status !== "active") {
      return jsonRes({ detail: "Tài khoản quản trị không còn hợp lệ." }, 403);
    }
    const mfa = db.prepare("SELECT * FROM admin_mfa WHERE user_id = ? AND enabled = 1").get(uid) as Record<string, unknown> | undefined;
    if (!mfa) return jsonRes({ detail: "MFA chưa được kích hoạt." }, 400);

    const rawCode = String(body.code || "").trim();
    const res = verifyTotpCode(String(mfa.totp_secret), rawCode, mfa.last_used_step as number | null);
    let usedBackup = false;
    let remainingBackups: string[] = [];
    if (!res.ok) {
      try {
        const parsed = JSON.parse(String(mfa.backup_codes_json || "[]"));
        if (Array.isArray(parsed)) remainingBackups = parsed.map(String);
      } catch {
        remainingBackups = [];
      }
      const codeHash = sha256Hex(rawCode.toUpperCase());
      const matchIdx = remainingBackups.indexOf(codeHash);
      if (matchIdx >= 0) {
        usedBackup = true;
        remainingBackups.splice(matchIdx, 1);
      }
    }
    if (!res.ok && !usedBackup) {
      appendAuditLog(db, {
        actor_id: uid,
        actor_role: "SUPER_ADMIN",
        action: "superadmin_mfa_failed",
        target_type: "auth",
        target_id: uid,
        reason: "Mã xác thực TOTP/dự phòng không chính xác.",
        ip_address: ip,
        user_agent: ua,
      });
      return jsonRes({ detail: "Mã xác thực 6 số hoặc mã dự phòng không chính xác." }, 401);
    }
    const nowIso = nowUtcIso();
    db.prepare("UPDATE admin_mfa_challenges SET used_at = ? WHERE token_sha256 = ?").run(nowIso, String(ch.token_sha256));
    if (usedBackup) {
      db.prepare("UPDATE admin_mfa SET backup_codes_json = ?, updated_at = ? WHERE user_id = ?").run(JSON.stringify(remainingBackups), nowIso, uid);
    } else {
      db.prepare("UPDATE admin_mfa SET last_used_step = ?, updated_at = ? WHERE user_id = ?").run(res.step, nowIso, uid);
    }
    const sess = createAdminSession(uid, true, req);
    appendAuditLog(db, {
      actor_id: uid,
      actor_role: "SUPER_ADMIN",
      action: usedBackup ? "superadmin_mfa_backup_login" : "superadmin_mfa_login",
      target_type: "session",
      target_id: sess.session_id,
      reason: usedBackup ? "Đăng nhập Super Admin bằng mã dự phòng MFA." : "Hoàn tất xác thực 2 lớp TOTP.",
      ip_address: ip,
      user_agent: ua,
    });
    return jsonRes(
      {
        authenticated: true,
        csrf_token: sess.csrf_token,
        session_id: sess.session_id,
        admin: { id: uid, email: String(user.email), full_name: String(user.full_name), role: "SUPER_ADMIN", mfa_enabled: true, last_login_at: nowIso },
      },
      200,
      { "Set-Cookie": buildCookieHeader(SUPERADMIN_COOKIE_NAME, sess.token, { maxAge: sess.maxAge, secure: isSecureCookie(req), sameSite: "Strict" }) },
    );
  }

  // --- All routes below require authenticated SUPER_ADMIN + CSRF ---
  const guard = requireSuperAdmin(req);
  if (guard.err) return guard.err;
  const sa = guard.sa;

  if (method === "POST" && subPath === "/auth/logout") {
    db.prepare("UPDATE admin_sessions SET revoked_at = ? WHERE session_id = ?").run(nowUtcIso(), sa.session_id);
    appendAuditLog(db, { actor_id: sa.user_id, actor_role: "SUPER_ADMIN", action: "superadmin_logout", target_type: "session", target_id: sa.session_id, ip_address: ip });
    return jsonRes({ ok: true }, 200, { "Set-Cookie": buildCookieHeader(SUPERADMIN_COOKIE_NAME, "", { maxAge: 0, secure: isSecureCookie(req), sameSite: "Strict" }) });
  }

  if (method === "POST" && subPath === "/auth/mfa/setup") {
    const secret = generateTotpSecret();
    const uri = buildOtpauthUri(secret, sa.email);
    const nowIso = nowUtcIso();
    db.prepare(
      `INSERT INTO admin_mfa (user_id, totp_secret, enabled, backup_codes_json, last_used_step, verified_at, updated_at)
       VALUES (?, ?, 0, '[]', NULL, NULL, ?)
       ON CONFLICT(user_id) DO UPDATE SET totp_secret=excluded.totp_secret, enabled=0, updated_at=excluded.updated_at`,
    ).run(sa.user_id, secret, nowIso);
    return jsonRes({ secret, otpauth_uri: uri });
  }

  if (method === "POST" && subPath === "/auth/mfa/enable") {
    const body = (await req.json().catch(() => ({}))) as { code?: string };
    const mfa = db.prepare("SELECT * FROM admin_mfa WHERE user_id = ?").get(sa.user_id) as Record<string, unknown> | undefined;
    if (!mfa) return jsonRes({ detail: "Chưa khởi tạo bí mật MFA." }, 400);
    const check = verifyTotpCode(String(mfa.totp_secret), body.code || "", mfa.last_used_step as number | null);
    if (!check.ok) return jsonRes({ detail: "Mã xác thực 6 số không chính xác." }, 400);
    const plainCodes = Array.from({ length: 8 }, () => `${randomHex(2)}-${randomHex(2)}`);
    const nowIso = nowUtcIso();
    db.prepare("UPDATE admin_mfa SET enabled = 1, backup_codes_json = ?, last_used_step = ?, verified_at = ?, updated_at = ? WHERE user_id = ?").run(
      JSON.stringify(plainCodes.map((c) => sha256Hex(c))),
      check.step,
      nowIso,
      nowIso,
      sa.user_id,
    );
    appendAuditLog(db, { actor_id: sa.user_id, actor_role: "SUPER_ADMIN", action: "superadmin_mfa_enabled", target_type: "mfa", target_id: sa.user_id, ip_address: ip });
    return jsonRes({ ok: true, backup_codes: plainCodes });
  }

  if (method === "POST" && subPath === "/auth/mfa/disable") {
    const body = (await req.json().catch(() => ({}))) as { current_password?: string; code?: string };
    const u = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(sa.user_id) as { password_hash: string } | undefined;
    if (!u || !verifyPassword(body.current_password || "", u.password_hash)) return jsonRes({ detail: "Mật khẩu hiện tại không chính xác." }, 400);
    const mfa = db.prepare("SELECT * FROM admin_mfa WHERE user_id = ? AND enabled = 1").get(sa.user_id) as Record<string, unknown> | undefined;
    if (!mfa) return jsonRes({ detail: "MFA chưa được kích hoạt." }, 400);
    const check = verifyTotpCode(String(mfa.totp_secret), body.code || "", mfa.last_used_step as number | null);
    if (!check.ok) return jsonRes({ detail: "Mã TOTP không hợp lệ." }, 400);
    db.prepare("UPDATE admin_mfa SET enabled = 0, backup_codes_json = '[]', updated_at = ? WHERE user_id = ?").run(nowUtcIso(), sa.user_id);
    return jsonRes({ ok: true });
  }

  // --- OVERVIEW DASHBOARD ---
  if (method === "GET" && subPath === "/dashboard") {
    const today = nowUtcIso().slice(0, 10);
    const totalUsers = (db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }).c;
    const newToday = (db.prepare("SELECT COUNT(*) AS c FROM users WHERE substr(created_at,1,10)=?").get(today) as { c: number }).c;
    const activeUsers = (db.prepare("SELECT COUNT(*) AS c FROM users WHERE status='active'").get() as { c: number }).c;
    const lockedUsers = (db.prepare("SELECT COUNT(*) AS c FROM users WHERE status IN ('locked','disabled')").get() as { c: number }).c;
    const pendingUsers = (db.prepare("SELECT COUNT(*) AS c FROM users WHERE status='pending_approval' OR email_verified=0").get() as { c: number }).c;
    const totalOrgs = (db.prepare("SELECT COUNT(*) AS c FROM organizations").get() as { c: number }).c;
    const activeSubs = (db.prepare("SELECT COUNT(*) AS c FROM organization_subscriptions WHERE status IN ('active','trial')").get() as { c: number }).c;
    const mrr = (
      db
        .prepare("SELECT COALESCE(SUM(p.price_vnd),0) AS total FROM organization_subscriptions s JOIN subscription_plans p ON p.code=s.plan_code WHERE s.status='active'")
        .get() as { total: number }
    ).total;
    const allTx = db.prepare("SELECT result, amount_vnd FROM payment_events").all() as Array<{ result: string; amount_vnd: number }>;
    const successTx = allTx.filter((t) => t.result === "recorded").length;
    const failedTx = allTx.filter((t) => ["amount_mismatch", "unknown_reference", "request_closed"].includes(t.result)).length;
    const dupTx = allTx.filter((t) => t.result === "duplicate").length;
    const totalVal = allTx.filter((t) => t.result === "recorded").reduce((s, t) => s + Number(t.amount_vnd), 0);
    const secAlerts = (db.prepare("SELECT COUNT(*) AS c FROM security_events WHERE severity IN ('warning','danger')").get() as { c: number }).c;
    const auditTotal = (db.prepare("SELECT COUNT(*) AS c FROM audit_logs").get() as { c: number }).c;
    const recentAudits = db
      .prepare("SELECT event_id, actor_role, action, target_type, target_id, reason, ip_address, created_at FROM audit_logs ORDER BY id DESC LIMIT 8")
      .all();
    const planBreakdown = db
      .prepare(
        `SELECT p.code, p.name, p.price_vnd, COUNT(s.id) AS subscriber_count,
                COALESCE(SUM(CASE WHEN s.status='active' THEN p.price_vnd ELSE 0 END),0) AS revenue_vnd
         FROM subscription_plans p LEFT JOIN organization_subscriptions s ON s.plan_code=p.code
         GROUP BY p.code ORDER BY p.price_vnd ASC`,
      )
      .all();
    const rangeKey = url.searchParams.get("range_key") || "30d";
    const fromParam = url.searchParams.get("from_date") || "";
    const toParam = url.searchParams.get("to_date") || "";
    const rangeDaysMap: Record<string, number> = { "1d": 1, "7d": 7, "30d": 30, "90d": 90, month: 30, year: 30 };
    let numDays = rangeDaysMap[rangeKey] || 14;
    let endDateMs = Date.now();
    if (rangeKey === "custom" && /^\d{4}-\d{2}-\d{2}$/.test(fromParam) && /^\d{4}-\d{2}-\d{2}$/.test(toParam)) {
      const fMs = Date.parse(`${fromParam}T00:00:00Z`);
      const tMs = Date.parse(`${toParam}T00:00:00Z`);
      if (Number.isFinite(fMs) && Number.isFinite(tMs) && tMs >= fMs) {
        numDays = Math.min(90, Math.max(1, Math.round((tMs - fMs) / 86400_000) + 1));
        endDateMs = tMs;
      }
    }
    const timeline = Array.from({ length: numDays }, (_, idx) => {
      const d = new Date(endDateMs - (numDays - 1 - idx) * 86400 * 1000).toISOString().slice(0, 10);
      const nu = (db.prepare("SELECT COUNT(*) AS c FROM users WHERE substr(created_at,1,10)=?").get(d) as { c: number }).c;
      const lg = (db.prepare("SELECT COUNT(*) AS c FROM security_events WHERE event_type LIKE '%login%' AND substr(created_at,1,10)=?").get(d) as { c: number }).c;
      const txc = (db.prepare("SELECT COUNT(*) AS c FROM payment_events WHERE substr(created_at,1,10)=?").get(d) as { c: number }).c;
      const txv = (db.prepare("SELECT COALESCE(SUM(amount_vnd),0) AS v FROM payment_events WHERE result='recorded' AND substr(created_at,1,10)=?").get(d) as { v: number }).v;
      return { date: d, new_users: nu, new_orgs: 0, logins: lg, tx_count: txc, tx_value_vnd: Number(txv) };
    });

    const telemetry = getTelemetry();
    return jsonRes({
      range: { key: rangeKey, from: timeline[0].date, to: timeline[timeline.length - 1].date },
      updated_at: nowUtcIso(),
      kpis: {
        total_users: totalUsers,
        new_users_today: newToday,
        active_users: activeUsers,
        locked_users: lockedUsers,
        pending_users: pendingUsers,
        total_organizations: totalOrgs,
        total_transactions: allTx.length,
        total_transaction_value_vnd: totalVal,
        successful_transactions: successTx,
        failed_transactions: failedTx,
        duplicate_transactions: dupTx,
        platform_revenue_vnd: Number(mrr),
        active_subscriptions: activeSubs,
        security_alerts: secAlerts,
        audit_events_total: auditTotal,
        system_status: "healthy",
      },
      charts: {
        timeline,
        tx_outcomes: [
          { name: "Thành công", value: successTx, key: "success" },
          { name: "Thất bại / Lệch", value: failedTx, key: "failed" },
          { name: "Chặn trùng", value: dupTx, key: "duplicate" },
        ],
        plan_breakdown: planBreakdown,
      },
      recent_audits: recentAudits,
      telemetry,
    });
  }

  // --- USERS ---
  if (method === "GET" && subPath === "/users") {
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const role = url.searchParams.get("role") || "all";
    const status = url.searchParams.get("status") || "all";
    const verified = url.searchParams.get("verified") || "all";
    const sort = url.searchParams.get("sort") || "newest";
    const page = parseBoundedInt(url.searchParams.get("page"), 1, 1, 10_000);
    const pageSize = parseBoundedInt(url.searchParams.get("page_size"), 20, 5, 100);
    if (page === null || pageSize === null) {
      return jsonRes({ detail: "Tham số phân trang page/page_size phải là số nguyên dương." }, 422);
    }
    const where: string[] = ["1=1"];
    const params: Array<string | number> = [];
    if (q) {
      where.push("(LOWER(u.email) LIKE ? OR LOWER(u.full_name) LIKE ? OR LOWER(u.id) LIKE ?)");
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    if (role !== "all") {
      where.push("u.role = ?");
      params.push(role);
    }
    if (status !== "all") {
      where.push("u.status = ?");
      params.push(status);
    }
    if (verified === "verified") {
      where.push("u.email_verified = 1");
    } else if (verified === "unverified") {
      where.push("u.email_verified = 0");
    }
    const orderBy =
      sort === "oldest"
        ? "u.created_at ASC"
        : sort === "last_login"
          ? "COALESCE(u.last_login_at, '') DESC, u.created_at DESC"
          : sort === "name"
            ? "LOWER(u.full_name) ASC"
            : "u.created_at DESC";
    const whereSql = where.join(" AND ");
    const nowIso = nowUtcIso();
    const total = (db.prepare(`SELECT COUNT(*) AS c FROM users u WHERE ${whereSql}`).get(...params) as { c: number }).c;
    const rows = db
      .prepare(
        `SELECT u.id, u.email, u.email_verified, u.full_name, u.avatar_url, u.role, u.status, u.created_at, u.last_login_at,
                (SELECT o.name FROM organization_members om JOIN organizations o ON o.id=om.org_id WHERE om.user_id=u.id LIMIT 1) AS org_name,
                (SELECT o.plan_code FROM organization_members om JOIN organizations o ON o.id=om.org_id WHERE om.user_id=u.id LIMIT 1) AS plan_code,
                (SELECT b.bank_short_name FROM user_bank_accounts b WHERE b.user_id=u.id LIMIT 1) AS bank_short_name,
                (SELECT COUNT(*) FROM user_sessions s WHERE s.user_id=u.id AND s.revoked_at IS NULL AND s.expires_at > ?) AS active_sessions
         FROM users u WHERE ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      )
      .all(nowIso, ...params, pageSize, (page - 1) * pageSize);
    return jsonRes({
      users: rows,
      pagination: { page, page_size: pageSize, total, total_pages: Math.max(1, Math.ceil(total / pageSize)) },
    });
  }

  if (subSegments[0] === "users" && subSegments[1]) {
    const uid = subSegments[1];
    const action = subSegments[2];
    if (method === "GET" && !action) {
      const user = db.prepare("SELECT id, email, email_verified, full_name, avatar_url, role, status, created_at, updated_at, last_login_at FROM users WHERE id = ?").get(uid);
      if (!user) return jsonRes({ detail: "Không tìm thấy người dùng." }, 404);
      const sessions = db.prepare("SELECT session_id, auth_method, device_label, ip_address, created_at, last_active_at, expires_at, revoked_at FROM user_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 20").all(uid);
      const events = db.prepare("SELECT id, event_type, severity, description, ip_address, created_at FROM security_events WHERE user_id = ? ORDER BY id DESC LIMIT 30").all(uid);
      const providers = db.prepare("SELECT provider, provider_email, linked_at FROM auth_providers WHERE user_id = ?").all(uid);
      const bank = db.prepare("SELECT bank_short_name, account_number, account_name FROM user_bank_accounts WHERE user_id = ?").get(uid) as
        | { bank_short_name: string; account_number: string; account_name: string }
        | undefined;
      const bankMasked = bank
        ? {
            bank_short_name: bank.bank_short_name,
            account_name: bank.account_name,
            account_masked: bank.account_number.length > 4 ? `****${bank.account_number.slice(-4)}` : "****",
          }
        : null;
      return jsonRes({ user, sessions, security_events: events, providers, bank_account_masked: bankMasked });
    }
    if (method === "POST" && ["lock", "unlock", "soft-delete", "revoke-sessions", "require-verification"].includes(action || "")) {
      const body = (await req.json().catch(() => ({}))) as { reason?: string };
      const reason = String(body.reason || "").trim();
      if (reason.length < 3) return jsonRes({ detail: "Vui lòng nhập lý do thực hiện thao tác quản trị." }, 422);
      const target = db.prepare("SELECT id, role, status FROM users WHERE id = ?").get(uid) as { id: string; role: string; status: string } | undefined;
      if (!target) return jsonRes({ detail: "Không tìm thấy người dùng." }, 404);
      if (target.role === "super_admin" && (action === "lock" || action === "soft-delete")) {
        const activeSa = (db.prepare("SELECT COUNT(*) AS c FROM users WHERE role='super_admin' AND status='active'").get() as { c: number }).c;
        if (activeSa <= 1) return jsonRes({ detail: "Không được khóa hoặc xóa SUPER_ADMIN cuối cùng của hệ thống." }, 400);
      }
      const nowIso = nowUtcIso();
      if (action === "lock") {
        db.prepare("UPDATE users SET status='locked', updated_at=? WHERE id=?").run(nowIso, uid);
        db.prepare("UPDATE user_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").run(nowIso, uid);
      } else if (action === "unlock") {
        db.prepare("UPDATE users SET status='active', updated_at=? WHERE id=?").run(nowIso, uid);
      } else if (action === "soft-delete") {
        db.prepare("UPDATE users SET status='disabled', updated_at=? WHERE id=?").run(nowIso, uid);
        db.prepare("UPDATE user_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").run(nowIso, uid);
      } else if (action === "revoke-sessions") {
        db.prepare("UPDATE user_sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").run(nowIso, uid);
      } else if (action === "require-verification") {
        db.prepare("UPDATE users SET email_verified=0, updated_at=? WHERE id=?").run(nowIso, uid);
      }
      appendAuditLog(db, { actor_id: sa.user_id, actor_role: "SUPER_ADMIN", action: `user_${action}`, target_type: "user", target_id: uid, reason, ip_address: ip });
      return jsonRes({ ok: true, user_id: uid, action });
    }
    if (method === "PATCH" && action === "role") {
      const body = (await req.json().catch(() => ({}))) as { role?: string; reason?: string; current_password?: string };
      const newRole = String(body.role || "").trim();
      const reason = String(body.reason || "").trim();
      if (!["user", "accountant", "admin", "super_admin"].includes(newRole)) {
        return jsonRes({ detail: "Quyền không hợp lệ." }, 422);
      }
      if (reason.length < 3) return jsonRes({ detail: "Vui lòng nhập lý do đổi quyền." }, 422);
      const target = db.prepare("SELECT id, role, status FROM users WHERE id = ?").get(uid) as { id: string; role: string; status: string } | undefined;
      if (!target) return jsonRes({ detail: "Không tìm thấy người dùng." }, 404);
      if (target.role === "super_admin" && newRole !== "super_admin") {
        const activeSa = (db.prepare("SELECT COUNT(*) AS c FROM users WHERE role='super_admin' AND status='active'").get() as { c: number }).c;
        if (activeSa <= 1) return jsonRes({ detail: "Không được hạ quyền SUPER_ADMIN cuối cùng của hệ thống." }, 400);
      }
      if (newRole === "super_admin" && target.role !== "super_admin") {
        const actor = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(sa.user_id) as { password_hash: string } | undefined;
        if (!actor || !verifyPassword(body.current_password || "", actor.password_hash)) {
          return jsonRes({ detail: "Cần xác nhận lại mật khẩu Super Admin hiện tại khi cấp quyền SUPER_ADMIN." }, 403);
        }
      }
      db.prepare("UPDATE users SET role = ?, updated_at = ? WHERE id = ?").run(newRole, nowUtcIso(), uid);
      appendAuditLog(db, {
        actor_id: sa.user_id,
        actor_role: "SUPER_ADMIN",
        action: "user_role_changed",
        target_type: "user",
        target_id: uid,
        reason,
        ip_address: ip,
        metadata: { old_role: target.role, new_role: newRole },
      });
      return jsonRes({ ok: true, user_id: uid, role: newRole });
    }
    if (method === "POST" && action === "impersonate") {
      const body = (await req.json().catch(() => ({}))) as { reason?: string; duration_minutes?: unknown };
      const target = db.prepare("SELECT id, email, full_name, role, status FROM users WHERE id = ?").get(uid) as Record<string, unknown> | undefined;
      if (!target) return jsonRes({ detail: "Không tìm thấy người dùng." }, 404);
      if (target.role === "super_admin") return jsonRes({ detail: "Cấm impersonate tài khoản SUPER_ADMIN khác." }, 403);
      const rawDur = body.duration_minutes === undefined || body.duration_minutes === null ? 15 : body.duration_minutes;
      if (typeof rawDur !== "number" || !Number.isSafeInteger(rawDur) || rawDur < 5 || rawDur > 60) {
        return jsonRes({ detail: "Thời lượng phiên impersonation (duration_minutes) phải là số nguyên từ 5 đến 60 phút." }, 422);
      }
      const impId = `IMP-${randomHex(7)}`;
      const mins = rawDur;
      const nowIso = nowUtcIso();
      const expIso = new Date(Date.now() + mins * 60 * 1000).toISOString();
      db.prepare(
        "INSERT INTO impersonation_sessions (id, superadmin_id, target_user_id, reason, mode, started_at, expires_at, ended_at, ip_address) VALUES (?, ?, ?, ?, 'read_only', ?, ?, NULL, ?)",
      ).run(impId, sa.user_id, uid, String(body.reason || "Hỗ trợ kiểm tra giao diện"), nowIso, expIso, ip);
      appendAuditLog(db, { actor_id: sa.user_id, actor_role: "SUPER_ADMIN", action: "impersonation_started", target_type: "user", target_id: uid, reason: String(body.reason || ""), ip_address: ip });
      return jsonRes({ impersonation_id: impId, mode: "read_only", expires_at: expIso, target_user: target });
    }
  }

  if (subSegments[0] === "impersonation" && subSegments[1]) {
    const impId = subSegments[1];
    const imp = db.prepare("SELECT * FROM impersonation_sessions WHERE id=? AND superadmin_id=?").get(impId, sa.user_id) as Record<string, unknown> | undefined;
    if (!imp) return jsonRes({ detail: "Không tìm thấy phiên impersonation." }, 404);
    if (method === "GET" && subSegments[2] === "snapshot") {
      if (imp.ended_at || String(imp.expires_at) <= nowUtcIso()) {
        return jsonRes({ detail: "Phiên impersonation đã kết thúc hoặc hết hạn." }, 410);
      }
      const targetId = String(imp.target_user_id);
      const target = db.prepare("SELECT id, email, email_verified, full_name, avatar_url, role, status, created_at, last_login_at FROM users WHERE id=?").get(targetId);
      const bank = db.prepare("SELECT bank_short_name, account_number, account_name FROM user_bank_accounts WHERE user_id=?").get(targetId) as
        | { bank_short_name: string; account_number: string; account_name: string }
        | undefined;
      const bankMasked = bank
        ? {
            bank_short_name: bank.bank_short_name,
            account_name: bank.account_name,
            account_masked: bank.account_number.length > 4 ? `****${bank.account_number.slice(-4)}` : "****",
          }
        : null;
      const demoDayRow = db.prepare("SELECT value_json FROM platform_settings WHERE key='demo_day'").get() as { value_json?: string } | undefined;
      const activeDay =
        typeof demoDayRow?.value_json === "string" && /^"\d{4}-\d{2}-\d{2}"$/.test(demoDayRow.value_json)
          ? demoDayRow.value_json.slice(1, -1)
          : "2026-12-10";
      const cf = computeCashflowSnapshot(activeDay);
      return jsonRes({
        impersonation: imp,
        target_user: target,
        providers: db.prepare("SELECT provider, provider_email, linked_at FROM auth_providers WHERE user_id=?").all(targetId),
        bank_account_masked: bankMasked,
        recent_events: db.prepare("SELECT id, event_type, severity, description, created_at FROM security_events WHERE user_id=? ORDER BY id DESC LIMIT 10").all(targetId),
        workspace_readonly: { as_of: cf.as_of, balance_vnd: cf.balance_vnd, minimum_vnd: cf.minimum_vnd, invoices_count: cf.invoices.length, payables_count: cf.payables.length, promises_count: cf.promises.length },
      });
    }
    if (method === "POST" && subSegments[2] === "end") {
      db.prepare("UPDATE impersonation_sessions SET ended_at=? WHERE id=?").run(nowUtcIso(), impId);
      appendAuditLog(db, {
        actor_id: sa.user_id,
        actor_role: "SUPER_ADMIN",
        action: "impersonation_ended",
        target_type: "user",
        target_id: String(imp.target_user_id),
        reason: `Kết thúc phiên impersonation ${impId}`,
        ip_address: ip,
      });
      return jsonRes({ ok: true });
    }
  }

  // --- ORGANIZATIONS ---
  if (method === "GET" && subPath === "/organizations") {
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const status = url.searchParams.get("status") || "all";
    const where: string[] = ["1=1"];
    const params: Array<string | number> = [];
    if (q) {
      where.push("(LOWER(o.name) LIKE ? OR LOWER(o.id) LIKE ? OR LOWER(o.slug) LIKE ?)");
      params.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    if (status !== "all") {
      where.push("o.status = ?");
      params.push(status);
    }
    const rows = db
      .prepare(
        `SELECT o.*, u.full_name AS owner_name, u.email AS owner_email,
                (SELECT COUNT(*) FROM organization_members om WHERE om.org_id=o.id) AS member_count,
                (SELECT s.status FROM organization_subscriptions s WHERE s.org_id=o.id ORDER BY s.created_at DESC LIMIT 1) AS subscription_status,
                (SELECT s.expires_at FROM organization_subscriptions s WHERE s.org_id=o.id ORDER BY s.created_at DESC LIMIT 1) AS subscription_expires_at
         FROM organizations o LEFT JOIN users u ON u.id=o.owner_user_id WHERE ${where.join(" AND ")} ORDER BY o.created_at DESC`,
      )
      .all(...params);
    return jsonRes({ organizations: rows });
  }

  if (method === "POST" && subPath === "/organizations") {
    const body = (await req.json().catch(() => ({}))) as { name?: string; plan_code?: string; reason?: string; owner_user_id?: string | null };
    const orgId = `ORG-${randomHex(6)}`;
    const nowIso = nowUtcIso();
    const plan = body.plan_code || "starter";
    const planExists = db.prepare("SELECT code FROM subscription_plans WHERE code = ?").get(plan);
    if (!planExists) return jsonRes({ detail: "Gói dịch vụ không tồn tại." }, 404);
    db.prepare("INSERT INTO organizations (id, name, slug, owner_user_id, plan_code, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)").run(
      orgId,
      String(body.name || "Tổ chức mới").trim(),
      `org-${randomHex(4).toLowerCase()}`,
      body.owner_user_id || null,
      plan,
      nowIso,
      nowIso,
    );
    db.prepare("INSERT INTO organization_subscriptions (id, org_id, plan_code, status, started_at, expires_at, auto_renew, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?, 1, ?, ?)").run(
      `SUB-${randomHex(6)}`,
      orgId,
      plan,
      nowIso,
      new Date(Date.now() + 30 * 86400 * 1000).toISOString(),
      nowIso,
      nowIso,
    );
    appendAuditLog(db, { actor_id: sa.user_id, actor_role: "SUPER_ADMIN", action: "organization_created", target_type: "organization", target_id: orgId, reason: body.reason || "", ip_address: ip });
    return jsonRes({ ok: true, organization: db.prepare("SELECT * FROM organizations WHERE id=?").get(orgId) }, 201);
  }

  if (method === "POST" && subSegments[0] === "organizations" && subSegments[1] && subSegments[2] === "status") {
    const orgId = subSegments[1];
    const nextStatus = url.searchParams.get("status") || "";
    if (!["active", "suspended"].includes(nextStatus)) {
      return jsonRes({ detail: "Trạng thái tổ chức phải là 'active' hoặc 'suspended'." }, 422);
    }
    const body = (await req.json().catch(() => ({}))) as { reason?: string };
    const reason = String(body.reason || "").trim();
    if (reason.length < 3) return jsonRes({ detail: "Vui lòng nhập lý do thực hiện." }, 422);
    const org = db.prepare("SELECT id FROM organizations WHERE id = ?").get(orgId);
    if (!org) return jsonRes({ detail: "Không tìm thấy tổ chức." }, 404);
    db.prepare("UPDATE organizations SET status = ?, updated_at = ? WHERE id = ?").run(nextStatus, nowUtcIso(), orgId);
    appendAuditLog(db, {
      actor_id: sa.user_id,
      actor_role: "SUPER_ADMIN",
      action: `organization_${nextStatus}`,
      target_type: "organization",
      target_id: orgId,
      reason,
      ip_address: ip,
    });
    return jsonRes({ ok: true, org_id: orgId, status: nextStatus });
  }

  // --- TRANSACTIONS & PAYMENTS ---
  if (method === "GET" && (subPath === "/transactions" || subPath === "/payments")) {
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const resFilter = url.searchParams.get("result") || "all";
    const allEvents = db.prepare("SELECT * FROM payment_events ORDER BY created_at DESC LIMIT 200").all() as Array<Record<string, unknown>>;
    const events = allEvents.filter((e) => {
      if (resFilter !== "all" && String(e.result) !== resFilter) return false;
      if (q) {
        const hay = `${e.transaction_id || ""} ${e.reference || ""} ${e.invoice_id || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const requests = db.prepare("SELECT * FROM payment_requests ORDER BY created_at DESC LIMIT 200").all() as Array<Record<string, unknown>>;
    const bills = db.prepare("SELECT * FROM bills ORDER BY created_at DESC LIMIT 200").all();
    const bankCount = (db.prepare("SELECT COUNT(*) AS c FROM user_bank_accounts").get() as { c: number }).c;
    const cbLogs = db.prepare("SELECT * FROM vietqr_callback_logs ORDER BY id DESC LIMIT 100").all();
    const anomalies = allEvents.filter((e) => ["amount_mismatch", "unknown_reference", "duplicate"].includes(String(e.result)));
    return jsonRes({
      summary: {
        total_events: allEvents.length,
        recorded_count: allEvents.filter((e) => e.result === "recorded").length,
        recorded_value_vnd: allEvents.filter((e) => e.result === "recorded").reduce((s, e) => s + Number(e.amount_vnd), 0),
        anomaly_count: anomalies.length,
        pending_qr_count: requests.filter((r) => r.status === "pending").length,
        needs_review_qr_count: requests.filter((r) => r.status === "needs_review" || r.status === "needs_reconciliation").length,
        paid_qr_count: requests.filter((r) => r.status === "paid").length,
        configured_vietqr_accounts: bankCount,
      },
      vietqr_callback: getPublicVietQrCallbackStatus(),
      vietqr_callback_logs: cbLogs,
      payment_events: events,
      payment_requests: requests,
      bills,
    });
  }

  // --- SUBSCRIPTIONS ---
  if (method === "GET" && subPath === "/subscriptions") {
    const plans = (db.prepare("SELECT * FROM subscription_plans ORDER BY price_vnd ASC").all() as Array<Record<string, unknown>>).map((p) => ({
      ...p,
      features: JSON.parse(String(p.features_json || "[]")),
      is_active: Boolean(p.is_active),
    }));
    const subs = db
      .prepare(
        `SELECT s.*, o.name AS org_name, p.name AS plan_name, p.price_vnd
         FROM organization_subscriptions s JOIN organizations o ON o.id=s.org_id JOIN subscription_plans p ON p.code=s.plan_code
         ORDER BY s.created_at DESC LIMIT 200`,
      )
      .all();
    const priceHistory = db.prepare("SELECT * FROM subscription_price_history ORDER BY id DESC LIMIT 50").all();
    return jsonRes({ plans, subscriptions: subs, price_history: priceHistory });
  }

  if (method === "POST" && subPath === "/subscriptions/plans") {
    const body = (await req.json().catch(() => ({}))) as {
      code?: string;
      name?: string;
      price_vnd?: number;
      billing_cycle?: string;
      features?: string[];
      reason?: string;
    };
    const code = String(body.code || "").trim().toLowerCase();
    const name = String(body.name || "").trim();
    const price = body.price_vnd;
    const cycle = ["monthly", "quarterly", "yearly"].includes(String(body.billing_cycle || "monthly"))
      ? String(body.billing_cycle || "monthly")
      : "monthly";
    const reason = String(body.reason || "").trim();
    if (!/^[a-z0-9_-]{2,40}$/.test(code) || name.length < 2 || typeof price !== "number" || !Number.isSafeInteger(price) || price < 0 || reason.length < 3) {
      return jsonRes({ detail: "Thông tin gói dịch vụ không hợp lệ." }, 422);
    }
    if (db.prepare("SELECT code FROM subscription_plans WHERE code = ?").get(code)) {
      return jsonRes({ detail: "Mã gói dịch vụ đã tồn tại." }, 409);
    }
    const nowIso = nowUtcIso();
    const feats = Array.isArray(body.features) ? body.features.map(String).slice(0, 20) : [];
    db.prepare(
      "INSERT INTO subscription_plans (code, name, price_vnd, billing_cycle, features_json, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)",
    ).run(code, name, price, cycle, JSON.stringify(feats), nowIso, nowIso);
    appendAuditLog(db, { actor_id: sa.user_id, actor_role: "SUPER_ADMIN", action: "subscription_plan_created", target_type: "subscription_plan", target_id: code, reason, ip_address: ip });
    return jsonRes({ ok: true, plan: db.prepare("SELECT * FROM subscription_plans WHERE code = ?").get(code) }, 201);
  }

  if (method === "PATCH" && subSegments[0] === "subscriptions" && subSegments[1] === "plans" && subSegments[2]) {
    const code = subSegments[2].trim().toLowerCase();
    const existing = db.prepare("SELECT * FROM subscription_plans WHERE code = ?").get(code) as Record<string, unknown> | undefined;
    if (!existing) return jsonRes({ detail: "Không tìm thấy gói dịch vụ." }, 404);
    const body = (await req.json().catch(() => ({}))) as { name?: string; price_vnd?: number; is_active?: boolean; features?: string[]; reason?: string };
    const reason = String(body.reason || "").trim();
    if (reason.length < 3) return jsonRes({ detail: "Vui lòng nhập lý do cập nhật gói." }, 422);
    const nextName = typeof body.name === "string" && body.name.trim().length >= 2 ? body.name.trim() : String(existing.name);
    const nextPrice =
      typeof body.price_vnd === "number" && Number.isSafeInteger(body.price_vnd) && body.price_vnd >= 0
        ? body.price_vnd
        : Number(existing.price_vnd);
    const nextActive = typeof body.is_active === "boolean" ? (body.is_active ? 1 : 0) : Number(existing.is_active);
    const nextFeatures = Array.isArray(body.features) ? JSON.stringify(body.features.map(String).slice(0, 20)) : String(existing.features_json || "[]");
    const nowIso = nowUtcIso();
    db.prepare("UPDATE subscription_plans SET name=?, price_vnd=?, is_active=?, features_json=?, updated_at=? WHERE code=?").run(
      nextName,
      nextPrice,
      nextActive,
      nextFeatures,
      nowIso,
      code,
    );
    if (nextPrice !== Number(existing.price_vnd)) {
      db.prepare(
        "INSERT INTO subscription_price_history (plan_code, old_price_vnd, new_price_vnd, changed_by, reason, changed_at) VALUES (?, ?, ?, ?, ?, ?)",
      ).run(code, Number(existing.price_vnd), nextPrice, sa.user_id, reason, nowIso);
    }
    appendAuditLog(db, { actor_id: sa.user_id, actor_role: "SUPER_ADMIN", action: "subscription_plan_updated", target_type: "subscription_plan", target_id: code, reason, ip_address: ip });
    return jsonRes({ ok: true, plan: db.prepare("SELECT * FROM subscription_plans WHERE code = ?").get(code) });
  }

  if (method === "POST" && subPath === "/subscriptions/assign") {
    const body = (await req.json().catch(() => ({}))) as { org_id?: string; plan_code?: string; duration_days?: number; reason?: string };
    const orgId = String(body.org_id || "").trim();
    const planCode = String(body.plan_code || "").trim().toLowerCase();
    const days = body.duration_days === undefined ? 30 : body.duration_days;
    const reason = String(body.reason || "").trim();
    if (!orgId || !planCode || typeof days !== "number" || !Number.isSafeInteger(days) || days < 1 || days > 1095 || reason.length < 3) {
      return jsonRes({ detail: "Thông tin gán gói dịch vụ không hợp lệ." }, 422);
    }
    if (!db.prepare("SELECT id FROM organizations WHERE id = ?").get(orgId)) return jsonRes({ detail: "Không tìm thấy tổ chức." }, 404);
    if (!db.prepare("SELECT code FROM subscription_plans WHERE code = ?").get(planCode)) return jsonRes({ detail: "Không tìm thấy gói dịch vụ." }, 404);
    const nowIso = nowUtcIso();
    const expIso = new Date(Date.now() + days * 86400 * 1000).toISOString();
    const subId = `SUB-${randomHex(6)}`;
    db.prepare("UPDATE organization_subscriptions SET status = 'superseded', updated_at = ? WHERE org_id = ? AND status = 'active'").run(nowIso, orgId);
    db.prepare(
      "INSERT INTO organization_subscriptions (id, org_id, plan_code, status, started_at, expires_at, auto_renew, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?, 1, ?, ?)",
    ).run(subId, orgId, planCode, nowIso, expIso, nowIso, nowIso);
    db.prepare("UPDATE organizations SET plan_code = ?, updated_at = ? WHERE id = ?").run(planCode, nowIso, orgId);
    appendAuditLog(db, { actor_id: sa.user_id, actor_role: "SUPER_ADMIN", action: "subscription_assigned", target_type: "organization", target_id: orgId, reason, ip_address: ip, metadata: { plan_code: planCode, duration_days: days } });
    return jsonRes({ ok: true, subscription_id: subId, org_id: orgId, plan_code: planCode, expires_at: expIso }, 201);
  }

  // --- SECURITY ---
  if (method === "GET" && subPath === "/security") {
    const nowIso = nowUtcIso();
    const events = db
      .prepare(
        `SELECT e.*, u.email AS email
         FROM security_events e LEFT JOIN users u ON u.id = e.user_id
         ORDER BY e.id DESC LIMIT 50`,
      )
      .all();
    const rawSessions = db
      .prepare(
        "SELECT s.session_id, s.user_id, u.email, s.device_label, s.ip_address, s.mfa_verified, s.created_at, s.last_active_at, s.expires_at, s.revoked_at FROM admin_sessions s JOIN users u ON u.id=s.user_id ORDER BY s.created_at DESC LIMIT 30",
      )
      .all() as Array<Record<string, unknown>>;
    const adminSessions = rawSessions.map((r) => ({
      ...r,
      mfa_verified: Boolean(r.mfa_verified),
      is_current: r.session_id === sa.session_id,
      status: r.revoked_at ? "revoked" : String(r.expires_at) <= nowIso ? "expired" : "active",
    }));
    return jsonRes({
      security_events: events,
      recent_events: events,
      admin_sessions: adminSessions,
      blocked_ips: db.prepare("SELECT * FROM blocked_ips ORDER BY created_at DESC LIMIT 50").all(),
      mfa_enabled: sa.mfa_enabled,
    });
  }

  if (method === "DELETE" && subSegments[0] === "security" && subSegments[1] === "admin-sessions" && subSegments[2]) {
    const targetSid = subSegments[2];
    const nowIso = nowUtcIso();
    const res = db.prepare("UPDATE admin_sessions SET revoked_at = ? WHERE session_id = ? AND revoked_at IS NULL").run(nowIso, targetSid);
    appendAuditLog(db, { actor_id: sa.user_id, actor_role: "SUPER_ADMIN", action: "admin_session_revoked", target_type: "session", target_id: targetSid, ip_address: ip });
    const selfRevoked = targetSid === sa.session_id;
    const headers: Record<string, string> = {};
    if (selfRevoked) {
      headers["Set-Cookie"] = buildCookieHeader(SUPERADMIN_COOKIE_NAME, "", { maxAge: 0, secure: isSecureCookie(req), sameSite: "Strict" });
    }
    return jsonRes({ ok: true, revoked: Number(res.changes || 0) > 0, revoked_self: selfRevoked }, 200, headers);
  }

  if (method === "POST" && subPath === "/security/blocked-ips") {
    const body = (await req.json().catch(() => ({}))) as { ip_address?: string; reason?: string; hours?: number | null };
    const targetIp = String(body.ip_address || "").trim().slice(0, 64);
    const reason = String(body.reason || "").trim();
    const hours = body.hours === undefined || body.hours === null ? 24 : body.hours;
    if (targetIp.length < 3 || reason.length < 3 || typeof hours !== "number" || !Number.isSafeInteger(hours) || hours < 1 || hours > 8760) {
      return jsonRes({ detail: "Địa chỉ IP, lý do và thời gian chặn không hợp lệ." }, 422);
    }
    const nowIso = nowUtcIso();
    const expIso = new Date(Date.now() + hours * 3600 * 1000).toISOString();
    db.prepare(
      `INSERT INTO blocked_ips (ip_address, reason, blocked_by, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(ip_address) DO UPDATE SET reason=excluded.reason, blocked_by=excluded.blocked_by, expires_at=excluded.expires_at`,
    ).run(targetIp, reason, sa.user_id, expIso, nowIso);
    appendAuditLog(db, { actor_id: sa.user_id, actor_role: "SUPER_ADMIN", action: "ip_blocked", target_type: "ip", target_id: targetIp, reason, ip_address: ip });
    return jsonRes({ ok: true, ip_address: targetIp, expires_at: expIso }, 201);
  }

  if (method === "DELETE" && subSegments[0] === "security" && subSegments[1] === "blocked-ips" && subSegments[2]) {
    const targetIp = decodeURIComponent(subSegments[2]);
    const res = db.prepare("DELETE FROM blocked_ips WHERE ip_address = ?").run(targetIp);
    appendAuditLog(db, { actor_id: sa.user_id, actor_role: "SUPER_ADMIN", action: "ip_unblocked", target_type: "ip", target_id: targetIp, ip_address: ip });
    return jsonRes({ ok: true, removed: Number(res.changes || 0) > 0 });
  }

  // --- AUDIT LOGS ---
  if (subSegments[0] === "audit-logs") {
    if (method === "DELETE" || method === "PATCH") {
      return jsonRes({ detail: "Audit Log là bản ghi bất biến (append-only) và không được phép chỉnh sửa hoặc xóa." }, 403);
    }
    const page = parseBoundedInt(url.searchParams.get("page"), 1, 1, 10_000);
    const pageSize = parseBoundedInt(url.searchParams.get("page_size"), 25, 5, 100);
    if (page === null || pageSize === null) {
      return jsonRes({ detail: "Tham số phân trang page/page_size phải là số nguyên dương." }, 422);
    }
    const actionFilter = (url.searchParams.get("action") || "").trim();
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const where: string[] = ["1=1"];
    const params: Array<string | number> = [];
    if (actionFilter && actionFilter !== "all") {
      where.push("a.action = ?");
      params.push(actionFilter);
    }
    if (q) {
      where.push("(LOWER(a.action) LIKE ? OR LOWER(COALESCE(a.target_id,'')) LIKE ? OR LOWER(COALESCE(a.reason,'')) LIKE ? OR LOWER(COALESCE(u.email,'')) LIKE ?)");
      params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    }
    const whereSql = where.join(" AND ");
    const total = (
      db.prepare(`SELECT COUNT(*) AS c FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id WHERE ${whereSql}`).get(...params) as { c: number }
    ).c;
    const logs = db
      .prepare(
        `SELECT a.*, u.email AS actor_email, u.full_name AS actor_name
         FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id
         WHERE ${whereSql} ORDER BY a.id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, pageSize, (page - 1) * pageSize);
    const actions = (db.prepare("SELECT DISTINCT action FROM audit_logs ORDER BY action ASC").all() as Array<{ action: string }>).map((r) => r.action);
    return jsonRes({
      logs,
      chain_integrity: verifyAuditChain(db),
      available_actions: actions,
      pagination: { page, page_size: pageSize, total, total_pages: Math.max(1, Math.ceil(total / pageSize)) },
    });
  }

  // --- SYSTEM HEALTH ---
  if (method === "GET" && subPath === "/system") {
    const dbFile = getDbPath();
    const sizeKb = fs.existsSync(dbFile) ? Number((fs.statSync(dbFile).size / 1024).toFixed(1)) : 0;
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>
    ).map((t) => ({ table: t.name, rows: Number((db.prepare(`SELECT COUNT(*) AS c FROM "${t.name}"`).get() as { c: number }).c) }));
    const google = getPublicGoogleStatus();
    const vqrCb = getPublicVietQrCallbackStatus();
    const telemetry = getTelemetry();
    return jsonRes({
      checked_at: nowUtcIso(),
      telemetry,
      database: { engine: `Node.js ${process.version} SQLite`, path: path.basename(dbFile), size_kb: sizeKb, table_count: tables.length, tables },
      audit_chain: verifyAuditChain(db),
      services: [
        { name: "Next.js + Node.js API Engine", status: "operational", detail: `Node ${process.version} · Uptime ${telemetry.uptime_seconds}s` },
        { name: "Database SQLite (node:sqlite)", status: "operational", detail: `${tables.length} bảng · ${sizeKb} KB` },
        { name: "Enterprise Auth & Sessions", status: "operational", detail: "HttpOnly Cookie + CSRF + TOTP MFA" },
        { name: "Google OAuth 2.0", status: google.configured ? "operational" : "needs_config", detail: google.configured ? "Sẵn sàng RS256 JWKS" : `Thiếu ${google.missing_env.join(", ")}` },
        { name: "VietQR NAPAS 247", status: "operational", detail: "EMVCo Standard + img.vietqr.io" },
        { name: "VietQR.vn Transaction Sync Callback", status: vqrCb.callback_configured ? "operational" : "needs_config", detail: vqrCb.callback_configured ? `Đã nhận ${vqrCb.total_callbacks_received} callback` : "Thiếu VIETQR_CALLBACK_USERNAME/PASSWORD" },
        { name: "AI Decision Engine", status: "operational", detail: `Provider: ${env("AI_PROVIDER", "gemini")}` },
      ],
    });
  }

  // --- ADMINS & SETTINGS ---
  if (method === "GET" && subPath === "/admins") {
    const nowIso = nowUtcIso();
    const rawAdmins = db
      .prepare(
        `SELECT u.id, u.email, u.full_name, u.role, u.status, u.created_at, u.last_login_at,
                COALESCE(m.enabled, 0) AS mfa_enabled, m.verified_at AS mfa_verified_at,
                (SELECT COUNT(*) FROM admin_sessions s WHERE s.user_id=u.id AND s.revoked_at IS NULL AND s.expires_at > ?) AS active_admin_sessions
         FROM users u LEFT JOIN admin_mfa m ON m.user_id=u.id WHERE u.role IN ('super_admin','admin') ORDER BY u.created_at ASC`,
      )
      .all(nowIso) as Array<Record<string, unknown>>;
    const admins: Array<Record<string, unknown>> = rawAdmins.map((a) => ({
      ...a,
      mfa_enabled: Boolean(a.mfa_enabled),
      is_self: String(a.id) === sa.user_id,
    }));
    const activeSuperadminCount = admins.filter((a) => a.role === "super_admin" && a.status === "active").length;
    const invitations = db.prepare("SELECT id, email, target_role, invited_by, reason, status, expires_at, created_at FROM admin_invitations ORDER BY created_at DESC LIMIT 30").all();
    return jsonRes({ admins, invitations, active_superadmin_count: activeSuperadminCount });
  }

  if (method === "POST" && subPath === "/admins/invite") {
    const body = (await req.json().catch(() => ({}))) as { email?: string; target_role?: string; reason?: string; current_password?: string };
    const email = normalizeEmail(body.email || "");
    const targetRole = body.target_role === "super_admin" ? "super_admin" : "admin";
    const reason = String(body.reason || "").trim();
    if (!isValidEmail(email) || reason.length < 3) {
      return jsonRes({ detail: "Email mời quản trị và lý do không hợp lệ." }, 422);
    }
    const actor = db.prepare("SELECT password_hash FROM users WHERE id = ?").get(sa.user_id) as { password_hash: string } | undefined;
    if (!actor || !verifyPassword(body.current_password || "", actor.password_hash)) {
      return jsonRes({ detail: "Mật khẩu xác nhận không chính xác." }, 403);
    }
    const invId = `INVADM-${randomHex(6)}`;
    const rawTok = randomToken(24);
    const nowIso = nowUtcIso();
    const expIso = new Date(Date.now() + 7 * 86400 * 1000).toISOString();
    db.prepare(
      "INSERT INTO admin_invitations (id, email, target_role, token_sha256, invited_by, reason, status, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)",
    ).run(invId, email, targetRole, sha256Hex(rawTok), sa.user_id, reason, expIso, nowIso);
    appendAuditLog(db, { actor_id: sa.user_id, actor_role: "SUPER_ADMIN", action: "admin_invited", target_type: "admin_invitation", target_id: invId, reason, ip_address: ip, metadata: { email, target_role: targetRole } });
    return jsonRes({ ok: true, invitation: { id: invId, email, target_role: targetRole, status: "pending", expires_at: expIso } }, 201);
  }

  if (method === "DELETE" && subSegments[0] === "admins" && subSegments[1] === "invitations" && subSegments[2]) {
    const invId = subSegments[2];
    const res = db.prepare("UPDATE admin_invitations SET status = 'revoked' WHERE id = ? AND status = 'pending'").run(invId);
    if (!res.changes) return jsonRes({ detail: "Không tìm thấy lời mời đang chờ." }, 404);
    appendAuditLog(db, { actor_id: sa.user_id, actor_role: "SUPER_ADMIN", action: "admin_invitation_revoked", target_type: "admin_invitation", target_id: invId, ip_address: ip });
    return jsonRes({ ok: true, id: invId });
  }

  if (method === "GET" && subPath === "/settings") {
    const defaults: Record<string, unknown> = {
      platform_name: "CashFlow Guard AI",
      require_signup_approval: false,
      enforce_superadmin_mfa: false,
      maintenance_mode: false,
      session_timeout_hours: 8,
    };
    const rows = db.prepare("SELECT key, value_json FROM platform_settings").all() as Array<{ key: string; value_json: string }>;
    for (const r of rows) {
      try {
        defaults[r.key] = JSON.parse(r.value_json);
      } catch {
        // ignore
      }
    }
    const vqrStatus = getPublicVietQrCallbackStatus();
    return jsonRes({
      settings: defaults,
      integrations: {
        google_oauth: getPublicGoogleStatus(),
        vietqr: {
          ...vqrStatus,
          partner_configured: vqrStatus.partner_api_configured,
          api_base: vqrStatus.partner_api_base,
        },
        zalo: { configured: Boolean(env("ZALO_APP_ID")), app_id: env("ZALO_APP_ID") || null },
        ai: { mode: env("AI02_MODE", "local"), provider: env("AI_PROVIDER", "gemini") },
        email_smtp_configured: Boolean(env("SMTP_HOST")),
      },
    });
  }

  if (method === "PUT" && subPath === "/settings") {
    const body = (await req.json().catch(() => ({}))) as { settings?: Record<string, unknown>; reason?: string };
    const allowed = new Set(["platform_name", "require_signup_approval", "enforce_superadmin_mfa", "maintenance_mode", "session_timeout_hours"]);
    const nowIso = nowUtcIso();
    const updated: string[] = [];
    for (const [k, v] of Object.entries(body.settings || {})) {
      if (!allowed.has(k)) continue;
      db.prepare("INSERT OR REPLACE INTO platform_settings (key, value_json, updated_by, updated_at) VALUES (?, ?, ?, ?)").run(k, JSON.stringify(v), sa.user_id, nowIso);
      updated.push(k);
    }
    appendAuditLog(db, { actor_id: sa.user_id, actor_role: "SUPER_ADMIN", action: "platform_settings_updated", target_type: "platform_settings", target_id: updated.join(","), reason: body.reason || "", ip_address: ip });
    return jsonRes({ ok: true, updated_keys: updated });
  }

  return jsonRes({ detail: `Không tìm thấy endpoint quản trị ${method} /api/superadmin${subPath}` }, 404);
}
