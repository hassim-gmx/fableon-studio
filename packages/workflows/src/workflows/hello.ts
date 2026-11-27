import { proxyActivities, workflowInfo } from "@temporalio/workflow";
import { NON_RETRYABLE, type TextActivities } from "../activities";
import { taskQueue } from "../queues";

export interface HelloWorkflowInput {
  tenantId: string;
  projectId: string;
  name: string;
  queuePrefix: string;
}

/** Phase 0 proof: a workflow dispatches to an activity pool, which publishes a realtime event. */
export async function helloWorkflow(input: HelloWorkflowInput): Promise<string> {
  const { hello } = proxyActivities<TextActivities>({
    taskQueue: taskQueue(input.queuePrefix, "text"),
    startToCloseTimeout: "30 seconds",
    retry: { maximumAttempts: 3, nonRetryableErrorTypes: NON_RETRYABLE },
  });
  return hello({
    tenantId: input.tenantId,
    projectId: input.projectId,
    name: input.name,
    workflowId: workflowInfo().workflowId,
  });
}
