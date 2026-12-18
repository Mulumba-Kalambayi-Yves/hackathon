import {
  ACTION_TARGET_MATRIX,
  type ActionType,
  type AttackEventRow,
  type HumanDecisionRow,
  type ProposalDTO,
  type ProposalRow,
  type ProposalStatus,
  type TargetType,
} from '../../../shared/domain.js';
import type { SqliteDatabase } from '../../database/connection.js';
import { AppError } from '../../shared/errors/app-error.js';

export function getAllowedActionsForTarget(targetType: TargetType): ActionType[] {
  return (Object.keys(ACTION_TARGET_MATRIX) as ActionType[]).filter((action) =>
    ACTION_TARGET_MATRIX[action].includes(targetType),
  );
}

export function hydrateProposalDTO(db: SqliteDatabase, row: ProposalRow): ProposalDTO {
  const decision =
    (db
      .prepare('SELECT * FROM decision_humaine WHERE env_id = ? AND proposal_id = ?')
      .get(row.env_id, row.proposal_id) as HumanDecisionRow | undefined) ?? null;

  const event =
    (db
      .prepare('SELECT * FROM evenement_attaque WHERE env_id = ? AND event_id = ?')
      .get(row.env_id, row.event_id) as AttackEventRow | undefined) ?? null;

  let triggeredRules: string[] = [];
  try {
    const parsed: unknown = JSON.parse(row.triggered_rules_json);
    if (Array.isArray(parsed)) {
      triggeredRules = parsed.map(String);
    }
  } catch {
    triggeredRules = [];
  }

  let facts: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(row.facts_json);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      facts = parsed as Record<string, unknown>;
    }
  } catch {
    facts = {};
  }

  return {
    ...row,
    triggered_rules: triggeredRules,
    facts,
    decision,
    event,
    allowed_actions_for_target: getAllowedActionsForTarget(row.target_type),
  };
}

export interface ProposalListFilters {
  status?: ProposalStatus;
  min_risk?: number;
  max_risk?: number;
  action?: ActionType;
  target_type?: TargetType;
  epoch?: number;
  limit?: number;
  offset?: number;
}

export interface PaginatedProposalsResult {
  env_id: string;
  total: number;
  limit: number;
  offset: number;
  items: ProposalDTO[];
}

export function listProposals(
  db: SqliteDatabase,
  envId: string,
  filters: ProposalListFilters = {},
): PaginatedProposalsResult {
  const conditions: string[] = ['env_id = ?'];
  const params: unknown[] = [envId];

  if (filters.status) {
    conditions.push('proposal_status = ?');
    params.push(filters.status);
  }
  if (filters.min_risk !== undefined) {
    conditions.push('risk_score >= ?');
    params.push(filters.min_risk);
  }
  if (filters.max_risk !== undefined) {
    conditions.push('risk_score <= ?');
    params.push(filters.max_risk);
  }
  if (filters.action) {
    conditions.push('proposed_action = ?');
    params.push(filters.action);
  }
  if (filters.target_type) {
    conditions.push('target_type = ?');
    params.push(filters.target_type);
  }
  if (filters.epoch !== undefined) {
    conditions.push('env_epoch = ?');
    params.push(filters.epoch);
  }

  const whereClause = conditions.join(' AND ');
  const limit = Math.min(Math.max(filters.limit ?? 50, 1), 200);
  const offset = Math.max(filters.offset ?? 0, 0);

  const countRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM proposition_action WHERE ${whereClause}`)
    .get(...params) as { cnt: number };

  const rows = db
    .prepare(
      `SELECT *
       FROM proposition_action
       WHERE ${whereClause}
       ORDER BY created_at DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset) as ProposalRow[];

  return {
    env_id: envId,
    total: countRow.cnt,
    limit,
    offset,
    items: rows.map((row) => hydrateProposalDTO(db, row)),
  };
}

export function getProposalById(
  db: SqliteDatabase,
  envId: string,
  proposalId: string,
): ProposalDTO {
  const row = db
    .prepare('SELECT * FROM proposition_action WHERE proposal_id = ?')
    .get(proposalId) as ProposalRow | undefined;

  if (!row) {
    throw new AppError(404, 'PROPOSAL_NOT_FOUND', `Proposal "${proposalId}" not found.`);
  }
  if (row.env_id !== envId) {
    throw new AppError(
      403,
      'CROSS_ENV_VIOLATION',
      `Proposal "${proposalId}" does not belong to environment "${envId}".`,
    );
  }

  return hydrateProposalDTO(db, row);
}
