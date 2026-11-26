"""从仓库根目录 .env 读取配置。"""

from __future__ import annotations

import os
import shutil
from dataclasses import dataclass
from pathlib import Path


def repo_root() -> Path:
    return Path(__file__).resolve().parents[2]


def env_path() -> Path:
    return repo_root() / ".env"


def sample_path() -> Path:
    return repo_root() / ".env.sample"


def init_env() -> tuple[bool, str]:
    target = env_path()
    sample = sample_path()
    if target.is_file():
        return False, f"已有 {target}，未覆盖"
    if not sample.is_file():
        raise FileNotFoundError(f"找不到范例 {sample}")
    shutil.copyfile(sample, target)
    return True, f"已根据 {sample.name} 生成 {target}"


def load_env() -> dict[str, str]:
    created, message = init_env()
    if created:
        print(message, flush=True)
    values: dict[str, str] = {}
    path = env_path()
    if path.is_file():
        for raw in path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip().strip('"').strip("'")
    for key, value in values.items():
        os.environ.setdefault(key, value)
    return values


@dataclass
class ServerSettings:
    host: str
    port: int
    manager_base: str
    session_secret: bytes
    dev_auth: bool


def load_settings() -> ServerSettings:
    values = load_env()
    host = values.get("HIPP_HTTP_HOST", "").strip() or "127.0.0.1"
    port_text = values.get("HIPP_HTTP_PORT", "").strip() or "9300"
    if not port_text.isdigit() or not 1 <= int(port_text) <= 65535:
        raise ValueError("HIPP_HTTP_PORT 必须是 1 到 65535 的整数")
    manager_base = values.get("HIPP_MANAGER_BASE", "").strip().rstrip("/")
    if manager_base and not (
        manager_base.startswith("http://") or manager_base.startswith("https://")
    ):
        raise ValueError("HIPP_MANAGER_BASE 必须以 http:// 或 https:// 开头")
    secret = values.get("METRIC_SESSION_SECRET", "").strip() or "dev-metric-session-secret"
    dev_raw = values.get("METRIC_DEV_AUTH", "").strip().lower()
    return ServerSettings(
        host=host,
        port=int(port_text),
        manager_base=manager_base,
        session_secret=secret.encode("utf-8"),
        dev_auth=dev_raw in ("1", "true", "yes", "on"),
    )
