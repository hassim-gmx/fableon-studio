import { readFile } from "node:fs/promises";
import { createDb, type DbHandle, SEED } from "@storyforge/db";
import { ObjectStore } from "@storyforge/server-kit";
import type { ProjectDetailDto, ProjectListDto } from "@storyforge/shared";
import type { Client as TemporalClient } from "@temporalio/client";
import type { FastifyInstance } from "fastify";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { devAuthenticator } from "../src/auth";
import { Directory } from "../src/services/directory";
import pg from "pg";
import { createProjectActivities } from "../../worker/src/project-activities";
import { APP_URL, OWNER_URL, REDIS_URL } from "./urls";

const PLANNER = new URL(
  "../../../docs/brief/Shot-Planner_The-Boy-Who-Cried-Wolf.pdf",
  import.meta.url,
);
const WEBHOOK_SECRET = `whsec_${Buffer.from("test-webhook-secret-for-storyforge").toString("base64")}`;
const OTHER_TENANT = "0190f0a0-0000-7000-8000-00000000beef";

let app: FastifyInstance;
let db: DbHandle;
let redis: Redis;
let key = 0;
const store = new ObjectStore({
  endpoint: "http://localhost:9000",
  bucket: "storyforge-test",
  accessKeyId: "storyforge",
  secretAccessKey: "storyforge-dev-secret",
});
const startedWorkflows: { type: string; workflowId: string; args: unknown[] }[] = [];
const signals: { workflowId: string; name: string; arg: unknown }[] = [];
const terminated: string[] = [];
const fakeTemporal = {
  workflow: {
    start: (type: string, opts: { workflowId: string; args: unknown[] }) => {
      startedWorkflows.push({ type, workflowId: opts.workflowId, args: opts.args });
      return Promise.resolve({});
    },
    getHandle: (workflowId: string) => ({
      signal: (name: string, arg: unknown) => {
        signals.push({ workflowId, name, arg });
        return Promise.resolve();
      },
      terminate: () => {
        terminated.push(workflowId);
        // Closed workflows reject; deletion must carry on regardless.
        return workflowId.startsWith("storyboards-")
          ? Promise.reject(new Error("workflow not found"))
          : Promise.resolve();
      },
    }),
  },
} as unknown as TemporalClient;

const as = (user: string, tenant: string = SEED.tenantId, role?: "admin" | "member") => ({
  "x-dev-tenant-id": tenant,
  "x-dev-user-id": user,
  ...(role ? { "x-dev-role": role } : {}),
});
const idem = () => ({ "idempotency-key": `delete-key-${Date.now()}-${++key}` });

beforeAll(async () => {
  db = createDb(APP_URL, { max: 4 });
  redis = new Redis(REDIS_URL);
  const directory = new Directory(db.db, null);
  app = await buildApp({
    db: db.db,
    redis,
    redisSub: new Redis(REDIS_URL),
    temporal: () => Promise.resolve(fakeTemporal),
    auth: devAuthenticator(directory),
    directory,
    store,
    clerkWebhookSecret: WEBHOOK_SECRET,
    queuePrefix: "test",
    corsOrigins: ["http://localhost:3000"],
    logLevel: "silent",
  });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await redis.quit();
  await db.close();
});

async function memberId(user: string): Promise<string> {
  const me = await app.inject({ url: "/v1/me", headers: as(user) });
  return me.json<{ member: { id: string } }>().member.id;
}

async function createWithPlanner(name: string, team: string[] = []): Promise<string> {
  const pdf = await readFile(PLANNER);
  const created = await app.inject({
    method: "POST",
    url: "/v1/projects",
    headers: { ...as("user_seed_kavin"), ...idem() },
    payload: {
      name,
      budgetCapUsd: 50,
      teamMemberIds: team,
      planner: { fileName: "Shot-Planner.pdf", bytes: pdf.length, contentType: "application/pdf" },
    },
  });
  expect(created.statusCode).toBe(201);
  const { projectId, upload } = created.json<{
    projectId: string;
    upload: { key: string; url: string; headers: Record<string, string> };
  }>();
  const put = await fetch(upload.url, { method: "PUT", headers: upload.headers, body: pdf });
  expect(put.status).toBe(200);
  const confirm = await app.inject({
    method: "POST",
    url: `/v1/projects/${projectId}/planner`,
    headers: { ...as("user_seed_kavin"), ...idem() },
    payload: { key: upload.key },
  });
  expect(confirm.statusCode).toBe(200);
  expect(confirm.json()).toEqual({ version: 1 });
  return projectId;
}

const owner = async <T extends pg.QueryResultRow>(q: string, v: unknown[] = []) => {
  const c = new pg.Client({ connectionString: OWNER_URL });
  await c.connect();
  try {
    return (await c.query<T>(q, v)).rows;
  } finally {
    await c.end();
  }
};

