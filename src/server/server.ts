import { buildApp } from './app.js';
import { loadConfig } from './config/env.js';
import { openDatabase } from './database/connection.js';
import { runMigrations } from './database/migrations/index.js';
import { seedDefaultEnvironments } from './database/seed.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const db = openDatabase(config.dbPath);

  runMigrations(db);
  if (config.nodeEnv !== 'production') {
    seedDefaultEnvironments(db, config.policyVersion);
  }

  const app = buildApp({ db, config, logger: true });

  const shutdown = async (): Promise<void> => {
    await app.close();
    db.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  await app.listen({ host: config.host, port: config.port });
  console.log(
    `[BankShield AI Sandbox API] Listening on http://${config.host}:${config.port} (auth=${config.authMode}, adapter=${config.agentAdapterMode})`,
  );
}

main().catch((err) => {
  console.error('[BankShield AI Sandbox API] Startup failed:', err);
  process.exit(1);
});
