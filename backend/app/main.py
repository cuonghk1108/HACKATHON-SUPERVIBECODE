"""Local FastAPI entry point with the synthetic AI01 contact directory."""
from contextlib import closing
import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .database import connect
from .routers.ai01 import router, get_contacts
from .routers import ai02, ai03, auth, ledger, payments, zalo

app = FastAPI(title="CashFlow Guard AI • AI01 + AI02 + AI03")
CORS_ORIGINS = [
    origin.strip().rstrip("/")
    for origin in os.getenv(
        "CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000"
    ).split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_methods=["GET", "POST", "PATCH"],
    allow_headers=["Content-Type", "Authorization"],
)
app.include_router(router)
app.include_router(ai02.router)
app.include_router(ledger.router)
app.include_router(ai03.router)
app.include_router(auth.router)
app.include_router(payments.router)
app.include_router(zalo.router)


@app.get("/api/healthz", include_in_schema=False)
def healthz():
    with closing(connect()) as connection:
        connection.execute("SELECT 1")
    return {"status": "ok"}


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
