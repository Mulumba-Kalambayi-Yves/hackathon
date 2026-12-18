import type {
  AccountRow,
  AiExecutionMode,
  DeviceRow,
  EnvironmentDetailDTO,
  EnvironmentRow,
  EnvironmentSummaryDTO,
  EnvType,
  RateLimitStateRow,
  StaffRow,
  TransactionRow,
  UssdSessionRow,
} from '../../../shared/domain.js';
import type { SqliteDatabase } from '../../database/connection.js';
import { runInImmediateTransaction } from '../../database/connection.js';
import { populateSyntheticEntitiesInTx } from '../../database/seed.js';
import { AppError } from '../../shared/errors/app-error.js';
import { generateUuid } from '../../shared/utils/crypto.js';
import { appendAuditLogInTx } from '../audit/audit.service.js';
import { assertActiveTestEnvironment } from '../security-gateway/guards.js';

function getEnvironmentCounts(
  db: SqliteDatabase,
  envId: string,
  currentEpoch: number,
): EnvironmentSummaryDTO['counts'] {
  const countQuery = (sql: string, ...args: unknown[]): number => {
    const row = db.prepare(sql).get(...args) as { cnt: number };
    return row.cnt;
  };

  return {
    accounts: countQuery('SELECT COUNT(*) AS cnt FROM compte_simule WHERE env_id = ?', envId),
    staff: countQuery('SELECT COUNT(*) AS cnt FROM employe_simule WHERE env_id = ?', envId),
    devices: countQuery('SELECT COUNT(*) AS cnt FROM appareil WHERE env_id = ?', envId),
    sessions: countQuery('SELECT COUNT(*) AS cnt FROM session_ussd WHERE env_id = ?', envId),
    transactions: countQuery(
      'SELECT COUNT(*) AS cnt FROM transaction_simulee WHERE env_id = ?',
      envId,
    ),
    events_current_epoch: countQuery(
      'SELECT COUNT(*) AS cnt FROM evenement_attaque WHERE env_id = ? AND env_epoch = ?',
      envId,
      currentEpoch,
    ),
    proposals_pending: countQuery(
      "SELECT COUNT(*) AS cnt FROM proposition_action WHERE env_id = ? AND env_epoch = ? AND proposal_status = 'PENDING'",
      envId,
      currentEpoch,
    ),
    audit_entries: countQuery('SELECT COUNT(*) AS cnt FROM audit_log WHERE env_id = ?', envId),
  };
}

export function listEnvironments(db: SqliteDatabase): EnvironmentSummaryDTO[] {
  const rows = db
    .prepare('SELECT * FROM environnement ORDER BY created_at ASC')
    .all() as EnvironmentRow[];

  return rows.map((row) => ({
    ...row,
    counts: getEnvironmentCounts(db, row.env_id, row.current_epoch),
  }));
}

export function getEnvironmentDetail(db: SqliteDatabase, envId: string): EnvironmentDetailDTO {
  const env = db
    .prepare('SELECT * FROM environnement WHERE env_id = ?')
    .get(envId) as EnvironmentRow | undefined;

  if (!env) {
    throw new AppError(404, 'ENV_NOT_FOUND', `Environment "${envId}" does not exist.`);
  }

  const accounts = db
    .prepare('SELECT * FROM compte_simule WHERE env_id = ? ORDER BY account_id ASC')
    .all(envId) as AccountRow[];
  const staff = db
    .prepare('SELECT * FROM employe_simule WHERE env_id = ? ORDER BY staff_id ASC')
    .all(envId) as StaffRow[];
  const devices = db
    .prepare('SELECT * FROM appareil WHERE env_id = ? ORDER BY device_id ASC')
    .all(envId) as DeviceRow[];
  const sessions = db
    .prepare('SELECT * FROM session_ussd WHERE env_id = ? ORDER BY session_id ASC')
    .all(envId) as UssdSessionRow[];
  const transactions = db
    .prepare('SELECT * FROM transaction_simulee WHERE env_id = ? ORDER BY created_at DESC')
    .all(envId) as TransactionRow[];
  const rate_limits = db
    .prepare('SELECT * FROM rate_limit_state WHERE env_id = ? ORDER BY bucket_key ASC')
    .all(envId) as RateLimitStateRow[];

  return {
    ...env,
    counts: getEnvironmentCounts(db, env.env_id, env.current_epoch),
    accounts,
    staff,
    devices,
    sessions,
    transactions,
    rate_limits,
  };
}

export interface CreateEnvironmentInput {
  name: string;
  env_type: EnvType;
  ai_execution_mode: AiExecutionMode;
  actor_id: string;
}

/**
 * Always enforces `is_test_env = 1` server-side. Client input can never create a production/real environment.
 */
