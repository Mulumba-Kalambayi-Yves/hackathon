import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export type SqliteDatabase = Database.Database;

export function openDatabase(dbPath: string): SqliteDatabase {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(dbPath);
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');

  const fkEnabled = db.pragma('foreign_keys', { simple: true }) as number;
  if (fkEnabled !== 1) {
    db.close();
    throw new Error('Failed to enable PRAGMA foreign_keys = ON on SQLite connection.');
  }

  return db;
}

/**
 * Runs a synchronous callback inside an explicit `BEGIN IMMEDIATE` transaction
 * to serialize concurrent writers and guarantee atomicity.
 */
export function runInImmediateTransaction<T>(db: SqliteDatabase, fn: () => T): T {
  const tx = db.transaction(fn);
  return tx.immediate();
}
