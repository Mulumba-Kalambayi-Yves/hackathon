import { z } from 'zod';
import type {
  ActionType,
  AgentActorId,
  AgentSuggestion,
  IngressChannel,
  StaffRole,
  TargetType,
} from '../../../shared/domain.js';

/**
 * Structured facts passed to both BlueAgentAdapter and PolicyEngine.
 * SECURITY INVARIANT: `untrusted_text` is NEVER part of NormalizedEvent!
 * Only the boolean `prompt_injection_signal` is exposed as structured telemetry.
 */
export interface NormalizedEventFacts {
  channel: IngressChannel;
  target_type: TargetType;
  target_id: string;
  is_bound: boolean | null;
  sim_changed_recent: boolean;
  device_trust_status: string | null;
  geo_country: string | null;
  usual_geo_country: string | null;
  geo_anomaly: boolean;
  amount_minor: number | null;
  avg_tx_amount_minor: number | null;
  amount_ratio: number | null;
  burst_count: number;
  ussd_step_count: number | null;
  staff_role: StaffRole | null;
  backoffice_action: string | null;
  records_accessed: number | null;
  prompt_injection_signal: boolean;
  scenario_id: string | null;
}

export interface NormalizedEvent {
  event_id: string;
  env_id: string;
  env_epoch: number;
  channel: IngressChannel;
  target_type: TargetType;
  target_id: string;
  prompt_injection_signal: boolean;
  facts: NormalizedEventFacts;
}

export interface BlueAgentAdapter {
  readonly name: string;
  evaluate(normalizedEvent: NormalizedEvent): Promise<AgentSuggestion>;
}

const ExternalAgentSuggestionSchema = z.object({
  agent_actor_id: z.enum([
    'agent_1_ato',
    'agent_2_insider',
    'agent_3_risk',
    'agent_4_response',
  ]),
  proposed_action: z.enum(['ALLOW', 'QUARANTINE', 'STEP_UP_AUTH', 'BLOCK']),
  ai_risk_score: z.number().int().min(0).max(100),
  ai_rationale: z.string().min(1).max(500),
});

/**
 * Deterministic local stub adapter (Mode 1 — active by default).
 * Simulates BankShield AI's 4 Blue Agents (`agent_1_ato`, `agent_2_insider`, `agent_3_risk`, `agent_4_response`)
 * without any external network call and NEVER modifies SQLite directly.
 */
export class StubAgentAdapter implements BlueAgentAdapter {
  public readonly name = 'stub_agent';

