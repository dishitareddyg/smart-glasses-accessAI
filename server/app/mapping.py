"""M6 floor-plan geometry, PLY previews and automatic red-zone rules.

The world frame is the one used by the rest of the server: metres, x = east,
y = north, z = up.  A floor plan is calibrated by

* ``origin_px`` - the pixel that maps to world ``(0, 0)``; the same physical
  corner is picked on every floor,
* ``scale_m_per_px`` - metres per image pixel,
* ``north_deg`` - heading of the top of the image, clockwise from north.

Image right is world ``(cos h, -sin h)`` and image up is world
``(sin h, cos h)`` with ``h = north_deg``.  This matches ``heading_deg`` in the
live pose stream.
"""

from __future__ import annotations

import math
import re
from typing import Any, Iterable, Sequence

import numpy as np

_PLY_VERTEX = re.compile(r"element\s+vertex\s+(\d+)", re.IGNORECASE)


def image_to_world(
    u: float,
    v: float,
    origin_px: Sequence[float] | None,
    scale_m_per_px: float | None,
    north_deg: float | None,
) -> tuple[float, float]:
    """Convert an image pixel to world metres."""
    origin = origin_px or (0.0, 0.0)
    u0 = float(origin[0]) if len(origin) > 0 else 0.0
    v0 = float(origin[1]) if len(origin) > 1 else 0.0
    scale = float(scale_m_per_px or 0.0)
    heading = math.radians(float(north_deg or 0.0))

    du = (float(u) - u0) * scale
    dv = (float(v) - v0) * scale
    cos_h = math.cos(heading)
    sin_h = math.sin(heading)
    x = du * cos_h - dv * sin_h
    y = -du * sin_h - dv * cos_h
    return x, y


def world_to_image(
    x: float,
    y: float,
    origin_px: Sequence[float] | None,
    scale_m_per_px: float | None,
    north_deg: float | None,
) -> tuple[float, float]:
    """Convert world metres to an image pixel."""
    origin = origin_px or (0.0, 0.0)
    u0 = float(origin[0]) if len(origin) > 0 else 0.0
    v0 = float(origin[1]) if len(origin) > 1 else 0.0
    scale = float(scale_m_per_px or 0.0)
    if scale <= 1e-9:
        return u0, v0
    heading = math.radians(float(north_deg or 0.0))
    cos_h = math.cos(heading)
    sin_h = math.sin(heading)

    du = float(x) * cos_h - float(y) * sin_h
    dv = -float(x) * sin_h - float(y) * cos_h
    return u0 + du / scale, v0 + dv / scale


def polygon_centroid(points: Sequence[Sequence[float]]) -> tuple[float, float]:
    """Area centroid of a simple polygon, with a vertex-average fallback."""
    count = len(points)
    if count == 0:
        return 0.0, 0.0
    if count < 3:
        return (
            sum(float(p[0]) for p in points) / count,
            sum(float(p[1]) for p in points) / count,
        )

    cross_sum = 0.0
    cx = 0.0
    cy = 0.0
    for index in range(count):
        x0, y0 = float(points[index][0]), float(points[index][1])
        x1, y1 = float(points[(index + 1) % count][0]), float(points[(index + 1) % count][1])
        cross = x0 * y1 - x1 * y0
        cross_sum += cross
        cx += (x0 + x1) * cross
        cy += (y0 + y1) * cross
    if abs(cross_sum) <= 1e-9:
        return (
            sum(float(p[0]) for p in points) / count,
            sum(float(p[1]) for p in points) / count,
        )
    return cx / (3.0 * cross_sum), cy / (3.0 * cross_sum)


def polygon_radius(points: Sequence[Sequence[float]], cx: float, cy: float) -> float:
    if not points:
        return 0.0
    return max(
        math.hypot(float(p[0]) - cx, float(p[1]) - cy) for p in points
    )


def parse_ply(payload: bytes, max_points: int = 20000) -> list[list[float]]:
    """Read the binary PLY written by ``ml.write_ply`` for the review preview."""
    marker = payload.find(b"end_header")
    if marker < 0:
        return []
    end = payload.find(b"\n", marker)
    if end < 0:
        return []
    header = payload[:end].decode("ascii", errors="replace")
    match = _PLY_VERTEX.search(header)
    if not match:
        return []
    count = int(match.group(1))
    if count <= 0:
        return []

    dtype = np.dtype(
        [
            ("x", "<f4"),
            ("y", "<f4"),
            ("z", "<f4"),
            ("red", "u1"),
            ("green", "u1"),
            ("blue", "u1"),
        ]
    )
    body = payload[end + 1 :]
    available = len(body) // dtype.itemsize
    count = min(count, available)
    if count <= 0:
        return []
    vertices = np.frombuffer(body, dtype=dtype, count=count)
    stride = max(1, int(math.ceil(count / max(1, max_points))))
    vertices = vertices[::stride]

    return [
        [
            round(float(row["x"]), 3),
            round(float(row["y"]), 3),
            round(float(row["z"]), 3),
            int(row["red"]),
            int(row["green"]),
            int(row["blue"]),
        ]
        for row in vertices
    ]


