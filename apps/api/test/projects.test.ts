import { readFile } from "node:fs/promises";
import { createHmac } from "node:crypto";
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
import { APP_URL, REDIS_URL } from "./urls";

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
const startedWorkflows: { type: string; workflowId: string; args: unknown[] }[] = [];
const signals: { workflowId: string; name: string; arg: unknown }[] = [];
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
    }),
  },
} as unknown as TemporalClient;

const as = (user: string, tenant: string = SEED.tenantId, role?: "admin" | "member") => ({
  "x-dev-tenant-id": tenant,
  "x-dev-user-id": user,
  ...(role ? { "x-dev-role": role } : {}),
});
const idem = () => ({ "idempotency-key": `test-key-${Date.now()}-${++key}` });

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
    store: new ObjectStore({
      endpoint: "http://localhost:9000",
      bucket: "storyforge-test",
      accessKeyId: "storyforge",
      secretAccessKey: "storyforge-dev-secret",
    }),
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

describe("me and members", () => {
  it("returns the caller and their organisation", async () => {
    const res = await app.inject({ url: "/v1/me", headers: as("user_seed_kavin") });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      member: { displayName: "Kavin", role: "org_admin" },
      organization: { id: SEED.tenantId, name: "Demo Studio" },
    });
  });

  it("provisions a new member on first request, once", async () => {
    const a = await memberId("user_new_person");
    const b = await memberId("user_new_person");
    expect(a).toBe(b);
    const list = await app.inject({ url: "/v1/members", headers: as("user_seed_kavin") });
    expect(list.json<{ items: { id: string }[] }>().items.some((m) => m.id === a)).toBe(true);
  });
});

