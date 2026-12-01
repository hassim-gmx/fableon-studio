import { sceneSrt, timeline } from "@storyforge/compose/text";
import { type Database, tables, withTenant } from "@storyforge/db";
import { type ObjectStore, publishProjectEvent, type Redis } from "@storyforge/server-kit";
import { problemArea } from "@storyforge/review";
import { taskQueue } from "@storyforge/workflows";
import type { Client as TemporalClient } from "@temporalio/client";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Principal } from "../auth";
import { HttpError } from "../errors";
import { type CheckView, checkList, suggestionList } from "./boards";
import { auditProject } from "./audit";
import { getAccess } from "./projects";

/**
 * Review keyframes (KICKOFF 2.4 step 10) and the animatic (step 11). A keyframe's versions are
 * every attempt across runs and redraws; the newest is current. Approval is per keyframe, per
 * scene, or for every passed one; approving a failed keyframe needs an explicit "accept anyway".
 */

const URL_TTL = 600;
/** A person's redraw: a small patch edit, a locate call and a review with the scene. */
export const REDRAW_ESTIMATE_USD = 0.08;

export interface KeyframeVersionView {
  id: string;
  version: number;
  url: string | null;
  status: string;
  createdAt: string;
  comment: string | null;
  review: {
    verdict: string;
    score: number;
    note: string;
    checks: CheckView[];
    suggestions: string[];
    fixArea: { x: number; y: number; w: number; h: number } | null;
    scorer: "on" | "off";
  } | null;
  costUsd: number;
  quality: string | null;
}

export interface KeyframeItemView {
  shotId: string;
  code: string;
  slot: "start" | "end";
  label: string;
  runId: string;
  status: string;
  panelUrl: string | null;
  openComments: number;
  current: KeyframeVersionView;
  versions: KeyframeVersionView[];
}

export interface KeyframesView {
  canEdit: boolean;
  redrawEstimateUsd: number;
  scenes: {
    sceneId: string;
    code: string;
    name: string;
    total: number;
    approved: number;
    passed: number;
    needsHuman: number;
    items: KeyframeItemView[];
  }[];
}

export async function getKeyframes(
  db: Database,
  store: ObjectStore,
  principal: Principal,
  projectId: string,
): Promise<KeyframesView> {
  const data = await withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    const scenes = await tx
      .select()
      .from(tables.scene)
      .where(eq(tables.scene.projectId, projectId))
      .orderBy(asc(tables.scene.ordinal));
    const shots = await tx
      .select({
        id: tables.shot.id,
        code: tables.shot.code,
        sceneId: tables.shot.sceneId,
        ordinal: tables.shot.ordinal,
        panelKey: tables.panelVersion.imageKey,
      })
      .from(tables.shot)
      .leftJoin(tables.panelVersion, eq(tables.panelVersion.id, tables.shot.currentPanelVersionId))
      .where(eq(tables.shot.projectId, projectId))
      .orderBy(asc(tables.shot.ordinal));
    const kfs = await tx
      .select({ k: tables.keyframe, r: tables.review })
      .from(tables.keyframe)
      .innerJoin(tables.keyframeRun, eq(tables.keyframeRun.id, tables.keyframe.runId))
      .leftJoin(tables.review, eq(tables.review.id, tables.keyframe.reviewId))
      .where(eq(tables.keyframeRun.projectId, projectId))
      .orderBy(desc(tables.keyframe.createdAt));
    const threads = await tx
      .select({ targetId: tables.commentThread.targetId, n: sql<string>`count(*)` })
      .from(tables.commentThread)
      .where(
        and(
          eq(tables.commentThread.projectId, projectId),
          eq(tables.commentThread.targetType, "keyframe"),
          eq(tables.commentThread.status, "open"),
        ),
      )
      .groupBy(tables.commentThread.targetId);
    return { access, scenes, shots, kfs, threads };
  });

  const sign = (key: string | null) =>
    key ? store.presignGet(key, URL_TTL) : Promise.resolve(null);
  const scenes: KeyframesView["scenes"] = [];
  for (const sc of data.scenes) {
    const items: KeyframeItemView[] = [];
    for (const sh of data.shots.filter((x) => x.sceneId === sc.id)) {
      for (const slot of ["start", "end"] as const) {
        const rows = data.kfs.filter(
          (x) => x.k.shotId === sh.id && x.k.slot === slot && x.k.imageKey,
        );
        if (rows.length === 0) continue;
        const versions: KeyframeVersionView[] = [];
        for (const [i, { k, r }] of rows.entries()) {
          const checks = r ? checkList(r.checksJson) : [];
          versions.push({
            id: k.id,
            version: rows.length - i,
            url: await sign(k.imageKey),
            status: k.status,
            createdAt: k.createdAt.toISOString(),
            comment: (k.promptSpecJson as { fixDelta?: string | null } | null)?.fixDelta ?? null,
            review: r
              ? {
                  verdict: r.verdict,
                  score: r.score,
                  note: r.note,
                  checks,
                  suggestions: r.verdict === "pass" ? [] : suggestionList(r.scoresJson, r.fixDelta),
                  fixArea: problemArea(
                    checks.filter((c) => c.verdict !== "pass").map((c) => c.region),
                  ),
                  scorer:
                    (r.scoresJson as { scorer?: string } | null)?.scorer === "off" ? "off" : "on",
                }
              : null,
            costUsd: k.costUsd,
            quality: k.quality,
          });
        }
        const current = versions[0];
        const first = rows[0];
        if (!current || !first) continue;
        items.push({
          shotId: sh.id,
          code: sh.code,
          slot,
          label: slot === "end" ? `${sh.code} end` : sh.code,
          runId: first.k.runId,
          status: current.status,
          panelUrl: await sign(sh.panelKey),
          openComments: Number(data.threads.find((t) => t.targetId === sh.id)?.n ?? 0),
          current,
          versions: versions.slice(0, 6),
        });
      }
    }
    if (items.length === 0) continue;
    scenes.push({
      sceneId: sc.id,
      code: sc.code,
      name: sc.name,
      total: items.length,
      approved: items.filter((i) => i.status === "approved").length,
      passed: items.filter((i) => i.status === "awaiting_approval").length,
      needsHuman: items.filter((i) => ["needs_human", "failed"].includes(i.status)).length,
      items,
    });
  }
  return { canEdit: data.access.canEdit, redrawEstimateUsd: REDRAW_ESTIMATE_USD, scenes };
}

