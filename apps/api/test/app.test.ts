import { createDb, type DbHandle, SEED } from "@storyforge/db";
import { ObjectStore, publishProjectEvent } from "@storyforge/server-kit";
import type { Client as TemporalClient } from "@temporalio/client";
import type { FastifyInstance } from "fastify";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { devAuthenticator } from "../src/auth";
import { Directory } from "../src/services/directory";
import { APP_URL, REDIS_URL } from "./urls";

let app: FastifyInstance;
let db: DbHandle;
let redis: Redis;
let base: string;
const started: { workflowId: string; args: unknown[] }[] = [];

const fakeTemporal = {
  workflow: {
    start: (_wf: string, opts: { workflowId: string; args: unknown[] }) => {
      started.push({ workflowId: opts.workflowId, args: opts.args });
      return Promise.resolve({ workflowId: opts.workflowId });
    },
  },
  workflowService: { getSystemInfo: () => Promise.resolve({}) },
} as unknown as TemporalClient;

const OTHER_TENANT = "0190f0a0-0000-7000-8000-00000000ffff";
const dev = (tenant: string = SEED.tenantId) => ({
  "x-dev-tenant-id": tenant,
  "x-dev-user-id": "user_seed_kavin",
});

beforeAll(async () => {
  db = createDb(APP_URL, { max: 4 });
  redis = new Redis(REDIS_URL);
  await redis.flushdb();
  app = await buildApp({
    db: db.db,
    redis,
    redisSub: new Redis(REDIS_URL),
    temporal: () => Promise.resolve(fakeTemporal),
    auth: devAuthenticator(new Directory(db.db, null)),
    directory: new Directory(db.db, null),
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
  base = await app.listen({ port: 0, host: "127.0.0.1" });
});

afterAll(async () => {
  await app.close();
  await redis.quit();
  await db.close();
});

describe("health", () => {
  it("reports liveness and readiness of Postgres, Redis and Temporal", async () => {
    expect((await app.inject({ url: "/healthz" })).json()).toEqual({ ok: true });
    const ready = await app.inject({ url: "/readyz" });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toMatchObject({
      ok: true,
      checks: { postgres: true, redis: true, temporal: true },
    });
  });

  it("echoes a request ID for tracing", async () => {
    const res = await app.inject({ url: "/healthz", headers: { "x-request-id": "trace-abc-123" } });
    expect(res.headers["x-request-id"]).toBe("trace-abc-123");
  });
});

describe("auth and tenancy", () => {
  it("returns problem+json 401 without credentials", async () => {
    const res = await app.inject({ url: `/v1/projects/${SEED.projectId}/events` });
    expect(res.statusCode).toBe(401);
    expect(res.headers["content-type"]).toContain("application/problem+json");
    expect(res.json()).toMatchObject({ status: 401, title: "Unauthorised" });
  });

  it("hides projects of another tenant behind a 404", async () => {
    const res = await app.inject({
      url: `/v1/projects/${SEED.projectId}/events`,
      headers: dev(OTHER_TENANT),
    });
    expect(res.statusCode).toBe(404);
  });

  it("validates path parameters", async () => {
    const res = await app.inject({ url: "/v1/projects/not-a-uuid/events", headers: dev() });
    expect(res.statusCode).toBe(400);
  });
});

describe("hello workflow endpoint", () => {
  const url = `/v1/projects/${SEED.projectId}/hello`;

  it("requires an Idempotency-Key", async () => {
    const res = await app.inject({
      method: "POST",
      url,
      headers: dev(),
      payload: { name: "Kavin" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("starts the workflow once and replays the response for repeats", async () => {
    const headers = { ...dev(), "idempotency-key": "hello-key-0001" };
    const first = await app.inject({ method: "POST", url, headers, payload: { name: "Kavin" } });
    const second = await app.inject({ method: "POST", url, headers, payload: { name: "Kavin" } });
    expect(first.statusCode).toBe(202);
    expect(second.statusCode).toBe(202);
    expect(second.json()).toEqual(first.json());
    expect(started).toHaveLength(1);
    expect(started[0]?.args[0]).toMatchObject({
      tenantId: SEED.tenantId,
      projectId: SEED.projectId,
      name: "Kavin",
      queuePrefix: "test",
    });
  });

  it("rejects the same key with a different body", async () => {
    const res = await app.inject({
      method: "POST",
      url,
      headers: { ...dev(), "idempotency-key": "hello-key-0001" },
      payload: { name: "Someone else" },
    });
    expect(res.statusCode).toBe(422);
  });
});

/** Read SSE frames from a streaming fetch until `count` events arrive. */
async function readEvents(
  res: Response,
  count: number,
): Promise<{ id: string; event: string; data: unknown }[]> {
  if (!res.body) throw new Error("no response body");
  const reader: ReadableStreamDefaultReader<Uint8Array> =
    res.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
  const decoder = new TextDecoder();
  let buf = "";
  const out: { id: string; event: string; data: unknown }[] = [];
  while (out.length < count) {
    const chunk = await reader.read();
    if (chunk.done) break;
    const value = chunk.value;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const frame = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const fields = Object.fromEntries(
        frame
          .split("\n")
          .filter((l) => /^(id|event|data):/.test(l))
          .map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 2)]),
      );
      // Presence updates share the stream; these tests look at domain events only.
      if (fields.data && fields.event !== "presence.updated")
        out.push({ id: fields.id ?? "", event: fields.event ?? "", data: JSON.parse(fields.data) });
    }
  }
  await reader.cancel();
  return out;
}

describe("SSE", () => {
  const event = (message: string) => ({
    type: "system.hello" as const,
    projectId: SEED.projectId,
    at: new Date().toISOString(),
    message,
    workflowId: "wf",
  });

  it("streams live events for the project and replays missed ones after a reconnect", async () => {
    const controller = new AbortController();
    const res = await fetch(`${base}/v1/projects/${SEED.projectId}/events`, {
      headers: dev(),
      signal: controller.signal,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const pending = readEvents(res, 2);
    await new Promise((r) => setTimeout(r, 100));
    await publishProjectEvent(redis, event("one"));
    await publishProjectEvent(redis, event("two"));
    const live = await pending;
    expect(live.map((e) => (e.data as { message: string }).message)).toEqual(["one", "two"]);
    controller.abort();

    // Published while disconnected, then replayed from the stream on reconnect.
    await publishProjectEvent(redis, event("three"));
    const again = await fetch(`${base}/v1/projects/${SEED.projectId}/events`, {
      headers: { ...dev(), "last-event-id": live[1]?.id ?? "" },
    });
    const replayed = await readEvents(again, 1);
    expect(replayed.map((e) => (e.data as { message: string }).message)).toEqual(["three"]);
  });
});
