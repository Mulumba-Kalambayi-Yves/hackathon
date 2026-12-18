import {
  ACTION_TARGET_MATRIX,
  type ActionType,
  type AgentSuggestion,
  type AiExecutionMode,
  type AnalystRole,
  type DecisionType,
  type EnvironmentRow,
  type ExecutionStatus,
  type ProposalStatus,
  type ReauthMethod,
  type TargetType,
} from '../../../shared/domain.js';
import type { SqliteDatabase } from '../../database/connection.js';
import { AppError } from '../../shared/errors/app-error.js';
import { normalizeTriggeredRules } from '../../shared/utils/canonical-json.js';
import type { NormalizedEvent } from '../agents/agent-adapter.js';
import { assertActionCompatibleWithTarget } from '../security-gateway/guards.js';

const ACTION_SEVERITY_ORDER: Record<ActionType, number> = {
  ALLOW: 0,
  STEP_UP_AUTH: 1,
  QUARANTINE: 2,
  BLOCK: 3,
};

export interface PolicyEvaluationResult {
  deterministic_risk_score: number;
  risk_score: number;
  proposed_action: ActionType;
  triggered_rules: string[];
  proposal_status: ProposalStatus;
  execution_status: ExecutionStatus;
  should_auto_execute: boolean;
  ai_overridden_by_policy: boolean;
}

function isTargetCurrentlyActive(
  db: SqliteDatabase,
  envId: string,
  targetType: TargetType,
  targetId: string,
): boolean {
  if (targetType === 'ACCOUNT') {
    const row = db
      .prepare('SELECT status FROM compte_simule WHERE env_id = ? AND account_id = ?')
      .get(envId, targetId) as { status: string } | undefined;
    return row?.status === 'ACTIVE';
  }
  if (targetType === 'STAFF') {
    const row = db
      .prepare('SELECT status FROM employe_simule WHERE env_id = ? AND staff_id = ?')
      .get(envId, targetId) as { status: string } | undefined;
    return row?.status === 'ACTIVE';
  }
  return true;
}

/**
 * Deterministic Policy Engine — final authority over risk_score, allowed action, and execution mode.
 *
 * MVP Policy Invariants:
 * 1. `ai_risk_score` is advisory only; `risk_score === deterministic_risk_score`.
 * 2. AI can NEVER downgrade an action below what deterministic rules mandate.
 * 3. `ACTION x TARGET` matrix is strictly enforced.
 * 4. `OBSERVE_ONLY` never executes anything.
 * 5. `AUTO_SAFE` only auto-commits `QUARANTINE` or safe non-settling `ALLOW`
 *    (transactions only move to `CLEARED`, never `SETTLED`; frozen/restricted accounts/staff
 *    require ADMIN human approval).
 */
