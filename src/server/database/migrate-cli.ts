import { loadConfig } from '../config/env.js';
import { openDatabase } from './connection.js';
import { runMigrations } from './migrations/index.js';

const config = loadConfig();
const db = openDatabase(config.dbPath);

try {
  const result = runMigrations(db);
  console.log('[db:migrate] Done:', JSON.stringify(result));
} finally {
  db.close();
}
