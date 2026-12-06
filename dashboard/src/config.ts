const trimBase = (value?: string): string =>
  (value ?? "").trim().replace(/\/+$/, "");

export const PUBLIC_URL = trimBase(import.meta.env.VITE_PUBLIC_URL);
export const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL ?? "").trim();
export const SUPABASE_PUBLISHABLE_KEY = (
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? ""
).trim();

export const SUPABASE_CONFIGURED = Boolean(
  SUPABASE_URL && SUPABASE_PUBLISHABLE_KEY,
);

export function apiUrl(path: string): string {
  const suffix = path.startsWith("/") ? path : `/${path}`;
  return `${PUBLIC_URL}${suffix}`;
}

/** Build the dashboard websocket URL from PUBLIC_URL (https -> wss). */
export function dashboardSocketUrl(token: string): string {
  const suffix = `/ws/dashboard?token=${encodeURIComponent(token)}`;

  if (PUBLIC_URL) {
    const base = new URL(PUBLIC_URL);
    base.protocol = base.protocol === "https:" ? "wss:" : "ws:";
    return `${base.origin}${suffix}`;
  }

  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}${suffix}`;
}