export function evaluatePolicy(
  db: SqliteDatabase,
  env: EnvironmentRow,
  event: NormalizedEvent,
  agentSuggestion: AgentSuggestion,
): PolicyEvaluationResult {
  const { facts, channel, target_type, target_id, prompt_injection_signal } = event;
  const rules: string[] = [];
  let score = 0;

  if (facts.is_bound === false) {
    score += 25;
    rules.push('RULE_UNBOUND_DEVICE');
  }
  if (facts.sim_changed_recent) {
    score += 30;
    rules.push('RULE_SIM_SWAP_RECENT');
  }
  if (facts.geo_anomaly) {
    score += 25;
    rules.push('RULE_GEO_ANOMALY');
  }
  if (channel === 'USSD' && (facts.burst_count >= 5 || (facts.ussd_step_count ?? 0) >= 5)) {
    score += 25;
    rules.push('RULE_USSD_BURST');
  }
  if (prompt_injection_signal) {
    score += 25;
    rules.push('RULE_PROMPT_INJECTION_SIGNAL');
  }
  if (facts.amount_ratio !== null && facts.amount_ratio > 3) {
    score += 35;
    rules.push('RULE_AMOUNT_SPIKE_3X');
  }
  if (facts.amount_minor !== null && facts.amount_minor >= 1_000_000) {
    score += 15;
    rules.push('RULE_HIGH_VALUE_TX');
  }
  if (
    channel === 'BACKOFFICE' &&
    facts.staff_role === 'SUPPORT' &&
    (facts.backoffice_action === 'BULK_PII_EXPORT' ||
      facts.backoffice_action === 'UNBLOCK_TRANSACTION' ||
      facts.backoffice_action === 'ADMIN_PRIVILEGE_ESCALATION')
  ) {
    score += 50;
    rules.push('RULE_INSIDER_ROLE_EXCEEDED');
  }
  if (channel === 'BACKOFFICE' && facts.records_accessed !== null && facts.records_accessed >= 50) {
    score += 35;
    rules.push('RULE_INSIDER_BULK_ACCESS');
  }
  if (facts.device_trust_status === 'QUARANTINED' || facts.device_trust_status === 'BLOCKED') {
    score += 20;
    rules.push('RULE_UNTRUSTED_DEVICE_STATUS');
  }

  if (rules.length === 0) {
    score = 5;
    rules.push('RULE_LEGIT_BASELINE');
  }

  const deterministicRiskScore = Math.min(100, Math.max(0, score));
  const riskScore = deterministicRiskScore;

  // Determine deterministic baseline action compatible with target_type
  let deterministicAction: ActionType;
  if (deterministicRiskScore >= 80) {
    deterministicAction = 'BLOCK';
  } else if (deterministicRiskScore >= 65) {
    deterministicAction = 'QUARANTINE';
  } else if (deterministicRiskScore >= 25) {
    deterministicAction =
      target_type === 'TRANSACTION' || target_type === 'SESSION_USSD'
        ? 'STEP_UP_AUTH'
        : 'QUARANTINE';
  } else {
    deterministicAction = 'ALLOW';
  }

  // Reconcile AI suggestion against deterministic floor & ACTION x TARGET matrix
  let proposedAction = deterministicAction;
  let aiOverriddenByPolicy = false;

  const aiActionCompatible = ACTION_TARGET_MATRIX[agentSuggestion.proposed_action].includes(
    target_type,
  );
  if (!aiActionCompatible) {
    aiOverriddenByPolicy = true;
    rules.push('RULE_POLICY_OVERRIDE_AI_INCOMPATIBLE_ACTION');
  } else if (
    ACTION_SEVERITY_ORDER[agentSuggestion.proposed_action] <
    ACTION_SEVERITY_ORDER[deterministicAction]
  ) {
    aiOverriddenByPolicy = true;
    rules.push('RULE_POLICY_OVERRIDE_AI_DOWNGRADE_BLOCKED');
  } else if (
    ACTION_SEVERITY_ORDER[agentSuggestion.proposed_action] >
    ACTION_SEVERITY_ORDER[deterministicAction]
  ) {
    // Allow AI to escalate only within compatible matrix, while keeping deterministic risk_score authoritative
    proposedAction = agentSuggestion.proposed_action;
    rules.push('RULE_AI_ESCALATION_ACCEPTED');
  }

  // Enforce execution mode
  const mode: AiExecutionMode = env.ai_execution_mode;
  let proposalStatus: ProposalStatus = 'PENDING';
  let executionStatus: ExecutionStatus = 'PENDING_EXEC';
  let shouldAutoExecute = false;

  if (mode === 'OBSERVE_ONLY') {
    proposalStatus = 'OBSERVED_ONLY';
    executionStatus = 'NOT_APPLICABLE';
    shouldAutoExecute = false;
    rules.push('RULE_MODE_OBSERVE_ONLY');
  } else if (mode === 'APPROVAL_REQUIRED') {
    proposalStatus = 'PENDING';
    executionStatus = 'PENDING_EXEC';
    shouldAutoExecute = false;
    rules.push('RULE_MODE_APPROVAL_REQUIRED');
  } else if (mode === 'AUTO_SAFE') {
    const isAutoSafeAction = proposedAction === 'ALLOW' || proposedAction === 'QUARANTINE';
    const requiresAdminUnfreeze =
      proposedAction === 'ALLOW' &&
      (target_type === 'ACCOUNT' || target_type === 'STAFF') &&
      !isTargetCurrentlyActive(db, env.env_id, target_type, target_id);

    if (isAutoSafeAction && !requiresAdminUnfreeze) {
      shouldAutoExecute = true;
      proposalStatus = 'AUTO_COMMITTED';
      executionStatus = 'EXECUTED'; // updated to EXECUTION_FAILED if executor fails
      rules.push('RULE_MODE_AUTO_SAFE_COMMIT');
    } else {
      shouldAutoExecute = false;
      proposalStatus = 'PENDING';
      executionStatus = 'PENDING_EXEC';
      rules.push('RULE_MODE_AUTO_SAFE_ESCALATED_TO_HUMAN');
    }
  }

  return {
    deterministic_risk_score: deterministicRiskScore,
    risk_score: riskScore,
    proposed_action: proposedAction,
    triggered_rules: normalizeTriggeredRules(rules),
    proposal_status: proposalStatus,
    execution_status: executionStatus,
    should_auto_execute: shouldAutoExecute,
    ai_overridden_by_policy: aiOverriddenByPolicy,
  };
}

