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
  type KeyframeActivities,
  type KeyframeResult,
  NON_RETRYABLE,
  RESILIENT_RETRY,
  type RunItem,
  type RunNotice,
} from "../activities";
import { taskQueue } from "../queues";
import { notifyWorkflow } from "./notify";

export interface KeyframeRunInput {
  tenantId: string;
  projectId: string;
  runId: string;
  queuePrefix: string;
  /** all: no pauses; scene: pause after each scene; pilot: pause after the first scene only. */
  flow: "all" | "scene" | "pilot";
  /** Automatic fixes per keyframe (0 or 1: two attempts in total, ADR-0003). */
  retries: number;
  /** Pause the run when more than this many keyframes need a person. */
  pauseAfterNeedsHuman: number;
}

export const continueRunSignal = defineSignal<[{ memberId: string }]>("continueRun");
export const cancelRunSignal = defineSignal<[{ memberId: string }]>("cancelRun");

const acts = (prefix: string, queue: "text" | "vision" | "image") =>
  proxyActivities<KeyframeActivities>({
    taskQueue: taskQueue(prefix, queue),
    startToCloseTimeout: "10 minutes",
    // Workers heartbeat every 10 s (apps/worker/src/heartbeat.ts): a dead worker is noticed fast.
    heartbeatTimeout: "45 seconds",
    retry: { ...RESILIENT_RETRY, nonRetryableErrorTypes: NON_RETRYABLE },
  });

const key = (i: { shotId: string; slot: string }) => `${i.shotId}:${i.slot}`;

/**
 * A keyframe run (KICKOFF 2.4 steps 8 and 9). Inputs are frozen first, so later edits to the
 * Bible or the library never change a running batch. Each scene: draw every keyframe (start
 * frames in parallel, an end frame after its start frame), one review call for the scene with
 * neighbours and panels for continuity, one automatic fix round, then a gate if the flow asks
 * for one. The run keeps going with every browser closed.
 */
