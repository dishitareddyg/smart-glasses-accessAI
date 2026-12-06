import { apiUrl } from "../config";
import type {
  AdminUser,
  AppConfig,
  I18nBundle,
  Language,
  MapFloor,
  MapFloorsResponse,
  MapSubmission,
  MapSubmissionsResponse,
  MapZone,
  MapZonesResponse,
  PairNewResponse,
  PairRequestBody,
  PairStatusResponse,
  SubmissionPointsResponse,
  Vec2,
} from "../types";

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(apiUrl(path), init);

  if (!response.ok) {
    let detail = response.statusText || "Request failed";
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      // no JSON body
    }
    throw new ApiError(response.status, detail);
  }

  return (await response.json()) as T;
}

export function getConfig(): Promise<AppConfig> {
  return request<AppConfig>("/api/config");
}

export function getI18n(lang: Language): Promise<I18nBundle> {
  return request<I18nBundle>(`/api/i18n/${lang}`);
}

export function pairNew(): Promise<PairNewResponse> {
  return request<PairNewResponse>("/api/pair/new", { method: "POST" });
}

export function pairStatus(code: string): Promise<PairStatusResponse> {
  return request<PairStatusResponse>(`/api/pair/${encodeURIComponent(code)}`);
}

export function pair(body: PairRequestBody): Promise<{ user_id: string; token: string }> {
  return request<{ user_id: string; token: string }>("/api/pair", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function adminUsers(
  accessToken: string,
): Promise<{ users: AdminUser[] }> {
  return request<{ users: AdminUser[] }>("/api/admin/users", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}

function withAuth(token: string, init?: RequestInit): RequestInit {
  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return { ...init, headers };
}

async function requestBlob(path: string, token: string): Promise<Blob> {
  const response = await fetch(apiUrl(path), withAuth(token));
  if (!response.ok) {
    let detail = response.statusText || "Request failed";
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      // no JSON body
    }
    throw new ApiError(response.status, detail);
  }
  return response.blob();
}

// -- M6 map ---------------------------------------------------------------

export function mapFloors(token: string): Promise<MapFloorsResponse> {
  return request<MapFloorsResponse>("/api/map/floors", withAuth(token));
}

export function floorImage(token: string, floorId: string): Promise<Blob> {
  return requestBlob(
    `/api/map/floors/${encodeURIComponent(floorId)}/image`,
    token,
  );
}

export interface FloorSaveBody {
  origin_px: Vec2;
  scale_m_per_px: number;
  scale_points: Vec2[] | null;
  north_deg: number;
  walls: Vec2[][];
  markers: { name: string; x: number; y: number; z: number }[];
  features: {
    class: string;
    x: number;
    y: number;
    working: boolean;
    note?: string | null;
  }[];
  zones: { class: string; polygon: Vec2[] | null; reason: string }[];
}

export function uploadFloorPlan(
  token: string,
  building: string,
  floorNumber: number,
  file: File,
): Promise<{ floor: MapFloor }> {
  const path = `/api/admin/map/floors/${encodeURIComponent(
    building,
  )}/${floorNumber}/image?filename=${encodeURIComponent(file.name)}`;
  return request<{ floor: MapFloor }>(
    path,
    withAuth(token, {
      method: "POST",
      headers: { "Content-Type": file.type || "image/png" },
      body: file,
    }),
  );
}

export function saveFloorMap(
  token: string,
  floorId: string,
  body: FloorSaveBody,
): Promise<{ floor: MapFloor }> {
  return request<{ floor: MapFloor }>(
    `/api/admin/map/floors/${encodeURIComponent(floorId)}`,
    withAuth(token, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

export function adminMapZones(
  token: string,
  status?: string,
): Promise<MapZonesResponse> {
  const query = status ? `?status=${encodeURIComponent(status)}` : "";
  return request<MapZonesResponse>(
    `/api/admin/map/zones${query}`,
    withAuth(token),
  );
}

export function approveMapZone(
  token: string,
  zoneId: string,
): Promise<{ zone: MapZone }> {
  return request<{ zone: MapZone }>(
    `/api/admin/map/zones/${encodeURIComponent(zoneId)}/approve`,
    withAuth(token, { method: "POST" }),
  );
}

export function rejectMapZone(
  token: string,
  zoneId: string,
): Promise<{ zone: MapZone }> {
  return request<{ zone: MapZone }>(
    `/api/admin/map/zones/${encodeURIComponent(zoneId)}/reject`,
    withAuth(token, { method: "POST" }),
  );
}

export function adminSubmissions(
  token: string,
  status?: string,
): Promise<MapSubmissionsResponse> {
  const query = status ? `?status=${encodeURIComponent(status)}` : "";
  return request<MapSubmissionsResponse>(
    `/api/admin/map/submissions${query}`,
    withAuth(token),
  );
}

export function approveSubmission(
  token: string,
  submissionId: string,
  floorId?: string | null,
  note?: string | null,
): Promise<{ merged: number; submission: MapSubmission }> {
  return request<{ merged: number; submission: MapSubmission }>(
    `/api/admin/map/submissions/${encodeURIComponent(submissionId)}/approve`,
    withAuth(token, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ floor_id: floorId ?? null, note: note ?? null }),
    }),
  );
}

export function rejectSubmission(
  token: string,
  submissionId: string,
  note?: string | null,
): Promise<{ submission: MapSubmission }> {
  return request<{ submission: MapSubmission }>(
    `/api/admin/map/submissions/${encodeURIComponent(submissionId)}/reject`,
    withAuth(token, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: note ?? null }),
    }),
  );
}

export function submissionPoints(
  token: string,
  submissionId: string,
): Promise<SubmissionPointsResponse> {
  return request<SubmissionPointsResponse>(
    `/api/admin/map/submissions/${encodeURIComponent(
      submissionId,
    )}/points`,
    withAuth(token),
  );
}
