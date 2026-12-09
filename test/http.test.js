// HTTP layer: cookie/body parsing, static files, rate limiting, error mapping and
// the request edge cases a hostile or broken client can produce.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { parseCookies, cookie, createRateLimiter } from '../src/http.js';
import { startServer, Client, INSTAGRAM_ENV } from './helpers/server.js';
import { createFakeInstagram } from './helpers/fake-instagram.js';

describe('helpers HTTP', () => {
  test('parseCookies decodifica, recorta espacios e ignora partes sin nombre', () => {
    assert.deepEqual(parseCookies('a=1; b = hola%20mundo ;=x; c'), { a: '1', b: 'hola mundo' });
    assert.deepEqual(parseCookies(), {});
    assert.deepEqual(parseCookies('v=a=b'), { v: 'a=b' }, 'el valor puede contener "="');
  });

  test('parseCookies ignora una cookie mal codificada sin perder las demás', () => {
    assert.deepEqual(parseCookies('rota=%E0%A4%A; tb_sid=abc'), { tb_sid: 'abc' });
    assert.deepEqual(parseCookies('x=%'), {});
  });

  test('cookie() arma atributos seguros por defecto', () => {
    assert.equal(cookie('n', 'v w'), 'n=v%20w; Path=/; SameSite=Lax; HttpOnly');
    assert.equal(cookie('n', '', { maxAge: 0, secure: true, path: '/auth' }), 'n=; Path=/auth; SameSite=Lax; Max-Age=0; HttpOnly; Secure');
    assert.equal(cookie('n', 'v', { maxAge: 10.9, httpOnly: false }), 'n=v; Path=/; SameSite=Lax; Max-Age=10');
  });

  test('rate limiter de ventana fija: permite hasta el máximo e informa la espera', () => {
    const limit = createRateLimiter();
    for (let i = 0; i < 3; i++) assert.equal(limit('k', 3, 60_000), 0);
    const wait = limit('k', 3, 60_000);
    assert.ok(wait > 0 && wait <= 60, `espera ${wait}`);
    assert.equal(limit('otra', 3, 60_000), 0, 'las claves son independientes');
  });

  test('rate limiter: al vencer la ventana se reinicia', async () => {
    const limit = createRateLimiter();
    assert.equal(limit('k', 1, 20), 0);
    assert.ok(limit('k', 1, 20) > 0);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(limit('k', 1, 20), 0);
  });
});

