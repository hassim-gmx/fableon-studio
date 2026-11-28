import { describe, expect, it } from "vitest";
import { deriveSteps } from "../src/services/steps";

describe("pipeline steps", () => {
  it("starts on import with nine steps", () => {
    const p = deriveSteps({ planner: "none" });
    expect(p.steps).toHaveLength(9);
    expect(p.currentStep).toBe("import");
    expect(p.steps[0]).toMatchObject({ state: "current", meta: "Upload the planner" });
    expect(p.steps.slice(1).every((s) => s.state === "locked")).toBe(true);
  });

  it("moves to the plan once the planner is read, and flags it for review", () => {
    const p = deriveSteps({ planner: "parsed" });
    expect(p.steps[0]?.state).toBe("done");
    expect(p.currentStep).toBe("plan");
    expect(p).toMatchObject({ stepIndex: 1, stage: "Plan ready for review", stageTone: "warn" });
  });

  it("opens the library after the plan is approved", () => {
    const p = deriveSteps({ planner: "approved" });
    expect(p.steps[1]).toMatchObject({ state: "done", meta: "Approved" });
    expect(p.currentStep).toBe("library");
  });

  it("opens storyboards once the whole library is approved", () => {
    const lib = { total: 5, approved: 5, waiting: 0, working: 0 };
    const p = deriveSteps({
      planner: "approved",
      library: lib,
      boards: { total: 3, approved: 1, waiting: 1, working: 0 },
    });
    expect(p.steps[2]).toMatchObject({ state: "done" });
    expect(p.currentStep).toBe("boards");
    expect(p.steps[3]).toMatchObject({ state: "current", meta: "1 board waits on you" });
  });

  it("keeps storyboards locked while the library is still open", () => {
    const p = deriveSteps({
      planner: "approved",
      library: { total: 5, approved: 3, waiting: 2, working: 0 },
      boards: { total: 3, approved: 0, waiting: 0, working: 0 },
    });
    expect(p.steps[3]?.state).toBe("locked");
  });

  it("marks storyboards done when every board is approved", () => {
    const lib = { total: 5, approved: 5, waiting: 0, working: 0 };
    const p = deriveSteps({
      planner: "approved",
      library: lib,
      boards: { total: 3, approved: 3, waiting: 0, working: 0 },
    });
    expect(p.steps[3]).toMatchObject({ state: "done", meta: "All approved" });
  });

  it("opens the keyframe run after every board is approved, then shows the run", () => {
    const lib = { total: 5, approved: 5, waiting: 0, working: 0 };
    const boards = { total: 3, approved: 3, waiting: 0, working: 0 };
    const before = deriveSteps({ planner: "approved", library: lib, boards });
    expect(before.currentStep).toBe("preflight");
    expect(before.steps[4]).toMatchObject({ state: "current", meta: "Ready to configure" });
    const paused = deriveSteps({ planner: "approved", library: lib, boards, run: "paused" });
    expect(paused.steps[4]).toMatchObject({ state: "done", meta: "Started" });
    expect(paused.currentStep).toBe("run");
    expect(paused.steps[5]).toMatchObject({ state: "current", meta: "Waiting for you" });
  });
});
