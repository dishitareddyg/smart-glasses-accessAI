"""REST routes: config, i18n, pairing and admin."""

from __future__ import annotations

import logging
import secrets
import uuid

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse

from .auth import hash_token, is_admin_token
from .config import LANGUAGES, load_app_config, load_i18n
from .hub import User
from .schemas import PairRequest
from .settings import get_settings

log = logging.getLogger("accessai.api")

MAX_USERS = 3

router = APIRouter(prefix="/api")


async def require_admin(
    request: Request, authorization: str | None = Header(default=None)
) -> None:
    if not authorization:
        raise HTTPException(status_code=401, detail="missing bearer token")
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(status_code=401, detail="invalid authorization header")
    hub = request.app.state.hub
    if not await is_admin_token(token, hub.db):
        raise HTTPException(status_code=403, detail="admin role required")


admin_router = APIRouter(
    prefix="/api/admin", dependencies=[Depends(require_admin)]
)


# -- shared config -----------------------------------------------------------


@router.get("/config")
async def get_config() -> JSONResponse:
    return JSONResponse(load_app_config())


@router.get("/i18n/{lang}")
async def get_i18n(lang: str) -> JSONResponse:
    bundle = load_i18n().get(lang)
    if lang not in LANGUAGES or bundle is None:
        raise HTTPException(status_code=404, detail="unsupported language")
    return JSONResponse(bundle)


# -- pairing -----------------------------------------------------------------


@router.post("/pair/new")
async def pair_new(request: Request) -> dict:
    pairing = request.app.state.pairing
    entry = pairing.create()
    # The QR is shown on the dashboard and scanned by the phone, so it must
    # open the dashboard's phone-facing page, not the Funnel API origin.
    base = get_settings().dashboard_origin.rstrip("/")
    return {
        "code": entry.code,
        "qr_payload": {"url": f"{base}/pair?code={entry.code}", "code": entry.code},
    }


@router.post("/pair")
async def pair(body: PairRequest, request: Request) -> dict:
    hub = request.app.state.hub
    pairing = request.app.state.pairing

    async with hub.pair_lock:
        entry = pairing.get(body.code)
        if entry is None:
            raise HTTPException(status_code=404, detail="invalid or expired pairing code")
        if entry.paired:
            raise HTTPException(status_code=409, detail="pairing code already used")
        if body.device_id in hub.by_device:
            raise HTTPException(status_code=409, detail="device already paired")

        try:
            count = await hub.db.count_users()
        except Exception:
            log.exception("could not count users")
            raise HTTPException(status_code=503, detail="database unavailable")
        if count >= MAX_USERS:
            raise HTTPException(
                status_code=409, detail=f"maximum of {MAX_USERS} users reached"
            )

        token = secrets.token_urlsafe(32)
        row = {
            "id": str(uuid.uuid4()),
            "name": body.name,
            "emergency_contact": body.emergency_contact,
            "user_type": body.user_type,
            "height_cm": body.height_cm,
            "language": body.language,
            "gps_enabled": body.gps_enabled,
            "device_id": body.device_id,
            "token_hash": hash_token(token),
        }

        try:
            inserted = await hub.db.insert_user(row)
        except Exception:
            log.exception("could not register user")
            raise HTTPException(status_code=409, detail="could not register user")

        user = User.from_row(inserted or row)
        await hub.register_user(user)
        pairing.complete(body.code, user.id, token)

    return {"user_id": user.id, "token": token}


@router.get("/pair/{code}")
async def pair_status(code: str, request: Request) -> dict:
    entry = request.app.state.pairing.get(code)
    if entry is None or not entry.paired:
        return {"paired": False, "user_id": None, "token": None}
    return {"paired": True, "user_id": entry.user_id, "token": entry.token}


# -- admin -------------------------------------------------------------------


@admin_router.get("/users")
async def admin_users(request: Request) -> dict:
    hub = request.app.state.hub
    try:
        rows = await hub.db.load_users()
    except Exception:
        log.exception("could not list users")
        raise HTTPException(status_code=503, detail="database unavailable")
    users = [{key: value for key, value in row.items() if key != "token_hash"} for row in rows]
    return {"users": users}


@admin_router.get("/sos")
async def admin_sos(
    request: Request, limit: int = Query(default=100, ge=1, le=500)
) -> dict:
    hub = request.app.state.hub
    try:
        events = await hub.db.list_sos(limit)
    except Exception:
        log.exception("could not list SOS events")
        raise HTTPException(status_code=503, detail="database unavailable")
    return {"events": events}
