"use client";

/** Last-resort screen so a render crash during the demo is visible and recoverable. */
export default function Error({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div className="alert err" role="alert">
      <h2>Màn hình gặp lỗi</h2>
      <p>{error.message || "Lỗi không xác định."}</p>
      <button onClick={reset}>Thử lại</button>
    </div>
  );
}
