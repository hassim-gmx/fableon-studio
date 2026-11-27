import { z } from "zod";

/** Lifecycle shared by every asset, panel and keyframe (plan doc, section 3). */
export const itemStatus = z.enum([
  "queued",
  "generating",
  "in_review",
  "awaiting_approval",
  "approved",
  "rejected",
  "failed",
  "needs_human",
  "stale",
]);
export type ItemStatus = z.infer<typeof itemStatus>;

export const assetKind = z.enum([
  "character",
  "extra",
  "expression_sheet",
  "location",
  "environment",
  "prop",
  "style",
]);
export type AssetKind = z.infer<typeof assetKind>;

export const lane = z.enum(["live", "overnight"]);
export type Lane = z.infer<typeof lane>;

/** Image quality levels sent to the image model. Draft maps to low, final to high. */
export const imageQuality = z.enum(["low", "medium", "high"]);
export type ImageQuality = z.infer<typeof imageQuality>;

export const qualityMode = z.enum(["draft", "final"]);
export type QualityMode = z.infer<typeof qualityMode>;

export const runFlow = z.enum(["all", "scene", "pilot"]);
export type RunFlow = z.infer<typeof runFlow>;

export const keyframeSlot = z.enum(["start", "end"]);
export type KeyframeSlot = z.infer<typeof keyframeSlot>;

export const reviewVerdict = z.enum(["pass", "warn", "fail"]);
export type ReviewVerdict = z.infer<typeof reviewVerdict>;

export const projectStep = z.enum([
  "import",
  "plan",
  "library",
  "boards",
  "preflight",
  "run",
  "keyframes",
  "animatic",
  "export",
]);
export type ProjectStep = z.infer<typeof projectStep>;

export const workerQueue = z.enum(["workflows", "text", "vision", "image", "compose", "notify"]);
export type WorkerQueue = z.infer<typeof workerQueue>;
