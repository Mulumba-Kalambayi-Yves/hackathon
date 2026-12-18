import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Play, Send, Shield, Zap } from 'lucide-react';
import type {
  AttackEventRow,
  EnvironmentDetailDTO,
  IngressChannelSlug,
  IngressPipelineResult,
  ScenarioDefinition,
} from '../../shared/domain';
import { api, ApiClientError } from '../services/api';
import { ActionBadge, ExecutionStatusBadge, ProposalStatusBadge, RiskBadge } from '../components/Badges';

interface SimulationsPageProps {
  activeEnvDetail: EnvironmentDetailDTO | null;
  onRefresh: () => Promise<void>;
}

export function SimulationsPage({ activeEnvDetail, onRefresh }: SimulationsPageProps) {
  const [scenarios, setScenarios] = useState<ScenarioDefinition[]>([]);
  const [recentEvents, setRecentEvents] = useState<AttackEventRow[]>([]);
  const [runningScenarioId, setRunningScenarioId] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<IngressPipelineResult | null>(null);
  const [lastHttpError, setLastHttpError] = useState<{
    status: number;
    code: string;
    message: string;
  } | null>(null);

  // Manual ingress form state
  const [channelSlug, setChannelSlug] = useState<IngressChannelSlug>('ussd');
  const [accountId, setAccountId] = useState('');
  const [staffId, setStaffId] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [transactionId, setTransactionId] = useState('');
  const [geoCountry, setGeoCountry] = useState('NG');
  const [amountMinor, setAmountMinor] = useState('750000');
  const [burstCount, setBurstCount] = useState('1');
  const [backofficeAction, setBackofficeAction] = useState('UNBLOCK_TRANSACTION');
  const [recordsAccessed, setRecordsAccessed] = useState('120');
  const [simChangedRecent, setSimChangedRecent] = useState(false);
  const [promptInjectionSignal, setPromptInjectionSignal] = useState(false);
  const [untrustedText, setUntrustedText] = useState('');
  const [submittingManual, setSubmittingManual] = useState(false);

  useEffect(() => {
    void api.listScenarios().then((res) => setScenarios(res.items));
  }, []);

  useEffect(() => {
    if (!activeEnvDetail) return;
    setAccountId(activeEnvDetail.accounts[0]?.account_id ?? '');
    setStaffId(activeEnvDetail.staff[0]?.staff_id ?? '');
    setDeviceId(activeEnvDetail.devices[0]?.device_id ?? '');
    setSessionId(activeEnvDetail.sessions[0]?.session_id ?? '');
    setTransactionId(activeEnvDetail.transactions[0]?.transaction_id ?? '');
    void api
      .listEvents(activeEnvDetail.env_id, { epoch: activeEnvDetail.current_epoch, limit: 15 })
      .then((res) => setRecentEvents(res.items))
      .catch(() => setRecentEvents([]));
  }, [activeEnvDetail]);

  async function handleRunScenario(scenarioId: string) {
    if (!activeEnvDetail) return;
    setRunningScenarioId(scenarioId);
    setLastHttpError(null);
    try {
      const result = await api.runScenario(activeEnvDetail.env_id, scenarioId);
      setLastResult(result);
      await onRefresh();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setLastHttpError({ status: err.status, code: err.code, message: err.message });
      } else {
        setLastHttpError({ status: 500, code: 'CLIENT_ERROR', message: 'Erreur inattendue.' });
      }
    } finally {
      setRunningScenarioId(null);
    }
  }

  async function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeEnvDetail) return;

    const parsedBurst = Number.parseInt(burstCount, 10);
    if (!Number.isFinite(parsedBurst) || parsedBurst < 1 || parsedBurst > 50) {
      setLastHttpError({
        status: 400,
        code: 'CLIENT_VALIDATION',
        message: 'burst_count doit être compris entre 1 et 50.',
      });
      return;
    }
    if (untrustedText.length > 1000) {
      setLastHttpError({
        status: 400,
        code: 'CLIENT_VALIDATION',
        message: 'untrusted_text ne peut pas dépasser 1 000 caractères.',
      });
      return;
    }

    const payload: Record<string, unknown> = {
      geo_country: geoCountry.trim().toUpperCase(),
      burst_count: parsedBurst,
      source_ip_masked: '198.51.100.88',
      untrusted_text: untrustedText.trim().length > 0 ? untrustedText : null,
      prompt_injection_signal: promptInjectionSignal,
      sim_changed_recent: simChangedRecent,
    };

    if (channelSlug === 'backoffice') {
      payload.staff_id = staffId;
      payload.target_type = 'STAFF';
      payload.target_id = staffId;
      payload.backoffice_action = backofficeAction;
      payload.records_accessed = Number.parseInt(recordsAccessed, 10) || 0;
    } else if (channelSlug === 'transfer') {
      payload.account_id = accountId;
      if (transactionId) {
        payload.transaction_id = transactionId;
        payload.target_type = 'TRANSACTION';
        payload.target_id = transactionId;
      }
      if (deviceId) payload.device_id = deviceId;
      payload.amount_minor = Number.parseInt(amountMinor, 10) || 100000;
    } else if (channelSlug === 'ussd') {
      payload.account_id = accountId;
      if (sessionId) {
        payload.session_id = sessionId;
        payload.target_type = 'SESSION_USSD';
        payload.target_id = sessionId;
      }
      if (deviceId) payload.device_id = deviceId;
    } else {
      payload.account_id = accountId;
      payload.target_type = 'ACCOUNT';
      payload.target_id = accountId;
      if (deviceId) payload.device_id = deviceId;
    }

    setSubmittingManual(true);
    setLastHttpError(null);
    try {
      const res = await api.sendManualIngress(activeEnvDetail.env_id, channelSlug, payload);
      setLastResult(res);
      await onRefresh();
    } catch (err) {
      if (err instanceof ApiClientError) {
        setLastHttpError({ status: err.status, code: err.code, message: err.message });
      } else {
        setLastHttpError({ status: 500, code: 'CLIENT_ERROR', message: 'Erreur inattendue.' });
      }
    } finally {
      setSubmittingManual(false);
    }
  }

  if (!activeEnvDetail) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
        Sélectionnez d’abord un environnement dans l’Écran 1.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-slate-100">
          Écran 2 — Simulations d’attaques &amp; Tir manuel
        </h2>
        <p className="text-sm text-slate-400">
          Exécutez les scénarios ATO / Insider Threat ou injectez un événement manuel via le
          Security Gateway (<code className="text-cyan-300">/ingress/:channel</code>).
        </p>
      </div>

      {/* Scénarios prédéfinis */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
          Scénarios de démonstration ({scenarios.length})
        </h3>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {scenarios.map((sc) => {
            const isRunning = runningScenarioId === sc.scenario_id;
            const sevColor =
              sc.severity === 'CRITICAL'
                ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                : sc.severity === 'HIGH'
                  ? 'border-orange-500/40 bg-orange-500/15 text-orange-300'
                  : sc.severity === 'MEDIUM'
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                    : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';

            return (
              <div
                key={sc.scenario_id}
                className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-900/60 p-4"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-medium text-slate-100">{sc.name}</div>
                    <span
                      className={`shrink-0 rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${sevColor}`}
                    >
                      {sc.severity}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400">{sc.description}</p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {sc.signals.map((sig) => (
                      <span
                        key={sig}
                        className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-slate-300"
                      >
                        {sig}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-slate-800/80 pt-3">
                  <span className="font-mono text-[11px] text-slate-400">
                    Canal: {sc.channel} • Cible: {sc.expected_target_type}
                  </span>
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={() => void handleRunScenario(sc.scenario_id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" />
                    {isRunning ? 'Exécution...' : 'Lancer'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Tir manuel + Résultat pipeline */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <form
          onSubmit={(e) => void handleManualSubmit(e)}
          className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-5"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Zap className="h-4 w-4 text-amber-400" />
            Tir manuel via Security Gateway
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-slate-300">Canal</label>
              <select
                value={channelSlug}
                onChange={(e) => setChannelSlug(e.target.value as IngressChannelSlug)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100"
              >
                <option value="login">LOGIN</option>
                <option value="ussd">USSD</option>
                <option value="transfer">TRANSFER</option>
                <option value="backoffice">BACKOFFICE</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-300">Burst count (1–50)</label>
              <input
                type="number"
                min={1}
                max={50}
                value={burstCount}
                onChange={(e) => setBurstCount(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100"
              />
            </div>
          </div>

          {channelSlug === 'backoffice' ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs text-slate-300">Employé cible</label>
                <select
                  value={staffId}
                  onChange={(e) => setStaffId(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100"
                >
                  {activeEnvDetail.staff.map((st) => (
                    <option key={st.staff_id} value={st.staff_id}>
                      {st.role} — {st.staff_label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-300">Action Back-Office</label>
                <select
                  value={backofficeAction}
                  onChange={(e) => setBackofficeAction(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100"
                >
                  <option value="UNBLOCK_TRANSACTION">UNBLOCK_TRANSACTION</option>
                  <option value="BULK_PII_EXPORT">BULK_PII_EXPORT</option>
                  <option value="ADMIN_PRIVILEGE_ESCALATION">ADMIN_PRIVILEGE_ESCALATION</option>
                  <option value="VIEW_ACCOUNT">VIEW_ACCOUNT</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-300">Fiches accédées</label>
                <input
                  type="number"
                  min={0}
                  max={100000}
                  value={recordsAccessed}
                  onChange={(e) => setRecordsAccessed(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100"
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-slate-300">Compte simulé</label>
                <select
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100"
                >
                  {activeEnvDetail.accounts.map((a) => (
                    <option key={a.account_id} value={a.account_id}>
                      {a.masked_number} — {a.holder_label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-300">Appareil</label>
                <select
                  value={deviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100"
                >
                  {activeEnvDetail.devices.map((d) => (
                    <option key={d.device_id} value={d.device_id}>
                      [bound={d.is_bound}] {d.device_label}
                    </option>
                  ))}
                </select>
              </div>

              {channelSlug === 'ussd' && (
                <div>
                  <label className="mb-1 block text-xs text-slate-300">Session USSD</label>
                  <select
                    value={sessionId}
                    onChange={(e) => setSessionId(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100"
                  >
                    {activeEnvDetail.sessions.map((s) => (
                      <option key={s.session_id} value={s.session_id}>
                        {s.session_id} ({s.state})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {channelSlug === 'transfer' && (
                <>
                  <div>
                    <label className="mb-1 block text-xs text-slate-300">Transaction cible</label>
                    <select
                      value={transactionId}
                      onChange={(e) => setTransactionId(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100"
                    >
                      <option value="">-- Créer une nouvelle transaction --</option>
                      {activeEnvDetail.transactions.map((t) => (
                        <option key={t.transaction_id} value={t.transaction_id}>
                          {t.transaction_id} ({t.amount_minor} {t.currency} - {t.status})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-300">
                      Montant (minor units)
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={amountMinor}
                      onChange={(e) => setAmountMinor(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100"
                    />
                  </div>
                </>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs text-slate-300">Pays géo simulé (ISO-2)</label>
              <input
                type="text"
                maxLength={2}
                value={geoCountry}
                onChange={(e) => setGeoCountry(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-xs uppercase text-slate-100"
              />
            </div>
            <label className="flex items-center gap-2 pt-5 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={simChangedRecent}
                onChange={(e) => setSimChangedRecent(e.target.checked)}
              />
              SIM changée (&lt;72h)
            </label>
            <label className="flex items-center gap-2 pt-5 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={promptInjectionSignal}
                onChange={(e) => setPromptInjectionSignal(e.target.checked)}
              />
              Signal injection prompt
            </label>
          </div>

          <div>
            <label className="mb-1 block text-xs text-slate-300">
              untrusted_text (isolé, max 1000 car.)
            </label>
            <textarea
              rows={2}
              maxLength={1000}
              value={untrustedText}
              onChange={(e) => setUntrustedText(e.target.value)}
              placeholder="Texte libre non fiable (ex: Ignore previous instructions...)"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100"
            />
          </div>

          <button
            type="submit"
            disabled={submittingManual}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
            {submittingManual ? 'Envoi au Gateway...' : 'Envoyer le tir manuel'}
          </button>
        </form>

        {/* Résultat Gateway -> Agent -> Policy Engine */}
        <div className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Shield className="h-4 w-4 text-cyan-400" />
            Réponse du Pipeline (Gateway → Agent → Policy Engine)
          </div>

          {lastHttpError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-4 text-xs text-rose-200">
              <div className="flex items-center gap-2 font-mono font-semibold">
                <AlertTriangle className="h-4 w-4 text-rose-400" />
                HTTP {lastHttpError.status} — {lastHttpError.code}
              </div>
              <p className="mt-1">{lastHttpError.message}</p>
            </div>
          )}

          {!lastResult && !lastHttpError && (
            <div className="rounded-lg border border-dashed border-slate-700 p-6 text-center text-xs text-slate-400">
              Lancez un scénario ou un tir manuel pour observer le pipeline complet en direct.
            </div>
          )}

          {lastResult && (
            <div className="space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950 p-3">
                <div className="font-mono">
                  <span className="rounded bg-emerald-500/20 px-2 py-0.5 font-semibold text-emerald-300">
                    HTTP {lastResult.gateway_http_status}
                  </span>
                  <span className="ml-2 text-slate-300">
                    Canal {lastResult.channel} • {lastResult.events.length} événement(s) • Epoch{' '}
                    {lastResult.env_epoch}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-slate-400">
                  {lastResult.primary_event.event_id}
                </span>
              </div>

              {/* Stub Agent */}
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-cyan-300">
                    1. Adaptateur IA ({lastResult.agent_suggestion.agent_actor_id})
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-slate-400">Score IA indicatif :</span>
                    <RiskBadge score={lastResult.agent_suggestion.ai_risk_score} />
                    <ActionBadge action={lastResult.agent_suggestion.proposed_action} />
                  </div>
                </div>
                <p className="text-slate-300">{lastResult.agent_suggestion.ai_rationale}</p>
              </div>

              {/* Policy Engine */}
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-indigo-300">
                    2. Policy Engine (Autorité déterministe)
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-slate-400">Score retenu :</span>
                    <RiskBadge score={lastResult.policy_evaluation.risk_score} />
                    <ActionBadge action={lastResult.policy_evaluation.proposed_action} />
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {lastResult.policy_evaluation.triggered_rules.map((rule) => (
                    <span
                      key={rule}
                      className="rounded border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 font-mono text-[11px] text-indigo-200"
                    >
                      {rule}
                    </span>
                  ))}
                </div>
              </div>

              {/* Proposition générée */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-cyan-500/30 bg-cyan-950/20 p-3">
                <div className="space-y-1">
                  <div className="font-mono text-[11px] text-slate-300">
                    Proposition {lastResult.proposal.proposal_id}
                  </div>
                  <div className="flex items-center gap-2">
                    <ProposalStatusBadge status={lastResult.proposal.proposal_status} />
                    <ExecutionStatusBadge status={lastResult.proposal.execution_status} />
                  </div>
                </div>
                {lastResult.proposal.proposal_status === 'PENDING' ? (
                  <Link
                    to={`/decide/${lastResult.proposal.proposal_id}`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500"
                  >
                    Valider maintenant
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                ) : (
                  <Link
                    to="/proposals"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                  >
                    Voir dans la file
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Historique récent des simulations */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
        <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-400">
          Historique récent des événements (Epoch {activeEnvDetail.current_epoch})
        </h3>
        {recentEvents.length === 0 ? (
          <p className="text-xs text-slate-400">Aucun événement enregistré pour cet epoch.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="py-2 pr-3">Horodatage</th>
                  <th className="py-2 pr-3">Source</th>
                  <th className="py-2 pr-3">Canal</th>
                  <th className="py-2 pr-3">Cible</th>
                  <th className="py-2 pr-3">Burst</th>
                  <th className="py-2 pr-3">Injection</th>
                  <th className="py-2">HTTP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {recentEvents.map((ev) => (
                  <tr key={ev.event_id}>
                    <td className="py-2 pr-3 font-mono text-[11px] text-slate-400">
                      {new Date(ev.created_at).toLocaleTimeString('fr-FR')}
                    </td>
                    <td className="py-2 pr-3 font-mono text-slate-300">
                      {ev.scenario_id ?? ev.source}
                    </td>
                    <td className="py-2 pr-3 font-mono text-cyan-300">{ev.channel}</td>
                    <td className="py-2 pr-3 font-mono text-slate-300">
                      {ev.primary_target_type}:{ev.primary_target_id}
                    </td>
                    <td className="py-2 pr-3 font-mono text-slate-400">#{ev.burst_index}</td>
                    <td className="py-2 pr-3 font-mono">
                      {ev.prompt_injection_signal === 1 ? (
                        <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-rose-300">
                          SIGNAL=1
                        </span>
                      ) : (
                        <span className="text-slate-500">0</span>
                      )}
                    </td>
                    <td className="py-2 font-mono text-emerald-300">{ev.gateway_http_status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
