/** 45000000 -> "45.000.000 đ" */
export const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")} đ`;

/** -10000000 -> "-10 tr" | 14400000 -> "14,4 tr" */
export const vndShort = (n: number) => {
  const millions = n / 1_000_000;
  const formatted = Number.isInteger(millions)
    ? millions.toLocaleString("vi-VN")
    : millions.toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return `${formatted} tr`;
};

/** "2026-12-11" -> "11/12/2026" */
export const dmy = (iso: string | null | undefined) =>
  iso ? iso.slice(0, 10).split("-").reverse().join("/") : "Chưa xác định";

/** "2026-12-11" -> "11/12" */
export const dm = (iso: string | null | undefined) =>
  iso ? iso.slice(5, 10).split("-").reverse().join("/") : "—";

/** Format bytes to human-readable string */
export const formatBytes = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};
