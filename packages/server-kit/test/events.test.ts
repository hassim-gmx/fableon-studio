import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { projectChannel, publishProjectEvent, readProjectEventsSince } from "../src/events";

const redis = new Redis(process.env.TEST_KIT_REDIS_URL ?? "redis://localhost:6379/12");
const sub = new Redis(process.env.TEST_KIT_REDIS_URL ?? "redis://localhost:6379/12");
const P = "0190f0a0-0000-7000-8000-0000000000a1";
const ev = (message: string) => ({
  type: "system.hello" as const,
  projectId: P,
  at: new Date().toISOString(),
  message,
  workflowId: "w",
});

beforeAll(async () => {
  await redis.flushdb();
});
afterAll(async () => {
  await redis.quit();
  await sub.quit();
});

describe("project events", () => {
  it("publishes live and keeps a replayable stream", async () => {
    const received: string[] = [];
    await sub.subscribe(projectChannel(P));
    sub.on("message", (_c: string, m: string) => received.push(m));
    const id1 = await publishProjectEvent(redis, ev("a"));
    await publishProjectEvent(redis, ev("b"));
    await new Promise((r) => setTimeout(r, 50));
    expect(received).toHaveLength(2);
    const after = await readProjectEventsSince(redis, P, id1);
    expect(after.map((e) => e.event.type === "system.hello" && e.event.message)).toEqual(["b"]);
  });

  it("rejects events that do not match the schema", async () => {
    await expect(publishProjectEvent(redis, { ...ev("x"), projectId: "nope" })).rejects.toThrow();
  });

  it("ignores malformed Last-Event-ID values", async () => {
    expect(await readProjectEventsSince(redis, P, "garbage")).toEqual([]);
  });
});