describe("delete a project", () => {
  let projectId = "";
  const NAME = "Delete me (test)";

  it("only the owner or an admin can delete, and only with the exact name", async () => {
    projectId = await createWithPlanner(NAME, [await memberId("user_seed_priya")]);
    const editor = await app.inject({
      method: "DELETE",
      url: `/v1/projects/${projectId}`,
      headers: { ...as("user_seed_priya"), ...idem() },
      payload: { confirmName: NAME },
    });
    expect(editor.statusCode).toBe(403);
    const wrong = await app.inject({
      method: "DELETE",
      url: `/v1/projects/${projectId}`,
      headers: { ...as("user_seed_kavin"), ...idem() },
      payload: { confirmName: "Delete me" },
    });
    expect(wrong.statusCode).toBe(422);
  });

  it("refuses while something is being made", async () => {
    await owner(`update plan set status = 'parsing' where project_id = $1`, [projectId]);
    const busy = await app.inject({
      method: "DELETE",
      url: `/v1/projects/${projectId}`,
      headers: { ...as("user_seed_kavin"), ...idem() },
      payload: { confirmName: NAME },
    });
    expect(busy.statusCode).toBe(409);
    expect(busy.json<{ detail: string }>().detail).toContain("the planner");
    await owner(`update plan set status = 'uploaded' where project_id = $1`, [projectId]);
  });

  it("another organisation gets 404 and cannot delete it", async () => {
    const res = await app.inject({
      method: "DELETE",
      url: `/v1/projects/${projectId}`,
      headers: { ...as("user_seed_kavin", OTHER_TENANT), ...idem() },
      payload: { confirmName: NAME },
    });
    expect([401, 404]).toContain(res.statusCode);
  });

  it("deletes at once: hidden everywhere, waiting workflows stopped, purge started", async () => {
    const res = await app.inject({
      method: "DELETE",
      url: `/v1/projects/${projectId}`,
      headers: { ...as("user_seed_kavin"), ...idem() },
      payload: { confirmName: NAME },
    });
    expect(res.statusCode).toBe(204);
    expect(terminated).toEqual(
      expect.arrayContaining([`intake-${projectId}`, `library-${projectId}`]),
    );
    expect(startedWorkflows.find((w) => w.type === "projectPurgeWorkflow")?.workflowId).toBe(
      `project-purge-${projectId}`,
    );
    const get = await app.inject({
      url: `/v1/projects/${projectId}`,
      headers: as("user_seed_kavin"),
    });
    expect(get.statusCode).toBe(404);
    const plan = await app.inject({
      url: `/v1/projects/${projectId}/plan`,
      headers: as("user_seed_kavin"),
    });
    expect(plan.statusCode).toBe(404);
    const list = await app.inject({ url: "/v1/projects?tab=all", headers: as("user_seed_kavin") });
    expect(list.json<ProjectListDto>().items.some((p) => p.id === projectId)).toBe(false);
  });

  it("the purge removes its files and rows as the runtime role; the audit trail stays", async () => {
    const [plan] = await owner<{ key: string }>(
      `select source_object_key as key from plan where project_id = $1`,
      [projectId],
    );
    expect(plan && (await store.exists(plan.key))).toBe(true);
    const acts = createProjectActivities({ db: db.db, store });
    const out = await acts.projectPurge({ tenantId: SEED.tenantId, projectId });
    expect(out).toEqual({ files: 1, purged: true });
    expect(plan && (await store.exists(plan.key))).toBe(false);
    expect(await owner(`select 1 from project where id = $1`, [projectId])).toHaveLength(0);
    expect(await owner(`select 1 from plan where project_id = $1`, [projectId])).toHaveLength(0);
    expect(
      await owner(`select 1 from audit_event where entity_id = $1 and action = 'project.deleted'`, [
        projectId,
      ]),
    ).toHaveLength(1);
    // A retry finds nothing left to do.
    expect(await acts.projectPurge({ tenantId: SEED.tenantId, projectId })).toEqual({
      files: 0,
      purged: false,
    });
  });

  it("never purges a live project", async () => {
    const live = await createWithPlanner("Still here (test)");
    const acts = createProjectActivities({ db: db.db, store });
    await expect(acts.projectPurge({ tenantId: SEED.tenantId, projectId: live })).rejects.toThrow(
      "Only a deleted project",
    );
  });
});

describe("project settings", () => {
  it("refuses a budget cap below what is already spent and shows manage rights", async () => {
    const id = await createWithPlanner("Settings (test)");
    await owner(
      `insert into usage_log (id, tenant_id, project_id, shot_id, step, model, lane, attempt, input_tokens, output_tokens, images, cost_usd, cost_micros, cache_hit, request_hash, time)
       values (gen_random_uuid(), $1, $2, 'SHARED', 'test', 'test-model', 'live', 1, 0, 0, 0, 3, 3000000, false, 'h', now())`,
      [SEED.tenantId, id],
    );
    const low = await app.inject({
      method: "PATCH",
      url: `/v1/projects/${id}`,
      headers: { ...as("user_seed_kavin"), ...idem() },
      payload: { budgetCapUsd: 2 },
    });
    expect(low.statusCode).toBe(422);
    const ok = await app.inject({
      method: "PATCH",
      url: `/v1/projects/${id}`,
      headers: { ...as("user_seed_kavin"), ...idem() },
      payload: { budgetCapUsd: 25, name: "Settings renamed (test)" },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json<ProjectDetailDto>()).toMatchObject({
      name: "Settings renamed (test)",
      budgetCapUsd: 25,
      canManage: true,
      spentUsd: 3,
    });
  });
});
