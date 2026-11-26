"""把登录与账户资料交给 hipp-manager；支持开发态旁路。"""

from __future__ import annotations

import hashlib
import json
import threading
import time
import urllib.error
import urllib.request

PRODUCT = "metric"

_ME_OK_TTL = 30.0
_ME_FAIL_TTL = 5.0
_me_cache_lock = threading.Lock()
_me_cache: dict[str, tuple[float, bool, dict | None]] = {}


class AuthError(Exception):
    def __init__(self, message: str) -> None:
        super().__init__(message)


def send_sms(base: str, phone: str, *, dev_auth: bool = False) -> None:
    if dev_auth and not base:
        return
    _call(base, "/api/auth/sms/send", {"phone": phone})


def login_sms(
    base: str, phone: str, code: str, *, dev_auth: bool = False
) -> dict:
    if dev_auth and (not base or code.strip() == "000000"):
        return {"access_token": f"dev-{phone}", "phone": phone}
    data = _call(
        base,
        "/api/auth/sms/login",
        {"phone": phone, "code": code, "product": PRODUCT},
    )
    if not isinstance(data, dict):
        raise AuthError("登录失败")
    return data


def login_password(base: str, phone: str, password: str) -> dict:
    data = _call(base, "/api/auth/login", {"phone": phone, "password": password})
    if not isinstance(data, dict):
        raise AuthError("登录失败")
    return data


def nickname_of(profile: dict, phone: str) -> str:
    name = str(profile.get("nickname") or "").strip()
    if name:
        return name[:64]
    tail = phone[-4:] if len(phone) >= 4 else phone
    return f"用户{tail}"


def me(base: str, access_token: str, *, dev_auth: bool = False) -> dict:
    token = (access_token or "").strip()
    if dev_auth and token.startswith("dev-"):
        phone = token[4:]
        return {"phone": phone, "nickname": nickname_of({}, phone)}
    data = _call(base, "/api/auth/me", None, access_token)
    return data if isinstance(data, dict) else {}


def ensure_online(
    base: str, access_token: str, *, dev_auth: bool = False
) -> dict:
    token = (access_token or "").strip()
    if not token:
        raise AuthError("请重新登录以同步账户")
    if dev_auth and token.startswith("dev-"):
        return me(base, token, dev_auth=True)
    key = hashlib.sha256(token.encode("utf-8")).hexdigest()
    now = time.monotonic()
    with _me_cache_lock:
        hit = _me_cache.get(key)
        if hit and hit[0] > now:
            ok, profile = hit[1], hit[2]
            if ok and isinstance(profile, dict):
                return profile
            raise AuthError("请重新登录")
    try:
        profile = me(base, token, dev_auth=dev_auth)
    except AuthError:
        with _me_cache_lock:
            _me_cache[key] = (now + _ME_FAIL_TTL, False, None)
        raise
    with _me_cache_lock:
        _me_cache[key] = (now + _ME_OK_TTL, True, profile)
    return profile


def logout(base: str, access_token: str, *, dev_auth: bool = False) -> None:
    token = (access_token or "").strip()
    if dev_auth and token.startswith("dev-"):
        return
    if not base:
        return
    try:
        _call(base, "/api/auth/logout", {}, access_token)
    except AuthError:
        pass


def ops_login(base: str, username: str, password: str) -> dict:
    data = _call(
        base,
        "/api/ops/auth/login",
        {"username": username, "password": password},
    )
    if not isinstance(data, dict):
        raise AuthError("登录失败")
    return data


def ops_me(base: str, access_token: str) -> dict:
    data = _call(base, "/api/ops/auth/me", None, access_token)
    return data if isinstance(data, dict) else {}


def ensure_ops_online(base: str, access_token: str) -> dict:
    token = (access_token or "").strip()
    if not token:
        raise AuthError("请重新登录")
    return ops_me(base, token)


def _call(
    base: str,
    path: str,
    body: dict | None,
    access_token: str = "",
    method: str | None = None,
) -> object:
    root = (base or "").strip().rstrip("/")
    if not root:
        raise AuthError("未配置用户系统地址 HIPP_MANAGER_BASE")
    if method is None:
        method = "GET" if body is None else "POST"
    data = None if body is None else json.dumps(body).encode("utf-8")
    request = urllib.request.Request(root + path, data=data, method=method)
    request.add_header("Accept", "application/json")
    if body is not None:
        request.add_header("Content-Type", "application/json")
    if access_token:
        request.add_header("Authorization", "Bearer " + access_token)
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            raw = response.read().decode("utf-8", errors="replace")
            status = response.status
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        status = exc.code
    except OSError as exc:
        raise AuthError("用户系统暂时不可达") from exc
    try:
        payload = json.loads(raw) if raw else {}
    except json.JSONDecodeError as exc:
        raise AuthError("用户系统返回无法识别") from exc
    if status >= 400:
        if isinstance(payload, dict):
            message = payload.get("detail") or payload.get("message") or "请求失败"
            raise AuthError(str(message)[:200])
        raise AuthError("请求失败")
    if isinstance(payload, dict) and "code" in payload and "data" in payload:
        code = payload.get("code")
        if code not in (200, "200"):
            message = payload.get("message") or payload.get("detail") or "请求失败"
            raise AuthError(str(message)[:200])
        return payload.get("data")
    return payload
