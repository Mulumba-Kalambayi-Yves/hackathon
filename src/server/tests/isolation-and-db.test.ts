import { afterEach, describe, expect, it } from 'vitest';
import { createTestContext, type TestContext } from './test-helpers.js';

describe('SQLite Integrity, Isolation & Rate Limiting', () => {
  let ctx: TestContext | null = null;

  afterEach(async () => {
    if (ctx) {
      await ctx.cleanup();
      ctx = null;
    }
  });

  it('creates all 11 tables with PRAGMA foreign_keys = ON', () => {
    ctx = createTestContext();
    const fk = ctx.db.pragma('foreign_keys', { simple: true });
    expect(fk).toBe(1);

    const tables = ctx.db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all() as Array<{ name: string }>;

    const names = tables.map((t) => t.name);
    for (const expected of [
      'environnement',
      'compte_simule',
      'employe_simule',
      'appareil',
      'session_ussd',
      'transaction_simulee',
      'evenement_attaque',
      'rate_limit_state',
      'proposition_action',
      'decision_humaine',
      'audit_log',
    ]) {
      expect(names).toContain(expected);
    }
  });

  it('enforces APPAREIL binding invariants and composite cross-env FK constraints', () => {
    ctx = createTestContext();
    const now = new Date().toISOString();

    // is_bound = 0 with non-null bound_account_id must fail CHECK
    expect(() => {
      ctx!.db
        .prepare(
          `INSERT INTO appareil (device_id, env_id, bound_account_id, device_label, is_bound, trust_status, created_at)
           VALUES ('dev-bad-1', ?, 'acc-env-target-sim-01-001', 'Bad', 0, 'UNKNOWN', ?)`,
        )
        .run(ctx!.envA, now);
    }).toThrow();

    // is_bound = 1 with NULL bound_account_id must fail CHECK
    expect(() => {
      ctx!.db
        .prepare(
          `INSERT INTO appareil (device_id, env_id, bound_account_id, device_label, is_bound, trust_status, created_at)
           VALUES ('dev-bad-2', ?, NULL, 'Bad', 1, 'TRUSTED', ?)`,
        )
        .run(ctx!.envA, now);
    }).toThrow();

    // Referencing an account from envB inside envA must fail composite FK
    expect(() => {
      ctx!.db
        .prepare(
          `INSERT INTO appareil (device_id, env_id, bound_account_id, device_label, is_bound, trust_status, created_at)
           VALUES ('dev-cross-env', ?, 'acc-env-sandbox-lab-01-001', 'Cross', 1, 'TRUSTED', ?)`,
        )
        .run(ctx!.envA, now);
    }).toThrow();
  });

  it('blocks cross-environment resource targeting at API level with 403 CROSS_ENV_VIOLATION', async () => {
    ctx = createTestContext();

    const res = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envA}/ingress/login`,
      payload: {
        account_id: 'acc-env-sandbox-lab-01-001',
        geo_country: 'CD',
      },
    });

    expect(res.statusCode).toBe(403);
    const body = res.json<{ error: string }>();
    expect(body.error).toBe('CROSS_ENV_VIOLATION');
  });

  it('enforces persistent rate limiting isolated per env_id and returns HTTP 429', async () => {
    ctx = createTestContext({ rateLimitMaxRequests: 3, rateLimitWindowSeconds: 60 });

    // 3 requests allowed in envA
    for (let i = 0; i < 3; i += 1) {
      const okRes = await ctx.app.inject({
        method: 'POST',
        url: `/api/envs/${ctx.envA}/ingress/login`,
        payload: { account_id: 'acc-env-target-sim-01-001', geo_country: 'CD' },
      });
      expect(okRes.statusCode).toBe(202);
    }

    // 4th request in envA must return 429
    const blockedRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envA}/ingress/login`,
      payload: { account_id: 'acc-env-target-sim-01-001', geo_country: 'CD' },
    });
    expect(blockedRes.statusCode).toBe(429);
    expect(blockedRes.json<{ error: string }>().error).toBe('RATE_LIMIT_EXCEEDED');

    // envB must remain completely unaffected
    const envBRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envB}/ingress/login`,
      payload: { account_id: 'acc-env-sandbox-lab-01-001', geo_country: 'CD' },
    });
    expect(envBRes.statusCode).toBe(202);

    // Verify persistence in rate_limit_state
    const state = ctx.db
      .prepare("SELECT * FROM rate_limit_state WHERE env_id = ? AND bucket_key = 'ingress:LOGIN'")
      .get(ctx.envA) as { request_count: number; blocked_count: number };
    expect(state.request_count).toBe(3);
    expect(state.blocked_count).toBe(1);
  });
});
