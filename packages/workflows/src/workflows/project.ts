import { proxyActivities } from "@temporalio/workflow";
import { type ProjectActivities, RESILIENT_RETRY } from "../activities";
import { taskQueue } from "../queues";

export interface ProjectPurgeInput {
  tenantId: string;
  projectId: string;
  queuePrefix: string;
  traceId: string;
}

/**
 * Remove a deleted project's files and rows. The activity is idempotent (a purged project is a
 * no-op) and retries through outages, so a delete always finishes even if workers restart.
 */
export async function projectPurgeWorkflow(
  input: ProjectPurgeInput,
): Promise<{ files: number; purged: boolean }> {
  const { projectPurge } = proxyActivities<ProjectActivities>({
    taskQueue: taskQueue(input.queuePrefix, "text"),
    startToCloseTimeout: "10 minutes",
    heartbeatTimeout: "45 seconds",
    retry: RESILIENT_RETRY,
  });
  return projectPurge({ tenantId: input.tenantId, projectId: input.projectId });
}
