// Pure browser modules tested in Node (fast feedback). Their behavior inside the real
// page is covered by the Playwright suite in e2e/.
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

class MemoryStorage {
  constructor() { this.m = new Map(); this.quota = Infinity; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) {
    const s = String(v);
    if (s.length > this.quota) throw Object.assign(new Error('QuotaExceededError'), { name: 'QuotaExceededError' });
    this.m.set(k, s);
  }
  removeItem(k) { this.m.delete(k); }
}
globalThis.localStorage = new MemoryStorage();

const { toCsv, participantsCsv } = await import('../public/js/csv.js');
const saved = await import('../public/js/saved.js');
const { safeUrl } = await import('../public/js/dom.js');

// Blob.text() strips a leading BOM while decoding: read the raw bytes instead.
const raw = async (blob) => Buffer.from(await blob.arrayBuffer()).toString('utf8');

describe('CSV de participantes', () => {
  test('BOM para Excel, CRLF y comillas escapadas', async () => {
    const text = await raw(toCsv([['a', 'b "c"'], [1, null]]));
    assert.equal(text, '﻿"a","b ""c"""\r\n"1",""\r\n');
  });

  test('neutraliza fórmulas (=, +, -, @, tab, CR) para hojas de cálculo', async () => {
    const text = await raw(toCsv([['=HYPERLINK("x")', '+1', '-1', '@SUM(A1)', '\tx', '\rx', 'normal']]));
    assert.equal(text, `﻿"'=HYPERLINK(""x"")","'+1","'-1","'@SUM(A1)","'\tx","'\rx","normal"\r\n`);
  });

  test('válidos y excluidos con motivos legibles', async () => {
    const blob = participantsCsv({
      participants: [{ username: 'ana', tickets: 3, validComments: 2 }],
      excludedParticipants: [{ username: 'beto', reasons: ['reply', 'desconocido'] }],
    }, { reply: 'Es una respuesta' });
    assert.equal(blob.type, 'text/csv;charset=utf-8');
    const lines = (await raw(blob)).slice(1).trim().split('\r\n');
    assert.deepEqual(lines, [
      '"usuario","estado","oportunidades","comentarios_validos","motivos_de_exclusion"',
      '"ana","participa","3","2",""',
      '"beto","excluido","0","0","Es una respuesta | desconocido"',
    ]);
  });
});

describe('copias de resultados en el dispositivo (saved.js)', () => {
  beforeEach(() => { globalThis.localStorage = new MemoryStorage(); });

  const draw = (id, over = {}) => ({
    id, mode: 'final', isDemo: false, createdAt: Number(id.replace(/\D/g, '')) || 1, title: 'T', prize: 'P', rulesSummary: ['r'], manualChecks: [],
    stats: { participants: 10, totalEntries: 12, comments: 30, uniqueUsers: 11, validComments: 20 }, winners: ['ana'], alternates: ['beto'],
    original: { winners: ['ana'], alternates: ['beto'] }, disqualified: [], integrity: { seed: 's' }, finalDrawsForMedia: 1,
    media: { id: 'm', type: 'IMAGE', permalink: 'https://www.instagram.com/p/A/', timestamp: 1, caption: 'c'.repeat(500), thumbnail: 'https://x/t.jpg' },
    rules: { secret: true }, events: [{ x: 1 }], animationNames: ['todos', 'los', 'participantes'],
    ...over,
  });

  test('guarda solo lo necesario para mostrar: nunca participantes, reglas completas ni eventos', () => {
    assert.equal(saved.save(draw('d1'), 'marca'), true);
    const c = saved.get('d1');
    assert.equal(c.account, 'marca');
    assert.equal(c.media.caption.length, 300);
    for (const k of ['rules', 'events', 'animationNames', 'entries']) assert.equal(c[k], undefined, k);
    assert.equal(c.stats.validComments, undefined);
    assert.ok(!localStorage.getItem('tb_saved_draws').includes('participantes'));
  });

  test('actualizar conserva la cuenta si no se indica otra', () => {
    saved.save(draw('d1'), 'marca');
    saved.save(draw('d1', { winners: ['caro'] }));
    assert.equal(saved.get('d1').account, 'marca');
    assert.deepEqual(saved.get('d1').winners, ['caro']);
  });

  test('lista ordenada por fecha del sorteo, count, has, remove y clear', () => {
    saved.save(draw('d1'));
    saved.save(draw('d3'));
    saved.save(draw('d2'));
    assert.deepEqual(saved.list().map((d) => d.id), ['d3', 'd2', 'd1']);
    assert.equal(saved.count(), 3);
    assert.equal(saved.has('d2'), true);
    saved.remove('d2');
    assert.equal(saved.has('d2'), false);
    saved.clear();
    assert.equal(saved.count(), 0);
    assert.equal(saved.get('d1'), null);
  });

  test('máximo 100 copias: se descartan las guardadas hace más tiempo', async () => {
    for (let i = 0; i < 105; i++) {
      saved.save(draw(`d${i}`));
      await new Promise((r) => setImmediate(r));
    }
    assert.equal(saved.count(), 100);
    assert.equal(saved.has('d0'), false);
    assert.equal(saved.has('d104'), true);
  });

  test('si el almacenamiento se llena, descarta la copia más vieja y reintenta', () => {
    saved.save(draw('d1'));
    const one = localStorage.getItem('tb_saved_draws').length;
    localStorage.quota = one * 2.5;
    saved.save(draw('d2'));
    saved.save(draw('d3'));
    assert.equal(saved.has('d3'), true);
    assert.equal(saved.has('d1'), false);
  });

  test('si no entra ni una copia, informa false sin romper', () => {
    localStorage.quota = 10;
    assert.equal(saved.save(draw('d1')), false);
    assert.equal(saved.save({}), false, 'sin id');
  });

  test('datos corruptos o de otra versión se ignoran', () => {
    for (const raw of ['{no es json', '{"v":2,"draws":{"x":{}}}', '"texto"', 'null', '{"v":1,"draws":5}']) {
      localStorage.setItem('tb_saved_draws', raw);
      assert.equal(saved.count(), 0, raw);
      assert.deepEqual(saved.list(), []);
    }
  });

  test('una copia mínima (sin campos opcionales) no rompe', () => {
    saved.save({ id: 'x' });
    const c = saved.get('x');
    assert.deepEqual(c.winners, []);
    assert.equal(c.stats.participants, null);
    assert.equal(c.media.caption, null);
  });
});

describe('filtro de URLs del DOM (safeUrl)', () => {
  test('permite http(s), rutas relativas, anclas, blob y data:image', () => {
    for (const u of ['https://www.instagram.com/p/A/', 'http://x.example/', '/app', '#top', 'blob:http://x/1', 'data:image/png;base64,AAA']) {
      assert.notEqual(safeUrl(u), '#', u);
    }
  });

  test('bloquea esquemas peligrosos y basura', () => {
    for (const u of ['javascript:alert(1)', ' javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,<script>', 'vbscript:x', 'file:///etc/passwd', '', null, undefined, 'no es url']) {
      assert.equal(safeUrl(u), '#', String(u));
    }
  });
});
