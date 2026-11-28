import {
  ActivityFailure,
  ApplicationFailure,
  condition,
  defineQuery,
  defineSignal,
  proxyActivities,
  setHandler,
} from "@temporalio/workflow";
import { type IntakeActivities, NON_RETRYABLE } from "../activities";
import { taskQueue } from "../queues";

export interface IntakeWorkflowInput {
  tenantId: string;
  projectId: string;
  planVersion: number;
  queuePrefix: string;
  /** Brief Rule 04: automatic attempts per model step before a person decides. */
  maxAttempts: number;
}

export interface ApprovePlanSignal {
  memberId: string;
}

export const approvePlanSignal = defineSignal<[ApprovePlanSignal]>("approvePlan");
export const intakeStatusQuery = defineQuery<string>("status");

/**
 * Project intake: read the planner, write the Production Bible, then wait (for days if needed, at
 * no cost) for a person to approve the plan. Each model step gets at most maxAttempts automatic
 * attempts; after that the plan is marked failed and the creator decides.
 */
export async function intakeWorkflow(input: IntakeWorkflowInput): Promise<string> {
  const acts = proxyActivities<IntakeActivities>({
    taskQueue: taskQueue(input.queuePrefix, "text"),
    startToCloseTimeout: "5 minutes",
    // Workers heartbeat every 10 s (apps/worker/src/heartbeat.ts): a dead worker is noticed fast.
    heartbeatTimeout: "45 seconds",
    // Infrastructure retries only; model-output failures are counted by the loop below.
    retry: { maximumAttempts: 3, nonRetryableErrorTypes: NON_RETRYABLE },
  });
  const ref = {
    tenantId: input.tenantId,
    projectId: input.projectId,
    planVersion: input.planVersion,
  };
  let status = "reading";
  let approval: ApprovePlanSignal | null = null;
  setHandler(intakeStatusQuery, () => status);
  setHandler(approvePlanSignal, (s) => {
    approval ??= s;
  });

  const step = async (name: "intakeParse" | "intakeBible"): Promise<boolean> => {
    for (let attempt = 1; attempt <= input.maxAttempts; attempt++) {
      try {
        await acts[name]({ ...ref, attempt });
        return true;
      } catch (err) {
        const cause = err instanceof ActivityFailure ? err.cause : err;
        const type = cause instanceof ApplicationFailure ? cause.type : null;
        if (type !== "InvalidOutputError") {
          await acts.intakeFailed({
            ...ref,
            reason: cause instanceof Error ? cause.message : "Intake failed",
          });
          return false;
        }
      }
    }
    await acts.intakeFailed({
      ...ref,
      reason: `The model could not read the planner after ${input.maxAttempts} attempts. Check the PDF or try again.`,
    });
    return false;
  };

  if (!(await step("intakeParse"))) return (status = "failed");
  status = "writing bible";
  if (!(await step("intakeBible"))) return (status = "failed");
  status = "awaiting approval";

  await condition(() => approval !== null);
  status = "approving";
  await acts.intakeApprove({
    ...ref,
    memberId: (approval as ApprovePlanSignal | null)?.memberId ?? "",
  });
  return (status = "approved");
}
