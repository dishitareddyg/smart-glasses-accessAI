"""Websocket client for ``/ws/pi``.

The server owns the ``stream`` switch. Frames are only encoded and sent while
it is on; if the socket is busy or a text message is being written, the current
frame is dropped rather than queued. Reconnects use exponential backoff.
"""

from __future__ import annotations

import asyncio
import json
import logging
import struct
import time
from typing import Any, Callable
from urllib.parse import urlsplit

from websockets.asyncio.client import connect

from camera import Frame
from sensors import SensorState

log = logging.getLogger("accessai.ws")

MIN_BACKOFF_S = 1.0
MAX_BACKOFF_S = 30.0
OPEN_TIMEOUT_S = 15.0
PING_INTERVAL_S = 20.0
PING_TIMEOUT_S = 20.0
MAX_WRITE_BUFFER_BYTES = 32 * 1024


def now_ms() -> int:
    return int(time.time() * 1000)


def encode_binary(header: dict[str, Any], jpeg: bytes) -> bytes:
    raw = json.dumps(header, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    return struct.pack(">I", len(raw)) + raw + jpeg


class PiClient:
    def __init__(
        self,
        url: str,
        fps: float,
        frame_source: Callable[[], Frame | None],
        state_source: Callable[[], SensorState],
    ) -> None:
        self._url = url
        self._frame_source = frame_source
        self._state_source = state_source
        self._poll_s = max(0.005, 1.0 / (max(fps, 1.0) * 4.0))

        parts = urlsplit(url)
        self._display_url = f"{parts.scheme}://{parts.netloc}{parts.path}"

        self._ws = None
        self._send_lock = asyncio.Lock()
        self._stream_enabled = False
        self._pending_sos: str | None = None
        self._stop = asyncio.Event()

    @property
    def connected(self) -> bool:
        return self._ws is not None

    async def stop(self) -> None:
        self._stop.set()
        ws = self._ws
        if ws is not None:
            try:
                await ws.close()
            except Exception:
                pass

    async def run(self) -> None:
        delay = MIN_BACKOFF_S
        while not self._stop.is_set():
            try:
                async with connect(
                    self._url,
                    max_size=None,
                    open_timeout=OPEN_TIMEOUT_S,
                    close_timeout=5.0,
                    ping_interval=PING_INTERVAL_S,
                    ping_timeout=PING_TIMEOUT_S,
                ) as ws:
                    self._ws = ws
                    self._stream_enabled = False
                    delay = MIN_BACKOFF_S
                    if self._stop.is_set():
                        break
                    log.info("connected to %s", self._display_url)
                    await self._flush_pending_sos(ws)
                    await self._session(ws)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                if not self._stop.is_set():
                    log.warning("websocket error: %s", exc)
            finally:
                self._ws = None
                self._stream_enabled = False

            if self._stop.is_set():
                break
            log.info("reconnecting in %.1fs", delay)
            await self._sleep_unless_stopped(delay)
            delay = min(delay * 2.0, MAX_BACKOFF_S)

    async def _sleep_unless_stopped(self, delay: float) -> None:
        try:
            await asyncio.wait_for(self._stop.wait(), timeout=delay)
        except asyncio.TimeoutError:
            pass

    async def _session(self, ws) -> None:
        receive = asyncio.create_task(self._receive(ws))
        send = asyncio.create_task(self._send_frames(ws))
        done: set[asyncio.Task] = set()
        try:
            done, _pending = await asyncio.wait(
                {receive, send}, return_when=asyncio.FIRST_COMPLETED
            )
        finally:
            for task in (receive, send):
                if not task.done():
                    task.cancel()
            await asyncio.gather(receive, send, return_exceptions=True)

        for task in done:
            error = task.exception()
            if error is not None:
                raise error
        if self._stop.is_set():
            return
        raise ConnectionError("websocket closed")

    async def _receive(self, ws) -> None:
        async for message in ws:
            if isinstance(message, str):
                self._handle_text(message)

    def _handle_text(self, raw: str) -> None:
        try:
            message = json.loads(raw)
        except json.JSONDecodeError:
            log.debug("ignoring non-JSON text from server")
            return
        if not isinstance(message, dict):
            return
        if message.get("type") != "stream":
            return
        enabled = message.get("enabled")
        if not isinstance(enabled, bool):
            return
        if enabled != self._stream_enabled:
            log.info("stream %s", "enabled" if enabled else "disabled")
        self._stream_enabled = enabled

    async def _send_frames(self, ws) -> None:
        last_seq = -1
        while True:
            if not self._stream_enabled:
                await asyncio.sleep(self._poll_s)
                continue

            frame = self._frame_source()
            if frame is None or frame.seq == last_seq:
                await asyncio.sleep(self._poll_s)
                continue

            # Mark the frame as handled even when it is dropped, so a busy
            # socket always gets the newest frame instead of catching up.
            last_seq = frame.seq
            if self._send_lock.locked() or self._socket_busy(ws):
                await asyncio.sleep(self._poll_s)
                continue

            state = self._state_source()
            header = {
                "type": "frame",
                "seq": frame.seq,
                "ts": frame.ts_ms,
                "heading_deg": state.heading_deg,
                "pitch_deg": state.pitch_deg,
                "roll_deg": state.roll_deg,
                "step_count": state.step_count,
            }
            payload = encode_binary(header, frame.jpeg)
            async with self._send_lock:
                await ws.send(payload)
            await asyncio.sleep(self._poll_s)

    @staticmethod
    def _socket_busy(ws) -> bool:
        transport = getattr(ws, "transport", None)
        if transport is None:
            return False
        try:
            return transport.get_write_buffer_size() > MAX_WRITE_BUFFER_BYTES
        except Exception:
            return False

    async def _send_text(self, ws, message: dict[str, Any]) -> None:
        async with self._send_lock:
            await ws.send(json.dumps(message, separators=(",", ":"), ensure_ascii=False))

    async def _flush_pending_sos(self, ws) -> None:
        source = self._pending_sos
        if source is None:
            return
        self._pending_sos = None
        try:
            await self._send_text(
                ws,
                {"type": "sos", "ts": now_ms(), "source": source},
            )
            log.warning("queued %s SOS sent after reconnect", source)
        except Exception as exc:
            self._pending_sos = source
            log.warning("could not send queued SOS: %s", exc)

    async def queue_sos(self, source: str) -> None:
        message = {"type": "sos", "ts": now_ms(), "source": source}
        ws = self._ws
        if ws is None:
            self._pending_sos = source
            log.warning("%s SOS queued until the server reconnects", source)
            return
        try:
            await self._send_text(ws, message)
            log.warning("%s SOS sent", source)
        except Exception as exc:
            self._pending_sos = source
            log.warning("could not send %s SOS: %s", source, exc)
