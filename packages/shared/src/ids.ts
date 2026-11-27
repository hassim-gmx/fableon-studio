import { z } from "zod";

/** S01 */
export const SCENE_ID = /^S\d{2}$/;
/** S01_SH03 */
export const SHOT_ID = /^S\d{2}_SH\d{2}$/;

export const sceneIdSchema = z.string().regex(SCENE_ID, "Scene IDs look like S01");
export const shotIdSchema = z.string().regex(SHOT_ID, "Shot IDs look like S01_SH03");

/**
 * Every usage_log row carries a shot tag: a real shot ID, a scene ID for scene-level work
 * (as in the brief's sample log), or a shared tag that is later allocated to shots by appearance.
 */
const SHARED_TAG = /^(PLAN|STYLE|SMOKE|SPIKE|LIBRARY:[a-z0-9][a-z0-9-]{0,62}|BOARD:S\d{2})$/;

export const usageTagSchema = z
  .string()
  .refine(
    (v) => SHOT_ID.test(v) || SCENE_ID.test(v) || SHARED_TAG.test(v),
    "Use a shot ID (S01_SH03), a scene ID (S01) or a shared tag (PLAN, STYLE, SMOKE, SPIKE, LIBRARY:<slug>, BOARD:<scene>)",
  );
export type UsageTag = z.infer<typeof usageTagSchema>;

export const usageTag = {
  plan: "PLAN",
  style: "STYLE",
  smoke: "SMOKE",
  spike: "SPIKE",
  library: (slug: string): string => `LIBRARY:${slug}`,
  board: (sceneId: string): string => `BOARD:${sceneId}`,
} as const;

export const uuidSchema = z.uuid();

/** Keyframe file name in the export: S03_SH05.png for start frames, S03_SH05_end.png for end frames. */
export function keyframeFileName(shotId: string, slot: "start" | "end"): string {
  return slot === "start" ? `${shotId}.png` : `${shotId}_end.png`;
}

/** Batch custom_id for a keyframe, for example S03_SH05:end. */
export function keyframeCustomId(shotId: string, slot: "start" | "end"): string {
  return `${shotId}:${slot}`;
}