async function forEdit(db: Database, principal: Principal, projectId: string) {
  return withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    if (!access.canEdit)
      throw new HttpError(403, "Only owners and editors can approve or redraw keyframes.");
  });
}

/** The keyframe, checked to belong to the project, with its shot and review verdict. */
async function keyframeOf(
  db: Database,
  principal: Principal,
  projectId: string,
  keyframeId: string,
) {
  const row = (
    await withTenant(db, principal.tenantId, (tx) =>
      tx
        .select({
          k: tables.keyframe,
          code: tables.shot.code,
          sceneId: tables.shot.sceneId,
          verdict: tables.review.verdict,
        })
        .from(tables.keyframe)
        .innerJoin(tables.keyframeRun, eq(tables.keyframeRun.id, tables.keyframe.runId))
        .innerJoin(tables.shot, eq(tables.shot.id, tables.keyframe.shotId))
        .leftJoin(tables.review, eq(tables.review.id, tables.keyframe.reviewId))
        .where(and(eq(tables.keyframe.id, keyframeId), eq(tables.keyframeRun.projectId, projectId)))
        .limit(1),
    )
  )[0];
  if (!row) throw new HttpError(404, "That keyframe does not exist.");
  return row;
}

async function changed(redis: Redis, projectId: string) {
  await publishProjectEvent(redis, {
    type: "project.updated",
    projectId,
    at: new Date().toISOString(),
  });
}

export async function approveKeyframe(
  db: Database,
  redis: Redis,
  principal: Principal,
  projectId: string,
  keyframeId: string,
  override: boolean,
): Promise<void> {
  await forEdit(db, principal, projectId);
  const row = await keyframeOf(db, principal, projectId, keyframeId);
  if (row.k.status === "approved") return;
  if (["generating", "in_review"].includes(row.k.status))
    throw new HttpError(409, "This keyframe is still being drawn or reviewed.");
  const failed = row.k.status !== "awaiting_approval";
  if (failed && !override)
    throw new HttpError(409, `${row.code} did not pass AI review. Confirm to accept it anyway.`);
  await withTenant(db, principal.tenantId, async (tx) => {
    await tx
      .update(tables.keyframe)
      .set({ status: "approved" })
      .where(eq(tables.keyframe.id, keyframeId));
    await tx.insert(tables.approval).values({
      tenantId: principal.tenantId,
      projectId,
      entityType: "keyframe",
      entityId: row.k.shotId,
      versionId: keyframeId,
      decision: failed ? "accepted_anyway" : "approved",
      comment: failed ? "Accepted although the AI review did not pass" : null,
      actorMemberId: principal.memberId,
    });
    await auditProject(tx, {
      tenantId: principal.tenantId,
      actorMemberId: principal.memberId,
      action: failed ? "keyframe.accepted" : "keyframes.approved",
      entityType: "keyframe",
      entityId: keyframeId,
      projectId,
      detail: { shot: row.k.slot === "end" ? `${row.code} end` : row.code, count: 1 },
    });
  });
  await changed(redis, projectId);
}

