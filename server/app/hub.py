"""Connection hub and message routing for the websocket contract.

One in-process hub owns all live sockets. It keeps at most one pending frame per
user (newest wins, frames are never queued), forwards processed frames to the
dashboard, and implements sessions, SOS, GPS and settings.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

from starlette.websockets import WebSocket

from .db import Database
from . import processing
from .protocol import encode_binary, now_iso, now_ms

log = logging.getLogger("accessai.hub")

LANGUAGES = {"en", "hi", "kn"}
USER_TYPES = {"casual", "visually_impaired", "handicapped"}


def _number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _iso_to_ms(value: Any) -> int:
    if not value:
        return now_ms()
    try:
        text = str(value).replace("Z", "+00:00")
        return int(datetime.fromisoformat(text).timestamp() * 1000)
    except ValueError:
        return now_ms()


@dataclass
class User:
    id: str
    name: str
    emergency_contact: str
    user_type: str
    height_cm: float
    language: str
    gps_enabled: bool
    device_id: str
    token_hash: str
    description_enabled: bool = True

    @classmethod
    def from_row(cls, row: dict[str, Any]) -> "User":
        return cls(
            id=str(row["id"]),
            name=str(row.get("name") or ""),
            emergency_contact=str(row.get("emergency_contact") or ""),
            user_type=str(row.get("user_type") or "casual"),
            height_cm=float(row.get("height_cm") or 0),
            language=str(row.get("language") or "en"),
            gps_enabled=bool(row.get("gps_enabled", True)),
            device_id=str(row.get("device_id") or ""),
            token_hash=str(row.get("token_hash") or ""),
        )

    def public(self) -> dict[str, Any]:
        return {
            "user_id": self.id,
            "name": self.name,
            "emergency_contact": self.emergency_contact,
            "user_type": self.user_type,
            "height_cm": self.height_cm,
            "language": self.language,
            "gps_enabled": self.gps_enabled,
            "device_id": self.device_id,
        }


@dataclass
class Peer:
    websocket: WebSocket
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


@dataclass
class Dashboard:
    websocket: WebSocket
    user_id: str | None  # None means admin (sees every user)
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    @property
    def is_admin(self) -> bool:
        return self.user_id is None


class Hub:
    def __init__(self, db: Database, config: dict[str, Any]) -> None:
        self.db = db
        self.cancel_s = int(config["fall"]["cancel_s"])

        self.users: dict[str, User] = {}
        self.by_device: dict[str, str] = {}
        self.by_token: dict[str, str] = {}

        self.pis: dict[str, Peer] = {}
        self.phones: dict[str, Peer] = {}
        self.dashboards: dict[int, Dashboard] = {}

        self.active_sessions: set[str] = set()
        self.last_gps: dict[str, dict[str, Any]] = {}
        self.last_pose: dict[str, dict[str, Any]] = {}

        self.frame_slots: dict[str, tuple[dict[str, Any], bytes]] = {}
        self.frame_tasks: dict[str, asyncio.Task] = {}

        self.pending_sos: dict[str, tuple[asyncio.Task, str]] = {}
        self._sos_lock = asyncio.Lock()
        self._tasks: set[asyncio.Task] = set()

        self.pair_lock = asyncio.Lock()
        self._loop: asyncio.AbstractEventLoop | None = None

    # -- event-loop bridge ---------------------------------------------------

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        """Remember the server loop so worker threads can emit safely."""
        self._loop = loop

    def emit_threadsafe(self, user_id: str, message: dict[str, Any]) -> None:
        """Schedule a message from a worker thread onto the event loop.

        ``process_frame`` and the OCR/description worker run off-loop, so they
        cannot await the websocket coroutines themselves.
        """
        loop = self._loop
        if loop is None or loop.is_closed():
            return
        try:
            asyncio.run_coroutine_threadsafe(self._emit(user_id, message), loop)
        except RuntimeError:
            log.debug("event loop unavailable; dropping %r", message.get("type"))

    async def _emit(self, user_id: str, message: dict[str, Any]) -> None:
        kind = message.get("type")
        if kind == "pose":
            self.last_pose[user_id] = message
            await self.broadcast_to_dashboards(user_id, message)
        elif kind == "map_update":
            await self.broadcast_to_dashboards(user_id, message)
        elif kind in {"hazard", "sign", "description"}:
            await self.send_to_phone(user_id, message)
        else:
            log.debug("unrouted emit %r", kind)

    # -- user registry -------------------------------------------------------

    async def load(self) -> None:
        rows = await self.db.load_users()
        for row in rows:
            self._remember(User.from_row(row))
        log.info("loaded %d registered user(s)", len(self.users))

    def _remember(self, user: User) -> None:
        self.users[user.id] = user
        if user.device_id:
            self.by_device[user.device_id] = user.id
        if user.token_hash:
            self.by_token[user.token_hash] = user.id

    async def register_user(self, user: User) -> None:
        self._remember(user)
        if user.device_id in self.pis:
            await self.send_to_pi(
                user.device_id,
                {
                    "type": "stream",
                    "ts": now_ms(),
                    "enabled": user.id in self.active_sessions,
                },
            )
        await self.push_status(user.id)

    def user_for_device(self, device_id: str) -> User | None:
        user_id = self.by_device.get(device_id)
        return self.users.get(user_id) if user_id else None

    def user_for_token(self, token: str) -> User | None:
        digest = hashlib.sha256(token.encode("utf-8")).hexdigest()
        user_id = self.by_token.get(digest)
        return self.users.get(user_id) if user_id else None

    def pi_connected(self, user: User) -> bool:
        return user.device_id in self.pis

    def phone_connected(self, user_id: str) -> bool:
        return user_id in self.phones

    # -- sending primitives --------------------------------------------------

    async def _send_json(self, peer: Peer | Dashboard, message: dict[str, Any]) -> None:
        try:
            async with peer.lock:
                await peer.websocket.send_json(message)
        except Exception:
            log.debug("websocket send failed", exc_info=True)

    async def _send_bytes(self, dashboard: Dashboard, payload: bytes) -> None:
        try:
            async with dashboard.lock:
                await dashboard.websocket.send_bytes(payload)
        except Exception:
            log.debug("dashboard frame send failed", exc_info=True)

    async def send_to_pi(self, device_id: str, message: dict[str, Any]) -> None:
        peer = self.pis.get(device_id)
        if peer is not None:
            await self._send_json(peer, message)

    async def send_to_phone(self, user_id: str, message: dict[str, Any]) -> None:
        peer = self.phones.get(user_id)
        if peer is not None:
            await self._send_json(peer, message)

    def _dashboard_targets(self, user_id: str) -> list[Dashboard]:
        return [
            dashboard
            for dashboard in list(self.dashboards.values())
            if dashboard.is_admin or dashboard.user_id == user_id
        ]

    async def broadcast_to_dashboards(
        self, user_id: str, message: dict[str, Any]
    ) -> None:
        targets = self._dashboard_targets(user_id)
        if targets:
            await asyncio.gather(
                *(self._send_json(target, message) for target in targets)
            )

    async def _broadcast_bytes(self, user_id: str, payload: bytes) -> None:
        targets = self._dashboard_targets(user_id)
        if targets:
            await asyncio.gather(*(self._send_bytes(target, payload) for target in targets))

    # -- status --------------------------------------------------------------

    def _phone_status(self, user: User) -> dict[str, Any]:
        return {
            "type": "status",
            "ts": now_ms(),
            "pi_connected": self.pi_connected(user),
            "session_active": user.id in self.active_sessions,
        }

    def _dashboard_status(self, user: User) -> dict[str, Any]:
        return {
            "type": "status",
            "ts": now_ms(),
            "user_id": user.id,
            "pi_connected": self.pi_connected(user),
            "phone_connected": self.phone_connected(user.id),
            "session_active": user.id in self.active_sessions,
            "language": user.language,
        }

    async def push_status(self, user_id: str) -> None:
        user = self.users.get(user_id)
        if user is None:
            return
        await self.send_to_phone(user_id, self._phone_status(user))
        await self.broadcast_to_dashboards(user_id, self._dashboard_status(user))

    # -- Pi connection -------------------------------------------------------

    async def add_pi(self, device_id: str, websocket: WebSocket) -> None:
        old = self.pis.get(device_id)
        if old is not None and old.websocket is not websocket:
            try:
                await old.websocket.close(code=1000)
            except Exception:
                pass
        self.pis[device_id] = Peer(websocket=websocket)
        user = self.user_for_device(device_id)
        if user is None:
            log.info("Pi connected without a paired user (device_id=%s)", device_id)
            return
        await self.send_to_pi(
            device_id,
            {
                "type": "stream",
                "ts": now_ms(),
                "enabled": user.id in self.active_sessions,
            },
        )
        await self.push_status(user.id)

    async def remove_pi(self, device_id: str, websocket: WebSocket) -> None:
        peer = self.pis.get(device_id)
        if peer is not None and peer.websocket is websocket:
            self.pis.pop(device_id, None)
        user = self.user_for_device(device_id)
        if user is not None:
            await self.push_status(user.id)

    # -- phone connection ----------------------------------------------------

    async def add_phone(self, user: User, websocket: WebSocket) -> None:
        old = self.phones.get(user.id)
        if old is not None and old.websocket is not websocket:
            try:
                await old.websocket.close(code=1000)
            except Exception:
                pass
        self.phones[user.id] = Peer(websocket=websocket)
        await self.send_to_phone(user.id, self._phone_status(user))
        await self.broadcast_to_dashboards(user.id, self._dashboard_status(user))

    async def remove_phone(self, user_id: str, websocket: WebSocket) -> None:
        peer = self.phones.get(user_id)
        if peer is not None and peer.websocket is websocket:
            self.phones.pop(user_id, None)
        user = self.users.get(user_id)
        if user is not None:
            await self.broadcast_to_dashboards(user_id, self._dashboard_status(user))

    # -- dashboard connection ------------------------------------------------

    async def add_dashboard(
        self, websocket: WebSocket, user_id: str | None
    ) -> Dashboard:
        dashboard = Dashboard(websocket=websocket, user_id=user_id)
        self.dashboards[id(websocket)] = dashboard

        if user_id is None:
            users = list(self.users.values())
        else:
            user = self.users.get(user_id)
            users = [user] if user is not None else []
        for user in users:
            await self._send_json(dashboard, self._dashboard_status(user))

        await self._resend_unacked(dashboard)
        return dashboard

    async def remove_dashboard(self, dashboard: Dashboard) -> None:
        self.dashboards.pop(id(dashboard.websocket), None)

    async def _resend_unacked(self, dashboard: Dashboard) -> None:
        try:
            rows = await self.db.list_unacked_sos(
                None if dashboard.is_admin else dashboard.user_id
            )
        except Exception:
            log.exception("could not load unacknowledged SOS events")
            return
        for row in rows:
            user_id = str(row["user_id"]) if row.get("user_id") else None
            user = self.users.get(user_id) if user_id else None
            if not dashboard.is_admin and user_id != dashboard.user_id:
                continue
            await self._send_json(dashboard, self._sos_payload_from_row(row, user))

    # -- frames --------------------------------------------------------------

    async def queue_frame(
        self, user: User, header: dict[str, Any], jpeg: bytes
    ) -> None:
        """Replace the user's pending frame; only the newest one is processed."""
        self.frame_slots[user.id] = (header, jpeg)
        task = self.frame_tasks.get(user.id)
        if task is None or task.done():
            self.frame_tasks[user.id] = asyncio.create_task(
                self._drain_frames(user.id)
            )

    async def _drain_frames(self, user_id: str) -> None:
        try:
            while True:
                item = self.frame_slots.pop(user_id, None)
                if item is None:
                    break
                header, jpeg = item
                user = self.users.get(user_id)
                if user is None:
                    continue
                try:
                    detections = await asyncio.to_thread(
                        processing.process_frame, user, header, jpeg
                    )
                except Exception:
                    log.exception("process_frame failed for user %s", user_id)
                    detections = []

                forward_header = dict(header)
                forward_header["user_id"] = user_id
                forward_header["detections"] = detections
                await self._broadcast_bytes(
                    user_id, encode_binary(forward_header, jpeg)
                )
        finally:
            self.frame_tasks.pop(user_id, None)

    # -- Pi messages ---------------------------------------------------------

    async def handle_pi_text(self, device_id: str, raw: str) -> None:
        message = _parse(raw)
        if message is None:
            return
        user = self.user_for_device(device_id)
        if user is None:
            log.warning("ignoring Pi message from unpaired device %s", device_id)
            return

        kind = message.get("type")
        if kind == "sos":
            source = message.get("source")
            if source == "button":
                await self.trigger_sos(user, "button")
            elif source == "fall":
                await self.trigger_fall(user)
            else:
                log.warning("unknown SOS source %r from %s", source, device_id)
        else:
            log.debug("unhandled Pi message type %r", kind)

    # -- phone messages ------------------------------------------------------

    async def handle_phone_text(self, user: User, raw: str) -> None:
        message = _parse(raw)
        if message is None:
            return
        kind = message.get("type")

        if kind == "gps":
            await self._handle_gps(user, message)
        elif kind == "settings":
            await self._handle_settings(user, message)
        elif kind == "start_session":
            await self.start_session(user)
        elif kind == "stop_session":
            await self.stop_session(user.id)
        elif kind == "sos_cancel":
            await self.cancel_sos(user.id, message.get("sos_id"))
        elif kind == "submit_map":
            await self._handle_submit_map(user)
        else:
            log.debug("unhandled phone message type %r", kind)

    async def _handle_gps(self, user: User, message: dict[str, Any]) -> None:
        lat, lon = message.get("lat"), message.get("lon")
        if not (_number(lat) and _number(lon)):
            return
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            return
        if not user.gps_enabled:
            return
        accuracy = message.get("accuracy")
        if not _number(accuracy):
            accuracy = None
        self.last_gps[user.id] = {"lat": lat, "lon": lon, "accuracy": accuracy}
        await self.broadcast_to_dashboards(
            user.id,
            {
                "type": "gps",
                "ts": now_ms(),
                "user_id": user.id,
                "lat": lat,
                "lon": lon,
                "accuracy": accuracy,
            },
        )

    async def _handle_settings(self, user: User, message: dict[str, Any]) -> None:
        fields: dict[str, Any] = {}

        language = message.get("language")
        if language in LANGUAGES:
            user.language = language
            fields["language"] = language

        gps_enabled = message.get("gps_enabled")
        if isinstance(gps_enabled, bool):
            user.gps_enabled = gps_enabled
            fields["gps_enabled"] = gps_enabled

        description_enabled = message.get("description_enabled")
        if isinstance(description_enabled, bool):
            user.description_enabled = description_enabled

        if fields:
            try:
                await self.db.update_user(user.id, fields)
            except Exception:
                log.exception("could not persist settings for user %s", user.id)

        await self.push_status(user.id)

    async def _handle_submit_map(self, user: User) -> None:
        try:
            await processing.submit_map(user)
        except Exception:
            log.exception("could not submit map for user %s", user.id)

    # -- sessions ------------------------------------------------------------

    async def start_session(self, user: User) -> None:
        if user.id not in self.active_sessions:
            self.active_sessions.add(user.id)
            try:
                await self.db.insert_session(user.id, user.device_id)
            except Exception:
                log.exception("could not store session start for user %s", user.id)

        await self.send_to_pi(
            user.device_id, {"type": "stream", "ts": now_ms(), "enabled": True}
        )
        await self.push_status(user.id)

    async def stop_session(self, user_id: str) -> None:
        user = self.users.get(user_id)
        if user is None:
            return

        was_active = user_id in self.active_sessions
        self.active_sessions.discard(user_id)
        self.frame_slots.pop(user_id, None)

        if was_active:
            try:
                await self.db.end_sessions(user_id, now_iso())
            except Exception:
                log.exception("could not store session stop for user %s", user_id)

        await self.send_to_pi(
            user.device_id, {"type": "stream", "ts": now_ms(), "enabled": False}
        )
        await self.send_to_phone(user_id, {"type": "stop_session", "ts": now_ms()})
        await self.push_status(user_id)

    # -- SOS -----------------------------------------------------------------

    def _sos_context(self, user: User) -> tuple[Any, Any, Any, Any]:
        gps = self.last_gps.get(user.id) or {}
        pose = self.last_pose.get(user.id) or {}
        return gps.get("lat"), gps.get("lon"), pose.get("floor"), pose.get("room")

    def _sos_payload(
        self, user: User, sos_id: str, source: str
    ) -> dict[str, Any]:
        lat, lon, floor, room = self._sos_context(user)
        return {
            "type": "sos",
            "ts": now_ms(),
            "sos_id": sos_id,
            "user_id": user.id,
            "name": user.name,
            "emergency_contact": user.emergency_contact,
            "source": source,
            "lat": lat,
            "lon": lon,
            "floor": floor,
            "room": room,
        }

    def _sos_payload_from_row(
        self, row: dict[str, Any], user: User | None
    ) -> dict[str, Any]:
        return {
            "type": "sos",
            "ts": _iso_to_ms(row.get("created_at")),
            "sos_id": str(row.get("id")),
            "user_id": str(row.get("user_id")) if row.get("user_id") else None,
            "name": user.name if user else "",
            "emergency_contact": user.emergency_contact if user else "",
            "source": row.get("source"),
            "lat": row.get("lat"),
            "lon": row.get("lon"),
            "floor": row.get("floor"),
            "room": row.get("room"),
        }

    async def trigger_sos(self, user: User, source: str) -> None:
        sos_id = str(uuid.uuid4())
        payload = self._sos_payload(user, sos_id, source)
        lat, lon, floor, room = self._sos_context(user)

        try:
            await self.db.insert_sos(
                {
                    "id": sos_id,
                    "user_id": user.id,
                    "source": source,
                    "status": "sent",
                    "lat": lat,
                    "lon": lon,
                    "floor": floor,
                    "room": room,
                    "sent_at": now_iso(),
                }
            )
        except Exception:
            log.exception("could not store SOS event %s", sos_id)

        await self.broadcast_to_dashboards(user.id, payload)
        await self.send_to_phone(
            user.id, {"type": "sos_sent", "ts": now_ms(), "sos_id": sos_id}
        )

    async def trigger_fall(self, user: User) -> None:
        sos_id = str(uuid.uuid4())
        payload = self._sos_payload(user, sos_id, "fall")
        lat, lon, floor, room = self._sos_context(user)

        try:
            await self.db.insert_sos(
                {
                    "id": sos_id,
                    "user_id": user.id,
                    "source": "fall",
                    "status": "pending",
                    "lat": lat,
                    "lon": lon,
                    "floor": floor,
                    "room": room,
                }
            )
        except Exception:
            log.exception("could not store pending SOS event %s", sos_id)

        await self.send_to_phone(
            user.id,
            {
                "type": "sos_pending",
                "ts": now_ms(),
                "sos_id": sos_id,
                "cancel_s": self.cancel_s,
            },
        )

        task = asyncio.create_task(
            self._fall_countdown(user.id, sos_id, payload)
        )
        self.pending_sos[sos_id] = (task, user.id)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def _fall_countdown(
        self, user_id: str, sos_id: str, payload: dict[str, Any]
    ) -> None:
        try:
            await asyncio.sleep(self.cancel_s)
        except asyncio.CancelledError:
            return

        async with self._sos_lock:
            if self.pending_sos.pop(sos_id, None) is None:
                return

        try:
            await self.db.update_sos(
                sos_id, {"status": "sent", "sent_at": now_iso()}
            )
        except Exception:
            log.exception("could not mark SOS %s as sent", sos_id)

        payload = dict(payload)
        payload["ts"] = now_ms()
        await self.broadcast_to_dashboards(user_id, payload)
        await self.send_to_phone(
            user_id, {"type": "sos_sent", "ts": now_ms(), "sos_id": sos_id}
        )

    async def cancel_sos(self, user_id: str, sos_id: Any) -> None:
        if not isinstance(sos_id, str):
            return
        async with self._sos_lock:
            entry = self.pending_sos.pop(sos_id, None)
            if entry is None:
                return
            task, owner = entry
            if owner != user_id:
                self.pending_sos[sos_id] = entry
                return
            task.cancel()

        try:
            await self.db.update_sos(
                sos_id, {"status": "cancelled", "cancelled_at": now_iso()}
            )
        except Exception:
            log.exception("could not mark SOS %s as cancelled", sos_id)

    async def acknowledge_sos(self, dashboard: Dashboard, sos_id: Any) -> None:
        if not isinstance(sos_id, str):
            return
        try:
            row = await self.db.get_sos(sos_id)
        except Exception:
            log.exception("could not load SOS %s", sos_id)
            return
        if not row:
            return
        owner = str(row.get("user_id")) if row.get("user_id") else None
        if not dashboard.is_admin and owner != dashboard.user_id:
            return
        try:
            await self.db.update_sos(
                sos_id, {"status": "acknowledged", "acknowledged_at": now_iso()}
            )
        except Exception:
            log.exception("could not acknowledge SOS %s", sos_id)

    # -- dashboard messages --------------------------------------------------

    async def handle_dashboard_text(self, dashboard: Dashboard, raw: str) -> None:
        message = _parse(raw)
        if message is None:
            return
        kind = message.get("type")

        if kind == "stop_session":
            user_id = message.get("user_id")
            if not isinstance(user_id, str):
                return
            if dashboard.is_admin or user_id == dashboard.user_id:
                await self.stop_session(user_id)
        elif kind == "submit_map":
            # M4 dashboard button.  The phone still owns submit_map; this lets
            # a signed-in dashboard (own user or admin) trigger it as well.
            user_id = message.get("user_id")
            if not isinstance(user_id, str):
                return
            if dashboard.is_admin or user_id == dashboard.user_id:
                user = self.users.get(user_id)
                if user is not None:
                    await self._handle_submit_map(user)
        elif kind == "sos_ack":
            await self.acknowledge_sos(dashboard, message.get("sos_id"))
        else:
            log.debug("unhandled dashboard message type %r", kind)

    # -- shutdown ------------------------------------------------------------

    async def shutdown(self) -> None:
        tasks = list(self.frame_tasks.values())
        tasks += [entry[0] for entry in self.pending_sos.values()]
        tasks += list(self._tasks)
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)


def _parse(raw: str) -> dict[str, Any] | None:
    try:
        message = json.loads(raw)
    except json.JSONDecodeError:
        return None
    return message if isinstance(message, dict) else None
