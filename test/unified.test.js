import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';

// ------------------------------------------------------------ fake Meta (Unified login)
// code -> { token, ig accounts assigned to the system user, personal? }
const CODES = {
  codeU: { token: 'SUAT-1', systemUser: 'su-1', accounts: [{ id: '178001', username: 'Creadora_U' }] },
  codeExp: { token: 'SUAT-2', systemUser: 'su-2', accounts: [{ id: '178002', username: 'marca_exp' }], expiresIn: 5_184_000 },
  codePersonal: { token: 'SUAT-3', systemUser: 'su-3', accounts: [{ id: '178003', username: 'personal_p' }], personal: true },
  codeNone: { token: 'SUAT-4', systemUser: 'su-4', accounts: [] },
};
const byToken = Object.fromEntries(Object.values(CODES).map((c) => [c.token, c]));
const MEDIA = { id: 'mU1', media_type: 'IMAGE', media_url: 'https://scontent.cdninstagram.com/u.jpg', permalink: 'https://www.instagram.com/p/UUU111/', timestamp: '2026-12-01T10:00:00+0000', comments_count: 60, username: 'creadora_u' };
const comments = Array.from({ length: 60 }, (_, i) => ({ id: `uc${i}`, text: `@amiga${i % 9} participo`, timestamp: new Date(Date.UTC(2026, 11, 1, 12, i)).toISOString(), username: `seguidor${i % 30}`, from: { id: `f${i % 30}`, username: `seguidor${i % 30}` } }));

