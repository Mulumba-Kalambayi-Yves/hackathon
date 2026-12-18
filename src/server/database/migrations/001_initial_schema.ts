export interface Migration {
  version: string;
  description: string;
  sql: string;
}

export const MIGRATION_001_INITIAL_SCHEMA: Migration = {
  version: '001_initial_schema',
  description:
    'Create the 11 SANDBOX_SPEC v2 entities with composite foreign keys, CHECK constraints, and indexes',
  sql: `
CREATE TABLE environnement (
    env_id             TEXT PRIMARY KEY,
    name               TEXT NOT NULL,
    env_type           TEXT NOT NULL CHECK (env_type IN ('TARGET_SIM', 'SANDBOX_LAB')),
    is_test_env        INTEGER NOT NULL DEFAULT 1 CHECK (is_test_env IN (0, 1)),
    ai_execution_mode  TEXT NOT NULL DEFAULT 'APPROVAL_REQUIRED'
                       CHECK (ai_execution_mode IN ('OBSERVE_ONLY', 'APPROVAL_REQUIRED', 'AUTO_SAFE')),
    status             TEXT NOT NULL DEFAULT 'ACTIVE'
                       CHECK (status IN ('ACTIVE', 'RESETTING', 'ARCHIVED')),
    current_epoch      INTEGER NOT NULL DEFAULT 1 CHECK (current_epoch >= 1),
    policy_version     TEXT NOT NULL DEFAULT '1.0.0',
    created_at         TEXT NOT NULL,
    updated_at         TEXT NOT NULL
);

CREATE TABLE compte_simule (
    account_id           TEXT PRIMARY KEY,
    env_id               TEXT NOT NULL,
    masked_number        TEXT NOT NULL,
    holder_label         TEXT NOT NULL,
    balance_minor        INTEGER NOT NULL CHECK (balance_minor >= 0),
    avg_tx_amount_minor  INTEGER NOT NULL DEFAULT 100000 CHECK (avg_tx_amount_minor >= 0),
    usual_geo_country    TEXT NOT NULL DEFAULT 'CD',
    currency             TEXT NOT NULL DEFAULT 'CDF' CHECK (currency IN ('CDF', 'USD')),
    status               TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RESTRICTED', 'FROZEN')),
    created_at           TEXT NOT NULL,
    updated_at           TEXT NOT NULL,
    UNIQUE (env_id, account_id),
    FOREIGN KEY (env_id) REFERENCES environnement(env_id) ON DELETE RESTRICT
);

CREATE TABLE employe_simule (
    staff_id     TEXT PRIMARY KEY,
    env_id       TEXT NOT NULL,
    staff_label  TEXT NOT NULL,
    role         TEXT NOT NULL CHECK (role IN ('SUPPORT', 'TELLER', 'BACKOFFICE_OP', 'ADMIN')),
    status       TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RESTRICTED', 'SUSPENDED')),
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL,
    UNIQUE (env_id, staff_id),
    FOREIGN KEY (env_id) REFERENCES environnement(env_id) ON DELETE RESTRICT
);

CREATE TABLE appareil (
    device_id         TEXT PRIMARY KEY,
    env_id            TEXT NOT NULL,
    bound_account_id  TEXT,
    device_label      TEXT NOT NULL,
    is_bound          INTEGER NOT NULL DEFAULT 0 CHECK (is_bound IN (0, 1)),
    sim_changed_at    TEXT,
    trust_status      TEXT NOT NULL DEFAULT 'UNKNOWN'
                      CHECK (trust_status IN ('TRUSTED', 'UNKNOWN', 'QUARANTINED', 'BLOCKED')),
    created_at        TEXT NOT NULL,
    UNIQUE (env_id, device_id),
    CHECK (
        (is_bound = 0 AND bound_account_id IS NULL) OR
        (is_bound = 1 AND bound_account_id IS NOT NULL)
    ),
    FOREIGN KEY (env_id) REFERENCES environnement(env_id) ON DELETE RESTRICT,
    FOREIGN KEY (env_id, bound_account_id)
        REFERENCES compte_simule(env_id, account_id) ON DELETE RESTRICT
);

CREATE TABLE session_ussd (
    session_id        TEXT PRIMARY KEY,
    env_id            TEXT NOT NULL,
    account_id        TEXT NOT NULL,
    device_id         TEXT,
    msisdn_masked     TEXT NOT NULL,
    state             TEXT NOT NULL DEFAULT 'OPEN'
                      CHECK (state IN ('OPEN', 'AWAITING_STEP_UP', 'QUARANTINED', 'TERMINATED', 'EXPIRED')),
    step_count        INTEGER NOT NULL DEFAULT 0 CHECK (step_count >= 0),
    started_at        TEXT NOT NULL,
    last_activity_at  TEXT NOT NULL,
    expires_at        TEXT NOT NULL,
    UNIQUE (env_id, session_id),
    FOREIGN KEY (env_id) REFERENCES environnement(env_id) ON DELETE RESTRICT,
    FOREIGN KEY (env_id, account_id)
        REFERENCES compte_simule(env_id, account_id) ON DELETE RESTRICT,
    FOREIGN KEY (env_id, device_id)
        REFERENCES appareil(env_id, device_id) ON DELETE RESTRICT
);

CREATE TABLE transaction_simulee (
    transaction_id          TEXT PRIMARY KEY,
    env_id                  TEXT NOT NULL,
    account_id              TEXT NOT NULL,
    beneficiary_account_id  TEXT,
    session_id              TEXT,
    beneficiary_masked      TEXT NOT NULL,
    amount_minor            INTEGER NOT NULL CHECK (amount_minor > 0),
    currency                TEXT NOT NULL DEFAULT 'CDF' CHECK (currency IN ('CDF', 'USD')),
    channel                 TEXT NOT NULL CHECK (channel IN ('USSD', 'TRANSFER')),
    status                  TEXT NOT NULL DEFAULT 'INITIATED'
                            CHECK (status IN ('INITIATED', 'ON_HOLD', 'AWAITING_STEP_UP', 'CLEARED', 'BLOCKED', 'SETTLED')),
    created_at              TEXT NOT NULL,
    updated_at              TEXT NOT NULL,
    UNIQUE (env_id, transaction_id),
    CHECK (beneficiary_account_id IS NULL OR beneficiary_account_id <> account_id),
    FOREIGN KEY (env_id) REFERENCES environnement(env_id) ON DELETE RESTRICT,
    FOREIGN KEY (env_id, account_id)
        REFERENCES compte_simule(env_id, account_id) ON DELETE RESTRICT,
    FOREIGN KEY (env_id, beneficiary_account_id)
        REFERENCES compte_simule(env_id, account_id) ON DELETE RESTRICT,
    FOREIGN KEY (env_id, session_id)
        REFERENCES session_ussd(env_id, session_id) ON DELETE RESTRICT
);

CREATE TABLE evenement_attaque (
    event_id                 TEXT PRIMARY KEY,
    env_id                   TEXT NOT NULL,
    env_epoch                INTEGER NOT NULL CHECK (env_epoch >= 1),
    source                   TEXT NOT NULL
                             CHECK (source IN ('SCENARIO_RUNNER', 'MANUAL_RED_INPUT', 'INTERNAL_INGRESS')),
    scenario_id              TEXT,
    channel                  TEXT NOT NULL CHECK (channel IN ('LOGIN', 'USSD', 'TRANSFER', 'BACKOFFICE')),
    primary_target_type      TEXT CHECK (primary_target_type IN ('ACCOUNT', 'TRANSACTION', 'SESSION_USSD', 'DEVICE', 'STAFF')),
    primary_target_id        TEXT,
    account_id               TEXT,
    staff_id                 TEXT,
    device_id                TEXT,
    session_id               TEXT,
    transaction_id           TEXT,
    source_ip_masked         TEXT NOT NULL,
    payload_json             TEXT NOT NULL,
    untrusted_text           TEXT CHECK (untrusted_text IS NULL OR length(untrusted_text) <= 1000),
    prompt_injection_signal  INTEGER NOT NULL DEFAULT 0 CHECK (prompt_injection_signal IN (0, 1)),
    gateway_http_status      INTEGER NOT NULL,
    burst_group_id           TEXT,
    burst_index              INTEGER NOT NULL DEFAULT 1 CHECK (burst_index >= 1 AND burst_index <= 50),
    created_at               TEXT NOT NULL,
    UNIQUE (env_id, event_id),
    CHECK (
        (primary_target_type IS NULL AND primary_target_id IS NULL) OR
        (primary_target_type = 'ACCOUNT'      AND primary_target_id = account_id) OR
        (primary_target_type = 'TRANSACTION'  AND primary_target_id = transaction_id) OR
        (primary_target_type = 'SESSION_USSD' AND primary_target_id = session_id) OR
        (primary_target_type = 'DEVICE'       AND primary_target_id = device_id) OR
        (primary_target_type = 'STAFF'        AND primary_target_id = staff_id)
    ),
    FOREIGN KEY (env_id) REFERENCES environnement(env_id) ON DELETE RESTRICT,
    FOREIGN KEY (env_id, account_id)
        REFERENCES compte_simule(env_id, account_id) ON DELETE RESTRICT,
    FOREIGN KEY (env_id, staff_id)
        REFERENCES employe_simule(env_id, staff_id) ON DELETE RESTRICT,
    FOREIGN KEY (env_id, device_id)
        REFERENCES appareil(env_id, device_id) ON DELETE RESTRICT,
    FOREIGN KEY (env_id, session_id)
        REFERENCES session_ussd(env_id, session_id) ON DELETE RESTRICT,
    FOREIGN KEY (env_id, transaction_id)
        REFERENCES transaction_simulee(env_id, transaction_id) ON DELETE RESTRICT
);

CREATE TABLE rate_limit_state (
    env_id            TEXT NOT NULL,
    bucket_key        TEXT NOT NULL,
    window_start_utc  TEXT NOT NULL,
    request_count     INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
    blocked_count     INTEGER NOT NULL DEFAULT 0 CHECK (blocked_count >= 0),
    window_seconds    INTEGER NOT NULL CHECK (window_seconds > 0),
    max_requests      INTEGER NOT NULL CHECK (max_requests > 0),
    updated_at        TEXT NOT NULL,
    PRIMARY KEY (env_id, bucket_key),
    FOREIGN KEY (env_id) REFERENCES environnement(env_id) ON DELETE RESTRICT
);

CREATE TABLE proposition_action (
    proposal_id               TEXT PRIMARY KEY,
    env_id                    TEXT NOT NULL,
    env_epoch                 INTEGER NOT NULL CHECK (env_epoch >= 1),
    event_id                  TEXT NOT NULL,
    target_type               TEXT NOT NULL
                              CHECK (target_type IN ('ACCOUNT', 'TRANSACTION', 'SESSION_USSD', 'DEVICE', 'STAFF')),
    target_id                 TEXT NOT NULL,
    target_account_id         TEXT,
    target_transaction_id     TEXT,
    target_session_id         TEXT,
    target_device_id          TEXT,
    target_staff_id           TEXT,
    proposed_action           TEXT NOT NULL
                              CHECK (proposed_action IN ('ALLOW', 'QUARANTINE', 'STEP_UP_AUTH', 'BLOCK')),
    ai_risk_score             INTEGER CHECK (ai_risk_score IS NULL OR (ai_risk_score >= 0 AND ai_risk_score <= 100)),
    deterministic_risk_score  INTEGER NOT NULL CHECK (deterministic_risk_score >= 0 AND deterministic_risk_score <= 100),
    risk_score                INTEGER NOT NULL CHECK (risk_score >= 0 AND risk_score <= 100),
    triggered_rules_json      TEXT NOT NULL,
    facts_json                TEXT NOT NULL,
    ai_rationale              TEXT,
    policy_version            TEXT NOT NULL,
    execution_mode_snapshot   TEXT NOT NULL
                              CHECK (execution_mode_snapshot IN ('OBSERVE_ONLY', 'APPROVAL_REQUIRED', 'AUTO_SAFE')),
    proposal_status           TEXT NOT NULL
                              CHECK (proposal_status IN ('PENDING', 'DECIDED', 'AUTO_COMMITTED', 'OBSERVED_ONLY', 'EXPIRED', 'CANCELLED')),
    execution_status          TEXT NOT NULL
                              CHECK (execution_status IN ('NOT_APPLICABLE', 'PENDING_EXEC', 'EXECUTED', 'EXECUTION_FAILED', 'SKIPPED')),
    executed_action           TEXT
                              CHECK (executed_action IS NULL OR executed_action IN ('ALLOW', 'QUARANTINE', 'STEP_UP_AUTH', 'BLOCK')),
    execution_error           TEXT,
    proposal_hash             TEXT NOT NULL CHECK (length(proposal_hash) = 64),
    created_at                TEXT NOT NULL,
    expires_at                TEXT NOT NULL,
    closed_at                 TEXT,
    UNIQUE (env_id, proposal_id),
    CHECK (
        (target_type = 'ACCOUNT'      AND target_account_id = target_id     AND target_transaction_id IS NULL AND target_session_id IS NULL AND target_device_id IS NULL AND target_staff_id IS NULL) OR
        (target_type = 'TRANSACTION'  AND target_transaction_id = target_id AND target_account_id IS NULL     AND target_session_id IS NULL AND target_device_id IS NULL AND target_staff_id IS NULL) OR
        (target_type = 'SESSION_USSD' AND target_session_id = target_id     AND target_account_id IS NULL     AND target_transaction_id IS NULL AND target_device_id IS NULL AND target_staff_id IS NULL) OR
        (target_type = 'DEVICE'       AND target_device_id = target_id      AND target_account_id IS NULL     AND target_transaction_id IS NULL AND target_session_id IS NULL AND target_staff_id IS NULL) OR
        (target_type = 'STAFF'        AND target_staff_id = target_id       AND target_account_id IS NULL     AND target_transaction_id IS NULL AND target_session_id IS NULL AND target_device_id IS NULL)
    ),
    CHECK (
        (proposal_status = 'OBSERVED_ONLY'                AND execution_status = 'NOT_APPLICABLE') OR
        (proposal_status = 'PENDING'                      AND execution_status = 'PENDING_EXEC')   OR
        (proposal_status IN ('EXPIRED', 'CANCELLED')      AND execution_status = 'SKIPPED')        OR
        (proposal_status IN ('DECIDED', 'AUTO_COMMITTED') AND execution_status IN ('EXECUTED', 'EXECUTION_FAILED', 'NOT_APPLICABLE'))
    ),
    CHECK (
        (execution_status = 'EXECUTED'  AND executed_action IS NOT NULL) OR
        (execution_status <> 'EXECUTED' AND executed_action IS NULL)
    ),
    FOREIGN KEY (env_id) REFERENCES environnement(env_id) ON DELETE RESTRICT,
    FOREIGN KEY (env_id, event_id)
        REFERENCES evenement_attaque(env_id, event_id) ON DELETE RESTRICT,
    FOREIGN KEY (env_id, target_account_id)
        REFERENCES compte_simule(env_id, account_id) ON DELETE RESTRICT,
    FOREIGN KEY (env_id, target_transaction_id)
        REFERENCES transaction_simulee(env_id, transaction_id) ON DELETE RESTRICT,
    FOREIGN KEY (env_id, target_session_id)
        REFERENCES session_ussd(env_id, session_id) ON DELETE RESTRICT,
    FOREIGN KEY (env_id, target_device_id)
        REFERENCES appareil(env_id, device_id) ON DELETE RESTRICT,
    FOREIGN KEY (env_id, target_staff_id)
        REFERENCES employe_simule(env_id, staff_id) ON DELETE RESTRICT
);

CREATE TABLE decision_humaine (
    decision_id                TEXT PRIMARY KEY,
    env_id                     TEXT NOT NULL,
    proposal_id                TEXT NOT NULL,
    analyst_id                 TEXT NOT NULL,
    analyst_role               TEXT NOT NULL CHECK (analyst_role IN ('ANALYST', 'ADMIN')),
    decision_type              TEXT NOT NULL CHECK (decision_type IN ('APPROVE', 'REJECT', 'OVERRIDE')),
    override_action            TEXT CHECK (override_action IS NULL OR override_action IN ('ALLOW', 'QUARANTINE', 'STEP_UP_AUTH', 'BLOCK')),
    reason                     TEXT,
    analyst_reauth_method      TEXT NOT NULL CHECK (analyst_reauth_method IN ('NONE', 'OTP_MOCK', 'PASSKEY_MOCK')),
    customer_challenge_method  TEXT NOT NULL DEFAULT 'NONE'
                               CHECK (customer_challenge_method IN ('NONE', 'OTP_MOCK', 'PASSKEY_MOCK')),
    verified_proposal_hash     TEXT NOT NULL CHECK (length(verified_proposal_hash) = 64),
    idempotency_key            TEXT,
    decided_at                 TEXT NOT NULL,
    UNIQUE (env_id, proposal_id),
    UNIQUE (env_id, idempotency_key),
    CHECK (
        (decision_type = 'OVERRIDE' AND override_action IS NOT NULL AND length(trim(coalesce(reason, ''))) > 0) OR
        (decision_type = 'REJECT'   AND override_action IS NULL     AND length(trim(coalesce(reason, ''))) > 0) OR
        (decision_type = 'APPROVE'  AND override_action IS NULL)
    ),
    FOREIGN KEY (env_id) REFERENCES environnement(env_id) ON DELETE RESTRICT,
    FOREIGN KEY (env_id, proposal_id)
        REFERENCES proposition_action(env_id, proposal_id) ON DELETE RESTRICT
);

CREATE TABLE audit_log (
    log_id                TEXT PRIMARY KEY,
    env_id                TEXT NOT NULL,
    env_epoch             INTEGER NOT NULL CHECK (env_epoch >= 1),
    chain_seq             INTEGER NOT NULL CHECK (chain_seq >= 1),
    logged_at             TEXT NOT NULL,
    actor_type            TEXT NOT NULL
                          CHECK (actor_type IN ('GATEWAY', 'POLICY_ENGINE', 'BLUE_AGENT', 'ANALYST', 'SYSTEM')),
    actor_id              TEXT NOT NULL,
    action_code           TEXT NOT NULL,
    subject_type          TEXT NOT NULL,
    subject_id            TEXT NOT NULL,
    redacted_target       TEXT NOT NULL,
    payload_summary_json  TEXT NOT NULL,
    prev_hash             TEXT NOT NULL CHECK (length(prev_hash) = 64),
    entry_hash            TEXT NOT NULL CHECK (length(entry_hash) = 64),
    UNIQUE (env_id, chain_seq),
    FOREIGN KEY (env_id) REFERENCES environnement(env_id) ON DELETE RESTRICT
);

CREATE INDEX idx_compte_env                ON compte_simule(env_id, status);
CREATE INDEX idx_staff_env                 ON employe_simule(env_id, status);
CREATE INDEX idx_session_env_state         ON session_ussd(env_id, state, account_id);
CREATE INDEX idx_tx_env_status             ON transaction_simulee(env_id, status, account_id);
CREATE INDEX idx_event_env_epoch           ON evenement_attaque(env_id, env_epoch, created_at);
CREATE INDEX idx_proposal_env_epoch_status ON proposition_action(env_id, env_epoch, proposal_status, expires_at);
CREATE INDEX idx_audit_env_epoch_code      ON audit_log(env_id, env_epoch, action_code);
`,
};
