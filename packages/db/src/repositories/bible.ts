import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { bibleFile, scene, shot } from "../schema/index";

/**
 * Production Bible storage: one row per file version. Writing a file whose content has not
 * changed is a no-op, so re-running intake or saving an unchanged form never creates versions.
 */

function canonical(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)),
        )
      : v,
  );
}

export const bibleSha = (json: unknown): string =>
  createHash("sha256").update(canonical(json)).digest("hex");

export interface BibleWriteResult {
  changed: string[];
  versions: Record<string, number>;
}

export async function writeBibleFiles(
  tx: Tx,
  input: {
    tenantId: string;
    projectId: string;
    files: Map<string, unknown>;
    memberId: string | null;
  },
): Promise<BibleWriteResult> {
  // One writer per project at a time, so version numbers never collide.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${"bible:" + input.projectId}, 0))`,
  );
  const current = await tx
    .select({ path: bibleFile.path, version: bibleFile.version, sha: bibleFile.sha256 })
    .from(bibleFile)
    .where(and(eq(bibleFile.projectId, input.projectId), eq(bibleFile.isCurrent, true)));
  const byPath = new Map(current.map((c) => [c.path, c]));

  const changed: string[] = [];
  const versions: Record<string, number> = {};
  for (const [path, json] of input.files) {
    const sha = bibleSha(json);
    const prev = byPath.get(path);
    if (prev?.sha === sha) {
      versions[path] = prev.version;
      continue;
    }
    const version = (prev?.version ?? 0) + 1;
    if (prev) {
      await tx
        .update(bibleFile)
        .set({ isCurrent: false })
        .where(
          and(
            eq(bibleFile.projectId, input.projectId),
            eq(bibleFile.path, path),
            eq(bibleFile.isCurrent, true),
          ),
        );
    }
    await tx.insert(bibleFile).values({
      tenantId: input.tenantId,
      projectId: input.projectId,
      path,
      version,
      json,
      sha256: sha,
      isCurrent: true,
      createdBy: input.memberId,
    });
    changed.push(path);
    versions[path] = version;
  }
  return { changed, versions };
}

export async function readBible(
  tx: Tx,
  projectId: string,
): Promise<Map<string, { version: number; json: unknown; approvedAt: Date | null }>> {
  const rows = await tx
    .select({
      path: bibleFile.path,
      version: bibleFile.version,
      json: bibleFile.json,
      approvedAt: bibleFile.approvedAt,
    })
    .from(bibleFile)
    .where(and(eq(bibleFile.projectId, projectId), eq(bibleFile.isCurrent, true)));
  return new Map(
    rows.map((r) => [r.path, { version: r.version, json: r.json, approvedAt: r.approvedAt }]),
  );
}

interface ShotJson {
  id: string;
  sceneId: string;
  ordinal: number;
  seconds: number;
  framing: string;
  camera: string;
  angle: string | null;
  cast: string[];
  location: string;
  action: string;
  dialogue: unknown;
  emotion: string;
  sound: string;
  keyframePlan: unknown;
}

interface SceneJson {
  id: string;
  name: string;
  timeOfDay: string;
  locations: string[];
}

/** Mirror scenes and shots into relational rows, which boards and runs reference by ID. */
export async function syncScenesAndShots(
  tx: Tx,
  input: { tenantId: string; projectId: string; files: Map<string, unknown> },
): Promise<void> {
  const scenes = [...input.files]
    .filter(([p]) => p.startsWith("scenes/"))
    .map(([, j]) => j as SceneJson);
  const sceneIds = new Map<string, string>();
  for (const [i, s] of scenes.entries()) {
    const rows = await tx
      .insert(scene)
      .values({
        tenantId: input.tenantId,
        projectId: input.projectId,
        code: s.id,
        name: s.name,
        ordinal: i + 1,
        timeOfDay: s.timeOfDay,
        locationSlugs: s.locations,
      })
      .onConflictDoUpdate({
        target: [scene.projectId, scene.code],
        set: {
          name: s.name,
          ordinal: i + 1,
          timeOfDay: s.timeOfDay,
          locationSlugs: s.locations,
          updatedAt: new Date(),
        },
      })
      .returning({ id: scene.id });
    if (rows[0]) sceneIds.set(s.id, rows[0].id);
  }
  for (const [path, j] of input.files) {
    if (!path.startsWith("shots/")) continue;
    const s = j as ShotJson;
    const sceneId = sceneIds.get(s.sceneId);
    if (!sceneId) continue;
    const values = {
      sceneId,
      ordinal: s.ordinal,
      seconds: s.seconds,
      framing: s.framing,
      camera: s.camera,
      angle: s.angle,
      action: s.action,
      dialogue: s.dialogue,
      emotion: s.emotion,
      sound: s.sound,
      castSlugs: s.cast,
      locationSlug: s.location,
      keyframePlan: s.keyframePlan,
    };
    await tx
      .insert(shot)
      .values({ tenantId: input.tenantId, projectId: input.projectId, code: s.id, ...values })
      .onConflictDoUpdate({
        target: [shot.projectId, shot.code],
        set: { ...values, updatedAt: new Date() },
      });
  }
}
