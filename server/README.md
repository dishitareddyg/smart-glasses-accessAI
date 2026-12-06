# AccessAI server

FastAPI + Supabase server. Serves the shared config and i18n, pairing, three
websockets (`/ws/pi`, `/ws/phone`, `/ws/dashboard`), sessions, SOS, the M3
vision pipeline (detection, metric depth, hazards, OCR, pose and live mapping),
and the M6 floor-plan editor/review API.

## Setup

```powershell
cd server
python -m venv .venv

# Installs the pinned CUDA build of PyTorch via the extra index in
# requirements.txt; GPU acceleration is required for M3.
.\.venv\Scripts\pip install -r requirements.txt
copy .env.example .env      # then fill in the values
```

The CUDA wheels are pinned to `cu130` in `requirements.txt`; if the machine's
driver only supports CUDA 12.x, change `cu130` to `cu128` there.

Download the detector to `models/detector.pt` (YOLO11n). The pipeline also
accepts `models/object_detection/weights.pt`. Scene files live at
`models/places365_resnet18.onnx` + `models/places365_categories.txt` (or under
`models/scene_classification/`). EasyOCR downloads its readers into
`models/easyocr/` on first run; the depth model is fetched from Hugging Face
once by `transformers`.

Run `supabase/schema.sql` once in the Supabase SQL editor. It creates the
tables, enables RLS with no policies, and adds the private `maps` bucket.

## Run

```powershell
.\.venv\Scripts\uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Clients use `PUBLIC_URL` (an HTTPS Tailscale Funnel URL) and switch to `wss`
for sockets. `DASHBOARD_ORIGIN` is the only CORS origin allowed. Pairing QR
codes point at `DASHBOARD_ORIGIN/pair?code=...`, because the phone scans the QR
shown on the dashboard and opens that phone-facing page.

## M3 pipeline

- `app/processing.py` loads every model once, warms it up in a background
  startup task, and runs `process_frame` for each Pi frame. Hazards are emitted
  before OCR, descriptions and map work; OCR/descriptions run on their own
  thread.
- GPU work (detector + depth) is serialised with a lock and kept fp16 so the
  6 GB card stays comfortable. Scene classification runs on the CPU with ONNX
  Runtime and EasyOCR runs on the CPU.
- The live map is back-projected from scaled depth, voxel-downsampled, capped at
  `map.max_points`, and pushed to dashboards every `map.push_interval_s`.
- `submit_map` uploads the point cloud as a PLY to the private `maps` bucket,
  queues a `submissions` row, and resets the map.
- Room fixes come from `room_markers`/`floors` (loaded at startup); the first
  digit of a matching room number is its floor.

## M6 map editor and review

- `app/mapping.py` converts floor-plan pixels to world metres using
  `origin_px`, `scale_m_per_px` and `north_deg`, computes polygon centroids and
  parses the submitted PLY for previews.
- `app/map_routes.py` exposes read-only viewer routes under `/api/map` (floor
  list/detail and the authenticated floor image) and admin routes under
  `/api/admin/map` (image upload, editor save, zone approve/reject, submission
  list/approve/reject/points).
- Floor plans are stored at `floor_plans/{building}/{floor}.{ext}` in the
  existing private `maps` bucket, with the image size kept on the `floors` row.
- Editor saves replace `room_markers`, `floor_features` and only
  `source='manual'` zones. Auto zones stay pending for review.
- When a submission contains a `stairs` marker with no ramp or working elevator
  within `zones.stairs_without_stepfree_radius_m`, `submit_map` inserts a
  `pending` `source='auto'` red zone. Approving a submission merges its markers
  into `floor_markers`; the PLY stays in the bucket for later viewing.
- New tables: `floor_features` and `floor_markers`. `floors`, `submissions` and
  `zones` gained the M6 columns listed in `supabase/schema.sql`.
- If ultralytics cannot load a local detector, set `ROBOFLOW_MODEL_ID` and use
  the local `inference` package, or set `ROBOFLOW_LOCAL_URL` to a local
  inference server. The hosted cloud API is never called. (`inference` has its
  own conflicting pins, so a separate venv or `ROBOFLOW_LOCAL_URL` is safer.)
- `RECORD_FRAMES=true` writes session frames to `server/recordings/`.

## M7 offline reconstruction

`tools/reconstruct.py` runs LingBot-Map in its own virtualenv on a folder under
`server/recordings/`, writes a downsampled PLY and attaches it to a submission.
Stop the live server first (the tool refuses to run while port 8000 is open).
Set `LINGBOT_PYTHON`, `LINGBOT_MODEL` and optional `LINGBOT_HOME` in
`server/.env`; tunables are under `reconstruct` in `config/app.config.json`.

```powershell
python server/tools/reconstruct.py <user-folder> --submission <submission-id>
```

It uses `--offload_to_cpu` and `--num_scale_frames 2`. On out-of-memory it
reports the failure and leaves the submission unchanged. LingBot's coordinate
frame is not re-aligned to AccessAI's world metres; the review preview
auto-fits the cloud, so markers may not line up with it.

## Notes

- Max 3 registered users. Registration tokens are stored only as SHA-256 hashes.
- Admin REST routes under `/api/admin` require a Supabase access token whose
  `app_metadata.role` is `"admin"`.
- The in-memory pairing store assumes a single uvicorn worker.
