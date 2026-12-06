export type Language = "en" | "hi" | "kn";

export const LANGUAGES: Language[] = ["en", "hi", "kn"];

export type Bucket = "very_close" | "about_2m" | "far";

export interface Detection {
  class: string;
  conf: number;
  box: [number, number, number, number];
  bucket: Bucket;
  distance_m: number;
}

export interface FrameHeader {
  type: "frame";
  seq: number;
  ts: number;
  heading_deg: number;
  pitch_deg: number;
  roll_deg: number;
  step_count: number;
  user_id: string;
  detections: Detection[];
}

export interface StatusMessage {
  type: "status";
  ts: number;
  user_id: string;
  pi_connected: boolean;
  phone_connected: boolean;
  session_active: boolean;
  language: Language;
}

export interface GpsMessage {
  type: "gps";
  ts: number;
  user_id: string;
  lat: number;
  lon: number;
  accuracy?: number | null;
}

export interface PoseMessage {
  type: "pose";
  ts: number;
  user_id: string;
  x: number;
  y: number;
  floor: number;
  heading_deg: number;
  room: string | null;
}

export interface Marker {
  id: string;
  class: string;
  x: number;
  y: number;
  z: number;
  floor: number;
}

export interface MapUpdateMessage {
  type: "map_update";
  ts: number;
  user_id: string;
  points: [number, number, number, number, number, number][];
  markers: Marker[];
}

export interface SosMessage {
  type: "sos";
  ts: number;
  sos_id: string;
  user_id: string;
  name: string;
  emergency_contact: string;
  source: "button" | "fall";
  lat: number | null;
  lon: number | null;
  floor: number | null;
  room: string | null;
}

export type ServerMessage =
  | StatusMessage
  | GpsMessage
  | PoseMessage
  | MapUpdateMessage
  | SosMessage;

export interface PairNewResponse {
  code: string;
  qr_payload: { url: string; code: string };
}

export interface PairStatusResponse {
  paired: boolean;
  user_id: string | null;
  token: string | null;
}

export interface PairRequestBody {
  code: string;
  name: string;
  emergency_contact: string;
  user_type: "casual" | "visually_impaired" | "handicapped";
  height_cm: number;
  language: Language;
  gps_enabled: boolean;
  device_id: string;
}

export interface AdminUser {
  id: string;
  name: string;
  emergency_contact: string;
  user_type: "casual" | "visually_impaired" | "handicapped";
  height_cm: number;
  language: Language;
  gps_enabled: boolean;
  device_id: string;
  created_at?: string;
}

export type Vec2 = [number, number];

export interface MapRoomMarker {
  id?: string;
  name: string;
  x: number;
  y: number;
  z: number;
}

export interface MapFeature {
  id?: string;
  class: string;
  x: number;
  y: number;
  working: boolean;
  note?: string | null;
}

export interface MapZone {
  id?: string;
  floor_id?: string;
  class: string;
  polygon: Vec2[] | null;
  reason: string;
  status: string;
  source: string;
  x: number;
  y: number;
  radius: number;
  metadata?: Record<string, unknown> | null;
  created_at?: string;
  building?: string;
  floor_number?: number;
}

export interface MapDetectedMarker {
  id: string;
  class: string;
  x: number;
  y: number;
  z: number;
}

export interface MapFloor {
  id: string;
  building: string;
  floor_number: number;
  image_path: string | null;
  image_width: number | null;
  image_height: number | null;
  scale_m_per_px: number;
  origin_px: Vec2;
  scale_points: Vec2[] | null;
  north_deg: number;
  walls: Vec2[][];
  markers: MapRoomMarker[];
  features: MapFeature[];
  zones: MapZone[];
  detected: MapDetectedMarker[];
}

export interface MapFloorsResponse {
  floors: MapFloor[];
}

export interface MapSubmissionPayload {
  ply_path?: string | null;
  points?: number;
  markers?: Marker[];
}

export interface MapSubmission {
  id: string;
  user_id: string;
  user_name: string;
  floor_id: string | null;
  kind: string;
  payload: MapSubmissionPayload;
  status: string;
  created_at?: string;
  reviewed_at?: string | null;
  review_note?: string | null;
}

export interface MapSubmissionsResponse {
  submissions: MapSubmission[];
}

export interface MapZonesResponse {
  zones: MapZone[];
}

export interface SubmissionPointsResponse {
  points: [number, number, number, number, number, number][];
  count: number;
  ply_path?: string;
}

export interface AppConfig {
  video: {
    fps: number;
    width: number;
    height: number;
    jpeg_quality: number;
  };
  camera: {
    hfov_deg: number;
    vfov_deg: number;
    eye_height_ratio: number;
  };
  detect: {
    conf: number;
    zone_left: number;
    zone_right: number;
    min_zone_overlap: number;
    very_close_box_height: number;
  };
  distance: { very_close_m: number; near_m: number };
  hazards: {
    always: string[];
    very_close_only: string[];
    wheelchair_features: string[];
    silent: string[];
  };
  audio: {
    repeat_cooldown_s: number;
    description_interval_s: number;
    sign_cooldown_s: number;
  };
  ocr: { interval_s: number; min_conf: number; room_regex: string };
  fall: {
    sample_hz: number;
    impact_g: number;
    freefall_g: number;
    window_s: number;
    cancel_s: number;
    cooldown_s: number;
  };
  steps: { threshold_g: number; min_gap_s: number; length_ratio: number };
  map: {
    pixel_stride: number;
    voxel_m: number;
    max_depth_m: number;
    max_points: number;
    push_interval_s: number;
    marker_merge_m: number;
    wall_height_m: number;
    floorplan_max_mb: number;
    default_scale_m_per_px: number;
  };
  zones: {
    stairs_without_stepfree_radius_m: number;
    auto_zone_radius_m: number;
    auto_zone_merge_m: number;
  };
  pairing_ttl_s: number;
}

export interface I18nBundle {
  meta: { lang: Language; name: string };
  classes: Record<string, string>;
  scenes: Record<string, string>;
  distance: Record<string, string>;
  directions: Record<string, string>;
  ui: {
    phone: Record<string, string>;
    dashboard: Record<string, string>;
    pairing: Record<string, string>;
    common: Record<string, string>;
  };
  speech: Record<string, string>;
  templates: Record<string, string>;
}
