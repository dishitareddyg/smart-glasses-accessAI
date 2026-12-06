"""Physical mounting of the sensors on the glasses.

Change these constants if the boards are rotated or mounted upside down.

Canonical body frame used by the code:

    +x = right
    +y = forward (the direction the wearer looks)
    +z = up

Each tuple says which raw sensor axis supplies a canonical axis, and the sign
to apply. For example ``("y", "x", "z")`` with signs ``(1, -1, 1)`` means the
raw Y axis is the body X axis, raw X is body Y but inverted, raw Z is body Z.

MPU6500 accelerometer (software I2C bus 3, address 0x68).
"""

from __future__ import annotations

MPU6500_ACCEL_AXES: tuple[str, str, str] = ("x", "y", "z")
MPU6500_ACCEL_SIGNS: tuple[int, int, int] = (1, 1, 1)

# QMC5883L magnetometer (I2C bus 1, address 0x0D).
QMC5883L_AXES: tuple[str, str, str] = ("x", "y", "z")
QMC5883L_SIGNS: tuple[int, int, int] = (1, 1, 1)


def apply_mounting(
    x: float,
    y: float,
    z: float,
    axes: tuple[str, str, str],
    signs: tuple[int, int, int],
) -> tuple[float, float, float]:
    """Reorder and sign raw axes into the canonical body frame."""
    raw = {"x": x, "y": y, "z": z}
    return tuple(sign * raw[axis] for axis, sign in zip(axes, signs))  # type: ignore[return-value]
