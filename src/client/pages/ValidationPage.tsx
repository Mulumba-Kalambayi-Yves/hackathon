import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, KeyRound, ShieldCheck, Smartphone, XCircle } from 'lucide-react';
import type {
  ActionType,
  AnalystRole,
  DecideProposalResult,
  DecisionType,
  EnvironmentDetailDTO,
  ProposalDTO,
  ReauthMethod,
} from '../../shared/domain';
import {
  ActionBadge,
  ExecutionStatusBadge,
  ProposalStatusBadge,
  RiskBadge,
} from '../components/Badges';
import { api, ApiClientError } from '../services/api';

interface ValidationPageProps {
  activeEnvDetail: EnvironmentDetailDTO | null;
  onRefresh: () => Promise<void>;
}

export function ValidationPage({ activeEnvDetail, onRefresh }: ValidationPageProps) {
  const { proposalId } = useParams<{ proposalId?: string }>();
  const navigate = useNavigate();

  const [pendingProposals, setPendingProposals] = useState<ProposalDTO[]>([]);
  const [proposal, setProposal] = useState<ProposalDTO | null>(null);
  const [analystId, setAnalystId] = useState('analyst_soc_01');
  const [analystRole, setAnalystRole] = useState<AnalystRole>('ANALYST');
  const [decisionType, setDecisionType] = useState<DecisionType>('APPROVE');
  const [overrideAction, setOverrideAction] = useState<ActionType>('QUARANTINE');
  const [reason, setReason] = useState('');
  const [analystReauth, setAnalystReauth] = useState<ReauthMethod>('PASSKEY_MOCK');
  const [customerChallenge, setCustomerChallenge] = useState<ReauthMethod>('OTP_MOCK');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [decisionResult, setDecisionResult] = useState<DecideProposalResult | null>(null);

  useEffect(() => {
    if (!activeEnvDetail) return;
    void api
      .listProposals(activeEnvDetail.env_id, { status: 'PENDING', limit: 50 })
      .then((res) => {
        setPendingProposals(res.items);
        if (!proposalId && res.items.length > 0 && !proposal) {
          setProposal(res.items[0]!);
        }
      });
  }, [activeEnvDetail, proposalId, proposal]);

  useEffect(() => {
    if (!activeEnvDetail || !proposalId) return;
    setErrorMsg(null);
    setDecisionResult(null);
    void api
      .getProposal(activeEnvDetail.env_id, proposalId)
      .then((p) => {
        setProposal(p);
        if (p.allowed_actions_for_target.length > 0) {
          setOverrideAction(p.allowed_actions_for_target[0]!);
        }
      })
      .catch((err) => {
        const msg = err instanceof ApiClientError ? err.message : 'Proposition introuvable.';
        setErrorMsg(msg);
        setProposal(null);
      });
  }, [activeEnvDetail, proposalId]);

  if (!activeEnvDetail) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
        Sélectionnez un environnement pour effectuer une validation humaine.
      </div>
    );
  }

  const effectiveAction: ActionType | null =
    decisionType === 'REJECT'
      ? null
      : decisionType === 'OVERRIDE'
        ? overrideAction
        : (proposal?.proposed_action ?? null);

  const isTargetActionAllowed =
    effectiveAction === null ||
    (proposal?.allowed_actions_for_target.includes(effectiveAction) ?? false);

  const requiresReason = decisionType === 'REJECT' || decisionType === 'OVERRIDE';
  const requiresPasskeyOnStaffBlock =
    effectiveAction === 'BLOCK' && proposal?.target_type === 'STAFF';
  const requiresCustomerChallenge = effectiveAction === 'STEP_UP_AUTH';

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeEnvDetail || !proposal) return;

    if (requiresReason && reason.trim().length === 0) {
      setErrorMsg('Une justification est obligatoire pour REJECT ou OVERRIDE.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const idempotencyKey = crypto.randomUUID();
      const result = await api.decideProposal(
        activeEnvDetail.env_id,
        proposal.proposal_id,
        {
          analyst_id: analystId.trim() || 'analyst_soc_01',
          analyst_role: analystRole,
          decision_type: decisionType,
          override_action: decisionType === 'OVERRIDE' ? overrideAction : null,
          reason: reason.trim().length > 0 ? reason.trim() : null,
          analyst_reauth_method: analystReauth,
          customer_challenge_method: customerChallenge,
          expected_proposal_hash: proposal.proposal_hash,
        },
        idempotencyKey,
      );
      setDecisionResult(result);
      setProposal(result.proposal);
      await onRefresh();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setErrorMsg(`HTTP ${err.status} (${err.code}) — ${err.message}`);
      } else {
        setErrorMsg('Erreur lors de la soumission de la décision.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-100">
            Écran 4 — Validation humaine (Human-in-the-Loop)
          </h2>
          <p className="text-sm text-slate-400">
            Vérification serveur du <code className="text-cyan-300">proposal_hash</code> (13
            champs SHA-256), réauthentification analyste simulée et exécution bornée atomique.
          </p>
        </div>

        {pendingProposals.length > 0 && (
          <select
            aria-label="Choisir une proposition en attente"
            value={proposal?.proposal_id ?? ''}
            onChange={(e) => {
              const id = e.target.value;
              if (id) navigate(`/decide/${id}`);
            }}
            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100"
          >
            <option value="">-- Propositions PENDING ({pendingProposals.length}) --</option>
            {pendingProposals.map((p) => (
              <option key={p.proposal_id} value={p.proposal_id}>
                [{p.proposed_action}] {p.target_type}:{p.target_id} (risk {p.risk_score})
              </option>
            ))}
          </select>
        )}
      </div>

      {!proposal ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
          Aucune proposition sélectionnée ou en attente. Lancez une simulation dans l’Écran 2 ou
          choisissez une proposition dans l’Écran 3.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          {/* Détails cryptographiques & Policy */}
          <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div>
                <div className="font-mono text-[11px] text-slate-400">{proposal.proposal_id}</div>
                <div className="mt-1 font-mono text-sm font-semibold text-slate-100">
                  {proposal.target_type} : {proposal.target_id}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <ActionBadge action={proposal.proposed_action} />
                <ProposalStatusBadge status={proposal.proposal_status} />
                <ExecutionStatusBadge status={proposal.execution_status} />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-800 bg-slate-950 p-3">
              <div>
                <div className="text-slate-400">Score IA (indicatif)</div>
                <div className="mt-1">
                  <RiskBadge score={proposal.ai_risk_score} />
                </div>
              </div>
              <div>
                <div className="text-slate-400">Score Policy Engine (autoritaire)</div>
                <div className="mt-1">
                  <RiskBadge score={proposal.risk_score} />
                </div>
              </div>
            </div>

            <div>
              <div className="mb-1 font-semibold text-slate-300">
                Empreinte proposal_hash (SHA-256 canonique sur 13 champs)
              </div>
              <div className="break-all rounded-lg border border-cyan-500/30 bg-slate-950 p-2.5 font-mono text-[11px] text-cyan-300">
                {proposal.proposal_hash}
              </div>
            </div>

            <div>
              <div className="mb-1 font-semibold text-slate-300">Règles déclenchées</div>
              <div className="flex flex-wrap gap-1.5">
                {proposal.triggered_rules.map((r) => (
                  <span
                    key={r}
                    className="rounded border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 font-mono text-[11px] text-indigo-200"
                  >
                    {r}
                  </span>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1 font-semibold text-slate-300">Facts normalisés</div>
              <pre className="max-h-44 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] text-slate-300">
                {JSON.stringify(proposal.facts, null, 2)}
              </pre>
            </div>
          </div>

          {/* Formulaire de décision */}
          <div className="space-y-4">
            <form
              onSubmit={(e) => void handleSubmit(e)}
              className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-5 text-xs"
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                Décision de l’analyste SOC
              </div>

              {errorMsg && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-rose-200">
                  <div className="flex items-center gap-2 font-semibold">
                    <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                    Refus Policy / Conflit
                  </div>
                  <p className="mt-1">{errorMsg}</p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-slate-300">Identifiant analyste</label>
                  <input
                    type="text"
                    required
                    value={analystId}
                    onChange={(e) => setAnalystId(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-slate-300">Rôle</label>
                  <select
                    value={analystRole}
                    onChange={(e) => setAnalystRole(e.target.value as AnalystRole)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
                  >
                    <option value="ANALYST">ANALYST</option>
                    <option value="ADMIN">ADMIN (requis pour ALLOW sur ACCOUNT/STAFF)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-slate-300">Type de décision</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['APPROVE', 'REJECT', 'OVERRIDE'] as const).map((dt) => (
                    <button
                      key={dt}
                      type="button"
                      disabled={proposal.proposal_status !== 'PENDING'}
                      onClick={() => setDecisionType(dt)}
                      className={`rounded-lg border px-3 py-2 font-mono font-semibold transition ${
                        decisionType === dt
                          ? 'border-cyan-500 bg-cyan-500/20 text-cyan-200'
                          : 'border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800'
                      } disabled:opacity-40`}
                    >
                      {dt}
                    </button>
                  ))}
                </div>
              </div>

              {decisionType === 'OVERRIDE' && (
                <div>
                  <label className="mb-1 block text-slate-300">
                    Action de remplacement (filtrée selon la matrice ACTION × TARGET pour{' '}
                    <code>{proposal.target_type}</code>)
                  </label>
                  <select
                    value={overrideAction}
                    onChange={(e) => setOverrideAction(e.target.value as ActionType)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-slate-100"
                  >
                    {(['ALLOW', 'QUARANTINE', 'STEP_UP_AUTH', 'BLOCK'] as const).map((act) => {
                      const allowed = proposal.allowed_actions_for_target.includes(act);
                      return (
                        <option key={act} value={act} disabled={!allowed}>
                          {act} {!allowed ? `(Interdit sur ${proposal.target_type})` : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}

              {/* Distinction stricte analyst_reauth_method vs customer_challenge_method */}
              <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-800 bg-slate-950/70 p-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 flex items-center gap-1.5 font-medium text-indigo-300">
                    <KeyRound className="h-3.5 w-3.5" />
                    Réauthentification analyste (MOCK)
                  </label>
                  <select
                    value={analystReauth}
                    onChange={(e) => setAnalystReauth(e.target.value as ReauthMethod)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 font-mono text-slate-100"
                  >
                    <option value="NONE">NONE</option>
                    <option value="OTP_MOCK">OTP_MOCK</option>
                    <option value="PASSKEY_MOCK">PASSKEY_MOCK</option>
                  </select>
                  {requiresPasskeyOnStaffBlock && (
                    <p className="mt-1 text-[11px] text-amber-300">
                      Requis : PASSKEY_MOCK pour BLOCK sur STAFF.
                    </p>
                  )}
                </div>

                <div>
                  <label className="mb-1 flex items-center gap-1.5 font-medium text-amber-300">
                    <Smartphone className="h-3.5 w-3.5" />
                    Challenge client simulé (MOCK)
                  </label>
                  <select
                    value={customerChallenge}
                    onChange={(e) => setCustomerChallenge(e.target.value as ReauthMethod)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 font-mono text-slate-100"
                  >
                    <option value="NONE">NONE</option>
                    <option value="OTP_MOCK">OTP_MOCK</option>
                    <option value="PASSKEY_MOCK">PASSKEY_MOCK</option>
                  </select>
                  {requiresCustomerChallenge && (
                    <p className="mt-1 text-[11px] text-amber-300">
                      Requis : OTP_MOCK ou PASSKEY_MOCK pour STEP_UP_AUTH.
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-slate-300">
                  Justification {requiresReason ? '(Obligatoire)' : '(Optionnelle)'}
                </label>
                <textarea
                  rows={2}
                  required={requiresReason}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Motif métier de la validation, du rejet ou du remplacement..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
                />
              </div>

              <button
                type="submit"
                disabled={
                  submitting ||
                  proposal.proposal_status !== 'PENDING' ||
                  !isTargetActionAllowed
                }
                className="w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
              >
                {proposal.proposal_status !== 'PENDING'
                  ? `Proposition déjà clôturée (${proposal.proposal_status})`
                  : submitting
                    ? 'Validation & Exécution...'
                    : `Soumettre (${decisionType}${effectiveAction ? ` → ${effectiveAction}` : ''})`}
              </button>
            </form>

            {decisionResult && (
              <div className="space-y-2 rounded-xl border border-emerald-500/40 bg-emerald-950/20 p-4 text-xs">
                <div className="flex items-center gap-2 font-semibold text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" />
                  Décision enregistrée — Exécution :{' '}
                  <ExecutionStatusBadge status={decisionResult.execution_summary.status} />
                </div>
                {decisionResult.execution_summary.error && (
                  <div className="rounded border border-rose-500/40 bg-rose-500/15 p-2 text-rose-200">
                    Décision humaine conservée, mais l’Executor a échoué :{' '}
                    {decisionResult.execution_summary.error}
                  </div>
                )}
                {decisionResult.execution_summary.target_state_after && (
                  <pre className="overflow-auto rounded border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] text-slate-200">
                    {JSON.stringify(decisionResult.execution_summary.target_state_after, null, 2)}
                  </pre>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
