import { emotionIntensity, LEVEL_WORD } from "@storyforge/bible";
import { captionLine, shortAction } from "@storyforge/compose/text";
import { type Database, tables, withTenant } from "@storyforge/db";
import { Pricing } from "@storyforge/gateway/pricing";
import { problemArea } from "@storyforge/review";
import { type ObjectStore, publishProjectEvent, type Redis } from "@storyforge/server-kit";
import { boardWorkflowIdFor, storyboardsWorkflowId, taskQueue } from "@storyforge/workflows";
import type { Client as TemporalClient } from "@temporalio/client";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Principal } from "../auth";
import { HttpError } from "../errors";
import { auditProject } from "./audit";
import { getAccess } from "./projects";

const pricing = new Pricing();
const IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL ?? "gpt-image-2.6-sunburst";
/** One board review covers a whole scene (one vision call with every panel). */
const BOARD_REVIEW_ESTIMATE_USD = 0.03;
const VERSIONS_SHOWN = 6;
const PANEL_REF_FACTOR = 1.45;
const URL_TTL_SECONDS = 600;

export interface PanelVersionView {
  id: string;
  version: number;
  url: string | null;
  costUsd: number;
  createdAt: string;
  /** What produced it: first draw, automatic fix, a person's change, or an area change. */
  origin: "draw" | "fix" | "change" | "area";
  comment: string | null;
  /** A person approved this version (on its own, or with the board). */
  approved: boolean;
  review: {
    verdict: string;
    score: number;
    note: string;
    /** Failed checks first, then warnings, then passes. */
    checks: CheckView[];
    /** Ready-to-use redraw instructions; the first fixes every failed or warned check. */
    suggestions: string[];
    /** One area covering every problem, for "Fix all"; null when a problem could be anywhere. */
    fixArea: Region | null;
  } | null;
}

export interface CheckView {
  name: string;
  verdict: string;
  /** What exactly is wrong or missing ("" when it passes or for reviews made before this field). */
  issue: string;
  /** The suggested change, or null. */
  fix: string | null;
  /** Where the problem is, in percent of the image; the fix is limited to this area. */
  region: Region | null;
}

interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

function regionOf(v: unknown): Region | null {
  const r = v as Partial<Region> | null | undefined;
  if (!r || [r.x, r.y, r.w, r.h].some((n) => typeof n !== "number")) return null;
  const c = (n: number) => Math.max(0, Math.min(100, n));
  const x = c(r.x ?? 0);
  const y = c(r.y ?? 0);
  const out = { x, y, w: Math.min(100 - x, c(r.w ?? 0)), h: Math.min(100 - y, c(r.h ?? 0)) };
  return out.w >= 1 && out.h >= 1 ? out : null;
}

export interface PanelView {
  shotId: string;
  code: string;
  framing: string;
  camera: string;
  angle: string | null;
  seconds: number;
  action: string;
  caption: { action: string; line: string };
  cast: string[];
  location: string;
  /** The planner's emotion and the strength prompts and reviews ask for (1 to 5). */
  emotion: string | null;
  strength: { level: number; word: string; theatrical: boolean; reason: string } | null;
  currentVersionId: string | null;
  versions: PanelVersionView[];
}

export interface SceneBoardView {
  sceneId: string;
  code: string;
  ordinal: number;
  name: string;
  status: string;
  note: string | null;
  board: { id: string; version: number; url: string | null; layout: string; status: string } | null;
  panels: PanelView[];
}

export interface BoardsView {
  started: boolean;
  running: boolean;
  libraryReady: boolean;
  /** Library references still waiting for approval; boards use only approved ones. */
  libraryPending: number;
  canEdit: boolean;
  estimate: { panels: number; usd: number };
  spentUsd: number;
  scenes: SceneBoardView[];
}

const ORDER: Record<string, number> = { fail: 0, warn: 1, pass: 2 };

/**
 * Panel reviews store checks as { identity: { verdict, issue, fix }, ... }. Older reviews stored a
 * bare verdict string; both are read so history keeps working.
 */
export function checkList(json: unknown): CheckView[] {
  if (!json || typeof json !== "object" || Array.isArray(json)) return [];
  return Object.entries(json as Record<string, unknown>)
    .map(([name, v]): CheckView => {
      if (typeof v === "string") return { name, verdict: v, issue: "", fix: null, region: null };
      const o = (v ?? {}) as {
        verdict?: unknown;
        issue?: unknown;
        fix?: unknown;
        region?: unknown;
      };
      return {
        name,
        verdict: typeof o.verdict === "string" ? o.verdict : "warn",
        issue: typeof o.issue === "string" ? o.issue : "",
        fix: typeof o.fix === "string" && o.fix ? o.fix : null,
        region: o.verdict === "pass" ? null : regionOf(o.region),
      };
    })
    .sort((a, b) => (ORDER[a.verdict] ?? 1) - (ORDER[b.verdict] ?? 1));
}

