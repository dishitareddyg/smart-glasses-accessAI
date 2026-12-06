#!/usr/bin/env python3
"""Compass hard-iron calibration.

Rotate the glasses slowly through all orientations for 30 seconds. The
midpoint of each axis's min/max is saved to /var/lib/accessai/compass_offsets.json
and used by the service on its next start.
"""

from __future__ import annotations

import logging
import math
import sys
import time

from compass import OFFSETS_PATH, QMC5883L, save_offsets

DURATION_S = 30.0
SAMPLE_HZ = 50.0
MIN_SAMPLES = 100


def main() -> int:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )

    try:
        compass = QMC5883L(offsets_path=None)
    except Exception as exc:
        print(f"Cannot open the QMC5883L: {exc}", file=sys.stderr)
        print("Check the wiring and that I2C bus 1 is enabled.", file=sys.stderr)
        return 1

    minimum = [math.inf, math.inf, math.inf]
    maximum = [-math.inf, -math.inf, -math.inf]
    samples = 0
    started = time.monotonic()
    last_report = -1

    print(f"Rotate the glasses slowly in all directions for {DURATION_S:.0f} seconds...")
    try:
        while True:
            elapsed = time.monotonic() - started
            if elapsed >= DURATION_S:
                break

            try:
                values = compass.read_raw()
            except OSError as exc:
                print(f"read failed: {exc}", file=sys.stderr)
                time.sleep(1.0 / SAMPLE_HZ)
                continue

            for index, value in enumerate(values):
                minimum[index] = min(minimum[index], value)
                maximum[index] = max(maximum[index], value)
            samples += 1

            whole = int(elapsed)
            if whole != last_report and whole % 5 == 0:
                print(f"  {whole:2d}s / {DURATION_S:.0f}s")
                last_report = whole

            time.sleep(1.0 / SAMPLE_HZ)
    except KeyboardInterrupt:
        print("Calibration cancelled; offsets not saved.")
        return 1
    finally:
        compass.close()

    if samples < MIN_SAMPLES:
        print(f"Only {samples} samples collected; offsets not saved.", file=sys.stderr)
        return 1

    offsets = tuple((low + high) / 2.0 for low, high in zip(minimum, maximum))
    try:
        save_offsets(offsets, OFFSETS_PATH)
    except OSError as exc:
        print(f"Could not save offsets to {OFFSETS_PATH}: {exc}", file=sys.stderr)
        return 1

    print("Calibration complete.")
    print(
        "  offsets: "
        f"x={offsets[0]:.1f} y={offsets[1]:.1f} z={offsets[2]:.1f}"
    )
    print(
        "  ranges:  "
        f"x={maximum[0] - minimum[0]:.0f} "
        f"y={maximum[1] - minimum[1]:.0f} "
        f"z={maximum[2] - minimum[2]:.0f}"
    )
    print(f"Saved to {OFFSETS_PATH}. Restart accessai-pi to use it.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
