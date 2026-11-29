import {
  buildBible,
  enrichPlan,
  extractPlan,
  plannerDoc,
  type StructuredCall,
  resolveNames,
  validatePlan,
} from "@storyforge/bible";
import { extractPdfText } from "@storyforge/bible/pdf";
import {
  type Database,
  syncScenesAndShots,
  tables,
  withTenant,
  writeBibleFiles,
} from "@storyforge/db";
import type { Gateway } from "@storyforge/gateway";
import { type ObjectStore, publishProjectEvent, type Redis } from "@storyforge/server-kit";
import type { IntakeActivities, IntakeRef } from "@storyforge/workflows";
import { and, eq, sql } from "drizzle-orm";

export interface IntakeDeps {
  db: Database;
  redis: Redis;
  store: ObjectStore;
  gateway: Gateway;
}

/**
 * Intake activities. Each is idempotent: re-running one rewrites the same plan row and, through
 * content hashes, creates no new Bible versions when nothing changed. Model calls go through the
 * gateway with shot tag PLAN, so they are budgeted, cached and logged.
 */
export function createIntakeActivities(deps: IntakeDeps): IntakeActivities {
  const { db, redis, store, gateway } = deps;

  async function loadPlan(ref: IntakeRef) {
    return withTenant(db, ref.tenantId, async (tx) => {
      const plan = (
        await tx
          .select()
          .from(tables.plan)
          .where(
            and(eq(tables.plan.projectId, ref.projectId), eq(tables.plan.version, ref.planVersion)),
          )
          .limit(1)
      )[0];
      const project = (
        await tx
          .select({ cap: tables.project.budgetCapUsd })
          .from(tables.project)
          .where(eq(tables.project.id, ref.projectId))
          .limit(1)
      )[0];
      if (!plan) throw new Error(`Plan v${ref.planVersion} not found`);
      return { plan, capUsd: project?.cap ?? null };
    });
  }

  async function setPlan(
    ref: IntakeRef,
    patch: Partial<typeof tables.plan.$inferInsert>,
  ): Promise<void> {
    await withTenant(db, ref.tenantId, async (tx) => {
      await tx
        .update(tables.plan)
        .set(patch)
        .where(
          and(eq(tables.plan.projectId, ref.projectId), eq(tables.plan.version, ref.planVersion)),
        );
      await tx
        .update(tables.project)
        .set({ updatedAt: new Date() })
        .where(eq(tables.project.id, ref.projectId));
    });
    await publishProjectEvent(redis, {
      type: "project.updated",
      projectId: ref.projectId,
      at: new Date().toISOString(),
    });
  }

  const caller =
    (ref: IntakeRef, attempt: number, capUsd: number | null): StructuredCall =>
    async (req) => {
      const r = await gateway.text({
        tenantId: ref.tenantId,
        projectId: ref.projectId,
        shotId: "PLAN",
        step: req.step,
        lane: "live",
        attempt,
        budget: { projectCapUsd: capUsd },
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.user },
        ],
        schema: req.schema,
        schemaName: req.schemaName,
        maxOutputTokens: req.maxOutputTokens,
      });
      return r.json;
    };

  return {
    async intakeParse(input) {
      const { plan, capUsd } = await loadPlan(input);
      await setPlan(input, { status: "parsing" });
      const bytes = await store.get(plan.sourceObjectKey);
      if (!bytes) throw new Error("The planner file is missing from storage");
      const pdf = await extractPdfText(bytes);
      // Stored with short names resolved ("Ren" -> "Ren Takeda"), so every screen shows one name.
      const parsed = resolveNames(
        await extractPlan(caller(input, input.attempt, capUsd), pdf.pages.join("\n\n")),
      );
      const report = validatePlan(parsed);
      const shots = parsed.scenes.flatMap((s) => s.shots);
      await setPlan(input, {
        parsedJson: parsed,
        pageCount: pdf.pageCount,
        headerCounts: {
          scenes: parsed.scenes.length,
          shots: shots.length,
          dialogueLines: shots.filter((s) => s.dialogue !== null).length,
          runtimeSeconds: shots.reduce((a, s) => a + s.seconds, 0),
        },
        validationJson: { ...(plan.validationJson as Record<string, unknown> | null), report },
      });
    },

    async intakeBible(input) {
      const { plan, capUsd } = await loadPlan(input);
      const parsed = plannerDoc.parse(plan.parsedJson);
      const report = validatePlan(parsed);
      const enrichment = await enrichPlan(
        caller(input, input.attempt, capUsd),
        parsed,
        report.suggestedExtras,
      );
      const files = buildBible(parsed, enrichment, { acceptedExtras: report.suggestedExtras });
      await withTenant(db, input.tenantId, async (tx) => {
        await writeBibleFiles(tx, {
          tenantId: input.tenantId,
          projectId: input.projectId,
          files,
          memberId: null,
        });
        await syncScenesAndShots(tx, {
          tenantId: input.tenantId,
          projectId: input.projectId,
          files,
        });
      });
      await setPlan(input, { status: "parsed" });
    },

    async intakeFailed(input) {
      const { plan } = await loadPlan(input);
      await setPlan(input, {
        status: "failed",
        validationJson: {
          ...(plan.validationJson as Record<string, unknown> | null),
          error: input.reason.slice(0, 500),
        },
      });
    },

    async intakeApprove(input) {
      await withTenant(db, input.tenantId, async (tx) => {
        const now = new Date();
        const plan = (
          await tx
            .update(tables.plan)
            .set({ status: "approved", approvedAt: now, approvedBy: input.memberId })
            .where(
              and(
                eq(tables.plan.projectId, input.projectId),
                eq(tables.plan.version, input.planVersion),
                eq(tables.plan.status, "parsed"),
              ),
            )
            .returning({ id: tables.plan.id })
        )[0];
        if (!plan) return; // already approved (signal replay) or superseded
        await tx
          .update(tables.bibleFile)
          .set({ approvedAt: now })
          .where(
            and(
              eq(tables.bibleFile.projectId, input.projectId),
              eq(tables.bibleFile.isCurrent, true),
              sql`${tables.bibleFile.approvedAt} is null`,
            ),
          );
        await tx.insert(tables.approval).values({
          tenantId: input.tenantId,
          projectId: input.projectId,
          entityType: "plan",
          entityId: plan.id,
          versionId: plan.id,
          decision: "approved",
          actorMemberId: input.memberId,
        });
        const project = (
          await tx
            .select({ name: tables.project.name })
            .from(tables.project)
            .where(eq(tables.project.id, input.projectId))
            .limit(1)
        )[0];
        await tx.insert(tables.auditEvent).values({
          tenantId: input.tenantId,
          actorMemberId: input.memberId,
          action: "plan.approved",
          entityType: "plan",
          entityId: plan.id,
          detail: {
            projectId: input.projectId,
            projectName: project?.name ?? null,
            version: input.planVersion,
          },
        });
        await tx
          .update(tables.project)
          .set({ currentStep: "library", updatedAt: now })
          .where(eq(tables.project.id, input.projectId));
      });
      await publishProjectEvent(redis, {
        type: "project.updated",
        projectId: input.projectId,
        at: new Date().toISOString(),
      });
    },
  };
}
