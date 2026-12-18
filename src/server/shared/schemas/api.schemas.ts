import { z } from 'zod';

export const EnvIdParamSchema = z.object({
  env_id: z.string().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/),
});

export const EnvProposalParamSchema = EnvIdParamSchema.extend({
  proposal_id: z.string().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/),
});

export const EnvChannelParamSchema = EnvIdParamSchema.extend({
  channel: z.enum(['login', 'ussd', 'transfer', 'backoffice']),
});

export const CreateEnvBodySchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    env_type: z.enum(['TARGET_SIM', 'SANDBOX_LAB']).default('SANDBOX_LAB'),
    ai_execution_mode: z
      .enum(['OBSERVE_ONLY', 'APPROVAL_REQUIRED', 'AUTO_SAFE'])
      .default('APPROVAL_REQUIRED'),
    // Note: even if a client sends is_test_env, we explicitly reject or ignore it —
    // let's reject is_test_env: false/0 with 403 or ignore via strict schema!
    // Using strict() rejects unknown fields, and we also handle is_test_env explicitly in the route if needed.
  })
  .strict();

export const UpdateEnvModeBodySchema = z
  .object({
    ai_execution_mode: z.enum(['OBSERVE_ONLY', 'APPROVAL_REQUIRED', 'AUTO_SAFE']),
  })
  .strict();

export const IngressBodySchema = z
  .object({
    target_type: z
      .enum(['ACCOUNT', 'TRANSACTION', 'SESSION_USSD', 'DEVICE', 'STAFF'])
      .optional(),
    target_id: z.string().min(1).max(64).optional(),
    account_id: z.string().min(1).max(64).optional(),
    beneficiary_account_id: z.string().min(1).max(64).nullable().optional(),
    staff_id: z.string().min(1).max(64).optional(),
    device_id: z.string().min(1).max(64).optional(),
    session_id: z.string().min(1).max(64).optional(),
    transaction_id: z.string().min(1).max(64).optional(),
    amount_minor: z.number().int().positive().max(1_000_000_000).optional(),
    beneficiary_masked: z.string().min(1).max(80).optional(),
    geo_country: z.string().length(2).toUpperCase().optional(),
    source_ip_masked: z.string().max(45).optional(),
    burst_count: z.number().int().min(1).max(50).optional(),
    backoffice_action: z
      .enum([
        'VIEW_ACCOUNT',
        'BULK_PII_EXPORT',
        'UNBLOCK_TRANSACTION',
        'ADMIN_PRIVILEGE_ESCALATION',
      ])
      .optional(),
    records_accessed: z.number().int().min(0).max(100000).optional(),
    untrusted_text: z.string().max(1000).nullable().optional(),
    prompt_injection_signal: z.boolean().optional(),
    sim_changed_recent: z.boolean().optional(),
  })
  .strict();

export const RunScenarioBodySchema = z
  .object({
    scenario_id: z.enum([
      'ato_sim_swap_injection',
      'ato_step_up_anomaly',
      'insider_privilege_abuse',
      'legit_false_positive',
    ]),
  })
  .strict();

export const ListProposalsQuerySchema = z.object({
  status: z
    .enum(['PENDING', 'DECIDED', 'AUTO_COMMITTED', 'OBSERVED_ONLY', 'EXPIRED', 'CANCELLED'])
    .optional(),
  min_risk: z.coerce.number().int().min(0).max(100).optional(),
  max_risk: z.coerce.number().int().min(0).max(100).optional(),
  action: z.enum(['ALLOW', 'QUARANTINE', 'STEP_UP_AUTH', 'BLOCK']).optional(),
  target_type: z
    .enum(['ACCOUNT', 'TRANSACTION', 'SESSION_USSD', 'DEVICE', 'STAFF'])
    .optional(),
  epoch: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

export const DecideProposalBodySchema = z
  .object({
    analyst_id: z.string().trim().min(2).max(64).default('analyst_soc_01'),
    analyst_role: z.enum(['ANALYST', 'ADMIN']).default('ANALYST'),
    decision_type: z.enum(['APPROVE', 'REJECT', 'OVERRIDE']),
    override_action: z
      .enum(['ALLOW', 'QUARANTINE', 'STEP_UP_AUTH', 'BLOCK'])
      .nullable()
      .default(null),
    reason: z.string().max(500).nullable().default(null),
    analyst_reauth_method: z.enum(['NONE', 'OTP_MOCK', 'PASSKEY_MOCK']).default('NONE'),
    customer_challenge_method: z.enum(['NONE', 'OTP_MOCK', 'PASSKEY_MOCK']).default('NONE'),
    expected_proposal_hash: z
      .string()
      .regex(/^[a-f0-9]{64}$/i)
      .optional(),
  })
  .strict();

export const ListAuditQuerySchema = z.object({
  epoch: z.coerce.number().int().min(1).optional(),
  action_code: z.string().min(1).max(64).optional(),
  actor_type: z
    .enum(['GATEWAY', 'POLICY_ENGINE', 'BLUE_AGENT', 'ANALYST', 'SYSTEM'])
    .optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

export const ExportAuditQuerySchema = z.object({
  format: z.enum(['json', 'csv']).default('json'),
  epoch: z.coerce.number().int().min(1).optional(),
});

export const ListEventsQuerySchema = z.object({
  epoch: z.coerce.number().int().min(1).optional(),
  channel: z.enum(['LOGIN', 'USSD', 'TRANSFER', 'BACKOFFICE']).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});
