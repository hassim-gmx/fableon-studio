import { type Database, tables, withTenant } from "@storyforge/db";
import {
  assetWorkflowIdFor,
  boardWorkflowIdFor,
  intakeWorkflowId,
  keyframeRunWorkflowId,
  libraryWorkflowId,
  projectPurgeWorkflowId,
  storyboardsWorkflowId,
  taskQueue,
} from "@storyforge/workflows";
import type { Client as TemporalClient } from "@temporalio/client";
import { eq, sql } from "drizzle-orm";
import type { Principal } from "../auth";
import { HttpError } from "../errors";
import { auditProject } from "./audit";
import { getAccess } from "./projects";

/**
 * Delete a project for good (ADR-0010). The project is marked deleted at once, so every route
 * returns 404 and every list leaves it out; its waiting workflows are stopped; then a durable purge
 * workflow removes its rows and files. The usage ledger and the audit trail are kept.
 */
export async function deleteProject(
  db: Database,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
  confirmName: string,
  queuePrefix: string,
  traceId: string,
): Promise<void> {
  const workflowIds = await withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    if (!access.canManage)
      throw new HttpError(403, "Only the project owner or an organisation admin can delete it.");
    if (confirmName.trim() !== access.name.trim())
      throw new HttpError(422, "Type the project name exactly to delete it.");

    // Never leave paid work running for a project nobody can see.
    const busy = await tx.execute<{ what: string }>(sql`
      select 'a keyframe run' as what from keyframe_run
        where project_id = ${projectId} and status in ('scheduled', 'running', 'cancelling')
      union all select 'a storyboard' from scene
        where project_id = ${projectId} and board_status in ('generating', 'in_review')
      union all select 'a library reference' from asset
        where project_id = ${projectId} and status in ('generating', 'in_review')
      union all select 'the planner' from plan
        where project_id = ${projectId} and status = 'parsing'
      union all select 'an export' from export
        where project_id = ${projectId} and status in ('queued', 'building')
      limit 1`);
    const what = busy.rows[0]?.what;
    if (what)
      throw new HttpError(
        409,
        `Something is still being made (${what}). Stop it or let it finish, then delete.`,
      );

    const [scenes, assets, runs] = await Promise.all([
      tx
        .select({ id: tables.scene.id })
        .from(tables.scene)
        .where(eq(tables.scene.projectId, projectId)),
      tx
        .select({ id: tables.asset.id })
        .from(tables.asset)
        .where(eq(tables.asset.projectId, projectId)),
      tx
        .select({ id: tables.keyframeRun.id })
        .from(tables.keyframeRun)
        .where(eq(tables.keyframeRun.projectId, projectId)),
    ]);
    await tx
      .update(tables.project)
      .set({ status: "archived" })
      .where(eq(tables.project.id, projectId));
    await auditProject(tx, {
      tenantId: principal.tenantId,
      actorMemberId: principal.memberId,
      action: "project.deleted",
      entityType: "project",
      entityId: projectId,
      projectId,
      detail: { name: access.name },
    });
    return [
      intakeWorkflowId(projectId),
      libraryWorkflowId(projectId),
      storyboardsWorkflowId(projectId),
      ...scenes.map((s) => boardWorkflowIdFor(s.id)),
      ...assets.map((a) => assetWorkflowIdFor(a.id)),
      ...runs.map((r) => keyframeRunWorkflowId(r.id)),
    ];
  });

  // Workflows still waiting for a person (approvals, decisions) would wait forever: stop them.
  // Closed or unknown workflows are fine; the purge below runs regardless.
  await Promise.allSettled(
    workflowIds.map((id) => temporal.workflow.getHandle(id).terminate("Project deleted")),
  );
  try {
    await temporal.workflow.start("projectPurgeWorkflow", {
      taskQueue: taskQueue(queuePrefix, "workflows"),
      workflowId: projectPurgeWorkflowId(projectId),
      args: [{ tenantId: principal.tenantId, projectId, queuePrefix, traceId }],
    });
  } catch (err) {
    // A second request while the purge runs: the project is already deleted, nothing to do.
    if (!(err instanceof Error && err.name === "WorkflowExecutionAlreadyStartedError")) throw err;
  }
}
