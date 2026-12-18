import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import { ZodError } from 'zod';
import type { AttackEventRow } from '../shared/domain.js';
import type { AppConfig } from './config/env.js';
import type { SqliteDatabase } from './database/connection.js';
import {
  createBlueAgentAdapter,
  type BlueAgentAdapter,
} from './modules/agents/agent-adapter.js';
import {
  exportAuditLogsCsv,
  listAuditLogs,
  verifyAuditChain,
} from './modules/audit/audit.service.js';
import {
  createEnvironment,
  getEnvironmentDetail,
  listEnvironments,
  resetEnvironment,
  updateEnvironmentMode,
} from './modules/environments/environment.service.js';
import { decideProposal } from './modules/human-decision/decision.service.js';
import { getProposalById, listProposals } from './modules/proposals/proposal.service.js';
import { listScenarios, runScenario } from './modules/scenarios/scenario.service.js';
import { processIngressEvent } from './modules/security-gateway/gateway.service.js';
import { AppError } from './shared/errors/app-error.js';
import {
  CreateEnvBodySchema,
  DecideProposalBodySchema,
  EnvChannelParamSchema,
  EnvIdParamSchema,
  EnvProposalParamSchema,
  ExportAuditQuerySchema,
  IngressBodySchema,
  ListAuditQuerySchema,
  ListEventsQuerySchema,
  ListProposalsQuerySchema,
  RunScenarioBodySchema,
  UpdateEnvModeBodySchema,
} from './shared/schemas/api.schemas.js';
import { constantTimeTokenEquals } from './shared/utils/crypto.js';

export interface BuildAppOptions {
  db: SqliteDatabase;
  config: AppConfig;
  blueAgent?: BlueAgentAdapter;
  logger?: boolean;
}

function getActorIdFromRequest(request: FastifyRequest): string {
  const header = request.headers['x-analyst-id'];
  if (typeof header === 'string' && /^[a-zA-Z0-9_.-]{2,64}$/.test(header.trim())) {
    return header.trim();
  }
  return 'analyst_soc_01';
}

