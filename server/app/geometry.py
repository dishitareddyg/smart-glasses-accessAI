"""Camera geometry for metric depth, hazards and the live map.

World frame is metres: x = east, y = north, z = up, floor plane z = 0.
Body frame is x = right, y = forward, z = up.  Image frame is the usual
OpenCV pinhole frame: u right, v down, camera looking along +z.

Pi pitch is positive looking down and Pi roll is positive right side down,
matching ``pi/sensors.py``.
"""

from __future__ import annotations

import math

import numpy as np


def intrinsics(
    width: int, height: int, hfov_deg: float, vfov_deg: float
) -> tuple[float, float, float, float]:
    """Return ``(fx, fy, cx, cy)`` for the configured field of view."""
    fx = (width * 0.5) / max(1e-6, math.tan(math.radians(hfov_deg) * 0.5))
    fy = (height * 0.5) / max(1e-6, math.tan(math.radians(vfov_deg) * 0.5))
    return fx, fy, width * 0.5, height * 0.5


def body_to_world(heading_deg: float, pitch_deg: float, roll_deg: float) -> np.ndarray:
    """Rotation whose columns are the body x/y/z axes in the world frame."""
    heading = math.radians(heading_deg)
    pitch = math.radians(pitch_deg)
    roll = math.radians(roll_deg)

    forward0 = np.array([math.sin(heading), math.cos(heading), 0.0])
    right0 = np.array([math.cos(heading), -math.sin(heading), 0.0])
    up0 = np.array([0.0, 0.0, 1.0])

    # Pitch tips the forward axis down; the up axis tips forward.
    forward = math.cos(pitch) * forward0 - math.sin(pitch) * up0
    up = math.sin(pitch) * forward0 + math.cos(pitch) * up0
    right = right0

    # Roll tips the right axis down around the forward axis.
    right2 = math.cos(roll) * right - math.sin(roll) * up
    up2 = math.sin(roll) * right + math.cos(roll) * up

    return np.column_stack((right2, forward, up2))


def advance(x: float, y: float, distance_m: float, heading_deg: float) -> tuple[float, float]:
    """Dead-reckon one move; heading 0 is north, 90 is east."""
    heading = math.radians(heading_deg)
    return x + distance_m * math.sin(heading), y + distance_m * math.cos(heading)


def pixel_position(
    u: float,
    v: float,
    distance_m: float,
    intr: tuple[float, float, float, float],
    position_xy: tuple[float, float],
    camera_height_m: float,
    heading_deg: float,
    pitch_deg: float,
    roll_deg: float,
) -> np.ndarray:
    """World position of a pixel at the given metric depth."""
    fx, fy, cx, cy = intr
    x_cam = (u - cx) / fx * distance_m
    y_cam = (v - cy) / fy * distance_m
    body = np.array([x_cam, distance_m, -y_cam])
    rotation = body_to_world(heading_deg, pitch_deg, roll_deg)
    world = rotation @ body
    return np.array(
        [position_xy[0] + world[0], position_xy[1] + world[1], camera_height_m + world[2]]
    )


def floor_scale(
    depth_m: np.ndarray,
    intr: tuple[float, float, float, float],
    camera_height_m: float,
    heading_deg: float,
    pitch_deg: float,
    roll_deg: float,
    max_depth_m: float,
    lower_fraction: float = 0.55,
    stride: int = 8,
    min_samples: int = 30,
) -> float | None:
    """Estimate the depth-model scale from pixels that should hit the floor.

    The Depth Anything indoor model is already metric, so this is a small
    correction.  Returns ``None`` when too little floor is visible; callers
    then keep their previous scale.
    """
    height, width = depth_m.shape
    top = int(height * lower_fraction)
    if top >= height:
        return None

    vs = np.arange(top, height, max(1, stride))
    us = np.arange(0, width, max(1, stride))
    uu, vv = np.meshgrid(us, vs)

    predicted = depth_m[vv, uu]
    valid = np.isfinite(predicted) & (predicted > 0.05) & (predicted <= max_depth_m * 1.5)
    if int(valid.sum()) < min_samples:
        return None

    fx, fy, cx, cy = intr
    x_cam = (uu[valid] - cx) / fx
    y_cam = (vv[valid] - cy) / fy
    body = np.column_stack((x_cam, np.ones_like(x_cam), -y_cam))
    world = body @ body_to_world(heading_deg, pitch_deg, roll_deg).T
    z = world[:, 2]

    # A floor ray must point down.  The ray parameter equals camera-z depth.
    down = z < -0.02
    if int(down.sum()) < min_samples:
        return None

    expected = camera_height_m / (-z[down])
    ratios = expected / predicted[valid][down]
    ratios = ratios[np.isfinite(ratios) & (ratios >= 0.2) & (ratios <= 5.0)]
    if ratios.size < min_samples:
        return None
    return float(np.median(ratios))


def project_pixels(
    depth_m: np.ndarray,
    frame_bgr: np.ndarray,
    intr: tuple[float, float, float, float],
    position_xy: tuple[float, float],
    camera_height_m: float,
    heading_deg: float,
    pitch_deg: float,
    roll_deg: float,
    stride: int,
    max_depth_m: float,
) -> tuple[np.ndarray, np.ndarray]:
    """Back-project a strided pixel grid into world coordinates.

    Returns ``(points, colours)`` where points are ``N x 3`` metres and
    colours are ``N x 3`` RGB bytes.
    """
    height, width = depth_m.shape
    stride = max(1, int(stride))
    vs = np.arange(0, height, stride)
    us = np.arange(0, width, stride)
    uu, vv = np.meshgrid(us, vs)

    depth = depth_m[vv, uu]
    valid = np.isfinite(depth) & (depth > 0.05) & (depth <= max_depth_m)
    if not valid.any():
        return np.empty((0, 3)), np.empty((0, 3), dtype=np.uint8)

    u = uu[valid].astype(np.float64)
    v = vv[valid].astype(np.float64)
    d = depth[valid].astype(np.float64)

    fx, fy, cx, cy = intr
    x_cam = (u - cx) / fx * d
    y_cam = (v - cy) / fy * d
    body = np.column_stack((x_cam, d, -y_cam))

    rotation = body_to_world(heading_deg, pitch_deg, roll_deg)
    world = body @ rotation.T
    world[:, 0] += position_xy[0]
    world[:, 1] += position_xy[1]
    world[:, 2] += camera_height_m

    keep = world[:, 2] >= -0.3
    world = world[keep]
    if world.shape[0] == 0:
        return np.empty((0, 3)), np.empty((0, 3), dtype=np.uint8)
    world[:, 2] = np.maximum(world[:, 2], 0.0)

    colours = frame_bgr[vv[valid][keep], uu[valid][keep]][:, ::-1]
    return world.astype(np.float32), colours.astype(np.uint8)


def voxel_keys(points: np.ndarray, voxel_m: float) -> np.ndarray:
    """Integer voxel index for each world point."""
    step = max(1e-6, float(voxel_m))
    return np.rint(points / step).astype(np.int64)
