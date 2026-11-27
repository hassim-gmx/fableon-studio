export * from "./queues";
export * from "./activities";
export type { HelloWorkflowInput } from "./workflows/hello";
export type { SmokeImageWorkflowInput } from "./workflows/smoke-image";

/** Absolute path of the workflow entry, for Worker.create({ workflowsPath }) in development. */
export const WORKFLOWS_ENTRY = new URL("./workflows/index.ts", import.meta.url).pathname;
export type { IntakeWorkflowInput, ApprovePlanSignal } from "./workflows/intake";

/** Workflow IDs: one intake per project; a new planner version replaces the running one. */
export const intakeWorkflowId = (projectId: string): string => `intake-${projectId}`;
