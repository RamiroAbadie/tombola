// Uso personal en Render: URL automática, clave generada por Render y modo de
// almacenamiento efímero (EPHEMERAL_STORAGE=1).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { encrypt, decrypt } from '../src/security.js';

// Keys from the real environment must not leak into these tests.
const CLEAN = { PUBLIC_BASE_URL: '', RENDER_EXTERNAL_URL: '', TOKEN_ENCRYPTION_KEY: '', EPHEMERAL_STORAGE: '', INSTAGRAM_APP_ID: '', INSTAGRAM_APP_SECRET: '', NODE_ENV: 'test', PORT: '' };
const cfg = (env) => loadConfig({ skipDotEnv: true, dataDir: ':memory:', env: { ...CLEAN, ...env } });

describe('configuración para Render', () => {
  test('sin PUBLIC_BASE_URL usa RENDER_EXTERNAL_URL para la URL pública y la redirect URI', () => {
    const c = cfg({ RENDER_EXTERNAL_URL: 'https://tombola-abc1.onrender.com/' });
    assert.equal(c.baseUrl, 'https://tombola-abc1.onrender.com');
    assert.equal(c.instagram.redirectUri, 'https://tombola-abc1.onrender.com/auth/instagram/callback');
    assert.equal(c.secureCookies, true, 'HTTPS → cookies Secure');
  });

  test('PUBLIC_BASE_URL tiene prioridad sobre RENDER_EXTERNAL_URL', () => {
    const c = cfg({ PUBLIC_BASE_URL: 'https://sorteos.example.com', RENDER_EXTERNAL_URL: 'https://tombola-abc1.onrender.com' });
    assert.equal(c.baseUrl, 'https://sorteos.example.com');
  });

  test('sin ninguna de las dos, sigue usando localhost', () => {
    assert.equal(cfg({}).baseUrl, 'http://localhost:3000');
  });

  test('acepta la clave que genera Render (256 bits en base64) en producción', () => {
    const bytes = crypto.randomBytes(32);
    const prod = { NODE_ENV: 'production', INSTAGRAM_APP_ID: '123', INSTAGRAM_APP_SECRET: 's' };
    for (const value of [
      bytes.toString('base64'), // 44 caracteres con "="
      bytes.toString('base64').replace(/=+$/, ''), // sin relleno
      bytes.toString('base64url'), // variante URL-safe
      ` ${bytes.toString('base64')}\n`, // espacios pegados al copiar
    ]) {
      const c = cfg({ ...prod, TOKEN_ENCRYPTION_KEY: value });
      assert.ok(c.encryptionKey.equals(bytes), JSON.stringify(value));
      assert.equal(decrypt(c.encryptionKey, encrypt(c.encryptionKey, 'IGtoken')), 'IGtoken');
    }
  });

  test('la clave hex sigue funcionando y una clave de otro largo se rechaza', () => {
    const bytes = crypto.randomBytes(32);
    assert.ok(cfg({ TOKEN_ENCRYPTION_KEY: bytes.toString('hex') }).encryptionKey.equals(bytes));
    assert.throws(() => cfg({ TOKEN_ENCRYPTION_KEY: crypto.randomBytes(16).toString('base64') }), /32 bytes/);
    assert.throws(() => cfg({ TOKEN_ENCRYPTION_KEY: 'no es una clave!' }), /32 bytes/);
  });

  test('en producción con Instagram habilitado la clave es obligatoria', () => {
    assert.throws(() => cfg({ NODE_ENV: 'production', INSTAGRAM_APP_ID: '123', INSTAGRAM_APP_SECRET: 's' }), /TOKEN_ENCRYPTION_KEY/);
  });
});

// ------------------------------------------------------------ app harness
async function startApp(env) {
  const app = createApp(cfg({ PUBLIC_BASE_URL: 'http://localhost:0', ...env }), { sleep: async () => {}, demo: { latencyMs: 0, flaky: false, retryBaseMs: 1 }, log: {} });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  return { app, base: `http://127.0.0.1:${app.server.address().port}` };
}

function client(base) {
  const jar = {};
  let csrf = null;
  const req = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(csrf && method !== 'GET' ? { 'X-CSRF-Token': csrf } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); jar[k] = v; }
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data };
  };
  return {
    req,
    async demo() {
      await req('POST', '/api/demo/start', {}, { 'X-Requested-With': 'tombola' });
      const me = await req('GET', '/api/me');
      csrf = me.data.csrf;
      return me.data;
    },
  };
}

async function finalDraw(c, app, key) {
  let imp = (await c.req('POST', '/api/imports', { mediaId: 'demo_5' })).data;
  await app.importer.wait(imp.id);
  imp = (await c.req('GET', `/api/imports/${imp.id}`)).data;
  const r = await c.req('POST', '/api/draws', { importId: imp.id, mode: 'final', idempotencyKey: key, rules: {} });
  assert.equal(r.status, 200);
  return r.data.id;
}

describe('almacenamiento efímero (EPHEMERAL_STORAGE=1)', () => {
  let app;
  let base;
  before(async () => ({ app, base } = await startApp({ EPHEMERAL_STORAGE: '1' })));
  after(() => app.server.close());

  test('GET /api/me expone el flag, con y sin sesión', async () => {
    const anon = await (await fetch(`${base}/api/me`)).json();
    assert.equal(anon.ephemeralStorage, true);
    assert.equal(anon.account, null);
    const me = await client(base).demo();
    assert.equal(me.ephemeralStorage, true);
  });

  test('el enlace público se rechaza con una explicación y el sorteo sigue privado', async () => {
    const c = client(base);
    await c.demo();
    const id = await finalDraw(c, app, 'ephemeral-pub-01');
    const r = await c.req('POST', `/api/draws/${id}/public`, { public: true });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'ephemeral');
    assert.match(r.data.error, /temporales/);
    assert.equal(app.db.prepare('SELECT is_public FROM draws WHERE id = ?').get(id).is_public, 0);
    assert.equal((await fetch(`${base}/r/${id}`)).status, 404);
    // Desactivarlo (no-op) sigue permitido.
    assert.equal((await c.req('POST', `/api/draws/${id}/public`, { public: false })).status, 200);
    // El resto del resultado funciona igual: vista, certificado y verificación.
    assert.equal((await c.req('GET', `/api/draws/${id}`)).status, 200);
    assert.equal((await c.req('GET', `/api/draws/${id}/proof.json`)).status, 200);
  });

  test('la política de privacidad avisa que los datos son temporales', async () => {
    assert.match(await (await fetch(`${base}/privacidad`)).text(), /Almacenamiento temporal/);
  });
});

describe('sin EPHEMERAL_STORAGE todo sigue como antes', () => {
  let app;
  let base;
  before(async () => ({ app, base } = await startApp({})));
  after(() => app.server.close());

  test('flag en falso y enlace público habilitado', async () => {
    const c = client(base);
    const me = await c.demo();
    assert.equal(me.ephemeralStorage, false);
    const id = await finalDraw(c, app, 'persistent-pub-01');
    const r = await c.req('POST', `/api/draws/${id}/public`, { public: true });
    assert.equal(r.status, 200);
    assert.ok(r.data.publicUrl.endsWith(`/r/${id}`));
    assert.equal((await fetch(`${base}/r/${id}`)).status, 200);
    assert.doesNotMatch(await (await fetch(`${base}/privacidad`)).text(), /Almacenamiento temporal/);
  });
});
