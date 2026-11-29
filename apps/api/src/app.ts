import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { createJobRepository, type Database, tables, withTenant } from "@storyforge/db";
import { hashOf, type ObjectStore, type Redis } from "@storyforge/server-kit";
import {
  activityDto,
  confirmPlannerInput,
  createProjectInput,
  projectListQuery,
  deleteProjectInput,
  updateProjectInput,
  type ActivityDto,
  type MeDto,
  type MemberDto,
} from "@storyforge/shared";
import { PANEL_CHECKS } from "@storyforge/review";
import { taskQueue } from "@storyforge/workflows";
import type { Client as TemporalClient } from "@temporalio/client";
import { desc, eq, inArray, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { uuidv7 } from "uuidv7";
import { z } from "zod";
import type { Authenticator, Principal } from "./auth";
import { HttpError, registerErrorHandler } from "./errors";
import { registerClerkWebhooks } from "./routes/webhooks";
import { ACTIVITY_ACTIONS, activityText } from "./services/audit";
import { addLesson, listLessons, removeLesson } from "./services/lessons";
import { deleteProject } from "./services/project-delete";
import type { Directory } from "./services/directory";
import {
  createProject,
  getAccess,
  getProject,
  listProjects,
  updateProject,
} from "./services/projects";
import {
  approveCategory,
  decideAsset,
  getLibrary,
  registerUploadedReference,
  startLibrary,
} from "./services/library";
import {
  approveBoard,
  approvePanel,
  changePanel,
  getBoards,
  revertPanel,
  startBoards,
} from "./services/boards";
import {
  createThread,
  listNotifications,
  listThreads,
  markNotificationsRead,
  replyToThread,
  setThreadStatus,
} from "./services/comments";
import {
  getCostReport,
  listExports,
  sendToTrack,
  setTrackEndpoint,
  startExport,
} from "./services/exports";
import {
  approveKeyframe,
  approvePassed,
  getAnimatic,
  getKeyframes,
  getSceneSrt,
  redrawKeyframe,
} from "./services/keyframes";
import { approvePlan, editBibleFile, getPlan, startIntake } from "./services/plan";
import { cancelRun, continueRun, getPreflight, getRun, resumeRun, startRun } from "./services/runs";
import { confirmPlannerUpload, issuePlannerUpload } from "./services/uploads";
import { MAX_STREAMS_PER_INSTANCE, SseHub } from "./sse";

export interface AppDeps {
  db: Database;
  redis: Redis;
  /** Dedicated connection for SUBSCRIBE (a subscribed connection cannot run commands). */
  redisSub: Redis;
  temporal: () => Promise<TemporalClient>;
  auth: Authenticator;
  directory: Directory;
  store: ObjectStore;
  clerkWebhookSecret?: string | undefined;
  queuePrefix: string;
  /** Automatic attempts per model step (AUTO_RETRY_MAX). */
  maxAttempts?: number;
  /** Final quality of approved library references (LIBRARY_LOCK_QUALITY). */
  libraryLockQuality?: "low" | "medium" | "high";
  corsOrigins: string[];
  logLevel?: string;
  reportError?: (err: unknown) => void;
  /** Trust X-Forwarded-* from the load balancer in front of the API. */
  trustProxy?: boolean;
  /** Absolute base URL of the web app, for links in notification emails. */
  webAppUrl?: string;
  /** Local development only: allow http:// webhook addresses for the voice and video tracks. */
  allowHttpWebhooks?: boolean;
}

declare module "fastify" {
  interface FastifyRequest {
    principal?: Principal;
  }
  interface FastifyInstance {
    /** Every route this app registered, so the security sweep test can walk all of them. */
    routeList: { method: string; url: string }[];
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
  const routeList: { method: string; url: string }[] = [];
  app.decorate("routeList", routeList);
  app.addHook("onRoute", (r) => {
    for (const m of [r.method].flat()) if (m !== "HEAD") routeList.push({ method: m, url: r.url });
  });

  registerErrorHandler(app, deps.reportError);
  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors, {
    origin: deps.corsOrigins,
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: [
      "authorization",
      "content-type",
      "idempotency-key",
      "last-event-id",
      "x-request-id",
    ],
    exposedHeaders: ["x-request-id"],
    maxAge: 600,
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
    await withTenant(deps.db, principal.tenantId, (tx) => getAccess(tx, principal, projectId));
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
      // Full instance: refuse so the load balancer tries another; the client retries on its own.
      if (hub.connectionCount >= MAX_STREAMS_PER_INSTANCE)
        throw new HttpError(503, "Live updates are busy on this server. Retrying shortly.");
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
        principal.memberId,
        typeof lastEventId === "string" ? lastEventId : undefined,
      );
    },
  );

  // --- Organisation and members -----------------------------------------------------------------
  const toMemberDto = (m: typeof tables.member.$inferSelect): MemberDto => ({
    id: m.id,
    displayName: m.displayName,
    email: m.email,
    title: m.title,
    role: m.role,
  });

  app.get("/v1/me", async (req): Promise<MeDto> => {
    const principal = await authenticate(req);
    return withTenant(deps.db, principal.tenantId, async (tx) => {
      const me = (
        await tx
          .select()
          .from(tables.member)
          .where(eq(tables.member.id, principal.memberId))
          .limit(1)
      )[0];
      const org = (
        await tx
          .select()
          .from(tables.organization)
          .where(eq(tables.organization.id, principal.tenantId))
          .limit(1)
      )[0];
      const count = await tx.select({ n: sql<string>`count(*)` }).from(tables.member);
      if (!me) throw new HttpError(404, "Your membership could not be found.");
      return {
        member: toMemberDto(me),
        organization: {
          id: principal.tenantId,
          name: org?.name ?? "Studio",
          slug: org?.slug ?? "studio",
          memberCount: Number(count[0]?.n ?? 0),
        },
      };
    });
  });

  app.get("/v1/members", async (req): Promise<{ items: MemberDto[] }> => {
    const principal = await authenticate(req);
    const rows = await withTenant(deps.db, principal.tenantId, (tx) =>
      tx.select().from(tables.member).orderBy(tables.member.displayName).limit(500),
    );
    return { items: rows.map(toMemberDto) };
  });

  app.get("/v1/activity", async (req): Promise<{ items: ActivityDto[] }> => {
    const principal = await authenticate(req);
    const { limit } = z
      .object({ limit: z.coerce.number().int().min(1).max(50).default(15) })
      .parse(req.query);
    const rows = await withTenant(deps.db, principal.tenantId, (tx) =>
      tx
        .select({
          e: tables.auditEvent,
          actor: { id: tables.member.id, displayName: tables.member.displayName },
        })
        .from(tables.auditEvent)
        .leftJoin(tables.member, eq(tables.member.id, tables.auditEvent.actorMemberId))
        .where(inArray(tables.auditEvent.action, ACTIVITY_ACTIONS))
        .orderBy(desc(tables.auditEvent.createdAt))
        .limit(limit),
    );
    return {
      items: rows.map(({ e, actor }) => {
        const d = (e.detail ?? {}) as { projectId?: string | null; projectName?: string | null };
        return activityDto.parse({
          id: e.id,
          actor: actor?.id ? { id: actor.id, displayName: actor.displayName } : null,
          action: e.action,
          text: activityText(e.action, e.detail),
          projectId: d.projectId ?? null,
          projectName: d.projectName ?? null,
          at: e.createdAt.toISOString(),
        });
      }),
    };
  });

  // --- Projects ---------------------------------------------------------------------------------
  app.get("/v1/projects", async (req) => {
    const principal = await authenticate(req);
    return listProjects(deps.db, principal, projectListQuery.parse(req.query), deps.store);
  });

  app.post("/v1/projects", async (req, reply) => {
    const principal = await authenticate(req);
    const input = createProjectInput.parse(req.body);
    const result = await idempotent(req, principal, "project.create", async () => {
      const { projectId, plannerKey } = await createProject(deps.db, principal, input, req.id);
      const upload = await issuePlannerUpload(
        deps.store,
        deps.redis,
        principal,
        projectId,
        plannerKey,
        input.planner,
      );
      return { status: 201, body: { projectId, upload } };
    });
    return reply.status(result.status).send(result.body);
  });

  app.get("/v1/projects/:projectId", async (req) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    return getProject(deps.db, principal, projectId, await hub.online(projectId));
  });

  app.patch("/v1/projects/:projectId", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    const input = updateProjectInput.parse(req.body);
    const result = await idempotent(req, principal, "project.update", async () => {
      await updateProject(deps.db, principal, projectId, input, req.id);
      return {
        status: 200,
        body: await getProject(deps.db, principal, projectId, await hub.online(projectId)),
      };
    });
    return reply.status(result.status).send(result.body);
  });

  app.delete("/v1/projects/:projectId", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    const { confirmName } = deleteProjectInput.parse(req.body);
    await deleteProject(
      deps.db,
      await deps.temporal(),
      principal,
      projectId,
      confirmName,
      deps.queuePrefix,
      req.id,
    );
    return reply.status(204).send();
  });

  /** A fresh upload URL for a new planner version (the first one comes with project creation). */
  app.post("/v1/projects/:projectId/planner/upload", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    const file = createProjectInput.shape.planner.parse(req.body);
    const access = await withTenant(deps.db, principal.tenantId, (tx) =>
      getAccess(tx, principal, projectId),
    );
    if (!access.canEdit)
      throw new HttpError(403, "Only owners and editors can upload the planner.");
    const key = `tenants/${principal.tenantId}/planners/${projectId}/${uuidv7()}.pdf`;
    return reply
      .status(201)
      .send(await issuePlannerUpload(deps.store, deps.redis, principal, projectId, key, file));
  });

  app.post("/v1/projects/:projectId/planner", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    const { key } = confirmPlannerInput.parse(req.body);
    const result = await idempotent(req, principal, "planner.confirm", async () => {
      const r = await confirmPlannerUpload(
        deps.db,
        deps.store,
        deps.redis,
        principal,
        projectId,
        key,
        req.id,
      );
      await startIntake(await deps.temporal(), deps.queuePrefix, deps.maxAttempts ?? 2, {
        tenantId: principal.tenantId,
        projectId,
        planVersion: r.version,
      });
      return { status: 200, body: r };
    });
    return reply.status(result.status).send(result.body);
  });

  // --- Plan and Production Bible ------------------------------------------------------------------
  app.get("/v1/projects/:projectId/plan", async (req) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    const plan = await getPlan(deps.db, principal, projectId);
    if (!plan) throw new HttpError(404, "No planner has been uploaded for this project yet.");
    return plan;
  });

  app.put("/v1/projects/:projectId/bible/*", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    const path = (req.params as { "*": string })["*"];
    const { json } = z.object({ json: z.record(z.string(), z.unknown()) }).parse(req.body);
    const result = await idempotent(req, principal, "bible.edit", async () => ({
      status: 200,
      body: await editBibleFile(deps.db, deps.redis, principal, projectId, path, json, req.id),
    }));
    return reply.status(result.status).send(result.body);
  });

  app.post("/v1/projects/:projectId/plan/approve", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    const result = await idempotent(req, principal, "plan.approve", async () => ({
      status: 202,
      body: await approvePlan(deps.db, await deps.temporal(), principal, projectId),
    }));
    return reply.status(result.status).send(result.body);
  });

  /** Read the latest planner again (after a failure, or after changing the prompts). */
  app.post("/v1/projects/:projectId/plan/retry", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    const result = await idempotent(req, principal, "plan.retry", async () => {
      const plan = await getPlan(deps.db, principal, projectId);
      if (!plan) throw new HttpError(404, "No planner has been uploaded for this project yet.");
      if (!plan.canEdit)
        throw new HttpError(403, "Only owners and editors can read the planner again.");
      if (plan.status === "approved")
        throw new HttpError(
          409,
          "The plan is approved. Upload a new planner version to change it.",
        );
      await startIntake(await deps.temporal(), deps.queuePrefix, deps.maxAttempts ?? 2, {
        tenantId: principal.tenantId,
        projectId,
        planVersion: plan.version,
      });
      return { status: 202, body: { status: "reading" } };
    });
    return reply.status(result.status).send(result.body);
  });

  // --- Library ----------------------------------------------------------------------------------
  const assetParams = z.object({ projectId: z.uuid(), assetId: z.uuid() });

  app.get("/v1/projects/:projectId/library", async (req) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    return getLibrary(
      deps.db,
      deps.store,
      principal,
      projectId,
      deps.libraryLockQuality ?? "medium",
      await deps.temporal().catch(() => undefined),
    );
  });

  app.post("/v1/projects/:projectId/library/start", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    const result = await idempotent(req, principal, "library.start", async () => {
      await startLibrary(
        deps.db,
        await deps.temporal(),
        principal,
        projectId,
        deps.queuePrefix,
        deps.maxAttempts ?? 2,
      );
      return { status: 202, body: { status: "drawing" } };
    });
    return reply.status(result.status).send(result.body);
  });

  app.post("/v1/projects/:projectId/assets/:assetId/decision", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId, assetId } = assetParams.parse(req.params);
    const body = z
      .discriminatedUnion("decision", [
        z.object({ decision: z.literal("approve"), versionId: z.uuid().optional() }),
        z.object({
          decision: z.literal("reject"),
          versionId: z.uuid().optional(),
          comment: z.string().trim().min(3, "Say what to change in a few words").max(400),
        }),
      ])
      .parse(req.body);
    const result = await idempotent(req, principal, "asset.decide", async () => {
      await decideAsset(
        deps.db,
        deps.redis,
        await deps.temporal(),
        principal,
        projectId,
        assetId,
        body,
      );
      return {
        status: 202,
        body: { status: body.decision === "approve" ? "locking" : "redrawing" },
      };
    });
    return reply.status(result.status).send(result.body);
  });

  app.post("/v1/projects/:projectId/library/approve-category", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    const { kind } = z
      .object({
        kind: z.enum([
          "style",
          "character",
          "extra",
          "expression_sheet",
          "location",
          "environment",
          "prop",
        ]),
      })
      .parse(req.body);
    const result = await idempotent(req, principal, "library.approve_category", async () => ({
      status: 202,
      body: await approveCategory(
        deps.db,
        deps.redis,
        await deps.temporal(),
        principal,
        projectId,
        kind,
      ),
    }));
    return reply.status(result.status).send(result.body);
  });

  app.post("/v1/projects/:projectId/assets/:assetId/upload", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId, assetId } = assetParams.parse(req.params);
    const file = z
      .object({
        fileName: z.string().min(1).max(200),
        bytes: z
          .number()
          .int()
          .positive()
          .max(15 * 1024 * 1024),
        contentType: z.enum(["image/png", "image/jpeg"]),
      })
      .parse(req.body);
    const access = await withTenant(deps.db, principal.tenantId, (tx) =>
      getAccess(tx, principal, projectId),
    );
    if (!access.canEdit) throw new HttpError(403, "Only owners and editors can upload references.");
    const key = `tenants/${principal.tenantId}/uploads/${assetId}/${uuidv7()}.${file.contentType === "image/png" ? "png" : "jpg"}`;
    const url = await deps.store.presignPut(key, file.contentType, 900);
    return reply
      .status(201)
      .send({ key, url, method: "PUT", headers: { "Content-Type": file.contentType } });
  });

  app.post("/v1/projects/:projectId/assets/:assetId/upload/confirm", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId, assetId } = assetParams.parse(req.params);
    const { key } = z.object({ key: z.string().min(1).max(300) }).parse(req.body);
    const result = await idempotent(req, principal, "asset.upload", async () => {
      await registerUploadedReference(
        deps.db,
        deps.store,
        await deps.temporal(),
        principal,
        projectId,
        assetId,
        key,
      );
      return { status: 202, body: { status: "reviewing" } };
    });
    return reply.status(result.status).send(result.body);
  });

  // --- Storyboards ------------------------------------------------------------------------------
  const sceneParams = z.object({ projectId: z.uuid(), sceneId: z.uuid() });
  const panelParams = sceneParams.extend({ shotId: z.uuid() });
  const pct = z.number().min(0).max(100);

  app.get("/v1/projects/:projectId/boards", async (req) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    return getBoards(
      deps.db,
      deps.store,
      principal,
      projectId,
      await deps.temporal().catch(() => undefined),
    );
  });

  app.post("/v1/projects/:projectId/boards/start", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    const result = await idempotent(req, principal, "boards.start", async () => {
      await startBoards(
        deps.db,
        await deps.temporal(),
        principal,
        projectId,
        deps.queuePrefix,
        deps.maxAttempts ?? 2,
      );
      return { status: 202, body: { status: "drawing" } };
    });
    return reply.status(result.status).send(result.body);
  });

  app.post("/v1/projects/:projectId/scenes/:sceneId/shots/:shotId/change", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId, sceneId, shotId } = panelParams.parse(req.params);
    const body = z
      .object({
        comment: z.string().trim().min(3, "Say what to change in a few words").max(400),
        area: z
          .object({ x: pct, y: pct, w: pct.min(2), h: pct.min(2) })
          .nullable()
          .default(null),
        fixChecks: z
          .union([z.literal("all"), z.array(z.enum(PANEL_CHECKS)).min(1).max(PANEL_CHECKS.length)])
          .nullable()
          .default(null),
      })
      .parse(req.body);
    const result = await idempotent(req, principal, "panel.change", async () => {
      await changePanel(
        deps.db,
        deps.redis,
        await deps.temporal(),
        principal,
        projectId,
        sceneId,
        shotId,
        body,
      );
      return { status: 202, body: { status: "redrawing" } };
    });
    return reply.status(result.status).send(result.body);
  });

  app.post("/v1/projects/:projectId/scenes/:sceneId/shots/:shotId/revert", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId, sceneId, shotId } = panelParams.parse(req.params);
    const { versionId } = z.object({ versionId: z.uuid() }).parse(req.body);
    const result = await idempotent(req, principal, "panel.revert", async () => {
      await revertPanel(
        deps.db,
        deps.redis,
        await deps.temporal(),
        principal,
        projectId,
        sceneId,
        shotId,
        versionId,
      );
      return { status: 202, body: { status: "reverting" } };
    });
    return reply.status(result.status).send(result.body);
  });

  app.post("/v1/projects/:projectId/scenes/:sceneId/shots/:shotId/approve", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId, sceneId, shotId } = panelParams.parse(req.params);
    const { versionId } = z.object({ versionId: z.uuid() }).parse(req.body);
    const result = await idempotent(req, principal, "panel.approve", async () => {
      await approvePanel(
        deps.db,
        deps.redis,
        await deps.temporal(),
        principal,
        projectId,
        sceneId,
        shotId,
        versionId,
      );
      return { status: 202, body: { status: "approved" } };
    });
    return reply.status(result.status).send(result.body);
  });

  app.post("/v1/projects/:projectId/scenes/:sceneId/approve", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId, sceneId } = sceneParams.parse(req.params);
    const { override } = z.object({ override: z.boolean().default(false) }).parse(req.body ?? {});
    const result = await idempotent(req, principal, "board.approve", async () => {
      const r = await approveBoard(
        deps.db,
        deps.redis,
        await deps.temporal(),
        principal,
        projectId,
        sceneId,
        { override },
      );
      return { status: 202, body: { status: "approved", overridden: r.overridden } };
    });
    return reply.status(result.status).send(result.body);
  });

  // --- Comments, mentions and notifications (Phase 5) ---------------------------------------------
  const commentDeps = {
    db: deps.db,
    redis: deps.redis,
    temporal: deps.temporal,
    queuePrefix: deps.queuePrefix,
    webAppUrl: deps.webAppUrl ?? "http://localhost:3000",
    log: (err: unknown) => app.log.error({ err }, "Notification delivery could not be started"),
  };
  const targetType = z.enum(["asset", "panel", "board", "keyframe", "shot", "animatic"]);
  const threadParams = z.object({ projectId: z.uuid(), threadId: z.uuid() });
  const body = z.string().trim().min(1, "Write a comment first").max(4000);
  const mentions = z.array(z.uuid()).max(20).default([]);

  app.get("/v1/projects/:projectId/threads", async (req) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    const q = z
      .object({
        targetType: targetType.optional(),
        targetId: z.string().max(80).optional(),
        status: z.enum(["open", "resolved", "all"]).default("all"),
        mine: z.stringbool().optional(),
        mentions: z.stringbool().optional(),
        limit: z.coerce.number().int().min(1).max(200).default(100),
      })
      .parse(req.query);
    return listThreads(deps.db, principal, projectId, q);
  });

  app.post("/v1/projects/:projectId/threads", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    const input = z
      .object({
        targetType,
        targetId: z.string().min(1).max(80),
        targetVersionId: z.uuid().nullable().default(null),
        area: z
          .object({
            x: z.number().min(0).max(100),
            y: z.number().min(0).max(100),
            w: z.number().min(0).max(100),
            h: z.number().min(0).max(100),
          })
          .nullable()
          .default(null),
        atSeconds: z.number().min(0).max(36_000).nullable().default(null),
        kind: z.enum(["comment", "change"]).default("comment"),
        body,
        mentions,
      })
      .parse(req.body);
    const result = await idempotent(req, principal, "thread.create", async () => ({
      status: 201,
      body: await createThread(commentDeps, principal, projectId, input),
    }));
    return reply.status(result.status).send(result.body);
  });

  app.post("/v1/projects/:projectId/threads/:threadId/comments", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId, threadId } = threadParams.parse(req.params);
    const input = z.object({ body, mentions }).parse(req.body);
    const result = await idempotent(req, principal, "comment.create", async () => ({
      status: 201,
      body: await replyToThread(commentDeps, principal, projectId, threadId, input),
    }));
    return reply.status(result.status).send(result.body);
  });

  app.patch("/v1/projects/:projectId/threads/:threadId", async (req) => {
    const principal = await authenticate(req);
    const { projectId, threadId } = threadParams.parse(req.params);
    const { status } = z.object({ status: z.enum(["open", "resolved"]) }).parse(req.body);
    await setThreadStatus(commentDeps, principal, projectId, threadId, status);
    return { status };
  });

  app.get("/v1/notifications", async (req) => {
    const principal = await authenticate(req);
    const { limit } = z
      .object({ limit: z.coerce.number().int().min(1).max(100).default(30) })
      .parse(req.query);
    return listNotifications(deps.db, principal, limit);
  });

  app.post("/v1/notifications/read", async (req) => {
    const principal = await authenticate(req);
    const { ids } = z
      .object({ ids: z.union([z.literal("all"), z.array(z.uuid()).max(200)]) })
      .parse(req.body);
    await markNotificationsRead(deps.db, principal, ids);
    return { ok: true };
  });

  // --- Keyframe runs (Phase 6) --------------------------------------------------------------------
  const runParams = z.object({ projectId: z.uuid(), runId: z.uuid() });
  const runOptions = z.object({
    sceneCodes: z.array(z.string().regex(/^S\d{2}$/)).max(200),
    endFrames: z.boolean(),
    quality: z.enum(["low", "medium", "high"]),
    // Two automatic attempts in total (ADR-0003): at most one fix.
    retries: z.number().int().min(0).max(1),
    lane: z.enum(["live", "overnight"]),
  });

  app.get("/v1/projects/:projectId/preflight", async (req) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    const q = z
      .object({
        scenes: z.string().max(2000).optional(),
        endFrames: z.stringbool().default(true),
        quality: z.enum(["low", "medium", "high"]).default("medium"),
        retries: z.coerce.number().int().min(0).max(1).default(1),
        lane: z.enum(["live", "overnight"]).default("live"),
      })
      .parse(req.query);
    const sceneCodes =
      q.scenes === undefined
        ? await withTenant(deps.db, principal.tenantId, async (tx) =>
            (
              await tx
                .select({ code: tables.scene.code })
                .from(tables.scene)
                .where(eq(tables.scene.projectId, projectId))
                .orderBy(tables.scene.ordinal)
            ).map((r) => r.code),
          )
        : q.scenes.split(",").filter(Boolean);
    return getPreflight(deps.db, principal, projectId, { ...q, sceneCodes });
  });

  app.post("/v1/projects/:projectId/runs", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    const input = runOptions
      .extend({
        flow: z.enum(["all", "scene", "pilot"]),
        budgetCapUsd: z.number().positive().max(10_000).nullable(),
        pauseAfterNeedsHuman: z.number().int().min(0).max(500).default(3),
      })
      .parse(req.body);
    const result = await idempotent(req, principal, "run.start", async () => ({
      status: 202,
      body: await startRun(
        deps.db,
        await deps.temporal(),
        principal,
        projectId,
        deps.queuePrefix,
        input,
      ),
    }));
    return reply.status(result.status).send(result.body);
  });

  app.get("/v1/projects/:projectId/runs/latest", async (req) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    return getRun(
      deps.db,
      deps.store,
      principal,
      projectId,
      "latest",
      await deps.temporal().catch(() => undefined),
    );
  });

  app.post("/v1/projects/:projectId/runs/:runId/continue", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId, runId } = runParams.parse(req.params);
    const result = await idempotent(req, principal, "run.continue", async () => {
      await continueRun(deps.db, deps.redis, await deps.temporal(), principal, projectId, runId);
      return { status: 202, body: { status: "running" } };
    });
    return reply.status(result.status).send(result.body);
  });

  app.post("/v1/projects/:projectId/runs/:runId/resume", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId, runId } = runParams.parse(req.params);
    const result = await idempotent(req, principal, "run.resume", async () => {
      await resumeRun(
        deps.db,
        deps.redis,
        await deps.temporal(),
        principal,
        projectId,
        runId,
        deps.queuePrefix,
      );
      return { status: 202, body: { status: "resuming" } };
    });
    return reply.status(result.status).send(result.body);
  });

  app.post("/v1/projects/:projectId/runs/:runId/cancel", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId, runId } = runParams.parse(req.params);
    const result = await idempotent(req, principal, "run.cancel", async () => {
      await cancelRun(deps.db, deps.redis, await deps.temporal(), principal, projectId, runId);
      return { status: 202, body: { status: "cancelling" } };
    });
    return reply.status(result.status).send(result.body);
  });

  // --- Review keyframes and animatic (Phase 7) ---------------------------------------------------
  const keyframeParams = z.object({ projectId: z.uuid(), keyframeId: z.uuid() });
  const pct100 = z.number().min(0).max(100);

  app.get("/v1/projects/:projectId/keyframes", async (req) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    return getKeyframes(deps.db, deps.store, principal, projectId);
  });

  app.post("/v1/projects/:projectId/keyframes/:keyframeId/approve", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId, keyframeId } = keyframeParams.parse(req.params);
    const { override } = z.object({ override: z.boolean().default(false) }).parse(req.body ?? {});
    const result = await idempotent(req, principal, "keyframe.approve", async () => {
      await approveKeyframe(deps.db, deps.redis, principal, projectId, keyframeId, override);
      return { status: 202, body: { status: "approved" } };
    });
    return reply.status(result.status).send(result.body);
  });

  app.post("/v1/projects/:projectId/keyframes/approve-passed", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    const { sceneId } = z
      .object({ sceneId: z.uuid().nullable().default(null) })
      .parse(req.body ?? {});
    const result = await idempotent(req, principal, "keyframe.approve_passed", async () => ({
      status: 202,
      body: await approvePassed(deps.db, deps.redis, principal, projectId, sceneId),
    }));
    return reply.status(result.status).send(result.body);
  });

  app.post("/v1/projects/:projectId/keyframes/:keyframeId/redraw", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId, keyframeId } = keyframeParams.parse(req.params);
    const change = z
      .object({
        comment: z.string().trim().min(3, "Say what to change in a few words").max(400),
        area: z
          .object({ x: pct100, y: pct100, w: pct100.min(2), h: pct100.min(2) })
          .nullable()
          .default(null),
        fixChecks: z
          .union([z.literal("all"), z.array(z.enum(PANEL_CHECKS)).min(1).max(PANEL_CHECKS.length)])
          .nullable()
          .default(null),
      })
      .parse(req.body);
    const result = await idempotent(req, principal, "keyframe.redraw", async () => {
      await redrawKeyframe(
        deps.db,
        deps.redis,
        await deps.temporal(),
        principal,
        projectId,
        keyframeId,
        deps.queuePrefix,
        change,
      );
      return { status: 202, body: { status: "redrawing" } };
    });
    return reply.status(result.status).send(result.body);
  });

  app.get("/v1/projects/:projectId/lessons", async (req) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    return { lessons: await listLessons(deps.db, principal, projectId) };
  });

  app.post("/v1/projects/:projectId/lessons", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    const body = z
      .object({
        subject: z
          .string()
          .trim()
          .regex(
            /^(film|shot:[A-Za-z0-9_]{1,40}|framing:[a-z-]{1,40}|[a-z0-9-]{1,60})$/,
            "Pick who the rule is for",
          ),
        text: z.string().trim().min(4, "Write the rule in a few words").max(200),
      })
      .parse(req.body);
    const result = await idempotent(req, principal, "lesson.add", async () => ({
      status: 201,
      body: await addLesson(deps.db, principal, projectId, body),
    }));
    return reply.status(result.status).send(result.body);
  });

  app.delete("/v1/projects/:projectId/lessons/:lessonId", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId, lessonId } = z
      .object({ projectId: z.uuid(), lessonId: z.uuid() })
      .parse(req.params);
    await removeLesson(deps.db, principal, projectId, lessonId);
    return reply.status(204).send();
  });

  app.get("/v1/projects/:projectId/animatic", async (req) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    return getAnimatic(deps.db, deps.store, principal, projectId);
  });

  app.get("/v1/projects/:projectId/animatic/:scene.srt", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId, scene } = z
      .object({ projectId: z.uuid(), scene: z.string().regex(/^S\d{2}$/) })
      .parse(req.params);
    const srt = await getSceneSrt(deps.db, principal, projectId, scene);
    return reply
      .header("Content-Type", "application/x-subrip; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="${scene}.srt"`)
      .send(srt);
  });

  // --- Export, hand-off and cost (Phase 8) -------------------------------------------------------
  const track = z.enum(["voice", "video"]);

  app.get("/v1/projects/:projectId/exports", async (req) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    return listExports(deps.db, deps.store, principal, projectId);
  });

  app.post("/v1/projects/:projectId/exports", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    const { tracks } = z
      .object({ tracks: z.array(track).max(2).default([]) })
      .parse(req.body ?? {});
    const result = await idempotent(req, principal, "export.start", async () => ({
      status: 202,
      body: await startExport(
        deps.db,
        deps.redis,
        await deps.temporal(),
        principal,
        projectId,
        deps.queuePrefix,
        tracks,
      ),
    }));
    return reply.status(result.status).send(result.body);
  });

  app.post("/v1/projects/:projectId/exports/:exportId/send", async (req, reply) => {
    const principal = await authenticate(req);
    const { projectId, exportId } = z
      .object({ projectId: z.uuid(), exportId: z.uuid() })
      .parse(req.params);
    const body = z.object({ track }).parse(req.body);
    const result = await idempotent(req, principal, "export.send", async () => {
      await sendToTrack(
        deps.db,
        await deps.temporal(),
        principal,
        projectId,
        exportId,
        deps.queuePrefix,
        body.track,
      );
      return { status: 202, body: { status: "sending" } };
    });
    return reply.status(result.status).send(result.body);
  });

  app.put("/v1/tracks/:track", async (req) => {
    const principal = await authenticate(req);
    const params = z.object({ track }).parse(req.params);
    const { url } = z
      .object({
        url: z
          .url()
          .refine(
            (u) => u.startsWith("https://") || deps.allowHttpWebhooks === true,
            "Use an https address",
          )
          .nullable(),
      })
      .parse(req.body);
    await setTrackEndpoint(deps.db, principal, params.track, url);
    return { track: params.track, url };
  });

  app.get("/v1/projects/:projectId/costs", async (req) => {
    const principal = await authenticate(req);
    const { projectId } = projectParams.parse(req.params);
    return getCostReport(deps.db, principal, projectId);
  });

  registerClerkWebhooks(app, {
    db: deps.db,
    directory: deps.directory,
    signingSecret: deps.clerkWebhookSecret,
  });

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
