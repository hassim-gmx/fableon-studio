import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CandidateResult, LibraryActivities } from "../src/activities";
import { taskQueue } from "../src/queues";
import { assetWorkflow } from "../src/workflows/library";

let env: TestWorkflowEnvironment;
beforeAll(async () => {
  env = await TestWorkflowEnvironment.createTimeSkipping();
});
afterAll(async () => env.teardown());

const asset = {
  assetId: "a1",
  slug: "theo",
  kind: "character",
  dependsOn: [],
  candidates: 2,
  lock: true,
  locked: false,
};

function fakes(passing: string[]) {
  const log: string[] = [];
  let n = 0;
  const acts: LibraryActivities = {
    libraryPrepare: () => Promise.resolve([]),
    assetGenerate: (i) => {
      log.push(
        `generate attempt=${i.attempt} n=${i.candidates}${i.fixDelta ? ` fix="${i.fixDelta}"` : ""}`,
      );
      return Promise.resolve(Array.from({ length: i.candidates }, () => `v${++n}`));
    },
    assetReview: (i): Promise<CandidateResult> => {
      const pass = passing.includes(i.versionId);
      return Promise.resolve({
        versionId: i.versionId,
        pass,
        score: pass ? 90 : 70,
        fixDelta: pass ? null : "make the apron brown",
      });
    },
    assetStatus: (i) => {
      log.push(`status ${i.status}`);
      return Promise.resolve();
    },
    assetUploadedVersion: () => Promise.resolve(null),
    assetLock: (i) => {
      log.push(`lock ${i.versionId}`);
      return Promise.resolve();
    },
  };
  return { acts, log };
}

async function run(
  passing: string[],
  signals: (h: { signal: (n: string, a: unknown) => Promise<void> }) => Promise<void>,
) {
  const { acts, log } = fakes(passing);
  const prefix = `t${Math.random().toString(36).slice(2, 7)}`;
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
    (async () => {
      const h = await env.client.workflow.start(assetWorkflow, {
        taskQueue: taskQueue(prefix, "workflows"),
        workflowId: `asset-${prefix}`,
        args: [{ tenantId: "t", projectId: "p", queuePrefix: prefix, maxAttempts: 2, asset }],
      });
      await signals(h);
      await h.result();
    })(),
  );
  return log;
}

const settle = () => new Promise((r) => setTimeout(r, 1500));

describe("assetWorkflow", () => {
  it("draws candidates, waits for approval, then locks", async () => {
    const log = await run(["v1"], async (h) => {
      await settle();
      await h.signal("decide", { decision: "approve", memberId: "m" });
    });
    expect(log).toEqual([
      "status generating",
      "generate attempt=1 n=2",
      "status in_review",
      "status awaiting_approval",
      "lock v1",
    ]);
  });

  it("fixes automatically once, then hands to a person after 2 attempts", async () => {
    const log = await run([], async (h) => {
      await settle();
      await h.signal("decide", { decision: "approve", memberId: "m", versionId: "v3" });
    });
    expect(log.filter((l) => l.startsWith("generate"))).toEqual([
      "generate attempt=1 n=2",
      'generate attempt=2 n=1 fix="make the apron brown"',
    ]);
    expect(log).toContain("status needs_human");
    expect(log.at(-1)).toBe("lock v3");
  });

  it("redraws with the creator's comment on reject", async () => {
    const log = await run(["v1", "v3"], async (h) => {
      await settle();
      await h.signal("decide", { decision: "reject", memberId: "m", comment: "beard shorter" });
      await settle();
      await h.signal("decide", { decision: "approve", memberId: "m" });
    });
    expect(log).toContain('generate attempt=1 n=1 fix="beard shorter"');
    expect(log.at(-1)).toBe("lock v3");
  });
});
