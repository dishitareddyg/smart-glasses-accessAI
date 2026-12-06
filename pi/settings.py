"""Local Pi settings loaded from ``pi/.env``.

Only ``PUBLIC_URL``, ``DEVICE_TOKEN`` and ``DEVICE_ID`` live on the Pi.
Everything else is fetched from the server's ``/api/config``.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import quote, urlsplit, urlunsplit

PI_DIR = Path(__file__).resolve().parent
ENV_PATH = PI_DIR / ".env"

REQUIRED_KEYS = ("PUBLIC_URL", "DEVICE_TOKEN", "DEVICE_ID")


@dataclass(frozen=True)
class Settings:
    public_url: str
    api_base: str
    ws_url: str
    device_token: str
    device_id: str


def _parse_env(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        # Missing or unreadable .env: systemd may have loaded it already.
        return values

    for raw in lines:
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].lstrip()
        key, separator, value = line.partition("=")
        if not separator:
            continue
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        values[key] = value
    return values


def _socket_url(public_url: str) -> str:
    parts = urlsplit(public_url)
    if parts.scheme == "https":
        scheme = "wss"
    elif parts.scheme == "http":
        scheme = "ws"
    else:
        raise RuntimeError(
            f"PUBLIC_URL must start with https:// or http://, got {public_url!r}"
        )
    return urlunsplit((scheme, parts.netloc, parts.path.rstrip("/"), "", ""))


def load_settings() -> Settings:
    values = _parse_env(ENV_PATH)
    for key in REQUIRED_KEYS:
        env_value = os.environ.get(key)
        if env_value:
            values[key] = env_value

    missing = [key for key in REQUIRED_KEYS if not values.get(key)]
    if missing:
        raise RuntimeError(
            f"{ENV_PATH} is missing {', '.join(missing)}. "
            "Copy .env.example to .env and fill it in."
        )

    public_url = values["PUBLIC_URL"].strip().rstrip("/")
    socket_base = _socket_url(public_url)
    device_token = values["DEVICE_TOKEN"]
    device_id = values["DEVICE_ID"]

    ws_url = (
        f"{socket_base}/ws/pi"
        f"?token={quote(device_token, safe='')}"
        f"&device_id={quote(device_id, safe='')}"
    )
    return Settings(
        public_url=public_url,
        api_base=public_url,
        ws_url=ws_url,
        device_token=device_token,
        device_id=device_id,
    )
