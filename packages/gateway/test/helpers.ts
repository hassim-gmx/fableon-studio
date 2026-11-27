import { Redis } from "ioredis";

/** Integration tests use Redis database 15 of the local stack (pnpm infra:up) or the CI service. */
export const TEST_REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://localhost:6379/15";

export async function freshRedis(): Promise<Redis> {
  const redis = new Redis(TEST_REDIS_URL, { maxRetriesPerRequest: 1, lazyConnect: true });
  try {
    await redis.connect();
  } catch (err) {
    throw new Error(
      `Test Redis is not reachable. Run "pnpm infra:up" first. (${(err as Error).message})`,
    );
  }
  await redis.flushdb();
  return redis;
}

/** In-memory object store with the two methods the gateway uses. */
export class MemoryStore {
  readonly objects = new Map<string, Buffer>();
  get(key: string): Promise<Buffer | null> {
    return Promise.resolve(this.objects.get(key) ?? null);
  }
  put(key: string, body: Buffer | Uint8Array | string): Promise<void> {
    this.objects.set(key, Buffer.from(body));
    return Promise.resolve();
  }
}

/** A 2x1 PNG header, enough for size detection. */
export function fakePng(width = 1536, height = 1024): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12);
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}
