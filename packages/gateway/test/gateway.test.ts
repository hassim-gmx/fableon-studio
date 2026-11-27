import type { UsageRow } from "@storyforge/shared";
import type { Redis } from "ioredis";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { BudgetGuard } from "../src/budget";
import { RedisResultCache } from "../src/cache";
import {
  BudgetExceededError,
  InvalidOutputError,
  NeedsHumanError,
  NotConfiguredError,
  ProviderCallError,
} from "../src/errors";
import { createGateway, type Gateway } from "../src/gateway";
import { Pricing } from "../src/pricing";
import type { ChatRequest, ImageRequest, OpenAiProvider } from "../src/providers/openai";
import { RateLimiter } from "../src/rate-limit";
import { fakePng, freshRedis, MemoryStore } from "./helpers";

const TENANT = "0190f0a0-0000-7000-8000-000000000001";
const PROJECT = "0190f0a0-0000-7000-8000-0000000000a1";

class FakeOpenAi implements OpenAiProvider {
  chats: ChatRequest[] = [];
  images: ImageRequest[] = [];
  chatReplies: (string | Error)[] = [];
  chat(req: ChatRequest) {
    this.chats.push(req);
    const next = this.chatReplies.shift() ?? JSON.stringify({ ok: true });
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve({
      text: next,
      finishReason: "stop",
      usage: { inputTokens: 1000, cachedInputTokens: 0, outputTokens: 500 },
    });
  }
  image(req: ImageRequest) {
    this.images.push(req);
    return Promise.resolve({
      bytes: fakePng(),
      usage: { textInputTokens: 1200, imageInputTokens: 0, outputTokens: 1800 },
    });
  }
  listModels() {
    return Promise.resolve(["gpt-6.2-sol"]);
  }
  submitBatch(): Promise<never> {
    return Promise.reject(new Error("not used"));
  }
  getBatch(): Promise<never> {
    return Promise.reject(new Error("not used"));
  }
  cancelBatch(): Promise<never> {
    return Promise.reject(new Error("not used"));
  }
}

let redis: Redis;
let rows: UsageRow[];
let openai: FakeOpenAi;
let store: MemoryStore;
let gw: Gateway;

function build(globalCapUsd = 50): Gateway {
  return createGateway({
    config: {
      textModel: "gpt-6.2-sol",
      imageModel: "gpt-image-2.6-sunburst",
      scorerName: "modal-scorer",
      maxAutomaticAttempts: 2,
      globalCapUsd,
      keyId: "test",
      transientPolicy: { maxRetries: 3, baseDelayMs: 1, maxDelayMs: 5 },
    },
    pricing: new Pricing(),
    budget: new BudgetGuard(
      redis,
      { settledMicros: () => Promise.resolve(0) },
      { hardStopPct: 90, warnPct: 70 },
    ),
    rateLimiter: new RateLimiter(redis),
    cache: new RedisResultCache(redis),
    ledger: {
      record: (r) => {
        rows.push(r);
        return Promise.resolve();
      },
    },
    store,
    openai,
    scorer: null,
  });
}

beforeEach(async () => {
  redis = await freshRedis();
  rows = [];
  openai = new FakeOpenAi();
  store = new MemoryStore();
  gw = build();
});
afterAll(async () => redis.quit());

const ctx = {
  tenantId: TENANT,
  projectId: PROJECT,
  shotId: "PLAN",
  step: "plan parse",
  lane: "live" as const,
};
const schema = z.object({ ok: z.boolean() });

