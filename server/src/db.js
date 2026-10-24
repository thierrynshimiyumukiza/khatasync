// SQLite schema for the synchronization server (SRS 6.2.2), using Node's built-in node:sqlite.
// A single file, no separate database server and no credentials.

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS shops (
  shop_id          TEXT PRIMARY KEY,
  shop_code        TEXT NOT NULL,
  owner_device_id  TEXT NOT NULL,
  created_at       INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  device_id     TEXT NOT NULL,
  shop_id       TEXT NOT NULL REFERENCES shops(shop_id),
  label         TEXT NOT NULL,
  joined_at     INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL,
  known_clock   TEXT NOT NULL DEFAULT '{}',   -- last clock the device reported (for the stable clock)
  removed       INTEGER NOT NULL DEFAULT 0,   -- removed devices are rejected, operations kept
  PRIMARY KEY (shop_id, device_id)
);

-- Composite primary key: a repeated insert is ignored, which makes retry safe.
-- No statement in the server updates or deletes rows of this table.
CREATE TABLE IF NOT EXISTS operations (
  shop_id      TEXT NOT NULL REFERENCES shops(shop_id),
  device_id    TEXT NOT NULL,
  seq          INTEGER NOT NULL,
  type         TEXT NOT NULL,
  payload      TEXT NOT NULL,
  clock        TEXT NOT NULL,
  device_time  INTEGER NOT NULL,
  version      INTEGER NOT NULL,
  size         INTEGER NOT NULL,              -- encoded bytes, for the receive estimate
  received_at  INTEGER NOT NULL,
  PRIMARY KEY (shop_id, device_id, seq)
);

-- Photos referenced by operations (product photos, shop logo, owner photo). Stored once per
-- shop under the identifier the operations carry; a photo never changes, so rows are never updated.
CREATE TABLE IF NOT EXISTS photos (
  shop_id     TEXT NOT NULL REFERENCES shops(shop_id),
  photo_id    TEXT NOT NULL,
  data        TEXT NOT NULL,
  size        INTEGER NOT NULL,
  uploaded_by TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (shop_id, photo_id)
);

-- The customer catalogue the owner publishes (products, prices, photos, WhatsApp number).
-- Readable by anyone with its public id, so it never holds sales, stock or other private data.
CREATE TABLE IF NOT EXISTS catalogues (
  shop_id     TEXT PRIMARY KEY REFERENCES shops(shop_id),
  public_id   TEXT NOT NULL UNIQUE,
  data        TEXT NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_log (
  sync_id     INTEGER PRIMARY KEY AUTOINCREMENT,
  shop_id     TEXT NOT NULL,
  device_id   TEXT NOT NULL,
  kind        TEXT NOT NULL,                  -- 'push', 'pull', 'photo-in' or 'photo-out'
  ops_pushed  INTEGER NOT NULL DEFAULT 0,
  ops_pulled  INTEGER NOT NULL DEFAULT 0,
  bytes_in    INTEGER NOT NULL DEFAULT 0,
  bytes_out   INTEGER NOT NULL DEFAULT 0,
  at          INTEGER NOT NULL
);
`;

/** Open (and create if needed) the database. Use ':memory:' for tests. */
export function openDatabase(file = ':memory:') {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return db;
}

/** Run fn inside a transaction; a failure rolls everything back. */
export function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
