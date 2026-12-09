// Minimal PDF writer (standard Type1 fonts, WinAnsi) for the draw certificate.
// Enough for text, rectangles and multiple pages without any dependency.

const WINANSI = { '€': 0x80, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99 };

function encodeText(str) {
  let out = '';
  for (const ch of String(str)) {
    let code = WINANSI[ch] ?? ch.codePointAt(0);
    if (code > 255 || (code < 32 && code !== 9)) code = 63; // '?'
    const c = String.fromCharCode(code);
    out += c === '(' || c === ')' || c === '\\' ? `\\${c}` : c;
  }
  return out;
}

const hex = (color) => color.match(/[0-9a-f]{2}/gi).map((h) => (parseInt(h, 16) / 255).toFixed(3)).join(' ');
const FONTS = { regular: 'F1', bold: 'F2', mono: 'F3' };
const WIDTH = { regular: 0.5, bold: 0.55, mono: 0.6 }; // average glyph width in em, for wrapping

export class PdfDoc {
  constructor() {
    this.pages = [];
    this.W = 595;
    this.H = 842;
    this.margin = 50;
    this.addPage();
  }

  addPage() {
    this.ops = [];
    this.pages.push(this.ops);
    this.y = this.H - this.margin;
  }

  rect(x, y, w, h, color) {
    this.ops.push(`${hex(color)} rg ${x} ${y} ${w} ${h} re f`);
  }

  text(x, y, str, { font = 'regular', size = 11, color = '#1D1B26' } = {}) {
    this.ops.push(`BT /${FONTS[font]} ${size} Tf ${hex(color)} rg ${x} ${y} Td (${encodeText(str)}) Tj ET`);
  }

  wrap(str, size, font, width = this.W - this.margin * 2) {
    const max = Math.max(10, Math.floor(width / (size * WIDTH[font])));
    const lines = [];
    for (const para of String(str).split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/)) {
        const chunks = word.length > max ? word.match(new RegExp(`.{1,${max}}`, 'g')) : [word];
        for (const w of chunks) {
          if ((line ? `${line} ${w}` : w).length > max) { lines.push(line); line = w; } else line = line ? `${line} ${w}` : w;
        }
      }
      lines.push(line);
    }
    return lines;
  }

  /** Flowing paragraph at the cursor, with automatic page breaks. */
  para(str, { size = 11, font = 'regular', color, gap = 4, indent = 0 } = {}) {
    for (const line of this.wrap(str, size, font, this.W - this.margin * 2 - indent)) {
      if (this.y < this.margin + size) this.addPage();
      this.y -= size * 1.35;
      this.text(this.margin + indent, this.y, line, { size, font, color });
    }
    this.y -= gap;
  }

  space(h) { this.y -= h; }

  toBuffer() {
    const objs = [];
    const add = (s) => objs.push(s) && objs.length;
    add('<< /Type /Catalog /Pages 2 0 R >>');
    add('PAGES');
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const f3 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>');
    const kids = [];
    for (const ops of this.pages) {
      const content = ops.join('\n');
      const c = add(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`);
      kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${this.W} ${this.H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R /F3 ${f3} 0 R >> >> /Contents ${c} 0 R >>`));
    }
    objs[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
    let out = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
    const offsets = [];
    objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = Buffer.byteLength(out, 'latin1');
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(out, 'latin1');
  }
}

const fmt = (ms) => new Date(ms).toLocaleString('es-AR', { dateStyle: 'long', timeStyle: 'medium', timeZone: 'UTC' }) + ' (UTC)';

