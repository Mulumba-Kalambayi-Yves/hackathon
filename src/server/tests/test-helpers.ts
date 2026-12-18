import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import type { AppConfig } from '../config/env.js';
import { openDatabase, type SqliteDatabase } from '../database/connection.js';
import { runMigrations } from '../database/migrations/index.js';
import { DEFAULT_SEEDED_ENVS, seedDefaultEnvironments } from '../database/seed.js';

export interface TestContext {
  db: SqliteDatabase;
  app: FastifyInstance;
  config: AppConfig;
  envA: string;
  envB: string;
  cleanup: () => Promise<void>;
}

export function createTestContext(overrides: Partial<AppConfig> = {}): TestContext {
  const db = openDatabase(':memory:');
  runMigrations(db);
  seedDefaultEnvironments(db, '1.0.0');

  const config: AppConfig = {
    nodeEnv: 'test',
    host: '127.0.0.1',
    port: 0,
    dbPath: ':memory:',
    authMode: 'local_demo',
    apiBearerToken: null,
    policyVersion: '1.0.0',
    proposalTtlMinutes: 30,
    rateLimitWindowSeconds: 60,
    rateLimitMaxRequests: 30,
    agentAdapterMode: 'stub',
    agentExternalUrl: null,
    agentExternalTimeoutMs: 4000,
    ...overrides,
  };

  const app = buildApp({ db, config, logger: false });

  return {
    db,
    app,
    config,
    envA: DEFAULT_SEEDED_ENVS.targetSimEnvId,
    envB: DEFAULT_SEEDED_ENVS.sandboxLabEnvId,
    cleanup: async () => {
      await app.close();
      db.close();
    },
  };
}
