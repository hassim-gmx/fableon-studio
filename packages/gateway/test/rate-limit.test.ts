import type { Redis } from "ioredis";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ProviderUnavailableError } from "../src/errors";
import { bucketsFor, RateLimiter } from "../src/rate-limit";
import { freshRedis } from "./helpers";

let redis: Redis;
beforeEach(async () => {
  redis = await freshRedis();
});
afterAll(async () => redis.quit());

describe("rate limiter", () => {
  it("allows a burst up to capacity, then asks the caller to wait", async () => {
    const t = 5_000_000;
    const rl = new RateLimiter(redis, { now: () => t });
    const b = [{ key: "m", capacity: 3, perMinute: 60 }];
    expect(await rl.tryTake(b)).toBe(0);
    expect(await rl.tryTake(b)).toBe(0);
    expect(await rl.tryTake(b)).toBe(0);
    const wait = await rl.tryTake(b);
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(1000);
  });

  it("refills over time", async () => {
    let t = 5_000_000;
    const rl = new RateLimiter(redis, { now: () => t });
    const b = [{ key: "m", capacity: 1, perMinute: 60 }];
    expect(await rl.tryTake(b)).toBe(0);
    expect(await rl.tryTake(b)).toBeGreaterThan(0);
    t += 1000;
    expect(await rl.tryTake(b)).toBe(0);
  });

  it("caps one tenant at its fair share while others still get through", async () => {
    const t = 5_000_000;
    const rl = new RateLimiter(redis, { now: () => t });
    const a = bucketsFor("img", "k", "tenant-a", 60, 50);
    const b = bucketsFor("img", "k", "tenant-b", 60, 50);
    let aOk = 0;
    for (let i = 0; i < 20; i++) if ((await rl.tryTake(a)) === 0) aOk++;
    expect(aOk).toBe(5);
    expect(await rl.tryTake(b)).toBe(0);
  });

  it("takes from every bucket or from none", async () => {
    const t = 5_000_000;
    const rl = new RateLimiter(redis, { now: () => t });
    await rl.tryTake([{ key: "small", capacity: 1, perMinute: 1 }]);
    expect(
      await rl.tryTake([
        { key: "big", capacity: 5, perMinute: 60 },
        { key: "small", capacity: 1, perMinute: 1 },
      ]),
    ).toBeGreaterThan(0);
    const left = await redis.hget("{sf-rl}:big", "t");
    expect(left).toBeNull();
  });

  it("gives up after the maximum wait", async () => {
    const rl = new RateLimiter(redis, { maxWaitMs: 50, sleep: () => Promise.resolve() });
    const b = [{ key: "slow", capacity: 1, perMinute: 1 }];
    await rl.acquire(b);
    await expect(rl.acquire(b)).rejects.toBeInstanceOf(ProviderUnavailableError);
  });
});
