// Accounts, sessions, token lifecycle and data retention (what the privacy policy promises).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { openDb } from '../src/db.js';
import * as accounts from '../src/accounts.js';
import { encrypt, decrypt, sha256 } from '../src/security.js';

const DAY = 86_400_000;
const key = crypto.randomBytes(32);
const profile = (over = {}) => ({ userId: '1784', scopedId: 's1', username: 'marca', accountType: 'BUSINESS', picture: null, ...over });

function setup() {
  const db = openDb(':memory:');
  const id = accounts.upsertInstagramAccount(db, key, profile(), 'TOKEN-1', 60 * 86_400);
  return { db, id, row: () => db.prepare('SELECT * FROM accounts WHERE id = ?').get(id) };
}

const fakeIg = (impl) => ({ calls: 0, async refresh(t) { this.calls++; return impl(t); } });

describe('cuentas y sesiones', () => {
  test('la identidad es el id de Instagram: reconectar actualiza, no duplica', () => {
    const { db, id, row } = setup();
    const again = accounts.upsertInstagramAccount(db, key, profile({ username: 'marca_nueva', scopedId: 's2' }), 'TOKEN-2', 100);
    assert.equal(again, id);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n, 1);
    assert.equal(row().username, 'marca_nueva');
    assert.equal(row().ig_scoped_id, 's2');
    assert.equal(decrypt(key, row().token_enc), 'TOKEN-2');
  });

  test('la sesión se guarda como hash y vence', () => {
    const { db, id } = setup();
    const s = accounts.createSession(db, id, 30);
    assert.equal(s.maxAge, 30 * 86_400);
    const stored = db.prepare('SELECT * FROM sessions').get();
    assert.equal(stored.id_hash, sha256(s.sid));
    assert.notEqual(stored.id_hash, s.sid);
    assert.equal(accounts.loadSession(db, s.sid).account.id, id);
    db.prepare('UPDATE sessions SET expires_at = ?').run(Date.now() - 1);
    assert.equal(accounts.loadSession(db, s.sid), null);
    assert.equal(accounts.loadSession(db, ''), null);
    assert.equal(accounts.loadSession(db, undefined), null);
  });

  test('cerrar sesión borra solo esa sesión', () => {
    const { db, id } = setup();
    const a = accounts.createSession(db, id, 1);
    const b = accounts.createSession(db, id, 1);
    accounts.destroySession(db, a.sid);
    assert.equal(accounts.loadSession(db, a.sid), null);
    assert.ok(accounts.loadSession(db, b.sid));
    accounts.destroySession(db, undefined); // sin cookie: no falla
  });

  test('borrar la cuenta borra en cascada sesiones, importaciones, comentarios, sorteos e historial', () => {
    const { db, id } = setup();
    accounts.createSession(db, id, 1);
    db.prepare(`INSERT INTO imports (id, account_id, media_id, media_json, status, started_at, updated_at) VALUES ('i1', ?, 'm', '{}', 'complete', 0, 0)`).run(id);
    db.prepare(`INSERT INTO comments (import_id, comment_id, username, text, ts, generation) VALUES ('i1', 'c1', 'u', 't', 0, 1)`).run();
    db.prepare(`INSERT INTO draws (id, account_id, idempotency_key, media_id, media_json, mode, is_demo, rules_json, rules_hash, entries_json, entries_hash, stats_json, seed, winners_json, alternates_json, engine_version, record_hash, created_at)
      VALUES ('d1', ?, 'k', 'm', '{}', 'final', 0, '{}', 'h', '[]', 'h', '{}', 's', '[]', '[]', 1, 'h', 0)`).run(id);
    db.prepare(`INSERT INTO draw_events (draw_id, type, payload_json, created_at, prev_hash, hash) VALUES ('d1', 'disqualify', '{}', 0, 'a', 'b')`).run();
    accounts.deleteAccount(db, id);
    for (const t of ['accounts', 'sessions', 'imports', 'comments', 'draws', 'draw_events']) {
      assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n, 0, t);
    }
  });

  test('findByMetaUserId encuentra por id de Instagram o id con alcance', () => {
    const { db, id } = setup();
    assert.equal(accounts.findByMetaUserId(db, '1784').id, id);
    assert.equal(accounts.findByMetaUserId(db, 's1').id, id);
    assert.equal(accounts.findByMetaUserId(db, 1784).id, id, 'acepta números');
    assert.equal(accounts.findByMetaUserId(db, 'otro'), undefined);
  });

  test('peekToken devuelve null si falta o no se puede descifrar', () => {
    const { row } = setup();
    assert.equal(accounts.peekToken(key, row()), 'TOKEN-1');
    assert.equal(accounts.peekToken(crypto.randomBytes(32), row()), null);
    assert.equal(accounts.peekToken(key, { token_enc: null }), null);
  });
});

