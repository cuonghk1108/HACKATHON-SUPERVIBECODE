/**
 * Native Node.js v24/v25 SQLite Database & Cryptographic Core for CashFlow Guard AI.
 *
 * Uses built-in `node:sqlite` (DatabaseSync) + `node:crypto` — zero native addons,
 * zero Python runtime required on Node.js hosting panels (Phusion Passenger / LiteSpeed / cPanel).
 * Uses identical table schemas and scrypt password hashes (`scrypt$16384$8$1$...`) as FastAPI.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const USER_COOKIE_NAME = "cfg_session";
export const SUPERADMIN_COOKIE_NAME = "cfg_sa_session";
export const SESSION_SHORT_HOURS = 24;
export const SESSION_REMEMBER_DAYS = 14;
export const ADMIN_SESSION_HOURS = 8;

let _envLoaded = false;
let _db: DatabaseSync | null = null;
const _startedAtMs = Date.now();
let _totalRequests = 0;
let _totalErrors = 0;
const _latencies: number[] = [];
const _rateBuckets = new Map<string, number[]>();

export function checkRateLimit(bucketKey: string, limit: number, windowSeconds: number): boolean {
  const now = Date.now();
  const cutoff = now - windowSeconds * 1000;
  const arr = (_rateBuckets.get(bucketKey) || []).filter((ts) => ts >= cutoff);
  if (arr.length >= limit) {
    _rateBuckets.set(bucketKey, arr);
    return false;
  }
  arr.push(now);
  _rateBuckets.set(bucketKey, arr);
  if (_rateBuckets.size > 5000) {
    for (const [k, v] of _rateBuckets.entries()) {
      if (!v.length || v[v.length - 1] < cutoff) _rateBuckets.delete(k);
    }
  }
  return true;
}

export function parseBoundedInt(raw: string | null | undefined, fallback: number, min: number, max: number): number | null {
  if (raw === null || raw === undefined || raw.trim() === "") return fallback;
  if (!/^-?\d+$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  if (!Number.isSafeInteger(n)) return null;
  return Math.min(max, Math.max(min, n));
}

export function loadBackendEnvOnce(): void {
  if (_envLoaded) return;
  _envLoaded = true;
  const envFiles = [
    path.join(process.cwd(), ".env"),
    path.join(process.cwd(), "backend", ".env"),
  ];
  for (const envFile of envFiles) {
    try {
      if (!fs.existsSync(/*turbopackIgnore: true*/ envFile)) continue;
      const raw = fs.readFileSync(/*turbopackIgnore: true*/ envFile, "utf8");
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const idx = trimmed.indexOf("=");
        if (idx <= 0) continue;
        const key = trimmed.slice(0, idx).trim();
        let val = trimmed.slice(idx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (process.env[key] === undefined || process.env[key] === "") {
          process.env[key] = val;
        }
      }
    } catch {
      // ignore read errors on read-only paths
    }
  }
}

export function env(key: string, fallback = ""): string {
  loadBackendEnvOnce();
  return (process.env[key] ?? fallback).trim();
}

export function recordMetric(status: number, durationMs: number): void {
  _totalRequests += 1;
  if (status >= 500) _totalErrors += 1;
  _latencies.push(durationMs);
  if (_latencies.length > 300) _latencies.shift();
}

export function getTelemetry() {
  const avg = _latencies.length ? _latencies.reduce((a, b) => a + b, 0) / _latencies.length : 0;
  const sorted = [..._latencies].sort((a, b) => a - b);
  const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
  const uptimeSec = Math.max(1, Math.floor((Date.now() - _startedAtMs) / 1000));
  const memMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1));
  return {
    uptime_seconds: uptimeSec,
    total_requests: _totalRequests,
    requests_per_minute: Number(((_totalRequests / uptimeSec) * 60).toFixed(1)),
    requests_last_5m: _latencies.length,
    error_count: _totalErrors,
    server_errors_last_5m: _totalErrors,
    error_rate_pct: _totalRequests ? Number(((_totalErrors / _totalRequests) * 100).toFixed(2)) : 0,
    avg_latency_ms: Number(avg.toFixed(1)),
    p95_latency_ms: Number(p95.toFixed(1)),
    memory_mb: memMb,
    process_memory_mb: memMb,
  };
}

export function nowUtcIso(): string {
  return new Date().toISOString();
}

export function nowVnIso(): string {
  const d = new Date(Date.now() + 7 * 3600 * 1000);
  return d.toISOString().replace("Z", "+07:00");
}

