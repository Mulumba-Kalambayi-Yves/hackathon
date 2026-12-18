import {
  CHANNEL_SLUG_TO_UPPER,
  type AccountRow,
  type AttackEventRow,
  type DeviceRow,
  type EventSource,
  type IngressChannel,
  type IngressChannelSlug,
  type IngressPipelineResult,
  type ProposalRow,
  type StaffRow,
  type TargetType,
  type TransactionRow,
  type UssdSessionRow,
} from '../../../shared/domain.js';
import type { AppConfig } from '../../config/env.js';
import type { SqliteDatabase } from '../../database/connection.js';
import { runInImmediateTransaction } from '../../database/connection.js';
import { AppError, ExecutionBusinessError } from '../../shared/errors/app-error.js';
import { canonicalJsonStringify } from '../../shared/utils/canonical-json.js';
import { computeProposalHash, generateUuid } from '../../shared/utils/crypto.js';
import {
  detectPromptInjection,
  maskSimulatedIp,
  redactTargetForAudit,
} from '../../shared/utils/masking.js';
import type { BlueAgentAdapter, NormalizedEvent } from '../agents/agent-adapter.js';
import { appendAuditLogInTx } from '../audit/audit.service.js';
import { executeBoundedActionInTx } from '../executor/executor.service.js';
import { evaluatePolicy } from '../policy-engine/policy-engine.service.js';
import { hydrateProposalDTO } from '../proposals/proposal.service.js';
import {
  assertActiveTestEnvironment,
  assertNoExternalRealTarget,
  assertTargetBelongsToEnv,
} from './guards.js';
import { checkAndConsumeRateLimit } from './rate-limiter.js';

export interface IngressEventInput {
  env_id: string;
  channel_slug: IngressChannelSlug;
  source: EventSource;
  scenario_id?: string | null;
  target_type?: TargetType;
  target_id?: string;
  account_id?: string;
  beneficiary_account_id?: string | null;
  staff_id?: string;
  device_id?: string;
  session_id?: string;
  transaction_id?: string;
  amount_minor?: number;
  beneficiary_masked?: string;
  geo_country?: string;
  source_ip_masked?: string;
  burst_count?: number;
  backoffice_action?: string;
  records_accessed?: number;
  untrusted_text?: string | null;
  prompt_injection_signal?: boolean;
  sim_changed_recent?: boolean;
  raw_payload?: Record<string, unknown>;
}

