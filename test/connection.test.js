import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { encrypt } from '../src/security.js';

// Saved connection (tb_conn): the Instagram connection survives a server that lost its data.

const revoked = new Set();
function fakeMeta() {
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  return async (input) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/v[\d.]+\//, '');
    if (path === 'oauth/access_token') return json({ access_token: `SUAT-${url.searchParams.get('code')}`, token_type: 'bearer' });
    const token = url.searchParams.get('access_token') || '';
    if (!token.startsWith('SUAT-') || revoked.has(token)) return json({ error: { message: 'Error validating access token', type: 'OAuthException', code: 190 } }, 400);
    const n = token.slice(5);
    if (path === 'me') return json({ id: `su-${n}` });
    if (path === 'me/assigned_instagram_accounts') return json({ data: [{ id: `ig-${n}`, username: `cuenta_${n}` }] });
    if (path === `ig-${n}`) return json({ id: `ig-${n}`, username: `cuenta_${n}`, profile_picture_url: 'https://scontent.cdninstagram.com/p.jpg' });
    const media = { id: `m-${n}`, media_type: 'IMAGE', permalink: `https://www.instagram.com/p/X${n}/`, timestamp: '2026-12-01T10:00:00+0000', comments_count: 0, username: `cuenta_${n}` };
    if (path === `ig-${n}/media`) return json({ data: [media], paging: { cursors: {} } });
    if (path === `m-${n}`) return json(media);
    if (path === `m-${n}/comments`) return json({ data: [], paging: { cursors: {} } });
    return json({ error: { message: 'Unsupported get request', code: 100 } }, 400);
  };
}

