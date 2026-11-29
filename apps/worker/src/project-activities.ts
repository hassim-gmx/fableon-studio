import { type Database, tables, withTenant } from "@storyforge/db";
import type { ObjectStore } from "@storyforge/server-kit";
import type { ProjectActivities } from "@storyforge/workflows";
import { and, eq } from "drizzle-orm";

/**
 * Purge of a deleted project (ADR-0010). Only an archived project is purged, so a stray call can
 * never remove a live one. Its own files go first (planners, exports), then the project row, whose
 * foreign keys cascade to every table that belongs to it. The usage ledger and audit trail have no
 * foreign key to the project and stay, for billing and accountability.
 */
export function createProjectActivities(deps: {
  db: Database;
  store: ObjectStore;
}): ProjectActivities {
  const { db, store } = deps;
  return {
    async projectPurge({ tenantId, projectId }) {
      const found = await withTenant(db, tenantId, async (tx) => {
        const p = (
          await tx
            .select({ status: tables.project.status })
            .from(tables.project)
            .where(eq(tables.project.id, projectId))
            .limit(1)
        )[0];
        if (!p) return null;
        if (p.status !== "archived") throw new Error("Only a deleted project can be purged");
        const [plans, exports] = await Promise.all([
          tx
            .select({ key: tables.plan.sourceObjectKey })
            .from(tables.plan)
            .where(eq(tables.plan.projectId, projectId)),
          tx
            .select({ zip: tables.exportJob.objectKey, manifest: tables.exportJob.manifestKey })
            .from(tables.exportJob)
            .where(eq(tables.exportJob.projectId, projectId)),
        ]);
        return [...plans.map((r) => r.key), ...exports.flatMap((r) => [r.zip, r.manifest])].filter(
          (k): k is string => Boolean(k),
        );
      });
      // Already purged: a retry or a repeated request.
      if (!found) return { files: 0, purged: false };

      // HACKATHON-SHORTCUT: images, masks and boards are stored by content and can be shared by
      // projects in the same organisation, so they stay. Production fix: a scheduled sweep that
      // deletes objects no row references any more.
      // The worker heartbeats every activity (heartbeat.ts), so a dead worker is noticed quickly.
      let files = 0;
      for (const key of [...new Set(found)]) {
        await store.delete(key);
        files += 1;
      }
      await withTenant(db, tenantId, (tx) =>
        tx
          .delete(tables.project)
          .where(and(eq(tables.project.id, projectId), eq(tables.project.status, "archived"))),
      );
      return { files, purged: true };
    },
  };
}
