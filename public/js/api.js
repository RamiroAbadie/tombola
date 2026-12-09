let csrf = null;
export const setCsrf = (t) => { csrf = t; };

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** `redirectOnAuth: false` lets the caller handle an expired session itself. */
export async function api(method, path, body, { redirectOnAuth = true } = {}) {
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