export function suggestionList(scores: unknown, fixDelta: string | null): string[] {
  const s = (scores as { suggestions?: unknown } | null)?.suggestions;
  const list = Array.isArray(s)
    ? s.filter((x): x is string => typeof x === "string" && x.trim() !== "")
    : [];
  if (list.length === 0 && fixDelta) list.push(fixDelta);
  return [...new Set(list)].slice(0, 3);
}

export async function getBoards(
  db: Database,
  store: ObjectStore,
  principal: Principal,
  projectId: string,
  temporal?: TemporalClient,
): Promise<BoardsView> {
  const data = await withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    const scenes = await tx
      .select()
      .from(tables.scene)
      .where(eq(tables.scene.projectId, projectId))
      .orderBy(asc(tables.scene.ordinal));
    const shots = await tx
      .select()
      .from(tables.shot)
      .where(eq(tables.shot.projectId, projectId))
      .orderBy(asc(tables.shot.ordinal));
    const shotIds = shots.map((s) => s.id);
    // Latest few versions per shot, with their reviews, in one query.
    const versions = shotIds.length
      ? await tx
          .select({ v: tables.panelVersion, r: tables.review })
          .from(tables.panelVersion)
          .leftJoin(tables.review, eq(tables.review.id, tables.panelVersion.reviewId))
          .where(
            and(
              inArray(tables.panelVersion.shotId, shotIds),
              sql`${tables.panelVersion.version} > (select coalesce(max(pv.version), 0) - ${VERSIONS_SHOWN} from panel_version pv where pv.shot_id = ${tables.panelVersion.shotId})`,
            ),
          )
          .orderBy(desc(tables.panelVersion.version))
      : [];
    const sceneIds = scenes.map((s) => s.id);
    const boards = sceneIds.length
      ? await tx
          .selectDistinctOn([tables.boardVersion.sceneId])
          .from(tables.boardVersion)
          .where(inArray(tables.boardVersion.sceneId, sceneIds))
          .orderBy(tables.boardVersion.sceneId, desc(tables.boardVersion.version))
      : [];
    const assets = await tx
      .select({ status: tables.asset.status })
      .from(tables.asset)
      .where(eq(tables.asset.projectId, projectId));
    const spent = await tx.execute<{ total: string | null }>(
      sql`select coalesce(sum(cost_usd), 0) as total from usage_log where project_id = ${projectId} and step in ('storyboard panel', 'panel fix', 'panel area edit', 'panel patch', 'panel locate', 'storyboard review')`,
    );
    return {
      access,
      scenes,
      shots,
      versions,
      boards,
      assets,
      spent: Number(spent.rows[0]?.total ?? 0),
    };
  });

  const sign = (key: string | null) =>
    key ? store.presignGet(key, URL_TTL_SECONDS) : Promise.resolve(null);
  const scenes: SceneBoardView[] = [];
  for (const s of data.scenes) {
    const panels: PanelView[] = [];
    for (const sh of data.shots.filter((x) => x.sceneId === s.id)) {
      const versions: PanelVersionView[] = [];
      for (const { v, r } of data.versions.filter((x) => x.v.shotId === sh.id)) {
        const spec = (v.promptSpecJson ?? {}) as { fixDelta?: string | null; area?: unknown };
        const human = v.attempt === 1 && Boolean(spec.fixDelta);
        versions.push({
          id: v.id,
          version: v.version,
          url: await sign(v.imageKey),
          costUsd: v.costUsd,
          createdAt: v.createdAt.toISOString(),
          origin: !spec.fixDelta ? "draw" : !human ? "fix" : spec.area ? "area" : "change",
          comment: spec.fixDelta ?? null,
          approved: v.status === "approved",
          review: r
            ? {
                verdict: r.verdict,
                score: r.score,
                note: r.note,
                checks: checkList(r.checksJson),
                suggestions: r.verdict === "pass" ? [] : suggestionList(r.scoresJson, r.fixDelta),
                fixArea: problemArea(
                  checkList(r.checksJson)
                    .filter((c) => c.verdict !== "pass")
                    .map((c) => c.region),
                ),
              }
            : null,
        });
      }
      const dialogue = sh.dialogue as { speaker: string; line: string; delivery?: string } | null;
      const strength = sh.emotion
        ? emotionIntensity({
            emotion: sh.emotion,
            dialogue: dialogue ? { delivery: dialogue.delivery ?? "" } : null,
          })
        : null;
      panels.push({
        shotId: sh.id,
        code: sh.code,
        framing: sh.framing,
        camera: sh.camera,
        angle: sh.angle,
        seconds: sh.seconds,
        action: sh.action,
        caption: { action: shortAction(sh.action), line: captionLine(dialogue, sh.sound ?? "") },
        cast: sh.castSlugs,
        location: sh.locationSlug,
        emotion: sh.emotion,
        strength: strength ? { ...strength, word: LEVEL_WORD[strength.level] } : null,
        currentVersionId: sh.currentPanelVersionId,
        versions,
      });
    }
    const b = data.boards.find((x) => x.sceneId === s.id);
    scenes.push({
      sceneId: s.id,
      code: s.code,
      ordinal: s.ordinal,
      name: s.name,
      status: s.boardStatus,
      note: s.boardNote,
      board: b
        ? {
            id: b.id,
            version: b.version,
            url: await sign(b.imageKey),
            layout: b.layout,
            status: b.status,
          }
        : null,
      panels,
    });
  }

  const panelCount = data.shots.length;
  const usd =
    // Panels send up to 7 reference images, so input tokens add about 40% to a plain low image
    // (measured: $0.064 per panel against $0.045 per library draft).
    (panelCount * pricing.imageEstimateMicros(IMAGE_MODEL, "low") * PANEL_REF_FACTOR) / 1_000_000 +
    data.scenes.length * BOARD_REVIEW_ESTIMATE_USD;
  const started =
    data.scenes.some((s) => s.boardStatus !== "queued") ||
    data.shots.some((s) => s.currentPanelVersionId);
  const styleOk = data.assets.length > 0;
  return {
    started,
    running:
      started && temporal ? await storyboardsRunning(temporal, projectId, data.scenes) : false,
    libraryReady: styleOk && data.assets.some((a) => a.status === "approved"),
    libraryPending: data.assets.filter((a) => a.status !== "approved").length,
    canEdit: data.access.canEdit,
    estimate: { panels: panelCount, usd: Math.round(usd * 100) / 100 },
    spentUsd: data.spent,
    scenes,
  };
}

