import type {
  AccountRow,
  ActionType,
  DeviceRow,
  StaffRow,
  TargetType,
  TransactionRow,
  UssdSessionRow,
} from '../../../shared/domain.js';
import type { SqliteDatabase } from '../../database/connection.js';
import { ExecutionBusinessError } from '../../shared/errors/app-error.js';
import { assertActionCompatibleWithTarget } from '../security-gateway/guards.js';

export type ExecutionContext = 'AUTO_SAFE' | 'HUMAN_DECISION';

export interface ExecuteActionInput {
  env_id: string;
  target_type: TargetType;
  target_id: string;
  action: ActionType;
  context: ExecutionContext;
  now_iso?: string;
}

export interface ExecuteActionOutput {
  target_type: TargetType;
  target_id: string;
  executed_action: ActionType;
  target_state_after: Record<string, unknown>;
}

/**
 * Bounded, strictly local Executor.
 * MUST be invoked inside an active `BEGIN IMMEDIATE` transaction (ideally wrapped in a SAVEPOINT
 * so any `ExecutionBusinessError` cleanly rolls back all partial target mutations).
 *
 * SECURITY INVARIANT:
 * - Zero external network calls.
 * - Balances are ONLY modified on transition to `SETTLED` (and ONLY under `HUMAN_DECISION`).
 * - Internal transfer debit + credit execute atomically inside the same SQLite transaction.
 */
export function executeBoundedActionInTx(
  db: SqliteDatabase,
  input: ExecuteActionInput,
): ExecuteActionOutput {
  assertActionCompatibleWithTarget(input.action, input.target_type);
  const nowIso = input.now_iso ?? new Date().toISOString();

  switch (input.target_type) {
    case 'ACCOUNT':
      return executeOnAccount(db, input.env_id, input.target_id, input.action, nowIso);
    case 'STAFF':
      return executeOnStaff(db, input.env_id, input.target_id, input.action, nowIso);
    case 'DEVICE':
      return executeOnDevice(db, input.env_id, input.target_id, input.action);
    case 'SESSION_USSD':
      return executeOnUssdSession(db, input.env_id, input.target_id, input.action, nowIso);
    case 'TRANSACTION':
      return executeOnTransaction(
        db,
        input.env_id,
        input.target_id,
        input.action,
        input.context,
        nowIso,
      );
  }
}

function executeOnAccount(
  db: SqliteDatabase,
  envId: string,
  accountId: string,
  action: ActionType,
  nowIso: string,
): ExecuteActionOutput {
  const account = db
    .prepare('SELECT * FROM compte_simule WHERE env_id = ? AND account_id = ?')
    .get(envId, accountId) as AccountRow | undefined;

  if (!account) {
    throw new ExecutionBusinessError('TARGET_NOT_FOUND', `Account ${accountId} not found in env.`);
  }

  const nextStatus =
    action === 'ALLOW' ? 'ACTIVE' : action === 'QUARANTINE' ? 'RESTRICTED' : 'FROZEN';

  db.prepare(
    'UPDATE compte_simule SET status = ?, updated_at = ? WHERE env_id = ? AND account_id = ?',
  ).run(nextStatus, nowIso, envId, accountId);

  return {
    target_type: 'ACCOUNT',
    target_id: accountId,
    executed_action: action,
    target_state_after: {
      account_id: accountId,
      previous_status: account.status,
      status: nextStatus,
      balance_minor: account.balance_minor,
    },
  };
}

