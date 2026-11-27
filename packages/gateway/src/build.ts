import { createUsageLogRepository, type Database } from "@storyforge/db";
import { type Logger, type ObjectStore, sha256 } from "@storyforge/server-kit";
import type { WorkerEnv } from "@storyforge/shared/env";
import type { Redis } from "ioredis";
import { BudgetGuard } from "./budget";
import { RedisResultCache } from "./cache";
import { createGateway, type Gateway, ledgerSpendSource } from "./gateway";
import { DbUsageLedger } from "./ledger";
import { Pricing } from "./pricing";
import { createModalScorer } from "./providers/modal";
import { createOpenAiProvider } from "./providers/openai";
import { RateLimiter } from "./rate-limit";

export interface BuildGatewayOptions {
  env: WorkerEnv;
  db: Database;
  redis: Redis;
  store: ObjectStore;
  log: Logger;
  pricing?: Pricing;
}

/** Wire the production gateway from validated worker env. */
export function buildGateway(opts: BuildGatewayOptions): {
  gateway: Gateway;
  ledger: DbUsageLedger;
  budget: BudgetGuard;
  pricing: Pricing;
} {
  const { env, db, redis, store, log } = opts;
  const pricing = opts.pricing ?? new Pricing();
  const repo = createUsageLogRepository(db);
  const ledger = new DbUsageLedger(repo, redis, log);
  const budget = new BudgetGuard(redis, ledgerSpendSource(repo), {
    hardStopPct: env.BUDGET_HARD_STOP_PCT,
    warnPct: env.BUDGET_WARN_PCT,
  });
  const gateway = createGateway({
    config: {
      textModel: env.OPENAI_TEXT_MODEL,
      imageModel: env.OPENAI_IMAGE_MODEL,
      scorerName: "modal-scorer",
      maxAutomaticAttempts: env.AUTO_RETRY_MAX,
      globalCapUsd: env.BUDGET_CAP_USD,
      // A short fingerprint of the key names its rate-limit buckets without exposing it.
      keyId: env.OPENAI_API_KEY ? sha256(env.OPENAI_API_KEY).slice(0, 12) : "no-key",
    },
    pricing,
    budget,
    rateLimiter: new RateLimiter(redis),
    cache: new RedisResultCache(redis),
    ledger,
    store,
    openai: env.OPENAI_API_KEY
      ? createOpenAiProvider({
          apiKey: env.OPENAI_API_KEY,
          ...(env.OPENAI_PROJECT_ID ? { project: env.OPENAI_PROJECT_ID } : {}),
        })
      : null,
    scorer:
      env.MODAL_SCORER_URL && env.MODAL_SCORER_SECRET
        ? createModalScorer(env.MODAL_SCORER_URL, env.MODAL_SCORER_SECRET)
        : null,
    log,
  });
  return { gateway, ledger, budget, pricing };
}