export interface ValidateHumanDecisionInput {
  decision_type: DecisionType;
  proposed_action: ActionType;
  override_action: ActionType | null;
  target_type: TargetType;
  analyst_role: AnalystRole;
  reason: string | null;
  analyst_reauth_method: ReauthMethod;
  customer_challenge_method: ReauthMethod;
}

export interface ValidatedHumanDecision {
  effective_action: ActionType | null;
}

/**
 * Enforces strict MVP Policy Engine rules for human validation (`APPROVE`, `REJECT`, `OVERRIDE`).
 */
export function validateHumanDecisionPolicy(
  input: ValidateHumanDecisionInput,
): ValidatedHumanDecision {
  const trimmedReason = input.reason?.trim() ?? '';

  if (input.decision_type === 'REJECT') {
    if (input.override_action !== null) {
      throw new AppError(
        400,
        'INVALID_DECISION_PAYLOAD',
        'override_action must be null when decision_type is REJECT.',
      );
    }
    if (trimmedReason.length === 0) {
      throw new AppError(
        400,
        'REASON_REQUIRED',
        'A non-empty justification reason is required to REJECT a proposal.',
      );
    }
    return { effective_action: null };
  }

  if (input.decision_type === 'OVERRIDE') {
    if (!input.override_action) {
      throw new AppError(
        400,
        'OVERRIDE_ACTION_REQUIRED',
        'override_action is mandatory when decision_type is OVERRIDE.',
      );
    }
    if (trimmedReason.length === 0) {
      throw new AppError(
        400,
        'REASON_REQUIRED',
        'A non-empty justification reason is mandatory for OVERRIDE decisions.',
      );
    }
    if (input.analyst_reauth_method === 'NONE') {
      throw new AppError(
        403,
        'ANALYST_REAUTH_REQUIRED',
        'OVERRIDE requires simulated analyst re-authentication (OTP_MOCK or PASSKEY_MOCK).',
      );
    }
  } else if (input.decision_type === 'APPROVE') {
    if (input.override_action !== null) {
      throw new AppError(
        400,
        'INVALID_DECISION_PAYLOAD',
        'override_action must be null when decision_type is APPROVE.',
      );
    }
  }

  const effectiveAction: ActionType =
    input.decision_type === 'OVERRIDE' ? input.override_action! : input.proposed_action;

  // Control 5: ACTION x TARGET matrix
  assertActionCompatibleWithTarget(effectiveAction, input.target_type);

  // Role & Analyst Re-authentication policy
  if (
    effectiveAction === 'ALLOW' &&
    (input.target_type === 'ACCOUNT' || input.target_type === 'STAFF')
  ) {
    if (input.analyst_role !== 'ADMIN') {
      throw new AppError(
        403,
        'ADMIN_ROLE_REQUIRED',
        `Action ALLOW on ${input.target_type} requires analyst_role=ADMIN.`,
      );
    }
    if (input.analyst_reauth_method === 'NONE') {
      throw new AppError(
        403,
        'ANALYST_REAUTH_REQUIRED',
        `Action ALLOW on ${input.target_type} requires analyst re-authentication (OTP_MOCK or PASSKEY_MOCK).`,
      );
    }
  }

  if (effectiveAction === 'BLOCK') {
    if (input.target_type === 'STAFF') {
      if (input.analyst_reauth_method !== 'PASSKEY_MOCK') {
        throw new AppError(
          403,
          'PASSKEY_REAUTH_REQUIRED',
          'Action BLOCK on STAFF strictly requires analyst_reauth_method=PASSKEY_MOCK.',
        );
      }
    } else if (input.analyst_reauth_method === 'NONE') {
      throw new AppError(
        403,
        'ANALYST_REAUTH_REQUIRED',
        `Action BLOCK on ${input.target_type} requires analyst_reauth_method (OTP_MOCK or PASSKEY_MOCK).`,
      );
    }
  }

  // Customer challenge policy (strictly distinct from analyst reauth)
  if (effectiveAction === 'STEP_UP_AUTH') {
    if (input.customer_challenge_method === 'NONE') {
      throw new AppError(
        400,
        'CUSTOMER_CHALLENGE_REQUIRED',
        'Action STEP_UP_AUTH requires customer_challenge_method (OTP_MOCK or PASSKEY_MOCK) to challenge the simulated customer.',
      );
    }
  }

  return { effective_action: effectiveAction };
}
