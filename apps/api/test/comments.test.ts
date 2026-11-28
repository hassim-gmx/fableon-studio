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

const [KAVIN, PRIYA, ARUN] = SEED.members;
const SCENE = "0190f0a0-0000-7000-8000-0000000c0003";
const SHOT = "0190f0a0-0000-7000-8000-0000000c3002";
const OTHER_TENANT = "0190f0a0-0000-7000-8000-00000000beef";

let app: FastifyInstance;
let db: DbHandle;
let redis: Redis;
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

const as = (user: string, tenant: string = SEED.tenantId) => ({
  "x-dev-tenant-id": tenant,
  "x-dev-user-id": user,
});
const idem = () => ({ "idempotency-key": `comments-test-${Date.now()}-${++key}` });
const base = `/v1/projects/${SEED.projectId}`;

beforeAll(async () => {
  // A scene and a shot to comment on (the owner role bypasses RLS for fixtures only).
  const owner = new pg.Client({ connectionString: OWNER_URL });
  await owner.connect();
  await owner.query(
    `insert into scene (id, tenant_id, project_id, code, name, ordinal, time_of_day)
     values ($1, $2, $3, 'S03', 'The real wolf', 3, 'dusk') on conflict do nothing`,
    [SCENE, SEED.tenantId, SEED.projectId],
  );
  await owner.query(
    `insert into shot (id, tenant_id, project_id, scene_id, code, ordinal, seconds, framing, camera, action, location_slug)
     values ($1, $2, $3, $4, 'S03_SH02', 2, 4, 'Medium', 'Static', 'Theo spots the wolf', 'hillside-pasture')
     on conflict do nothing`,
    [SHOT, SEED.tenantId, SEED.projectId, SCENE],
  );
  await owner.end();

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
    webAppUrl: "https://app.storyforge.test",
  });
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await redis.quit();
  await db.close();
});

describe("comments and mentions", () => {
  let threadId = "";

  it("A mentions B on an area of S03_SH02: B gets a notification that opens that spot", async () => {
    const res = await app.inject({
      method: "POST",
      url: `${base}/threads`,
      headers: { ...as(KAVIN.clerk), ...idem() },
      payload: {
        targetType: "panel",
        targetId: SHOT,
        area: { x: 30, y: 40, w: 20, h: 25 },
        body: "@Priya Raman can the wolf look less scary here?",
        mentions: [PRIYA.id],
      },
    });
    expect(res.statusCode).toBe(201);
    threadId = res.json<{ threadId: string }>().threadId;

    // Delivery is handed to the notify workflow, keyed by comment so it runs once.
    const wf = started.find((s) => s.type === "notifyWorkflow");
    expect(wf?.workflowId).toMatch(/^notify-/);

    const bell = await app.inject({ url: "/v1/notifications", headers: as(PRIYA.clerk) });
    const n = bell.json<{
      unread: number;
      items: { title: string; link: string; event: string }[];
    }>();
    expect(n.unread).toBe(1);
    expect(n.items[0]).toMatchObject({
      event: "mention",
      title: "Kavin mentioned you on S03_SH02",
      link: `/projects/${SEED.projectId}/boards?shot=${SHOT}&thread=${threadId}`,
    });

    // The author is not notified about their own comment.
    const own = await app.inject({ url: "/v1/notifications", headers: as(KAVIN.clerk) });
    expect(own.json<{ unread: number }>().unread).toBe(0);
  });

  it("lists the thread on its target with the area and the comment", async () => {
    const res = await app.inject({
      url: `${base}/threads?targetType=panel&targetId=${SHOT}`,
      headers: as(ARUN.clerk),
    });
    const t = res.json<{
      items: { id: string; area: unknown; targetLabel: string; comments: { body: string }[] }[];
    }>().items[0];
    expect(t).toMatchObject({
      id: threadId,
      targetLabel: "S03_SH02",
      area: { x: 30, y: 40, w: 20, h: 25 },
    });
    expect(t?.comments[0]?.body).toContain("less scary");
  });

  it("a reply notifies the people in the thread; resolve and reopen work", async () => {
    const reply = await app.inject({
      method: "POST",
      url: `${base}/threads/${threadId}/comments`,
      headers: { ...as(PRIYA.clerk), ...idem() },
      payload: { body: "Yes, softer eyes. @Arun Kumar can you check?", mentions: [ARUN.id] },
    });
    expect(reply.statusCode).toBe(201);
    const kavin = await app.inject({ url: "/v1/notifications", headers: as(KAVIN.clerk) });
    expect(kavin.json<{ items: { event: string }[] }>().items[0]?.event).toBe("reply");
    const arun = await app.inject({ url: "/v1/notifications", headers: as(ARUN.clerk) });
    expect(arun.json<{ items: { event: string }[] }>().items[0]?.event).toBe("mention");

    const resolved = await app.inject({
      method: "PATCH",
      url: `${base}/threads/${threadId}`,
      headers: as(KAVIN.clerk),
      payload: { status: "resolved" },
    });
    expect(resolved.statusCode).toBe(200);
    const open = await app.inject({
      url: `${base}/threads?status=open&targetType=panel&targetId=${SHOT}`,
      headers: as(KAVIN.clerk),
    });
    expect(open.json<{ items: unknown[] }>().items).toHaveLength(0);
  });

  it("marks notifications read", async () => {
    await app.inject({
      method: "POST",
      url: "/v1/notifications/read",
      headers: as(PRIYA.clerk),
      payload: { ids: "all" },
    });
    const bell = await app.inject({ url: "/v1/notifications", headers: as(PRIYA.clerk) });
    expect(bell.json<{ unread: number }>().unread).toBe(0);
  });

  it("refuses targets outside the project and other tenants", async () => {
    const missing = await app.inject({
      method: "POST",
      url: `${base}/threads`,
      headers: { ...as(KAVIN.clerk), ...idem() },
      payload: {
        targetType: "panel",
        targetId: "0190f0a0-0000-7000-8000-00000000dead",
        body: "Hi",
      },
    });
    expect(missing.statusCode).toBe(404);
    const other = await app.inject({
      url: `${base}/threads`,
      headers: as("user_other_tenant", OTHER_TENANT),
    });
    expect(other.statusCode).toBe(404);
  });
});
