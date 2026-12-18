import type {
  ActorType,
  AuditChainError,
  AuditLogRow,
  AuditVerificationResult,
} from '../../../shared/domain.js';
import type { SqliteDatabase } from '../../database/connection.js';
import { runInImmediateTransaction } from '../../database/connection.js';
import { canonicalJsonStringify } from '../../shared/utils/canonical-json.js';
import { computeAuditEntryHash, generateUuid, GENESIS_PREV_HASH } from '../../shared/utils/crypto.js';

export interface AppendAuditInput {
  env_id: string;
  env_epoch: number;
  actor_type: ActorType;
  actor_id: string;
  action_code: string;
  subject_type: string;
  subject_id: string;
  redacted_target: string;
  payload_summary: Record<string, unknown>;
  logged_at?: string;
}

export interface AuditListFilters {
  epoch?: number;
  action_code?: string;
  actor_type?: ActorType;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export interface PaginatedAuditResult {
  env_id: string;
  total: number;
  limit: number;
  offset: number;
  items: AuditLogRow[];
}

export function appendAuditLogInTx(db: SqliteDatabase, input: AppendAuditInput): AuditLogRow {
  const lastRow = db
    .prepare(
      `SELECT chain_seq, entry_hash
       FROM audit_log
       WHERE env_id = ?
       ORDER BY chain_seq DESC
       LIMIT 1`,
    )
    .get(input.env_id) as { chain_seq: number; entry_hash: string } | undefined;

  const chain_seq = lastRow ? lastRow.chain_seq + 1 : 1;
  const prev_hash = lastRow ? lastRow.entry_hash : GENESIS_PREV_HASH;
  const log_id = generateUuid();
  const logged_at = input.logged_at ?? new Date().toISOString();
  const payload_summary_json = canonicalJsonStringify(input.payload_summary);

  const entry_hash = computeAuditEntryHash({
    log_id,
    env_id: input.env_id,
    env_epoch: input.env_epoch,
    chain_seq,
    logged_at,
    actor_type: input.actor_type,
    actor_id: input.actor_id,
    action_code: input.action_code,
    subject_type: input.subject_type,
    subject_id: input.subject_id,
    redacted_target: input.redacted_target,
    payload_summary_json,
    prev_hash,
  });

  db.prepare(
    `INSERT INTO audit_log (
      log_id, env_id, env_epoch, chain_seq, logged_at,
      actor_type, actor_id, action_code, subject_type, subject_id,
      redacted_target, payload_summary_json, prev_hash, entry_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    log_id,
    input.env_id,
    input.env_epoch,
    chain_seq,
    logged_at,
    input.actor_type,
    input.actor_id,
    input.action_code,
    input.subject_type,
    input.subject_id,
    input.redacted_target,
    payload_summary_json,
    prev_hash,
    entry_hash,
  );

  return {
    log_id,
    env_id: input.env_id,
    env_epoch: input.env_epoch,
    chain_seq,
    logged_at,
    actor_type: input.actor_type,
    actor_id: input.actor_id,
    action_code: input.action_code,
    subject_type: input.subject_type,
    subject_id: input.subject_id,
    redacted_target: input.redacted_target,
    payload_summary_json,
    prev_hash,
    entry_hash,
  };
}

export function appendAuditLog(db: SqliteDatabase, input: AppendAuditInput): AuditLogRow {
  if (db.inTransaction) {
    return appendAuditLogInTx(db, input);
  }
  return runInImmediateTransaction(db, () => appendAuditLogInTx(db, input));
}

export function listAuditLogs(
  db: SqliteDatabase,
  envId: string,
  filters: AuditListFilters = {},
): PaginatedAuditResult {
  const conditions: string[] = ['env_id = ?'];
  const params: unknown[] = [envId];

  if (filters.epoch !== undefined) {
    conditions.push('env_epoch = ?');
    params.push(filters.epoch);
  }
  if (filters.action_code) {
    conditions.push('action_code = ?');
    params.push(filters.action_code);
  }
  if (filters.actor_type) {
    conditions.push('actor_type = ?');
    params.push(filters.actor_type);
  }
  if (filters.from) {
    conditions.push('logged_at >= ?');
    params.push(filters.from);
  }
  if (filters.to) {
    conditions.push('logged_at <= ?');
    params.push(filters.to);
  }

  const whereClause = conditions.join(' AND ');
  const limit = Math.min(Math.max(filters.limit ?? 50, 1), 500);
  const offset = Math.max(filters.offset ?? 0, 0);

  const countRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM audit_log WHERE ${whereClause}`)
    .get(...params) as { cnt: number };

  const items = db
    .prepare(
      `SELECT *
       FROM audit_log
       WHERE ${whereClause}
       ORDER BY chain_seq DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset) as AuditLogRow[];

  return {
    env_id: envId,
    total: countRow.cnt,
    limit,
    offset,
    items,
  };
}

export function verifyAuditChain(db: SqliteDatabase, envId: string): AuditVerificationResult {
  const rows = db
    .prepare(
      `SELECT *
       FROM audit_log
       WHERE env_id = ?
       ORDER BY chain_seq ASC`,
    )
    .all(envId) as AuditLogRow[];

  const errors: AuditChainError[] = [];
  const epochsSet = new Set<number>();
  let expectedSeq = 1;
  let expectedPrevHash = GENESIS_PREV_HASH;

  for (const row of rows) {
    epochsSet.add(row.env_epoch);

    if (row.chain_seq !== expectedSeq) {
      errors.push({
        chain_seq: row.chain_seq,
        log_id: row.log_id,
        reason: `Sequence gap or out-of-order entry: expected chain_seq=${expectedSeq}, got ${row.chain_seq}`,
      });
    }

    if (row.prev_hash !== expectedPrevHash) {
      errors.push({
        chain_seq: row.chain_seq,
        log_id: row.log_id,
        reason: `Broken prev_hash link at chain_seq=${row.chain_seq}`,
      });
    }

    let recomputedHash: string | null = null;
    try {
      recomputedHash = computeAuditEntryHash({
        log_id: row.log_id,
        env_id: row.env_id,
        env_epoch: row.env_epoch,
        chain_seq: row.chain_seq,
        logged_at: row.logged_at,
        actor_type: row.actor_type,
        actor_id: row.actor_id,
        action_code: row.action_code,
        subject_type: row.subject_type,
        subject_id: row.subject_id,
        redacted_target: row.redacted_target,
        payload_summary_json: row.payload_summary_json,
        prev_hash: row.prev_hash,
      });
    } catch {
      errors.push({
        chain_seq: row.chain_seq,
        log_id: row.log_id,
        reason: `Invalid payload_summary_json at chain_seq=${row.chain_seq}`,
      });
    }

    if (recomputedHash !== null && recomputedHash !== row.entry_hash) {
      errors.push({
        chain_seq: row.chain_seq,
        log_id: row.log_id,
        reason: `Tampered entry detected: recomputed entry_hash does not match stored entry_hash at chain_seq=${row.chain_seq}`,
      });
    }

    expectedSeq = row.chain_seq + 1;
    expectedPrevHash = row.entry_hash;
  }

  const firstCorrupted = errors.length > 0 ? errors[0]!.chain_seq : null;

  return {
    valid: errors.length === 0,
    env_id: envId,
    total_entries: rows.length,
    epochs_present: Array.from(epochsSet).sort((a, b) => a - b),
    first_corrupted_seq: firstCorrupted,
    errors,
    integrity_model: 'TAMPER_EVIDENT_SHA256_CHAIN',
    disclaimer:
      'Journal à altération détectable (tamper-evident SHA-256) stocké localement sur SQLite. Il détecte toute modification ou suppression dans la chaîne, mais ne remplace pas un stockage immuable WORM face à un accès administrateur direct au fichier.',
  };
}

function escapeCsvCell(raw: string | number): string {
  const str = String(raw);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function exportAuditLogsCsv(rows: readonly AuditLogRow[]): string {
  const headers = [
    'chain_seq',
    'log_id',
    'env_id',
    'env_epoch',
    'logged_at',
    'actor_type',
    'actor_id',
    'action_code',
    'subject_type',
    'subject_id',
    'redacted_target',
    'payload_summary_json',
    'prev_hash',
    'entry_hash',
  ];

  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(
      [
        row.chain_seq,
        row.log_id,
        row.env_id,
        row.env_epoch,
        row.logged_at,
        row.actor_type,
        row.actor_id,
        row.action_code,
        row.subject_type,
        row.subject_id,
        row.redacted_target,
        row.payload_summary_json,
        row.prev_hash,
        row.entry_hash,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  return lines.join('\r\n');
}
