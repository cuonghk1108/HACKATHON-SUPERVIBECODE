"""User sign-up, login and bearer-token sessions."""
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import re
import secrets

from fastapi import APIRouter, Depends, Header, HTTPException, Response
import psycopg
from psycopg import errors
from pydantic import BaseModel, Field, field_validator

from ..database import get_connection


router = APIRouter(prefix="/api/auth", tags=["Auth"])
SESSION_DAYS = 7
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class Credentials(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=8, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        value = value.strip().lower()
        if not EMAIL.match(value):
            raise ValueError("Email không hợp lệ.")
        return value


def hash_password(password: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    salt = bytes.fromhex(stored.split("$")[1])
    return hmac.compare_digest(hash_password(password, salt), stored)


# Login with an unknown email still pays the scrypt cost so timing does not reveal accounts.
DUMMY_HASH = hash_password(secrets.token_hex(8))


def open_session(connection: psycopg.Connection, user: dict) -> dict:
    token = secrets.token_urlsafe(32)
    connection.execute(
        "INSERT INTO sessions (token_sha256, user_id, expires_at) VALUES (%s, %s, %s)",
        (hashlib.sha256(token.encode()).hexdigest(), user["id"],
         datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)),
    )
    return {"token": token, "user": {"id": user["id"], "email": user["email"]}}


def current_user(
    authorization: str | None = Header(default=None),
    connection: psycopg.Connection = Depends(get_connection),
) -> dict:
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(401, "Vui lòng đăng nhập.")
    user = connection.execute(
        """
        SELECT users.id, users.email FROM sessions JOIN users ON users.id = sessions.user_id
        WHERE sessions.token_sha256 = %s AND sessions.expires_at > CURRENT_TIMESTAMP
        """,
        (hashlib.sha256(token.encode()).hexdigest(),),
    ).fetchone()
    if user is None:
        raise HTTPException(401, "Phiên đăng nhập đã hết hạn.")
    return dict(user)


@router.post("/register", status_code=201)
def register(body: Credentials, response: Response,
             connection: psycopg.Connection = Depends(get_connection)):
    response.headers["Cache-Control"] = "no-store"
    try:
        user = connection.execute(
            "INSERT INTO users (email, password_hash) VALUES (%s, %s) RETURNING id, email",
            (body.email, hash_password(body.password)),
        ).fetchone()
    except errors.UniqueViolation:
        raise HTTPException(409, "Email đã được đăng ký.") from None
    return open_session(connection, user)


@router.post("/login")
def login(body: Credentials, response: Response,
          connection: psycopg.Connection = Depends(get_connection)):
    response.headers["Cache-Control"] = "no-store"
    user = connection.execute(
        "SELECT id, email, password_hash FROM users WHERE email = %s", (body.email,)
    ).fetchone()
    if not verify_password(body.password, user["password_hash"] if user else DUMMY_HASH) or not user:
        raise HTTPException(401, "Email hoặc mật khẩu không đúng.")
    return open_session(connection, user)


@router.get("/me")
def me(user: dict = Depends(current_user)):
    return user


@router.post("/logout", status_code=204)
def logout(authorization: str = Header(), user: dict = Depends(current_user),
           connection: psycopg.Connection = Depends(get_connection)):
    token = authorization.partition(" ")[2]
    connection.execute("DELETE FROM sessions WHERE token_sha256 = %s",
                       (hashlib.sha256(token.encode()).hexdigest(),))
    return Response(status_code=204)
