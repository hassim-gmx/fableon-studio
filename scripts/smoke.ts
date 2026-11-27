/**
 * pnpm smoke: prove every external service works before building features
 * (docs/03-accounts-env-setup.md section 8).
 *
 * Needs the stack running (pnpm dev, or the deployed API and worker). Services that are not
 * configured are reported as skipped, not failed. Exits non-zero if any configured check fails.
 *
 *   pnpm smoke                 every check, including one low-quality image tagged SMOKE
 *   pnpm smoke --skip-image    everything except the paid image call
 *
 * The image call is content-addressed: repeat runs hit the cache and cost $0.
 */
import { createDb, runMigrations, SEED, withConnectRetry } from "@storyforge/db";
import { createOpenAiProvider, createModalScorer } from "@storyforge/gateway";
import { createRedis, loadRootEnv, ObjectStore } from "@storyforge/server-kit";
import { parseEnv, workerEnvSchema } from "@storyforge/shared/env";
import { taskQueue } from "@storyforge/workflows";
import { Client, Connection } from "@temporalio/client";
import { sql } from "drizzle-orm";

loadRootEnv();
const env = parseEnv("smoke", workerEnvSchema, process.env);
const args = new Set(process.argv.slice(2));
const tenantId = process.env.SMOKE_TENANT_ID ?? SEED.tenantId;
const projectId = process.env.SMOKE_PROJECT_ID ?? SEED.projectId;

interface Outcome {
  status: "pass" | "fail" | "skip";
  detail: string;
}
const results: { name: string; outcome: Outcome; ms: number }[] = [];

async function check(name: string, fn: () => Promise<Outcome | string>): Promise<void> {
  const start = Date.now();
  let outcome: Outcome;
  try {
    const r = await fn();
    outcome = typeof r === "string" ? { status: "pass", detail: r } : r;
  } catch (err) {
    outcome = {
      status: "fail",
      detail: err instanceof Error ? (err.message.split("\n")[0] ?? "error") : "error",
    };
  }
  results.push({ name, outcome, ms: Date.now() - start });
  const icon = { pass: "PASS", fail: "FAIL", skip: "SKIP" }[outcome.status];
  console.log(`${icon}  ${name.padEnd(26)} ${outcome.detail} (${Date.now() - start} ms)`);
}

const skip = (detail: string): Outcome => ({ status: "skip", detail });

const db = createDb(env.DATABASE_URL, { max: 2, applicationName: "storyforge-smoke" });
const redis = createRedis(env.REDIS_URL);
let temporal: Client | null = null;

console.log(`StoryForge smoke test (${env.APP_ENV})\n`);

await check("Postgres migrations", async () => {
  const owner = process.env.DATABASE_URL_UNPOOLED;
  if (!owner) return skip("DATABASE_URL_UNPOOLED not set; migrations not applied from here");
  await runMigrations(owner);
  return "up to date";
});

await check("Postgres runtime role", async () => {
  const res = await withConnectRetry(() =>
    db.db.execute<{
      user: string;
      bypass: boolean;
      superuser: boolean;
      owns: boolean;
    }>(
      sql`select current_user as user, r.rolbypassrls as bypass, r.rolsuper as superuser,
               exists(select 1 from pg_tables t where t.schemaname = 'public' and t.tableowner = current_user) as owns
        from pg_roles r where r.rolname = current_user`,
    ),
  );
  const row = res.rows[0];
  if (!row) throw new Error("could not read the current role");
  // Table owners and BYPASSRLS roles skip row-level security, so tenant isolation would be off.
  if (row.bypass || row.superuser || row.owns) {
    throw new Error(
      `DATABASE_URL connects as ${row.user}, which skips row-level security. Use the storyforge_app role (ADR-0002)`,
    );
  }
  return `connected as ${row.user}, row-level security enforced`;
});

await check("Redis", async () => {
  const sub = createRedis(env.REDIS_URL);
  try {
    const channel = `sf:smoke:${Date.now()}`;
    const got = new Promise<string>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("pub/sub message did not arrive")), 5000);
      sub.on("message", (_c: string, m: string) => {
        clearTimeout(t);
        resolve(m);
      });
    });
    await sub.subscribe(channel);
    await redis.publish(channel, "ping");
    await got;
    return `PONG and pub/sub round trip (${await redis.ping()})`;
  } finally {
    await sub.quit();
  }
});

await check("Object storage", async () => {
  const store = new ObjectStore({
    endpoint: env.R2_ENDPOINT,
    bucket: env.R2_BUCKET,
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
  });
  const key = `smoke/${Date.now()}.txt`;
  await store.put(key, "ok", "text/plain");
  const back = await store.get(key);
  await store.delete(key);
  if (back?.toString() !== "ok") throw new Error("read back a different value");
  return `put, get and delete on ${env.R2_BUCKET}`;
});

