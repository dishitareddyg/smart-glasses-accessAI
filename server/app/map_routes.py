"""M6 map REST routes: floor plans, editor saves, review and approvals."""

from __future__ import annotations

import asyncio
import io
import logging
import math
import mimetypes
import re
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from PIL import Image

from .auth import is_admin_token
from .config import load_app_config
from . import mapping
from .routes import require_admin
from .schemas import FloorSaveRequest, SubmissionApproveRequest

log = logging.getLogger("accessai.map")

viewer_router = APIRouter(prefix="/api/map")
admin_map_router = APIRouter(
    prefix="/api/admin/map", dependencies=[Depends(require_admin)]
)


async def require_viewer(
    request: Request, authorization: str | None = Header(default=None)
) -> dict[str, Any]:
    """Accept an admin Supabase JWT or a paired user token."""
    if not authorization:
        raise HTTPException(status_code=401, detail="missing bearer token")
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(status_code=401, detail="invalid authorization header")
    hub = request.app.state.hub
    user = hub.user_for_token(token)
    if user is not None:
        return {"is_admin": False, "user": user}
    if await is_admin_token(token, hub.db):
        return {"is_admin": True, "user": None}
    raise HTTPException(status_code=403, detail="not authorised")


# The viewer dependency is attached per route so the module-level import of
# ``require_admin`` cannot accidentally protect the read-only map endpoints.



def _number(value: Any, default: float = 0.0) -> float:
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _origin(value: Any) -> list[float]:
    if isinstance(value, (list, tuple)) and len(value) >= 2:
        return [_number(value[0]), _number(value[1])]
    return [0.0, 0.0]


def _marker_out(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row.get("id") or ""),
        "name": str(row.get("name") or ""),
        "x": _number(row.get("x")),
        "y": _number(row.get("y")),
        "z": _number(row.get("z")),
    }


def _feature_out(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row.get("id") or ""),
        "class": str(row.get("class") or ""),
        "x": _number(row.get("x")),
        "y": _number(row.get("y")),
        "working": bool(row.get("working", True)),
        "note": row.get("note"),
    }


def _detected_out(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row.get("id") or ""),
        "class": str(row.get("class") or ""),
        "x": _number(row.get("x")),
        "y": _number(row.get("y")),
        "z": _number(row.get("z")),
    }


def _zone_out(row: dict[str, Any]) -> dict[str, Any]:
    polygon = row.get("polygon")
    if isinstance(polygon, list):
        polygon = [
            [_number(point[0]), _number(point[1])]
            for point in polygon
            if isinstance(point, (list, tuple)) and len(point) >= 2
        ]
    else:
        polygon = None
    return {
        "id": str(row.get("id") or ""),
        "floor_id": str(row.get("floor_id") or ""),
        "class": str(row.get("class") or ""),
        "polygon": polygon,
        "reason": str(row.get("reason") or ""),
        "status": str(row.get("status") or "approved"),
        "source": str(row.get("source") or "manual"),
        "x": _number(row.get("x")),
        "y": _number(row.get("y")),
        "radius": _number(row.get("radius")),
        "metadata": row.get("metadata"),
        "created_at": row.get("created_at"),
    }


def _floor_base(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row.get("id") or ""),
        "building": str(row.get("building") or ""),
        "floor_number": int(row.get("floor_number") or 0),
        "image_path": row.get("image_path"),
        "image_width": row.get("image_width"),
        "image_height": row.get("image_height"),
        "scale_m_per_px": _number(row.get("scale_m_per_px"), 0.02),
        "origin_px": _origin(row.get("origin_px")),
        "scale_points": row.get("scale_points"),
        "north_deg": _number(row.get("north_deg")),
        "walls": row.get("walls") or [],
    }


async def _floor_bundle(db: Any, row: dict[str, Any]) -> dict[str, Any]:
    floor_id = str(row.get("id") or "")
    markers, features, zones, detected = await asyncio.gather(
        db.list_room_markers(floor_id),
        db.list_floor_features(floor_id),
        db.list_zones(floor_id=floor_id),
        db.list_floor_markers(floor_id),
    )
    floor = _floor_base(row)
    floor["markers"] = [_marker_out(item) for item in markers]
    floor["features"] = [_feature_out(item) for item in features]
    floor["zones"] = [_zone_out(item) for item in zones]
    floor["detected"] = [_detected_out(item) for item in detected]
    return floor


