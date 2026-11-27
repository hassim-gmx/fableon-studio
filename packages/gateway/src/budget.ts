import type { Redis } from "ioredis";
import { BudgetExceededError } from "./errors";
import { microsToUsd } from "./pricing";

/**
 * Budget guard: reserve before a call, settle after it.
 *
 * Concurrent calls cannot overspend: a single Lua script checks every scope (global key, tenant,
 * project, run) against its hard stop and reserves the estimate atomically. Settling moves the
 * actual cost from "reserved" to "spent". Leaked reservations (a crashed worker) expire and are
 * swept on the next reserve.
 *
 * Postgres (usage_log) is the source of truth. Spent counters are a cache: they hydrate from the
 * ledger when missing and expire hourly, so drift corrects itself. Any drift overstates spend,
 * which is the safe direction.
 *
 * All keys share the {sf-budget} hash tag so the scripts stay valid on Redis Cluster.
 */

const PREFIX = "{sf-budget}";
const spentKey = (scope: string) => `${PREFIX}:spent:${scope}`;
const reservedKey = (scope: string) => `${PREFIX}:reserved:${scope}`;
const RES_HASH = `${PREFIX}:res`;
const RES_EXPIRY = `${PREFIX}:res-exp`;
const SPENT_TTL_SECONDS = 3600;

const SWEEP = `
local expired = redis.call('ZRANGEBYSCORE', KEYS[2], '-inf', ARGV[1], 'LIMIT', 0, 100)
for _, rid in ipairs(expired) do
  local rec = redis.call('HGET', KEYS[1], rid)
  if rec then
    local r = cjson.decode(rec)
    for _, s in ipairs(r.s) do redis.call('DECRBY', '${PREFIX}:reserved:' .. s, r.a) end
    redis.call('HDEL', KEYS[1], rid)
  end
  redis.call('ZREM', KEYS[2], rid)
end
`;

// ARGV: now_ms, res_id, amount, ttl_ms, hard_pct, warn_pct, n, then n pairs (scope, cap or -1)
const RESERVE_LUA = `
${SWEEP}
local now, rid, amount, ttl = tonumber(ARGV[1]), ARGV[2], tonumber(ARGV[3]), tonumber(ARGV[4])
local hard, warn, n = tonumber(ARGV[5]), tonumber(ARGV[6]), tonumber(ARGV[7])
local scopes, warned = {}, {}
for i = 0, n - 1 do
  local scope, cap = ARGV[8 + i * 2], tonumber(ARGV[9 + i * 2])
  local spent = redis.call('GET', '${PREFIX}:spent:' .. scope)
  if not spent then return {'HYDRATE', scope} end
  local reserved = tonumber(redis.call('GET', '${PREFIX}:reserved:' .. scope) or '0')
  local projected = tonumber(spent) + reserved + amount
  if cap >= 0 then
    if projected > math.floor(cap * hard / 100) then
      return {'DENY', scope, tostring(tonumber(spent) + reserved), tostring(cap)}
    end
    if projected >= math.floor(cap * warn / 100) then table.insert(warned, scope) end
  end
  table.insert(scopes, scope)
end
for _, s in ipairs(scopes) do redis.call('INCRBY', '${PREFIX}:reserved:' .. s, amount) end
redis.call('HSET', KEYS[1], rid, cjson.encode({a = amount, s = scopes}))
redis.call('ZADD', KEYS[2], now + ttl, rid)
return {'OK', table.concat(warned, ',')}
`;

// ARGV: now_ms, res_id, actual
const SETTLE_LUA = `
${SWEEP}
local rid, actual = ARGV[2], tonumber(ARGV[3])
local rec = redis.call('HGET', KEYS[1], rid)
if not rec then return 0 end
local r = cjson.decode(rec)
for _, s in ipairs(r.s) do
  redis.call('DECRBY', '${PREFIX}:reserved:' .. s, r.a)
  if actual > 0 and redis.call('EXISTS', '${PREFIX}:spent:' .. s) == 1 then
    redis.call('INCRBY', '${PREFIX}:spent:' .. s, actual)
  end
end
redis.call('HDEL', KEYS[1], rid)
redis.call('ZREM', KEYS[2], rid)
return 1
`;

