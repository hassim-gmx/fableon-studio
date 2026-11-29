/**
 * Activity contracts. Workflows import only these types; implementations live in apps/worker so
 * workflow code stays deterministic and free of I/O.
 */
export interface HelloInput {
  tenantId: string;
  projectId: string;
  name: string;
  workflowId: string;
}

export interface SmokeImageInput {
  tenantId: string;
  projectId: string | null;
}

export interface SmokeImageResult {
  imageKey: string;
  width: number | null;
  height: number | null;
  costUsd: number;
  cacheHit: boolean;
  requestHash: string;
}

export interface TextActivities {
  hello(input: HelloInput): Promise<string>;
}

export interface ImageActivities {
  smokeImage(input: SmokeImageInput): Promise<SmokeImageResult>;
}

export interface IntakeRef {
  tenantId: string;
  projectId: string;
  planVersion: number;
}

export interface IntakeActivities {
  /** PDF text, model extraction, validation. Saves the parsed plan on the plan row. */
  intakeParse(input: IntakeRef & { attempt: number }): Promise<void>;
  /** Enrichment and the versioned Production Bible; marks the plan parsed (ready for review). */
  intakeBible(input: IntakeRef & { attempt: number }): Promise<void>;
  intakeFailed(input: IntakeRef & { reason: string }): Promise<void>;
  intakeApprove(input: IntakeRef & { memberId: string }): Promise<void>;
}

export interface LibraryRef {
  tenantId: string;
  projectId: string;
}

export interface PreparedAsset {
  assetId: string;
  slug: string;
  kind: string;
  dependsOn: string[];
  candidates: number;
  lock: boolean;
  /** Already approved and locked (a re-run of the library skips it). */
  locked: boolean;
  /** Resuming: the image already waiting for a person (no redraw), and whether it passed review. */
  resume: { versionId: string; pass: boolean } | null;
}

export interface CandidateResult {
  versionId: string;
  pass: boolean;
  score: number;
  fixDelta: string | null;
}

export interface LibraryActivities {
  /** Create asset rows from the Bible (idempotent) and return the library plan. */
  libraryPrepare(input: LibraryRef): Promise<PreparedAsset[]>;
  /** Draw candidates at low quality. With baseVersionId it edits that image instead (a fix). */
  assetGenerate(
    input: LibraryRef & {
      assetId: string;
      attempt: number;
      candidates: number;
      fixDelta: string | null;
      baseVersionId: string | null;
    },
  ): Promise<string[]>;
  /** Vision review against the Bible; stores the review and returns the pass decision. */
  assetReview(
    input: LibraryRef & { assetId: string; versionId: string; attempt: number },
  ): Promise<CandidateResult>;
  assetStatus(
    input: LibraryRef & {
      assetId: string;
      status: "generating" | "in_review" | "awaiting_approval" | "needs_human" | "approved";
      currentVersionId: string | null;
      note: string | null;
    },
  ): Promise<void>;
  /** Latest uploaded reference not yet reviewed, if the creator uploaded one before drawing started. */
  assetUploadedVersion(input: LibraryRef & { assetId: string }): Promise<string | null>;
  /** On approval: re-render at final quality, record the approval, caption it back into the Bible. */
  assetLock(
    input: LibraryRef & { assetId: string; versionId: string; memberId: string; lock: boolean },
  ): Promise<void>;
}

export interface BoardScene {
  sceneId: string;
  code: string;
  approved: boolean;
}

export interface PanelResult {
  shotId: string;
  versionId: string;
  pass: boolean;
  score: number;
  fixDelta: string | null;
}

export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface StoryboardActivities {
  boardsPrepare(input: LibraryRef): Promise<BoardScene[]>;
  /** Shots of a scene with their current panel (resume: existing panels are kept). */
  scenePanels(
    input: LibraryRef & { sceneId: string },
  ): Promise<
    { shotId: string; code: string; versionId: string | null; reviewed: boolean; pass: boolean }[]
  >;
  /** Draw one panel at low quality. With baseVersionId it edits that panel; with area only that region. */
  panelGenerate(
    input: LibraryRef & {
      sceneId: string;
      shotId: string;
      attempt: number;
      fixDelta: string | null;
      baseVersionId: string | null;
      area: Area | null;
      pilotSceneCode: string | null;
      /** Which review checks this draw must fix ("all" = every failed or warned one), one redraw. */
      fixChecks?: FixChecks;
    },
  ): Promise<string>;
  /** One review call for the board: the listed panels are judged, neighbours give context. */
  boardReview(
    input: LibraryRef & { sceneId: string; shotIds: string[]; attempt: number },
  ): Promise<PanelResult[]>;
  /** Compose the board PNG in code from the current panels (no model call). */
  boardCompose(input: LibraryRef & { sceneId: string }): Promise<string>;
  panelRevert(input: LibraryRef & { shotId: string; versionId: string }): Promise<void>;
  /** A person approves one panel version as it is (overrides the AI review for that panel). */
  panelAccept(
    input: LibraryRef & { shotId: string; versionId: string; memberId: string },
  ): Promise<void>;
  boardStatus(
    input: LibraryRef & {
      sceneId: string;
      status: "generating" | "in_review" | "awaiting_approval" | "needs_human" | "approved";
      note: string | null;
    },
  ): Promise<void>;
  boardApprove(
    input: LibraryRef & { sceneId: string; memberId: string; overridden?: string[] },
  ): Promise<void>;
}

/** Error types an activity throws that must never be retried by Temporal. */
// --- Keyframe runs (Phase 6) ------------------------------------------------------------------

export interface RunRef extends LibraryRef {
  runId: string;
}

