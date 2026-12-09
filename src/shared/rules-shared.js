// Shared between the server and the browser (served at /shared/rules-shared.js).
// Keep this file free of Node-specific imports.

export const DEFAULT_RULES = Object.freeze({
  title: '',
  prize: '',
  winners: 1,
  alternates: 2,
  entryMode: 'user', // 'user' | 'comment' | 'mention'
  minMentions: 0,
  allowRepeatedMentions: false,
  maxEntriesPerUser: 0, // 0 = sin límite
  distinctMentions: true,
  excludeSelfMentions: true,
  excludeDuplicates: true,
  excludeOwner: true,
  includeReplies: false,
  excludedUsers: [],
  requiredWords: [],
  excludedWords: [],
  requiredHashtags: [],
  startAt: null, // ms epoch
  endAt: null,
  manualChecks: [],
});

export const LIMITS = Object.freeze({
  winners: [1, 100],
  alternates: [0, 50],
  minMentions: [0, 20],
  maxEntriesPerUser: [0, 1000],
});

export const REASONS = Object.freeze({
  reply: 'Es una respuesta a otro comentario',
  owner: 'Es la cuenta organizadora',
  excluded_user: 'Usuario excluido',
  too_early: 'Comentó antes del inicio',
  too_late: 'Comentó después del cierre',
  missing_word: 'Le falta una palabra requerida',
  forbidden_word: 'Contiene una palabra excluida',
  missing_hashtag: 'Le falta un hashtag requerido',
  duplicate: 'Comentario repetido',
  not_enough_mentions: 'Menciones insuficientes',
  no_mentions: 'Sin menciones válidas',
});

export const ENTRY_MODES = Object.freeze({
  user: 'Una participación por persona',
  comment: 'Una participación por comentario válido',
  mention: 'Una participación por cada mención válida',
});

const fmtDate = (ms) => new Date(ms).toLocaleString('es-AR', { dateStyle: 'medium', timeStyle: 'short' });
const list = (items, prefix = '') => items.map((i) => prefix + i).join(', ');

/** Human-readable list of the rules that were applied (Spanish). */
export function describeRules(r) {
  const out = [ENTRY_MODES[r.entryMode] || ENTRY_MODES.user];
  out.push(`${r.winners} ${r.winners === 1 ? 'ganador' : 'ganadores'} y ${r.alternates} ${r.alternates === 1 ? 'suplente' : 'suplentes'}`);
  if (r.minMentions > 0) {
    out.push(`Mínimo ${r.minMentions} ${r.minMentions === 1 ? 'mención' : 'menciones'} por comentario`);
    out.push(r.allowRepeatedMentions ? 'Se permiten menciones repetidas entre comentarios' : 'Cada persona mencionada cuenta una sola vez por participante');
  }
  if (r.maxEntriesPerUser > 0 && r.entryMode !== 'user') out.push(`Máximo ${r.maxEntriesPerUser} participaciones por persona`);
  if (r.distinctMentions && (r.minMentions > 0 || r.entryMode === 'mention')) out.push('Las menciones repetidas dentro de un comentario cuentan una vez');
  if (r.excludeSelfMentions) out.push('No cuentan las automenciones');
  if (r.excludeDuplicates) out.push('Se ignoran comentarios repetidos');
  if (r.excludeOwner) out.push('Se excluye a la cuenta organizadora');
  out.push(r.includeReplies ? 'Cuentan las respuestas a comentarios' : 'No cuentan las respuestas a comentarios');
  if (r.requiredWords.length) out.push(`Debe incluir: ${list(r.requiredWords, '“').replace(/, “/g, '”, “')}”`);
  if (r.excludedWords.length) out.push(`No puede incluir: ${list(r.excludedWords, '“').replace(/, “/g, '”, “')}”`);
  if (r.requiredHashtags.length) out.push(`Hashtags requeridos: ${list(r.requiredHashtags, '#')}`);
  if (r.excludedUsers.length) out.push(`${r.excludedUsers.length} ${r.excludedUsers.length === 1 ? 'usuario excluido' : 'usuarios excluidos'}`);
  if (r.startAt) out.push(`Comentarios desde ${fmtDate(r.startAt)}`);
  if (r.endAt) out.push(`Comentarios hasta ${fmtDate(r.endAt)}`);
  for (const c of r.manualChecks) out.push(`Verificación manual: ${c}`);
  return out;
}
