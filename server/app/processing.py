"""M3 vision pipeline: detection, metric depth, hazards, OCR, pose and live map.

``process_frame`` runs in a worker thread (see :meth:`app.hub.Hub._drain_frames`)
and returns the per-frame detection list for dashboards.  Everything that is
user-facing is emitted through :meth:`app.hub.Hub.emit_threadsafe`:

* hazards, signs and descriptions go to the phone;
* pose and map updates go to dashboards.

Hazards are emitted as soon as detection and depth are ready.  OCR, scene
descriptions and the live map run afterwards / on a dedicated background
thread so they can never delay a hazard.
"""

from __future__ import annotations

import logging
import math
import re
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

import cv2
import numpy as np

from . import geometry, mapping
from .config import load_app_config, load_i18n
from .ml import Models, write_ply
from .protocol import now_ms
from .settings import SERVER_DIR, get_settings

log = logging.getLogger("accessai.processing")

_BUCKET_RANK = {"very_close": 0, "about_2m": 1, "far": 2}

_engine: "Engine | None" = None
_hub: Any = None
_db: Any = None


# ---------------------------------------------------------------------------
# Per-user state
# ---------------------------------------------------------------------------


@dataclass
class UserState:
    """Mutable per-user pose, cooldowns and map.  Guarded by ``lock``."""

    lock: threading.RLock = field(default_factory=threading.RLock)

    x: float = 0.0
    y: float = 0.0
    floor: int = 0
    heading_deg: float = 0.0
    north_deg: float | None = None
    room: str | None = None
    step_count: int = 0

    depth_scale: float = 1.0
    has_scale: bool = False

    hazard_last: dict[str, tuple[float, int]] = field(default_factory=dict)
    sign_last: dict[str, float] = field(default_factory=dict)

    frames: list[tuple[float, np.ndarray]] = field(default_factory=list)
    detections: list[dict[str, Any]] = field(default_factory=list)
    frame_size: tuple[int, int] = (0, 0)
    user: Any = None

    last_ocr_ts: float = 0.0
    last_desc_ts: float = 0.0
    last_description: str | None = None

    map_lock: threading.Lock = field(default_factory=threading.Lock)
    points: dict[tuple[int, int, int], tuple[float, float, float, int, int, int]] = field(
        default_factory=dict
    )
    pending: list[list[float]] = field(default_factory=list)
    markers: list[dict[str, Any]] = field(default_factory=list)
    markers_dirty: bool = False
    last_push_ts: float = 0.0


# ---------------------------------------------------------------------------
# Engine
# ---------------------------------------------------------------------------


