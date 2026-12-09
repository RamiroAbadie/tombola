// Real Tómbola server for tests (API tests and Playwright E2E): in-memory SQLite,
// a real TCP port and a public base URL that matches it, so the browser's Origin
// header passes the CSRF check exactly as in production.
import net from 'node:net';
import crypto from 'node:crypto';
import { loadConfig } from '../../src/config.js';
import { createApp } from '../../src/app.js';

// Values from the developer's real environment must never leak into tests.
export const CLEAN_ENV = Object.freeze({
  PUBLIC_BASE_URL: '', RENDER_EXTERNAL_URL: '', TOKEN_ENCRYPTION_KEY: '', EPHEMERAL_STORAGE: '',
  INSTAGRAM_APP_ID: '', INSTAGRAM_APP_SECRET: '', INSTAGRAM_CONFIG_ID: '', TRUST_PROXY: '', NODE_ENV: 'test', PORT: '',
});

export const INSTAGRAM_ENV = Object.freeze({ INSTAGRAM_APP_ID: 'app-id', INSTAGRAM_APP_SECRET: 'app-secret' });

export function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

const listen = (server, port) => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(); });
});

const stop = (server) => new Promise((resolve) => {
  server.close(() => resolve());
  server.closeAllConnections?.();
});

/**
 * Starts the app. `restart()` keeps the same URL, configuration and encryption key
 * but starts with an EMPTY database: the same thing that happens on Render's free plan.
 */
export async function startServer({ env = {}, fetch, demo = { latencyMs: 0, flaky: false, retryBaseMs: 1 }, log = {} } = {}) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const config = loadConfig({
    skipDotEnv: true,
    dataDir: ':memory:',
    env: { ...CLEAN_ENV, PUBLIC_BASE_URL: base, TOKEN_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), ...env },
  });
  const make = () => createApp(config, { fetch: fetch || (async () => { throw new Error('Red deshabilitada en tests'); }), sleep: async () => {}, demo, log });
  let app = make();
  await listen(app.server, port);
  return {
    base,
    config,
    get app() { return app; },
    get db() { return app.db; },
    async restart() {
      await stop(app.server);
      app.db.close();
      app = make();
      await listen(app.server, port);
    },
    async close() {
      await stop(app.server);
      try { app.db.close(); } catch { /* already closed */ }
    },
  };
}

/** Minimal cookie-aware HTTP client that behaves like the app's front end. */
export class Client {
  constructor(base) { this.base = base; this.cookies = {}; this.setCookies = {}; this.csrf = null; }

  async req(method, path, body, headers = {}) {
    const res = await fetch(this.base + path, {
      method,
      redirect: 'manual',
      headers: {
        Cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; '),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(this.csrf && method !== 'GET' ? { 'X-CSRF-Token': this.csrf } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) {
      const [k, v] = c.split(';')[0].split('=');
      this.setCookies[k] = c;
      if (/Max-Age=0/.test(c)) delete this.cookies[k]; else this.cookies[k] = v;
    }
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }

  async me() { const r = await this.req('GET', '/api/me'); this.csrf = r.data.csrf; return r.data; }

  async demo() {
    const r = await this.req('POST', '/api/demo/start', {}, { 'X-Requested-With': 'tombola' });
    if (r.status !== 200) throw new Error(`demo/start ${r.status}`);
    return this.me();
  }

  async oauth(code) {
    const start = await this.req('GET', '/auth/instagram');
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    const cb = await this.req('GET', `/auth/instagram/callback?code=${encodeURIComponent(code)}&state=${state}`);
    await this.me();
    return cb;
  }

  async importAndWait(server, mediaId) {
    let r = await this.req('POST', '/api/imports', { mediaId });
    if (r.status !== 200) throw new Error(`imports ${r.status} ${JSON.stringify(r.data)}`);
    await server.app.importer.wait(r.data.id);
    r = await this.req('GET', `/api/imports/${r.data.id}`);
    return r.data;
  }
}
