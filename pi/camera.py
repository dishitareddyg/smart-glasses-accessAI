"""Picamera2 capture with the sensor's full field of view.

The camera is configured with the smallest sensor mode that still covers the
whole sensor (no cropping) and is scaled to ``video.width`` x ``video.height``.
JPEG frames come from the hardware MJPEG encoder when the Pi has one. The
newest frame is kept in memory; older frames are overwritten so a slow socket
never builds a queue.
"""

from __future__ import annotations

import io
import logging
import threading
import time
from dataclasses import dataclass
from typing import Any

log = logging.getLogger("accessai.camera")


@dataclass(frozen=True)
class Frame:
    seq: int
    ts_ms: int
    jpeg: bytes


class _LatestFrameOutput(io.BufferedIOBase):
    """FileOutput target that stores only the newest JPEG frame."""

    def __init__(self) -> None:
        super().__init__()
        self._lock = threading.Lock()
        self._frame: Frame | None = None
        self._seq = 0

    def writable(self) -> bool:
        return True

    def write(self, buffer: Any) -> int:
        data = bytes(buffer)
        with self._lock:
            self._seq += 1
            self._frame = Frame(
                seq=self._seq,
                ts_ms=int(time.time() * 1000),
                jpeg=data,
            )
        return len(data)

    def latest(self) -> Frame | None:
        with self._lock:
            return self._frame

    def reset(self) -> None:
        with self._lock:
            self._frame = None


def _crop_area(crop: Any) -> int:
    """Area of a libcamera.Rectangle or a plain (x, y, w, h) tuple."""
    if crop is None:
        return 0
    if hasattr(crop, "width") and hasattr(crop, "height"):
        return int(crop.width) * int(crop.height)
    if isinstance(crop, (tuple, list)) and len(crop) >= 4:
        return int(crop[2]) * int(crop[3])
    return 0


def _size_pair(size: Any) -> tuple[int, int]:
    if hasattr(size, "width") and hasattr(size, "height"):
        return int(size.width), int(size.height)
    return int(size[0]), int(size[1])


def _full_fov_mode(
    modes: list[dict[str, Any]], width: int, height: int, fps: float
) -> dict[str, Any]:
    """Pick the smallest full-sensor mode that is at least the output size."""
    usable: list[tuple[dict[str, Any], int]] = []
    for mode in modes:
        if not mode.get("size"):
            continue
        area = _crop_area(mode.get("crop_limits"))
        if area <= 0:
            continue
        usable.append((mode, area))

    if not usable:
        raise RuntimeError("camera reported no usable sensor modes")

    full_area = max(area for _, area in usable)
    full = [mode for mode, area in usable if area == full_area]

    big_enough = [
        mode
        for mode in full
        if _size_pair(mode["size"])[0] >= width
        and _size_pair(mode["size"])[1] >= height
        and float(mode.get("fps") or 0) >= fps
    ]
    if big_enough:
        return min(
            big_enough,
            key=lambda item: _size_pair(item["size"])[0] * _size_pair(item["size"])[1],
        )
    return max(
        full,
        key=lambda item: _size_pair(item["size"])[0] * _size_pair(item["size"])[1],
    )


def _mjpeg_bitrate(width: int, height: int, fps: float, quality: int) -> int:
    """Approximate ``jpeg_quality`` using the hardware encoder's bitrate knob."""
    q = min(max(int(quality), 1), 100) / 100.0
    bits_per_pixel = 0.15 + 2.0 * q * q
    return max(200_000, int(width * height * fps * bits_per_pixel))


class CameraStream:
    def __init__(self, video: dict[str, Any]) -> None:
        self.width = int(video["width"])
        self.height = int(video["height"])
        self.fps = float(video["fps"])
        self.quality = int(video["jpeg_quality"])

        self._output = _LatestFrameOutput()
        self._picam2 = None

    @property
    def running(self) -> bool:
        return self._picam2 is not None

    def latest(self) -> Frame | None:
        return self._output.latest()

    def start(self) -> None:
        if self._picam2 is not None:
            return

        from picamera2 import Picamera2
        from picamera2.outputs import FileOutput

        picam2 = Picamera2()
        try:
            mode = _full_fov_mode(
                picam2.sensor_modes, self.width, self.height, self.fps
            )
            mode_size = _size_pair(mode["size"])
            frame_us = int(1_000_000 / self.fps)
            config = picam2.create_video_configuration(
                main={"size": (self.width, self.height)},
                sensor={"output_size": mode_size},
                controls={"FrameDurationLimits": (frame_us, frame_us)},
            )
            picam2.configure(config)

            bitrate = _mjpeg_bitrate(
                self.width, self.height, self.fps, self.quality
            )
            self._output.reset()
            try:
                from picamera2.encoders import MJPEGEncoder

                encoder = MJPEGEncoder(bitrate=bitrate)
                encoder_name = "MJPEGEncoder (hardware)"
            except Exception:
                # No hardware encoder on this platform: fall back to software.
                from picamera2.encoders import JpegEncoder

                encoder = JpegEncoder(q=self.quality)
                encoder_name = "JpegEncoder (software)"

            picam2.start_recording(encoder, FileOutput(self._output))
        except Exception:
            try:
                picam2.close()
            except Exception:
                pass
            raise

        self._picam2 = picam2
        log.info(
            "camera started: sensor mode %sx%s, output %sx%s at %.1f fps, %s",
            mode_size[0],
            mode_size[1],
            self.width,
            self.height,
            self.fps,
            encoder_name,
        )

    def close(self) -> None:
        picam2 = self._picam2
        self._picam2 = None
        if picam2 is None:
            return
        try:
            picam2.stop_recording()
        except Exception:
            pass
        try:
            picam2.close()
        except Exception:
            pass
