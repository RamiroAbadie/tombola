import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { verifyProof } from '../src/engine.js';

// ------------------------------------------------------------ fake Instagram
const PROFILES = {
  codeA: { user_id: '1001', id: 'scoped-a', username: 'marca_a', account_type: 'BUSINESS' },
  codeB: { user_id: '2002', id: 'scoped-b', username: 'creadora_b', account_type: 'MEDIA_CREATOR' },
};
const MEDIA = {
  1001: [{ id: 'mA1', media_type: 'IMAGE', media_url: 'https://scontent.cdninstagram.com/a.jpg', permalink: 'https://www.instagram.com/p/AAA111/', timestamp: '2026-11-01T10:00:00+0000', comments_count: 120, username: 'marca_a' }],
  2002: [{ id: 'mB1', media_type: 'VIDEO', thumbnail_url: 'https://scontent.cdninstagram.com/b.jpg', permalink: 'https://www.instagram.com/reel/BBB222/', timestamp: '2026-11-02T10:00:00+0000', comments_count: 3, username: 'creadora_b' }],
};
const comments = Array.from({ length: 120 }, (_, i) => ({ id: `c${i}`, text: `@amigo${i % 7} @otro${i % 5} quiero!`, timestamp: new Date(Date.UTC(2026, 10, 1, 12, i)).toISOString(), username: `fan${i % 40}`, from: { id: `u${i % 40}`, username: `fan${i % 40}` } }));

function fakeInstagram() {
  const tokenUser = (t) => (t?.startsWith('LONG-') ? t.slice(5) : null);
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  return async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.host === 'api.instagram.com' && url.pathname === '/oauth/access_token') {
      const form = init.body;
      const p = PROFILES[form.get('code')];
      if (!p || form.get('client_secret') !== 'app-secret') return json({ error_type: 'OAuthException', code: 400, error_message: 'Matching code was not found' }, 400);
      return json({ data: [{ access_token: `SHORT-${p.user_id}`, user_id: p.user_id, permissions: 'instagram_business_basic,instagram_business_manage_comments' }] });
    }
    if (url.pathname === '/access_token') return json({ access_token: `LONG-${url.searchParams.get('access_token').slice(6)}`, token_type: 'bearer', expires_in: 5184000 });
    const uid = tokenUser(url.searchParams.get('access_token'));
    if (!uid) return json({ error: { message: 'Invalid OAuth access token', type: 'OAuthException', code: 190 } }, 400);
    const path = url.pathname.replace(/^\/v[\d.]+\//, '');
    const fields = url.searchParams.get('fields') || '';
    if (path === 'me') return json(Object.values(PROFILES).find((p) => p.user_id === uid));
    // Simulates the documented limitation: caption not available → client must fall back.
    if (fields.includes('caption')) return json({ error: { message: '(#100) Tried accessing nonexisting field (caption)', type: 'OAuthException', code: 100 } }, 400);
    if (path === 'me/media') return json({ data: MEDIA[uid], paging: { cursors: { after: 'x' } } });
    const m = Object.values(MEDIA).flat().find((x) => path === x.id || path === `${x.id}/comments`);
    if (!m) return json({ error: { message: 'Unsupported get request', code: 100 } }, 400);
    if (path === m.id) return json(m);
    const list = m.id === 'mA1' ? comments : [];
    const offset = Number(url.searchParams.get('after') || 0);
    const page = list.slice(offset, offset + 50);
    const next = offset + 50 < list.length ? String(offset + 50) : null;
    return json({ data: page, paging: next ? { cursors: { after: next }, next: `https://graph.instagram.com/next?after=${next}` } : { cursors: {} } });
  };
}

// ------------------------------------------------------------ harness
let app;
let base;
const config = loadConfig({
  skipDotEnv: true,
  dataDir: ':memory:',
  env: { INSTAGRAM_APP_ID: 'app-id', INSTAGRAM_APP_SECRET: 'app-secret', PUBLIC_BASE_URL: 'http://localhost:0', NODE_ENV: 'test' },
});