def _safe_slug(value: str) -> str:
    slug = re.sub(r"[^A-Za-z0-9._-]+", "-", value.strip()).strip("-._")
    return slug or "building"


def _submission_out(row: dict[str, Any], name: str | None) -> dict[str, Any]:
    return {
        "id": str(row.get("id") or ""),
        "user_id": str(row.get("user_id") or ""),
        "user_name": name or "",
        "floor_id": str(row.get("floor_id") or "") or None,
        "kind": str(row.get("kind") or "map"),
        "payload": row.get("payload") or {},
        "status": str(row.get("status") or "pending"),
        "created_at": row.get("created_at"),
        "reviewed_at": row.get("reviewed_at"),
        "review_note": row.get("review_note"),
    }


# ---------------------------------------------------------------------------
# Viewer API
# ---------------------------------------------------------------------------


@viewer_router.get("/floors")
async def list_floors(request: Request, _viewer: dict = Depends(require_viewer)) -> dict:
    db = request.app.state.db
    try:
        rows = await db.list_floors()
    except Exception:
        log.exception("could not list floors")
        raise HTTPException(status_code=503, detail="database unavailable")
    floors = await asyncio.gather(*(_floor_bundle(db, row) for row in rows))
    return {"floors": floors}


@viewer_router.get("/floors/{floor_id}")
async def get_floor(floor_id: str, request: Request, _viewer: dict = Depends(require_viewer)) -> dict:
    db = request.app.state.db
    try:
        row = await db.get_floor(floor_id)
    except Exception:
        log.exception("could not load floor")
        raise HTTPException(status_code=503, detail="database unavailable")
    if row is None:
        raise HTTPException(status_code=404, detail="floor not found")
    return {"floor": await _floor_bundle(db, row)}


@viewer_router.get("/floors/{floor_id}/image")
async def get_floor_image(
    floor_id: str, request: Request, _viewer: dict = Depends(require_viewer)
) -> Response:
    db = request.app.state.db
    try:
        row = await db.get_floor(floor_id)
    except Exception:
        log.exception("could not load floor image row")
        raise HTTPException(status_code=503, detail="database unavailable")
    path = row.get("image_path") if row else None
    if not path:
        raise HTTPException(status_code=404, detail="floor plan not uploaded")
    try:
        payload = await db.download_storage(str(path))
    except Exception:
        log.exception("could not download floor plan %s", path)
        raise HTTPException(status_code=404, detail="floor plan not found")
    media = mimetypes.guess_type(str(path))[0] or "image/png"
    return Response(
        content=payload,
        media_type=media,
        headers={"Cache-Control": "private, no-store"},
    )


# ---------------------------------------------------------------------------
# Admin: upload and save
# ---------------------------------------------------------------------------


