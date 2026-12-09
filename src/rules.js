import { DEFAULT_RULES, LIMITS } from './shared/rules-shared.js';

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
    this.expose = true;
  }
}

const USERNAME_RE = /^[a-z0-9._]{1,30}$/;

function int(value, [min, max], label) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new ValidationError(`${label} debe ser un número entre ${min} y ${max}.`);
  return n;
}

function bool(value, label) {
  if (typeof value !== 'boolean') throw new ValidationError(`${label} debe ser verdadero o falso.`);
  return value;
}

function text(value, max, label) {
  if (value == null) return '';
  if (typeof value !== 'string') throw new ValidationError(`${label} no es válido.`);
  const t = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (t.length > max) throw new ValidationError(`${label} puede tener hasta ${max} caracteres.`);
  return t;
}

function stringList(value, { max = 200, maxLen = 100, label, map = (s) => s, validate }) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > max) throw new ValidationError(`${label}: lista no válida (máximo ${max}).`);
  const out = [];
  for (const raw of value) {
    const item = map(text(raw, maxLen, label));
    if (!item) continue;
    if (validate && !validate(item)) throw new ValidationError(`${label}: “${item}” no es válido.`);
    if (!out.includes(item)) out.push(item);
  }
  return out;
}

function timestamp(value, label) {
  if (value == null || value === '') return null;
  const ms = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms) || ms < 0 || ms > 8.64e15) throw new ValidationError(`${label} no es una fecha válida.`);
  return Math.trunc(ms);
}

export const normalizeUsername = (s) => String(s).trim().replace(/^@+/, '').toLowerCase();
export const normalizeWord = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Validates untrusted rule input and returns a complete, normalized rules object. */
export function normalizeRules(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ValidationError('Configuración no válida.');
  const r = { ...DEFAULT_RULES, ...input };
  const rules = {
    title: text(r.title, 80, 'El nombre del sorteo'),
    prize: text(r.prize, 120, 'El premio'),
    winners: int(r.winners, LIMITS.winners, 'La cantidad de ganadores'),
    alternates: int(r.alternates, LIMITS.alternates, 'La cantidad de suplentes'),
    entryMode: ['user', 'comment', 'mention'].includes(r.entryMode) ? r.entryMode : (() => { throw new ValidationError('Modo de participación no válido.'); })(),
    minMentions: int(r.minMentions, LIMITS.minMentions, 'Las menciones mínimas'),
    allowRepeatedMentions: bool(r.allowRepeatedMentions, 'Menciones repetidas'),
    maxEntriesPerUser: int(r.maxEntriesPerUser, LIMITS.maxEntriesPerUser, 'El máximo de participaciones'),
    distinctMentions: bool(r.distinctMentions, 'Menciones diferentes'),
    excludeSelfMentions: bool(r.excludeSelfMentions, 'Excluir automenciones'),
    excludeDuplicates: bool(r.excludeDuplicates, 'Excluir duplicados'),
    excludeOwner: bool(r.excludeOwner, 'Excluir organizador'),
    includeReplies: bool(r.includeReplies, 'Incluir respuestas'),
    excludedUsers: stringList(r.excludedUsers, { max: 1000, maxLen: 31, label: 'Usuarios excluidos', map: normalizeUsername, validate: (u) => USERNAME_RE.test(u) }),
    requiredWords: stringList(r.requiredWords, { max: 20, label: 'Palabras requeridas', map: normalizeWord }),
    excludedWords: stringList(r.excludedWords, { max: 100, label: 'Palabras excluidas', map: normalizeWord }),
    requiredHashtags: stringList(r.requiredHashtags, { max: 20, label: 'Hashtags', map: (s) => normalizeWord(s.replace(/^#+/, '')), validate: (h) => /^[\p{L}\p{N}_]+$/u.test(h) }),
    startAt: timestamp(r.startAt, 'La fecha de inicio'),
    endAt: timestamp(r.endAt, 'La fecha límite'),
    manualChecks: stringList(r.manualChecks, { max: 10, maxLen: 120, label: 'Condiciones manuales' }),
  };
  if (rules.startAt && rules.endAt && rules.startAt > rules.endAt) throw new ValidationError('La fecha de inicio es posterior a la fecha límite.');
  return rules;
}
