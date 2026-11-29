import {
  bibleSummary,
  plannerDoc,
  schemaFor,
  validatePlan,
  type ValidationReport,
} from "@storyforge/bible";
import { type Database, readBible, tables, withTenant, writeBibleFiles } from "@storyforge/db";
import { publishProjectEvent, type Redis } from "@storyforge/server-kit";
import { intakeWorkflowId, taskQueue } from "@storyforge/workflows";
import type { Client as TemporalClient } from "@temporalio/client";
import { eq, sql } from "drizzle-orm";
import type { Principal } from "../auth";
import { HttpError } from "../errors";
import { audit } from "./audit";
import { getAccess } from "./projects";

/** Intake: start the workflow, read the plan and Bible, edit Bible files, approve. */

export async function startIntake(
  temporal: TemporalClient,
  queuePrefix: string,
  maxAttempts: number,
  ref: { tenantId: string; projectId: string; planVersion: number },
): Promise<void> {
  // One intake per project: a newer planner version replaces a running intake.
  await temporal.workflow.start("intakeWorkflow", {
    taskQueue: taskQueue(queuePrefix, "workflows"),
    workflowId: intakeWorkflowId(ref.projectId),
    args: [{ ...ref, queuePrefix, maxAttempts }],
    workflowIdConflictPolicy: "TERMINATE_EXISTING",
    workflowIdReusePolicy: "ALLOW_DUPLICATE",
  });
}

export interface PlanView {
  version: number;
  status: "uploaded" | "parsing" | "parsed" | "failed" | "approved";
  error: string | null;
  report: ValidationReport | null;
  summary: ReturnType<typeof bibleSummary> | null;
  bible: Record<string, { version: number; json: unknown }>;
  canEdit: boolean;
}

function currentReport(parsedJson: unknown): ValidationReport | null {
  const parsed = plannerDoc.safeParse(parsedJson);
  return parsed.success ? validatePlan(parsed.data) : null;
}

export async function getPlan(
  db: Database,
  principal: Principal,
  projectId: string,
): Promise<PlanView | null> {
  return withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    const plan = (
      await tx
        .select()
        .from(tables.plan)
        .where(eq(tables.plan.projectId, projectId))
        .orderBy(sql`${tables.plan.version} desc`)
        .limit(1)
    )[0];
    if (!plan) return null;
    const v = (plan.validationJson ?? {}) as { report?: ValidationReport; error?: string };
    const files = await readBible(tx, projectId);
    const map = new Map([...files].map(([p, f]) => [p, f.json]));
    return {
      version: plan.version,
      status: plan.status,
      error: v.error ?? null,
      // Checked again on every read (pure, no model call), so a fixed rule clears old warnings.
      report: currentReport(plan.parsedJson) ?? v.report ?? null,
      summary: files.size > 0 ? bibleSummary(map) : null,
      bible: Object.fromEntries(
        [...files].map(([p, f]) => [p, { version: f.version, json: f.json }]),
      ),
      canEdit: access.canEdit,
    };
  });
}

const EDITABLE =
  /^(film|style|continuity|characters\/[a-z0-9-]+|locations\/[a-z0-9-]+|scenes\/S\d{2}|shots\/S\d{2}_SH\d{2})$/;

export async function editBibleFile(
  db: Database,
  redis: Redis,
  principal: Principal,
  projectId: string,
  path: string,
  json: unknown,
  traceId: string,
): Promise<{ version: number; changed: boolean }> {
  if (!EDITABLE.test(path)) throw new HttpError(400, "That is not a Production Bible file.");
  const parsed = schemaFor(path).safeParse(json);
  if (!parsed.success)
    throw new HttpError(
      422,
      `That change does not fit the ${path} file: ${parsed.error.issues[0]?.message ?? "invalid"}`,
    );
  const result = await withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    if (!access.canEdit)
      throw new HttpError(403, "Only owners and editors can edit the Production Bible.");
    const existing = await readBible(tx, projectId);
    if (!existing.has(path)) throw new HttpError(404, "That Bible file does not exist yet.");
    const r = await writeBibleFiles(tx, {
      tenantId: principal.tenantId,
      projectId,
      files: new Map([[path, parsed.data]]),
      memberId: principal.memberId,
    });
    if (r.changed.length > 0) {
      await audit(tx, {
        tenantId: principal.tenantId,
        actorMemberId: principal.memberId,
        action: "bible.edited",
        entityType: "bible_file",
        entityId: projectId,
        projectId,
        projectName: access.name,
        detail: { path, version: r.versions[path] },
        traceId,
      });
    }
    return { version: r.versions[path] ?? 0, changed: r.changed.length > 0 };
  });
  if (result.changed)
    await publishProjectEvent(redis, {
      type: "project.updated",
      projectId,
      at: new Date().toISOString(),
    });
  return result;
}

export async function approvePlan(
  db: Database,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
): Promise<{ status: "approving" }> {
  await withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    if (!access.canEdit) throw new HttpError(403, "Only owners and editors can approve the plan.");
    const plan = (
      await tx
        .select({ status: tables.plan.status })
        .from(tables.plan)
        .where(eq(tables.plan.projectId, projectId))
        .orderBy(sql`${tables.plan.version} desc`)
        .limit(1)
    )[0];
    if (plan?.status === "approved") throw new HttpError(409, "The plan is already approved.");
    if (plan?.status !== "parsed")
      throw new HttpError(409, "The plan is not ready for approval yet.");
  });
  // The workflow owns the state change; the signal is delivered durably even if a worker restarts.
  await temporal.workflow
    .getHandle(intakeWorkflowId(projectId))
    .signal("approvePlan", { memberId: principal.memberId });
  return { status: "approving" };
}
