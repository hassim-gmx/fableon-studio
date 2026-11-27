import type { UsageLogRepository } from "@storyforge/db";
import { usageRow, type UsageRow } from "@storyforge/shared";
import type { Redis } from "ioredis";

/**
 * Writes exactly one usage_log row per model or GPU call. If Postgres is briefly unavailable the
 * row goes to a Redis outbox instead of being lost, and drainOutbox() writes it later. The model
 * call is never repeated just because the ledger write failed.
 */
export const LEDGER_OUTBOX = "sf:ledger:outbox";

export interface UsageLedger {
  record(row: UsageRow): Promise<void>;
}

export interface LedgerLogger {
  error(obj: object, msg: string): void;
}

export class DbUsageLedger implements UsageLedger {
  constructor(
    private readonly repo: UsageLogRepository,
    private readonly redis: Redis,
    private readonly log: LedgerLogger,
  ) {}

  async record(row: UsageRow): Promise<void> {
    const valid = usageRow.parse(row);
    for (let i = 0; i < 3; i++) {
      try {
        await this.repo.insert(valid);
        return;
      } catch (err) {
        if (i === 2) {
          await this.redis.lpush(LEDGER_OUTBOX, JSON.stringify(valid));
          this.log.error(
            { err, requestHash: valid.requestHash, shotId: valid.shotId },
            "usage_log write failed; row queued in the ledger outbox",
          );
          return;
        }
        await new Promise((r) => setTimeout(r, 200 * (i + 1)));
      }
    }
  }

  /** Move queued rows into Postgres. Run periodically by the worker. Returns rows written. */
  async drainOutbox(max = 500): Promise<number> {
    let written = 0;
    for (; written < max; written++) {
      const raw = await this.redis.rpop(LEDGER_OUTBOX);
      if (raw === null) break;
      const obj = JSON.parse(raw) as Record<string, unknown>;
      const parsed = usageRow.safeParse({ ...obj, time: new Date(String(obj.time)) });
      if (!parsed.success) {
        this.log.error(
          { issues: parsed.error.issues.length },
          "Dropping malformed ledger outbox row",
        );
        continue;
      }
      try {
        await this.repo.insert(parsed.data);
      } catch (err) {
        await this.redis.rpush(LEDGER_OUTBOX, raw);
        this.log.error({ err }, "Ledger outbox drain paused: database still unavailable");
        break;
      }
    }
    return written;
  }
}