describe("gateway: text", () => {
  it("calls the model once, validates, and writes exactly one usage row", async () => {
    const res = await gw.text({
      ...ctx,
      messages: [{ role: "user", content: "hi" }],
      schema,
      schemaName: "ok",
    });
    expect(res.json).toEqual({ ok: true });
    expect(openai.chats).toHaveLength(1);
    expect(openai.chats[0]?.jsonSchema).toMatchObject({ additionalProperties: false });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      shotId: "PLAN",
      step: "plan parse",
      model: "gpt-6.2-sol",
      inputTokens: 1000,
      outputTokens: 500,
      costUsd: 0.00625,
      cacheHit: false,
      attempt: 1,
    });
  });

  it("serves identical input from cache at zero cost, still logging one row", async () => {
    const input = {
      ...ctx,
      messages: [{ role: "user" as const, content: "same" }],
      schema,
      schemaName: "ok",
    };
    await gw.text(input);
    const again = await gw.text(input);
    expect(openai.chats).toHaveLength(1);
    expect(again.usage).toMatchObject({ cacheHit: true, costUsd: 0 });
    expect(rows.map((r) => [r.cacheHit, r.costUsd])).toEqual([
      [false, 0.00625],
      [true, 0],
    ]);
  });

  it("a different variant bypasses the cache", async () => {
    const input = {
      ...ctx,
      messages: [{ role: "user" as const, content: "same" }],
      schema,
      schemaName: "ok",
    };
    await gw.text(input);
    await gw.text({ ...input, variant: 1 });
    expect(openai.chats).toHaveLength(2);
  });

  it("bills and logs an invalid output, then raises InvalidOutputError (counts as an attempt)", async () => {
    openai.chatReplies.push(JSON.stringify({ ok: "yes" }));
    await expect(
      gw.text({ ...ctx, messages: [{ role: "user", content: "x" }], schema, schemaName: "ok" }),
    ).rejects.toBeInstanceOf(InvalidOutputError);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.costUsd).toBeGreaterThan(0);
  });

  it("refuses a third automatic attempt before spending anything", async () => {
    await expect(
      gw.text({
        ...ctx,
        attempt: 3,
        messages: [{ role: "user", content: "x" }],
        schema,
        schemaName: "ok",
      }),
    ).rejects.toBeInstanceOf(NeedsHumanError);
    expect(openai.chats).toHaveLength(0);
    expect(rows).toHaveLength(0);
  });

  it("retries a 429 without counting it as an attempt", async () => {
    openai.chatReplies.push(new ProviderCallError("429", "rate_limited", 429));
    const res = await gw.text({
      ...ctx,
      messages: [{ role: "user", content: "x" }],
      schema,
      schemaName: "ok",
    });
    expect(res.json).toEqual({ ok: true });
    expect(openai.chats).toHaveLength(2);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.attempt).toBe(1);
  });

  it("stops at the budget hard stop without calling the model", async () => {
    gw = build(0.001);
    await expect(
      gw.text({ ...ctx, messages: [{ role: "user", content: "x" }], schema, schemaName: "ok" }),
    ).rejects.toBeInstanceOf(BudgetExceededError);
    expect(openai.chats).toHaveLength(0);
    expect(rows).toHaveLength(0);
  });

  it("rejects an invalid shot tag", async () => {
    await expect(
      gw.text({
        ...ctx,
        shotId: "whatever",
        messages: [{ role: "user", content: "x" }],
        schema,
        schemaName: "ok",
      }),
    ).rejects.toThrow();
  });

  it("refuses the overnight lane for single calls until Phase 6", async () => {
    await expect(
      gw.text({
        ...ctx,
        lane: "overnight",
        messages: [{ role: "user", content: "x" }],
        schema,
        schemaName: "ok",
      }),
    ).rejects.toBeInstanceOf(NotConfiguredError);
  });
});

describe("gateway: vision", () => {
  it("attaches stored images to the last user message", async () => {
    await store.put("tenants/t/images/a.png", fakePng());
    await gw.vision({
      ...ctx,
      shotId: "S03_SH02",
      step: "panel review",
      messages: [
        { role: "system", content: "judge" },
        { role: "user", content: "check" },
      ],
      images: [{ key: "tenants/t/images/a.png" }],
      schema,
      schemaName: "ok",
    });
    const sent = openai.chats[0]?.messages[1];
    expect(Array.isArray(sent?.content)).toBe(true);
    expect(JSON.stringify(sent?.content)).toContain("data:image/png;base64,");
    expect(rows[0]?.shotId).toBe("S03_SH02");
  });
});

describe("gateway: image", () => {
  it("stores the PNG under a content-addressed key and logs one image row", async () => {
    await store.put("tenants/t/refs/theo.png", fakePng(1024, 1536));
    const res = await gw.image({
      ...ctx,
      shotId: "SMOKE",
      step: "smoke",
      promptSpec: { prompt: "a test" },
      refs: [{ key: "tenants/t/refs/theo.png", role: "cast" }],
      quality: "low",
      size: "1536x1024",
    });
    expect(res.imageKey).toMatch(new RegExp(`^tenants/${TENANT}/images/[a-f0-9]{64}\\.png$`));
    expect(res).toMatchObject({ width: 1536, height: 1024 });
    expect(store.objects.has(res.imageKey)).toBe(true);
    expect(openai.images[0]?.refs).toHaveLength(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      shotId: "SMOKE",
      images: 1,
      quality: "low",
      inputTokens: 1200,
      outputTokens: 1800,
    });
    // 1200 x $5/M + 1800 x $32/M = 6000 + 57600 micros
    expect(rows[0]?.costUsd).toBeCloseTo(0.0636, 6);
  });

  it("returns the cached image on a repeat with zero cost", async () => {
    const input = {
      ...ctx,
      shotId: "SMOKE",
      step: "smoke",
      promptSpec: { prompt: "a test" },
      refs: [],
      quality: "low" as const,
      size: "1536x1024",
    };
    const a = await gw.image(input);
    const b = await gw.image(input);
    expect(b.imageKey).toBe(a.imageKey);
    expect(openai.images).toHaveLength(1);
    expect(b.usage.cacheHit).toBe(true);
  });
});

describe("gateway: score", () => {
  it("explains that the scorer is not configured", async () => {
    await expect(
      gw.score({
        ...ctx,
        shotId: "S01_SH01",
        step: "identity score",
        image: { key: "k" },
        refs: [],
      }),
    ).rejects.toBeInstanceOf(NotConfiguredError);
  });
});
