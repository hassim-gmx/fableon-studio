import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { createJobRepository, type Database, tables, withTenant } from "@storyforge/db";
import { hashOf, type Redis } from "@storyforge/server-kit";
import { taskQueue } from "@storyforge/workflows";
import type { Client as TemporalClient } from "@temporalio/client";
import { eq, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { uuidv7 } from "uuidv7";
import { z } from "zod";
import type { Authenticator, Principal } from "./auth";
import { HttpError, registerErrorHandler } from "./errors";
import { SseHub } from "./sse";

export interface AppDeps {
  db: Database;
  redis: Redis;
  /** Dedicated connection for SUBSCRIBE (a subscribed connection cannot run commands). */
  redisSub: Redis;
  temporal: () => Promise<TemporalClient>;
  auth: Authenticator;
  queuePrefix: string;
  corsOrigins: string[];
  logLevel?: string;
  reportError?: (err: unknown) => void;
  /** Trust X-Forwarded-* from the load balancer in front of the API. */
  trustProxy?: boolean;
}

declare module "fastify" {
  interface FastifyRequest {
    principal?: Principal;
  }
}

const projectParams = z.object({ projectId: z.uuid() });
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_.:-]{8,128}$/;

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: deps.logLevel ?? "info",
      redact: { paths: ["req.headers.authorization", "req.headers.cookie"], censor: "[redacted]" },
    },
    trustProxy: deps.trustProxy ?? false,
    // Honour an incoming request ID so one trace ID follows a click from the browser to the model call.
    genReqId: (req) => {
      const h = req.headers["x-request-id"];
      return typeof h === "string" && /^[A-Za-z0-9-]{8,64}$/.test(h) ? h : uuidv7();
    },
    requestIdHeader: false,
    bodyLimit: 1024 * 1024,
  });

  registerErrorHandler(app, deps.reportError);
  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors, {
    origin: deps.corsOrigins,
    credentials: true,
    exposedHeaders: ["x-request-id"],
  });
  await app.register(rateLimit, {
    global: true,
    max: 600,
    timeWindow: "1 minute",
    redis: deps.redis,
    nameSpace: "sf:rl:api:",
    keyGenerator: (req) => req.principal?.tenantId ?? req.ip,
  });

  app.addHook("onSend", async (req, reply) => {
    void reply.header("x-request-id", req.id);
  });

  const hub = new SseHub(deps.redisSub, deps.redis, app.log);
  app.addHook("onClose", async () => hub.shutdown());
  const jobs = createJobRepository(deps.db);

  async function authenticate(req: FastifyRequest): Promise<Principal> {
    const principal = await deps.auth.authenticate(req);
    req.principal = principal;
    return principal;
  }

  /** 404 unless the project exists in the caller's tenant (row-level security does the filtering). */
  async function requireProject(principal: Principal, projectId: string): Promise<void> {
    const rows = await withTenant(deps.db, principal.tenantId, (tx) =>
      tx
        .select({ id: tables.project.id })
        .from(tables.project)
        .where(eq(tables.project.id, projectId))
        .limit(1),
    );
    if (rows.length === 0)
      throw new HttpError(404, "That project does not exist or you do not have access to it.");
  }

  /**
   * Idempotent mutation: the first request with a key runs; repeats get the stored response;
   * the same key with a different body is a conflict.
   */
  async function idempotent(
    req: FastifyRequest,
    principal: Principal,
    kind: string,
    run: () => Promise<{ status: number; body: unknown }>,
  ): Promise<{ status: number; body: unknown }> {
    const key = req.headers["idempotency-key"];
    if (typeof key !== "string" || !IDEMPOTENCY_KEY.test(key))
      throw new HttpError(
        400,
        "Send an Idempotency-Key header (8 to 128 characters) with every change.",
      );
    const requestHash = hashOf({ kind, url: req.url, body: req.body ?? null });
    const claim = await jobs.claim({
      tenantId: principal.tenantId,
      idempotencyKey: key,
      kind,
      requestHash,
    });
    if (claim.state === "completed")
      return { status: claim.responseStatus, body: claim.responseJson };
    if (claim.state === "in_progress")
      throw new HttpError(409, "This request is still being processed.");
    if (claim.state === "conflict")
      throw new HttpError(422, "This Idempotency-Key was already used for a different request.");
    try {
      const result = await run();
      await jobs.complete({
        tenantId: principal.tenantId,
        jobId: claim.jobId,
        responseStatus: result.status,
        responseJson: result.body,
      });
      return result;
    } catch (err) {
      await jobs.fail({
        tenantId: principal.tenantId,
        jobId: claim.jobId,
        error: err instanceof Error ? err.message : "failed",
      });
      throw err;
    }
  }

  // --- Health -----------------------------------------------------------------------------------
  app.get("/healthz", { config: { rateLimit: false } }, () => ({ ok: true }));

  app.get("/readyz", { config: { rateLimit: false } }, async (_req, reply) => {
    const checks: Record<string, boolean> = {};
    await Promise.all([
      deps.db.execute(sql`select 1`).then(
        () => (checks.postgres = true),
        () => (checks.postgres = false),
      ),
      deps.redis.ping().then(
        () => (checks.redis = true),
        () => (checks.redis = false),
      ),
      deps
        .temporal()
        .then(
          (c) => c.workflowService.getSystemInfo({}),
          () => null,
        )
        .then(
          (r) => (checks.temporal = r !== null),
          () => (checks.temporal = false),
        ),
    ]);
    const ok = Object.values(checks).every(Boolean);
    return reply.status(ok ? 200 : 503).send({ ok, checks, sseConnections: hub.connectionCount });
  });

  // --- Realtime ---------------------------------------------------------------------------------
  app.get(
    "/v1/projects/:projectId/events",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const principal = await authenticate(req);
      const { projectId } = projectParams.parse(req.params);
      await requireProject(principal, projectId);
      const lastEventId = req.headers["last-event-id"];
      reply.hijack();
      const origin = req.headers.origin;
      if (typeof origin === "string" && deps.corsOrigins.includes(origin)) {
        reply.raw.setHeader("Access-Control-Allow-Origin", origin);
        reply.raw.setHeader("Access-Control-Allow-Credentials", "true");
        reply.raw.setHeader("Vary", "Origin");
      }
      reply.raw.setHeader("x-request-id", req.id);
      await hub.open(
        reply.raw,
        projectId,
        typeof lastEventId === "string" ? lastEventId : undefined,
      );
    },
  );

  // --- Phase 0 proof: start a workflow that publishes an event ------------------------------------
  app.post("/v1/projects/:projectId/hello", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    const body = z.object({ name: z.string().trim().min(1).max(80) }).parse(req.body);
    await requireProject(principal, projectId);
    const key = String(req.headers["idempotency-key"]);
    const result = await idempotent(req, principal, "hello", async () => {
      const client = await deps.temporal();
      // The workflow ID derives from the idempotency key, so Temporal also refuses duplicates.
      const workflowId = `hello-${principal.tenantId}-${hashOf(key).slice(0, 24)}`;
      await client.workflow.start("helloWorkflow", {
        taskQueue: taskQueue(deps.queuePrefix, "workflows"),
        workflowId,
        args: [
          {
            tenantId: principal.tenantId,
            projectId,
            name: body.name,
            queuePrefix: deps.queuePrefix,
          },
        ],
        workflowIdReusePolicy: "REJECT_DUPLICATE",
      });
      return { status: 202, body: { workflowId } };
    });
    return reply.status(result.status).send(result.body);
  });

  // --- Diagnostics: proves error reporting end to end (Accounts guide section 8) ------------------
  app.post(
    "/v1/diagnostics/error",
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (req) => {
      await authenticate(req);
      throw new Error("Diagnostic error requested by an authenticated user");
    },
  );

  return app;
}
