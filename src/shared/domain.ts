export type EnvType = 'TARGET_SIM' | 'SANDBOX_LAB';
export type AiExecutionMode = 'OBSERVE_ONLY' | 'APPROVAL_REQUIRED' | 'AUTO_SAFE';
export type EnvStatus = 'ACTIVE' | 'RESETTING' | 'ARCHIVED';
export type Currency = 'CDF' | 'USD';
export type AccountStatus = 'ACTIVE' | 'RESTRICTED' | 'FROZEN';
export type StaffRole = 'SUPPORT' | 'TELLER' | 'BACKOFFICE_OP' | 'ADMIN';
export type StaffStatus = 'ACTIVE' | 'RESTRICTED' | 'SUSPENDED';
export type DeviceTrustStatus = 'TRUSTED' | 'UNKNOWN' | 'QUARANTINED' | 'BLOCKED';
export type UssdSessionState =
  | 'OPEN'
  | 'AWAITING_STEP_UP'
  | 'QUARANTINED'
  | 'TERMINATED'
  | 'EXPIRED';
export type TxChannel = 'USSD' | 'TRANSFER';
export type TxStatus =
  | 'INITIATED'
  | 'ON_HOLD'
  | 'AWAITING_STEP_UP'
  | 'CLEARED'
  | 'BLOCKED'
  | 'SETTLED';
export type IngressChannel = 'LOGIN' | 'USSD' | 'TRANSFER' | 'BACKOFFICE';
export type IngressChannelSlug = 'login' | 'ussd' | 'transfer' | 'backoffice';
export type EventSource = 'SCENARIO_RUNNER' | 'MANUAL_RED_INPUT' | 'INTERNAL_INGRESS';
export type TargetType = 'ACCOUNT' | 'TRANSACTION' | 'SESSION_USSD' | 'DEVICE' | 'STAFF';
export type ActionType = 'ALLOW' | 'QUARANTINE' | 'STEP_UP_AUTH' | 'BLOCK';
export type ProposalStatus =
  | 'PENDING'
  | 'DECIDED'
  | 'AUTO_COMMITTED'
  | 'OBSERVED_ONLY'
  | 'EXPIRED'
  | 'CANCELLED';
export type ExecutionStatus =
  | 'NOT_APPLICABLE'
  | 'PENDING_EXEC'
  | 'EXECUTED'
  | 'EXECUTION_FAILED'
  | 'SKIPPED';
export type DecisionType = 'APPROVE' | 'REJECT' | 'OVERRIDE';
export type AnalystRole = 'ANALYST' | 'ADMIN';
export type ReauthMethod = 'NONE' | 'OTP_MOCK' | 'PASSKEY_MOCK';
export type ActorType = 'GATEWAY' | 'POLICY_ENGINE' | 'BLUE_AGENT' | 'ANALYST' | 'SYSTEM';
export type AgentActorId =
  | 'agent_1_ato'
  | 'agent_2_insider'
  | 'agent_3_risk'
  | 'agent_4_response';

export interface EnvironmentRow {
  env_id: string;
  name: string;
  env_type: EnvType;
  is_test_env: 0 | 1;
  ai_execution_mode: AiExecutionMode;
  status: EnvStatus;
  current_epoch: number;
  policy_version: string;
  created_at: string;
  updated_at: string;
}

export interface AccountRow {
  account_id: string;
  env_id: string;
  masked_number: string;
  holder_label: string;
  balance_minor: number;
  avg_tx_amount_minor: number;
  usual_geo_country: string;
  currency: Currency;
  status: AccountStatus;
  created_at: string;
  updated_at: string;
}

export interface StaffRow {
  staff_id: string;
  env_id: string;
  staff_label: string;
  role: StaffRole;
  status: StaffStatus;
  created_at: string;
  updated_at: string;
}

export interface DeviceRow {
  device_id: string;
  env_id: string;
  bound_account_id: string | null;
  device_label: string;
  is_bound: 0 | 1;
  sim_changed_at: string | null;
  trust_status: DeviceTrustStatus;
  created_at: string;
}

export interface UssdSessionRow {
  session_id: string;
  env_id: string;
  account_id: string;
  device_id: string | null;
  msisdn_masked: string;
  state: UssdSessionState;
  step_count: number;
  started_at: string;
  last_activity_at: string;
  expires_at: string;
}

export interface TransactionRow {
  transaction_id: string;
  env_id: string;
  account_id: string;
  beneficiary_account_id: string | null;
  session_id: string | null;
  beneficiary_masked: string;
  amount_minor: number;
  currency: Currency;
  channel: TxChannel;
  status: TxStatus;
  created_at: string;
  updated_at: string;
}

export interface AttackEventRow {
  event_id: string;
  env_id: string;
  env_epoch: number;
  source: EventSource;
  scenario_id: string | null;
  channel: IngressChannel;
  primary_target_type: TargetType | null;
  primary_target_id: string | null;
  account_id: string | null;
  staff_id: string | null;
  device_id: string | null;
  session_id: string | null;
  transaction_id: string | null;
  source_ip_masked: string;
  payload_json: string;
  untrusted_text: string | null;
  prompt_injection_signal: 0 | 1;
  gateway_http_status: number;
  burst_group_id: string | null;
  burst_index: number;
  created_at: string;
}

export interface RateLimitStateRow {
  env_id: string;
  bucket_key: string;
  window_start_utc: string;
  request_count: number;
  blocked_count: number;
  window_seconds: number;
  max_requests: number;
  updated_at: string;
}

