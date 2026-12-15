"use client";

import { Suspense, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Building2, ChevronDown, ChevronUp, Loader2, Lock, Mail } from "lucide-react";
import {
  getAuthMe,
  getGoogleAuthUrl,
  getZaloLoginUrl,
  loginWithEmail,
  type GooglePublicStatus,
  type ZaloPublicStatus,
} from "@/lib/auth";
import { AuthSplitLayout } from "@/components/auth/AuthSplitLayout";
import { Button, GoogleButton } from "@/components/ui/Button";
import { Input, PasswordInput } from "@/components/ui/Input";
import { Alert } from "@/components/ui/Primitives";
import { useToast } from "@/components/ui/ToastProvider";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function LoginFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { notify } = useToast();

  const callbackError = searchParams.get("error");
  const callbackCode = searchParams.get("error_code");

  const [checking, setChecking] = useState(true);
  const [googleStatus, setGoogleStatus] = useState<GooglePublicStatus | null>(null);
  const [zaloStatus, setZaloStatus] = useState<ZaloPublicStatus | null>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);

  const [emailError, setEmailError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [formError, setFormError] = useState(callbackError || "");
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [zaloLoading, setZaloLoading] = useState<"user" | "oa" | null>(null);
  const [showZaloOptions, setShowZaloOptions] = useState(false);

  useEffect(() => {
    if (callbackError) {
      setFormError(callbackError);
    }
  }, [callbackError]);

  useEffect(() => {
    let alive = true;
    getAuthMe()
      .then((res) => {
        if (!alive) return;
        setGoogleStatus(res.google);
        setZaloStatus(res.zalo);
        if (res.authenticated && res.user) {
          router.replace("/dashboard");
          return;
        }
        setChecking(false);
      })
      .catch((err) => {
        if (!alive) return;
        setFormError((err as Error).message);
        setChecking(false);
      });
    return () => {
      alive = false;
    };
  }, [router]);

  function validateFields(): boolean {
    const trimmedEmail = email.trim();
    let ok = true;
    if (!trimmedEmail) {
      setEmailError("Vui lòng nhập địa chỉ email.");
      ok = false;
    } else if (!EMAIL_RE.test(trimmedEmail)) {
      setEmailError("Địa chỉ email không đúng định dạng.");
      ok = false;
    } else {
      setEmailError("");
    }

    if (!password) {
      setPasswordError("Vui lòng nhập mật khẩu.");
      ok = false;
    } else {
      setPasswordError("");
    }
    return ok;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting || googleLoading || zaloLoading) return;
    setFormError("");
    if (!validateFields()) return;

    setSubmitting(true);
    try {
      const res = await loginWithEmail({
        email: email.trim(),
        password,
        remember_me: rememberMe,
      });
      notify("success", `Chào mừng trở lại, ${res.user.full_name}`, "Phiên đăng nhập an toàn đã được khởi tạo.");
      router.replace("/dashboard");
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGoogleLogin() {
    if (googleLoading || submitting || zaloLoading) return;
    setFormError("");
    setGoogleLoading(true);
    try {
      const { authorize_url } = await getGoogleAuthUrl("login");
      window.location.assign(authorize_url);
    } catch (err) {
      setFormError((err as Error).message);
      setGoogleLoading(false);
    }
  }

  async function handleZaloLogin(scope: "user" | "oa") {
    if (zaloLoading || submitting || googleLoading) return;
    setFormError("");
    setZaloLoading(scope);
    try {
      const { authorize_url } = await getZaloLoginUrl(scope, zaloStatus?.redirect_uri);
      window.location.assign(authorize_url);
    } catch (err) {
      setFormError((err as Error).message);
      setZaloLoading(null);
    }
  }

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F9FAFB] p-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <Loader2 className="h-7 w-7 animate-spin text-[#D71920]" />
          <p className="text-[14px] font-medium text-[#475467]">Đang kiểm tra phiên đăng nhập…</p>
        </div>
      </div>
    );
  }

  const googleReady = Boolean(googleStatus?.configured);
  const zaloReady = Boolean(zaloStatus?.configured);
  const busy = submitting || googleLoading || zaloLoading !== null;

  return (
    <AuthSplitLayout>
      <div>
        <div className="mb-7">
          <h2 className="text-[28px] font-bold leading-[1.25] tracking-[-0.02em] text-[#101828]">
            Chào mừng trở lại
          </h2>
          <p className="mt-2 text-[14.5px] leading-relaxed text-[#475467]">
            Đăng nhập để tiếp tục quản lý và theo dõi tình hình tài chính.
          </p>
        </div>

        {formError && (
          <Alert
            tone={
              callbackCode === "oauth_cancelled"
                ? "warning"
                : callbackCode === "pending_approval"
                  ? "info"
                  : "danger"
            }
            title={
              callbackCode === "account_conflict"
                ? "Phát hiện xung đột tài khoản"
                : callbackCode === "oauth_cancelled"
                  ? "Đã hủy xác thực Google"
                  : callbackCode === "pending_approval"
                    ? "Tài khoản đang chờ phê duyệt"
                    : "Không thể đăng nhập"
            }
            className="mb-5"
          >
            {formError}
          </Alert>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <Input
            label="Email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="ten@doanhnghiep.vn"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (emailError) setEmailError("");
            }}
            error={emailError}
            leftIcon={<Mail className="h-4 w-4" />}
            disabled={busy}
          />

          <PasswordInput
            label="Mật khẩu"
            name="password"
            autoComplete="current-password"
            placeholder="Nhập mật khẩu của bạn"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (passwordError) setPasswordError("");
            }}
            error={passwordError}
            leftIcon={<Lock className="h-4 w-4" />}
            disabled={busy}
          />

          <div className="flex items-center justify-between gap-3 pt-0.5">
            <label className="inline-flex cursor-pointer items-center gap-2 text-[13.5px] text-[#344054] select-none">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                disabled={busy}
                className="h-4 w-4 rounded border-[#D0D5DD] accent-[#D71920]"
              />
              <span>Ghi nhớ đăng nhập</span>
            </label>

            <Link
              href="/forgot-password"
              className="text-[13.5px] font-semibold text-[#D71920] transition hover:text-[#A90F16] hover:underline"
            >
              Quên mật khẩu?
            </Link>
          </div>

          <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting} disabled={busy}>
            Đăng nhập
          </Button>
        </form>

        {/* Divider */}
        <div className="relative my-6 flex items-center justify-center">
          <div className="w-full border-t border-[#EAECF0]" />
          <span className="bg-white px-3.5 text-[12.5px] font-medium text-[#667085]">Hoặc</span>
          <div className="w-full border-t border-[#EAECF0]" />
        </div>

        {/* Official Google OAuth 2.0 Button */}
        <div className="space-y-2.5">
          <GoogleButton
            loading={googleLoading}
            disabled={busy || !googleReady}
            onClick={handleGoogleLogin}
            label="Tiếp tục với Google"
          />
          {!googleReady && (
            <p className="text-center text-[12px] text-[#667085]">
              Google OAuth 2.0 cần cấu hình{" "}
              <code className="rounded bg-[#F2F4F7] px-1 py-0.5 font-mono text-[11px] text-[#344054]">
                GOOGLE_CLIENT_ID
              </code>{" "}
              &amp;{" "}
              <code className="rounded bg-[#F2F4F7] px-1 py-0.5 font-mono text-[11px] text-[#344054]">
                GOOGLE_CLIENT_SECRET
              </code>{" "}
              trong tệp biến môi trường (<code className="rounded bg-[#F2F4F7] px-1 py-0.5 font-mono text-[11px]">.env.local</code> hoặc <code className="rounded bg-[#F2F4F7] px-1 py-0.5 font-mono text-[11px]">backend/.env</code>).
            </p>
          )}
        </div>

        {/* Optional Collapsible Zalo OA Enterprise Connector (Preserved) */}
        {zaloReady && (
          <div className="mt-5 rounded-[12px] border border-[#EAECF0] bg-[#F9FAFB] p-3">
            <button
              type="button"
              onClick={() => setShowZaloOptions((v) => !v)}
              aria-expanded={showZaloOptions}
              className="flex w-full items-center justify-between text-[13px] font-semibold text-[#344054] cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <Building2 className="h-4 w-4 text-[#667085]" />
                Đăng nhập doanh nghiệp qua Zalo / Zalo OA
              </span>
              {showZaloOptions ? <ChevronUp className="h-4 w-4 text-[#667085]" /> : <ChevronDown className="h-4 w-4 text-[#667085]" />}
            </button>
            {showZaloOptions && (
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Button
                  variant="outline"
                  size="sm"
                  loading={zaloLoading === "user"}
                  disabled={busy}
                  onClick={() => handleZaloLogin("user")}
                >
                  Tài khoản Zalo
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  loading={zaloLoading === "oa"}
                  disabled={busy}
                  onClick={() => handleZaloLogin("oa")}
                >
                  Zalo OA Quản trị
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Register Link */}
        <p className="mt-7 text-center text-[14px] text-[#475467]">
          Chưa có tài khoản?{" "}
          <Link href="/register" className="font-semibold text-[#D71920] transition hover:text-[#A90F16] hover:underline">
            Tạo tài khoản mới
          </Link>
        </p>

        {/* Legal Links */}
        <p className="mt-6 text-center text-[12px] leading-relaxed text-[#667085]">
          Bằng việc tiếp tục, bạn đồng ý với{" "}
          <Link href="/legal/terms" className="font-medium text-[#344054] underline hover:text-[#D71920]">
            Điều khoản sử dụng
          </Link>{" "}
          và{" "}
          <Link href="/legal/privacy" className="font-medium text-[#344054] underline hover:text-[#D71920]">
            Chính sách quyền riêng tư
          </Link>{" "}
          của CashFlow Guard AI.
        </p>
      </div>
    </AuthSplitLayout>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#F9FAFB]">
          <Loader2 className="h-7 w-7 animate-spin text-[#D71920]" />
        </div>
      }
    >
      <LoginFormContent />
    </Suspense>
  );
}
