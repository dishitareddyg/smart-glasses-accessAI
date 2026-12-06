# AccessAI Smart Glasses

AccessAI is an assistive smart-glasses platform for visual, mobility, and situational awareness assistance. It combines Raspberry Pi camera/sensor hardware, an Android companion app, a FastAPI AI server, Supabase storage/authentication, and a React administration/dashboard interface.

The system supports live scene description, object and hazard detection, OCR, fall alerts, SOS requests, step counting, indoor positioning data, live 3D mapping, floor-plan editing, and map-submission review.

> Deployment status: implementation and source configuration are complete for a deployment-capable prototype. Production deployment still requires real infrastructure, credentials, GPU-capable hosting, model provisioning, and end-to-end hardware testing.

## Table of Contents

- [System Overview](#system-overview)
- [Key Features](#key-features)
- [Repository Structure](#repository-structure)
- [Architecture](#architecture)
- [Technology Stack](#technology-stack)
- [Hardware Requirements](#hardware-requirements)
- [Prerequisites](#prerequisites)
- [Configuration](#configuration)
- [Local Development](#local-development)
- [Supabase Setup](#supabase-setup)
- [Server Setup](#server-setup)
- [Dashboard Setup](#dashboard-setup)
- [Android Mobile App Setup](#android-mobile-app-setup)
- [Raspberry Pi Setup](#raspberry-pi-setup)
- [Cloud/Server Deployment](#cloudserver-deployment)
- [Using the System](#using-the-system)
- [Shared Runtime Configuration](#shared-runtime-configuration)
- [Data and Security](#data-and-security)
- [Known Deployment Constraints](#known-deployment-constraints)
- [Troubleshooting](#troubleshooting)
- [Documentation](#documentation)

## System Overview

AccessAI consists of four primary applications and a shared configuration layer:

1. **Raspberry Pi smart-glasses client** — captures frames and sensor data, sends frames over a WebSocket, and sends fall/SOS events.
2. **FastAPI server** — performs pairing and authentication, runs the vision pipeline, manages sessions and WebSockets, and exposes REST APIs.
3. **Android companion app** — pairs the device, provides speech and GPS assistance, receives SOS alerts, and communicates with the server.
4. **React dashboard** — provides live monitoring, pairing, 3D maps, administration, floor-plan editing, and submission review.

Supabase stores application users, sessions, SOS events, floors, markers, zones, submissions, and private map assets. Live state is primarily transported over WebSockets.

## Key Features

### Smart-glasses and vision

- Live camera streaming to the server
- YOLO object detection
- Left, center, and right hazard-zone classification
- Metric depth estimation
- Hazard and near-object announcements
- EasyOCR text and room-number detection
- Scene/place recognition
- 3D live point-cloud mapping
- Configurable frame rate and detection thresholds

### Safety and health

- Fall detection using accelerometer signals
- Configurable fall impact/freefall thresholds and cancellation window
- SOS activation from a physical GPIO22 button
- SOS activation for detected falls
- GPS location and floor/room data attached to events
- Phone acknowledgement and cancellation flow
- Step counting through accelerometer data

### Mobile companion app

- QR-based device pairing
- Foreground/background service support
- Speech output for assistance messages
- GPS polling and socket heartbeat
- SOS confirmation and vibration feedback
- English, Hindi, and Kannada interface support
- Secure local storage of pairing/session data

### Dashboard and administration

- Supabase admin login
- Live glasses video and detections
- Connection and location/status indicators
- Three-dimensional building/floor visualization
- Floor-plan image upload
- Origin, scale, north orientation, walls, rooms, zones, and feature editing
- Approved, rejected, and pending map-submission review
- Point-cloud previews
- Maximum of three registered users

## Repository Structure

```text
.
├── config/
│   ├── app.config.json       # Shared runtime tunables
│   ├── i18n/                 # English, Hindi, and Kannada text
│   └── README.md
├── dashboard/
│   ├── src/                  # React, TypeScript, and Three.js source
│   ├── package.json
│   ├── vercel.json
│   └── README.md
├── mobile/
│   ├── src/                  # Expo/React Native application
│   ├── android/              # Native Android project
│   ├── app.json
│   ├── eas.json
│   └── README.md
├── pi/
│   ├── main.py               # Pi client entrypoint
│   ├── camera.py             # Camera capture and MJPEG handling
│   ├── sensors.py            # Sensor aggregation
│   ├── compass.py
│   ├── fall.py
│   ├── steps.py
│   ├── ws_client.py
│   ├── install.sh
│   ├── accessai-pi.service
│   └── README.md
├── server/
│   ├── app/                  # FastAPI application modules
│   ├── models/               # Local AI model files
│   ├── supabase/schema.sql
│   ├── tools/reconstruct.py  # Optional offline reconstruction
│   └── README.md
└── building_plan/
```

## Architecture

```mermaid
flowchart LR
    P[Raspberry Pi + Camera + Sensors] -->|WebSockets /ws/pi| S[FastAPI Server]
    M[Android Companion App] -->|Pairing REST + /ws/phone| S
    D[React Dashboard] -->|REST + /ws/dashboard| S
    S -->|Service-role API| U[(Supabase Postgres)]
    S -->|Private map bucket| U
    S -->|Vision / depth / OCR / mapping| AI[Local AI Models]
```

### Live WebSocket endpoints

| Endpoint | Client | Purpose |
|---|---|---|
| `/ws/pi` | Raspberry Pi | Camera frames, compass, step, and sensor data |
| `/ws/phone` | Android app | User session, GPS, SOS, and server commands |
| `/ws/dashboard` | React dashboard | Live detections, status, map, and SOS updates |

### REST API areas

- `/api/config` — shared runtime configuration
- `/api/i18n/{lang}` — localized UI strings
- `/api/pair/new` and `/api/pair` — pairing
- `/api/admin/*` — authenticated administration APIs
- `/api/map/*` — floor and map data
- `/api/admin/map/*` — floor-plan and submission management
- `/health` — server health check

## Technology Stack

### Server

- Python and FastAPI
- Uvicorn
- Pydantic Settings
- Supabase Python client
- PyTorch/CUDA
- Ultralytics YOLO
- Transformers metric-depth models
- ONNX Runtime
- EasyOCR
- OpenCV
- WebSockets

### Dashboard

- React 19
- TypeScript
- Vite
- React Router
- Supabase JS
- Three.js and React Three Fiber
- Vercel-compatible static deployment

### Android app

- Expo 58
- React Native 0.88
- Expo Camera, Location, Notifications, Speech, and Secure Store
- React Native background actions
- Native Android foreground service support

### Pi client

- Raspberry Pi OS Lite 64-bit
- Python
- Picamera2
- gpiozero/lgpio
- smbus2
- I2C sensors
- systemd

## Hardware Requirements

### Raspberry Pi

- Raspberry Pi Zero 2 W or compatible 64-bit Raspberry Pi
- Raspberry Pi-compatible CSI camera, such as OV5647 or IMX219
- QMC5883L compass on I2C bus 1
- MPU6500 motion sensor on software I2C bus 3
- Momentary SOS button on GPIO22
- Stable 5 V power supply
- Network access to the server

A Pi enclosure should keep the camera, compass, and accelerometer rigidly mounted. Compass calibration is required after mounting.

### Server/GPU

The AI server is intended to run on a CUDA-capable 6 GB-or-larger GPU because its pinned PyTorch build is CUDA 13.0 by default. The server can start without a working GPU if models degrade gracefully, but full vision performance requires GPU acceleration.

The server also needs enough RAM and disk space for model downloads, frame processing, recordings if enabled, and submitted point-cloud files.

## Prerequisites

### Development workstation

- Windows with PowerShell
- Git
- Node.js and npm
- Python 3.11 or 3.12
- Supabase project
- CUDA-compatible NVIDIA GPU for local AI server development
- Android SDK/JDK 17 for local APK builds
- A public HTTPS server URL for real Pi/mobile testing

### Production accounts/services

- Supabase project
- HTTPS hosting for the server
- Vercel or another static host for the dashboard
- Supabase admin account with role metadata
- Android test/target device

## Configuration

Create environment files from the provided `.env.example` files:

```powershell
Copy-Item server/.env.example server/.env
Copy-Item dashboard/.env.example dashboard/.env
Copy-Item mobile/.env.example mobile/.env
Copy-Item pi/.env.example pi/.env
```

Never commit real `.env` files or secrets.

### Server environment

`server/.env`:

```dotenv
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SECRET_KEY=your-service-role-secret-key
DEVICE_TOKEN=replace-with-a-long-random-device-token
PUBLIC_URL=https://your-public-server.example.com
DASHBOARD_ORIGIN=https://your-dashboard.vercel.app

ROBOFLOW_MODEL_ID=
ROBOFLOW_API_KEY=
ROBOFLOW_LOCAL_URL=http://127.0.0.1:9001

RECORD_FRAMES=false
LINGBOT_PYTHON=
LINGBOT_MODEL=
LINGBOT_HOME=
```

Important values:

- `SUPABASE_SECRET_KEY` — Supabase service-role key; bypasses RLS and must remain server-only.
- `DEVICE_TOKEN` — shared Pi authentication token.
- `PUBLIC_URL` — public HTTPS origin used by Pi and dashboard/mobile clients.
- `DASHBOARD_ORIGIN` — exact deployed dashboard origin. It controls CORS and pairing QR URLs.
- `ROBOFLOW_*` — optional local detector fallback only.
- `RECORD_FRAMES` — saves session frames under `server/recordings/` when enabled.

### Dashboard environment

`dashboard/.env`:

```dotenv
VITE_PUBLIC_URL=https://your-public-server.example.com
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=your-supabase-publishable-key
```

Leave `VITE_PUBLIC_URL` empty only for local Vite development. In that mode, Vite proxies API/WebSocket traffic to `http://localhost:8000`.

### Android environment

`mobile/.env`:

```dotenv
EXPO_PUBLIC_PUBLIC_URL=https://your-public-server.example.com
```

This value is baked into the Android JavaScript bundle. Rebuild or republish the app after changing it.

### Pi environment

`pi/.env`:

```dotenv
PUBLIC_URL=https://your-public-server.example.com
DEVICE_TOKEN=the-server-device-token
DEVICE_ID=glasses-1
```

`DEVICE_ID` must match the device identifier used during pairing. It must also be unique for every smart-glasses unit.

## Local Development

Run the server, dashboard, and optionally the mobile app in separate terminals.

### 1. Server

```powershell
cd server
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

Open `http://localhost:8000/health`.

The server loads shared configuration from `../config/app.config.json` and the i18n files. Restart the server after editing those files.

### 2. Dashboard

```powershell
cd dashboard
npm install
Copy-Item .env.example .env
npm run dev
```

The dashboard is available at the Vite URL, normally `http://localhost:5173`.

### 3. Dashboard production build

```powershell
cd dashboard
npm run build
npm run preview
```

The build command runs TypeScript checking and then creates `dashboard/dist/`.

### 4. Android app

```powershell
cd mobile
npm install
npx expo run:android
```

Use a development build rather than Expo Go. Start Metro after installing a development build:

```powershell
npm start
```

## Supabase Setup

1. Create a Supabase project.
2. Open the SQL editor.
3. Run `server/supabase/schema.sql` once.
4. Create an admin account or configure an existing account.
5. Set Supabase app metadata to:

```json
{"role":"admin"}
```

The schema:

- Creates application users, sessions, SOS events, floors, markers, zones, submissions, and floor features.
- Enables RLS on every application table.
- Adds no open RLS policies; the server uses the service-role key to bypass RLS.
- Creates the private `maps` storage bucket for floor plans and submitted PLY files.

Do not use the service-role key in the dashboard or mobile app.

## Server Setup

### Model files

Place model assets in `server/models/` before startup:

- `models/detector.pt` — preferred YOLO11n detector
- `models/object_detection/weights.pt` — alternate/fallback object detector
- `models/place_recognition/*` — place-recognition assets
- `models/scene_classification/*` — Places365 scene assets
- `models/easyocr/` — EasyOCR cache, created automatically when first downloaded

If YOLO cannot load `models/detector.pt`, configure an optional local Roboflow-compatible server or local model ID. Do not point it at a hosted Roboflow API.

Metric-depth and other Hugging Face assets may download on first startup. Pre-provision network access and disk space, or preload them onto the deployment host.

### CUDA wheel mismatch

`server/requirements.txt` pins PyTorch and torchvision to CUDA 13.0 wheels. If the target server only supports CUDA 12.x, change the pinned wheel suffix in the requirements file from `cu130` to `cu128` and then reinstall.

### Run on a network interface

```powershell
cd server
.\.venv\Scripts\uvicorn app.main:app --host 0.0.0.0 --port 8000
```

For persistent deployment, run Uvicorn under a supervisor or systemd and retain only one worker. The pairing store is in memory and is not shared across multiple Uvicorn processes.

## Dashboard Setup

```powershell
cd dashboard
npm install
npm run build
```

The generated site is in `dashboard/dist/` and can be deployed to Vercel or any SPA-compatible static host.

`dashboard/vercel.json` sets:

- Build command: `npm run build`
- Output directory: `dist`
- SPA fallback: every route serves `index.html`

Set these Vercel environment variables:

- `VITE_PUBLIC_URL`
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

Set `server.DASHBOARD_ORIGIN` to the exact dashboard URL, including `https://` and without a trailing slash.

## Android Mobile App Setup

Set `mobile/.env` to the server's public HTTPS URL, then install dependencies:

```powershell
cd mobile
npm install
npx expo prebuild --platform android
```

### Local APK build

```powershell
cd mobile
npx expo prebuild --platform android --clean
cd android
.\gradlew.bat :app:assembleRelease
```

The APK is created at:

```text
mobile/android/app/build/outputs/apk/release/app-release.apk
```

The release build uses the debug keystore and is suitable for sideloaded testing, not a production Play Store release.

### EAS build

```powershell
cd mobile
npx eas-cli@latest login
npx eas-cli@latest env:create --name EXPO_PUBLIC_PUBLIC_URL --value https://your-server.example.com --environment preview --visibility plaintext
npx eas-cli@latest build -p android --profile preview
```

The mobile app requests camera, location, notification, and foreground-service permissions while the user starts assistance.

## Raspberry Pi Setup

The Pi installer supports Raspberry Pi OS Lite 64-bit and runs the client as a systemd service.

### Wiring

| Device | Connection |
|---|---|
| Camera | OV5647/IMX219 CSI ribbon cable |
| QMC5883L | 3.3 V, GND, SDA GPIO2, SCL GPIO3; I2C address `0x0D` |
| MPU6500 | 3.3 V, GND, SDA GPIO17, SCL GPIO27; software I2C bus 3; address `0x68` |
| SOS button | GPIO22 to GND; internal pull-up |

### Installation

Copy the `pi/` directory to the Raspberry Pi, then run:

```bash
cd pi
sudo bash install.sh
sudo nano /opt/accessai/.env
sudo systemctl start accessai-pi
sudo reboot
```

The installer:

- Installs Python, camera, GPIO, and I2C packages
- Creates the `accessai` system user
- Creates `/opt/accessai` and `/var/lib/accessai`
- Configures software I2C bus 3
- Creates and enables `accessai-pi.service`
- Installs the Python virtual environment

The required first reboot activates I2C/config.txt changes.

### Compass calibration

Mount the glasses as they will be worn, then rotate the glasses slowly in all directions for at least 30 seconds:

```bash
sudo -u accessai /opt/accessai/.venv/bin/python /opt/accessai/calibrate_compass.py
sudo systemctl restart accessai-pi
```

Offsets are stored in `/var/lib/accessai/compass_offsets.json`.

If the sensor board is mounted in a different orientation, update `pi/mounting.py` and reinstall/restart the service.

### Pi operation and logs

```bash
sudo systemctl restart accessai-pi
sudo systemctl status accessai-pi
journalctl -u accessai-pi -f
```

Frames are sent only while the server enables the stream. Frames are dropped if the socket is busy; they are not queued.

## Cloud/Server Deployment

A practical deployment topology is:

1. Host FastAPI on a GPU server or GPU cloud VM.
2. Put HTTPS and WebSocket proxying in front of Uvicorn.
3. Keep Uvicorn on one worker.
4. Install/download all model files on persistent storage.
5. Deploy the dashboard to Vercel.
6. Configure the Android APK with the HTTPS server URL.
7. Configure each Pi with the same server URL and a unique device ID/token.

Recommended server environment:

- Ubuntu or Windows Server with NVIDIA drivers
- CUDA runtime compatible with the pinned PyTorch wheels
- HTTPS reverse proxy such as Caddy or nginx
- Firewall access for HTTPS and WebSocket traffic
- Sufficient storage for PyTorch, Hugging Face caches, OCR assets, recordings, and PLY submissions
- Environment variables outside the repository

Example process command:

```bash
cd server
.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Configure TLS/HTTPS at the reverse proxy or public tunnel. The dashboard, mobile app, and Pi should not use plain HTTP outside an isolated local network.

### Tailscale deployment option

The project documentation was designed around an HTTPS Tailscale Funnel URL:

- `PUBLIC_URL` and the mobile/Pi URL can point to the Funnel origin.
- Dashboard WebSocket URLs are automatically switched to `wss://`.
- `DASHBOARD_ORIGIN` must still be the separate dashboard origin.

### Before opening to users

- Run the Supabase SQL schema.
- Confirm private buckets cannot be accessed anonymously.
- Verify all three i18n bundles have matching keys.
- Test HTTPS and WebSockets through the reverse proxy.
- Test QR pairing and the three-user limit.
- Test dashboard admin login and role metadata.
- Build and distribute a test APK.
- Calibrate every physical Pi unit.
- Test fall, SOS, cancellation, and acknowledged/Sent status flows.
- Test outage behavior and reconnection.
- Back up configuration and the Supabase database.

## Using the System

### Pair a phone and glasses

1. Start the dashboard and server.
2. Open `/pair` or the dashboard pairing interface.
3. The server creates a short-lived pairing code.
4. Scan the QR with the Android app.
5. Enter the user details and matching `DEVICE_ID`.
6. The server creates the user and a unique pairing token.
7. The phone and dashboard begin receiving live state.

Pairing codes expire after the configured TTL, currently five minutes by default.

### Normal operation

1. Start the Pi service.
2. Start the Android companion app and assistance session.
3. The app maintains a phone WebSocket and foreground service.
4. The Pi streams camera and sensor data.
5. The server produces detections, hazards, speech events, and map updates.
6. The dashboard shows live video and map information.

### SOS

A fall or GPIO button event creates an SOS event. The phone receives an SOS alert and the server/cancellation window allows an appropriate cancellation flow. The dashboard and database receive event status updates.

### Floor-plan workflow

1. An admin opens `/admin/map`.
2. Upload a floor-plan image.
3. Set building/floor metadata, origin, scale, and north orientation.
4. Mark walls, rooms, red zones, stairs, ramps, elevators, and features.
5. Save the manual map.
6. Review submitted point-cloud maps under `/admin/review`.
7. Approve or reject submissions and pending zones.

## Shared Runtime Configuration

`config/app.config.json` is the single source of tunables for server, dashboard, mobile, and Pi behavior.

Examples include:

- Camera dimensions and FPS
- Detection confidence and object zones
- Near/very-close distance thresholds
- Hazard lists
- Speech cooldown and description intervals
- OCR interval and room-number regex
- Fall and step thresholds
- Live point-cloud limits and push interval
- Stairs/step-free red-zone rules
- Pairing expiration
- Mobile GPS, heartbeat, reconnection, speech, and SOS settings

Restart the server after changing `app.config.json`; clients fetch it at startup or reconnect.

Language files are in:

- `config/i18n/en.json`
- `config/i18n/hi.json`
- `config/i18n/kn.json`

## Data and Security

- Supabase application tables use RLS and deliberately expose no public policies.
- The server service-role key is the only key allowed to access application tables directly.
- Registration tokens are stored only as SHA-256 hashes.
- Pairing codes are short-lived and stored in memory on the server.
- `DEVICE_TOKEN` authenticates the Pi device connection.
- Admin REST routes require a Supabase access token with `app_metadata.role = "admin"`.
- Floor-plan and PLY assets use the private `maps` bucket.
- The mobile app does not store the service-role key.
- Dashboard login should be restricted to approved administrator accounts.

For production use:

- Rotate Supabase and device credentials during provisioning.
- Use separate per-device tokens if expanding beyond the prototype.
- Add persistent Redis/database-backed pairing state before horizontal scaling.
- Add rate limits, audit logs, HTTPS certificate monitoring, and API request limits.
- Encrypt backups and restrict storage/log access.
- Keep frame recording disabled unless it is explicitly authorized and disclosed.

## Known Deployment Constraints

- **One server worker only:** pairing state is in-memory.
- **GPU-dependent:** the vision pipeline uses CUDA/PyTorch and several local models.
- **Hardware calibration required:** compass and mounting constants vary by unit.
- **HTTPS required for real remote clients:** raw HTTP is intended only for local development.
- **No automated test suite is included:** end-to-end testing must use real or mocked hardware and Supabase environments.
- **No Docker/container manifest is included:** server deployment must provision its Python/CUDA environment manually.
- **M7 offline reconstruction is optional:** it requires LingBot-Map and a separate Python environment.
- **Mobile URL is compile-time configuration:** changing `EXPO_PUBLIC_PUBLIC_URL` requires rebuilding the APK.
- **Supabase setup is manual:** the schema must be run once before the server is used.
- **Maximum three registered users:** enforced by `/api/pair`.
- **Map reconstruction alignment is limited:** LingBot coordinates are not aligned to AccessAI world metres.

## Troubleshooting

### Server exits because settings are missing

Verify `server/.env` exists and contains:

- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY`
- `DEVICE_TOKEN`
- `PUBLIC_URL`
- `DASHBOARD_ORIGIN`

### Dashboard cannot call the server

Check:

- `VITE_PUBLIC_URL` points to the public server origin
- `DASHBOARD_ORIGIN` exactly matches the dashboard origin
- CORS and reverse-proxy WebSocket settings are correct
- the server health endpoint is accessible

### Mobile app cannot connect

Check:

- `EXPO_PUBLIC_PUBLIC_URL` was set before building
- the app is using the correct APK/development build
- the server is reachable from the phone network
- HTTPS certificates are valid

### Pi cannot connect

Check:

```bash
sudo nano /opt/accessai/.env
sudo systemctl restart accessai-pi
journalctl -u accessai-pi -f
```

Confirm `PUBLIC_URL`, `DEVICE_TOKEN`, and `DEVICE_ID`.

### I2C or camera not detected

- Reboot after installation.
- Check `/boot/firmware/config.txt` or `/boot/config.txt` overlays.
- Run `i2cdetect -y 1` for bus 1.
- Ensure the user belongs to `i2c`, `gpio`, and `video` groups.
- Recheck the CSI ribbon cable and camera slot.

### CUDA/PyTorch mismatch

- Confirm NVIDIA drivers support the installed CUDA build.
- Pin requirements to the CUDA version supported by the server.
- Recreate the virtual environment after changing PyTorch dependencies.

### Supabase permission or private image errors

- Confirm `SUPABASE_SECRET_KEY` is the service-role key.
- Run the complete SQL schema.
- Confirm the `maps` bucket exists and is private.
- Confirm RLS remains enabled and no accidental public policies are added.

### APK build reports Ninja path-length errors on Windows

Enable Windows long paths and update the Android SDK CMake Ninja executable to version 1.12 or newer. Avoid subst drives and directory junctions for the project path.

## Documentation

- [Shared configuration](config/README.md)
- [Server](server/README.md)
- [Dashboard](dashboard/README.md)
- [Android app](mobile/README.md)
- [Raspberry Pi](pi/README.md)
- [Supabase schema](server/supabase/schema.sql)