export function sha256Hex(v: string): string {
  return crypto.createHash("sha256").update(v, "utf8").digest("hex");
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function randomHex(bytes = 8): string {
  return crypto.randomBytes(bytes).toString("hex").toUpperCase();
}

export function normalizeEmail(email: string): string {
  return String(email || "").trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(normalizeEmail(email));
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString("hex")}$${derived.toString("hex")}`;
}

export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!password || !storedHash) return false;
  const parts = storedHash.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  try {
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = Buffer.from(parts[4], "hex");
    const expected = Buffer.from(parts[5], "hex");
    const actual = crypto.scryptSync(password, salt, expected.length, { N, r, p });
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function validatePasswordStrength(password: string, minLen = 8): string | null {
  if (!password || password.length < minLen) return `Mật khẩu phải có ít nhất ${minLen} ký tự.`;
  if (password.length > 128) return "Mật khẩu không được vượt quá 128 ký tự.";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return "Mật khẩu phải bao gồm cả chữ cái và chữ số.";
  }
  return null;
}

export function isSecureCookie(req?: Request): boolean {
  if (req) {
    const proto = req.headers.get("x-forwarded-proto") || "";
    if (proto.toLowerCase().includes("https")) return true;
    try {
      if (new URL(req.url).protocol === "https:") return true;
    } catch {
      // ignore
    }
  }
  const explicit = env("COOKIE_SECURE", "").toLowerCase();
  if (explicit === "true" || explicit === "1" || explicit === "yes") return true;
  if (explicit === "false" || explicit === "0" || explicit === "no") return false;
  return env("APP_ENV", "development").toLowerCase() === "production";
}

export function parseDeviceLabel(userAgent: string | null): string {
  const ua = (userAgent || "").toLowerCase();
  if (!ua) return "Trình duyệt không xác định";
  const browser = ua.includes("edg/")
    ? "Microsoft Edge"
    : ua.includes("chrome/") && ua.includes("safari/")
      ? "Google Chrome"
      : ua.includes("firefox/")
        ? "Mozilla Firefox"
        : ua.includes("safari/")
          ? "Safari"
          : "Trình duyệt web";
  const osName = ua.includes("windows")
    ? "Windows"
    : ua.includes("mac os") || ua.includes("macintosh")
      ? "macOS"
      : ua.includes("iphone") || ua.includes("ipad")
        ? "iOS"
        : ua.includes("android")
          ? "Android"
          : ua.includes("linux")
            ? "Linux"
            : "Thiết bị";
  return `${browser} · ${osName}`;
}

export function parseCookies(req: Request): Record<string, string> {
  const raw = req.headers.get("cookie") || "";
  const map: Record<string, string> = {};
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      map[k] = decodeURIComponent(v);
    } catch {
      map[k] = v;
    }
  }
  return map;
}

export function buildCookieHeader(
  name: string,
  value: string,
  opts: { maxAge: number; secure: boolean; httpOnly?: boolean; sameSite?: "Lax" | "Strict" },
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    `Max-Age=${opts.maxAge}`,
    `SameSite=${opts.sameSite || "Lax"}`,
  ];
  if (opts.httpOnly !== false) parts.push("HttpOnly");
  if (opts.secure) parts.push("Secure");
  return parts.join("; ");
}

export function clientIp(req: Request): string {
  const trustProxy = env("TRUST_PROXY", "false").toLowerCase();
  if (trustProxy === "true" || trustProxy === "1") {
    const fwd = req.headers.get("x-forwarded-for") || "";
    if (fwd) return fwd.split(",")[0].trim().slice(0, 64);
  }
  const realIp = (req.headers.get("x-real-ip") || "").trim();
  if (realIp) return realIp.slice(0, 64);
  return "127.0.0.1";
}

// --- RFC 6238 TOTP (SHA-1, 6 digits, 30s) ---
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function generateTotpSecret(): string {
  const bytes = crypto.randomBytes(20);
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str: string): Buffer {
  const clean = str.replace(/=+$/g, "").replace(/\s+/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function computeTotp(secret: string, step: number): string {
  const key = base32Decode(secret);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac("sha1", key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    1_000_000;
  return String(code).padStart(6, "0");
}

export function verifyTotpCode(secret: string, code: string, lastUsedStep?: number | null): { ok: boolean; step: number } {
  const clean = String(code || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(clean)) return { ok: false, step: 0 };
  const currentStep = Math.floor(Date.now() / 1000 / 30);
  for (const delta of [-1, 0, 1]) {
    const step = currentStep + delta;
    if (lastUsedStep !== null && lastUsedStep !== undefined && step <= lastUsedStep) continue;
    const expected = computeTotp(secret, step);
    if (crypto.timingSafeEqual(Buffer.from(clean), Buffer.from(expected))) {
      return { ok: true, step };
    }
  }
  return { ok: false, step: 0 };
}

export function buildOtpauthUri(secret: string, email: string): string {
  const issuer = encodeURIComponent("CashFlow Guard AI SuperAdmin");
  const label = encodeURIComponent(`CashFlow Guard AI:${email}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
}

