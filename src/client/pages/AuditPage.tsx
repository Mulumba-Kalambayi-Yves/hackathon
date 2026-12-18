import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileSearch,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type {
  ActorType,
  AttackEventRow,
  AuditLogRow,
  AuditVerificationResult,
  EnvironmentDetailDTO,
  IngressChannel,
} from '../../shared/domain';
import { api } from '../services/api';

interface AuditPageProps {
  activeEnvDetail: EnvironmentDetailDTO | null;
}

export function AuditPage({ activeEnvDetail }: AuditPageProps) {
  const [tab, setTab] = useState<'audit' | 'events'>('audit');
  const [auditRows, setAuditRows] = useState<AuditLogRow[]>([]);
  const [eventsRows, setEventsRows] = useState<AttackEventRow[]>([]);
  const [selectedAudit, setSelectedAudit] = useState<AuditLogRow | null>(null);
  const [verifyResult, setVerifyResult] = useState<AuditVerificationResult | null>(null);

  const [epochFilter, setEpochFilter] = useState('');
  const [actorFilter, setActorFilter] = useState<ActorType | ''>('');
  const [channelFilter, setChannelFilter] = useState<IngressChannel | ''>('');
  const [loading, setLoading] = useState(false);

  const loadData = useCallback(async () => {
    if (!activeEnvDetail) return;
    setLoading(true);
    const parsedEpoch = epochFilter ? Number.parseInt(epochFilter, 10) : undefined;
    try {
      const [auditRes, eventsRes] = await Promise.all([
        api.listAudit(activeEnvDetail.env_id, {
          epoch: parsedEpoch,
          actor_type: actorFilter || undefined,
          limit: 100,
        }),
        api.listEvents(activeEnvDetail.env_id, {
          epoch: parsedEpoch,
          channel: channelFilter || undefined,
          limit: 100,
        }),
      ]);
      setAuditRows(auditRes.items);
      setEventsRows(eventsRes.items);
      if (auditRes.items.length > 0 && !selectedAudit) {
        setSelectedAudit(auditRes.items[0]!);
      }
    } finally {
      setLoading(false);
    }
  }, [activeEnvDetail, epochFilter, actorFilter, channelFilter, selectedAudit]);

  useEffect(() => {
    setVerifyResult(null);
    void loadData();
  }, [loadData]);

  async function handleVerifyChain() {
    if (!activeEnvDetail) return;
    const res = await api.verifyAudit(activeEnvDetail.env_id);
    setVerifyResult(res);
  }

  if (!activeEnvDetail) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-sm text-slate-400">
        Sélectionnez un environnement pour consulter le journal d’audit.
      </div>
    );
  }

  const parsedEpoch = epochFilter ? Number.parseInt(epochFilter, 10) : undefined;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-100">
            Écran 5 — Événements &amp; Journal d’audit SHA-256
          </h2>
          <p className="text-sm text-slate-400">
            Journal à altération détectable (<code className="text-cyan-300">tamper-evident</code>)
            conservé à travers les resets d’epoch.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleVerifyChain()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            <ShieldCheck className="h-4 w-4" />
            Vérifier la chaîne SHA-256
          </button>
          <a
            href={api.getAuditExportUrl(activeEnvDetail.env_id, 'json', parsedEpoch)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            Export JSON
          </a>
          <a
            href={api.getAuditExportUrl(activeEnvDetail.env_id, 'csv', parsedEpoch)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </a>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Résultat vérification SHA-256 */}
      {verifyResult && (
        <div
          className={`rounded-xl border p-4 text-xs ${
            verifyResult.valid
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/50 bg-rose-500/15 text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            {verifyResult.valid ? (
              <>
                <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                Chaîne d’audit SHA-256 VALIDE ({verifyResult.total_entries} entrées vérifiées •
                Epochs : {verifyResult.epochs_present.join(', ')})
              </>
            ) : (
              <>
                <ShieldAlert className="h-5 w-5 text-rose-400" />
                ALTÉRATION DÉTECTÉE (première séquence corrompue : #
                {verifyResult.first_corrupted_seq})
              </>
            )}
          </div>
          <p className="mt-1.5 text-slate-300">{verifyResult.disclaimer}</p>
          {verifyResult.errors.length > 0 && (
            <ul className="mt-2 list-disc pl-5 font-mono text-[11px] text-rose-200">
              {verifyResult.errors.map((e) => (
                <li key={`${e.chain_seq}-${e.log_id}`}>
                  seq={e.chain_seq} ({e.log_id}): {e.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Onglets + Filtres */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              tab === 'audit'
                ? 'bg-cyan-600 text-white'
                : 'bg-slate-950 text-slate-300 hover:bg-slate-800'
            }`}
          >
            Journal d’audit ({auditRows.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('events')}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              tab === 'events'
                ? 'bg-cyan-600 text-white'
                : 'bg-slate-950 text-slate-300 hover:bg-slate-800'
            }`}
          >
            Événements d’attaque ({eventsRows.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input
            type="number"
            min={1}
            placeholder="Epoch (tous)"
            value={epochFilter}
            onChange={(e) => setEpochFilter(e.target.value)}
            className="w-28 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
          />
          {tab === 'audit' ? (
            <select
              value={actorFilter}
              onChange={(e) => setActorFilter(e.target.value as ActorType | '')}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
            >
              <option value="">Tous acteurs</option>
              <option value="GATEWAY">GATEWAY</option>
              <option value="BLUE_AGENT">BLUE_AGENT</option>
              <option value="POLICY_ENGINE">POLICY_ENGINE</option>
              <option value="ANALYST">ANALYST</option>
              <option value="SYSTEM">SYSTEM</option>
            </select>
          ) : (
            <select
              value={channelFilter}
              onChange={(e) => setChannelFilter(e.target.value as IngressChannel | '')}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
            >
              <option value="">Tous canaux</option>
              <option value="LOGIN">LOGIN</option>
              <option value="USSD">USSD</option>
              <option value="TRANSFER">TRANSFER</option>
              <option value="BACKOFFICE">BACKOFFICE</option>
            </select>
          )}
        </div>
      </div>

      {tab === 'audit' ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60 xl:col-span-3">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-slate-950/60 text-slate-400">
                <tr>
                  <th className="px-3 py-2.5">Seq</th>
                  <th className="px-3 py-2.5">Epoch</th>
                  <th className="px-3 py-2.5">Acteur</th>
                  <th className="px-3 py-2.5">Action</th>
                  <th className="px-3 py-2.5">Cible</th>
                  <th className="px-3 py-2.5">Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {auditRows.map((row) => (
                  <tr
                    key={row.log_id}
                    onClick={() => setSelectedAudit(row)}
                    className={`cursor-pointer transition hover:bg-slate-800/50 ${
                      selectedAudit?.log_id === row.log_id ? 'bg-cyan-950/30' : ''
                    }`}
                  >
                    <td className="px-3 py-2 font-mono text-slate-300">#{row.chain_seq}</td>
                    <td className="px-3 py-2 font-mono text-slate-400">E{row.env_epoch}</td>
                    <td className="px-3 py-2">
                      <div className="font-mono text-cyan-300">{row.actor_type}</div>
                      <div className="font-mono text-[11px] text-slate-400">{row.actor_id}</div>
                    </td>
                    <td className="px-3 py-2 font-mono font-semibold text-slate-200">
                      {row.action_code}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-300">
                      {row.redacted_target}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-400">
                      {row.entry_hash.slice(0, 12)}…
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 text-xs xl:col-span-2">
            <div className="mb-3 flex items-center gap-2 font-semibold text-slate-200">
              <FileSearch className="h-4 w-4 text-cyan-400" />
              Détail de l’entrée d’audit
            </div>
            {!selectedAudit ? (
              <p className="text-slate-400">Cliquez sur une ligne pour inspecter le chaînage.</p>
            ) : (
              <div className="space-y-3">
                <div className="font-mono text-[11px] text-slate-400">
                  chain_seq=#{selectedAudit.chain_seq} • epoch={selectedAudit.env_epoch} •{' '}
                  {selectedAudit.logged_at}
                </div>
                <div>
                  <div className="mb-1 text-slate-400">prev_hash</div>
                  <div className="break-all rounded border border-slate-800 bg-slate-950 p-2 font-mono text-[11px] text-slate-300">
                    {selectedAudit.prev_hash}
                  </div>
                </div>
                <div>
                  <div className="mb-1 text-slate-400">entry_hash</div>
                  <div className="break-all rounded border border-cyan-500/30 bg-slate-950 p-2 font-mono text-[11px] text-cyan-300">
                    {selectedAudit.entry_hash}
                  </div>
                </div>
                <div>
                  <div className="mb-1 text-slate-400">payload_summary_json</div>
                  <pre className="max-h-56 overflow-auto rounded border border-slate-800 bg-slate-950 p-2.5 font-mono text-[11px] text-slate-300">
                    {JSON.stringify(JSON.parse(selectedAudit.payload_summary_json), null, 2)}
                  </pre>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-slate-950/60 text-slate-400">
              <tr>
                <th className="px-3 py-2.5">Date</th>
                <th className="px-3 py-2.5">Epoch</th>
                <th className="px-3 py-2.5">Canal</th>
                <th className="px-3 py-2.5">Scénario / Source</th>
                <th className="px-3 py-2.5">Cible</th>
                <th className="px-3 py-2.5">IP fictive</th>
                <th className="px-3 py-2.5">Injection</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {eventsRows.map((ev) => (
                <tr key={ev.event_id}>
                  <td className="px-3 py-2 font-mono text-[11px] text-slate-400">
                    {new Date(ev.created_at).toLocaleString('fr-FR')}
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-400">E{ev.env_epoch}</td>
                  <td className="px-3 py-2 font-mono text-cyan-300">{ev.channel}</td>
                  <td className="px-3 py-2 font-mono text-slate-200">
                    {ev.scenario_id ?? ev.source}
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-300">
                    {ev.primary_target_type}:{ev.primary_target_id}
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-400">{ev.source_ip_masked}</td>
                  <td className="px-3 py-2 font-mono">
                    {ev.prompt_injection_signal === 1 ? (
                      <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-rose-300">
                        DETECTED
                      </span>
                    ) : (
                      <span className="text-slate-500">0</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
