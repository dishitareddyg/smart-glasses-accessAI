"""QMC5883L magnetometer on I2C bus 1, address 0x0D.

Hard-iron offsets are written by ``calibrate_compass.py`` to
``/var/lib/accessai/compass_offsets.json``. Missing or unreadable offsets are
not fatal: heading still works, just with the raw bias.
"""

from __future__ import annotations

import json
import logging
import math
import struct
import time
from pathlib import Path

from smbus2 import SMBus

from mounting import QMC5883L_AXES, QMC5883L_SIGNS, apply_mounting

log = logging.getLogger("accessai.compass")

BUS = 1
ADDRESS = 0x0D
OFFSETS_PATH = Path("/var/lib/accessai/compass_offsets.json")

CONTROL1 = 0x09
CONTROL2 = 0x0A
SET_RESET = 0x0B
DATA_START = 0x00
CHIP_ID = 0x0D

# OSR 512, +/-8 G, 200 Hz, continuous mode.
CONTROL1_VALUE = 0x1D
SOFT_RESET = 0x80
SET_RESET_VALUE = 0x01


def load_offsets(path: Path = OFFSETS_PATH) -> tuple[float, float, float]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return (
            float(data["x"]),
            float(data["y"]),
            float(data["z"]),
        )
    except FileNotFoundError:
        log.info("no compass offsets at %s; using raw values", path)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        log.warning("could not read compass offsets from %s: %s", path, exc)
    return (0.0, 0.0, 0.0)


def save_offsets(
    offsets: tuple[float, float, float], path: Path = OFFSETS_PATH
) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {"x": offsets[0], "y": offsets[1], "z": offsets[2]}
    path.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    log.info("saved compass offsets to %s", path)


def tilt_compensated_heading(
    mx: float, my: float, mz: float, pitch_deg: float, roll_deg: float
) -> float:
    """Heading in degrees, 0 = magnetic north, clockwise positive.

    ``pitch_deg`` is positive when looking down; ``roll_deg`` is positive when
    the right side of the glasses is down. The device frame is x right, y
    forward, z up.
    """
    pitch = math.radians(pitch_deg)
    roll = math.radians(roll_deg)
    sin_p, cos_p = math.sin(pitch), math.cos(pitch)
    sin_r, cos_r = math.sin(roll), math.cos(roll)

    # Rotate the magnetometer vector into a level frame, then take the angle
    # between the forward axis and magnetic north.
    horizontal_x = mx * cos_r + mz * sin_r
    horizontal_y = (
        -mx * sin_p * sin_r + my * cos_p + mz * sin_p * cos_r
    )
    heading = math.degrees(math.atan2(-horizontal_x, horizontal_y))
    return heading % 360.0


class QMC5883L:
    def __init__(
        self,
        bus: int = BUS,
        address: int = ADDRESS,
        offsets_path: Path | None = OFFSETS_PATH,
        bus_factory=SMBus,
    ) -> None:
        self._address = address
        self._bus = bus_factory(bus)
        if offsets_path is None:
            self._offsets = (0.0, 0.0, 0.0)
        else:
            self._offsets = load_offsets(offsets_path)
        self._configure()

    def _configure(self) -> None:
        try:
            self._bus.write_byte_data(self._address, CONTROL2, SOFT_RESET)
            time.sleep(0.01)
        except OSError:
            # Some clones ignore the soft reset; configuration below is what
            # actually matters.
            pass
        self._bus.write_byte_data(self._address, SET_RESET, SET_RESET_VALUE)
        self._bus.write_byte_data(self._address, CONTROL1, CONTROL1_VALUE)
        time.sleep(0.01)

        try:
            chip = self._bus.read_byte_data(self._address, CHIP_ID)
        except OSError:
            chip = None
        if chip not in (0xFF, None):
            log.warning("unexpected QMC5883L chip ID 0x%02X", chip)

    def read_raw(self) -> tuple[int, int, int]:
        data = self._bus.read_i2c_block_data(self._address, DATA_START, 6)
        mx, my, mz = struct.unpack("<hhh", bytes(data))
        return mx, my, mz

    def read(self) -> tuple[float, float, float]:
        mx, my, mz = self.read_raw()
        ox, oy, oz = self._offsets
        return apply_mounting(
            mx - ox,
            my - oy,
            mz - oz,
            QMC5883L_AXES,
            QMC5883L_SIGNS,
        )

    def close(self) -> None:
        try:
            self._bus.close()
        except Exception:
            pass
