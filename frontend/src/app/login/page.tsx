"use client";
import { useEffect, useState } from "react";
import { currentUser, signIn, signOut, USE_MOCKS, type AuthUser } from "@/lib/api";

/** Sign up or log in; QR requests and demo reset need a session on the real API. */
export default function LoginPage() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!USE_MOCKS) currentUser().then(setUser, () => setUser(null));
  }, []);

  if (USE_MOCKS) return <div className="card auth"><h1>Tài khoản</h1><div className="alert warn" style={{ margin: 0 }}>Đang dùng API giả lập (mock): không cần đăng nhập.</div></div>;

  if (user)
    return (
      <div className="card auth">
        <h1>Tài khoản</h1>
        <p>Đang đăng nhập: <strong>{user.email}</strong></p>
        <button className="secondary" onClick={() => signOut().then(() => setUser(null))}>Đăng xuất</button>
      </div>
    );

  return (
    <form
      className="card auth"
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
      <h1>{mode === "login" ? "Đăng nhập" : "Tạo tài khoản"}</h1>
      {error && <div className="alert err" role="alert">{error}</div>}
      <div className="row">
        <label>Email <input type="email" name="email" autoComplete="email" required /></label>
        <label>
          Mật khẩu{" "}
          <input type="password" name="password" minLength={8} maxLength={128} required
            autoComplete={mode === "login" ? "current-password" : "new-password"} />
        </label>
        <button type="submit" disabled={busy}>{mode === "login" ? "Đăng nhập" : "Tạo tài khoản"}</button>
      </div>
      <p className="muted">
        {mode === "login" ? "Chưa có tài khoản? " : "Đã có tài khoản? "}
        <button type="button" className="secondary" onClick={() => { setMode(mode === "login" ? "register" : "login"); setError(""); }}>
          {mode === "login" ? "Tạo tài khoản" : "Đăng nhập"}
        </button>
      </p>
    </form>
  );
}
