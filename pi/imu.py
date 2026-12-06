"""MPU6500 accelerometer on software I2C bus 3.

The chip is configured for +/-8 g, matching ``fall.impact_g`` with plenty of
headroom. Only the accelerometer is used; the gyroscope is left off.
"""

from __future__ import annotations

import logging
import struct
import time

from smbus2 import SMBus

from mounting import MPU6500_ACCEL_AXES, MPU6500_ACCEL_SIGNS, apply_mounting

log = logging.getLogger("accessai.imu")

BUS = 3
ADDRESS = 0x68

PWR_MGMT_1 = 0x6B
ACCEL_CONFIG = 0x1C
ACCEL_CONFIG2 = 0x1D
ACCEL_XOUT_H = 0x3B
WHO_AM_I = 0x75

AFS_8G = 0x10  # AFS_SEL = 2
DLPF_44HZ = 0x03
LSB_PER_G = 4096.0  # +/-8 g range


class MPU6500:
    def __init__(
        self, bus: int = BUS, address: int = ADDRESS, bus_factory=SMBus
    ) -> None:
        self._address = address
        self._bus = bus_factory(bus)
        self._configure()

    def _configure(self) -> None:
        self._bus.write_byte_data(self._address, PWR_MGMT_1, 0x00)
        time.sleep(0.05)
        self._bus.write_byte_data(self._address, ACCEL_CONFIG, AFS_8G)
        self._bus.write_byte_data(self._address, ACCEL_CONFIG2, DLPF_44HZ)
        time.sleep(0.01)

        try:
            who = self._bus.read_byte_data(self._address, WHO_AM_I)
        except OSError:
            who = None
        if who not in (0x70, 0x71):
            # Clones often report a different ID; keep going but leave a hint.
            log.warning("unexpected MPU6500 WHO_AM_I 0x%02X", who or 0)

    def read_accel_g(self) -> tuple[float, float, float]:
        data = self._bus.read_i2c_block_data(self._address, ACCEL_XOUT_H, 6)
        ax, ay, az = struct.unpack(">hhh", bytes(data))
        return apply_mounting(
            ax / LSB_PER_G,
            ay / LSB_PER_G,
            az / LSB_PER_G,
            MPU6500_ACCEL_AXES,
            MPU6500_ACCEL_SIGNS,
        )

    def close(self) -> None:
        try:
            self._bus.close()
        except Exception:
            pass
