# Config

Shared runtime configuration for the whole project. The server loads these files
at startup and serves them at `GET /api/config` and `GET /api/i18n/{lang}`.

- `app.config.json` — all tunables (video, detector, distance, hazards, audio,
  OCR, fall, steps, map, zones, pairing TTL).
- `i18n/en.json`, `i18n/hi.json`, `i18n/kn.json` — every user-facing string for
  the phone, dashboard and speech. All three files have identical keys.

Edit a file, restart the server, and every client picks up the change.
