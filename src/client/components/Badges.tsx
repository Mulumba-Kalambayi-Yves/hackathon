import type { ActionType, ExecutionStatus, ProposalStatus } from '../../shared/domain';

export function RiskBadge({ score }: { score: number | null }) {
  if (score === null) {
    return (
      <span className="inline-flex items-center rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-300">
        N/A
      </span>
    );
  }
  const classes =
    score >= 80
      ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
      : score >= 60
        ? 'border-orange-500/40 bg-orange-500/15 text-orange-300'
        : score >= 25
          ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
          : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';

  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-xs font-semibold ${classes}`}
    >
      {score}/100
    </span>
  );
}

export function ActionBadge({ action }: { action: ActionType }) {
  const classes: Record<ActionType, string> = {
    ALLOW: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    STEP_UP_AUTH: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    QUARANTINE: 'border-orange-500/40 bg-orange-500/15 text-orange-300',
    BLOCK: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  };
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-xs font-semibold ${classes[action]}`}
    >
      {action}
    </span>
  );
}

export function ProposalStatusBadge({ status }: { status: ProposalStatus }) {
  const classes: Record<ProposalStatus, string> = {
    PENDING: 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300',
    DECIDED: 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300',
    AUTO_COMMITTED: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    OBSERVED_ONLY: 'border-slate-600 bg-slate-800 text-slate-300',
    EXPIRED: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    CANCELLED: 'border-slate-600 bg-slate-800 text-slate-400',
  };
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-xs font-medium ${classes[status]}`}
    >
      {status}
    </span>
  );
}

export function ExecutionStatusBadge({ status }: { status: ExecutionStatus }) {
  const classes: Record<ExecutionStatus, string> = {
    NOT_APPLICABLE: 'border-slate-700 bg-slate-800/80 text-slate-400',
    PENDING_EXEC: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    EXECUTED: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    EXECUTION_FAILED: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
    SKIPPED: 'border-slate-700 bg-slate-800 text-slate-400',
  };
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-xs font-medium ${classes[status]}`}
    >
      {status}
    </span>
  );
}