@admin_map_router.post("/floors/{building}/{floor_number}/image")
async def upload_floor_plan(
    building: str,
    floor_number: int,
    request: Request,
    filename: str = Query(default="floor.png"),
) -> dict:
    config = load_app_config()
    max_mb = float((config.get("map") or {}).get("floorplan_max_mb") or 20)
    payload = await request.body()
    if not payload:
        raise HTTPException(status_code=400, detail="empty image")
    if len(payload) > max_mb * 1024 * 1024:
        raise HTTPException(status_code=413, detail="floor plan image is too large")

    try:
        probe = Image.open(io.BytesIO(payload))
        probe.verify()
        image = Image.open(io.BytesIO(payload))
        width, height = image.size
        image_format = (image.format or "").upper()
    except Exception:
        raise HTTPException(status_code=400, detail="invalid image")

    extensions = {"PNG": "png", "JPEG": "jpg", "WEBP": "webp"}
    extension = extensions.get(image_format)
    if extension is None:
        raise HTTPException(status_code=400, detail="use a PNG, JPEG or WebP image")
    content_type = Image.MIME.get(image_format) or mimetypes.guess_type(
        f"image.{extension}"
    )[0] or "image/png"

    db = request.app.state.db
    safe_building = _safe_slug(building)
    path = f"floor_plans/{safe_building}/{int(floor_number)}.{extension}"

    try:
        await db.upload_floor_plan(path, payload, content_type)
    except Exception:
        log.exception("could not upload floor plan %s", path)
        raise HTTPException(status_code=503, detail="storage unavailable")

    try:
        rows = await db.list_floors()
    except Exception:
        rows = []
    existing = next(
        (
            row
            for row in rows
            if str(row.get("building")) == building
            and int(row.get("floor_number") or 0) == int(floor_number)
        ),
        None,
    )

    fields: dict[str, Any] = {
        "building": building.strip() or "Building",
        "floor_number": int(floor_number),
        "image_path": path,
        "image_width": int(width),
        "image_height": int(height),
    }
    if existing is None:
        fields.update(
            {
                "origin_px": [0.0, 0.0],
                "scale_m_per_px": float(
                    (config.get("map") or {}).get("default_scale_m_per_px") or 0.02
                ),
                "scale_points": None,
                "north_deg": 0.0,
                "walls": [],
            }
        )
    try:
        saved = await db.upsert_floor(fields)
    except Exception:
        log.exception("could not store floor row for %s %s", building, floor_number)
        raise HTTPException(status_code=503, detail="database unavailable")
    if saved is None:
        raise HTTPException(status_code=503, detail="could not store floor")
    return {"floor": await _floor_bundle(db, saved)}


@admin_map_router.put("/floors/{floor_id}")
async def save_floor(
    floor_id: str, body: FloorSaveRequest, request: Request
) -> dict:
    db = request.app.state.db
    try:
        row = await db.get_floor(floor_id)
    except Exception:
        log.exception("could not load floor for save")
        raise HTTPException(status_code=503, detail="database unavailable")
    if row is None:
        raise HTTPException(status_code=404, detail="floor not found")

    origin = [float(body.origin_px[0]), float(body.origin_px[1])]
    walls = [
        [
            [float(point[0]), float(point[1])]
            for point in polyline
            if isinstance(point, (list, tuple)) and len(point) >= 2
        ]
        for polyline in body.walls
        if isinstance(polyline, list) and len(polyline) >= 2
    ]

    try:
        await db.update_floor(
            floor_id,
            {
                "origin_px": origin,
                "scale_m_per_px": float(body.scale_m_per_px),
                "scale_points": body.scale_points,
                "north_deg": float(body.north_deg) % 360.0,
                "walls": walls,
            },
        )
        await db.replace_room_markers(
            floor_id,
            [
                {
                    "floor_id": floor_id,
                    "name": marker.name.strip(),
                    "x": float(marker.x),
                    "y": float(marker.y),
                    "z": float(marker.z),
                }
                for marker in body.markers
                if marker.name.strip()
            ],
        )
        await db.replace_floor_features(
            floor_id,
            [
                {
                    "floor_id": floor_id,
                    "class": feature.class_name,
                    "x": float(feature.x),
                    "y": float(feature.y),
                    "working": bool(feature.working),
                    "note": feature.note,
                }
                for feature in body.features
            ],
        )

        # Only hand-drawn zones are replaced.  Pending automatic zones remain
        # in the review queue until an admin approves or rejects them.
        await db.delete_manual_zones(floor_id)
        zone_rows: list[dict[str, Any]] = []
        for zone in body.zones:
            polygon = zone.polygon
            if polygon and len(polygon) >= 3:
                points = [
                    [float(point[0]), float(point[1])]
                    for point in polygon
                    if isinstance(point, (list, tuple)) and len(point) >= 2
                ]
                if len(points) < 3:
                    continue
                cx, cy = mapping.polygon_centroid(points)
                radius = mapping.polygon_radius(points, cx, cy)
                zone_rows.append(
                    {
                        "floor_id": floor_id,
                        "class": zone.class_name or "red_zone",
                        "x": cx,
                        "y": cy,
                        "radius": radius,
                        "polygon": points,
                        "reason": zone.reason.strip(),
                        "status": "approved",
                        "source": "manual",
                        "metadata": {"points": len(points)},
                    }
                )
            elif zone.x is not None and zone.y is not None:
                radius = max(0.2, float(zone.radius or 1.0))
                zone_rows.append(
                    {
                        "floor_id": floor_id,
                        "class": zone.class_name or "red_zone",
                        "x": float(zone.x),
                        "y": float(zone.y),
                        "radius": radius,
                        "polygon": None,
                        "reason": zone.reason.strip(),
                        "status": "approved",
                        "source": "manual",
                        "metadata": {"radius_m": radius},
                    }
                )
        if zone_rows:
            for zone_row in zone_rows:
                await db.insert_zone(zone_row)
    except Exception:
        log.exception("could not save floor %s", floor_id)
        raise HTTPException(status_code=503, detail="database unavailable")

    # The live room-fix table and north offset changed.
    try:
        from . import processing

        await processing.refresh_rooms()
    except Exception:
        log.exception("could not refresh room map after floor save")

    updated = await db.get_floor(floor_id)
    if updated is None:
        raise HTTPException(status_code=404, detail="floor not found")
    return {"floor": await _floor_bundle(db, updated)}


