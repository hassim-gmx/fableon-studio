import * as Sentry from "@sentry/node";
import { createDb } from "@storyforge/db";
import { createRedis, loadRootEnv, ObjectStore } from "@storyforge/server-kit";
import { apiEnvSchema, parseEnv } from "@storyforge/shared/env";
import { Client, Connection } from "@temporalio/client";
import { buildApp } from "./app";
import { clerkAuthenticator, devAuthenticator } from "./auth";
import { clerkLookup, Directory } from "./services/directory";
import { corsOrigins } from "./cors";

loadRootEnv();
const env = parseEnv("api", apiEnvSchema, process.env);

if (env.SENTRY_DSN) Sentry.init({ dsn: env.SENTRY_DSN, environment: env.APP_ENV });

const db = createDb(env.DATABASE_URL, { max: 10, applicationName: "storyforge-api" });
const redis = createRedis(env.REDIS_URL);
const redisSub = createRedis(env.REDIS_URL);

let temporal: Promise<Client> | null = null;
const getTemporal = (): Promise<Client> => {
  temporal ??= Connection.connect({
    address: env.TEMPORAL_ADDRESS,
    ...(env.TEMPORAL_TLS ? { tls: true } : {}),
    ...(env.TEMPORAL_API_KEY ? { apiKey: env.TEMPORAL_API_KEY } : {}),
  })
    .then((connection) => new Client({ connection, namespace: env.TEMPORAL_NAMESPACE }))
    .catch((err: unknown) => {
      temporal = null;
      throw err;
    });
  return temporal;
};

// Dev auth never calls Clerk; Clerk auth looks up new organisations and users on first sight.
const directory = new Directory(
  db.db,
  env.AUTH_MODE === "clerk" && env.CLERK_SECRET_KEY ? clerkLookup(env.CLERK_SECRET_KEY) : null,
);
const store = new ObjectStore({
  endpoint: env.R2_ENDPOINT,
  bucket: env.R2_BUCKET,
  accessKeyId: env.R2_ACCESS_KEY_ID,
  secretAccessKey: env.R2_SECRET_ACCESS_KEY,
});
const auth =
  env.AUTH_MODE === "dev"
    ? devAuthenticator(directory)
    : clerkAuthenticator({
        secretKey: env.CLERK_SECRET_KEY ?? "",
        directory,
        authorizedParties: [env.WEB_APP_URL],
      });

const app = await buildApp({
  db: db.db,
  redis,
  redisSub,
  temporal: getTemporal,
  auth,
  directory,
  store,
  clerkWebhookSecret: env.CLERK_WEBHOOK_SIGNING_SECRET,
  queuePrefix: env.TEMPORAL_TASK_QUEUE_PREFIX,
  maxAttempts: 2,
  libraryLockQuality: env.LIBRARY_LOCK_QUALITY,
  corsOrigins: corsOrigins(env.WEB_APP_URL, env.CORS_EXTRA_ORIGINS),
  webAppUrl: env.WEB_APP_URL,
  allowHttpWebhooks: env.APP_ENV === "development",
  logLevel: env.LOG_LEVEL,
  trustProxy: env.APP_ENV !== "development",
  ...(env.SENTRY_DSN ? { reportError: (err: unknown) => Sentry.captureException(err) } : {}),
});

if (env.AUTH_MODE === "dev")
  app.log.warn("AUTH_MODE=dev: trusting x-dev-* headers. Local development only.");

const shutdown = async (signal: string) => {
  app.log.info({ signal }, "Shutting down");
  await app.close();
  await redis.quit();
  await db.close();
  await Sentry.close(2000);
  process.exit(0);
};
process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));

await app.listen({ port: env.API_PORT, host: "0.0.0.0" });