before(async () => {
  app = createApp(config, { fetch: fakeInstagram(), sleep: async () => {}, demo: { latencyMs: 0, flaky: false, retryBaseMs: 1 }, log: {} });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(() => app.server.close());

class Client {
  constructor() { this.cookies = {}; this.csrf = null; }
  async req(method, path, body, headers = {}) {
    const res = await fetch(base + path, {
      method,
      redirect: 'manual',
      headers: {
        Cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; '),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(this.csrf && method !== 'GET' ? { 'X-CSRF-Token': this.csrf } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';');
      const [k, v] = kv.split('=');
      if (/Max-Age=0/.test(c)) delete this.cookies[k]; else this.cookies[k] = v;
    }
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }
  async me() { const r = await this.req('GET', '/api/me'); this.csrf = r.data.csrf; return r.data; }
  async demo() { await this.req('POST', '/api/demo/start', {}, { 'X-Requested-With': 'tombola' }); return this.me(); }
  async oauth(code) {
    const start = await this.req('GET', '/auth/instagram');
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    const cb = await this.req('GET', `/auth/instagram/callback?code=${code}%23_&state=${state}`);
    await this.me();
    return cb;
  }
  async importAndWait(mediaId) {
    let r = await this.req('POST', '/api/imports', { mediaId });
    await app.importer.wait(r.data.id);
    r = await this.req('GET', `/api/imports/${r.data.id}`);
    return r.data;
  }
}

const sign = (payload) => {
  const p = Buffer.from(JSON.stringify({ algorithm: 'HMAC-SHA256', ...payload })).toString('base64url');
  return `${crypto.createHmac('sha256', 'app-secret').update(p).digest('base64url')}.${p}`;
};

// ------------------------------------------------------------ tests
describe('autenticación', () => {
  test('OAuth: el state se valida y una conexión válida crea la sesión', async () => {
    const c = new Client();
    const start = await c.req('GET', '/auth/instagram');
    assert.equal(start.status, 302);
    const loc = new URL(start.headers.get('location'));
    assert.equal(loc.origin + loc.pathname, 'https://www.instagram.com/oauth/authorize');
    assert.equal(loc.searchParams.get('scope'), 'instagram_business_basic,instagram_business_manage_comments');
    assert.equal(loc.searchParams.get('response_type'), 'code');

    const bad = await c.req('GET', '/auth/instagram/callback?code=codeA&state=otro');
    assert.equal(bad.headers.get('location'), '/?error=state');
    const noCookie = await new Client().req('GET', `/auth/instagram/callback?code=codeA&state=${loc.searchParams.get('state')}`);
    assert.equal(noCookie.headers.get('location'), '/?error=state');

    const ok = await c.oauth('codeA');
    assert.equal(ok.headers.get('location'), '/app');
    const me = await c.me();
    assert.equal(me.account.username, 'marca_a');
    assert.ok(me.csrf);
  });

  test('el token queda cifrado en la base y la sesión se guarda como hash', async () => {
    const row = app.db.prepare(`SELECT token_enc FROM accounts WHERE ig_user_id = '1001'`).get();
    assert.ok(row.token_enc && !row.token_enc.includes('LONG-1001'));
    const sessions = app.db.prepare('SELECT id_hash FROM sessions').all();
    assert.ok(sessions.every((s) => /^[0-9a-f]{64}$/.test(s.id_hash)));
  });

  test('código inválido o cancelación vuelven al inicio con un mensaje', async () => {
    const c = new Client();
    assert.equal((await c.oauth('codeX')).headers.get('location'), '/?error=oauth');
    const start = await c.req('GET', '/auth/instagram');
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    assert.equal((await c.req('GET', `/auth/instagram/callback?error=access_denied&state=${state}`)).headers.get('location'), '/?error=denied');
  });

  test('CSRF: sin token, con token ajeno u otro origen se rechaza', async () => {
    const c = new Client();
    await c.demo();
    const csrf = c.csrf;
    c.csrf = null;
    assert.equal((await c.req('POST', '/api/logout', {})).status, 403);
    assert.equal((await c.req('POST', '/api/logout', {}, { 'X-CSRF-Token': 'falso' })).status, 403);
    assert.equal((await c.req('POST', '/api/logout', {}, { 'X-CSRF-Token': csrf, Origin: 'https://evil.example' })).status, 403);
    assert.equal((await c.req('POST', '/api/demo/start', {})).status, 403, 'demo sin cabecera');
    assert.equal((await new Client().req('GET', '/api/media')).status, 401, 'sin sesión');
  });
});

describe('flujo con Instagram (API simulada)', () => {
  test('publicaciones, enlace pegado, importación paginada y sorteo verificable', async () => {
    const c = new Client();
    await c.oauth('codeA');
    const media = await c.req('GET', '/api/media');
    assert.equal(media.status, 200);
    assert.equal(media.data.items[0].id, 'mA1');
    assert.equal(media.data.items[0].caption, null, 'sin caption: fallback de campos');

    const resolved = await c.req('POST', '/api/media/resolve', { url: 'https://www.instagram.com/p/AAA111/?igsh=xyz' });
    assert.equal(resolved.data.media.id, 'mA1');
    assert.equal((await c.req('POST', '/api/media/resolve', { url: 'https://www.instagram.com/p/ZZZ/' })).status, 404);

    const imp = await c.importAndWait('mA1');
    assert.equal(imp.status, 'complete');
    assert.equal(imp.fetched, 120);
    assert.equal(imp.pages, 3);

    const prev = await c.req('POST', `/api/imports/${imp.id}/preview`, { rules: { minMentions: 2 } });
    assert.equal(prev.data.stats.participants, 40);

    const draw = await c.req('POST', '/api/draws', { importId: imp.id, mode: 'final', idempotencyKey: 'key-final-0001', rules: { winners: 3, alternates: 2, minMentions: 2 }, expectedEntriesHash: prev.data.entriesHash });
    assert.equal(draw.status, 200);
    const proof = (await c.req('GET', `/api/draws/${draw.data.id}/proof.json`)).data;
    assert.deepEqual(verifyProof(proof), []);
    assert.equal(proof.winners.length, 3);
    assert.equal(new Set([...proof.winners, ...proof.alternates]).size, 5);
  });

  test('aislamiento: una cuenta no ve ni toca datos de otra', async () => {
    const a = new Client();
    await a.oauth('codeA');
    const b = new Client();
    await b.oauth('codeB');
    const impA = await a.importAndWait('mA1');
    const drawA = await a.req('POST', '/api/draws', { importId: impA.id, mode: 'test', idempotencyKey: 'key-iso-00001', rules: {} });

    assert.equal((await b.req('GET', `/api/imports/${impA.id}`)).status, 404);
    assert.equal((await b.req('POST', `/api/imports/${impA.id}/preview`, { rules: {} })).status, 404);
    assert.equal((await b.req('POST', '/api/draws', { importId: impA.id, mode: 'test', idempotencyKey: 'key-iso-00002', rules: {} })).status, 404);
    assert.equal((await b.req('GET', `/api/draws/${drawA.data.id}`)).status, 404);
    assert.equal((await b.req('GET', `/api/draws/${drawA.data.id}/proof.json`)).status, 404);
    assert.equal((await b.req('POST', `/api/draws/${drawA.data.id}/disqualify`, { username: 'x' })).status, 404);
    assert.equal((await b.req('POST', `/api/draws/${drawA.data.id}/public`, { public: true })).status, 404);
    assert.equal((await b.req('POST', '/api/imports', { mediaId: 'mA1' })).status, 404, 'publicación de otra cuenta');
    assert.ok(!(await b.req('GET', '/api/draws')).data.draws.some((d) => d.id === drawA.data.id));
  });
});

describe('sorteos', () => {
  let c;
  let imp;
  before(async () => {
    c = new Client();
    await c.demo();
    imp = await c.importAndWait('demo_1');
  });

  test('solicitudes concurrentes con la misma clave generan un único sorteo', async () => {
    const body = { importId: imp.id, mode: 'final', idempotencyKey: 'concurrent-key-1', rules: { winners: 2 } };
    const results = await Promise.all(Array.from({ length: 12 }, () => c.req('POST', '/api/draws', body)));
    const ids = new Set(results.map((r) => r.data.id));
    assert.equal(ids.size, 1);
    assert.equal(results.filter((r) => r.data.reused === false).length, 1);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM draws WHERE idempotency_key = ?').get('concurrent-key-1').n, 1);
  });

  test('si la lista cambió desde la vista previa, el sorteo definitivo se rechaza', async () => {
    const r = await c.req('POST', '/api/draws', { importId: imp.id, mode: 'final', idempotencyKey: 'changed-key-01', rules: {}, expectedEntriesHash: 'f'.repeat(64) });
    assert.equal(r.status, 409);
    assert.equal(r.data.code, 'entries_changed');
  });

  test('validación de datos del sorteo en el backend', async () => {
    assert.equal((await c.req('POST', '/api/draws', { importId: imp.id, mode: 'final', idempotencyKey: 'x', rules: {} })).status, 400);
    assert.equal((await c.req('POST', '/api/draws', { importId: imp.id, mode: 'otro', idempotencyKey: 'valid-key-123', rules: {} })).status, 400);
    assert.equal((await c.req('POST', '/api/draws', { importId: imp.id, mode: 'final', idempotencyKey: 'valid-key-123', rules: { winners: -1 } })).status, 400);
    assert.equal((await c.req('POST', '/api/draws', { importId: imp.id, mode: 'final', idempotencyKey: 'valid-key-124', rules: { requiredWords: ['zzzz-nadie'] } })).status, 422);
    const raw = await fetch(`${base}/api/draws`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': c.csrf, Cookie: `tb_sid=${c.cookies.tb_sid}` }, body: '{bad json' });
    assert.equal(raw.status, 400);
  });

  test('una importación incompleta solo permite sorteos de prueba', async () => {
    app.db.prepare(`UPDATE imports SET status = 'error' WHERE id = ?`).run(imp.id);
    const final = await c.req('POST', '/api/draws', { importId: imp.id, mode: 'final', idempotencyKey: 'incomplete-01', rules: {} });
    assert.equal(final.status, 409);
    assert.equal(final.data.code, 'import_incomplete');
    const t = await c.req('POST', '/api/draws', { importId: imp.id, mode: 'test', idempotencyKey: 'incomplete-02', rules: {} });
    assert.equal(t.status, 200);
    assert.equal((await c.req('POST', `/api/draws/${t.data.id}/public`, { public: true })).status, 409, 'prueba no se publica');
    app.db.prepare(`UPDATE imports SET status = 'complete' WHERE id = ?`).run(imp.id);
  });

  test('descalificar promueve al suplente y conserva el resultado original con historial íntegro', async () => {
    const r = await c.req('POST', '/api/draws', { importId: imp.id, mode: 'final', idempotencyKey: 'disq-key-0001', rules: { winners: 2, alternates: 2 } });
    const d = (await c.req('GET', `/api/draws/${r.data.id}`)).data;
    const [w1] = d.winners;
    const [a1, a2] = d.alternates;
    const after1 = (await c.req('POST', `/api/draws/${d.id}/disqualify`, { username: w1, reason: 'No sigue la cuenta' })).data;
    assert.equal(after1.winners[0], a1);
    assert.deepEqual(after1.alternates, [a2]);
    assert.deepEqual(after1.original.winners, d.winners);
    assert.equal(after1.disqualified[0].reason, 'No sigue la cuenta');
    assert.equal((await c.req('POST', `/api/draws/${d.id}/disqualify`, { username: w1 })).status, 409, 'ya descalificado');
    await c.req('POST', `/api/draws/${d.id}/disqualify`, { username: a2 });
    const after3 = (await c.req('POST', `/api/draws/${d.id}/disqualify`, { username: a1 })).data;
    assert.equal(after3.winners[0], null, 'sin suplentes queda vacante');
    const proof = (await c.req('GET', `/api/draws/${d.id}/proof.json`)).data;
    assert.equal(proof.events.length, 3);
    assert.deepEqual(verifyProof(proof), []);
    // Un cambio silencioso en la base rompe la cadena de hashes.
    app.db.prepare(`UPDATE draw_events SET payload_json = replace(payload_json, 'No sigue', 'Sí sigue') WHERE draw_id = ?`).run(d.id);
    assert.ok(verifyProof((await c.req('GET', `/api/draws/${d.id}/proof.json`)).data).length > 0);
  });

  test('enlace público: solo si el organizador lo activa y sin datos privados', async () => {
    const r = await c.req('POST', '/api/draws', { importId: imp.id, mode: 'final', idempotencyKey: 'public-key-01', rules: { title: '<script>alert(1)</script>' } });
    assert.equal((await fetch(`${base}/r/${r.data.id}`)).status, 404);
    await c.req('POST', `/api/draws/${r.data.id}/public`, { public: true });
    const page = await (await fetch(`${base}/r/${r.data.id}`)).text();
    assert.ok(page.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(!page.includes('<script>alert(1)'));
    const proof = (await c.req('GET', `/api/draws/${r.data.id}/proof.json`)).data;
    const loser = proof.entries.map((e) => e[0]).find((u) => !proof.winners.includes(u) && !proof.alternates.includes(u));
    assert.ok(!page.includes(`@${loser}<`), 'no expone participantes');
    assert.ok(page.includes('Demostración'));
    await c.req('POST', `/api/draws/${r.data.id}/public`, { public: false });
    assert.equal((await fetch(`${base}/r/${r.data.id}`)).status, 404);
  });

  test('certificado PDF descargable', async () => {
    const { draws } = (await c.req('GET', '/api/draws')).data;
    const res = await fetch(`${base}/api/draws/${draws[0].id}/certificate.pdf`, { headers: { Cookie: `tb_sid=${c.cookies.tb_sid}` } });
    assert.equal(res.headers.get('content-type'), 'application/pdf');
    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
    assert.ok(buf.toString('latin1').trimEnd().endsWith('%%EOF'));
  });
});

describe('privacidad y eliminación de datos', () => {
  test('borrar la cuenta elimina sorteos, comentarios y sesiones', async () => {
    const c = new Client();
    await c.demo();
    const imp = await c.importAndWait('demo_6');
    const r = await c.req('POST', '/api/draws', { importId: imp.id, mode: 'final', idempotencyKey: 'delete-key-01', rules: {} });
    assert.equal((await c.req('POST', '/api/account/delete', {})).status, 200);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM draws WHERE id = ?').get(r.data.id).n, 0);
    assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM comments WHERE import_id = ?').get(imp.id).n, 0);
    assert.equal((await c.req('GET', '/api/media')).status, 401);
  });

  test('callback de eliminación de datos de Meta (signed_request)', async () => {
    const c = new Client();
    await c.oauth('codeB');
    const bad = await fetch(`${base}/meta/data-deletion`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'signed_request=abc.def' });
    assert.equal(bad.status, 400);
    const res = await fetch(`${base}/meta/data-deletion`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `signed_request=${sign({ user_id: '2002' })}` });
    const body = await res.json();
    assert.ok(body.confirmation_code && body.url.includes(body.confirmation_code));
    assert.equal(app.db.prepare(`SELECT COUNT(*) AS n FROM accounts WHERE ig_user_id = '2002'`).get().n, 0);
    assert.equal((await c.req('GET', '/api/media')).status, 401);
    const status = await fetch(`${base}/eliminar-datos/estado?codigo=${body.confirmation_code}`);
    assert.equal(status.status, 200);
  });

  test('cabeceras de seguridad y páginas legales', async () => {
    const res = await fetch(`${base}/privacidad`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-security-policy'), /script-src 'self'/);
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    for (const p of ['/terminos', '/eliminar-datos', '/', '/app', '/shared/rules-shared.js']) assert.equal((await fetch(base + p)).status, 200, p);
    assert.equal((await fetch(`${base}/../src/config.js`)).status, 404);
    assert.equal((await fetch(`${base}/%2e%2e/src/config.js`)).status, 404);
  });
});