await check("Temporal and worker", async () => {
  const connection = await Connection.connect({
    address: env.TEMPORAL_ADDRESS,
    ...(env.TEMPORAL_TLS ? { tls: true } : {}),
    ...(env.TEMPORAL_API_KEY ? { apiKey: env.TEMPORAL_API_KEY } : {}),
    connectTimeout: "10s",
  });
  temporal = new Client({ connection, namespace: env.TEMPORAL_NAMESPACE });
  const result: unknown = await temporal.workflow.execute("helloWorkflow", {
    taskQueue: taskQueue(env.TEMPORAL_TASK_QUEUE_PREFIX, "workflows"),
    workflowId: `smoke-hello-${Date.now()}`,
    args: [{ tenantId, projectId, name: "smoke", queuePrefix: env.TEMPORAL_TASK_QUEUE_PREFIX }],
    workflowExecutionTimeout: "30s",
  });
  return `hello workflow ran on a worker: "${String(result)}"`;
});

await check("OpenAI key and models", async () => {
  if (!env.OPENAI_API_KEY) return skip("OPENAI_API_KEY not set");
  const models = await createOpenAiProvider({ apiKey: env.OPENAI_API_KEY }).listModels();
  const missing = [env.OPENAI_TEXT_MODEL, env.OPENAI_IMAGE_MODEL].filter(
    (m) => !models.includes(m),
  );
  if (missing.length) throw new Error(`key cannot see ${missing.join(", ")}`);
  return `key sees ${env.OPENAI_TEXT_MODEL} and ${env.OPENAI_IMAGE_MODEL}`;
});

await check("SMOKE image via gateway", async () => {
  if (args.has("--skip-image")) return skip("--skip-image");
  if (!env.OPENAI_API_KEY) return skip("OPENAI_API_KEY not set");
  if (!temporal) throw new Error("Temporal is not reachable");
  const res = (await temporal.workflow.execute("smokeImageWorkflow", {
    taskQueue: taskQueue(env.TEMPORAL_TASK_QUEUE_PREFIX, "workflows"),
    workflowId: `smoke-image-${Date.now()}`,
    args: [{ tenantId, projectId, queuePrefix: env.TEMPORAL_TASK_QUEUE_PREFIX }],
    workflowExecutionTimeout: "5m",
  })) as {
    imageKey: string;
    costUsd: number;
    cacheHit: boolean;
    requestHash: string;
    width: number | null;
    height: number | null;
  };
  const rows = await withConnectRetry(() =>
    db.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
      return tx.execute<{ n: string; cost: string }>(
        sql`select count(*) as n, coalesce(sum(cost_usd), 0) as cost from usage_log where shot_id = 'SMOKE' and request_hash = ${res.requestHash}`,
      );
    }),
  );
  const n = Number(rows.rows[0]?.n ?? 0);
  if (n < 1) throw new Error("no usage_log row with shot ID SMOKE");
  return `${res.width}x${res.height} image, $${res.costUsd.toFixed(4)}${res.cacheHit ? " (cache hit)" : ""}, ${n} SMOKE row(s) in usage_log`;
});

await check("Modal scorer", async () => {
  if (!env.MODAL_SCORER_URL || !env.MODAL_SCORER_SECRET) return skip("MODAL_SCORER_URL not set");
  const h = await createModalScorer(env.MODAL_SCORER_URL, env.MODAL_SCORER_SECRET).health();
  if (!h.ok) throw new Error(`health returned ${h.status}`);
  return "health ok";
});

await check("Clerk", async () => {
  const key = process.env.CLERK_SECRET_KEY;
  if (!key) return skip("CLERK_SECRET_KEY not set");
  const res = await fetch("https://api.clerk.com/v1/jwks", {
    headers: { Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Clerk returned ${res.status}`);
  return "secret key accepted";
});

await check("Slack webhook", async () => {
  if (!env.SLACK_WEBHOOK_URL) return skip("SLACK_WEBHOOK_URL not set");
  const res = await fetch(env.SLACK_WEBHOOK_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "StoryForge smoke test" }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Slack returned ${res.status}`);
  return "message posted";
});

await check("Resend email", async () => {
  const to = process.env.SMOKE_EMAIL_TO;
  if (!env.RESEND_API_KEY) return skip("RESEND_API_KEY not set");
  if (!to) return skip("set SMOKE_EMAIL_TO to send a test email");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: env.EMAIL_FROM ?? "onboarding@resend.dev",
      to,
      subject: "StoryForge smoke test",
      text: "ok",
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Resend returned ${res.status}`);
  return `email sent to ${to}`;
});

await check("Sentry", () => {
  if (!env.SENTRY_DSN) return Promise.resolve(skip("SENTRY_DSN not set"));
  return Promise.resolve(
    skip("call POST /v1/diagnostics/error while signed in, then look for it in Sentry"),
  );
});

await check("Langfuse", () => Promise.resolve(skip("tracing is wired in Phase 9")));

await redis.quit();
await db.close();
await (temporal as Client | null)?.connection.close();

const failed = results.filter((r) => r.outcome.status === "fail");
const skipped = results.filter((r) => r.outcome.status === "skip");
console.log(
  `\n${results.length - failed.length - skipped.length} passed, ${skipped.length} skipped, ${failed.length} failed`,
);
process.exit(failed.length ? 1 : 0);
