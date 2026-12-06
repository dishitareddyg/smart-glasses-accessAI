"""Token hashing and Supabase admin verification."""

from __future__ import annotations

import asyncio
import hashlib

from .db import Database


def hash_token(token: str) -> str:
    """Registration tokens are stored only as a SHA-256 hash."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


async def is_admin_token(token: str, db: Database) -> bool:
    """Verify a Supabase access token and require ``app_metadata.role == "admin"``.

    Uses Supabase's ``auth.get_user`` endpoint as required, so revocation and
    role changes take effect immediately.
    """

    if not token:
        return False

    def check() -> bool:
        try:
            response = db.client.auth.get_user(token)
        except Exception:
            return False
        user = getattr(response, "user", None)
        if user is None:
            return False
        metadata = getattr(user, "app_metadata", None) or {}
        return metadata.get("role") == "admin"

    return await asyncio.to_thread(check)
