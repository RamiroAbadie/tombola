import { tx } from './db.js';
import { randomId } from './security.js';
import { withRetry } from './instagram.js';

const FRIENDLY = {
  rate_limit: 'Instagram limitó temporalmente las consultas. Esperá unos minutos y reintentá: los comentarios ya importados se conservan.',
  token: 'La conexión con Instagram venció o fue revocada. Volvé a conectar tu cuenta.',
  transient: 'Instagram no respondió correctamente después de varios intentos. Reintentá en unos segundos.',
};

export function importView(row) {
  if (!row) return null;
  const media = JSON.parse(row.media_json);
  return {
    id: row.id,
    mediaId: row.media_id,
    media,
    status: row.status,
    complete: row.status === 'complete',
    fetched: row.fetched,
    pages: row.pages,
    retries: row.retries,
    expected: media.commentsCount,
    error: row.error,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

/**
 * Imports every accessible comment of a post. Pages are fetched sequentially,
 * comments are upserted by id (duplicates across pages collapse), transient
 * errors are retried, and the import is only marked complete when there are no
 * pending pages or reply threads left.
 */
export function createImporter({ db, sleep, retryBaseMs = 800, onError = () => {} }) {
  const running = new Map();

  const upsert = db.prepare(`INSERT INTO comments (import_id, comment_id, parent_id, username, user_id, text, ts, generation)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (import_id, comment_id) DO UPDATE SET parent_id = excluded.parent_id, username = excluded.username,
      user_id = excluded.user_id, text = excluded.text, ts = excluded.ts, generation = excluded.generation`);
  const countGen = db.prepare('SELECT COUNT(*) AS n FROM comments WHERE import_id = ? AND generation = ?');
  const progress = db.prepare('UPDATE imports SET fetched = ?, pages = pages + 1, updated_at = ? WHERE id = ?');
  const bumpRetry = db.prepare('UPDATE imports SET retries = retries + 1, updated_at = ? WHERE id = ?');

  async function run(importId, generation, provider, mediaId) {
    const retry = (fn) => withRetry(fn, { sleep, baseMs: retryBaseMs, onRetry: () => bumpRetry.run(Date.now(), importId) });
    const store = (items) => tx(db, () => {
      for (const c of items) {
        if (!c.id || !c.username) continue;
        upsert.run(importId, c.id, c.parentId, c.username, c.userId, c.text, c.ts, generation);
      }
      progress.run(countGen.get(importId, generation).n, Date.now(), importId);
    });
    try {
      const pendingReplies = [];
      let after = null;
      do {
        const page = await retry(() => provider.listComments(mediaId, { after }));
        store(page.items);
        pendingReplies.push(...page.pendingReplies);
        after = page.next;
      } while (after);

      for (const thread of pendingReplies) {
        let cursor = thread.after;
        do {
          const page = await retry(() => provider.listReplies(thread.commentId, { after: cursor }));
          store(page.items);
          cursor = page.next;
        } while (cursor);
      }

      tx(db, () => {
        // Comments that disappeared since the previous import (deleted/hidden) are dropped.
        db.prepare('DELETE FROM comments WHERE import_id = ? AND generation < ?').run(importId, generation);
        db.prepare(`UPDATE imports SET status = 'complete', fetched = ?, finished_at = ?, updated_at = ? WHERE id = ? AND generation = ?`)
          .run(countGen.get(importId, generation).n, Date.now(), Date.now(), importId, generation);
      });
    } catch (err) {
      onError(err);
      db.prepare(`UPDATE imports SET status = 'error', error = ?, updated_at = ? WHERE id = ? AND generation = ?`)
        .run(FRIENDLY[err.kind] || 'No se pudieron importar todos los comentarios. Reintentá en unos segundos.', Date.now(), importId, generation);
    } finally {
      running.delete(importId);
    }
  }

  /** Starts (or restarts) the import for a post. Never runs two imports of the same post at once. */
  function start(account, provider, media) {
    const now = Date.now();
    const row = tx(db, () => {
      const existing = db.prepare('SELECT * FROM imports WHERE account_id = ? AND media_id = ?').get(account.id, media.id);
      if (existing?.status === 'running' && running.has(existing.id)) return existing;
      if (existing) {
        db.prepare(`UPDATE imports SET status = 'running', generation = generation + 1, media_json = ?, fetched = 0, pages = 0,
          retries = 0, error = NULL, started_at = ?, finished_at = NULL, updated_at = ? WHERE id = ?`)
          .run(JSON.stringify(media), now, now, existing.id);
        return db.prepare('SELECT * FROM imports WHERE id = ?').get(existing.id);
      }
      const id = randomId(12);
      db.prepare(`INSERT INTO imports (id, account_id, media_id, media_json, status, started_at, updated_at)
        VALUES (?, ?, ?, ?, 'running', ?, ?)`).run(id, account.id, media.id, JSON.stringify(media), now, now);
      return db.prepare('SELECT * FROM imports WHERE id = ?').get(id);
    });
    if (!running.has(row.id)) running.set(row.id, run(row.id, row.generation, provider, media.id));
    return row;
  }

  /** Imports left as 'running' by a previous process can't resume: mark them as failed. */
  function recoverInterrupted() {
    db.prepare(`UPDATE imports SET status = 'error', error = 'La importación se interrumpió. Reintentá.' WHERE status = 'running'`).run();
  }

  return { start, recoverInterrupted, wait: (id) => running.get(id) || Promise.resolve() };
}