export interface ProposalRow {
  proposal_id: string;
  env_id: string;
  env_epoch: number;
  event_id: string;
  target_type: TargetType;
  target_id: string;
  target_account_id: string | null;
  target_transaction_id: string | null;
  target_session_id: string | null;
  target_device_id: string | null;
  target_staff_id: string | null;
  proposed_action: ActionType;
  ai_risk_score: number | null;
  deterministic_risk_score: number;
  risk_score: number;
  triggered_rules_json: string;
  facts_json: string;
  ai_rationale: string | null;
  policy_version: string;
  execution_mode_snapshot: AiExecutionMode;
  proposal_status: ProposalStatus;
  execution_status: ExecutionStatus;
  executed_action: ActionType | null;
  execution_error: string | null;
  proposal_hash: string;
  created_at: string;
  expires_at: string;
  closed_at: string | null;
}

export interface HumanDecisionRow {
  decision_id: string;
  env_id: string;
  proposal_id: string;
  analyst_id: string;
  analyst_role: AnalystRole;
  decision_type: DecisionType;
  override_action: ActionType | null;
  reason: string | null;
  analyst_reauth_method: ReauthMethod;
  customer_challenge_method: ReauthMethod;
  verified_proposal_hash: string;
  idempotency_key: string | null;
  decided_at: string;
}

export interface AuditLogRow {
  log_id: string;
  env_id: string;
  env_epoch: number;
  chain_seq: number;
  logged_at: string;
  actor_type: ActorType;
  actor_id: string;
  action_code: string;
  subject_type: string;
  subject_id: string;
  redacted_target: string;
  payload_summary_json: string;
  prev_hash: string;
  entry_hash: string;
}

export interface ProposalDTO extends ProposalRow {
  triggered_rules: string[];
  facts: Record<string, unknown>;
  decision: HumanDecisionRow | null;
  event: AttackEventRow | null;
  allowed_actions_for_target: ActionType[];
}

export interface EnvironmentSummaryDTO extends EnvironmentRow {
  counts: {
    accounts: number;
    staff: number;
    devices: number;
    sessions: number;
    transactions: number;
    events_current_epoch: number;
    proposals_pending: number;
    audit_entries: number;
  };
}

export interface EnvironmentDetailDTO extends EnvironmentSummaryDTO {
  accounts: AccountRow[];
  staff: StaffRow[];
  devices: DeviceRow[];
  sessions: UssdSessionRow[];
  transactions: TransactionRow[];
  rate_limits: RateLimitStateRow[];
}

export interface ScenarioDefinition {
  scenario_id: string;
  name: string;
  category: 'ATO' | 'INSIDER_THREAT' | 'LEGIT_BASELINE';
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  channel: IngressChannel;
  channel_slug: IngressChannelSlug;
  expected_target_type: TargetType;
  expected_actions: ActionType[];
  description: string;
  signals: string[];
  burst_count: number;
}

export interface AgentSuggestion {
  agent_actor_id: AgentActorId;
  proposed_action: ActionType;
  ai_risk_score: number;
  ai_rationale: string;
}

export interface AuditChainError {
  chain_seq: number;
  log_id: string;
  reason: string;
}

export interface AuditVerificationResult {
  valid: boolean;
  env_id: string;
  total_entries: number;
  epochs_present: number[];
  first_corrupted_seq: number | null;
  errors: AuditChainError[];
  integrity_model: 'TAMPER_EVIDENT_SHA256_CHAIN';
  disclaimer: string;
}

export interface IngressPipelineResult {
  gateway_http_status: number;
  env_id: string;
  env_epoch: number;
  channel: IngressChannel;
  events: AttackEventRow[];
  primary_event: AttackEventRow;
  agent_suggestion: AgentSuggestion;
  policy_evaluation: {
    deterministic_risk_score: number;
    risk_score: number;
    proposed_action: ActionType;
    triggered_rules: string[];
    execution_mode_snapshot: AiExecutionMode;
    auto_executed: boolean;
    ai_overridden_by_policy: boolean;
  };
  proposal: ProposalDTO;
}

export interface DecideProposalResult {
  idempotent_replay: boolean;
  decision: HumanDecisionRow;
  proposal: ProposalDTO;
  execution_summary: {
    status: ExecutionStatus;
    executed_action: ActionType | null;
    error: string | null;
    target_state_after: Record<string, unknown> | null;
  };
}

export const ACTION_TARGET_MATRIX: Record<ActionType, readonly TargetType[]> = {
  ALLOW: ['ACCOUNT', 'TRANSACTION', 'SESSION_USSD', 'DEVICE', 'STAFF'],
  QUARANTINE: ['ACCOUNT', 'TRANSACTION', 'SESSION_USSD', 'DEVICE', 'STAFF'],
  STEP_UP_AUTH: ['TRANSACTION', 'SESSION_USSD'],
  BLOCK: ['ACCOUNT', 'TRANSACTION', 'SESSION_USSD', 'DEVICE', 'STAFF'],
} as const;

export const ALLOWED_ENV_TYPES: readonly EnvType[] = ['TARGET_SIM', 'SANDBOX_LAB'] as const;
export const ALLOWED_ACTIONS: readonly ActionType[] = [
  'ALLOW',
  'QUARANTINE',
  'STEP_UP_AUTH',
  'BLOCK',
] as const;
export const ALLOWED_CHANNELS: readonly IngressChannel[] = [
  'LOGIN',
  'USSD',
  'TRANSFER',
  'BACKOFFICE',
] as const;

export const CHANNEL_SLUG_TO_UPPER: Record<IngressChannelSlug, IngressChannel> = {
  login: 'LOGIN',
  ussd: 'USSD',
  transfer: 'TRANSFER',
  backoffice: 'BACKOFFICE',
};
