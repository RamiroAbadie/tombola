// Instagram client in isolation: error classification, retries, field fallback,
// normalization and pagination, against scripted HTTP responses.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { InstagramClient, ApiError, withRetry, normalizeMedia, normalizeComment, shortcodeFromUrl } from '../src/instagram.js';
import { loadConfig } from '../src/config.js';
import { CLEAN_ENV } from './helpers/server.js';

const config = loadConfig({ skipDotEnv: true, dataDir: ':memory:', env: { ...CLEAN_ENV, INSTAGRAM_APP_ID: 'id', INSTAGRAM_APP_SECRET: 'secret', PUBLIC_BASE_URL: 'https://t.example' } });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Client whose fetch answers from a queue of responses (or a function) and records every URL. */
function scripted(responses) {
  const urls = [];
  const sleeps = [];
  const queue = typeof responses === 'function' ? [] : [...responses];
  const fetch = async (input) => {
    urls.push(new URL(String(input)));
    const next = typeof responses === 'function' ? responses(new URL(String(input))) : queue.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  const client = new InstagramClient(config, { fetch, sleep: async (ms) => { sleeps.push(ms); } });
  return { client, urls, sleeps };
}

const graphError = (code, message = 'x', extra = {}) => json({ error: { message, type: 'OAuthException', code, ...extra } }, 400);

describe('clasificación de errores de la Graph API', () => {
  // A Response body can be read once: every attempt gets its own copy.
  const kindOf = async (response) => {
    const { client } = scripted(() => (response instanceof Error ? response : response.clone()));
    try { await client.provider('tok', 'yo', '1').listReplies('c1'); } catch (err) { return err.kind; }
    return 'ok';
  };

  test('token vencido o revocado (190) → token, sin reintentos', async () => {
    const { client, urls } = scripted([graphError(190, 'Error validating access token')]);
    await assert.rejects(client.provider('t', 'yo', '1').listReplies('c1'), (e) => e.kind === 'token');
    assert.equal(urls.length, 1);
  });

  test('límites de uso (4, 17, 32, 613, 80002 o HTTP 429) → rate_limit', async () => {
    for (const code of [4, 17, 32, 613, 80002]) assert.equal(await kindOf(graphError(code)), 'rate_limit', String(code));
    assert.equal(await kindOf(json({}, 429)), 'rate_limit');
  });

  test('errores temporales (1, 2, is_transient, 5xx) → transient', async () => {
    assert.equal(await kindOf(graphError(1)), 'transient');
    assert.equal(await kindOf(graphError(2)), 'transient');
    assert.equal(await kindOf(graphError(999, 'x', { is_transient: true })), 'transient');
    assert.equal(await kindOf(json({ error: { message: 'boom' } }, 503)), 'transient');
    assert.equal(await kindOf(new Response('<html>Bad gateway</html>', { status: 502 })), 'transient', 'cuerpo no JSON');
  });

  test('objeto inexistente o ajeno (100/33) → not_found; campo inválido → field; otro → permanent', async () => {
    assert.equal(await kindOf(graphError(100, "Unsupported get request. Object with ID '9' does not exist", { error_subcode: 33 })), 'not_found');
    assert.equal(await kindOf(graphError(100, 'Tried accessing nonexisting field (caption)')), 'field');
    assert.equal(await kindOf(graphError(100, 'Invalid parameter')), 'permanent');
    assert.equal(await kindOf(graphError(10, 'Permission denied')), 'permanent');
  });

  test('un fallo de red es temporal y el mensaje no filtra el token', async () => {
    const { client } = scripted([new Error('connect ECONNREFUSED access_token=IGQVJsecreto'), new Error('x'), new Error('x')]);
    await assert.rejects(client.provider('IGQVJsecreto', 'yo', '1').listReplies('c1'), (e) => e.kind === 'transient' && !e.message.includes('IGQVJsecreto'));
  });

  test('un 200 con { error } también es un error', async () => {
    const { client } = scripted([json({ error: { message: 'Invalid OAuth access token', code: 190 } }, 200)]);
    await assert.rejects(client.provider('t', 'yo', '1').listReplies('c1'), (e) => e.kind === 'token');
  });
});

describe('reintentos (withRetry)', () => {
  test('reintenta errores temporales con espera exponencial y luego tiene éxito', async () => {
    const waits = [];
    let n = 0;
    const out = await withRetry(async () => { if (++n < 3) throw new ApiError('x', { kind: 'transient' }); return 'ok'; }, { baseMs: 100, sleep: async (ms) => waits.push(ms) });
    assert.equal(out, 'ok');
    assert.equal(waits.length, 2);
    assert.ok(waits[0] >= 100 && waits[0] <= 125, `1ª espera ${waits[0]}`);
    assert.ok(waits[1] >= 200 && waits[1] <= 250, `2ª espera ${waits[1]}`);
  });

  test('ante límites de Instagram espera bastante más, con un tope de 60 s', async () => {
    const waits = [];
    await assert.rejects(withRetry(async () => { throw new ApiError('x', { kind: 'rate_limit' }); }, { attempts: 6, baseMs: 800, sleep: async (ms) => waits.push(ms) }));
    assert.ok(waits[0] >= 6400, `1ª espera ${waits[0]}`);
    assert.ok(waits.every((w) => w <= 60_000));
    assert.equal(waits.at(-1), 60_000);
  });

  test('errores permanentes, de token o de campo no se reintentan', async () => {
    for (const kind of ['permanent', 'token', 'field', 'not_found', 'forbidden']) {
      let n = 0;
      await assert.rejects(withRetry(async () => { n++; throw new ApiError('x', { kind }); }, { sleep: async () => {} }));
      assert.equal(n, 1, kind);
    }
  });

  test('onRetry recibe el error y el número de intento', async () => {
    const seen = [];
    let n = 0;
    await withRetry(async () => { if (++n < 3) throw new ApiError('x', { kind: 'transient' }); }, { sleep: async () => {}, onRetry: (e, i) => seen.push([e.kind, i]) });
    assert.deepEqual(seen, [['transient', 1], ['transient', 2]]);
  });

  test('un error sin kind (excepción de programación) se trata como temporal', async () => {
    let n = 0;
    await assert.rejects(withRetry(async () => { n++; throw new TypeError('x'); }, { attempts: 2, sleep: async () => {} }));
    assert.equal(n, 2);
  });
});

describe('normalización', () => {
  test('publicación: tipo, miniatura, fecha y dueño', () => {
    const reel = normalizeMedia({ id: 1, media_type: 'VIDEO', media_product_type: 'REELS', thumbnail_url: 'https://cdn/t.jpg', media_url: 'https://cdn/v.mp4', permalink: 'https://www.instagram.com/reel/X/', timestamp: '2026-11-01T10:00:00+0000', comments_count: 5, username: 'Marca' });
    assert.deepEqual(reel, { id: '1', caption: null, type: 'REEL', thumbnail: 'https://cdn/t.jpg', permalink: 'https://www.instagram.com/reel/X/', timestamp: Date.UTC(2026, 10, 1, 10), commentsCount: 5, owner: 'marca' });
    assert.equal(normalizeMedia({ id: 2, media_type: 'VIDEO', media_url: 'https://cdn/v.mp4' }).thumbnail, null, 'un video sin miniatura no usa el mp4');
    assert.equal(normalizeMedia({ id: 3, media_type: 'IMAGE', media_url: 'https://cdn/i.jpg' }).thumbnail, 'https://cdn/i.jpg');
    assert.equal(normalizeMedia({ id: 4, permalink: 'https://www.instagram.com/reels/Y/' }).type, 'REEL');
    assert.equal(normalizeMedia({ id: 5 }).type, 'IMAGE');
    assert.equal(normalizeMedia({ id: 6, caption: 'x'.repeat(3000) }).caption.length, 2200);
    assert.equal(normalizeMedia({ id: 7, comments_count: '3', timestamp: 'basura' }).commentsCount, null);
    assert.equal(normalizeMedia({ id: 7, timestamp: 'basura' }).timestamp, null);
  });

  test('comentario: usuario en minúsculas, from como respaldo y padre', () => {
    assert.deepEqual(normalizeComment({ id: 9, text: 'hola', timestamp: '2026-11-01T00:00:00Z', from: { id: 77, username: 'Ana' } }, 'p1'),
      { id: '9', parentId: 'p1', username: 'ana', userId: '77', text: 'hola', ts: Date.UTC(2026, 10, 1) });
    const c = normalizeComment({ id: 1, parent_id: 5, username: 'B' });
    assert.equal(c.parentId, '5');
    assert.equal(c.text, '');
    assert.equal(c.ts, 0);
    assert.equal(c.userId, null);
  });

  test('shortcode de enlaces pegados (posts, reels, tv, con usuario y parámetros)', () => {
    const ok = {
      'https://www.instagram.com/p/AbC_12-x/': 'AbC_12-x',
      'instagram.com/reel/XYZ?igsh=abc': 'XYZ',
      'https://www.instagram.com/reels/R1/': 'R1',
      'https://instagram.com/tv/T1': 'T1',
      'https://www.instagram.com/marca.oficial/p/P1/': 'P1',
    };
    for (const [url, code] of Object.entries(ok)) assert.equal(shortcodeFromUrl(url), code, url);
    for (const url of ['https://www.instagram.com/marca/', 'https://example.com/p/X/', '', 'p/X', 'https://www.instagram.com/stories/a/1/']) {
      assert.equal(shortcodeFromUrl(url), null, url);
    }
  });
});

describe('cliente con Instagram login', () => {
  test('authorizeUrl pide los permisos de negocio y lleva el state', () => {
    const { client } = scripted([]);
    const u = new URL(client.authorizeUrl('S1'));
    assert.equal(u.origin + u.pathname, 'https://www.instagram.com/oauth/authorize');
    assert.equal(u.searchParams.get('client_id'), 'id');
    assert.equal(u.searchParams.get('redirect_uri'), 'https://t.example/auth/instagram/callback');
    assert.equal(u.searchParams.get('scope'), 'instagram_business_basic,instagram_business_manage_comments');
    assert.equal(u.searchParams.get('state'), 'S1');
  });

  test('exchangeCode: código → token corto → token largo; quita el "#_" final', async () => {
    const { client, urls } = scripted([
      json({ data: [{ access_token: 'SHORT', user_id: '1', permissions: 'instagram_business_basic, instagram_business_manage_comments' }] }),
      json({ access_token: 'LONG', expires_in: 5_183_944 }),
    ]);
    const r = await client.exchangeCode('AQ123#_');
    assert.deepEqual(r, { token: 'LONG', expiresIn: 5_183_944, granted: ['instagram_business_basic', 'instagram_business_manage_comments'] });
    assert.equal(urls[1].searchParams.get('grant_type'), 'ig_exchange_token');
    assert.equal(urls[1].searchParams.get('access_token'), 'SHORT');
  });

  test('exchangeCode: respuesta sin token → error; sin expires_in → 60 días', async () => {
    await assert.rejects(scripted([json({ data: [] })]).client.exchangeCode('c'), /no devolvió un token/);
    const { client } = scripted([json({ access_token: 'S' }), json({ access_token: 'L' })]);
    assert.equal((await client.exchangeCode('c')).expiresIn, 5_184_000);
  });

  test('refresh renueva el token largo', async () => {
    const { client, urls } = scripted([json({ access_token: 'NEW', expires_in: 100 })]);
    assert.deepEqual(await client.refresh('OLD'), { token: 'NEW', expiresIn: 100 });
    assert.equal(urls[0].pathname, '/refresh_access_token');
    assert.equal(urls[0].searchParams.get('grant_type'), 'ig_refresh_token');
    assert.equal(client.canRefresh, true);
  });

  test('me(): usa user_id como identidad y acepta la forma { data: [...] }', async () => {
    const { client } = scripted([json({ data: [{ id: 'scoped', user_id: 1784, username: 'Marca', account_type: 'BUSINESS', profile_picture_url: 'https://p' }] })]);
    assert.deepEqual(await client.me('t'), { scopedId: 'scoped', userId: '1784', username: 'marca', accountType: 'BUSINESS', picture: 'https://p' });
  });

  test('si Instagram rechaza un campo, baja a un conjunto más simple y lo recuerda', async () => {
    const { client, urls } = scripted((u) => (u.searchParams.get('fields').includes('caption') || u.searchParams.get('fields').includes('media_product_type')
      ? graphError(100, 'Tried accessing nonexisting field (caption)')
      : json({ data: [{ id: 'm1', media_type: 'IMAGE', permalink: 'https://www.instagram.com/p/A/' }], paging: {} })));
    const p = client.provider('t', 'yo', '1');
    const r = await p.listMedia();
    assert.equal(r.items[0].id, 'm1');
    assert.equal(r.next, null);
    const before = urls.length;
    await p.listMedia();
    assert.equal(urls.length - before, 1, 'la segunda vez va directo al conjunto que funciona');
  });

  test('si ni el conjunto más simple funciona, el error se propaga', async () => {
    const { client } = scripted(() => graphError(100, 'Tried accessing nonexisting field (id)'));
    await assert.rejects(client.provider('t', 'yo', '1').listMedia(), (e) => e.kind === 'field');
  });

  test('listComments: respuestas en línea con su padre e hilos pendientes con cursor', async () => {
    const { client, urls } = scripted([json({
      data: [
        { id: 'c1', text: 'hola', username: 'a', timestamp: '2026-01-01T00:00:00Z', replies: { data: [{ id: 'r1', text: 'r', username: 'b' }], paging: { cursors: { after: 'RC' }, next: 'https://x' } } },
        { id: 'c2', text: 'chau', username: 'c', replies: { data: [], paging: { cursors: {} } } },
      ],
      paging: { cursors: { after: 'NEXT' }, next: 'https://graph.instagram.com/...' },
    })]);
    const page = await client.provider('t', 'yo', '1').listComments('m1', { after: 'PREV' });
    assert.deepEqual(page.items.map((c) => [c.id, c.parentId]), [['c1', null], ['r1', 'c1'], ['c2', null]]);
    assert.deepEqual(page.pendingReplies, [{ commentId: 'c1', after: 'RC' }]);
    assert.equal(page.next, 'NEXT');
    assert.equal(urls[0].pathname, '/v27.0/m1/comments');
    assert.equal(urls[0].searchParams.get('after'), 'PREV');
    assert.equal(urls[0].searchParams.get('limit'), '50');
    assert.match(urls[0].searchParams.get('fields'), /replies\.limit\(50\)\{/);
  });

  test('sin "next" no hay más páginas aunque venga un cursor', async () => {
    const { client } = scripted([json({ data: [], paging: { cursors: { after: 'X' } } })]);
    assert.equal((await client.provider('t', 'yo', '1').listComments('m1')).next, null);
  });

  test('listReplies pagina las respuestas de un comentario', async () => {
    const { client, urls } = scripted([json({ data: [{ id: 'r9', text: 'x', username: 'z' }], paging: { cursors: { after: 'N2' }, next: 'https://x' } })]);
    const r = await client.provider('t', 'yo', '1').listReplies('c1', { after: 'N1' });
    assert.deepEqual(r.items.map((c) => c.parentId), ['c1']);
    assert.equal(r.next, 'N2');
    assert.equal(urls[0].pathname, '/v27.0/c1/replies');
  });

  test('getMedia rechaza una publicación de otra cuenta', async () => {
    const { client } = scripted([json({ id: 'm1', username: 'otra_cuenta' })]);
    await assert.rejects(client.provider('t', 'yo', '1').getMedia('m1'), (e) => e.kind === 'forbidden');
  });

  test('los ids se codifican en la ruta (no se puede inyectar otra ruta de la API)', async () => {
    const { client, urls } = scripted([json({ id: 'x', username: 'yo' })]);
    await client.provider('t', 'yo', '1').getMedia('../me/accounts?x=1');
    assert.equal(urls[0].pathname, '/v27.0/..%2Fme%2Faccounts%3Fx%3D1');
  });
});
