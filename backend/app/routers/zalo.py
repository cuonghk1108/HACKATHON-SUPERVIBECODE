"""Receive signed Zalo OA text events for manual invoice assignment."""
import hashlib
import hmac
import json
import os
from contextlib import closing
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response

from ..database import connect
from ..services.pii_filter import sanitize_pii
from .ai01 import get_contacts

router = APIRouter(prefix="/api/zalo", tags=["Zalo OA"])
TABLE = """CREATE TABLE IF NOT EXISTS zalo_inbox (
    oa TEXT NOT NULL, msg_id TEXT NOT NULL, sent_at TEXT NOT NULL,
    masked TEXT NOT NULL, PRIMARY KEY(oa, msg_id))"""
VN = timezone(timedelta(hours=7))


def config(key):
    value = os.environ.get(key, "").strip()
    if not value:
        raise HTTPException(503, "Chưa cấu hình kết nối Zalo OA.")
    return value


@router.post("/webhook")
async def webhook(request: Request, contacts=Depends(get_contacts)):
    app_id, oa, secret = (config(k) for k in ("ZALO_APP_ID","ZALO_OA_ID","ZALO_OA_SECRET"))
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > 65536:
            raise HTTPException(413, "Nội dung quá lớn.")
        raw.extend(chunk)
    try:
        event = json.loads(raw)
        stamp = str(event["timestamp"])
        if not stamp.isascii() or not stamp.isdigit() or len(stamp) > 13:
            raise ValueError
        sent_at = datetime.fromtimestamp(int(stamp)/1000, VN).isoformat()
    except (KeyError, TypeError, ValueError, OverflowError, OSError, RecursionError):
        raise HTTPException(400, "Sự kiện không hợp lệ.") from None
    digest = hashlib.sha256(app_id.encode() + raw + stamp.encode() + secret.encode()).hexdigest()
    signature = request.headers.get("X-ZEvent-Signature","").removeprefix("mac=")
    if not hmac.compare_digest(signature.encode(),digest.encode()) or str(event.get("app_id")) != app_id:
        raise HTTPException(403, "Chữ ký hoặc ứng dụng không hợp lệ.")
    if event.get("event_name") != "user_send_text":
        return {"status":"ignored"}
    recipient = event.get("recipient")
    if not isinstance(recipient,dict) or str(recipient.get("id")) != oa:
        raise HTTPException(403,"Sai Official Account.")
    msg = event.get("message")
    if not isinstance(msg,dict):
        raise HTTPException(422,"Thiếu tin nhắn.")
    text, mid = msg.get("text"), msg.get("msg_id")
    if not isinstance(text,str) or not text.strip() or len(text)>8000 or not isinstance(mid,str) or not 0<len(mid)<=256:
        raise HTTPException(422,"Tin nhắn không hợp lệ.")
    masked = sanitize_pii(text, *contacts)["sanitized_message"]
    with closing(connect()) as db, db:
        db.execute(TABLE)
        db.execute("INSERT INTO zalo_inbox VALUES (%s,%s,%s,%s) ON CONFLICT(oa,msg_id) DO NOTHING",
                   (oa,mid,sent_at,masked))
    return {"status":"ok"}


@router.get("/inbox")
def inbox(response: Response, authorization: str = Header(default="")):
    expected = "Bearer " + config("ZALO_REVIEW_TOKEN")
    if not hmac.compare_digest(authorization.encode(),expected.encode()):
        raise HTTPException(401,"Cần khóa duyệt hộp thư.")
    response.headers["Cache-Control"] = "no-store"
    with closing(connect()) as db, db:
        db.execute(TABLE)
        return [dict(row) for row in db.execute(
            "SELECT msg_id,sent_at,masked FROM zalo_inbox WHERE oa=%s ORDER BY sent_at DESC,msg_id DESC LIMIT 50",
            (config("ZALO_OA_ID"),))]
