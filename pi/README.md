# AccessAI Pi client

Python client for the Raspberry Pi Zero 2 W. It streams JPEG frames with tilt,
heading and step data over `/ws/pi`, detects falls, and sends SOS messages from
the GPIO22 button or a fall.

## Wiring

| Device | Connection |
| --- | --- |
| Camera (OV5647 / IMX219) | CSI camera ribbon |
| QMC5883L | 3.3 V, GND, SDA GPIO2, SCL GPIO3 (I2C bus 1, address `0x0D`) |
| MPU6500 | 3.3 V, GND, SDA GPIO17, SCL GPIO27 (software I2C bus 3, address `0x68`) |
| SOS button | GPIO22 to GND (internal pull-up) |

The installer adds `dtoverlay=i2c-gpio,bus=3,i2c_gpio_sda=17,i2c_gpio_scl=27`
to `config.txt` and enables bus 1.

## Install

Copy this `pi/` folder to the Pi, then:

```bash
cd pi
sudo bash install.sh
sudo nano /opt/accessai/.env
sudo systemctl start accessai-pi
```

`/opt/accessai/.env` is the only local configuration:

```dotenv
PUBLIC_URL=https://your-machine.your-tailnet.ts.net
DEVICE_TOKEN=the-server-device-token
DEVICE_ID=glasses-1
```

`DEVICE_ID` must match the device ID used when pairing. The Pi fetches
`GET /api/config` from `PUBLIC_URL` at startup, retrying until it succeeds.
After changing `config/app.config.json` on the server, restart the server and
then `sudo systemctl restart accessai-pi`.

Reboot once after the first install so the software I2C overlay is active.

## Compass calibration

Rotate the glasses slowly in all directions for 30 seconds:

```bash
sudo -u accessai /opt/accessai/.venv/bin/python /opt/accessai/calibrate_compass.py
sudo systemctl restart accessai-pi
```

Offsets are saved to `/var/lib/accessai/compass_offsets.json`.

## Operation

- Frames are captured at `video.fps` from the smallest sensor mode that keeps
  the full field of view, then scaled to `video.width` x `video.height`. The
  hardware MJPEG encoder is driven by a bitrate derived from
  `video.jpeg_quality`; if hardware encoding is unavailable, the software JPEG
  encoder uses the quality directly.
- Frames are sent only while the server has the stream enabled. A busy socket
  drops the current frame; it never queues.
- Sensors are sampled at `fall.sample_hz`. A failed sensor logs a warning and
  is disabled; camera, the other sensor and SOS keep running.
- A fall sends `{"type":"sos","source":"fall"}`; the phone gets the server's
  `fall.cancel_s` window to cancel it. The button sends `source:"button"`.
- Axis order and signs are in `mounting.py`. Change the constants there if the
  boards sit differently on the glasses, reinstall, and restart.

Logs:

```bash
journalctl -u accessai-pi -f
```
