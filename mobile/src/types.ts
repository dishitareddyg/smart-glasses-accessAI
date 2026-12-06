export const LANGUAGES = ['en', 'hi', 'kn'] as const;

export type Language = (typeof LANGUAGES)[number];

export type UserType = 'casual' | 'visually_impaired' | 'handicapped';

export type MobileDefaults = {
  language: Language;
  height_cm: number;
  device_id: string;
  gps_enabled: boolean;
  description_enabled: boolean;
};

export type MobileConfig = {
  gps_poll_interval_s: number;
  heartbeat_s: number;
  request_timeout_s: number;
  socket_timeout_s: number;
  reconnect_min_ms: number;
  reconnect_max_ms: number;
  stop_flush_ms: number;
  speech_rate: number;
  speech_pitch: number;
  speech_volume: number;
  sos_volume: number;
  vibration_pattern_ms: number[];
  map_submit_notice_s: number;
  defaults: MobileDefaults;
};

export type AppConfig = {
  mobile: MobileConfig;
  fall: { cancel_s: number };
  [key: string]: unknown;
};

export type I18nBundle = {
  meta: { lang: string; name: string };
  ui: {
    phone: Record<string, string>;
    dashboard?: Record<string, string>;
    pairing?: Record<string, string>;
    common?: Record<string, string>;
  };
  speech: Record<string, string>;
  classes: Record<string, string>;
  scenes: Record<string, string>;
  distance: Record<string, string>;
  directions: Record<string, string>;
  templates: Record<string, string>;
};

export type I18nBundles = Record<Language, I18nBundle>;

export type PairingPayload = {
  url: string;
  code: string;
};

export type Profile = {
  name: string;
  emergencyContact: string;
  userType: UserType;
  heightCm: number;
  language: Language;
  gpsEnabled: boolean;
  deviceId: string;
};

export type PairedSession = {
  userId: string;
  token: string;
  url: string;
  profile: Profile;
  descriptionEnabled: boolean;
  active: boolean;
};

export type VoiceWarning = Language;

export type SosPending = {
  sosId: string;
  secondsLeft: number;
  totalSeconds: number;
};

export type SessionState = {
  session: PairedSession | null;
  running: boolean;
  starting: boolean;
  connecting: boolean;
  connected: boolean;
  piConnected: boolean;
  serverSessionActive: boolean;
  language: Language;
  gpsEnabled: boolean;
  descriptionEnabled: boolean;
  missingVoices: VoiceWarning[];
  sos: SosPending | null;
  sosSent: boolean;
  notice: string | null;
  mapNotice: string | null;
};
