import { keyframeCount, runEstimate, runPlan, type ShotFile } from "@storyforge/bible";
import { type Database, readBible, tables, withTenant } from "@storyforge/db";
import { Pricing } from "@storyforge/gateway/pricing";
import { type ObjectStore, publishProjectEvent, type Redis } from "@storyforge/server-kit";
import { keyframeRunWorkflowId, taskQueue } from "@storyforge/workflows";
import type { Client as TemporalClient } from "@temporalio/client";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { uuidv7 } from "uuidv7";
import type { Principal } from "../auth";
import { HttpError } from "../errors";
import { auditProject } from "./audit";
import { getAccess } from "./projects";

const pricing = new Pricing();
const IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL ?? "gpt-image-2.6-sunburst";
/** One review call per scene with every keyframe, its panel and the references (measured). */
const REVIEW_PER_SCENE_USD = 0.04;

export type Quality = "low" | "medium" | "high";
export interface RunOptions {
  sceneCodes: string[];
  endFrames: boolean;
  quality: Quality;
  retries: number;
  lane: "live" | "overnight";
}

const ACTIVE = ["scheduled", "running", "paused", "cancelling"] as const;

export interface PreflightView {
  ready: boolean;
  /** Why the run cannot start yet, in plain words. */
  blocker: string | null;
  canEdit: boolean;
  scenes: {
    sceneId: string;
    code: string;
    name: string;
    shots: number;
    keyframes: number;
    approved: boolean;
  }[];
  shots: number;
  keyframes: number;
  endFrames: { count: number; shots: string[] };
  characters: { name: string; shots: number }[];
  locations: number;
  estimate: { keyframes: number; usd: number; minutes: number; overnightUsd: number };
  perKeyframeUsd: number;
  spentUsd: number;
  projectCapUsd: number | null;
  team: { id: string; name: string; role: string }[];
  activeRunId: string | null;
}

export async function getPreflight(
  db: Database,
  principal: Principal,
  projectId: string,
  opts: RunOptions,
): Promise<PreflightView> {
  return withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    const bibleRows = await readBible(tx, projectId);
    const bible = new Map([...bibleRows].map(([p, f]) => [p, f.json]));
    const scenes = await tx
      .select()
      .from(tables.scene)
      .where(eq(tables.scene.projectId, projectId))
      .orderBy(asc(tables.scene.ordinal));
    const all = runPlan(
      bible,
      scenes.map((s) => s.code),
      { endFrames: true },
    );
    const chosen = runPlan(
      bible,
      opts.sceneCodes.filter((c) => scenes.some((s) => s.code === c)),
      { endFrames: opts.endFrames },
    );
    const est = runEstimate(chosen, {
      perImageUsd: pricing.imageEstimateMicros(IMAGE_MODEL, opts.quality) / 1_000_000,
      reviewPerSceneUsd: REVIEW_PER_SCENE_USD,
      retries: opts.retries,
      lane: "live",
    });
    const shotFiles = [...bible.entries()]
      .filter(([p]) => p.startsWith("shots/"))
      .map(([, j]) => j as ShotFile);
    const characters = [...bible.entries()]
      .filter(([p]) => p.startsWith("characters/"))
      .map(([, j]) => j as { id: string; name: string; kind?: string })
      .map((c) => ({ name: c.name, shots: shotFiles.filter((s) => s.cast.includes(c.id)).length }))
      .filter((c) => c.shots > 0)
      .sort((a, b) => b.shots - a.shots);
    const ends = shotFiles.filter((s) => s.keyframePlan.slots.includes("end")).map((s) => s.id);
    const project = (
      await tx
        .select({ cap: tables.project.budgetCapUsd })
        .from(tables.project)
        .where(eq(tables.project.id, projectId))
        .limit(1)
    )[0];
    const spent = await tx.execute<{ total: string | null }>(
      sql`select coalesce(sum(cost_usd), 0) as total from usage_log where project_id = ${projectId}`,
    );
    const team = await tx
      .select({
        id: tables.member.id,
        name: tables.member.displayName,
        role: tables.projectMember.role,
      })
      .from(tables.projectMember)
      .innerJoin(tables.member, eq(tables.member.id, tables.projectMember.memberId))
      .where(eq(tables.projectMember.projectId, projectId));
    const active = await tx
      .select({ id: tables.keyframeRun.id })
      .from(tables.keyframeRun)
      .where(
        and(
          eq(tables.keyframeRun.projectId, projectId),
          inArray(tables.keyframeRun.status, [...ACTIVE]),
        ),
      )
      .limit(1);
    const unapproved = scenes.filter(
      (s) => opts.sceneCodes.includes(s.code) && s.boardStatus !== "approved",
    );
    const blocker =
      scenes.length === 0
        ? "The plan has no scenes yet."
        : unapproved.length > 0
          ? `Approve the ${unapproved.map((s) => s.code).join(", ")} ${unapproved.length === 1 ? "board" : "boards"} first.`
          : opts.sceneCodes.length === 0
            ? "Choose at least one scene."
            : active[0]
              ? "A run is already in progress."
              : null;
    return {
      ready: blocker === null,
      blocker,
      canEdit: access.canEdit,
      scenes: scenes.map((s) => {
        const p = all.find((x) => x.code === s.code);
        return {
          sceneId: s.id,
          code: s.code,
          name: s.name,
          shots: p?.shots.length ?? 0,
          keyframes: p ? keyframeCount([p]) : 0,
          approved: s.boardStatus === "approved",
        };
      }),
      shots: chosen.reduce((n, s) => n + s.shots.length, 0),
      keyframes: est.keyframes,
      endFrames: { count: ends.length, shots: ends },
      characters,
      locations: [...bible.keys()].filter((p) => p.startsWith("locations/")).length,
      estimate: {
        keyframes: est.keyframes,
        usd: est.usd,
        minutes: est.minutes,
        overnightUsd: Math.round((est.usd / 2) * 100) / 100,
      },
      perKeyframeUsd: est.keyframes ? Math.round((est.usd / est.keyframes) * 1000) / 1000 : 0,
      spentUsd: Number(spent.rows[0]?.total ?? 0),
      projectCapUsd: project?.cap ?? null,
      team: team.map((t) => ({ id: t.id, name: t.name, role: t.role })),
      activeRunId: active[0]?.id ?? null,
    };
  });
}

