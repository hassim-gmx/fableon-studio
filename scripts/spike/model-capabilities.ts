/**
 * pnpm spike:model: measure what the hackathon models can do before we build on assumptions
 * (KICKOFF Phase 0). Every call goes through the gateway, so each one is budget-checked and lands in
 * usage_log tagged SPIKE. A run-level cap (default $0.50) stops the spike before it overspends.
 *
 * Results print to the terminal and are saved to spike-output/model-capabilities.json; copy the
 * conclusions into docs/adr/0001-model-capabilities.md.
 *
 *   pnpm spike:model                    all probes
 *   SPIKE_CAP_USD=0.3 pnpm spike:model  tighter cap
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { createDb, SEED } from "@storyforge/db";
import { buildGateway, type CallContext } from "@storyforge/gateway";
import {
  contentKey,
  createLogger,
  createRedis,
  loadRootEnv,
  ObjectStore,
  sha256,
} from "@storyforge/server-kit";
import { parseEnv, workerEnvSchema } from "@storyforge/shared/env";
import { uuidv7 } from "uuidv7";
import { z } from "zod";

loadRootEnv();
const env = parseEnv("spike", workerEnvSchema, process.env);
if (!env.OPENAI_API_KEY) {
  console.error("Set OPENAI_API_KEY in .env first. The spike makes real (small) model calls.");
  process.exit(1);
}

const capUsd = Number(process.env.SPIKE_CAP_USD ?? "0.5");
const log = createLogger("spike", "warn");
const db = createDb(env.DATABASE_URL, { max: 2 });
const redis = createRedis(env.REDIS_URL);
const store = new ObjectStore({
  endpoint: env.R2_ENDPOINT,
  bucket: env.R2_BUCKET,
  accessKeyId: env.R2_ACCESS_KEY_ID,
  secretAccessKey: env.R2_SECRET_ACCESS_KEY,
});
const { gateway } = buildGateway({ env, db: db.db, redis, store, log });
const runId = uuidv7();
const tenantId = process.env.SMOKE_TENANT_ID ?? SEED.tenantId;
const ctx: CallContext = {
  tenantId,
  projectId: null,
  shotId: "SPIKE",
  step: "model spike",
  lane: "live",
  runId,
  budget: { runCapUsd: capUsd },
};

const findings: Record<string, unknown> = {
  model: { text: env.OPENAI_TEXT_MODEL, image: env.OPENAI_IMAGE_MODEL },
  capUsd,
  runId,
};
let spent = 0;

async function probe(name: string, fn: () => Promise<unknown>): Promise<void> {
  process.stdout.write(`${name.padEnd(34)} `);
  try {
    const r = await fn();
    findings[name] = { ok: true, ...(typeof r === "object" && r !== null ? r : { value: r }) };
    console.log("ok", JSON.stringify(r));
  } catch (err) {
    // Drizzle wraps driver errors; the database message is on `cause`.
    const cause = (err as { cause?: { message?: string } }).cause?.message;
    const message =
      err instanceof Error ? err.message + (cause ? ` (cause: ${cause})` : "") : String(err);
    findings[name] = { ok: false, error: message };
    console.log("failed:", message);
  }
}

/** Minimal RGBA PNG encoder for the mask probe (no image library needed). */
function png(width: number, height: number, alphaAt: (x: number, y: number) => number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = (crcTable[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const row = y * (width * 4 + 1);
    for (let x = 0; x < width; x++) raw[row + 1 + x * 4 + 3] = alphaAt(x, y);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

async function uploadSample(rel: string): Promise<string> {
  const bytes = await readFile(path.resolve("docs/brief/sample-output", rel));
  const key = contentKey(tenantId, "refs", sha256(bytes), "png");
  await store.put(key, bytes, "image/png");
  return key;
}

console.log(`Model spike: cap $${capUsd.toFixed(2)}, every call logged with shot ID SPIKE\n`);

await probe("text structured output", async () => {
  const r = await gateway.text({
    ...ctx,
    messages: [{ role: "user", content: "Reply with the word ready." }],
    schema: z.object({ word: z.string() }),
    schemaName: "probe",
    maxOutputTokens: 50,
  });
  spent += r.usage.costUsd;
  return {
    json: r.json,
    inputTokens: r.usage.inputTokens,
    outputTokens: r.usage.outputTokens,
    costUsd: r.usage.costUsd,
  };
});

for (const size of ["1536x1024", "1536x864", "1792x1008"]) {
  await probe(`image size ${size}`, async () => {
    const r = await gateway.image({
      ...ctx,
      promptSpec: { prompt: "A plain hand-painted green hillside at morning. No text." },
      refs: [],
      quality: "low",
      size,
    });
    spent += r.usage.costUsd;
    return {
      width: r.width,
      height: r.height,
      inputTokens: r.usage.inputTokens,
      outputTokens: r.usage.outputTokens,
      costUsd: r.usage.costUsd,
    };
  });
}

let refKeys: string[] = [];
await probe("reference images (7)", async () => {
  refKeys = await Promise.all(
    [
      "library/characters/theo.png",
      "library/characters/mara.png",
      "library/characters/ben.png",
      "library/characters/wolf.png",
      "library/locations/hillside-pasture.png",
      "library/locations/village-square.png",
      "library/locations/forest-edge.png",
    ].map(uploadSample),
  );
  const r = await gateway.image({
    ...ctx,
    promptSpec: {
      prompt:
        "Wide shot: the boy from the first reference sits on the stone wall of the pasture reference, matching his reference exactly. No text.",
    },
    refs: refKeys.map((key, i) => ({ key, role: i < 4 ? "cast" : "place" })),
    quality: "low",
    size: "1536x1024",
  });
  spent += r.usage.costUsd;
  return {
    refsAccepted: refKeys.length,
    inputTokens: r.usage.inputTokens,
    outputTokens: r.usage.outputTokens,
    costUsd: r.usage.costUsd,
  };
});

await probe("masked edit", async () => {
  const base = await uploadSample("keyframes/S03_SH03.png");
  // The sample keyframe is 1672x941; the mask must match the image size. Transparent = redraw.
  const maskBytes = png(1672, 941, (x, y) => (x > 1100 && y > 300 ? 0 : 255));
  const maskKey = contentKey(tenantId, "masks", sha256(maskBytes), "png");
  await store.put(maskKey, maskBytes, "image/png");
  const r = await gateway.image({
    ...ctx,
    promptSpec: {
      prompt:
        "Change only the masked area: make the village roofs blue. Keep everything else identical. No text.",
    },
    refs: [{ key: base, role: "base" }],
    mask: { key: maskKey },
    quality: "low",
    size: "1536x1024",
  });
  spent += r.usage.costUsd;
  return { width: r.width, height: r.height, costUsd: r.usage.costUsd };
});

await probe("batch: image model", () =>
  gateway.probeBatch({
    ...ctx,
    endpoint: "/v1/images/generations",
    body: {
      model: env.OPENAI_IMAGE_MODEL,
      prompt: "A green hill. No text.",
      size: "1024x1024",
      quality: "low",
    },
  }),
);
await probe("batch: text model", () =>
  gateway.probeBatch({
    ...ctx,
    endpoint: "/v1/chat/completions",
    body: {
      model: env.OPENAI_TEXT_MODEL,
      messages: [{ role: "user", content: "ok" }],
      max_completion_tokens: 5,
    },
  }),
);

findings.totalSpentUsd = Number(spent.toFixed(6));
await mkdir("spike-output", { recursive: true });
await writeFile("spike-output/model-capabilities.json", JSON.stringify(findings, null, 2));
console.log(
  `\nSpent $${spent.toFixed(4)} (cap $${capUsd.toFixed(2)}). Results: spike-output/model-capabilities.json`,
);

await redis.quit();
await db.close();
