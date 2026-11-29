import { hostname } from "node:os";
import { createServer } from "node:http";
import { createDb } from "@storyforge/db";
import { buildGateway } from "@storyforge/gateway";
import { createLogger, createRedis, loadRootEnv, ObjectStore } from "@storyforge/server-kit";
import { parseEnv, workerEnvSchema, type WorkerEnv } from "@storyforge/shared/env";
import { taskQueue, WORKFLOWS_ENTRY } from "@storyforge/workflows";
import { NativeConnection, Runtime, Worker } from "@temporalio/worker";
import { sql } from "drizzle-orm";
import { existsSync } from "node:fs";
import { createActivities } from "./activities";
import { createIntakeActivities } from "./intake-activities";
import { createBoardActivities } from "./board-activities";
import { createExportActivities } from "./export-activities";
import { withHeartbeats } from "./heartbeat";
import { createLibraryActivities } from "./library-activities";
import { createNotifyActivities } from "./notify-activities";
import { createProjectActivities } from "./project-activities";
import { createRunActivities } from "./run-activities";

loadRootEnv();
const env: WorkerEnv = parseEnv("worker", workerEnvSchema, process.env);
/**
 * Build shown in Temporal's worker identity, so every task in a workflow's history says which
 * deploy ran it (set GIT_SHA in the image). Workflow code changes follow the patching rule in
 * docs/runbooks/deploy.md, so runs that started on an older build replay safely.
 */
const BUILD = (process.env.GIT_SHA ?? "dev").slice(0, 12);
const log = createLogger("worker", env.LOG_LEVEL);

Runtime.install({ shutdownSignals: ["SIGINT", "SIGTERM"] });

const db = createDb(env.DATABASE_URL, { max: 10, applicationName: "storyforge-worker" });
const redis = createRedis(env.REDIS_URL);
const store = new ObjectStore({
  endpoint: env.R2_ENDPOINT,
  bucket: env.R2_BUCKET,
  accessKeyId: env.R2_ACCESS_KEY_ID,
  secretAccessKey: env.R2_SECRET_ACCESS_KEY,
});
const { gateway, ledger } = buildGateway({ env, db: db.db, redis, store, log });
if (!env.OPENAI_API_KEY)
  log.warn("OPENAI_API_KEY is not set: model calls will fail with NotConfiguredError");

const connection = await NativeConnection.connect({
  address: env.TEMPORAL_ADDRESS,
  ...(env.TEMPORAL_TLS ? { tls: true } : {}),
  ...(env.TEMPORAL_API_KEY ? { apiKey: env.TEMPORAL_API_KEY } : {}),
});

// Production runs a prebuilt workflow bundle; development bundles from source on start.
const bundlePath = new URL("./workflow-bundle.js", import.meta.url).pathname;
const workflowSource = existsSync(bundlePath)
  ? { workflowBundle: { codePath: bundlePath } }
  : { workflowsPath: WORKFLOWS_ENTRY };

const activities = withHeartbeats({
  ...createActivities({ gateway, redis }),
  ...createIntakeActivities({ db: db.db, redis, store, gateway }),
  ...createLibraryActivities({
    db: db.db,
    redis,
    gateway,
    passScore: env.REVIEW_PASS_SCORE,
    lockQuality: env.LIBRARY_LOCK_QUALITY,
  }),
  ...createBoardActivities({ db: db.db, redis, store, gateway, passScore: env.REVIEW_PASS_SCORE }),
  ...createRunActivities({
    db: db.db,
    redis,
    store,
    gateway,
    passScore: env.REVIEW_PASS_SCORE,
    webAppUrl: env.WEB_APP_URL,
  }),
  ...createExportActivities({
    db: db.db,
    redis,
    store,
    webAppUrl: env.WEB_APP_URL,
    webhookSecret: env.TRACK_WEBHOOK_SECRET,
  }),
  ...createNotifyActivities({
    db: db.db,
    resendApiKey: env.RESEND_API_KEY,
    emailFrom: env.EMAIL_FROM,
    slackWebhookUrl: env.SLACK_WEBHOOK_URL,
    log: (msg, data) => log.warn(data ?? {}, msg),
  }),
  ...createProjectActivities({ db: db.db, store }),
});
const concurrency: Record<string, number> = {
  text: 32,
  vision: 16,
  image: env.LIVE_LANE_CONCURRENCY,
  compose: 8,
  notify: 32,
};

const workers = await Promise.all(
  env.WORKER_QUEUES.map((q) =>
    q === "workflows"
      ? Worker.create({
          connection,
          namespace: env.TEMPORAL_NAMESPACE,
          taskQueue: taskQueue(env.TEMPORAL_TASK_QUEUE_PREFIX, q),
          identity: `${hostname()}:${BUILD}:${q}`,
          ...workflowSource,
        })
      : Worker.create({
          connection,
          namespace: env.TEMPORAL_NAMESPACE,
          taskQueue: taskQueue(env.TEMPORAL_TASK_QUEUE_PREFIX, q),
          identity: `${hostname()}:${BUILD}:${q}`,
          activities,
          maxConcurrentActivityTaskExecutions: concurrency[q] ?? 8,
          // On shutdown (a deploy or a restart), let in-flight activities finish instead of
          // cancelling them; a cancelled activity would wait out its full timeout before a retry.
          shutdownGraceTime: "60s",
        }),
  ),
);

// Housekeeping: drain the ledger outbox and keep monthly ledger partitions ahead of time.
const housekeeping = setInterval(() => {
  void ledger
    .drainOutbox()
    .then((n) => n > 0 && log.info({ rows: n }, "Ledger outbox drained"))
    .catch((err: unknown) => log.error({ err }, "Ledger outbox drain failed"));
}, 30_000);
await db.db
  .execute(sql`select app_ensure_usage_log_partitions(current_date, 3)`)
  .catch((err: unknown) => log.error({ err }, "Partition check failed"));

const health = createServer((req, res) => {
  const ok = workers.every((w) => w.getState() === "RUNNING");
  res.writeHead(req.url === "/healthz" ? (ok ? 200 : 503) : 404, {
    "content-type": "application/json",
  });
  res.end(
    JSON.stringify({ ok, queues: env.WORKER_QUEUES, states: workers.map((w) => w.getState()) }),
  );
}).listen(env.WORKER_HEALTH_PORT);

log.info({ queues: env.WORKER_QUEUES, namespace: env.TEMPORAL_NAMESPACE }, "Worker started");
try {
  await Promise.all(workers.map((w) => w.run()));
} finally {
  clearInterval(housekeeping);
  health.close();
  await connection.close();
  await redis.quit();
  await db.close();
  log.info("Worker stopped");
}
