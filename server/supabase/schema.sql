-- AccessAI schema (M1)
-- Run once in the Supabase SQL editor (or `supabase db push`).
-- All tables are private: RLS is enabled with no policies, so only the
-- server's service-role key (which bypasses RLS) can read or write.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.app_users (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  emergency_contact text not null,
  user_type text not null check (user_type in ('casual', 'visually_impaired', 'handicapped')),
  height_cm numeric not null check (height_cm > 0),
  language text not null default 'en',
  gps_enabled boolean not null default true,
  device_id text not null unique,
  token_hash text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  device_id text not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  active boolean not null default true
);

create index if not exists sessions_user_active_idx on public.sessions (user_id, active);

create table if not exists public.sos_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.app_users(id) on delete set null,
  source text not null check (source in ('button', 'fall')),
  status text not null default 'pending' check (status in ('pending', 'sent', 'acknowledged', 'cancelled')),
  lat double precision,
  lon double precision,
  floor integer,
  room text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  acknowledged_at timestamptz,
  cancelled_at timestamptz
);

create index if not exists sos_events_status_idx on public.sos_events (status, acknowledged_at);

create table if not exists public.floors (
  id uuid primary key default gen_random_uuid(),
  building text not null,
  floor_number integer not null,
  image_path text,
  scale_m_per_px double precision,
  origin_px jsonb,
  north_deg double precision,
  walls jsonb,
  created_at timestamptz not null default now(),
  unique (building, floor_number)
);

create table if not exists public.room_markers (
  id uuid primary key default gen_random_uuid(),
  floor_id uuid not null references public.floors(id) on delete cascade,
  name text not null,
  x double precision not null,
  y double precision not null,
  z double precision not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists room_markers_floor_idx on public.room_markers (floor_id);

create table if not exists public.zones (
  id uuid primary key default gen_random_uuid(),
  floor_id uuid not null references public.floors(id) on delete cascade,
  class text not null,
  x double precision not null,
  y double precision not null,
  radius double precision not null,
  metadata jsonb,
  created_at timestamptz not null default now()
);

create index if not exists zones_floor_idx on public.zones (floor_id);

create table if not exists public.map_markers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  floor_id uuid references public.floors(id) on delete set null,
  class text not null,
  x double precision not null,
  y double precision not null,
  z double precision not null default 0,
  floor integer,
  created_at timestamptz not null default now()
);

create index if not exists map_markers_user_idx on public.map_markers (user_id);

create table if not exists public.submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.app_users(id) on delete set null,
  floor_id uuid references public.floors(id) on delete set null,
  kind text not null default 'map',
  payload jsonb,
  status text not null default 'pending',
  created_at timestamptz not null default now()
);

create index if not exists submissions_status_idx on public.submissions (status);

-- ---------------------------------------------------------------------------
-- M6: floor-plan editor, red-zone polygons, review state and floor markers.
-- Kept as idempotent alterations so an existing M1/M4 database upgrades in
-- place without renaming any earlier table or column.
-- ---------------------------------------------------------------------------

alter table public.floors add column if not exists image_width integer;
alter table public.floors add column if not exists image_height integer;
alter table public.floors add column if not exists scale_points jsonb;

alter table public.submissions add column if not exists reviewed_at timestamptz;
alter table public.submissions add column if not exists reviewed_by text;
alter table public.submissions add column if not exists review_note text;

alter table public.zones add column if not exists polygon jsonb;
alter table public.zones add column if not exists reason text;
alter table public.zones add column if not exists status text not null default 'approved';
alter table public.zones add column if not exists source text not null default 'manual';
alter table public.zones add column if not exists submission_id uuid references public.submissions(id) on delete set null;

create index if not exists zones_status_idx on public.zones (status);

create table if not exists public.floor_features (
  id uuid primary key default gen_random_uuid(),
  floor_id uuid not null references public.floors(id) on delete cascade,
  class text not null,
  x double precision not null,
  y double precision not null,
  working boolean not null default true,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists floor_features_floor_idx on public.floor_features (floor_id);

-- Markers approved from a submitted point cloud.  They are building-level
-- markers (not tied to a live user) and stay attached to the floor after the
-- submission is approved.
create table if not exists public.floor_markers (
  id uuid primary key default gen_random_uuid(),
  floor_id uuid not null references public.floors(id) on delete cascade,
  class text not null,
  x double precision not null,
  y double precision not null,
  z double precision not null default 0,
  source_submission_id uuid references public.submissions(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists floor_markers_floor_idx on public.floor_markers (floor_id);

-- ---------------------------------------------------------------------------
-- Row level security: enabled, deliberately no policies.
-- The anon/authenticated roles get no access; the service role bypasses RLS.
-- ---------------------------------------------------------------------------

alter table public.app_users enable row level security;
alter table public.sessions enable row level security;
alter table public.sos_events enable row level security;
alter table public.floors enable row level security;
alter table public.room_markers enable row level security;
alter table public.zones enable row level security;
alter table public.map_markers enable row level security;
alter table public.submissions enable row level security;
alter table public.floor_features enable row level security;
alter table public.floor_markers enable row level security;

-- ---------------------------------------------------------------------------
-- Private storage bucket for floor-plan images and submitted maps.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public)
values ('maps', 'maps', false)
on conflict (id) do update set public = false;