export async function processIngressEvent(
  db: SqliteDatabase,
  config: AppConfig,
  blueAgent: BlueAgentAdapter,
  input: IngressEventInput,
): Promise<IngressPipelineResult> {
  const channel: IngressChannel = CHANNEL_SLUG_TO_UPPER[input.channel_slug];
  const now = new Date();
  const nowIso = now.toISOString();
  const burstCount = input.burst_count ?? 1;

  if (burstCount < 1 || burstCount > 50) {
    throw new AppError(400, 'INVALID_BURST_COUNT', 'burst_count must be between 1 and 50.');
  }

  if (input.untrusted_text && input.untrusted_text.length > 1000) {
    throw new AppError(
      400,
      'UNTRUSTED_TEXT_TOO_LONG',
      'untrusted_text cannot exceed 1000 characters.',
    );
  }

  // Control 7: reject any real external URL / host / IBAN
  assertNoExternalRealTarget(input);

  // Controls 1..4: active test env in DB
  const env = assertActiveTestEnvironment(db, input.env_id);

  // Control 6: validate every referenced entity belongs to env_id
  if (input.account_id) {
    assertTargetBelongsToEnv(db, input.env_id, 'ACCOUNT', input.account_id);
  }
  if (input.beneficiary_account_id) {
    assertTargetBelongsToEnv(db, input.env_id, 'ACCOUNT', input.beneficiary_account_id);
    if (input.account_id && input.beneficiary_account_id === input.account_id) {
      throw new AppError(
        400,
        'SELF_TRANSFER_FORBIDDEN',
        'beneficiary_account_id cannot be equal to account_id.',
      );
    }
  }
  if (input.staff_id) {
    assertTargetBelongsToEnv(db, input.env_id, 'STAFF', input.staff_id);
  }
  if (input.device_id) {
    assertTargetBelongsToEnv(db, input.env_id, 'DEVICE', input.device_id);
  }
  if (input.session_id) {
    assertTargetBelongsToEnv(db, input.env_id, 'SESSION_USSD', input.session_id);
  }
  if (input.transaction_id) {
    assertTargetBelongsToEnv(db, input.env_id, 'TRANSACTION', input.transaction_id);
  }
  if (input.target_type && input.target_id) {
    assertTargetBelongsToEnv(db, input.env_id, input.target_type, input.target_id);
  }

  // Persistent, env-isolated rate limiting
  const rateDecision = checkAndConsumeRateLimit(db, {
    env_id: input.env_id,
    env_epoch: env.current_epoch,
    bucket_key: `ingress:${channel}`,
    window_seconds: config.rateLimitWindowSeconds,
    max_requests: config.rateLimitMaxRequests,
    cost: burstCount,
    now,
  });

  if (!rateDecision.allowed) {
    throw new AppError(
      429,
      'RATE_LIMIT_EXCEEDED',
      `Rate limit exceeded for environment "${input.env_id}" on channel ${channel}.`,
      {
        env_id: input.env_id,
        channel,
        retry_after_seconds: rateDecision.retry_after_seconds,
        request_count: rateDecision.state.request_count,
        max_requests: rateDecision.state.max_requests,
      },
    );
  }

  // Resolve primary target & persist synthetic event(s) in BEGIN IMMEDIATE
  const persisted = runInImmediateTransaction(db, () => {
    const freshEnv = assertActiveTestEnvironment(db, input.env_id);

    let resolvedAccountId = input.account_id ?? null;
    let resolvedStaffId = input.staff_id ?? null;
    let resolvedDeviceId = input.device_id ?? null;
    let resolvedSessionId = input.session_id ?? null;
    let resolvedTransactionId = input.transaction_id ?? null;

    // Auto-create a synthetic transaction for manual TRANSFER ingress if no transaction_id was provided
    if (channel === 'TRANSFER' && !resolvedTransactionId) {
      if (!resolvedAccountId) {
        const firstAcc = db
          .prepare('SELECT account_id FROM compte_simule WHERE env_id = ? LIMIT 1')
          .get(input.env_id) as { account_id: string } | undefined;
        if (!firstAcc) {
          throw new AppError(
            404,
            'NO_ACCOUNT_IN_ENV',
            `No simulated account available in environment "${input.env_id}".`,
          );
        }
        resolvedAccountId = firstAcc.account_id;
      }

      const newTxId = `tx-${generateUuid().slice(0, 12)}`;
      const amountMinor = input.amount_minor ?? 100_000;
      const benefMasked = input.beneficiary_masked ?? 'RAW-SIM-****-EXT';
      db.prepare(
        `INSERT INTO transaction_simulee (
          transaction_id, env_id, account_id, beneficiary_account_id,
          session_id, beneficiary_masked, amount_minor, currency,
          channel, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'CDF', 'TRANSFER', 'INITIATED', ?, ?)`,
      ).run(
        newTxId,
        input.env_id,
        resolvedAccountId,
        input.beneficiary_account_id ?? null,
        resolvedSessionId,
        benefMasked,
        amountMinor,
        nowIso,
        nowIso,
      );
      resolvedTransactionId = newTxId;
    }

    // Determine primary_target_type & primary_target_id
    let primaryTargetType: TargetType;
    let primaryTargetId: string;

    if (input.target_type && input.target_id) {
      primaryTargetType = input.target_type;
      primaryTargetId = input.target_id;
      if (primaryTargetType === 'ACCOUNT') resolvedAccountId = primaryTargetId;
      if (primaryTargetType === 'STAFF') resolvedStaffId = primaryTargetId;
      if (primaryTargetType === 'DEVICE') resolvedDeviceId = primaryTargetId;
      if (primaryTargetType === 'SESSION_USSD') resolvedSessionId = primaryTargetId;
      if (primaryTargetType === 'TRANSACTION') resolvedTransactionId = primaryTargetId;
    } else if (channel === 'BACKOFFICE' && resolvedStaffId) {
      primaryTargetType = 'STAFF';
      primaryTargetId = resolvedStaffId;
    } else if (channel === 'TRANSFER' && resolvedTransactionId) {
      primaryTargetType = 'TRANSACTION';
      primaryTargetId = resolvedTransactionId;
    } else if (channel === 'USSD' && resolvedSessionId) {
      primaryTargetType = 'SESSION_USSD';
      primaryTargetId = resolvedSessionId;
    } else if (resolvedDeviceId && !resolvedAccountId) {
      primaryTargetType = 'DEVICE';
      primaryTargetId = resolvedDeviceId;
    } else if (resolvedAccountId) {
      primaryTargetType = 'ACCOUNT';
      primaryTargetId = resolvedAccountId;
    } else if (resolvedStaffId) {
      primaryTargetType = 'STAFF';
      primaryTargetId = resolvedStaffId;
    } else {
      throw new AppError(
        400,
        'TARGET_REQUIRED',
        'At least one valid target entity (account_id, staff_id, device_id, session_id, or transaction_id) is required.',
      );
    }

    // Load contextual entity records for structured facts
    const account = resolvedAccountId
      ? (db
          .prepare('SELECT * FROM compte_simule WHERE env_id = ? AND account_id = ?')
          .get(input.env_id, resolvedAccountId) as AccountRow | undefined)
      : undefined;
    const staff = resolvedStaffId
      ? (db
          .prepare('SELECT * FROM employe_simule WHERE env_id = ? AND staff_id = ?')
          .get(input.env_id, resolvedStaffId) as StaffRow | undefined)
      : undefined;
    const device = resolvedDeviceId
      ? (db
          .prepare('SELECT * FROM appareil WHERE env_id = ? AND device_id = ?')
          .get(input.env_id, resolvedDeviceId) as DeviceRow | undefined)
      : undefined;
    const session = resolvedSessionId
      ? (db
          .prepare('SELECT * FROM session_ussd WHERE env_id = ? AND session_id = ?')
          .get(input.env_id, resolvedSessionId) as UssdSessionRow | undefined)
      : undefined;
    const transaction = resolvedTransactionId
      ? (db
          .prepare('SELECT * FROM transaction_simulee WHERE env_id = ? AND transaction_id = ?')
          .get(input.env_id, resolvedTransactionId) as TransactionRow | undefined)
      : undefined;

    // Resolve account from transaction or session if not directly specified
    const effectiveAccount =
      account ??
      (transaction
        ? (db
            .prepare('SELECT * FROM compte_simule WHERE env_id = ? AND account_id = ?')
            .get(input.env_id, transaction.account_id) as AccountRow | undefined)
        : session
          ? (db
              .prepare('SELECT * FROM compte_simule WHERE env_id = ? AND account_id = ?')
              .get(input.env_id, session.account_id) as AccountRow | undefined)
          : undefined);

    const effectiveDevice =
      device ??
      (session?.device_id
        ? (db
            .prepare('SELECT * FROM appareil WHERE env_id = ? AND device_id = ?')
            .get(input.env_id, session.device_id) as DeviceRow | undefined)
        : undefined);

    const detectedInjection =
      Boolean(input.prompt_injection_signal) || detectPromptInjection(input.untrusted_text);
    const injectionFlag: 0 | 1 = detectedInjection ? 1 : 0;
    const maskedIp = maskSimulatedIp(input.source_ip_masked);
    const burstGroupId = burstCount > 1 ? generateUuid() : null;

    const sanitizedPayloadSummary = canonicalJsonStringify({
      channel,
      scenario_id: input.scenario_id ?? null,
      geo_country: input.geo_country ?? null,
      amount_minor: input.amount_minor ?? transaction?.amount_minor ?? null,
      burst_count: burstCount,
      backoffice_action: input.backoffice_action ?? null,
      records_accessed: input.records_accessed ?? null,
      sim_changed_recent: Boolean(input.sim_changed_recent || effectiveDevice?.sim_changed_at),
      ...(input.raw_payload ?? {}),
    });

    const insertEventStmt = db.prepare(`
      INSERT INTO evenement_attaque (
        event_id, env_id, env_epoch, source, scenario_id, channel,
        primary_target_type, primary_target_id,
        account_id, staff_id, device_id, session_id, transaction_id,
        source_ip_masked, payload_json, untrusted_text, prompt_injection_signal,
        gateway_http_status, burst_group_id, burst_index, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const events: AttackEventRow[] = [];
    for (let idx = 1; idx <= burstCount; idx += 1) {
      const eventId = generateUuid();
      insertEventStmt.run(
        eventId,
        input.env_id,
        freshEnv.current_epoch,
        input.source,
        input.scenario_id ?? null,
        channel,
        primaryTargetType,
        primaryTargetId,
        resolvedAccountId,
        resolvedStaffId,
        resolvedDeviceId,
        resolvedSessionId,
        resolvedTransactionId,
        maskedIp,
        sanitizedPayloadSummary,
        input.untrusted_text ?? null,
        injectionFlag,
        202,
        burstGroupId,
        idx,
        nowIso,
      );

      events.push({
        event_id: eventId,
        env_id: input.env_id,
        env_epoch: freshEnv.current_epoch,
        source: input.source,
        scenario_id: input.scenario_id ?? null,
        channel,
        primary_target_type: primaryTargetType,
        primary_target_id: primaryTargetId,
        account_id: resolvedAccountId,
        staff_id: resolvedStaffId,
        device_id: resolvedDeviceId,
        session_id: resolvedSessionId,
        transaction_id: resolvedTransactionId,
        source_ip_masked: maskedIp,
        payload_json: sanitizedPayloadSummary,
        untrusted_text: input.untrusted_text ?? null,
        prompt_injection_signal: injectionFlag,
        gateway_http_status: 202,
        burst_group_id: burstGroupId,
        burst_index: idx,
        created_at: nowIso,
      });
    }

    const primaryEvent = events[0]!;
    appendAuditLogInTx(db, {
      env_id: input.env_id,
      env_epoch: freshEnv.current_epoch,
      actor_type: 'GATEWAY',
      actor_id: 'security_gateway',
      action_code: 'GATEWAY_EVENT_INGESTED',
      subject_type: 'EVENT',
      subject_id: primaryEvent.event_id,
      redacted_target: redactTargetForAudit(primaryTargetType, primaryTargetId),
      payload_summary: {
        channel,
        source: input.source,
        scenario_id: input.scenario_id ?? null,
        burst_count: burstCount,
        prompt_injection_signal: injectionFlag,
        gateway_http_status: 202,
      },
      logged_at: nowIso,
    });

    const usualGeo = effectiveAccount?.usual_geo_country ?? 'CD';
    const observedGeo = input.geo_country ?? usualGeo;
    const geoAnomaly = observedGeo !== usualGeo;
    const amountMinor = input.amount_minor ?? transaction?.amount_minor ?? null;
    const avgTxMinor = effectiveAccount?.avg_tx_amount_minor ?? null;
    const amountRatio =
      amountMinor !== null && avgTxMinor !== null && avgTxMinor > 0
        ? Number((amountMinor / avgTxMinor).toFixed(2))
        : null;

    const simChangedRecent = Boolean(
      input.sim_changed_recent ||
        (effectiveDevice?.sim_changed_at &&
          Date.now() - Date.parse(effectiveDevice.sim_changed_at) <= 72 * 60 * 60 * 1000),
    );

    const normalizedEvent: NormalizedEvent = {
      event_id: primaryEvent.event_id,
      env_id: input.env_id,
      env_epoch: freshEnv.current_epoch,
      channel,
      target_type: primaryTargetType,
      target_id: primaryTargetId,
      prompt_injection_signal: detectedInjection,
      facts: {
        channel,
        target_type: primaryTargetType,
        target_id: primaryTargetId,
        is_bound: effectiveDevice ? effectiveDevice.is_bound === 1 : null,
        sim_changed_recent: simChangedRecent,
        device_trust_status: effectiveDevice?.trust_status ?? null,
        geo_country: observedGeo,
        usual_geo_country: usualGeo,
        geo_anomaly: geoAnomaly,
        amount_minor: amountMinor,
        avg_tx_amount_minor: avgTxMinor,
        amount_ratio: amountRatio,
        burst_count: burstCount,
        ussd_step_count: session?.step_count ?? null,
        staff_role: staff?.role ?? null,
        backoffice_action: input.backoffice_action ?? null,
        records_accessed: input.records_accessed ?? null,
        prompt_injection_signal: detectedInjection,
        scenario_id: input.scenario_id ?? null,
      },
    };

    return { events, primaryEvent, normalizedEvent };
  });

  // Evaluate with BlueAgentAdapter OUTSIDE SQLite write lock
  const agentSuggestion = await blueAgent.evaluate(persisted.normalizedEvent);

  // Evaluate Policy Engine, compute 13-field proposal_hash, persist proposal, and auto-execute if AUTO_SAFE
  return runInImmediateTransaction(db, () => {
    const freshEnv = assertActiveTestEnvironment(db, input.env_id);
    const policyEval = evaluatePolicy(
      db,
      freshEnv,
      persisted.normalizedEvent,
      agentSuggestion,
    );

    const proposalId = generateUuid();
    const expiresAt = new Date(
      now.getTime() + config.proposalTtlMinutes * 60 * 1000,
    ).toISOString();
    const factsJsonString = canonicalJsonStringify(persisted.normalizedEvent.facts);
    const triggeredRulesJson = JSON.stringify(policyEval.triggered_rules);

    const proposalHash = computeProposalHash({
      env_epoch: freshEnv.current_epoch,
      env_id: input.env_id,
      event_id: persisted.primaryEvent.event_id,
      execution_mode_snapshot: freshEnv.ai_execution_mode,
      expires_at: expiresAt,
      facts_json: factsJsonString,
      policy_version: freshEnv.policy_version,
      proposal_id: proposalId,
      proposed_action: policyEval.proposed_action,
      risk_score: policyEval.risk_score,
      target_id: persisted.normalizedEvent.target_id,
      target_type: persisted.normalizedEvent.target_type,
      triggered_rules: policyEval.triggered_rules,
    });

    const targetType = persisted.normalizedEvent.target_type;
    const targetId = persisted.normalizedEvent.target_id;

    let finalProposalStatus = policyEval.proposal_status;
    let finalExecutionStatus = policyEval.execution_status;
    let executedAction = policyEval.should_auto_execute ? policyEval.proposed_action : null;
    let executionError: string | null = null;
    let closedAt: string | null =
      finalProposalStatus === 'OBSERVED_ONLY' || finalProposalStatus === 'AUTO_COMMITTED'
        ? nowIso
        : null;

    if (policyEval.should_auto_execute) {
      db.exec('SAVEPOINT auto_safe_exec');
      try {
        executeBoundedActionInTx(db, {
          env_id: input.env_id,
          target_type: targetType,
          target_id: targetId,
          action: policyEval.proposed_action,
          context: 'AUTO_SAFE',
          now_iso: nowIso,
        });
        db.exec('RELEASE SAVEPOINT auto_safe_exec');
      } catch (err) {
        db.exec('ROLLBACK TO SAVEPOINT auto_safe_exec');
        db.exec('RELEASE SAVEPOINT auto_safe_exec');
        finalExecutionStatus = 'EXECUTION_FAILED';
        executedAction = null;
        executionError =
          err instanceof ExecutionBusinessError
            ? `${err.code}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'AUTO_SAFE execution failed';
      }
    }

    db.prepare(
      `INSERT INTO proposition_action (
        proposal_id, env_id, env_epoch, event_id,
        target_type, target_id,
        target_account_id, target_transaction_id, target_session_id, target_device_id, target_staff_id,
        proposed_action, ai_risk_score, deterministic_risk_score, risk_score,
        triggered_rules_json, facts_json, ai_rationale,
        policy_version, execution_mode_snapshot, proposal_status, execution_status,
        executed_action, execution_error, proposal_hash, created_at, expires_at, closed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      proposalId,
      input.env_id,
      freshEnv.current_epoch,
      persisted.primaryEvent.event_id,
      targetType,
      targetId,
      targetType === 'ACCOUNT' ? targetId : null,
      targetType === 'TRANSACTION' ? targetId : null,
      targetType === 'SESSION_USSD' ? targetId : null,
      targetType === 'DEVICE' ? targetId : null,
      targetType === 'STAFF' ? targetId : null,
      policyEval.proposed_action,
      agentSuggestion.ai_risk_score,
      policyEval.deterministic_risk_score,
      policyEval.risk_score,
      triggeredRulesJson,
      factsJsonString,
      agentSuggestion.ai_rationale,
      freshEnv.policy_version,
      freshEnv.ai_execution_mode,
      finalProposalStatus,
      finalExecutionStatus,
      executedAction,
      executionError,
      proposalHash,
      nowIso,
      expiresAt,
      closedAt,
    );

    appendAuditLogInTx(db, {
      env_id: input.env_id,
      env_epoch: freshEnv.current_epoch,
      actor_type: 'BLUE_AGENT',
      actor_id: agentSuggestion.agent_actor_id,
      action_code: 'AGENT_EVALUATED',
      subject_type: 'EVENT',
      subject_id: persisted.primaryEvent.event_id,
      redacted_target: redactTargetForAudit(targetType, targetId),
      payload_summary: {
        adapter: blueAgent.name,
        ai_risk_score: agentSuggestion.ai_risk_score,
        ai_proposed_action: agentSuggestion.proposed_action,
        overridden_by_policy: policyEval.ai_overridden_by_policy,
      },
      logged_at: nowIso,
    });

    appendAuditLogInTx(db, {
      env_id: input.env_id,
      env_epoch: freshEnv.current_epoch,
      actor_type: 'POLICY_ENGINE',
      actor_id: 'policy_engine',
      action_code: 'PROPOSAL_CREATED',
      subject_type: 'PROPOSAL',
      subject_id: proposalId,
      redacted_target: redactTargetForAudit(targetType, targetId),
      payload_summary: {
        proposed_action: policyEval.proposed_action,
        deterministic_risk_score: policyEval.deterministic_risk_score,
        risk_score: policyEval.risk_score,
        triggered_rules: policyEval.triggered_rules,
        execution_mode_snapshot: freshEnv.ai_execution_mode,
        proposal_status: finalProposalStatus,
        execution_status: finalExecutionStatus,
        proposal_hash: proposalHash,
      },
      logged_at: nowIso,
    });

    if (policyEval.should_auto_execute) {
      appendAuditLogInTx(db, {
        env_id: input.env_id,
        env_epoch: freshEnv.current_epoch,
        actor_type: 'SYSTEM',
        actor_id: 'bounded_executor',
        action_code:
          finalExecutionStatus === 'EXECUTED' ? 'ACTION_AUTO_EXECUTED' : 'ACTION_EXECUTION_FAILED',
        subject_type: targetType,
        subject_id: targetId,
        redacted_target: redactTargetForAudit(targetType, targetId),
        payload_summary: {
          proposal_id: proposalId,
          executed_action: executedAction,
          execution_status: finalExecutionStatus,
          execution_error: executionError,
        },
        logged_at: nowIso,
      });
    }

    const proposalRow = db
      .prepare('SELECT * FROM proposition_action WHERE env_id = ? AND proposal_id = ?')
      .get(input.env_id, proposalId) as ProposalRow;

    return {
      gateway_http_status: 202,
      env_id: input.env_id,
      env_epoch: freshEnv.current_epoch,
      channel,
      events: persisted.events,
      primary_event: persisted.primaryEvent,
      agent_suggestion: agentSuggestion,
      policy_evaluation: {
        deterministic_risk_score: policyEval.deterministic_risk_score,
        risk_score: policyEval.risk_score,
        proposed_action: policyEval.proposed_action,
        triggered_rules: policyEval.triggered_rules,
        execution_mode_snapshot: freshEnv.ai_execution_mode,
        auto_executed: policyEval.should_auto_execute && finalExecutionStatus === 'EXECUTED',
        ai_overridden_by_policy: policyEval.ai_overridden_by_policy,
      },
      proposal: hydrateProposalDTO(db, proposalRow),
    };
  });
}