export async function keyframeRunWorkflow(input: KeyframeRunInput): Promise<void> {
  const ref = { tenantId: input.tenantId, projectId: input.projectId, runId: input.runId };
  const text = acts(input.queuePrefix, "text");
  const image = acts(input.queuePrefix, "image");
  const vision = acts(input.queuePrefix, "vision");

  let proceed: { memberId: string } | null = null;
  let cancelled = false;
  setHandler(continueRunSignal, (s) => {
    proceed = s;
  });
  setHandler(cancelRunSignal, () => {
    cancelled = true;
  });
  // Read through a function: the flag changes inside signal handlers, between awaits.
  const isCancelled = () => cancelled;

  let notices = 0;
  const notify = async (notice: RunNotice, msg: string) => {
    const ids = await text.runNotify({ ...ref, notice, text: msg });
    if (ids.length === 0) return;
    await executeChild(notifyWorkflow, {
      workflowId: `notify-run-${input.runId}-${++notices}`,
      taskQueue: workflowInfo().taskQueue,
      args: [{ tenantId: input.tenantId, notificationIds: ids, queuePrefix: input.queuePrefix }],
    }).catch(() => undefined);
  };
  const event = (t: string, sceneId: string | null = null) =>
    text.runEvent({ ...ref, text: t, sceneId });

  /** Wait at a gate until a person continues or cancels. */
  const gate = async (sceneId: string | null, note: string) => {
    proceed = null;
    await text.runStatus({ ...ref, status: "paused", note, gateSceneId: sceneId });
    await notify("paused", note);
    await condition(() => proceed !== null || cancelled);
    if (isCancelled()) return;
    const who = (proceed as { memberId: string } | null)?.memberId ?? "";
    if (sceneId) {
      const n = await text.sceneApproveKeyframes({ ...ref, sceneId, memberId: who });
      await event(`Approved ${n} keyframes and continued.`, sceneId);
    } else await event("Continued by a person.");
    await text.runStatus({ ...ref, status: "running", note: null, gateSceneId: null });
  };

  try {
    const scenes = await text.runPrepare(ref);
    await text.runStatus({ ...ref, status: "running", note: null, gateSceneId: null });
    await event(
      `Run started: ${scenes.length} scenes, ${scenes.reduce((n, s) => n + s.items.length, 0)} keyframes. Inputs frozen.`,
    );
    let needsHuman = 0;
    let pausedForFailures = false;

    for (const [i, scene] of scenes.entries()) {
      if (isCancelled()) break;
      if (scene.approved) continue;
      const results = new Map<string, KeyframeResult>();
      const ids = new Map<string, string>();
      // On resume, keep what was already made: reviewed keyframes keep their result, drawn ones
      // go straight to review, and only missing ones are drawn.
      const attempts = new Map<string, number>();
      for (const item of scene.items) {
        const x = item.existing;
        if (!x) continue;
        ids.set(key(item), x.keyframeId);
        attempts.set(key(item), x.attempt);
        if (x.reviewed)
          results.set(key(item), {
            shotId: item.shotId,
            slot: item.slot,
            keyframeId: x.keyframeId,
            pass: x.pass,
            fixDelta: x.fixDelta,
          });
      }
      const toDraw = scene.items.filter((x) => !ids.has(key(x)));
      await event(
        toDraw.length === scene.items.length
          ? `${scene.code}: drawing ${scene.items.length} keyframes.`
          : `${scene.code}: resuming, ${toDraw.length} of ${scene.items.length} keyframes left to draw.`,
        scene.sceneId,
      );

      const draw = async (item: RunItem, attempt: number, fix: KeyframeResult | null) => {
        try {
          const id = await image.keyframeGenerate({
            ...ref,
            item,
            attempt,
            fixDelta: fix?.fixDelta ?? null,
            baseKeyframeId: fix?.keyframeId ?? null,
            fixChecks: fix ? "all" : null,
            startKeyframeId:
              item.slot === "end"
                ? (ids.get(key({ shotId: item.shotId, slot: "start" })) ?? null)
                : null,
          });
          ids.set(key(item), id);
          attempts.set(key(item), attempt);
        } catch (err) {
          // One keyframe that cannot be drawn goes to a person; the rest of the run continues.
          if (isBudget(err)) throw err;
          await text.keyframeNeedsHuman({ ...ref, item, attempt, note: failureMessage(err) });
        }
      };

      // Start frames in parallel; each end frame right after its own start frame.
      const shots = [...new Set(scene.items.map((x) => x.shotId))];
      await Promise.all(
        shots.map(async (shotId) => {
          for (const item of toDraw.filter((x) => x.shotId === shotId)) await draw(item, 1, null);
        }),
      );

      await event(`${scene.code}: AI review and continuity pass.`, scene.sceneId);
      const drawn = scene.items.flatMap((x) =>
        ids.has(key(x)) && !results.has(key(x)) ? [ids.get(key(x)) ?? ""] : [],
      );
      if (drawn.length > 0)
        for (const r of await vision.keyframeReview({
          ...ref,
          sceneId: scene.sceneId,
          keyframeIds: drawn,
          attempt: 1,
        }))
          results.set(key(r), r);

      // Automatic fix round (attempt 2), only when the run allows it.
      // Only first attempts get the automatic fix (two attempts in total).
      const failing = [...results.values()].filter(
        (r) => !r.pass && (attempts.get(key(r)) ?? 1) < 2,
      );
      if (input.retries > 0 && failing.length > 0 && !isCancelled()) {
        await event(`${scene.code}: fixing ${failing.length} keyframes.`, scene.sceneId);
        await Promise.all(
          failing.map((r) => {
            const item = scene.items.find((x) => key(x) === key(r));
            return item ? draw(item, 2, r) : Promise.resolve();
          }),
        );
        const fixed = failing.flatMap((r) => {
          const id = ids.get(key(r));
          return id && id !== r.keyframeId ? [id] : [];
        });
        if (fixed.length > 0)
          for (const r of await vision.keyframeReview({
            ...ref,
            sceneId: scene.sceneId,
            keyframeIds: fixed,
            attempt: 2,
          }))
            results.set(key(r), r);
      }

      const passed = [...results.values()].filter((r) => r.pass).length;
      const flagged = scene.items.length - passed;
      needsHuman += flagged;
      await event(`${scene.code} done: ${passed} passed, ${flagged} need a person.`, scene.sceneId);

      const last = i === scenes.length - 1;
      if (isCancelled() || last) continue;
      if (!pausedForFailures && needsHuman > input.pauseAfterNeedsHuman) {
        pausedForFailures = true;
        await gate(
          null,
          `${needsHuman} keyframes need a person, more than the ${input.pauseAfterNeedsHuman} allowed. Check them, then continue.`,
        );
      } else if (input.flow === "scene" || (input.flow === "pilot" && i === 0)) {
        await gate(
          scene.sceneId,
          `${scene.code} is ready for review. Approve ${scene.code} and continue.`,
        );
      }
    }

    if (isCancelled()) {
      await text.runStatus({
        ...ref,
        status: "cancelled",
        note: "Cancelled by a person.",
        gateSceneId: null,
      });
      await event("Run cancelled.");
      await notify("cancelled", "The keyframe run was cancelled.");
      return;
    }
    const note =
      needsHuman > 0
        ? `Finished. ${needsHuman} keyframes need a person in Review keyframes.`
        : "Finished. Every keyframe passed review.";
    await text.runStatus({ ...ref, status: "completed", note, gateSceneId: null });
    await event(note);
    await notify("completed", note);
  } catch (err) {
    const note = isBudget(err)
      ? "Stopped at the run budget cap. Raise the cap and start a new run for the remaining scenes."
      : `${failureMessage(err)} The run stopped.`;
    await text.runStatus({ ...ref, status: "failed", note, gateSceneId: null });
    await event(note);
    await notify("failed", note);
  }
}

