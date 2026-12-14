"""Comprehensive Security Test Suite for Enterprise Auth, Google OAuth 2.0, Sessions & RBAC.

Covers Section T test matrix:
- T1: AUTH001–AUTH010 (Real RSA RS256 signing & JWKS verification)
- T2: ACC001–ACC007 (Account creation, reuse, conflict no-merge, link, unlink guard, locked)
- T3: Session lifecycle, HttpOnly cookies, CSRF, fixation, revocation, logout-all, password reset
- T4: RBAC (user, accountant, admin, super_admin, role injection rejection)
"""
from __future__ import annotations

import base64
from datetime import timedelta
import hashlib
import json
import os
import secrets
import tempfile
import time
import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.services import google_oauth
from backend.app.services.auth_store import (
    COOKIE_NAME,
    enterprise_db,
    now_utc,
    reset_rate_limits,
    sha256_hex,
)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _is_probable_prime(n: int, rounds: int = 16) -> bool:
    if n < 2:
        return False
    small_primes = (2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37)
    for p in small_primes:
        if n == p:
            return True
        if n % p == 0:
            return False
    d = n - 1
    s = 0
    while d % 2 == 0:
        d //= 2
        s += 1
    for _ in range(rounds):
        a = secrets.randbelow(n - 3) + 2
        x = pow(a, d, n)
        if x in (1, n - 1):
            continue
        for _ in range(s - 1):
            x = pow(x, 2, n)
            if x == n - 1:
                break
        else:
            return False
    return True


def _gen_prime(bits: int) -> int:
    while True:
        cand = secrets.randbits(bits) | (1 << (bits - 1)) | 1
        if _is_probable_prime(cand):
            return cand


