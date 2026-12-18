import type {
  ActionType,
  AnalystRole,
  DecideProposalResult,
  DecisionType,
  HumanDecisionRow,
  ProposalRow,
  ReauthMethod,
} from '../../../shared/domain.js';
import type { SqliteDatabase } from '../../database/connection.js';
import { runInImmediateTransaction } from '../../database/connection.js';
import { AppError, ExecutionBusinessError } from '../../shared/errors/app-error.js';
import { computeProposalHash, generateUuid } from '../../shared/utils/crypto.js';
import { redactTargetForAudit } from '../../shared/utils/masking.js';
import { appendAuditLogInTx } from '../audit/audit.service.js';
import { executeBoundedActionInTx } from '../executor/executor.service.js';
import { validateHumanDecisionPolicy } from '../policy-engine/policy-engine.service.js';
import { hydrateProposalDTO } from '../proposals/proposal.service.js';
import {
  assertActiveTestEnvironment,
  assertTargetBelongsToEnv,
} from '../security-gateway/guards.js';

export interface DecideProposalInput {
  env_id: string;
  proposal_id: string;
  analyst_id: string;
  analyst_role: AnalystRole;
  decision_type: DecisionType;
  override_action: ActionType | null;
  reason: string | null;
  analyst_reauth_method: ReauthMethod;
  customer_challenge_method: ReauthMethod;
  expected_proposal_hash?: string;
  idempotency_key?: string | null;
}

/**
 * Human-in-the-Loop Decision & Bounded Execution workflow inside `BEGIN IMMEDIATE`.
 *
 * Guarantees:
 * - Server-side recalculation of 13-field `proposal_hash` (never trusts client hash).
 * - Strict epoch check (`409 STALE_EPOCH_PROPOSAL`), expiration check (`409 PROPOSAL_EXPIRED`),
 *   closed check (`409 PROPOSAL_ALREADY_CLOSED`), integrity check (`409 PROPOSAL_INTEGRITY_ERROR`),
 *   and optional optimistic concurrency check (`409 PROPOSAL_STALE_VIEW`).
 * - Idempotency via `Idempotency-Key` + `UNIQUE(env_id, proposal_id)` in SQLite.
 * - Uses SQLite `SAVEPOINT` around Executor so any business execution failure rolls back
 *   target mutations completely while preserving `decision_humaine` and recording `EXECUTION_FAILED`.
 */
