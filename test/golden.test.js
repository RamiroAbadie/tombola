// Compatibility ("golden") tests. Verification files already handed out must keep
// verifying forever: if any of these values changes, the selection algorithm or a
// hash format changed. That is only allowed together with a new ENGINE_VERSION
// (old records keep their version and must still verify with the old algorithm).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { ENGINE_VERSION, createRng, pickOrdered, runDraw, hashRules, hashEntries, hashRecord, hashEvent, verifyProof } from '../src/engine.js';
import { normalizeRules } from '../src/rules.js';

const SEED = `${'00'.repeat(31)}2a`;
const ENTRIES = [['ana', 1], ['beto', 3], ['caro', 2], ['dani', 1], ['eli', 5], ['fede', 1]];
const RULES = normalizeRules({ winners: 2, alternates: 1, title: 'Golden' });

describe('compatibilidad del motor (ENGINE_VERSION 1)', () => {
  test('la versión del motor no cambió sin actualizar estos valores', () => {
    assert.equal(ENGINE_VERSION, 1, 'si subiste la versión, agregá vectores nuevos y conservá los de la v1');
  });

  test('el generador sigue la especificación: HMAC-SHA256(semilla, contador uint64 BE), 48 bits, rechazo', () => {
    // Re-implementación independiente del primer valor, a partir de la especificación documentada.
    const block = Buffer.alloc(8);
    const x = crypto.createHmac('sha256', Buffer.from(SEED, 'hex')).update(block).digest().readUIntBE(0, 6);
    assert.equal(createRng(SEED).nextInt(1000), x % 1000);
  });

  test('secuencia de enteros de referencia', () => {
    const r = createRng(SEED);
    assert.deepEqual([1, 2, 3, 7, 10, 100, 1000, 2 ** 48].map((n) => r.nextInt(n)), [0, 0, 2, 5, 1, 34, 876, 138400556661698]);
  });

  test('selección ponderada de referencia', () => {
    assert.deepEqual(pickOrdered(ENTRIES, 6, SEED), ['eli', 'ana', 'caro', 'beto', 'fede', 'dani']);
    assert.deepEqual(runDraw(ENTRIES, RULES, SEED), { winners: ['eli', 'ana'], alternates: ['caro'] });
  });

  test('hashes de referencia (reglas, participantes, registro y evento)', () => {
    assert.equal(hashRules(RULES), 'fffddf6ab00a93ee1b04c37ced1aa2d41f32e682a09121f8f1491c2b9e6173f1');
    assert.equal(hashEntries(ENTRIES), 'c560566beb322bfb90c60fc9edff3c9ad0c608441254da70250b81b1b7d71934');
    const record = { engineVersion: 1, id: 'GOLD-0000-0000-0001', createdAt: 1767225600000, mode: 'final', isDemo: false, mediaId: 'm1', rulesHash: hashRules(RULES), entriesHash: hashEntries(ENTRIES), seed: SEED, winners: ['eli', 'ana'], alternates: ['caro'] };
    assert.equal(hashRecord(record), '666dcb8acc5a42f4f0cfc38dd5926e12cc78083cfbd96517e761572cf16c94f0');
    const ev = { type: 'disqualify', payload: { username: 'x', role: 'winner', promoted: 'y', reason: 'r' }, createdAt: 1767225700000 };
    assert.equal(hashEvent(hashRecord(record), ev), 'b4291ae5e34bb9e2073edb438241d232dd8db3e664fc4b1ac97e199f98b05e8b');
  });

  test('un archivo de verificación v1 completo sigue verificando', () => {
    const proof = {
      format: 'tombola-proof/1', engineVersion: 1, id: 'GOLD-0000-0000-0001', createdAt: 1767225600000, mode: 'final', isDemo: false, mediaId: 'm1',
      rules: RULES, rulesHash: 'fffddf6ab00a93ee1b04c37ced1aa2d41f32e682a09121f8f1491c2b9e6173f1',
      entries: ENTRIES, entriesHash: 'c560566beb322bfb90c60fc9edff3c9ad0c608441254da70250b81b1b7d71934',
      seed: SEED, winners: ['eli', 'ana'], alternates: ['caro'], recordHash: '666dcb8acc5a42f4f0cfc38dd5926e12cc78083cfbd96517e761572cf16c94f0',
      events: [{ seq: 1, type: 'disqualify', payload: { username: 'x', role: 'winner', promoted: 'y', reason: 'r' }, createdAt: 1767225700000,
        prevHash: '666dcb8acc5a42f4f0cfc38dd5926e12cc78083cfbd96517e761572cf16c94f0', hash: 'b4291ae5e34bb9e2073edb438241d232dd8db3e664fc4b1ac97e199f98b05e8b' }],
    };
    assert.deepEqual(verifyProof(proof), []);
  });

  test('las reglas por defecto no cambiaron (cambiarlas altera el hash de reglas de sorteos nuevos)', () => {
    assert.deepEqual(normalizeRules({}), {
      title: '', prize: '', winners: 1, alternates: 2, entryMode: 'user', minMentions: 0, allowRepeatedMentions: false, maxEntriesPerUser: 0,
      distinctMentions: true, excludeSelfMentions: true, excludeDuplicates: true, excludeOwner: true, includeReplies: false,
      excludedUsers: [], requiredWords: [], excludedWords: [], requiredHashtags: [], startAt: null, endAt: null, manualChecks: [],
    });
  });
});

describe('motor: entradas inválidas', () => {
  test('semilla de largo incorrecto o rango inválido', () => {
    assert.throws(() => createRng('abcd'), /32 bytes/);
    const r = createRng(SEED);
    for (const n of [0, -1, 1.5, 2 ** 48 + 1, Number.NaN]) assert.throws(() => r.nextInt(n), /Invalid range/, String(n));
  });

  test('sin participantes no hay ganadores', () => {
    assert.deepEqual(runDraw([], RULES, SEED), { winners: [], alternates: [] });
  });

  test('verifyProof detecta un evento eliminado de la mitad de la cadena', () => {
    const r = hashRecord({ engineVersion: 1 });
    const e1 = { type: 'disqualify', payload: { a: 1 }, createdAt: 1 };
    const e2 = { type: 'disqualify', payload: { a: 2 }, createdAt: 2 };
    const h1 = hashEvent(r, e1);
    const h2 = hashEvent(h1, e2);
    const base = { rules: RULES, rulesHash: hashRules(RULES), entries: ENTRIES, entriesHash: hashEntries(ENTRIES), seed: SEED, ...runDraw(ENTRIES, RULES, SEED) };
    const proof = { ...base, recordHash: hashRecord(base) };
    const ev1 = { seq: 1, ...e1, prevHash: proof.recordHash, hash: hashEvent(proof.recordHash, e1) };
    const ev2 = { seq: 2, ...e2, prevHash: ev1.hash, hash: hashEvent(ev1.hash, e2) };
    assert.deepEqual(verifyProof({ ...proof, events: [ev1, ev2] }), []);
    assert.deepEqual(verifyProof({ ...proof, events: [ev2] }), ['El evento #2 del historial fue alterado.']);
    assert.ok(h2);
  });
});