function cause(err: unknown): unknown {
  return err instanceof ActivityFailure ? err.cause : err;
}

function isBudget(err: unknown): boolean {
  const c = cause(err);
  return c instanceof ApplicationFailure && c.type === "BudgetExceededError";
}

function failureMessage(err: unknown): string {
  const c = cause(err);
  const msg = c instanceof ApplicationFailure || c instanceof Error ? c.message : "";
  return msg ? `Something went wrong (${msg.slice(0, 160)}).` : "Something went wrong.";
}

export interface KeyframeRedrawInput {
  tenantId: string;
  projectId: string;
  runId: string;
  queuePrefix: string;
  /** The keyframe the person wants changed; the new version continues from it. */
  keyframeId: string;
  previousStatus: "awaiting_approval" | "needs_human" | "approved" | "in_review" | "failed";
  item: RunItem;
  sceneId: string;
  comment: string;
  area: { x: number; y: number; w: number; h: number } | null;
  rowAttempt: number;
  /** Review checks to fix together ("all" = every failed or warned one). */
  fixChecks?: "all" | string[] | null;
}

/**
 * A person's redraw of one keyframe (Review keyframes): an edit of that version, limited to an
 * area when there is one, then one review with the scene for continuity. A person asked, so it
 * is a new round (attempt 1 at the gateway) saved as the next version.
 */
export async function keyframeRedrawWorkflow(input: KeyframeRedrawInput): Promise<void> {
  const ref = { tenantId: input.tenantId, projectId: input.projectId, runId: input.runId };
  const text = acts(input.queuePrefix, "text");
  const image = acts(input.queuePrefix, "image");
  const vision = acts(input.queuePrefix, "vision");
  await text.keyframeMark({ ...ref, keyframeId: input.keyframeId, status: "generating" });
  try {
    const id = await image.keyframeGenerate({
      ...ref,
      item: input.item,
      attempt: 1,
      rowAttempt: input.rowAttempt,
      fixDelta: input.comment,
      baseKeyframeId: input.keyframeId,
      startKeyframeId: null,
      area: input.area,
      human: true,
      fixChecks: input.fixChecks ?? null,
    });
    await vision.keyframeReview({ ...ref, sceneId: input.sceneId, keyframeIds: [id], attempt: 1 });
    await text.runEvent({
      ...ref,
      text: `${input.item.code}: redrawn with "${input.comment}".`,
      sceneId: input.sceneId,
    });
  } catch (err) {
    await text.runEvent({
      ...ref,
      text: `${input.item.code}: the redraw did not finish. ${failureMessage(err)}`,
      sceneId: input.sceneId,
    });
  } finally {
    // The earlier version keeps its own state; the new version carries the result.
    await text.keyframeMark({ ...ref, keyframeId: input.keyframeId, status: input.previousStatus });
  }
}
