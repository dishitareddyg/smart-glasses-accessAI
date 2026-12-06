"""Websocket endpoints.

  /ws/pi?token=DEVICE_TOKEN&device_id=glasses-1
  /ws/phone?token=USER_TOKEN
  /ws/dashboard?token=USER_TOKEN or ADMIN_JWT   (admin sees all users)
"""

from __future__ import annotations

import logging
import secrets

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from .auth import is_admin_token
from .protocol import decode_binary
from .settings import get_settings

log = logging.getLogger("accessai.ws")

router = APIRouter()


@router.websocket("/ws/pi")
async def pi_socket(websocket: WebSocket) -> None:
    settings = get_settings()
    token = websocket.query_params.get("token") or ""
    device_id = websocket.query_params.get("device_id") or ""

    if not device_id or not secrets.compare_digest(token, settings.device_token):
        await websocket.close(code=1008)
        return

    await websocket.accept()
    hub = websocket.app.state.hub
    await hub.add_pi(device_id, websocket)
    log.info("Pi connected: %s", device_id)

    try:
        while True:
            message = await websocket.receive()
            if message["type"] == "websocket.disconnect":
                break

            payload = message.get("bytes")
            if payload is not None:
                decoded = decode_binary(payload)
                if decoded is None:
                    log.warning("malformed binary frame from %s", device_id)
                    continue
                header, jpeg = decoded
                if header.get("type") != "frame":
                    continue
                user = hub.user_for_device(device_id)
                if user is not None:
                    await hub.queue_frame(user, header, jpeg)
                continue

            text = message.get("text")
            if text is not None:
                await hub.handle_pi_text(device_id, text)
    except WebSocketDisconnect:
        pass
    finally:
        await hub.remove_pi(device_id, websocket)
        log.info("Pi disconnected: %s", device_id)


@router.websocket("/ws/phone")
async def phone_socket(websocket: WebSocket) -> None:
    token = websocket.query_params.get("token") or ""
    if not token:
        await websocket.close(code=1008)
        return

    hub = websocket.app.state.hub
    user = hub.user_for_token(token)
    if user is None:
        await websocket.close(code=1008)
        return

    await websocket.accept()
    await hub.add_phone(user, websocket)
    log.info("phone connected: user=%s", user.id)

    try:
        while True:
            message = await websocket.receive()
            if message["type"] == "websocket.disconnect":
                break
            text = message.get("text")
            if text is not None:
                await hub.handle_phone_text(user, text)
    except WebSocketDisconnect:
        pass
    finally:
        await hub.remove_phone(user.id, websocket)
        log.info("phone disconnected: user=%s", user.id)


@router.websocket("/ws/dashboard")
async def dashboard_socket(websocket: WebSocket) -> None:
    token = websocket.query_params.get("token") or ""
    if not token:
        await websocket.close(code=1008)
        return

    hub = websocket.app.state.hub
    user = hub.user_for_token(token)

    if user is not None:
        user_id: str | None = user.id
    elif await is_admin_token(token, hub.db):
        user_id = None
    else:
        await websocket.close(code=1008)
        return

    await websocket.accept()
    dashboard = await hub.add_dashboard(websocket, user_id)
    log.info("dashboard connected: %s", "admin" if user_id is None else user_id)

    try:
        while True:
            message = await websocket.receive()
            if message["type"] == "websocket.disconnect":
                break
            text = message.get("text")
            if text is not None:
                await hub.handle_dashboard_text(dashboard, text)
    except WebSocketDisconnect:
        pass
    finally:
        await hub.remove_dashboard(dashboard)
        log.info("dashboard disconnected: %s", "admin" if user_id is None else user_id)
