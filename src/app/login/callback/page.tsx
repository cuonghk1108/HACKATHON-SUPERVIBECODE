"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { exchangeAuthTicket, exchangeZaloCode } from "@/lib/auth";
import { BrandLogo } from "@/components/ui/BrandLogo";

function CallbackHandler() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const ticket = searchParams.get("ticket");
  const code = searchParams.get("code");
  const state = searchParams.get("state");
  const oaId = searchParams.get("oa_id");
  const errorParam = searchParams.get("error") || searchParams.get("error_description");

  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState("Đang xác thực phiên đăng nhập an toàn…");

  useEffect(() => {
    if (errorParam) {
      setStatus("error");
      setMessage(`Quá trình xác thực chưa hoàn tất: ${errorParam}`);
      return;
    }
    if (!ticket && !code) {
      setStatus("error");
      setMessage("Thiếu mã xác thực (code hoặc ticket) từ nhà cung cấp OAuth.");
      return;
    }

    let alive = true;
    const req = ticket
      ? exchangeAuthTicket(ticket)
      : exchangeZaloCode({ code: code!, state, oa_id: oaId });

    req
      .then((res) => {
        if (!alive) return;
        setStatus("success");
        setMessage(`Xin chào ${res.user.display_name}! Đang chuyển tới không gian làm việc…`);
        window.setTimeout(() => {
          router.replace("/dashboard");
        }, 450);
      })
      .catch((err) => {
        if (!alive) return;
        setStatus("error");
        setMessage((err as Error).message);
      });

    return () => {
      alive = false;
    };
  }, [ticket, code, state, oaId, errorParam, router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F9FAFB] p-6">
      <div className="cfg-card w-full max-w-md p-8 text-center">
        <div className="flex justify-center">
          <BrandLogo size="md" showText={true} />
        </div>

        <div className="mx-auto mt-6 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFF5F5]">
          {status === "loading" ? (
            <Loader2 className="h-6 w-6 animate-spin text-[#D71920]" />
          ) : status === "success" ? (
            <CheckCircle2 className="h-6 w-6 text-[#16A34A]" />
          ) : (
            <AlertCircle className="h-6 w-6 text-[#DC2626]" />
          )}
        </div>

        <h1 className="mt-4 text-[19px] font-bold text-[#101828]">
          {status === "loading"
            ? "Đang hoàn tất xác thực"
            : status === "success"
              ? "Đăng nhập thành công"
              : "Không thể hoàn tất đăng nhập"}
        </h1>
        <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#475467]">{message}</p>

        {status === "error" && (
          <div className="mt-6">
            <Link
              href="/login"
              className="inline-flex h-11 items-center justify-center rounded-[10px] bg-[#D71920] px-5 text-[14px] font-semibold text-white transition hover:bg-[#BE151C]"
            >
              Quay lại trang Đăng nhập
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

export default function LoginCallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#F9FAFB]">
          <Loader2 className="h-7 w-7 animate-spin text-[#D71920]" />
        </div>
      }
    >
      <CallbackHandler />
    </Suspense>
  );
}