// --- Database Singleton & Schema ---
function resolveDbPath(): string {
  loadBackendEnvOnce();
  const configured = env("CASHFLOW_DB_PATH", "");
  if (configured) {
    const abs = path.isAbsolute(configured) ? configured : path.join(/*turbopackIgnore: true*/ process.cwd(), configured);
    fs.mkdirSync(/*turbopackIgnore: true*/ path.dirname(abs), { recursive: true });
    return abs;
  }
  const dir = path.join(process.cwd(), "backend", "data");
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, "cashflow-prod.sqlite3");
}

export function getDbPath(): string {
  return resolveDbPath();
}

export function getDb(): DatabaseSync {
  if (_db) return _db;
  loadBackendEnvOnce();
  const dbPath = resolveDbPath();
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");
  ensureAllTables(db);
  seedInitialData(db);
  _db = db;
  return db;
}

export function ensureAllTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE,
      email_verified INTEGER NOT NULL DEFAULT 0,
      password_hash TEXT,
      full_name TEXT NOT NULL,
      avatar_url TEXT,
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'accountant', 'admin', 'super_admin')),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending_approval', 'locked', 'disabled')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_login_at TEXT
    );
    CREATE TABLE IF NOT EXISTS auth_providers (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL CHECK (provider IN ('google', 'zalo')),
      provider_user_id TEXT NOT NULL,
      provider_email TEXT,
      provider_email_verified INTEGER NOT NULL DEFAULT 0,
      provider_name TEXT,
      provider_avatar TEXT,
      linked_at TEXT NOT NULL,
      UNIQUE(provider, provider_user_id),
      UNIQUE(user_id, provider)
    );
    CREATE TABLE IF NOT EXISTS user_sessions (
      session_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_sha256 TEXT NOT NULL UNIQUE,
      csrf_token TEXT NOT NULL,
      auth_method TEXT NOT NULL,
      user_agent TEXT,
      device_label TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL,
      last_active_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT
    );
    CREATE TABLE IF NOT EXISTS oauth_states (
      state TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      purpose TEXT NOT NULL,
      code_verifier TEXT NOT NULL,
      nonce TEXT NOT NULL,
      user_id TEXT,
      frontend_origin TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      token_sha256 TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS security_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      description TEXT NOT NULL,
      ip_address TEXT,
      user_agent TEXT,
      metadata_json TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS user_bank_accounts (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      bank_code TEXT NOT NULL,
      bank_bin TEXT NOT NULL,
      bank_short_name TEXT NOT NULL,
      bank_name TEXT NOT NULL,
      bank_logo TEXT,
      account_number TEXT NOT NULL,
      account_name TEXT NOT NULL,
      template TEXT NOT NULL DEFAULT 'compact2',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      owner_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      plan_code TEXT NOT NULL DEFAULT 'starter',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS organization_members (
      org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      org_role TEXT NOT NULL DEFAULT 'member',
      joined_at TEXT NOT NULL,
      PRIMARY KEY (org_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS subscription_plans (
      code TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      price_vnd INTEGER NOT NULL DEFAULT 0,
      billing_cycle TEXT NOT NULL DEFAULT 'monthly',
      features_json TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS organization_subscriptions (
      id TEXT PRIMARY KEY,
      org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      plan_code TEXT NOT NULL REFERENCES subscription_plans(code),
      status TEXT NOT NULL DEFAULT 'active',
      started_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      auto_renew INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS subscription_price_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      plan_code TEXT NOT NULL,
      old_price_vnd INTEGER NOT NULL,
      new_price_vnd INTEGER NOT NULL,
      changed_by TEXT,
      reason TEXT NOT NULL,
      changed_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_sessions (
      session_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_sha256 TEXT NOT NULL UNIQUE,
      csrf_token TEXT NOT NULL,
      mfa_verified INTEGER NOT NULL DEFAULT 0,
      user_agent TEXT,
      device_label TEXT,
      ip_address TEXT,
      created_at TEXT NOT NULL,
      last_active_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      revoked_at TEXT
    );
    CREATE TABLE IF NOT EXISTS admin_mfa (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      totp_secret TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0,
      backup_codes_json TEXT NOT NULL DEFAULT '[]',
      last_used_step INTEGER,
      verified_at TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_mfa_challenges (
      token_sha256 TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ip_address TEXT,
      user_agent TEXT,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_invitations (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      target_role TEXT NOT NULL,
      token_sha256 TEXT NOT NULL UNIQUE,
      invited_by TEXT NOT NULL REFERENCES users(id),
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL UNIQUE,
      actor_id TEXT,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT,
      reason TEXT,
      ip_address TEXT,
      user_agent TEXT,
      metadata_json TEXT,
      prev_hash TEXT NOT NULL,
      entry_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_update
      BEFORE UPDATE ON audit_logs
      BEGIN SELECT RAISE(ABORT, 'audit_logs is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_delete
      BEFORE DELETE ON audit_logs
      BEGIN SELECT RAISE(ABORT, 'audit_logs is immutable'); END;
    CREATE TABLE IF NOT EXISTS impersonation_sessions (
      id TEXT PRIMARY KEY,
      superadmin_id TEXT NOT NULL REFERENCES users(id),
      target_user_id TEXT NOT NULL REFERENCES users(id),
      reason TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'read_only',
      started_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      ended_at TEXT,
      ip_address TEXT
    );
    CREATE TABLE IF NOT EXISTS blocked_ips (
      ip_address TEXT PRIMARY KEY,
      reason TEXT NOT NULL,
      blocked_by TEXT,
      expires_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS platform_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_by TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS vietqr_callback_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ref_transaction_id TEXT NOT NULL,
      transaction_id TEXT NOT NULL,
      reference_number TEXT NOT NULL DEFAULT '',
      order_id TEXT NOT NULL DEFAULT '',
      matched_reference TEXT,
      invoice_id TEXT,
      bank_account_masked TEXT NOT NULL DEFAULT '—',
      amount_vnd INTEGER NOT NULL DEFAULT 0,
      trans_type TEXT NOT NULL DEFAULT 'C',
      content TEXT NOT NULL DEFAULT '',
      transaction_time_ms INTEGER,
      reconcile_result TEXT NOT NULL,
      error_reason TEXT NOT NULL DEFAULT '000',
      ip_address TEXT,
      created_at TEXT NOT NULL
    );

    -- Operational Ledger & Cashflow Tables
    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      balance_vnd INTEGER NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bills (
      bill_id TEXT PRIMARY KEY,
      direction TEXT NOT NULL CHECK (direction IN ('receivable', 'payable')),
      counterparty TEXT NOT NULL,
      amount_vnd INTEGER NOT NULL,
      due_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS promises (
      promise_id TEXT PRIMARY KEY,
      bill_id TEXT NOT NULL REFERENCES bills(bill_id),
      amount_vnd INTEGER NOT NULL,
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'confirmed',
      source_message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS payment_requests (
      request_id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL,
      amount_vnd INTEGER NOT NULL,
      reference TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS payment_events (
      transaction_id TEXT PRIMARY KEY,
      reference TEXT NOT NULL,
      amount_vnd INTEGER NOT NULL,
      result TEXT NOT NULL,
      invoice_id TEXT,
      recorded_on TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS products (
      sku TEXT PRIMARY KEY,
      barcode TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      unit_cost_vnd INTEGER NOT NULL,
      unit_price_vnd INTEGER NOT NULL,
      safety_stock INTEGER NOT NULL,
      target_stock INTEGER NOT NULL,
      stock INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS import_batches (
      file_hash TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      order_id TEXT NOT NULL,
      customer_name TEXT NOT NULL,
      total_vnd INTEGER NOT NULL,
      row_count INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS orders (
      order_id TEXT PRIMARY KEY,
      customer_name TEXT NOT NULL,
      status TEXT NOT NULL,
      total_vnd INTEGER NOT NULL,
      invoice_id TEXT,
      file_hash TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id TEXT NOT NULL,
      sku TEXT NOT NULL,
      product_name TEXT NOT NULL,
      qty INTEGER NOT NULL,
      unit_price_vnd INTEGER NOT NULL,
      line_total_vnd INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS approved_inbound_docs (
      doc_key TEXT PRIMARY KEY,
      payable_id TEXT NOT NULL,
      invoice_no TEXT,
      supplier_name TEXT,
      amount_vnd INTEGER NOT NULL,
      due_on TEXT,
      approved_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku TEXT NOT NULL,
      direction TEXT NOT NULL CHECK (direction IN ('IN', 'OUT')),
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      moved_on TEXT NOT NULL,
      UNIQUE(source_type, source_id, sku)
    );
  `);
}

export function recordSecurityEvent(
  db: DatabaseSync,
  params: {
    user_id?: string | null;
    event_type: string;
    severity?: string;
    description: string;
    ip_address?: string | null;
    user_agent?: string | null;
    metadata?: Record<string, unknown> | null;
  },
): void {
  db.prepare(
    `INSERT INTO security_events (user_id, event_type, severity, description, ip_address, user_agent, metadata_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    params.user_id ?? null,
    params.event_type,
    params.severity || "info",
    params.description,
    params.ip_address ?? null,
    (params.user_agent || "").slice(0, 300) || null,
    params.metadata ? JSON.stringify(params.metadata) : null,
    nowUtcIso(),
  );
}

export function appendAuditLog(
  db: DatabaseSync,
  params: {
    actor_id?: string | null;
    actor_role: string;
    action: string;
    target_type: string;
    target_id?: string | null;
    reason?: string | null;
    ip_address?: string | null;
    user_agent?: string | null;
    metadata?: Record<string, unknown> | null;
  },
): string {
  const eventId = `AUD-${randomHex(8)}`;
  const nowIso = nowUtcIso();
  const safeMeta = params.metadata ? JSON.stringify(params.metadata) : null;
  const last = db.prepare("SELECT entry_hash FROM audit_logs ORDER BY id DESC LIMIT 1").get() as
    | { entry_hash?: string }
    | undefined;
  const prevHash = last?.entry_hash || "GENESIS";
  const payload = `${prevHash}|${eventId}|${params.actor_id || ""}|${params.actor_role}|${params.action}|${params.target_type}|${params.target_id || ""}|${params.reason || ""}|${safeMeta || ""}|${nowIso}`;
  const entryHash = sha256Hex(payload);

  db.prepare(
    `INSERT INTO audit_logs (event_id, actor_id, actor_role, action, target_type, target_id, reason, ip_address, user_agent, metadata_json, prev_hash, entry_hash, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    eventId,
    params.actor_id ?? null,
    params.actor_role,
    params.action,
    params.target_type,
    params.target_id ?? null,
    params.reason ?? null,
    params.ip_address ?? null,
    (params.user_agent || "").slice(0, 300) || null,
    safeMeta,
    prevHash,
    entryHash,
    nowIso,
  );
  return eventId;
}

export function verifyAuditChain(db: DatabaseSync) {
  const rows = db.prepare("SELECT * FROM audit_logs ORDER BY id ASC").all() as Array<Record<string, unknown>>;
  let prev = "GENESIS";
  for (const r of rows) {
    if (r.prev_hash !== prev) {
      return { valid: false, checked_count: rows.length, broken_event_id: r.event_id };
    }
    const payload = `${prev}|${r.event_id}|${r.actor_id || ""}|${r.actor_role}|${r.action}|${r.target_type}|${r.target_id || ""}|${r.reason || ""}|${r.metadata_json || ""}|${r.created_at}`;
    if (sha256Hex(payload) !== r.entry_hash) {
      return { valid: false, checked_count: rows.length, broken_event_id: r.event_id };
    }
    prev = String(r.entry_hash);
  }
  return { valid: true, checked_count: rows.length, broken_event_id: null };
}

export type DemoPreset = "demo" | "cash_only" | "watch" | "ok" | "s01_start" | "live_empty";

export function seedDemoLedger(db: DatabaseSync, preset: DemoPreset = "demo"): void {
  const nowIso = nowVnIso();
  db.exec(`
    DELETE FROM payment_events;
    DELETE FROM payment_requests;
    DELETE FROM import_batches;
    DELETE FROM order_items;
    DELETE FROM orders;
    DELETE FROM approved_inbound_docs;
    DELETE FROM stock_movements;
    DELETE FROM promises;
    DELETE FROM bills;
    DELETE FROM products;
  `);

  if (preset === "live_empty") {
    db.prepare("INSERT OR REPLACE INTO accounts (id, balance_vnd, updated_at) VALUES (1, 0, ?)").run(nowIso);
    db.prepare("INSERT OR REPLACE INTO platform_settings (key, value_json, updated_by, updated_at) VALUES ('data_mode', ?, 'system', ?)").run(
      JSON.stringify("live"),
      nowIso,
    );
    return;
  }

  db.prepare("INSERT OR REPLACE INTO platform_settings (key, value_json, updated_by, updated_at) VALUES ('data_mode', ?, 'system', ?)").run(
    JSON.stringify("demo"),
    nowIso,
  );

  const insertBill = db.prepare(
    "INSERT INTO bills (bill_id, direction, counterparty, amount_vnd, due_date, status, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?)",
  );
  const insertPromise = db.prepare(
    "INSERT INTO promises (promise_id, bill_id, amount_vnd, due_date, status, source_message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  );
  const insertPr = db.prepare(
    "INSERT INTO payment_requests (request_id, invoice_id, amount_vnd, reference, status, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const insertProd = db.prepare(
    "INSERT INTO products (sku, barcode, name, unit_cost_vnd, unit_price_vnd, safety_stock, target_stock, stock) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  );

  if (preset === "cash_only") {
    // Case 2: Cash shortfall (-20tr baseline, -40tr What-if), Inventory SAFE
    db.prepare("INSERT OR REPLACE INTO accounts (id, balance_vnd, updated_at) VALUES (1, ?, ?)").run(25_000_000, nowIso);
    insertBill.run("INV-001", "receivable", "Quán Cà Phê Mộc (Chị Lan)", 45_000_000, "2026-12-15", nowIso);
    insertBill.run("PAY-001", "payable", "Công ty TNHH Nông Sản Tây Nguyên (IN-2026-01)", 65_000_000, "2026-12-12", nowIso);
    insertPromise.run("PROM-001", "INV-001", 20_000_000, "2026-12-11", "confirmed", "Thứ Sáu 11/12 chị Lan chuyển trước 20 triệu", nowIso);
    insertPromise.run("PROM-002", "INV-001", 25_000_000, "2026-12-14", "confirmed", "Phần còn lại 25 triệu chị chuyển ngày 14/12", nowIso);
    insertPr.run("PR-1", "INV-001", 20_000_000, "DEMO-QR-001", "pending", nowIso);
    insertProd.run("COF001", "BC-COF001-893", "Cà phê Robusta rang mộc (Thùng 10kg)", 1_200_000, 1_200_000, 19, 25, 35);
    insertProd.run("MIL001", "BC-MIL001-412", "Sữa đặc chuyên pha chế (Thùng 48 lon)", 1_080_000, 1_080_000, 10, 40, 42);
    return;
  }

  if (preset === "watch") {
    // Case 3: Cash healthy (+55tr baseline), Inventory BELOW ROP (COF001 = 11/19)
    db.prepare("INSERT OR REPLACE INTO accounts (id, balance_vnd, updated_at) VALUES (1, ?, ?)").run(75_000_000, nowIso);
    insertBill.run("INV-001", "receivable", "Quán Cà Phê Mộc (Chị Lan)", 45_000_000, "2026-12-15", nowIso);
    insertBill.run("PAY-001", "payable", "Công ty TNHH Nông Sản Tây Nguyên (IN-2026-01)", 40_000_000, "2026-12-12", nowIso);
    insertPromise.run("PROM-001", "INV-001", 20_000_000, "2026-12-11", "confirmed", "Sáng 11/12 chị chuyển đợt 1 20 triệu", nowIso);
    insertPromise.run("PROM-002", "INV-001", 25_000_000, "2026-12-15", "confirmed", "Ngày 15/12 thanh toán đủ 25 triệu còn lại", nowIso);
    insertPr.run("PR-1", "INV-001", 20_000_000, "DEMO-QR-001", "pending", nowIso);
    insertProd.run("COF001", "BC-COF001-893", "Cà phê Robusta rang mộc (Thùng 10kg)", 1_200_000, 1_200_000, 19, 25, 11);
    insertProd.run("MIL001", "BC-MIL001-412", "Sữa đặc chuyên pha chế (Thùng 48 lon)", 1_080_000, 1_080_000, 10, 40, 36);
    return;
  }

  if (preset === "ok") {
    // Case 4: Full SAFE (Cash healthy + QR reconciled + Inventory SAFE)
    db.prepare("INSERT OR REPLACE INTO accounts (id, balance_vnd, updated_at) VALUES (1, ?, ?)").run(95_000_000, nowIso);
    insertBill.run("INV-001", "receivable", "Quán Cà Phê Mộc (Chị Lan)", 45_000_000, "2026-12-15", nowIso);
    insertBill.run("PAY-001", "payable", "Công ty TNHH Nông Sản Tây Nguyên (IN-2026-01)", 40_000_000, "2026-12-12", nowIso);
    insertPromise.run("PROM-001", "INV-001", 25_000_000, "2026-12-14", "confirmed", "Đã nhận đợt 1 (20tr QR), phần còn lại 25tr chuyển ngày 14/12", nowIso);
    insertPr.run("PR-1", "INV-001", 20_000_000, "DEMO-QR-001", "paid", nowIso);
    db.prepare(
      "INSERT INTO payment_events (transaction_id, reference, amount_vnd, result, invoice_id, recorded_on, created_at) VALUES ('TXN-DEMO-001', 'DEMO-QR-001', 20000000, 'recorded', 'INV-001', '2026-12-10', ?)",
    ).run(nowIso);
    insertProd.run("COF001", "BC-COF001-893", "Cà phê Robusta rang mộc (Thùng 10kg)", 1_200_000, 1_200_000, 19, 25, 32);
    insertProd.run("MIL001", "BC-MIL001-412", "Sữa đặc chuyên pha chế (Thùng 48 lon)", 1_080_000, 1_080_000, 10, 40, 45);
    return;
  }

  // Case 1 (`demo` - critical_cash_conflict) & Case 5 (`s01_start` - COF001 = 28 pre-fulfillment)
  db.prepare("INSERT OR REPLACE INTO accounts (id, balance_vnd, updated_at) VALUES (1, ?, ?)").run(30_000_000, nowIso);

  const cofStock = preset === "s01_start" ? 28 : 13;
  insertProd.run("COF001", "BC-COF001-893", "Cà phê Robusta rang mộc (Thùng 10kg)", 1_200_000, 1_200_000, 19, 25, cofStock);
  insertProd.run("MIL001", "BC-MIL001-412", "Sữa đặc chuyên pha chế (Thùng 48 lon)", 1_080_000, 1_080_000, 10, 40, 40);

  if (preset === "demo") {
    insertBill.run("INV-001", "receivable", "Quán Cà Phê Mộc (Chị Lan)", 45_000_000, "2026-12-15", nowIso);
    insertBill.run("PAY-001", "payable", "Công ty TNHH Nông Sản Tây Nguyên (IN-2026-01)", 60_000_000, "2026-12-12", nowIso);
    insertPromise.run("PROM-001", "INV-001", 20_000_000, "2026-12-11", "confirmed", "Thứ Sáu này chị Lan trả trước 20 triệu", nowIso);
    insertPromise.run("PROM-002", "INV-001", 25_000_000, null, "pending_review", "Phần còn lại 25 triệu tuần sau chị chuyển", nowIso);
    insertPr.run("PR-1", "INV-001", 20_000_000, "DEMO-QR-001", "pending", nowIso);
    db.prepare(
      "INSERT OR IGNORE INTO stock_movements (sku, direction, quantity, source_type, source_id, moved_on) VALUES ('COF001', 'OUT', 15, 'ORDER_FULFILL', 'ORD-001', '2026-12-10')",
    ).run();
  }
}

function seedInitialData(db: DatabaseSync): void {
  const nowIso = nowUtcIso();
  const planCount = (db.prepare("SELECT COUNT(*) AS c FROM subscription_plans").get() as { c: number }).c;
  if (planCount === 0) {
    const insPlan = db.prepare(
      "INSERT INTO subscription_plans (code, name, price_vnd, billing_cycle, features_json, is_active, created_at, updated_at) VALUES (?, ?, ?, 'monthly', ?, 1, ?, ?)",
    );
    insPlan.run("starter", "Starter · Hộ kinh doanh", 0, JSON.stringify(["Theo dõi dòng tiền 7 ngày", "VietQR NAPAS 247", "1 người dùng"]), nowIso, nowIso);
    insPlan.run("growth", "Growth · Doanh nghiệp SME", 1_490_000, JSON.stringify(["Dự báo dòng tiền AI", "VietQR Callback tự động", "Tối đa 10 thành viên"]), nowIso, nowIso);
    insPlan.run("enterprise", "Enterprise · Tập đoàn", 4_990_000, JSON.stringify(["Không giới hạn tổ chức", "Audit Log bất biến", "SSO Google OAuth & MFA"]), nowIso, nowIso);
  }

  const orgCount = (db.prepare("SELECT COUNT(*) AS c FROM organizations").get() as { c: number }).c;
  if (orgCount === 0) {
    db.prepare(
      "INSERT INTO organizations (id, name, slug, owner_user_id, plan_code, status, created_at, updated_at) VALUES ('ORG-DEFAULT-01', 'CashFlow Guard Demo Enterprise', 'cashflow-demo', NULL, 'growth', 'active', ?, ?)",
    ).run(nowIso, nowIso);
    const exp = new Date(Date.now() + 30 * 86400 * 1000).toISOString();
    db.prepare(
      "INSERT INTO organization_subscriptions (id, org_id, plan_code, status, started_at, expires_at, auto_renew, created_at, updated_at) VALUES ('SUB-DEFAULT-01', 'ORG-DEFAULT-01', 'growth', 'active', ?, ?, 1, ?, ?)",
    ).run(nowIso, exp, nowIso, nowIso);
  }

  const acc = db.prepare("SELECT id FROM accounts WHERE id = 1").get();
  if (!acc) {
    seedDemoLedger(db, "demo");
  } else {
    // Ensure SME2 catalog SKUs exist in older DBs when not in live_empty mode
    const modeRow = db.prepare("SELECT value_json FROM platform_settings WHERE key = 'data_mode'").get() as
      | { value_json?: string }
      | undefined;
    const isLive = modeRow?.value_json === '"live"';
    if (!isLive) {
      db.prepare(
        "INSERT OR IGNORE INTO products (sku, barcode, name, unit_cost_vnd, unit_price_vnd, safety_stock, target_stock, stock) VALUES ('COF001', 'BC-COF001-893', 'Cà phê Robusta rang mộc (Thùng 10kg)', 1200000, 1200000, 19, 25, 13)",
      ).run();
      db.prepare("UPDATE products SET barcode = 'BC-COF001-893', safety_stock = 19, target_stock = 25 WHERE sku = 'COF001' AND barcode = 'BC-COF001-204'").run();
      db.prepare(
        "INSERT OR IGNORE INTO products (sku, barcode, name, unit_cost_vnd, unit_price_vnd, safety_stock, target_stock, stock) VALUES ('MIL001', 'BC-MIL001-412', 'Sữa đặc chuyên pha chế (Thùng 48 lon)', 1080000, 1080000, 10, 40, 40)",
      ).run();
    }
  }

  // Bootstrap initial Super Admin if zero active SUPER_ADMIN exists
  const saCount = (db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'super_admin' AND status = 'active'").get() as { c: number }).c;
  if (saCount === 0) {
    const isProd = env("APP_ENV", "development").toLowerCase() === "production" && env("CASHFLOW_INIT", "demo").toLowerCase() !== "demo";
    const saEmail = normalizeEmail(env("SUPERADMIN_BOOTSTRAP_EMAIL", isProd ? "" : "superadmin@cashflowguard.vn"));
    const saPass = env("SUPERADMIN_BOOTSTRAP_PASSWORD", isProd ? "" : "SuperAdmin#Guard2026!");
    const saName = env("SUPERADMIN_BOOTSTRAP_NAME", "Super Admin · CashFlow Guard AI");
    if (saEmail && saPass.length >= 12) {
      const saId = `SA-${randomHex(7)}`;
      db.prepare(
        `INSERT OR IGNORE INTO users (id, email, email_verified, password_hash, full_name, avatar_url, role, status, created_at, updated_at)
         VALUES (?, ?, 1, ?, ?, NULL, 'super_admin', 'active', ?, ?)`,
      ).run(saId, saEmail, hashPassword(saPass), saName, nowIso, nowIso);
      appendAuditLog(db, {
        actor_id: saId,
        actor_role: "SUPER_ADMIN",
        action: "superadmin_bootstrapped",
        target_type: "user",
        target_id: saId,
        reason: "Khởi tạo tài khoản SUPER_ADMIN đầu tiên qua Node.js SQLite bootstrap.",
        metadata: { email: saEmail },
      });
    }
  }

  // Bootstrap Demo User when not empty mode
  if (env("CASHFLOW_INIT", "demo").toLowerCase() !== "empty") {
    const demoEmail = normalizeEmail(env("DEMO_USER_EMAIL", "demo@cashflowguard.vn"));
    const demoPass = env("DEMO_USER_PASSWORD", "DemoGuard#2026!");
    const demoName = env("DEMO_USER_NAME", "Tài khoản Demo · CashFlow Guard AI");
    const exists = db.prepare("SELECT id FROM users WHERE LOWER(email) = ?").get(demoEmail);
    if (!exists && demoEmail && demoPass.length >= 8) {
      const uid = `USR-DEMO-${randomHex(4)}`;
      db.prepare(
        `INSERT INTO users (id, email, email_verified, password_hash, full_name, avatar_url, role, status, created_at, updated_at)
         VALUES (?, ?, 1, ?, ?, NULL, 'user', 'active', ?, ?)`,
      ).run(uid, demoEmail, hashPassword(demoPass), demoName, nowIso, nowIso);
      db.prepare(
        "INSERT OR IGNORE INTO organization_members (org_id, user_id, org_role, joined_at) VALUES ('ORG-DEFAULT-01', ?, 'member', ?)",
      ).run(uid, nowIso);
      recordSecurityEvent(db, {
        user_id: uid,
        event_type: "account_registered",
        severity: "info",
        description: "Khởi tạo tài khoản Demo chuẩn (role=user).",
        metadata: { email: demoEmail },
      });
    }
  }
}
