/**
 * Native Node.js v24/v25 Enterprise Auth, Google OAuth 2.0 (PKCE + RS256 JWKS),
 * Profile, Security Center, Real VietQR NAPAS 247, and Official VietQR.vn Callback Handlers.
 */
import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  buildCookieHeader,
  checkRateLimit,
  clientIp,
  env,
  getDb,
  hashPassword,
  isSecureCookie,
  isValidEmail,
  normalizeEmail,
  nowUtcIso,
  parseBoundedInt,
  parseCookies,
  parseDeviceLabel,
  randomHex,
  randomToken,
  recordSecurityEvent,
  SESSION_REMEMBER_DAYS,
  SESSION_SHORT_HOURS,
  sha256Hex,
  USER_COOKIE_NAME,
  validatePasswordStrength,
  verifyPassword,
} from "./db";

const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_JWKS_URI = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_SCOPES = "openid email profile";
const VALID_TEMPLATES = new Set(["compact2", "compact", "qr_only", "print"]);
const ALLOWED_FRONTEND_ORIGINS = new Set([
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "https://cashflowguardai.click",
  "https://www.cashflowguardai.click",
]);

function sanitizeFrontendOrigin(origin: string | null | undefined): string {
  const defaultOrigin = (env("FRONTEND_URL") || env("APP_URL") || "https://cashflowguardai.click").replace(/\/$/, "");
  const allowed = new Set<string>(ALLOWED_FRONTEND_ORIGINS);
  if (defaultOrigin) allowed.add(defaultOrigin);
  for (const k of ["APP_URL", "FRONTEND_URL", "FRONTEND_ORIGIN"]) {
    const v = env(k).replace(/\/$/, "");
    if (v) allowed.add(v);
  }
  for (const item of env("CORS_ORIGINS").split(",")) {
    const c = item.trim().replace(/\/$/, "");
    if (c) allowed.add(c);
  }
  if (!origin) return defaultOrigin;
  const cleaned = origin.trim().replace(/\/$/, "");
  return allowed.has(cleaned) ? cleaned : defaultOrigin;
}

function getPublicZaloStatus() {
  const appId = env("ZALO_APP_ID");
  const appSecret = env("ZALO_APP_SECRET");
  const accessToken = env("ZALO_OA_ACCESS_TOKEN");
  const refreshToken = env("ZALO_OA_REFRESH_TOKEN");
  const oaId = env("ZALO_OA_ID");
  const publicBase = env("APP_URL", "https://cashflowguardai.click").replace(/\/$/, "");
  const redirectUri = env("ZALO_REDIRECT_URI", `${publicBase}/api/zalo/oauth/callback`);
  const warnings: string[] = [];
  if (!appId) warnings.push("Chưa cấu hình ZALO_APP_ID.");
  if (!appSecret) warnings.push("Chưa cấu hình ZALO_APP_SECRET.");
  if (appId && appSecret && appId === appSecret) warnings.push("ZALO_APP_SECRET đang trùng ZALO_APP_ID.");
  return {
    configured: Boolean(appId && appSecret),
    app_id: appId || null,
    secret_configured: Boolean(appSecret),
    has_access_token: Boolean(accessToken),
    has_refresh_token: Boolean(refreshToken),
    oa_id: oaId || null,
    redirect_uri: redirectUri,
    warnings,
  };
}

const FALLBACK_VN_BANKS = [
  { id: 43, code: "VCB", bin: "970436", shortName: "Vietcombank", name: "Ngân hàng TMCP Ngoại Thương Việt Nam", logo: "https://cdn.vietqr.io/img/VCB.png" },
  { id: 21, code: "MB", bin: "970422", shortName: "MBBank", name: "Ngân hàng TMCP Quân đội", logo: "https://cdn.vietqr.io/img/MB.png" },
  { id: 38, code: "TCB", bin: "970407", shortName: "Techcombank", name: "Ngân hàng TMCP Kỹ thương Việt Nam", logo: "https://cdn.vietqr.io/img/TCB.png" },
  { id: 17, code: "ICB", bin: "970415", shortName: "VietinBank", name: "Ngân hàng TMCP Công thương Việt Nam", logo: "https://cdn.vietqr.io/img/ICB.png" },
  { id: 4, code: "BIDV", bin: "970418", shortName: "BIDV", name: "Ngân hàng TMCP Đầu tư và Phát triển Việt Nam", logo: "https://cdn.vietqr.io/img/BIDV.png" },
  { id: 2, code: "ACB", bin: "970416", shortName: "ACB", name: "Ngân hàng TMCP Á Châu", logo: "https://cdn.vietqr.io/img/ACB.png" },
  { id: 47, code: "VPB", bin: "970432", shortName: "VPBank", name: "Ngân hàng TMCP Việt Nam Thịnh Vượng", logo: "https://cdn.vietqr.io/img/VPB.png" },
  { id: 39, code: "TPB", bin: "970423", shortName: "TPBank", name: "Ngân hàng TMCP Tiên Phong", logo: "https://cdn.vietqr.io/img/TPB.png" },
  { id: 36, code: "STB", bin: "970403", shortName: "Sacombank", name: "Ngân hàng TMCP Sài Gòn Thương Tín", logo: "https://cdn.vietqr.io/img/STB.png" },
  { id: 45, code: "VIB", bin: "970441", shortName: "VIB", name: "Ngân hàng TMCP Quốc tế Việt Nam", logo: "https://cdn.vietqr.io/img/VIB.png" },
  { id: 12, code: "HDB", bin: "970437", shortName: "HDBank", name: "Ngân hàng TMCP Phát triển TP.HCM", logo: "https://cdn.vietqr.io/img/HDB.png" },
  { id: 42, code: "VBA", bin: "970405", shortName: "Agribank", name: "Ngân hàng Nông nghiệp và Phát triển Nông thôn Việt Nam", logo: "https://cdn.vietqr.io/img/VBA.png" },
];

let _banksCache: { items: typeof FALLBACK_VN_BANKS; expiresAt: number } = { items: [], expiresAt: 0 };
let _jwksCache: { keys: Array<Record<string, unknown>>; expiresAt: number } = { keys: [], expiresAt: 0 };

function jsonRes(body: unknown, status = 200, extraHeaders?: Record<string, string>) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...(extraHeaders || {}) },
  });
}

function toVietQrAscii(text: string, uppercase = false, maxLen = 50): string {
  const cleaned = String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, (m) => (m === "đ" ? "d" : "D"))
    .replace(/[^A-Za-z0-9 \-._/]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (uppercase ? cleaned.toUpperCase() : cleaned).slice(0, maxLen);
}

function tlv(tag: string, val: string): string {
  return `${tag}${String(val.length).padStart(2, "0")}${val}`;
}

