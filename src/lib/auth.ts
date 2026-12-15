/** Enterprise Auth, Google OAuth 2.0, Session, Security Center & Zalo OA client.
 *
 * Security policy:
 * - Never stores session tokens or credentials in localStorage.
 * - Uses HttpOnly cookie sessions (`credentials: "include"`) + in-memory CSRF token header.
 */
import { API_BASE, ApiError } from "./api";

const LEGACY_TOKEN_STORAGE_KEY = "cfg_zalo_session_token";

// In-memory CSRF token synced from /api/auth/me, /login, /register (never persisted in localStorage)
let inMemoryCsrfToken: string | null = null;

function purgeLegacyLocalStorageToken(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function setCsrfToken(token: string | null | undefined): void {
  inMemoryCsrfToken = token ? token.trim() : null;
}

export type AuthUserConnections = {
  google: {
    connected: boolean;
    email: string | null;
    name: string | null;
    linked_at: string | null;
  };
  zalo: {
    connected: boolean;
    zalo_id: string | null;
    name: string | null;
    linked_at: string | null;
  };
  email_password: {
    configured: boolean;
    email: string | null;
    verified: boolean;
  };
};

export type BankAccountInfo = {
  user_id?: string;
  bank_code: string;
  bank_bin: string;
  bank_short_name: string;
  bank_name: string;
  bank_logo: string | null;
  account_number: string;
  account_name: string;
  template: "compact2" | "compact" | "qr_only" | "print";
  updated_at?: string;
};

export type VietQrBankOption = {
  id: number | null;
  code: string;
  bin: string;
  shortName: string;
  name: string;
  logo: string | null;
};

export type VietQrGenerateResponse = {
  provider_mode: "vietqr_partner_api" | "vietqr_napas_standard" | string;
  bank_code: string;
  bank_bin: string;
  bank_short_name: string;
  bank_name: string;
  bank_logo: string | null;
  account_number: string;
  account_name: string;
  amount_vnd: number;
  add_info: string;
  template: "compact2" | "compact" | "qr_only" | "print";
  qr_code: string;
  qr_image_url: string;
  partner_transaction_id: string | null;
};

export type EnterpriseUser = {
  id: string;
  email: string | null;
  email_verified: boolean;
  full_name: string;
  display_name: string;
  avatar_url: string | null;
  role: "user" | "accountant" | "admin" | "super_admin" | string;
  status: "active" | "pending_approval" | "locked" | "disabled" | string;
  has_password: boolean;
  auth_method: string | null;
  created_at: string | null;
  last_login_at: string | null;
  bank_account?: BankAccountInfo | null;
  connections: AuthUserConnections;
  // Backward-compatible Zalo workspace fields
  zalo_id: string;
  auth_scope: "user" | "oa" | string;
  oa_id: string | null;
  zalo_oa_connected: boolean;
};

// Backward-compatible type alias
export type ZaloUser = EnterpriseUser;

export type GooglePublicStatus = {
  configured: boolean;
  gsi_configured: boolean;
  client_id: string | null;
  redirect_uri: string;
  scopes: string[];
  missing_env: string[];
};

export type ZaloPublicStatus = {
  configured: boolean;
  app_id: string | null;
  secret_configured: boolean;
  has_access_token: boolean;
  has_refresh_token: boolean;
  oa_id: string | null;
  redirect_uri: string;
  warnings: string[];
};

export type AuthMeResponse = {
  authenticated: boolean;
  session_id: string | null;
  csrf_token: string | null;
  user: EnterpriseUser | null;
  google: GooglePublicStatus;
  zalo: ZaloPublicStatus;
};

export type SessionRecord = {
  session_id: string;
  auth_method: string;
  device_label: string;
  ip_address: string | null;
  remember_me: boolean;
  created_at: string;
  last_active_at: string;
  expires_at: string;
  status: "active" | "expired" | "revoked";
  is_current: boolean;
};

export type SecurityEventRecord = {
  id: number;
  event_type: string;
  severity: "info" | "warning" | "danger";
  description: string;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
};

export type ZaloLoginUrlResponse = {
  authorize_url: string;
  state: string;
  code_challenge: string;
  redirect_uri: string;
  scope: "user" | "oa";
  frontend_origin: string;
};

async function apiJson<T>(
  path: string,
  options: RequestInit & { needCsrf?: boolean; timeoutMs?: number } = {},
): Promise<T> {
  purgeLegacyLocalStorageToken();
  const { needCsrf = false, timeoutMs = 15000, headers, ...rest } = options;
  const reqHeaders: Record<string, string> = {
    ...(headers as Record<string, string> | undefined),
  };
  if (needCsrf && inMemoryCsrfToken) {
    reqHeaders["X-CSRF-Token"] = inMemoryCsrfToken;
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...rest,
      headers: reqHeaders,
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") {
      throw new ApiError("Yêu cầu xác thực hết thời gian chờ. Vui lòng kiểm tra kết nối và thử lại.");
    }
    throw new ApiError("Không thể kết nối đến máy chủ xác thực. Vui lòng kiểm tra kết nối mạng và thử lại.");
  } finally {
    window.clearTimeout(timer);
  }

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const detail =
      typeof data?.detail === "string"
        ? data.detail
        : Array.isArray(data?.detail) && data.detail[0]?.msg
          ? String(data.detail[0].msg)
          : `Yêu cầu thất bại (HTTP ${res.status}).`;
    throw new ApiError(detail);
  }
  return data as T;
}

