import type { SqliteDatabase } from '../connection.js';
import { runInImmediateTransaction } from '../connection.js';
import { MIGRATION_001_INITIAL_SCHEMA, type Migration } from './001_initial_schema.js';

const ALL_MIGRATIONS: readonly Migration[] = [MIGRATION_001_INITIAL_SCHEMA];

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

export function runMigrations(db: SqliteDatabase): MigrationResult {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version     TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      applied_at  TEXT NOT NULL
    );
  `);

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const migration of ALL_MIGRATIONS) {
    const existing = db
      .prepare('SELECT version FROM schema_migrations WHERE version = ?')
      .get(migration.version) as { version: string } | undefined;

    if (existing) {
      skipped.push(migration.version);
      continue;
    }

    runInImmediateTransaction(db, () => {
      db.exec(migration.sql);
      db.prepare(
        'INSERT INTO schema_migrations (version, description, applied_at) VALUES (?, ?, ?)',
      ).run(migration.version, migration.description, new Date().toISOString());
    });

    applied.push(migration.version);
  }

  return { applied, skipped };
}