export async function startRun(
  db: Database,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
  queuePrefix: string,
  input: RunOptions & {
    flow: "all" | "scene" | "pilot";
    budgetCapUsd: number | null;
    pauseAfterNeedsHuman: number;
  },
): Promise<{ runId: string }> {
  if (input.lane === "overnight")
    throw new HttpError(
      409,
      "The overnight lane arrives after the hackathon. Choose Now to run on the live lane.",
    );
  const pre = await getPreflight(db, principal, projectId, input);
  if (!pre.canEdit) throw new HttpError(403, "Only owners and editors can start a run.");
  if (!pre.ready) throw new HttpError(409, pre.blocker ?? "The run cannot start yet.");
  if (input.budgetCapUsd !== null && input.budgetCapUsd < pre.estimate.usd * 0.5)
    throw new HttpError(
      409,
      `The run budget cap is far below the estimate (${pre.estimate.usd.toFixed(2)} USD). Raise it or run fewer scenes.`,
    );
  const runId = uuidv7();
  const workflowId = keyframeRunWorkflowId(runId);
  await withTenant(db, principal.tenantId, (tx) =>
    tx.insert(tables.keyframeRun).values({
      id: runId,
      tenantId: principal.tenantId,
      projectId,
      workflowId,
      lane: "live",
      flow: input.flow,
      configJson: {
        sceneCodes: input.sceneCodes,
        endFrames: input.endFrames,
        quality: input.quality,
        retries: input.retries,
        budgetCapUsd: input.budgetCapUsd,
        pauseAfterNeedsHuman: input.pauseAfterNeedsHuman,
      },
      status: "scheduled",
      statusNote: "Starting…",
      costEstimateUsd: pre.estimate.usd,
      budgetCapUsd: input.budgetCapUsd,
      startedBy: principal.memberId,
    }),
  );
  await temporal.workflow.start("keyframeRunWorkflow", {
    taskQueue: taskQueue(queuePrefix, "workflows"),
    workflowId,
    args: [
      {
        tenantId: principal.tenantId,
        projectId,
        runId,
        queuePrefix,
        flow: input.flow,
        retries: input.retries,
        pauseAfterNeedsHuman: input.pauseAfterNeedsHuman,
      },
    ],
    workflowIdReusePolicy: "REJECT_DUPLICATE",
  });
  await withTenant(db, principal.tenantId, (tx) =>
    auditProject(tx, {
      tenantId: principal.tenantId,
      actorMemberId: principal.memberId,
      action: "run.started",
      entityType: "keyframe_run",
      entityId: runId,
      projectId,
      detail: { scenes: input.sceneCodes.length, keyframes: pre.estimate.keyframes },
    }),
  );
  return { runId };
}

