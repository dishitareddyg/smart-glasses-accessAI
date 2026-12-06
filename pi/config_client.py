"""Fetch the shared config from the server, retrying forever.

The server serves ``config/app.config.json`` at ``GET /api/config``. The Pi
never keeps a second copy of the tunables.
"""

from __future__ import annotations

import asyncio
import json
import logging
import urllib.request
from typing import Any

log = logging.getLogger("accessai.config")

REQUEST_TIMEOUT_S = 10.0
MIN_RETRY_S = 1.0
MAX_RETRY_S = 30.0

REQUIRED = {
    "video": ("fps", "width", "height", "jpeg_quality"),
    "fall": ("sample_hz", "impact_g", "freefall_g", "window_s", "cooldown_s"),
    "steps": ("threshold_g", "min_gap_s"),
}


def _fetch_json(url: str) -> dict[str, Any]:
    request = urllib.request.Request(
        url,
        headers={"Accept": "application/json", "User-Agent": "AccessAI-Pi/0.1"},
    )
    with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_S) as response:
        payload = json.load(response)
    if not isinstance(payload, dict):
        raise ValueError("config response is not a JSON object")
    return payload


def _validate(config: dict[str, Any]) -> None:
    for section, keys in REQUIRED.items():
        values = config.get(section)
        if not isinstance(values, dict):
            raise ValueError(f"config is missing section {section!r}")
        for key in keys:
            if key not in values:
                raise ValueError(f"config is missing {section}.{key}")
            value = values[key]
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise ValueError(f"config.{section}.{key} must be a number")

    if float(config["video"]["fps"]) <= 0:
        raise ValueError("config.video.fps must be positive")
    if int(config["video"]["width"]) <= 0 or int(config["video"]["height"]) <= 0:
        raise ValueError("config.video.width and height must be positive")
    if int(config["video"]["width"]) % 2 or int(config["video"]["height"]) % 2:
        raise ValueError("config.video.width and height must be even")
    if float(config["fall"]["sample_hz"]) <= 0:
        raise ValueError("config.fall.sample_hz must be positive")

    fall = config["fall"]
    if float(fall["freefall_g"]) <= 0:
        raise ValueError("config.fall.freefall_g must be positive")
    if float(fall["impact_g"]) <= float(fall["freefall_g"]):
        raise ValueError("config.fall.impact_g must be above freefall_g")
    if float(fall["window_s"]) <= 0 or float(fall["cooldown_s"]) < 0:
        raise ValueError("config.fall window_s must be positive and cooldown_s non-negative")

    steps = config["steps"]
    if float(steps["threshold_g"]) <= 0 or float(steps["min_gap_s"]) < 0:
        raise ValueError("config.steps values must be positive")


async def fetch_config(api_base: str) -> dict[str, Any]:
    """Return the validated config, or keep retrying until it is available."""
    url = f"{api_base.rstrip('/')}/api/config"
    delay = MIN_RETRY_S

    while True:
        try:
            config = await asyncio.to_thread(_fetch_json, url)
            _validate(config)
            log.info("loaded config from %s", url)
            return config
        except Exception as exc:
            log.warning("could not load config from %s: %s", url, exc)
        await asyncio.sleep(delay)
        delay = min(delay * 2, MAX_RETRY_S)
