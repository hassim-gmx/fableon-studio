import {
  ActivityFailure,
  ApplicationFailure,
  condition,
  defineSignal,
  executeChild,
  proxyActivities,
  setHandler,
  workflowInfo,
} from "@temporalio/workflow";
import {
  type Area,
  type FixChecks,
  NON_RETRYABLE,
  RESILIENT_RETRY,
  type PanelResult,
  type StoryboardActivities,
} from "../activities";
import { taskQueue } from "../queues";

export interface StoryboardsWorkflowInput {
  tenantId: string;
  projectId: string;
  queuePrefix: string;
  maxAttempts: number;
}

export type PanelAction =
  | {
      kind: "change";
      shotId: string;
      comment: string;
      area: Area | null;
      memberId: string;
      fixChecks?: FixChecks;
    }
  | { kind: "revert"; shotId: string; versionId: string; memberId: string }
  | { kind: "accept"; shotId: string; versionId: string; memberId: string };

/** A one-line change (optionally to one area), a free revert, or a person's approval of one panel. */
export const panelActionSignal = defineSignal<[PanelAction]>("panelAction");
/** `overridden`: panels the person approved although they did not pass AI review (audit trail). */
export interface BoardApproval {
  memberId: string;
  overridden?: string[];
}
export const approveBoardSignal = defineSignal<[BoardApproval]>("approveBoard");

export const boardWorkflowId = (sceneId: string): string => `board-${sceneId}`;

const acts = (prefix: string, queue: "text" | "vision" | "image" | "compose") =>
  proxyActivities<StoryboardActivities>({
    taskQueue: taskQueue(prefix, queue),
    startToCloseTimeout: "10 minutes",
    // Workers heartbeat every 10 s (apps/worker/src/heartbeat.ts): a dead worker is noticed fast.
    heartbeatTimeout: "45 seconds",
    retry: { ...RESILIENT_RETRY, nonRetryableErrorTypes: NON_RETRYABLE },
  });

/**
 * Storyboards: the pilot scene first (the brief's tip: fix the look on the first scene), then the
 * other scenes in parallel, using the approved pilot panels as extra references.
 */
export async function storyboardsWorkflow(input: StoryboardsWorkflowInput): Promise<void> {
  const text = acts(input.queuePrefix, "text");
  const scenes = await text.boardsPrepare({ tenantId: input.tenantId, projectId: input.projectId });
  const pilot = scenes[0];
  if (!pilot) return;
  const run = (sceneId: string, pilotSceneCode: string | null) =>
    executeChild(sceneBoardWorkflow, {
      workflowId: boardWorkflowId(sceneId),
      taskQueue: workflowInfo().taskQueue,
      args: [{ ...input, sceneId, pilotSceneCode }],
    }).catch(() => undefined);
  if (!pilot.approved) await run(pilot.sceneId, null);
  await Promise.all(
    scenes
      .slice(1)
      .filter((s) => !s.approved)
      .map((s) => run(s.sceneId, pilot.code)),
  );
}

export interface SceneBoardInput extends StoryboardsWorkflowInput {
  sceneId: string;
  pilotSceneCode: string | null;
}

/**
 * One scene's board: draw every panel, review the board, fix failing panels automatically (up to
 * the attempt cap), compose the board, then wait for the creator. A change redraws only that
 * panel; a revert costs nothing; the board recomposes in code each time.
 */
