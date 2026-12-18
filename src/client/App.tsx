import { useCallback, useEffect, useState } from 'react';
import { BrowserRouter, NavLink, Route, Routes } from 'react-router-dom';
import {
  Activity,
  CheckSquare,
  FileCheck2,
  ListChecks,
  Server,
  Shield,
} from 'lucide-react';
import type { EnvironmentDetailDTO, EnvironmentSummaryDTO } from '../shared/domain';
import { AuditPage } from './pages/AuditPage';
import { EnvironmentsPage } from './pages/EnvironmentsPage';
import { ProposalsPage } from './pages/ProposalsPage';
import { SimulationsPage } from './pages/SimulationsPage';
import { ValidationPage } from './pages/ValidationPage';
import { api, ApiClientError } from './services/api';

function AppShell() {
  const [envs, setEnvs] = useState<EnvironmentSummaryDTO[]>([]);
  const [activeEnvId, setActiveEnvId] = useState<string>('');
  const [activeEnvDetail, setActiveEnvDetail] = useState<EnvironmentDetailDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refreshData = useCallback(async (preferredEnvId?: string) => {
    setLoadError(null);
    try {
      const listRes = await api.listEnvs();
      setEnvs(listRes.items);

      const targetEnvId =
        preferredEnvId ||
        (activeEnvId && listRes.items.some((e) => e.env_id === activeEnvId)
          ? activeEnvId
          : listRes.items[0]?.env_id ?? '');

      if (targetEnvId) {
        setActiveEnvId(targetEnvId);
        const detail = await api.getEnvDetail(targetEnvId);
        setActiveEnvDetail(detail);
      } else {
        setActiveEnvDetail(null);
      }
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? err.message
          : 'Impossible de contacter l’API backend BankShield AI.';
      setLoadError(msg);
    } finally {
      setLoading(false);
    }
  }, [activeEnvId]);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  async function handleSelectEnv(envId: string) {
    setActiveEnvId(envId);
    try {
      const detail = await api.getEnvDetail(envId);
      setActiveEnvDetail(detail);
    } catch (err) {
      const msg = err instanceof ApiClientError ? err.message : 'Erreur chargement environnement.';
      setLoadError(msg);
    }
  }

  const navItems = [
    { to: '/', label: '1. Environnements', icon: Server },
    { to: '/simulations', label: '2. Simulations & Attaques', icon: Activity },
    { to: '/proposals', label: '3. File Propositions', icon: ListChecks },
    { to: '/decide', label: '4. Validation Humaine', icon: CheckSquare },
    { to: '/audit', label: '5. Événements & Audit', icon: FileCheck2 },
  ];

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100 lg:flex-row">
      {/* Sidebar */}
      <aside className="w-full shrink-0 border-b border-slate-800 bg-slate-900/90 p-4 lg:w-72 lg:border-b-0 lg:border-r">
        <div className="flex items-center gap-2.5 border-b border-slate-800 pb-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-cyan-600/20 text-cyan-400 ring-1 ring-cyan-500/40">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-slate-100">BankShield AI</div>
            <div className="text-[11px] font-medium text-cyan-400">
              Sandbox &amp; Sécurité v2
            </div>
          </div>
        </div>

        {/* Sélecteur rapide d'environnement */}
        <div className="mt-4 space-y-1.5">
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Environnement actif
          </label>
          <select
            aria-label="Sélecteur d'environnement actif"
            value={activeEnvId}
            onChange={(e) => void handleSelectEnv(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
          >
            {envs.map((env) => (
              <option key={env.env_id} value={env.env_id}>
                {env.name} ({env.env_type})
              </option>
            ))}
          </select>
          {activeEnvDetail && (
            <div className="grid grid-cols-2 gap-1.5 pt-1 font-mono text-[11px]">
              <div className="rounded border border-slate-800 bg-slate-950 px-2 py-1 text-slate-300">
                Epoch: <strong className="text-cyan-300">{activeEnvDetail.current_epoch}</strong>
              </div>
              <div className="rounded border border-slate-800 bg-slate-950 px-2 py-1 text-slate-300">
                Pending:{' '}
                <strong className="text-amber-300">
                  {activeEnvDetail.counts.proposals_pending}
                </strong>
              </div>
            </div>
          )}
        </div>

        {/* Navigation */}
        <nav className="mt-5 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition ${
                    isActive
                      ? 'bg-cyan-600/20 text-cyan-300 ring-1 ring-cyan-500/40'
                      : 'text-slate-300 hover:bg-slate-800/70 hover:text-slate-100'
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                {item.label}
              </NavLink>
            );
          })}
        </nav>

        <div className="mt-6 rounded-lg border border-emerald-500/30 bg-emerald-950/20 p-3 text-[11px] text-emerald-200/90">
          <div className="font-semibold text-emerald-300">Périmètre 100 % Synthétique</div>
          <p className="mt-1 text-emerald-200/75">
            Aucun accès bancaire réel, aucune cible externe, données fictives uniquement.
          </p>
        </div>
      </aside>

      {/* Main content */}
      <main className="flex-1 p-5 lg:p-8">
        {activeEnvDetail && (
          <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
              <div className="text-[11px] text-slate-400">Mode IA</div>
              <div className="mt-1 font-mono text-xs font-semibold text-cyan-300">
                {activeEnvDetail.ai_execution_mode}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
              <div className="text-[11px] text-slate-400">Événements (Epoch)</div>
              <div className="mt-1 font-mono text-base font-bold text-slate-100">
                {activeEnvDetail.counts.events_current_epoch}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
              <div className="text-[11px] text-slate-400">Propositions PENDING</div>
              <div className="mt-1 font-mono text-base font-bold text-amber-300">
                {activeEnvDetail.counts.proposals_pending}
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3">
              <div className="text-[11px] text-slate-400">Entrées Audit SHA-256</div>
              <div className="mt-1 font-mono text-base font-bold text-emerald-300">
                {activeEnvDetail.counts.audit_entries}
              </div>
            </div>
          </div>
        )}

        {loadError && (
          <div className="mb-6 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
            {loadError}
          </div>
        )}

        {loading ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
            Chargement de la plateforme BankShield AI...
          </div>
        ) : (
          <Routes>
            <Route
              path="/"
              element={
                <EnvironmentsPage
                  envs={envs}
                  activeEnvId={activeEnvId}
                  activeEnvDetail={activeEnvDetail}
                  onSelectEnv={(id) => void handleSelectEnv(id)}
                  onRefresh={() => refreshData()}
                />
              }
            />
            <Route
              path="/simulations"
              element={
                <SimulationsPage
                  activeEnvDetail={activeEnvDetail}
                  onRefresh={() => refreshData()}
                />
              }
            />
            <Route
              path="/proposals"
              element={<ProposalsPage activeEnvDetail={activeEnvDetail} />}
            />
            <Route
              path="/decide"
              element={
                <ValidationPage
                  activeEnvDetail={activeEnvDetail}
                  onRefresh={() => refreshData()}
                />
              }
            />
            <Route
              path="/decide/:proposalId"
              element={
                <ValidationPage
                  activeEnvDetail={activeEnvDetail}
                  onRefresh={() => refreshData()}
                />
              }
            />
            <Route path="/audit" element={<AuditPage activeEnvDetail={activeEnvDetail} />} />
          </Routes>
        )}
      </main>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppShell />
    </BrowserRouter>
  );
}
export default App;
