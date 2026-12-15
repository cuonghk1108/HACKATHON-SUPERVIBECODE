"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Loader2, Lock, Mail, User } from "lucide-react";
import {
  getAuthMe,
  getGoogleAuthUrl,
  registerWithEmail,
  type GooglePublicStatus,
} from "@/lib/auth";
import { AuthSplitLayout } from "@/components/auth/AuthSplitLayout";
import { Button, GoogleButton } from "@/components/ui/Button";
import { Input, PasswordInput } from "@/components/ui/Input";
import { Alert } from "@/components/ui/Primitives";
import { useToast } from "@/components/ui/ToastProvider";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function RegisterPage() {
  const router = useRouter();
  const { notify } = useToast();

  const [checking, setChecking] = useState(true);
  const [googleStatus, setGoogleStatus] = useState<GooglePublicStatus | null>(null);

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [nameError, setNameError] = useState("");
  const [emailError, setEmailError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [formError, setFormError] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [pendingMessage, setPendingMessage] = useState("");

  useEffect(() => {
    let alive = true;
    getAuthMe()
      .then((res) => {
        if (!alive) return;
        setGoogleStatus(res.google);
        if (res.authenticated && res.user) {
          router.replace("/dashboard");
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

  const hasMinLen = password.length >= 8;
  const hasLetter = /[A-Za-zÀ-ỹ]/.test(password);
  const hasDigit = /\d/.test(password);

  function validate(): boolean {
    let ok = true;
    if (fullName.trim().length < 2) {
      setNameError("Họ và tên cần có ít nhất 2 ký tự.");
      ok = false;
    } else {
      setNameError("");
    }

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setEmailError("Vui lòng nhập địa chỉ email.");
      ok = false;
    } else if (!EMAIL_RE.test(trimmedEmail)) {
      setEmailError("Địa chỉ email không đúng định dạng.");
      ok = false;
    } else {
      setEmailError("");
    }

    if (!hasMinLen || !hasLetter || !hasDigit) {
      setPasswordError("Mật khẩu cần tối thiểu 8 ký tự, gồm cả chữ cái và chữ số.");
      ok = false;
    } else {
      setPasswordError("");
    }
    return ok;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting || googleLoading) return;
    setFormError("");
    if (!validate()) return;

    setSubmitting(true);
    try {
      const res = await registerWithEmail({
        full_name: fullName.trim(),
        email: email.trim(),
        password,
      });
      if (res.pending_approval || !res.authenticated) {
        setPendingMessage(
          res.message || "Tài khoản của bạn đã được tạo và đang chờ quản trị viên phê duyệt trước khi đăng nhập.",
        );
        notify("info", "Tài khoản đang chờ phê duyệt", "Quản trị viên sẽ kích hoạt quyền truy cập cho bạn.");
        return;
      }
      notify("success", `Tạo tài khoản thành công`, `Chào mừng ${res.user.full_name} đến với CashFlow Guard AI.`);
      router.replace("/dashboard?welcome=1");
    } catch (err) {
      setFormError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGoogleRegister() {
    if (googleLoading || submitting) return;
    setFormError("");
    setGoogleLoading(true);
    try {
      const { authorize_url } = await getGoogleAuthUrl("register");
      window.location.assign(authorize_url);
    } catch (err) {
      setFormError((err as Error).message);
      setGoogleLoading(false);
    }
  }

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F9FAFB] p-6">
        <Loader2 className="h-7 w-7 animate-spin text-[#D71920]" />
      </div>
    );
  }

  const googleReady = Boolean(googleStatus?.configured);
  const busy = submitting || googleLoading;

  return (
    <AuthSplitLayout
      eyebrow="Bắt đầu miễn phí · Chuẩn Enterprise"
      headline="Tối ưu quản trị dòng tiền cho doanh nghiệp của bạn."
      description="Thiết lập không gian tài chính chỉ trong vài giây. Bảo vệ bằng phiên HttpOnly, xác thực Google OAuth 2.0 và kiểm soát phân quyền nghiêm ngặt."
    >
      <div>
        <div className="mb-7">
          <h2 className="text-[28px] font-bold leading-[1.25] tracking-[-0.02em] text-[#101828]">
            Tạo tài khoản CashFlow Guard AI
          </h2>
          <p className="mt-2 text-[14.5px] leading-relaxed text-[#475467]">
            Bắt đầu quản lý dòng tiền và khai thác những thông tin tài chính quan trọng.
          </p>
        </div>

        {formError && (
          <Alert tone="danger" title="Không thể tạo tài khoản" className="mb-5">
            {formError}
          </Alert>
        )}

        {pendingMessage ? (
          <div className="space-y-5">
            <Alert tone="info" title="Tài khoản đang chờ phê duyệt">
              {pendingMessage}
            </Alert>
            <Link href="/login" className="block">
              <Button variant="primary" size="lg" fullWidth>
                Quay lại trang Đăng nhập
              </Button>
            </Link>
          </div>
        ) : (
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <Input
            label="Họ và tên"
            name="fullName"
            type="text"
            autoComplete="name"
            placeholder="Nguyễn Văn An"
            value={fullName}
            onChange={(e) => {
              setFullName(e.target.value);
              if (nameError) setNameError("");
            }}
            error={nameError}
            leftIcon={<User className="h-4 w-4" />}
            disabled={busy}
          />

          <Input
            label="Email công việc"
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

          <div>
            <PasswordInput
              label="Mật khẩu"
              name="password"
              autoComplete="new-password"
              placeholder="Tối thiểu 8 ký tự (chữ và số)"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (passwordError) setPasswordError("");
              }}
              error={passwordError}
              leftIcon={<Lock className="h-4 w-4" />}
              disabled={busy}
            />
            {password.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-3 text-[12px]">
                <span className={`inline-flex items-center gap-1 ${hasMinLen ? "text-[#16A34A] font-medium" : "text-[#667085]"}`}>
                  <Check className="h-3.5 w-3.5" /> Ít nhất 8 ký tự
                </span>
                <span className={`inline-flex items-center gap-1 ${hasLetter ? "text-[#16A34A] font-medium" : "text-[#667085]"}`}>
                  <Check className="h-3.5 w-3.5" /> Có chữ cái
                </span>
                <span className={`inline-flex items-center gap-1 ${hasDigit ? "text-[#16A34A] font-medium" : "text-[#667085]"}`}>
                  <Check className="h-3.5 w-3.5" /> Có chữ số
                </span>
              </div>
            )}
          </div>

          <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting} disabled={busy}>
            Tạo tài khoản
          </Button>
        </form>
        )}

        <div className="relative my-6 flex items-center justify-center">
          <div className="w-full border-t border-[#EAECF0]" />
          <span className="bg-white px-3.5 text-[12.5px] font-medium text-[#667085]">Hoặc</span>
          <div className="w-full border-t border-[#EAECF0]" />
        </div>

        <div className="space-y-2.5">
          <GoogleButton
            loading={googleLoading}
            disabled={busy || !googleReady}
            onClick={handleGoogleRegister}
            label="Tiếp tục với Google"
          />
          {!googleReady && (
            <p className="text-center text-[12px] text-[#667085]">
              Cần cấu hình <code className="rounded bg-[#F2F4F7] px-1 font-mono text-[11px]">GOOGLE_CLIENT_ID</code> &amp;{" "}
              <code className="rounded bg-[#F2F4F7] px-1 font-mono text-[11px]">GOOGLE_CLIENT_SECRET</code> để kích hoạt đăng ký Google.
            </p>
          )}
        </div>

        <p className="mt-7 text-center text-[14px] text-[#475467]">
          Đã có tài khoản?{" "}
          <Link href="/login" className="font-semibold text-[#D71920] transition hover:text-[#A90F16] hover:underline">
            Đăng nhập ngay
          </Link>
        </p>

        <p className="mt-6 text-center text-[12px] leading-relaxed text-[#667085]">
          Bằng việc tạo tài khoản, bạn đồng ý với{" "}
          <Link href="/legal/terms" className="font-medium text-[#344054] underline hover:text-[#D71920]">
            Điều khoản sử dụng
          </Link>{" "}
          và{" "}
          <Link href="/legal/privacy" className="font-medium text-[#344054] underline hover:text-[#D71920]">
            Chính sách quyền riêng tư
          </Link>
          .
        </p>
      </div>
    </AuthSplitLayout>
  );
}
