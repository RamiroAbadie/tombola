import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('instagram','demo')),
  ig_user_id TEXT UNIQUE,
  ig_scoped_id TEXT,
  username TEXT NOT NULL,
  account_type TEXT,
  picture_url TEXT,
  token_enc TEXT,
  token_expires_at INTEGER,
  token_refreshed_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id_hash TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id);

CREATE TABLE IF NOT EXISTS imports (
  id TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  media_id TEXT NOT NULL,
  media_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','complete','error')),
  generation INTEGER NOT NULL DEFAULT 1,
  fetched INTEGER NOT NULL DEFAULT 0,
  pages INTEGER NOT NULL DEFAULT 0,
  retries INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  updated_at INTEGER NOT NULL,
  UNIQUE (account_id, media_id)
);

CREATE TABLE IF NOT EXISTS comments (
  import_id TEXT NOT NULL REFERENCES imports(id) ON DELETE CASCADE,
  comment_id TEXT NOT NULL,
  parent_id TEXT,
  username TEXT NOT NULL,
  user_id TEXT,
  text TEXT NOT NULL,
  ts INTEGER NOT NULL,
  generation INTEGER NOT NULL,
  PRIMARY KEY (import_id, comment_id)
);

CREATE TABLE IF NOT EXISTS draws (
  id TEXT PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  media_id TEXT NOT NULL,
  media_json TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('test','final')),
  is_demo INTEGER NOT NULL,
  is_public INTEGER NOT NULL DEFAULT 0,
  rules_json TEXT NOT NULL,
  rules_hash TEXT NOT NULL,
  entries_json TEXT NOT NULL,
  entries_hash TEXT NOT NULL,
  stats_json TEXT NOT NULL,
  seed TEXT NOT NULL,
  winners_json TEXT NOT NULL,
  alternates_json TEXT NOT NULL,
  engine_version INTEGER NOT NULL,
  record_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (account_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS draws_account ON draws(account_id, created_at);

CREATE TABLE IF NOT EXISTS draw_events (
  id INTEGER PRIMARY KEY,
  draw_id TEXT NOT NULL REFERENCES draws(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deletion_requests (
  code TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  completed_at INTEGER
);

-- Meta deauthorize / data deletion: saved connections (tb_conn cookie) issued before this
-- moment are not restored. meta_user_id is whatever id Meta sent (Instagram or scoped id).
CREATE TABLE IF NOT EXISTS revoked_connections (
  meta_user_id TEXT PRIMARY KEY,
  revoked_at INTEGER NOT NULL
);
`;

export function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  return db;
}

/** Runs fn inside an IMMEDIATE transaction (writers serialized). */
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
