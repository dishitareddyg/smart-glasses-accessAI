"""Pedometer using the accelerometer magnitude.

The Pi only sends the step count; stride length and map projection belong to
the server/dashboard. A peak above ``steps.threshold_g`` counts once, with at
least ``steps.min_gap_s`` between steps.
"""

from __future__ import annotations

import math


class StepCounter:
    # Fraction of the threshold the signal must fall back below before another
    # step can be counted. Keeps a single peak from counting twice.
    RESET_RATIO = 0.9

    def __init__(self, threshold_g: float, min_gap_s: float) -> None:
        self.threshold_g = float(threshold_g)
        self.min_gap_s = float(min_gap_s)

        self.count = 0
        self._last_step_at: float | None = None
        self._armed = True

    def update(self, accel_g: tuple[float, float, float], now: float) -> int:
        magnitude = math.sqrt(sum(value * value for value in accel_g))

        if not self._armed:
            if magnitude < self.threshold_g * self.RESET_RATIO:
                self._armed = True
            return self.count

        if magnitude < self.threshold_g:
            return self.count

        if (
            self._last_step_at is not None
            and now - self._last_step_at < self.min_gap_s
        ):
            return self.count

        self.count += 1
        self._last_step_at = now
        self._armed = False
        return self.count