export interface RunView {
  id: string;
  status: string;
  note: string | null;
  flow: string;
  lane: string;
  gate: { sceneId: string; code: string } | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  estimateUsd: number;
  spentUsd: number;
  budgetCapUsd: number | null;
  counts: { total: number; ready: number; passed: number; needsHuman: number };
  scenes: {
    sceneId: string;
    code: string;
    name: string;
    total: number;
    ready: number;
    passed: number;
    needsHuman: number;
    stage: string;
    keyframes: {
      id: string;
      code: string;
      slot: string;
      status: string;
      url: string | null;
      attempt: number;
    }[];
  }[];
  feed: { at: string; text: string }[];
  canEdit: boolean;
}

export async function getRun(
  db: Database,
  store: ObjectStore,
  principal: Principal,
  projectId: string,
  /** A run id, or "latest" for the most recent run. */
  runId: string,
  temporal?: TemporalClient,
): Promise<{ run: RunView | null }> {
  if (temporal) await reconcile(db, temporal, principal, projectId);
  const data = await withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    const run = (
      await tx
        .select()
        .from(tables.keyframeRun)
        .where(
          runId === "latest"
            ? eq(tables.keyframeRun.projectId, projectId)
            : and(eq(tables.keyframeRun.projectId, projectId), eq(tables.keyframeRun.id, runId)),
        )
        .orderBy(desc(tables.keyframeRun.createdAt))
        .limit(1)
    )[0];
    if (!run) return null;
    const config = run.configJson as { sceneCodes: string[]; endFrames: boolean };
    const scenes = await tx
      .select()
      .from(tables.scene)
      .where(
        and(eq(tables.scene.projectId, projectId), inArray(tables.scene.code, config.sceneCodes)),
      );
    const kfs = await tx
      .select({
        k: tables.keyframe,
        code: tables.shot.code,
        sceneId: tables.shot.sceneId,
        ordinal: tables.shot.ordinal,
      })
      .from(tables.keyframe)
      .innerJoin(tables.shot, eq(tables.shot.id, tables.keyframe.shotId))
      .where(eq(tables.keyframe.runId, run.id))
      .orderBy(asc(tables.shot.ordinal), desc(tables.keyframe.attempt));
    const feed = await tx
      .select({ at: tables.auditEvent.createdAt, detail: tables.auditEvent.detail })
      .from(tables.auditEvent)
      .where(
        and(
          eq(tables.auditEvent.entityType, "keyframe_run"),
          eq(tables.auditEvent.entityId, run.id),
        ),
      )
      .orderBy(desc(tables.auditEvent.createdAt))
      .limit(40);
    const spent = await tx.execute<{ total: string | null }>(
      sql`select coalesce(sum(cost_usd), 0) as total from usage_log where run_id = ${run.id}`,
    );
    const bibleRows = await readBible(tx, projectId);
    const bible = new Map([...bibleRows].map(([p, f]) => [p, f.json]));
    const plan = runPlan(bible, config.sceneCodes, { endFrames: config.endFrames });
    return { access, run, scenes, kfs, feed, plan, spent: Number(spent.rows[0]?.total ?? 0) };
  });
  if (!data) return { run: null };
  const { run, scenes, kfs, feed, plan } = data;

  // Latest attempt per shot and slot is what the run shows.
  const latest = new Map<string, (typeof kfs)[number]>();
  for (const r of kfs) {
    const k = `${r.k.shotId}:${r.k.slot}`;
    if (!latest.has(k)) latest.set(k, r);
  }
  const sceneViews: RunView["scenes"] = [];
  const working = ["scheduled", "running"].includes(run.status);
  let currentFound = false;
  for (const p of plan) {
    const s = scenes.find((x) => x.code === p.code);
    if (!s) continue;
    const mine = [...latest.values()].filter((r) => r.sceneId === s.id);
    const total = keyframeCount([p]);
    const ready = mine.filter((r) => r.k.imageKey).length;
    const passed = mine.filter((r) =>
      ["awaiting_approval", "approved"].includes(r.k.status),
    ).length;
    const needsHuman = mine.filter((r) => r.k.status === "needs_human").length;
    const reviewing = mine.some((r) => r.k.status === "in_review");
    const fixing = mine.some((r) => r.k.attempt > 1 && r.k.status === "in_review");
    const finished = mine.length > 0 && passed + needsHuman === total;
    // The first unfinished scene of a working run is the one being drawn right now.
    const isCurrent = working && !finished && !currentFound;
    if (isCurrent) currentFound = true;
    const stage =
      mine.length === 0
        ? isCurrent
          ? "Drawing"
          : "Waiting"
        : passed + needsHuman === total
          ? run.gateSceneId === s.id
            ? "Waiting for your approval"
            : mine.every((r) => r.k.status === "approved")
              ? "Approved"
              : "Done"
          : fixing
            ? "Fix round"
            : reviewing && ready === total
              ? "AI review and continuity"
              : "Drawing";
    const keyframes = [];
    for (const r of mine)
      keyframes.push({
        id: r.k.id,
        code: r.k.slot === "end" ? `${r.code} end` : r.code,
        slot: r.k.slot,
        status: r.k.status,
        attempt: r.k.attempt,
        url: r.k.imageKey ? await store.presignGet(r.k.imageKey, 600) : null,
      });
    sceneViews.push({
      sceneId: s.id,
      code: s.code,
      name: s.name,
      total,
      ready,
      passed,
      needsHuman,
      stage,
      keyframes,
    });
  }
  const sum = (k: "total" | "ready" | "passed" | "needsHuman") =>
    sceneViews.reduce((n, s) => n + s[k], 0);
  const gateScene = scenes.find((s) => s.id === run.gateSceneId);
  return {
    run: {
      id: run.id,
      status: run.status,
      note: run.statusNote,
      flow: run.flow,
      lane: run.lane,
      gate: gateScene ? { sceneId: gateScene.id, code: gateScene.code } : null,
      createdAt: run.createdAt.toISOString(),
      startedAt: run.startedAt?.toISOString() ?? null,
      finishedAt: run.finishedAt?.toISOString() ?? null,
      estimateUsd: run.costEstimateUsd,
      spentUsd: data.spent,
      budgetCapUsd: run.budgetCapUsd,
      counts: {
        total: sum("total"),
        ready: sum("ready"),
        passed: sum("passed"),
        needsHuman: sum("needsHuman"),
      },
      scenes: sceneViews,
      feed: feed.map((f) => ({
        at: f.at.toISOString(),
        text: textOf(f.detail),
      })),
      canEdit: data.access.canEdit,
    },
  };
}

