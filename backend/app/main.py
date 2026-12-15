"""Local FastAPI entry point with Enterprise Auth, Super Admin Control Center, Google OAuth 2.0, VietQR, AI01-AI03, Ledger, and Zalo OpenAPI."""
from contextlib import asynccontextmanager
import os
from pathlib import Path
import sys
import time

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

if not os.getenv("PYTEST_CURRENT_TEST") and "unittest" not in sys.modules:
    load_dotenv(Path(__file__).resolve().parents[1] / ".env", override=False)

from .routers.ai01 import router, get_contacts
from .routers import ai02, ai03, auth_enterprise, auth_zalo, ledger, superadmin, vietqr_callback, workspace_ops, zalo
from .services.superadmin_store import maybe_bootstrap_from_env, record_http_metric


def _cors_origins() -> list[str]:
    origins = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "https://cashflowguardai.click",
        "https://www.cashflowguardai.click",
    ]
    for env_key in ("FRONTEND_URL", "FRONTEND_ORIGIN", "APP_URL"):
        val = os.getenv(env_key, "").strip().rstrip("/")
        if val and val not in origins:
            origins.append(val)
    extra = os.getenv("CORS_ORIGINS", "").strip()
    if extra:
        for item in extra.split(","):
            cleaned = item.strip().rstrip("/")
            if cleaned and cleaned not in origins:
                origins.append(cleaned)
    return origins


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    try:
        maybe_bootstrap_from_env()
    except Exception:
        # Never crash API startup on optional bootstrap env issues
        pass
    yield


app = FastAPI(
    title="CashFlow Guard AI • Enterprise Financial Intelligence & Control Center API",
    lifespan=_lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins(),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-CSRF-Token"],
)


@app.middleware("http")
async def _telemetry_middleware(request: Request, call_next):
    t0 = time.perf_counter()
    try:
        response = await call_next(request)
        record_http_metric(
            status_code=response.status_code,
            duration_ms=(time.perf_counter() - t0) * 1000.0,
            path=request.url.path,
        )
        return response
    except Exception:
        record_http_metric(
            status_code=500,
            duration_ms=(time.perf_counter() - t0) * 1000.0,
            path=request.url.path,
        )
        raise


@app.get("/api/healthz")
def healthz():
    return {"status": "ok", "service": "cashflow-guard-ai"}


app.include_router(superadmin.router)
app.include_router(auth_enterprise.router)
app.include_router(vietqr_callback.router)
app.include_router(router)
app.include_router(ai02.router)
app.include_router(ledger.router)
app.include_router(ai03.router)
app.include_router(zalo.router)
app.include_router(auth_zalo.router)
app.include_router(workspace_ops.router)


def demo_contacts():
    return ("Lan", "Mai", "Minh Tùng", "Hùng", "Hoa", "Minh"), ("Thanh",)


app.dependency_overrides[get_contacts] = demo_contacts


def demo_context(payload: ai02.PromiseInput):
    # Preserve the original FE01 message-only request for the demo invoice.
    if all(value is None for value in (payload.sent_at, payload.invoice_id, payload.remaining_vnd)):
        return ai02.Context(sent_at="2026-12-10T09:00:00+07:00", invoice_id="INV-001",
                            remaining_vnd=45_000_000)
    return ai02.get_context(payload)


app.dependency_overrides[ai02.get_context] = demo_context
