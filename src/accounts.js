import { tx } from './db.js';
import { randomId, sha256, encrypt, decrypt } from './security.js';
import { DEMO_OWNER } from './demo.js';
import { HttpError } from './draws.js';

const DAY = 86_400_000;

export function createSession(db, accountId, days) {
  const sid = randomId(32);
  const csrf = randomId(24);
  const now = Date.now();
  db.prepare('INSERT INTO sessions (id_hash, account_id, csrf, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
    .run(sha256(sid), accountId, csrf, now, now + days * DAY);
  return { sid, csrf, maxAge: days * 86_400 };
}

export function loadSession(db, sid) {
  if (!sid || sid.length > 100) return null;
  const s = db.prepare('SELECT * FROM sessions WHERE id_hash = ?').get(sha256(sid));
  if (!s || s.expires_at < Date.now()) return null;
  const account = db.prepare('SELECT * FROM accounts WHERE id = ?').get(s.account_id);
  return account ? { session: s, account } : null;
}

export const destroySession = (db, sid) => db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(sha256(sid || ''));

export function createDemoAccount(db) {
  const now = Date.now();
  const r = db.prepare(`INSERT INTO accounts (kind, username, account_type, created_at, updated_at) VALUES ('demo', ?, 'Demo', ?, ?)`)
    .run(DEMO_OWNER, now, now);
  return Number(r.lastInsertRowid);
}

/** Creates or updates the account for an Instagram professional profile. Identity = Instagram user id. */
export function upsertInstagramAccount(db, key, profile, token, expiresIn) {
  const now = Date.now();
  const enc = encrypt(key, token);
  return tx(db, () => {
    const existing = db.prepare('SELECT id FROM accounts WHERE ig_user_id = ?').get(profile.userId);
    if (existing) {
      db.prepare(`UPDATE accounts SET ig_scoped_id = ?, username = ?, account_type = ?, picture_url = ?, token_enc = ?,
        token_expires_at = ?, token_refreshed_at = ?, updated_at = ? WHERE id = ?`)
        .run(profile.scopedId, profile.username, profile.accountType, profile.picture, enc, now + expiresIn * 1000, now, now, existing.id);
      return existing.id;
    }
    const r = db.prepare(`INSERT INTO accounts (kind, ig_user_id, ig_scoped_id, username, account_type, picture_url, token_enc,
      token_expires_at, token_refreshed_at, created_at, updated_at) VALUES ('instagram', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(profile.userId, profile.scopedId, profile.username, profile.accountType, profile.picture, enc, now + expiresIn * 1000, now, now, now);
    return Number(r.lastInsertRowid);
  });
}

/** Decrypted token as stored, without checks or refresh (null if missing or unreadable). */
export function peekToken(key, account) {
  if (!account.token_enc) return null;
  try { return decrypt(key, account.token_enc); } catch { return null; }
}

/** Decrypted access token; refreshed in the background of a request when it is old enough and close to expiring. */
export async function getAccessToken(db, key, ig, account) {
  if (!account.token_enc) throw new HttpError(401, 'Volvé a conectar tu cuenta de Instagram.', 'reconnect');
  const now = Date.now();
  if (account.token_expires_at <= now) throw new HttpError(401, 'La conexión con Instagram venció. Volvé a conectar tu cuenta.', 'reconnect');
  let token = decrypt(key, account.token_enc);
  const oldEnough = now - account.token_refreshed_at > DAY;
  const closeToExpiry = account.token_expires_at - now < 20 * DAY;
  if (ig.canRefresh !== false && oldEnough && closeToExpiry) {
    try {
      const r = await ig.refresh(token);
      token = r.token;
      db.prepare('UPDATE accounts SET token_enc = ?, token_expires_at = ?, token_refreshed_at = ?, updated_at = ? WHERE id = ?')
        .run(encrypt(key, token), now + r.expiresIn * 1000, now, now, account.id);
    } catch {
      // Keep using the current (still valid) token; refresh will be retried on a later request.
    }
  }
  return token;
}

/** Removes the account and everything linked to it (sessions, imports, comments, draws). */
export function deleteAccount(db, accountId) {
  db.prepare('DELETE FROM accounts WHERE id = ?').run(accountId);
}

export function findByMetaUserId(db, userId) {
  return db.prepare('SELECT id FROM accounts WHERE ig_user_id = ? OR ig_scoped_id = ?').get(String(userId), String(userId));
}

/** Data retention: drop raw comments, expired sessions, old demo data and old draws. */
export function purgeExpired(db, retention) {
  const now = Date.now();
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
  db.prepare(`DELETE FROM accounts WHERE kind = 'demo' AND created_at < ?`).run(now - retention.demoHours * 3_600_000);
  const old = db.prepare(`SELECT id FROM imports WHERE updated_at < ? AND status != 'running'`).all(now - retention.commentsHours * 3_600_000);
  for (const { id } of old) db.prepare('DELETE FROM imports WHERE id = ?').run(id);
  db.prepare('DELETE FROM draws WHERE created_at < ?').run(now - retention.drawDays * DAY);
  db.prepare(`UPDATE accounts SET token_enc = NULL WHERE kind = 'instagram' AND token_expires_at < ?`).run(now);
}
