import { createDb, type DbHandle, SEED } from "@storyforge/db";
import { ObjectStore } from "@storyforge/server-kit";
import type { Client as TemporalClient } from "@temporalio/client";
import type { FastifyInstance } from "fastify";
import { Redis } from "ioredis";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { devAuthenticator } from "../src/auth";
import { Directory } from "../src/services/directory";
import { APP_URL, OWNER_URL, REDIS_URL } from "./urls";

const [KAVIN, PRIYA] = SEED.members;
const SCENE = "0190f0a0-0000-7000-8000-0000000c0009";

let app: FastifyInstance;
let db: DbHandle;
let redis: Redis;
let owner: pg.Client;
let key = 0;
const started: { type: string; workflowId: string; args: unknown[] }[] = [];
const signals: { workflowId: string; name: string }[] = [];
const fakeTemporal = {
  workflow: {
    start: (type: string, opts: { workflowId: string; args: unknown[] }) => {
      started.push({ type, workflowId: opts.workflowId, args: opts.args });
      return Promise.resolve({});
    },
    getHandle: (workflowId: string) => ({
      signal: (name: string) => {
        signals.push({ workflowId, name });
        return Promise.resolve();
      },
    }),
  },
} as unknown as TemporalClient;

const as = (user: string) => ({ "x-dev-tenant-id": SEED.tenantId, "x-dev-user-id": user });
const idem = () => ({ "idempotency-key": `runs-test-${Date.now()}-${++key}` });
const base = `/v1/projects/${SEED.projectId}`;
const body = {
  sceneCodes: ["S09"],
  endFrames: true,
  quality: "medium",
  retries: 1,
  lane: "live",
  flow: "scene",
  budgetCapUsd: 8,
  pauseAfterNeedsHuman: 3,
};

beforeAll(async () => {
  owner = new pg.Client({ connectionString: OWNER_URL });
  await owner.connect();
  await owner.query(
    `insert into scene (id, tenant_id, project_id, code, name, ordinal, time_of_day, board_status)
     values ($1, $2, $3, 'S09', 'Test scene', 9, 'dusk', 'awaiting_approval') on conflict do nothing`,
    [SCENE, SEED.tenantId, SEED.projectId],
  );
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
    queuePrefix: "test",
    corsOrigins: ["http://localhost:3000"],
    logLevel: "silent",
  });
  await app.ready();
});

afterAll(async () => {
  await owner.end();
  await app.close();
  await redis.quit();
  await db.close();
});

describe("keyframe run", () => {
  it("pre-flight blocks until the chosen boards are approved", async () => {
    const res = await app.inject({ url: `${base}/preflight?scenes=S09`, headers: as(KAVIN.clerk) });
    expect(res.json()).toMatchObject({ ready: false, blocker: "Approve the S09 board first." });
    const start = await app.inject({
      method: "POST",
      url: `${base}/runs`,
      headers: { ...as(KAVIN.clerk), ...idem() },
      payload: body,
    });
    expect(start.statusCode).toBe(409);
  });

  it("refuses the overnight lane for now", async () => {
    const res = await app.inject({
      method: "POST",
      url: `${base}/runs`,
      headers: { ...as(KAVIN.clerk), ...idem() },
      payload: { ...body, lane: "overnight" },
    });
    expect(res.statusCode).toBe(409);
  });

  it("starts one run with the chosen options, and only one at a time", async () => {
    await owner.query(`update scene set board_status = 'approved' where id = $1`, [SCENE]);
    const res = await app.inject({
      method: "POST",
      url: `${base}/runs`,
      headers: { ...as(KAVIN.clerk), ...idem() },
      payload: body,
    });
    expect(res.statusCode).toBe(202);
    const { runId } = res.json<{ runId: string }>();
    const wf = started.find((s) => s.type === "keyframeRunWorkflow");
    expect(wf?.workflowId).toBe(`keyframe-run-${runId}`);
    expect(wf?.args[0]).toMatchObject({ flow: "scene", retries: 1, pauseAfterNeedsHuman: 3 });

    const again = await app.inject({
      method: "POST",
      url: `${base}/runs`,
      headers: { ...as(KAVIN.clerk), ...idem() },
      payload: body,
    });
    expect(again.statusCode).toBe(409);

    const latest = await app.inject({ url: `${base}/runs/latest`, headers: as(PRIYA.clerk) });
    expect(latest.json()).toMatchObject({ run: { id: runId, status: "scheduled", flow: "scene" } });

    // Continue only works at a gate; cancel works while it runs.
    const cont = await app.inject({
      method: "POST",
      url: `${base}/runs/${runId}/continue`,
      headers: { ...as(KAVIN.clerk), ...idem() },
    });
    expect(cont.statusCode).toBe(409);
    const cancel = await app.inject({
      method: "POST",
      url: `${base}/runs/${runId}/cancel`,
      headers: { ...as(KAVIN.clerk), ...idem() },
    });
    expect(cancel.statusCode).toBe(202);
    expect(signals.at(-1)).toMatchObject({ name: "cancelRun" });
  });
});
