"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { currentUser, signIn, signOut, USE_MOCKS, type AuthUser } from "@/lib/api";

// What a session unlocks on the real API (QR requests and demo reset require it).
const PERKS = [
  "Tạo mã VietQR thu tiền cho từng hóa đơn",
  "Ghi nhận thanh toán và cập nhật công nợ",
  "Đặt lại sổ demo về trạng thái ban đầu",
];

function Side() {
  return (
    <div className="auth-side">
      <span className="brand"><i aria-hidden />CashFlow Guard</span>
      <p className="auth-pitch">Đăng nhập để thu tiền qua QR và theo dõi dòng tiền của quán.</p>
      <ul>{PERKS.map((p) => <li key={p}>{p}</li>)}</ul>
      <p className="muted">Tài khoản demo chỉ dùng dữ liệu giả lập.</p>
    </div>
  );
}

/** Sign up or log in; QR requests and demo reset need a session on the real API. */
export default function LoginPage() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!USE_MOCKS) currentUser().then(setUser, () => setUser(null));
  }, []);

  if (USE_MOCKS)
    return (
      <div className="auth">
        <Side />
        <div className="auth-main"><h1>Tài khoản</h1><div className="alert warn">Đang dùng API giả lập (mock): không cần đăng nhập.</div></div>
      </div>
    );

  if (user)
    return (
      <div className="auth">
        <Side />
        <div className="auth-main">
          <span className="avatar" aria-hidden>{user.email[0]?.toUpperCase()}</span>
          <h1>Xin chào</h1>
          <p className="muted">Đang đăng nhập bằng <strong>{user.email}</strong></p>
          <div className="row">
            <Link className="btn" href="/dashboard">Mở bảng dòng tiền</Link>
            <button className="secondary" onClick={() => signOut().then(() => setUser(null))}>Đăng xuất</button>
          </div>
        </div>
      </div>
    );

  return (
    <div className="auth">
      <Side />
      <form
        className="auth-main"
        onSubmit={async (e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          setBusy(true);
          try {
            setUser(await signIn(mode, String(f.get("email")), String(f.get("password"))));
            setError("");
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="seg" role="tablist" aria-label="Chọn thao tác">
          {(["login", "register"] as const).map((m) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} className={mode === m ? "on" : ""}
              onClick={() => { setMode(m); setError(""); }}>
              {m === "login" ? "Đăng nhập" : "Tạo tài khoản"}
            </button>
          ))}
        </div>
        <h1>{mode === "login" ? "Chào mừng trở lại" : "Tạo tài khoản mới"}</h1>
        {error && <div className="alert err" role="alert">{error}</div>}
        <label>Email <input id="email" type="email" name="email" autoComplete="email" placeholder="ban@quan.vn" required /></label>
        <label>
          Mật khẩu
          <span className="pw">
            <input id="password" type={show ? "text" : "password"} name="password" minLength={8} maxLength={128} required
              placeholder="Ít nhất 8 ký tự" autoComplete={mode === "login" ? "current-password" : "new-password"} />
            <button type="button" className="pw-toggle" onClick={() => setShow(!show)} aria-label={show ? "Ẩn mật khẩu" : "Hiện mật khẩu"}>
              {show ? "Ẩn" : "Hiện"}
            </button>
          </span>
        </label>
        <button type="submit" disabled={busy}>{busy ? "Đang xử lý…" : mode === "login" ? "Đăng nhập" : "Tạo tài khoản"}</button>
      </form>
    </div>
  );
}
