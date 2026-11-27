import type { Redis } from "ioredis";
import { z } from "zod";

/**
 * Content-addressed result cache. The key is a hash of everything that decides the output
 * (tenant, model, prompt spec, reference versions, quality, size, variant). Same hash, same
 * result, zero cost. Only validated outputs are stored.
 */
export const cacheEntry = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("json"), json: z.unknown(), model: z.string() }),
  z.object({
    kind: z.literal("image"),
    imageKey: z.string(),
    model: z.string(),
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
  }),
  z.object({
    kind: z.literal("score"),
    identity: z.number(),
    quality: z.number(),
    model: z.string(),
  }),
]);
export type CacheEntry = z.infer<typeof cacheEntry>;

export interface ResultCache {
  get(tenantId: string, requestHash: string): Promise<CacheEntry | null>;
  set(tenantId: string, requestHash: string, entry: CacheEntry): Promise<void>;
}

/** Drafts and intermediates expire; approved items are re-pinned by their workflows. */
export const DEFAULT_CACHE_TTL_SECONDS = 30 * 24 * 3600;

export class RedisResultCache implements ResultCache {
  constructor(
    private readonly redis: Redis,
    private readonly ttlSeconds = DEFAULT_CACHE_TTL_SECONDS,
  ) {}

  private key(tenantId: string, hash: string): string {
    return `sf:cache:v1:${tenantId}:${hash}`;
  }

  async get(tenantId: string, requestHash: string): Promise<CacheEntry | null> {
    const raw = await this.redis.get(this.key(tenantId, requestHash));
    if (raw === null) return null;
    const parsed = cacheEntry.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  }

  async set(tenantId: string, requestHash: string, entry: CacheEntry): Promise<void> {
    await this.redis.set(
      this.key(tenantId, requestHash),
      JSON.stringify(cacheEntry.parse(entry)),
      "EX",
      this.ttlSeconds,
    );
  }
}
