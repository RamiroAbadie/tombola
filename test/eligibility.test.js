import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { extractMentions, extractHashtags, evaluate } from '../src/eligibility.js';
import { normalizeRules, ValidationError } from '../src/rules.js';

const rules = (r = {}) => normalizeRules(r);
let seq = 0;
const c = (username, text, extra = {}) => ({ id: `c${++seq}`, parentId: null, username, text, ts: 1_000_000 + seq * 1000, ...extra });
const byUser = (res) => Object.fromEntries(res.participants.map((p) => [p.username, p.tickets]));
const reasonsOf = (res, u) => res.excludedParticipants.find((p) => p.username === u)?.reasons;

describe('detección de menciones y hashtags', () => {
  test('detecta menciones, ignora emails y limpia puntos finales', () => {
    assert.deepEqual(extractMentions('Hola @Ana.Perez y @juan_88. escribime a yo@mail.com @x'), ['ana.perez', 'juan_88', 'x']);
  });
  test('menciones pegadas a signos y repetidas', () => {
    assert.deepEqual(extractMentions('(@ana)!@beto,@ana'), ['ana', 'beto', 'ana']);
    assert.deepEqual(extractMentions('mail@ana.com y a@b'), []);
    assert.deepEqual(extractMentions('sin menciones @ '), []);
  });
  test('hashtags con tildes se normalizan', () => {
    assert.deepEqual(extractHashtags('#Sorteo #Navidad2026 #canción'), ['sorteo', 'navidad2026', 'cancion']);
  });
});

describe('validación de reglas', () => {
  test('valores predeterminados razonables', () => {
    const r = rules();
    assert.equal(r.winners, 1);
    assert.equal(r.entryMode, 'user');
    assert.equal(r.excludeOwner, true);
  });
  test('rechaza valores fuera de rango o de tipo incorrecto', () => {
    assert.throws(() => rules({ winners: 0 }), ValidationError);
    assert.throws(() => rules({ winners: 1.5 }), ValidationError);
    assert.throws(() => rules({ alternates: 999 }), ValidationError);
    assert.throws(() => rules({ entryMode: 'magic' }), ValidationError);
    assert.throws(() => rules({ excludeOwner: 'yes' }), ValidationError);
    assert.throws(() => rules({ excludedUsers: ['<script>'] }), ValidationError);
    assert.throws(() => rules({ startAt: 2000, endAt: 1000 }), ValidationError);
    assert.throws(() => rules([]), ValidationError);
  });
  test('normaliza usuarios, palabras y hashtags', () => {
    const r = rules({ excludedUsers: ['@Ana', 'ana'], requiredWords: ['  QUIERO  Ganar '], requiredHashtags: ['#Sorteo'] });
    assert.deepEqual(r.excludedUsers, ['ana']);
    assert.deepEqual(r.requiredWords, ['quiero ganar']);
    assert.deepEqual(r.requiredHashtags, ['sorteo']);
  });
});

