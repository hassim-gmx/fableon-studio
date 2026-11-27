import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { HelloInput } from "../src/activities";
import { taskQueue } from "../src/queues";
import { helloWorkflow } from "../src/workflows/hello";

let env: TestWorkflowEnvironment;

beforeAll(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
});
afterAll(async () => env.teardown());

describe("helloWorkflow", () => {
  it("runs the hello activity on the text queue and returns its result", async () => {
    const calls: HelloInput[] = [];
    const prefix = "test";
    const wfWorker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: taskQueue(prefix, "workflows"),
      workflowsPath: new URL("../src/workflows/index.ts", import.meta.url).pathname,
    });
    const actWorker = await Worker.create({
      connection: env.nativeConnection,
      taskQueue: taskQueue(prefix, "text"),
      activities: {
        hello: (input: HelloInput) => {
          calls.push(input);
          return Promise.resolve(`Hello, ${input.name}`);
        },
      },
    });
    const result = await wfWorker.runUntil(
      actWorker.runUntil(
        env.client.workflow.execute(helloWorkflow, {
          taskQueue: taskQueue(prefix, "workflows"),
          workflowId: "hello-test-1",
          args: [{ tenantId: "t", projectId: "p", name: "StoryForge", queuePrefix: prefix }],
        }),
      ),
    );
    expect(result).toBe("Hello, StoryForge");
    expect(calls).toEqual([
      { tenantId: "t", projectId: "p", name: "StoryForge", workflowId: "hello-test-1" },
    ]);
  });
});
