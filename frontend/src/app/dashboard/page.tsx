import { Suspense } from "react";
import { Loader2 } from "lucide-react";
import { CashflowWorkspace } from "@/components/CashflowWorkspace";

export const metadata = {
  title: "Dashboard Dòng tiền",
};

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#F9FAFB]">
          <Loader2 className="h-7 w-7 animate-spin text-[#D71920]" />
        </div>
      }
    >
      <CashflowWorkspace initialStep={4} />
    </Suspense>
  );
}
