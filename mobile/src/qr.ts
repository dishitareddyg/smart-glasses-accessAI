import type { PairingPayload } from './types';

const CODE_RE = /^\d{6}$/;

function codeFromUrl(value: string): string | null {
  try {
    const url = new URL(value);
    const code = url.searchParams.get('code');
    if (code && CODE_RE.test(code)) {
      return code;
    }
  } catch {
    // Fall through to the query-string scan below for custom schemes.
  }
  const match = /[?&]code=(\d{6})(?:&|#|$)/.exec(value);
  return match ? match[1] : null;
}

function looksLikeUrl(value: string): boolean {
  return /^https?:\/\//i.test(value) || /^accessai:\/\//i.test(value);
}

/**
 * Accepts the three shapes the dashboard can put in front of the camera:
 * the documented `{url, code}` object, a plain `/pair?code=...` URL, and a
 * six-digit pairing code by itself.
 */
export function parsePairingQr(raw: string): PairingPayload {
  const text = raw.trim();
  if (!text) {
    throw new Error('empty QR code');
  }

  if (text.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error('invalid QR JSON');
    }
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('invalid QR JSON');
    }
    const record = parsed as Record<string, unknown>;
    const url = typeof record.url === 'string' ? record.url.trim() : '';
    const rawCode =
      typeof record.code === 'string'
        ? record.code.trim()
        : typeof record.code === 'number'
          ? String(record.code)
          : '';
    const code = CODE_RE.test(rawCode) ? rawCode : codeFromUrl(url);
    if (!code) {
      throw new Error('missing pairing code');
    }
    return { url, code };
  }

  if (looksLikeUrl(text)) {
    const code = codeFromUrl(text);
    if (!code) {
      throw new Error('missing pairing code');
    }
    return { url: text, code };
  }

  if (CODE_RE.test(text)) {
    return { url: '', code: text };
  }

  throw new Error('unrecognised pairing QR code');
}
