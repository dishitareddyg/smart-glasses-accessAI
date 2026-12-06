"""Lazy wrappers around the M3 vision models.

Nothing heavy is imported at module load.  :class:`Models` imports torch,
ultralytics, transformers, onnxruntime and easyocr once, on first use, so the
rest of the server stays importable without the GPU stack.
"""

from __future__ import annotations

import logging
import threading
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from .settings import SERVER_DIR

log = logging.getLogger("accessai.ml")

MODELS_DIR = SERVER_DIR / "models"

CLASSES = frozenset(
    {
        "window",
        "wall",
        "person",
        "bench",
        "railing",
        "chair",
        "door",
        "pillar",
        "stairs",
        "cubicle",
        "computer",
        "building",
        "white_board",
        "elevator",
        "smart_board",
        "stage",
        "podium",
        "ramp",
        "sofa",
        "wheelchair",
    }
)

ALIASES = {
    "whiteboard": "white_board",
    "white_board": "white_board",
    "smartboard": "smart_board",
    "smart_board": "smart_board",
    "wheel_chair": "wheelchair",
    "wheel-chair": "wheelchair",
    "stair": "stairs",
    "staircase": "stairs",
    "stairway": "stairs",
    "couch": "sofa",
    "column": "pillar",
    "monitor": "computer",
    "pc": "computer",
    "blackboard": "white_board",
    "chalkboard": "white_board",
}

_SCENE_RULES = (
    ("elevator", "elevator_lobby"),
    ("staircase", "staircase"),
    ("stair", "staircase"),
    ("computer_room", "computer_room"),
    ("computer_lab", "computer_room"),
    ("server_room", "computer_room"),
    ("lecture", "lecture_room"),
    ("auditorium", "lecture_room"),
    ("amphitheater", "lecture_room"),
    ("classroom", "classroom"),
    ("library", "library"),
    ("reading_room", "library"),
    ("cafeteria", "cafeteria"),
    ("canteen", "cafeteria"),
    ("dining", "cafeteria"),
    ("food_court", "cafeteria"),
    ("corridor", "corridor"),
    ("hallway", "corridor"),
    ("conference", "office"),
    ("office", "office"),
    ("cubicle", "office"),
    ("lobby", "lobby"),
    ("waiting_room", "lobby"),
    ("entrance", "lobby"),
)

_warned_names: set[str] = set()
_warn_lock = threading.Lock()


def normalize_class(name: Any) -> str:
    """Lowercase, underscore and alias a detector class name."""
    text = str(name or "").strip().lower()
    text = text.replace("-", "_").replace(" ", "_")
    text = "_".join(part for part in text.split("_") if part)
    text = ALIASES.get(text, text)
    if text not in CLASSES:
        with _warn_lock:
            if text not in _warned_names:
                _warned_names.add(text)
                log.warning("detector class %r is not in the configured 20", text)
    return text


def classify_scene(label: str) -> str:
    """Map a Places365 label (e.g. ``/c/classroom``) to an i18n scene key."""
    token = str(label or "").strip().lower().rsplit("/", 1)[-1]
    token = token.replace(" ", "_")
    for needle, scene in _SCENE_RULES:
        if needle in token:
            return scene
    return "indoor_area"


def _first_existing(paths: list[Path]) -> Path | None:
    for path in paths:
        if path.is_file():
            return path
    return None


def _read_places365(path: Path) -> dict[int, str]:
    categories: dict[int, str] = {}
    for index, line in enumerate(path.read_text(encoding="utf-8").splitlines()):
        line = line.strip()
        if not line:
            continue
        label, _, raw_index = line.rpartition(" ")
        if not label:
            label, raw_index = line, str(index)
        try:
            number = int(raw_index)
        except ValueError:
            label, number = line, len(categories)
        categories[number] = label.rsplit("/", 1)[-1].replace("_", " ")
    return categories


