import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Filter, RefreshCw } from 'lucide-react';
import type {
  ActionType,
  EnvironmentDetailDTO,
  ProposalDTO,
  ProposalStatus,
  TargetType,
} from '../../shared/domain';
import {
  ActionBadge,
  ExecutionStatusBadge,
  ProposalStatusBadge,
  RiskBadge,
} from '../components/Badges';
import { api } from '../services/api';

interface ProposalsPageProps {
  activeEnvDetail: EnvironmentDetailDTO | null;
}

export function ProposalsPage({ activeEnvDetail }: ProposalsPageProps) {
  const [proposals, setProposals] = useState<ProposalDTO[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [statusFilter, setStatusFilter] = useState<ProposalStatus | ''>('');
  const [actionFilter, setActionFilter] = useState<ActionType | ''>('');
  const [targetFilter, setTargetFilter] = useState<TargetType | ''>('');
  const [minRisk, setMinRisk] = useState('');

  const loadProposals = useCallback(async () => {
    if (!activeEnvDetail) return;
    setLoading(true);
    try {
      const res = await api.listProposals(activeEnvDetail.env_id, {
        status: statusFilter || undefined,
        action: actionFilter || undefined,
        target_type: targetFilter || undefined,
        min_risk: minRisk ? Number.parseInt(minRisk, 10) : undefined,
        limit: 100,
      });
      setProposals(res.items);
      if (res.items.length > 0 && !res.items.some((p) => p.proposal_id === selectedId)) {
        setSelectedId(res.items[0]!.proposal_id);
      }
    } finally {
      setLoading(false);
    }
  }, [activeEnvDetail, statusFilter, actionFilter, targetFilter, minRisk, selectedId]);

  useEffect(() => {
    void loadProposals();
  }, [loadProposals]);

  if (!activeEnvDetail) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
        Sélectionnez un environnement pour consulter la file des propositions.
      </div>
    );
  }

  const selected = proposals.find((p) => p.proposal_id === selectedId) ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-100">
            Écran 3 — File des propositions d’action
          </h2>
          <p className="text-sm text-slate-400">
            Distinction stricte entre le score IA indicatif et l’autorité déterministe du Policy
            Engine.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadProposals()}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </button>
      </div>

      {/* Filtres */}
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <div className="flex items-center gap-1.5 pb-2 text-xs font-semibold text-slate-400">
          <Filter className="h-3.5 w-3.5" />
          Filtres :
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">État proposition</label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as ProposalStatus | '')}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
          >
            <option value="">Tous</option>
            <option value="PENDING">PENDING</option>
            <option value="DECIDED">DECIDED</option>
            <option value="AUTO_COMMITTED">AUTO_COMMITTED</option>
            <option value="OBSERVED_ONLY">OBSERVED_ONLY</option>
            <option value="EXPIRED">EXPIRED</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">Action</label>
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value as ActionType | '')}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
          >
            <option value="">Toutes</option>
            <option value="ALLOW">ALLOW</option>
            <option value="STEP_UP_AUTH">STEP_UP_AUTH</option>
            <option value="QUARANTINE">QUARANTINE</option>
            <option value="BLOCK">BLOCK</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">Type de cible</label>
          <select
            value={targetFilter}
            onChange={(e) => setTargetFilter(e.target.value as TargetType | '')}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
          >
            <option value="">Tous</option>
            <option value="ACCOUNT">ACCOUNT</option>
            <option value="TRANSACTION">TRANSACTION</option>
            <option value="SESSION_USSD">SESSION_USSD</option>
            <option value="DEVICE">DEVICE</option>
            <option value="STAFF">STAFF</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-400">Risque min</label>
          <input
            type="number"
            min={0}
            max={100}
            placeholder="0"
            value={minRisk}
            onChange={(e) => setMinRisk(e.target.value)}
            className="w-20 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
        {/* Liste */}
        <div className="space-y-2 xl:col-span-3">
          {proposals.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
              Aucune proposition ne correspond aux filtres sélectionnés. Lancez une simulation dans
              l’Écran 2.
            </div>
          ) : (
            proposals.map((p) => {
              const isSelected = p.proposal_id === selected?.proposal_id;
              return (
                <button
                  key={p.proposal_id}
                  type="button"
                  onClick={() => setSelectedId(p.proposal_id)}
                  className={`w-full rounded-xl border p-4 text-left transition ${
                    isSelected
                      ? 'border-cyan-500/70 bg-cyan-950/20'
                      : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ActionBadge action={p.proposed_action} />
                      <span className="font-mono text-xs text-slate-200">
                        {p.target_type} : {p.target_id}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <ProposalStatusBadge status={p.proposal_status} />
                      <ExecutionStatusBadge status={p.execution_status} />
                    </div>
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                    <div className="flex items-center gap-3">
                      <span>
                        Score IA (indicatif) : <RiskBadge score={p.ai_risk_score} />
                      </span>
                      <span>
                        Policy Engine : <RiskBadge score={p.risk_score} />
                      </span>
                    </div>
                    <span className="font-mono text-[11px]">
                      Epoch {p.env_epoch} • Expire {new Date(p.expires_at).toLocaleTimeString('fr-FR')}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Détail */}
        <div className="xl:col-span-2">
          {!selected ? (
            <div className="rounded-xl border border-dashed border-slate-700 p-6 text-center text-xs text-slate-400">
              Sélectionnez une proposition pour afficher ses détails complets.
            </div>
          ) : (
            <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-5 text-xs">
              <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
                <div>
                  <div className="font-mono text-[11px] text-slate-400">{selected.proposal_id}</div>
                  <div className="mt-1 flex items-center gap-2">
                    <ActionBadge action={selected.proposed_action} />
                    <ProposalStatusBadge status={selected.proposal_status} />
                    <ExecutionStatusBadge status={selected.execution_status} />
                  </div>
                </div>
                {selected.proposal_status === 'PENDING' && (
                  <Link
                    to={`/decide/${selected.proposal_id}`}
                    className="inline-flex items-center gap-1 rounded-lg bg-cyan-600 px-3 py-1.5 font-semibold text-white hover:bg-cyan-500"
                  >
                    Valider
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-800 bg-slate-950 p-3">
                <div>
                  <div className="text-[11px] text-slate-400">Score IA (indicatif)</div>
                  <div className="mt-1">
                    <RiskBadge score={selected.ai_risk_score} />
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">Score Policy Engine (retenu)</div>
                  <div className="mt-1">
                    <RiskBadge score={selected.risk_score} />
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-1 font-semibold text-slate-300">Règles déclenchées</div>
                <div className="flex flex-wrap gap-1.5">
                  {selected.triggered_rules.map((r) => (
                    <span
                      key={r}
                      className="rounded border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 font-mono text-[11px] text-indigo-200"
                    >
                      {r}
                    </span>
                  ))}
                </div>
              </div>

              {selected.ai_rationale && (
                <div>
                  <div className="mb-1 font-semibold text-slate-300">
                    Explication IA (non normative)
                  </div>
                  <p className="rounded-lg border border-slate-800 bg-slate-950 p-2.5 text-slate-300">
                    {selected.ai_rationale}
                  </p>
                </div>
              )}

              <div>
                <div className="mb-1 font-semibold text-slate-300">Facts structurés</div>
                <pre className="max-h-48 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] text-slate-300">
                  {JSON.stringify(selected.facts, null, 2)}
                </pre>
              </div>

              <div>
                <div className="mb-1 font-semibold text-slate-300">Empreinte proposal_hash</div>
                <div className="break-all rounded-lg border border-slate-800 bg-slate-950 p-2 font-mono text-[11px] text-cyan-300">
                  {selected.proposal_hash}
                </div>
              </div>

              {selected.execution_error && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-rose-200">
                  <strong>Erreur d’exécution :</strong> {selected.execution_error}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
