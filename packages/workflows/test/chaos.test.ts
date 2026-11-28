import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KeyframeActivities, NotifyActivities, RunScene } from "../src/activities";
import { taskQueue } from "../src/queues";
import { keyframeRunWorkflow } from "../src/workflows/keyframes";

/**
 * Chaos (KICKOFF Phase 9): every worker stops in the middle of a keyframe run, as in a deploy or a
 * crash, and a fresh set picks the run up from Temporal's history. Nothing is drawn twice and the
 * run finishes.
 */

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createLocal();
});
afterAll(async () => env.teardown());

const SCENES: RunScene[] = [
  {
    sceneId: "sc1",
    code: "S01",
    items: ["a", "b", "c", "d"].map((shotId, i) => ({
      shotId,
      code: `S01_SH0${i + 1}`,
      slot: "start" as const,
    })),
  },
  { sceneId: "sc2", code: "S02", items: [{ shotId: "e", code: "S02_SH01", slot: "start" }] },
];

describe("chaos: workers restart during a run", () => {
  it(
    "finishes the run after every worker is replaced, drawing each keyframe once",
    { timeout: 120_000 },
    async () => {
      const draws: string[] = [];
      const log: string[] = [];
      const acts: KeyframeActivities & NotifyActivities = {
        runPrepare: () => Promise.resolve(SCENES),
        keyframeGenerate: async (i) => {
          // Slow enough that the restart lands in the middle of the scene.
          await new Promise((r) => setTimeout(r, 300));
          draws.push(i.item.shotId);
          return `${i.item.shotId}#${i.attempt}`;
        },
        keyframeReview: (i) =>
          Promise.resolve(
            i.keyframeIds.map((id) => ({
              shotId: id.split("#")[0] ?? "",
              slot: "start" as const,
              keyframeId: id,
              pass: true,
              fixDelta: null,
            })),
          ),
        keyframeNeedsHuman: () => Promise.resolve(),
        keyframeMark: () => Promise.resolve(),
        runStatus: (i) => {
          log.push(i.status);
          return Promise.resolve();
        },
        runEvent: () => Promise.resolve(),
        sceneApproveKeyframes: () => Promise.resolve(0),
        runNotify: () => Promise.resolve([]),
        deliverNotifications: () => Promise.resolve({ sent: 0 }),
      };
      const prefix = `c${Math.random().toString(36).slice(2, 7)}`;
      const makeWorkers = () =>
        Promise.all([
          Worker.create({
            connection: env.nativeConnection,
            taskQueue: taskQueue(prefix, "workflows"),
            workflowsPath: new URL("../src/workflows/index.ts", import.meta.url).pathname,
          }),
          ...(["text", "vision", "image"] as const).map((q) =>
            Worker.create({
              connection: env.nativeConnection,
              taskQueue: taskQueue(prefix, q),
              activities: acts,
              // As in apps/worker: in-flight activities finish before the worker stops.
              shutdownGraceTime: "10s",
            }),
          ),
        ]);

      const handle = await env.client.workflow.start(keyframeRunWorkflow, {
        taskQueue: taskQueue(prefix, "workflows"),
        workflowId: `chaos-${prefix}`,
        args: [
          {
            tenantId: "t",
            projectId: "p",
            runId: "r",
            queuePrefix: prefix,
            flow: "all",
            retries: 0,
            pauseAfterNeedsHuman: 99,
          },
        ],
      });

      // First set of workers: stop them as soon as the first keyframe is drawn.
      const first = await makeWorkers();
      const running = first.map((w) => w.run());
      while (draws.length === 0) await new Promise((r) => setTimeout(r, 20));
      for (const w of first) w.shutdown();
      await Promise.all(running);
      const drawnBeforeRestart = draws.length;
      expect(drawnBeforeRestart).toBeLessThan(5);

      // A fresh set of workers (a new deploy) finishes the run from history.
      const second = await makeWorkers();
      const runAll = second.reduce<(p: Promise<unknown>) => Promise<unknown>>(
        (wrap, w) => (p) => wrap(w.runUntil(p)),
        (p) => p,
      );
      await runAll(handle.result());

      expect(log.at(-1)).toBe("completed");
      expect([...draws].sort()).toEqual(["a", "b", "c", "d", "e"]);
    },
  );
});
