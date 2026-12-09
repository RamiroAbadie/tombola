import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { randomId, safeEqual, parseSignedRequest, redact } from './security.js';
import { parseCookies, cookie, addCookie, readJson, readBody, send, redirect, serveStatic, createRateLimiter, securityHeaders } from './http.js';
import { InstagramClient, shortcodeFromUrl } from './instagram.js';
import { demoProvider, demoThumbSvg } from './demo.js';
import { createImporter, importView } from './importer.js';
import * as draws from './draws.js';
import * as accounts from './accounts.js';
import { certificatePdf } from './pdf.js';
import * as pages from './pages.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const SHARED_DIR = path.join(ROOT, 'src', 'shared');

const SESSION_COOKIE = 'tb_sid';
const STATE_COOKIE = 'tb_oauth';

export function createApp(config, { fetch = globalThis.fetch, sleep, demo = {}, db = openDb(config.dbFile), log = console } = {}) {
  const ig = new InstagramClient(config, { fetch, sleep });
  const importer = createImporter({ db, sleep, retryBaseMs: demo.retryBaseMs ?? 800, onError: (e) => log.warn?.('[import]', redact(e.message)) });
  importer.recoverInterrupted();
  const limit = createRateLimiter();
  const origin = new URL(config.baseUrl).origin;
  const demoProv = demoProvider(demo);

  const providerFor = async (account) => {
    if (account.kind === 'demo') return demoProv;
    const token = await accounts.getAccessToken(db, config.encryptionKey, ig, account);
    return ig.provider(token, account.username, account.ig_user_id);
  };

  const setSession = (res, accountId) => {
    const s = accounts.createSession(db, accountId, config.retention.sessionDays);
    addCookie(res, cookie(SESSION_COOKIE, s.sid, { maxAge: s.maxAge, secure: config.secureCookies }));
  };

  const ipOf = (req) => (config.trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '') || req.socket.remoteAddress || '?';

  /** Maps provider/API errors to user-facing HTTP errors. */
  const apiFail = (err) => {
    if (err.status) return err;
    if (err.kind === 'token') return new draws.HttpError(401, 'La conexión con Instagram venció o fue revocada. Volvé a conectar tu cuenta.', 'reconnect');
    if (err.kind === 'rate_limit') return new draws.HttpError(429, 'Instagram limitó temporalmente las consultas. Probá de nuevo en unos minutos.', 'rate_limit');
    if (err.kind === 'forbidden' || err.kind === 'not_found') return new draws.HttpError(404, 'No encontramos esa publicación en tu cuenta.');
    return new draws.HttpError(502, 'Instagram no respondió correctamente. Probá de nuevo en unos segundos.', 'upstream');
  };

  // ---------------------------------------------------------------- routes
  const routes = [];
  const on = (method, pattern, handler, opts = {}) => routes.push({ method, re: new RegExp(`^${pattern}$`), handler, ...opts });

  // API (JSON, session required unless `public`)
  on('GET', '/api/me', ({ auth }) => ({
    account: auth ? { username: auth.account.username, kind: auth.account.kind, accountType: auth.account.account_type, picture: auth.account.picture_url } : null,
    csrf: auth?.session.csrf || null,
    instagramEnabled: config.instagram.enabled,
    ephemeralStorage: config.ephemeralStorage,
  }), { public: true });

  on('POST', '/api/demo/start', ({ res }) => {
    setSession(res, accounts.createDemoAccount(db));
    return { ok: true };
  }, { public: true });

  on('POST', '/api/logout', ({ res, cookies }) => {
    accounts.destroySession(db, cookies[SESSION_COOKIE]);
    addCookie(res, cookie(SESSION_COOKIE, '', { maxAge: 0, secure: config.secureCookies }));
    return { ok: true };
  });

  on('POST', '/api/account/delete', ({ res, auth }) => {
    accounts.deleteAccount(db, auth.account.id);
    addCookie(res, cookie(SESSION_COOKIE, '', { maxAge: 0, secure: config.secureCookies }));
    return { ok: true };
  });

  on('GET', '/api/media', async ({ auth, query }) => {
    try {
      const provider = await providerFor(auth.account);
      return await provider.listMedia({ after: query.get('after') || undefined });
    } catch (err) { throw apiFail(err); }
  });

  on('POST', '/api/media/resolve', async ({ auth, body }) => {
    const code = shortcodeFromUrl(body?.url || '');
    if (!code) throw new draws.HttpError(400, 'Pegá un enlace de Instagram válido (por ejemplo instagram.com/p/…).');
    try {
      const provider = await providerFor(auth.account);
      let after;
      for (let page = 0; page < 40; page++) {
        const r = await provider.listMedia({ after });
        const hit = r.items.find((m) => shortcodeFromUrl(m.permalink) === code);
        if (hit) return { media: hit };
        if (!(after = r.next)) break;
      }
    } catch (err) { throw apiFail(err); }
    throw new draws.HttpError(404, 'Ese enlace no corresponde a una publicación de la cuenta conectada.');
  });

  on('POST', '/api/imports', async ({ auth, body }) => {
    const mediaId = String(body?.mediaId || '');
    if (!/^[\w-]{1,64}$/.test(mediaId)) throw new draws.HttpError(400, 'Publicación no válida.');
    let media;
    let provider;
    try {
      provider = await providerFor(auth.account);
      media = await provider.getMedia(mediaId);
    } catch (err) { throw apiFail(err); }
    if (!body.refresh) {
      const existing = db.prepare('SELECT * FROM imports WHERE account_id = ? AND media_id = ?').get(auth.account.id, mediaId);
      if (existing && existing.status !== 'error') return importView(existing);
    }
    return importView(importer.start(auth.account, provider, media));
  });

  on('GET', '/api/imports/([\\w-]+)', ({ auth, params }) => importView(draws.getOwnedImport(db, auth.account.id, params[0])));

  on('POST', '/api/imports/([\\w-]+)/preview', ({ auth, params, body }) => draws.preview(db, auth.account, params[0], body?.rules), { bucket: ['preview', 240] });

  on('GET', '/api/draws', ({ auth }) => ({ draws: draws.listDraws(db, auth.account.id) }));

  on('POST', '/api/draws', ({ auth, body }) => draws.createDraw(db, auth.account, body), { bucket: ['draw', 30] });

  on('GET', '/api/draws/([\\w-]+)', ({ auth, params }) =>
    draws.drawView(db, draws.getOwnedDrawRow(db, auth.account.id, params[0]), { includePrivate: true, baseUrl: config.baseUrl }));

  on('POST', '/api/draws/([\\w-]+)/public', ({ auth, params, body }) => {
    if (config.ephemeralStorage && body?.public === true) {
      throw new draws.HttpError(409, 'En esta instancia los datos son temporales: el enlace público dejaría de funcionar cuando el servidor se apague. Compartí la imagen o el certificado.', 'ephemeral');
    }
    draws.setPublic(db, auth.account, params[0], body?.public === true);
    return draws.drawView(db, draws.getOwnedDrawRow(db, auth.account.id, params[0]), { includePrivate: true, baseUrl: config.baseUrl });
  });

  on('POST', '/api/draws/([\\w-]+)/disqualify', ({ auth, params, body }) => {
    draws.disqualify(db, auth.account, params[0], body);
    return draws.drawView(db, draws.getOwnedDrawRow(db, auth.account.id, params[0]), { includePrivate: true, baseUrl: config.baseUrl });
  });

  on('GET', '/api/draws/([\\w-]+)/proof\\.json', ({ auth, params, res }) => {
    const row = draws.getOwnedDrawRow(db, auth.account.id, params[0]);
    send(res, 200, JSON.stringify(draws.proof(db, row), null, 2), 'application/json; charset=utf-8',
      { 'Content-Disposition': `attachment; filename="tombola-verificacion-${row.id}.json"` });
  });

  on('GET', '/api/draws/([\\w-]+)/certificate\\.pdf', ({ auth, params, res }) => {
    const row = draws.getOwnedDrawRow(db, auth.account.id, params[0]);
    const view = draws.drawView(db, row, { includePrivate: true, baseUrl: config.baseUrl });
    send(res, 200, certificatePdf(view, config.baseUrl), 'application/pdf', { 'Content-Disposition': `attachment; filename="tombola-certificado-${row.id}.pdf"` });
  });

  // Pages
  on('GET', '/r/([\\w-]+)', ({ res, params }) => {
    const row = db.prepare('SELECT * FROM draws WHERE id = ? AND is_public = 1').get(params[0]);
    if (!row) return send(res, 404, pages.messagePage('Resultado no disponible', 'Este sorteo no existe o su organizador no lo compartió.'), 'text/html; charset=utf-8');
    send(res, 200, pages.publicResultPage(draws.drawView(db, row, { baseUrl: config.baseUrl })), 'text/html; charset=utf-8');
  }, { page: true, bucket: ['public', 120] });

  on('GET', '/privacidad', ({ res }) => send(res, 200, pages.privacyPage(config), 'text/html; charset=utf-8'), { page: true });
  on('GET', '/terminos', ({ res }) => send(res, 200, pages.termsPage(), 'text/html; charset=utf-8'), { page: true });
  on('GET', '/eliminar-datos', ({ res }) => send(res, 200, pages.deletionPage(config), 'text/html; charset=utf-8'), { page: true });
  on('GET', '/eliminar-datos/estado', ({ res, query }) => {
    const code = String(query.get('codigo') || '').slice(0, 64);
    const row = db.prepare('SELECT * FROM deletion_requests WHERE code = ?').get(code);
    send(res, row ? 200 : 404, pages.deletionStatusPage(code, row), 'text/html; charset=utf-8');
  }, { page: true });

  on('GET', '/demo/thumb/(\\d+)\\.svg', ({ res, params }) => {
    const svg = demoThumbSvg(Number(params[0]));
    if (!svg) return send(res, 404, 'Not found', 'text/plain');
    send(res, 200, svg, 'image/svg+xml', { 'Cache-Control': 'public, max-age=86400' });
  }, { page: true });

  on('GET', '/healthz', ({ res }) => send(res, 200, { ok: true }), { page: true });

  // OAuth: Instagram API with Instagram login, or with Unified login when INSTAGRAM_CONFIG_ID is set.
  on('GET', '/auth/instagram', ({ res }) => {
    if (!config.instagram.enabled) return redirect(res, '/?error=not_configured');
    const state = randomId(24);
    addCookie(res, cookie(STATE_COOKIE, state, { maxAge: 600, path: '/auth', secure: config.secureCookies }));
    redirect(res, ig.authorizeUrl(state));
  }, { page: true, bucket: ['auth', 30] });

  on('GET', '/auth/instagram/callback', async ({ res, query, cookies }) => {
    addCookie(res, cookie(STATE_COOKIE, '', { maxAge: 0, path: '/auth', secure: config.secureCookies }));
    if (!config.instagram.enabled) return redirect(res, '/?error=not_configured');
    if (!cookies[STATE_COOKIE] || !safeEqual(cookies[STATE_COOKIE], query.get('state'))) return redirect(res, '/?error=state');
    if (query.get('error')) return redirect(res, '/?error=denied');
    const code = query.get('code');
    if (!code || code.length > 2048) return redirect(res, '/?error=state');
    try {
      const { token, expiresIn, granted } = await ig.exchangeCode(code);
      if (granted.length && !granted.includes(config.instagram.scopes[1])) return redirect(res, '/?error=permissions');
      const profile = await ig.me(token);
      if (profile.accountType && !['BUSINESS', 'MEDIA_CREATOR', 'CREATOR'].includes(String(profile.accountType).toUpperCase())) return redirect(res, '/?error=personal');
      const accountId = accounts.upsertInstagramAccount(db, config.encryptionKey, profile, token, expiresIn);
      setSession(res, accountId);
      redirect(res, '/app');
    } catch (err) {
      log.warn?.('[oauth]', redact(err.message));
      if (err.kind === 'personal') return redirect(res, '/?error=personal');
      if (err.kind === 'no_account') return redirect(res, '/?error=no_account');
      redirect(res, '/?error=oauth');
    }
  }, { page: true, bucket: ['auth', 30] });

  // Meta callbacks: signed_request verified with the app secret.
  const metaCallback = (deleteData) => async ({ req, res }) => {
    const form = new URLSearchParams(await readBody(req, 16 * 1024));
    const data = parseSignedRequest(form.get('signed_request'), config.instagram.appSecret);
    if (!data?.user_id) return send(res, 400, { error: 'invalid signed_request' });
    const acc = accounts.findByMetaUserId(db, data.user_id);
    if (acc) accounts.deleteAccount(db, acc.id);
    if (!deleteData) return send(res, 200, { ok: true });
    const code = randomId(12);
    db.prepare('INSERT INTO deletion_requests (code, created_at, completed_at) VALUES (?, ?, ?)').run(code, Date.now(), Date.now());
    send(res, 200, { url: `${config.baseUrl}/eliminar-datos/estado?codigo=${code}`, confirmation_code: code });
  };
  on('POST', '/meta/deauthorize', metaCallback(false), { page: true, bucket: ['meta', 60] });
  on('POST', '/meta/data-deletion', metaCallback(true), { page: true, bucket: ['meta', 60] });

  // ---------------------------------------------------------------- server
  async function handle(req, res) {
    const started = Date.now();
    const url = new URL(req.url, origin);
    const pathname = url.pathname;
    securityHeaders(res, { secure: config.secureCookies });
    res.on('finish', () => {
      if (!pathname.startsWith('/api/imports/') || res.statusCode >= 400) log.info?.(`${req.method} ${pathname} ${res.statusCode} ${Date.now() - started}ms`);
    });

    try {
      const ip = ipOf(req);
      const route = routes.find((r) => r.method === req.method && r.re.test(pathname));
      if (!route) {
        if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 404, { error: 'No encontrado' });
        if (pathname === '/') return serveStatic(req, res, PUBLIC_DIR, 'index.html');
        if (pathname === '/app' || pathname.startsWith('/app/')) return serveStatic(req, res, PUBLIC_DIR, 'app.html');
        if (pathname.startsWith('/shared/') && serveStatic(req, res, SHARED_DIR, pathname.slice(8))) return;
        if (!pathname.endsWith('.html') && serveStatic(req, res, PUBLIC_DIR, pathname)) return;
        return send(res, 404, pages.messagePage('Página no encontrada', 'La página que buscás no existe.'), 'text/html; charset=utf-8');
      }

      const isApi = pathname.startsWith('/api/');
      const [bucket, max] = route.bucket || (isApi ? ['api', 600] : ['page', 600]);
      const wait = limit(`${bucket}:${ip}`, max, 60_000);
      if (wait) {
        res.setHeader('Retry-After', String(wait));
        return isApi ? send(res, 429, { error: 'Demasiadas solicitudes. Esperá unos segundos.' }) : send(res, 429, 'Demasiadas solicitudes', 'text/plain; charset=utf-8');
      }

      const cookies = parseCookies(req.headers.cookie);
      const auth = accounts.loadSession(db, cookies[SESSION_COOKIE]);
      const ctx = { req, res, url, query: url.searchParams, params: route.re.exec(pathname).slice(1), cookies, auth, ip };

      if (isApi) {
        if (req.method !== 'GET') {
          // CSRF: same-origin check plus a per-session token (or a custom header before a session exists).
          const reqOrigin = req.headers.origin;
          if (reqOrigin && reqOrigin !== origin) return send(res, 403, { error: 'Origen no permitido.' });
          if (route.public ? req.headers['x-requested-with'] !== 'tombola' : !auth || !safeEqual(req.headers['x-csrf-token'], auth.session.csrf)) {
            return send(res, auth || route.public ? 403 : 401, { error: auth || route.public ? 'Solicitud no válida. Recargá la página.' : 'Tu sesión terminó.', code: auth || route.public ? 'csrf' : 'session' });
          }
          ctx.body = await readJson(req);
        }
        if (!route.public && !auth) return send(res, 401, { error: 'Tu sesión terminó. Volvé a empezar.', code: 'session' });
        const out = await route.handler(ctx);
        if (!res.headersSent) send(res, 200, out ?? { ok: true });
        return;
      }
      await route.handler(ctx);
    } catch (err) {
      if (!err.expose) log.error?.('[error]', redact(err.stack || err.message));
      if (res.headersSent) return res.end();
      const status = err.status || 500;
      const message = err.expose ? err.message : 'Ocurrió un error inesperado. Probá de nuevo.';
      if (pathname.startsWith('/api/')) send(res, status, { error: message, code: err.code });
      else send(res, status, pages.messagePage('Algo salió mal', message), 'text/html; charset=utf-8');
    }
  }

  const server = http.createServer((req, res) => { handle(req, res); });
  server.headersTimeout = 20_000;
  server.requestTimeout = 30_000;

  const purge = () => { try { accounts.purgeExpired(db, config.retention); } catch (err) { log.error?.('[purge]', err.message); } };
  purge();
  const timer = setInterval(purge, 3_600_000);
  timer.unref();
  server.on('close', () => clearInterval(timer));

  return { server, db, importer };
}
