// CSV with protection against formula injection in spreadsheet apps.
const cell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

export function toCsv(rows) {
  return new Blob([`﻿${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' });
}

export function participantsCsv(result, reasons) {
  const rows = [['usuario', 'estado', 'oportunidades', 'comentarios_validos', 'motivos_de_exclusion']];
  for (const p of result.participants) rows.push([p.username, 'participa', p.tickets, p.validComments, '']);
  for (const p of result.excludedParticipants) rows.push([p.username, 'excluido', 0, 0, p.reasons.map((r) => reasons[r] || r).join(' | ')]);
  return toCsv(rows);
}
