import { TestWorkflowEnvironment } from "@temporalio/testing";
import { Worker } from "@temporalio/worker";
import { ApplicationFailure } from "@temporalio/workflow";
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
  resume: null,
};

function fakes(passing: string[], failures: { generate?: number; lock?: number } = {}) {
  const log: string[] = [];
  let n = 0;
  const acts: LibraryActivities = {
    libraryPrepare: () => Promise.resolve([]),
    assetGenerate: (i) => {
      if ((failures.generate ?? 0) > 0) {
        failures.generate = (failures.generate ?? 0) - 1;
        log.push("generate failed");
        return Promise.reject(
          ApplicationFailure.nonRetryable("storage is full", "ProviderFatalError"),
        );
      }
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
      if ((failures.lock ?? 0) > 0) {
        failures.lock = (failures.lock ?? 0) - 1;
        log.push("lock failed");
        return Promise.reject(
          ApplicationFailure.nonRetryable("storage is full", "ProviderFatalError"),
        );
      }
      log.push(`lock ${i.versionId}`);
      return Promise.resolve();
    },
  };
  return { acts, log };
}

async function run(
  passing: string[],
  signals: (h: { signal: (n: string, a: unknown) => Promise<void> }) => Promise<void>,
  opts: {
    failures?: { generate?: number; lock?: number };
    resume?: { versionId: string; pass: boolean };
  } = {},
) {
  const { acts, log } = fakes(passing, opts.failures);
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
        args: [
          {
            tenantId: "t",
            projectId: "p",
            queuePrefix: prefix,
            maxAttempts: 2,
            asset: { ...asset, resume: opts.resume ?? null },
          },
        ],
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

  it("resumes an asset that was waiting for a person without redrawing it", async () => {
    const log = await run(
      [],
      async (h) => {
        await settle();
        await h.signal("decide", { decision: "approve", memberId: "m" });
      },
      { resume: { versionId: "v9", pass: true } },
    );
    expect(log).toEqual(["status awaiting_approval", "lock v9"]);
  });

  it("hands a failed draw to a person instead of failing, and retries on request", async () => {
    const log = await run(
      ["v1"],
      async (h) => {
        await settle();
        await h.signal("decide", { decision: "reject", memberId: "m", comment: "try again" });
        await settle();
        await h.signal("decide", { decision: "approve", memberId: "m" });
      },
      { failures: { generate: 1 } },
    );
    expect(log.slice(0, 3)).toEqual(["status generating", "generate failed", "status needs_human"]);
    expect(log.at(-1)).toBe("lock v1");
  });

  it("keeps the approved image when the final save fails, and finishes on the next approval", async () => {
    const log = await run(
      ["v1"],
      async (h) => {
        await settle();
        await h.signal("decide", { decision: "approve", memberId: "m" });
        await settle();
        await h.signal("decide", { decision: "approve", memberId: "m" });
      },
      { failures: { lock: 1 } },
    );
    expect(log.filter((l) => l.startsWith("generate"))).toHaveLength(1);
    expect(log.slice(-3)).toEqual(["lock failed", "status needs_human", "lock v1"]);
  });
});
