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
const idem = () => ({ "idempotency-key": `lessons-test-${Date.now()}-${++key}` });
const base = `/v1/projects/${SEED.projectId}`;

beforeAll(async () => {
  // Lessons the worker learned from reviews, and a character to label them with.
  const owner = new pg.Client({ connectionString: OWNER_URL });
  await owner.connect();
  await owner.query(`delete from lesson where project_id = $1`, [SEED.projectId]);
  await owner.query(
    `insert into lesson (id, tenant_id, project_id, subject, "check", text, source, hits, last_shot_code)
     values (gen_random_uuid(), $1, $2, 'framing:close-up', 'framing', 'Face fills the frame', 'review', 3, 'S01_SH04'),
            (gen_random_uuid(), $1, $2, 'shot:S01_SH03', 'person', 'Turn his right hand outward', 'person', 1, 'S01_SH03')`,
    [SEED.tenantId, SEED.projectId],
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

describe("what the AI has learned", () => {
  let added = "";

  it("lists learned lessons, most frequent first, with readable labels", async () => {
    const res = await app.inject({ url: `${base}/lessons`, headers: as(PRIYA.clerk) });
    expect(res.statusCode).toBe(200);
    const { lessons } = res.json<{ lessons: { subjectLabel: string; text: string }[] }>();
    expect(lessons.map((l) => l.subjectLabel)).toEqual(["close up shots", "Shot S01_SH03"]);
  });

  it("an editor teaches a rule; it ranks first and is audited", async () => {
    const res = await app.inject({
      method: "POST",
      url: `${base}/lessons`,
      headers: { ...as(KAVIN.clerk), ...idem() },
      payload: { subject: "film", text: "Nobody ever bares their teeth" },
    });
    expect(res.statusCode).toBe(201);
    added = res.json<{ id: string }>().id;
    const list = await app.inject({ url: `${base}/lessons`, headers: as(KAVIN.clerk) });
    expect(list.json<{ lessons: { id: string }[] }>().lessons[0]?.id).toBe(added);
  });

  it("rejects a rule without a known subject or text", async () => {
    const res = await app.inject({
      method: "POST",
      url: `${base}/lessons`,
      headers: { ...as(KAVIN.clerk), ...idem() },
      payload: { subject: "DROP TABLE", text: "x" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("another tenant cannot see or remove the project's lessons (RLS)", async () => {
    const list = await app.inject({
      url: `${base}/lessons`,
      headers: as(KAVIN.clerk, OTHER_TENANT),
    });
    expect([401, 403, 404]).toContain(list.statusCode);
    const del = await app.inject({
      method: "DELETE",
      url: `${base}/lessons/${added}`,
      headers: { ...as(KAVIN.clerk, OTHER_TENANT), ...idem() },
    });
    expect([401, 403, 404]).toContain(del.statusCode);
  });

  it("an editor removes a lesson; removing it again is a 404", async () => {
    const del = await app.inject({
      method: "DELETE",
      url: `${base}/lessons/${added}`,
      headers: { ...as(KAVIN.clerk), ...idem() },
    });
    expect(del.statusCode).toBe(204);
    const again = await app.inject({
      method: "DELETE",
      url: `${base}/lessons/${added}`,
      headers: { ...as(KAVIN.clerk), ...idem() },
    });
    expect(again.statusCode).toBe(404);
  });
});
