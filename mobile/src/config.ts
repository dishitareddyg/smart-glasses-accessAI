import type { AppConfig, I18nBundle, I18nBundles, Language } from './types';
import { LANGUAGES } from './types';

const PUBLIC_URL = (process.env.EXPO_PUBLIC_PUBLIC_URL ?? '').trim().replace(/\/+$/, '');

export function serverBaseUrl(): string {
  if (!PUBLIC_URL) {
    throw new Error('EXPO_PUBLIC_PUBLIC_URL is not set');
  }
  return PUBLIC_URL;
}

export function httpUrl(path: string): string {
  return `${serverBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`;
}

export function wsUrl(path: string): string {
  const base = serverBaseUrl();
  const ws = base.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  return `${ws}${path.startsWith('/') ? path : `/${path}`}`;
}

async function fetchJson<T>(path: string, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(httpUrl(path), {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`${path} returned HTTP ${response.status}`);
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchAppConfig(): Promise<AppConfig> {
  const config = await fetchJson<AppConfig>('/api/config', 15000);
  if (!config.mobile || !config.mobile.defaults) {
    throw new Error('The server config is missing the mobile section');
  }
  return config;
}

export async function fetchI18nBundles(timeoutMs: number): Promise<I18nBundles> {
  const bundles = await Promise.all(
    LANGUAGES.map((lang) => fetchJson<I18nBundle>(`/api/i18n/${lang}`, timeoutMs)),
  );
  const result = {} as I18nBundles;
  LANGUAGES.forEach((lang, index) => {
    result[lang] = bundles[index];
  });
  return result;
}

export function languageName(bundles: I18nBundles, lang: Language): string {
  return bundles[lang]?.meta?.name ?? lang;
}