export function decideProposal(
  db: SqliteDatabase,
  input: DecideProposalInput,
): DecideProposalResult {
  const now = new Date();
  const nowIso = now.toISOString();

  const txOutcome = runInImmediateTransaction(
    db,
    (): { kind: 'ok'; result: DecideProposalResult } | { kind: 'expired'; expiresAt: string } => {
      const env = assertActiveTestEnvironment(db, input.env_id);

      // 1. Check idempotency key first
      const normalizedIdemKey = input.idempotency_key?.trim() || null;
      if (normalizedIdemKey) {
        const existingByKey = db
          .prepare('SELECT * FROM decision_humaine WHERE env_id = ? AND idempotency_key = ?')
          .get(input.env_id, normalizedIdemKey) as HumanDecisionRow | undefined;

        if (existingByKey) {
          if (existingByKey.proposal_id !== input.proposal_id) {
            throw new AppError(
              409,
              'IDEMPOTENCY_KEY_REUSED',
              `Idempotency-Key "${normalizedIdemKey}" was already used for another proposal.`,
            );
          }
          const existingProposal = db
            .prepare('SELECT * FROM proposition_action WHERE env_id = ? AND proposal_id = ?')
            .get(input.env_id, input.proposal_id) as ProposalRow;

          return {
            kind: 'ok',
            result: {
              idempotent_replay: true,
              decision: existingByKey,
              proposal: hydrateProposalDTO(db, existingProposal),
              execution_summary: {
                status: existingProposal.execution_status,
                executed_action: existingProposal.executed_action,
                error: existingProposal.execution_error,
                target_state_after: null,
              },
            },
          };
        }
      }

      // 2. Load proposal & verify env ownership
      const proposal = db
        .prepare('SELECT * FROM proposition_action WHERE proposal_id = ?')
        .get(input.proposal_id) as ProposalRow | undefined;

      if (!proposal) {
        throw new AppError(404, 'PROPOSAL_NOT_FOUND', `Proposal "${input.proposal_id}" not found.`);
      }
      if (proposal.env_id !== input.env_id) {
        throw new AppError(
          403,
          'CROSS_ENV_VIOLATION',
          `Proposal "${input.proposal_id}" does not belong to environment "${input.env_id}".`,
        );
      }

      // 3. Epoch check
      if (proposal.env_epoch !== env.current_epoch) {
        throw new AppError(
          409,
          'STALE_EPOCH_PROPOSAL',
          `Proposal belongs to epoch ${proposal.env_epoch}, but environment is now on epoch ${env.current_epoch}.`,
          { proposal_epoch: proposal.env_epoch, current_epoch: env.current_epoch },
        );
      }

      // 4. Proposal status check
      if (proposal.proposal_status === 'EXPIRED') {
        throw new AppError(
          409,
          'PROPOSAL_EXPIRED',
          `Proposal "${proposal.proposal_id}" has already expired.`,
        );
      }
      if (proposal.proposal_status !== 'PENDING') {
        throw new AppError(
          409,
          'PROPOSAL_ALREADY_CLOSED',
          `Proposal "${proposal.proposal_id}" is already closed (status: ${proposal.proposal_status}).`,
          { proposal_status: proposal.proposal_status },
        );
      }

      // 5. Expiration check — commit EXPIRED state transition, then throw 409 outside tx
      if (Date.parse(proposal.expires_at) < now.getTime()) {
        db.prepare(
          `UPDATE proposition_action
           SET proposal_status = 'EXPIRED', execution_status = 'SKIPPED', closed_at = ?
           WHERE env_id = ? AND proposal_id = ?`,
        ).run(nowIso, input.env_id, proposal.proposal_id);

        appendAuditLogInTx(db, {
          env_id: input.env_id,
          env_epoch: env.current_epoch,
          actor_type: 'POLICY_ENGINE',
          actor_id: 'policy_engine',
          action_code: 'PROPOSAL_EXPIRED',
          subject_type: 'PROPOSAL',
          subject_id: proposal.proposal_id,
          redacted_target: redactTargetForAudit(proposal.target_type, proposal.target_id),
          payload_summary: {
            expires_at: proposal.expires_at,
            detected_at: nowIso,
          },
          logged_at: nowIso,
        });

        return { kind: 'expired', expiresAt: proposal.expires_at };
      }

    // 6. Recalculate server-side 13-field proposal_hash
    let parsedRules: string[];
    try {
      const rawRules: unknown = JSON.parse(proposal.triggered_rules_json);
      if (!Array.isArray(rawRules)) {
        throw new Error('triggered_rules_json is not an array');
      }
      parsedRules = rawRules.map(String);
    } catch {
      throw new AppError(
        409,
        'PROPOSAL_INTEGRITY_ERROR',
        'Proposal triggered_rules_json is corrupted.',
      );
    }

    let recalculatedHash: string;
    try {
      recalculatedHash = computeProposalHash({
        env_epoch: proposal.env_epoch,
        env_id: proposal.env_id,
        event_id: proposal.event_id,
        execution_mode_snapshot: proposal.execution_mode_snapshot,
        expires_at: proposal.expires_at,
        facts_json: proposal.facts_json,
        policy_version: proposal.policy_version,
        proposal_id: proposal.proposal_id,
        proposed_action: proposal.proposed_action,
        risk_score: proposal.risk_score,
        target_id: proposal.target_id,
        target_type: proposal.target_type,
        triggered_rules: parsedRules,
      });
    } catch {
      throw new AppError(
        409,
        'PROPOSAL_INTEGRITY_ERROR',
        'Unable to canonicalize proposal facts for hash verification.',
      );
    }

    if (recalculatedHash !== proposal.proposal_hash) {
      throw new AppError(
        409,
        'PROPOSAL_INTEGRITY_ERROR',
        'Server-side SHA-256 proposal_hash mismatch: proposal integrity compromised.',
        {
          stored_hash: proposal.proposal_hash,
          recalculated_hash: recalculatedHash,
        },
      );
    }

    // 7. Optional client view concurrency check (client hash is NEVER authoritative, only detects stale UI view)
    if (
      input.expected_proposal_hash &&
      input.expected_proposal_hash.trim().toLowerCase() !== recalculatedHash
    ) {
      throw new AppError(
        409,
        'PROPOSAL_STALE_VIEW',
        'Client proposal_hash does not match server verified hash. Reload proposal before deciding.',
        {
          expected_proposal_hash: input.expected_proposal_hash,
          server_verified_hash: recalculatedHash,
        },
      );
    }

    // 8. Verify target still belongs to env_id
    assertTargetBelongsToEnv(db, input.env_id, proposal.target_type, proposal.target_id);

    // 9. Validate Policy Engine decision rules (role, reauth, matrix, reason)
    const { effective_action } = validateHumanDecisionPolicy({
      decision_type: input.decision_type,
      proposed_action: proposal.proposed_action,
      override_action: input.override_action,
      target_type: proposal.target_type,
      analyst_role: input.analyst_role,
      reason: input.reason,
      analyst_reauth_method: input.analyst_reauth_method,
      customer_challenge_method: input.customer_challenge_method,
    });

    // 10. Persist Human Decision
    const decisionId = generateUuid();
    const cleanedReason = input.reason?.trim() ? input.reason.trim() : null;

    db.prepare(
      `INSERT INTO decision_humaine (
        decision_id, env_id, proposal_id, analyst_id, analyst_role,
        decision_type, override_action, reason, analyst_reauth_method,
        customer_challenge_method, verified_proposal_hash, idempotency_key, decided_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      decisionId,
      input.env_id,
      proposal.proposal_id,
      input.analyst_id,
      input.analyst_role,
      input.decision_type,
      input.override_action,
      cleanedReason,
      input.analyst_reauth_method,
      input.customer_challenge_method,
      recalculatedHash,
      normalizedIdemKey,
      nowIso,
    );

    const decisionRow: HumanDecisionRow = {
      decision_id: decisionId,
      env_id: input.env_id,
      proposal_id: proposal.proposal_id,
      analyst_id: input.analyst_id,
      analyst_role: input.analyst_role,
      decision_type: input.decision_type,
      override_action: input.override_action,
      reason: cleanedReason,
      analyst_reauth_method: input.analyst_reauth_method,
      customer_challenge_method: input.customer_challenge_method,
      verified_proposal_hash: recalculatedHash,
      idempotency_key: normalizedIdemKey,
      decided_at: nowIso,
    };

    appendAuditLogInTx(db, {
      env_id: input.env_id,
      env_epoch: env.current_epoch,
      actor_type: 'ANALYST',
      actor_id: input.analyst_id,
      action_code: `HUMAN_DECISION_${input.decision_type}`,
      subject_type: 'PROPOSAL',
      subject_id: proposal.proposal_id,
      redacted_target: redactTargetForAudit(proposal.target_type, proposal.target_id),
      payload_summary: {
        decision_id: decisionId,
        analyst_role: input.analyst_role,
        decision_type: input.decision_type,
        effective_action,
        analyst_reauth_method: input.analyst_reauth_method,
        customer_challenge_method: input.customer_challenge_method,
        verified_proposal_hash: recalculatedHash,
      },
      logged_at: nowIso,
    });

    // 11. If REJECT -> close without execution
    if (input.decision_type === 'REJECT' || effective_action === null) {
      db.prepare(
        `UPDATE proposition_action
         SET proposal_status = 'DECIDED',
             execution_status = 'NOT_APPLICABLE',
             executed_action = NULL,
             execution_error = NULL,
             closed_at = ?
         WHERE env_id = ? AND proposal_id = ?`,
      ).run(nowIso, input.env_id, proposal.proposal_id);

      const updatedProposal = db
        .prepare('SELECT * FROM proposition_action WHERE env_id = ? AND proposal_id = ?')
        .get(input.env_id, proposal.proposal_id) as ProposalRow;

      return {
        kind: 'ok',
        result: {
          idempotent_replay: false,
          decision: decisionRow,
          proposal: hydrateProposalDTO(db, updatedProposal),
          execution_summary: {
            status: 'NOT_APPLICABLE',
            executed_action: null,
            error: null,
            target_state_after: null,
          },
        },
      };
    }

    // 12. Execute bounded action inside a SAVEPOINT so business execution errors
    // rollback target mutations while PRESERVING decision_humaine & recording EXECUTION_FAILED.
    db.exec('SAVEPOINT exec_bounded_action');
    let targetStateAfter: Record<string, unknown> | null = null;
    let executionError: string | null = null;
    let executionSucceeded = false;

    try {
      const execOut = executeBoundedActionInTx(db, {
        env_id: input.env_id,
        target_type: proposal.target_type,
        target_id: proposal.target_id,
        action: effective_action,
        context: 'HUMAN_DECISION',
        now_iso: nowIso,
      });
      targetStateAfter = execOut.target_state_after;
      executionSucceeded = true;
      db.exec('RELEASE SAVEPOINT exec_bounded_action');
    } catch (err) {
      db.exec('ROLLBACK TO SAVEPOINT exec_bounded_action');
      db.exec('RELEASE SAVEPOINT exec_bounded_action');

      if (err instanceof ExecutionBusinessError) {
        executionError = `${err.code}: ${err.message}`;
      } else {
        const message = err instanceof Error ? err.message : 'Unknown execution error';
        executionError = `EXECUTION_ERROR: ${message}`;
      }
      executionSucceeded = false;
    }

    if (executionSucceeded) {
      db.prepare(
        `UPDATE proposition_action
         SET proposal_status = 'DECIDED',
             execution_status = 'EXECUTED',
             executed_action = ?,
             execution_error = NULL,
             closed_at = ?
         WHERE env_id = ? AND proposal_id = ?`,
      ).run(effective_action, nowIso, input.env_id, proposal.proposal_id);

      appendAuditLogInTx(db, {
        env_id: input.env_id,
        env_epoch: env.current_epoch,
        actor_type: 'SYSTEM',
        actor_id: 'bounded_executor',
        action_code: 'ACTION_EXECUTED',
        subject_type: proposal.target_type,
        subject_id: proposal.target_id,
        redacted_target: redactTargetForAudit(proposal.target_type, proposal.target_id),
        payload_summary: {
          proposal_id: proposal.proposal_id,
          decision_id: decisionId,
          executed_action: effective_action,
          target_state_after: targetStateAfter,
        },
        logged_at: nowIso,
      });
    } else {
      db.prepare(
        `UPDATE proposition_action
         SET proposal_status = 'DECIDED',
             execution_status = 'EXECUTION_FAILED',
             executed_action = NULL,
             execution_error = ?,
             closed_at = ?
         WHERE env_id = ? AND proposal_id = ?`,
      ).run(executionError, nowIso, input.env_id, proposal.proposal_id);

      appendAuditLogInTx(db, {
        env_id: input.env_id,
        env_epoch: env.current_epoch,
        actor_type: 'SYSTEM',
        actor_id: 'bounded_executor',
        action_code: 'ACTION_EXECUTION_FAILED',
        subject_type: proposal.target_type,
        subject_id: proposal.target_id,
        redacted_target: redactTargetForAudit(proposal.target_type, proposal.target_id),
        payload_summary: {
          proposal_id: proposal.proposal_id,
          decision_id: decisionId,
          attempted_action: effective_action,
          execution_error: executionError,
        },
        logged_at: nowIso,
      });
    }

    const updatedProposal = db
      .prepare('SELECT * FROM proposition_action WHERE env_id = ? AND proposal_id = ?')
      .get(input.env_id, proposal.proposal_id) as ProposalRow;

    return {
      kind: 'ok',
      result: {
        idempotent_replay: false,
        decision: decisionRow,
        proposal: hydrateProposalDTO(db, updatedProposal),
        execution_summary: {
          status: updatedProposal.execution_status,
          executed_action: updatedProposal.executed_action,
          error: updatedProposal.execution_error,
          target_state_after: targetStateAfter,
        },
      },
    };
  });

  if (txOutcome.kind === 'expired') {
    throw new AppError(
      409,
      'PROPOSAL_EXPIRED',
      `Proposal "${input.proposal_id}" expired at ${txOutcome.expiresAt}.`,
      { expires_at: txOutcome.expiresAt },
    );
  }

  return txOutcome.result;
}
