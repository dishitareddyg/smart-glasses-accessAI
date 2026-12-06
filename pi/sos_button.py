"""SOS push button on GPIO22 to GND, using the internal pull-up.

gpiozero debounces the contact. A missing button (or a non-Pi development
machine) only logs a warning, so the rest of the client keeps running.
"""

from __future__ import annotations

import logging
from typing import Callable

log = logging.getLogger("accessai.button")

SOS_PIN = 22
BOUNCE_TIME_S = 0.05


class SosButton:
    def __init__(
        self,
        on_press: Callable[[], None],
        pin: int = SOS_PIN,
        bounce_time: float = BOUNCE_TIME_S,
    ) -> None:
        self._button = None
        try:
            from gpiozero import Button

            self._button = Button(
                pin,
                pull_up=True,
                bounce_time=bounce_time,
                active_state=False,
            )
            self._button.when_pressed = on_press
            log.info("SOS button ready on GPIO%d", pin)
        except Exception as exc:
            log.warning("SOS button unavailable on GPIO%d: %s", pin, exc)

    def close(self) -> None:
        if self._button is None:
            return
        try:
            self._button.close()
        except Exception:
            pass
