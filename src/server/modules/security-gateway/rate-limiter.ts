import type { RateLimitStateRow } from '../../../shared/domain.js';
import type { SqliteDatabase } from '../../database/connection.js';
import { runInImmediateTransaction } from '../../database/connection.js';
import { appendAuditLogInTx } from '../audit/audit.service.js';

export interface RateLimitCheckInput {
  env_id: string;
  env_epoch: number;
  bucket_key: string;
  window_seconds: number;
  max_requests: number;
  cost?: number;
  now?: Date;
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  retry_after_seconds: number;
  state: RateLimitStateRow;
}

/**
 * Persistent, env_id-isolated rate limiter stored in `rate_limit_state`.
 * Commits its own BEGIN IMMEDIATE transaction so blocked attempts are durably counted
 * even when the caller responds with HTTP 429.
 */
export function checkAndConsumeRateLimit(
  db: SqliteDatabase,
  input: RateLimitCheckInput,
): RateLimitDecision {
  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const cost = Math.max(1, input.cost ?? 1);

  return runInImmediateTransaction(db, () => {
    const existing = db
      .prepare(
        `SELECT * FROM rate_limit_state WHERE env_id = ? AND bucket_key = ?`,
      )
      .get(input.env_id, input.bucket_key) as RateLimitStateRow | undefined;

    let windowStartIso = nowIso;
    let requestCount = 0;
    let blockedCount = 0;
    let windowSeconds = input.window_seconds;
    let maxRequests = input.max_requests;

    if (existing) {
      const existingStartMs = Date.parse(existing.window_start_utc);
      const elapsedSeconds = (nowMs - existingStartMs) / 1000;
      if (elapsedSeconds < existing.window_seconds) {
        windowStartIso = existing.window_start_utc;
        requestCount = existing.request_count;
        blockedCount = existing.blocked_count;
        windowSeconds = existing.window_seconds;
        maxRequests = existing.max_requests;
      } else {
        // Window expired -> reset window counters
        windowStartIso = nowIso;
        requestCount = 0;
        blockedCount = existing.blocked_count;
      }
    }

    const windowStartMs = Date.parse(windowStartIso);
    const windowEndMs = windowStartMs + windowSeconds * 1000;
    const retryAfterSeconds = Math.max(1, Math.ceil((windowEndMs - nowMs) / 1000));

    if (requestCount + cost > maxRequests) {
      const nextBlockedCount = blockedCount + 1;

      if (existing) {
        db.prepare(
          `UPDATE rate_limit_state
           SET window_start_utc = ?, request_count = ?, blocked_count = ?,
               window_seconds = ?, max_requests = ?, updated_at = ?
           WHERE env_id = ? AND bucket_key = ?`,
        ).run(
          windowStartIso,
          requestCount,
          nextBlockedCount,
          windowSeconds,
          maxRequests,
          nowIso,
          input.env_id,
          input.bucket_key,
        );
      } else {
        db.prepare(
          `INSERT INTO rate_limit_state (
            env_id, bucket_key, window_start_utc, request_count,
            blocked_count, window_seconds, max_requests, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          input.env_id,
          input.bucket_key,
          windowStartIso,
          requestCount,
          nextBlockedCount,
          windowSeconds,
          maxRequests,
          nowIso,
        );
      }

      appendAuditLogInTx(db, {
        env_id: input.env_id,
        env_epoch: input.env_epoch,
        actor_type: 'GATEWAY',
        actor_id: 'security_gateway',
        action_code: 'GATEWAY_RATE_LIMITED',
        subject_type: 'RATE_LIMIT_BUCKET',
        subject_id: input.bucket_key,
        redacted_target: `BUCKET:${input.bucket_key}`,
        payload_summary: {
          bucket_key: input.bucket_key,
          request_count: requestCount,
          max_requests: maxRequests,
          attempted_cost: cost,
          blocked_count: nextBlockedCount,
          retry_after_seconds: retryAfterSeconds,
        },
        logged_at: nowIso,
      });

      return {
        allowed: false,
        remaining: Math.max(0, maxRequests - requestCount),
        retry_after_seconds: retryAfterSeconds,
        state: {
          env_id: input.env_id,
          bucket_key: input.bucket_key,
          window_start_utc: windowStartIso,
          request_count: requestCount,
          blocked_count: nextBlockedCount,
          window_seconds: windowSeconds,
          max_requests: maxRequests,
          updated_at: nowIso,
        },
      };
    }

    const nextRequestCount = requestCount + cost;
    if (existing) {
      db.prepare(
        `UPDATE rate_limit_state
         SET window_start_utc = ?, request_count = ?, blocked_count = ?,
             window_seconds = ?, max_requests = ?, updated_at = ?
         WHERE env_id = ? AND bucket_key = ?`,
      ).run(
        windowStartIso,
        nextRequestCount,
        blockedCount,
        windowSeconds,
        maxRequests,
        nowIso,
        input.env_id,
        input.bucket_key,
      );
    } else {
      db.prepare(
        `INSERT INTO rate_limit_state (
          env_id, bucket_key, window_start_utc, request_count,
          blocked_count, window_seconds, max_requests, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        input.env_id,
        input.bucket_key,
        windowStartIso,
        nextRequestCount,
        blockedCount,
        windowSeconds,
        maxRequests,
        nowIso,
      );
    }

    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - nextRequestCount),
      retry_after_seconds: 0,
      state: {
        env_id: input.env_id,
        bucket_key: input.bucket_key,
        window_start_utc: windowStartIso,
        request_count: nextRequestCount,
        blocked_count: blockedCount,
        window_seconds: windowSeconds,
        max_requests: maxRequests,
        updated_at: nowIso,
      },
    };
  });
}
