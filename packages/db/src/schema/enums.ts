import { pgEnum } from "drizzle-orm/pg-core";
import {
  assetKind,
  imageQuality,
  itemStatus,
  keyframeSlot,
  lane,
  projectStep,
  qualityMode,
  reviewVerdict,
  runFlow,
} from "@storyforge/shared";

/** Zod enum options as the non-empty tuple pgEnum expects. */
const values = <T extends string>(options: readonly T[]): [T, ...T[]] => options as [T, ...T[]];

// Postgres enums mirror the Zod enums in @storyforge/shared, so the database and the API agree.
export const itemStatusEnum = pgEnum("item_status", values(itemStatus.options));
export const assetKindEnum = pgEnum("asset_kind", values(assetKind.options));
export const laneEnum = pgEnum("lane", values(lane.options));
export const imageQualityEnum = pgEnum("image_quality", values(imageQuality.options));
export const qualityModeEnum = pgEnum("quality_mode", values(qualityMode.options));
export const runFlowEnum = pgEnum("run_flow", values(runFlow.options));
export const keyframeSlotEnum = pgEnum("keyframe_slot", values(keyframeSlot.options));
export const reviewVerdictEnum = pgEnum("review_verdict", values(reviewVerdict.options));
export const projectStepEnum = pgEnum("project_step", values(projectStep.options));

export const memberRoleEnum = pgEnum("member_role", ["org_admin", "member"]);
export const projectRoleEnum = pgEnum("project_role", ["owner", "editor", "reviewer", "viewer"]);
export const projectStatusEnum = pgEnum("project_status", [
  "draft",
  "active",
  "finished",
  "archived",
]);
export const planStatusEnum = pgEnum("plan_status", [
  "uploaded",
  "parsing",
  "parsed",
  "failed",
  "approved",
]);
export const assetSourceEnum = pgEnum("asset_source", ["generated", "uploaded"]);
export const versionSourceEnum = pgEnum("version_source", ["generated", "uploaded", "edited"]);
export const runStatusEnum = pgEnum("run_status", [
  "scheduled",
  "running",
  "paused",
  "cancelling",
  "cancelled",
  "completed",
  "failed",
]);
export const reviewTargetEnum = pgEnum("review_target", [
  "asset_version",
  "panel_version",
  "board_version",
  "keyframe",
]);
export const batchStatusEnum = pgEnum("batch_status", [
  "building",
  "submitted",
  "in_progress",
  "completed",
  "partially_failed",
  "failed",
  "expired",
  "cancelled",
]);
export const approvalDecisionEnum = pgEnum("approval_decision", [
  "approved",
  "rejected",
  "accepted_anyway",
]);
export const commentTargetEnum = pgEnum("comment_target", [
  "asset",
  "panel",
  "board",
  "keyframe",
  "shot",
  "animatic",
]);
export const threadKindEnum = pgEnum("thread_kind", ["comment", "change"]);
export const threadStatusEnum = pgEnum("thread_status", ["open", "resolved"]);
export const jobStatusEnum = pgEnum("job_status", [
  "pending",
  "running",
  "succeeded",
  "failed",
  "needs_human",
]);
export const exportStatusEnum = pgEnum("export_status", ["queued", "building", "ready", "failed"]);
export const webhookTrackEnum = pgEnum("webhook_track", ["voice", "video", "custom"]);
export const deliveryStatusEnum = pgEnum("delivery_status", ["pending", "delivered", "failed"]);
