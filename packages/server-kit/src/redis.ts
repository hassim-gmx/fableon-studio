import { Redis, type RedisOptions } from "ioredis";

export type { Redis };

/** One client per purpose: commands, and a separate one for SUBSCRIBE (a subscriber cannot run commands). */
export function createRedis(url: string, opts: RedisOptions = {}): Redis {
  return new Redis(url, {
    maxRetriesPerRequest: 3,
    enableAutoPipelining: true,
    connectTimeout: 10_000,
    lazyConnect: false,
    ...opts,
  });
}
