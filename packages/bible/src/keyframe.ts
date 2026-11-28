import type { ShotFile } from "./bible";
import { panelPrompt } from "./panel";

/**
 * Keyframes (KICKOFF 2.4 step 8, 2.6, 2.8). A start keyframe renders the approved storyboard
 * panel as a finished frame, so composition is decided once, on the board; an end keyframe (moving
 * shots only) is the closing frame after the camera move, drawn from the start keyframe.
 */

export type Slot = "start" | "end";

export function keyframePrompt(
  shot: ShotFile,
  bible: Map<string, unknown>,
  slot: Slot,
  opts: { fixes?: string[]; failures?: string[]; lessons?: string[] } = {},
): string {
  const base = panelPrompt(shot, bible, opts).replace(
    "Cinematic 16:9 storyboard panel.",
    "Cinematic 16:9 keyframe of the finished film: clean, detailed, final quality.",
  );
  const composition =
    slot === "start"
      ? "[COMPOSITION] Image 1 is the approved storyboard panel for this shot. Keep its composition, camera, character positions, poses and expressions exactly; render it as a finished keyframe. The other images are references for style, faces, clothing and place."
      : `[COMPOSITION] Image 1 is this shot's opening keyframe. Draw the closing frame of the same shot after the camera move (${shot.camera}): the same characters, clothing, place and light, with the action completed. Keep the style of Image 1.`;
  return `${composition}\n${base}`;
}

export interface RunPlanScene {
  code: string;
  shots: { code: string; slots: Slot[] }[];
}

/** Keyframes in run order: scenes as chosen, every shot's start, plus end frames if enabled. */
export function runPlan(
  bible: Map<string, unknown>,
  sceneCodes: string[],
  opts: { endFrames: boolean },
): RunPlanScene[] {
  const shots = [...bible.entries()]
    .filter(([p]) => p.startsWith("shots/"))
    .map(([, j]) => j as ShotFile)
    .sort((a, b) => a.id.localeCompare(b.id));
  return sceneCodes.map((code) => ({
    code,
    shots: shots
      .filter((s) => s.id.startsWith(`${code}_`))
      .map((s) => ({
        code: s.id,
        slots: opts.endFrames ? s.keyframePlan.slots : (["start"] as Slot[]),
      })),
  }));
}

export const keyframeCount = (plan: RunPlanScene[]): number =>
  plan.reduce((n, s) => n + s.shots.reduce((m, x) => m + x.slots.length, 0), 0);

/**
 * Cost estimate for a run, retries included. `perImageUsd` is the configured price for the chosen
 * quality; references add input tokens (measured on panels: about 45% more). A share of keyframes
 * is expected to need one fix (measured on boards: about 40%).
 */
export function runEstimate(
  plan: RunPlanScene[],
  opts: {
    perImageUsd: number;
    reviewPerSceneUsd: number;
    retries: number;
    lane: "live" | "overnight";
  },
): { keyframes: number; usd: number; minutes: number } {
  const keyframes = keyframeCount(plan);
  const fixShare = opts.retries > 0 ? 0.4 : 0;
  const images = keyframes * (1 + fixShare);
  const reviews = plan.length * (1 + (opts.retries > 0 ? 1 : 0));
  const live = images * opts.perImageUsd * 1.45 + reviews * opts.reviewPerSceneUsd;
  const usd = opts.lane === "overnight" ? live / 2 : live;
  // Panels in a scene draw in parallel; a scene takes about 3 minutes with one fix round.
  const minutes = Math.max(2, Math.round(plan.length * (opts.retries > 0 ? 3 : 2)));
  return { keyframes, usd: Math.round(usd * 100) / 100, minutes };
}
