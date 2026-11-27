import { z } from "zod";
import { itemStatus, keyframeSlot } from "./enums";

/**
 * Realtime events. Every state change publishes one of these to Redis; the API streams them per
 * project over SSE. Payloads carry IDs and states, never secrets or signed URLs.
 */
const base = {
  projectId: z.uuid(),
  at: z.iso.datetime(),
};

export const realtimeEvent = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("system.hello"),
    ...base,
    message: z.string(),
    workflowId: z.string(),
  }),
  z.object({ type: z.literal("asset.updated"), ...base, assetId: z.uuid(), status: itemStatus }),
  z.object({
    type: z.literal("panel.reviewed"),
    ...base,
    shotId: z.string(),
    versionId: z.uuid(),
    verdict: z.enum(["pass", "warn", "fail"]),
  }),
  z.object({
    type: z.literal("keyframe.updated"),
    ...base,
    runId: z.uuid(),
    shotId: z.string(),
    slot: keyframeSlot,
    status: itemStatus,
  }),
  z.object({
    type: z.literal("run.progress"),
    ...base,
    runId: z.uuid(),
    ready: z.number().int(),
    passed: z.number().int(),
    needsHuman: z.number().int(),
    spentUsd: z.number(),
  }),
  z.object({ type: z.literal("run.paused"), ...base, runId: z.uuid(), sceneId: z.string() }),
  z.object({
    type: z.literal("comment.created"),
    ...base,
    threadId: z.uuid(),
    commentId: z.uuid(),
  }),
  z.object({
    type: z.literal("notification.created"),
    ...base,
    notificationId: z.uuid(),
    userId: z.uuid(),
  }),
  z.object({ type: z.literal("project.updated"), ...base }),
  z.object({ type: z.literal("presence.updated"), ...base, memberIds: z.array(z.uuid()) }),
  z.object({
    type: z.literal("budget.warning"),
    ...base,
    scope: z.string(),
    spentUsd: z.number(),
    capUsd: z.number(),
  }),
]);
export type RealtimeEvent = z.infer<typeof realtimeEvent>;
export type RealtimeEventType = RealtimeEvent["type"];