class Engine:
    def __init__(self, config: dict[str, Any], i18n: dict[str, dict[str, Any]], settings: Any):
        self.config = config
        self.i18n = i18n
        self.settings = settings
        self.models = Models(settings)

        self.video = config["video"]
        self.camera = config["camera"]
        detect = config["detect"]
        self.detect_conf = float(detect["conf"])
        self.zone_left = float(detect["zone_left"])
        self.zone_right = float(detect["zone_right"])
        self.min_zone_overlap = float(detect["min_zone_overlap"])
        self.very_close_box_height = float(detect["very_close_box_height"])

        distance = config["distance"]
        self.very_close_m = float(distance["very_close_m"])
        self.near_m = float(distance["near_m"])

        hazards = config["hazards"]
        self.always = set(hazards["always"])
        self.very_close_only = set(hazards["very_close_only"])
        self.wheelchair_features = set(hazards["wheelchair_features"])
        self.silent = set(hazards["silent"])

        audio = config["audio"]
        self.repeat_cooldown = float(audio["repeat_cooldown_s"])
        self.description_interval = float(audio["description_interval_s"])
        self.sign_cooldown = float(audio["sign_cooldown_s"])

        ocr = config["ocr"]
        self.ocr_interval = float(ocr["interval_s"])
        self.ocr_min_conf = float(ocr["min_conf"])
        self.room_regex = re.compile(ocr["room_regex"])

        steps = config["steps"]
        self.step_length_ratio = float(steps["length_ratio"])

        mapping = config["map"]
        self.pixel_stride = int(mapping["pixel_stride"])
        self.voxel_m = float(mapping["voxel_m"])
        self.max_depth_m = float(mapping["max_depth_m"])
        self.max_points = int(mapping["max_points"])
        self.push_interval = float(mapping["push_interval_s"])
        self.marker_merge_m = float(mapping["marker_merge_m"])

        self.record_frames = bool(getattr(settings, "record_frames", False))

        self.gpu_lock = threading.Lock()
        self.states: dict[str, UserState] = {}
        self.states_lock = threading.Lock()

        self.room_markers: dict[str, dict[str, Any]] = {}
        self.floor_north: dict[int, float] = {}

        self.ready = False
        self._stop = threading.Event()
        self._worker: threading.Thread | None = None

    # -- lifecycle -----------------------------------------------------------

    def load_and_start(self) -> None:
        started = time.monotonic()
        try:
            self.models.load()
            self.models.warmup()
        except Exception:
            log.exception("model initialisation failed; running degraded")
        finally:
            self.ready = True
        log.info("M3 models ready in %.1fs", time.monotonic() - started)
        self._worker = threading.Thread(
            target=self._worker_loop, name="accessai-m3", daemon=True
        )
        self._worker.start()

    def stop(self) -> None:
        self._stop.set()
        worker = self._worker
        if worker is not None:
            worker.join(timeout=2.0)

    def state(self, user: Any) -> UserState:
        with self.states_lock:
            state = self.states.get(user.id)
            if state is None:
                state = UserState()
                self.states[user.id] = state
            state.user = user
            return state

    def set_room_map(self, data: dict[str, Any]) -> None:
        floors = data.get("floors") or []
        markers = data.get("markers") or []

        floor_of: dict[str, int] = {}
        north_of: dict[int, float] = {}
        for row in floors:
            floor_id = str(row.get("id") or "")
            number = int(row.get("floor_number") or 0)
            floor_of[floor_id] = number
            north = row.get("north_deg")
            if north is not None:
                north_of[number] = float(north)

        table: dict[str, dict[str, Any]] = {}
        for row in markers:
            name = str(row.get("name") or "").strip()
            if not name:
                continue
            entry = {
                "name": name,
                "x": float(row.get("x") or 0.0),
                "y": float(row.get("y") or 0.0),
                "floor": int(floor_of.get(str(row.get("floor_id") or ""), 0)),
            }
            table[name.upper()] = entry
            match = self.room_regex.search(name)
            if match:
                table.setdefault(match.group(0).upper(), entry)

        with self.states_lock:
            self.room_markers = table
            self.floor_north = north_of
        log.info(
            "room map loaded: %d marker(s), %d floor north setting(s)",
            len(table),
            len(north_of),
        )

    # -- frame entrypoint ----------------------------------------------------

    def process(
        self, user: Any, header: dict[str, Any], jpeg: bytes
    ) -> list[dict[str, Any]]:
        if not self.ready:
            return []

        frame = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            return []
        frame_h, frame_w = frame.shape[:2]
        if frame_h <= 0 or frame_w <= 0:
            return []

        state = self.state(user)
        with state.lock:
            height_m = max(0.5, min(3.0, user.height_cm * self.camera["eye_height_ratio"] / 100.0))
            heading = float(header.get("heading_deg") or 0.0)
            pitch = float(header.get("pitch_deg") or 0.0)
            roll = float(header.get("roll_deg") or 0.0)
            step_count = int(header.get("step_count") or 0)
            scale = max(0.5, min(2.0, state.depth_scale))

        intr = geometry.intrinsics(
            frame_w,
            frame_h,
            float(self.camera["hfov_deg"]),
            float(self.camera["vfov_deg"]),
        )

        # Detector and depth share the GPU, so serialise them.  This is the
        # work a hazard needs; everything after it can be slower.
        with self.gpu_lock:
            raw_detections = self.models.detector.detect(
                frame, jpeg, self.detect_conf
            )
            raw_depth = self.models.depth.predict(frame)

        if raw_depth is not None:
            measured = geometry.floor_scale(
                raw_depth,
                intr,
                height_m,
                heading,
                pitch,
                roll,
                self.max_depth_m,
            )
            if measured is not None:
                measured = max(0.5, min(2.0, float(measured)))
                with state.lock:
                    if state.has_scale:
                        state.depth_scale = 0.7 * state.depth_scale + 0.3 * measured
                    else:
                        state.depth_scale = measured
                        state.has_scale = True
                    scale = max(0.5, min(2.0, state.depth_scale))

        now = time.time()
        detections, candidates = self._build_detections(
            raw_detections, raw_depth, scale, frame_w, frame_h, user
        )

        # -- hazard (fast path) ---------------------------------------------
        eligible = [
            item
            for item in candidates
            if self._hazard_allowed(state, item["class"], item["bucket"], now)
        ]
        if eligible:
            pick = min(eligible, key=lambda item: item["rank"])
            with state.lock:
                state.hazard_last[pick["class"]] = (
                    now,
                    _BUCKET_RANK[pick["bucket"]],
                )
            direction = self._direction(pick["box"], frame_w)
            self._emit(
                user.id,
                {
                    "type": "hazard",
                    "ts": now_ms(),
                    "class": pick["class"],
                    "zone": "mid",
                    "bucket": pick["bucket"],
                    "text": self._hazard_text(
                        user.language, pick["class"], pick["bucket"], direction
                    ),
                    "lang": user.language,
                },
            )

        # Store the frame for the OCR/description worker before the map work.
        with state.lock:
            state.frames.append((now, frame))
            if len(state.frames) > 3:
                del state.frames[:-3]
            state.detections = detections
            state.frame_size = (frame_w, frame_h)

        if self.record_frames:
            self._record(user, header, jpeg, now)

        # -- dead reckoning --------------------------------------------------
        with state.lock:
            delta = step_count - state.step_count
            if delta > 0:
                step_len = self.step_length_ratio * height_m
                state.x, state.y = geometry.advance(
                    state.x,
                    state.y,
                    delta * step_len,
                    heading + (state.north_deg or 0.0),
                )
            state.step_count = step_count
            state.heading_deg = (heading + (state.north_deg or 0.0)) % 360.0
            pose = {
                "type": "pose",
                "ts": now_ms(),
                "user_id": user.id,
                "x": round(state.x, 3),
                "y": round(state.y, 3),
                "floor": state.floor,
                "heading_deg": round(state.heading_deg, 1),
                "room": state.room,
            }
            position = (state.x, state.y)
            current_heading = heading + (state.north_deg or 0.0)
            current_floor = state.floor
        self._emit(user.id, pose)

        # -- live map (slow path) -------------------------------------------
        if raw_depth is not None:
            scaled = raw_depth * scale
            points, colours = geometry.project_pixels(
                scaled,
                frame,
                intr,
                position,
                height_m,
                current_heading,
                pitch,
                roll,
                self.pixel_stride,
                self.max_depth_m,
            )
            self._absorb_points(state, points, colours)
            self._add_markers(
                state,
                detections,
                intr,
                position,
                height_m,
                current_heading,
                pitch,
                roll,
                current_floor,
            )
            self._maybe_push(state, user.id, now)

        return detections

    # -- detections / hazards ------------------------------------------------

    def _build_detections(
        self,
        raw_detections: list[tuple[str, float, list[float]]],
        depth: np.ndarray | None,
        scale: float,
        frame_w: int,
        frame_h: int,
        user: Any,
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        detections: list[dict[str, Any]] = []
        candidates: list[dict[str, Any]] = []
        zone_left_px = self.zone_left * frame_w
        zone_right_px = self.zone_right * frame_w

        for cls, conf, box in raw_detections:
            x1, y1, x2, y2 = (float(v) for v in box)
            box_h = max(1.0, y2 - y1)

            distance = None
            if depth is not None:
                distance = self._box_distance(depth, box, scale)
            bucket = self._bucket(distance, box_h, frame_h)

            detection = {
                "class": cls,
                "conf": round(float(conf), 3),
                "box": [round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)],
                "bucket": bucket,
                "distance_m": (
                    round(distance, 2)
                    if distance is not None
                    else round(self.max_depth_m, 2)
                ),
            }
            detections.append(detection)

            if cls in self.silent:
                continue
            hazard = cls in self.always
            if not hazard and cls in self.very_close_only and bucket == "very_close":
                hazard = True
            if (
                not hazard
                and cls in self.wheelchair_features
                and getattr(user, "user_type", "") == "handicapped"
            ):
                hazard = True
            if not hazard:
                continue
            if not self._in_middle_zone(
                x1, y1, x2, y2, zone_left_px, zone_right_px
            ):
                continue

            candidates.append(
                {
                    **detection,
                    "rank": distance if distance is not None else 1e9,
                }
            )
        return detections, candidates

    @staticmethod
    def _box_distance(
        depth: np.ndarray, box: list[float], scale: float
    ) -> float | None:
        height, width = depth.shape
        x1, y1, x2, y2 = box
        box_w = max(1.0, x2 - x1)
        box_h = max(1.0, y2 - y1)
        left = int(max(0, min(width - 1, x1 + 0.25 * box_w)))
        right = int(max(left + 1, min(width, x1 + 0.75 * box_w)))
        top = int(max(0, min(height - 1, y1 + 0.25 * box_h)))
        bottom = int(max(top + 1, min(height, y1 + 0.75 * box_h)))
        region = depth[top:bottom, left:right]
        if region.size == 0:
            return None
        values = region[np.isfinite(region) & (region > 0.05)]
        if values.size == 0:
            return None
        return float(np.median(values)) * scale

    def _bucket(self, distance: float | None, box_h: float, frame_h: int) -> str:
        if frame_h > 0 and box_h / float(frame_h) > self.very_close_box_height:
            return "very_close"
        if distance is None:
            return "far"
        if distance <= self.very_close_m:
            return "very_close"
        if distance <= self.near_m:
            return "about_2m"
        return "far"

    def _in_middle_zone(
        self,
        x1: float,
        y1: float,
        x2: float,
        y2: float,
        left_px: float,
        right_px: float,
    ) -> bool:
        box_w = max(1.0, x2 - x1)
        overlap = max(0.0, min(x2, right_px) - max(x1, left_px))
        centre = (x1 + x2) * 0.5
        return (
            overlap / box_w >= self.min_zone_overlap
            or left_px <= centre <= right_px
        )

    def _hazard_allowed(
        self, state: UserState, cls: str, bucket: str, now: float
    ) -> bool:
        with state.lock:
            last = state.hazard_last.get(cls)
        if last is None:
            return True
        last_ts, last_rank = last
        if _BUCKET_RANK[bucket] < last_rank:
            return True
        return now - last_ts >= self.repeat_cooldown

    @staticmethod
    def _direction(box: list[float], width: int) -> str:
        if width <= 0:
            return "ahead"
        centre = (box[0] + box[2]) * 0.5
        if centre < width / 3.0:
            return "left"
        if centre > 2.0 * width / 3.0:
            return "right"
        return "ahead"

    # -- localisation --------------------------------------------------------

    def _bundle(self, lang: str) -> dict[str, Any]:
        return self.i18n.get(lang) or self.i18n.get("en") or {}

    def _speech(self, lang: str, key: str, default: str = "") -> str:
        return str(self._bundle(lang).get("speech", {}).get(key, default))

    def _hazard_text(
        self, lang: str, cls: str, bucket: str, direction: str
    ) -> str:
        bundle = self._bundle(lang)
        speech = bundle.get("speech", {})
        class_name = bundle.get("classes", {}).get(cls, cls)
        direction_name = bundle.get("directions", {}).get(direction, direction)
        distance_name = bundle.get("distance", {}).get(bucket, bucket)

        if bucket == "very_close":
            template = speech.get("hazard_very_close") or speech.get("hazard") or (
                "{class} very close {direction}"
            )
        else:
            template = speech.get("hazard_warning") or speech.get("hazard") or (
                "{class} {direction}, {distance}"
            )
        return self._safe_format(
            template,
            **{
                "class": class_name,
                "direction": direction_name,
                "distance": distance_name,
            },
        )

    def _description_text(
        self,
        lang: str,
        scene_key: str,
        detections: list[dict[str, Any]],
        width: int,
    ) -> str:
        bundle = self._bundle(lang)
        scenes = bundle.get("scenes", {})
        scene = scenes.get(scene_key) or scenes.get("indoor_area") or scene_key
        class_names = bundle.get("classes", {})
        directions = bundle.get("directions", {})
        distances = bundle.get("distance", {})

        ordered = sorted(
            detections,
            key=lambda item: item.get("distance_m") or 1e9,
        )
        parts: list[str] = []
        seen: set[str] = set()
        for detection in ordered:
            cls = detection["class"]
            if cls in self.silent or cls in seen:
                continue
            seen.add(cls)
            direction = self._direction(detection["box"], width)
            parts.append(
                "{} {}, {}".format(
                    class_names.get(cls, cls),
                    directions.get(direction, direction),
                    distances.get(detection.get("bucket"), ""),
                ).strip()
            )
            if len(parts) >= 4:
                break

        template = (
            bundle.get("templates", {}).get("description")
            or "{scene}. {hazards}"
        )
        return self._safe_format(
            template, scene=scene, hazards="; ".join(parts)
        ).strip()

    @staticmethod
    def _safe_format(template: Any, **values: Any) -> str:
        try:
            return str(template).format(**values)
        except (KeyError, IndexError, ValueError):
            return str(template)

    # -- background: OCR and descriptions -----------------------------------

    def _worker_loop(self) -> None:
        while not self._stop.is_set():
            now = time.time()
            with self.states_lock:
                states = list(self.states.values())
            for state in states:
                try:
                    self._background(state, now)
                except Exception:
                    log.exception("background worker failed")
            self._stop.wait(0.2)

    def _background(self, state: UserState, now: float) -> None:
        with state.lock:
            user = state.user
            if user is None:
                return
            frames = list(state.frames)
            detections = list(state.detections)
            width = state.frame_size[0]
            if not frames:
                return
            # Stop touching a stream once the Pi has gone quiet (session
            # stopped, socket dropped, ...) so stale frames are never re-read.
            newest = max(stamp for stamp, _frame in frames)
            stale = now - newest > max(
                5.0,
                self.ocr_interval * 2.0,
                self.description_interval,
            )
            if stale:
                state.frames.clear()
                return
            do_ocr = now - state.last_ocr_ts >= self.ocr_interval
            if do_ocr:
                state.last_ocr_ts = now
            do_description = (
                bool(getattr(user, "description_enabled", False))
                and now - state.last_desc_ts >= self.description_interval
            )
            if do_description:
                state.last_desc_ts = now

        if do_ocr:
            cutoff = now - max(2.0, self.ocr_interval * 2.0)
            recent = [frame for stamp, frame in frames if stamp >= cutoff]
            frame = self._sharpest(recent or [frames[-1][1]])
            results = self.models.ocr.read(frame, self.ocr_min_conf)
            self._handle_ocr(state, user, results, now)

        if do_description:
            text = self._description_text(
                user.language, self.models.scene.predict_scene(frames[-1][1]),
                detections, width,
            )
            with state.lock:
                if text == state.last_description:
                    return
                state.last_description = text
            self._emit(
                user.id,
                {
                    "type": "description",
                    "ts": now_ms(),
                    "text": text,
                    "lang": user.language,
                },
            )

    @staticmethod
    def _sharpest(frames: list[np.ndarray]) -> np.ndarray:
        best = frames[0]
        best_score = -1.0
        for frame in frames:
            small = cv2.resize(frame, (160, 120), interpolation=cv2.INTER_AREA)
            grey = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
            score = float(cv2.Laplacian(grey, cv2.CV_64F).var())
            if score > best_score:
                best_score = score
                best = frame
        return best

    def _handle_ocr(
        self,
        state: UserState,
        user: Any,
        results: list[tuple[float, str, str]],
        now: float,
    ) -> None:
        prefix = self._speech(user.language, "sign_prefix", "Sign")
        for _conf, text, text_lang in results[:4]:
            with state.lock:
                last = state.sign_last.get(text)
                if last is not None and now - last < self.sign_cooldown:
                    continue
                state.sign_last[text] = now
                if len(state.sign_last) > 256:
                    cutoff = now - self.sign_cooldown * 4.0
                    state.sign_last = {
                        key: stamp
                        for key, stamp in state.sign_last.items()
                        if stamp >= cutoff
                    }
            self._emit(
                user.id,
                {
                    "type": "sign",
                    "ts": now_ms(),
                    "text": text,
                    "text_lang": text_lang,
                    "prefix": prefix,
                    "lang": user.language,
                },
            )

        for _conf, text, _lang in results:
            for match in self.room_regex.finditer(text):
                self._room_fix(state, user, match.group(0), int(match.group(1)))

    def _room_fix(
        self, state: UserState, user: Any, room: str, fallback_floor: int
    ) -> None:
        key = room.upper()
        with state.lock:
            marker = self.room_markers.get(key)
            if marker is not None:
                state.x = float(marker["x"])
                state.y = float(marker["y"])
            # The contract defines the floor as the first digit of the room.
            state.floor = int(fallback_floor)
            state.room = room
            north = self.floor_north.get(state.floor)
            state.north_deg = float(north) if north is not None else None
            pose = {
                "type": "pose",
                "ts": now_ms(),
                "user_id": user.id,
                "x": round(state.x, 3),
                "y": round(state.y, 3),
                "floor": state.floor,
                "heading_deg": round(state.heading_deg, 1),
                "room": state.room,
            }
            floor = state.floor
        log.info("room fix for %s: %s (floor %d)", user.id, room, floor)
        self._emit(user.id, pose)

    # -- live map ------------------------------------------------------------

    def _absorb_points(
        self, state: UserState, points: np.ndarray, colours: np.ndarray
    ) -> None:
        if points.shape[0] == 0:
            return
        keys = geometry.voxel_keys(points, self.voxel_m)
        with state.map_lock:
            if len(state.points) >= self.max_points:
                return
            for index in range(points.shape[0]):
                key = (
                    int(keys[index, 0]),
                    int(keys[index, 1]),
                    int(keys[index, 2]),
                )
                if key in state.points:
                    continue
                colour = colours[index]
                record = (
                    float(points[index, 0]),
                    float(points[index, 1]),
                    float(points[index, 2]),
                    int(colour[0]),
                    int(colour[1]),
                    int(colour[2]),
                )
                state.points[key] = record
                state.pending.append(
                    [
                        round(record[0], 3),
                        round(record[1], 3),
                        round(record[2], 3),
                        record[3],
                        record[4],
                        record[5],
                    ]
                )
                if len(state.points) >= self.max_points:
                    break

    def _add_markers(
        self,
        state: UserState,
        detections: list[dict[str, Any]],
        intr: tuple[float, float, float, float],
        position: tuple[float, float],
        height_m: float,
        heading: float,
        pitch: float,
        roll: float,
        floor: int,
    ) -> None:
        for detection in detections:
            distance = float(detection.get("distance_m") or 0.0)
            if distance <= 0.05:
                continue
            box = detection["box"]
            centre_u = (box[0] + box[2]) * 0.5
            centre_v = (box[1] + box[3]) * 0.5
            world = geometry.pixel_position(
                centre_u,
                centre_v,
                distance,
                intr,
                position,
                height_m,
                heading,
                pitch,
                roll,
            )
            cls = detection["class"]
            with state.map_lock:
                merged = False
                for marker in state.markers:
                    if marker["class"] != cls:
                        continue
                    if (
                        math.hypot(marker["x"] - world[0], marker["y"] - world[1])
                        <= self.marker_merge_m
                    ):
                        merged = True
                        break
                if merged:
                    continue
                state.markers.append(
                    {
                        "id": str(uuid.uuid4()),
                        "class": cls,
                        "x": round(float(world[0]), 3),
                        "y": round(float(world[1]), 3),
                        "z": round(float(world[2]), 3),
                        "floor": int(floor),
                    }
                )
                state.markers_dirty = True
                if len(state.markers) > 5000:
                    state.markers.pop(0)

    def _maybe_push(self, state: UserState, user_id: str, now: float) -> None:
        with state.map_lock:
            if now - state.last_push_ts < self.push_interval:
                return
            if not state.pending and not state.markers_dirty:
                return
            pending = state.pending
            state.pending = []
            markers = [dict(marker) for marker in state.markers]
            state.markers_dirty = False
            state.last_push_ts = now
        self._emit(
            user_id,
            {
                "type": "map_update",
                "ts": now_ms(),
                "user_id": user_id,
                "points": pending,
                "markers": markers,
            },
        )

    def take_map(self, user_id: str) -> tuple[np.ndarray, list[dict[str, Any]]]:
        state = self.state_by_id(user_id)
        if state is None:
            return np.empty((0, 6), dtype=np.float32), []
        with state.map_lock:
            if state.points:
                points = np.array(
                    [list(record) for record in state.points.values()],
                    dtype=np.float32,
                )
            else:
                points = np.empty((0, 6), dtype=np.float32)
            markers = [dict(marker) for marker in state.markers]
            state.points.clear()
            state.pending.clear()
            state.markers.clear()
            state.markers_dirty = False
            state.last_push_ts = 0.0
        return points, markers

    def state_by_id(self, user_id: str) -> UserState | None:
        with self.states_lock:
            return self.states.get(user_id)

    # -- helpers -------------------------------------------------------------

    def _record(
        self, user: Any, header: dict[str, Any], jpeg: bytes, now: float
    ) -> None:
        try:
            directory = SERVER_DIR / "recordings" / user.id
            directory.mkdir(parents=True, exist_ok=True)
            name = f"{int(now * 1000)}_{int(header.get('seq') or 0)}.jpg"
            (directory / name).write_bytes(jpeg)
        except Exception:
            log.debug("could not record frame", exc_info=True)

    def _emit(self, user_id: str, message: dict[str, Any]) -> None:
        hub = _hub
        if hub is None:
            return
        try:
            hub.emit_threadsafe(user_id, message)
        except Exception:
            log.debug("could not emit %r", message.get("type"), exc_info=True)


