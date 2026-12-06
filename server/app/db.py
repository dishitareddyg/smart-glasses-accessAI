"""Supabase access layer.

Only the server talks to the database, using the secret/service-role key from
the environment. The sync Supabase client is run in a worker thread so it never
blocks the event loop.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from supabase import Client, create_client

log = logging.getLogger("accessai.db")


class Database:
    def __init__(self, url: str, secret_key: str) -> None:
        self.client: Client = create_client(url, secret_key)

    async def _run(self, func):
        return await asyncio.to_thread(func)

    # -- users ---------------------------------------------------------------

    async def load_users(self) -> list[dict[str, Any]]:
        def query():
            return self.client.table("app_users").select("*").execute().data

        return await self._run(query) or []

    async def count_users(self) -> int:
        def query():
            return len(self.client.table("app_users").select("id").execute().data or [])

        return await self._run(query)

    async def insert_user(self, row: dict[str, Any]) -> dict[str, Any]:
        def query():
            data = self.client.table("app_users").insert(row).execute().data
            return data[0] if data else row

        return await self._run(query)

    async def update_user(self, user_id: str, fields: dict[str, Any]) -> None:
        def query():
            self.client.table("app_users").update(fields).eq("id", user_id).execute()

        await self._run(query)

    # -- sessions ------------------------------------------------------------

    async def insert_session(self, user_id: str, device_id: str) -> None:
        def query():
            self.client.table("sessions").insert(
                {"user_id": user_id, "device_id": device_id, "active": True}
            ).execute()

        await self._run(query)

    async def end_sessions(self, user_id: str, ended_at: str) -> None:
        def query():
            self.client.table("sessions").update(
                {"active": False, "ended_at": ended_at}
            ).eq("user_id", user_id).eq("active", True).execute()

        await self._run(query)

    # -- SOS -----------------------------------------------------------------

    async def insert_sos(self, row: dict[str, Any]) -> None:
        def query():
            self.client.table("sos_events").insert(row).execute()

        await self._run(query)

    async def update_sos(self, sos_id: str, fields: dict[str, Any]) -> None:
        def query():
            self.client.table("sos_events").update(fields).eq("id", sos_id).execute()

        await self._run(query)

    async def get_sos(self, sos_id: str) -> dict[str, Any] | None:
        def query():
            data = (
                self.client.table("sos_events")
                .select("*")
                .eq("id", sos_id)
                .limit(1)
                .execute()
                .data
            )
            return data[0] if data else None

        return await self._run(query)

    async def list_unacked_sos(self, user_id: str | None = None) -> list[dict[str, Any]]:
        def query():
            builder = (
                self.client.table("sos_events")
                .select("*")
                .eq("status", "sent")
                .is_("acknowledged_at", None)
            )
            if user_id is not None:
                builder = builder.eq("user_id", user_id)
            return builder.order("created_at", desc=False).execute().data

        return await self._run(query) or []

    async def list_sos(self, limit: int = 100) -> list[dict[str, Any]]:
        def query():
            return (
                self.client.table("sos_events")
                .select("*")
                .order("created_at", desc=True)
                .limit(limit)
                .execute()
                .data
            )

        return await self._run(query) or []

    # -- submissions ---------------------------------------------------------

    async def insert_submission(self, row: dict[str, Any]) -> None:
        def query():
            self.client.table("submissions").insert(row).execute()

        await self._run(query)

    async def upload_map(self, path: str, payload: bytes) -> None:
        """Upload a generated PLY to the private ``maps`` storage bucket."""

        def query():
            self.client.storage.from_("maps").upload(
                path,
                payload,
                {"content-type": "application/octet-stream"},
            )

        await self._run(query)

    async def load_room_map(self) -> dict[str, Any]:
        """Load floor north offsets and every room marker for the room fix."""

        def query():
            floors = (
                self.client.table("floors")
                .select("id,floor_number,north_deg")
                .execute()
                .data
            ) or []
            markers = (
                self.client.table("room_markers")
                .select("name,x,y,z,floor_id")
                .execute()
                .data
            ) or []
            return {"floors": floors, "markers": markers}

        return await self._run(query)

    # -- M6 floor plans ------------------------------------------------------

    async def list_floors(self) -> list[dict[str, Any]]:
        def query():
            return (
                self.client.table("floors")
                .select("*")
                .order("building")
                .order("floor_number")
                .execute()
                .data
            )

        return await self._run(query) or []

    async def get_floor(self, floor_id: str) -> dict[str, Any] | None:
        def query():
            data = (
                self.client.table("floors")
                .select("*")
                .eq("id", floor_id)
                .limit(1)
                .execute()
                .data
            )
            return data[0] if data else None

        return await self._run(query)

    async def get_floor_by_number(self, floor_number: int) -> dict[str, Any] | None:
        def query():
            data = (
                self.client.table("floors")
                .select("*")
                .eq("floor_number", int(floor_number))
                .order("created_at")
                .limit(1)
                .execute()
                .data
            )
            return data[0] if data else None

        return await self._run(query)

    async def upsert_floor(self, row: dict[str, Any]) -> dict[str, Any] | None:
        """Create or update one building/floor pair."""

        def query():
            data = (
                self.client.table("floors")
                .upsert(row, on_conflict="building,floor_number")
                .execute()
                .data
            )
            return data[0] if data else None

        return await self._run(query)

    async def update_floor(self, floor_id: str, fields: dict[str, Any]) -> None:
        def query():
            self.client.table("floors").update(fields).eq("id", floor_id).execute()

        await self._run(query)

    async def upload_floor_plan(
        self, path: str, payload: bytes, content_type: str
    ) -> None:
        def query():
            self.client.storage.from_("maps").upload(
                path,
                payload,
                {"content-type": content_type, "upsert": "true"},
            )

        await self._run(query)

    async def download_storage(self, path: str) -> bytes:
        def query():
            return self.client.storage.from_("maps").download(path)

        return await self._run(query)

    # -- M6 room markers, features and zones ---------------------------------

    async def list_room_markers(self, floor_id: str) -> list[dict[str, Any]]:
        def query():
            return (
                self.client.table("room_markers")
                .select("id,name,x,y,z")
                .eq("floor_id", floor_id)
                .order("name")
                .execute()
                .data
            )

        return await self._run(query) or []

    async def replace_room_markers(
        self, floor_id: str, rows: list[dict[str, Any]]
    ) -> None:
        def query():
            self.client.table("room_markers").delete().eq("floor_id", floor_id).execute()
            if rows:
                self.client.table("room_markers").insert(rows).execute()

        await self._run(query)

    async def list_floor_features(self, floor_id: str) -> list[dict[str, Any]]:
        def query():
            return (
                self.client.table("floor_features")
                .select("*")
                .eq("floor_id", floor_id)
                .order("created_at")
                .execute()
                .data
            )

        return await self._run(query) or []

    async def replace_floor_features(
        self, floor_id: str, rows: list[dict[str, Any]]
    ) -> None:
        def query():
            self.client.table("floor_features").delete().eq("floor_id", floor_id).execute()
            if rows:
                self.client.table("floor_features").insert(rows).execute()

        await self._run(query)

    async def list_floor_markers(self, floor_id: str) -> list[dict[str, Any]]:
        def query():
            return (
                self.client.table("floor_markers")
                .select("*")
                .eq("floor_id", floor_id)
                .order("created_at")
                .execute()
                .data
            )

        return await self._run(query) or []

    async def insert_floor_markers(self, rows: list[dict[str, Any]]) -> None:
        if not rows:
            return

        def query():
            self.client.table("floor_markers").insert(rows).execute()

        await self._run(query)

    async def list_zones(
        self,
        floor_id: str | None = None,
        status: str | None = None,
        source: str | None = None,
    ) -> list[dict[str, Any]]:
        def query():
            builder = self.client.table("zones").select("*")
            if floor_id is not None:
                builder = builder.eq("floor_id", floor_id)
            if status is not None:
                builder = builder.eq("status", status)
            if source is not None:
                builder = builder.eq("source", source)
            return builder.order("created_at").execute().data

        return await self._run(query) or []

    async def get_zone(self, zone_id: str) -> dict[str, Any] | None:
        def query():
            data = (
                self.client.table("zones")
                .select("*")
                .eq("id", zone_id)
                .limit(1)
                .execute()
                .data
            )
            return data[0] if data else None

        return await self._run(query)

    async def insert_zone(self, row: dict[str, Any]) -> dict[str, Any] | None:
        def query():
            data = self.client.table("zones").insert(row).execute().data
            return data[0] if data else None

        return await self._run(query)

    async def update_zone(self, zone_id: str, fields: dict[str, Any]) -> None:
        def query():
            self.client.table("zones").update(fields).eq("id", zone_id).execute()

        await self._run(query)

    async def delete_manual_zones(self, floor_id: str) -> None:
        def query():
            self.client.table("zones").delete().eq("floor_id", floor_id).eq(
                "source", "manual"
            ).execute()

        await self._run(query)

    # -- M6 submissions ------------------------------------------------------

    async def list_submissions(
        self, status: str | None = None, limit: int = 100
    ) -> list[dict[str, Any]]:
        def query():
            builder = self.client.table("submissions").select("*")
            if status is not None:
                builder = builder.eq("status", status)
            return (
                builder.order("created_at", desc=True)
                .limit(max(1, min(500, int(limit))))
                .execute()
                .data
            )

        return await self._run(query) or []

    async def get_submission(self, submission_id: str) -> dict[str, Any] | None:
        def query():
            data = (
                self.client.table("submissions")
                .select("*")
                .eq("id", submission_id)
                .limit(1)
                .execute()
                .data
            )
            return data[0] if data else None

        return await self._run(query)

    async def update_submission(
        self, submission_id: str, fields: dict[str, Any]
    ) -> None:
        def query():
            self.client.table("submissions").update(fields).eq(
                "id", submission_id
            ).execute()

        await self._run(query)