const calls = [];
function fakeMeta() {
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  return async (input) => {
    const url = new URL(String(input));
    calls.push(url);
    if (url.host !== 'graph.facebook.com') return json({ error: { message: `unexpected host ${url.host}`, code: 1 } }, 500);
    const path = url.pathname.replace(/^\/v[\d.]+\//, '');
    if (path === 'oauth/access_token') {
      const c = CODES[url.searchParams.get('code')];
      if (!c || url.searchParams.get('client_secret') !== 'meta-secret' || url.searchParams.get('client_id') !== 'meta-app-id') {
        return json({ error: { message: 'Invalid verification code format.', type: 'OAuthException', code: 100 } }, 400);
      }
      return json({ access_token: c.token, token_type: 'bearer', ...(c.expiresIn ? { expires_in: c.expiresIn } : {}) });
    }
    const c = byToken[url.searchParams.get('access_token')];
    if (!c) return json({ error: { message: 'Invalid OAuth access token', type: 'OAuthException', code: 190 } }, 400);
    const acc = c.accounts[0];
    if (path === 'me') return json({ id: c.systemUser });
    if (path === 'me/assigned_instagram_accounts') return json({ data: c.accounts, paging: { cursors: {} } });
    if (path === acc?.id) return json({ id: acc.id, username: acc.username, profile_picture_url: 'https://scontent.cdninstagram.com/pic.jpg' });
    if (path === `${acc?.id}/media`) {
      if (c.personal) return json({ error: { message: '(#10) Access is denied because the instagram account type is not business or creator', type: 'OAuthException', code: 10 } }, 400);
      return json({ data: [MEDIA], paging: { cursors: { after: 'x' } } });
    }
    if (path === 'me/media') return json({ error: { message: 'Tried accessing nonexisting field (media) on node type (User)', code: 100 } }, 400);
    if (path === MEDIA.id) return json(MEDIA);
    if (path === `${MEDIA.id}/comments`) {
      const offset = Number(url.searchParams.get('after') || 0);
      const next = offset + 50 < comments.length ? String(offset + 50) : null;
      return json({ data: comments.slice(offset, offset + 50), paging: next ? { cursors: { after: next }, next: `https://graph.facebook.com/next?after=${next}` } : { cursors: {} } });
    }
    return json({ error: { message: 'Unsupported get request', code: 100 } }, 400);
  };
}

// ------------------------------------------------------------ harness
let app;
let base;
const config = loadConfig({
  skipDotEnv: true,
  dataDir: ':memory:',
  env: { INSTAGRAM_APP_ID: 'meta-app-id', INSTAGRAM_APP_SECRET: 'meta-secret', INSTAGRAM_CONFIG_ID: ' 987654321 ', PUBLIC_BASE_URL: 'https://tombola.example', NODE_ENV: 'test' },
});

before(async () => {
  app = createApp(config, { fetch: fakeMeta(), sleep: async () => {}, demo: { latencyMs: 0, flaky: false, retryBaseMs: 1 }, log: {} });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(() => app.server.close());

class Client {
  constructor() { this.cookies = {}; this.csrf = null; }
  async req(method, path, body) {
    const res = await fetch(base + path, {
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
      if (/Max-Age=0/.test(c)) delete this.cookies[k]; else this.cookies[k] = v;
    }
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }
  async me() { const r = await this.req('GET', '/api/me'); this.csrf = r.data.csrf; return r.data; }
  async oauth(code) {
    const start = await this.req('GET', '/auth/instagram');
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    const cb = await this.req('GET', `/auth/instagram/callback?code=${code}%23_&state=${state}`);
    await this.me();
    return cb;
  }
}

// ------------------------------------------------------------ tests
describe('Unified login (INSTAGRAM_CONFIG_ID)', () => {
  test('la configuración elige Unified solo cuando hay config_id', () => {
    assert.equal(config.instagram.login, 'unified');
    assert.equal(config.instagram.configId, '987654321');
    assert.deepEqual(config.instagram.scopes, ['instagram_basic', 'instagram_manage_comments']);
    const classic = loadConfig({ skipDotEnv: true, dataDir: ':memory:', env: { INSTAGRAM_APP_ID: 'a', INSTAGRAM_APP_SECRET: 'b', INSTAGRAM_CONFIG_ID: '', NODE_ENV: 'test' } });
    assert.equal(classic.instagram.login, 'instagram');
    assert.deepEqual(classic.instagram.scopes, ['instagram_business_basic', 'instagram_business_manage_comments']);
  });

  test('manda al diálogo de Facebook con config_id, sin scope y con state', async () => {
    const start = await new Client().req('GET', '/auth/instagram');
    assert.equal(start.status, 302);
    const loc = new URL(start.headers.get('location'));
    assert.equal(loc.origin + loc.pathname, 'https://www.facebook.com/dialog/oauth');
    assert.equal(loc.searchParams.get('client_id'), 'meta-app-id');
    assert.equal(loc.searchParams.get('config_id'), '987654321');
    assert.equal(loc.searchParams.get('redirect_uri'), 'https://tombola.example/auth/instagram/callback');
    assert.equal(loc.searchParams.get('response_type'), 'code');
    assert.equal(loc.searchParams.get('override_default_response_type'), 'true');
    assert.equal(loc.searchParams.get('scope'), null);
    assert.ok(loc.searchParams.get('state'));
  });

  test('conecta la cuenta asignada, con token sin vencimiento y sin renovación', async () => {
    calls.length = 0;
    const c = new Client();
    const cb = await c.oauth('codeU');
    assert.equal(cb.headers.get('location'), '/app');
    const me = await c.me();
    assert.equal(me.account.username, 'creadora_u');
    assert.equal(me.account.picture, 'https://scontent.cdninstagram.com/pic.jpg');

    const exchange = calls.find((u) => u.pathname.endsWith('/oauth/access_token'));
    assert.equal(exchange.searchParams.get('redirect_uri'), 'https://tombola.example/auth/instagram/callback');
    assert.equal(exchange.searchParams.get('code'), 'codeU');

    const row = app.db.prepare(`SELECT * FROM accounts WHERE ig_user_id = '178001'`).get();
    assert.equal(row.ig_scoped_id, 'su-1');
    assert.ok(row.token_expires_at - Date.now() > 5 * 365 * 86_400_000, 'sin expires_in el token se toma como permanente');
    assert.ok(!row.token_enc.includes('SUAT-1'));

    // Even an "old" token close to expiry is not refreshed: Unified tokens are managed by Meta.
    app.db.prepare('UPDATE accounts SET token_refreshed_at = ?, token_expires_at = ? WHERE id = ?').run(Date.now() - 30 * 86_400_000, Date.now() + 5 * 86_400_000, row.id);
    calls.length = 0;
    const media = await c.req('GET', '/api/media');
    assert.equal(media.status, 200);
    assert.deepEqual(media.data.items.map((m) => m.id), ['mU1']);
    assert.ok(calls.every((u) => u.host === 'graph.facebook.com'));
    assert.ok(calls.some((u) => u.pathname.endsWith('/178001/media')));
    assert.ok(!calls.some((u) => /refresh|ig_refresh_token|system_user_access_tokens/.test(u.href)));
  });

  test('importa todos los comentarios desde graph.facebook.com', async () => {
    const c = new Client();
    await c.oauth('codeU');
    const resolved = await c.req('POST', '/api/media/resolve', { url: 'https://www.instagram.com/p/UUU111/' });
    assert.equal(resolved.data.media.id, 'mU1');
    let r = await c.req('POST', '/api/imports', { mediaId: 'mU1' });
    await app.importer.wait(r.data.id);
    r = await c.req('GET', `/api/imports/${r.data.id}`);
    assert.equal(r.data.status, 'complete');
    assert.equal(r.data.fetched, 60);
  });

  test('si Meta informa el vencimiento, se usa ese', async () => {
    await new Client().oauth('codeExp');
    const row = app.db.prepare(`SELECT token_expires_at FROM accounts WHERE ig_user_id = '178002'`).get();
    const days = (row.token_expires_at - Date.now()) / 86_400_000;
    assert.ok(days > 59 && days <= 60);
  });

  test('una cuenta personal vuelve con error=personal y no crea sesión', async () => {
    const c = new Client();
    const cb = await c.oauth('codePersonal');
    assert.equal(cb.headers.get('location'), '/?error=personal');
    assert.equal((await c.me()).account, null);
  });

  test('sin cuenta de Instagram elegida vuelve con error=no_account', async () => {
    const cb = await new Client().oauth('codeNone');
    assert.equal(cb.headers.get('location'), '/?error=no_account');
  });

  test('un código inválido vuelve con error=oauth', async () => {
    const cb = await new Client().oauth('codeMalo');
    assert.equal(cb.headers.get('location'), '/?error=oauth');
  });

  test('la política de privacidad nombra los permisos de Unified login', async () => {
    const r = await new Client().req('GET', '/privacidad');
    assert.match(r.data, /<code>instagram_basic<\/code> e <code>instagram_manage_comments<\/code>/);
    assert.doesNotMatch(r.data, /instagram_business_basic/);
  });
});
