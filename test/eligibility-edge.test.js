// Eligibility and rule validation edge cases: the inputs real comment sections produce.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { extractMentions, extractHashtags, evaluate } from '../src/eligibility.js';
import { normalizeRules, normalizeUsername, normalizeWord, ValidationError } from '../src/rules.js';
import { currentState } from '../src/draws.js';
import { newDrawId } from '../src/draws.js';

const rules = (r = {}) => normalizeRules(r);
let seq = 0;
const c = (username, text, extra = {}) => ({ id: `e${String(++seq).padStart(4, '0')}`, parentId: null, username, text, ts: 1_000_000 + seq, ...extra });
const byUser = (res) => Object.fromEntries(res.participants.map((p) => [p.username, p.tickets]));

describe('menciones: textos reales', () => {
  test('inicio de texto, saltos de línea, emojis y signos', () => {
    assert.deepEqual(extractMentions('@ana\n@beto🔥@caro ¡@dani! ¿@eli? "@fede"'), ['ana', 'beto', 'caro', 'dani', 'eli', 'fede']);
  });

  test('@@doble, letras pegadas y emails no cuentan como mención', () => {
    assert.deepEqual(extractMentions('@@ana hola@beto josé@caro.com'), []);
  });

  test('máximo 30 caracteres de usuario y puntos al borde', () => {
    assert.deepEqual(extractMentions(`@${'a'.repeat(35)}`), ['a'.repeat(30)]);
    assert.deepEqual(extractMentions('@...'), []);
    assert.deepEqual(extractMentions('@.ana.'), ['ana']);
  });

  test('mayúsculas se normalizan; usuarios no latinos no se inventan', () => {
    assert.deepEqual(extractMentions('@ANA @Ana'), ['ana', 'ana']);
    assert.deepEqual(extractMentions('@мария'), []);
  });

  test('hashtags: varios pegados, con números y guion bajo', () => {
    assert.deepEqual(extractHashtags('#uno#dos #tres_4 # #'), ['uno', 'dos', 'tres_4']);
    assert.deepEqual(extractHashtags('#año-nuevo'), ['ano'], 'el guion corta el hashtag, como en Instagram');
  });
});

describe('normalización de reglas', () => {
  test('usuarios con @, mayúsculas y espacios', () => {
    assert.equal(normalizeUsername('  @@Ana.Perez '), 'ana.perez');
    assert.equal(normalizeWord('  ÁRBOL   Ñandú '), 'arbol nandu');
  });

  test('textos: caracteres de control se reemplazan y se respetan los largos máximos', () => {
    assert.equal(rules({ title: 'a\u0000b\u001fc\u007f' }).title, 'a b c');
    assert.equal(rules({ title: 'x'.repeat(80) }).title.length, 80);
    assert.throws(() => rules({ title: 'x'.repeat(81) }), ValidationError);
    assert.throws(() => rules({ prize: 'x'.repeat(121) }), ValidationError);
    assert.throws(() => rules({ title: 5 }), ValidationError);
  });

  test('listas: tipos, cantidades máximas, vacíos y duplicados', () => {
    assert.throws(() => rules({ requiredWords: 'quiero' }), ValidationError);
    assert.throws(() => rules({ requiredWords: Array(21).fill('a') }), ValidationError);
    assert.throws(() => rules({ manualChecks: Array(11).fill('a').map((x, i) => x + i) }), ValidationError);
    assert.throws(() => rules({ excludedUsers: Array(1001).fill('a') }), ValidationError);
    assert.deepEqual(rules({ requiredWords: ['', '  ', 'Hola', 'hola'] }).requiredWords, ['hola']);
    assert.throws(() => rules({ requiredHashtags: ['#mi sorteo'] }), ValidationError);
    assert.throws(() => rules({ excludedUsers: ['a'.repeat(31)] }), ValidationError);
    assert.deepEqual(rules({ excludedUsers: [null] }).excludedUsers, []);
  });

  test('fechas: ISO, milisegundos, vacías; inválidas o fuera de rango', () => {
    assert.equal(rules({ startAt: '2026-01-01T00:00:00Z' }).startAt, Date.UTC(2026, 0, 1));
    assert.equal(rules({ startAt: 1.9 }).startAt, 1);
    assert.equal(rules({ startAt: '' }).startAt, null);
    for (const bad of ['mañana', -1, 9e15, Number.NaN]) assert.throws(() => rules({ startAt: bad }), ValidationError, String(bad));
    assert.doesNotThrow(() => rules({ startAt: 5, endAt: 5 }), 'mismo instante es válido');
  });

  test('números como texto ("3") se aceptan; booleanos como texto no', () => {
    assert.equal(rules({ winners: '3' }).winners, 3);
    assert.throws(() => rules({ excludeDuplicates: 'false' }), ValidationError);
    assert.throws(() => rules({ winners: 101 }), ValidationError);
    assert.throws(() => rules({ minMentions: 21 }), ValidationError);
    assert.throws(() => rules({ maxEntriesPerUser: 1001 }), ValidationError);
    assert.throws(() => rules(null), ValidationError);
  });

  test('claves desconocidas se ignoran y no aparecen en el resultado', () => {
    const r = rules({ winners: 2, __proto__: { admin: true }, extra: 'x' });
    assert.equal(r.extra, undefined);
    assert.equal(r.admin, undefined);
  });
});