describe("projects (Phase 1 acceptance)", () => {
  let projectId: string;
  let priya: string;

  beforeAll(async () => {
    priya = await memberId("user_seed_priya");
    projectId = await createWithPlanner("The Boy Who Cried Wolf (test)", [priya]);
  });

  it("creates a project with the sample planner stored and versioned", async () => {
    const res = await app.inject({
      url: `/v1/projects/${projectId}`,
      headers: as("user_seed_kavin"),
    });
    const p = res.json<ProjectDetailDto>();
    expect(p).toMatchObject({
      name: "The Boy Who Cried Wolf (test)",
      aspect: "16:9",
      fps: 24,
      budgetCapUsd: 50,
      myRole: "owner",
      canEdit: true,
    });
    expect(p.planner).toMatchObject({
      version: 1,
      fileName: "Shot-Planner.pdf",
      status: "uploaded",
    });
    expect(p.steps[0]).toMatchObject({
      step: "import",
      state: "current",
      meta: "Planner uploaded",
    });
    expect(p.steps).toHaveLength(9);
    expect(p.team.map((t) => [t.displayName, t.projectRole])).toEqual([
      ["Kavin", "owner"],
      ["Priya Raman", "editor"],
    ]);
  });

  it("shows the project to another member of the organisation", async () => {
    const res = await app.inject({ url: "/v1/projects?tab=all", headers: as("user_seed_meera") });
    const list = res.json<ProjectListDto>();
    expect(list.items.some((i) => i.id === projectId)).toBe(true);
    const detail = (
      await app.inject({ url: `/v1/projects/${projectId}`, headers: as("user_seed_meera") })
    ).json<ProjectDetailDto>();
    expect(detail).toMatchObject({ myRole: null, canEdit: false });
  });

  it("filters the Created by me tab", async () => {
    const mine = (
      await app.inject({ url: "/v1/projects?tab=mine", headers: as("user_seed_priya") })
    ).json<ProjectListDto>();
    expect(mine.items.some((i) => i.id === projectId)).toBe(false);
    const kavin = (
      await app.inject({ url: "/v1/projects?tab=mine&q=cried", headers: as("user_seed_kavin") })
    ).json<ProjectListDto>();
    expect(kavin.items.some((i) => i.id === projectId)).toBe(true);
    expect(kavin.counts.mine).toBeGreaterThanOrEqual(1);
  });

  it("enforces edit and manage rights on the server", async () => {
    const rename = (user: string) =>
      app.inject({
        method: "PATCH",
        url: `/v1/projects/${projectId}`,
        headers: { ...as(user), ...idem() },
        payload: { name: "Renamed" },
      });
    expect((await rename("user_seed_meera")).statusCode).toBe(403);
    expect((await rename("user_seed_priya")).statusCode).toBe(200);
    const team = await app.inject({
      method: "PATCH",
      url: `/v1/projects/${projectId}`,
      headers: { ...as("user_seed_priya"), ...idem() },
      payload: { team: [] },
    });
    expect(team.statusCode).toBe(403);
  });

  it("lets the owner change the team but never removes the owner", async () => {
    const meera = await memberId("user_seed_meera");
    const res = await app.inject({
      method: "PATCH",
      url: `/v1/projects/${projectId}`,
      headers: { ...as("user_seed_kavin"), ...idem() },
      payload: { team: [{ memberId: meera, role: "reviewer" }] },
    });
    expect(res.statusCode).toBe(200);
    const p = res.json<ProjectDetailDto>();
    expect(p.team.map((t) => [t.displayName, t.projectRole])).toEqual([
      ["Kavin", "owner"],
      ["Meera Das", "reviewer"],
    ]);
  });

  it("records activity", async () => {
    const res = await app.inject({ url: "/v1/activity", headers: as("user_seed_arun") });
    const actions = res
      .json<{ items: { action: string; projectId: string | null }[] }>()
      .items.filter((i) => i.projectId === projectId)
      .map((i) => i.action);
    expect(actions).toEqual(
      expect.arrayContaining(["project.created", "planner.uploaded", "project.team_changed"]),
    );
  });

  it("isolates tenants on every route (404, never 403, so existence does not leak)", async () => {
    const other = as("user_other_org", OTHER_TENANT);
    const list = (await app.inject({ url: "/v1/projects", headers: other })).json<ProjectListDto>();
    expect(list.items.some((i) => i.id === projectId)).toBe(false);
    expect(
      (await app.inject({ url: `/v1/projects/${projectId}`, headers: other })).statusCode,
    ).toBe(404);
    expect(
      (await app.inject({ url: `/v1/projects/${projectId}/events`, headers: other })).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: `/v1/projects/${projectId}`,
          headers: { ...other, ...idem() },
          payload: { name: "x" },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/v1/projects/${projectId}/planner/upload`,
          headers: other,
          payload: { fileName: "a.pdf", bytes: 10, contentType: "application/pdf" },
        })
      ).statusCode,
    ).toBe(404);
    const activity = (await app.inject({ url: "/v1/activity", headers: other })).json<{
      items: { projectId: string | null }[];
    }>();
    expect(activity.items.some((i) => i.projectId === projectId)).toBe(false);
  });
});

describe("planner upload checks", () => {
  it("rejects a file that is not a PDF and removes it", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/v1/projects",
      headers: { ...as("user_seed_kavin"), ...idem() },
      payload: {
        name: "Bad upload",
        budgetCapUsd: null,
        planner: { fileName: "x.pdf", bytes: 4, contentType: "application/pdf" },
      },
    });
    const { projectId, upload } = created.json<{
      projectId: string;
      upload: { key: string; url: string; headers: Record<string, string> };
    }>();
    await fetch(upload.url, {
      method: "PUT",
      headers: upload.headers,
      body: Buffer.from("\x89PNG not a pdf"),
    });
    const res = await app.inject({
      method: "POST",
      url: `/v1/projects/${projectId}/planner`,
      headers: { ...as("user_seed_kavin"), ...idem() },
      payload: { key: upload.key },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ detail: expect.stringContaining("not a PDF") as string });
  });

  it("refuses keys it did not issue", async () => {
    const projectId = await createWithPlanner("Key check");
    const res = await app.inject({
      method: "POST",
      url: `/v1/projects/${projectId}/planner`,
      headers: { ...as("user_seed_kavin"), ...idem() },
      payload: { key: `tenants/${SEED.tenantId}/planners/${projectId}/forged.pdf` },
    });
    expect(res.statusCode).toBe(404);
  });

  it("refuses files over 20 MB before issuing an upload URL", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/projects",
      headers: { ...as("user_seed_kavin"), ...idem() },
      payload: {
        name: "Too big",
        budgetCapUsd: null,
        planner: { fileName: "big.pdf", bytes: 21 * 1024 * 1024, contentType: "application/pdf" },
      },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("Clerk webhooks", () => {
  function signed(body: unknown) {
    const payload = JSON.stringify(body);
    const id = `msg_${Date.now()}`;
    const ts = Math.floor(Date.now() / 1000).toString();
    const secret = Buffer.from(WEBHOOK_SECRET.slice("whsec_".length), "base64");
    const sig = createHmac("sha256", secret).update(`${id}.${ts}.${payload}`).digest("base64");
    return {
      payload,
      headers: {
        "content-type": "application/json",
        "svix-id": id,
        "svix-timestamp": ts,
        "svix-signature": `v1,${sig}`,
      },
    };
  }

  it("rejects an unsigned request", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/v1/webhooks/clerk",
      headers: { "content-type": "application/json" },
      payload: "{}",
    });
    expect(res.statusCode).toBe(400);
  });

  it("removes project access when a member leaves the organisation", async () => {
    const arun = await memberId("user_seed_arun");
    const projectId = await createWithPlanner("Webhook check", [arun]);
    const { payload, headers } = signed({
      type: "organizationMembership.deleted",
      object: "event",
      data: {
        organization: { id: SEED.clerkOrgId },
        public_user_data: { user_id: "user_seed_arun" },
        role: "org:member",
      },
    });
    const res = await app.inject({ method: "POST", url: "/v1/webhooks/clerk", headers, payload });
    expect(res.statusCode).toBe(204);
    const p = (
      await app.inject({ url: `/v1/projects/${projectId}`, headers: as("user_seed_kavin") })
    ).json<ProjectDetailDto>();
    expect(p.team.some((t) => t.id === arun)).toBe(false);
  });
});

describe("plan and Production Bible", () => {
  let projectId: string;

  beforeAll(async () => {
    projectId = await createWithPlanner("Bible check");
    // Simulate a finished intake: the recorded sample-planner output, written as the worker does.
    const { buildBible, enrichment, plannerDoc, validatePlan } = await import("@storyforge/bible");
    const read = async (f: string): Promise<unknown> =>
      JSON.parse(
        await readFile(new URL(`../../../packages/bible/fixtures/${f}`, import.meta.url), "utf8"),
      );
    const plan = plannerDoc.parse(await read("sample-planner.plan.json"));
    const report = validatePlan(plan);
    const files = buildBible(plan, enrichment.parse(await read("sample-planner.enrichment.json")), {
      acceptedExtras: report.suggestedExtras,
    });
    const { syncScenesAndShots, tables, withTenant, writeBibleFiles } =
      await import("@storyforge/db");
    const { eq } = await import("drizzle-orm");
    await withTenant(db.db, SEED.tenantId, async (tx) => {
      await writeBibleFiles(tx, { tenantId: SEED.tenantId, projectId, files, memberId: null });
      await syncScenesAndShots(tx, { tenantId: SEED.tenantId, projectId, files });
      await tx
        .update(tables.plan)
        .set({
          status: "parsed",
          parsedJson: plan,
          validationJson: { report },
          headerCounts: { scenes: 3, shots: 17, dialogueLines: 13, runtimeSeconds: 73 },
        })
        .where(eq(tables.plan.projectId, projectId));
    });
  });

  it("returns the validation report and every Bible file", async () => {
    const res = await app.inject({
      url: `/v1/projects/${projectId}/plan`,
      headers: as("user_seed_meera"),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{
      status: string;
      summary: { expressions: number; keyframes: number };
      bible: Record<string, unknown>;
      report: { ok: boolean };
    }>();
    expect(body).toMatchObject({
      status: "parsed",
      report: { ok: true },
      summary: { expressions: 14, keyframes: 19 },
    });
    expect(Object.keys(body.bible)).toHaveLength(31);
    const detail = (
      await app.inject({ url: `/v1/projects/${projectId}`, headers: as("user_seed_kavin") })
    ).json<ProjectDetailDto>();
    expect(detail).toMatchObject({
      currentStep: "plan",
      needsMyReview: true,
      summary: "3 scenes, 17 shots, 73 s",
    });
  });

  it("versions an edit and ignores an unchanged save", async () => {
    const plan = (
      await app.inject({ url: `/v1/projects/${projectId}/plan`, headers: as("user_seed_kavin") })
    ).json<{ bible: Record<string, { version: number; json: Record<string, unknown> }> }>();
    const theo = plan.bible["characters/theo"];
    expect(theo?.version).toBe(1);
    const edit = (json: unknown, user = "user_seed_kavin") =>
      app.inject({
        method: "PUT",
        url: `/v1/projects/${projectId}/bible/characters/theo`,
        headers: { ...as(user), ...idem() },
        payload: { json },
      });
    expect((await edit({ ...theo?.json, mustNot: ["Modern clothing"] })).json()).toEqual({
      version: 2,
      changed: true,
    });
    expect((await edit({ ...theo?.json, mustNot: ["Modern clothing"] })).json()).toEqual({
      version: 2,
      changed: false,
    });
    expect((await edit({ ...theo?.json, mustHave: "not a list" })).statusCode).toBe(422);
    expect((await edit(theo?.json, "user_seed_meera")).statusCode).toBe(403);
  });

  it("approves through the intake workflow signal", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/v1/projects/${projectId}/plan/approve`,
      headers: { ...as("user_seed_kavin"), ...idem() },
    });
    expect(res.statusCode).toBe(202);
    expect(signals.at(-1)).toMatchObject({
      workflowId: `intake-${projectId}`,
      name: "approvePlan",
    });
    const notOwner = await app.inject({
      method: "POST",
      url: `/v1/projects/${projectId}/plan/approve`,
      headers: { ...as("user_seed_meera"), ...idem() },
    });
    expect(notOwner.statusCode).toBe(403);
  });
});
