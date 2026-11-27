import { and, eq, sql } from "drizzle-orm";
import type { UsageRow } from "@storyforge/shared";
import { type Database, withTenant } from "../client";
import { usageLog } from "../schema/index";

export const toMicros = (usd: number): number => Math.round(usd * 1_000_000);

export interface UsageLogRepository {
  insert(row: UsageRow): Promise<void>;
  /** Settled spend in micro-dollars for a budget scope. Used to hydrate the Redis budget guard. */
  settledMicros(scope: SpendScope): Promise<number>;
}

export type SpendScope =
  | { kind: "global" }
  | { kind: "tenant"; tenantId: string }
  | { kind: "project"; tenantId: string; projectId: string }
  | { kind: "run"; tenantId: string; runId: string };

export function createUsageLogRepository(db: Database): UsageLogRepository {
  return {
    async insert(row) {
      await withTenant(db, row.tenantId, async (tx) => {
        await tx.insert(usageLog).values({
          time: row.time,
          tenantId: row.tenantId,
          projectId: row.projectId,
          jobId: row.jobId,
          runId: row.runId,
          shotId: row.shotId,
          step: row.step,
          model: row.model,
          inputTokens: row.inputTokens,
          outputTokens: row.outputTokens,
          images: row.images,
          gpuSeconds: row.gpuSeconds,
          costUsd: row.costUsd,
          costMicros: toMicros(row.costUsd),
          lane: row.lane,
          quality: row.quality,
          attempt: row.attempt,
          cacheHit: row.cacheHit,
          requestHash: row.requestHash,
          note: row.note,
        });
      });
    },

    async settledMicros(scope) {
      if (scope.kind === "global") {
        // The shared model key spans tenants; a SECURITY DEFINER function returns only the total.
        const res = await db.execute<{ total: string | null }>(
          sql`select app_global_spend_micros() as total`,
        );
        return Number(res.rows[0]?.total ?? 0);
      }
      return withTenant(db, scope.tenantId, async (tx) => {
        const where =
          scope.kind === "tenant"
            ? eq(usageLog.tenantId, scope.tenantId)
            : scope.kind === "project"
              ? and(eq(usageLog.tenantId, scope.tenantId), eq(usageLog.projectId, scope.projectId))
              : and(eq(usageLog.tenantId, scope.tenantId), eq(usageLog.runId, scope.runId));
        const rows = await tx
          .select({ total: sql<string | null>`coalesce(sum(${usageLog.costMicros}), 0)` })
          .from(usageLog)
          .where(where);
        return Number(rows[0]?.total ?? 0);
      });
    },
  };
}
