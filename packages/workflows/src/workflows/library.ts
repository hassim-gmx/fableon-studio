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
import { type LibraryActivities, NON_RETRYABLE, type PreparedAsset } from "../activities";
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
    retry: { maximumAttempts: 3, nonRetryableErrorTypes: NON_RETRYABLE },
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

  for (;;) {
    let current: string | null = null;
    let best: { versionId: string; pass: boolean; score: number; fixDelta: string | null } | null =
      null;

    if (uploaded) {
      const u: string = uploaded;
      uploaded = null;
      await text.assetStatus({ ...ref, status: "in_review", currentVersionId: u, note: null });
      best = await vision.assetReview({ ...ref, versionId: u, attempt: 1 });
    } else {
      for (let attempt = 1; attempt <= input.maxAttempts; attempt++) {
        await text.assetStatus({
          ...ref,
          status: "generating",
          currentVersionId: current,
          note: null,
        });
        let versions: string[];
        try {
          versions = await image.assetGenerate({
            ...ref,
            attempt,
            candidates,
            fixDelta,
            baseVersionId: base,
          });
        } catch (err) {
          const cause = err instanceof ActivityFailure ? err.cause : err;
          const msg =
            cause instanceof ApplicationFailure || cause instanceof Error
              ? cause.message
              : "Generation failed";
          await text.assetStatus({
            ...ref,
            status: "needs_human",
            currentVersionId: current,
            note: msg.slice(0, 300),
          });
          break;
        }
        await text.assetStatus({
          ...ref,
          status: "in_review",
          currentVersionId: versions[0] ?? null,
          note: null,
        });
        const results = await Promise.all(
          versions.map((versionId) => vision.assetReview({ ...ref, versionId, attempt })),
        );
        best =
          results.sort((a, b) => Number(b.pass) - Number(a.pass) || b.score - a.score)[0] ?? null;
        current = best?.versionId ?? null;
        if (best?.pass) break;
        // Automatic fix: edit the best candidate with the reviewer's correction (one image).
        fixDelta = best?.fixDelta ?? null;
        base = best?.versionId ?? null;
        candidates = 1;
      }
    }

    if (best) {
      await text.assetStatus({
        ...ref,
        status: best.pass ? "awaiting_approval" : "needs_human",
        currentVersionId: best.versionId,
        note: best.pass ? null : `Did not pass after ${input.maxAttempts} automatic attempts.`,
      });
    }

    await condition(() => decision !== null || uploaded !== null);
    if (uploaded) continue;
    const d = decision as AssetDecision | null;
    decision = null;
    if (!d) continue;
    if (d.decision === "approve") {
      const versionId = d.versionId ?? best?.versionId;
      if (!versionId) continue;
      await image.assetLock({ ...ref, versionId, memberId: d.memberId, lock: input.asset.lock });
      return;
    }
    // Rejected with a comment: redraw as an edit of the current image, comment applied.
    fixDelta = d.comment ?? null;
    base = d.versionId ?? best?.versionId ?? null;
    candidates = 1;
  }
}
