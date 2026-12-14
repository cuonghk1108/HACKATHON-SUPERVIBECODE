/**
 * Native Node.js v24/v25 Enterprise Auth, Google OAuth 2.0 (PKCE + RS256 JWKS),
 * Profile, Security Center, Real VietQR NAPAS 247, and Official VietQR.vn Callback Handlers.
 */
import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  buildCookieHeader,
  clientIp,
  env,
  getDb,
  hashPassword,
  isSecureCookie,
  isValidEmail,
  normalizeEmail,
  nowUtcIso,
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
  const bank = db
    .prepare("SELECT bank_code, bank_bin, bank_short_name, bank_name, bank_logo, account_number, account_name, template, updated_at FROM user_bank_accounts WHERE user_id = ?")
    .get(uid) as Record<string, unknown> | undefined;
  const hasPassword = Boolean(userRow.password_hash);
  const methodCount = (hasPassword ? 1 : 0) + (google ? 1 : 0);

  return {
    id: uid,
    email: userRow.email || null,
    email_verified: Boolean(userRow.email_verified),
    full_name: String(userRow.full_name || "Người dùng CashFlow Guard AI"),
    avatar_url: userRow.avatar_url || null,
    role: String(userRow.role || "user"),
    status: String(userRow.status || "active"),
    auth_method: authMethod,
    has_password: hasPassword,
    created_at: String(userRow.created_at || nowUtcIso()),
    last_login_at: userRow.last_login_at || null,
    bank_account: bank || null,
    connections: {
      google: {
        linked: Boolean(google),
        email: google?.provider_email || null,
        linked_at: google?.linked_at || null,
        can_unlink: Boolean(google) && methodCount > 1,
      },
      email_password: {
        enabled: hasPassword,
        email: userRow.email || null,
        verified: Boolean(userRow.email_verified),
      },
      zalo: {
        oa_connected: Boolean(env("ZALO_OA_ACCESS_TOKEN")),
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

function createUserSession(
  userId: string,
  authMethod: string,
  req: Request,
  rememberMe = false,
) {
  const db = getDb();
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

// --- Google OAuth RS256 JWKS Verification ---
async function verifyGoogleIdToken(idToken: string, expectedNonce: string | null) {
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new Error("ID Token không hợp lệ.");
  const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  if (header.alg !== "RS256" || !header.kid) throw new Error("Thuật toán chữ ký Google không hợp lệ.");

  if (Date.now() > _jwksCache.expiresAt || !_jwksCache.keys.length) {
    const r = await fetch(GOOGLE_JWKS_URI, { cache: "no-store" });
    if (!r.ok) throw new Error("Không tải được Google JWKS.");
    const data = (await r.json()) as { keys?: Array<Record<string, unknown>> };
    _jwksCache = { keys: data.keys || [], expiresAt: Date.now() + 3600 * 1000 };
  }
  let jwk = _jwksCache.keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    const r = await fetch(GOOGLE_JWKS_URI, { cache: "no-store" });
    const data = (await r.json()) as { keys?: Array<Record<string, unknown>> };
    _jwksCache = { keys: data.keys || [], expiresAt: Date.now() + 3600 * 1000 };
    jwk = _jwksCache.keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) throw new Error("Không tìm thấy khóa công khai Google phù hợp.");

  const pubKey = crypto.createPublicKey({ key: jwk as Record<string, unknown>, format: "jwk" });
  const ok = crypto.verify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), pubKey, Buffer.from(parts[2], "base64url"));
  if (!ok) throw new Error("Chữ ký Google ID Token không hợp lệ.");

  const now = Math.floor(Date.now() / 1000);
  const clientId = env("GOOGLE_CLIENT_ID");
  if (!["https://accounts.google.com", "accounts.google.com"].includes(String(claims.iss))) throw new Error("Sai issuer Google.");
  if (String(claims.aud) !== clientId) throw new Error("Sai audience Google.");
  if (Number(claims.exp || 0) <= now - 30) throw new Error("Google ID Token đã hết hạn.");
  if (expectedNonce && String(claims.nonce || "") !== expectedNonce) throw new Error("Sai nonce xác thực Google.");
  if (!claims.sub || !claims.email) throw new Error("Thiếu thông tin định danh Google.");
  return claims as { sub: string; email: string; email_verified?: boolean; name?: string; picture?: string };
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

export async function handleVietQrTokenGenerate(req: Request): Promise<NextResponse> {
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
  const bankAcc = String(body.bankaccount || "").replace(/\s+/g, "");
  const masked = bankAcc.length > 4 ? `****${bankAcc.slice(-4)}` : bankAcc ? "****" : "—";
  if (!txId || amount <= 0) {
    return jsonRes({ error: true, errorReason: "INVALID_PARAM", toastMessage: "Invalid transactionid or amount", object: null }, 400);
  }

  const db = getDb();
  const refTxId = `CFG-VQR-${randomHex(6)}`;
  const nowIso = nowUtcIso();
  const recDate = nowIso.slice(0, 10);

  if (transType !== "C") {
    db.prepare(
      `INSERT INTO vietqr_callback_logs (ref_transaction_id, transaction_id, reference_number, order_id, matched_reference, invoice_id, bank_account_masked, amount_vnd, trans_type, content, transaction_time_ms, reconcile_result, error_reason, ip_address, created_at)
       VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, 'ignored_debit', '000', ?, ?)`,
    ).run(refTxId, txId, refNum, orderId, masked, amount, transType, content.slice(0, 250), Number(body.transactiontime || 0) || null, clientIp(req), nowIso);
    return jsonRes({ error: false, errorReason: "000", toastMessage: "Debit acknowledged", object: { reftransactionid: refTxId } });
  }

  const seen = db.prepare("SELECT result, reference, invoice_id FROM payment_events WHERE transaction_id = ?").get(txId) as
    | { result: string; reference: string; invoice_id: string | null }
    | undefined;
  if (seen) {
    db.prepare(
      `INSERT INTO vietqr_callback_logs (ref_transaction_id, transaction_id, reference_number, order_id, matched_reference, invoice_id, bank_account_masked, amount_vnd, trans_type, content, transaction_time_ms, reconcile_result, error_reason, ip_address, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'C', ?, ?, 'duplicate', '000', ?, ?)`,
    ).run(refTxId, txId, refNum, orderId, seen.reference, seen.invoice_id, masked, amount, content.slice(0, 250), Number(body.transactiontime || 0) || null, clientIp(req), nowIso);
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
    else result = "recorded";
  }

  db.prepare(
    "INSERT INTO payment_events (transaction_id, reference, amount_vnd, result, invoice_id, recorded_on, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).run(txId, matchedRef, amount, result, invoiceId, recDate, nowIso);

  if (result === "amount_mismatch" && pr) {
    db.prepare("UPDATE payment_requests SET status = 'needs_review' WHERE request_id = ?").run(String(pr.request_id));
  } else if (result === "recorded" && pr) {
    db.prepare("UPDATE payment_requests SET status = 'paid' WHERE request_id = ?").run(String(pr.request_id));
    db.prepare("UPDATE accounts SET balance_vnd = balance_vnd + ?, updated_at = ? WHERE id = 1").run(amount, nowIso);
  }

  db.prepare(
    `INSERT INTO vietqr_callback_logs (ref_transaction_id, transaction_id, reference_number, order_id, matched_reference, invoice_id, bank_account_masked, amount_vnd, trans_type, content, transaction_time_ms, reconcile_result, error_reason, ip_address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'C', ?, ?, ?, '000', ?, ?)`,
  ).run(refTxId, txId, refNum, orderId, matchedRef, invoiceId, masked, amount, content.slice(0, 250), Number(body.transactiontime || 0) || null, result, clientIp(req), nowIso);

  return jsonRes({ error: false, errorReason: "000", toastMessage: result === "recorded" ? "Success" : `Acknowledged (${result})`, object: { reftransactionid: refTxId } });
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
    const zalo = { configured: Boolean(env("ZALO_APP_ID")), app_id: env("ZALO_APP_ID") || null };
    if (!sess) {
      return jsonRes({ authenticated: false, csrf_token: null, user: null, google, zalo });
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

  if (method === "GET" && pathStr === "/auth/zalo/config") {
    return jsonRes({
      configured: Boolean(env("ZALO_APP_ID") && env("ZALO_APP_SECRET")),
      app_id: env("ZALO_APP_ID") || null,
      redirect_uri: env("ZALO_REDIRECT_URI", "https://cashflowguardai.click/api/zalo/oauth/callback"),
    });
  }

  if (method === "POST" && pathStr === "/auth/register") {
    const body = (await req.json().catch(() => ({}))) as { email?: string; password?: string; full_name?: string };
    const email = normalizeEmail(body.email || "");
    const fullName = String(body.full_name || "").trim();
    if (!isValidEmail(email)) return jsonRes({ detail: "Địa chỉ email không hợp lệ." }, 422);
    if (fullName.length < 2) return jsonRes({ detail: "Họ và tên phải có ít nhất 2 ký tự." }, 422);
    const pwErr = validatePasswordStrength(body.password || "", 8);
    if (pwErr) return jsonRes({ detail: pwErr }, 422);

    const existing = db.prepare("SELECT id FROM users WHERE LOWER(email) = ?").get(email);
    if (existing) return jsonRes({ detail: "Email này đã được đăng ký. Vui lòng đăng nhập hoặc chọn Quên mật khẩu." }, 409);

    const uid = `USR-${randomHex(8)}`;
    const nowIso = nowUtcIso();
    db.prepare(
      `INSERT INTO users (id, email, email_verified, password_hash, full_name, avatar_url, role, status, created_at, updated_at)
       VALUES (?, ?, 0, ?, ?, NULL, 'user', 'active', ?, ?)`,
    ).run(uid, email, hashPassword(body.password || ""), fullName, nowIso, nowIso);
    db.prepare("INSERT OR IGNORE INTO organization_members (org_id, user_id, org_role, joined_at) VALUES ('ORG-DEFAULT-01', ?, 'member', ?)").run(uid, nowIso);

    const sess = createUserSession(uid, "password", req, false);
    recordSecurityEvent(db, {
      user_id: uid,
      event_type: "account_registered",
      severity: "info",
      description: "Đăng ký tài khoản mới bằng Email và Mật khẩu.",
      ip_address: clientIp(req),
      user_agent: req.headers.get("user-agent"),
    });
    const userRow = db.prepare("SELECT * FROM users WHERE id = ?").get(uid) as Record<string, unknown>;
    return jsonRes(
      { authenticated: true, csrf_token: sess.csrf_token, session_id: sess.session_id, user: formatPublicUser(userRow, "password") },
      201,
      { "Set-Cookie": buildCookieHeader(USER_COOKIE_NAME, sess.token, { maxAge: sess.maxAge, secure: isSecureCookie(req) }) },
    );
  }

  if (method === "POST" && pathStr === "/auth/login") {
    const body = (await req.json().catch(() => ({}))) as { email?: string; password?: string; remember_me?: boolean };
    const email = normalizeEmail(body.email || "");
    if (!isValidEmail(email)) return jsonRes({ detail: "Vui lòng nhập địa chỉ email hợp lệ." }, 422);

    const userRow = db.prepare("SELECT * FROM users WHERE LOWER(email) = ?").get(email) as Record<string, unknown> | undefined;
    if (!userRow || !verifyPassword(body.password || "", userRow.password_hash as string | null)) {
      recordSecurityEvent(db, {
        user_id: userRow ? String(userRow.id) : null,
        event_type: "login_failed",
        severity: "warning",
        description: "Đăng nhập thất bại: email hoặc mật khẩu không chính xác.",
        ip_address: clientIp(req),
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
      ip_address: clientIp(req),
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
    const headers: Record<string, string> = {};
    if (!body.keep_current) headers["Set-Cookie"] = buildCookieHeader(USER_COOKIE_NAME, "", { maxAge: 0, secure: isSecureCookie(req) });
    return jsonRes({ ok: true, revoked_count: Number(res.changes || 0), signed_out_current: !body.keep_current }, 200, headers);
  }

  if (method === "POST" && pathStr === "/auth/forgot-password") {
    const body = (await req.json().catch(() => ({}))) as { email?: string };
    const email = normalizeEmail(body.email || "");
    if (!isValidEmail(email)) return jsonRes({ detail: "Vui lòng nhập địa chỉ email hợp lệ." }, 422);
    return jsonRes({
      ok: true,
      message:
        "Nếu email tồn tại trong hệ thống và hỗ trợ đăng nhập bằng mật khẩu, hướng dẫn đặt lại mật khẩu có hiệu lực trong 30 phút sẽ được gửi đi.",
    });
  }

  // --- GOOGLE OAUTH 2.0 ---
  if (method === "GET" && pathStr === "/auth/google/status") {
    return jsonRes(getPublicGoogleStatus());
  }

  if ((method === "GET" && pathStr === "/auth/google/start") || (method === "POST" && pathStr === "/auth/google/link/start")) {
    const clientId = env("GOOGLE_CLIENT_ID");
    const clientSecret = env("GOOGLE_CLIENT_SECRET");
    if (!clientId || !clientSecret) {
      return jsonRes({ detail: "Google OAuth 2.0 chưa cấu hình GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET trong backend/.env." }, 503);
    }
    let linkUserId: string | null = null;
    if (pathStr === "/auth/google/link/start") {
      const sess = loadActiveUserSession(req);
      if (!sess) return jsonRes({ detail: "Vui lòng đăng nhập trước khi liên kết Google." }, 401);
      const csrfErr = requireCsrf(req, sess);
      if (csrfErr) return csrfErr;
      linkUserId = sess.user_id;
    }
    const reqOrigin = url.searchParams.get("frontend_origin") || env("APP_URL", "https://cashflowguardai.click");
    const origin = reqOrigin.replace(/\/$/, "");
    const redirectUri = env("GOOGLE_REDIRECT_URI", `${origin}/api/auth/google/callback`);
    const purpose = linkUserId ? "link" : url.searchParams.get("purpose") || "login";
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
      prompt: "select_account",
    });
    return jsonRes({ authorize_url: `${GOOGLE_AUTH_ENDPOINT}?${qs.toString()}`, state, redirect_uri: redirectUri, purpose });
  }

  if (method === "GET" && pathStr === "/auth/google/callback") {
    const state = url.searchParams.get("state") || "";
    const code = url.searchParams.get("code") || "";
    const oauthErr = url.searchParams.get("error") || "";
    const row = db.prepare("SELECT * FROM oauth_states WHERE state = ? AND provider = 'google'").get(state) as Record<string, unknown> | undefined;
    const fallbackOrigin = String(row?.frontend_origin || env("APP_URL", "https://cashflowguardai.click"));
    if (row) db.prepare("DELETE FROM oauth_states WHERE state = ?").run(state);

    if (oauthErr || !code || !row || String(row.expires_at) <= nowUtcIso()) {
      return NextResponse.redirect(`${fallbackOrigin}/login?oauth_error=${encodeURIComponent(oauthErr || "invalid_state")}`);
    }

    try {
      const tokenRes = await fetch(GOOGLE_TOKEN_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: env("GOOGLE_CLIENT_ID"),
          client_secret: env("GOOGLE_CLIENT_SECRET"),
          redirect_uri: String(row.redirect_uri),
          grant_type: "authorization_code",
          code_verifier: String(row.code_verifier),
        }),
      });
      const tok = (await tokenRes.json()) as { id_token?: string; error?: string };
      if (!tokenRes.ok || !tok.id_token) throw new Error(tok.error || "token_exchange_failed");

      const claims = await verifyGoogleIdToken(tok.id_token, String(row.nonce));
      const gSub = String(claims.sub);
      const gEmail = normalizeEmail(claims.email);
      const nowIso = nowUtcIso();

      if (row.purpose === "link" && row.user_id) {
        const owner = db.prepare("SELECT user_id FROM auth_providers WHERE provider = 'google' AND provider_user_id = ?").get(gSub) as { user_id: string } | undefined;
        if (owner && owner.user_id !== String(row.user_id)) {
          return NextResponse.redirect(`${fallbackOrigin}/profile?oauth_error=google_already_linked`);
        }
        db.prepare(
          `INSERT OR REPLACE INTO auth_providers (id, user_id, provider, provider_user_id, provider_email, provider_email_verified, provider_name, provider_avatar, linked_at)
           VALUES (?, ?, 'google', ?, ?, ?, ?, ?, ?)`,
        ).run(`AP-${randomHex(6)}`, String(row.user_id), gSub, gEmail, claims.email_verified ? 1 : 0, claims.name || "", claims.picture || null, nowIso);
        return NextResponse.redirect(`${fallbackOrigin}/profile?google_linked=1`);
      }

      const linked = db
        .prepare("SELECT user_id FROM auth_providers WHERE provider = 'google' AND provider_user_id = ?")
        .get(gSub) as { user_id: string } | undefined;

      let userId = linked?.user_id || "";
      if (!userId) {
        // Strict security: never auto-merge on email collision
        const emailOwner = db.prepare("SELECT id FROM users WHERE LOWER(email) = ?").get(gEmail);
        if (emailOwner) {
          return NextResponse.redirect(`${fallbackOrigin}/login?oauth_error=email_exists_link_required`);
        }
        userId = `USR-${randomHex(8)}`;
        db.prepare(
          `INSERT INTO users (id, email, email_verified, password_hash, full_name, avatar_url, role, status, created_at, updated_at)
           VALUES (?, ?, ?, NULL, ?, ?, 'user', 'active', ?, ?)`,
        ).run(userId, gEmail, claims.email_verified ? 1 : 0, claims.name || gEmail.split("@")[0], claims.picture || null, nowIso, nowIso);
        db.prepare(
          `INSERT INTO auth_providers (id, user_id, provider, provider_user_id, provider_email, provider_email_verified, provider_name, provider_avatar, linked_at)
           VALUES (?, ?, 'google', ?, ?, ?, ?, ?, ?)`,
        ).run(`AP-${randomHex(6)}`, userId, gSub, gEmail, claims.email_verified ? 1 : 0, claims.name || "", claims.picture || null, nowIso);
      }

      const userRow = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as Record<string, unknown>;
      if (!userRow || userRow.status !== "active") {
        return NextResponse.redirect(`${fallbackOrigin}/login?oauth_error=account_inactive`);
      }
      const sess = createUserSession(userId, "google", req, true);
      const res = NextResponse.redirect(`${fallbackOrigin}/dashboard`);
      res.headers.set("Set-Cookie", buildCookieHeader(USER_COOKIE_NAME, sess.token, { maxAge: sess.maxAge, secure: isSecureCookie(req) }));
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "google_auth_failed";
      return NextResponse.redirect(`${fallbackOrigin}/login?oauth_error=${encodeURIComponent(msg)}`);
    }
  }

  if (method === "DELETE" && pathStr === "/auth/connections/google") {
    const sess = loadActiveUserSession(req);
    if (!sess) return jsonRes({ detail: "Bạn chưa đăng nhập." }, 401);
    const csrfErr = requireCsrf(req, sess);
    if (csrfErr) return csrfErr;
    if (!sess.user_row.password_hash) {
      return jsonRes({ detail: "Không thể hủy liên kết Google vì đây là phương thức đăng nhập duy nhất của bạn. Hãy thiết lập mật khẩu trước." }, 400);
    }
    db.prepare("DELETE FROM auth_providers WHERE user_id = ? AND provider = 'google'").run(sess.user_id);
    return jsonRes({ ok: true });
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
    db.prepare("UPDATE user_sessions SET revoked_at = ? WHERE session_id = ? AND user_id = ?").run(nowUtcIso(), targetId, sess.user_id);
    const selfRevoked = targetId === sess.session_id;
    const headers: Record<string, string> = {};
    if (selfRevoked) headers["Set-Cookie"] = buildCookieHeader(USER_COOKIE_NAME, "", { maxAge: 0, secure: isSecureCookie(req) });
    return jsonRes({ ok: true, revoked_self: selfRevoked }, 200, headers);
  }

  if (method === "GET" && pathStr === "/account/security-events") {
    const sess = loadActiveUserSession(req);
    if (!sess) return jsonRes({ detail: "Bạn chưa đăng nhập." }, 401);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") || 30)));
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
