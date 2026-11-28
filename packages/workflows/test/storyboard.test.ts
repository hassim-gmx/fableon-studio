import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PanelResult, StoryboardActivities } from "../src/activities";
import { taskQueue } from "../src/queues";
import { sceneBoardWorkflow } from "../src/workflows/storyboard";

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
});
afterAll(async () => env.teardown());

interface Panel {
  shotId: string;
  code: string;
  versionId: string | null;
  reviewed: boolean;
  pass: boolean;
}

/**
 * Fake activities: panels pass review once their version is in `passing`. Every call is logged so
 * the tests can assert exactly which model calls a scene costs.
 */
function fakes(passing: (versionId: string, attempt: number) => boolean) {
  const log: string[] = [];
  const drawn = new Map<string, number>();
  const panels: Panel[] = [
    { shotId: "s1", code: "S01_SH01", versionId: null, reviewed: false, pass: false },
    { shotId: "s2", code: "S01_SH02", versionId: null, reviewed: false, pass: false },
  ];
  const acts: StoryboardActivities = {
    boardsPrepare: () => Promise.resolve([]),
    scenePanels: () => Promise.resolve(panels.map((p) => ({ ...p }))),
    panelGenerate: (i) => {
      // Version ids are per shot (s1.1, s1.2), so parallel draws stay deterministic.
      const k = (drawn.get(i.shotId) ?? 0) + 1;
      drawn.set(i.shotId, k);
      const id = `${i.shotId}.${k}`;
      log.push(
        `generate ${i.shotId} attempt=${i.attempt}${i.fixDelta ? ` fix="${i.fixDelta}"` : ""}${i.baseVersionId ? ` base=${i.baseVersionId}` : ""}${i.area ? " area" : ""}`,
      );
      const p = panels.find((x) => x.shotId === i.shotId);
      if (p) Object.assign(p, { versionId: id, reviewed: false, pass: false });
      return Promise.resolve(id);
    },
    boardReview: (i): Promise<PanelResult[]> => {
      log.push(`review ${i.shotIds.join(",")} attempt=${i.attempt}`);
      return Promise.resolve(
        i.shotIds.map((shotId) => {
          const p = panels.find((x) => x.shotId === shotId);
          const versionId = p?.versionId ?? "";
          const pass = passing(versionId, i.attempt);
          if (p) Object.assign(p, { reviewed: true, pass });
          return {
            shotId,
            versionId,
            pass,
            score: pass ? 90 : 60,
            fixDelta: pass ? null : "fix the lantern",
          };
        }),
      );
    },
    boardCompose: () => {
      log.push("compose");
      return Promise.resolve("b");
    },
    panelRevert: (i) => {
      log.push(`revert ${i.shotId} to ${i.versionId}`);
      const p = panels.find((x) => x.shotId === i.shotId);
      if (p) Object.assign(p, { versionId: i.versionId, reviewed: true, pass: true });
      return Promise.resolve();
    },
    panelAccept: (i) => {
      log.push(`accept ${i.shotId} ${i.versionId}`);
      const p = panels.find((x) => x.shotId === i.shotId);
      if (p) p.pass = true;
      return Promise.resolve();
    },
    boardStatus: (i) => {
      log.push(`status ${i.status}${i.status === "needs_human" ? `: ${i.note ?? ""}` : ""}`);
      return Promise.resolve();
    },
    boardApprove: () => {
      log.push("approve");
      return Promise.resolve();
    },
  };
  return { acts, log };
}

async function run(
  passing: (versionId: string, attempt: number) => boolean,
  signals: (h: { signal: (n: string, a: unknown) => Promise<void> }) => Promise<void>,
) {
  const { acts, log } = fakes(passing);
  const prefix = `b${Math.random().toString(36).slice(2, 7)}`;
  const workers = await Promise.all([
    Worker.create({
      connection: env.nativeConnection,
      taskQueue: taskQueue(prefix, "workflows"),
      workflowsPath: new URL("../src/workflows/index.ts", import.meta.url).pathname,
    }),
    ...(["text", "vision", "image", "compose"] as const).map((q) =>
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
    (async () => {
      const h = await env.client.workflow.start(sceneBoardWorkflow, {
        taskQueue: taskQueue(prefix, "workflows"),
        workflowId: `board-${prefix}`,
        args: [
          {
            tenantId: "t",
            projectId: "p",
            queuePrefix: prefix,
            maxAttempts: 2,
            sceneId: "sc1",
            pilotSceneCode: null,
          },
        ],
      });
      await signals(h);
      await h.result();
    })(),
  );
  return log;
}

const approve = (h: { signal: (n: string, a: unknown) => Promise<void> }) =>
  h.signal("approveBoard", { memberId: "m" });

describe("scene board workflow", () => {
  it("draws every panel, reviews the board in one call, fixes a failing panel once, then waits", async () => {
    // S01_SH02's first draw fails; its fix passes.
    const log = await run((v) => v !== "s2.1", approve);
    expect(log.filter((l) => l.startsWith("generate")).sort()).toEqual([
      "generate s1 attempt=1",
      "generate s2 attempt=1",
      'generate s2 attempt=2 fix="fix the lantern" base=s2.1',
    ]);
    expect(log.filter((l) => l.startsWith("review"))).toEqual([
      "review s1,s2 attempt=1",
      "review s2 attempt=2",
    ]);
    expect(log.slice(-3)).toEqual(["compose", "status awaiting_approval", "approve"]);
  });

  it("stops at the attempt cap and hands the board to a person", async () => {
    const log = await run((v) => v === "s1.1", approve);
    expect(log.filter((l) => l.startsWith("generate"))).toHaveLength(3);
    expect(log).toContain("status needs_human: S01_SH02 did not pass after 2 automatic attempts.");
    expect(log.at(-1)).toBe("approve");
  });

  it("redraws only the changed area of one panel and re-reviews only that panel", async () => {
    const log = await run(
      () => true,
      async (h) => {
        await h.signal("panelAction", {
          kind: "change",
          shotId: "s1",
          comment: "lantern brighter",
          area: { x: 10, y: 10, w: 20, h: 20 },
          memberId: "m",
        });
        await approve(h);
      },
    );
    expect(log).toContain('generate s1 attempt=1 fix="lantern brighter" base=s1.1 area');
    expect(log.filter((l) => l.startsWith("review")).at(-1)).toBe("review s1 attempt=1");
    expect(log.filter((l) => l === "compose")).toHaveLength(2);
  });

  it("reverts for free: no drawing and no review, only a recompose", async () => {
    const log = await run(
      () => true,
      async (h) => {
        await h.signal("panelAction", {
          kind: "revert",
          shotId: "s1",
          versionId: "v0",
          memberId: "m",
        });
        await approve(h);
      },
    );
    expect(log.filter((l) => l.startsWith("generate"))).toHaveLength(2);
    expect(log.filter((l) => l.startsWith("review"))).toHaveLength(1);
    expect(log).toContain("revert s1 to v0");
    expect(log.filter((l) => l === "compose")).toHaveLength(2);
  });

  it("a person approving a failed panel clears needs_human without drawing or composing", async () => {
    const log = await run(
      (v) => v === "s1.1",
      async (h) => {
        await h.signal("panelAction", {
          kind: "accept",
          shotId: "s2",
          versionId: "s2.2",
          memberId: "m",
        });
        await approve(h);
      },
    );
    const i = log.indexOf("accept s2 s2.2");
    expect(i).toBeGreaterThan(-1);
    expect(log.slice(i)).toEqual(["accept s2 s2.2", "status awaiting_approval", "approve"]);
  });
});
