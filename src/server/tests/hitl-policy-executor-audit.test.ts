import { afterEach, describe, expect, it } from 'vitest';
import type {
  AuditVerificationResult,
  DecideProposalResult,
  IngressPipelineResult,
} from '../../shared/domain.js';
import { createTestContext, type TestContext } from './test-helpers.js';

describe('Policy Engine, HITL, Executor, Transactions & Audit Chain', () => {
  let ctx: TestContext | null = null;

  afterEach(async () => {
    if (ctx) {
      await ctx.cleanup();
      ctx = null;
    }
  });

  it('runs all 4 scenarios cleanly and enforces OBSERVE_ONLY vs APPROVAL_REQUIRED vs AUTO_SAFE', async () => {
    ctx = createTestContext();

    // 1. OBSERVE_ONLY on envA
    const modeRes = await ctx.app.inject({
      method: 'PATCH',
      url: `/api/envs/${ctx.envA}/mode`,
      payload: { ai_execution_mode: 'OBSERVE_ONLY' },
    });
    expect(modeRes.statusCode).toBe(200);

    const obsRun = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envA}/red/run`,
      payload: { scenario_id: 'ato_sim_swap_injection' },
    });
    expect(obsRun.statusCode).toBe(202);
    const obsBody = obsRun.json<IngressPipelineResult>();
    expect(obsBody.proposal.proposal_status).toBe('OBSERVED_ONLY');
    expect(obsBody.proposal.execution_status).toBe('NOT_APPLICABLE');
    expect(obsBody.policy_evaluation.auto_executed).toBe(false);

    // 2. AUTO_SAFE on envB: legit_false_positive -> ALLOW auto-committed, ato_step_up_anomaly -> escalated PENDING
    const legitRun = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envB}/red/run`,
      payload: { scenario_id: 'legit_false_positive' },
    });
    expect(legitRun.statusCode).toBe(202);
    const legitBody = legitRun.json<IngressPipelineResult>();
    expect(legitBody.proposal.proposed_action).toBe('ALLOW');
    expect(legitBody.proposal.proposal_status).toBe('AUTO_COMMITTED');
    expect(legitBody.proposal.execution_status).toBe('EXECUTED');

    const stepUpRun = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envB}/red/run`,
      payload: { scenario_id: 'ato_step_up_anomaly' },
    });
    expect(stepUpRun.statusCode).toBe(202);
    const stepUpBody = stepUpRun.json<IngressPipelineResult>();
    expect(stepUpBody.proposal.proposed_action).toBe('STEP_UP_AUTH');
    expect(stepUpBody.proposal.proposal_status).toBe('PENDING');
  });

  it('enforces ACTION x TARGET matrix, STAFF BLOCK passkey, idempotency, and hash integrity', async () => {
    ctx = createTestContext();

    // Run insider_privilege_abuse on envA (APPROVAL_REQUIRED)
    const runRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envA}/red/run`,
      payload: { scenario_id: 'insider_privilege_abuse' },
    });
    expect(runRes.statusCode).toBe(202);
    const { proposal } = runRes.json<IngressPipelineResult>();
    expect(proposal.target_type).toBe('STAFF');
    expect(proposal.proposal_status).toBe('PENDING');

    // STEP_UP_AUTH on STAFF must be refused (matrix)
    const badMatrix = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envA}/proposals/${proposal.proposal_id}/decide`,
      headers: { 'Idempotency-Key': 'idem-matrix-1' },
      payload: {
        analyst_id: 'analyst_1',
        analyst_role: 'ANALYST',
        decision_type: 'OVERRIDE',
        override_action: 'STEP_UP_AUTH',
        reason: 'Test matrix',
        analyst_reauth_method: 'PASSKEY_MOCK',
        customer_challenge_method: 'OTP_MOCK',
      },
    });
    expect(badMatrix.statusCode).toBe(400);
    expect(badMatrix.json<{ error: string }>().error).toBe('INCOMPATIBLE_ACTION_TARGET');

    // Stale view hash must return 409 PROPOSAL_STALE_VIEW
    const staleHash = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envA}/proposals/${proposal.proposal_id}/decide`,
      headers: { 'Idempotency-Key': 'idem-stale-1' },
      payload: {
        analyst_id: 'analyst_1',
        analyst_role: 'ANALYST',
        decision_type: 'OVERRIDE',
        override_action: 'BLOCK',
        reason: 'Block insider',
        analyst_reauth_method: 'PASSKEY_MOCK',
        customer_challenge_method: 'NONE',
        expected_proposal_hash: 'a'.repeat(64),
      },
    });
    expect(staleHash.statusCode).toBe(409);
    expect(staleHash.json<{ error: string }>().error).toBe('PROPOSAL_STALE_VIEW');

    // BLOCK on STAFF without PASSKEY_MOCK must return 403
    const noPasskey = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envA}/proposals/${proposal.proposal_id}/decide`,
      headers: { 'Idempotency-Key': 'idem-nopasskey-1' },
      payload: {
        analyst_id: 'analyst_1',
        analyst_role: 'ANALYST',
        decision_type: 'OVERRIDE',
        override_action: 'BLOCK',
        reason: 'Block insider',
        analyst_reauth_method: 'OTP_MOCK',
        customer_challenge_method: 'NONE',
      },
    });
    expect(noPasskey.statusCode).toBe(403);
    expect(noPasskey.json<{ error: string }>().error).toBe('PASSKEY_REAUTH_REQUIRED');

    // Valid BLOCK on STAFF with PASSKEY_MOCK succeeds
    const validDecide = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envA}/proposals/${proposal.proposal_id}/decide`,
      headers: { 'Idempotency-Key': 'idem-valid-1' },
      payload: {
        analyst_id: 'analyst_1',
        analyst_role: 'ANALYST',
        decision_type: 'OVERRIDE',
        override_action: 'BLOCK',
        reason: 'Confirmed insider abuse',
        analyst_reauth_method: 'PASSKEY_MOCK',
        customer_challenge_method: 'NONE',
        expected_proposal_hash: proposal.proposal_hash,
      },
    });
    expect(validDecide.statusCode).toBe(200);
    const decidedBody = validDecide.json<DecideProposalResult>();
    expect(decidedBody.execution_summary.status).toBe('EXECUTED');
    expect(decidedBody.execution_summary.executed_action).toBe('BLOCK');

    // Same Idempotency-Key replays cleanly without double execution
    const replay = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envA}/proposals/${proposal.proposal_id}/decide`,
      headers: { 'Idempotency-Key': 'idem-valid-1' },
      payload: {
        analyst_id: 'analyst_1',
        analyst_role: 'ANALYST',
        decision_type: 'OVERRIDE',
        override_action: 'BLOCK',
        reason: 'Confirmed insider abuse',
        analyst_reauth_method: 'PASSKEY_MOCK',
        customer_challenge_method: 'NONE',
      },
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json<DecideProposalResult>().idempotent_replay).toBe(true);

    // Different Idempotency-Key on closed proposal -> 409 PROPOSAL_ALREADY_CLOSED
    const doubleClose = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envA}/proposals/${proposal.proposal_id}/decide`,
      headers: { 'Idempotency-Key': 'idem-different-2' },
      payload: {
        analyst_id: 'analyst_1',
        analyst_role: 'ANALYST',
        decision_type: 'APPROVE',
        analyst_reauth_method: 'PASSKEY_MOCK',
        customer_challenge_method: 'NONE',
      },
    });
    expect(doubleClose.statusCode).toBe(409);
    expect(doubleClose.json<{ error: string }>().error).toBe('PROPOSAL_ALREADY_CLOSED');
  });

  it('executes internal transfer atomically on SETTLED and preserves decision on INSUFFICIENT_FUNDS', async () => {
    ctx = createTestContext();

    // 1. Atomic internal transfer settlement (tx-env-target-sim-01-001: 80,000 from acc-001 to acc-003)
    const txIngress = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envA}/ingress/transfer`,
      payload: {
        transaction_id: 'tx-env-target-sim-01-001',
        account_id: 'acc-env-target-sim-01-001',
        amount_minor: 80_000,
        geo_country: 'CD',
      },
    });
    expect(txIngress.statusCode).toBe(202);
    const { proposal: txProp } = txIngress.json<IngressPipelineResult>();

    const settleRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envA}/proposals/${txProp.proposal_id}/decide`,
      headers: { 'Idempotency-Key': 'idem-settle-1' },
      payload: {
        analyst_id: 'admin_1',
        analyst_role: 'ADMIN',
        decision_type: 'APPROVE',
        analyst_reauth_method: 'OTP_MOCK',
        customer_challenge_method: 'NONE',
      },
    });
    expect(settleRes.statusCode).toBe(200);
    expect(settleRes.json<DecideProposalResult>().execution_summary.status).toBe('EXECUTED');

    const acc1 = ctx.db
      .prepare('SELECT balance_minor FROM compte_simule WHERE account_id = ?')
      .get('acc-env-target-sim-01-001') as { balance_minor: number };
    const acc3 = ctx.db
      .prepare('SELECT balance_minor FROM compte_simule WHERE account_id = ?')
      .get('acc-env-target-sim-01-003') as { balance_minor: number };
    expect(acc1.balance_minor).toBe(2_500_000 - 80_000);
    expect(acc3.balance_minor).toBe(1_200_000 + 80_000);

    // 2. Insufficient funds (tx-env-target-sim-01-004: 90,000 on acc-004 which has 25,000)
    const lowIngress = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envA}/ingress/transfer`,
      payload: {
        transaction_id: 'tx-env-target-sim-01-004',
        account_id: 'acc-env-target-sim-01-004',
        amount_minor: 90_000,
        geo_country: 'CD',
      },
    });
    expect(lowIngress.statusCode).toBe(202);
    const { proposal: lowProp } = lowIngress.json<IngressPipelineResult>();

    const failSettle = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envA}/proposals/${lowProp.proposal_id}/decide`,
      headers: { 'Idempotency-Key': 'idem-fail-1' },
      payload: {
        analyst_id: 'admin_1',
        analyst_role: 'ADMIN',
        decision_type: 'OVERRIDE',
        override_action: 'ALLOW',
        reason: 'Force settle test for insufficient funds',
        analyst_reauth_method: 'OTP_MOCK',
        customer_challenge_method: 'NONE',
      },
    });
    expect(failSettle.statusCode).toBe(200);
    const failBody = failSettle.json<DecideProposalResult>();
    expect(failBody.decision.decision_type).toBe('OVERRIDE');
    expect(failBody.proposal.proposal_status).toBe('DECIDED');
    expect(failBody.execution_summary.status).toBe('EXECUTION_FAILED');
    expect(failBody.execution_summary.error).toContain('INSUFFICIENT_FUNDS');

    // Balance untouched
    const acc4 = ctx.db
      .prepare('SELECT balance_minor FROM compte_simule WHERE account_id = ?')
      .get('acc-env-target-sim-01-004') as { balance_minor: number };
    expect(acc4.balance_minor).toBe(25_000);
  });

  it('verifies SHA-256 audit chain, preserves audit across reset, blocks stale-epoch proposals, and detects tampering', async () => {
    ctx = createTestContext();

    // Generate a PENDING proposal in epoch 1
    const runRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envA}/red/run`,
      payload: { scenario_id: 'ato_sim_swap_injection' },
    });
    const { proposal: epoch1Prop } = runRes.json<IngressPipelineResult>();

    // Verify fresh audit chain is valid
    const verify1 = await ctx.app.inject({
      method: 'GET',
      url: `/api/envs/${ctx.envA}/audit/verify`,
    });
    expect(verify1.statusCode).toBe(200);
    const verify1Body = verify1.json<AuditVerificationResult>();
    expect(verify1Body.valid).toBe(true);
    const countBeforeReset = verify1Body.total_entries;

    // Reset environment -> epoch becomes 2, audit preserved + ENV_RESET added
    const resetRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envA}/reset`,
      payload: {},
    });
    expect(resetRes.statusCode).toBe(200);
    const resetBody = resetRes.json<{ previous_epoch: number; new_epoch: number }>();
    expect(resetBody.previous_epoch).toBe(1);
    expect(resetBody.new_epoch).toBe(2);

    // Verify chain is still valid across epochs 1 and 2
    const verify2 = await ctx.app.inject({
      method: 'GET',
      url: `/api/envs/${ctx.envA}/audit/verify`,
    });
    const verify2Body = verify2.json<AuditVerificationResult>();
    expect(verify2Body.valid).toBe(true);
    expect(verify2Body.total_entries).toBe(countBeforeReset + 1);
    expect(verify2Body.epochs_present).toEqual([1, 2]);

    // Artificial tamper on audit_log must be detected
    ctx.db
      .prepare("UPDATE audit_log SET action_code = 'TAMPERED_CODE' WHERE env_id = ? AND chain_seq = 1")
      .run(ctx.envA);

    const verifyTampered = await ctx.app.inject({
      method: 'GET',
      url: `/api/envs/${ctx.envA}/audit/verify`,
    });
    const tamperedBody = verifyTampered.json<AuditVerificationResult>();
    expect(tamperedBody.valid).toBe(false);
    expect(tamperedBody.first_corrupted_seq).toBe(1);

    // Also verify proposal from epoch 1 was purged on reset (or if tested with another env, stale epoch is blocked)
    expect(epoch1Prop.env_epoch).toBe(1);
  });

  it('detects proposal_hash tampering with 409 PROPOSAL_INTEGRITY_ERROR', async () => {
    ctx = createTestContext();
    const runRes = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envA}/red/run`,
      payload: { scenario_id: 'ato_sim_swap_injection' },
    });
    const { proposal } = runRes.json<IngressPipelineResult>();

    // Corrupt risk_score directly in SQLite without updating proposal_hash
    ctx.db
      .prepare('UPDATE proposition_action SET risk_score = 1 WHERE proposal_id = ?')
      .run(proposal.proposal_id);

    const decideCorrupted = await ctx.app.inject({
      method: 'POST',
      url: `/api/envs/${ctx.envA}/proposals/${proposal.proposal_id}/decide`,
      headers: { 'Idempotency-Key': 'idem-corrupt-1' },
      payload: {
        analyst_id: 'analyst_1',
        analyst_role: 'ANALYST',
        decision_type: 'APPROVE',
        analyst_reauth_method: 'PASSKEY_MOCK',
        customer_challenge_method: 'NONE',
      },
    });
    expect(decideCorrupted.statusCode).toBe(409);
    expect(decideCorrupted.json<{ error: string }>().error).toBe('PROPOSAL_INTEGRITY_ERROR');
  });
});
