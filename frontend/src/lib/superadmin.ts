/** Dedicated Super Admin Control Center API Client.
 *
 * Strictly isolated from User Application auth:
 * - Uses dedicated HttpOnly cookie (`cfg_sa_session`) via same-origin `/api/superadmin/*`.
 * - Keeps CSRF token strictly in memory (zero localStorage usage).
 */
import { API_BASE, ApiError } from "./api";

let inMemorySaCsrf: string | null = null;

export function setSaCsrfToken(token: string | null | undefined): void {
  inMemorySaCsrf = token ? token.trim() : null;
}

export type SuperAdminProfile = {
  id: string;
  email: string;
  full_name: string;
  avatar_url?: string | null;
  role: "SUPER_ADMIN";
  status: string;
  mfa_enabled: boolean;
  mfa_backup_remaining?: number;
  created_at?: string;
  last_login_at?: string | null;
};

export type SuperAdminMeResponse = {
  authenticated: boolean;
  session_id?: string | null;
  csrf_token: string | null;
  admin: SuperAdminProfile | null;
};

async function saFetch<T>(
  path: string,
  options: RequestInit & { needCsrf?: boolean; timeoutMs?: number } = {},
): Promise<T> {
  const { needCsrf = false, timeoutMs = 15000, headers, ...rest } = options;
  const reqHeaders: Record<string, string> = {
    ...(headers as Record<string, string> | undefined),
  };
  if (needCsrf && inMemorySaCsrf) {
    reqHeaders["X-CSRF-Token"] = inMemorySaCsrf;
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/superadmin${path}`, {
      ...rest,
      headers: reqHeaders,
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") {
      throw new ApiError("Yêu cầu quản trị hết thời gian chờ.");
    }
    throw new ApiError("Không thể kết nối đến máy chủ Super Admin API.");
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
          : `Lỗi quản trị (HTTP ${res.status}).`;
    throw new ApiError(detail);
  }
  return data as T;
}

// --- Auth & MFA ---
export async function getSuperAdminStatus(): Promise<{ superadmin_initialized: boolean }> {
  return saFetch("/auth/status", { method: "GET" });
}

export async function getSuperAdminMe(): Promise<SuperAdminMeResponse> {
  const data = await saFetch<SuperAdminMeResponse>("/auth/me", { method: "GET" });
  setSaCsrfToken(data.csrf_token);
  return data;
}

export async function superAdminLogin(payload: { email: string; password: string }): Promise<{
  authenticated: boolean;
  mfa_required: boolean;
  challenge_token?: string;
  unusual_login?: boolean;
  message?: string;
  csrf_token?: string;
  admin?: SuperAdminProfile;
}> {
  const res = await saFetch<{
    authenticated: boolean;
    mfa_required: boolean;
    challenge_token?: string;
    unusual_login?: boolean;
    message?: string;
    csrf_token?: string;
    admin?: SuperAdminProfile;
  }>("/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (res.csrf_token) setSaCsrfToken(res.csrf_token);
  return res;
}

export async function superAdminVerifyMfa(payload: { challenge_token: string; code: string }): Promise<{
  authenticated: boolean;
  csrf_token: string;
  admin: SuperAdminProfile;
}> {
  const res = await saFetch<{ authenticated: boolean; csrf_token: string; admin: SuperAdminProfile }>("/auth/verify-mfa", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  setSaCsrfToken(res.csrf_token);
  return res;
}

export async function superAdminLogout(): Promise<void> {
  try {
    await saFetch("/auth/logout", { method: "POST", needCsrf: true });
  } finally {
    setSaCsrfToken(null);
  }
}

export async function setupSuperAdminMfa(): Promise<{ secret: string; otpauth_uri: string }> {
  return saFetch("/auth/mfa/setup", { method: "POST", needCsrf: true });
}

export async function enableSuperAdminMfa(code: string): Promise<{ ok: boolean; backup_codes: string[] }> {
  return saFetch("/auth/mfa/enable", {
    method: "POST",
    needCsrf: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
}

export async function disableSuperAdminMfa(payload: { current_password: string; code: string }): Promise<{ ok: boolean }> {
  return saFetch("/auth/mfa/disable", {
    method: "POST",
    needCsrf: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

// --- Overview Dashboard ---
export async function getSuperAdminDashboard(params?: {
  range_key?: string;
  from_date?: string;
  to_date?: string;
}): Promise<any> {
  const qs = new URLSearchParams();
  if (params?.range_key) qs.set("range_key", params.range_key);
  if (params?.from_date) qs.set("from_date", params.from_date);
  if (params?.to_date) qs.set("to_date", params.to_date);
  return saFetch(`/dashboard${qs.toString() ? `?${qs.toString()}` : ""}`, { method: "GET" });
}

// --- Users & Impersonation ---
export async function listSuperAdminUsers(params?: {
  q?: string;
  role?: string;
  status?: string;
  verified?: string;
  sort?: string;
  page?: number;
  page_size?: number;
}): Promise<any> {
  const qs = new URLSearchParams();
  Object.entries(params || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && String(v) !== "") qs.set(k, String(v));
  });
  return saFetch(`/users${qs.toString() ? `?${qs.toString()}` : ""}`, { method: "GET" });
}

export async function getSuperAdminUserDetail(userId: string): Promise<any> {
  return saFetch(`/users/${encodeURIComponent(userId)}`, { method: "GET" });
}

export async function userActionWithReason(
  userId: string,
  action: "lock" | "unlock" | "soft-delete" | "revoke-sessions" | "require-verification",
  reason: string,
): Promise<any> {
  return saFetch(`/users/${encodeURIComponent(userId)}/${action}`, {
    method: "POST",
    needCsrf: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason }),
  });
}

export async function changeUserRoleBySuperAdmin(
  userId: string,
  payload: { role: string; reason: string; current_password?: string },
): Promise<any> {
  return saFetch(`/users/${encodeURIComponent(userId)}/role`, {
    method: "PATCH",
    needCsrf: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function startImpersonationSession(
  userId: string,
  payload: { reason: string; duration_minutes?: number },
): Promise<any> {
  return saFetch(`/users/${encodeURIComponent(userId)}/impersonate`, {
    method: "POST",
    needCsrf: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function getImpersonationSnapshot(impersonationId: string): Promise<any> {
  return saFetch(`/impersonation/${encodeURIComponent(impersonationId)}/snapshot`, { method: "GET" });
}

export async function endImpersonationSession(impersonationId: string): Promise<any> {
  return saFetch(`/impersonation/${encodeURIComponent(impersonationId)}/end`, {
    method: "POST",
    needCsrf: true,
  });
}

// --- Organizations ---
export async function listSuperAdminOrgs(q = "", status = "all"): Promise<any> {
  const qs = new URLSearchParams({ q, status });
  return saFetch(`/organizations?${qs.toString()}`, { method: "GET" });
}

export async function createSuperAdminOrg(payload: {
  name: string;
  owner_user_id?: string | null;
  plan_code: string;
  reason: string;
}): Promise<any> {
  return saFetch("/organizations", {
    method: "POST",
    needCsrf: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function toggleSuperAdminOrgStatus(orgId: string, status: "active" | "suspended", reason: string): Promise<any> {
  return saFetch(`/organizations/${encodeURIComponent(orgId)}/status?status=${status}`, {
    method: "POST",
    needCsrf: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reason }),
  });
}

// --- Transactions & Payments ---
export async function getSuperAdminTransactions(q = "", result = "all"): Promise<any> {
  const qs = new URLSearchParams({ q, result });
  return saFetch(`/transactions?${qs.toString()}`, { method: "GET" });
}

// --- Subscriptions ---
export async function getSuperAdminSubscriptions(): Promise<any> {
  return saFetch("/subscriptions", { method: "GET" });
}

export async function createSubscriptionPlan(payload: {
  code: string;
  name: string;
  price_vnd: number;
  billing_cycle: "monthly" | "quarterly" | "yearly";
  features: string[];
  reason: string;
}): Promise<any> {
  return saFetch("/subscriptions/plans", {
    method: "POST",
    needCsrf: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function updateSubscriptionPlan(
  code: string,
  payload: { name?: string; price_vnd?: number; is_active?: boolean; reason: string },
): Promise<any> {
  return saFetch(`/subscriptions/plans/${encodeURIComponent(code)}`, {
    method: "PATCH",
    needCsrf: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function assignOrgSubscription(payload: {
  org_id: string;
  plan_code: string;
  duration_days: number;
  reason: string;
}): Promise<any> {
  return saFetch("/subscriptions/assign", {
    method: "POST",
    needCsrf: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

// --- Security, Audit Logs, System Health, Admins & Settings ---
export async function getSuperAdminSecurity(): Promise<any> {
  return saFetch("/security", { method: "GET" });
}

export async function revokeSuperAdminSession(sessionId: string): Promise<any> {
  return saFetch(`/security/admin-sessions/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
    needCsrf: true,
  });
}