/**
 * The database says a run is active but its workflow is gone (for example every retry ran out
 * during a long outage and even the final status write failed). Say so instead of showing
 * "Running" forever, and offer Resume.
 */
async function reconcile(
  db: Database,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
): Promise<void> {
  const run = await withTenant(
    db,
    principal.tenantId,
    async (tx) =>
      (
        await tx
          .select()
          .from(tables.keyframeRun)
          .where(
            and(
              eq(tables.keyframeRun.projectId, projectId),
              inArray(tables.keyframeRun.status, [...ACTIVE]),
            ),
          )
          .orderBy(desc(tables.keyframeRun.createdAt))
          .limit(1)
      )[0],
  );
  // Give a new run a moment to register before judging it.
  if (!run || Date.now() - run.createdAt.getTime() < 30_000) return;
  let alive = true;
  try {
    const d = await temporal.workflow.getHandle(run.workflowId).describe();
    alive = d.status.name === "RUNNING";
  } catch (err) {
    if (err instanceof Error && err.name === "WorkflowNotFoundError") alive = false;
    else return; // Temporal itself is unreachable: change nothing.
  }
  if (alive) return;
  await withTenant(db, principal.tenantId, (tx) =>
    tx
      .update(tables.keyframeRun)
      .set({
        status: "failed",
        statusNote:
          "The run stopped unexpectedly, probably after a connection problem. Resume it to carry on; keyframes already made are kept.",
        gateSceneId: null,
      })
      .where(
        and(eq(tables.keyframeRun.id, run.id), inArray(tables.keyframeRun.status, [...ACTIVE])),
      ),
  );
}

