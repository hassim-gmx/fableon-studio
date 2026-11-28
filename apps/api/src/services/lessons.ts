import { type Database, tables, withTenant } from "@storyforge/db";
import { and, desc, eq } from "drizzle-orm";
import type { Principal } from "../auth";
import { HttpError } from "../errors";
import { auditProject } from "./audit";
import { getAccess } from "./projects";

/** What the AI has learned in a project: the corrections later prompts and reviews are told about. */
export interface LessonView {
  id: string;
  subject: string;
  subjectLabel: string;
  check: string;
  text: string;
  source: string;
  hits: number;
  lastShotCode: string | null;
  updatedAt: string;
}

const MAX_LIST = 200;

function subjectLabel(subject: string, names: Map<string, string>): string {
  if (subject === "film") return "Whole film";
  if (subject.startsWith("shot:")) return `Shot ${subject.slice(5)}`;
  if (subject.startsWith("framing:")) return `${subject.slice(8).replace(/-/g, " ")} shots`;
  return names.get(subject) ?? subject;
}

export async function listLessons(
  db: Database,
  principal: Principal,
  projectId: string,
): Promise<LessonView[]> {
  return withTenant(db, principal.tenantId, async (tx) => {
    await getAccess(tx, principal, projectId);
    const [rows, chars] = await Promise.all([
      tx
        .select()
        .from(tables.lesson)
        .where(eq(tables.lesson.projectId, projectId))
        .orderBy(desc(tables.lesson.hits), desc(tables.lesson.updatedAt))
        .limit(MAX_LIST),
      tx
        .select({ slug: tables.asset.slug, name: tables.asset.name })
        .from(tables.asset)
        .where(and(eq(tables.asset.projectId, projectId), eq(tables.asset.kind, "character"))),
    ]);
    const names = new Map(chars.map((c) => [c.slug, c.name]));
    return rows.map((r) => ({
      id: r.id,
      subject: r.subject,
      subjectLabel: subjectLabel(r.subject, names),
      check: r.check,
      text: r.text,
      source: r.source,
      hits: r.hits,
      lastShotCode: r.lastShotCode,
      updatedAt: r.updatedAt.toISOString(),
    }));
  });
}

/** A person teaches the AI a rule directly (for a character, a shot or the whole film). */
export async function addLesson(
  db: Database,
  principal: Principal,
  projectId: string,
  input: { subject: string; text: string },
): Promise<{ id: string }> {
  return withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    if (!access.canEdit) throw new HttpError(403, "Only editors can teach the AI new rules.");
    const row = await tx
      .insert(tables.lesson)
      .values({
        tenantId: principal.tenantId,
        projectId,
        subject: input.subject,
        check: "person",
        text: input.text,
        source: "person",
        // A rule a person wrote ranks above everything learned from reviews.
        hits: 100,
      })
      .onConflictDoUpdate({
        target: [
          tables.lesson.projectId,
          tables.lesson.subject,
          tables.lesson.check,
          tables.lesson.text,
        ],
        set: { hits: 100 },
      })
      .returning({ id: tables.lesson.id });
    const id = row[0]?.id ?? "";
    await auditProject(tx, {
      tenantId: principal.tenantId,
      actorMemberId: principal.memberId,
      action: "lesson.added",
      entityType: "lesson",
      entityId: id,
      projectId,
      detail: { subject: input.subject },
    });
    return { id };
  });
}

/** Forget a lesson that is wrong or no longer wanted. */
export async function removeLesson(
  db: Database,
  principal: Principal,
  projectId: string,
  lessonId: string,
): Promise<void> {
  await withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    if (!access.canEdit) throw new HttpError(403, "Only editors can remove rules.");
    const gone = await tx
      .delete(tables.lesson)
      .where(and(eq(tables.lesson.id, lessonId), eq(tables.lesson.projectId, projectId)))
      .returning({ id: tables.lesson.id });
    if (gone.length === 0) throw new HttpError(404, "That rule no longer exists.");
    await auditProject(tx, {
      tenantId: principal.tenantId,
      actorMemberId: principal.memberId,
      action: "lesson.removed",
      entityType: "lesson",
      entityId: lessonId,
      projectId,
    });
  });
}
