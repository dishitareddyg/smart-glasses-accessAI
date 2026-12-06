"""JSON and binary websocket framing helpers.

Binary messages are: 4-byte big-endian header length, JSON header, JPEG bytes.
Text messages are JSON objects shaped like ``{"type": ..., "ts": epoch_ms, ...}``.
"""

from __future__ import annotations

import json
import struct
import time
from datetime import datetime, timezone
from typing import Any

MAX_HEADER_BYTES = 64 * 1024


def now_ms() -> int:
    return int(time.time() * 1000)


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def decode_binary(payload: bytes) -> tuple[dict[str, Any], bytes] | None:
    """Split a framed binary message into ``(header, jpeg)``.

    Returns ``None`` for malformed frames instead of raising, so a bad Pi frame
    can never take the socket down.
    """

    if len(payload) < 4:
        return None
    (header_len,) = struct.unpack(">I", payload[:4])
    if header_len <= 0 or header_len > MAX_HEADER_BYTES:
        return None
    end = 4 + header_len
    if len(payload) < end:
        return None
    try:
        header = json.loads(payload[4:end].decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None
    if not isinstance(header, dict):
        return None
    return header, payload[end:]


def encode_binary(header: dict[str, Any], jpeg: bytes) -> bytes:
    raw = json.dumps(header, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return struct.pack(">I", len(raw)) + raw + jpeg


def parse_text(raw: str) -> dict[str, Any] | None:
    try:
        message = json.loads(raw)
    except json.JSONDecodeError:
        return None
    return message if isinstance(message, dict) else None