# ---------------------------------------------------------------------------
# Admin: red-zone review
# ---------------------------------------------------------------------------


@admin_map_router.get("/zones")
async def admin_zones(
    request: Request,
    status: str | None = Query(default=None),
    limit: int = Query(default=200, ge=1, le=500),
) -> dict:
    db = request.app.state.db
    try:
        rows = await db.list_zones(status=status)
        floors = await db.list_floors()
    except Exception:
        log.exception("could not list zones")
        raise HTTPException(status_code=503, detail="database unavailable")
    floor_of = {str(row.get("id")): row for row in floors}
    zones = []
    for row in rows[:limit]:
        item = _zone_out(row)
        floor = floor_of.get(item["floor_id"]) or {}
        item["building"] = str(floor.get("building") or "")
        item["floor_number"] = int(floor.get("floor_number") or 0)
        zones.append(item)
    return {"zones": zones}


@admin_map_router.post("/zones/{zone_id}/approve")
async def approve_zone(zone_id: str, request: Request) -> dict:
    db = request.app.state.db
    row = await db.get_zone(zone_id)
    if row is None:
        raise HTTPException(status_code=404, detail="zone not found")
    try:
        await db.update_zone(zone_id, {"status": "approved"})
    except Exception:
        log.exception("could not approve zone %s", zone_id)
        raise HTTPException(status_code=503, detail="database unavailable")
    updated = await db.get_zone(zone_id)
    return {"zone": _zone_out(updated or row)}


@admin_map_router.post("/zones/{zone_id}/reject")
async def reject_zone(zone_id: str, request: Request) -> dict:
    db = request.app.state.db
    row = await db.get_zone(zone_id)
    if row is None:
        raise HTTPException(status_code=404, detail="zone not found")
    try:
        await db.update_zone(zone_id, {"status": "rejected"})
    except Exception:
        log.exception("could not reject zone %s", zone_id)
        raise HTTPException(status_code=503, detail="database unavailable")
    updated = await db.get_zone(zone_id)
    return {"zone": _zone_out(updated or row)}


# ---------------------------------------------------------------------------
# Admin: map submissions and PLY preview
# ---------------------------------------------------------------------------


@admin_map_router.get("/submissions")
async def admin_submissions(
    request: Request,
    status: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
) -> dict:
    db = request.app.state.db
    hub = request.app.state.hub
    try:
        rows = await db.list_submissions(status=status, limit=limit)
    except Exception:
        log.exception("could not list submissions")
        raise HTTPException(status_code=503, detail="database unavailable")
    submissions = []
    for row in rows:
        user_id = str(row.get("user_id") or "")
        user = hub.users.get(user_id)
        submissions.append(_submission_out(row, user.name if user else None))
    return {"submissions": submissions}


def _derive_floor_id(row: dict[str, Any]) -> str | None:
    floor_id = row.get("floor_id")
    return str(floor_id) if floor_id else None