function executeOnStaff(
  db: SqliteDatabase,
  envId: string,
  staffId: string,
  action: ActionType,
  nowIso: string,
): ExecuteActionOutput {
  const staff = db
    .prepare('SELECT * FROM employe_simule WHERE env_id = ? AND staff_id = ?')
    .get(envId, staffId) as StaffRow | undefined;

  if (!staff) {
    throw new ExecutionBusinessError('TARGET_NOT_FOUND', `Staff ${staffId} not found in env.`);
  }

  const nextStatus =
    action === 'ALLOW' ? 'ACTIVE' : action === 'QUARANTINE' ? 'RESTRICTED' : 'SUSPENDED';

  db.prepare(
    'UPDATE employe_simule SET status = ?, updated_at = ? WHERE env_id = ? AND staff_id = ?',
  ).run(nextStatus, nowIso, envId, staffId);

  return {
    target_type: 'STAFF',
    target_id: staffId,
    executed_action: action,
    target_state_after: {
      staff_id: staffId,
      role: staff.role,
      previous_status: staff.status,
      status: nextStatus,
    },
  };
}

function executeOnDevice(
  db: SqliteDatabase,
  envId: string,
  deviceId: string,
  action: ActionType,
): ExecuteActionOutput {
  const device = db
    .prepare('SELECT * FROM appareil WHERE env_id = ? AND device_id = ?')
    .get(envId, deviceId) as DeviceRow | undefined;

  if (!device) {
    throw new ExecutionBusinessError('TARGET_NOT_FOUND', `Device ${deviceId} not found in env.`);
  }

  const nextTrust =
    action === 'ALLOW' ? 'TRUSTED' : action === 'QUARANTINE' ? 'QUARANTINED' : 'BLOCKED';

  db.prepare('UPDATE appareil SET trust_status = ? WHERE env_id = ? AND device_id = ?').run(
    nextTrust,
    envId,
    deviceId,
  );

  return {
    target_type: 'DEVICE',
    target_id: deviceId,
    executed_action: action,
    target_state_after: {
      device_id: deviceId,
      previous_trust_status: device.trust_status,
      trust_status: nextTrust,
      is_bound: device.is_bound,
    },
  };
}

function executeOnUssdSession(
  db: SqliteDatabase,
  envId: string,
  sessionId: string,
  action: ActionType,
  nowIso: string,
): ExecuteActionOutput {
  const session = db
    .prepare('SELECT * FROM session_ussd WHERE env_id = ? AND session_id = ?')
    .get(envId, sessionId) as UssdSessionRow | undefined;

  if (!session) {
    throw new ExecutionBusinessError(
      'TARGET_NOT_FOUND',
      `USSD session ${sessionId} not found in env.`,
    );
  }

  if ((session.state === 'TERMINATED' || session.state === 'EXPIRED') && action !== 'BLOCK') {
    throw new ExecutionBusinessError(
      'SESSION_ALREADY_CLOSED',
      `Cannot apply ${action} to USSD session in terminal state ${session.state}.`,
    );
  }

  const nextState =
    action === 'ALLOW'
      ? 'OPEN'
      : action === 'QUARANTINE'
        ? 'QUARANTINED'
        : action === 'STEP_UP_AUTH'
          ? 'AWAITING_STEP_UP'
          : 'TERMINATED';

  db.prepare(
    'UPDATE session_ussd SET state = ?, last_activity_at = ? WHERE env_id = ? AND session_id = ?',
  ).run(nextState, nowIso, envId, sessionId);

  return {
    target_type: 'SESSION_USSD',
    target_id: sessionId,
    executed_action: action,
    target_state_after: {
      session_id: sessionId,
      previous_state: session.state,
      state: nextState,
    },
  };
}

