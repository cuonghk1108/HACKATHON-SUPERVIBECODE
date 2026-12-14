export type PIIPreview = {
  sanitized_message: string;
  pii_redacted: Array<{
    type: "NAME" | "PHONE" | "BANK_ACC" | "EMAIL";
    token: string;
  }>;
};

/** Pass the shared API base URL, or use a same-origin /api proxy. */
export async function previewPII(
  message: string,
  apiBase = "",
  signal?: AbortSignal,
): Promise<PIIPreview> {
  const response = await fetch(apiBase.replace(/\/$/, "") + "/api/promises/sanitize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message }),
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    throw new Error(response.status === 422
      ? "Kiểm tra nội dung và độ dài tin nhắn."
      : "Chưa thể xem trước dữ liệu đã che.");
  }
  return response.json();
}
