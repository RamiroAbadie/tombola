import crypto from 'node:crypto';
import { tx } from './db.js';
import { evaluate } from './eligibility.js';
import { normalizeRules, normalizeUsername, ValidationError } from './rules.js';
import { ENGINE_VERSION, canonicalEntries, hashEntries, hashRules, newSeed, runDraw, hashRecord, hashEvent } from './engine.js';
import { describeRules } from './shared/rules-shared.js';

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
    this.expose = true;
  }
}

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
/** Human-friendly unguessable id, e.g. 7HQ4-K2MD-9XRT-B3WA (80 bits). */
export function newDrawId() {
  const bytes = crypto.randomBytes(16);
  let s = '';
  for (let i = 0; i < 16; i++) s += ALPHABET[bytes[i] % 32];
  return s.match(/.{4}/g).join('-');
}

export function loadComments(db, imp) {
  return db.prepare('SELECT comment_id AS id, parent_id AS parentId, username, text, ts FROM comments WHERE import_id = ? AND generation = ?')
    .all(imp.id, imp.generation);
}

export function getOwnedImport(db, accountId, importId) {
  const imp = db.prepare('SELECT * FROM imports WHERE id = ? AND account_id = ?').get(String(importId), accountId);
  if (!imp) throw new HttpError(404, 'No encontramos esa importación.');
  return imp;
}

/** Eligibility preview for the current import snapshot. */
export function preview(db, account, importId, rulesInput) {
  const imp = getOwnedImport(db, account.id, importId);
  const rules = normalizeRules(rulesInput);
  const ev = evaluate(loadComments(db, imp), rules, { ownerUsername: account.username });
  return { ...ev, entriesHash: hashEntries(canonicalEntries(ev.participants)), importStatus: imp.status };
}