class Detector:
    """YOLO11n through ultralytics, with a local Roboflow fallback."""

    def __init__(self, settings: Any) -> None:
        self._settings = settings
        self._model = None
        self._mode = "none"
        self._names: dict[int, str] = {}
        self._device = "cpu"
        self._half = False
        self._http_url: str | None = None

    @property
    def ready(self) -> bool:
        return self._mode != "none"

    def load(self) -> None:
        path = _first_existing(
            [
                MODELS_DIR / "detector.pt",
                MODELS_DIR / "object_detection" / "weights.pt",
            ]
        )
        if path is not None:
            try:
                import torch
                from ultralytics import YOLO

                self._device = "0" if torch.cuda.is_available() else "cpu"
                self._half = self._device != "cpu"
                self._model = YOLO(str(path))
                self._names = {
                    int(key): normalize_class(value)
                    for key, value in dict(self._model.names).items()
                }
                self._mode = "ultralytics"
                log.info("detector loaded from %s on %s", path, self._device)
                return
            except Exception:
                log.exception("ultralytics could not load the detector; trying Roboflow")

        self._load_roboflow()

    def _load_roboflow(self) -> None:
        model_id = getattr(self._settings, "roboflow_model_id", "") or ""
        api_key = getattr(self._settings, "roboflow_api_key", "") or ""
        if not model_id:
            log.error(
                "no detector: place a YOLO model at models/detector.pt or set "
                "ROBOFLOW_MODEL_ID"
            )
            return
        try:
            from inference import get_model

            kwargs = {"api_key": api_key} if api_key else {}
            self._model = get_model(model_id=model_id, **kwargs)
            self._mode = "roboflow"
            log.info("detector loaded through the local Roboflow package: %s", model_id)
            return
        except Exception:
            log.warning("Roboflow package unavailable; trying a local server")

        local_url = getattr(self._settings, "roboflow_local_url", "") or ""
        if local_url.startswith(("http://127.0.0.1", "http://localhost")):
            self._http_url = local_url.rstrip("/")
            self._mode = "roboflow_http"
            log.info("detector using local Roboflow server at %s", self._http_url)
        else:
            log.error(
                "no detector backend; set ROBOFLOW_LOCAL_URL to a local "
                "inference server or install the inference package"
            )

    def warmup(self) -> None:
        self.detect(np.zeros((480, 640, 3), dtype=np.uint8), None, 0.5)

    def detect(
        self,
        frame_bgr: np.ndarray,
        jpeg: bytes | None,
        conf: float,
    ) -> list[tuple[str, float, list[float]]]:
        height, width = frame_bgr.shape[:2]
        if self._mode == "ultralytics":
            return self._detect_ultralytics(frame_bgr, conf, width, height)
        if self._mode == "roboflow":
            return self._detect_roboflow(frame_bgr, conf, width, height)
        if self._mode == "roboflow_http":
            return self._detect_http(frame_bgr, jpeg, conf, width, height)
        return []

    def _detect_ultralytics(
        self, frame_bgr: np.ndarray, conf: float, width: int, height: int
    ) -> list[tuple[str, float, list[float]]]:
        kwargs: dict[str, Any] = {
            "conf": float(conf),
            "imgsz": 640,
            "verbose": False,
            "device": self._device,
            "max_det": 100,
        }
        if self._half:
            kwargs["half"] = True
        results = self._model.predict(frame_bgr, **kwargs)
        result = results[0]
        boxes = getattr(result, "boxes", None)
        if boxes is None or len(boxes) == 0:
            return []
        xyxy = boxes.xyxy.detach().cpu().numpy()
        confs = boxes.conf.detach().cpu().numpy()
        classes = boxes.cls.detach().cpu().numpy().astype(int)
        names = self._names or {
            int(key): normalize_class(value)
            for key, value in dict(getattr(result, "names", {}) or {}).items()
        }

        found: list[tuple[str, float, list[float]]] = []
        for box, score, cls_id in zip(xyxy, confs, classes):
            name = names.get(int(cls_id), str(cls_id))
            cls = normalize_class(name)
            x1 = max(0.0, min(float(box[0]), width - 1.0))
            y1 = max(0.0, min(float(box[1]), height - 1.0))
            x2 = max(x1 + 1.0, min(float(box[2]), float(width)))
            y2 = max(y1 + 1.0, min(float(box[3]), float(height)))
            found.append((cls, float(score), [x1, y1, x2, y2]))
        return found

    def _detect_roboflow(
        self, frame_bgr: np.ndarray, conf: float, width: int, height: int
    ) -> list[tuple[str, float, list[float]]]:
        try:
            result = self._model.infer(frame_bgr, confidence=float(conf))
        except Exception:
            log.exception("Roboflow detector inference failed")
            return []
        if isinstance(result, list):
            result = result[0] if result else None
        predictions = getattr(result, "predictions", None)
        if predictions is None and isinstance(result, dict):
            predictions = result.get("predictions", [])
        found: list[tuple[str, float, list[float]]] = []
        for item in predictions or []:
            get = item.get if isinstance(item, dict) else lambda key, d=None: getattr(
                item, key, d
            )
            cx, cy = float(get("x", 0.0)), float(get("y", 0.0))
            bw, bh = float(get("width", 0.0)), float(get("height", 0.0))
            name = get("class_name", get("class", ""))
            x1, y1 = cx - bw / 2.0, cy - bh / 2.0
            x2, y2 = cx + bw / 2.0, cy + bh / 2.0
            found.append(
                (
                    normalize_class(name),
                    float(get("confidence", 0.0)),
                    [
                        max(0.0, x1),
                        max(0.0, y1),
                        min(float(width), max(x1 + 1.0, x2)),
                        min(float(height), max(y1 + 1.0, y2)),
                    ],
                )
            )
        return found

    def _detect_http(
        self,
        frame_bgr: np.ndarray,
        jpeg: bytes | None,
        conf: float,
        width: int,
        height: int,
    ) -> list[tuple[str, float, list[float]]]:
        import requests

        if jpeg is None:
            ok, encoded = cv2.imencode(".jpg", frame_bgr)
            if not ok:
                return []
            jpeg = encoded.tobytes()
        try:
            response = requests.post(
                f"{self._http_url}/infer/object_detection",
                params={
                    "model_id": self._settings.roboflow_model_id,
                    "confidence": float(conf),
                },
                files={"file": ("frame.jpg", jpeg, "image/jpeg")},
                timeout=15,
            )
            response.raise_for_status()
            payload = response.json()
        except Exception:
            log.exception("local Roboflow detector request failed")
            return []
        found: list[tuple[str, float, list[float]]] = []
        for item in payload.get("predictions", []):
            cx, cy = float(item.get("x", 0.0)), float(item.get("y", 0.0))
            bw, bh = float(item.get("width", 0.0)), float(item.get("height", 0.0))
            x1, y1 = cx - bw / 2.0, cy - bh / 2.0
            x2, y2 = cx + bw / 2.0, cy + bh / 2.0
            found.append(
                (
                    normalize_class(item.get("class", "")),
                    float(item.get("confidence", 0.0)),
                    [
                        max(0.0, x1),
                        max(0.0, y1),
                        min(float(width), max(x1 + 1.0, x2)),
                        min(float(height), max(y1 + 1.0, y2)),
                    ],
                )
            )
        return found