describe('ciclo de vida del token', () => {
  test('un token nuevo no se renueva', async () => {
    const { db, row } = setup();
    const ig = fakeIg(() => ({ token: 'X', expiresIn: 1 }));
    assert.equal(await accounts.getAccessToken(db, key, ig, row()), 'TOKEN-1');
    assert.equal(ig.calls, 0);
  });

  test('un token con más de 1 día y a menos de 20 de vencer se renueva y se guarda cifrado', async () => {
    const { db, id, row } = setup();
    db.prepare('UPDATE accounts SET token_refreshed_at = ?, token_expires_at = ? WHERE id = ?').run(Date.now() - 2 * DAY, Date.now() + 10 * DAY, id);
    const ig = fakeIg((t) => ({ token: `${t}-R`, expiresIn: 60 * 86_400 }));
    assert.equal(await accounts.getAccessToken(db, key, ig, row()), 'TOKEN-1-R');
    assert.equal(ig.calls, 1);
    assert.equal(decrypt(key, row().token_enc), 'TOKEN-1-R');
    assert.ok(row().token_expires_at > Date.now() + 59 * DAY);
    assert.ok(Date.now() - row().token_refreshed_at < 1000);
  });

  test('no renueva si es reciente aunque esté por vencer, ni si falta mucho para vencer', async () => {
    const { db, id, row } = setup();
    const ig = fakeIg(() => ({ token: 'X', expiresIn: 1 }));
    db.prepare('UPDATE accounts SET token_refreshed_at = ?, token_expires_at = ? WHERE id = ?').run(Date.now() - 1000, Date.now() + 5 * DAY, id);
    await accounts.getAccessToken(db, key, ig, row());
    db.prepare('UPDATE accounts SET token_refreshed_at = ?, token_expires_at = ? WHERE id = ?').run(Date.now() - 30 * DAY, Date.now() + 30 * DAY, id);
    await accounts.getAccessToken(db, key, ig, row());
    assert.equal(ig.calls, 0);
  });

  test('si la renovación falla sigue usando el token actual (todavía válido)', async () => {
    const { db, id, row } = setup();
    db.prepare('UPDATE accounts SET token_refreshed_at = ?, token_expires_at = ? WHERE id = ?').run(Date.now() - 2 * DAY, Date.now() + 2 * DAY, id);
    const ig = fakeIg(() => { throw new Error('Instagram caído'); });
    assert.equal(await accounts.getAccessToken(db, key, ig, row()), 'TOKEN-1');
    assert.equal(decrypt(key, row().token_enc), 'TOKEN-1');
  });

  test('con Unified login (canRefresh=false) nunca intenta renovar', async () => {
    const { db, id, row } = setup();
    db.prepare('UPDATE accounts SET token_refreshed_at = ?, token_expires_at = ? WHERE id = ?').run(Date.now() - 2 * DAY, Date.now() + 2 * DAY, id);
    const ig = { ...fakeIg(() => ({ token: 'X', expiresIn: 1 })), canRefresh: false };
    assert.equal(await accounts.getAccessToken(db, key, ig, row()), 'TOKEN-1');
    assert.equal(ig.calls, 0);
  });

  test('token vencido o borrado → 401 reconnect', async () => {
    const { db, id, row } = setup();
    db.prepare('UPDATE accounts SET token_expires_at = ? WHERE id = ?').run(Date.now() - 1, id);
    await assert.rejects(accounts.getAccessToken(db, key, fakeIg(() => ({})), row()), (e) => e.status === 401 && e.code === 'reconnect');
    db.prepare('UPDATE accounts SET token_enc = NULL WHERE id = ?').run(id);
    await assert.rejects(accounts.getAccessToken(db, key, fakeIg(() => ({})), row()), (e) => e.status === 401 && e.code === 'reconnect');
  });
});

