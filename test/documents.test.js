// What people actually read: rule summaries, the PDF certificate, the public result
// page and the verification script. Includes structural checks of the PDF file.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeRules, DEFAULT_RULES } from '../src/shared/rules-shared.js';
import { normalizeRules } from '../src/rules.js';
import { PdfDoc, certificatePdf } from '../src/pdf.js';
import * as pages from '../src/pages.js';
import { hashRules, hashEntries, hashRecord, runDraw, hashEvent } from '../src/engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('resumen de reglas (describeRules)', () => {
  test('reglas por defecto', () => {
    assert.deepEqual(describeRules(normalizeRules({})), [
      'Una participación por persona',
      '1 ganador y 2 suplentes',
      'No cuentan las automenciones',
      'Se ignoran comentarios repetidos',
      'Se excluye a la cuenta organizadora',
      'No cuentan las respuestas a comentarios',
    ]);
  });

  test('todas las opciones, con singulares y plurales', () => {
    const out = describeRules(normalizeRules({
      winners: 3, alternates: 1, entryMode: 'mention', minMentions: 1, allowRepeatedMentions: true, maxEntriesPerUser: 5,
      excludeSelfMentions: false, excludeDuplicates: false, excludeOwner: false, includeReplies: true,
      requiredWords: ['quiero', 'ganar'], excludedWords: ['spam'], requiredHashtags: ['sorteo', 'yoquiero'], excludedUsers: ['ana'],
      startAt: Date.UTC(2026, 0, 1), endAt: Date.UTC(2026, 0, 2), manualChecks: ['Seguir a @marca'],
    }));
    const expected = [
      'Una participación por cada mención válida', '3 ganadores y 1 suplente', 'Mínimo 1 mención por comentario',
      'Se permiten menciones repetidas entre comentarios', 'Máximo 5 participaciones por persona',
      'Las menciones repetidas dentro de un comentario cuentan una vez', 'Cuentan las respuestas a comentarios',
      'Debe incluir: “quiero”, “ganar”', 'No puede incluir: “spam”', 'Hashtags requeridos: #sorteo, #yoquiero', '1 usuario excluido',
      'Verificación manual: Seguir a @marca',
    ];
    for (const e of expected) assert.ok(out.includes(e), `falta “${e}” en ${JSON.stringify(out, null, 1)}`);
    assert.ok(out.some((l) => l.startsWith('Comentarios desde ')));
    assert.ok(out.some((l) => l.startsWith('Comentarios hasta ')));
    assert.ok(!out.includes('No cuentan las automenciones'));
  });

  test('el máximo por persona no se menciona en modo "por persona" (no aplica)', () => {
    assert.ok(!describeRules(normalizeRules({ maxEntriesPerUser: 3 })).some((l) => l.startsWith('Máximo')));
    assert.ok(describeRules(normalizeRules({ minMentions: 2 })).includes('Cada persona mencionada cuenta una sola vez por participante'));
    assert.ok(describeRules(normalizeRules({ excludedUsers: ['a', 'b'] })).includes('2 usuarios excluidos'));
  });

  test('un modo desconocido cae en "por persona" sin romperse', () => {
    assert.equal(describeRules({ ...DEFAULT_RULES, entryMode: '???' })[0], 'Una participación por persona');
  });
});