export function createDraw(db, account, body) {
  const key = String(body?.idempotencyKey || '');
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(key)) throw new ValidationError('Falta un identificador de solicitud válido.');
  const mode = body?.mode === 'final' ? 'final' : body?.mode === 'test' ? 'test' : null;
  if (!mode) throw new ValidationError('Indicá si es un sorteo de prueba o definitivo.');
  const rules = normalizeRules(body?.rules);

  // node:sqlite is synchronous: the whole check-and-insert runs inside one
  // IMMEDIATE transaction, and the UNIQUE(account_id, idempotency_key)
  // constraint makes repeated or concurrent submissions return the same draw.
  return tx(db, () => {
    const existing = db.prepare('SELECT id FROM draws WHERE account_id = ? AND idempotency_key = ?').get(account.id, key);
    if (existing) return { id: existing.id, reused: true };

    const imp = getOwnedImport(db, account.id, body.importId);
    if (imp.status === 'running') throw new HttpError(409, 'Esperá a que termine la importación de comentarios.', 'import_running');
    if (mode === 'final' && imp.status !== 'complete') {
      throw new HttpError(409, 'La importación no está completa. Reintentala antes de hacer el sorteo definitivo.', 'import_incomplete');
    }

    const ev = evaluate(loadComments(db, imp), rules, { ownerUsername: account.username });
    const entries = canonicalEntries(ev.participants);
    if (!entries.length) throw new HttpError(422, 'No hay participantes válidos con estas condiciones.', 'no_participants');
    const entriesHash = hashEntries(entries);
    if (body.expectedEntriesHash && body.expectedEntriesHash !== entriesHash) {
      throw new HttpError(409, 'La lista de participantes cambió desde la vista previa. Revisala y volvé a confirmar.', 'entries_changed');
    }

    const seed = newSeed();
    const { winners, alternates } = runDraw(entries, rules, seed);
    const record = {
      engineVersion: ENGINE_VERSION,
      id: newDrawId(),
      createdAt: Date.now(),
      mode,
      isDemo: account.kind === 'demo',
      mediaId: imp.media_id,
      rulesHash: hashRules(rules),
      entriesHash,
      seed,
      winners,
      alternates,
    };
    record.recordHash = hashRecord(record);

    db.prepare(`INSERT INTO draws (id, account_id, idempotency_key, media_id, media_json, mode, is_demo, rules_json, rules_hash,
      entries_json, entries_hash, stats_json, seed, winners_json, alternates_json, engine_version, record_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      record.id, account.id, key, imp.media_id, imp.media_json, mode, record.isDemo ? 1 : 0, JSON.stringify(rules), record.rulesHash,
      JSON.stringify(entries), entriesHash, JSON.stringify({ ...ev.stats, importStatus: imp.status }), seed,
      JSON.stringify(winners), JSON.stringify(alternates), ENGINE_VERSION, record.recordHash, record.createdAt,
    );
    return { id: record.id, reused: false };
  });
}

function getEvents(db, drawId) {
  return db.prepare('SELECT id, type, payload_json, created_at, prev_hash, hash FROM draw_events WHERE draw_id = ? ORDER BY id').all(drawId)
    .map((e, i) => ({ seq: i + 1, type: e.type, payload: JSON.parse(e.payload_json), createdAt: e.created_at, prevHash: e.prev_hash, hash: e.hash }));
}

/** Current winners/alternates: original result + append-only events replayed in order. */
export function currentState(row, events) {
  const winners = JSON.parse(row.winners_json);
  const alternates = JSON.parse(row.alternates_json);
  const disqualified = [];
  for (const ev of events) {
    if (ev.type !== 'disqualify') continue;
    const { username, role, promoted, reason } = ev.payload;
    if (role === 'winner') {
      const i = winners.indexOf(username);
      if (i >= 0) winners[i] = promoted || null;
      if (promoted) alternates.splice(alternates.indexOf(promoted), 1);
    } else {
      alternates.splice(alternates.indexOf(username), 1);
    }
    disqualified.push({ username, role, promoted, reason, at: ev.createdAt });
  }
  return { winners, alternates, disqualified };
}

export function getOwnedDrawRow(db, accountId, id) {
  const row = db.prepare('SELECT * FROM draws WHERE id = ? AND account_id = ?').get(String(id), accountId);
  if (!row) throw new HttpError(404, 'No encontramos ese sorteo.');
  return row;
}

export function finalDrawsForMedia(db, row) {
  return db.prepare(`SELECT COUNT(*) AS n FROM draws WHERE account_id = ? AND media_id = ? AND mode = 'final'`).get(row.account_id, row.media_id).n;
}

/** Everything about a draw. `includePrivate` adds data only the organizer may see. */
export function drawView(db, row, { includePrivate = false, baseUrl = '' } = {}) {
  const events = getEvents(db, row.id);
  const rules = JSON.parse(row.rules_json);
  const state = currentState(row, events);
  const media = JSON.parse(row.media_json);
  const view = {
    id: row.id,
    mode: row.mode,
    isDemo: Boolean(row.is_demo),
    isPublic: Boolean(row.is_public),
    createdAt: row.created_at,
    media: { id: media.id, type: media.type, permalink: media.permalink, timestamp: media.timestamp, caption: media.caption, thumbnail: includePrivate ? media.thumbnail : null },
    title: rules.title,
    prize: rules.prize,
    rulesSummary: describeRules(rules),
    manualChecks: rules.manualChecks,
    stats: JSON.parse(row.stats_json),
    winners: state.winners,
    alternates: state.alternates,
    original: { winners: JSON.parse(row.winners_json), alternates: JSON.parse(row.alternates_json) },
    disqualified: state.disqualified.map((d) => (includePrivate ? d : { username: d.username, role: d.role, promoted: d.promoted, at: d.at })),
    integrity: { engineVersion: row.engine_version, seed: row.seed, rulesHash: row.rules_hash, entriesHash: row.entries_hash, recordHash: row.record_hash, lastEventHash: events.at(-1)?.hash || null },
    finalDrawsForMedia: finalDrawsForMedia(db, row),
    publicUrl: row.is_public ? `${baseUrl}/r/${row.id}` : null,
  };
  if (includePrivate) {
    const entries = JSON.parse(row.entries_json);
    view.rules = rules;
    view.events = events;
    // Cosmetic only: names that scroll during the animation. Never used to choose.
    view.animationNames = entries.map((e) => e[0]).sort(() => Math.random() - 0.5).slice(0, 120);
  }
  return view;
}

export function proof(db, row) {
  const events = getEvents(db, row.id);
  return {
    format: 'tombola-proof/1',
    engineVersion: row.engine_version,
    id: row.id,
    createdAt: row.created_at,
    mode: row.mode,
    isDemo: Boolean(row.is_demo),
    mediaId: row.media_id,
    rules: JSON.parse(row.rules_json),
    rulesHash: row.rules_hash,
    entries: JSON.parse(row.entries_json),
    entriesHash: row.entries_hash,
    seed: row.seed,
    winners: JSON.parse(row.winners_json),
    alternates: JSON.parse(row.alternates_json),
    recordHash: row.record_hash,
    events,
  };
}

/** Disqualifies a winner (promoting the next alternate) or an alternate. Append-only. */
export function disqualify(db, account, drawId, body) {
  const username = normalizeUsername(body?.username || '');
  const reason = String(body?.reason || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200) || 'No cumplió una condición verificada manualmente';
  return tx(db, () => {
    const row = getOwnedDrawRow(db, account.id, drawId);
    const events = getEvents(db, row.id);
    const state = currentState(row, events);
    let role;
    let promoted = null;
    if (state.winners.includes(username)) {
      role = 'winner';
      promoted = state.alternates[0] || null;
    } else if (state.alternates.includes(username)) {
      role = 'alternate';
    } else {
      throw new HttpError(409, 'Esa persona no es ganadora ni suplente vigente de este sorteo.');
    }
    const event = { type: 'disqualify', payload: { username, role, promoted, reason }, createdAt: Date.now() };
    const prevHash = events.at(-1)?.hash || row.record_hash;
    db.prepare('INSERT INTO draw_events (draw_id, type, payload_json, created_at, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?)')
      .run(row.id, event.type, JSON.stringify(event.payload), event.createdAt, prevHash, hashEvent(prevHash, event));
    return { promoted };
  });
}

export function setPublic(db, account, drawId, value) {
  const row = getOwnedDrawRow(db, account.id, drawId);
  if (value && row.mode !== 'final') throw new HttpError(409, 'Solo los sorteos definitivos pueden tener un enlace público.');
  db.prepare('UPDATE draws SET is_public = ? WHERE id = ?').run(value ? 1 : 0, row.id);
}

export function listDraws(db, accountId) {
  return db.prepare('SELECT id, mode, is_demo, is_public, media_json, rules_json, winners_json, alternates_json, stats_json, created_at FROM draws WHERE account_id = ? ORDER BY created_at DESC LIMIT 200')
    .all(accountId).map((r) => {
      const media = JSON.parse(r.media_json);
      const rules = JSON.parse(r.rules_json);
      return {
        id: r.id, mode: r.mode, isDemo: Boolean(r.is_demo), isPublic: Boolean(r.is_public), createdAt: r.created_at,
        title: rules.title, prize: rules.prize, media: { id: media.id, type: media.type, thumbnail: media.thumbnail, caption: media.caption },
        winners: currentState(r, getEvents(db, r.id)).winners, participants: JSON.parse(r.stats_json).participants,
      };
    });
}