describe('retención de datos (purgeExpired)', () => {
  const retention = { commentsHours: 48, demoHours: 24, sessionDays: 30, drawDays: 365 };
  const HOUR = 3_600_000;

  function world() {
    const db = openDb(':memory:');
    const now = Date.now();
    const ins = (sql, ...a) => db.prepare(sql).run(...a);
    ins(`INSERT INTO accounts (id, kind, username, created_at, updated_at) VALUES (1, 'demo', 'vieja', ?, ?)`, now - 25 * HOUR, now);
    ins(`INSERT INTO accounts (id, kind, username, created_at, updated_at) VALUES (2, 'demo', 'nueva', ?, ?)`, now - 23 * HOUR, now);
    ins(`INSERT INTO accounts (id, kind, ig_user_id, username, token_enc, token_expires_at, created_at, updated_at) VALUES (3, 'instagram', '9', 'ig', ?, ?, 0, 0)`, encrypt(key, 'T'), now - 1);
    ins(`INSERT INTO accounts (id, kind, ig_user_id, username, token_enc, token_expires_at, created_at, updated_at) VALUES (4, 'instagram', '8', 'ig2', ?, ?, 0, 0)`, encrypt(key, 'T'), now + DAY);
    ins(`INSERT INTO sessions (id_hash, account_id, csrf, created_at, expires_at) VALUES ('vencida', 4, 'c', 0, ?)`, now - 1);
    ins(`INSERT INTO sessions (id_hash, account_id, csrf, created_at, expires_at) VALUES ('vigente', 4, 'c', 0, ?)`, now + DAY);
    for (const [id, updated, status] of [['vieja', now - 49 * HOUR, 'complete'], ['reciente', now - 47 * HOUR, 'complete'], ['corriendo', now - 49 * HOUR, 'running'], ['fallida', now - 49 * HOUR, 'error']]) {
      ins(`INSERT INTO imports (id, account_id, media_id, media_json, status, started_at, updated_at) VALUES (?, 4, ?, '{}', ?, 0, ?)`, id, id, status, updated);
      ins(`INSERT INTO comments (import_id, comment_id, username, text, ts, generation) VALUES (?, 'c', 'u', 't', 0, 1)`, id);
    }
    const draw = (id, created) => ins(`INSERT INTO draws (id, account_id, idempotency_key, media_id, media_json, mode, is_demo, rules_json, rules_hash, entries_json, entries_hash, stats_json, seed, winners_json, alternates_json, engine_version, record_hash, created_at)
      VALUES (?, 4, ?, 'm', '{}', 'final', 0, '{}', 'h', '[]', 'h', '{}', 's', '[]', '[]', 1, 'h', ?)`, id, id, created);
    draw('antiguo', now - 366 * DAY);
    draw('del-anio', now - 364 * DAY);
    return db;
  }

  const ids = (db, table, col = 'id') => db.prepare(`SELECT ${col} AS v FROM ${table} ORDER BY 1`).all().map((r) => r.v);

  test('borra sesiones vencidas, demos de más de 24 h, comentarios de más de 48 h y sorteos de más de 1 año', () => {
    const db = world();
    accounts.purgeExpired(db, retention);
    assert.deepEqual(ids(db, 'sessions', 'id_hash'), ['vigente']);
    assert.deepEqual(ids(db, 'accounts'), [2, 3, 4], 'la demo vieja se borra');
    assert.deepEqual(ids(db, 'imports'), ['corriendo', 'reciente'], 'una importación en curso nunca se borra');
    assert.deepEqual(ids(db, 'comments', 'import_id'), ['corriendo', 'reciente']);
    assert.deepEqual(ids(db, 'draws'), ['del-anio']);
  });

  test('borra el token cifrado de cuentas con token vencido, sin borrar la cuenta', () => {
    const db = world();
    accounts.purgeExpired(db, retention);
    assert.equal(db.prepare('SELECT token_enc FROM accounts WHERE id = 3').get().token_enc, null);
    assert.ok(db.prepare('SELECT token_enc FROM accounts WHERE id = 4').get().token_enc);
  });

  test('respeta los plazos configurados', () => {
    const db = world();
    accounts.purgeExpired(db, { ...retention, commentsHours: 1, demoHours: 1000, drawDays: 10_000 });
    assert.deepEqual(ids(db, 'imports'), ['corriendo']);
    assert.deepEqual(ids(db, 'accounts'), [1, 2, 3, 4]);
    assert.deepEqual(ids(db, 'draws'), ['antiguo', 'del-anio']);
  });
});

describe('base de datos', () => {
  test('tx deshace todo si algo falla', async () => {
    const { tx } = await import('../src/db.js');
    const db = openDb(':memory:');
    assert.throws(() => tx(db, () => {
      db.prepare(`INSERT INTO accounts (kind, username, created_at, updated_at) VALUES ('demo', 'a', 0, 0)`).run();
      throw new Error('falla a mitad de camino');
    }), /falla/);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n, 0);
  });

  test('las restricciones del esquema rechazan datos inválidos', () => {
    const db = openDb(':memory:');
    assert.throws(() => db.prepare(`INSERT INTO accounts (kind, username, created_at, updated_at) VALUES ('otro', 'a', 0, 0)`).run(), /CHECK/);
    assert.throws(() => db.prepare(`INSERT INTO sessions (id_hash, account_id, csrf, created_at, expires_at) VALUES ('x', 999, 'c', 0, 0)`).run(), /FOREIGN KEY/);
  });
});