@admin_map_router.post("/submissions/{submission_id}/approve")
async def approve_submission(
    submission_id: str,
    request: Request,
    body: SubmissionApproveRequest | None = None,
) -> dict:
    db = request.app.state.db
    config = load_app_config()
    try:
        row = await db.get_submission(submission_id)
    except Exception:
        log.exception("could not load submission")
        raise HTTPException(status_code=503, detail="database unavailable")
    if row is None:
        raise HTTPException(status_code=404, detail="submission not found")

    payload = row.get("payload") or {}
    markers = payload.get("markers") if isinstance(payload, dict) else None
    markers = markers if isinstance(markers, list) else []

    floor_id = (body.floor_id if body else None) or _derive_floor_id(row)
    if not floor_id:
        for marker in markers:
            try:
                number = int(marker.get("floor"))
            except (TypeError, ValueError, AttributeError):
                continue
            floor = await db.get_floor_by_number(number)
            if floor is not None:
                floor_id = str(floor.get("id"))
                break
    if not floor_id:
        raise HTTPException(status_code=400, detail="choose a floor for this submission")

    floor = await db.get_floor(floor_id)
    if floor is None:
        raise HTTPException(status_code=404, detail="floor not found")

    merge_m = float((config.get("map") or {}).get("marker_merge_m") or 1.5)
    try:
        existing = await db.list_floor_markers(floor_id)
    except Exception:
        existing = []

    new_rows: list[dict[str, Any]] = []
    for marker in markers:
        if not isinstance(marker, dict):
            continue
        try:
            x = float(marker.get("x"))
            y = float(marker.get("y"))
            z = float(marker.get("z") or 0.0)
        except (TypeError, ValueError):
            continue
        kind = str(marker.get("class") or "marker")
        duplicate = any(
            str(item.get("class") or "") == kind
            and math.hypot(float(item.get("x") or 0.0) - x, float(item.get("y") or 0.0) - y)
            <= merge_m
            for item in existing + new_rows
        )
        if duplicate:
            continue
        new_rows.append(
            {
                "floor_id": floor_id,
                "class": kind,
                "x": round(x, 3),
                "y": round(y, 3),
                "z": round(z, 3),
                "source_submission_id": submission_id,
            }
        )

    try:
        await db.insert_floor_markers(new_rows)
        await db.update_submission(
            submission_id,
            {
                "status": "approved",
                "floor_id": floor_id,
                "reviewed_at": _now_iso(),
                "review_note": body.note if body else None,
            },
        )
    except Exception:
        log.exception("could not approve submission %s", submission_id)
        raise HTTPException(status_code=503, detail="database unavailable")

    updated = await db.get_submission(submission_id)
    return {
        "merged": len(new_rows),
        "submission": _submission_out(updated or row, None),
    }


@admin_map_router.post("/submissions/{submission_id}/reject")
async def reject_submission(
    submission_id: str,
    request: Request,
    body: SubmissionApproveRequest | None = None,
) -> dict:
    db = request.app.state.db
    row = await db.get_submission(submission_id)
    if row is None:
        raise HTTPException(status_code=404, detail="submission not found")
    try:
        await db.update_submission(
            submission_id,
            {
                "status": "rejected",
                "reviewed_at": _now_iso(),
                "review_note": body.note if body else None,
            },
        )
    except Exception:
        log.exception("could not reject submission %s", submission_id)
        raise HTTPException(status_code=503, detail="database unavailable")
    updated = await db.get_submission(submission_id)
    return {"submission": _submission_out(updated or row, None)}


@admin_map_router.get("/submissions/{submission_id}/points")
async def submission_points(
    submission_id: str,
    request: Request,
    max_points: int = Query(default=20000, ge=100, le=100000),
) -> dict:
    db = request.app.state.db
    row = await db.get_submission(submission_id)
    if row is None:
        raise HTTPException(status_code=404, detail="submission not found")
    payload = row.get("payload") or {}
    path = payload.get("ply_path") if isinstance(payload, dict) else None
    if not path:
        return {"points": [], "count": 0}
    try:
        data = await db.download_storage(str(path))
    except Exception:
        log.exception("could not download PLY %s", path)
        raise HTTPException(status_code=404, detail="point cloud not found")
    points = mapping.parse_ply(data, max_points=max_points)
    return {
        "points": points,
        "count": int(payload.get("points") or len(points)),
        "ply_path": str(path),
    }


def _now_iso() -> str:
    from datetime import datetime, timezone

    return datetime.now(timezone.utc).isoformat()


__all__ = ["admin_map_router", "viewer_router", "require_viewer"]