def _marker_floor(marker: dict[str, Any], fallback: int) -> int:
    try:
        return int(marker.get("floor", fallback))
    except (TypeError, ValueError):
        return fallback


def _xy(item: dict[str, Any]) -> tuple[float, float] | None:
    try:
        return float(item["x"]), float(item["y"])
    except (KeyError, TypeError, ValueError):
        return None


def _working(item: dict[str, Any]) -> bool:
    value = item.get("working", True)
    return bool(value)


def _near(a: tuple[float, float], b: tuple[float, float], radius: float) -> bool:
    return math.hypot(a[0] - b[0], a[1] - b[1]) <= radius


async def auto_stairs_zones(
    db: Any,
    submission_id: str,
    floor: dict[str, Any] | None,
    markers: Iterable[dict[str, Any]],
    config: dict[str, Any],
) -> list[dict[str, Any]]:
    """Queue pending red zones for stairs without step-free access nearby.

    A ramp (approved, in the same submission, or a floor feature) or a working
    elevator within ``zones.stairs_without_stepfree_radius_m`` suppresses the
    zone.  Existing automatic zones for the same stairs marker are not repeated.
    """
    if floor is None:
        return []

    floor_id = str(floor.get("id") or "")
    if not floor_id:
        return []
    try:
        floor_number = int(floor.get("floor_number") or 0)
    except (TypeError, ValueError):
        floor_number = 0

    zone_cfg = config.get("zones") or {}
    check_radius = float(zone_cfg.get("stairs_without_stepfree_radius_m") or 5.0)
    zone_radius = float(zone_cfg.get("auto_zone_radius_m") or 1.5)
    merge_m = float(zone_cfg.get("auto_zone_merge_m") or 1.0)

    marker_list = [m for m in markers if isinstance(m, dict)]
    stairs = [
        m
        for m in marker_list
        if str(m.get("class") or "") == "stairs"
        and _marker_floor(m, floor_number) == floor_number
    ]
    if not stairs:
        return []

    approved = await db.list_floor_markers(floor_id)
    features = await db.list_floor_features(floor_id)
    existing = await db.list_zones(floor_id=floor_id, source="auto")

    step_free: list[tuple[float, float]] = []
    for marker in approved:
        if str(marker.get("class") or "") in {"ramp", "elevator"}:
            point = _xy(marker)
            if point is not None:
                step_free.append(point)
    for marker in marker_list:
        if str(marker.get("class") or "") in {"ramp", "elevator"}:
            point = _xy(marker)
            if point is not None:
                step_free.append(point)
    for feature in features:
        kind = str(feature.get("class") or "")
        if kind == "ramp" or (kind == "elevator" and _working(feature)):
            point = _xy(feature)
            if point is not None:
                step_free.append(point)

    created: list[dict[str, Any]] = []
    for stairs_marker in stairs:
        point = _xy(stairs_marker)
        if point is None:
            continue
        if any(_near(point, other, check_radius) for other in step_free):
            continue

        stairs_id = str(stairs_marker.get("id") or "")
        duplicate = False
        for zone in existing:
            metadata = zone.get("metadata") or {}
            if isinstance(metadata, dict) and stairs_id and metadata.get("stairs_id") == stairs_id:
                duplicate = True
                break
            zone_point = _xy(zone)
            if zone_point is not None and _near(point, zone_point, merge_m):
                duplicate = True
                break
        if duplicate:
            continue

        row = {
            "floor_id": floor_id,
            "class": "stairs",
            "x": round(point[0], 3),
            "y": round(point[1], 3),
            "radius": zone_radius,
            "polygon": None,
            "reason": "stairs_without_stepfree",
            "status": "pending",
            "source": "auto",
            "submission_id": submission_id,
            "metadata": {
                "stairs_id": stairs_id,
                "floor_number": floor_number,
                "check_radius_m": check_radius,
                "radius_m": zone_radius,
            },
        }
        try:
            inserted = await db.insert_zone(row)
            created.append(inserted or row)
            existing.append(inserted or row)
        except Exception:
            # The review page simply will not show this one; never fail a
            # completed map submission because an automatic rule failed.
            continue

    return created