const ENV = { INSTAGRAM_APP_ID: 'meta-app-id', INSTAGRAM_APP_SECRET: 'meta-secret', INSTAGRAM_CONFIG_ID: '555', PUBLIC_BASE_URL: 'https://tombola.example', NODE_ENV: 'test', TOKEN_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex') };
const config = loadConfig({ skipDotEnv: true, dataDir: ':memory:', env: ENV });

/** A server with an empty database, like Render after spinning down. */
async function startServer() {
  const app = createApp(config, { fetch: fakeMeta(), sleep: async () => {}, demo: { latencyMs: 0, flaky: false, retryBaseMs: 1 }, log: {} });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  app.base = `http://127.0.0.1:${app.server.address().port}`;
  return app;
}

class Client {
  constructor() { this.cookies = {}; this.raw = {}; this.csrf = null; }
  async req(app, method, path, body) {
    const res = await fetch(app.base + path, {
      method,
      redirect: 'manual',
      headers: {
        Cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; '),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(this.csrf && method !== 'GET' ? { 'X-CSRF-Token': this.csrf } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) {
      const [k, v] = c.split(';')[0].split('=');
      this.raw[k] = c;
      if (/Max-Age=0/.test(c)) delete this.cookies[k]; else this.cookies[k] = v;
    }
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }
  async me(app) { const r = await this.req(app, 'GET', '/api/me'); this.csrf = r.data.csrf; return r.data; }
  async connect(app, code) {
    const start = await this.req(app, 'GET', '/auth/instagram');
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    const cb = await this.req(app, 'GET', `/auth/instagram/callback?code=${code}&state=${state}`);
    assert.equal(cb.headers.get('location'), '/app');
    return this.me(app);
  }
}

/** Builds a tb_conn cookie the way the server does (same derived key). */
const connKey = Buffer.from(crypto.hkdfSync('sha256', config.encryptionKey, Buffer.alloc(0), 'tombola:tb_conn:v1', 32));
const forge = (over = {}) => encodeURIComponent(encrypt(connKey, JSON.stringify({
  v: 1, app: 'meta-app-id', login: 'unified', iat: Date.now(), uid: 'ig-9', sid: 'su-9', u: 'cuenta_9', t: null, p: null, tok: 'SUAT-9', exp: Date.now() + 86_400_000, ...over,
})));

const sign = (payload) => {
  const p = Buffer.from(JSON.stringify({ algorithm: 'HMAC-SHA256', ...payload })).toString('base64url');
  return `${crypto.createHmac('sha256', 'meta-secret').update(p).digest('base64url')}.${p}`;
};

const servers = [];
let first;
before(async () => { first = await startServer(); servers.push(first); });
after(() => { for (const s of servers) s.server.close(); });
const restart = async () => { const s = await startServer(); servers.push(s); return s; };

describe('conexión guardada (tb_conn)', () => {
  test('al conectar se guarda cifrada en una cookie HttpOnly y Secure', async () => {
    const c = new Client();
    await c.connect(first, '1');
    const set = c.raw.tb_conn;
    assert.match(set, /HttpOnly/);
    assert.match(set, /Secure/);
    assert.match(set, /SameSite=Lax/);
    const maxAge = Number(set.match(/Max-Age=(\d+)/)[1]);
    assert.ok(maxAge > 29 * 86_400 && maxAge <= 30 * 86_400, 'dura como mucho los días de sesión');
    const value = decodeURIComponent(c.cookies.tb_conn);
    assert.ok(!value.includes('SUAT-1') && !value.includes('cuenta_1'), 'ni el token ni el usuario quedan legibles');
  });

  test('si el servidor perdió sus datos, vuelve a entrar sin pasar por Meta', async () => {
    const c = new Client();
    await c.connect(first, '2');
    const fresh = await restart();
    const me = await c.me(fresh);
    assert.equal(me.account.username, 'cuenta_2');
    assert.ok(me.csrf);
    const media = await c.req(fresh, 'GET', '/api/media');
    assert.equal(media.status, 200);
    assert.deepEqual(media.data.items.map((m) => m.id), ['m-2']);
  });

  test('un POST no restaura la sesión (necesita el CSRF nuevo de /api/me)', async () => {
    const c = new Client();
    await c.connect(first, '3');
    const fresh = await restart();
    const r = await c.req(fresh, 'POST', '/api/imports', { mediaId: 'm-3' });
    assert.equal(r.status, 401);
    assert.equal(r.data.code, 'session');
    assert.equal((await c.me(fresh)).account.username, 'cuenta_3');
    assert.equal((await c.req(fresh, 'POST', '/api/imports', { mediaId: 'm-3' })).status, 200);
  });

  test('cerrar sesión borra la conexión guardada', async () => {
    const c = new Client();
    await c.connect(first, '4');
    await c.req(first, 'POST', '/api/logout', {});
    assert.equal(c.cookies.tb_conn, undefined);
    assert.equal((await c.me(await restart())).account, null);
  });

  test('borrar los datos desde la app también la borra', async () => {
    const c = new Client();
    await c.connect(first, '5');
    await c.req(first, 'POST', '/api/account/delete', {});
    assert.equal(c.cookies.tb_conn, undefined);
  });

  test('una cookie alterada, de otra app o vencida no sirve y se borra', async () => {
    const cases = {
      alterada: `${forge().slice(0, -4)}AAAA`,
      otraApp: forge({ app: 'otra-app' }),
      otroLogin: forge({ login: 'instagram' }),
      vieja: forge({ iat: Date.now() - 31 * 86_400_000 }),
      tokenVencido: forge({ exp: Date.now() - 1000 }),
    };
    for (const [name, value] of Object.entries(cases)) {
      const c = new Client();
      c.cookies.tb_conn = value;
      const me = await c.me(first);
      assert.equal(me.account, null, name);
      assert.equal(c.cookies.tb_conn, undefined, `${name}: la cookie se borra`);
    }
    const ok = new Client();
    ok.cookies.tb_conn = forge();
    assert.equal((await ok.me(first)).account.username, 'cuenta_9', 'control: una cookie válida sí restaura');
  });

  test('si Meta pide desautorizar o borrar datos, la cookie anterior deja de valer', async () => {
    const c = new Client();
    await c.connect(first, '6');
    const r = await fetch(`${first.base}/meta/data-deletion`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `signed_request=${sign({ user_id: 'ig-6' })}` });
    assert.equal(r.status, 200);
    assert.equal((await c.me(first)).account, null);
    assert.equal(c.cookies.tb_conn, undefined);
  });

  test('si Instagram revoca el token, se olvida la conexión guardada', async () => {
    const c = new Client();
    await c.connect(first, '7');
    revoked.add('SUAT-7');
    const r = await c.req(first, 'GET', '/api/media');
    assert.equal(r.status, 401);
    assert.equal(r.data.code, 'reconnect');
    assert.equal(c.cookies.tb_conn, undefined);
  });

  test('la demo no guarda conexión y reemplaza una anterior', async () => {
    const c = new Client();
    await c.connect(first, '8');
    const r = await fetch(`${first.base}/api/demo/start`, { method: 'POST', headers: { 'X-Requested-With': 'tombola', Cookie: `tb_conn=${c.cookies.tb_conn}`, 'Content-Type': 'application/json' }, body: '{}' });
    assert.ok(r.headers.getSetCookie().some((s) => /^tb_conn=;.*Max-Age=0/.test(s)));
  });
});