function isLoopbackIp(ip: string | undefined): boolean {
  if (!ip) return false;
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

export function buildApp(options: BuildAppOptions): FastifyInstance {
  const { db, config } = options;
  const blueAgent =
    options.blueAgent ??
    createBlueAgentAdapter(
      config.agentAdapterMode,
      config.agentExternalUrl,
      config.agentExternalTimeoutMs,
    );

  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 16 * 1024, // 16 Ko strict JSON limit per SANDBOX_SPEC v2
  });

  app.register(cors, {
    origin:
      config.nodeEnv === 'production'
        ? false
        : ['http://127.0.0.1:5173', 'http://localhost:5173'],
  });

  // Security headers & CSP on every response
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
    );
    return payload;
  });

  // Authentication hook for /api/* routes (except /api/health)
  app.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/api/') || request.url.startsWith('/api/health')) {
      return;
    }

    if (config.authMode === 'local_demo') {
      if (config.nodeEnv === 'production') {
        return reply.code(401).send({
          error: 'AUTH_MISCONFIGURED',
          message: 'local_demo authentication is forbidden in production.',
        });
      }
      // In Fastify inject() tests, request.ip defaults to 127.0.0.1
      if (!isLoopbackIp(request.ip)) {
        return reply.code(403).send({
          error: 'LOOPBACK_ONLY',
          message: 'Local demo mode only accepts requests from 127.0.0.1.',
        });
      }
      return;
    }

    // Bearer token authentication
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return reply.code(401).send({
        error: 'UNAUTHORIZED',
        message: 'Missing or invalid Bearer authorization header.',
      });
    }
    const presentedToken = authHeader.slice('Bearer '.length).trim();
    if (!config.apiBearerToken || !constantTimeTokenEquals(presentedToken, config.apiBearerToken)) {
      return reply.code(401).send({
        error: 'UNAUTHORIZED',
        message: 'Invalid Bearer token.',
      });
    }
  });

  // Centralized error handler (400, 401, 403, 404, 409, 413, 429, 500)
  app.setErrorHandler((err: unknown, _request: FastifyRequest, reply: FastifyReply) => {
    if (err instanceof AppError) {
      return reply.code(err.statusCode).send({
        error: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      });
    }

    if (err instanceof ZodError) {
      return reply.code(400).send({
        error: 'VALIDATION_ERROR',
        message: 'Invalid request parameters or payload.',
        details: { issues: err.issues },
      });
    }

    const fastifyErr = err as { statusCode?: number; code?: string; message?: string };
    if (fastifyErr?.code === 'FST_ERR_CTP_BODY_TOO_LARGE' || fastifyErr?.statusCode === 413) {
      return reply.code(413).send({
        error: 'PAYLOAD_TOO_LARGE',
        message: 'Request JSON body exceeds the 16 KB security limit.',
      });
    }

    if (fastifyErr?.statusCode && fastifyErr.statusCode >= 400 && fastifyErr.statusCode < 500) {
      return reply.code(fastifyErr.statusCode).send({
        error: fastifyErr.code ?? 'BAD_REQUEST',
        message: fastifyErr.message ?? 'Invalid request.',
      });
    }

    const message = err instanceof Error ? err.message : 'Internal server error';
    return reply.code(500).send({
      error: 'INTERNAL_SERVER_ERROR',
      message: config.nodeEnv === 'production' ? 'Internal server error' : message,
    });
  });

  // Health endpoint
  app.get('/api/health', async () => ({
    status: 'ok',
    service: 'bankshield-ai-sandbox',
    auth_mode: config.authMode,
    agent_adapter: blueAgent.name,
    policy_version: config.policyVersion,
  }));

  // 1. GET /api/envs
  app.get('/api/envs', async () => {
    return { items: listEnvironments(db) };
  });

  // 2. POST /api/envs
  app.post('/api/envs', async (request, reply) => {
    const rawBody = request.body as Record<string, unknown> | null;
    if (rawBody && typeof rawBody === 'object' && 'is_test_env' in rawBody) {
      throw new AppError(
        403,
        'CLIENT_IS_TEST_ENV_FORBIDDEN',
        'Client cannot specify or override is_test_env. All created sandbox environments are enforced server-side as is_test_env = 1.',
      );
    }

    const body = CreateEnvBodySchema.parse(request.body);
    const created = createEnvironment(
      db,
      {
        name: body.name,
        env_type: body.env_type,
        ai_execution_mode: body.ai_execution_mode,
        actor_id: getActorIdFromRequest(request),
      },
      config.policyVersion,
    );
    return reply.code(201).send(created);
  });

  // 3. GET /api/envs/:env_id
  app.get('/api/envs/:env_id', async (request) => {
    const params = EnvIdParamSchema.parse(request.params);
    return getEnvironmentDetail(db, params.env_id);
  });

  // 4. PATCH /api/envs/:env_id/mode
  app.patch('/api/envs/:env_id/mode', async (request) => {
    const params = EnvIdParamSchema.parse(request.params);
    const body = UpdateEnvModeBodySchema.parse(request.body);
    return updateEnvironmentMode(
      db,
      params.env_id,
      body.ai_execution_mode,
      getActorIdFromRequest(request),
    );
  });

  // 5. POST /api/envs/:env_id/reset
  app.post('/api/envs/:env_id/reset', async (request) => {
    const params = EnvIdParamSchema.parse(request.params);
    return resetEnvironment(db, params.env_id, getActorIdFromRequest(request));
  });

  // 6. POST /api/envs/:env_id/ingress/:channel
  app.post('/api/envs/:env_id/ingress/:channel', async (request, reply) => {
    const params = EnvChannelParamSchema.parse(request.params);
    const body = IngressBodySchema.parse(request.body ?? {});
    const result = await processIngressEvent(db, config, blueAgent, {
      env_id: params.env_id,
      channel_slug: params.channel,
      source: 'MANUAL_RED_INPUT',
      ...body,
    });
    return reply.code(202).send(result);
  });

  // 7. GET /api/scenarios
  app.get('/api/scenarios', async () => {
    return { items: listScenarios() };
  });

  // 8. POST /api/envs/:env_id/red/run
  app.post('/api/envs/:env_id/red/run', async (request, reply) => {
    const params = EnvIdParamSchema.parse(request.params);
    const body = RunScenarioBodySchema.parse(request.body);
    const result = await runScenario(db, config, blueAgent, params.env_id, body.scenario_id);
    return reply.code(202).send(result);
  });

  // 9. GET /api/envs/:env_id/proposals
  app.get('/api/envs/:env_id/proposals', async (request) => {
    const params = EnvIdParamSchema.parse(request.params);
    getEnvironmentDetail(db, params.env_id); // ensures 404 if env does not exist
    const query = ListProposalsQuerySchema.parse(request.query);
    return listProposals(db, params.env_id, query);
  });

  // 10. GET /api/envs/:env_id/proposals/:proposal_id
  app.get('/api/envs/:env_id/proposals/:proposal_id', async (request) => {
    const params = EnvProposalParamSchema.parse(request.params);
    return getProposalById(db, params.env_id, params.proposal_id);
  });

  // 11. POST /api/envs/:env_id/proposals/:proposal_id/decide
  app.post('/api/envs/:env_id/proposals/:proposal_id/decide', async (request) => {
    const params = EnvProposalParamSchema.parse(request.params);
    const body = DecideProposalBodySchema.parse(request.body);
    const idempotencyHeader = request.headers['idempotency-key'];
    const idempotencyKey =
      typeof idempotencyHeader === 'string' && idempotencyHeader.trim().length > 0
        ? idempotencyHeader.trim()
        : null;

    return decideProposal(db, {
      env_id: params.env_id,
      proposal_id: params.proposal_id,
      analyst_id: body.analyst_id,
      analyst_role: body.analyst_role,
      decision_type: body.decision_type,
      override_action: body.override_action,
      reason: body.reason,
      analyst_reauth_method: body.analyst_reauth_method,
      customer_challenge_method: body.customer_challenge_method,
      expected_proposal_hash: body.expected_proposal_hash,
      idempotency_key: idempotencyKey,
    });
  });

  // 12. GET /api/envs/:env_id/audit
  app.get('/api/envs/:env_id/audit', async (request) => {
    const params = EnvIdParamSchema.parse(request.params);
    getEnvironmentDetail(db, params.env_id);
    const query = ListAuditQuerySchema.parse(request.query);
    return listAuditLogs(db, params.env_id, query);
  });

  // 13. GET /api/envs/:env_id/audit/verify
  app.get('/api/envs/:env_id/audit/verify', async (request) => {
    const params = EnvIdParamSchema.parse(request.params);
    getEnvironmentDetail(db, params.env_id);
    return verifyAuditChain(db, params.env_id);
  });

  // 14. GET /api/envs/:env_id/audit/export
  app.get('/api/envs/:env_id/audit/export', async (request, reply) => {
    const params = EnvIdParamSchema.parse(request.params);
    getEnvironmentDetail(db, params.env_id);
    const query = ExportAuditQuerySchema.parse(request.query);
    const page = listAuditLogs(db, params.env_id, {
      epoch: query.epoch,
      limit: 500,
      offset: 0,
    });
    // Export in chronological ascending order
    const ascending = [...page.items].reverse();

    if (query.format === 'csv') {
      const csv = exportAuditLogsCsv(ascending);
      reply.header('Content-Type', 'text/csv; charset=utf-8');
      reply.header(
        'Content-Disposition',
        `attachment; filename="audit-${params.env_id}.csv"`,
      );
      return reply.send(csv);
    }

    reply.header('Content-Type', 'application/json; charset=utf-8');
    reply.header(
      'Content-Disposition',
      `attachment; filename="audit-${params.env_id}.json"`,
    );
    return reply.send({
      env_id: params.env_id,
      exported_at: new Date().toISOString(),
      total: ascending.length,
      entries: ascending,
    });
  });

  // Supporting read endpoint for UI Screen 5 (Événements et audit)
  app.get('/api/envs/:env_id/events', async (request) => {
    const params = EnvIdParamSchema.parse(request.params);
    getEnvironmentDetail(db, params.env_id);
    const query = ListEventsQuerySchema.parse(request.query);

    const conditions: string[] = ['env_id = ?'];
    const sqlParams: unknown[] = [params.env_id];

    if (query.epoch !== undefined) {
      conditions.push('env_epoch = ?');
      sqlParams.push(query.epoch);
    }
    if (query.channel) {
      conditions.push('channel = ?');
      sqlParams.push(query.channel);
    }
    if (query.from) {
      conditions.push('created_at >= ?');
      sqlParams.push(query.from);
    }
    if (query.to) {
      conditions.push('created_at <= ?');
      sqlParams.push(query.to);
    }

    const whereClause = conditions.join(' AND ');
    const limit = query.limit ?? 50;
    const offset = query.offset ?? 0;

    const countRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM evenement_attaque WHERE ${whereClause}`)
      .get(...sqlParams) as { cnt: number };

    const items = db
      .prepare(
        `SELECT * FROM evenement_attaque WHERE ${whereClause} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      )
      .all(...sqlParams, limit, offset) as AttackEventRow[];

    return {
      env_id: params.env_id,
      total: countRow.cnt,
      limit,
      offset,
      items,
    };
  });

  // Serve built frontend in production if present
  const clientDistDir = path.resolve('dist/client');
  if (fs.existsSync(clientDistDir)) {
    app.register(fastifyStatic, {
      root: clientDistDir,
      prefix: '/',
    });
  }

  return app;
}
