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
  type CandidateResult,
  type LibraryActivities,
  NON_RETRYABLE,
  RESILIENT_RETRY,
  type PreparedAsset,
} from "../activities";
import { taskQueue } from "../queues";

export interface LibraryWorkflowInput {
  tenantId: string;
  projectId: string;
  queuePrefix: string;
  maxAttempts: number;
}

export interface AssetDecision {
  decision: "approve" | "reject";
  memberId: string;
  versionId?: string;
  comment?: string;
}

/** Creator's decision on an asset: approve a version, or reject with one short comment. */
export const assetDecisionSignal = defineSignal<[AssetDecision]>("decide");
/** The creator uploaded their own reference; it replaces generation for this asset. */
export const assetUploadedSignal = defineSignal<[{ versionId: string }]>("uploaded");

const acts = (prefix: string, queue: "text" | "vision" | "image") =>
  proxyActivities<LibraryActivities>({
    taskQueue: taskQueue(prefix, queue),
    startToCloseTimeout: "10 minutes",
    // Workers heartbeat every 10 s (apps/worker/src/heartbeat.ts): a dead worker is noticed fast.
    heartbeatTimeout: "45 seconds",
    retry: { ...RESILIENT_RETRY, nonRetryableErrorTypes: NON_RETRYABLE },
  });

/**
 * Library: the style frame first, then every reference whose dependencies are approved, each in
 * its own child workflow. Children wait for a person, so the library can sit for days at no cost.
 */
export async function libraryWorkflow(input: LibraryWorkflowInput): Promise<void> {
  const text = acts(input.queuePrefix, "text");
  const assets = await text.libraryPrepare({
    tenantId: input.tenantId,
    projectId: input.projectId,
  });
  const done = new Map<string, Promise<void>>();

  const run = (a: PreparedAsset): Promise<void> => {
    const existing = done.get(a.slug);
    if (existing) return existing;
    const p = (async () => {
      await Promise.all(
        a.dependsOn.map((d) => {
          const dep = assets.find((x) => x.slug === d);
          return dep ? run(dep) : Promise.resolve();
        }),
      );
      if (a.locked) return;
      try {
        await executeChild(assetWorkflow, {
          workflowId: assetWorkflowId(a.assetId),
          taskQueue: workflowInfo().taskQueue,
          args: [
            {
              tenantId: input.tenantId,
              projectId: input.projectId,
              queuePrefix: input.queuePrefix,
              maxAttempts: input.maxAttempts,
              asset: a,
            },
          ],
        });
      } catch {
        // The asset workflow handles its own failures; anything left here must not stop the
        // other references. Dependants of this asset simply stay queued.
      }
    })();
    done.set(a.slug, p);
    return p;
  };
  await Promise.all(assets.map(run));
}

export const assetWorkflowId = (assetId: string): string => `asset-${assetId}`;

export interface AssetWorkflowInput {
  tenantId: string;
  projectId: string;
  queuePrefix: string;
  maxAttempts: number;
  asset: PreparedAsset;
}

/**
 * One library asset: draw candidates, review each against the Bible, fix automatically up to the
 * attempt cap, then wait for a person. Approve locks it at final quality; reject with a comment
 * redraws it as an edit with that comment applied (a new person-initiated round).
 */
export async function assetWorkflow(input: AssetWorkflowInput): Promise<void> {
  const ref = {
    tenantId: input.tenantId,
    projectId: input.projectId,
    assetId: input.asset.assetId,
  };
  const image = acts(input.queuePrefix, "image");
  const vision = acts(input.queuePrefix, "vision");
  const text = acts(input.queuePrefix, "text");

  let decision: AssetDecision | null = null;
  let uploaded: string | null = null;
  setHandler(assetDecisionSignal, (d) => {
    decision = d;
  });
  setHandler(assetUploadedSignal, (u) => {
    uploaded = u.versionId;
    decision = null;
  });

  // An upload made before this asset's turn replaces generation.
  uploaded ??= await text.assetUploadedVersion(ref);

  let fixDelta: string | null = null;
  let base: string | null = null;
  let candidates = input.asset.candidates;
  // Resuming a library run: an asset that was already waiting for a person keeps its image.
  let resume: { versionId: string; pass: boolean; note: string | null } | null = input.asset.resume
    ? { ...input.asset.resume, note: null }
    : null;

  for (;;) {
    let best: { versionId: string; pass: boolean; score: number; fixDelta: string | null } | null =
      null;
    let note: string | null = null;

    try {
      if (resume) {
        best = { versionId: resume.versionId, pass: resume.pass, score: 0, fixDelta: null };
        note = resume.note;
        resume = null;
      } else if (uploaded) {
        const u: string = uploaded;
        uploaded = null;
        await text.assetStatus({ ...ref, status: "in_review", currentVersionId: u, note: null });
        best = await vision.assetReview({ ...ref, versionId: u, attempt: 1 });
      } else {
        for (let attempt = 1; attempt <= input.maxAttempts; attempt++) {
          await text.assetStatus({
            ...ref,
            status: "generating",
            currentVersionId: null,
            note: null,
          });
          const versions: string[] = await image.assetGenerate({
            ...ref,
            attempt,
            candidates,
            fixDelta,
            baseVersionId: base,
          });
          await text.assetStatus({
            ...ref,
            status: "in_review",
            currentVersionId: versions[0] ?? null,
            note: null,
          });
          const results: CandidateResult[] = await Promise.all(
            versions.map((versionId) => vision.assetReview({ ...ref, versionId, attempt })),
          );
          best =
            results.sort((a, b) => Number(b.pass) - Number(a.pass) || b.score - a.score)[0] ?? null;
          if (best?.pass) break;
          // Automatic fix: edit the best candidate with the reviewer's correction (one image).
          fixDelta = best?.fixDelta ?? null;
          base = best?.versionId ?? null;
          candidates = 1;
        }
        if (best && !best.pass)
          note = `Did not pass after ${input.maxAttempts} automatic attempts.`;
      }
    } catch (err) {
      // One failed reference never stops the library: it waits for a person instead.
      note = `${failureMessage(err)} Use Request a change to try again.`;
    }

    await text.assetStatus({
      ...ref,
      status: best?.pass && !note ? "awaiting_approval" : "needs_human",
      currentVersionId: best?.versionId ?? null,
      note,
    });

    await condition(() => decision !== null || uploaded !== null);
    if (uploaded) continue;
    const d = decision as AssetDecision | null;
    decision = null;
    if (!d) continue;
    if (d.decision === "approve") {
      const versionId = d.versionId ?? best?.versionId;
      if (!versionId) continue;
      try {
        await image.assetLock({ ...ref, versionId, memberId: d.memberId, lock: input.asset.lock });
        return;
      } catch (err) {
        resume = {
          versionId,
          pass: false,
          note: `Approval could not finish: ${failureMessage(err)} Approve again to retry.`,
        };
        continue;
      }
    }
    // Rejected with a comment: redraw as an edit of the current image, comment applied.
    fixDelta = d.comment ?? null;
    base = d.versionId ?? best?.versionId ?? null;
    candidates = 1;
  }
}

function failureMessage(err: unknown): string {
  const cause = err instanceof ActivityFailure ? err.cause : err;
  const msg = cause instanceof ApplicationFailure || cause instanceof Error ? cause.message : "";
  return msg ? `Something went wrong (${msg.slice(0, 160)}).` : "Something went wrong.";
}
