/** 45000000 -> "45.000.000 ₫" */
export const vnd = (n: number) => `${Math.round(n).toLocaleString("vi-VN")} ₫`;

/** "2026-12-11" -> "11/12/2026" */
export const dmy = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "Chưa rõ ngày");