export async function sceneBoardWorkflow(input: SceneBoardInput): Promise<void> {
  const ref = { tenantId: input.tenantId, projectId: input.projectId };
  const text = acts(input.queuePrefix, "text");
  const image = acts(input.queuePrefix, "image");
  const vision = acts(input.queuePrefix, "vision");
  const compose = acts(input.queuePrefix, "compose");
  const sceneId = input.sceneId;

  const queue: PanelAction[] = [];
  let approval: BoardApproval | null = null;
  setHandler(panelActionSignal, (a) => {
    queue.push(a);
  });
  setHandler(approveBoardSignal, (a) => {
    approval ??= a;
  });

  const status = (
    s: "generating" | "in_review" | "awaiting_approval" | "needs_human",
    note: string | null,
  ) => text.boardStatus({ ...ref, sceneId, status: s, note });
  const draw = (
    shotId: string,
    attempt: number,
    fixDelta: string | null,
    base: string | null,
    area: Area | null,
    fixChecks: FixChecks = null,
  ) =>
    image.panelGenerate({
      ...ref,
      sceneId,
      shotId,
      attempt,
      fixDelta,
      baseVersionId: base,
      area,
      pilotSceneCode: input.pilotSceneCode,
      fixChecks,
    });

  let results = new Map<string, PanelResult>();
  const settle = async (recompose = true) => {
    if (recompose) await compose.boardCompose({ ...ref, sceneId });
    const failing = [...results.values()].filter((r) => !r.pass).map((r) => r.shotId);
    if (failing.length === 0) await status("awaiting_approval", null);
    else {
      const codes = (await text.scenePanels({ ...ref, sceneId }))
        .filter((p) => failing.includes(p.shotId))
        .map((p) => p.code);
      await status(
        "needs_human",
        `${codes.join(", ")} did not pass after ${input.maxAttempts} automatic attempts.`,
      );
    }
  };

  try {
    const panels = await text.scenePanels({ ...ref, sceneId });
    const missing = panels.filter((p) => !p.versionId);
    if (missing.length > 0) {
      await status("generating", `Drawing ${missing.length} panels…`);
      await Promise.all(missing.map((p) => draw(p.shotId, 1, null, null, null)));
    }
    const unreviewed = panels.filter((p) => !p.versionId || !p.reviewed).map((p) => p.shotId);
    for (const p of panels)
      if (p.versionId && p.reviewed)
        results.set(p.shotId, {
          shotId: p.shotId,
          versionId: p.versionId,
          pass: p.pass,
          score: 0,
          fixDelta: null,
        });
    if (unreviewed.length > 0) {
      await status("in_review", "Reviewing the board…");
      for (const r of await vision.boardReview({
        ...ref,
        sceneId,
        shotIds: unreviewed,
        attempt: 1,
      }))
        results.set(r.shotId, r);
    }
    // Automatic fixes, capped (brief Rule 04): edit each failing panel with the reviewer's correction.
    for (let attempt = 2; attempt <= input.maxAttempts; attempt++) {
      const failing = [...results.values()].filter((r) => !r.pass);
      if (failing.length === 0) break;
      await status("generating", `Fixing ${failing.length} panels…`);
      await Promise.all(
        failing.map((r) => draw(r.shotId, attempt, r.fixDelta, r.versionId, null, "all")),
      );
      await status("in_review", "Reviewing the fixed panels…");
      for (const r of await vision.boardReview({
        ...ref,
        sceneId,
        shotIds: failing.map((f) => f.shotId),
        attempt,
      }))
        results.set(r.shotId, r);
    }
    await settle();
  } catch (err) {
    await status("needs_human", `${failureMessage(err)} Ask for a change on a panel to try again.`);
  }

  for (;;) {
    await condition(() => queue.length > 0 || approval !== null);
    const action = queue.shift();
    if (!action) {
      await text.boardApprove({
        ...ref,
        sceneId,
        memberId: (approval as BoardApproval | null)?.memberId ?? "",
        overridden: (approval as BoardApproval | null)?.overridden ?? [],
      });
      return;
    }
    try {
      if (action.kind === "accept") {
        // A person approves this panel as it is: it counts as passed. Nothing is drawn or composed.
        await text.panelAccept({
          ...ref,
          shotId: action.shotId,
          versionId: action.versionId,
          memberId: action.memberId,
        });
        const prev = results.get(action.shotId);
        results.set(action.shotId, {
          shotId: action.shotId,
          versionId: action.versionId,
          pass: true,
          score: prev?.score ?? 0,
          fixDelta: null,
        });
        await settle(false);
        continue;
      }
      if (action.kind === "revert") {
        // Reverting reuses that version's image and review: no model call, no cost.
        await text.panelRevert({ ...ref, shotId: action.shotId, versionId: action.versionId });
        const p = (await text.scenePanels({ ...ref, sceneId })).find(
          (x) => x.shotId === action.shotId,
        );
        if (p?.versionId)
          results.set(p.shotId, {
            shotId: p.shotId,
            versionId: p.versionId,
            pass: p.pass,
            score: 0,
            fixDelta: null,
          });
        await settle();
        continue;
      } else {
        await status("generating", "Redrawing one panel with your change…");
        const current = (await text.scenePanels({ ...ref, sceneId })).find(
          (p) => p.shotId === action.shotId,
        );
        // A person asked for this change: it is a new round (attempt 1), drawn as an edit.
        await draw(
          action.shotId,
          1,
          action.comment,
          current?.versionId ?? null,
          action.area,
          action.fixChecks ?? null,
        );
        await status("in_review", "Reviewing the changed panel…");
      }
      for (const r of await vision.boardReview({
        ...ref,
        sceneId,
        shotIds: [action.shotId],
        attempt: 1,
      }))
        results.set(r.shotId, r);
      await settle();
    } catch (err) {
      await status("needs_human", `${failureMessage(err)} Try the change again.`);
    }
    results = new Map(results);
  }
}

function failureMessage(err: unknown): string {
  const cause = err instanceof ActivityFailure ? err.cause : err;
  const msg = cause instanceof ApplicationFailure || cause instanceof Error ? cause.message : "";
  return msg ? `Something went wrong (${msg.slice(0, 160)}).` : "Something went wrong.";
}
