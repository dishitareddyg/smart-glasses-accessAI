# AccessAI dashboard

React + Vite + TypeScript dashboard (M4–M6) for the AccessAI smart glasses. It
shows live glasses video with detection boxes and 20/60/20 zones, connection
badges, GPS/floor/room/heading, an incremental three.js point cloud with labelled
markers, SOS alerts, the phone-pairing QR pages, the interactive 3D building map,
and the admin floor-plan editor/review pages.

Supabase is used only for admin email/password login. All live data comes from
the server websocket (`/ws/dashboard`).

## Setup

```powershell
cd dashboard
npm install
copy .env.example .env      # then fill in the values
npm run dev
```

Environment variables (Vercel project settings for deployment):

```dotenv
VITE_PUBLIC_URL=https://your-machine.your-tailnet.ts.net
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=your-supabase-publishable-key
```

Leave `VITE_PUBLIC_URL` empty for local development; Vite proxies `/api` and
`/ws` to `http://localhost:8000`.

## Build and deploy

```powershell
npm run build
```

Deploy the `dashboard/` folder to Vercel and set the three environment
variables. `vercel.json` rewrites client-side routes to `index.html`. The
server's `DASHBOARD_ORIGIN` must match the deployed dashboard origin.

## Pages

- `/login` - admin Supabase login or user pairing QR.
- `/` - interactive 3D building map with floor switch + "pair to phone" QR.
- `/user` - the signed-in user's live view.
- `/admin` - user list; pick a user to see their live view.
- `/admin/map` - upload a floor plan and mark origin, scale, north, walls,
  rooms, red zones and features.
- `/admin/review` - approve/reject submitted point clouds and pending red zones.
- `/pair?code=...` - phone-facing pairing form opened by the QR.

Floor-plan images live in the private `maps` bucket and are fetched through the
server's authenticated `/api/map/floors/{id}/image` route. The 3D view shows
approved red zones, room/feature markers, live markers and the user's current
position on the selected floor; only admins see the edit link.