/** Running while the parent or any scene workflow that is not approved is still alive. */
async function storyboardsRunning(
  temporal: TemporalClient,
  projectId: string,
  scenes: { id: string; boardStatus: string }[],
): Promise<boolean> {
  const alive = async (id: string) => {
    try {
      return (await temporal.workflow.getHandle(id).describe()).status.name === "RUNNING";
    } catch {
      return false;
    }
  };
  if (await alive(storyboardsWorkflowId(projectId))) return true;
  const open = scenes.filter((s) => s.boardStatus !== "approved" && s.boardStatus !== "queued");
  const states = await Promise.all(open.map((s) => alive(boardWorkflowIdFor(s.id))));
  return states.some(Boolean);
}

export async function startBoards(
  db: Database,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
  queuePrefix: string,
  maxAttempts: number,
): Promise<void> {
  await withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    if (!access.canEdit) throw new HttpError(403, "Only owners and editors can draw storyboards.");
    const style = await tx
      .select({ status: tables.asset.status })
      .from(tables.asset)
      .where(and(eq(tables.asset.projectId, projectId), eq(tables.asset.kind, "style")))
      .limit(1);
    if (style[0]?.status !== "approved")
      throw new HttpError(
        409,
        "Approve the style frame in the library before drawing storyboards.",
      );
  });
  try {
    await temporal.workflow.start("storyboardsWorkflow", {
      taskQueue: taskQueue(queuePrefix, "workflows"),
      workflowId: storyboardsWorkflowId(projectId),
      args: [{ tenantId: principal.tenantId, projectId, queuePrefix, maxAttempts }],
      workflowIdReusePolicy: "ALLOW_DUPLICATE_FAILED_ONLY",
    });
  } catch (err) {
    if (err instanceof Error && err.name === "WorkflowExecutionAlreadyStartedError") return;
    throw err;
  }
}

/** Load a scene for a write and check the caller may change it. */
async function sceneForWrite(
  db: Database,
  principal: Principal,
  projectId: string,
  sceneId: string,
) {
  return withTenant(db, principal.tenantId, async (tx) => {
    const access = await getAccess(tx, principal, projectId);
    if (!access.canEdit)
      throw new HttpError(403, "Only owners and editors can change storyboards.");
    const s = (
      await tx
        .select({ id: tables.scene.id, status: tables.scene.boardStatus })
        .from(tables.scene)
        .where(and(eq(tables.scene.id, sceneId), eq(tables.scene.projectId, projectId)))
        .limit(1)
    )[0];
    if (!s) throw new HttpError(404, "That scene does not exist.");
    if (s.status === "approved")
      throw new HttpError(409, "This board is approved. It can no longer change.");
    return s;
  });
}