/** Approve every passed current keyframe, in one scene or in the whole project. */
export async function approvePassed(
  db: Database,
  redis: Redis,
  principal: Principal,
  projectId: string,
  sceneId: string | null,
): Promise<{ approved: number }> {
  await forEdit(db, principal, projectId);
  const n = await withTenant(db, principal.tenantId, async (tx) => {
    // Current = newest version per shot and slot.
    const rows = await tx.execute<{ id: string; shot_id: string }>(sql`
      select distinct on (k.shot_id, k.slot) k.id, k.shot_id, k.status
      from keyframe k
      join keyframe_run r on r.id = k.run_id
      join shot s on s.id = k.shot_id
      where r.project_id = ${projectId} and k.image_key is not null
        ${sceneId ? sql`and s.scene_id = ${sceneId}` : sql``}
      order by k.shot_id, k.slot, k.created_at desc`);
    const ids = (rows.rows as { id: string; shot_id: string; status: string }[])
      .filter((r) => r.status === "awaiting_approval")
      .map((r) => r.id);
    if (ids.length === 0) return 0;
    await tx
      .update(tables.keyframe)
      .set({ status: "approved" })
      .where(inArray(tables.keyframe.id, ids));
    await tx.insert(tables.approval).values({
      tenantId: principal.tenantId,
      projectId,
      entityType: sceneId ? "keyframe_scene" : "keyframe_all",
      entityId: sceneId ?? projectId,
      decision: "approved",
      comment: `Approved ${ids.length} passed keyframes`,
      actorMemberId: principal.memberId,
    });
    const sc = sceneId
      ? (
          await tx
            .select({ code: tables.scene.code })
            .from(tables.scene)
            .where(eq(tables.scene.id, sceneId))
            .limit(1)
        )[0]
      : undefined;
    await auditProject(tx, {
      tenantId: principal.tenantId,
      actorMemberId: principal.memberId,
      action: "keyframes.approved",
      entityType: sceneId ? "scene" : "project",
      entityId: sceneId ?? projectId,
      projectId,
      detail: { count: ids.length, scene: sc?.code ?? "" },
    });
    return ids.length;
  });
  await changed(redis, projectId);
  return { approved: n };
}

export async function redrawKeyframe(
  db: Database,
  redis: Redis,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
  keyframeId: string,
  queuePrefix: string,
  change: {
    comment: string;
    area: { x: number; y: number; w: number; h: number } | null;
    fixChecks?: "all" | string[] | null;
  },
): Promise<void> {
  await forEdit(db, principal, projectId);
  const row = await keyframeOf(db, principal, projectId, keyframeId);
  if (["generating", "in_review"].includes(row.k.status))
    throw new HttpError(409, "This keyframe is already being redrawn.");
  if (!row.k.imageKey) throw new HttpError(409, "This keyframe has no image to change yet.");
  const max = await withTenant(db, principal.tenantId, (tx) =>
    tx
      .select({ n: sql<string>`coalesce(max(${tables.keyframe.attempt}), 0)` })
      .from(tables.keyframe)
      .where(
        and(
          eq(tables.keyframe.runId, row.k.runId),
          eq(tables.keyframe.shotId, row.k.shotId),
          eq(tables.keyframe.slot, row.k.slot),
        ),
      ),
  );
  const rowAttempt = Number(max[0]?.n ?? 0) + 1;
  const previous = row.k.status as "awaiting_approval" | "needs_human" | "approved" | "failed";
  try {
    await temporal.workflow.start("keyframeRedrawWorkflow", {
      taskQueue: taskQueue(queuePrefix, "workflows"),
      // One redraw per version at a time: a double click cannot start two while one runs. A
      // redraw that ended without a new version (for example the image API refused it) may be
      // tried again: a successful one adds a version, so the next attempt gets a new ID.
      workflowId: `keyframe-redraw-${keyframeId}-${rowAttempt}`,
      args: [
        {
          tenantId: principal.tenantId,
          projectId,
          runId: row.k.runId,
          queuePrefix,
          keyframeId,
          previousStatus: previous,
          item: { shotId: row.k.shotId, code: row.code, slot: row.k.slot },
          sceneId: row.sceneId,
          comment: change.comment,
          area: change.area,
          rowAttempt,
          fixChecks: change.fixChecks ?? null,
        },
      ],
      workflowIdReusePolicy: "ALLOW_DUPLICATE",
    });
  } catch (err) {
    if (err instanceof Error && err.name === "WorkflowExecutionAlreadyStartedError")
      throw new HttpError(409, "This keyframe is already being redrawn.");
    throw err;
  }
  // Show it at once; the workflow sets the same state.
  await withTenant(db, principal.tenantId, (tx) =>
    tx
      .update(tables.keyframe)
      .set({ status: "generating" })
      .where(eq(tables.keyframe.id, keyframeId)),
  );
  await changed(redis, projectId);
}

