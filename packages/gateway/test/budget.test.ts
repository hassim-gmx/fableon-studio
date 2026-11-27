import type { Redis } from "ioredis";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { BudgetGuard, type BudgetScope } from "../src/budget";
import { BudgetExceededError } from "../src/errors";
import { freshRedis } from "./helpers";

let redis: Redis;
const settled = new Map<string, number>();
const source = { settledMicros: (k: string) => Promise.resolve(settled.get(k) ?? 0) };

beforeEach(async () => {
  redis = await freshRedis();
  settled.clear();
});
afterAll(async () => redis.quit());

const guard = (now = Date.now) =>
  new BudgetGuard(redis, source, { hardStopPct: 90, warnPct: 70, reservationTtlMs: 60_000, now });
const cap = (usd: number): number => usd * 1_000_000;

describe("budget guard", () => {
  it("hydrates spent from the ledger and reserves within the cap", async () => {
    settled.set("global", cap(10));
    const g = guard();
    const r = await g.reserve("r1", [{ key: "global", capMicros: cap(50) }], cap(1));
    expect(r.warnings).toEqual([]);
    expect(await g.committedMicros("global")).toEqual({ spent: cap(10), reserved: cap(1) });
  });

  it("stops at 90% of the cap before spending", async () => {
    settled.set("global", cap(44.5));
    await expect(
      guard().reserve("r1", [{ key: "global", capMicros: cap(50) }], cap(1)),
    ).rejects.toBeInstanceOf(BudgetExceededError);
  });

  it("warns at 70% of the cap", async () => {
    settled.set("project:t:p", cap(34));
    const r = await guard().reserve(
      "r1",
      [
        { key: "global", capMicros: cap(50) },
        { key: "project:t:p", capMicros: cap(50) },
      ],
      cap(1.5),
    );
    expect(r.warnings).toEqual(["project:t:p"]);
  });

  it("checks every scope: one scope over its cap denies the whole call", async () => {
    settled.set("run:t:r", cap(7.9));
    const scopes: BudgetScope[] = [
      { key: "global", capMicros: cap(50) },
      { key: "run:t:r", capMicros: cap(8) },
    ];
    await expect(guard().reserve("r1", scopes, cap(0.25))).rejects.toMatchObject({
      scope: "run:t:r",
    });
    expect(await guard().committedMicros("global")).toEqual({ spent: 0, reserved: 0 });
  });

  it("never overspends under 50 concurrent reservations", async () => {
    const g = guard();
    const scopes = [{ key: "global", capMicros: cap(10) }];
    const results = await Promise.allSettled(
      Array.from({ length: 50 }, (_, i) => g.reserve(`c${i}`, scopes, cap(0.25))),
    );
    const ok = results.filter((r) => r.status === "fulfilled").length;
    // Hard stop at 90% of $10 = $9, at $0.25 each = 36 reservations exactly.
    expect(ok).toBe(36);
    const { reserved } = await g.committedMicros("global");
    expect(reserved).toBe(cap(9));
  });

  it("settles the actual cost and releases the reservation", async () => {
    const g = guard();
    const r = await g.reserve("r1", [{ key: "global", capMicros: cap(50) }], cap(0.25));
    await g.settle(r, cap(0.1));
    expect(await g.committedMicros("global")).toEqual({ spent: cap(0.1), reserved: 0 });
    await g.settle(r, cap(0.1));
    expect(await g.committedMicros("global")).toEqual({ spent: cap(0.1), reserved: 0 });
  });

  it("returns reserved money when a call never happens", async () => {
    const g = guard();
    const r = await g.reserve("r1", [{ key: "global", capMicros: cap(50) }], cap(0.25));
    await g.release(r);
    expect(await g.committedMicros("global")).toEqual({ spent: 0, reserved: 0 });
  });

  it("sweeps reservations left behind by a crashed worker", async () => {
    let t = 1_000_000;
    const g = guard(() => t);
    await g.reserve("leaked", [{ key: "global", capMicros: cap(50) }], cap(5));
    t += 120_000;
    await g.reserve("next", [{ key: "global", capMicros: cap(50) }], cap(1));
    expect((await g.committedMicros("global")).reserved).toBe(cap(1));
  });
});
