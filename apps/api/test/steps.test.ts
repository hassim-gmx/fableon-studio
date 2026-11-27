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
});