/** Minimal PDF reader: checks that every xref offset points to its object and returns the text. */
function inspectPdf(buf) {
  const s = buf.toString('latin1');
  assert.ok(s.startsWith('%PDF-1.4\n'));
  assert.ok(s.endsWith('%%EOF\n'));
  const startxref = Number(s.match(/startxref\n(\d+)\n%%EOF\n$/)[1]);
  assert.equal(s.slice(startxref, startxref + 4), 'xref');
  const [, count] = s.slice(startxref).match(/^xref\n0 (\d+)\n/);
  const offsets = [...s.slice(startxref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  assert.equal(offsets.length, Number(count) - 1);
  offsets.forEach((o, i) => assert.equal(s.slice(o, o + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`, `offset del objeto ${i + 1}`));
  for (const m of s.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) {
    const start = m.index + m[0].length;
    assert.equal(s.slice(start + Number(m[1]), start + Number(m[1]) + 10), '\nendstream', 'largo del stream');
  }
  const pagesCount = Number(s.match(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/)[1]);
  const text = [...s.matchAll(/\((.*?)(?<!\\)\) Tj/g)].map((m) => m[1].replace(/\\([()\\])/g, '$1')).join('\n');
  return { pages: pagesCount, text };
}

function drawView(over = {}) {
  const rules = normalizeRules({ winners: 2, alternates: 1, title: 'Sorteo (aniversario) \\ 2026', prize: 'Kit matero — 50€ 🎁', manualChecks: ['Seguir a @marca'] });
  return {
    id: 'ABCD-EFGH-JKLM-NPQR', mode: 'final', isDemo: false, isPublic: true, createdAt: Date.UTC(2026, 11, 1, 15, 30),
    media: { id: 'm1', permalink: 'https://www.instagram.com/p/AAA/', caption: 'x' }, title: rules.title, prize: rules.prize,
    rulesSummary: describeRules(rules), manualChecks: rules.manualChecks,
    stats: { comments: 1234, uniqueUsers: 600, participants: 500, totalEntries: 500 },
    winners: ['ana.p', 'beto_1'], alternates: ['caro'], original: { winners: ['ana.p', 'beto_1'], alternates: ['caro'] }, disqualified: [],
    integrity: { seed: 'a'.repeat(64), rulesHash: 'b'.repeat(64), entriesHash: 'c'.repeat(64), recordHash: 'd'.repeat(64), lastEventHash: null },
    finalDrawsForMedia: 1, publicUrl: 'https://t.example/r/ABCD-EFGH-JKLM-NPQR',
    ...over,
  };
}

describe('certificado PDF', () => {
  test('estructura válida (xref, streams) y contenido principal', () => {
    const { pages: n, text } = inspectPdf(certificatePdf(drawView(), 'https://t.example'));
    assert.equal(n, 1);
    for (const t of ['Certificado de sorteo', 'SORTEO DEFINITIVO', 'Sorteo (aniversario) \\ 2026', 'Identificador: ABCD-EFGH-JKLM-NPQR', '1. @ana.p', '2. @beto_1',
      'Suplentes (en orden)', '1. @caro', 'Resultado público: https://t.example/r/ABCD-EFGH-JKLM-NPQR', 'a'.repeat(64), 'd'.repeat(64), 'Generado por Tómbola · https://t.example']) {
      assert.ok(text.includes(t), `falta “${t}”`);
    }
    assert.ok(text.includes('Premio: Kit matero \x97 50\x80 ?'), 'raya y euro en WinAnsi, emoji reemplazado por "?"');
    assert.ok(text.includes('Fecha: 1 de diciembre de 2026'), text.match(/Fecha: .*/)?.[0]);
  });

  test('marca de demo y de prueba', () => {
    assert.ok(inspectPdf(certificatePdf(drawView({ isDemo: true }), 'x')).text.includes('DEMOSTRACIÓN · DATOS FICTICIOS'));
    assert.ok(inspectPdf(certificatePdf(drawView({ mode: 'test' }), 'x')).text.includes('SORTEO DE PRUEBA · NO DEFINITIVO'));
  });

  test('descalificaciones, vacantes y último cambio', () => {
    const { text } = inspectPdf(certificatePdf(drawView({
      winners: ['caro', null], alternates: [],
      disqualified: [
        { username: 'ana.p', role: 'winner', promoted: 'caro', reason: 'No sigue la cuenta', at: Date.UTC(2026, 11, 2) },
        { username: 'beto_1', role: 'winner', promoted: null, reason: '', at: Date.UTC(2026, 11, 3) },
      ],
      integrity: { ...drawView().integrity, lastEventHash: 'e'.repeat(64) },
    }), 'x'));
    assert.ok(text.includes('2. (vacante: sin suplentes disponibles)'));
    assert.ok(text.includes('Cambios posteriores al sorteo'));
    assert.ok(text.includes('No sigue la cuenta. Lo reemplaza @caro.'));
    assert.ok(text.includes('no cumplió una condición.'));
    assert.ok(text.includes('Resultado original: @ana.p, @beto_1'));
    assert.ok(text.includes('e'.repeat(64)));
  });

  test('100 ganadores y 50 suplentes: varias páginas, sin texto fuera de la hoja', () => {
    const many = Array.from({ length: 100 }, (_, i) => `ganador_${i}`);
    const buf = certificatePdf(drawView({ winners: many, alternates: many.slice(0, 50).map((u) => `s_${u}`) }), 'x');
    const { pages: n, text } = inspectPdf(buf);
    assert.ok(n >= 4, `${n} páginas`);
    assert.ok(text.includes('100. @ganador_99'));
    for (const m of buf.toString('latin1').matchAll(/ (-?[\d.]+) (-?[\d.]+) Td/g)) {
      assert.ok(Number(m[2]) >= 40 && Number(m[2]) <= 842, `texto en y=${m[2]}`);
    }
  });

  test('textos largos sin espacios se cortan dentro del margen', () => {
    const doc = new PdfDoc();
    const lines = doc.wrap('x'.repeat(500), 11, 'regular');
    assert.ok(lines.length > 1);
    assert.ok(lines.every((l) => l.length <= Math.floor((595 - 100) / (11 * 0.5))));
    assert.deepEqual(doc.wrap('a\nb', 11, 'regular'), ['a', 'b']);
  });
});

describe('página pública del resultado', () => {
  test('muestra ganadores, totales y enlace a Instagram; escapa todo', () => {
    const html = pages.publicResultPage(drawView({ title: '<script>alert(1)</script>', prize: '"><img src=x>' }));
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(!html.includes('<script>alert(1)'));
    assert.ok(!html.includes('"><img src=x>'));
    assert.ok(html.includes('<strong>@ana.p</strong>'));
    assert.ok(html.includes('Suplentes: @caro'));
    assert.ok(html.includes('href="https://www.instagram.com/p/AAA/"'));
    assert.match(html, /<dd>500<\/dd>/);
    assert.match(html, /<dd>1\.234<\/dd>/, 'números con formato es-AR');
  });

  test('no enlaza permalinks que no sean de instagram.com ni los de la demo', () => {
    for (const permalink of ['javascript:alert(1)', 'https://evil.example/p/A/', 'https://instagram.com.evil.example/p/A/']) {
      assert.ok(!pages.publicResultPage(drawView({ media: { permalink } })).includes('Ver publicación original'), permalink);
    }
    assert.ok(!pages.publicResultPage(drawView({ isDemo: true })).includes('Ver publicación original'));
    assert.ok(pages.publicResultPage(drawView({ isDemo: true })).includes('Demostración · datos ficticios'));
  });

  test('reemplazos y vacantes; un único ganador en singular', () => {
    const html = pages.publicResultPage(drawView({
      winners: ['caro', null], alternates: [],
      disqualified: [{ username: 'ana.p', role: 'winner', promoted: 'caro', at: 0 }, { username: 'beto_1', role: 'winner', promoted: null, at: 0 }, { username: 'zz', role: 'alternate', at: 0 }],
    }));
    assert.ok(html.includes('<strong>Vacante</strong>'));
    assert.ok(html.includes('@ana.p fue reemplazado por <strong>@caro</strong>'));
    assert.ok(html.includes('@beto_1 fue reemplazado por no cumplir'));
    assert.ok(!html.includes('@zz'), 'los cambios de suplentes no se publican');
    assert.ok(pages.publicResultPage(drawView({ winners: ['ana.p'] })).includes('<h2>Ganador</h2>'));
  });

  test('título por defecto y etiqueta og con los ganadores', () => {
    const html = pages.publicResultPage(drawView({ title: '' }));
    assert.ok(html.includes('<h1>Resultado del sorteo</h1>'));
    assert.ok(html.includes('<meta property="og:title" content="Resultado del sorteo: @ana.p, @beto_1">'));
  });

  test('esc y html`` escapan los cinco caracteres peligrosos y aplanan listas', () => {
    assert.equal(pages.esc(`<a href="x" onclick='y'>&</a>`), '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
    assert.equal(pages.esc(null), '');
    assert.equal(pages.html`<p>${['<b>', pages.html`<i>${'&'}</i>`]}</p>`.toString(), '<p>&lt;b&gt;<i>&amp;</i></p>');
  });

  test('páginas legales con y sin datos del operador', () => {
    const cfg = { contactEmail: '', operatorName: '', retention: { commentsHours: 48, drawDays: 365, demoHours: 24, sessionDays: 30 }, instagram: { scopes: ['a', 'b'] }, ephemeralStorage: false };
    const anon = pages.privacyPage(cfg);
    assert.ok(anon.includes('quien opera esta instancia de Tómbola'));
    assert.ok(anon.includes('se borran automáticamente 48 horas'));
    const named = pages.privacyPage({ ...cfg, contactEmail: 'yo@x.com', operatorName: 'Ana <Org>' });
    assert.ok(named.includes('<a href="mailto:yo@x.com">yo@x.com</a>'));
    assert.ok(named.includes('Ana &lt;Org&gt;'));
    assert.ok(pages.deletionPage({ contactEmail: 'yo@x.com' }).includes('mailto:yo@x.com'));
    assert.ok(pages.deletionPage({}).includes('el contacto de quien opera este sitio'));
    assert.ok(pages.termsPage().includes('PolyForm Noncommercial'));
    assert.ok(pages.deletionStatusPage('X', { completed_at: Date.UTC(2026, 0, 1) }).includes('Datos eliminados'));
  });
});

describe('script de verificación (npm run verify)', () => {
  const run = (file) => new Promise((resolve) => {
    execFile(process.execPath, [path.join(ROOT, 'scripts/verify-draw.js'), ...(file ? [file] : [])], (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr }));
  });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tombola-verify-'));
  const write = (name, obj) => { const f = path.join(tmp, name); fs.writeFileSync(f, JSON.stringify(obj)); return f; };

  const rules = normalizeRules({ winners: 1, alternates: 1 });
  const entries = [['ana', 1], ['beto', 2], ['caro', 1]];
  const seed = 'ab'.repeat(32);
  const base = { format: 'tombola-proof/1', engineVersion: 1, id: 'X', createdAt: 1, mode: 'final', isDemo: false, mediaId: 'm', rules, rulesHash: hashRules(rules), entries, entriesHash: hashEntries(entries), seed, ...runDraw(entries, rules, seed) };
  base.recordHash = hashRecord(base);
  const ev = { type: 'disqualify', payload: { username: base.winners[0], role: 'winner', promoted: base.alternates[0], reason: 'x' }, createdAt: 2 };
  base.events = [{ seq: 1, ...ev, prevHash: base.recordHash, hash: hashEvent(base.recordHash, ev) }];

  test('archivo íntegro → código 0 y resumen', async () => {
    const r = await run(write('ok.json', base));
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /Sorteo X · 3 participantes · 4 oportunidades/);
    assert.match(r.stdout, /✓ Verificado: hashes correctos, resultado reproducible y 1 cambio\(s\) posteriores íntegros/);
  });

  test('archivo alterado → código 1 y lista de problemas', async () => {
    const r = await run(write('bad.json', { ...base, winners: ['intruso'] }));
    assert.equal(r.code, 1);
    assert.match(r.stderr, /La verificación FALLÓ/);
    assert.match(r.stderr, /no se reproducen/);
  });

  test('sin argumento, formato o versión desconocidos → código 2', async () => {
    assert.equal((await run()).code, 2);
    assert.equal((await run(write('fmt.json', { ...base, format: 'otro' }))).code, 2);
    assert.equal((await run(write('ver.json', { ...base, engineVersion: 99 }))).code, 2);
  });
});
