import type { AiExecutionMode, EnvType } from '../../shared/domain.js';
import type { SqliteDatabase } from './connection.js';
import { runInImmediateTransaction } from './connection.js';
import { appendAuditLogInTx } from '../modules/audit/audit.service.js';

export interface SeededEnvIds {
  targetSimEnvId: string;
  sandboxLabEnvId: string;
}

export const DEFAULT_SEEDED_ENVS: SeededEnvIds = {
  targetSimEnvId: 'env-target-sim-01',
  sandboxLabEnvId: 'env-sandbox-lab-01',
};

/**
 * Populates a clean, deterministic set of synthetic banking entities inside `envId`
 * (accounts, staff, bound & unbound devices, USSD sessions, initial transactions).
 * All IDs are namespaced by `envId` so multiple environments coexist cleanly with zero collisions.
 */
export function populateSyntheticEntitiesInTx(
  db: SqliteDatabase,
  envId: string,
  nowIso: string = new Date().toISOString(),
): void {
  const prefix = envId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24);
  const recentSimSwapIso = new Date(Date.parse(nowIso) - 4 * 60 * 60 * 1000).toISOString();
  const sessionExpiresIso = new Date(Date.parse(nowIso) + 2 * 60 * 60 * 1000).toISOString();

  // 1. Comptes simulés (4 comptes variés : retail, PME, bénéficiaire interne, solde faible pour test d'échec)
  const accRetail = `acc-${prefix}-001`;
  const accPme = `acc-${prefix}-002`;
  const accBenef = `acc-${prefix}-003`;
  const accLowBal = `acc-${prefix}-004`;

  const insertAcc = db.prepare(`
    INSERT INTO compte_simule (
      account_id, env_id, masked_number, holder_label,
      balance_minor, avg_tx_amount_minor, usual_geo_country,
      currency, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertAcc.run(
    accRetail,
    envId,
    'RAW-SIM-****-1042',
    'Client Retail Kinshasa (Fictif)',
    2_500_000, // 25,000.00 CDF (minor units)
    150_000,
    'CD',
    'CDF',
    'ACTIVE',
    nowIso,
    nowIso,
  );
  insertAcc.run(
    accPme,
    envId,
    'RAW-SIM-****-2088',
    'PME Commerce Lubumbashi (Fictif)',
    8_000_000,
    400_000,
    'CD',
    'CDF',
    'ACTIVE',
    nowIso,
    nowIso,
  );
  insertAcc.run(
    accBenef,
    envId,
    'RAW-SIM-****-3319',
    'Compte Destinataire Interne (Fictif)',
    1_200_000,
    120_000,
    'CD',
    'CDF',
    'ACTIVE',
    nowIso,
    nowIso,
  );
  insertAcc.run(
    accLowBal,
    envId,
    'RAW-SIM-****-4901',
    'Compte Micro-Épargne (Fictif)',
    25_000,
    10_000,
    'CD',
    'CDF',
    'ACTIVE',
    nowIso,
    nowIso,
  );

  // 2. Employés simulés (3 profils : SUPPORT pour Insider Threat, BACKOFFICE_OP, ADMIN)
  const staffSupport = `stf-${prefix}-support-01`;
  const staffBackoffice = `stf-${prefix}-bo-02`;
  const staffAdmin = `stf-${prefix}-admin-03`;

  const insertStaff = db.prepare(`
    INSERT INTO employe_simule (
      staff_id, env_id, staff_label, role, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  insertStaff.run(
    staffSupport,
    envId,
    'Agent Support N1 #14 (Fictif)',
    'SUPPORT',
    'ACTIVE',
    nowIso,
    nowIso,
  );
  insertStaff.run(
    staffBackoffice,
    envId,
    'Opérateur Back-Office #07 (Fictif)',
    'BACKOFFICE_OP',
    'ACTIVE',
    nowIso,
    nowIso,
  );
  insertStaff.run(
    staffAdmin,
    envId,
    'Superviseur SOC Admin #01 (Fictif)',
    'ADMIN',
    'ACTIVE',
    nowIso,
    nowIso,
  );

  // 3. Appareils (bound trusted + unbound SIM-swapped + bound PME)
  const devBoundRetail = `dev-${prefix}-bound-01`;
  const devUnboundSimSwap = `dev-${prefix}-rogue-02`;
  const devBoundPme = `dev-${prefix}-bound-03`;

  const insertDevice = db.prepare(`
    INSERT INTO appareil (
      device_id, env_id, bound_account_id, device_label,
      is_bound, sim_changed_at, trust_status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertDevice.run(
    devBoundRetail,
    envId,
    accRetail,
    'Android Mobile Kinshasa (Lié)',
    1,
    null,
    'TRUSTED',
    nowIso,
  );
  insertDevice.run(
    devUnboundSimSwap,
    envId,
    null,
    'Terminal Inconnu Post-SIM-Swap (Non lié)',
    0,
    recentSimSwapIso,
    'UNKNOWN',
    nowIso,
  );
  insertDevice.run(
    devBoundPme,
    envId,
    accPme,
    'Tablette Agence PME (Lié)',
    1,
    null,
    'TRUSTED',
    nowIso,
  );

  // 4. Sessions USSD (session liée légitime + session suspecte post-SIM-swap)
  const sessLegit = `ussd-${prefix}-001`;
  const sessSuspicious = `ussd-${prefix}-002`;

  const insertSession = db.prepare(`
    INSERT INTO session_ussd (
      session_id, env_id, account_id, device_id, msisdn_masked,
      state, step_count, started_at, last_activity_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertSession.run(
    sessLegit,
    envId,
    accRetail,
    devBoundRetail,
    '+24381****104',
    'OPEN',
    2,
    nowIso,
    nowIso,
    sessionExpiresIso,
  );
  insertSession.run(
    sessSuspicious,
    envId,
    accRetail,
    devUnboundSimSwap,
    '+24381****104',
    'OPEN',
    8,
    nowIso,
    nowIso,
    sessionExpiresIso,
  );

  // 5. Transactions simulées (interne normale, interne montant élevé, externe fictive, solde insuffisant)
  const txNormal = `tx-${prefix}-001`;
  const txHighAmount = `tx-${prefix}-002`;
  const txExternalFictional = `tx-${prefix}-003`;
  const txInsufficientFunds = `tx-${prefix}-004`;

  const insertTx = db.prepare(`
    INSERT INTO transaction_simulee (
      transaction_id, env_id, account_id, beneficiary_account_id,
      session_id, beneficiary_masked, amount_minor, currency,
      channel, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertTx.run(
    txNormal,
    envId,
    accRetail,
    accBenef,
    sessLegit,
    'RAW-SIM-****-3319',
    80_000,
    'CDF',
    'TRANSFER',
    'INITIATED',
    nowIso,
    nowIso,
  );
  insertTx.run(
    txHighAmount,
    envId,
    accRetail,
    accBenef,
    sessSuspicious,
    'RAW-SIM-****-3319',
    750_000, // 5x avg_tx_amount_minor (150_000) -> triggers STEP_UP_AUTH / ATO anomaly
    'CDF',
    'TRANSFER',
    'INITIATED',
    nowIso,
    nowIso,
  );
  insertTx.run(
    txExternalFictional,
    envId,
    accPme,
    null,
    null,
    'EXT-SIM-PARTNER-****9910',
    200_000,
    'CDF',
    'TRANSFER',
    'INITIATED',
    nowIso,
    nowIso,
  );
  insertTx.run(
    txInsufficientFunds,
    envId,
    accLowBal,
    accBenef,
    null,
    'RAW-SIM-****-3319',
    90_000, // exceeds accLowBal balance (25_000) -> useful to demonstrate EXECUTION_FAILED
    'CDF',
    'TRANSFER',
    'INITIATED',
    nowIso,
    nowIso,
  );
}

export interface SeedResult {
  createdEnvs: string[];
  existingEnvs: string[];
}

export function seedDefaultEnvironments(
  db: SqliteDatabase,
  policyVersion = '1.0.0',
): SeedResult {
  const definitions: Array<{
    env_id: string;
    name: string;
    env_type: EnvType;
    ai_execution_mode: AiExecutionMode;
  }> = [
    {
      env_id: DEFAULT_SEEDED_ENVS.targetSimEnvId,
      name: 'Rawbank Target Sim — Kinshasa Retail',
      env_type: 'TARGET_SIM',
      ai_execution_mode: 'APPROVAL_REQUIRED',
    },
    {
      env_id: DEFAULT_SEEDED_ENVS.sandboxLabEnvId,
      name: 'Sandbox Lab — Red/Blue Experiments',
      env_type: 'SANDBOX_LAB',
      ai_execution_mode: 'AUTO_SAFE',
    },
  ];

  const createdEnvs: string[] = [];
  const existingEnvs: string[] = [];

  for (const def of definitions) {
    const existing = db
      .prepare('SELECT env_id FROM environnement WHERE env_id = ?')
      .get(def.env_id) as { env_id: string } | undefined;

    if (existing) {
      existingEnvs.push(def.env_id);
      continue;
    }

    const nowIso = new Date().toISOString();
    runInImmediateTransaction(db, () => {
      db.prepare(
        `INSERT INTO environnement (
          env_id, name, env_type, is_test_env, ai_execution_mode,
          status, current_epoch, policy_version, created_at, updated_at
        ) VALUES (?, ?, ?, 1, ?, 'ACTIVE', 1, ?, ?, ?)`,
      ).run(
        def.env_id,
        def.name,
        def.env_type,
        def.ai_execution_mode,
        policyVersion,
        nowIso,
        nowIso,
      );

      populateSyntheticEntitiesInTx(db, def.env_id, nowIso);

      appendAuditLogInTx(db, {
        env_id: def.env_id,
        env_epoch: 1,
        actor_type: 'SYSTEM',
        actor_id: 'seed_bootstrap',
        action_code: 'ENV_CREATED',
        subject_type: 'ENVIRONMENT',
        subject_id: def.env_id,
        redacted_target: `ENVIRONMENT:${def.env_id}`,
        payload_summary: {
          env_type: def.env_type,
          ai_execution_mode: def.ai_execution_mode,
          policy_version: policyVersion,
          seeded: true,
        },
        logged_at: nowIso,
      });
    });

    createdEnvs.push(def.env_id);
  }

  return { createdEnvs, existingEnvs };
}
