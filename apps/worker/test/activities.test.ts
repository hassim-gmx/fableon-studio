import type { Gateway } from "@storyforge/gateway";
import { readProjectEventsSince } from "@storyforge/server-kit";
import { Redis } from "ioredis";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createActivities } from "../src/activities";

const redis = new Redis(process.env.TEST_REDIS_URL ?? "redis://localhost:6379/14");
afterAll(async () => redis.quit());

const PROJECT = "0190f0a0-0000-7000-8000-0000000000a1";
const TENANT = "0190f0a0-0000-7000-8000-000000000001";

describe("activities", () => {
  it("hello publishes a realtime event for the project", async () => {
    await redis.flushdb();
    const acts = createActivities({ gateway: {} as Gateway, redis });
    await expect(
      acts.hello({ tenantId: TENANT, projectId: PROJECT, name: "Kavin", workflowId: "wf-1" }),
    ).resolves.toBe("Hello, Kavin");
    const events = await readProjectEventsSince(redis, PROJECT, "0-0");
    expect(events.map((e) => e.event)).toEqual([
      expect.objectContaining({
        type: "system.hello",
        message: "Hello, Kavin",
        workflowId: "wf-1",
      }),
    ]);
  });

  it("smokeImage makes one low-quality image call tagged SMOKE", async () => {
    const image = vi.fn().mockResolvedValue({
      imageKey: "k",
      width: 1024,
      height: 1024,
      usage: { costUsd: 0.011, cacheHit: false, requestHash: "h" },
    });
    const acts = createActivities({ gateway: { image } as unknown as Gateway, redis });
    const res = await acts.smokeImage({ tenantId: TENANT, projectId: null });
    expect(res).toMatchObject({ imageKey: "k", costUsd: 0.011 });
    expect(image).toHaveBeenCalledWith(
      expect.objectContaining({ shotId: "SMOKE", step: "smoke", quality: "low", refs: [] }),
    );
  });
});
