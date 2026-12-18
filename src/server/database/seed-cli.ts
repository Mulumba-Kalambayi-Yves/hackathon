import { loadConfig } from '../config/env.js';
import { openDatabase } from './connection.js';
import { runMigrations } from './migrations/index.js';
import { seedDefaultEnvironments } from './seed.js';

const config = loadConfig();
const db = openDatabase(config.dbPath);

try {
  runMigrations(db);
  const result = seedDefaultEnvironments(db, config.policyVersion);
  console.log('[db:seed] Done:', JSON.stringify(result));
} finally {
  db.close();
}