function crc16CcittFalse(payload: string): string {
  let crc = 0xffff;
  for (const b of Buffer.from(payload, "utf8")) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

function buildNapasQr(bankBin: string, accountNumber: string, amountVnd: number | null, addInfo: string): string {
  const binClean = bankBin.replace(/\D/g, "").slice(0, 6);
  const accClean = accountNumber.replace(/\s+/g, "");
  const hasAmount = amountVnd !== null && amountVnd > 0;
  const beneficiary = tlv("00", binClean) + tlv("01", accClean);
  const merchant = tlv("00", "A000000727") + tlv("01", beneficiary) + tlv("02", "QRIBFTTA");
  const parts = [tlv("00", "01"), tlv("01", hasAmount ? "12" : "11"), tlv("38", merchant), tlv("53", "704")];
  if (hasAmount) parts.push(tlv("54", String(Math.round(amountVnd))));
  parts.push(tlv("58", "VN"));
  const info = toVietQrAscii(addInfo, false, 50);
  if (info) parts.push(tlv("62", tlv("08", info)));
  const body = parts.join("") + "6304";
  return body + crc16CcittFalse(body);
}

function buildVietQrImageUrl(opts: {
  bankBin: string;
  accountNumber: string;
  accountName: string;
  amountVnd: number | null;
  addInfo: string;
  template: string;
}): string {
  const tpl = VALID_TEMPLATES.has(opts.template) ? opts.template : "compact2";
  const binClean = opts.bankBin.replace(/\D/g, "");
  const accClean = encodeURIComponent(opts.accountNumber.replace(/\s+/g, ""));
  const qs = new URLSearchParams();
  if (opts.amountVnd && opts.amountVnd > 0) qs.set("amount", String(Math.round(opts.amountVnd)));
  const info = toVietQrAscii(opts.addInfo, false, 50);
  if (info) qs.set("addInfo", info);
  const name = toVietQrAscii(opts.accountName, true, 50);
  if (name) qs.set("accountName", name);
  const q = qs.toString();
  return `https://img.vietqr.io/image/${binClean}-${accClean}-${tpl}.svg${q ? `?${q}` : ""}`;
}

export function getPublicGoogleStatus() {
  const clientId = env("GOOGLE_CLIENT_ID");
  const clientSecret = env("GOOGLE_CLIENT_SECRET");
  const publicBase = env("APP_URL", "https://cashflowguardai.click").replace(/\/$/, "");
  const redirectUri = env("GOOGLE_REDIRECT_URI", `${publicBase}/api/auth/google/callback`);
  const missing: string[] = [];
  if (!clientId) missing.push("GOOGLE_CLIENT_ID");
  if (!clientSecret) missing.push("GOOGLE_CLIENT_SECRET");
  return {
    configured: Boolean(clientId && clientSecret),
    gsi_configured: Boolean(clientId),
    client_id: clientId || null,
    redirect_uri: redirectUri,
    scopes: GOOGLE_SCOPES.split(" "),
    missing_env: missing,
  };
}

export function getPublicVietQrCallbackStatus() {
  const db = getDb();
  const user = env("VIETQR_CALLBACK_USERNAME");
  const pass = env("VIETQR_CALLBACK_PASSWORD");
  const signSecret = env("VIETQR_CALLBACK_SIGN_SECRET");
  const ttl = Math.max(60, Math.min(3600, Number(env("VIETQR_CALLBACK_TOKEN_TTL", "300")) || 300));
  const publicBase = (env("PUBLIC_APP_URL") || env("APP_URL") || "https://cashflowguardai.click").replace(/\/$/, "");
  const total = (db.prepare("SELECT COUNT(*) AS c FROM vietqr_callback_logs").get() as { c: number }).c;
  const recorded = (
    db.prepare("SELECT COUNT(*) AS c FROM vietqr_callback_logs WHERE reconcile_result = 'recorded'").get() as { c: number }
  ).c;
  const last = db
    .prepare("SELECT created_at, reconcile_result FROM vietqr_callback_logs ORDER BY id DESC LIMIT 1")
    .get() as { created_at: string; reconcile_result: string } | undefined;
  return {
    partner_api_configured: Boolean(env("VIETQR_USERNAME") && env("VIETQR_PASSWORD")),
    partner_api_base: env("VIETQR_API_BASE", "https://api.vietqr.org"),
    callback_configured: Boolean(user && pass),
    token_ttl_seconds: ttl,
    signature_verification_enabled: Boolean(signSecret),
    public_base_url: publicBase,
    endpoints: {
      token_generate: "/api/token_generate",
      token_generate_alt: "/vqr/api/token_generate",
      transaction_sync: "/bank/api/transaction-sync",
      transaction_sync_alt: "/api/vietqr/transaction-sync",
    },
    public_endpoints: {
      token_generate: `${publicBase}/api/token_generate`,
      token_generate_alt: `${publicBase}/vqr/api/token_generate`,
      transaction_sync: `${publicBase}/bank/api/transaction-sync`,
      transaction_sync_alt: `${publicBase}/vqr/api/transaction-sync`,
    },
    total_callbacks_received: Number(total),
    recorded_callbacks_count: Number(recorded),
    last_callback_at: last?.created_at || null,
    last_callback_result: last?.reconcile_result || null,
  };
}

function formatPublicUser(userRow: Record<string, unknown>, authMethod = "password") {
  const db = getDb();
  const uid = String(userRow.id);
  const providers = db
    .prepare("SELECT provider, provider_user_id, provider_email, provider_email_verified, provider_name, provider_avatar, linked_at FROM auth_providers WHERE user_id = ?")
    .all(uid) as Array<Record<string, unknown>>;
  const google = providers.find((p) => p.provider === "google");
  const zaloProv = providers.find((p) => p.provider === "zalo");
  const bank = db
    .prepare("SELECT bank_code, bank_bin, bank_short_name, bank_name, bank_logo, account_number, account_name, template, updated_at FROM user_bank_accounts WHERE user_id = ?")
    .get(uid) as Record<string, unknown> | undefined;
  const hasPassword = Boolean(userRow.password_hash);
  const methodCount = (hasPassword ? 1 : 0) + (google ? 1 : 0) + (zaloProv ? 1 : 0);
  const fullName = String(userRow.full_name || "Người dùng CashFlow Guard AI");
  const oaConnected = Boolean(env("ZALO_OA_ACCESS_TOKEN"));

  return {
    id: uid,
    email: userRow.email || null,
    email_verified: Boolean(userRow.email_verified),
    full_name: fullName,
    display_name: fullName,
    avatar_url: userRow.avatar_url || null,
    role: String(userRow.role || "user"),
    status: String(userRow.status || "active"),
    auth_method: authMethod,
    has_password: hasPassword,
    created_at: String(userRow.created_at || nowUtcIso()),
    last_login_at: userRow.last_login_at || null,
    bank_account: bank || null,
    zalo_id: zaloProv ? String(zaloProv.provider_user_id) : "",
    auth_scope: authMethod === "zalo" ? "user" : "user",
    oa_id: env("ZALO_OA_ID") || null,
    zalo_oa_connected: oaConnected,
    connections: {
      google: {
        connected: Boolean(google),
        linked: Boolean(google),
        email: google?.provider_email || null,
        name: google?.provider_name || null,
        linked_at: google?.linked_at || null,
        can_unlink: Boolean(google) && methodCount > 1,
      },
      email_password: {
        configured: hasPassword,
        enabled: hasPassword,
        email: userRow.email || null,
        verified: Boolean(userRow.email_verified),
      },
      zalo: {
        connected: Boolean(zaloProv),
        zalo_id: zaloProv ? String(zaloProv.provider_user_id) : null,
        name: zaloProv ? String(zaloProv.provider_name || "") || null : null,
        linked_at: zaloProv?.linked_at || null,
        oa_connected: oaConnected,
      },
    },
  };
}

export function loadActiveUserSession(req: Request) {
  const db = getDb();
  const cookies = parseCookies(req);
  const auth = req.headers.get("authorization") || "";
  const rawToken =
    cookies[USER_COOKIE_NAME] ||
    (auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "");
  if (!rawToken) return null;

  const row = db
    .prepare(
      `SELECT s.*, u.id AS u_id, u.email, u.email_verified, u.password_hash, u.full_name, u.avatar_url, u.role, u.status, u.created_at AS u_created_at, u.last_login_at
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_sha256 = ? AND s.revoked_at IS NULL`,
    )
    .get(sha256Hex(rawToken)) as Record<string, unknown> | undefined;

  if (!row) return null;
  const nowIso = nowUtcIso();
  if (String(row.expires_at) <= nowIso || row.status !== "active") return null;

  db.prepare("UPDATE user_sessions SET last_active_at = ? WHERE session_id = ?").run(nowIso, String(row.session_id));
  return {
    session_id: String(row.session_id),
    user_id: String(row.user_id),
    csrf_token: String(row.csrf_token),
    auth_method: String(row.auth_method || "password"),
    role: String(row.role || "user"),
    user_row: {
      id: row.u_id,
      email: row.email,
      email_verified: row.email_verified,
      password_hash: row.password_hash,
      full_name: row.full_name,
      avatar_url: row.avatar_url,
      role: row.role,
      status: row.status,
      created_at: row.u_created_at,
      last_login_at: row.last_login_at,
    },
  };
}

function getAllowedGoogleRedirectUris(): Set<string> {
  const defaultOrigin = (env("FRONTEND_URL") || env("APP_URL") || "https://cashflowguardai.click").replace(/\/$/, "");
  const allowed = new Set<string>([
    `${defaultOrigin}/api/auth/google/callback`,
    "https://cashflowguardai.click/api/auth/google/callback",
    "https://www.cashflowguardai.click/api/auth/google/callback",
    "http://localhost:3000/api/auth/google/callback",
    "http://127.0.0.1:3000/api/auth/google/callback",
    "http://localhost:8000/api/auth/google/callback",
    "http://127.0.0.1:8000/api/auth/google/callback",
  ]);
  const configuredRedirect = env("GOOGLE_REDIRECT_URI");
  if (configuredRedirect) allowed.add(configuredRedirect);
  for (const k of ["APP_URL", "FRONTEND_URL", "FRONTEND_ORIGIN", "BACKEND_URL"]) {
    const v = env(k).replace(/\/$/, "");
    if (v) allowed.add(`${v}/api/auth/google/callback`);
  }
  for (const item of env("GOOGLE_ALLOWED_REDIRECT_URIS").split(",")) {
    const c = item.trim();
    if (c) allowed.add(c);
  }
  return allowed;
}

function isIpBlocked(ip: string): boolean {
  const db = getDb();
  const blocked = db.prepare("SELECT expires_at FROM blocked_ips WHERE ip_address = ?").get(ip) as { expires_at?: string | null } | undefined;
  return Boolean(blocked && (!blocked.expires_at || blocked.expires_at > nowUtcIso()));
}

function revokeSessionByRawToken(rawToken: string | undefined) {
  if (!rawToken) return;
  const db = getDb();
  db.prepare("UPDATE user_sessions SET revoked_at = ? WHERE token_sha256 = ? AND revoked_at IS NULL").run(
    nowUtcIso(),
    sha256Hex(rawToken),
  );
}

function createUserSession(
  userId: string,
  authMethod: string,
  req: Request,
  rememberMe = false,
) {
  const db = getDb();
  // Session fixation protection: revoke any pre-existing session cookie token on new auth
  const prevCookies = parseCookies(req);
  if (prevCookies[USER_COOKIE_NAME]) {
    revokeSessionByRawToken(prevCookies[USER_COOKIE_NAME]);
  }
  const rawToken = randomToken(36);
  const csrfToken = randomToken(24);
  const sessionId = `SES-${randomHex(8)}`;
  const maxAge = rememberMe ? SESSION_REMEMBER_DAYS * 86400 : SESSION_SHORT_HOURS * 3600;
  const nowIso = nowUtcIso();
  const expiresIso = new Date(Date.now() + maxAge * 1000).toISOString();
  const ua = (req.headers.get("user-agent") || "").slice(0, 300);

  db.prepare(
    `INSERT INTO user_sessions (session_id, user_id, token_sha256, csrf_token, auth_method, user_agent, device_label, ip_address, created_at, last_active_at, expires_at, revoked_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
  ).run(sessionId, userId, sha256Hex(rawToken), csrfToken, authMethod, ua, parseDeviceLabel(ua), clientIp(req), nowIso, nowIso, expiresIso);

  db.prepare("UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?").run(nowIso, nowIso, userId);

  return { token: rawToken, csrf_token: csrfToken, session_id: sessionId, maxAge };
}

function requireCsrf(req: Request, session: NonNullable<ReturnType<typeof loadActiveUserSession>>): NextResponse | null {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return null;
  const provided = (req.headers.get("x-csrf-token") || "").trim();
  if (!provided || provided !== session.csrf_token) {
    return jsonRes({ detail: "Thiếu hoặc sai mã CSRF token. Vui lòng tải lại trang." }, 403);
  }
  return null;
}

export class GoogleOAuthError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 401, code = "google_auth_error") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function parseCacheMaxAge(cacheControl: string | null): number {
  if (!cacheControl) return 3600;
  const m = cacheControl.match(/max-age=(\d+)/i);
  if (!m) return 3600;
  return Math.max(60, Math.min(Number(m[1]) || 3600, 86400));
}

async function fetchGoogleJwks(forceRefresh = false): Promise<Array<Record<string, unknown>>> {
  if (!forceRefresh && _jwksCache.keys.length && Date.now() < _jwksCache.expiresAt) {
    return _jwksCache.keys;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(GOOGLE_JWKS_URI, { cache: "no-store", signal: AbortSignal.timeout(10000) });
      if (r.ok) {
        const data = (await r.json()) as { keys?: Array<Record<string, unknown>> };
        const keys = Array.isArray(data.keys) ? data.keys : [];
        if (!keys.length) throw new GoogleOAuthError("Google JWKS không chứa khóa công khai hợp lệ.", 502, "jwks_empty");
        const maxAge = parseCacheMaxAge(r.headers.get("cache-control"));
        _jwksCache = { keys, expiresAt: Date.now() + maxAge * 1000 };
        return keys;
      }
      if (r.status >= 500 && attempt === 0) continue;
      throw new GoogleOAuthError(`Không tải được khóa xác minh Google JWKS (HTTP ${r.status}).`, 502, "jwks_fetch_failed");
    } catch (err) {
      if (err instanceof GoogleOAuthError) throw err;
      if (attempt === 0) continue;
      throw new GoogleOAuthError("Không thể kết nối máy chủ khóa công khai Google để xác minh chữ ký token.", 503, "jwks_network_error");
    }
  }
  throw new GoogleOAuthError("Không tải được Google JWKS.", 503, "jwks_network_error");
}

// --- Google OAuth RS256 JWKS Verification ---
export async function verifyGoogleIdToken(
  idToken: string,
  expectedNonce: string | null,
  options?: {
    expectedAudience?: string;
    jwksOverride?: Array<Record<string, unknown>>;
    nowTs?: number;
    leewaySeconds?: number;
  },
) {
  const audience = (options?.expectedAudience || env("GOOGLE_CLIENT_ID")).trim();
  if (!audience) {
    throw new GoogleOAuthError("Chưa cấu hình GOOGLE_CLIENT_ID để xác minh Google ID Token.", 503, "google_not_configured");
  }
  const token = String(idToken || "").trim();
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new GoogleOAuthError("Google ID Token không đúng định dạng JWT 3 phần.", 401, "invalid_token_format");
  }
  let header: Record<string, unknown>;
  let claims: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    throw new GoogleOAuthError("Không đọc được header/payload của Google ID Token.", 401, "invalid_token_json");
  }
  if (!header || typeof header !== "object" || !claims || typeof claims !== "object") {
    throw new GoogleOAuthError("Cấu trúc Google ID Token không hợp lệ.", 401, "invalid_token_structure");
  }
  if (header.alg !== "RS256") {
    throw new GoogleOAuthError("Thuật toán ký token không được chấp nhận (yêu cầu RS256).", 401, "invalid_alg");
  }
  if (typeof header.kid !== "string" || !header.kid.trim()) {
    throw new GoogleOAuthError("Google ID Token thiếu khóa định danh (kid).", 401, "missing_kid");
  }

  let jwk: Record<string, unknown> | undefined;
  if (options?.jwksOverride) {
    jwk = options.jwksOverride.find((k) => k.kid === header.kid);
  } else {
    const keys = await fetchGoogleJwks(false);
    jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) {
      const refreshed = await fetchGoogleJwks(true);
      jwk = refreshed.find((k) => k.kid === header.kid);
    }
  }
  if (!jwk) {
    throw new GoogleOAuthError("Không tìm thấy khóa công khai Google khớp với ID Token.", 401, "unknown_kid");
  }

  let ok = false;
  try {
    const pubKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
    ok = crypto.verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), pubKey, Buffer.from(parts[2], "base64url"));
  } catch {
    ok = false;
  }
  if (!ok) {
    throw new GoogleOAuthError("Chữ ký mật mã của Google ID Token không hợp lệ.", 401, "invalid_signature");
  }

  if (!["https://accounts.google.com", "accounts.google.com"].includes(String(claims.iss || ""))) {
    throw new GoogleOAuthError("Issuer của Google ID Token không hợp lệ.", 401, "invalid_issuer");
  }

  const aud = claims.aud;
  if (Array.isArray(aud)) {
    if (!aud.includes(audience)) {
      throw new GoogleOAuthError("Audience của Google ID Token không khớp ứng dụng.", 401, "invalid_audience");
    }
    if (claims.azp && String(claims.azp) !== audience) {
      throw new GoogleOAuthError("Authorized party (azp) của Google ID Token không khớp ứng dụng.", 401, "invalid_azp");
    }
  } else if (typeof aud === "string") {
    if (aud !== audience) {
      throw new GoogleOAuthError("Audience của Google ID Token không khớp ứng dụng.", 401, "invalid_audience");
    }
  } else {
    throw new GoogleOAuthError("Google ID Token thiếu claim audience.", 401, "missing_audience");
  }

  const now = options?.nowTs ?? Math.floor(Date.now() / 1000);
  const leeway = options?.leewaySeconds ?? 60;
  if (typeof claims.exp !== "number" || typeof claims.iat !== "number") {
    throw new GoogleOAuthError("Google ID Token thiếu thời gian phát hành hoặc hết hạn.", 401, "missing_timestamps");
  }
  if (Math.floor(claims.exp) <= now - leeway) {
    throw new GoogleOAuthError("Google ID Token đã hết hạn. Vui lòng thử đăng nhập lại.", 401, "token_expired");
  }
  if (Math.floor(claims.iat) > now + leeway) {
    throw new GoogleOAuthError("Thời gian phát hành Google ID Token không hợp lệ.", 401, "invalid_iat");
  }

  if (expectedNonce !== null) {
    const tokenNonce = typeof claims.nonce === "string" ? claims.nonce : "";
    const a = Buffer.from(tokenNonce, "utf8");
    const b = Buffer.from(expectedNonce, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new GoogleOAuthError("OIDC nonce không khớp phiên xác thực.", 401, "invalid_nonce");
    }
  }

  const sub = String(claims.sub || "").trim();
  const email = normalizeEmail(String(claims.email || ""));
  const emailVerified = claims.email_verified === true;
  if (!sub) throw new GoogleOAuthError("Google ID Token thiếu định danh người dùng (sub).", 401, "missing_sub");
  if (!email) throw new GoogleOAuthError("Google không cung cấp địa chỉ email cho tài khoản này.", 400, "missing_email");
  if (!emailVerified) {
    throw new GoogleOAuthError(
      "Email Google chưa được xác minh. CashFlow Guard AI yêu cầu tài khoản Google đã xác minh email để đảm bảo an toàn tài chính.",
      403,
      "email_not_verified",
    );
  }

  return {
    sub,
    email,
    email_verified: true,
    name: String(claims.name || email.split("@")[0]).trim(),
    picture: claims.picture ? String(claims.picture).trim() : null,
  };
}

// --- VietQR.vn Official Callback HS256 JWT ---
function getCallbackSigningKey(): Buffer {
  const raw = env("VIETQR_CALLBACK_SECRET") || env("JWT_SECRET") || env("SESSION_SECRET") || env("VIETQR_CALLBACK_PASSWORD") || "vietqr-ephemeral";
  return crypto.createHash("sha256").update(`vietqr-callback:${raw}`).digest();
}

function issueVietQrCallbackToken(subject: string) {
  const ttl = Math.max(60, Math.min(3600, Number(env("VIETQR_CALLBACK_TOKEN_TTL", "300")) || 300));
  const now = Math.floor(Date.now() / 1000);
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ iss: "cashflow-guard-vietqr-callback", sub: subject, scope: "vietqr:transaction-sync", iat: now, exp: now + ttl, jti: randomHex(6) }),
  ).toString("base64url");
  const sig = crypto.createHmac("sha256", getCallbackSigningKey()).update(`${h}.${p}`).digest("base64url");
  return { access_token: `${h}.${p}.${sig}`, token_type: "Bearer", expires_in: ttl };
}

function verifyVietQrCallbackBearer(authHeader: string | null): boolean {
  const user = env("VIETQR_CALLBACK_USERNAME");
  const pass = env("VIETQR_CALLBACK_PASSWORD");
  if (!user || !pass) return false;
  if (!authHeader || !authHeader.startsWith("Bearer ")) return false;
  const parts = authHeader.slice(7).trim().split(".");
  if (parts.length !== 3) return false;
  try {
    const expectedSig = crypto.createHmac("sha256", getCallbackSigningKey()).update(`${parts[0]}.${parts[1]}`).digest();
    const gotSig = Buffer.from(parts[2], "base64url");
    if (expectedSig.length !== gotSig.length || !crypto.timingSafeEqual(expectedSig, gotSig)) return false;
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return (
      payload.iss === "cashflow-guard-vietqr-callback" &&
      payload.scope === "vietqr:transaction-sync" &&
      Number(payload.exp || 0) > Math.floor(Date.now() / 1000) &&
      payload.sub === user
    );
  } catch {
    return false;
  }
}

function verifyOptionalVietQrSignature(params: {
  bankAccount: string;
  amountVnd: number;
  txId: string;
  refNum: string;
  providedSign: string | null;
}): boolean {
  const signSecret = env("VIETQR_CALLBACK_SIGN_SECRET");
  if (!signSecret) return true;
  if (!params.providedSign) return false;
  const canonical = `${params.bankAccount}|${params.amountVnd}|${params.txId}|${params.refNum}`;
  const expected = crypto.createHmac("sha256", signSecret).update(canonical, "utf8").digest("hex").toLowerCase();
  const got = params.providedSign.trim().toLowerCase();
  if (got.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(got, "utf8"), Buffer.from(expected, "utf8"));
}

export async function handleVietQrTokenGenerate(req: Request): Promise<NextResponse> {
  const ip = clientIp(req);
  if (!checkRateLimit(`vietqr_token:${ip}`, 60, 60)) {
    return jsonRes({ status: "FAILED", message: "RATE_LIMIT_EXCEEDED" }, 429);
  }
  const user = env("VIETQR_CALLBACK_USERNAME");
  const pass = env("VIETQR_CALLBACK_PASSWORD");
  if (!user || !pass) return jsonRes({ status: "FAILED", message: "CALLBACK_NOT_CONFIGURED" }, 503);
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Basic ")) return jsonRes({ status: "FAILED", message: "INVALID_AUTH_HEADER" }, 401);
  try {
    const decoded = Buffer.from(auth.slice(6).trim(), "base64").toString("utf8");
    const idx = decoded.indexOf(":");
    if (idx < 0) return jsonRes({ status: "FAILED", message: "INVALID_BASIC_FORMAT" }, 401);
    const u = decoded.slice(0, idx);
    const p = decoded.slice(idx + 1);
    const uOk = u.length === user.length && crypto.timingSafeEqual(Buffer.from(u), Buffer.from(user));
    const pOk = p.length === pass.length && crypto.timingSafeEqual(Buffer.from(p), Buffer.from(pass));
    if (!uOk || !pOk) return jsonRes({ status: "FAILED", message: "INVALID_CREDENTIALS" }, 401);
    return jsonRes(issueVietQrCallbackToken(u), 200);
  } catch {
    return jsonRes({ status: "FAILED", message: "INVALID_BASIC_ENCODING" }, 401);
  }
}

export async function handleVietQrTransactionSync(req: Request): Promise<NextResponse> {
  const ip = clientIp(req);
  if (!checkRateLimit(`vietqr_sync:${ip}`, 120, 60)) {
    return jsonRes({ error: true, errorReason: "RATE_LIMIT_EXCEEDED", toastMessage: "Too many callback requests", object: null }, 429);
  }
  if (!env("VIETQR_CALLBACK_USERNAME") || !env("VIETQR_CALLBACK_PASSWORD")) {
    return jsonRes({ error: true, errorReason: "CALLBACK_NOT_CONFIGURED", toastMessage: "Callback chưa cấu hình", object: null }, 503);
  }
  if (!verifyVietQrCallbackBearer(req.headers.get("authorization"))) {
    return jsonRes({ error: true, errorReason: "INVALID_TOKEN", toastMessage: "Invalid or expired Bearer token", object: null }, 401);
  }
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const txId = String(body.transactionid || body.referencenumber || "").trim();
  const refNum = String(body.referencenumber || "").trim();
  const amount = Math.round(Number(body.amount || 0));
  const transType = String(body.transType || "C").trim().toUpperCase();
  const content = String(body.content || "");
  const orderId = String(body.orderId || "").trim();
  const bankAccRaw = String(body.bankaccount || "").trim();
  const bankAcc = bankAccRaw.replace(/\s+/g, "");
  const masked = bankAcc.length > 4 ? `****${bankAcc.slice(-4)}` : bankAcc ? "****" : "—";
  if (!txId || !Number.isSafeInteger(amount) || amount <= 0) {
    return jsonRes({ error: true, errorReason: "INVALID_PARAM", toastMessage: "Invalid transactionid or amount", object: null }, 400);
  }

  const providedSign = typeof body.sign === "string" ? body.sign : null;
  if (!verifyOptionalVietQrSignature({ bankAccount: bankAccRaw, amountVnd: amount, txId, refNum, providedSign })) {
    const db = getDb();
    recordSecurityEvent(db, {
      user_id: null,
      event_type: "vietqr_sync_invalid_signature",
      severity: "danger",
      description: `Chữ ký sign của callback VietQR.vn không hợp lệ (tx=${txId}).`,
      ip_address: ip,
    });
    return jsonRes({ error: true, errorReason: "INVALID_SIGNATURE", toastMessage: "Invalid callback payload signature", object: null }, 401);
  }

  const db = getDb();
  const refTxId = `CFG-VQR-${randomHex(6)}`;
  const nowIso = nowUtcIso();
  const recDate = nowIso.slice(0, 10);

  db.exec("BEGIN IMMEDIATE");
  try {
    if (transType !== "C") {
      db.prepare(
        `INSERT INTO vietqr_callback_logs (ref_transaction_id, transaction_id, reference_number, order_id, matched_reference, invoice_id, bank_account_masked, amount_vnd, trans_type, content, transaction_time_ms, reconcile_result, error_reason, ip_address, created_at)
         VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, 'ignored_debit', '000', ?, ?)`,
      ).run(refTxId, txId, refNum, orderId, masked, amount, transType, content.slice(0, 250), Number(body.transactiontime || 0) || null, ip, nowIso);
      db.exec("COMMIT");
      return jsonRes({ error: false, errorReason: "000", toastMessage: "Debit acknowledged", object: { reftransactionid: refTxId } });
    }

    const seen = db.prepare("SELECT result, reference, invoice_id FROM payment_events WHERE transaction_id = ?").get(txId) as
      | { result: string; reference: string; invoice_id: string | null }
      | undefined;
    if (seen) {
      db.prepare(
        `INSERT INTO vietqr_callback_logs (ref_transaction_id, transaction_id, reference_number, order_id, matched_reference, invoice_id, bank_account_masked, amount_vnd, trans_type, content, transaction_time_ms, reconcile_result, error_reason, ip_address, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'C', ?, ?, 'duplicate', '000', ?, ?)`,
      ).run(refTxId, txId, refNum, orderId, seen.reference, seen.invoice_id, masked, amount, content.slice(0, 250), Number(body.transactiontime || 0) || null, ip, nowIso);
      db.exec("COMMIT");
      return jsonRes({ error: false, errorReason: "000", toastMessage: "Duplicate ignored", object: { reftransactionid: refTxId } });
    }

    const refMatches = `${orderId} ${content}`.toUpperCase().match(/(DEMO-QR-\d+|QR-[A-Z0-9-]+)/);
    const candidateRef = refMatches ? refMatches[1] : orderId.toUpperCase();
    const pr = candidateRef
      ? (db.prepare("SELECT * FROM payment_requests WHERE UPPER(reference) = ?").get(candidateRef) as Record<string, unknown> | undefined)
      : undefined;

    let result = "unknown_reference";
    const matchedRef = pr ? String(pr.reference) : candidateRef || "UNKNOWN";
    const invoiceId = pr ? String(pr.invoice_id) : null;

    if (pr) {
      if (pr.status !== "pending") result = "request_closed";
      else if (Number(pr.amount_vnd) !== amount) result = "amount_mismatch";
      else {
        const bill = db.prepare("SELECT amount_vnd, status FROM bills WHERE bill_id = ? AND direction = 'receivable'").get(String(pr.invoice_id)) as
          | { amount_vnd: number; status: string }
          | undefined;
        const paidRow = db.prepare("SELECT COALESCE(SUM(amount_vnd), 0) AS total FROM payment_events WHERE invoice_id = ? AND result = 'recorded'").get(String(pr.invoice_id)) as
          | { total: number }
          | undefined;
        const rem = bill ? Number(bill.amount_vnd) - Number(paidRow?.total || 0) : 0;
        result = !bill || bill.status === "paid" || amount > rem ? "amount_mismatch" : "recorded";
      }
    }

    db.prepare(
      "INSERT INTO payment_events (transaction_id, reference, amount_vnd, result, invoice_id, recorded_on, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(txId, matchedRef, amount, result, invoiceId, recDate, nowIso);

    if (result === "amount_mismatch" && pr) {
      db.prepare("UPDATE payment_requests SET status = 'needs_review' WHERE request_id = ?").run(String(pr.request_id));
    } else if (result === "recorded" && pr) {
      db.prepare("UPDATE payment_requests SET status = 'paid' WHERE request_id = ?").run(String(pr.request_id));
      db.prepare("UPDATE accounts SET balance_vnd = balance_vnd + ?, updated_at = ? WHERE id = 1").run(amount, nowIso);
      // Mark matching confirmed promise(s) as received so forecast never double-counts cash
      let remainingToSettle = amount;
      const openPromises = db
        .prepare("SELECT promise_id, amount_vnd FROM promises WHERE bill_id = ? AND status = 'confirmed' ORDER BY due_date ASC, promise_id ASC")
        .all(String(pr.invoice_id)) as Array<{ promise_id: string; amount_vnd: number }>;
      const exactMatch = openPromises.find((p) => Number(p.amount_vnd) === amount);
      if (exactMatch) {
        db.prepare("UPDATE promises SET status = 'received' WHERE promise_id = ?").run(exactMatch.promise_id);
      } else {
        for (const p of openPromises) {
          if (remainingToSettle <= 0) break;
          const pAmt = Number(p.amount_vnd);
          if (remainingToSettle >= pAmt) {
            db.prepare("UPDATE promises SET status = 'received' WHERE promise_id = ?").run(p.promise_id);
            remainingToSettle -= pAmt;
          }
        }
      }
      const paidTotal = (
        db.prepare("SELECT COALESCE(SUM(amount_vnd), 0) AS total FROM payment_events WHERE invoice_id = ? AND result = 'recorded'").get(String(pr.invoice_id)) as {
          total: number;
        }
      ).total;
      const billRow = db.prepare("SELECT amount_vnd FROM bills WHERE bill_id = ?").get(String(pr.invoice_id)) as { amount_vnd: number } | undefined;
      if (billRow && Number(paidTotal) >= Number(billRow.amount_vnd)) {
        db.prepare("UPDATE bills SET status = 'paid' WHERE bill_id = ?").run(String(pr.invoice_id));
      }
    }

    db.prepare(
      `INSERT INTO vietqr_callback_logs (ref_transaction_id, transaction_id, reference_number, order_id, matched_reference, invoice_id, bank_account_masked, amount_vnd, trans_type, content, transaction_time_ms, reconcile_result, error_reason, ip_address, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'C', ?, ?, ?, '000', ?, ?)`,
    ).run(refTxId, txId, refNum, orderId, matchedRef, invoiceId, masked, amount, content.slice(0, 250), Number(body.transactiontime || 0) || null, result, ip, nowIso);

    db.exec("COMMIT");
    return jsonRes({ error: false, errorReason: "000", toastMessage: result === "recorded" ? "Success" : `Acknowledged (${result})`, object: { reftransactionid: refTxId } });
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export async function handleAuthAndVietQrRoute(req: Request, segments: string[]): Promise<NextResponse | null> {
  const pathStr = "/" + segments.join("/");
  const method = req.method.toUpperCase();
  const db = getDb();
  const url = new URL(req.url);

  // Official VietQR.vn Callback routes under /api/*
  if (method === "POST" && (pathStr === "/token_generate" || pathStr === "/vietqr/token_generate")) {
    return handleVietQrTokenGenerate(req);
  }
  if (method === "POST" && pathStr === "/vietqr/transaction-sync") {
    return handleVietQrTransactionSync(req);
  }
  if (method === "GET" && pathStr === "/vietqr/callback/status") {
    return jsonRes(getPublicVietQrCallbackStatus());
  }

  // --- AUTH ---
  if (method === "GET" && pathStr === "/auth/me") {
    const sess = loadActiveUserSession(req);
    const google = getPublicGoogleStatus();
    const zalo = getPublicZaloStatus();
    if (!sess) {
      return jsonRes({ authenticated: false, session_id: null, csrf_token: null, user: null, google, zalo });
    }
    return jsonRes({
      authenticated: true,
      csrf_token: sess.csrf_token,
      session_id: sess.session_id,
      user: formatPublicUser(sess.user_row, sess.auth_method),
      google,
      zalo,
    });
  }

  if (method === "GET" && pathStr === "/zalo/status") {
    return jsonRes(getPublicZaloStatus());
  }

  if (method === "GET" && pathStr === "/auth/zalo/config") {
    const z = getPublicZaloStatus();
    return jsonRes({
      configured: z.configured,
      app_id: z.app_id,
      redirect_uri: z.redirect_uri,
    });
  }

  if (method === "POST" && pathStr === "/auth/zalo/config") {
    const sess = loadActiveUserSession(req);
    if (!sess) return jsonRes({ detail: "Bạn chưa đăng nhập." }, 401);
    const body = (await req.json().catch(() => ({}))) as { redirect_uri?: string };
    const uri = String(body.redirect_uri || "").trim();
    if (!/^https?:\/\/.+/.test(uri)) return jsonRes({ detail: "Redirect URI không hợp lệ." }, 422);
    db.prepare(
      "INSERT OR REPLACE INTO platform_settings (key, value_json, updated_by, updated_at) VALUES ('zalo_redirect_uri', ?, ?, ?)",
    ).run(JSON.stringify(uri), sess.user_id, nowUtcIso());
    return jsonRes({ ok: true, redirect_uri: uri });
  }

  if (method === "GET" && pathStr === "/auth/zalo/login-url") {
    const appId = env("ZALO_APP_ID");
    const appSecret = env("ZALO_APP_SECRET");
    if (!appId || !appSecret) {
      return jsonRes({ detail: "Zalo OAuth chưa cấu hình ZALO_APP_ID và ZALO_APP_SECRET." }, 503);
    }
    const scope = url.searchParams.get("scope") === "oa" ? "oa" : "user";
    const origin = sanitizeFrontendOrigin(url.searchParams.get("frontend_origin"));
    const redirectUri = url.searchParams.get("redirect_uri") || getPublicZaloStatus().redirect_uri;
    const state = randomToken(24);
    const verifier = randomToken(48);
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const nowIso = nowUtcIso();
    const expIso = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    db.prepare(
      `INSERT INTO oauth_states (state, provider, purpose, code_verifier, nonce, user_id, frontend_origin, redirect_uri, created_at, expires_at)
       VALUES (?, 'zalo', ?, ?, ?, NULL, ?, ?, ?, ?)`,
    ).run(state, scope, verifier, randomToken(16), origin, redirectUri, nowIso, expIso);
    const baseAuth = scope === "oa" ? "https://oauth.zaloapp.com/v4/oa/permission" : "https://oauth.zaloapp.com/v4/permission";
    const qs = new URLSearchParams({
      app_id: appId,
      redirect_uri: redirectUri,
      code_challenge: challenge,
      state,
    });
    return jsonRes({
      authorize_url: `${baseAuth}?${qs.toString()}`,
      state,
      code_challenge: challenge,
      redirect_uri: redirectUri,
      scope,
      frontend_origin: origin,
    });
  }

  if (method === "POST" && pathStr === "/auth/zalo/exchange-code") {
    const body = (await req.json().catch(() => ({}))) as { code?: string; state?: string };
    const state = String(body.state || "").trim();
    const code = String(body.code || "").trim();
    if (!code || !state) return jsonRes({ detail: "Thiếu mã code hoặc state xác thực Zalo." }, 422);
    const row = db.prepare("SELECT * FROM oauth_states WHERE state = ? AND provider = 'zalo'").get(state) as Record<string, unknown> | undefined;
    if (row) db.prepare("DELETE FROM oauth_states WHERE state = ?").run(state);
    if (!row || String(row.expires_at) <= nowUtcIso()) {
      return jsonRes({ detail: "State xác thực Zalo không hợp lệ hoặc đã hết hạn." }, 400);
    }
    return jsonRes({ detail: "Đổi mã Zalo OAuth yêu cầu chạy với FastAPI hoặc cấu hình kết nối Zalo OA." }, 503);
  }

  if (method === "POST" && pathStr === "/auth/exchange-ticket") {
    return jsonRes({ detail: "Ticket xác thực không hợp lệ hoặc đã hết hạn." }, 400);
  }

  if (method === "POST" && pathStr === "/zalo/webhook") {
    const oaSecret = env("ZALO_OA_SECRET_KEY");
    const appId = env("ZALO_APP_ID");
    const macHeader = (req.headers.get("x-zevent-signature") || "").trim();
    const rawBody = await req.text();
    if (rawBody.length > 65536) return jsonRes({ detail: "Webhook payload quá lớn." }, 413);
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawBody || "{}");
    } catch {
      return jsonRes({ detail: "Payload JSON không hợp lệ." }, 400);
    }
    if (!oaSecret || !appId || !macHeader.startsWith("mac=")) {
      return jsonRes({ detail: "Chữ ký Zalo Webhook không hợp lệ." }, 401);
    }
    const ts = String(parsed.timestamp || "");
    const expectedMac = crypto.createHash("sha256").update(`${appId}${rawBody}${ts}${oaSecret}`, "utf8").digest("hex");
    const gotMac = macHeader.slice(4).trim().toLowerCase();
    if (gotMac.length !== expectedMac.length || !crypto.timingSafeEqual(Buffer.from(gotMac), Buffer.from(expectedMac))) {
      return jsonRes({ detail: "Chữ ký MAC Zalo Webhook không khớp." }, 401);
    }
    return jsonRes({ ok: true, event_name: parsed.event_name || "unknown" });
  }

  if (method === "POST" && pathStr === "/zalo/messages/send") {
    const sess = loadActiveUserSession(req);
    if (!sess) return jsonRes({ detail: "Bạn chưa đăng nhập." }, 401);
    const csrfErr = requireCsrf(req, sess);
    if (csrfErr) return csrfErr;
    const accessToken = env("ZALO_OA_ACCESS_TOKEN");
    if (!accessToken) {
      return jsonRes({ detail: "Chưa kết nối Zalo OA (thiếu ZALO_OA_ACCESS_TOKEN)." }, 503);
    }
    const body = (await req.json().catch(() => ({}))) as { user_id?: string; text?: string };
    const uid = String(body.user_id || "").trim();
    const text = String(body.text || "").trim();
    if (!uid || !text) return jsonRes({ detail: "Thiếu user_id hoặc nội dung tin nhắn." }, 422);
    const r = await fetch("https://openapi.zalo.me/v3.0/oa/message/cs", {
      method: "POST",
      headers: { "Content-Type": "application/json", access_token: accessToken },
      body: JSON.stringify({ recipient: { user_id: uid }, message: { text } }),
    });
    const out = await r.json().catch(() => ({ error: -1, message: "Zalo OA error" }));
    return jsonRes(out, r.ok ? 200 : 502);
  }

  if (method === "POST" && pathStr === "/auth/register") {
    const ip = clientIp(req);
    if (isIpBlocked(ip)) {
      return jsonRes({ detail: "Địa chỉ IP này hiện đang bị hạn chế truy cập." }, 403);
    }
    if (!checkRateLimit(`register:${ip}`, 15, 300)) {
      return jsonRes({ detail: "Quá nhiều yêu cầu đăng ký. Vui lòng thử lại sau." }, 429);
    }
    const body = (await req.json().catch(() => ({}))) as { email?: string; password?: string; full_name?: string };
    const email = normalizeEmail(body.email || "");
    const fullName = String(body.full_name || "").trim();
    if (!isValidEmail(email)) return jsonRes({ detail: "Địa chỉ email không hợp lệ." }, 422);
    if (fullName.length < 2) return jsonRes({ detail: "Họ và tên phải có ít nhất 2 ký tự." }, 422);
    const pwErr = validatePasswordStrength(body.password || "", 8);
    if (pwErr) return jsonRes({ detail: pwErr }, 422);

    const existing = db.prepare("SELECT id FROM users WHERE LOWER(email) = ?").get(email);
    if (existing) return jsonRes({ detail: "Email này đã được đăng ký. Vui lòng đăng nhập hoặc chọn Quên mật khẩu." }, 409);

    const approvalSetting = db.prepare("SELECT value_json FROM platform_settings WHERE key = 'require_signup_approval'").get() as
      | { value_json?: string }
      | undefined;
    const requireApproval = approvalSetting?.value_json === "true";
    const initialStatus = requireApproval ? "pending_approval" : "active";

    const uid = `USR-${randomHex(8)}`;
    const nowIso = nowUtcIso();
    db.prepare(
      `INSERT INTO users (id, email, email_verified, password_hash, full_name, avatar_url, role, status, created_at, updated_at)
       VALUES (?, ?, 0, ?, ?, NULL, 'user', ?, ?, ?)`,
    ).run(uid, email, hashPassword(body.password || ""), fullName, initialStatus, nowIso, nowIso);
    db.prepare("INSERT OR IGNORE INTO organization_members (org_id, user_id, org_role, joined_at) VALUES ('ORG-DEFAULT-01', ?, 'member', ?)").run(uid, nowIso);

    recordSecurityEvent(db, {
      user_id: uid,
      event_type: "account_registered",
      severity: "info",
      description: "Đăng ký tài khoản mới bằng Email và Mật khẩu.",
      ip_address: ip,
      user_agent: req.headers.get("user-agent"),
    });
    const userRow = db.prepare("SELECT * FROM users WHERE id = ?").get(uid) as Record<string, unknown>;
    if (requireApproval) {
      return jsonRes(
        { authenticated: false, pending_approval: true, message: "Tài khoản đã được tạo và đang chờ quản trị viên phê duyệt.", user: formatPublicUser(userRow, "password") },
        201,
      );
    }
    const sess = createUserSession(uid, "password", req, false);
    return jsonRes(
      { authenticated: true, csrf_token: sess.csrf_token, session_id: sess.session_id, user: formatPublicUser(userRow, "password") },
      201,
      { "Set-Cookie": buildCookieHeader(USER_COOKIE_NAME, sess.token, { maxAge: sess.maxAge, secure: isSecureCookie(req) }) },
    );
  }

  if (method === "POST" && pathStr === "/auth/login") {
    const ip = clientIp(req);
    const blocked = db.prepare("SELECT expires_at FROM blocked_ips WHERE ip_address = ?").get(ip) as { expires_at?: string | null } | undefined;
    if (blocked && (!blocked.expires_at || blocked.expires_at > nowUtcIso())) {
      return jsonRes({ detail: "Địa chỉ IP này hiện đang bị hạn chế truy cập." }, 403);
    }
    if (!checkRateLimit(`login:${ip}`, 30, 300)) {
      return jsonRes({ detail: "Quá nhiều lần đăng nhập. Vui lòng thử lại sau ít phút." }, 429);
    }
    const body = (await req.json().catch(() => ({}))) as { email?: string; password?: string; remember_me?: boolean };
    const email = normalizeEmail(body.email || "");
    if (!isValidEmail(email)) return jsonRes({ detail: "Vui lòng nhập địa chỉ email hợp lệ." }, 422);

    const userRow = db.prepare("SELECT * FROM users WHERE LOWER(email) = ?").get(email) as Record<string, unknown> | undefined;
    if (userRow && !userRow.password_hash) {
      const hasGoogle = db
        .prepare("SELECT 1 FROM auth_providers WHERE user_id = ? AND provider = 'google'")
        .get(String(userRow.id));
      if (hasGoogle) {
        return jsonRes(
          {
            detail:
              "Tài khoản này đăng ký bằng Google và chưa thiết lập mật khẩu. Vui lòng nhấn 'Tiếp tục với Google' để đăng nhập.",
          },
          400,
        );
      }
    }
    if (!userRow || !verifyPassword(body.password || "", userRow.password_hash as string | null)) {
      recordSecurityEvent(db, {
        user_id: userRow ? String(userRow.id) : null,
        event_type: "login_failed",
        severity: "warning",
        description: "Đăng nhập thất bại: email hoặc mật khẩu không chính xác.",
        ip_address: ip,
        user_agent: req.headers.get("user-agent"),
      });
      return jsonRes({ detail: "Email hoặc mật khẩu không chính xác." }, 401);
    }
    if (userRow.status === "locked") return jsonRes({ detail: "Tài khoản đang bị khóa. Vui lòng liên hệ quản trị viên." }, 403);
    if (userRow.status === "disabled") return jsonRes({ detail: "Tài khoản đã bị vô hiệu hóa." }, 403);
    if (userRow.status === "pending_approval") return jsonRes({ detail: "Tài khoản đang chờ phê duyệt." }, 403);

    const sess = createUserSession(String(userRow.id), "password", req, Boolean(body.remember_me));
    recordSecurityEvent(db, {
      user_id: String(userRow.id),
      event_type: "login_success",
      severity: "info",
      description: "Đăng nhập thành công bằng Email và Mật khẩu.",
      ip_address: ip,
      user_agent: req.headers.get("user-agent"),
    });
    const fresh = db.prepare("SELECT * FROM users WHERE id = ?").get(String(userRow.id)) as Record<string, unknown>;
    return jsonRes(
      { authenticated: true, csrf_token: sess.csrf_token, session_id: sess.session_id, user: formatPublicUser(fresh, "password") },
      200,
      { "Set-Cookie": buildCookieHeader(USER_COOKIE_NAME, sess.token, { maxAge: sess.maxAge, secure: isSecureCookie(req) }) },
    );
  }

  if (method === "POST" && pathStr === "/auth/logout") {
    const sess = loadActiveUserSession(req);
    if (sess) {
      db.prepare("UPDATE user_sessions SET revoked_at = ? WHERE session_id = ?").run(nowUtcIso(), sess.session_id);
      recordSecurityEvent(db, { user_id: sess.user_id, event_type: "logout", severity: "info", description: "Đăng xuất khỏi thiết bị hiện tại.", ip_address: clientIp(req) });
    }
    return jsonRes({ ok: true }, 200, { "Set-Cookie": buildCookieHeader(USER_COOKIE_NAME, "", { maxAge: 0, secure: isSecureCookie(req) }) });
  }

  if (method === "POST" && pathStr === "/auth/logout-all") {
    const sess = loadActiveUserSession(req);
    if (!sess) return jsonRes({ detail: "Bạn chưa đăng nhập." }, 401);
    const csrfErr = requireCsrf(req, sess);
    if (csrfErr) return csrfErr;
    const body = (await req.json().catch(() => ({}))) as { keep_current?: boolean };
    const nowIso = nowUtcIso();
    const res = body.keep_current
      ? db.prepare("UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND session_id != ? AND revoked_at IS NULL").run(nowIso, sess.user_id, sess.session_id)
      : db.prepare("UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").run(nowIso, sess.user_id);
    recordSecurityEvent(db, {
      user_id: sess.user_id,
      event_type: "logout_all",
      severity: "warning",
      description: body.keep_current
        ? `Thu hồi ${Number(res.changes || 0)} phiên đăng nhập trên các thiết bị khác.`
        : `Đăng xuất toàn bộ thiết bị (${Number(res.changes || 0)} phiên).`,
      ip_address: clientIp(req),
      user_agent: req.headers.get("user-agent"),
    });
    const headers: Record<string, string> = {};
    if (!body.keep_current) headers["Set-Cookie"] = buildCookieHeader(USER_COOKIE_NAME, "", { maxAge: 0, secure: isSecureCookie(req) });
    return jsonRes({ ok: true, revoked_count: Number(res.changes || 0), signed_out_current: !body.keep_current }, 200, headers);
  }

  if (method === "POST" && pathStr === "/auth/forgot-password") {
    const ip = clientIp(req);
    if (!checkRateLimit(`forgot:${ip}`, 10, 300)) {
      return jsonRes({ detail: "Quá nhiều yêu cầu đặt lại mật khẩu. Vui lòng thử lại sau." }, 429);
    }
    const body = (await req.json().catch(() => ({}))) as { email?: string };
    const email = normalizeEmail(body.email || "");
    if (!isValidEmail(email)) return jsonRes({ detail: "Vui lòng nhập địa chỉ email hợp lệ." }, 422);
    const userRow = db.prepare("SELECT id, password_hash, status FROM users WHERE LOWER(email) = ?").get(email) as
      | { id: string; password_hash: string | null; status: string }
      | undefined;
    if (userRow && userRow.status === "active") {
      if (userRow.password_hash) {
        db.prepare("DELETE FROM password_reset_tokens WHERE user_id = ? AND used_at IS NULL").run(userRow.id);
        const rawReset = randomToken(32);
        const nowIso = nowUtcIso();
        const expIso = new Date(Date.now() + 30 * 60 * 1000).toISOString();
        db.prepare(
          "INSERT INTO password_reset_tokens (token_sha256, user_id, expires_at, used_at, created_at) VALUES (?, ?, ?, NULL, ?)",
        ).run(sha256Hex(rawReset), userRow.id, expIso, nowIso);
        recordSecurityEvent(db, {
          user_id: userRow.id,
          event_type: "password_reset_requested",
          severity: "info",
          description: "Đã tạo yêu cầu đặt lại mật khẩu (token dùng một lần, hết hạn sau 30 phút).",
          ip_address: ip,
          user_agent: req.headers.get("user-agent"),
        });
      } else {
        recordSecurityEvent(db, {
          user_id: userRow.id,
          event_type: "password_reset_skipped_oauth_only",
          severity: "info",
          description: "Yêu cầu quên mật khẩu cho tài khoản chỉ dùng Google (không tạo token đặt mật khẩu nội bộ).",
          ip_address: ip,
          user_agent: req.headers.get("user-agent"),
        });
      }
    }
    return jsonRes({
      ok: true,
      message:
        "Nếu email tồn tại trong hệ thống và hỗ trợ đăng nhập bằng mật khẩu, hướng dẫn đặt lại mật khẩu có hiệu lực trong 30 phút sẽ được gửi đi.",
    });
  }

  if (method === "POST" && pathStr === "/auth/reset-password") {
    const ip = clientIp(req);
    if (!checkRateLimit(`reset:${ip}`, 10, 300)) {
      return jsonRes({ detail: "Quá nhiều lần thử đặt lại mật khẩu. Vui lòng thử lại sau." }, 429);
    }
    const body = (await req.json().catch(() => ({}))) as { token?: string; new_password?: string };
    const rawToken = String(body.token || "").trim();
    if (rawToken.length < 16) return jsonRes({ detail: "Mã đặt lại mật khẩu không hợp lệ." }, 422);
    const pwErr = validatePasswordStrength(body.new_password || "", 8);
    if (pwErr) return jsonRes({ detail: pwErr }, 422);

    const nowIso = nowUtcIso();
    const tokenHash = sha256Hex(rawToken);
    const rec = db
      .prepare("SELECT token_sha256, user_id, expires_at, used_at FROM password_reset_tokens WHERE token_sha256 = ?")
      .get(tokenHash) as { token_sha256: string; user_id: string; expires_at: string; used_at: string | null } | undefined;
    if (!rec || rec.used_at !== null || rec.expires_at <= nowIso) {
      return jsonRes({ detail: "Liên kết hoặc mã đặt lại mật khẩu không hợp lệ hoặc đã hết hạn." }, 400);
    }
    db.prepare("UPDATE password_reset_tokens SET used_at = ? WHERE token_sha256 = ?").run(nowIso, tokenHash);
    db.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").run(hashPassword(body.new_password || ""), nowIso, rec.user_id);
    const rev = db.prepare("UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").run(nowIso, rec.user_id);
    recordSecurityEvent(db, {
      user_id: rec.user_id,
      event_type: "password_reset_completed",
      severity: "warning",
      description: `Đặt lại mật khẩu thành công và đã thu hồi ${Number(rev.changes || 0)} phiên đăng nhập cũ.`,
      ip_address: ip,
      user_agent: req.headers.get("user-agent"),
    });
    return jsonRes(
      { ok: true, message: "Đặt lại mật khẩu thành công. Toàn bộ phiên đăng nhập trước đó đã được thu hồi để đảm bảo an toàn." },
      200,
      { "Set-Cookie": buildCookieHeader(USER_COOKIE_NAME, "", { maxAge: 0, secure: isSecureCookie(req) }) },
    );
  }

  // --- GOOGLE OAUTH 2.0 ---
  if (method === "GET" && pathStr === "/auth/google/status") {
    return jsonRes(getPublicGoogleStatus());
  }

  if ((method === "GET" && pathStr === "/auth/google/start") || (method === "POST" && pathStr === "/auth/google/link/start")) {
    const ip = clientIp(req);
    if (isIpBlocked(ip)) return jsonRes({ detail: "Địa chỉ IP này hiện đang bị hạn chế truy cập." }, 403);
    if (!checkRateLimit(`google_start:${ip}`, 30, 300)) {
      return jsonRes({ detail: "Quá nhiều yêu cầu xác thực Google. Vui lòng thử lại sau ít phút." }, 429);
    }
    const clientId = env("GOOGLE_CLIENT_ID");
    const clientSecret = env("GOOGLE_CLIENT_SECRET");
    if (!clientId || !clientSecret) {
      return jsonRes({ detail: "Google OAuth 2.0 chưa được cấu hình đầy đủ (thiếu GOOGLE_CLIENT_ID hoặc GOOGLE_CLIENT_SECRET)." }, 503);
    }
    let linkUserId: string | null = null;
    if (pathStr === "/auth/google/link/start") {
      const sess = loadActiveUserSession(req);
      if (!sess) return jsonRes({ detail: "Vui lòng đăng nhập trước khi liên kết Google." }, 401);
      const csrfErr = requireCsrf(req, sess);
      if (csrfErr) return csrfErr;
      linkUserId = sess.user_id;
    }
    const origin = sanitizeFrontendOrigin(url.searchParams.get("frontend_origin"));
    const requestedRedirect = url.searchParams.get("redirect_uri")?.trim();
    const redirectUri = requestedRedirect || env("GOOGLE_REDIRECT_URI", `${origin}/api/auth/google/callback`);
    if (!getAllowedGoogleRedirectUris().has(redirectUri)) {
      return jsonRes({ detail: "Redirect URI không nằm trong danh sách được phép." }, 400);
    }
    const purpose = linkUserId ? "link" : url.searchParams.get("purpose") === "register" ? "register" : "login";
    const state = randomToken(24);
    const nonce = randomToken(18);
    const verifier = randomToken(48);
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const nowIso = nowUtcIso();
    const expIso = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    db.prepare(
      `INSERT INTO oauth_states (state, provider, purpose, code_verifier, nonce, user_id, frontend_origin, redirect_uri, created_at, expires_at)
       VALUES (?, 'google', ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(state, purpose, verifier, nonce, linkUserId, origin, redirectUri, nowIso, expIso);

    const qs = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: GOOGLE_SCOPES,
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: "S256",
      access_type: "online",
      include_granted_scopes: "false",
      prompt: "select_account",
    });
    return jsonRes({ authorize_url: `${GOOGLE_AUTH_ENDPOINT}?${qs.toString()}`, state, redirect_uri: redirectUri, purpose });
  }

  function linkGoogleIdentityToUser(
    userId: string,
    claims: { sub: string; email: string; email_verified: boolean; name: string; picture: string | null },
    req: Request,
  ): { ok: true; user: Record<string, unknown> } | { ok: false; status: number; detail: string } {
    const ip = clientIp(req);
    const ua = req.headers.get("user-agent");
    const nowIso = nowUtcIso();
    const userRow = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as Record<string, unknown> | undefined;
    if (!userRow || userRow.status !== "active") {
      return { ok: false, status: 401, detail: "Tài khoản hiện tại không hợp lệ để liên kết Google." };
    }
    const owner = db
      .prepare("SELECT user_id FROM auth_providers WHERE provider = 'google' AND provider_user_id = ?")
      .get(claims.sub) as { user_id: string } | undefined;
    if (owner) {
      if (owner.user_id === userId) {
        return { ok: true, user: userRow };
      }
      recordSecurityEvent(db, {
        user_id: userId,
        event_type: "google_link_rejected",
        severity: "warning",
        description: "Từ chối liên kết Google vì tài khoản Google này đã thuộc người dùng khác.",
        ip_address: ip,
        user_agent: ua,
      });
      return { ok: false, status: 409, detail: "Tài khoản Google này đã được liên kết với một tài khoản CashFlow Guard AI khác." };
    }
    const existingForUser = db.prepare("SELECT id FROM auth_providers WHERE user_id = ? AND provider = 'google'").get(userId);
    if (existingForUser) {
      return { ok: false, status: 409, detail: "Tài khoản của bạn đã liên kết một tài khoản Google khác. Hãy hủy liên kết trước khi đổi." };
    }
    db.prepare(
      `INSERT INTO auth_providers (id, user_id, provider, provider_user_id, provider_email, provider_email_verified, provider_name, provider_avatar, linked_at)
       VALUES (?, ?, 'google', ?, ?, 1, ?, ?, ?)`,
    ).run(`AP-${randomHex(6)}`, userId, claims.sub, claims.email, claims.name, claims.picture, nowIso);
    if (!userRow.avatar_url && claims.picture) {
      db.prepare("UPDATE users SET avatar_url = ?, updated_at = ? WHERE id = ?").run(claims.picture, nowIso, userId);
    }
    recordSecurityEvent(db, {
      user_id: userId,
      event_type: "google_linked",
      severity: "info",
      description: `Đã liên kết phương thức đăng nhập Google (${claims.email}).`,
      ip_address: ip,
      user_agent: ua,
    });
    const fresh = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as Record<string, unknown>;
    return { ok: true, user: fresh };
  }

  function completeGoogleLoginOrSignup(
    claims: { sub: string; email: string; email_verified: boolean; name: string; picture: string | null },
    req: Request,
    rememberMe = true,
  ):
    | { ok: true; pendingApproval?: false; isNewUser: boolean; userRow: Record<string, unknown>; session: ReturnType<typeof createUserSession> }
    | { ok: true; pendingApproval: true; isNewUser: true; userRow: Record<string, unknown> }
    | { ok: false; status: number; code: string; detail: string } {
    const ip = clientIp(req);
    const ua = req.headers.get("user-agent");
    const nowIso = nowUtcIso();
    const linked = db
      .prepare("SELECT user_id FROM auth_providers WHERE provider = 'google' AND provider_user_id = ?")
      .get(claims.sub) as { user_id: string } | undefined;

    let userId = linked?.user_id || "";
    let isNewUser = false;

    if (!userId) {
      // Strict security: never auto-merge on email collision
      const emailOwner = db.prepare("SELECT id FROM users WHERE LOWER(email) = ?").get(claims.email) as { id: string } | undefined;
      if (emailOwner) {
        recordSecurityEvent(db, {
          user_id: emailOwner.id,
          event_type: "google_account_conflict",
          severity: "warning",
          description: "Chặn tự động gộp tài khoản Google trùng email với tài khoản hiện có.",
          ip_address: ip,
          user_agent: ua,
        });
        return {
          ok: false,
          status: 409,
          code: "account_conflict",
          detail:
            "Email này đã tồn tại bằng phương thức đăng nhập khác. Hệ thống không tự động gộp tài khoản — vui lòng đăng nhập bằng mật khẩu rồi liên kết Google trong Trung tâm Bảo mật.",
        };
      }

      const approvalSetting = db.prepare("SELECT value_json FROM platform_settings WHERE key = 'require_signup_approval'").get() as
        | { value_json?: string }
        | undefined;
      const requireApproval = approvalSetting?.value_json === "true";
      const initialStatus = requireApproval ? "pending_approval" : "active";

      userId = `USR-${randomHex(8)}`;
      isNewUser = true;
      db.prepare(
        `INSERT INTO users (id, email, email_verified, password_hash, full_name, avatar_url, role, status, created_at, updated_at)
         VALUES (?, ?, 1, NULL, ?, ?, 'user', ?, ?, ?)`,
      ).run(userId, claims.email, claims.name || claims.email.split("@")[0], claims.picture, initialStatus, nowIso, nowIso);
      db.prepare(
        `INSERT INTO auth_providers (id, user_id, provider, provider_user_id, provider_email, provider_email_verified, provider_name, provider_avatar, linked_at)
         VALUES (?, ?, 'google', ?, ?, 1, ?, ?, ?)`,
      ).run(`AP-${randomHex(6)}`, userId, claims.sub, claims.email, claims.name, claims.picture, nowIso);
      db.prepare("INSERT OR IGNORE INTO organization_members (org_id, user_id, org_role, joined_at) VALUES ('ORG-DEFAULT-01', ?, 'member', ?)").run(userId, nowIso);

      recordSecurityEvent(db, {
        user_id: userId,
        event_type: "google_account_registered",
        severity: "info",
        description: `Tạo tài khoản mới qua Google OAuth 2.0 (${claims.email}).`,
        ip_address: ip,
        user_agent: ua,
      });

      if (requireApproval) {
        const pendingRow = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as Record<string, unknown>;
        return { ok: true, pendingApproval: true, isNewUser: true, userRow: pendingRow };
      }
    }

    const userRow = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as Record<string, unknown> | undefined;
    if (!userRow || userRow.status !== "active") {
      const msg =
        userRow?.status === "locked"
          ? "Tài khoản đang bị khóa. Vui lòng liên hệ quản trị viên."
          : userRow?.status === "pending_approval"
            ? "Tài khoản đang chờ quản trị viên phê duyệt."
            : "Tài khoản đã bị vô hiệu hóa hoặc không hợp lệ.";
      return { ok: false, status: 403, code: userRow?.status === "pending_approval" ? "pending_approval" : "account_inactive", detail: msg };
    }

    if (!isNewUser) {
      db.prepare("UPDATE auth_providers SET provider_email = ?, provider_name = ?, provider_avatar = ? WHERE provider = 'google' AND provider_user_id = ?").run(
        claims.email,
        claims.name,
        claims.picture,
        claims.sub,
      );
      recordSecurityEvent(db, {
        user_id: userId,
        event_type: "google_login_success",
        severity: "info",
        description: `Đăng nhập thành công bằng Google OAuth 2.0 (${claims.email}).`,
        ip_address: ip,
        user_agent: ua,
      });
    }

    const sess = createUserSession(userId, "google", req, rememberMe);
    const fresh = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as Record<string, unknown>;
    return { ok: true, isNewUser, userRow: fresh, session: sess };
  }

  if (method === "GET" && pathStr === "/auth/google/callback") {
    const state = url.searchParams.get("state") || "";
    const code = url.searchParams.get("code") || "";
    const oauthErr = url.searchParams.get("error") || "";
    const row = db.prepare("SELECT * FROM oauth_states WHERE state = ? AND provider = 'google'").get(state) as Record<string, unknown> | undefined;
    const fallbackOrigin = sanitizeFrontendOrigin(row ? String(row.frontend_origin || "") : null);
    const errorDest = row?.purpose === "link" ? "/security" : "/login";
    if (row) db.prepare("DELETE FROM oauth_states WHERE state = ?").run(state);

    if (oauthErr || !code || !row || String(row.expires_at) <= nowUtcIso()) {
      const codeParam = oauthErr === "access_denied" ? "oauth_cancelled" : "invalid_state";
      const errMsg =
        oauthErr === "access_denied"
          ? "Bạn đã hủy quá trình xác thực với Google. Chưa có phiên nào được tạo."
          : "Phiên xác thực Google không hợp lệ hoặc đã hết hạn (sai state). Vui lòng thử lại.";
      return NextResponse.redirect(`${fallbackOrigin}${errorDest}?error_code=${encodeURIComponent(codeParam)}&error=${encodeURIComponent(errMsg)}`);
    }

    try {
      let tok: { id_token?: string; error?: string } = {};
      let exchanged = false;
      for (let attempt = 0; attempt < 2; attempt++) {
        const tokenRes = await fetch(GOOGLE_TOKEN_ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          signal: AbortSignal.timeout(10000),
          body: new URLSearchParams({
            code,
            client_id: env("GOOGLE_CLIENT_ID"),
            client_secret: env("GOOGLE_CLIENT_SECRET"),
            redirect_uri: String(row.redirect_uri),
            grant_type: "authorization_code",
            code_verifier: String(row.code_verifier),
          }),
        });
        tok = (await tokenRes.json().catch(() => ({}))) as { id_token?: string; error?: string };
        if (tokenRes.ok && tok.id_token) {
          exchanged = true;
          break;
        }
        if (tokenRes.status >= 500 && attempt === 0) continue;
        throw new GoogleOAuthError(`Đổi mã xác thực Google thất bại (${tok.error || "token_exchange_failed"}).`, 401, tok.error || "token_exchange_failed");
      }
      if (!exchanged || !tok.id_token) {
        throw new GoogleOAuthError("Google không trả về ID Token (OIDC).", 502, "missing_id_token");
      }

      const claims = await verifyGoogleIdToken(tok.id_token, String(row.nonce));

      if (row.purpose === "link" && row.user_id) {
        const linkedRes = linkGoogleIdentityToUser(String(row.user_id), claims, req);
        if (!linkedRes.ok) {
          return NextResponse.redirect(`${fallbackOrigin}/security?error=${encodeURIComponent(linkedRes.detail)}`);
        }
        return NextResponse.redirect(`${fallbackOrigin}/security?linked=google`);
      }

      const outcome = completeGoogleLoginOrSignup(claims, req, true);
      if (!outcome.ok) {
        return NextResponse.redirect(
          `${fallbackOrigin}/login?error_code=${encodeURIComponent(outcome.code)}&error=${encodeURIComponent(outcome.detail)}`,
        );
      }
      if (outcome.pendingApproval) {
        return NextResponse.redirect(
          `${fallbackOrigin}/login?error_code=pending_approval&error=${encodeURIComponent("Tài khoản Google đã được tạo và đang chờ quản trị viên phê duyệt.")}`,
        );
      }
      const targetUrl = outcome.isNewUser ? `${fallbackOrigin}/dashboard?welcome=1` : `${fallbackOrigin}/dashboard`;
      const res = NextResponse.redirect(targetUrl);
      res.headers.set("Set-Cookie", buildCookieHeader(USER_COOKIE_NAME, outcome.session.token, { maxAge: outcome.session.maxAge, secure: isSecureCookie(req) }));
      return res;
    } catch (err) {
      const codeParam = err instanceof GoogleOAuthError ? err.code : "oauth_failed";
      const msg = err instanceof Error ? err.message : "Xác thực Google thất bại.";
      return NextResponse.redirect(`${fallbackOrigin}${errorDest}?error_code=${encodeURIComponent(codeParam)}&error=${encodeURIComponent(msg)}`);
    }
  }

  if (method === "POST" && pathStr === "/auth/google/id-token") {
    const ip = clientIp(req);
    if (isIpBlocked(ip)) return jsonRes({ detail: "Địa chỉ IP này hiện đang bị hạn chế truy cập." }, 403);
    if (!checkRateLimit(`google_idtoken:${ip}`, 25, 300)) {
      return jsonRes({ detail: "Quá nhiều yêu cầu xác thực Google. Vui lòng thử lại sau." }, 429);
    }
    const body = (await req.json().catch(() => ({}))) as { id_token?: string; remember_me?: boolean };
    if (!body.id_token || typeof body.id_token !== "string") {
      return jsonRes({ detail: "Thiếu Google ID Token." }, 422);
    }
    try {
      const claims = await verifyGoogleIdToken(body.id_token, null);
      const outcome = completeGoogleLoginOrSignup(claims, req, body.remember_me !== false);
      if (!outcome.ok) return jsonRes({ detail: outcome.detail }, outcome.status);
      if (outcome.pendingApproval) {
        return jsonRes(
          {
            authenticated: false,
            pending_approval: true,
            is_new_user: true,
            message: "Tài khoản Google đã được tạo và đang chờ quản trị viên phê duyệt.",
            user: formatPublicUser(outcome.userRow, "google"),
          },
          201,
        );
      }
      return jsonRes(
        {
          authenticated: true,
          is_new_user: outcome.isNewUser,
          csrf_token: outcome.session.csrf_token,
          session_id: outcome.session.session_id,
          user: formatPublicUser(outcome.userRow, "google"),
        },
        200,
        { "Set-Cookie": buildCookieHeader(USER_COOKIE_NAME, outcome.session.token, { maxAge: outcome.session.maxAge, secure: isSecureCookie(req) }) },
      );
    } catch (err) {
      if (err instanceof GoogleOAuthError) return jsonRes({ detail: err.message }, err.status);
      return jsonRes({ detail: "Xác minh Google ID Token thất bại." }, 401);
    }
  }

  if (method === "POST" && pathStr === "/auth/google/link/id-token") {
    const sess = loadActiveUserSession(req);
    if (!sess) return jsonRes({ detail: "Bạn chưa đăng nhập." }, 401);
    const csrfErr = requireCsrf(req, sess);
    if (csrfErr) return csrfErr;
    const body = (await req.json().catch(() => ({}))) as { id_token?: string };
    if (!body.id_token || typeof body.id_token !== "string") {
      return jsonRes({ detail: "Thiếu Google ID Token." }, 422);
    }
    try {
      const claims = await verifyGoogleIdToken(body.id_token, null);
      const linkedRes = linkGoogleIdentityToUser(sess.user_id, claims, req);
      if (!linkedRes.ok) return jsonRes({ detail: linkedRes.detail }, linkedRes.status);
      return jsonRes({ ok: true, user: formatPublicUser(linkedRes.user, sess.auth_method) });
    } catch (err) {
      if (err instanceof GoogleOAuthError) return jsonRes({ detail: err.message }, err.status);
      return jsonRes({ detail: "Xác minh Google ID Token thất bại." }, 401);
    }
  }

  if (method === "DELETE" && pathStr === "/auth/connections/google") {
    const sess = loadActiveUserSession(req);
    if (!sess) return jsonRes({ detail: "Bạn chưa đăng nhập." }, 401);
    const csrfErr = requireCsrf(req, sess);
    if (csrfErr) return csrfErr;
    const existing = db
      .prepare("SELECT id, provider_email FROM auth_providers WHERE user_id = ? AND provider = 'google'")
      .get(sess.user_id) as { id: string; provider_email: string | null } | undefined;
    if (!existing) {
      return jsonRes({ detail: "Tài khoản hiện chưa liên kết với Google." }, 404);
    }
    const providerCount = (
      db.prepare("SELECT COUNT(*) AS c FROM auth_providers WHERE user_id = ?").get(sess.user_id) as { c: number }
    ).c;
    const validMethods = (sess.user_row.password_hash ? 1 : 0) + Number(providerCount || 0);
    if (validMethods <= 1) {
      recordSecurityEvent(db, {
        user_id: sess.user_id,
        event_type: "google_unlink_blocked",
        severity: "warning",
        description: "Chặn hủy liên kết Google vì đây là phương thức đăng nhập duy nhất.",
        ip_address: clientIp(req),
        user_agent: req.headers.get("user-agent"),
      });
      return jsonRes({ detail: "Không thể hủy liên kết Google vì đây là phương thức đăng nhập duy nhất của bạn. Hãy thiết lập mật khẩu trước." }, 400);
    }
    db.prepare("DELETE FROM auth_providers WHERE id = ?").run(existing.id);
    recordSecurityEvent(db, {
      user_id: sess.user_id,
      event_type: "google_unlinked",
      severity: "warning",
      description: `Đã hủy liên kết tài khoản Google (${existing.provider_email || "Google"}).`,
      ip_address: clientIp(req),
      user_agent: req.headers.get("user-agent"),
    });
    const fresh = db.prepare("SELECT * FROM users WHERE id = ?").get(sess.user_id) as Record<string, unknown>;
    return jsonRes({ ok: true, user: formatPublicUser(fresh, sess.auth_method) });
  }

  // --- PROFILE & SECURITY ---
  if (method === "PATCH" && pathStr === "/account/profile") {
    const sess = loadActiveUserSession(req);
    if (!sess) return jsonRes({ detail: "Bạn chưa đăng nhập." }, 401);
    const csrfErr = requireCsrf(req, sess);
    if (csrfErr) return csrfErr;
    const body = (await req.json().catch(() => ({}))) as { full_name?: string; avatar_url?: string | null };
    const name = String(body.full_name || "").trim();
    if (name.length < 2) return jsonRes({ detail: "Họ và tên phải có ít nhất 2 ký tự." }, 422);
    db.prepare("UPDATE users SET full_name = ?, avatar_url = ?, updated_at = ? WHERE id = ?").run(name, body.avatar_url || null, nowUtcIso(), sess.user_id);
    recordSecurityEvent(db, {
      user_id: sess.user_id,
      event_type: "profile_updated",
      severity: "info",
      description: "Đã cập nhật thông tin hồ sơ cá nhân.",
      ip_address: clientIp(req),
      user_agent: req.headers.get("user-agent"),
    });
    const fresh = db.prepare("SELECT * FROM users WHERE id = ?").get(sess.user_id) as Record<string, unknown>;
    return jsonRes({ ok: true, user: formatPublicUser(fresh, sess.auth_method) });
  }

  if (method === "POST" && pathStr === "/account/password") {
    const sess = loadActiveUserSession(req);
    if (!sess) return jsonRes({ detail: "Bạn chưa đăng nhập." }, 401);
    const csrfErr = requireCsrf(req, sess);
    if (csrfErr) return csrfErr;
    const body = (await req.json().catch(() => ({}))) as { current_password?: string; new_password?: string };
    if (sess.user_row.password_hash && !verifyPassword(body.current_password || "", String(sess.user_row.password_hash))) {
      return jsonRes({ detail: "Mật khẩu hiện tại không chính xác." }, 400);
    }
    const pwErr = validatePasswordStrength(body.new_password || "", 8);
    if (pwErr) return jsonRes({ detail: pwErr }, 422);
    const nowIso = nowUtcIso();
    db.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?").run(hashPassword(body.new_password || ""), nowIso, sess.user_id);
    const rev = db
      .prepare("UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND session_id != ? AND revoked_at IS NULL")
      .run(nowIso, sess.user_id, sess.session_id);
    recordSecurityEvent(db, {
      user_id: sess.user_id,
      event_type: "password_changed",
      severity: "warning",
      description: `Đã thay đổi mật khẩu và thu hồi ${Number(rev.changes || 0)} phiên đăng nhập khác.`,
      ip_address: clientIp(req),
      user_agent: req.headers.get("user-agent"),
    });
    return jsonRes({ ok: true, revoked_other_sessions: Number(rev.changes || 0), message: "Đã cập nhật mật khẩu thành công." });
  }

  if (method === "GET" && pathStr === "/account/sessions") {
    const sess = loadActiveUserSession(req);
    if (!sess) return jsonRes({ detail: "Bạn chưa đăng nhập." }, 401);
    const rows = db
      .prepare("SELECT session_id, auth_method, device_label, user_agent, ip_address, created_at, last_active_at, expires_at, revoked_at FROM user_sessions WHERE user_id = ? ORDER BY created_at DESC LIMIT 30")
      .all(sess.user_id) as Array<Record<string, unknown>>;
    const nowIso = nowUtcIso();
    return jsonRes({
      sessions: rows.map((r) => ({
        ...r,
        is_current: r.session_id === sess.session_id,
        status: r.revoked_at ? "revoked" : String(r.expires_at) <= nowIso ? "expired" : "active",
      })),
    });
  }

  if (method === "DELETE" && segments[0] === "account" && segments[1] === "sessions" && segments[2]) {
    const sess = loadActiveUserSession(req);
    if (!sess) return jsonRes({ detail: "Bạn chưa đăng nhập." }, 401);
    const csrfErr = requireCsrf(req, sess);
    if (csrfErr) return csrfErr;
    const targetId = segments[2];
    const revRes = db
      .prepare("UPDATE user_sessions SET revoked_at = ? WHERE session_id = ? AND user_id = ? AND revoked_at IS NULL")
      .run(nowUtcIso(), targetId, sess.user_id);
    if (Number(revRes.changes || 0) > 0) {
      recordSecurityEvent(db, {
        user_id: sess.user_id,
        event_type: "session_revoked",
        severity: "warning",
        description: `Đã thu hồi phiên đăng nhập ${targetId}.`,
        ip_address: clientIp(req),
        user_agent: req.headers.get("user-agent"),
      });
    }
    const selfRevoked = targetId === sess.session_id;
    const headers: Record<string, string> = {};
    if (selfRevoked) headers["Set-Cookie"] = buildCookieHeader(USER_COOKIE_NAME, "", { maxAge: 0, secure: isSecureCookie(req) });
    return jsonRes({ ok: true, revoked_self: selfRevoked }, 200, headers);
  }

  if (method === "GET" && pathStr === "/account/security-events") {
    const sess = loadActiveUserSession(req);
    if (!sess) return jsonRes({ detail: "Bạn chưa đăng nhập." }, 401);
    const limit = parseBoundedInt(url.searchParams.get("limit"), 30, 1, 100);
    if (limit === null) return jsonRes({ detail: "Tham số limit phải là số nguyên hợp lệ." }, 422);
    const rows = db
      .prepare("SELECT id, event_type, severity, description, ip_address, user_agent, created_at FROM security_events WHERE user_id = ? ORDER BY id DESC LIMIT ?")
      .all(sess.user_id, limit);
    return jsonRes({ events: rows });
  }

  // --- BANK ACCOUNT & REAL VIETQR ---
  if (method === "GET" && pathStr === "/vietqr/banks") {
    if (_banksCache.items.length && Date.now() < _banksCache.expiresAt) {
      return jsonRes({ banks: _banksCache.items, count: _banksCache.items.length, partner_api_configured: Boolean(env("VIETQR_USERNAME") && env("VIETQR_PASSWORD")) });
    }
    try {
      const r = await fetch("https://api.vietqr.io/v2/banks", { cache: "no-store" });
      if (r.ok) {
        const j = (await r.json()) as { data?: Array<Record<string, unknown>> };
        if (Array.isArray(j.data) && j.data.length) {
          const list = j.data
            .filter((b) => b.bin && b.shortName)
            .map((b) => ({
              id: Number(b.id || 0),
              code: String(b.code || b.shortName).toUpperCase(),
              bin: String(b.bin),
              shortName: String(b.shortName),
              name: String(b.name || b.shortName),
              logo: String(b.logo || ""),
            }));
          if (list.length) {
            _banksCache = { items: list, expiresAt: Date.now() + 6 * 3600 * 1000 };
            return jsonRes({ banks: list, count: list.length, partner_api_configured: Boolean(env("VIETQR_USERNAME") && env("VIETQR_PASSWORD")) });
          }
        }
      }
    } catch {
      // fallback
    }
    return jsonRes({ banks: FALLBACK_VN_BANKS, count: FALLBACK_VN_BANKS.length, partner_api_configured: Boolean(env("VIETQR_USERNAME") && env("VIETQR_PASSWORD")) });
  }

  if (pathStr === "/account/bank") {
    const sess = loadActiveUserSession(req);
    if (!sess) return jsonRes({ detail: "Bạn chưa đăng nhập." }, 401);
    if (method === "GET") {
      const bank = db.prepare("SELECT * FROM user_bank_accounts WHERE user_id = ?").get(sess.user_id) || null;
      return jsonRes({ bank_account: bank });
    }
    const csrfErr = requireCsrf(req, sess);
    if (csrfErr) return csrfErr;
    if (method === "PUT") {
      const body = (await req.json().catch(() => ({}))) as Record<string, string>;
      const accNum = String(body.account_number || "").replace(/\s+/g, "");
      const binClean = String(body.bank_bin || "").replace(/\D/g, "");
      const holder = toVietQrAscii(body.account_name || "", true, 60);
      if (!/^[A-Za-z0-9]{6,25}$/.test(accNum)) return jsonRes({ detail: "Số tài khoản phải gồm 6–25 ký tự chữ hoặc số." }, 422);
      if (binClean.length !== 6) return jsonRes({ detail: "Mã BIN NAPAS phải gồm đúng 6 chữ số." }, 422);
      if (holder.length < 2) return jsonRes({ detail: "Tên chủ tài khoản không hợp lệ." }, 422);
      const tpl = VALID_TEMPLATES.has(body.template) ? body.template : "compact2";
      const nowIso = nowUtcIso();
      db.prepare(
        `INSERT INTO user_bank_accounts (user_id, bank_code, bank_bin, bank_short_name, bank_name, bank_logo, account_number, account_name, template, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           bank_code=excluded.bank_code, bank_bin=excluded.bank_bin, bank_short_name=excluded.bank_short_name,
           bank_name=excluded.bank_name, bank_logo=excluded.bank_logo, account_number=excluded.account_number,
           account_name=excluded.account_name, template=excluded.template, updated_at=excluded.updated_at`,
      ).run(sess.user_id, String(body.bank_code || "").toUpperCase(), binClean, String(body.bank_short_name || ""), String(body.bank_name || ""), body.bank_logo || null, accNum, holder, tpl, nowIso, nowIso);
      const saved = db.prepare("SELECT * FROM user_bank_accounts WHERE user_id = ?").get(sess.user_id);
      const fresh = db.prepare("SELECT * FROM users WHERE id = ?").get(sess.user_id) as Record<string, unknown>;
      return jsonRes({ ok: true, bank_account: saved, user: formatPublicUser(fresh, sess.auth_method) });
    }
    if (method === "DELETE") {
      const res = db.prepare("DELETE FROM user_bank_accounts WHERE user_id = ?").run(sess.user_id);
      return jsonRes({ ok: true, removed: Number(res.changes || 0) > 0 });
    }
  }

  if (method === "POST" && pathStr === "/vietqr/generate") {
    const sess = loadActiveUserSession(req);
    if (!sess) return jsonRes({ detail: "Bạn chưa đăng nhập." }, 401);
    const csrfErr = requireCsrf(req, sess);
    if (csrfErr) return csrfErr;
    const bank = db.prepare("SELECT * FROM user_bank_accounts WHERE user_id = ?").get(sess.user_id) as Record<string, unknown> | undefined;
    if (!bank) return jsonRes({ detail: "Bạn chưa khai báo số tài khoản ngân hàng trong Hồ sơ cá nhân (/profile)." }, 400);
    const body = (await req.json().catch(() => ({}))) as { amount_vnd?: number; add_info?: string; template?: string };
    const amountVnd = Math.max(0, Math.round(Number(body.amount_vnd || 0)));
    const cleanInfo = toVietQrAscii(body.add_info || "", false, 23);
    const tpl = body.template && VALID_TEMPLATES.has(body.template) ? body.template : String(bank.template || "compact2");
    return jsonRes({
      provider_mode: "vietqr_napas_standard",
      bank_code: bank.bank_code,
      bank_bin: bank.bank_bin,
      bank_short_name: bank.bank_short_name,
      bank_name: bank.bank_name,
      bank_logo: bank.bank_logo || null,
      account_number: bank.account_number,
      account_name: bank.account_name,
      amount_vnd: amountVnd,
      add_info: cleanInfo,
      template: tpl,
      qr_code: buildNapasQr(String(bank.bank_bin), String(bank.account_number), amountVnd, cleanInfo),
      qr_image_url: buildVietQrImageUrl({
        bankBin: String(bank.bank_bin),
        accountNumber: String(bank.account_number),
        accountName: String(bank.account_name),
        amountVnd,
        addInfo: cleanInfo,
        template: tpl,
      }),
      partner_transaction_id: null,
    });
  }

  if (method === "GET" && pathStr === "/vietqr/image") {
    const sess = loadActiveUserSession(req);
    if (!sess) return jsonRes({ detail: "Bạn chưa đăng nhập." }, 401);
    const bank = db.prepare("SELECT * FROM user_bank_accounts WHERE user_id = ?").get(sess.user_id) as Record<string, unknown> | undefined;
    if (!bank) return jsonRes({ detail: "Chưa khai báo tài khoản ngân hàng." }, 400);
    const amountVnd = Number(url.searchParams.get("amount_vnd") || 0) || null;
    const addInfo = url.searchParams.get("add_info") || "";
    const tpl = url.searchParams.get("template") || String(bank.template || "compact2");
    const imgUrl = buildVietQrImageUrl({
      bankBin: String(bank.bank_bin),
      accountNumber: String(bank.account_number),
      accountName: String(bank.account_name),
      amountVnd,
      addInfo,
      template: tpl,
    });
    const upstream = await fetch(imgUrl);
    if (!upstream.ok) return jsonRes({ detail: `Máy chủ ảnh VietQR trả HTTP ${upstream.status}.` }, 502);
    const buf = await upstream.arrayBuffer();
    const ct = upstream.headers.get("content-type") || "image/svg+xml";
    const headers: Record<string, string> = { "Content-Type": ct, "Cache-Control": "no-store" };
    if (url.searchParams.get("download") === "true") {
      headers["Content-Disposition"] = `attachment; filename="vietqr-${addInfo.replace(/[^A-Za-z0-9_-]/g, "_") || "qr"}.svg"`;
    }
    return new NextResponse(buf, { status: 200, headers });
  }

  return null;
}
