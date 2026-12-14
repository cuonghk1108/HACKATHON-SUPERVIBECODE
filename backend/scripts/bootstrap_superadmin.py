"""Secure Server-Side CLI to bootstrap the first SUPER_ADMIN account.

Usage (Environment variables — recommended for CI/Production):
    SUPERADMIN_BOOTSTRAP_EMAIL=root@company.vn \
    SUPERADMIN_BOOTSTRAP_PASSWORD='<strong-12+-char-password>' \
    SUPERADMIN_BOOTSTRAP_NAME='Super Admin' \
    python backend/scripts/bootstrap_superadmin.py

Or interactive prompt (never echoes password):
    python backend/scripts/bootstrap_superadmin.py
"""
from __future__ import annotations

import getpass
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv

load_dotenv(ROOT / "backend" / ".env", override=False)

from backend.app.services.superadmin_store import bootstrap_initial_superadmin, superadmin_db


def main() -> int:
    email = os.getenv("SUPERADMIN_BOOTSTRAP_EMAIL", "").strip()
    password = os.getenv("SUPERADMIN_BOOTSTRAP_PASSWORD", "").strip()
    full_name = os.getenv("SUPERADMIN_BOOTSTRAP_NAME", "").strip()

    if not email:
        email = input("Super Admin Email: ").strip()
    if not full_name:
        full_name = input("Super Admin Full Name [Super Admin · CashFlow Guard AI]: ").strip() or "Super Admin · CashFlow Guard AI"
    if not password:
        password = getpass.getpass("Super Admin Password (min 12 chars): ")
        confirm = getpass.getpass("Confirm Password: ")
        if password != confirm:
            print("[ERROR] Passwords do not match.", file=sys.stderr)
            return 1

    try:
        with superadmin_db() as conn:
            result = bootstrap_initial_superadmin(
                conn,
                email=email,
                password=password,
                full_name=full_name,
                actor_source="cli_bootstrap",
            )
    except ValueError as exc:
        print(f"[ERROR] {exc}", file=sys.stderr)
        return 1

    if not result.get("created"):
        print("[SKIPPED] An active SUPER_ADMIN account already exists. Bootstrap is locked.")
        return 0

    print(f"[OK] Bootstrapped initial SUPER_ADMIN account: id={result['user_id']} email={result['email']}")
    print("[SECURITY] Please unset SUPERADMIN_BOOTSTRAP_PASSWORD and enable TOTP MFA immediately after first login.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
