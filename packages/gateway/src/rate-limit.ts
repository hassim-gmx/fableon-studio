import type { Redis } from "ioredis";
import { ProviderUnavailableError } from "./errors";

/**
 * Distributed token bucket (one per model and key, plus one per tenant per model for fairness).
 * State lives in Redis so every worker replica shares the same buckets.
 */

// KEYS: n bucket keys. ARGV: now_ms, then per bucket (capacity, refill_per_ms).
// All-or-nothing: tokens are taken from every bucket only if every bucket has one.
const TAKE_LUA = `
local now = tonumber(ARGV[1])
local wait = 0
local states = {}
for i, key in ipairs(KEYS) do
  local cap = tonumber(ARGV[2 + (i - 1) * 2])
  local rate = tonumber(ARGV[3 + (i - 1) * 2])
  local b = redis.call('HMGET', key, 't', 'ts')
  local tokens = tonumber(b[1]) or cap
  local ts = tonumber(b[2]) or now
  tokens = math.min(cap, tokens + (now - ts) * rate)
  states[i] = tokens
  if tokens < 1 then
    local need = math.ceil((1 - tokens) / rate)
    if need > wait then wait = need end
  end
end
if wait > 0 then return wait end
for i, key in ipairs(KEYS) do
  local cap = tonumber(ARGV[2 + (i - 1) * 2])
  local rate = tonumber(ARGV[3 + (i - 1) * 2])
  redis.call('HSET', key, 't', states[i] - 1, 'ts', now)
  redis.call('PEXPIRE', key, math.ceil(cap / rate) + 1000)
end
return 0
`;

export interface Bucket {
  key: string;
  /** Burst size. */
  capacity: number;
  perMinute: number;
}

export interface RateLimiterOptions {
  /** Give up after waiting this long in total; the caller treats it as transient. */
  maxWaitMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class RateLimiter {
  constructor(
    private readonly redis: Redis,
    private readonly opts: RateLimiterOptions = {},
  ) {}

  /** Try once. Returns 0 when a token was taken, or the milliseconds to wait. */
  async tryTake(buckets: readonly Bucket[]): Promise<number> {
    const now = (this.opts.now ?? Date.now)();
    const args = buckets.flatMap((b) => [String(b.capacity), String(b.perMinute / 60_000)]);
    const res = await this.redis.eval(
      TAKE_LUA,
      buckets.length,
      ...buckets.map((b) => `{sf-rl}:${b.key}`),
      String(now),
      ...args,
    );
    return Number(res);
  }

  /** Wait for a token across every bucket. Throws ProviderUnavailableError after maxWaitMs. */
  async acquire(buckets: readonly Bucket[]): Promise<void> {
    const sleep = this.opts.sleep ?? defaultSleep;
    const maxWait = this.opts.maxWaitMs ?? 120_000;
    let waited = 0;
    for (;;) {
      const wait = await this.tryTake(buckets);
      if (wait === 0) return;
      if (waited + wait > maxWait) {
        throw new ProviderUnavailableError(
          `Rate limit wait exceeded ${maxWait} ms for ${buckets.map((b) => b.key).join(", ")}`,
        );
      }
      const jittered = wait + Math.floor(Math.random() * 25);
      waited += jittered;
      await sleep(jittered);
    }
  }
}

/** The buckets for one call: the model as a whole, and this tenant's fair share of it. */
export function bucketsFor(
  model: string,
  keyId: string,
  tenantId: string,
  perMinute: number,
  tenantSharePct: number,
): Bucket[] {
  const tenantPerMinute = Math.max(1, Math.floor((perMinute * tenantSharePct) / 100));
  return [
    { key: `model:${keyId}:${model}`, capacity: Math.max(1, Math.ceil(perMinute / 6)), perMinute },
    {
      key: `tenant:${tenantId}:${keyId}:${model}`,
      capacity: Math.max(1, Math.ceil(tenantPerMinute / 6)),
      perMinute: tenantPerMinute,
    },
  ];
}