/** Builds the certificate from a draw view (organizer view). */
export function certificatePdf(d, baseUrl) {
  const doc = new PdfDoc();
  const ink = '#1D1B26';
  const muted = '#6B6577';
  doc.rect(0, doc.H - 110, doc.W, 110, '#FF5B2E');
  doc.text(doc.margin, doc.H - 58, 'Tómbola', { font: 'bold', size: 28, color: '#FFFFFF' });
  doc.text(doc.margin, doc.H - 84, 'Certificado de sorteo', { size: 14, color: '#FFFFFF' });
  const tag = d.isDemo ? 'DEMOSTRACIÓN · DATOS FICTICIOS' : d.mode === 'test' ? 'SORTEO DE PRUEBA · NO DEFINITIVO' : 'SORTEO DEFINITIVO';
  doc.text(doc.W - doc.margin - tag.length * 5.6, doc.H - 58, tag, { font: 'bold', size: 10, color: '#FFFFFF' });
  doc.y = doc.H - 140;

  if (d.title) doc.para(d.title, { size: 18, font: 'bold' });
  if (d.prize) doc.para(`Premio: ${d.prize}`, { size: 12 });
  doc.para(`Identificador: ${d.id}`, { font: 'bold' , gap: 0 });
  doc.para(`Fecha: ${fmt(d.createdAt)}`, { gap: 0 });
  if (d.media.permalink) doc.para(`Publicación: ${d.media.permalink}`, { gap: 0 });
  if (d.publicUrl) doc.para(`Resultado público: ${d.publicUrl}`, { gap: 0 });
  doc.space(10);

  doc.para(d.winners.length === 1 ? 'Ganador' : 'Ganadores', { size: 14, font: 'bold' });
  d.winners.forEach((w, i) => doc.para(`${i + 1}. ${w ? `@${w}` : '(vacante: sin suplentes disponibles)'}`, { size: 13, gap: 0, indent: 10 }));
  doc.space(8);
  if (d.alternates.length) {
    doc.para('Suplentes (en orden)', { size: 12, font: 'bold' });
    d.alternates.forEach((a, i) => doc.para(`${i + 1}. @${a}`, { gap: 0, indent: 10 }));
    doc.space(8);
  }
  if (d.disqualified.length) {
    doc.para('Cambios posteriores al sorteo', { size: 12, font: 'bold' });
    for (const x of d.disqualified) {
      doc.para(`@${x.username} (${x.role === 'winner' ? 'ganador' : 'suplente'}) fue descalificado el ${fmt(x.at)}: ${x.reason || 'no cumplió una condición'}.${x.promoted ? ` Lo reemplaza @${x.promoted}.` : ''}`, { gap: 2, indent: 10 });
    }
    doc.para(`Resultado original: ${d.original.winners.map((w) => `@${w}`).join(', ')}`, { color: muted, indent: 10 });
  }

  doc.para('Participación', { size: 12, font: 'bold' });
  doc.para(`${d.stats.comments} comentarios importados · ${d.stats.uniqueUsers} usuarios únicos · ${d.stats.participants} participantes válidos · ${d.stats.totalEntries} oportunidades en total`, { indent: 10 });
  doc.para('Reglas aplicadas', { size: 12, font: 'bold' });
  for (const r of d.rulesSummary) doc.para(`• ${r}`, { gap: 0, indent: 10 });
  doc.space(6);
  if (d.manualChecks.length) {
    doc.para('Las condiciones de verificación manual no se comprueban automáticamente: la API de Instagram no permite saber quién sigue a una cuenta o dio "me gusta". Son responsabilidad del organizador.', { size: 9, color: muted });
  }

  doc.space(6);
  doc.para('Datos de integridad', { size: 12, font: 'bold' });
  const mono = (label, value) => { doc.para(label, { size: 9, color: muted, gap: 0 }); doc.para(value, { font: 'mono', size: 8, gap: 2 }); };
  mono('Semilla aleatoria (256 bits, generador criptográfico)', d.integrity.seed);
  mono('SHA-256 de las reglas', d.integrity.rulesHash);
  mono('SHA-256 de la lista congelada de participantes', d.integrity.entriesHash);
  mono('SHA-256 del registro del sorteo', d.integrity.recordHash);
  if (d.integrity.lastEventHash) mono('SHA-256 del último cambio registrado', d.integrity.lastEventHash);
  doc.space(4);
  doc.para('Con la semilla y la lista de participantes (archivo de verificación) cualquiera puede recalcular los ganadores y comprobar estos hashes. Los hashes prueban que el registro no se modificó después de guardarse; no prueban por sí solos que el organizador no haya repetido el sorteo. Por eso la página pública informa cuántos sorteos definitivos se hicieron sobre la misma publicación.', { size: 8.5, color: muted });
  doc.para(`Generado por Tómbola · ${baseUrl}`, { size: 8.5, color: muted });
  return doc.toBuffer();
}