/** One keyframe to make: a shot's start frame, or its end frame (moving shots). */
export interface RunItem {
  shotId: string;
  code: string;
  slot: "start" | "end";
  /** On resume: the latest keyframe already made for this item, so it is not drawn again. */
  existing?: {
    keyframeId: string;
    attempt: number;
    /** Drawn and reviewed (pass says how it went); drawn but not reviewed yet otherwise. */
    reviewed: boolean;
    pass: boolean;
    fixDelta: string | null;
  } | null;
}

export interface RunScene {
  sceneId: string;
  code: string;
  items: RunItem[];
  /** Every keyframe of the scene is already approved (a resumed run skips it and its gate). */
  approved?: boolean;
}

export interface KeyframeResult {
  shotId: string;
  slot: "start" | "end";
  keyframeId: string;
  pass: boolean;
  fixDelta: string | null;
}

export type RunNotice = "paused" | "completed" | "failed" | "cancelled";

export interface KeyframeActivities {
  /** Freeze the inputs (Bible, approved panels, locked references) and return the run plan. */
  runPrepare(input: RunRef): Promise<RunScene[]>;
  /** Draw one keyframe (attempt 1) or fix one (attempt 2, an edit of the failed keyframe). */
  keyframeGenerate(
    input: RunRef & {
      item: RunItem;
      attempt: number;
      fixDelta: string | null;
      baseKeyframeId: string | null;
      /** For an end frame: the start keyframe it continues from. */
      startKeyframeId: string | null;
      /** Version number of the new row when a person asks for a redraw (attempt stays 1). */
      rowAttempt?: number;
      /** A person's change: limited to this area, or to the area a locate call finds. */
      area?: Area | null;
      human?: boolean;
      /** Which review checks this draw must fix ("all" = every failed or warned one). */
      fixChecks?: FixChecks;
    },
  ): Promise<string>;
  /** One review call for a scene's keyframes; neighbours and panels give continuity. */
  keyframeReview(
    input: RunRef & { sceneId: string; keyframeIds: string[]; attempt: number },
  ): Promise<KeyframeResult[]>;
  /** Set one keyframe's status (a redraw in progress, or restoring it afterwards). */
  keyframeMark(
    input: RunRef & {
      keyframeId: string;
      status:
        | "generating"
        | "awaiting_approval"
        | "needs_human"
        | "approved"
        | "in_review"
        | "failed"
        | "queued";
    },
  ): Promise<void>;
  /** A keyframe that could not be drawn goes to a person instead of failing the run. */
  keyframeNeedsHuman(
    input: RunRef & { item: RunItem; attempt: number; note: string },
  ): Promise<void>;
  runStatus(
    input: RunRef & {
      status: "running" | "paused" | "completed" | "failed" | "cancelled";
      note: string | null;
      gateSceneId: string | null;
    },
  ): Promise<void>;
  /** One line in the run's activity feed, plus a live progress event. */
  runEvent(input: RunRef & { text: string; sceneId?: string | null }): Promise<void>;
  /** At a gate: approve the passed keyframes of the scene the person just approved. */
  sceneApproveKeyframes(input: RunRef & { sceneId: string; memberId: string }): Promise<number>;
  /** Notifications for reviewers; returns the outbox ids to deliver. */
  runNotify(input: RunRef & { notice: RunNotice; text: string }): Promise<string[]>;
}

// --- Export and hand-off (Phase 8) -------------------------------------------------------------

export interface ExportRef extends LibraryRef {
  exportId: string;
}

export interface ExportActivities {
  /** Build the ZIP in the brief's layout plus manifest, reports and notes; stream it to storage. */
  exportBuild(input: ExportRef): Promise<{ sizeBytes: number; files: number }>;
  exportFailed(input: ExportRef & { note: string }): Promise<void>;
  /** In-app and email notice for the person who asked; returns outbox ids to deliver. */
  exportNotify(input: ExportRef): Promise<string[]>;
  /** Active endpoints for a track (voice, video) in this organisation. */
  webhookTargets(input: LibraryRef & { track: "voice" | "video" }): Promise<string[]>;
  /** Signed POST of the export (fresh links and the manifest) to one endpoint; recorded. */
  webhookDeliver(
    input: ExportRef & { endpointId: string; track: "voice" | "video" },
  ): Promise<number>;
}

/** Notification delivery (email, Slack). Runs on the notify queue. */
export interface NotifyActivities {
  deliverNotifications(input: { tenantId: string; ids: string[] }): Promise<{ sent: number }>;
}

/**
 * Retry policy for activities that touch the database, object storage or a model. Backs off to 2
 * minutes and keeps trying for about 15 minutes, so a network or database blip (a DNS failure, a
 * failover, a restart) pauses work instead of failing it. Model output problems are not retried
 * here: they come back as results and count against the 2-attempt cap (ADR-0003).
 */
export const RESILIENT_RETRY = {
  maximumAttempts: 12,
  initialInterval: "5s",
  backoffCoefficient: 2,
  maximumInterval: "2m",
} as const;

export const NON_RETRYABLE = [
  "BudgetExceededError",
  "NeedsHumanError",
  "InvalidOutputError",
  "ProviderFatalError",
  "NotConfiguredError",
  "ZodError",
];

/** Review checks a redraw must fix together: "all" failed or warned checks, or named ones. */
export type FixChecks = "all" | string[] | null;

export interface ProjectActivities {
  /** Delete a deleted (archived) project's files and rows; the ledger and audit trail stay. */
  projectPurge(input: { tenantId: string; projectId: string }): Promise<{
    files: number;
    purged: boolean;
  }>;
}
