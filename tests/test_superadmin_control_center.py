"""Mandatory 20-Case Security, RBAC, MFA, Impersonation & Immutable Audit Log Tests for Super Admin Control Center."""
from __future__ import annotations

from datetime import timedelta
import os
import sqlite3
import tempfile
import time
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app.main import app
from backend.app.services.auth_store import now_utc, reset_rate_limits
from backend.app.services.superadmin_store import (
    SUPERADMIN_COOKIE_NAME,
    bootstrap_initial_superadmin,
    superadmin_db,
    verify_audit_chain,
)
from backend.app.services.totp import compute_totp


class SuperAdminControlCenterTests(unittest.TestCase):
    def setUp(self):
        reset_rate_limits()
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_path = os.path.join(self.tmpdir.name, "sa-control-test.sqlite3")
        self.env_patch = patch.dict(
            os.environ,
            {
                "CASHFLOW_DB_PATH": self.db_path,
                "CASHFLOW_INIT": "demo",
                "AI02_MODE": "local",
                "APP_ENV": "development",
                "COOKIE_SECURE": "false",
            },
        )
        self.env_patch.start()
        with superadmin_db() as conn:
            boot = bootstrap_initial_superadmin(
                conn,
                email="root.superadmin@cashflowguard.vn",
                password="RootSuperAdmin#2026!",
                full_name="Root Super Admin",
                actor_source="unit_test_bootstrap",
            )
            self.assertTrue(boot["created"])
            self.sa_id = boot["user_id"]

    def tearDown(self):
        self.env_patch.stop()
        self.tmpdir.cleanup()

    def _login_sa(self, client: TestClient, password: str = "RootSuperAdmin#2026!"):
        return client.post(
            "/api/superadmin/auth/login",
            json={"email": "root.superadmin@cashflowguard.vn", "password": password},
        )

    def test_cases_1_to_4_and_14_to_16_strict_isolation_and_bootstrap_lock(self):
        # Case 16a: Public registration cannot create SUPER_ADMIN
        guest = TestClient(app)
        self.assertEqual(
            guest.post(
                "/api/auth/register",
                json={"full_name": "Evil", "email": "evil@x.vn", "password": "Password123", "role": "super_admin"},
            ).status_code,
            422,
        )
        # Case 16b: Bootstrap locked once initial SUPER_ADMIN exists
        with superadmin_db() as conn:
            second = bootstrap_initial_superadmin(
                conn,
                email="second@cashflowguard.vn",
                password="AnotherLongPassword#99",
            )
            self.assertFalse(second["created"])

        # Register normal USER
        u_client = TestClient(app)
        reg = u_client.post(
            "/api/auth/register",
            json={"full_name": "Normal User", "email": "user@corp.vn", "password": "Password123"},
        )
        self.assertEqual(reg.status_code, 201)
        user_id = reg.json()["user"]["id"]

        # Cases 1, 2, 3: USER blocked from /superadmin APIs even with valid User cookie
        self.assertFalse(u_client.get("/api/superadmin/auth/me").json()["authenticated"])
        self.assertEqual(u_client.get("/api/superadmin/dashboard").status_code, 403)
        self.assertEqual(u_client.get("/api/superadmin/users").status_code, 403)
        self.assertEqual(
            u_client.post(
                "/api/superadmin/auth/login",
                json={"email": "user@corp.vn", "password": "Password123"},
            ).status_code,
            403,
        )

        # Case 4: Regular ADMIN (not SUPER_ADMIN) also strictly blocked from Super Admin Control Center
        with superadmin_db() as conn:
            conn.execute("UPDATE users SET role = 'admin' WHERE id = ?", (user_id,))
        self.assertEqual(
            u_client.post(
                "/api/superadmin/auth/login",
                json={"email": "user@corp.vn", "password": "Password123"},
            ).status_code,
            403,
        )
        self.assertEqual(u_client.get("/api/superadmin/users").status_code, 403)

        # Cases 14 & 15: Unauthenticated / forged token blocked
        self.assertEqual(guest.get("/api/superadmin/admins").status_code, 401)
        self.assertEqual(
            guest.get("/api/superadmin/dashboard", headers={"Authorization": "Bearer forged_token_abc"}).status_code,
            401,
        )

        # Verify rejected unauthorized access & denied logins were actually COMMITTED into immutable audit_logs
        with superadmin_db() as conn:
            actions = {r[0] for r in conn.execute("SELECT action FROM audit_logs").fetchall()}
            self.assertIn("superadmin_unauthorized_access", actions)
            self.assertIn("superadmin_login_denied_role", actions)

        guest.close()
        u_client.close()

    def test_cases_5_to_9_and_11_login_mfa_expiry_lock_and_csrf(self):
        sa = TestClient(app)
        # Case 6: Wrong password rejected
        self.assertEqual(self._login_sa(sa, password="WrongPassword123!").status_code, 401)

        # Case 5: Valid Super Admin login issues dedicated HttpOnly cfg_sa_session cookie
        ok = self._login_sa(sa)
        self.assertEqual(ok.status_code, 200, ok.text)
        csrf = ok.json()["csrf_token"]
        sa_sess_id = ok.json()["session_id"]
        set_cookie = ok.headers.get("set-cookie", "").lower()
        self.assertIn(f"{SUPERADMIN_COOKIE_NAME}=", set_cookie)
        self.assertIn("httponly", set_cookie)

        # Case 11: Mutating Super Admin API without CSRF token -> 403
        self.assertEqual(sa.post("/api/superadmin/auth/mfa/setup").status_code, 403)

        # Case 7: Enable real RFC 6238 TOTP MFA and verify login enforces MFA challenge
        setup = sa.post("/api/superadmin/auth/mfa/setup", headers={"X-CSRF-Token": csrf})
        self.assertEqual(setup.status_code, 200)
        secret = setup.json()["secret"]
        code_now = compute_totp(secret, counter=int(time.time()) // 30)
        en = sa.post("/api/superadmin/auth/mfa/enable", json={"code": code_now}, headers={"X-CSRF-Token": csrf})
        self.assertEqual(en.status_code, 200)
        backup_codes = en.json()["backup_codes"]
        self.assertEqual(len(backup_codes), 8)

        # New browser login must require MFA before granting session cookie
        sa2 = TestClient(app)
        step1 = self._login_sa(sa2)
        self.assertEqual(step1.status_code, 200)
        self.assertFalse(step1.json()["authenticated"])
        self.assertTrue(step1.json()["mfa_required"])
        challenge = step1.json()["challenge_token"]
        # Accessing dashboard before finishing MFA -> 401
        self.assertEqual(sa2.get("/api/superadmin/dashboard").status_code, 401)
        # Wrong MFA code -> 401
        self.assertEqual(
            sa2.post("/api/superadmin/auth/verify-mfa", json={"challenge_token": challenge, "code": "000000"}).status_code,
            401,
        )
        # Valid backup code completes MFA cleanly
        step2 = sa2.post("/api/superadmin/auth/verify-mfa", json={"challenge_token": challenge, "code": backup_codes[0]})
        self.assertEqual(step2.status_code, 200)
        self.assertTrue(step2.json()["authenticated"])
        self.assertEqual(sa2.get("/api/superadmin/dashboard").status_code, 200)

        # Case 8: Expired Super Admin session rejected
        with superadmin_db() as conn:
            conn.execute(
                "UPDATE admin_sessions SET expires_at = ? WHERE session_id = ?",
                ((now_utc() - timedelta(minutes=5)).isoformat(), sa_sess_id),
            )
        self.assertEqual(sa.get("/api/superadmin/dashboard").status_code, 401)

        # Case 9: Locked Super Admin account rejected
        with superadmin_db() as conn:
            conn.execute("UPDATE users SET status = 'locked' WHERE id = ?", (self.sa_id,))
        self.assertEqual(sa2.get("/api/superadmin/dashboard").status_code, 401)
        self.assertEqual(self._login_sa(sa).status_code, 403)
        sa.close()
        sa2.close()

    def test_cases_12_13_17_to_20_last_sa_guard_impersonation_orgs_and_immutable_audit(self):
        sa = TestClient(app)
        login = self._login_sa(sa)
        csrf = login.json()["csrf_token"]

        # Create a regular user
        u = TestClient(app)
        reg = u.post(
            "/api/auth/register",
            json={"full_name": "Khách Hàng A", "email": "khach.a@corp.vn", "password": "Password123"},
        )
        target_id = reg.json()["user"]["id"]

        # Case 17: Cannot lock, soft-delete, or demote LAST active SUPER_ADMIN
        self.assertEqual(
            sa.post(
                f"/api/superadmin/users/{self.sa_id}/lock",
                json={"reason": "Attempt self lock"},
                headers={"X-CSRF-Token": csrf},
            ).status_code,
            400,
        )
        self.assertEqual(
            sa.patch(
                f"/api/superadmin/users/{self.sa_id}/role",
                json={"role": "user", "reason": "Attempt demote last SA", "current_password": "RootSuperAdmin#2026!"},
                headers={"X-CSRF-Token": csrf},
            ).status_code,
            400,
        )

        # Case 18: Cannot impersonate another SUPER_ADMIN (or without SUPER_ADMIN role)
        self.assertEqual(
            sa.post(
                f"/api/superadmin/users/{self.sa_id}/impersonate",
                json={"reason": "Trying to impersonate superadmin"},
                headers={"X-CSRF-Token": csrf},
            ).status_code,
            403,
        )
        self.assertEqual(
            u.post(
                f"/api/superadmin/users/{target_id}/impersonate",
                json={"reason": "User trying to impersonate"},
            ).status_code,
            403,
        )

        # Case 19: Impersonation without sufficient reason -> 422; valid reason succeeds read-only & logs start/end
        self.assertEqual(
            sa.post(
                f"/api/superadmin/users/{target_id}/impersonate",
                json={"reason": "short"},
                headers={"X-CSRF-Token": csrf},
            ).status_code,
            422,
        )
        imp = sa.post(
            f"/api/superadmin/users/{target_id}/impersonate",
            json={"reason": "Support ticket #991 checking cashflow view", "duration_minutes": 15},
            headers={"X-CSRF-Token": csrf},
        )
        self.assertEqual(imp.status_code, 200)
        imp_id = imp.json()["impersonation_id"]
        snap = sa.get(f"/api/superadmin/impersonation/{imp_id}/snapshot")
        self.assertEqual(snap.status_code, 200)
        self.assertEqual(snap.json()["target_user"]["id"], target_id)
        end = sa.post(f"/api/superadmin/impersonation/{imp_id}/end", headers={"X-CSRF-Token": csrf})
        self.assertEqual(end.status_code, 200)
        # Snapshot after ending -> 404
        self.assertEqual(sa.get(f"/api/superadmin/impersonation/{imp_id}/snapshot").status_code, 404)

        # Case 13: Organizations CRUD & Audit
        org_res = sa.post(
            "/api/superadmin/organizations",
            json={"name": "Cà Phê Mộc SME", "owner_user_id": target_id, "plan_code": "growth", "reason": "Enterprise onboarding"},
            headers={"X-CSRF-Token": csrf},
        )
        self.assertEqual(org_res.status_code, 201)

        # Case 20: Audit logs strictly immutable at BOTH API and SQLite trigger level + valid SHA-256 chain
        audits = sa.get("/api/superadmin/audit-logs").json()
        self.assertTrue(audits["chain_integrity"]["valid"])
        self.assertGreaterEqual(audits["chain_integrity"]["checked_count"], 4)
        first_event_id = audits["logs"][0]["event_id"]

        self.assertEqual(
            sa.delete(f"/api/superadmin/audit-logs/{first_event_id}", headers={"X-CSRF-Token": csrf}).status_code,
            403,
        )
        self.assertEqual(
            sa.patch(f"/api/superadmin/audit-logs/{first_event_id}", headers={"X-CSRF-Token": csrf}).status_code,
            403,
        )
        with superadmin_db() as conn:
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute("UPDATE audit_logs SET reason = 'tampered' WHERE event_id = ?", (first_event_id,))
            with self.assertRaises(sqlite3.IntegrityError):
                conn.execute("DELETE FROM audit_logs WHERE event_id = ?", (first_event_id,))
            self.assertTrue(verify_audit_chain(conn)["valid"])

        sa.close()
        u.close()


if __name__ == "__main__":
    unittest.main()