describe('servidor: casos límite de las solicitudes', () => {
  let server;
  before(async () => { server = await startServer(); });
  after(() => server.close());

  test('una cookie mal codificada no rompe la API ni la sesión', async () => {
    const c = new Client(server.base);
    await c.demo();
    c.cookies.rota = '%E0%A4%A';
    const me = await c.req('GET', '/api/me');
    assert.equal(me.status, 200);
    assert.equal(me.data.account.kind, 'demo', 'la sesión válida se sigue leyendo');
    assert.equal((await c.req('GET', '/api/media')).status, 200);
  });

  test('una ruta con codificación inválida responde 404, no 500', async () => {
    const r = await fetch(`${server.base}/js/%E0%A4%A.js`);
    assert.equal(r.status, 404);
    assert.match(r.headers.get('content-type'), /text\/html/);
  });

  test('HEAD funciona en /healthz y en páginas (monitores de disponibilidad)', async () => {
    for (const p of ['/healthz', '/privacidad', '/', '/css/styles.css']) {
      const r = await fetch(server.base + p, { method: 'HEAD' });
      assert.equal(r.status, 200, p);
      assert.equal((await r.text()).length, 0, `${p}: HEAD sin cuerpo`);
    }
  });

  test('una ruta de API inexistente responde JSON 404 con cualquier método', async () => {
    for (const method of ['GET', 'POST', 'DELETE']) {
      const r = await fetch(`${server.base}/api/no-existe`, { method });
      assert.equal(r.status, 404, method);
      assert.match(r.headers.get('content-type'), /application\/json/, method);
      assert.deepEqual(await r.json(), { error: 'No encontrado' });
    }
  });

  test('archivos estáticos: tipo, ETag y 304', async () => {
    const r = await fetch(`${server.base}/js/app.js`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/javascript/);
    const etag = r.headers.get('etag');
    assert.ok(etag);
    const again = await fetch(`${server.base}/js/app.js`, { headers: { 'If-None-Match': etag } });
    assert.equal(again.status, 304);
    assert.equal((await fetch(`${server.base}/favicon.svg`)).headers.get('content-type'), 'image/svg+xml');
  });

  test('las rutas internas de la SPA sirven app.html; los .html directos no', async () => {
    for (const p of ['/app', '/app/draws', '/app/post/demo_1', '/app/draw/XXXX-XXXX']) {
      const r = await fetch(server.base + p);
      assert.equal(r.status, 200, p);
      assert.match(await r.text(), /<script type="module" src="\/js\/app.js">/, p);
    }
    assert.equal((await fetch(`${server.base}/app.html`)).status, 404);
    assert.equal((await fetch(`${server.base}/index.html`)).status, 404);
  });

  test('no se puede salir de public/ ni de src/shared/ con rutas manipuladas', async () => {
    for (const p of ['/../src/config.js', '/%2e%2e/src/config.js', '/shared/..%2Fdb.js', '/shared/..%2F..%2Fpackage.json',
      '/shared/%2F..%2F..%2Fsrc%2Fdb.js', '/..%5Csrc%5Cconfig.js', '/js/..%2F..%2Fsrc%2Fapp.js', '/shared/../../.env']) {
      const r = await fetch(server.base + p);
      assert.equal(r.status, 404, p);
      assert.doesNotMatch(await r.text(), /import |TOKEN_ENCRYPTION_KEY/, p);
    }
  });

  test('cabeceras de seguridad en todas las respuestas, sin HSTS en HTTP', async () => {
    for (const p of ['/', '/api/me', '/r/NOPE', '/js/app.js']) {
      const r = await fetch(server.base + p);
      assert.match(r.headers.get('content-security-policy'), /default-src 'self'.*frame-ancestors 'none'/, p);
      assert.equal(r.headers.get('x-content-type-options'), 'nosniff', p);
      assert.equal(r.headers.get('x-frame-options'), 'DENY', p);
      assert.equal(r.headers.get('strict-transport-security'), null, p);
    }
  });

  test('POST de API: exige JSON (415), JSON válido (400) y limita el tamaño (413)', async () => {
    const c = new Client(server.base);
    await c.demo();
    const send = (body, type) => fetch(`${server.base}/api/imports`, {
      method: 'POST',
      headers: { 'Content-Type': type, 'X-CSRF-Token': c.csrf, Cookie: `tb_sid=${c.cookies.tb_sid}` },
      body,
    });
    assert.equal((await send('mediaId=demo_1', 'application/x-www-form-urlencoded')).status, 415);
    assert.equal((await send('{"mediaId":', 'application/json')).status, 400);
    const big = await send(JSON.stringify({ mediaId: 'demo_1', pad: 'x'.repeat(300 * 1024) }), 'application/json');
    assert.equal(big.status, 413);
    assert.equal((await big.json()).error, 'La solicitud es demasiado grande.');
  });

  test('cuerpos JSON con forma inesperada se rechazan con 400, nunca 500', async () => {
    const c = new Client(server.base);
    await c.demo();
    const imp = await c.importAndWait(server, 'demo_6');
    for (const body of ['null', '[]', '"texto"', '42', '{"mediaId":{"$gt":""}}']) {
      assert.equal((await c.req('POST', '/api/imports', body)).status, 400, `imports ${body}`);
      assert.equal((await c.req('POST', '/api/draws', body)).status, 400, `draws ${body}`);
      assert.equal((await c.req('POST', '/api/media/resolve', body)).status, 400, `resolve ${body}`);
    }
    for (const rules of [null, [], 'x', 5]) {
      const r = await c.req('POST', `/api/imports/${imp.id}/preview`, { rules });
      assert.ok([200, 400].includes(r.status), `preview rules=${JSON.stringify(rules)} → ${r.status}`);
    }
    assert.equal((await c.req('POST', `/api/imports/${imp.id}/preview`, { rules: [] })).status, 400);
  });

  test('una sesión vencida o inventada no da acceso', async () => {
    const c = new Client(server.base);
    await c.demo();
    server.db.prepare('UPDATE sessions SET expires_at = ?').run(Date.now() - 1);
    assert.equal((await c.req('GET', '/api/media')).status, 401);
    const fake = new Client(server.base);
    fake.cookies.tb_sid = crypto.randomBytes(32).toString('base64url');
    assert.equal((await fake.req('GET', '/api/draws')).status, 401);
    fake.cookies.tb_sid = 'x'.repeat(500);
    assert.equal((await fake.req('GET', '/api/draws')).status, 401);
  });

  test('miniaturas de la demo: válidas, inexistentes y cacheables', async () => {
    const ok = await fetch(`${server.base}/demo/thumb/1.svg`);
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('content-type'), 'image/svg+xml');
    assert.match(ok.headers.get('cache-control'), /max-age=86400/);
    assert.match(await ok.text(), /^<svg[^>]+xmlns/);
    assert.equal((await fetch(`${server.base}/demo/thumb/99.svg`)).status, 404);
  });

  test('estado de eliminación: código inexistente responde 404 sin reflejar HTML', async () => {
    const r = await fetch(`${server.base}/eliminar-datos/estado?codigo=${encodeURIComponent('<b>x</b>')}`);
    assert.equal(r.status, 404);
    const html = await r.text();
    assert.ok(!html.includes('<b>x</b>'));
    assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;'));
  });

  test('resultado público inexistente: 404 amable', async () => {
    const r = await fetch(`${server.base}/r/AAAA-BBBB-CCCC-DDDD`);
    assert.equal(r.status, 404);
    assert.match(await r.text(), /Resultado no disponible/);
  });
});

