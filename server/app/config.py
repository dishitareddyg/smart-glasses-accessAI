"""Loads the shared JSON config once at startup.

The server is the single source of truth: clients fetch ``/api/config`` and
``/api/i18n/{lang}``. Editing a file only takes effect after a restart.
"""

from __future__ import annotations

import json
import logging
from functools import lru_cache
from pathlib import Path
from typing import Any

from .settings import CONFIG_DIR

log = logging.getLogger("accessai.config")

LANGUAGES = ("en", "hi", "kn")


def _read_json(path: Path) -> Any:
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


@lru_cache(maxsize=1)
def load_app_config() -> dict[str, Any]:
    return _read_json(CONFIG_DIR / "app.config.json")


@lru_cache(maxsize=1)
def load_i18n() -> dict[str, dict[str, Any]]:
    bundles = {
        lang: _read_json(CONFIG_DIR / "i18n" / f"{lang}.json")
        for lang in LANGUAGES
    }
    _warn_on_key_mismatch(bundles)
    return bundles


def _flatten_keys(value: Any, prefix: str = "") -> set[str]:
    keys: set[str] = set()
    if not isinstance(value, dict):
        return keys
    for key, child in value.items():
        path = f"{prefix}.{key}" if prefix else key
        if isinstance(child, dict):
            keys |= _flatten_keys(child, path)
        else:
            keys.add(path)
    return keys


def _warn_on_key_mismatch(bundles: dict[str, dict[str, Any]]) -> None:
    expected = _flatten_keys(bundles["en"])
    for lang, bundle in bundles.items():
        found = _flatten_keys(bundle)
        missing = sorted(expected - found)
        extra = sorted(found - expected)
        if missing or extra:
            log.warning(
                "i18n %s key mismatch (missing=%s extra=%s)", lang, missing, extra
            )
