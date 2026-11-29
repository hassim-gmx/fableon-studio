import { ListPartsCommand, S3Client } from "@aws-sdk/client-s3";
import { describe, expect, it } from "vitest";
import { contentKey, MAX_PRESIGN_SECONDS, ObjectStore } from "../src/storage";

const sha = "a".repeat(64);

describe("content keys", () => {
  it("builds tenant-scoped, content-addressed keys", () => {
    expect(contentKey("0190f0a0-0000-7000-8000-000000000001", "images", sha, "png")).toBe(
      `tenants/0190f0a0-0000-7000-8000-000000000001/images/${sha}.png`,
    );
  });

  it("rejects path tricks", () => {
    expect(() => contentKey("../other", "images", sha, "png")).toThrow();
    expect(() => contentKey("t", "images", "not-a-hash", "png")).toThrow();
  });
});

// Integration: the local S3-compatible store from infra/docker-compose.yml (or CI's).
const store = new ObjectStore({
  endpoint: process.env.TEST_S3_ENDPOINT ?? "http://localhost:9000",
  bucket: process.env.TEST_S3_BUCKET ?? "storyforge-test",
  accessKeyId: process.env.TEST_S3_ACCESS_KEY_ID ?? "storyforge",
  secretAccessKey: process.env.TEST_S3_SECRET_ACCESS_KEY ?? "storyforge-dev-secret",
});

describe("object store", () => {
  it("puts, reads, checks and deletes an object", async () => {
    const key = `test/${Date.now()}.txt`;
    await store.put(key, "hello", "text/plain");
    expect((await store.get(key))?.toString()).toBe("hello");
    expect(await store.exists(key)).toBe(true);
    await store.delete(key);
    expect(await store.exists(key)).toBe(false);
    expect(await store.get(key)).toBeNull();
  });

  it("presigns short-lived URLs only", async () => {
    const key = `test/${Date.now()}-p.txt`;
    await store.put(key, "signed", "text/plain");
    const url = await store.presignGet(key, 24 * 3600);
    expect(new URL(url).searchParams.get("X-Amz-Expires")).toBe(String(MAX_PRESIGN_SECONDS));
    expect(await (await fetch(url)).text()).toBe("signed");
    await store.delete(key);
  });

  it("streams a large object in parts and reassembles it exactly", async () => {
    const key = `test/${Date.now()}-multi.bin`;
    const up = await store.multipart(key, "application/octet-stream", 5 * 1024 * 1024);
    const a = Buffer.alloc(5 * 1024 * 1024 + 7, 1);
    const b = Buffer.alloc(1234, 2);
    await up.write(a);
    await up.write(b);
    await up.finish();
    const got = await store.get(key);
    expect(got?.length).toBe(a.length + b.length);
    expect(got?.at(-1)).toBe(2);
    await store.delete(key);
  });

  it("uploads parts of exactly the same size except the last (Cloudflare R2 rule)", async () => {
    const key = `test/${Date.now()}-equal-parts.bin`;
    const MB = 1024 * 1024;
    const up = await store.multipart(key, "application/octet-stream", 5 * MB);
    // Uneven writes, as a ZIP stream produces them: 3 + 3 + 4 + 3 MB = 13 MB.
    for (const [i, n] of [3, 3, 4, 3].entries()) await up.write(Buffer.alloc(n * MB, i + 1));
    const listed = await new S3Client({
      endpoint: process.env.TEST_S3_ENDPOINT ?? "http://localhost:9000",
      region: "auto",
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.TEST_S3_ACCESS_KEY_ID ?? "storyforge",
        secretAccessKey: process.env.TEST_S3_SECRET_ACCESS_KEY ?? "storyforge-dev-secret",
      },
    }).send(new ListPartsCommand({ Bucket: store.bucket, Key: key, UploadId: up.uploadId }));
    expect((listed.Parts ?? []).map((p) => p.Size)).toEqual([5 * MB, 5 * MB]);
    await up.finish();
    const got = await store.get(key);
    expect(got?.length).toBe(13 * MB);
    expect(got?.at(-1)).toBe(4);
    await store.delete(key);
  });
});