export function createEnvironment(
  db: SqliteDatabase,
  input: CreateEnvironmentInput,
  policyVersion: string,
): EnvironmentDetailDTO {
  const envId = `env-${generateUuid().slice(0, 12)}`;
  const nowIso = new Date().toISOString();

  runInImmediateTransaction(db, () => {
    db.prepare(
      `INSERT INTO environnement (
        env_id, name, env_type, is_test_env, ai_execution_mode,
        status, current_epoch, policy_version, created_at, updated_at
      ) VALUES (?, ?, ?, 1, ?, 'ACTIVE', 1, ?, ?, ?)`,
    ).run(envId, input.name, input.env_type, input.ai_execution_mode, policyVersion, nowIso, nowIso);

    populateSyntheticEntitiesInTx(db, envId, nowIso);

    appendAuditLogInTx(db, {
      env_id: envId,
      env_epoch: 1,
      actor_type: 'ANALYST',
      actor_id: input.actor_id,
      action_code: 'ENV_CREATED',
      subject_type: 'ENVIRONMENT',
      subject_id: envId,
      redacted_target: `ENVIRONMENT:${envId}`,
      payload_summary: {
        name: input.name,
        env_type: input.env_type,
        ai_execution_mode: input.ai_execution_mode,
        is_test_env: 1,
        policy_version: policyVersion,
      },
      logged_at: nowIso,
    });
  });

  return getEnvironmentDetail(db, envId);
}

export function updateEnvironmentMode(
  db: SqliteDatabase,
  envId: string,
  newMode: AiExecutionMode,
  actorId: string,
): EnvironmentDetailDTO {
  const nowIso = new Date().toISOString();

  runInImmediateTransaction(db, () => {
    const env = assertActiveTestEnvironment(db, envId);
    const previousMode = env.ai_execution_mode;

    db.prepare(
      `UPDATE environnement
       SET ai_execution_mode = ?, updated_at = ?
       WHERE env_id = ?`,
    ).run(newMode, nowIso, envId);

    appendAuditLogInTx(db, {
      env_id: envId,
      env_epoch: env.current_epoch,
      actor_type: 'ANALYST',
      actor_id: actorId,
      action_code: 'ENV_MODE_CHANGED',
      subject_type: 'ENVIRONMENT',
      subject_id: envId,
      redacted_target: `ENVIRONMENT:${envId}`,
      payload_summary: {
        previous_mode: previousMode,
        new_mode: newMode,
      },
      logged_at: nowIso,
    });
  });

  return getEnvironmentDetail(db, envId);
}

export interface ResetEnvironmentResult {
  env: EnvironmentDetailDTO;
  previous_epoch: number;
  new_epoch: number;
  purged_counts: Record<string, number>;
  audit_entries_preserved: number;
}

/**
 * Transactional reset following exact purge order from SANDBOX_SPEC v2:
 * 1. decision_humaine -> 2. proposition_action -> 3. evenement_attaque
 * -> 4. transaction_simulee -> 5. session_ussd -> 6. appareil
 * -> 7. compte_simule -> 8. employe_simule -> 9. rate_limit_state
 * Never deletes audit_log. Increments current_epoch, re-seeds entities, appends ENV_RESET.
 */
export function resetEnvironment(
  db: SqliteDatabase,
  envId: string,
  actorId: string,
): ResetEnvironmentResult {
  const nowIso = new Date().toISOString();
  let previousEpoch = 1;
  let newEpoch = 2;
  const purgedCounts: Record<string, number> = {};
  let auditEntriesPreserved = 0;

  runInImmediateTransaction(db, () => {
    const env = assertActiveTestEnvironment(db, envId);
    previousEpoch = env.current_epoch;
    newEpoch = previousEpoch + 1;

    // Mark RESETTING transiently inside the atomic transaction
    db.prepare(`UPDATE environnement SET status = 'RESETTING', updated_at = ? WHERE env_id = ?`).run(
      nowIso,
      envId,
    );

    const purgeOrder = [
      'decision_humaine',
      'proposition_action',
      'evenement_attaque',
      'transaction_simulee',
      'session_ussd',
      'appareil',
      'compte_simule',
      'employe_simule',
      'rate_limit_state',
    ] as const;

    for (const table of purgeOrder) {
      const info = db.prepare(`DELETE FROM ${table} WHERE env_id = ?`).run(envId);
      purgedCounts[table] = info.changes;
    }

    db.prepare(
      `UPDATE environnement
       SET current_epoch = ?, status = 'ACTIVE', updated_at = ?
       WHERE env_id = ?`,
    ).run(newEpoch, nowIso, envId);

    populateSyntheticEntitiesInTx(db, envId, nowIso);

    const auditCountBefore = db
      .prepare('SELECT COUNT(*) AS cnt FROM audit_log WHERE env_id = ?')
      .get(envId) as { cnt: number };
    auditEntriesPreserved = auditCountBefore.cnt;

    appendAuditLogInTx(db, {
      env_id: envId,
      env_epoch: newEpoch,
      actor_type: 'ANALYST',
      actor_id: actorId,
      action_code: 'ENV_RESET',
      subject_type: 'ENVIRONMENT',
      subject_id: envId,
      redacted_target: `ENVIRONMENT:${envId}`,
      payload_summary: {
        previous_epoch: previousEpoch,
        new_epoch: newEpoch,
        purged_counts: purgedCounts,
        audit_entries_preserved: auditEntriesPreserved,
      },
      logged_at: nowIso,
    });
  });

  return {
    env: getEnvironmentDetail(db, envId),
    previous_epoch: previousEpoch,
    new_epoch: newEpoch,
    purged_counts: purgedCounts,
    audit_entries_preserved: auditEntriesPreserved,
  };
}
