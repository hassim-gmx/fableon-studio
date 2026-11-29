import { z } from "zod";
import { lane, workerQueue } from "./enums";

/**
 * Env validation. Every service parses its env at startup and refuses to boot on a missing or
 * malformed value. Errors name the variable, never its value.
 */

const blankToUndefined = (v: unknown): unknown =>
  typeof v === "string" && v.trim() === "" ? undefined : v;

const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess(blankToUndefined, schema.optional());
const required = <T extends z.ZodType>(schema: T) => z.preprocess(blankToUndefined, schema);

const str = z.string().trim().min(1);
const url = z.url();
const boolFlag = z.enum(["true", "false"]).transform((v) => v === "true");
const pct = z.coerce.number().int().min(1).max(100);
const usd = z.coerce.number().positive();
const queueList = z
  .string()
  .transform((v) =>
    v
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  )
  .pipe(z.array(workerQueue).min(1));

export const appEnv = z.enum(["development", "test", "staging", "production"]);

const coreShape = {
  APP_ENV: required(appEnv).default("development"),
  LOG_LEVEL: required(z.enum(["fatal", "error", "warn", "info", "debug", "trace"])).default("info"),

  DATABASE_URL: required(url),
  REDIS_URL: required(url),

  R2_ACCOUNT_ID: optional(str),
  R2_ACCESS_KEY_ID: required(str),
  R2_SECRET_ACCESS_KEY: required(str),
  R2_BUCKET: required(str),
  R2_ENDPOINT: required(url),
  R2_PUBLIC_BASE_URL: optional(url),

  TEMPORAL_ADDRESS: required(str),
  TEMPORAL_NAMESPACE: required(str),
  TEMPORAL_API_KEY: optional(str),
  TEMPORAL_TLS: required(boolFlag).default(false),
  TEMPORAL_TASK_QUEUE_PREFIX: required(z.string().regex(/^[a-z][a-z0-9-]{1,40}$/)).default(
    "storyforge",
  ),

  BUDGET_CAP_USD: required(usd).default(50),
  BUDGET_WARN_PCT: required(pct).default(70),
  BUDGET_HARD_STOP_PCT: required(pct).default(90),

  SENTRY_DSN: optional(url),

  /** Quality of the final re-render of approved library references (low = keep the approved draft). */
  LIBRARY_LOCK_QUALITY: required(z.enum(["low", "medium", "high"])).default("medium"),
} as const;

/** Rules that hold for every server service. */
function coreRules(
  env: {
    APP_ENV: z.infer<typeof appEnv>;
    TEMPORAL_TLS: boolean;
    TEMPORAL_API_KEY?: string | undefined;
    BUDGET_WARN_PCT: number;
    BUDGET_HARD_STOP_PCT: number;
  },
  ctx: z.RefinementCtx,
): void {
  if (env.BUDGET_WARN_PCT >= env.BUDGET_HARD_STOP_PCT) {
    ctx.addIssue({
      code: "custom",
      path: ["BUDGET_WARN_PCT"],
      message: "must be lower than BUDGET_HARD_STOP_PCT",
    });
  }
  if (env.TEMPORAL_API_KEY !== undefined && !env.TEMPORAL_TLS) {
    ctx.addIssue({
      code: "custom",
      path: ["TEMPORAL_TLS"],
      message: "must be true when TEMPORAL_API_KEY is set",
    });
  }
}

const isDeployed = (e: z.infer<typeof appEnv>): boolean => e === "staging" || e === "production";

export const apiEnvSchema = z
  .object({
    ...coreShape,
    API_PORT: required(z.coerce.number().int().min(1).max(65535)).default(4000),
    API_PUBLIC_URL: required(url),
    WEB_APP_URL: required(url),
    /** More web origins allowed to call the API (comma-separated), e.g. an old URL kept working. */
    CORS_EXTRA_ORIGINS: optional(str),
    CLERK_SECRET_KEY: optional(str),
    AUTH_MODE: required(z.enum(["clerk", "dev"])).default("clerk"),
    /** Signing secret for Clerk webhooks (whsec_...). */
    CLERK_WEBHOOK_SIGNING_SECRET: optional(str),
  })
  .superRefine((env, ctx) => {
    coreRules(env, ctx);
    if (env.AUTH_MODE === "dev" && env.APP_ENV !== "development" && env.APP_ENV !== "test") {
      ctx.addIssue({
        code: "custom",
        path: ["AUTH_MODE"],
        message: "dev auth is only allowed when APP_ENV is development or test",
      });
    }
    if (env.AUTH_MODE === "clerk" && env.CLERK_SECRET_KEY === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["CLERK_SECRET_KEY"],
        message: "is required when AUTH_MODE is clerk",
      });
    }
  });
