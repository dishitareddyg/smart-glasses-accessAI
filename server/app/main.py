"""AccessAI server entrypoint.

Run with:
    uvicorn app.main:app --host 0.0.0.0 --port 8000
"""

from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import load_app_config, load_i18n
from .db import Database
from .hub import Hub
from .map_routes import admin_map_router, viewer_router
from .pairing import PairingStore
from . import processing
from .routes import admin_router, router
from .settings import get_settings
from .websockets import router as ws_router

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
log = logging.getLogger("accessai")


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    config = load_app_config()
    i18n = load_i18n()  # validates and caches the three bundles

    db = Database(settings.supabase_url, settings.supabase_secret_key)
    hub = Hub(db, config)
    hub.bind_loop(asyncio.get_running_loop())
    processing.configure(db, hub, config=config, i18n=i18n)

    app.state.settings = settings
    app.state.config = config
    app.state.db = db
    app.state.hub = hub
    app.state.processing = processing
    app.state.pairing = PairingStore(ttl_s=int(config["pairing_ttl_s"]))

    try:
        await asyncio.wait_for(hub.load(), timeout=15)
    except asyncio.TimeoutError:
        log.warning("timed out loading users at startup; continuing")
    except Exception:
        log.exception(
            "could not load users at startup; pairing/admin routes will retry"
        )

    # Model loading takes a while and must not delay the HTTP server or the
    # room-map query, so it runs as a background task.
    warmup_task = asyncio.create_task(processing.warmup(), name="m3-warmup")
    app.state.warmup_task = warmup_task

    log.info("AccessAI server ready")
    try:
        yield
    finally:
        warmup_task.cancel()
        processing.shutdown()
        await asyncio.gather(warmup_task, return_exceptions=True)
        await hub.shutdown()
        log.info("AccessAI server stopped")


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="AccessAI Server", version="0.1.0", lifespan=lifespan)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=[settings.dashboard_origin.rstrip("/")],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(router)
    app.include_router(admin_router)
    app.include_router(viewer_router)
    app.include_router(admin_map_router)
    app.include_router(ws_router)

    @app.get("/health")
    async def health() -> dict:
        return {"status": "ok"}

    return app


app = create_app()
