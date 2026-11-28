import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KeyframeActivities, NotifyActivities, RunScene } from "../src/activities";
import { taskQueue } from "../src/queues";
import { keyframeRedrawWorkflow, keyframeRunWorkflow } from "../src/workflows/keyframes";

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
});
afterAll(async () => env.teardown());

const SCENES: RunScene[] = [
  {
    sceneId: "sc1",
    code: "S01",
    items: [
      { shotId: "a", code: "S01_SH01", slot: "start" },
      { shotId: "b", code: "S01_SH02", slot: "start" },
      { shotId: "b", code: "S01_SH02", slot: "end" },
    ],
  },
  { sceneId: "sc2", code: "S02", items: [{ shotId: "c", code: "S02_SH01", slot: "start" }] },
];

/** Fakes: a keyframe passes unless its first draw is listed in `failFirst`. */
function fakes(opts: { failFirst?: string[]; brokenDraw?: string; scenes?: RunScene[] } = {}) {
  const log: string[] = [];
  let n = 0;
  const acts: KeyframeActivities & NotifyActivities = {
    runPrepare: () => Promise.resolve(opts.scenes ?? SCENES),
    keyframeGenerate: (i) => {
      const id = `${i.item.shotId}:${i.item.slot}#${i.attempt}`;
      if (opts.brokenDraw === id) return Promise.reject(new Error("provider down"));
      log.push(
        `draw ${id}${i.startKeyframeId ? ` from ${i.startKeyframeId}` : ""}${i.baseKeyframeId ? ` fixing ${i.baseKeyframeId}` : ""}`,
      );
      n++;
      return Promise.resolve(id);
    },
    keyframeReview: (i) => {
      log.push(`review ${i.sceneId} ${i.keyframeIds.length}`);
      return Promise.resolve(
        i.keyframeIds.map((id) => {
          const [shotId = "", rest = ""] = id.split(":");
          const [slot = "start", attempt = "1"] = rest.split("#");
          const pass = !(attempt === "1" && (opts.failFirst ?? []).includes(`${shotId}:${slot}`));
          return {
            shotId,
            slot: slot as "start" | "end",
            keyframeId: id,
            pass,
            fixDelta: pass ? null : "fix it",
          };
        }),
      );
    },
    keyframeNeedsHuman: (i) => {
      log.push(`needs person ${i.item.shotId}:${i.item.slot}`);
      return Promise.resolve();
    },
    runStatus: (i) => {
      log.push(`status ${i.status}${i.gateSceneId ? ` gate ${i.gateSceneId}` : ""}`);
      return Promise.resolve();
    },
    runEvent: () => Promise.resolve(),
    keyframeMark: (i) => {
      log.push(`mark ${i.keyframeId} ${i.status}`);
      return Promise.resolve();
    },
    sceneApproveKeyframes: (i) => {
      log.push(`approve ${i.sceneId}`);
      return Promise.resolve(1);
    },
    runNotify: (i) => {
      log.push(`notify ${i.notice}`);
      return Promise.resolve([]);
    },
    deliverNotifications: () => Promise.resolve({ sent: 0 }),
  };
  return { acts, log, drawn: () => n };
}

async function run(
  input: { flow: "all" | "scene" | "pilot"; retries: number; pauseAfterNeedsHuman?: number },
  opts: Parameters<typeof fakes>[0],
  drive: (h: { signal: (n: string, a: unknown) => Promise<void> }, log: string[]) => Promise<void>,
) {
  const { acts, log } = fakes(opts);
  const prefix = `k${Math.random().toString(36).slice(2, 7)}`;
  const workers = await Promise.all([
    Worker.create({
      connection: env.nativeConnection,
      taskQueue: taskQueue(prefix, "workflows"),
      workflowsPath: new URL("../src/workflows/index.ts", import.meta.url).pathname,
    }),
    ...(["text", "vision", "image", "notify"] as const).map((q) =>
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
      const h = await env.client.workflow.start(keyframeRunWorkflow, {
        taskQueue: taskQueue(prefix, "workflows"),
        workflowId: `run-${prefix}`,
        args: [
          {
            tenantId: "t",
            projectId: "p",
            runId: "r",
            queuePrefix: prefix,
            flow: input.flow,
            retries: input.retries,
            pauseAfterNeedsHuman: input.pauseAfterNeedsHuman ?? 99,
          },
        ],
      });
      await drive(h, log);
      await h.result();
    })(),
  );
  return log;
}

const until = async (log: string[], line: string) => {
  for (let i = 0; i < 200 && !log.includes(line); i++) await new Promise((r) => setTimeout(r, 25));
};

