let csrf = null;
export const setCsrf = (t) => { csrf = t; };

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * If the server lost the session (e.g. it restarted), GET /api/me restores it from the saved
 * connection cookie when there is one. Returns true when a session is back.
 */
async function recoverSession() {
  try {
    const me = await fetch('/api/me', { credentials: 'same-origin' }).then((r) => r.json());
    if (me?.account && me.csrf) { csrf = me.csrf; return true; }
  } catch { /* offline: fall through */ }
  return false;
}

/** `redirectOnAuth: false` lets the caller handle an expired session itself. */
export async function api(method, path, body, { redirectOnAuth = true, retried = false } = {}) {
  const headers = { Accept: 'application/json' };
  if (method !== 'GET') {
    headers['Content-Type'] = 'application/json';
    if (csrf) headers['X-CSRF-Token'] = csrf;
  }
  let res;
  try {
    res = await fetch(path, { method, headers, credentials: 'same-origin', body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  } catch {
    throw new ApiError('Sin conexión. Revisá tu internet y probá de nuevo.', 0, 'network');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // The request was rejected before running, so retrying it once is safe.
    // A session restored in another tab has a new CSRF token: same recovery.
    const lostSession = (res.status === 401 && data.code === 'session') || (res.status === 403 && data.code === 'csrf');
    if (lostSession && !retried && await recoverSession()) {
      return api(method, path, body, { redirectOnAuth, retried: true });
    }
    if (redirectOnAuth && res.status === 401 && (data.code === 'session' || data.code === 'reconnect')) {
      location.href = data.code === 'reconnect' ? '/?error=expired' : '/';
    }
    throw new ApiError(data.error || 'Ocurrió un error. Probá de nuevo.', res.status, data.code);
  }
  return data;
}

/** Downloads a file from the API into memory (for saving it later without the server). */
export async function apiBlob(path) {
  let res;
  try {
    res = await fetch(path, { credentials: 'same-origin' });
  } catch {
    throw new ApiError('Sin conexión. Revisá tu internet y probá de nuevo.', 0, 'network');
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.error || 'No se pudo descargar el archivo.', res.status, data.code);
  }
  return res.blob();
}
