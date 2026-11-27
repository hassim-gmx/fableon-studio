import type { ProjectStep, StepStatus } from "@storyforge/shared";

/**
 * Pipeline steps shown in the project rail (mockup: 9 steps). Status is derived from data, never
 * stored, so it cannot drift. Later phases extend the inputs (library, boards, runs).
 */
export const STEPS: readonly { step: ProjectStep; label: string; locked: string }[] = [
  { step: "import", label: "Import", locked: "" },
  { step: "plan", label: "Plan and Bible", locked: "After import" },
  { step: "library", label: "Library", locked: "After the plan" },
  { step: "boards", label: "Storyboards", locked: "After the library" },
  { step: "preflight", label: "Keyframe run", locked: "After the boards" },
  { step: "run", label: "Run monitor", locked: "Not started" },
  { step: "keyframes", label: "Review keyframes", locked: "After the run" },
  { step: "animatic", label: "Animatic", locked: "After the run" },
  { step: "export", label: "Export", locked: "After approval" },
];

export type PlannerState = "none" | "uploaded" | "parsing" | "parsed" | "failed" | "approved";

export interface StepInputs {
  planner: PlannerState;
  library?: { total: number; approved: number; waiting: number; working: number };
}

export interface DerivedProgress {
  steps: StepStatus[];
  currentStep: ProjectStep;
  stepIndex: number;
  stage: string;
  stageTone: "info" | "warn" | "pass";
}

export function deriveSteps(input: StepInputs): DerivedProgress {
  const importMeta: Record<PlannerState, { meta: string; done: boolean }> = {
    none: { meta: "Upload the planner", done: false },
    uploaded: { meta: "Planner uploaded", done: false },
    parsing: { meta: "Reading the planner", done: false },
    failed: { meta: "Could not read the planner", done: false },
    parsed: { meta: "Planner read", done: true },
    approved: { meta: "Planner read", done: true },
  };
  const imp = importMeta[input.planner];
  const planDone = input.planner === "approved";

  const steps: StepStatus[] = STEPS.map(({ step, label, locked }) => {
    if (step === "import")
      return { step, label, state: imp.done ? "done" : "current", meta: imp.meta };
    if (step === "plan") {
      if (planDone) return { step, label, state: "done", meta: "Approved" };
      if (input.planner === "parsed")
        return { step, label, state: "current", meta: "Ready for review" };
      return { step, label, state: "locked", meta: locked };
    }
    if (step === "library" && planDone) {
      const lib = input.library;
      if (!lib || lib.total === 0) return { step, label, state: "current", meta: "Not started" };
      if (lib.approved === lib.total) return { step, label, state: "done", meta: "Approved" };
      const meta =
        lib.waiting > 0
          ? `${lib.waiting} waiting on you`
          : lib.working > 0
            ? `Drawing, ${lib.approved} of ${lib.total} approved`
            : `${lib.approved} of ${lib.total} approved`;
      return { step, label, state: "current", meta };
    }
    return { step, label, state: "locked", meta: locked };
  });

  const index = Math.max(
    0,
    steps.findIndex((s) => s.state === "current"),
  );
  const current = steps[index] ?? steps[0];
  const stage =
    input.planner === "none"
      ? "Waiting for the planner"
      : input.planner === "parsed"
        ? "Plan ready for review"
        : (current?.meta ?? "In progress");
  const stageTone = input.planner === "parsed" || input.planner === "failed" ? "warn" : "info";
  return { steps, currentStep: current?.step ?? "import", stepIndex: index, stage, stageTone };
}
