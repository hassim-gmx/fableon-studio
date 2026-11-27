import { and, eq } from "drizzle-orm";
import { type Database, withTenant } from "../client";
import { job } from "../schema/index";

export type ClaimResult =
  | { state: "claimed"; jobId: string }
  | { state: "in_progress"; jobId: string }
  | { state: "completed"; jobId: string; responseStatus: number; responseJson: unknown }
  | { state: "conflict"; jobId: string };

export interface JobRepository {
  /**
   * Claim an idempotency key. The first caller wins; repeats with the same request get the stored
   * response; repeats with a different request body are a conflict.
   */
  claim(input: {
    tenantId: string;
    idempotencyKey: string;
    kind: string;
    requestHash: string;
  }): Promise<ClaimResult>;
  complete(input: {
    tenantId: string;
    jobId: string;
    responseStatus: number;
    responseJson: unknown;
  }): Promise<void>;
  fail(input: { tenantId: string; jobId: string; error: string }): Promise<void>;
}

export function createJobRepository(db: Database): JobRepository {
  return {
    async claim({ tenantId, idempotencyKey, kind, requestHash }) {
      return withTenant(db, tenantId, async (tx) => {
        const inserted = await tx
          .insert(job)
          .values({ tenantId, idempotencyKey, kind, requestHash, status: "running", attempt: 1 })
          .onConflictDoNothing({ target: [job.tenantId, job.idempotencyKey] })
          .returning({ id: job.id });
        const first = inserted[0];
        if (first) return { state: "claimed", jobId: first.id };

        const existing = await tx
          .select()
          .from(job)
          .where(and(eq(job.tenantId, tenantId), eq(job.idempotencyKey, idempotencyKey)))
          .limit(1);
        const row = existing[0];
        if (!row) throw new Error("idempotency row vanished during claim");
        if (row.requestHash !== requestHash) return { state: "conflict", jobId: row.id };
        if (row.status === "succeeded" && row.responseStatus !== null) {
          return {
            state: "completed",
            jobId: row.id,
            responseStatus: row.responseStatus,
            responseJson: row.responseJson,
          };
        }
        if (row.status === "failed") {
          // A failed attempt may be retried with the same key.
          await tx
            .update(job)
            .set({ status: "running", attempt: row.attempt + 1, error: null })
            .where(eq(job.id, row.id));
          return { state: "claimed", jobId: row.id };
        }
        return { state: "in_progress", jobId: row.id };
      });
    },

    async complete({ tenantId, jobId, responseStatus, responseJson }) {
      await withTenant(db, tenantId, (tx) =>
        tx
          .update(job)
          .set({ status: "succeeded", responseStatus, responseJson })
          .where(eq(job.id, jobId)),
      );
    },

    async fail({ tenantId, jobId, error }) {
      await withTenant(db, tenantId, (tx) =>
        tx
          .update(job)
          .set({ status: "failed", error: error.slice(0, 2000) })
          .where(eq(job.id, jobId)),
      );
    },
  };
}