describe('elegibilidad y oportunidades', () => {
  test('una participación por persona, aunque comente muchas veces', () => {
    const res = evaluate([c('ana', 'hola'), c('ana', 'otra vez'), c('beto', 'yo')], rules());
    assert.deepEqual(byUser(res), { ana: 1, beto: 1 });
    assert.equal(res.stats.totalEntries, 2);
    assert.equal(res.stats.uniqueUsers, 2);
  });

  test('una participación por comentario válido', () => {
    const res = evaluate([c('ana', 'uno'), c('ana', 'dos'), c('beto', 'yo')], rules({ entryMode: 'comment' }));
    assert.deepEqual(byUser(res), { ana: 2, beto: 1 });
  });

  test('una participación por mención válida y límite por usuario', () => {
    const cs = [c('ana', '@a @b @c'), c('ana', '@d'), c('beto', '@x @x')];
    assert.deepEqual(byUser(evaluate(cs, rules({ entryMode: 'mention' }))), { ana: 4, beto: 1 });
    assert.deepEqual(byUser(evaluate(cs, rules({ entryMode: 'mention', maxEntriesPerUser: 2 }))), { ana: 2, beto: 1 });
    assert.deepEqual(byUser(evaluate(cs, rules({ entryMode: 'mention', distinctMentions: false }))), { ana: 4, beto: 2 });
  });

  test('menciones mínimas, automenciones y menciones repetidas entre comentarios', () => {
    const cs = [c('ana', '@ana @b'), c('beto', '@x @y'), c('beto', '@x @y'), c('caro', '@m @n'), c('caro', '@m @o')];
    const strict = evaluate(cs, rules({ minMentions: 2, entryMode: 'comment', excludeDuplicates: false }));
    assert.deepEqual(byUser(strict), { beto: 1, caro: 1 });
    assert.deepEqual(reasonsOf(strict, 'ana'), ['not_enough_mentions']);
    const loose = evaluate(cs, rules({ minMentions: 2, entryMode: 'comment', excludeDuplicates: false, allowRepeatedMentions: true, excludeSelfMentions: false }));
    assert.deepEqual(byUser(loose), { ana: 1, beto: 2, caro: 2 });
  });

  test('comentarios duplicados (mismo texto, sin importar mayúsculas ni tildes)', () => {
    const cs = [c('ana', 'Quiero ganar'), c('ana', 'quiero  GANÁR'), c('beto', 'Quiero ganar')];
    assert.deepEqual(byUser(evaluate(cs, rules({ entryMode: 'comment' }))), { ana: 1, beto: 1 });
    assert.deepEqual(byUser(evaluate(cs, rules({ entryMode: 'comment', excludeDuplicates: false }))), { ana: 2, beto: 1 });
  });

  test('excluye a la cuenta organizadora, usuarios específicos y respuestas', () => {
    const cs = [c('marca', 'gracias!'), c('ana', 'yo'), c('beto', 'yo'), c('caro', 'respuesta', { parentId: 'c1' })];
    const res = evaluate(cs, rules({ excludedUsers: ['beto'] }), { ownerUsername: 'Marca' });
    assert.deepEqual(byUser(res), { ana: 1 });
    assert.deepEqual(reasonsOf(res, 'marca'), ['owner']);
    assert.deepEqual(reasonsOf(res, 'beto'), ['excluded_user']);
    assert.deepEqual(reasonsOf(res, 'caro'), ['reply']);
    assert.deepEqual(byUser(evaluate(cs, rules({ includeReplies: true, excludeOwner: false }), { ownerUsername: 'marca' })), { marca: 1, ana: 1, beto: 1, caro: 1 });
  });

  test('palabras requeridas/excluidas y hashtags obligatorios', () => {
    const cs = [c('ana', 'QUIERO el premio #Sorteo'), c('beto', 'quiero #otro'), c('caro', 'quiero spam #sorteo'), c('dani', 'nada')];
    const res = evaluate(cs, rules({ requiredWords: ['quiero'], excludedWords: ['spam'], requiredHashtags: ['sorteo'] }));
    assert.deepEqual(byUser(res), { ana: 1 });
    assert.deepEqual(reasonsOf(res, 'beto'), ['missing_hashtag']);
    assert.deepEqual(reasonsOf(res, 'caro'), ['forbidden_word']);
    assert.deepEqual(reasonsOf(res, 'dani'), ['missing_word']);
  });

  test('rango de fechas', () => {
    const cs = [c('ana', 'a', { ts: 100 }), c('beto', 'b', { ts: 200 }), c('caro', 'c', { ts: 300 })];
    const res = evaluate(cs, rules({ startAt: 150, endAt: 250 }));
    assert.deepEqual(byUser(res), { beto: 1 });
    assert.deepEqual(reasonsOf(res, 'ana'), ['too_early']);
    assert.deepEqual(reasonsOf(res, 'caro'), ['too_late']);
  });

  test('todas las condiciones combinadas', () => {
    const cs = [
      c('ana', 'QUIERO @b @c #sorteo', { ts: 200 }),
      c('ana', 'QUIERO @b @d #sorteo', { ts: 210 }), // @b repetida → solo @d cuenta, no llega a 2
      c('ana', 'QUIERO @e @f #sorteo', { ts: 220 }),
      c('beto', 'QUIERO @beto @x #sorteo', { ts: 230 }), // automención → 1 mención
      c('caro', 'QUIERO @y @z #sorteo', { ts: 999 }), // fuera de fecha
      c('dani', 'QUIERO @y @z #sorteo spam', { ts: 240 }),
    ];
    const res = evaluate(cs, rules({ entryMode: 'mention', minMentions: 2, requiredWords: ['quiero'], excludedWords: ['spam'], requiredHashtags: ['sorteo'], endAt: 500, maxEntriesPerUser: 3 }));
    assert.deepEqual(byUser(res), { ana: 3 });
    assert.equal(res.stats.validComments, 2);
  });
});