async function signalBoard(
  temporal: TemporalClient,
  sceneId: string,
  name: string,
  payload: unknown,
) {
  try {
    await temporal.workflow.getHandle(boardWorkflowIdFor(sceneId)).signal(name, payload);
  } catch (err) {
    if (err instanceof Error && err.name === "WorkflowNotFoundError")
      throw new HttpError(
        409,
        "This board is not running. Click Resume storyboards, then try again.",
      );
    throw err;
  }
}

/** Show the request at once: the redraw takes a little while and the screen must never look idle. */
async function markScene(
  db: Database,
  redis: Redis,
  principal: Principal,
  projectId: string,
  sceneId: string,
  status: "generating" | "approved",
  note: string | null,
) {
  await withTenant(db, principal.tenantId, (tx) =>
    tx
      .update(tables.scene)
      .set({ boardStatus: status, boardNote: note })
      .where(eq(tables.scene.id, sceneId)),
  );
  await publishProjectEvent(redis, {
    type: "project.updated",
    projectId,
    at: new Date().toISOString(),
  });
}

async function shotInScene(db: Database, principal: Principal, sceneId: string, shotId: string) {
  const s = await withTenant(db, principal.tenantId, (tx) =>
    tx
      .select({ id: tables.shot.id })
      .from(tables.shot)
      .where(and(eq(tables.shot.id, shotId), eq(tables.shot.sceneId, sceneId)))
      .limit(1),
  );
  if (!s[0]) throw new HttpError(404, "That shot is not in this scene.");
}

export async function changePanel(
  db: Database,
  redis: Redis,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
  sceneId: string,
  shotId: string,
  change: {
    comment: string;
    area: { x: number; y: number; w: number; h: number } | null;
    fixChecks?: "all" | string[] | null;
  },
): Promise<void> {
  await sceneForWrite(db, principal, projectId, sceneId);
  await shotInScene(db, principal, sceneId, shotId);
  await signalBoard(temporal, sceneId, "panelAction", {
    kind: "change",
    shotId,
    ...change,
    memberId: principal.memberId,
  });
  await markScene(
    db,
    redis,
    principal,
    projectId,
    sceneId,
    "generating",
    "Redrawing one panel with your change…",
  );
}

/** A person approves one panel as it is; the board can then be approved without an override. */
export async function approvePanel(
  db: Database,
  redis: Redis,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
  sceneId: string,
  shotId: string,
  versionId: string,
): Promise<void> {
  const scene = await sceneForWrite(db, principal, projectId, sceneId);
  if (scene.status === "generating" || scene.status === "in_review")
    throw new HttpError(409, "This board is busy. Approve the panel when it finishes.");
  const v = await withTenant(db, principal.tenantId, (tx) =>
    tx
      .select({ current: tables.shot.currentPanelVersionId, status: tables.panelVersion.status })
      .from(tables.shot)
      .innerJoin(tables.panelVersion, eq(tables.panelVersion.id, versionId))
      .where(
        and(
          eq(tables.shot.id, shotId),
          eq(tables.shot.sceneId, sceneId),
          eq(tables.panelVersion.shotId, shotId),
        ),
      )
      .limit(1),
  );
  if (!v[0]) throw new HttpError(404, "That version does not belong to this panel.");
  if (v[0].current !== versionId)
    throw new HttpError(409, "Only the version on the board can be approved. Go back to it first.");
  if (v[0].status === "approved") return;
  await signalBoard(temporal, sceneId, "panelAction", {
    kind: "accept",
    shotId,
    versionId,
    memberId: principal.memberId,
  });
  // Show it at once; the workflow writes the same state and the approval row.
  await withTenant(db, principal.tenantId, async (tx) => {
    await tx
      .update(tables.panelVersion)
      .set({ status: "approved" })
      .where(eq(tables.panelVersion.id, versionId));
    const shot = (
      await tx
        .select({ code: tables.shot.code })
        .from(tables.shot)
        .where(eq(tables.shot.id, shotId))
        .limit(1)
    )[0];
    await auditProject(tx, {
      tenantId: principal.tenantId,
      actorMemberId: principal.memberId,
      action: "panel.approved",
      entityType: "panel_version",
      entityId: versionId,
      projectId,
      detail: { shot: shot?.code ?? "" },
    });
  });
  await publishProjectEvent(redis, {
    type: "project.updated",
    projectId,
    at: new Date().toISOString(),
  });
}

