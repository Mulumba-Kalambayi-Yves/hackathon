import { useState } from 'react';
import {
  CheckCircle2,
  Database,
  Layers,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Smartphone,
  Users,
} from 'lucide-react';
import type {
  AiExecutionMode,
  EnvironmentDetailDTO,
  EnvironmentSummaryDTO,
  EnvType,
} from '../../shared/domain';
import { api, ApiClientError } from '../services/api';

interface EnvironmentsPageProps {
  envs: EnvironmentSummaryDTO[];
  activeEnvId: string;
  activeEnvDetail: EnvironmentDetailDTO | null;
  onSelectEnv: (envId: string) => void;
  onRefresh: () => Promise<void>;
}

export function EnvironmentsPage({
  envs,
  activeEnvId,
  activeEnvDetail,
  onSelectEnv,
  onRefresh,
}: EnvironmentsPageProps) {
  const [name, setName] = useState('');
  const [envType, setEnvType] = useState<EnvType>('SANDBOX_LAB');
  const [aiMode, setAiMode] = useState<AiExecutionMode>('APPROVAL_REQUIRED');
  const [creating, setCreating] = useState(false);
  const [updatingMode, setUpdatingMode] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  async function handleCreateEnv(e: React.FormEvent) {
    e.preventDefault();
    if (name.trim().length < 2) {
      setFeedback({ kind: 'err', msg: 'Le nom doit contenir au moins 2 caractères.' });
      return;
    }
    setCreating(true);
    setFeedback(null);
    try {
      const created = await api.createEnv({
        name: name.trim(),
        env_type: envType,
        ai_execution_mode: aiMode,
      });
      setName('');
      onSelectEnv(created.env_id);
      await onRefresh();
      setFeedback({
        kind: 'ok',
        msg: `Environnement "${created.name}" (${created.env_id}) créé avec is_test_env=1 et données synthétiques initialisées.`,
      });
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Erreur lors de la création.';
      setFeedback({ kind: 'err', msg });
    } finally {
      setCreating(false);
    }
  }

  async function handleChangeMode(newMode: AiExecutionMode) {
    if (!activeEnvDetail) return;
    setUpdatingMode(true);
    setFeedback(null);
    try {
      await api.updateEnvMode(activeEnvDetail.env_id, newMode);
      await onRefresh();
      setFeedback({
        kind: 'ok',
        msg: `Mode d'exécution mis à jour vers ${newMode} pour ${activeEnvDetail.env_id}.`,
      });
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Erreur lors du changement de mode.';
      setFeedback({ kind: 'err', msg });
    } finally {
      setUpdatingMode(false);
    }
  }

  async function handleConfirmReset() {
    if (!activeEnvDetail) return;
    setResetting(true);
    setFeedback(null);
    try {
      const res = await api.resetEnv(activeEnvDetail.env_id);
      setConfirmResetOpen(false);
      await onRefresh();
      setFeedback({
        kind: 'ok',
        msg: `Reset effectué : epoch ${res.previous_epoch} -> ${res.new_epoch}. ${res.audit_entries_preserved} entrées d'audit précédentes conservées intactes + entrée ENV_RESET ajoutée.`,
      });
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Erreur lors du reset.';
      setFeedback({ kind: 'err', msg });
    } finally {
      setResetting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-100">
            Écran 1 — Gestion des environnements synthétiques
          </h2>
          <p className="text-sm text-slate-400">
            Isolation logique par <code className="text-cyan-300">env_id</code>, contrôle{' '}
            <code className="text-cyan-300">is_test_env=1</code> imposé côté serveur, et reset
            transactionnel sans perte d’audit.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void onRefresh()}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Actualiser
        </button>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm ${
            feedback.kind === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
          }`}
        >
          {feedback.msg}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Liste des environnements */}
        <div className="space-y-3 lg:col-span-2">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
            Environnements disponibles ({envs.length})
          </h3>
          {envs.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
              Aucun environnement trouvé. Créez-en un ci-contre.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {envs.map((env) => {
                const isSelected = env.env_id === activeEnvId;
                return (
                  <button
                    key={env.env_id}
                    type="button"
                    onClick={() => onSelectEnv(env.env_id)}
                    className={`rounded-xl border p-4 text-left transition ${
                      isSelected
                        ? 'border-cyan-500/70 bg-cyan-950/25 ring-1 ring-cyan-500/40'
                        : 'border-slate-800 bg-slate-900/60 hover:border-slate-700 hover:bg-slate-900'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-medium text-slate-100">{env.name}</div>
                        <div className="font-mono text-xs text-slate-400">{env.env_id}</div>
                      </div>
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${
                          env.env_type === 'TARGET_SIM'
                            ? 'bg-indigo-500/20 text-indigo-300'
                            : 'bg-emerald-500/20 text-emerald-300'
                        }`}
                      >
                        {env.env_type}
                      </span>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2 text-xs">
                      <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-cyan-300">
                        {env.ai_execution_mode}
                      </span>
                      <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-slate-300">
                        Epoch {env.current_epoch}
                      </span>
                      <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-emerald-300">
                        {env.status} (test={env.is_test_env})
                      </span>
                    </div>
                    <div className="mt-3 grid grid-cols-4 gap-2 border-t border-slate-800/80 pt-2.5 text-[11px] text-slate-400">
                      <div>
                        Comptes: <strong className="text-slate-200">{env.counts.accounts}</strong>
                      </div>
                      <div>
                        Staff: <strong className="text-slate-200">{env.counts.staff}</strong>
                      </div>
                      <div>
                        Pending:{' '}
                        <strong className="text-amber-300">{env.counts.proposals_pending}</strong>
                      </div>
                      <div>
                        Audit: <strong className="text-slate-200">{env.counts.audit_entries}</strong>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Formulaire de création */}
        <form
          onSubmit={(e) => void handleCreateEnv(e)}
          className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/70 p-5"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Plus className="h-4 w-4 text-cyan-400" />
            Nouvel environnement sandbox
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Nom de l’environnement
            </label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="ex: Jury Demo — Kinshasa USSD"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Type d’environnement
            </label>
            <select
              value={envType}
              onChange={(e) => setEnvType(e.target.value as EnvType)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
            >
              <option value="SANDBOX_LAB">SANDBOX_LAB</option>
              <option value="TARGET_SIM">TARGET_SIM</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Mode d’exécution IA initial
            </label>
            <select
              value={aiMode}
              onChange={(e) => setAiMode(e.target.value as AiExecutionMode)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
            >
              <option value="APPROVAL_REQUIRED">APPROVAL_REQUIRED (Recommandé)</option>
              <option value="OBSERVE_ONLY">OBSERVE_ONLY</option>
              <option value="AUTO_SAFE">AUTO_SAFE (ALLOW / QUARANTINE)</option>
            </select>
          </div>
          <p className="text-[11px] text-slate-400">
            Le drapeau <code className="text-emerald-300">is_test_env=1</code> est verrouillé
            côté serveur et ne peut pas être désactivé par le client.
          </p>
          <button
            type="submit"
            disabled={creating}
            className="w-full rounded-lg bg-cyan-600 px-4 py-2 text-sm font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
          >
            {creating ? 'Création en cours...' : 'Créer & Initialiser les données'}
          </button>
        </form>
      </div>

      {/* Détails de l'environnement actif */}
      {activeEnvDetail && (
        <div className="space-y-5 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                <h3 className="text-base font-semibold text-slate-100">
                  Environnement actif : {activeEnvDetail.name}
                </h3>
              </div>
              <p className="mt-0.5 font-mono text-xs text-slate-400">
                {activeEnvDetail.env_id} • Epoch #{activeEnvDetail.current_epoch} • Policy v
                {activeEnvDetail.policy_version}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400">Mode d’exécution :</span>
                <select
                  aria-label="Mode d'exécution IA"
                  disabled={updatingMode}
                  value={activeEnvDetail.ai_execution_mode}
                  onChange={(e) => void handleChangeMode(e.target.value as AiExecutionMode)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-cyan-300 focus:border-cyan-500 focus:outline-none"
                >
                  <option value="OBSERVE_ONLY">OBSERVE_ONLY</option>
                  <option value="APPROVAL_REQUIRED">APPROVAL_REQUIRED</option>
                  <option value="AUTO_SAFE">AUTO_SAFE</option>
                </select>
              </div>

              <button
                type="button"
                onClick={() => setConfirmResetOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/25"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Réinitialiser (Reset Epoch)
              </button>
            </div>
          </div>

          {confirmResetOpen && (
            <div className="rounded-lg border border-rose-500/50 bg-rose-950/30 p-4">
              <div className="flex items-start gap-3">
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
                <div className="flex-1 space-y-2">
                  <div className="text-sm font-semibold text-rose-200">
                    Confirmer la réinitialisation de « {activeEnvDetail.name} » ?
                  </div>
                  <p className="text-xs text-rose-200/80">
                    Cette action purge les comptes, employés, appareils, sessions, transactions,
                    événements, propositions et décisions de cet environnement, incrémente{' '}
                    <code>current_epoch</code> ({activeEnvDetail.current_epoch} →{' '}
                    {activeEnvDetail.current_epoch + 1}) et recrée les données synthétiques.{' '}
                    <strong>Le journal d’audit SHA-256 est intégralement conservé.</strong>
                  </p>
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      disabled={resetting}
                      onClick={() => void handleConfirmReset()}
                      className="rounded-md bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                    >
                      {resetting ? 'Réinitialisation...' : 'Confirmer le Reset'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmResetOpen(false)}
                      className="rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                    >
                      Annuler
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Inventaire synthétique */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {/* Comptes simulés */}
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-4">
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                <Database className="h-3.5 w-3.5 text-cyan-400" />
                Comptes simulés ({activeEnvDetail.accounts.length})
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="py-1.5 pr-2">Compte</th>
                      <th className="py-1.5 pr-2">Solde</th>
                      <th className="py-1.5 pr-2">Moy.</th>
                      <th className="py-1.5 pr-2">Géo</th>
                      <th className="py-1.5">Statut</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {activeEnvDetail.accounts.map((acc) => (
                      <tr key={acc.account_id}>
                        <td className="py-1.5 pr-2">
                          <div className="font-medium text-slate-200">{acc.holder_label}</div>
                          <div className="font-mono text-[11px] text-slate-400">
                            {acc.masked_number} • {acc.account_id}
                          </div>
                        </td>
                        <td className="py-1.5 pr-2 font-mono text-slate-200">
                          {acc.balance_minor.toLocaleString('fr-FR')} {acc.currency}
                        </td>
                        <td className="py-1.5 pr-2 font-mono text-slate-400">
                          {acc.avg_tx_amount_minor.toLocaleString('fr-FR')}
                        </td>
                        <td className="py-1.5 pr-2 font-mono text-slate-300">
                          {acc.usual_geo_country}
                        </td>
                        <td className="py-1.5 font-mono">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[11px] ${
                              acc.status === 'ACTIVE'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : acc.status === 'RESTRICTED'
                                  ? 'bg-orange-500/15 text-orange-300'
                                  : 'bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            {acc.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Employés + Appareils */}
            <div className="space-y-4">
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-4">
                <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <Users className="h-3.5 w-3.5 text-indigo-400" />
                  Employés simulés ({activeEnvDetail.staff.length})
                </div>
                <div className="space-y-1.5 text-xs">
                  {activeEnvDetail.staff.map((st) => (
                    <div
                      key={st.staff_id}
                      className="flex items-center justify-between rounded border border-slate-800/80 bg-slate-900/60 px-2.5 py-1.5"
                    >
                      <div>
                        <span className="font-medium text-slate-200">{st.staff_label}</span>
                        <span className="ml-2 font-mono text-[11px] text-slate-400">
                          {st.staff_id}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 font-mono text-[11px]">
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-indigo-300">
                          {st.role}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 ${
                            st.status === 'ACTIVE'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : st.status === 'RESTRICTED'
                                ? 'bg-orange-500/15 text-orange-300'
                                : 'bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          {st.status}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-4">
                <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <Smartphone className="h-3.5 w-3.5 text-amber-400" />
                  Appareils &amp; Sessions USSD ({activeEnvDetail.devices.length} /{' '}
                  {activeEnvDetail.sessions.length})
                </div>
                <div className="space-y-1.5 text-xs">
                  {activeEnvDetail.devices.map((dev) => (
                    <div
                      key={dev.device_id}
                      className="flex items-center justify-between rounded border border-slate-800/80 bg-slate-900/60 px-2.5 py-1.5"
                    >
                      <div>
                        <span className="font-medium text-slate-200">{dev.device_label}</span>
                        <span className="ml-2 font-mono text-[11px] text-slate-400">
                          is_bound={dev.is_bound}
                        </span>
                      </div>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[11px] ${
                          dev.trust_status === 'TRUSTED'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : dev.trust_status === 'UNKNOWN'
                              ? 'bg-amber-500/15 text-amber-300'
                              : 'bg-rose-500/15 text-rose-300'
                        }`}
                      >
                        {dev.trust_status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Transactions simulées */}
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-4">
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
              <Layers className="h-3.5 w-3.5 text-emerald-400" />
              Transactions simulées ({activeEnvDetail.transactions.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-1.5 pr-2">Transaction ID</th>
                    <th className="py-1.5 pr-2">Source</th>
                    <th className="py-1.5 pr-2">Bénéficiaire</th>
                    <th className="py-1.5 pr-2">Montant</th>
                    <th className="py-1.5 pr-2">Canal</th>
                    <th className="py-1.5">Statut</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {activeEnvDetail.transactions.map((tx) => (
                    <tr key={tx.transaction_id}>
                      <td className="py-1.5 pr-2 font-mono text-slate-300">
                        {tx.transaction_id}
                      </td>
                      <td className="py-1.5 pr-2 font-mono text-slate-400">{tx.account_id}</td>
                      <td className="py-1.5 pr-2 font-mono text-slate-300">
                        {tx.beneficiary_masked}{' '}
                        {tx.beneficiary_account_id ? '(Interne)' : '(Externe fictif)'}
                      </td>
                      <td className="py-1.5 pr-2 font-mono text-slate-200">
                        {tx.amount_minor.toLocaleString('fr-FR')} {tx.currency}
                      </td>
                      <td className="py-1.5 pr-2 font-mono text-slate-400">{tx.channel}</td>
                      <td className="py-1.5 font-mono">
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-cyan-300">
                          {tx.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
