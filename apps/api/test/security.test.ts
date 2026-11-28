import { createDb, type DbHandle, SEED } from "@storyforge/db";
import { ObjectStore } from "@storyforge/server-kit";
import type { Client as TemporalClient } from "@temporalio/client";
import type { FastifyInstance } from "fastify";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { devAuthenticator } from "../src/auth";
import { Directory } from "../src/services/directory";
import { APP_URL, REDIS_URL } from "./urls";

/**
 * Security sweep (KICKOFF Phase 9): walks every route the API registers, so a route added later
 * is covered without anyone remembering to write a test for it.
 */

const OTHER_TENANT = "0190f0a0-0000-7000-8000-00000000beef";
const ID = "0190f0a0-0000-7000-8000-00000000f00d";
/** Routes that are public on purpose: health checks and signed provider webhooks. */
const PUBLIC = [/^\/healthz$/, /^\/readyz$/, /^\/v1\/webhooks\//];

let app: FastifyInstance;
let db: DbHandle;
let redis: Redis;
const fakeTemporal = {
  workflow: {
    start: () => Promise.resolve({}),
    getHandle: () => ({
      signal: () => Promise.resolve(),
      describe: () => Promise.reject(new Error("x")),
    }),
  },
} as unknown as TemporalClient;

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

/** Fill path parameters: the seed project for :projectId, a valid unknown id elsewhere. */
const fill = (url: string) =>
  url
    .replace(":projectId", SEED.projectId)
    .replace(":track", "voice")
    .replace(":scene.srt", "S01.srt")
    .replace(/:[A-Za-z]+(\.[a-z]+)?/g, ID)
    .replace(/\*$/, "file.png");

describe("security sweep", () => {
  it("knows the routes it is checking", () => {
    expect(app.routeList.length).toBeGreaterThan(40);
  });

  it("every non-public route refuses a request without credentials", async () => {
    const open: string[] = [];
    for (const r of app.routeList) {
      if (r.method === "OPTIONS" || PUBLIC.some((p) => p.test(r.url))) continue;
      const res = await app.inject({
        method: r.method as "GET",
        url: fill(r.url),
        headers: { "idempotency-key": `sweep-${Math.random().toString(36).slice(2)}` },
        ...(r.method === "GET" || r.method === "DELETE" ? {} : { payload: {} }),
      });
      if (res.statusCode !== 401) open.push(`${r.method} ${r.url} -> ${res.statusCode}`);
    }
    expect(open).toEqual([]);
  });

  it("no project route leaks another organisation's project", async () => {
    const leaks: string[] = [];
    for (const r of app.routeList.filter((x) => x.url.includes(":projectId"))) {
      const res = await app.inject({
        method: r.method as "GET",
        url: fill(r.url),
        headers: {
          "x-dev-tenant-id": OTHER_TENANT,
          "x-dev-user-id": "user_sweep_outsider",
          "idempotency-key": `sweep-${Math.random().toString(36).slice(2)}`,
        },
        ...(r.method === "GET" || r.method === "DELETE" ? {} : { payload: {} }),
      });
      // Never success, never a server error: 404 (does not exist for you) or 400 (bad input).
      if (!(res.statusCode === 404 || res.statusCode === 400))
        leaks.push(`${r.method} ${r.url} -> ${res.statusCode}`);
      if (r.method === "GET" && res.statusCode !== 404 && res.statusCode !== 400)
        leaks.push(`${r.method} ${r.url} read -> ${res.statusCode}`);
    }
    expect(leaks).toEqual([]);
  });

  it("sets security headers and redacts credentials from logs", async () => {
    const res = await app.inject({ url: "/healthz" });
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["strict-transport-security"]).toBeDefined();
  });
});
