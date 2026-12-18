import type {
  ActionType,
  ActorType,
  AiExecutionMode,
  AnalystRole,
  AttackEventRow,
  AuditLogRow,
  AuditVerificationResult,
  DecideProposalResult,
  DecisionType,
  EnvironmentDetailDTO,
  EnvironmentSummaryDTO,
  EnvType,
  IngressChannel,
  IngressChannelSlug,
  IngressPipelineResult,
  ProposalDTO,
  ProposalStatus,
  ReauthMethod,
  ScenarioDefinition,
  TargetType,
} from '../../shared/domain';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });

  const text = await response.text();
  let parsed: unknown = null;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { message: text };
    }
  }

  if (!response.ok) {
    const errObj = (parsed ?? {}) as {
      error?: string;
      message?: string;
      details?: Record<string, unknown>;
    };
    throw new ApiClientError(
      response.status,
      errObj.error ?? `HTTP_${response.status}`,
      errObj.message ?? `Erreur HTTP ${response.status}`,
      errObj.details,
    );
  }

  return parsed as T;
}

export const api = {
  listEnvs: (): Promise<{ items: EnvironmentSummaryDTO[] }> =>
    requestJson('/api/envs'),

  createEnv: (payload: {
    name: string;
    env_type: EnvType;
    ai_execution_mode: AiExecutionMode;
  }): Promise<EnvironmentDetailDTO> =>
    requestJson('/api/envs', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getEnvDetail: (envId: string): Promise<EnvironmentDetailDTO> =>
    requestJson(`/api/envs/${encodeURIComponent(envId)}`),

  updateEnvMode: (
    envId: string,
    ai_execution_mode: AiExecutionMode,
  ): Promise<EnvironmentDetailDTO> =>
    requestJson(`/api/envs/${encodeURIComponent(envId)}/mode`, {
      method: 'PATCH',
      body: JSON.stringify({ ai_execution_mode }),
    }),

  resetEnv: (
    envId: string,
  ): Promise<{
    env: EnvironmentDetailDTO;
    previous_epoch: number;
    new_epoch: number;
    purged_counts: Record<string, number>;
    audit_entries_preserved: number;
  }> =>
    requestJson(`/api/envs/${encodeURIComponent(envId)}/reset`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),

  listScenarios: (): Promise<{ items: ScenarioDefinition[] }> =>
    requestJson('/api/scenarios'),

  runScenario: (
    envId: string,
    scenarioId: string,
  ): Promise<IngressPipelineResult> =>
    requestJson(`/api/envs/${encodeURIComponent(envId)}/red/run`, {
      method: 'POST',
      body: JSON.stringify({ scenario_id: scenarioId }),
    }),

  sendManualIngress: (
    envId: string,
    channelSlug: IngressChannelSlug,
    payload: Record<string, unknown>,
  ): Promise<IngressPipelineResult> =>
    requestJson(
      `/api/envs/${encodeURIComponent(envId)}/ingress/${encodeURIComponent(channelSlug)}`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),

  listProposals: (
    envId: string,
    filters: {
      status?: ProposalStatus;
      min_risk?: number;
      action?: ActionType;
      target_type?: TargetType;
      epoch?: number;
      limit?: number;
    } = {},
  ): Promise<{
    env_id: string;
    total: number;
    items: ProposalDTO[];
  }> => {
    const params = new URLSearchParams();
    if (filters.status) params.set('status', filters.status);
    if (filters.min_risk !== undefined) params.set('min_risk', String(filters.min_risk));
    if (filters.action) params.set('action', filters.action);
    if (filters.target_type) params.set('target_type', filters.target_type);
    if (filters.epoch !== undefined) params.set('epoch', String(filters.epoch));
    if (filters.limit !== undefined) params.set('limit', String(filters.limit));
    const qs = params.toString();
    return requestJson(
      `/api/envs/${encodeURIComponent(envId)}/proposals${qs ? `?${qs}` : ''}`,
    );
  },

  getProposal: (envId: string, proposalId: string): Promise<ProposalDTO> =>
    requestJson(
      `/api/envs/${encodeURIComponent(envId)}/proposals/${encodeURIComponent(proposalId)}`,
    ),

  decideProposal: (
    envId: string,
    proposalId: string,
    payload: {
      analyst_id: string;
      analyst_role: AnalystRole;
      decision_type: DecisionType;
      override_action: ActionType | null;
      reason: string | null;
      analyst_reauth_method: ReauthMethod;
      customer_challenge_method: ReauthMethod;
      expected_proposal_hash?: string;
    },
    idempotencyKey: string,
  ): Promise<DecideProposalResult> =>
    requestJson(
      `/api/envs/${encodeURIComponent(envId)}/proposals/${encodeURIComponent(proposalId)}/decide`,
      {
        method: 'POST',
        headers: {
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify(payload),
      },
    ),

  listAudit: (
    envId: string,
    filters: {
      epoch?: number;
      actor_type?: ActorType;
      action_code?: string;
      limit?: number;
      offset?: number;
    } = {},
  ): Promise<{
    env_id: string;
    total: number;
    items: AuditLogRow[];
  }> => {
    const params = new URLSearchParams();
    if (filters.epoch !== undefined) params.set('epoch', String(filters.epoch));
    if (filters.actor_type) params.set('actor_type', filters.actor_type);
    if (filters.action_code) params.set('action_code', filters.action_code);
    if (filters.limit !== undefined) params.set('limit', String(filters.limit));
    if (filters.offset !== undefined) params.set('offset', String(filters.offset));
    const qs = params.toString();
    return requestJson(
      `/api/envs/${encodeURIComponent(envId)}/audit${qs ? `?${qs}` : ''}`,
    );
  },

  verifyAudit: (envId: string): Promise<AuditVerificationResult> =>
    requestJson(`/api/envs/${encodeURIComponent(envId)}/audit/verify`),

  listEvents: (
    envId: string,
    filters: {
      epoch?: number;
      channel?: IngressChannel;
      limit?: number;
    } = {},
  ): Promise<{
    env_id: string;
    total: number;
    items: AttackEventRow[];
  }> => {
    const params = new URLSearchParams();
    if (filters.epoch !== undefined) params.set('epoch', String(filters.epoch));
    if (filters.channel) params.set('channel', filters.channel);
    if (filters.limit !== undefined) params.set('limit', String(filters.limit));
    const qs = params.toString();
    return requestJson(
      `/api/envs/${encodeURIComponent(envId)}/events${qs ? `?${qs}` : ''}`,
    );
  },

  getAuditExportUrl: (envId: string, format: 'json' | 'csv', epoch?: number): string => {
    const params = new URLSearchParams({ format });
    if (epoch !== undefined) params.set('epoch', String(epoch));
    return `/api/envs/${encodeURIComponent(envId)}/audit/export?${params.toString()}`;
  },
};
