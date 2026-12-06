"""Environment-backed settings.

Secrets and deployment-specific values live in ``server/.env`` (never committed).
Everything else is in ``config/app.config.json``.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

SERVER_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = SERVER_DIR.parent
CONFIG_DIR = ROOT_DIR / "config"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=SERVER_DIR / ".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    supabase_url: str
    supabase_secret_key: str
    device_token: str
    public_url: str
    dashboard_origin: str

    # Optional M3 detector fallback (only used when ultralytics cannot load a
    # local detector.pt).  Point ROBOFLOW_LOCAL_URL at a local inference
    # server; the hosted cloud API is never used.
    roboflow_model_id: str = ""
    roboflow_api_key: str = ""
    roboflow_local_url: str = ""
    record_frames: bool = False

    @property
    def public_base(self) -> str:
        return self.public_url.rstrip("/")


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
