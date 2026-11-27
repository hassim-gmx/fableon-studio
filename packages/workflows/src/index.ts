export * from "./queues";
export * from "./activities";
export type { HelloWorkflowInput } from "./workflows/hello";
export type { SmokeImageWorkflowInput } from "./workflows/smoke-image";

/** Absolute path of the workflow entry, for Worker.create({ workflowsPath }) in development. */
export const WORKFLOWS_ENTRY = new URL("./workflows/index.ts", import.meta.url).pathname;
