"""Local FastAPI entry point with the synthetic AI01 contact directory."""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .routers.ai01 import router, get_contacts

app = FastAPI(title="CashFlow Guard AI • AI01")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_methods=["POST"],
    allow_headers=["Content-Type"],
)
app.include_router(router)


def demo_contacts():
    return ("Lan", "Mai", "Minh Tùng", "Hùng", "Hoa", "Minh"), ("Thanh",)


app.dependency_overrides[get_contacts] = demo_contacts