export async function blockIpAddress(payload: { ip_address: string; reason: string; hours?: number }): Promise<any> {
  return saFetch("/security/blocked-ips", {
    method: "POST",
    needCsrf: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function unblockIpAddress(ip: string): Promise<any> {
  return saFetch(`/security/blocked-ips/${encodeURIComponent(ip)}`, {
    method: "DELETE",
    needCsrf: true,
  });
}

export async function getSuperAdminAuditLogs(params?: {
  action?: string;
  q?: string;
  page?: number;
  page_size?: number;
}): Promise<any> {
  const qs = new URLSearchParams();
  Object.entries(params || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && String(v) !== "") qs.set(k, String(v));
  });
  return saFetch(`/audit-logs${qs.toString() ? `?${qs.toString()}` : ""}`, { method: "GET" });
}

export async function getSuperAdminSystemHealth(): Promise<any> {
  return saFetch("/system", { method: "GET" });
}

export async function getSuperAdminAdmins(): Promise<any> {
  return saFetch("/admins", { method: "GET" });
}

export async function inviteSuperAdmin(payload: {
  email: string;
  target_role: "admin" | "super_admin";
  reason: string;
  current_password: string;
}): Promise<any> {
  return saFetch("/admins/invite", {
    method: "POST",
    needCsrf: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export async function revokeAdminInvitation(invId: string): Promise<any> {
  return saFetch(`/admins/invitations/${encodeURIComponent(invId)}`, {
    method: "DELETE",
    needCsrf: true,
  });
}

export async function getSuperAdminSettings(): Promise<any> {
  return saFetch("/settings", { method: "GET" });
}

export async function updateSuperAdminSettings(payload: { settings: Record<string, any>; reason: string }): Promise<any> {
  return saFetch("/settings", {
    method: "PUT",
    needCsrf: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}
