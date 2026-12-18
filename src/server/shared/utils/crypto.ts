import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { ActionType, AiExecutionMode, TargetType } from '../../../shared/domain.js';
import {
  canonicalJsonStringify,
  normalizeFactsJson,
  normalizeTriggeredRules,
} from './canonical-json.js';

export const GENESIS_PREV_HASH = '0'.repeat(64);

export function generateUuid(): string {
  return randomUUID();
}

export function sha256Hex(utf8Payload: string): string {
  return createHash('sha256').update(utf8Payload, 'utf8').digest('hex');
}

export function constantTimeTokenEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

/**
 * Exact 13 fields required by SANDBOX_SPEC v2 Section 7 & Prompt Section 10.
 * Explicitly excludes untrusted_text and ai_rationale.
 */
export interface ProposalHashInput {
  env_epoch: number;
  env_id: string;
  event_id: string;
  execution_mode_snapshot: AiExecutionMode;
  expires_at: string;
  facts_json: string | Record<string, unknown>;
  policy_version: string;
  proposal_id: string;
  proposed_action: ActionType;
  risk_score: number;
  target_id: string;
  target_type: TargetType;
  triggered_rules: readonly string[];
}

export function computeProposalHash(input: ProposalHashInput): string {
  const canonicalPayload = {
    env_epoch: input.env_epoch,
    env_id: input.env_id,
    event_id: input.event_id,
    execution_mode_snapshot: input.execution_mode_snapshot,
    expires_at: input.expires_at,
    facts_json: normalizeFactsJson(input.facts_json),
    policy_version: input.policy_version,
    proposal_id: input.proposal_id,
    proposed_action: input.proposed_action,
    risk_score: input.risk_score,
    target_id: input.target_id,
    target_type: input.target_type,
    triggered_rules: normalizeTriggeredRules(input.triggered_rules),
  };

  return sha256Hex(canonicalJsonStringify(canonicalPayload));
}

export interface AuditHashInput {
  log_id: string;
  env_id: string;
  env_epoch: number;
  chain_seq: number;
  logged_at: string;
  actor_type: string;
  actor_id: string;
  action_code: string;
  subject_type: string;
  subject_id: string;
  redacted_target: string;
  payload_summary_json: string;
  prev_hash: string;
}

export function computeAuditEntryHash(input: AuditHashInput): string {
  const parsedSummary: unknown = JSON.parse(input.payload_summary_json);
  const canonicalPayload = {
    action_code: input.action_code,
    actor_id: input.actor_id,
    actor_type: input.actor_type,
    chain_seq: input.chain_seq,
    env_epoch: input.env_epoch,
    env_id: input.env_id,
    log_id: input.log_id,
    logged_at: input.logged_at,
    payload_summary: parsedSummary,
    prev_hash: input.prev_hash,
    redacted_target: input.redacted_target,
    subject_id: input.subject_id,
    subject_type: input.subject_type,
  };

  return sha256Hex(canonicalJsonStringify(canonicalPayload));
}