def _generate_test_rsa_keypair(bits: int = 1024):
    """Generate a real mathematical RSA keypair (stdlib only) for RS256 JWT tests."""
    e = 65537
    while True:
        p = _gen_prime(bits // 2)
        q = _gen_prime(bits // 2)
        if p == q:
            continue
        phi = (p - 1) * (q - 1)
        if phi % e != 0:
            d = pow(e, -1, phi)
            n = p * q
            if n.bit_length() == bits:
                return n, e, d


def _sign_rs256_jwt(claims: dict, *, n: int, d: int, kid: str = "test-google-kid-1", alg: str = "RS256") -> str:
    header = {"alg": alg, "typ": "JWT", "kid": kid}
    h_b64 = _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    p_b64 = _b64url_encode(json.dumps(claims, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{h_b64}.{p_b64}".encode("ascii")

    k = (n.bit_length() + 7) // 8
    digest = hashlib.sha256(signing_input).digest()
    t = bytes.fromhex("3031300d060960864801650304020105000420") + digest
    ps = b"\xff" * (k - len(t) - 3)
    em = b"\x00\x01" + ps + b"\x00" + t
    sig_int = pow(int.from_bytes(em, "big"), d, n)
    sig_bytes = sig_int.to_bytes(k, "big")
    return f"{h_b64}.{p_b64}.{_b64url_encode(sig_bytes)}"


class EnterpriseAuthSecurityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rsa_n, cls.rsa_e, cls.rsa_d = _generate_test_rsa_keypair(1024)
        cls.kid = "google-test-key-01"
        n_bytes = cls.rsa_n.to_bytes((cls.rsa_n.bit_length() + 7) // 8, "big")
        e_bytes = cls.rsa_e.to_bytes((cls.rsa_e.bit_length() + 7) // 8, "big")
        cls.test_jwks = [
            {
                "kty": "RSA",
                "alg": "RS256",
                "use": "sig",
                "kid": cls.kid,
                "n": _b64url_encode(n_bytes),
                "e": _b64url_encode(e_bytes),
            }
        ]

    def setUp(self):
        reset_rate_limits()
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_path = os.path.join(self.tmpdir.name, "auth-sec-test.sqlite3")
        self.env_patch = patch.dict(
            os.environ,
            {
                "CASHFLOW_DB_PATH": self.db_path,
                "CASHFLOW_INIT": "demo",
                "AI02_MODE": "local",
                "GOOGLE_CLIENT_ID": "test-client-id.apps.googleusercontent.com",
                "GOOGLE_CLIENT_SECRET": "test-client-secret-not-leaked",
                "GOOGLE_REDIRECT_URI": "http://127.0.0.1:8000/api/auth/google/callback",
                "FRONTEND_URL": "http://localhost:3000",
                "BACKEND_URL": "http://127.0.0.1:8000",
                "APP_ENV": "development",
                "COOKIE_SECURE": "false",
            },
        )
        self.env_patch.start()
        self.jwks_patch = patch(
            "backend.app.services.google_oauth.fetch_google_jwks",
            new=AsyncMock(return_value=self.test_jwks),
        )
        self.jwks_patch.start()
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        self.jwks_patch.stop()
        self.env_patch.stop()
        self.tmpdir.cleanup()

    def _make_google_token(self, **overrides) -> str:
        now = int(time.time())
        claims = {
            "iss": "https://accounts.google.com",
            "aud": "test-client-id.apps.googleusercontent.com",
            "sub": "google-sub-10001",
            "email": "an.nguyen@enterprise.vn",
            "email_verified": True,
            "name": "Nguyễn Văn An",
            "picture": "https://lh3.googleusercontent.com/a/example",
            "iat": now - 10,
            "exp": now + 3600,
        }
        claims.update(overrides)
        return _sign_rs256_jwt(claims, n=self.rsa_n, d=self.rsa_d, kid=self.kid)

    # ------------------------------------------------------------------
    # T1: OAuth 2.0 & OIDC Token Verification Tests (AUTH001–AUTH010)
    # ------------------------------------------------------------------
    def test_auth001_to_auth005_and_auth009_google_token_verification(self):
        # AUTH001: Valid signed Google ID Token succeeds & sets HttpOnly cookie
        valid_tok = self._make_google_token()
        res = self.client.post("/api/auth/google/id-token", json={"id_token": valid_tok})
        self.assertEqual(res.status_code, 200, res.text)
        body = res.json()
        self.assertTrue(body["authenticated"])
        self.assertTrue(body["is_new_user"])
        self.assertEqual(body["user"]["role"], "user")
        self.assertEqual(body["user"]["email"], "an.nguyen@enterprise.vn")
        self.assertTrue(body["user"]["connections"]["google"]["connected"])
        set_cookie = res.headers.get("set-cookie", "").lower()
        self.assertIn(f"{COOKIE_NAME}=", set_cookie)
        self.assertIn("httponly", set_cookie)

        # AUTH002: Forged / tampered signature token rejected
        parts = valid_tok.split(".")
        tampered = f"{parts[0]}.{parts[1]}.{'A' * len(parts[2])}"
        bad_sig = self.client.post("/api/auth/google/id-token", json={"id_token": tampered})
        self.assertEqual(bad_sig.status_code, 401)

        # AUTH002b: alg=none token rejected
        none_tok = _sign_rs256_jwt(
            {
                "iss": "https://accounts.google.com",
                "aud": "test-client-id.apps.googleusercontent.com",
                "sub": "evil",
                "email": "evil@x.vn",
                "email_verified": True,
                "iat": int(time.time()),
                "exp": int(time.time()) + 3600,
            },
            n=self.rsa_n,
            d=self.rsa_d,
            kid=self.kid,
            alg="none",
        )
        self.assertEqual(self.client.post("/api/auth/google/id-token", json={"id_token": none_tok}).status_code, 401)

        # AUTH003: Expired token rejected
        expired_tok = self._make_google_token(iat=int(time.time()) - 7200, exp=int(time.time()) - 300)
        self.assertEqual(self.client.post("/api/auth/google/id-token", json={"id_token": expired_tok}).status_code, 401)

        # AUTH004: Wrong audience rejected
        wrong_aud = self._make_google_token(aud="other-app-id.apps.googleusercontent.com")
        self.assertEqual(self.client.post("/api/auth/google/id-token", json={"id_token": wrong_aud}).status_code, 401)

        # AUTH005: Wrong issuer rejected
        wrong_iss = self._make_google_token(iss="https://evil.example.com")
        self.assertEqual(self.client.post("/api/auth/google/id-token", json={"id_token": wrong_iss}).status_code, 401)

        # AUTH009: Unverified email rejected
        unverified = self._make_google_token(sub="google-sub-unverified", email="unver@x.vn", email_verified=False)
        self.assertEqual(self.client.post("/api/auth/google/id-token", json={"id_token": unverified}).status_code, 403)

    def test_auth006_auth007_auth008_oauth_callback_and_redirect_uri(self):
        # AUTH006: Invalid state rejected without creating session
        bad_state = self.client.get(
            "/api/auth/google/callback?code=fake_code&state=non_existent_state",
            follow_redirects=False,
        )
        self.assertEqual(bad_state.status_code, 302)
        self.assertIn("error_code=invalid_state", bad_state.headers["location"])
        self.assertNotIn(f"{COOKIE_NAME}=", bad_state.headers.get("set-cookie", ""))

        # AUTH007: Wrong redirect_uri rejected
        with self.assertRaises(google_oauth.GoogleAuthError) as ctx:
            google_oauth.build_google_authorize_url(
                state="s1",
                code_challenge="c1",
                nonce="n1",
                redirect_uri="https://evil.example.com/callback",
            )
        self.assertEqual(ctx.exception.code, "invalid_redirect_uri")

        # AUTH008: User cancels OAuth -> no session, no user created
        start = self.client.get("/api/auth/google/start?purpose=login")
        self.assertEqual(start.status_code, 200)
        state = start.json()["state"]
        self.assertIn("scope=openid+email+profile", start.json()["authorize_url"])
        self.assertNotIn("test-client-secret", start.text)

        cancel = self.client.get(
            f"/api/auth/google/callback?error=access_denied&state={state}",
            follow_redirects=False,
        )
        self.assertEqual(cancel.status_code, 302)
        self.assertIn("error_code=oauth_cancelled", cancel.headers["location"])
        self.assertFalse(self.client.get("/api/auth/me").json()["authenticated"])

    def test_auth010_and_acc001_to_acc007_account_lifecycle_and_linking(self):
        # ACC001 & ACC002 & AUTH010: First Google login creates user, second reuses same user ID
        tok1 = self._make_google_token(sub="sub-repeat-1", email="repeat@corp.vn", name="Trần Minh")
        r1 = self.client.post("/api/auth/google/id-token", json={"id_token": tok1})
        self.assertEqual(r1.status_code, 200)
        uid1 = r1.json()["user"]["id"]
        csrf1 = r1.json()["csrf_token"]

        # ACC006: Unlinking last auth method is strictly blocked
        unlink_fail = self.client.delete("/api/auth/connections/google", headers={"X-CSRF-Token": csrf1})
        self.assertEqual(unlink_fail.status_code, 400)

        # Second login with same sub -> reuses user, never creates duplicate
        r2 = self.client.post("/api/auth/google/id-token", json={"id_token": tok1})
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r2.json()["user"]["id"], uid1)
        self.assertFalse(r2.json()["is_new_user"])

        # Set a backup password -> now unlinking Google succeeds!
        csrf2 = r2.json()["csrf_token"]
        pw_res = self.client.post(
            "/api/account/password",
            json={"new_password": "StrongPassword123"},
            headers={"X-CSRF-Token": csrf2},
        )
        self.assertEqual(pw_res.status_code, 200)
        unlink_ok = self.client.delete("/api/auth/connections/google", headers={"X-CSRF-Token": csrf2})
        self.assertEqual(unlink_ok.status_code, 200)
        self.assertFalse(unlink_ok.json()["user"]["connections"]["google"]["connected"])

        # ACC003: Register email user -> Google login with SAME email must NOT auto-merge (409!)
        c2 = TestClient(app)
        reg = c2.post(
            "/api/auth/register",
            json={"full_name": "Lê Thị Hoa", "email": "hoa@company.vn", "password": "Password2026"},
        )
        self.assertEqual(reg.status_code, 201)
        hoa_csrf = reg.json()["csrf_token"]
        hoa_id = reg.json()["user"]["id"]

        c_guest = TestClient(app)
        conflict_tok = self._make_google_token(sub="sub-hoa-google", email="hoa@company.vn", name="Lê Thị Hoa")
        conflict = c_guest.post("/api/auth/google/id-token", json={"id_token": conflict_tok})
        self.assertEqual(conflict.status_code, 409)
        self.assertFalse(c_guest.get("/api/auth/me").json()["authenticated"])

        # ACC004: Authenticated linking succeeds for Hoa
        link_ok = c2.post(
            "/api/auth/google/link/id-token",
            json={"id_token": conflict_tok},
            headers={"X-CSRF-Token": hoa_csrf},
        )
        self.assertEqual(link_ok.status_code, 200)
        self.assertTrue(link_ok.json()["user"]["connections"]["google"]["connected"])

        # ACC005: Another user trying to link Hoa's Google sub is rejected (409)
        c3 = TestClient(app)
        reg3 = c3.post(
            "/api/auth/register",
            json={"full_name": "Phạm Hùng", "email": "hung@company.vn", "password": "Password2026"},
        )
        hung_csrf = reg3.json()["csrf_token"]
        steal = c3.post(
            "/api/auth/google/link/id-token",
            json={"id_token": conflict_tok},
            headers={"X-CSRF-Token": hung_csrf},
        )
        self.assertEqual(steal.status_code, 409)

        # ACC007: Locked account cannot access or log in via Google or Password
        with enterprise_db() as conn:
            conn.execute("UPDATE users SET status = 'locked' WHERE id = ?", (hoa_id,))
        self.assertFalse(c2.get("/api/auth/me").json()["authenticated"])
        self.assertEqual(
            c_guest.post("/api/auth/google/id-token", json={"id_token": conflict_tok}).status_code,
            403,
        )
        self.assertEqual(
            c_guest.post("/api/auth/login", json={"email": "hoa@company.vn", "password": "Password2026"}).status_code,
            403,
        )
        c2.close()
        c3.close()
        c_guest.close()

    # ------------------------------------------------------------------
    # T3: Session Security, CSRF, Revocation, Password Reset & Audit Log
    # ------------------------------------------------------------------
    def test_t3_sessions_csrf_logout_all_and_password_reset(self):
        c1 = TestClient(app)
        c2 = TestClient(app)
        reg = c1.post(
            "/api/auth/register",
            json={"full_name": "Session User", "email": "sess@corp.vn", "password": "Password123"},
        )
        self.assertEqual(reg.status_code, 201)
        csrf1 = reg.json()["csrf_token"]

        # CSRF check: missing X-CSRF-Token on cookie-authenticated mutation -> 403
        no_csrf = c1.patch("/api/account/profile", json={"full_name": "Should Fail"})
        self.assertEqual(no_csrf.status_code, 403)
        with_csrf = c1.patch(
            "/api/account/profile",
            json={"full_name": "Session User Updated"},
            headers={"X-CSRF-Token": csrf1},
        )
        self.assertEqual(with_csrf.status_code, 200)

        # Second device logs in
        login2 = c2.post("/api/auth/login", json={"email": "sess@corp.vn", "password": "Password123"})
        self.assertEqual(login2.status_code, 200)
        sess2_id = login2.json()["session_id"]

        # List sessions shows 2 active sessions
        sessions = c1.get("/api/account/sessions").json()["sessions"]
        active = [s for s in sessions if s["status"] == "active"]
        self.assertEqual(len(active), 2)

        # Revoke device 2 from device 1 -> device 2 immediately invalidated
        rev = c1.delete(f"/api/account/sessions/{sess2_id}", headers={"X-CSRF-Token": csrf1})
        self.assertEqual(rev.status_code, 200)
        self.assertFalse(c2.get("/api/auth/me").json()["authenticated"])

        # Forgot password never leaks non-existent email
        fp_unknown = c2.post("/api/auth/forgot-password", json={"email": "nobody@corp.vn"})
        fp_known = c2.post("/api/auth/forgot-password", json={"email": "sess@corp.vn"})
        self.assertEqual(fp_unknown.status_code, 200)
        self.assertEqual(fp_known.status_code, 200)
        self.assertEqual(fp_unknown.json()["message"], fp_known.json()["message"])

        # Seed a known reset token and verify single-use + session revocation
        raw_reset = secrets.token_urlsafe(32)
        uid = reg.json()["user"]["id"]
        with enterprise_db() as conn:
            conn.execute(
                "INSERT INTO password_reset_tokens (token_sha256, user_id, expires_at, used_at, created_at) VALUES (?, ?, ?, NULL, ?)",
                (sha256_hex(raw_reset), uid, (now_utc() + timedelta(minutes=20)).isoformat(), now_utc().isoformat()),
            )
        rst = c2.post("/api/auth/reset-password", json={"token": raw_reset, "new_password": "NewPassword999"})
        self.assertEqual(rst.status_code, 200)
        # Replay rejected
        rst_replay = c2.post("/api/auth/reset-password", json={"token": raw_reset, "new_password": "NewPassword888"})
        self.assertEqual(rst_replay.status_code, 400)
        # Old device 1 session was revoked automatically
        self.assertFalse(c1.get("/api/auth/me").json()["authenticated"])

        # Login with new password & verify audit log has no secret leaks
        relogin = c1.post("/api/auth/login", json={"email": "sess@corp.vn", "password": "NewPassword999"})
        self.assertEqual(relogin.status_code, 200)
        events = c1.get("/api/account/security-events").json()["events"]
        self.assertGreaterEqual(len(events), 4)
        self.assertNotIn("NewPassword999", json.dumps(events))
        c1.close()
        c2.close()

    # ------------------------------------------------------------------
    # T4: Backend RBAC Enforcement & Privilege Escalation Prevention
    # ------------------------------------------------------------------
    def test_t4_rbac_enforcement_and_no_role_escalation(self):
        # Attempt to inject role=super_admin during registration -> rejected 422
        inj_reg = self.client.post(
            "/api/auth/register",
            json={"full_name": "Attacker", "email": "atk@corp.vn", "password": "Password123", "role": "super_admin"},
        )
        self.assertEqual(inj_reg.status_code, 422)

        # Register normal user
        u_client = TestClient(app)
        u_reg = u_client.post(
            "/api/auth/register",
            json={"full_name": "Normal User", "email": "user@corp.vn", "password": "Password123"},
        )
        u_id = u_reg.json()["user"]["id"]
        u_csrf = u_reg.json()["csrf_token"]

        # Normal user cannot self-escalate via profile update
        self.assertEqual(
            u_client.patch(
                "/api/account/profile",
                json={"full_name": "Normal", "role": "admin"},
                headers={"X-CSRF-Token": u_csrf},
            ).status_code,
            422,
        )
        # Normal user blocked from Admin & Accountant APIs
        self.assertEqual(u_client.get("/api/admin/users").status_code, 403)
        self.assertEqual(u_client.get("/api/accountant/audit-summary").status_code, 403)

        # Promote to accountant -> can access accountant API, still blocked from admin API
        with enterprise_db() as conn:
            conn.execute("UPDATE users SET role = 'accountant' WHERE id = ?", (u_id,))
        self.assertEqual(u_client.get("/api/accountant/audit-summary").status_code, 200)
        self.assertEqual(u_client.get("/api/admin/users").status_code, 403)

        # Promote to admin -> can list users, cannot promote to super_admin
        with enterprise_db() as conn:
            conn.execute("UPDATE users SET role = 'admin' WHERE id = ?", (u_id,))
        self.assertEqual(u_client.get("/api/admin/users").status_code, 200)
        self.assertEqual(
            u_client.patch(
                f"/api/admin/users/{u_id}/role",
                json={"role": "super_admin"},
                headers={"X-CSRF-Token": u_csrf},
            ).status_code,
            403,
        )

        # Promote to super_admin -> can manage admin roles
        with enterprise_db() as conn:
            conn.execute("UPDATE users SET role = 'super_admin' WHERE id = ?", (u_id,))
        target_reg = self.client.post(
            "/api/auth/register",
            json={"full_name": "Target User", "email": "target@corp.vn", "password": "Password123"},
        )
        t_id = target_reg.json()["user"]["id"]
        promo = u_client.patch(
            f"/api/admin/users/{t_id}/role",
            json={"role": "admin"},
            headers={"X-CSRF-Token": u_csrf},
        )
        self.assertEqual(promo.status_code, 200)
        self.assertEqual(promo.json()["role"], "admin")
        u_client.close()

    # ------------------------------------------------------------------
    # VietQR Bank Account Declaration Gate & Real NAPAS 247 QR Generation
    # ------------------------------------------------------------------
    def test_vietqr_requires_bank_account_in_profile_then_generates_real_qr(self):
        c = TestClient(app)
        reg = c.post(
            "/api/auth/register",
            json={"full_name": "Lê Quốc Bảo", "email": "vietqr.test@corp.vn", "password": "Password2026"},
        )
        self.assertEqual(reg.status_code, 201)
        csrf = reg.json()["csrf_token"]
        self.assertIsNone(reg.json()["user"]["bank_account"])

        # Step 1: Generating VietQR BEFORE declaring bank account MUST fail with 400
        blocked = c.post(
            "/api/vietqr/generate",
            json={"amount_vnd": 20_000_000, "add_info": "DEMO-QR-001", "order_id": "INV-001"},
            headers={"X-CSRF-Token": csrf},
        )
        self.assertEqual(blocked.status_code, 400)
        self.assertIn("chưa khai báo", blocked.json()["detail"].lower())

        # Step 2: Invalid account number rejected with 422
        bad_acc = c.put(
            "/api/account/bank",
            json={
                "bank_code": "MB",
                "bank_bin": "970422",
                "bank_short_name": "MBBank",
                "bank_name": "Ngân hàng TMCP Quân đội",
                "account_number": "123",
                "account_name": "LE QUOC BAO",
                "template": "compact2",
            },
            headers={"X-CSRF-Token": csrf},
        )
        self.assertEqual(bad_acc.status_code, 422)

        # Step 3: Declare valid bank account in Profile
        save = c.put(
            "/api/account/bank",
            json={
                "bank_code": "MB",
                "bank_bin": "970422",
                "bank_short_name": "MBBank",
                "bank_name": "Ngân hàng TMCP Quân đội",
                "bank_logo": "https://cdn.vietqr.io/img/MB.png",
                "account_number": "0987654321",
                "account_name": "Lê Quốc Bảo",
                "template": "compact2",
            },
            headers={"X-CSRF-Token": csrf},
        )
        self.assertEqual(save.status_code, 200, save.text)
        saved_bank = save.json()["bank_account"]
        self.assertEqual(saved_bank["bank_bin"], "970422")
        self.assertEqual(saved_bank["account_number"], "0987654321")
        self.assertEqual(saved_bank["account_name"], "LE QUOC BAO")

        # Step 4: Now generating VietQR succeeds with real NAPAS 247 EMVCo payload & img.vietqr.io URL
        gen = c.post(
            "/api/vietqr/generate",
            json={"amount_vnd": 20_000_000, "add_info": "DEMO-QR-001", "order_id": "INV-001"},
            headers={"X-CSRF-Token": csrf},
        )
        self.assertEqual(gen.status_code, 200, gen.text)
        out = gen.json()
        self.assertIn("A000000727", out["qr_code"])
        self.assertIn("970422", out["qr_code"])
        self.assertIn("0987654321", out["qr_code"])
        self.assertIn("540820000000", out["qr_code"])  # Tag 54 = amount 20000000 (len 08)
        self.assertIn("https://img.vietqr.io/image/970422-0987654321-compact2.svg", out["qr_image_url"])

        # Step 5: Security audit log masks account number (only last 4 digits)
        events = c.get("/api/account/security-events").json()["events"]
        bank_ev = next((e for e in events if e["event_type"] == "bank_account_updated"), None)
        self.assertIsNotNone(bank_ev)
        self.assertIn("****4321", bank_ev["description"])
        self.assertNotIn("0987654321", bank_ev["description"])
        c.close()


if __name__ == "__main__":
    unittest.main()
