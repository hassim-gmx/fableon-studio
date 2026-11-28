import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ExportActivities, NotifyActivities } from "../src/activities";
import { taskQueue } from "../src/queues";
import { exportWorkflow } from "../src/workflows/export";

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
});
afterAll(async () => env.teardown());

async function run(opts: { buildFails?: boolean; tracks: ("voice" | "video")[] }) {
  const log: string[] = [];
  const acts: ExportActivities & NotifyActivities = {
    exportBuild: () => {
      log.push("build");
      return opts.buildFails
        ? Promise.reject(new Error("storage is down"))
        : Promise.resolve({ sizeBytes: 10, files: 2 });
    },
    exportFailed: (i) => {
      log.push(`failed: ${i.note}`);
      return Promise.resolve();
    },
    exportNotify: () => {
      log.push("notify");
      return Promise.resolve(["n1"]);
    },
    webhookTargets: (i) => Promise.resolve(i.track === "video" ? ["e1", "e2"] : []),
    webhookDeliver: (i) => {
      log.push(`deliver ${i.track} ${i.endpointId}`);
      return Promise.resolve(200);
    },
    deliverNotifications: () => {
      log.push("email");
      return Promise.resolve({ sent: 1 });
    },
  };
  const prefix = `e${Math.random().toString(36).slice(2, 7)}`;
  const workers = await Promise.all([
    Worker.create({
      connection: env.nativeConnection,
      taskQueue: taskQueue(prefix, "workflows"),
      workflowsPath: new URL("../src/workflows/index.ts", import.meta.url).pathname,
    }),
    ...(["text", "compose", "notify"] as const).map((q) =>
      Worker.create({
        connection: env.nativeConnection,
        taskQueue: taskQueue(prefix, q),
        activities: acts,
      }),
    ),
  ]);
  const runAll = workers.reduce<(p: Promise<unknown>) => Promise<unknown>>(
    (wrap, w) => (p) => wrap(w.runUntil(p)),
    (p) => p,
  );
  await runAll(
    env.client.workflow.execute(exportWorkflow, {
      taskQueue: taskQueue(prefix, "workflows"),
      workflowId: `export-${prefix}`,
      args: [
        { tenantId: "t", projectId: "p", exportId: "x", queuePrefix: prefix, tracks: opts.tracks },
      ],
    }),
  );
  return log;
}

describe("export workflow", () => {
  it("builds, tells the person who asked, then hands off to every endpoint of the chosen track", async () => {
    const log = await run({ tracks: ["video"] });
    expect(log).toEqual(["build", "notify", "email", "deliver video e1", "deliver video e2"]);
  });

  it("records a failed build plainly and sends nothing", { timeout: 60_000 }, async () => {
    const log = await run({ buildFails: true, tracks: ["video"] });
    expect(log.filter((l) => l === "build").length).toBeGreaterThan(1);
    expect(log.at(-1)).toMatch(/^failed: The export did not finish \(storage is down\)/);
    expect(log.some((l) => l.startsWith("deliver"))).toBe(false);
  });
});
