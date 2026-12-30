/**
 * Resolves the backend API base URL.
 * - In desktop/mobile web dev, stays empty so Vite proxies `/api` and `/socket.io`.
 * - In a native Capacitor app without VITE_API_URL set, defaults to Android
 *   emulator host loopback (`http://10.0.2.2:4000`). Set VITE_API_URL in
 *   `client/.env` for physical devices or production HTTPS backends.
 */
function getNativeDefaultApiBase() {
  if (typeof window === 'undefined') return '';
  const isNative = Boolean(window.Capacitor?.isNativePlatform?.());
  if (!isNative) return '';
  const platform = window.Capacitor?.getPlatform?.();
  return platform === 'android' ? 'http://10.0.2.2:4000' : 'http://localhost:4000';
}

export const API_BASE = (import.meta.env.VITE_API_URL || getNativeDefaultApiBase()).replace(
  /\/+$/,
  ''
);

/**
 * Thin fetch wrapper that sends HttpOnly auth cookies (`credentials: 'include'`)
 * and normalizes JSON error responses.
 */
export async function apiRequest(path, options = {}) {
  const { body, headers, ...rest } = options;
  const isFormData = body instanceof FormData;

  const response = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    headers: {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body && !isFormData ? JSON.stringify(body) : body,
    ...rest,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `Request failed (${response.status})`);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}