export async function getAuthMe(): Promise<AuthMeResponse> {
  const data = await apiJson<AuthMeResponse>("/api/auth/me", { method: "GET" });
  setCsrfToken(data.csrf_token);
  return data;
}

export async function registerWithEmail(payload: {
  full_name: string;
  email: string;
  password: string;
}): Promise<{
  authenticated: boolean;
  pending_approval?: boolean;
  message?: string;
  csrf_token?: string | null;
  session_id?: string | null;
  user: EnterpriseUser;
}> {
  const data = await apiJson<{
    authenticated: boolean;
    pending_approval?: boolean;
    message?: string;
    csrf_token?: string | null;
    session_id?: string | null;
    user: EnterpriseUser;
  }>(
    "/api/auth/register",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  if (data.csrf_token) setCsrfToken(data.csrf_token);
  return data;
}

export async function loginWithEmail(payload: {
  email: string;
  password: string;
  remember_me: boolean;
}): Promise<{ authenticated: boolean; csrf_token: string; session_id: string; user: EnterpriseUser }> {
  const data = await apiJson<{ authenticated: boolean; csrf_token: string; session_id: string; user: EnterpriseUser }>(
    "/api/auth/login",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  setCsrfToken(data.csrf_token);
  return data;
}

export async function forgotPassword(email: string): Promise<{ ok: boolean; message: string }> {
  return apiJson("/api/auth/forgot-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
}

export async function resetPassword(payload: {
  token: string;
  new_password: string;
}): Promise<{ ok: boolean; message: string }> {
  return apiJson("/api/auth/reset-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function getGoogleAuthUrl(purpose: "login" | "register" = "login"): Promise<{
  authorize_url: string;
  state: string;
  redirect_uri: string;
  purpose: string;
}> {
  const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
  const params = new URLSearchParams({ purpose, frontend_origin: origin });
  return apiJson(`/api/auth/google/start?${params.toString()}`, { method: "GET" });
}

export async function startGoogleAccountLink(): Promise<{
  authorize_url: string;
  state: string;
  purpose: string;
}> {
  const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
  const params = new URLSearchParams({ frontend_origin: origin });
  return apiJson(`/api/auth/google/link/start?${params.toString()}`, {
    method: "POST",
    needCsrf: true,
  });
}

export async function unlinkGoogleConnection(): Promise<{ ok: boolean; user: EnterpriseUser }> {
  return apiJson("/api/auth/connections/google", {
    method: "DELETE",
    needCsrf: true,
  });
}

export async function logoutAuth(): Promise<void> {
  try {
    await apiJson("/api/auth/logout", { method: "POST", needCsrf: true });
  } catch {
    // Still clear client state even if backend is offline
  } finally {
    setCsrfToken(null);
    purgeLegacyLocalStorageToken();
  }
}

export async function logoutAllDevices(keepCurrent = false): Promise<{
  ok: boolean;
  revoked_count: number;
  signed_out_current: boolean;
}> {
  const res = await apiJson<{ ok: boolean; revoked_count: number; signed_out_current: boolean }>(
    "/api/auth/logout-all",
    {
      method: "POST",
      needCsrf: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keep_current: keepCurrent }),
    },
  );
  if (!keepCurrent) {
    setCsrfToken(null);
  }
  return res;
}

export async function updateProfile(payload: {
  full_name: string;
  avatar_url?: string | null;
}): Promise<{ ok: boolean; user: EnterpriseUser }> {
  return apiJson("/api/account/profile", {
    method: "PATCH",
    needCsrf: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function changePassword(payload: {
  current_password?: string | null;
  new_password: string;
}): Promise<{ ok: boolean; revoked_other_sessions: number; message: string }> {
  return apiJson("/api/account/password", {
    method: "POST",
    needCsrf: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function getUserSessions(): Promise<{ sessions: SessionRecord[] }> {
  return apiJson("/api/account/sessions", { method: "GET" });
}

export async function revokeUserSession(sessionId: string): Promise<{ ok: boolean; revoked_self: boolean }> {
  return apiJson(`/api/account/sessions/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
    needCsrf: true,
  });
}

export async function getSecurityEvents(limit = 30): Promise<{ events: SecurityEventRecord[] }> {
  return apiJson(`/api/account/security-events?limit=${limit}`, { method: "GET" });
}

// ---------------------------------------------------------------------------
// Bank Account Declaration & Real VietQR (api.vietqr.vn / NAPAS 247)
// ---------------------------------------------------------------------------
export type VietQrCallbackStatus = {
  partner_api_configured: boolean;
  partner_api_base: string;
  callback_configured: boolean;
  token_ttl_seconds: number;
  signature_verification_enabled: boolean;
  endpoints: {
    token_generate: string;
    token_generate_alt: string;
    transaction_sync: string;
    transaction_sync_alt: string;
  };
  total_callbacks_received: number;
  recorded_callbacks_count: number;
  last_callback_at: string | null;
  last_callback_result: string | null;
};

export async function getVietQrCallbackStatus(): Promise<VietQrCallbackStatus> {
  return apiJson("/api/vietqr/callback/status", { method: "GET" });
}

export async function getVietQrBanks(): Promise<{
  banks: VietQrBankOption[];
  count: number;
  partner_api_configured: boolean;
}> {
  return apiJson("/api/vietqr/banks", { method: "GET" });
}

export async function saveMyBankAccount(payload: {
  bank_code: string;
  bank_bin: string;
  bank_short_name: string;
  bank_name: string;
  bank_logo?: string | null;
  account_number: string;
  account_name: string;
  template: "compact2" | "compact" | "qr_only" | "print";
}): Promise<{ ok: boolean; bank_account: BankAccountInfo; user: EnterpriseUser }> {
  return apiJson("/api/account/bank", {
    method: "PUT",
    needCsrf: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function deleteMyBankAccount(): Promise<{ ok: boolean; removed: boolean }> {
  return apiJson("/api/account/bank", {
    method: "DELETE",
    needCsrf: true,
  });
}

export async function generateRealVietQr(payload: {
  amount_vnd: number;
  add_info: string;
  order_id?: string | null;
  template?: "compact2" | "compact" | "qr_only" | "print";
}): Promise<VietQrGenerateResponse> {
  return apiJson("/api/vietqr/generate", {
    method: "POST",
    needCsrf: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function getVietQrImageProxyUrl(opts: {
  amount_vnd?: number;
  add_info?: string;
  template?: string;
  download?: boolean;
}): string {
  const params = new URLSearchParams();
  if (opts.amount_vnd && opts.amount_vnd > 0) params.set("amount_vnd", String(Math.round(opts.amount_vnd)));
  if (opts.add_info) params.set("add_info", opts.add_info);
  if (opts.template) params.set("template", opts.template);
  if (opts.download) params.set("download", "true");
  const qs = params.toString();
  return `${API_BASE}/api/vietqr/image${qs ? `?${qs}` : ""}`;
}

// ---------------------------------------------------------------------------
// Preserved Zalo OAuth v4 & OA Messaging Client Functions
// ---------------------------------------------------------------------------
export async function getZaloLoginUrl(
  scope: "user" | "oa" = "user",
  redirectUri?: string,
): Promise<ZaloLoginUrlResponse> {
  const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
  const params = new URLSearchParams({ scope, frontend_origin: origin });
  if (redirectUri?.trim()) params.set("redirect_uri", redirectUri.trim());
  return apiJson(`/api/auth/zalo/login-url?${params.toString()}`, { method: "GET" });
}

export async function saveZaloRedirectUri(redirectUri: string): Promise<{ ok: boolean; redirect_uri: string }> {
  return apiJson("/api/auth/zalo/config", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ redirect_uri: redirectUri.trim() }),
  });
}

export async function exchangeZaloCode(payload: {
  code: string;
  state?: string | null;
  oa_id?: string | null;
}): Promise<{ authenticated: boolean; user: EnterpriseUser }> {
  return apiJson("/api/auth/zalo/exchange-code", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function exchangeAuthTicket(ticket: string): Promise<{ authenticated: boolean; user: EnterpriseUser }> {
  return apiJson("/api/auth/exchange-ticket", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ticket }),
  });
}

export async function sendZaloCsMessage(
  userId: string,
  text: string,
): Promise<{ error?: number; message?: string; data?: { message_id?: string } }> {
  return apiJson("/api/zalo/messages/send", {
    method: "POST",
    needCsrf: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user_id: userId.trim(), text: text.trim() }),
  });
}
