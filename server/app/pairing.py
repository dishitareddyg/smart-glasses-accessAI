"""Short-lived pairing codes held in memory.

A code lives for ``pairing_ttl_s``. The plaintext registration token is kept
only in the in-memory entry so the polling QR page can collect it once; the
database stores nothing but the token hash.
"""

from __future__ import annotations

import secrets
import time
from dataclasses import dataclass, field


@dataclass
class PairingEntry:
    code: str
    created_at: float
    expires_at: float
    user_id: str | None = None
    token: str | None = None

    @property
    def paired(self) -> bool:
        return self.user_id is not None and self.token is not None

    def expired(self, now: float | None = None) -> bool:
        return (now if now is not None else time.time()) >= self.expires_at


@dataclass
class PairingStore:
    ttl_s: int
    _entries: dict[str, PairingEntry] = field(default_factory=dict)

    def _purge(self, now: float | None = None) -> None:
        current = now if now is not None else time.time()
        for code in [c for c, e in self._entries.items() if e.expired(current)]:
            self._entries.pop(code, None)

    def create(self) -> PairingEntry:
        now = time.time()
        self._purge(now)
        while True:
            code = f"{secrets.randbelow(1_000_000):06d}"
            if code not in self._entries:
                break
        entry = PairingEntry(code=code, created_at=now, expires_at=now + self.ttl_s)
        self._entries[code] = entry
        return entry

    def get(self, code: str) -> PairingEntry | None:
        entry = self._entries.get(code)
        if entry is None:
            return None
        if entry.expired():
            self._entries.pop(code, None)
            return None
        return entry

    def complete(self, code: str, user_id: str, token: str) -> PairingEntry | None:
        entry = self.get(code)
        if entry is None or entry.paired:
            return None
        entry.user_id = user_id
        entry.token = token
        return entry