# ---------------------------------------------------------------------------
# Module-level API used by the hub and the app lifespan
# ---------------------------------------------------------------------------


def configure(
    db: Any,
    hub: Any,
    config: dict[str, Any] | None = None,
    i18n: dict[str, dict[str, Any]] | None = None,
) -> None:
    global _engine, _hub, _db
    _db = db
    _hub = hub
    _engine = Engine(
        config or load_app_config(),
        i18n or load_i18n(),
        get_settings(),
    )


async def refresh_rooms() -> None:
    engine = _engine
    db = _db
    if engine is None or db is None:
        return
    try:
        data = await db.load_room_map()
    except Exception:
        log.exception("could not load the room map")
        return
    engine.set_room_map(data or {})


async def warmup() -> None:
    """Refresh room markers, then load and warm the models off the event loop."""
    import asyncio

    await refresh_rooms()
    engine = _engine
    if engine is None:
        return
    await asyncio.to_thread(engine.load_and_start)


def shutdown() -> None:
    engine = _engine
    if engine is not None:
        engine.stop()


def process_frame(
    user: Any, header: dict[str, Any], jpeg: bytes
) -> list[dict[str, Any]]:
    engine = _engine
    if engine is None:
        return []
    try:
        return engine.process(user, header, jpeg)
    except Exception:
        log.exception("process_frame failed for user %s", getattr(user, "id", "?"))
        return []


