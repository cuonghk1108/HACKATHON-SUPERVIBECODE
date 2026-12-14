"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { getSuperAdminMe } from "@/lib/superadmin";

export default function SuperAdminEntryPage() {
  const router = useRouter();

  useEffect(() => {
    let alive = true;
    getSuperAdminMe()
      .then((res) => {
        if (!alive) return;
        router.replace(res.authenticated && res.admin ? "/superadmin/dashboard" : "/superadmin/login");
      })
      .catch(() => {
        if (alive) router.replace("/superadmin/login");
      });
    return () => {
      alive = false;
    };
  }, [router]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] p-6">
      <div className="flex flex-col items-center gap-3 text-center">
        <Loader2 className="h-7 w-7 animate-spin text-[#DC2626]" />
        <p className="text-[13.5px] font-semibold text-[#0F172A]">Đang kiểm tra phiên Super Admin…</p>
      </div>
    </div>
  );
}
