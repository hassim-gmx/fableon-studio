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
  library?: Counts;
  boards?: Counts;
  /** Status of the latest keyframe run, if any. */
  run?: string | null;
  /** Current keyframes: total, approved, and how many wait for a person. */
  keyframes?: { total: number; approved: number; waiting: number };
}

interface Counts {
  total: number;
  approved: number;
  waiting: number;
  working: number;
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
    const libDone =
      planDone &&
      !!input.library &&
      input.library.total > 0 &&
      input.library.approved === input.library.total;
    const b = input.boards;
    const boardsStarted = !!b && b.approved + b.waiting + b.working > 0;
    if (step === "boards" && (libDone || boardsStarted) && b && b.total > 0) {
      if (b.approved === b.total) return { step, label, state: "done", meta: "All approved" };
      const meta =
        b.waiting > 0
          ? `${b.waiting} ${b.waiting === 1 ? "board waits" : "boards wait"} on you`
          : b.working > 0
            ? `Drawing, ${b.approved} of ${b.total} approved`
            : boardsStarted
              ? `${b.approved} of ${b.total} approved`
              : "Not started";
      return { step, label, state: "current", meta };
    }
    const boardsDone = !!b && b.total > 0 && b.approved === b.total;
    const run = input.run ?? null;
    if (step === "preflight" && (boardsDone || run)) {
      if (run) return { step, label, state: "done", meta: "Started" };
      return { step, label, state: "current", meta: "Ready to configure" };
    }
    if (step === "run" && run) {
      const meta: Record<string, string> = {
        scheduled: "Starting",
        running: "Running",
        paused: "Waiting for you",
        cancelling: "Cancelling",
        cancelled: "Cancelled",
        failed: "Stopped",
        completed: "Finished",
      };
      return {
        step,
        label,
        state: run === "completed" ? "done" : "current",
        meta: meta[run] ?? run,
      };
    }
    const k = input.keyframes;
    if (step === "keyframes" && k && k.total > 0) {
      if (k.approved === k.total) return { step, label, state: "done", meta: "All approved" };
      return {
        step,
        label,
        state: "current",
        meta:
          k.waiting > 0 ? `${k.waiting} waiting on you` : `${k.approved} of ${k.total} approved`,
      };
    }
    // Export opens once there are keyframes; only approved ones go into the ZIP.
    if (step === "export" && k && k.total > 0)
      return {
        step,
        label,
        state: "current",
        meta: k.approved === k.total ? "Ready" : `${k.approved} of ${k.total} approved`,
      };
    if (step === "animatic" && k && k.total > 0)
      return {
        step,
        label,
        state: k.approved === k.total ? "done" : "current",
        meta: "Ready to play",
      };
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
