"""Sensor sampling loop: tilt, heading, steps and falls.

Called at ``fall.sample_hz``. Any sensor that fails is logged and disabled;
the other sensor, the camera and SOS keep working.
"""

from __future__ import annotations

import logging
import math
import time
from dataclasses import dataclass
from typing import Any

from compass import QMC5883L, tilt_compensated_heading
from fall import FallDetector
from imu import MPU6500
from steps import StepCounter

log = logging.getLogger("accessai.sensors")

TILT_CUTOFF_HZ = 2.0
MAX_CONSECUTIVE_FAILURES = 25
WARN_INTERVAL_S = 30.0


@dataclass(frozen=True)
class SensorState:
    heading_deg: float = 0.0
    pitch_deg: float = 0.0
    roll_deg: float = 0.0
    step_count: int = 0


def _tilt_degrees(accel_g: tuple[float, float, float]) -> tuple[float, float]:
    """Return (pitch, roll); pitch is positive looking down."""
    ax, ay, az = accel_g
    pitch = math.degrees(math.atan2(-ay, math.hypot(ax, az)))
    roll = math.degrees(math.atan2(-ax, az))
    return pitch, roll


class Sensors:
    def __init__(self, config: dict[str, Any]) -> None:
        fall_cfg = config["fall"]
        steps_cfg = config["steps"]

        self.sample_hz = float(fall_cfg["sample_hz"])
        self._fall = FallDetector(
            impact_g=float(fall_cfg["impact_g"]),
            freefall_g=float(fall_cfg["freefall_g"]),
            window_s=float(fall_cfg["window_s"]),
            cooldown_s=float(fall_cfg["cooldown_s"]),
        )
        self._steps = StepCounter(
            threshold_g=float(steps_cfg["threshold_g"]),
            min_gap_s=float(steps_cfg["min_gap_s"]),
        )

        self._imu: MPU6500 | None = None
        self._compass: QMC5883L | None = None
        self._imu_failures = 0
        self._compass_failures = 0
        self._last_warn: dict[str, float] = {}

        self._pitch = 0.0
        self._roll = 0.0
        self._tilt_ready = False
        self._last_tilt_at = 0.0
        self._heading = 0.0
        self._state = SensorState()

    @property
    def usable(self) -> bool:
        return self._imu is not None or self._compass is not None

    def snapshot(self) -> SensorState:
        return self._state

    def start(self) -> None:
        try:
            self._imu = MPU6500()
            log.info("MPU6500 ready")
        except Exception as exc:
            log.warning("MPU6500 unavailable: %s", exc)

        try:
            self._compass = QMC5883L()
            log.info("QMC5883L ready")
        except Exception as exc:
            log.warning("QMC5883L unavailable: %s", exc)

        if not self.usable:
            log.warning(
                "no sensors available; continuing without tilt, steps or fall detection"
            )

    def _warn(self, name: str, exc: Exception) -> None:
        now = time.monotonic()
        last = self._last_warn.get(name, 0.0)
        if now - last >= WARN_INTERVAL_S:
            log.warning("%s read failed: %s", name, exc)
            self._last_warn[name] = now

    def _disable(self, name: str, sensor: Any) -> None:
        log.warning("%s failed repeatedly; disabling it until restart", name)
        try:
            sensor.close()
        except Exception:
            pass

    def _smooth_tilt(self, pitch: float, roll: float, now: float) -> None:
        if not self._tilt_ready:
            self._pitch = pitch
            self._roll = roll
            self._tilt_ready = True
            self._last_tilt_at = now
            return

        dt = max(0.001, min(now - self._last_tilt_at, 0.5))
        alpha = 1.0 - math.exp(-2.0 * math.pi * TILT_CUTOFF_HZ * dt)
        self._pitch += alpha * (pitch - self._pitch)
        self._roll += alpha * (roll - self._roll)
        self._last_tilt_at = now

    def sample(self) -> bool:
        """Read the sensors once. Returns True when a fall is detected."""
        now = time.monotonic()
        accel: tuple[float, float, float] | None = None
        fall = False

        if self._imu is not None:
            try:
                accel = self._imu.read_accel_g()
                self._imu_failures = 0
            except Exception as exc:
                self._imu_failures += 1
                self._warn("MPU6500", exc)
                if self._imu_failures >= MAX_CONSECUTIVE_FAILURES:
                    self._disable("MPU6500", self._imu)
                    self._imu = None

        if accel is not None:
            pitch, roll = _tilt_degrees(accel)
            self._smooth_tilt(pitch, roll, now)
            self._steps.update(accel, now)
            fall = self._fall.update(accel, now)

        if self._compass is not None:
            try:
                mx, my, mz = self._compass.read()
                self._heading = tilt_compensated_heading(
                    mx, my, mz, self._pitch, self._roll
                )
                self._compass_failures = 0
            except Exception as exc:
                self._compass_failures += 1
                self._warn("QMC5883L", exc)
                if self._compass_failures >= MAX_CONSECUTIVE_FAILURES:
                    self._disable("QMC5883L", self._compass)
                    self._compass = None

        self._state = SensorState(
            heading_deg=self._heading % 360.0,
            pitch_deg=self._pitch,
            roll_deg=self._roll,
            step_count=self._steps.count,
        )
        return fall

    def close(self) -> None:
        for sensor in (self._imu, self._compass):
            if sensor is not None:
                try:
                    sensor.close()
                except Exception:
                    pass
        self._imu = None
        self._compass = None