describe('servidor: límites de frecuencia', () => {
  let server;
  before(async () => { server = await startServer(); });
  after(() => server.close());

  test('los sorteos se limitan por IP (30/min) con Retry-After', async () => {
    const c = new Client(server.base);
    await c.demo();
    const imp = await c.importAndWait(server, 'demo_6');
    const statuses = [];
    for (let i = 0; i < 31; i++) {
      const r = await c.req('POST', '/api/draws', { importId: imp.id, mode: 'test', idempotencyKey: `rate-key-${String(i).padStart(4, '0')}`, rules: {} });
      statuses.push(r.status);
      if (r.status === 429) {
        assert.ok(Number(r.headers.get('retry-after')) > 0);
        assert.match(r.data.error, /Demasiadas solicitudes/);
      }
    }
    assert.deepEqual(statuses.slice(0, 30), Array(30).fill(200));
    assert.equal(statuses[30], 429);
    assert.equal((await c.req('GET', '/api/draws')).status, 200, 'el resto de la API sigue disponible');
  });

  test('las páginas públicas también se limitan, con respuesta en texto', async () => {
    let last;
    for (let i = 0; i < 121; i++) last = await fetch(`${server.base}/r/NOPE-${i}`);
    assert.equal(last.status, 429);
    assert.match(last.headers.get('content-type'), /text\/plain/);
  });
});

describe('servidor: IP real detrás de un proxy (TRUST_PROXY)', () => {
  test('sin TRUST_PROXY se ignora X-Forwarded-For (no se puede evadir el límite)', async () => {
    const server = await startServer();
    try {
      let last;
      for (let i = 0; i < 31; i++) last = await fetch(`${server.base}/auth/instagram`, { redirect: 'manual', headers: { 'X-Forwarded-For': `10.0.0.${i}` } });
      assert.equal(last.status, 429);
    } finally { await server.close(); }
  });

  test('con TRUST_PROXY=1 cada IP de X-Forwarded-For tiene su propio límite', async () => {
    const server = await startServer({ env: { TRUST_PROXY: '1' } });
    try {
      let last;
      for (let i = 0; i < 31; i++) last = await fetch(`${server.base}/auth/instagram`, { redirect: 'manual', headers: { 'X-Forwarded-For': `10.0.0.${i}, 172.16.0.1` } });
      assert.equal(last.status, 302);
    } finally { await server.close(); }
  });
});

