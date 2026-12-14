"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, KeyRound, Loader2, Lock, Mail, ShieldCheck } from "lucide-react";
import {
  getSuperAdminMe,
  getSuperAdminStatus,
  superAdminLogin,
  superAdminVerifyMfa,
} from "@/lib/superadmin";
import { BrandLogo } from "@/components/ui/BrandLogo";
import { Button } from "@/components/ui/Button";
import { Input, PasswordInput } from "@/components/ui/Input";
import { Alert } from "@/components/ui/Primitives";
import { useToast } from "@/components/ui/ToastProvider";

export default function SuperAdminLoginPage() {
  const router = useRouter();
  const { notify } = useToast();

  const [checking, setChecking] = useState(true);
  const [initialized, setInitialized] = useState(true);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mfaChallenge, setMfaChallenge] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [unusualLogin, setUnusualLogin] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    Promise.all([getSuperAdminMe(), getSuperAdminStatus().catch(() => ({ superadmin_initialized: true }))])
      .then(([me, status]) => {
        if (!alive) return;
        setInitialized(status.superadmin_initialized);
        if (me.authenticated && me.admin) {
          router.replace("/superadmin/dashboard");
          return;
        }
        setChecking(false);
      })
      .catch(() => {
        if (alive) setChecking(false);
      });
    return () => {
      alive = false;
    };
  }, [router]);

  async function handleLoginSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError("");
    if (!email.trim() || !password) {
      setError("Vui lòng nhập đầy đủ Email và Mật khẩu quản trị.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await superAdminLogin({ email: email.trim(), password });
      if (res.unusual_login) setUnusualLogin(true);
      if (res.mfa_required && res.challenge_token) {
        setMfaChallenge(res.challenge_token);
        notify("info", "Yêu cầu xác thực 2 lớp (MFA)", "Nhập mã 6 chữ số từ ứng dụng Authenticator.");
        return;
      }
      if (res.authenticated) {
        notify("success", "Đăng nhập Super Admin thành công", "Phiên quản trị độc lập đã được thiết lập.");
        router.replace("/superadmin/dashboard");
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleMfaSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting || !mfaChallenge) return;
    setError("");
    if (mfaCode.trim().length < 6) {
      setError("Vui lòng nhập mã xác thực 6 chữ số hoặc mã dự phòng.");
      return;
    }
    setSubmitting(true);
    try {
      await superAdminVerifyMfa({ challenge_token: mfaChallenge, code: mfaCode.trim() });
      notify("success", "Xác thực MFA thành công", "Đang mở Super Admin Control Center.");
      router.replace("/superadmin/dashboard");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC]">
        <Loader2 className="h-7 w-7 animate-spin text-[#DC2626]" />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F8FAFC] px-4 py-10">
      <div className="w-full max-w-[440px]">
        {/* Header Identity */}
        <div className="mb-7 flex flex-col items-center text-center">
          <BrandLogo size="lg" showText={true} />
          <span className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-[#FECACA] bg-[#FEF2F2] px-3 py-1 text-[11.5px] font-bold uppercase tracking-wider text-[#991B1B]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#DC2626]" />
            Super Admin Control Center
          </span>
        </div>

        {/* Dedicated Control Center Auth Card */}
        <div className="overflow-hidden rounded-[18px] border border-[#E2E8F0] bg-white shadow-[0_14px_34px_-10px_rgba(15,23,42,0.1)]">
          <div className="h-1.5 bg-gradient-to-r from-[#991B1B] via-[#DC2626] to-[#991B1B]" />
          <div className="p-7">
            <h1 className="text-[22px] font-bold tracking-tight text-[#0F172A]">
              {mfaChallenge ? "Xác thực 2 lớp (MFA)" : "Đăng nhập Quản trị Tối cao"}
            </h1>
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#64748B]">
              {mfaChallenge
                ? "Nhập mã 6 chữ số từ ứng dụng Authenticator hoặc mã dự phòng để mở phiên quản trị."
                : "Cổng xác thực độc lập dành riêng cho tài khoản SUPER_ADMIN. Mọi nỗ lực truy cập đều được ghi Audit Log bất biến."}
            </p>

            {!initialized && (
              <Alert tone="warning" title="Chưa khởi tạo Super Admin" className="mt-4">
                Hệ thống chưa có tài khoản <strong>SUPER_ADMIN</strong> nào. Hãy chạy lệnh máy chủ{" "}
                <code className="rounded bg-white px-1 py-0.5 font-mono text-[11px]">
                  python backend/scripts/bootstrap_superadmin.py
                </code>{" "}
                (hoặc cấu hình biến môi trường <code className="font-mono text-[11px]">SUPERADMIN_BOOTSTRAP_EMAIL</code>).
              </Alert>
            )}

            {unusualLogin && (
              <Alert tone="warning" title="Cảnh báo đăng nhập từ địa chỉ IP mới" className="mt-4">
                Phát hiện đăng nhập từ một địa chỉ IP khác phiên quản trị trước đó. Sự kiện đã được ghi nhận vào nhật ký bảo mật.
              </Alert>
            )}

            {error && (
              <Alert tone="danger" title="Xác thực thất bại" className="mt-4">
                {error}
              </Alert>
            )}

            {!mfaChallenge ? (
              <form onSubmit={handleLoginSubmit} noValidate className="mt-6 space-y-4">
                <Input
                  label="Email Super Admin"
                  type="email"
                  autoComplete="email"
                  placeholder="superadmin@cashflowguard.vn"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  leftIcon={<Mail className="h-4 w-4" />}
                  disabled={submitting}
                />
                <PasswordInput
                  label="Mật khẩu quản trị"
                  autoComplete="current-password"
                  placeholder="Nhập mật khẩu bảo mật cao"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  leftIcon={<Lock className="h-4 w-4" />}
                  disabled={submitting}
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  fullWidth
                  loading={submitting}
                  className="bg-[#DC2626] hover:bg-[#991B1B]"
                >
                  {submitting ? "Đang xác thực quyền SUPER_ADMIN…" : "Đăng nhập Control Center"}
                </Button>
              </form>
            ) : (
              <form onSubmit={handleMfaSubmit} noValidate className="mt-6 space-y-4">
                <Input
                  label="Mã xác thực 6 chữ số (TOTP) hoặc Mã dự phòng"
                  type="text"
                  inputMode="numeric"
                  placeholder="000000"
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  leftIcon={<KeyRound className="h-4 w-4" />}
                  disabled={submitting}
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="lg"
                  fullWidth
                  loading={submitting}
                  className="bg-[#DC2626] hover:bg-[#991B1B]"
                >
                  Xác nhận MFA &amp; Vào hệ thống
                </Button>
                <button
                  type="button"
                  onClick={() => {
                    setMfaChallenge(null);
                    setMfaCode("");
                    setError("");
                  }}
                  className="w-full text-center text-[13px] font-semibold text-[#64748B] hover:text-[#DC2626] cursor-pointer"
                >
                  Quay lại bước nhập mật khẩu
                </button>
              </form>
            )}
          </div>
        </div>

        <div className="mt-5 flex items-center justify-center gap-2 text-[12px] text-[#64748B]">
          <AlertTriangle className="h-3.5 w-3.5 text-[#DC2626]" />
          <span>Phiên quản trị độc lập · Không dùng chung với User Dashboard</span>
        </div>
      </div>
    </div>
  );
}
