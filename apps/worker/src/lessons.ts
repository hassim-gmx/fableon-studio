import { type Database, tables, withTenant } from "@storyforge/db";
import type { Lesson } from "@storyforge/review";
import { and, desc, eq, inArray, sql } from "drizzle-orm";

/**
 * The project's memory of corrections. Lessons are upserted (same subject, check and text adds a
 * hit), so a mistake that keeps coming back rises to the top and is the first thing later prompts
 * and reviews are told about.
 */
export function createLessons(db: Database) {
  return {
    async record(
      ref: { tenantId: string; projectId: string },
      lessons: Lesson[],
      source: "review" | "person",
      shotCode: string,
    ): Promise<void> {
      if (lessons.length === 0) return;
      const unique = [
        ...new Map(lessons.map((l) => [`${l.subject}|${l.check}|${l.text}`, l])).values(),
      ];
      await withTenant(db, ref.tenantId, (tx) =>
        tx
          .insert(tables.lesson)
          .values(
            unique.map((l) => ({
              tenantId: ref.tenantId,
              projectId: ref.projectId,
              subject: l.subject,
              check: l.check,
              text: l.text,
              source,
              lastShotCode: shotCode,
            })),
          )
          .onConflictDoUpdate({
            target: [
              tables.lesson.projectId,
              tables.lesson.subject,
              tables.lesson.check,
              tables.lesson.text,
            ],
            set: {
              hits: sql`${tables.lesson.hits} + 1`,
              lastShotCode: shotCode,
              updatedAt: sql`now()`,
            },
          }),
      );
    },

    /** The most frequent lessons for these subjects, as short sentences (at most `limit`). */
    async forSubjects(
      ref: { tenantId: string; projectId: string },
      subjects: string[],
      limit = 5,
    ): Promise<string[]> {
      if (subjects.length === 0) return [];
      const rows = await withTenant(db, ref.tenantId, (tx) =>
        tx
          .select({ text: tables.lesson.text, subject: tables.lesson.subject })
          .from(tables.lesson)
          .where(
            and(
              eq(tables.lesson.projectId, ref.projectId),
              inArray(tables.lesson.subject, subjects),
            ),
          )
          .orderBy(desc(tables.lesson.hits), desc(tables.lesson.updatedAt))
          .limit(limit),
      );
      return [...new Set(rows.map((r) => r.text))];
    },
  };
}
export type Lessons = ReturnType<typeof createLessons>;