describe('elegibilidad: detalles', () => {
  test('estadísticas: respuestas, comentarios con menciones y excluidos', () => {
    const res = evaluate([c('ana', '@x'), c('beto', 'hola'), c('caro', '@y', { parentId: 'e1' })], rules());
    assert.deepEqual(res.stats, {
      comments: 3, topLevelComments: 2, replies: 1, withMentions: 2, uniqueUsers: 3, validComments: 2,
      excludedComments: 1, participants: 2, excludedParticipants: 1, totalEntries: 2,
    });
  });

  test('una persona con un comentario válido participa aunque otros suyos se excluyan', () => {
    const res = evaluate([c('ana', 'spam'), c('ana', 'quiero')], rules({ excludedWords: ['spam'] }));
    assert.deepEqual(byUser(res), { ana: 1 });
    assert.equal(res.participants[0].excludedComments.length, 1);
    assert.equal(res.participants[0].excludedComments[0].reason, 'forbidden_word');
    assert.equal(res.stats.excludedParticipants, 0);
  });

  test('los usuarios se comparan sin distinguir mayúsculas (una persona = una entrada)', () => {
    const res = evaluate([c('Ana', 'uno'), c('ana', 'dos')], rules({ entryMode: 'comment' }));
    assert.deepEqual(byUser(res), { ana: 2 });
  });

  test('el orden de evaluación es cronológico (el primero en comentar se queda con la mención)', () => {
    const late = c('ana', '@x @y', { ts: 2 });
    const early = c('ana', '@x @z', { ts: 1 });
    const res = evaluate([late, early], rules({ minMentions: 2, entryMode: 'comment' }));
    assert.equal(res.participants[0].tickets, 1);
    assert.equal(res.participants[0].excludedComments[0].id, late.id, 'el posterior repite @x');
  });

  test('el texto del comentario excluido se recorta a 280 caracteres', () => {
    const res = evaluate([c('ana', 'x'.repeat(1000))], rules({ requiredWords: ['quiero'] }));
    assert.equal(res.excludedParticipants[0].comments[0].text.length, 280);
  });

  test('sin dueño conocido no se excluye a nadie por "organizador"', () => {
    assert.deepEqual(byUser(evaluate([c('marca', 'hola')], rules(), { ownerUsername: '' })), { marca: 1 });
  });

  test('máximo por persona en modo comentario', () => {
    const res = evaluate([c('ana', 'a'), c('ana', 'b'), c('ana', 'c'), c('ana', 'd')], rules({ entryMode: 'comment', maxEntriesPerUser: 2 }));
    assert.deepEqual(byUser(res), { ana: 2 });
  });

  test('palabras requeridas como frases y sin importar tildes', () => {
    const res = evaluate([c('ana', 'Quiero GANÁR ya'), c('beto', 'quiero ya ganar')], rules({ requiredWords: ['quiero ganar'] }));
    assert.deepEqual(byUser(res), { ana: 1 });
  });

  test('10.000 comentarios se evalúan rápido', () => {
    const many = Array.from({ length: 10_000 }, (_, i) => c(`u${i % 3000}`, `@a${i % 50} @b${i % 70} quiero #sorteo`));
    const t0 = performance.now();
    const res = evaluate(many, rules({ minMentions: 2, requiredHashtags: ['sorteo'], entryMode: 'mention' }));
    assert.ok(performance.now() - t0 < 1500, `${performance.now() - t0} ms`);
    assert.equal(res.stats.comments, 10_000);
  });
});

describe('historial de descalificaciones (currentState)', () => {
  const row = { winners_json: '["a","b"]', alternates_json: '["c","d"]' };
  const ev = (payload) => ({ type: 'disqualify', payload, createdAt: 1 });

  test('ganador → primer suplente; suplente → sale de la lista; otros eventos se ignoran', () => {
    const s = currentState(row, [ev({ username: 'a', role: 'winner', promoted: 'c', reason: 'x' }), ev({ username: 'd', role: 'alternate' }), { type: 'otro', payload: {} }]);
    assert.deepEqual(s.winners, ['c', 'b']);
    assert.deepEqual(s.alternates, []);
    assert.equal(s.disqualified.length, 2);
  });

  test('sin suplente queda vacante (null)', () => {
    assert.deepEqual(currentState(row, [ev({ username: 'b', role: 'winner', promoted: null })]).winners, ['a', null]);
  });
});

describe('identificadores de sorteo', () => {
  test('formato legible, sin caracteres ambiguos y sin colisiones', () => {
    const seen = new Set();
    for (let i = 0; i < 5000; i++) {
      const id = newDrawId();
      assert.match(id, /^[2-9A-HJ-NP-Z]{4}(-[2-9A-HJ-NP-Z]{4}){3}$/);
      seen.add(id);
    }
    assert.equal(seen.size, 5000);
  });
});