describe("keyframe run workflow", () => {
  it("scene by scene: pauses after S01, approves it on continue, then finishes S02", async () => {
    const log = await run({ flow: "scene", retries: 1 }, {}, async (h, l) => {
      await until(l, "status paused gate sc1");
      expect(l).not.toContain("draw c:start#1");
      await h.signal("continueRun", { memberId: "m" });
    });
    expect(log).toContain("approve sc1");
    expect(log).toContain("draw c:start#1");
    expect(log.at(-2)).toBe("status completed");
    expect(log.at(-1)).toBe("notify completed");
  });

  it("draws an end frame from its start frame and fixes a failed keyframe once", async () => {
    const log = await run({ flow: "all", retries: 1 }, { failFirst: ["a:start"] }, () =>
      Promise.resolve(),
    );
    expect(log).toContain("draw b:end#1 from b:start#1");
    expect(log).toContain("draw a:start#2 fixing a:start#1");
    expect(log.filter((l) => l.startsWith("draw a:start"))).toHaveLength(2);
    expect(log).not.toContain("status paused");
  });

  it("with no automatic fixes a failed keyframe waits for a person", async () => {
    const log = await run({ flow: "all", retries: 0 }, { failFirst: ["a:start"] }, () =>
      Promise.resolve(),
    );
    expect(log.filter((l) => l.startsWith("draw a:start"))).toHaveLength(1);
  });

  it("a keyframe that cannot be drawn goes to a person and the run carries on", async () => {
    const log = await run({ flow: "all", retries: 0 }, { brokenDraw: "a:start#1" }, () =>
      Promise.resolve(),
    );
    expect(log).toContain("needs person a:start");
    expect(log).toContain("draw c:start#1");
    expect(log).toContain("status completed");
  });

  it("pauses when too many keyframes need a person, and cancel stops the run", async () => {
    const log = await run(
      { flow: "all", retries: 0, pauseAfterNeedsHuman: 0 },
      { failFirst: ["a:start"] },
      async (h, l) => {
        await until(l, "status paused");
        await h.signal("cancelRun", { memberId: "m" });
      },
    );
    expect(log).toContain("status paused");
    expect(log).not.toContain("draw c:start#1");
    expect(log).toContain("status cancelled");
  });

  it("resumes without redrawing: keeps reviewed keyframes, reviews drawn ones, skips approved scenes", async () => {
    const scenes: RunScene[] = [
      {
        sceneId: "sc0",
        code: "S00",
        approved: true,
        items: [{ shotId: "z", code: "S00_SH01", slot: "start" }],
      },
      {
        sceneId: "sc1",
        code: "S01",
        items: [
          {
            shotId: "a",
            code: "S01_SH01",
            slot: "start",
            existing: {
              keyframeId: "a:start#1",
              attempt: 1,
              reviewed: true,
              pass: true,
              fixDelta: null,
            },
          },
          {
            shotId: "b",
            code: "S01_SH02",
            slot: "start",
            existing: {
              keyframeId: "b:start#1",
              attempt: 1,
              reviewed: false,
              pass: false,
              fixDelta: null,
            },
          },
          { shotId: "b", code: "S01_SH02", slot: "end" },
        ],
      },
    ];
    const log = await run({ flow: "all", retries: 1 }, { scenes }, () => Promise.resolve());
    expect(log.filter((l) => l.startsWith("draw"))).toEqual(["draw b:end#1 from b:start#1"]);
    expect(log).toContain("review sc1 2");
    expect(log).not.toContain("review sc0 1");
    expect(log).toContain("status completed");
  });
});

describe("keyframe redraw workflow", () => {
  it("redraws as the next version (attempt 1 at the gateway), reviews it, restores the old version's state", async () => {
    const { acts, log } = fakes();
    const seen: unknown[] = [];
    const generate = acts.keyframeGenerate.bind(acts);
    acts.keyframeGenerate = (i) => {
      seen.push({ rowAttempt: i.rowAttempt, attempt: i.attempt, human: i.human, area: i.area });
      return generate(i);
    };
    const prefix = `r${Math.random().toString(36).slice(2, 7)}`;
    const workers = await Promise.all([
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
        }),
      ),
    ]);
    const runAll = workers.reduce<(p: Promise<unknown>) => Promise<unknown>>(
      (wrap, w) => (p) => wrap(w.runUntil(p)),
      (p) => p,
    );
    await runAll(
      env.client.workflow.execute(keyframeRedrawWorkflow, {
        taskQueue: taskQueue(prefix, "workflows"),
        workflowId: `redraw-${prefix}`,
        args: [
          {
            tenantId: "t",
            projectId: "p",
            runId: "r",
            queuePrefix: prefix,
            keyframeId: "k1",
            previousStatus: "needs_human",
            item: { shotId: "a", code: "S01_SH01", slot: "start" },
            sceneId: "sc1",
            comment: "softer light",
            area: { x: 1, y: 2, w: 30, h: 30 },
            rowAttempt: 3,
          },
        ],
      }),
    );
    expect(seen).toEqual([
      { rowAttempt: 3, attempt: 1, human: true, area: { x: 1, y: 2, w: 30, h: 30 } },
    ]);
    expect(log[0]).toBe("mark k1 generating");
    expect(log).toContain("review sc1 1");
    expect(log.at(-1)).toBe("mark k1 needs_human");
  });
});