// --- Animatic -----------------------------------------------------------------------------------

export interface AnimaticShot {
  shotId: string;
  code: string;
  seconds: number;
  start: number;
  end: number;
  subtitle: string;
  imageUrl: string | null;
  endImageUrl: string | null;
  /** What is shown: an approved keyframe, a keyframe still in review, or the storyboard panel. */
  source: "approved" | "keyframe" | "panel";
}

export interface AnimaticView {
  duration: number;
  scenes: {
    sceneId: string;
    code: string;
    name: string;
    start: number;
    end: number;
    shots: AnimaticShot[];
  }[];
}

async function animaticRows(db: Database, principal: Principal, projectId: string) {
  return withTenant(db, principal.tenantId, async (tx) => {
    await getAccess(tx, principal, projectId);
    const scenes = await tx
      .select()
      .from(tables.scene)
      .where(eq(tables.scene.projectId, projectId))
      .orderBy(asc(tables.scene.ordinal));
    const shots = await tx
      .select({ s: tables.shot, panelKey: tables.panelVersion.imageKey })
      .from(tables.shot)
      .leftJoin(tables.panelVersion, eq(tables.panelVersion.id, tables.shot.currentPanelVersionId))
      .where(eq(tables.shot.projectId, projectId))
      .orderBy(asc(tables.shot.ordinal));
    const kfs = await tx
      .select({ k: tables.keyframe })
      .from(tables.keyframe)
      .innerJoin(tables.keyframeRun, eq(tables.keyframeRun.id, tables.keyframe.runId))
      .where(eq(tables.keyframeRun.projectId, projectId))
      .orderBy(desc(tables.keyframe.createdAt));
    return { scenes, shots, kfs };
  });
}

const timed = (s: { code: string; seconds: number; dialogue: unknown; sound: string | null }) => ({
  code: s.code,
  seconds: s.seconds,
  dialogue: (s.dialogue as { speaker: string; line: string } | null) ?? null,
  sound: s.sound ?? "",
});

export async function getAnimatic(
  db: Database,
  store: ObjectStore,
  principal: Principal,
  projectId: string,
): Promise<AnimaticView> {
  const { scenes, shots, kfs } = await animaticRows(db, principal, projectId);
  const pick = (shotId: string, slot: "start" | "end") => {
    const mine = kfs.filter((x) => x.k.shotId === shotId && x.k.slot === slot && x.k.imageKey);
    return mine.find((x) => x.k.status === "approved")?.k ?? mine[0]?.k ?? null;
  };
  let t = 0;
  const out: AnimaticView["scenes"] = [];
  for (const sc of scenes) {
    const mine = shots.filter((x) => x.s.sceneId === sc.id);
    const line = timeline(mine.map((x) => timed(x.s)));
    const sceneStart = t;
    const list: AnimaticShot[] = [];
    for (const [i, x] of mine.entries()) {
      const l = line[i];
      if (!l) continue;
      const start = pick(x.s.id, "start");
      const end = pick(x.s.id, "end");
      list.push({
        shotId: x.s.id,
        code: x.s.code,
        seconds: x.s.seconds,
        start: sceneStart + l.start,
        end: sceneStart + l.end,
        subtitle: l.subtitle,
        imageUrl: start?.imageKey
          ? await store.presignGet(start.imageKey, URL_TTL)
          : x.panelKey
            ? await store.presignGet(x.panelKey, URL_TTL)
            : null,
        endImageUrl: end?.imageKey ? await store.presignGet(end.imageKey, URL_TTL) : null,
        source: start ? (start.status === "approved" ? "approved" : "keyframe") : "panel",
      });
    }
    t = sceneStart + (line.at(-1)?.end ?? 0);
    out.push({
      sceneId: sc.id,
      code: sc.code,
      name: sc.name,
      start: sceneStart,
      end: t,
      shots: list,
    });
  }
  return { duration: t, scenes: out };
}

/** One scene's subtitles as an .srt file, timed from the start of the scene. */
export async function getSceneSrt(
  db: Database,
  principal: Principal,
  projectId: string,
  sceneCode: string,
): Promise<string> {
  const { scenes, shots } = await animaticRows(db, principal, projectId);
  const sc = scenes.find((s) => s.code === sceneCode);
  if (!sc) throw new HttpError(404, "That scene does not exist.");
  return sceneSrt(shots.filter((x) => x.s.sceneId === sc.id).map((x) => timed(x.s)));
}
