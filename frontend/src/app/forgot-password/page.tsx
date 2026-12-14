"use client";

import { Suspense, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, KeyRound, Loader2, Lock, Mail } from "lucide-react";
import { forgotPassword, resetPassword } from "@/lib/auth";
import { AuthSplitLayout } from "@/components/auth/AuthSplitLayout";
import { Button } from "@/components/ui/Button";
import { Input, PasswordInput } from "@/components/ui/Input";
import { Alert } from "@/components/ui/Primitives";
import { useToast } from "@/components/ui/ToastProvider";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function ForgotPasswordContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { notify } = useToast();

  const urlToken = searchParams.get("token") || "";
  const [mode, setMode] = useState<"request" | "reset">(urlToken ? "reset" : "request");

  const [email, setEmail] = useState("");
  const [token, setToken] = useState(urlToken);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleRequestReset(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError("");
    setSuccessMsg("");
    const trimmed = email.trim();
    if (!trimmed || !EMAIL_RE.test(trimmed)) {
      setError("Vui lòng nhập địa chỉ email hợp lệ.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await forgotPassword(trimmed);
      setSuccessMsg(res.message);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmReset(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError("");
    setSuccessMsg("");
    if (token.trim().length < 16) {
      setError("Mã đặt lại mật khẩu không hợp lệ.");
      return;
    }
    if (newPassword.length < 8 || !/[A-Za-zÀ-ỹ]/.test(newPassword) || !/\d/.test(newPassword)) {
      setError("Mật khẩu mới cần tối thiểu 8 ký tự, gồm cả chữ cái và chữ số.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Xác nhận mật khẩu mới chưa khớp.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await resetPassword({ token: token.trim(), new_password: newPassword });
      notify("success", "Đặt lại mật khẩu thành công", "Vui lòng đăng nhập lại bằng mật khẩu mới.");
      setSuccessMsg(res.message);
      window.setTimeout(() => router.replace("/login"), 1400);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthSplitLayout
      eyebrow="Bảo mật & Khôi phục Tài khoản"
      headline="Khôi phục quyền truy cập an toàn và minh bạch."
      description="Token đặt lại mật khẩu có thời hạn 30 phút, chỉ sử dụng một lần và tự động thu hồi toàn bộ phiên đăng nhập cũ sau khi hoàn tất."
    >
      <div>
        <Link
          href="/login"
          className="mb-6 inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[#475467] transition hover:text-[#D71920]"
        >
          <ArrowLeft className="h-4 w-4" />
          Quay lại trang đăng nhập
        </Link>

        <div className="mb-6">
          <h2 className="text-[28px] font-bold leading-[1.25] tracking-[-0.02em] text-[#101828]">
            {mode === "request" ? "Khôi phục quyền truy cập" : "Thiết lập mật khẩu mới"}
          </h2>
          <p className="mt-2 text-[14.5px] leading-relaxed text-[#475467]">
            {mode === "request"
              ? "Nhập email đã đăng ký để nhận hướng dẫn đặt lại mật khẩu. Tài khoản chỉ dùng Google hãy đăng nhập trực tiếp qua Google."
              : "Nhập mã xác thực một lần và mật khẩu mới. Toàn bộ phiên thiết bị trước đó sẽ được thu hồi."}
          </p>
        </div>

        {error && (
          <Alert tone="danger" title="Không thể tiếp tục" className="mb-5">
            {error}
          </Alert>
        )}

        {successMsg && (
          <Alert tone="success" title="Đã tiếp nhận yêu cầu" className="mb-5">
            {successMsg}
          </Alert>
        )}

        {mode === "request" ? (
          <form onSubmit={handleRequestReset} noValidate className="space-y-4">
            <Input
              label="Email tài khoản"
              type="email"
              autoComplete="email"
              placeholder="ten@doanhnghiep.vn"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              leftIcon={<Mail className="h-4 w-4" />}
              disabled={submitting}
            />
            <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
              Gửi hướng dẫn đặt lại mật khẩu
            </Button>
            <div className="pt-2 text-center">
              <button
                type="button"
                onClick={() => {
                  setMode("reset");
                  setError("");
                }}
                className="text-[13px] font-semibold text-[#475467] hover:text-[#D71920] cursor-pointer"
              >
                Đã có mã xác thực? Nhập mã đặt lại mật khẩu
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleConfirmReset} noValidate className="space-y-4">
            <Input
              label="Mã xác thực một lần (Reset Token)"
              type="text"
              placeholder="Dán mã xác thực nhận được"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              leftIcon={<KeyRound className="h-4 w-4" />}
              disabled={submitting}
            />
            <PasswordInput
              label="Mật khẩu mới"
              autoComplete="new-password"
              placeholder="Tối thiểu 8 ký tự (chữ và số)"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              leftIcon={<Lock className="h-4 w-4" />}
              disabled={submitting}
            />
            <PasswordInput
              label="Xác nhận mật khẩu mới"
              autoComplete="new-password"
              placeholder="Nhập lại mật khẩu mới"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              leftIcon={<Lock className="h-4 w-4" />}
              disabled={submitting}
            />
            <Button type="submit" variant="primary" size="lg" fullWidth loading={submitting}>
              Xác nhận đổi mật khẩu
            </Button>
            <div className="pt-2 text-center">
              <button
                type="button"
                onClick={() => {
                  setMode("request");
                  setError("");
                }}
                className="text-[13px] font-semibold text-[#475467] hover:text-[#D71920] cursor-pointer"
              >
                Quay lại bước nhập email
              </button>
            </div>
          </form>
        )}
      </div>
    </AuthSplitLayout>
  );
}

export default function ForgotPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#F9FAFB]">
          <Loader2 className="h-7 w-7 animate-spin text-[#D71920]" />
        </div>
      }
    >
      <ForgotPasswordContent />
    </Suspense>
  );
}