describe('servidor: errores de Instagram se traducen a mensajes claros', () => {
  let server;
  let ig;
  before(async () => {
    ig = createFakeInstagram();
    server = await startServer({ env: INSTAGRAM_ENV, fetch: ig.fetch });
  });
  after(() => server.close());

  const cases = [
    ['límite de Instagram', { status: 400, body: { error: { message: 'Application request limit reached', code: 4 } } }, 429, 'rate_limit'],
    ['caída de Instagram', { status: 503, body: { error: { message: 'Service unavailable', code: 2, is_transient: true } } }, 502, 'upstream'],
    ['error permanente', { status: 400, body: { error: { message: 'Invalid parameter', code: 100 } } }, 502, 'upstream'],
    ['publicación ajena o borrada', { status: 403, body: { error: { message: 'Permissions error', code: 10 } } }, 502, 'upstream'],
  ];
  for (const [name, failure, status, code] of cases) {
    test(`${name} → ${status}`, async () => {
      const c = new Client(server.base);
      await c.oauth('codeA');
      ig.failNext(/\/me\/media$/, { times: 3, ...failure });
      const r = await c.req('GET', '/api/media');
      assert.equal(r.status, status);
      assert.equal(r.data.code, code);
      assert.ok(!/Application request|Invalid parameter|access_token/.test(r.data.error), 'no filtra el mensaje crudo de la API');
    });
  }

  test('una publicación que no es de la cuenta conectada → 404', async () => {
    const c = new Client(server.base);
    await c.oauth('codeA');
    const r = await c.req('POST', '/api/imports', { mediaId: 'mB1' });
    assert.equal(r.status, 404);
    assert.match(r.data.error, /No encontramos esa publicación/);
  });

  test('un enlace pegado que no es de Instagram se rechaza con 400', async () => {
    const c = new Client(server.base);
    await c.oauth('codeA');
    for (const url of ['', 'https://example.com/p/AAA111/', 'javascript:alert(1)', 'instagram.com/stories/x/1']) {
      assert.equal((await c.req('POST', '/api/media/resolve', { url })).status, 400, url);
    }
  });

  test('errores inesperados no filtran detalles internos', async () => {
    const c = new Client(server.base);
    await c.oauth('codeA');
    const original = server.app.importer.start;
    server.app.importer.start = () => { throw new Error('SQLITE_CORRUPT at /secret/path'); };
    try {
      const r = await c.req('POST', '/api/imports', { mediaId: 'mA1', refresh: true });
      assert.equal(r.status, 500);
      assert.equal(r.data.error, 'Ocurrió un error inesperado. Probá de nuevo.');
    } finally { server.app.importer.start = original; }
  });
});

describe('callbacks de Meta', () => {
  let server;
  before(async () => { server = await startServer({ env: INSTAGRAM_ENV, fetch: createFakeInstagram().fetch }); });
  after(() => server.close());

  const sign = (payload, secret = 'app-secret') => {
    const p = Buffer.from(JSON.stringify({ algorithm: 'HMAC-SHA256', ...payload })).toString('base64url');
    return `${crypto.createHmac('sha256', secret).update(p).digest('base64url')}.${p}`;
  };
  const post = (path, signed) => fetch(server.base + path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `signed_request=${encodeURIComponent(signed)}` });

  test('desautorizar borra la cuenta y su sesión (por id de Instagram o id con alcance)', async () => {
    for (const [code, metaId] of [['codeA', '1001'], ['codeB', 'scoped-b']]) {
      const c = new Client(server.base);
      await c.oauth(code);
      const r = await post('/meta/deauthorize', sign({ user_id: metaId }));
      assert.equal(r.status, 200);
      assert.deepEqual(await r.json(), { ok: true });
      assert.equal((await c.req('GET', '/api/media')).status, 401, code);
    }
  });

  test('firma de otra app o sin user_id → 400 y no borra nada', async () => {
    const c = new Client(server.base);
    await c.oauth('codeA');
    assert.equal((await post('/meta/deauthorize', sign({ user_id: '1001' }, 'otro-secreto'))).status, 400);
    assert.equal((await post('/meta/data-deletion', sign({ issued_at: 1 }))).status, 400);
    assert.equal((await c.req('GET', '/api/media')).status, 200);
  });

  test('el pedido de borrado devuelve un código consultable', async () => {
    const r = await post('/meta/data-deletion', sign({ user_id: 'nadie' }));
    const body = await r.json();
    assert.match(body.confirmation_code, /^[\w-]{16}$/);
    assert.equal(body.url, `${server.base}/eliminar-datos/estado?codigo=${body.confirmation_code}`);
    const status = await fetch(body.url);
    assert.equal(status.status, 200);
    assert.match(await status.text(), /Datos eliminados/);
  });
});
