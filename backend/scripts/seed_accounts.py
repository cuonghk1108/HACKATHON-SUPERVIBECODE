"""Server-side CLI to bootstrap initial Super Admin and optional Demo User from environment variables.

Never hardcodes passwords in source code.

Usage on VPS:
    SUPERADMIN_BOOTSTRAP_EMAIL=superadmin@cashflowguard.vn \
    SUPERADMIN_BOOTSTRAP_PASSWORD='<strong-12+-char-password>' \
    DEMO_USER_EMAIL=demo@cashflowguard.vn \
    DEMO_USER_PASSWORD='<strong-8+-char-password>' \
    python backend/scripts/seed_accounts.py
"""
from __future__ import annotations

import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv

load_dotenv(ROOT / "backend" / ".env", override=False)

from backend.app.services.superadmin_store import (
    bootstrap_demo_user,
    bootstrap_initial_superadmin,
    superadmin_db,
)


def main() -> int:
    sa_email = os.getenv("SUPERADMIN_BOOTSTRAP_EMAIL", "").strip()
    sa_password = os.getenv("SUPERADMIN_BOOTSTRAP_PASSWORD", "").strip()
    sa_name = os.getenv("SUPERADMIN_BOOTSTRAP_NAME", "Super Admin · CashFlow Guard AI").strip()

    demo_email = os.getenv("DEMO_USER_EMAIL", "").strip()
    demo_password = os.getenv("DEMO_USER_PASSWORD", "").strip()
    demo_name = os.getenv("DEMO_USER_NAME", "Tài khoản Demo · CashFlow Guard AI").strip()

    if not ((sa_email and sa_password) or (demo_email and demo_password)):
        print(
            "[INFO] Set SUPERADMIN_BOOTSTRAP_EMAIL/PASSWORD and/or DEMO_USER_EMAIL/PASSWORD in backend/.env or environment.",
            file=sys.stderr,
        )
        return 1

    with superadmin_db() as conn:
        if sa_email and sa_password:
            res = bootstrap_initial_superadmin(
                conn,
                email=sa_email,
                password=sa_password,
                full_name=sa_name or "Super Admin · CashFlow Guard AI",
                actor_source="cli_seed_accounts",
            )
            print("[SUPER_ADMIN]", res)
        if demo_email and demo_password:
            res = bootstrap_demo_user(
                conn,
                email=demo_email,
                password=demo_password,
                full_name=demo_name or "Tài khoản Demo · CashFlow Guard AI",
                actor_source="cli_seed_accounts",
            )
            print("[DEMO_USER]", res)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
