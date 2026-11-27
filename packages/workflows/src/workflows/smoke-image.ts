import { proxyActivities } from "@temporalio/workflow";
import { type ImageActivities, NON_RETRYABLE, type SmokeImageResult } from "../activities";
import { taskQueue } from "../queues";

export interface SmokeImageWorkflowInput {
  tenantId: string;
  projectId: string | null;
  queuePrefix: string;
}

/** One low-quality image through the gateway, logged with shot ID SMOKE (Phase 0 acceptance). */
export async function smokeImageWorkflow(
  input: SmokeImageWorkflowInput,
): Promise<SmokeImageResult> {
  const { smokeImage } = proxyActivities<ImageActivities>({
    taskQueue: taskQueue(input.queuePrefix, "image"),
    startToCloseTimeout: "5 minutes",
    // Spending activities retry only infrastructure failures; the gateway cache makes a retry free.
    retry: { maximumAttempts: 2, nonRetryableErrorTypes: NON_RETRYABLE },
  });
  return smokeImage({ tenantId: input.tenantId, projectId: input.projectId });
}
