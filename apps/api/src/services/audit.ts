import { type Tx, tables } from "@storyforge/db";

/** Append-only audit trail (KICKOFF 4.7). Also feeds "Recent activity" on the home page. */
export type AuditAction =
  | "project.created"
  | "project.updated"
  | "project.team_changed"
  | "planner.uploaded"
  | "member.removed"
  | "plan.approved"
  | "bible.edited";

const TEXT: Record<AuditAction, string> = {
  "project.created": "created a project",
  "project.updated": "updated project settings",
  "project.team_changed": "changed the project team",
  "planner.uploaded": "uploaded the Shot Planner",
  "member.removed": "left the organisation",
  "plan.approved": "approved the plan and Production Bible",
  "bible.edited": "edited the Production Bible",
};

export function activityText(action: string): string {
  return (TEXT as Record<string, string | undefined>)[action] ?? action.replace(/[._]/g, " ");
}

export async function audit(
  tx: Tx,
  e: {
    tenantId: string;
    actorMemberId: string | null;
    action: AuditAction;
    entityType: string;
    entityId: string;
    projectId?: string | null;
    projectName?: string | null;
    detail?: Record<string, unknown>;
    traceId?: string;
  },
): Promise<void> {
  await tx.insert(tables.auditEvent).values({
    tenantId: e.tenantId,
    actorMemberId: e.actorMemberId,
    action: e.action,
    entityType: e.entityType,
    entityId: e.entityId,
    detail: {
      ...(e.detail ?? {}),
      projectId: e.projectId ?? null,
      projectName: e.projectName ?? null,
    },
    traceId: e.traceId ?? null,
  });
}