function executeOnTransaction(
  db: SqliteDatabase,
  envId: string,
  transactionId: string,
  action: ActionType,
  context: ExecutionContext,
  nowIso: string,
): ExecuteActionOutput {
  const tx = db
    .prepare('SELECT * FROM transaction_simulee WHERE env_id = ? AND transaction_id = ?')
    .get(envId, transactionId) as TransactionRow | undefined;

  if (!tx) {
    throw new ExecutionBusinessError(
      'TARGET_NOT_FOUND',
      `Transaction ${transactionId} not found in env.`,
    );
  }

  if (tx.status === 'SETTLED') {
    throw new ExecutionBusinessError(
      'TX_ALREADY_SETTLED',
      `Transaction ${transactionId} is already SETTLED and cannot be mutated.`,
    );
  }

  if (action === 'QUARANTINE') {
    if (tx.status === 'BLOCKED') {
      throw new ExecutionBusinessError(
        'TX_ALREADY_BLOCKED',
        `Cannot QUARANTINE an already BLOCKED transaction.`,
      );
    }
    db.prepare(
      'UPDATE transaction_simulee SET status = ?, updated_at = ? WHERE env_id = ? AND transaction_id = ?',
    ).run('ON_HOLD', nowIso, envId, transactionId);

    return {
      target_type: 'TRANSACTION',
      target_id: transactionId,
      executed_action: action,
      target_state_after: {
        transaction_id: transactionId,
        previous_status: tx.status,
        status: 'ON_HOLD',
        balance_changed: false,
      },
    };
  }

  if (action === 'STEP_UP_AUTH') {
    if (tx.status === 'BLOCKED') {
      throw new ExecutionBusinessError(
        'TX_ALREADY_BLOCKED',
        `Cannot request STEP_UP_AUTH on an already BLOCKED transaction.`,
      );
    }
    db.prepare(
      'UPDATE transaction_simulee SET status = ?, updated_at = ? WHERE env_id = ? AND transaction_id = ?',
    ).run('AWAITING_STEP_UP', nowIso, envId, transactionId);

    return {
      target_type: 'TRANSACTION',
      target_id: transactionId,
      executed_action: action,
      target_state_after: {
        transaction_id: transactionId,
        previous_status: tx.status,
        status: 'AWAITING_STEP_UP',
        balance_changed: false,
      },
    };
  }

  if (action === 'BLOCK') {
    db.prepare(
      'UPDATE transaction_simulee SET status = ?, updated_at = ? WHERE env_id = ? AND transaction_id = ?',
    ).run('BLOCKED', nowIso, envId, transactionId);

    return {
      target_type: 'TRANSACTION',
      target_id: transactionId,
      executed_action: action,
      target_state_after: {
        transaction_id: transactionId,
        previous_status: tx.status,
        status: 'BLOCKED',
        balance_changed: false,
      },
    };
  }

  // action === 'ALLOW'
  if (tx.status === 'BLOCKED') {
    throw new ExecutionBusinessError(
      'TX_ALREADY_BLOCKED',
      `Transaction ${transactionId} is BLOCKED and cannot be allowed/settled.`,
    );
  }

  // MVP safety guard: AUTO_SAFE NEVER settles a financial transaction automatically.
  // It may only move INITIATED -> CLEARED without modifying any account balance.
  if (context === 'AUTO_SAFE') {
    db.prepare(
      'UPDATE transaction_simulee SET status = ?, updated_at = ? WHERE env_id = ? AND transaction_id = ?',
    ).run('CLEARED', nowIso, envId, transactionId);

    return {
      target_type: 'TRANSACTION',
      target_id: transactionId,
      executed_action: action,
      target_state_after: {
        transaction_id: transactionId,
        previous_status: tx.status,
        status: 'CLEARED',
        balance_changed: false,
        note: 'AUTO_SAFE clears without settling — human validation required for SETTLED balance movement.',
      },
    };
  }

  // HUMAN_DECISION + ALLOW -> Atomic settlement (SETTLED)
  const sourceAcc = db
    .prepare('SELECT * FROM compte_simule WHERE env_id = ? AND account_id = ?')
    .get(envId, tx.account_id) as AccountRow | undefined;

  if (!sourceAcc) {
    throw new ExecutionBusinessError(
      'SOURCE_ACCOUNT_NOT_FOUND',
      `Source account ${tx.account_id} not found in env.`,
    );
  }
  if (sourceAcc.status !== 'ACTIVE') {
    throw new ExecutionBusinessError(
      'SOURCE_ACCOUNT_NOT_ACTIVE',
      `Source account ${tx.account_id} status is ${sourceAcc.status}; settlement refused.`,
    );
  }
  if (sourceAcc.balance_minor < tx.amount_minor) {
    throw new ExecutionBusinessError(
      'INSUFFICIENT_FUNDS',
      `Insufficient balance on ${sourceAcc.masked_number}: balance=${sourceAcc.balance_minor}, required=${tx.amount_minor}.`,
    );
  }

  let beneficiaryBalanceAfter: number | null = null;

  if (tx.beneficiary_account_id !== null) {
    if (tx.beneficiary_account_id === tx.account_id) {
      throw new ExecutionBusinessError(
        'SELF_TRANSFER_FORBIDDEN',
        'Account cannot be its own beneficiary.',
      );
    }

    const benefAcc = db
      .prepare('SELECT * FROM compte_simule WHERE env_id = ? AND account_id = ?')
      .get(envId, tx.beneficiary_account_id) as AccountRow | undefined;

    if (!benefAcc) {
      throw new ExecutionBusinessError(
        'BENEFICIARY_NOT_IN_ENV',
        `Beneficiary account ${tx.beneficiary_account_id} does not belong to env ${envId}.`,
      );
    }
    if (benefAcc.status !== 'ACTIVE') {
      throw new ExecutionBusinessError(
        'BENEFICIARY_ACCOUNT_NOT_ACTIVE',
        `Beneficiary account ${tx.beneficiary_account_id} status is ${benefAcc.status}; settlement refused.`,
      );
    }

    const debitInfo = db
      .prepare(
        `UPDATE compte_simule
         SET balance_minor = balance_minor - ?, updated_at = ?
         WHERE env_id = ? AND account_id = ? AND balance_minor >= ?`,
      )
      .run(tx.amount_minor, nowIso, envId, tx.account_id, tx.amount_minor);

    if (debitInfo.changes !== 1) {
      throw new ExecutionBusinessError('INSUFFICIENT_FUNDS', 'Atomic debit precondition failed.');
    }

    const creditInfo = db
      .prepare(
        `UPDATE compte_simule
         SET balance_minor = balance_minor + ?, updated_at = ?
         WHERE env_id = ? AND account_id = ?`,
      )
      .run(tx.amount_minor, nowIso, envId, tx.beneficiary_account_id);

    if (creditInfo.changes !== 1) {
      throw new ExecutionBusinessError(
        'BENEFICIARY_CREDIT_FAILED',
        'Atomic beneficiary credit failed.',
      );
    }

    beneficiaryBalanceAfter = benefAcc.balance_minor + tx.amount_minor;
  } else {
    // Fictional external transfer: debit local synthetic account only, zero real external action
    const debitInfo = db
      .prepare(
        `UPDATE compte_simule
         SET balance_minor = balance_minor - ?, updated_at = ?
         WHERE env_id = ? AND account_id = ? AND balance_minor >= ?`,
      )
      .run(tx.amount_minor, nowIso, envId, tx.account_id, tx.amount_minor);

    if (debitInfo.changes !== 1) {
      throw new ExecutionBusinessError('INSUFFICIENT_FUNDS', 'Atomic debit precondition failed.');
    }
  }

  db.prepare(
    'UPDATE transaction_simulee SET status = ?, updated_at = ? WHERE env_id = ? AND transaction_id = ?',
  ).run('SETTLED', nowIso, envId, transactionId);

  return {
    target_type: 'TRANSACTION',
    target_id: transactionId,
    executed_action: action,
    target_state_after: {
      transaction_id: transactionId,
      previous_status: tx.status,
      status: 'SETTLED',
      amount_minor: tx.amount_minor,
      source_balance_after: sourceAcc.balance_minor - tx.amount_minor,
      beneficiary_account_id: tx.beneficiary_account_id,
      beneficiary_balance_after: beneficiaryBalanceAfter,
      balance_changed: true,
    },
  };
}