async def submit_map(user: Any) -> dict[str, Any]:
    """Save the current point cloud as PLY, queue a submission, start a new map."""
    engine = _engine
    db = _db
    if engine is None or db is None:
        return {}

    points, markers = engine.take_map(user.id)
    stamp = int(time.time())
    path = f"{user.id}/{stamp}_{uuid.uuid4().hex[:8]}.ply"

    if points.shape[0] > 0:
        try:
            await db.upload_map(path, write_ply(points))
        except Exception:
            log.exception("could not upload PLY for user %s", user.id)
            path = ""

    payload = {
        "ply_path": path or None,
        "points": int(points.shape[0]),
        "markers": markers,
    }

    # Resolve the floor from the detected marker floor numbers so the review
    # page can show the map in context and the automatic stairs rule can run.
    floor = None
    for marker in markers:
        number = marker.get("floor")
        if not isinstance(number, int):
            continue
        try:
            floor = await db.get_floor_by_number(number)
        except Exception:
            floor = None
        if floor is not None:
            break

    submission_id = str(uuid.uuid4())
    try:
        await db.insert_submission(
            {
                "id": submission_id,
                "user_id": user.id,
                "floor_id": floor.get("id") if floor else None,
                "kind": "map",
                "payload": payload,
                "status": "pending",
            }
        )
    except Exception:
        log.exception("could not store map submission for user %s", user.id)

    try:
        await mapping.auto_stairs_zones(
            db, submission_id, floor, markers, engine.config
        )
    except Exception:
        log.exception("could not queue automatic red zones for %s", user.id)

    log.info(
        "map submitted for %s: %d point(s), %d marker(s)",
        user.id,
        points.shape[0],
        len(markers),
    )
    return payload
