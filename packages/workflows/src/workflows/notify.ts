import { proxyActivities } from "@temporalio/workflow";
import type { NotifyActivities } from "../activities";
import { taskQueue } from "../queues";

export interface NotifyWorkflowInput {
  tenantId: string;
  notificationIds: string[];
  queuePrefix: string;
}

/**
 * Deliver the notifications written with a comment (the outbox) to email and Slack. Each channel
 * is idempotent per notification, so retries after an outage never send twice. In-app delivery
 * already happened: the bell reads the rows and SSE announced them.
 */
export async function notifyWorkflow(input: NotifyWorkflowInput): Promise<{ sent: number }> {
  const { deliverNotifications } = proxyActivities<NotifyActivities>({
    taskQueue: taskQueue(input.queuePrefix, "notify"),
    startToCloseTimeout: "1 minute",
    retry: {
      maximumAttempts: 8,
      initialInterval: "5s",
      backoffCoefficient: 2,
      maximumInterval: "5m",
    },
  });
  return deliverNotifications({ tenantId: input.tenantId, ids: input.notificationIds });
}