export interface BudgetScope {
  /** Stable scope key, for example "global", "tenant:<id>", "project:<id>", "run:<id>". */
  key: string;
  /** Cap in micro-dollars, or null for "track but do not cap". */
  capMicros: number | null;
}

export interface SpendSource {
  /** Settled spend for a scope, from the ledger. */
  settledMicros(scopeKey: string): Promise<number>;
}

export interface Reservation {
  id: string;
  scopes: readonly string[];
  amountMicros: number;
  /** Scopes at or past the warning threshold after this reservation. */
  warnings: readonly string[];
}

export interface BudgetGuardOptions {
  hardStopPct: number;
  warnPct: number;
  /** How long a reservation may stay open before it is swept (longest expected call). */
  reservationTtlMs?: number;
  now?: () => number;
}

export class BudgetGuard {
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(
    private readonly redis: Redis,
    private readonly spend: SpendSource,
    private readonly opts: BudgetGuardOptions,
  ) {
    this.ttlMs = opts.reservationTtlMs ?? 15 * 60_000;
    this.now = opts.now ?? Date.now;
  }

  async reserve(
    id: string,
    scopes: readonly BudgetScope[],
    amountMicros: number,
  ): Promise<Reservation> {
    if (!Number.isInteger(amountMicros) || amountMicros < 0)
      throw new RangeError("amountMicros must be a non-negative integer");
    const args = scopes.flatMap((s) => [s.key, String(s.capMicros ?? -1)]);
    for (let round = 0; round <= scopes.length; round++) {
      const res = (await this.redis.eval(
        RESERVE_LUA,
        2,
        RES_HASH,
        RES_EXPIRY,
        String(this.now()),
        id,
        String(amountMicros),
        String(this.ttlMs),
        String(this.opts.hardStopPct),
        String(this.opts.warnPct),
        String(scopes.length),
        ...args,
      )) as [string, ...string[]];

      const [status] = res;
      if (status === "OK") {
        const warned = res[1] ?? "";
        return {
          id,
          scopes: scopes.map((s) => s.key),
          amountMicros,
          warnings: warned ? warned.split(",") : [],
        };
      }
      if (status === "HYDRATE") {
        await this.hydrate(res[1] ?? "");
        continue;
      }
      if (status === "DENY") {
        throw new BudgetExceededError(
          res[1] ?? "unknown",
          microsToUsd(Number(res[2])),
          microsToUsd(Number(res[3])),
        );
      }
      throw new Error(`Unexpected budget script result: ${status}`);
    }
    throw new Error("Budget counters could not be hydrated");
  }

  /** Record the real cost. Safe to call once per reservation; repeats are no-ops. */
  async settle(reservation: Pick<Reservation, "id">, actualMicros: number): Promise<void> {
    await this.redis.eval(
      SETTLE_LUA,
      2,
      RES_HASH,
      RES_EXPIRY,
      String(this.now()),
      reservation.id,
      String(Math.max(0, Math.round(actualMicros))),
    );
  }

  /** Give the reservation back without spending (the call never happened). */
  async release(reservation: Pick<Reservation, "id">): Promise<void> {
    await this.settle(reservation, 0);
  }

  /** Committed spend (settled plus open reservations) for display and pre-click estimates. */
  async committedMicros(scopeKey: string): Promise<{ spent: number; reserved: number }> {
    let spent = await this.redis.get(spentKey(scopeKey));
    if (spent === null) {
      await this.hydrate(scopeKey);
      spent = await this.redis.get(spentKey(scopeKey));
    }
    const reserved = await this.redis.get(reservedKey(scopeKey));
    return { spent: Number(spent ?? 0), reserved: Number(reserved ?? 0) };
  }

  private async hydrate(scopeKey: string): Promise<void> {
    const settled = await this.spend.settledMicros(scopeKey);
    await this.redis.set(spentKey(scopeKey), String(settled), "EX", SPENT_TTL_SECONDS, "NX");
  }
}
