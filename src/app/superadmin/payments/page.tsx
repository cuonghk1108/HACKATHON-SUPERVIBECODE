"use client";

import { SuperAdminShell } from "@/components/superadmin/SuperAdminShell";
import { FinanceMonitorBody } from "@/app/superadmin/transactions/page";

export default function SuperAdminPaymentsPage() {
  return (
    <SuperAdminShell
      title="Thanh toán & Giám sát VietQR"
      subtitle="Theo dõi trạng thái tạo mã VietQR, đối soát webhook và hàng chờ lệch tiền"
      breadcrumbs={[{ label: "Tài chính" }, { label: "Thanh toán & VietQR" }]}
    >
      {() => <FinanceMonitorBody focusVietQr={true} />}
    </SuperAdminShell>
  );
}
