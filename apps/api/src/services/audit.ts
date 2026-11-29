import { type Tx, tables } from "@storyforge/db";
import { eq } from "drizzle-orm";

/** Append-only audit trail (KICKOFF 4.7). Also feeds "Recent activity" on the home page. */
export type AuditAction =
  | "project.created"
  | "project.updated"
  | "project.team_changed"
  | "planner.uploaded"
  | "member.removed"
  | "plan.approved"
  | "bible.edited"
  | "library.approved"
  | "board.approved"
  | "panel.approved"
  | "keyframes.approved"
  | "keyframe.accepted"
  | "run.started"
  | "run.finished"
  | "run.stopped"
  | "export.ready"
  | "project.deleted"
  | "lesson.added"
  | "lesson.removed";

type Detail = Record<string, unknown>;
const str = (d: Detail, k: string) => (typeof d[k] === "string" ? d[k] : "");
const num = (d: Detail, k: string) => (typeof d[k] === "number" ? d[k] : 0);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const TEXT: Record<AuditAction, (d: Detail) => string> = {
  "project.created": () => "created a project",
  "project.updated": () => "updated project settings",
  "project.team_changed": () => "changed the project team",
  "planner.uploaded": () => "uploaded the Shot Planner",
  "member.removed": () => "left the organisation",
  "plan.approved": () => "approved the plan and Production Bible",
  "bible.edited": () => "edited the Production Bible",
  "library.approved": (d) =>
    num(d, "count") > 1
      ? `approved ${plural(num(d, "count"), "library reference", "library references")}`
      : `approved ${str(d, "name") || "a library reference"}`,
  "board.approved": (d) => `approved the ${str(d, "scene")} storyboard`,
  "panel.approved": (d) => `approved panel ${str(d, "shot")}`,
  "keyframes.approved": (d) =>
    `approved ${plural(num(d, "count"), "keyframe", "keyframes")}${str(d, "scene") ? ` in ${str(d, "scene")}` : ""}`,
  "keyframe.accepted": (d) => `accepted keyframe ${str(d, "shot")}`,
  "run.started": (d) =>
    `started a keyframe run (${plural(num(d, "scenes"), "scene", "scenes")}, ${plural(num(d, "keyframes"), "keyframe", "keyframes")})`,
  "run.finished": (d) => `finished the keyframe run${str(d, "note") ? `: ${str(d, "note")}` : ""}`,
  "run.stopped": (d) => `stopped the keyframe run${str(d, "note") ? `: ${str(d, "note")}` : ""}`,
  "export.ready": (d) => `built an export (${plural(num(d, "files"), "file", "files")})`,
  "project.deleted": (d) => `deleted the project ${str(d, "name")}`.trim(),
  "lesson.added": () => "taught the AI a new rule",
  "lesson.removed": () => "removed a rule the AI had learned",
};

/** Actions shown in "Recent activity". Run monitor lines and other internal rows stay out. */
export const ACTIVITY_ACTIONS = Object.keys(TEXT) as AuditAction[];

export function activityText(action: string, detail: unknown = {}): string {
  const f = (TEXT as Record<string, ((d: Detail) => string) | undefined>)[action];
  return f ? f((detail ?? {}) as Detail) : action.replace(/[._]/g, " ");
}

/** Audit a project event with the project's name, for the activity feed. */
export async function auditProject(
  tx: Tx,
  e: {
    tenantId: string;
    actorMemberId: string | null;
    action: AuditAction;
    entityType: string;
    entityId: string;
    projectId: string;
    detail?: Record<string, unknown>;
  },
): Promise<void> {
  const p = (
    await tx
      .select({ name: tables.project.name })
      .from(tables.project)
      .where(eq(tables.project.id, e.projectId))
      .limit(1)
  )[0];
  await audit(tx, { ...e, projectName: p?.name ?? null });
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
