import * as Sentry from "@sentry/node";
import { createDb } from "@storyforge/db";
import { createRedis, loadRootEnv } from "@storyforge/server-kit";
import { apiEnvSchema, parseEnv } from "@storyforge/shared/env";
import { Client, Connection } from "@temporalio/client";
import { buildApp } from "./app";
import { clerkAuthenticator, devAuthenticator } from "./auth";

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

const auth =
  env.AUTH_MODE === "dev"
    ? devAuthenticator()
    : clerkAuthenticator({
        secretKey: env.CLERK_SECRET_KEY ?? "",
        db: db.db,
        authorizedParties: [env.WEB_APP_URL],
      });

const app = await buildApp({
  db: db.db,
  redis,
  redisSub,
  temporal: getTemporal,
  auth,
  queuePrefix: env.TEMPORAL_TASK_QUEUE_PREFIX,
  corsOrigins: [env.WEB_APP_URL],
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