export type ApiEnv = z.infer<typeof apiEnvSchema>;

export const workerEnvSchema = z
  .object({
    ...coreShape,
    /** Only workers hold the OpenAI key: the gateway runs inside worker activities. */
    OPENAI_API_KEY: optional(str),
    OPENAI_TEXT_MODEL: required(str).default("gpt-6.2-sol"),
    OPENAI_IMAGE_MODEL: required(str).default("gpt-image-2.6-sunburst"),
    OPENAI_PROJECT_ID: optional(str),
    /** Brief Rule 04: automatic attempts per item before it goes to a person. Never above 2. */
    AUTO_RETRY_MAX: required(z.coerce.number().int().min(1).max(2)).default(2),
    REVIEW_PASS_SCORE: required(z.coerce.number().int().min(0).max(100)).default(85),
    IDENTITY_SIMILARITY_MIN: optional(z.coerce.number().min(0).max(1)),
    DEFAULT_KEYFRAME_LANE: required(lane).default("live"),
    LIVE_LANE_CONCURRENCY: required(z.coerce.number().int().min(1).max(64)).default(12),
    WORKER_QUEUES: required(queueList).default([
      "workflows",
      "text",
      "vision",
      "image",
      "compose",
      "notify",
    ]),
    WORKER_HEALTH_PORT: required(z.coerce.number().int().min(1).max(65535)).default(4100),
    MODAL_SCORER_URL: optional(url),
    MODAL_SCORER_SECRET: optional(str),
    RESEND_API_KEY: optional(str),
    EMAIL_FROM: optional(str),
    /** Base URL of the web app, for links in notifications the worker writes (run updates). */
    WEB_APP_URL: required(url).default("http://localhost:3000"),
    SLACK_WEBHOOK_URL: optional(url),
    /** Signs hand-off webhooks to the voice and video tracks (HMAC-SHA256). */
    TRACK_WEBHOOK_SECRET: optional(str),
  })
  .superRefine((env, ctx) => {
    coreRules(env, ctx);
    if (isDeployed(env.APP_ENV) && env.OPENAI_API_KEY === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["OPENAI_API_KEY"],
        message: "is required in staging and production",
      });
    }
    if ((env.MODAL_SCORER_URL === undefined) !== (env.MODAL_SCORER_SECRET === undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["MODAL_SCORER_SECRET"],
        message: "MODAL_SCORER_URL and MODAL_SCORER_SECRET must be set together",
      });
    }
  });
export type WorkerEnv = z.infer<typeof workerEnvSchema>;

/** Migrations and seeding run with the owner role, never the runtime role. */
export const migratorEnvSchema = z.object({
  APP_ENV: coreShape.APP_ENV,
  DATABASE_URL_UNPOOLED: required(url),
});
export type MigratorEnv = z.infer<typeof migratorEnvSchema>;

/** Browser-safe values only. Anything here is public. */
export const webPublicEnvSchema = z.object({
  NEXT_PUBLIC_API_URL: required(url),
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: optional(str),
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: optional(str),
  NEXT_PUBLIC_SENTRY_DSN: optional(url),
});
export type WebPublicEnv = z.infer<typeof webPublicEnvSchema>;

export class EnvError extends Error {
  constructor(
    readonly service: string,
    readonly problems: readonly string[],
  ) {
    super(
      `${service} cannot start. Fix these environment variables:\n  - ${problems.join("\n  - ")}`,
    );
    this.name = "EnvError";
  }
}

/**
 * Parse env for a service. Throws EnvError listing variable names and the rule they broke.
 * Values are never included in the message.
 */
export function parseEnv<T extends z.ZodType>(
  service: string,
  schema: T,
  source: Record<string, string | undefined>,
): z.infer<T> {
  const result = schema.safeParse(source);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => {
    const name = issue.path.join(".") || "(env)";
    const raw = source[name];
    const missing = issue.code === "invalid_type" && (raw === undefined || raw.trim() === "");
    return missing ? `${name}: missing` : `${name}: ${issue.message}`;
  });
  throw new EnvError(service, [...new Set(problems)]);
}
