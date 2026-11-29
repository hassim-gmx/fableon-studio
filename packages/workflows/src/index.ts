export * from "./queues";
export * from "./activities";
export type { HelloWorkflowInput } from "./workflows/hello";
export type { SmokeImageWorkflowInput } from "./workflows/smoke-image";

/** Absolute path of the workflow entry, for Worker.create({ workflowsPath }) in development. */
export const WORKFLOWS_ENTRY = new URL("./workflows/index.ts", import.meta.url).pathname;
export type { IntakeWorkflowInput, ApprovePlanSignal } from "./workflows/intake";

/** Workflow IDs: one intake per project; a new planner version replaces the running one. */
export const intakeWorkflowId = (projectId: string): string => `intake-${projectId}`;
export type { AssetDecision, LibraryWorkflowInput } from "./workflows/library";
/** Library workflow per project and one workflow per asset. */
export const libraryWorkflowId = (projectId: string): string => `library-${projectId}`;
export const assetWorkflowIdFor = (assetId: string): string => `asset-${assetId}`;
export type { PanelAction, StoryboardsWorkflowInput } from "./workflows/storyboard";
export const storyboardsWorkflowId = (projectId: string): string => `storyboards-${projectId}`;
export const boardWorkflowIdFor = (sceneId: string): string => `board-${sceneId}`;
export type { NotifyWorkflowInput } from "./workflows/notify";
/** One delivery workflow per comment; duplicates are refused, so a retried request sends once. */
export const notifyWorkflowId = (commentId: string): string => `notify-${commentId}`;
export type { KeyframeRunInput } from "./workflows/keyframes";
/** One workflow per keyframe run (the run row's id). */
export const keyframeRunWorkflowId = (runId: string): string => `keyframe-run-${runId}`;
export type { KeyframeRedrawInput } from "./workflows/keyframes";
export type { ExportWorkflowInput, SendToTrackInput } from "./workflows/export";
export const exportWorkflowId = (exportId: string): string => `export-${exportId}`;
export type { ProjectPurgeInput } from "./workflows/project";
/** One purge per project; a repeated delete request finds it already started. */
export const projectPurgeWorkflowId = (projectId: string): string => `project-purge-${projectId}`;
