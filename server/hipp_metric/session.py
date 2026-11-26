"""本地用户会话（HMAC）。"""

from __future__ import annotations

import hashlib
import hmac
import json
import time
from typing import Any

DEFAULT_SESSION_DAYS = 180
DEFAULT_SESSION_SECONDS = DEFAULT_SESSION_DAYS * 24 * 3600


def session_ttl_from_manager(data: dict[str, Any] | None, *, fallback: int = DEFAULT_SESSION_SECONDS) -> int:
    if not data:
        return fallback
    raw = data.get("expires_in")
    if raw is not None:
        try:
            sec = int(raw)
            if sec > 0:
                return sec
        except (TypeError, ValueError):
            pass
    days = data.get("session_days")
    if days is not None:
        try:
            d = int(days)
            if d > 0:
                return d * 24 * 3600
        except (TypeError, ValueError):
            pass
    return fallback


def issue_session(secret: bytes, phone: str, ttl_seconds: int = DEFAULT_SESSION_SECONDS) -> str:
    payload = {"phone": phone, "exp": int(time.time()) + ttl_seconds}
    body = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    sig = hmac.new(secret, body, hashlib.sha256).hexdigest()
    return body.hex() + "." + sig


def parse_session(secret: bytes, token: str) -> dict[str, Any]:
    raw = (token or "").strip()
    if "." not in raw:
        raise ValueError("无效会话")
    body_hex, sig = raw.rsplit(".", 1)
    body = bytes.fromhex(body_hex)
    expect = hmac.new(secret, body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expect, sig):
        raise ValueError("无效会话")
    payload = json.loads(body.decode("utf-8"))
    if int(payload.get("exp") or 0) < int(time.time()):
        raise ValueError("会话已过期")
    phone = str(payload.get("phone") or "").strip()
    if not phone:
        raise ValueError("无效会话")
    return {"phone": phone}
