'use client';

export const API_KEY_STORAGE = 'acme.mock.apiKey';
export const API_KEY_COOKIE = 'acme_api_key';

/** Raw API key saved in this browser after sign-in (also mirrored to a cookie for downloads / raw navigations). */
export function getStoredApiKey(): string | null {
  try {
    const v = window.localStorage.getItem(API_KEY_STORAGE);
    return v && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
}

export function persistApiKey(raw: string): void {
  try {
    window.localStorage.setItem(API_KEY_STORAGE, raw);
  } catch {
    /* ignore */
  }
  try {
    document.cookie = `${API_KEY_COOKIE}=${encodeURIComponent(raw)}; path=/; max-age=2592000; SameSite=Lax`;
  } catch {
    /* ignore */
  }
}

export function clearStoredApiKey(): void {
  try {
    window.localStorage.removeItem(API_KEY_STORAGE);
  } catch {
    /* ignore */
  }
  try {
    document.cookie = `${API_KEY_COOKIE}=; path=/; max-age=0; SameSite=Lax`;
  } catch {
    /* ignore */
  }
}

/** Authorization header for the stored API key (empty object when not signed in). */
export function authHeaders(): Record<string, string> {
  const key = getStoredApiKey();
  return key ? { Authorization: `Bearer ${key}` } : {};
}

export async function api<T = any>(path: string, opts: { method?: string; body?: any; actor?: string } = {}): Promise<T> {
  const headers: Record<string, string> = { ...authHeaders() };
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.actor) headers['x-user-email'] = opts.actor;
  const res = await fetch(path, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    cache: 'no-store',
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    if (res.status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('acme:unauthorized'));
    }
    const message = (data && typeof data === 'object' && (data.error || data.message)) || `Request failed (${res.status})`;
    throw new Error(message);
  }
  return data as T;
}

export function qs(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}
