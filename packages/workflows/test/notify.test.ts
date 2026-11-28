import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NotifyActivities } from "../src/activities";
import { taskQueue } from "../src/queues";
import { notifyWorkflow } from "../src/workflows/notify";

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
});
afterAll(async () => env.teardown());

describe("notify workflow", () => {
  it("delivers the outbox rows on the notify queue and retries a provider outage", async () => {
    const calls: string[][] = [];
    let fail = 1;
    const acts: NotifyActivities = {
      deliverNotifications: (i) => {
        calls.push(i.ids);
        if (fail-- > 0) return Promise.reject(new Error("Email provider error (503)"));
        return Promise.resolve({ sent: i.ids.length });
      },
    };
    const prefix = `n${Math.random().toString(36).slice(2, 7)}`;
    const workers = await Promise.all([
      Worker.create({
        connection: env.nativeConnection,
        taskQueue: taskQueue(prefix, "workflows"),
        workflowsPath: new URL("../src/workflows/index.ts", import.meta.url).pathname,
      }),
      Worker.create({
        connection: env.nativeConnection,
        taskQueue: taskQueue(prefix, "notify"),
        activities: acts,
      }),
    ]);
    const [a, b] = workers;
    const result = await a.runUntil(
      b.runUntil(
        env.client.workflow.execute(notifyWorkflow, {
          taskQueue: taskQueue(prefix, "workflows"),
          workflowId: `notify-${prefix}`,
          args: [{ tenantId: "t", notificationIds: ["n1", "n2"], queuePrefix: prefix }],
        }),
      ),
    );
    expect(result).toEqual({ sent: 2 });
    expect(calls).toEqual([
      ["n1", "n2"],
      ["n1", "n2"],
    ]);
  });
});
