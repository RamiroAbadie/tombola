import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createRng, pickOrdered, runDraw, canonicalEntries, hashEntries, hashRules, hashRecord, hashEvent, verifyProof, newSeed, ENGINE_VERSION } from '../src/engine.js';
import { normalizeRules } from '../src/rules.js';
import { encrypt, decrypt, parseSignedRequest, canonicalJson, redact } from '../src/security.js';
import crypto from 'node:crypto';

const entries = (n, tickets = () => 1) => canonicalEntries(Array.from({ length: n }, (_, i) => ({ username: `u${String(i).padStart(4, '0')}`, tickets: tickets(i) })));

describe('motor de sorteos', () => {
  test('el generador es determinista por semilla y uniforme en rango', () => {
    const seed = newSeed();
    const a = createRng(seed);
    const b = createRng(seed);
    for (let i = 0; i < 100; i++) assert.equal(a.nextInt(7), b.nextInt(7));
    const counts = new Array(5).fill(0);
    const r = createRng(newSeed());
    for (let i = 0; i < 50_000; i++) counts[r.nextInt(5)]++;
    for (const n of counts) assert.ok(Math.abs(n - 10_000) < 600, `distribución sesgada: ${counts}`);
  });

  test('ganadores y suplentes sin repetir usuarios', () => {
    const e = entries(50, (i) => 1 + (i % 4));
    for (let k = 0; k < 200; k++) {
      const { winners, alternates } = runDraw(e, normalizeRules({ winners: 5, alternates: 5 }), newSeed());
      const all = [...winners, ...alternates];
      assert.equal(all.length, 10);
      assert.equal(new Set(all).size, 10, 'usuario repetido');
    }
  });

  test('con menos participantes que lugares, no inventa ni repite', () => {
    const { winners, alternates } = runDraw(entries(3), normalizeRules({ winners: 2, alternates: 5 }), newSeed());
    assert.equal(winners.length, 2);
    assert.equal(alternates.length, 1);
    assert.equal(new Set([...winners, ...alternates]).size, 3);
  });

  test('respeta las oportunidades: más participaciones, más probabilidad', () => {
    const e = [['a', 1], ['b', 3]];
    let b = 0;
    const N = 8000;
    for (let i = 0; i < N; i++) if (pickOrdered(e, 1, newSeed())[0] === 'b') b++;
    assert.ok(Math.abs(b / N - 0.75) < 0.03, `esperado ~75%, obtenido ${(100 * b) / N}%`);
  });

  test('el orden de entrada no altera el resultado (lista canónica)', () => {
    const seed = newSeed();
    const p = [{ username: 'zoe', tickets: 2 }, { username: 'ana', tickets: 1 }, { username: 'mia', tickets: 3 }];
    assert.deepEqual(pickOrdered(canonicalEntries(p), 3, seed), pickOrdered(canonicalEntries([...p].reverse()), 3, seed));
    assert.equal(hashEntries(canonicalEntries(p)), hashEntries(canonicalEntries([...p].reverse())));
  });

  test('la prueba de integridad detecta cualquier alteración', () => {
    const rules = normalizeRules({ winners: 2, alternates: 1 });
    const e = entries(20);
    const seed = newSeed();
    const { winners, alternates } = runDraw(e, rules, seed);
    const proof = { engineVersion: ENGINE_VERSION, id: 'X', createdAt: 1, mode: 'final', isDemo: false, mediaId: 'm', rules, rulesHash: hashRules(rules), entries: e, entriesHash: hashEntries(e), seed, winners, alternates };
    proof.recordHash = hashRecord(proof);
    const ev = { type: 'disqualify', payload: { username: winners[0], role: 'winner', promoted: alternates[0], reason: 'x' }, createdAt: 2 };
    proof.events = [{ seq: 1, ...ev, prevHash: proof.recordHash, hash: hashEvent(proof.recordHash, ev) }];
    assert.deepEqual(verifyProof(proof), []);

    assert.ok(verifyProof({ ...proof, winners: [alternates[0], winners[1]] }).length, 'ganador cambiado');
    assert.ok(verifyProof({ ...proof, entries: [...e, ['intruso', 1]] }).length, 'participante agregado');
    assert.ok(verifyProof({ ...proof, rules: { ...rules, winners: 3 } }).length, 'reglas cambiadas');
    assert.ok(verifyProof({ ...proof, seed: newSeed() }).length, 'semilla cambiada');
    assert.ok(verifyProof({ ...proof, events: [{ ...proof.events[0], payload: { ...ev.payload, reason: 'otra' } }] }).length, 'historial alterado');
  });
});

describe('seguridad', () => {
  test('cifrado de tokens: ida y vuelta, IV distinto y detección de manipulación', () => {
    const key = crypto.randomBytes(32);
    const a = encrypt(key, 'IGQVJ-token');
    assert.notEqual(a, encrypt(key, 'IGQVJ-token'));
    assert.equal(decrypt(key, a), 'IGQVJ-token');
    const tampered = Buffer.from(a, 'base64url');
    tampered[tampered.length - 1] ^= 1;
    assert.throws(() => decrypt(key, tampered.toString('base64url')));
    assert.throws(() => decrypt(crypto.randomBytes(32), a));
  });

  test('signed_request de Meta: válido, firma incorrecta y algoritmo', () => {
    const secret = 's3cret';
    const sign = (obj, s = secret) => {
      const payload = Buffer.from(JSON.stringify(obj)).toString('base64url');
      return `${crypto.createHmac('sha256', s).update(payload).digest('base64url')}.${payload}`;
    };
    assert.equal(parseSignedRequest(sign({ algorithm: 'HMAC-SHA256', user_id: '42' }), secret).user_id, '42');
    assert.equal(parseSignedRequest(sign({ user_id: '42' }, 'otro'), secret), null);
    assert.equal(parseSignedRequest(sign({ algorithm: 'none', user_id: '42' }), secret), null);
    assert.equal(parseSignedRequest('basura', secret), null);
  });

  test('JSON canónico y redacción de credenciales en logs', () => {
    assert.equal(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] }), '{"a":[2,{"c":2,"d":1}],"b":1}');
    const s = redact('GET /x?access_token=IGQabc123&client_secret=zzz&code=AQ123');
    assert.ok(!s.includes('IGQabc123') && !s.includes('zzz') && !s.includes('AQ123'));
  });
});
