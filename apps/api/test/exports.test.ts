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
let app: FastifyInstance;
let db: DbHandle;
let redis: Redis;
let owner: pg.Client;
let key = 0;
const started: { type: string; workflowId: string; args: unknown[] }[] = [];
const fakeTemporal = {
  workflow: {
    start: (type: string, opts: { workflowId: string; args: unknown[] }) => {
      started.push({ type, workflowId: opts.workflowId, args: opts.args });
      return Promise.resolve({});
    },
  },
} as unknown as TemporalClient;
const as = (user: string, role?: "admin" | "member") => ({
  "x-dev-tenant-id": SEED.tenantId,
  "x-dev-user-id": user,
  ...(role ? { "x-dev-role": role } : {}),
});
const idem = () => ({ "idempotency-key": `exp-test-${Date.now()}-${++key}` });
const base = `/v1/projects/${SEED.projectId}`;

beforeAll(async () => {
  owner = new pg.Client({ connectionString: OWNER_URL });
  await owner.connect();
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

describe("export and hand-off", () => {
  it("starts one export at a time through the export workflow", async () => {
    const res = await app.inject({
      method: "POST",
      url: `${base}/exports`,
      headers: { ...as(KAVIN.clerk), ...idem() },
      payload: { tracks: ["video"] },
    });
    expect(res.statusCode).toBe(202);
    const { exportId } = res.json<{ exportId: string }>();
    expect(started.at(-1)).toMatchObject({
      type: "exportWorkflow",
      workflowId: `export-${exportId}`,
    });
    expect(started.at(-1)?.args[0]).toMatchObject({ tracks: ["video"] });
    const again = await app.inject({
      method: "POST",
      url: `${base}/exports`,
      headers: { ...as(KAVIN.clerk), ...idem() },
      payload: {},
    });
    expect(again.statusCode).toBe(409);
    const list = await app.inject({ url: `${base}/exports`, headers: as(PRIYA.clerk) });
    expect(list.json<{ items: { id: string; status: string }[] }>().items[0]).toMatchObject({
      id: exportId,
      status: "queued",
    });
    // Sending needs a ready export.
    const send = await app.inject({
      method: "POST",
      url: `${base}/exports/${exportId}/send`,
      headers: { ...as(KAVIN.clerk), ...idem() },
      payload: { track: "video" },
    });
    expect(send.statusCode).toBe(409);
    await owner.query("update export set status = 'failed' where id = $1", [exportId]);
  });

  it("lets only organisation admins set a track webhook, https only", async () => {
    const member = await app.inject({
      method: "PUT",
      url: "/v1/tracks/voice",
      headers: as(PRIYA.clerk, "member"),
      payload: { url: "https://voice.example/hook" },
    });
    expect(member.statusCode).toBe(403);
    const http = await app.inject({
      method: "PUT",
      url: "/v1/tracks/voice",
      headers: as(KAVIN.clerk, "admin"),
      payload: { url: "http://voice.example/hook" },
    });
    expect(http.statusCode).toBe(400);
    const ok = await app.inject({
      method: "PUT",
      url: "/v1/tracks/voice",
      headers: as(KAVIN.clerk, "admin"),
      payload: { url: "https://voice.example/hook" },
    });
    expect(ok.statusCode).toBe(200);
  });

  it("cost report totals equal the ledger", async () => {
    await owner.query(
      `insert into usage_log (id, tenant_id, project_id, shot_id, step, model, cost_usd, cost_micros, lane, request_hash)
       values (gen_random_uuid(), $1, $2, 'PLAN', 'plan parse', 'gpt-6.2-sol', 0.030001, 30001, 'live', 'h1'),
              (gen_random_uuid(), $1, $2, 'LIBRARY:theo', 'library draft', 'gpt-image-2.6-sunburst', 0.040003, 40003, 'live', 'h2')`,
      [SEED.tenantId, SEED.projectId],
    );
    const res = await app.inject({ url: `${base}/costs`, headers: as(PRIYA.clerk) });
    const r = res.json<{ totalUsd: number; perShot: { totalUsd: number }[] }>();
    const ledger = await owner.query<{ total: string }>(
      "select coalesce(sum(cost_micros), 0) as total from usage_log where project_id = $1",
      [SEED.projectId],
    );
    const micros = Number(ledger.rows[0]?.total ?? 0);
    expect(r.totalUsd).toBeCloseTo(micros / 1_000_000, 4);
    if (r.perShot.length > 0)
      expect(r.perShot.reduce((n, s) => n + s.totalUsd, 0)).toBeCloseTo(micros / 1_000_000, 3);
  });
});
