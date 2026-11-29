import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ProjectActivities } from "../src/activities";
import { taskQueue } from "../src/queues";
import { projectPurgeWorkflow } from "../src/workflows/project";

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
});
afterAll(async () => env.teardown());

describe("project purge workflow", () => {
  it("retries through an outage until the project is purged", async () => {
    let calls = 0;
    const acts: ProjectActivities = {
      projectPurge: () => {
        calls += 1;
        // Storage is down for the first two attempts.
        return calls < 3
          ? Promise.reject(new Error("storage is down"))
          : Promise.resolve({ files: 2, purged: true });
      },
    };
    const prefix = `p${Math.random().toString(36).slice(2, 7)}`;
    const workers = await Promise.all([
      Worker.create({
        connection: env.nativeConnection,
        taskQueue: taskQueue(prefix, "workflows"),
        workflowsPath: new URL("../src/workflows/index.ts", import.meta.url).pathname,
      }),
      Worker.create({
        connection: env.nativeConnection,
        taskQueue: taskQueue(prefix, "text"),
        activities: acts,
      }),
    ]);
    const result = await workers.reduce<(p: Promise<unknown>) => Promise<unknown>>(
      (wrap, w) => (p) => wrap(w.runUntil(p)),
      (p) => p,
    )(
      env.client.workflow.execute(projectPurgeWorkflow, {
        taskQueue: taskQueue(prefix, "workflows"),
        workflowId: `project-purge-${prefix}`,
        args: [{ tenantId: "t", projectId: "p", queuePrefix: prefix, traceId: "x" }],
      }),
    );
    expect(result).toEqual({ files: 2, purged: true });
    expect(calls).toBe(3);
  });
});