class DepthEstimator:
    """Depth Anything V2 metric-indoor small, fp16 on CUDA."""

    MODEL_ID = "depth-anything/Depth-Anything-V2-Metric-Indoor-Small-hf"

    def __init__(self) -> None:
        self._torch = None
        self._processor = None
        self._model = None
        self._device = "cpu"
        self._dtype = None
        self.ready = False

    def load(self) -> None:
        import torch
        from transformers import AutoImageProcessor, AutoModelForDepthEstimation

        self._torch = torch
        self._device = "cuda" if torch.cuda.is_available() else "cpu"
        self._dtype = torch.float16 if self._device == "cuda" else torch.float32
        self._processor = AutoImageProcessor.from_pretrained(self.MODEL_ID)
        try:
            self._model = AutoModelForDepthEstimation.from_pretrained(
                self.MODEL_ID, dtype=self._dtype
            )
        except TypeError:
            self._model = AutoModelForDepthEstimation.from_pretrained(
                self.MODEL_ID, torch_dtype=self._dtype
            )
        self._model.to(self._device).eval()
        self.ready = True
        log.info("depth model loaded on %s (%s)", self._device, self._dtype)

    def warmup(self) -> None:
        self.predict(np.zeros((480, 640, 3), dtype=np.uint8))

    def predict(self, frame_bgr: np.ndarray) -> np.ndarray | None:
        if not self.ready:
            return None
        try:
            return self._predict(frame_bgr)
        except Exception as exc:
            if self._device == "cuda" and "out of memory" in str(exc).lower():
                log.warning("depth model ran out of memory; moving it to CPU")
                self._torch.cuda.empty_cache()
                self._device = "cpu"
                self._dtype = self._torch.float32
                self._model.to(self._device)
                try:
                    return self._predict(frame_bgr)
                except Exception:
                    log.exception("depth inference failed on CPU")
                    return None
            log.exception("depth inference failed")
            return None

    def _predict(self, frame_bgr: np.ndarray) -> np.ndarray:
        from PIL import Image

        torch = self._torch
        rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
        inputs = self._processor(
            images=Image.fromarray(rgb), return_tensors="pt"
        )
        moved: dict[str, Any] = {}
        for key, value in inputs.items():
            value = value.to(self._device)
            if value.is_floating_point():
                value = value.to(self._dtype)
            moved[key] = value
        with torch.inference_mode():
            outputs = self._model(**moved)
            depth = outputs.predicted_depth
            depth = torch.nn.functional.interpolate(
                depth.unsqueeze(1),
                size=frame_bgr.shape[:2],
                mode="bicubic",
                align_corners=False,
            )
        result = depth[0, 0].float().cpu().numpy()
        result = np.nan_to_num(result, nan=0.0, posinf=0.0, neginf=0.0)
        return np.maximum(result, 0.0)


