import { httpUrl } from './config';
import type { Language, Profile, UserType } from './types';

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail || `HTTP ${status}`);
    this.status = status;
    this.detail = detail;
  }
}

export type PairResponse = {
  user_id: string;
  token: string;
};

export type PairRequestBody = {
  code: string;
  name: string;
  emergency_contact: string;
  user_type: UserType;
  height_cm: number;
  language: Language;
  gps_enabled: boolean;
  device_id: string;
};

export function profileToPairBody(code: string, profile: Profile): PairRequestBody {
  return {
    code,
    name: profile.name,
    emergency_contact: profile.emergencyContact,
    user_type: profile.userType,
    height_cm: profile.heightCm,
    language: profile.language,
    gps_enabled: profile.gpsEnabled,
    device_id: profile.deviceId,
  };
}

export async function pairRequest(
  body: PairRequestBody,
  timeoutMs: number,
): Promise<PairResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(httpUrl('/api/pair'), {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    if (!response.ok) {
      const detail =
        parsed && typeof parsed === 'object' && 'detail' in parsed
          ? String((parsed as { detail: unknown }).detail)
          : '';
      throw new ApiError(response.status, detail);
    }
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof (parsed as PairResponse).user_id !== 'string' ||
      typeof (parsed as PairResponse).token !== 'string'
    ) {
      throw new ApiError(response.status, 'invalid pairing response');
    }
    return parsed as PairResponse;
  } finally {
    clearTimeout(timer);
  }
}
