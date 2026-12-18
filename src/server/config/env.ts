import 'dotenv/config';
import path from 'node:path';

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  dbPath: string;
  authMode: 'local_demo' | 'bearer';
  apiBearerToken: string | null;
  policyVersion: string;
  proposalTtlMinutes: number;
  rateLimitWindowSeconds: number;
  rateLimitMaxRequests: number;
  agentAdapterMode: 'stub' | 'http';
  agentExternalUrl: string | null;
  agentExternalTimeoutMs: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (!raw || raw.trim() === '') {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid configuration for ${name}: expected positive integer, got "${raw}"`);
  }
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const rawNodeEnv = env.NODE_ENV ?? 'development';
  const nodeEnv: AppConfig['nodeEnv'] =
    rawNodeEnv === 'production' || rawNodeEnv === 'test' ? rawNodeEnv : 'development';

  const rawAuthMode = env.AUTH_MODE ?? (nodeEnv === 'production' ? 'bearer' : 'local_demo');
  if (rawAuthMode !== 'local_demo' && rawAuthMode !== 'bearer') {
    throw new Error(`Invalid AUTH_MODE "${rawAuthMode}". Expected 'local_demo' or 'bearer'.`);
  }

  const host = (env.HOST ?? '127.0.0.1').trim();
  const port = parsePositiveInt(env.PORT, 3001, 'PORT');
  const rawToken = env.API_BEARER_TOKEN?.trim() ?? '';
  const apiBearerToken = rawToken.length > 0 ? rawToken : null;

  // Strict security startup enforcement
  if (nodeEnv === 'production') {
    if (rawAuthMode !== 'bearer') {
      throw new Error(
        'SECURITY REFUSAL: AUTH_MODE=local_demo is strictly forbidden in production. Configure AUTH_MODE=bearer and API_BEARER_TOKEN.',
      );
    }
    if (!apiBearerToken || apiBearerToken.length < 32) {
      throw new Error(
        'SECURITY REFUSAL: API_BEARER_TOKEN must be configured with at least 32 characters in production.',
      );
    }
  }

  if (rawAuthMode === 'local_demo' && host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error(
      `SECURITY REFUSAL: AUTH_MODE=local_demo is only permitted when bound to 127.0.0.1/localhost (got HOST="${host}").`,
    );
  }

  if (rawAuthMode === 'bearer' && (!apiBearerToken || apiBearerToken.length < 16)) {
    throw new Error(
      'SECURITY REFUSAL: AUTH_MODE=bearer requires API_BEARER_TOKEN (minimum 16 chars in dev/test, 32 in prod).',
    );
  }

  const rawAdapterMode = env.AGENT_ADAPTER_MODE ?? 'stub';
  if (rawAdapterMode !== 'stub' && rawAdapterMode !== 'http') {
    throw new Error(`Invalid AGENT_ADAPTER_MODE "${rawAdapterMode}". Expected 'stub' or 'http'.`);
  }

  const agentExternalTimeoutMs = parsePositiveInt(
    env.AGENT_EXTERNAL_TIMEOUT_MS,
    4000,
    'AGENT_EXTERNAL_TIMEOUT_MS',
  );
  if (agentExternalTimeoutMs < 1000 || agentExternalTimeoutMs > 5000) {
    throw new Error('AGENT_EXTERNAL_TIMEOUT_MS must be between 1000 and 5000 ms.');
  }

  const rawDbPath = env.DB_PATH?.trim() || './data/bankshield_sandbox.sqlite';
  const dbPath = rawDbPath === ':memory:' ? ':memory:' : path.resolve(rawDbPath);

  return {
    nodeEnv,
    host,
    port,
    dbPath,
    authMode: rawAuthMode,
    apiBearerToken,
    policyVersion: env.POLICY_VERSION?.trim() || '1.0.0',
    proposalTtlMinutes: parsePositiveInt(env.PROPOSAL_TTL_MINUTES, 30, 'PROPOSAL_TTL_MINUTES'),
    rateLimitWindowSeconds: parsePositiveInt(
      env.RATE_LIMIT_WINDOW_SECONDS,
      60,
      'RATE_LIMIT_WINDOW_SECONDS',
    ),
    rateLimitMaxRequests: parsePositiveInt(
      env.RATE_LIMIT_MAX_REQUESTS,
      30,
      'RATE_LIMIT_MAX_REQUESTS',
    ),
    agentAdapterMode: rawAdapterMode,
    agentExternalUrl: env.AGENT_EXTERNAL_URL?.trim() || null,
    agentExternalTimeoutMs,
  };
}