class SceneClassifier:
    """Places365 ResNet18 through ONNX Runtime on the CPU."""

    def __init__(self) -> None:
        self._session = None
        self._input = ""
        self._categories: dict[int, str] = {}
        self.ready = False

    def load(self) -> None:
        import onnxruntime as ort

        model_path = _first_existing(
            [
                MODELS_DIR / "places365_resnet18.onnx",
                MODELS_DIR / "scene_classification" / "places365_resnet18.onnx",
            ]
        )
        categories_path = _first_existing(
            [
                MODELS_DIR / "places365_categories.txt",
                MODELS_DIR / "scene_classification" / "places365_categories.txt",
            ]
        )
        if model_path is None or categories_path is None:
            log.error("Places365 ONNX model or categories file is missing")
            return
        options = ort.SessionOptions()
        options.intra_op_num_threads = 2
        options.inter_op_num_threads = 1
        self._session = ort.InferenceSession(
            str(model_path),
            sess_options=options,
            providers=["CPUExecutionProvider"],
        )
        self._input = self._session.get_inputs()[0].name
        self._categories = _read_places365(categories_path)
        self.ready = True
        log.info("scene classifier loaded (%d categories)", len(self._categories))

    def warmup(self) -> None:
        self.predict_scene(np.zeros((480, 640, 3), dtype=np.uint8))

    def predict_scene(self, frame_bgr: np.ndarray) -> str:
        if not self.ready:
            return "indoor_area"
        try:
            blob = self._preprocess(frame_bgr)
            logits = self._session.run(None, {self._input: blob})[0][0]
            index = int(np.argmax(logits))
            return classify_scene(self._categories.get(index, ""))
        except Exception:
            log.exception("scene classification failed")
            return "indoor_area"

    @staticmethod
    def _preprocess(frame_bgr: np.ndarray) -> np.ndarray:
        height, width = frame_bgr.shape[:2]
        scale = 256.0 / max(1, min(height, width))
        resized = cv2.resize(
            frame_bgr,
            (int(round(width * scale)), int(round(height * scale))),
            interpolation=cv2.INTER_AREA,
        )
        new_h, new_w = resized.shape[:2]
        top = max(0, (new_h - 224) // 2)
        left = max(0, (new_w - 224) // 2)
        crop = resized[top : top + 224, left : left + 224]
        rgb = cv2.cvtColor(crop, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
        mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
        std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
        rgb = (rgb - mean) / std
        return np.transpose(rgb, (2, 0, 1))[None].astype(np.float32)


class OcrEngine:
    """Two EasyOCR readers: English+Hindi and English+Kannada."""

    def __init__(self) -> None:
        self._readers: list[Any] = []
        self.ready = False

    def load(self) -> None:
        import easyocr

        storage = MODELS_DIR / "easyocr"
        storage.mkdir(parents=True, exist_ok=True)
        self._readers = [
            easyocr.Reader(
                ["en", "hi"],
                gpu=False,
                model_storage_directory=str(storage),
                user_network_directory=str(storage),
                verbose=False,
            ),
            easyocr.Reader(
                ["en", "kn"],
                gpu=False,
                model_storage_directory=str(storage),
                user_network_directory=str(storage),
                verbose=False,
            ),
        ]
        self.ready = True
        log.info("EasyOCR readers loaded (en+hi, en+kn)")

    def warmup(self) -> None:
        self.read(np.zeros((240, 320, 3), dtype=np.uint8), 0.5)

    def read(
        self, frame_bgr: np.ndarray, min_conf: float
    ) -> list[tuple[float, str, str]]:
        if not self.ready:
            return []
        found: list[tuple[float, str, str]] = []
        for reader in self._readers:
            try:
                results = reader.readtext(frame_bgr, detail=1, paragraph=False)
            except Exception:
                log.exception("OCR reader failed")
                continue
            for _box, text, confidence in results:
                text = str(text).strip()
                if not text or float(confidence) < float(min_conf):
                    continue
                found.append((float(confidence), text, detect_script(text)))
        found.sort(key=lambda item: item[0], reverse=True)
        unique: list[tuple[float, str, str]] = []
        seen: set[str] = set()
        for item in found:
            if item[1] in seen:
                continue
            seen.add(item[1])
            unique.append(item)
        return unique


def detect_script(text: str) -> str:
    for char in text:
        code = ord(char)
        if 0x0C80 <= code <= 0x0CFF:
            return "kn"
        if 0x0900 <= code <= 0x097F:
            return "hi"
    return "en"


class Models:
    """One instance of every model, loaded once per process."""

    def __init__(self, settings: Any) -> None:
        self.detector = Detector(settings)
        self.depth = DepthEstimator()
        self.scene = SceneClassifier()
        self.ocr = OcrEngine()

    def load(self) -> None:
        for name, component in (
            ("detector", self.detector),
            ("depth", self.depth),
            ("scene", self.scene),
            ("ocr", self.ocr),
        ):
            started = time.monotonic()
            try:
                component.load()
                log.info("%s loaded in %.1fs", name, time.monotonic() - started)
            except Exception:
                log.exception("%s failed to load; continuing without it", name)

    def warmup(self) -> None:
        for name, component in (
            ("detector", self.detector),
            ("depth", self.depth),
            ("scene", self.scene),
            ("ocr", self.ocr),
        ):
            started = time.monotonic()
            try:
                component.warmup()
                log.info("%s warmup %.0f ms", name, (time.monotonic() - started) * 1000)
            except Exception:
                log.exception("%s warmup failed", name)


def write_ply(points: np.ndarray) -> bytes:
    """Binary little-endian PLY for a ``N x 6`` array of x,y,z,r,g,b."""
    points = np.asarray(points)
    count = int(points.shape[0])
    header = (
        "ply\n"
        "format binary_little_endian 1.0\n"
        f"element vertex {count}\n"
        "property float x\n"
        "property float y\n"
        "property float z\n"
        "property uchar red\n"
        "property uchar green\n"
        "property uchar blue\n"
        "end_header\n"
    ).encode("ascii")

    vertices = np.empty(
        count,
        dtype=[
            ("x", "<f4"),
            ("y", "<f4"),
            ("z", "<f4"),
            ("red", "u1"),
            ("green", "u1"),
            ("blue", "u1"),
        ],
    )
    if count:
        vertices["x"] = points[:, 0]
        vertices["y"] = points[:, 1]
        vertices["z"] = points[:, 2]
        colours = np.clip(points[:, 3:6], 0, 255).astype(np.uint8)
        vertices["red"] = colours[:, 0]
        vertices["green"] = colours[:, 1]
        vertices["blue"] = colours[:, 2]
    return header + vertices.tobytes()


__all__ = [
    "CLASSES",
    "Detector",
    "DepthEstimator",
    "Models",
    "OcrEngine",
    "SceneClassifier",
    "classify_scene",
    "detect_script",
    "normalize_class",
    "write_ply",
]
