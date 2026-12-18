import {
  ACTION_TARGET_MATRIX,
  ALLOWED_ACTIONS,
  ALLOWED_ENV_TYPES,
  type ActionType,
  type EnvironmentRow,
  type TargetType,
} from '../../../shared/domain.js';
import type { SqliteDatabase } from '../../database/connection.js';
import { AppError } from '../../shared/errors/app-error.js';
import { findExternalTargetViolation } from '../../shared/utils/masking.js';

/**
 * Enforces Server Controls 1..4 from SANDBOX_SPEC v2:
 * 1. env_id exists (404)
 * 2. status === 'ACTIVE' (409)
 * 3. is_test_env === 1 read directly from DB — never trusted from client (403)
 * 4. env_type in ('TARGET_SIM', 'SANDBOX_LAB') (403)
 */
export function assertActiveTestEnvironment(db: SqliteDatabase, envId: string): EnvironmentRow {
  const env = db
    .prepare('SELECT * FROM environnement WHERE env_id = ?')
    .get(envId) as EnvironmentRow | undefined;

  if (!env) {
    throw new AppError(404, 'ENV_NOT_FOUND', `Environment "${envId}" not found.`);
  }

  if (env.status !== 'ACTIVE') {
    throw new AppError(
      409,
      'ENV_NOT_ACTIVE',
      `Environment "${envId}" is not ACTIVE (current status: ${env.status}).`,
      { env_id: envId, status: env.status },
    );
  }

  if (env.is_test_env !== 1) {
    throw new AppError(
      403,
      'ENV_NOT_TEST_SANDBOX',
      `Operation refused: environment "${envId}" is not marked is_test_env = 1 in database.`,
      { env_id: envId },
    );
  }

  if (!ALLOWED_ENV_TYPES.includes(env.env_type)) {
    throw new AppError(
      403,
      'INVALID_ENV_TYPE',
      `Environment type "${env.env_type}" is not permitted for sandbox operations.`,
      { env_id: envId, env_type: env.env_type },
    );
  }

  return env;
}

/**
 * Enforces Control 5: action in allowlist and compatible with target_type per ACTION x TARGET matrix.
 */
export function assertActionCompatibleWithTarget(
  action: ActionType,
  targetType: TargetType,
): void {
  if (!ALLOWED_ACTIONS.includes(action)) {
    throw new AppError(400, 'ACTION_NOT_IN_ALLOWLIST', `Action "${action}" is not allowed.`);
  }
  const allowedTargets = ACTION_TARGET_MATRIX[action];
  if (!allowedTargets.includes(targetType)) {
    throw new AppError(
      400,
      'INCOMPATIBLE_ACTION_TARGET',
      `Action "${action}" is forbidden on target type "${targetType}".`,
      { action, target_type: targetType, allowed_targets: allowedTargets },
    );
  }
}

interface TargetTableSpec {
  table: string;
  pkColumn: string;
}

const TARGET_TABLE_MAP: Record<TargetType, TargetTableSpec> = {
  ACCOUNT: { table: 'compte_simule', pkColumn: 'account_id' },
  STAFF: { table: 'employe_simule', pkColumn: 'staff_id' },
  DEVICE: { table: 'appareil', pkColumn: 'device_id' },
  SESSION_USSD: { table: 'session_ussd', pkColumn: 'session_id' },
  TRANSACTION: { table: 'transaction_simulee', pkColumn: 'transaction_id' },
};

/**
 * Enforces Control 6: target belongs to envId.
 * Distinguishes cross-environment violation (403 CROSS_ENV_VIOLATION) from missing resource (404).
 */
export function assertTargetBelongsToEnv(
  db: SqliteDatabase,
  envId: string,
  targetType: TargetType,
  targetId: string,
): void {
  const spec = TARGET_TABLE_MAP[targetType];
  const row = db
    .prepare(`SELECT env_id FROM ${spec.table} WHERE ${spec.pkColumn} = ?`)
    .get(targetId) as { env_id: string } | undefined;

  if (!row) {
    throw new AppError(
      404,
      'TARGET_NOT_FOUND',
      `${targetType} "${targetId}" does not exist in environment "${envId}".`,
      { target_type: targetType, target_id: targetId, env_id: envId },
    );
  }

  if (row.env_id !== envId) {
    throw new AppError(
      403,
      'CROSS_ENV_VIOLATION',
      `Cross-environment access blocked: ${targetType} "${targetId}" does not belong to environment "${envId}".`,
      { target_type: targetType, target_id: targetId, env_id: envId },
    );
  }
}

/**
 * Enforces Control 7: rejects any real external target / URL / host / IBAN (anti-SSRF & sandbox isolation).
 */
export function assertNoExternalRealTarget(payload: unknown): void {
  const violationField = findExternalTargetViolation(payload);
  if (violationField) {
    throw new AppError(
      403,
      'EXTERNAL_TARGET_FORBIDDEN',
      `External or real target reference detected in field "${violationField}". Only isolated synthetic targets are allowed.`,
      { field: violationField },
    );
  }
}
