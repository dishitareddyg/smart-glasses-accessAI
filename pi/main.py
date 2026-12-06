"""AccessAI Pi client entrypoint.

Fetches the shared config, then runs three independent pieces:
  * camera frames pushed over the Pi websocket when a session is active,
  * sensor sampling for tilt/heading/steps/falls,
  * the GPIO22 SOS button.

A failure in any one piece is logged and the others keep running.
"""

from __future__ import annotations

import asyncio
import logging

from camera import CameraStream
from config_client import fetch_config
from sensors import Sensors
from settings import load_settings
from sos_button import SosButton
from ws_client import PiClient

log = logging.getLogger("accessai.main")

CAMERA_RETRY_S = 5.0
CAMERA_OK_CHECK_S = 10.0


async def _camera_loop(camera: CameraStream) -> None:
    while True:
        if not camera.running:
            try:
                await asyncio.to_thread(camera.start)
            except Exception as exc:
                log.warning("camera start failed: %s", exc)
        await asyncio.sleep(CAMERA_OK_CHECK_S if camera.running else CAMERA_RETRY_S)


async def _sensor_loop(sensors: Sensors, client: PiClient) -> None:
    period = 1.0 / sensors.sample_hz
    loop = asyncio.get_running_loop()
    next_at = loop.time()

    while True:
        fall = False
        try:
            fall = await asyncio.to_thread(sensors.sample)
        except Exception:
            log.exception("sensor sample failed")

        if fall:
            await client.queue_sos("fall")

        next_at += period
        now = loop.time()
        if next_at > now:
            await asyncio.sleep(next_at - now)
        else:
            next_at = now


async def run() -> None:
    try:
        settings = load_settings()
    except Exception as exc:
        log.error("%s", exc)
        raise SystemExit(1)

    log.info("device %s using %s", settings.device_id, settings.public_url)
    config = await fetch_config(settings.api_base)

    video = config["video"]
    camera = CameraStream(video)
    sensors = Sensors(config)
    client = PiClient(
        url=settings.ws_url,
        fps=float(video["fps"]),
        frame_source=camera.latest,
        state_source=sensors.snapshot,
    )

    loop = asyncio.get_running_loop()

    def on_button() -> None:
        asyncio.run_coroutine_threadsafe(client.queue_sos("button"), loop)

    button = SosButton(on_press=on_button)

    sensors.start()
    tasks: list[asyncio.Task] = [asyncio.create_task(_camera_loop(camera))]
    if sensors.usable:
        tasks.append(asyncio.create_task(_sensor_loop(sensors, client)))
    else:
        log.warning("no sensors available; camera and SOS only")

    try:
        await client.run()
    finally:
        await client.stop()
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        button.close()
        sensors.close()
        camera.close()


def main() -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    try:
        asyncio.run(run())
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
