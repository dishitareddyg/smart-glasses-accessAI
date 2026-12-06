import * as SecureStore from 'expo-secure-store';

import type { PairedSession } from './types';

const SESSION_KEY = 'accessai.session.v1';
const PENDING_CANCEL_KEY = 'accessai.pending_sos_cancel.v1';

function isSession(value: unknown): value is PairedSession {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const session = value as Record<string, unknown>;
  const profile = session.profile as Record<string, unknown> | undefined;
  return (
    typeof session.userId === 'string' &&
    typeof session.token === 'string' &&
    typeof session.url === 'string' &&
    typeof session.descriptionEnabled === 'boolean' &&
    typeof session.active === 'boolean' &&
    !!profile &&
    typeof profile.name === 'string' &&
    typeof profile.emergencyContact === 'string' &&
    typeof profile.userType === 'string' &&
    typeof profile.heightCm === 'number' &&
    typeof profile.language === 'string' &&
    typeof profile.gpsEnabled === 'boolean' &&
    typeof profile.deviceId === 'string'
  );
}

export async function loadSession(): Promise<PairedSession | null> {
  try {
    const raw = await SecureStore.getItemAsync(SESSION_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    return isSession(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export async function saveSession(session: PairedSession): Promise<void> {
  await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session));
}

export async function clearSession(): Promise<void> {
  await SecureStore.deleteItemAsync(SESSION_KEY);
}

export async function savePendingCancel(sosId: string): Promise<void> {
  await SecureStore.setItemAsync(PENDING_CANCEL_KEY, sosId);
}

export async function loadPendingCancel(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(PENDING_CANCEL_KEY);
  } catch {
    return null;
  }
}

export async function clearPendingCancel(): Promise<void> {
  await SecureStore.deleteItemAsync(PENDING_CANCEL_KEY);
}
