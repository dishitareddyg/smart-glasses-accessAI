"""Simple impact/free-fall detector for the MPU6500.

A hard impact above ``fall.impact_g`` is a fall by itself. The detector also
tracks free fall below ``fall.freefall_g`` so an impact that follows it within
``fall.window_s`` is recognised as the same event. ``fall.cooldown_s`` stops a
single tumble from sending repeated SOS alerts.
"""

from __future__ import annotations

import logging
import math

log = logging.getLogger("accessai.fall")


class FallDetector:
    def __init__(
        self,
        impact_g: float,
        freefall_g: float,
        window_s: float,
        cooldown_s: float,
    ) -> None:
        self.impact_g = float(impact_g)
        self.freefall_g = float(freefall_g)
        self.window_s = float(window_s)
        self.cooldown_s = float(cooldown_s)

        self._freefall_at: float | None = None
        self._cooldown_until = 0.0

    def update(self, accel_g: tuple[float, float, float], now: float) -> bool:
        magnitude = math.sqrt(sum(value * value for value in accel_g))

        if now < self._cooldown_until:
            return False

        if magnitude < self.freefall_g:
            self._freefall_at = now
            return False

        if self._freefall_at is not None:
            if now - self._freefall_at > self.window_s:
                self._freefall_at = None

        if magnitude <= self.impact_g:
            return False

        if self._freefall_at is not None:
            log.debug("free fall followed by impact (%.2f g)", magnitude)

        self._freefall_at = None
        self._cooldown_until = now + self.cooldown_s
        log.warning("fall detected: impact %.2f g", magnitude)
        return True