/** Resume a stopped run: the same workflow id starts again and skips what is already made. */
export async function resumeRun(
  db: Database,
  redis: Redis,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
  runId: string,
  queuePrefix: string,
): Promise<void> {
  const run = await withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    if (!access.canEdit) throw new HttpError(403, "Only owners and editors can resume a run.");
    const r = (
      await tx
        .select()
        .from(tables.keyframeRun)
        .where(and(eq(tables.keyframeRun.id, runId), eq(tables.keyframeRun.projectId, projectId)))
        .limit(1)
    )[0];
    if (!r) throw new HttpError(404, "That run does not exist.");
    if (r.status !== "failed" && r.status !== "cancelled")
      throw new HttpError(409, "Only a stopped or cancelled run can be resumed.");
    const other = await tx
      .select({ id: tables.keyframeRun.id })
      .from(tables.keyframeRun)
      .where(
        and(
          eq(tables.keyframeRun.projectId, projectId),
          inArray(tables.keyframeRun.status, [...ACTIVE]),
        ),
      )
      .limit(1);
    if (other[0]) throw new HttpError(409, "Another run is in progress.");
    await tx
      .update(tables.keyframeRun)
      .set({ status: "scheduled", statusNote: "Resuming…", finishedAt: null })
      .where(eq(tables.keyframeRun.id, runId));
    return r;
  });
  const config = run.configJson as { retries: number; pauseAfterNeedsHuman?: number };
  try {
    await temporal.workflow.start("keyframeRunWorkflow", {
      taskQueue: taskQueue(queuePrefix, "workflows"),
      workflowId: run.workflowId,
      args: [
        {
          tenantId: principal.tenantId,
          projectId,
          runId,
          queuePrefix,
          flow: run.flow,
          retries: config.retries,
          pauseAfterNeedsHuman: config.pauseAfterNeedsHuman ?? 3,
        },
      ],
      // The database row is the guard (stopped or cancelled, no other active run); Temporal still
      // refuses if this workflow is somehow running.
      workflowIdReusePolicy: "ALLOW_DUPLICATE",
    });
  } catch (err) {
    await withTenant(db, principal.tenantId, (tx) =>
      tx
        .update(tables.keyframeRun)
        .set({
          status: "failed",
          statusNote: "The run could not be resumed. Try again in a minute.",
        })
        .where(eq(tables.keyframeRun.id, runId)),
    );
    throw err;
  }
  await publishProjectEvent(redis, {
    type: "project.updated",
    projectId,
    at: new Date().toISOString(),
  });
}

function textOf(detail: unknown): string {
  const t = (detail as { text?: unknown } | null)?.text;
  return typeof t === "string" ? t : "";
}

async function signalRun(
  db: Database,
  redis: Redis,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
  runId: string,
  name: "continueRun" | "cancelRun",
): Promise<void> {
  const run = await withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    if (!access.canEdit) throw new HttpError(403, "Only owners and editors can steer a run.");
    return (
      await tx
        .select()
        .from(tables.keyframeRun)
        .where(and(eq(tables.keyframeRun.id, runId), eq(tables.keyframeRun.projectId, projectId)))
        .limit(1)
    )[0];
  });
  if (!run) throw new HttpError(404, "That run does not exist.");
  if (name === "continueRun" && run.status !== "paused")
    throw new HttpError(409, "The run is not waiting for you.");
  if (name === "cancelRun" && !(ACTIVE as readonly string[]).includes(run.status))
    throw new HttpError(409, "The run has already finished.");
  try {
    await temporal.workflow
      .getHandle(run.workflowId)
      .signal(name, { memberId: principal.memberId });
  } catch (err) {
    if (err instanceof Error && err.name === "WorkflowNotFoundError")
      throw new HttpError(409, "The run is no longer running.");
    throw err;
  }
  // Show it at once; the workflow writes the final state.
  await withTenant(db, principal.tenantId, (tx) =>
    tx
      .update(tables.keyframeRun)
      .set(
        name === "cancelRun"
          ? { status: "cancelling", statusNote: "Cancelling after the current keyframes finish…" }
          : { status: "running", statusNote: "Continuing…", gateSceneId: null },
      )
      .where(eq(tables.keyframeRun.id, runId)),
  );
  await publishProjectEvent(redis, {
    type: "project.updated",
    projectId,
    at: new Date().toISOString(),
  });
}

export const continueRun = (
  db: Database,
  redis: Redis,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
  runId: string,
) => signalRun(db, redis, temporal, principal, projectId, runId, "continueRun");

export const cancelRun = (
  db: Database,
  redis: Redis,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
  runId: string,
) => signalRun(db, redis, temporal, principal, projectId, runId, "cancelRun");