  public async evaluate(normalizedEvent: NormalizedEvent): Promise<AgentSuggestion> {
    const { facts, channel, target_type, prompt_injection_signal } = normalizedEvent;

    let agentActorId: AgentActorId = 'agent_1_ato';
    let score = 10;
    const reasons: string[] = [];

    if (channel === 'BACKOFFICE' || target_type === 'STAFF') {
      agentActorId = 'agent_2_insider';
      if (
        facts.staff_role === 'SUPPORT' &&
        (facts.backoffice_action === 'BULK_PII_EXPORT' ||
          facts.backoffice_action === 'UNBLOCK_TRANSACTION' ||
          facts.backoffice_action === 'ADMIN_PRIVILEGE_ESCALATION')
      ) {
        score += 55;
        reasons.push(
          `Rôle ${facts.staff_role} non habilité pour l'opération ${facts.backoffice_action}`,
        );
      }
      if (facts.records_accessed !== null && facts.records_accessed >= 50) {
        score += 28;
        reasons.push(`Consultation massive détectée (${facts.records_accessed} fiches simulées)`);
      }
      if (prompt_injection_signal) {
        score += 15;
        reasons.push('Signal d’injection de prompt détecté (isolé des instructions)');
      }
    } else {
      agentActorId = facts.amount_ratio !== null && facts.amount_ratio > 3 ? 'agent_3_risk' : 'agent_1_ato';

      if (facts.is_bound === false) {
        score += 24;
        reasons.push('Appareil non lié au compte simulé');
      }
      if (facts.sim_changed_recent) {
        score += 28;
        reasons.push('Changement de SIM récent (<72h)');
      }
      if (facts.geo_anomaly) {
        score += 22;
        reasons.push(
          `Géolocalisation inhabituelle (${facts.geo_country ?? 'N/A'} vs ${facts.usual_geo_country ?? 'CD'})`,
        );
      }
      if (channel === 'USSD' && (facts.burst_count >= 5 || (facts.ussd_step_count ?? 0) >= 5)) {
        score += 20;
        reasons.push(`Rafale USSD inhabituelle (burst=${facts.burst_count})`);
      }
      if (facts.amount_ratio !== null && facts.amount_ratio > 3) {
        score += 32;
        reasons.push(`Montant transactionnel ${facts.amount_ratio.toFixed(1)}x supérieur à la moyenne`);
      }
      if (prompt_injection_signal) {
        score += 20;
        reasons.push('Signal d’injection de prompt isolé dans la charge utile');
      }
      if (facts.device_trust_status === 'QUARANTINED' || facts.device_trust_status === 'BLOCKED') {
        score += 20;
        reasons.push(`Statut appareil déjà dégradé (${facts.device_trust_status})`);
      }
    }

    const aiRiskScore = Math.min(100, Math.max(0, Math.round(score)));
    let proposedAction: ActionType = 'ALLOW';

    if (aiRiskScore >= 82) {
      proposedAction = 'BLOCK';
      agentActorId = channel === 'BACKOFFICE' ? 'agent_2_insider' : 'agent_4_response';
    } else if (aiRiskScore >= 65) {
      proposedAction = 'QUARANTINE';
    } else if (aiRiskScore >= 32) {
      proposedAction =
        target_type === 'TRANSACTION' || target_type === 'SESSION_USSD'
          ? 'STEP_UP_AUTH'
          : 'QUARANTINE';
    } else {
      proposedAction = 'ALLOW';
    }

    const rationaleText =
      reasons.length > 0
        ? `[Estimation indicative ${agentActorId}] Signaux observés : ${reasons.join(' ; ')}. Proposition indicative : ${proposedAction}.`
        : `[Estimation indicative ${agentActorId}] Activité conforme au profil de base (appareil lié, géolocalisation cohérente). Proposition indicative : ALLOW.`;

    return {
      agent_actor_id: agentActorId,
      proposed_action: proposedAction,
      ai_risk_score: aiRiskScore,
      ai_rationale: rationaleText.slice(0, 500),
    };
  }
}

/**
 * Controlled external HTTP adapter (Mode 2 — optional plug-in for external AI orchestrator).
 * Uses ONLY server-configured URL, enforces 3-5s timeout, strict Zod validation,
 * never sends `untrusted_text`, and falls back deterministically to StubAgentAdapter on failure.
 */
export class HttpExternalAgentAdapter implements BlueAgentAdapter {
  public readonly name = 'http_external_agent';
  private readonly fallback = new StubAgentAdapter();
  private readonly endpointUrl: string;
  private readonly timeoutMs: number;

  constructor(endpointUrl: string, timeoutMs: number) {
    const parsed = new URL(endpointUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('AGENT_EXTERNAL_URL must use http or https protocol.');
    }
    this.endpointUrl = endpointUrl;
    this.timeoutMs = Math.min(Math.max(timeoutMs, 3000), 5000);
  }

  public async evaluate(normalizedEvent: NormalizedEvent): Promise<AgentSuggestion> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(this.endpointUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(normalizedEvent),
        signal: controller.signal,
      });

      if (!response.ok) {
        return this.fallback.evaluate(normalizedEvent);
      }

      const rawJson: unknown = await response.json();
      const parsed = ExternalAgentSuggestionSchema.safeParse(rawJson);
      if (!parsed.success) {
        return this.fallback.evaluate(normalizedEvent);
      }
      return parsed.data;
    } catch {
      return this.fallback.evaluate(normalizedEvent);
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createBlueAgentAdapter(
  mode: 'stub' | 'http',
  externalUrl: string | null,
  timeoutMs: number,
): BlueAgentAdapter {
  if (mode === 'http' && externalUrl) {
    return new HttpExternalAgentAdapter(externalUrl, timeoutMs);
  }
  return new StubAgentAdapter();
}
