import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createImporter } from '../src/importer.js';
import { ApiError, withRetry } from '../src/instagram.js';
import { demoProvider, demoComments } from '../src/demo.js';

const noSleep = async () => {};

function setup() {
  const db = openDb(':memory:');
  db.prepare(`INSERT INTO accounts (id, kind, username, created_at, updated_at) VALUES (1, 'demo', 'marca', 0, 0)`).run();
  return { db, importer: createImporter({ db, sleep: noSleep, retryBaseMs: 1 }) };
}

const media = { id: 'm1', commentsCount: 7 };
const cm = (id, extra = {}) => ({ id, parentId: null, username: `user${id}`, userId: null, text: `hola ${id}`, ts: Number(id.replace(/\D/g, '')) || 1, ...extra });

/** Fake provider: 3 pages, page 2 overlaps page 1 (duplicate), one reply thread with its own pagination. */
function fakeProvider({ failures = {} } = {}) {
  const calls = { comments: 0, replies: 0 };
  const pages = {
    '': { items: [cm('1'), cm('2'), cm('r1', { parentId: '2' })], pendingReplies: [{ commentId: '2', after: 'rp1' }], next: 'p2' },
    p2: { items: [cm('2'), cm('3'), cm('4')], pendingReplies: [], next: 'p3' },
    p3: { items: [cm('5')], pendingReplies: [], next: null },
  };
  const replyPages = { rp1: { items: [cm('r2', { parentId: '2' })], next: 'rp2' }, rp2: { items: [cm('r3', { parentId: '2' })], next: null } };
  const maybeFail = (key) => {
    const f = failures[key];
    if (f && f.times > 0) { f.times--; throw new ApiError('fallo', { kind: f.kind }); }
  };
  return {
    calls,
    async listComments(_id, { after }) { calls.comments++; maybeFail(after || 'first'); return pages[after || '']; },
    async listReplies(_id, { after }) { calls.replies++; maybeFail(after); return replyPages[after]; },
  };
}

const row = (db, id) => db.prepare('SELECT * FROM imports WHERE id = ?').get(id);
const ids = (db, id) => db.prepare('SELECT comment_id FROM comments WHERE import_id = ? ORDER BY comment_id').all(id).map((r) => r.comment_id);

describe('importación paginada', () => {
  test('recorre todas las páginas e hilos de respuestas, sin duplicados', async () => {
    const { db, importer } = setup();
    const r = importer.start({ id: 1 }, fakeProvider(), media);
    await importer.wait(r.id);
    const imp = row(db, r.id);
    assert.equal(imp.status, 'complete');
    assert.equal(imp.fetched, 8);
    assert.deepEqual(ids(db, r.id), ['1', '2', '3', '4', '5', 'r1', 'r2', 'r3']);
    assert.equal(db.prepare('SELECT parent_id FROM comments WHERE comment_id = ?').get('r3').parent_id, '2');
  });

  test('reintenta errores temporales y límites de Instagram de forma transparente', async () => {
    const { db, importer } = setup();
    const p = fakeProvider({ failures: { p2: { kind: 'transient', times: 2 }, rp2: { kind: 'rate_limit', times: 1 } } });
    const r = importer.start({ id: 1 }, p, media);
    await importer.wait(r.id);
    assert.equal(row(db, r.id).status, 'complete');
    assert.equal(row(db, r.id).retries, 3);
    assert.equal(row(db, r.id).fetched, 8);
  });

  test('no declara completa una importación con páginas pendientes', async () => {
    const { db, importer } = setup();
    const r = importer.start({ id: 1 }, fakeProvider({ failures: { p3: { kind: 'transient', times: 99 } } }), media);
    await importer.wait(r.id);
    const imp = row(db, r.id);
    assert.equal(imp.status, 'error');
    assert.match(imp.error, /Reintentá/);
    assert.equal(imp.finished_at, null);
  });

  test('un error de token no se reintenta y pide reconectar', async () => {
    const { db, importer } = setup();
    const p = fakeProvider({ failures: { first: { kind: 'token', times: 1 } } });
    const r = importer.start({ id: 1 }, p, media);
    await importer.wait(r.id);
    assert.equal(row(db, r.id).status, 'error');
    assert.match(row(db, r.id).error, /Volvé a conectar/);
    assert.equal(p.calls.comments, 1);
  });

  test('actualizar quita comentarios borrados y no duplica importaciones en curso', async () => {
    const { db, importer } = setup();
    const r = importer.start({ id: 1 }, fakeProvider(), media);
    const again = importer.start({ id: 1 }, fakeProvider(), media); // mientras corre
    assert.equal(again.id, r.id);
    await importer.wait(r.id);
    const smaller = { async listComments() { return { items: [cm('1'), cm('9')], pendingReplies: [], next: null }; }, async listReplies() { return { items: [], next: null }; } };
    importer.start({ id: 1 }, smaller, media);
    await importer.wait(r.id);
    assert.deepEqual(ids(db, r.id), ['1', '9']);
    assert.equal(row(db, r.id).generation, 2);
  });

  test('el proveedor demo usa la misma ruta: miles de comentarios con respuestas', async () => {
    const { db, importer } = setup();
    const p = demoProvider({ latencyMs: 0, flaky: true });
    const m = await p.getMedia('demo_2');
    const r = importer.start({ id: 1 }, p, m);
    await importer.wait(r.id);
    const expected = demoComments(2).reduce((n, c) => n + 1 + c.replies.length, 0);
    assert.equal(row(db, r.id).status, 'complete');
    assert.equal(row(db, r.id).fetched, expected);
    assert.equal(m.commentsCount, expected);
    assert.ok(expected > 2000);
    assert.equal(row(db, r.id).retries, 1, 'el error simulado se reintentó');
  });
});

describe('reintentos', () => {
  test('withRetry respeta el máximo de intentos', async () => {
    let n = 0;
    await assert.rejects(withRetry(async () => { n++; throw new ApiError('x', { kind: 'transient' }); }, { attempts: 3, sleep: noSleep }));
    assert.equal(n, 3);
  });
});
