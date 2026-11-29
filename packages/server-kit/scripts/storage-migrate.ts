/* eslint-disable no-console -- a command-line script reports its progress on the console */
/**
 * pnpm storage:migrate: copy every object from the current image storage to a new S3-compatible
 * bucket (Cloudflare R2), set the bucket's CORS for browser uploads, and verify counts and bytes.
 *
 * Source = R2_SOURCE_ENDPOINT / _BUCKET / _ACCESS_KEY_ID / _SECRET_ACCESS_KEY when set, else the
 * R2_* values in the root .env file. The script prints which store it reads, by host and bucket.
 * Target = R2_TARGET_* in the environment, normally injected by `railway run --service api` so
 * no key is ever typed, printed or logged. Idempotent: objects already copied (same size) are
 * skipped, so it can run again to pick up anything written in between.
 *
 *   railway run --service api -- pnpm storage:migrate          copy and verify
 *   railway run --service api -- pnpm storage:migrate --dry    count only
 */
import { readFileSync } from "node:fs";
import {
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  type ListObjectsV2CommandOutput,
  PutBucketCorsCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

const dry = process.argv.includes("--dry");

function fromDotEnv(): Record<string, string> {
  const text = readFileSync(new URL("../../../.env", import.meta.url), "utf8");
  return Object.fromEntries(
    text
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#") && l.includes("="))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")]),
  );
}

function client(endpoint: string, key: string, secret: string): S3Client {
  return new S3Client({
    endpoint,
    region: "auto",
    forcePathStyle: true,
    credentials: { accessKeyId: key, secretAccessKey: secret },
  });
}

const env = fromDotEnv();
const need = (v: string | undefined, name: string): string => {
  if (!v) throw new Error(`${name} is not set`);
  return v;
};
// The source must be named on purpose: the local .env usually points at the local dev storage,
// not at the hosted one, and copying the wrong store looks like success.
const fromEnv = Boolean(process.env.R2_SOURCE_ENDPOINT);
const src = (name: string) => (fromEnv ? process.env[`R2_SOURCE_${name}`] : env[`R2_${name}`]);
const source = {
  s3: client(
    need(src("ENDPOINT"), "source ENDPOINT"),
    need(src("ACCESS_KEY_ID"), "source ACCESS_KEY_ID"),
    need(src("SECRET_ACCESS_KEY"), "source SECRET_ACCESS_KEY"),
  ),
  bucket: need(src("BUCKET"), "source BUCKET"),
};
console.log(
  `Source: ${fromEnv ? "R2_SOURCE_* variables" : "the local .env"}, bucket ${source.bucket} at ${new URL(need(src("ENDPOINT"), "source ENDPOINT")).host}.`,
);
const target = {
  s3: client(
    need(process.env.R2_TARGET_ENDPOINT, "R2_TARGET_ENDPOINT"),
    need(process.env.R2_TARGET_ACCESS_KEY_ID, "R2_TARGET_ACCESS_KEY_ID"),
    need(process.env.R2_TARGET_SECRET_ACCESS_KEY, "R2_TARGET_SECRET_ACCESS_KEY"),
  ),
  bucket: need(process.env.R2_TARGET_BUCKET, "R2_TARGET_BUCKET"),
};
if (process.env.R2_TARGET_ENDPOINT === src("ENDPOINT") && target.bucket === source.bucket)
  throw new Error("Source and target are the same bucket");

async function list(s3: S3Client, bucket: string) {
  const out: { key: string; size: number }[] = [];
  let token: string | undefined;
  do {
    const page: ListObjectsV2CommandOutput = await s3.send(
      new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }),
    );
    for (const o of page.Contents ?? []) if (o.Key) out.push({ key: o.Key, size: o.Size ?? 0 });
    token = page.NextContinuationToken;
  } while (token);
  return out;
}

const mb = (b: number) => `${(b / 1e6).toFixed(1)} MB`;

async function main() {
  const objects = await list(source.s3, source.bucket);
  const total = objects.reduce((n, o) => n + o.size, 0);
  console.log(`Found ${objects.length} objects, ${mb(total)}.`);
  if (dry) return;

  // Browsers upload planners straight to storage and load images from it.
  const origins = [process.env.WEB_APP_URL, "http://localhost:3000"].filter((o): o is string =>
    Boolean(o),
  );
  try {
    await target.s3.send(
      new PutBucketCorsCommand({
        Bucket: target.bucket,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedOrigins: origins,
              AllowedMethods: ["GET", "PUT", "HEAD"],
              AllowedHeaders: ["*"],
              ExposeHeaders: ["ETag"],
              MaxAgeSeconds: 3600,
            },
          ],
        },
      }),
    );
    console.log(`CORS set for ${origins.length} origins.`);
  } catch (err) {
    // An object-only token cannot change bucket settings: CORS is then set in the dashboard.
    console.log(`CORS not set (${(err as Error).name}); set it on the bucket in the dashboard.`);
  }

  let copied = 0;
  let skipped = 0;
  let failed = 0;
  let next = 0;
  const worker = async () => {
    for (;;) {
      const o = objects[next++];
      if (!o) return;
      try {
        const have = await target.s3
          .send(new HeadObjectCommand({ Bucket: target.bucket, Key: o.key }))
          .then((h) => h.ContentLength ?? -1)
          .catch(() => -1);
        if (have === o.size) {
          skipped += 1;
          continue;
        }
        const got = await source.s3.send(
          new GetObjectCommand({ Bucket: source.bucket, Key: o.key }),
        );
        const body = Buffer.from(
          await (got.Body?.transformToByteArray() ?? Promise.resolve(new Uint8Array())),
        );
        await target.s3.send(
          new PutObjectCommand({
            Bucket: target.bucket,
            Key: o.key,
            Body: body,
            ContentType: got.ContentType ?? "application/octet-stream",
            ...(got.Metadata ? { Metadata: got.Metadata } : {}),
          }),
        );
        copied += 1;
        if ((copied + skipped) % 25 === 0)
          console.log(`  ${copied + skipped} of ${objects.length} done`);
      } catch (err) {
        failed += 1;
        console.error(`  failed one object: ${(err as Error).name}`);
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));

  const after = await list(target.s3, target.bucket);
  const want = new Map(objects.map((o) => [o.key, o.size]));
  const missing = objects.filter((o) => !after.some((a) => a.key === o.key && a.size === o.size));
  const targetBytes = after.filter((a) => want.has(a.key)).reduce((n, a) => n + a.size, 0);
  console.log(
    `Copied ${copied}, already there ${skipped}, failed ${failed}. Target holds ${mb(targetBytes)} of ${mb(total)}; ${missing.length} missing.`,
  );
  if (missing.length > 0 || failed > 0) process.exitCode = 1;
  else console.log("Verified: every object is in the new bucket with the same size.");
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? `${e.name}: ${e.message}` : e);
  process.exitCode = 1;
});
