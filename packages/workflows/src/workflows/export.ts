import {
  ActivityFailure,
  ApplicationFailure,
  executeChild,
  proxyActivities,
  workflowInfo,
} from "@temporalio/workflow";
import { type ExportActivities, NON_RETRYABLE, RESILIENT_RETRY } from "../activities";
import { taskQueue } from "../queues";
import { notifyWorkflow } from "./notify";

export interface ExportWorkflowInput {
  tenantId: string;
  projectId: string;
  exportId: string;
  queuePrefix: string;
  /** Tracks to hand the export to as soon as it is ready. */
  tracks: ("voice" | "video")[];
}

const acts = (prefix: string, queue: "text" | "compose" | "notify", minutes: number) =>
  proxyActivities<ExportActivities>({
    taskQueue: taskQueue(prefix, queue),
    startToCloseTimeout: `${minutes} minutes`,
    ...(queue === "compose" ? { heartbeatTimeout: "2 minutes" } : {}),
    retry: { ...RESILIENT_RETRY, nonRetryableErrorTypes: [...NON_RETRYABLE, "WebhookRefused"] },
  });

/**
 * Export (KICKOFF Phase 8): build the ZIP once on the compose pool (streamed to storage in parts),
 * tell the person who asked, then hand it to the voice and video tracks they chose.
 */
export async function exportWorkflow(input: ExportWorkflowInput): Promise<void> {
  const ref = { tenantId: input.tenantId, projectId: input.projectId, exportId: input.exportId };
  const compose = acts(input.queuePrefix, "compose", 30);
  const text = acts(input.queuePrefix, "text", 2);
  try {
    await compose.exportBuild(ref);
  } catch (err) {
    await text.exportFailed({ ...ref, note: `${failureMessage(err)} Try the export again.` });
    return;
  }
  const ids = await text.exportNotify(ref);
  if (ids.length > 0)
    await executeChild(notifyWorkflow, {
      workflowId: `notify-export-${input.exportId}`,
      taskQueue: workflowInfo().taskQueue,
      args: [{ tenantId: input.tenantId, notificationIds: ids, queuePrefix: input.queuePrefix }],
    }).catch(() => undefined);
  for (const track of input.tracks) await sendToTrack({ ...input, track });
}

export interface SendToTrackInput {
  tenantId: string;
  projectId: string;
  exportId: string;
  queuePrefix: string;
  track: "voice" | "video";
}

/** Hand a ready export to one track: every active endpoint gets a signed, recorded delivery. */
export async function sendToTrackWorkflow(input: SendToTrackInput): Promise<number> {
  return sendToTrack(input);
}

async function sendToTrack(input: SendToTrackInput): Promise<number> {
  const text = acts(input.queuePrefix, "text", 2);
  const notify = acts(input.queuePrefix, "notify", 2);
  const endpoints = await text.webhookTargets({
    tenantId: input.tenantId,
    projectId: input.projectId,
    track: input.track,
  });
  let delivered = 0;
  for (const endpointId of endpoints) {
    try {
      await notify.webhookDeliver({
        tenantId: input.tenantId,
        projectId: input.projectId,
        exportId: input.exportId,
        endpointId,
        track: input.track,
      });
      delivered++;
    } catch {
      // Recorded on the delivery row as failed; other endpoints still get theirs.
    }
  }
  return delivered;
}

function failureMessage(err: unknown): string {
  const c = err instanceof ActivityFailure ? err.cause : err;
  const msg = c instanceof ApplicationFailure || c instanceof Error ? c.message : "";
  return msg ? `The export did not finish (${msg.slice(0, 160)}).` : "The export did not finish.";
}