export async function revertPanel(
  db: Database,
  redis: Redis,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
  sceneId: string,
  shotId: string,
  versionId: string,
): Promise<void> {
  const scene = await sceneForWrite(db, principal, projectId, sceneId);
  if (scene.status === "generating" || scene.status === "in_review")
    throw new HttpError(409, "This board is busy. Switch versions when it finishes.");
  const v = await withTenant(db, principal.tenantId, (tx) =>
    tx
      .select({ id: tables.panelVersion.id })
      .from(tables.panelVersion)
      .innerJoin(tables.shot, eq(tables.shot.id, tables.panelVersion.shotId))
      .where(
        and(
          eq(tables.panelVersion.id, versionId),
          eq(tables.shot.id, shotId),
          eq(tables.shot.sceneId, sceneId),
        ),
      )
      .limit(1),
  );
  if (!v[0]) throw new HttpError(404, "That version does not belong to this panel.");
  // Deliver to the workflow first (it rebuilds the board image and the board status in the
  // background), then move the pointer now: switching versions is one row update, so the screen
  // shows it at once instead of waiting for the board to recompose.
  await signalBoard(temporal, sceneId, "panelAction", {
    kind: "revert",
    shotId,
    versionId,
    memberId: principal.memberId,
  });
  await withTenant(db, principal.tenantId, (tx) =>
    tx
      .update(tables.shot)
      .set({ currentPanelVersionId: versionId })
      .where(and(eq(tables.shot.id, shotId), eq(tables.shot.sceneId, sceneId))),
  );
  await publishProjectEvent(redis, {
    type: "project.updated",
    projectId,
    at: new Date().toISOString(),
  });
}

/** Panels on the board whose current version did not pass AI review (or was never reviewed). */
async function panelsNotPassed(db: Database, principal: Principal, sceneId: string) {
  return withTenant(db, principal.tenantId, async (tx) => {
    const rows = await tx
      .select({
        code: tables.shot.code,
        verdict: tables.review.verdict,
        status: tables.panelVersion.status,
      })
      .from(tables.shot)
      .leftJoin(tables.panelVersion, eq(tables.panelVersion.id, tables.shot.currentPanelVersionId))
      .leftJoin(tables.review, eq(tables.review.id, tables.panelVersion.reviewId))
      .where(eq(tables.shot.sceneId, sceneId))
      .orderBy(asc(tables.shot.ordinal));
    // A panel a person approved counts as passed, whatever the AI said.
    return rows
      .filter((r) => r.status !== "approved" && r.verdict !== "pass" && r.verdict !== "warn")
      .map((r) => r.code);
  });
}

export async function approveBoard(
  db: Database,
  redis: Redis,
  temporal: TemporalClient,
  principal: Principal,
  projectId: string,
  sceneId: string,
  opts: { override: boolean } = { override: false },
): Promise<{ overridden: string[] }> {
  const s = await sceneForWrite(db, principal, projectId, sceneId);
  if (s.status !== "awaiting_approval" && s.status !== "needs_human")
    throw new HttpError(409, "The board is still being drawn or reviewed.");
  const board = await withTenant(db, principal.tenantId, (tx) =>
    tx
      .select({ id: tables.boardVersion.id })
      .from(tables.boardVersion)
      .where(eq(tables.boardVersion.sceneId, sceneId))
      .limit(1),
  );
  if (!board[0]) throw new HttpError(409, "There is no board to approve yet.");
  // Approving over failed AI checks is allowed, but only when the person confirms it.
  const failed = await panelsNotPassed(db, principal, sceneId);
  if (failed.length > 0 && !opts.override)
    throw new HttpError(
      409,
      `${failed.join(", ")} did not pass AI review. Confirm to approve the board anyway.`,
    );
  await signalBoard(temporal, sceneId, "approveBoard", {
    memberId: principal.memberId,
    overridden: failed,
  });
  await markScene(db, redis, principal, projectId, sceneId, "approved", null);
  await withTenant(db, principal.tenantId, async (tx) => {
    const sc = (
      await tx
        .select({ code: tables.scene.code })
        .from(tables.scene)
        .where(eq(tables.scene.id, sceneId))
        .limit(1)
    )[0];
    await auditProject(tx, {
      tenantId: principal.tenantId,
      actorMemberId: principal.memberId,
      action: "board.approved",
      entityType: "scene",
      entityId: sceneId,
      projectId,
      detail: { scene: sc?.code ?? "", overridden: failed },
    });
  });
  return { overridden: failed };
}
