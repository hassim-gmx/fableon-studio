import { z } from "zod";
import { keyframeSlot } from "../enums";
import { sceneIdSchema, shotIdSchema } from "../ids";

/** KICKOFF 6.4: the hand-off file for the voice and video tracks. */
export const manifestKeyframe = z.object({
  slot: keyframeSlot,
  file: z.string().regex(/^keyframes\/S\d{2}_SH\d{2}(_end)?\.png$/),
  url: z.url(),
  sha256: z.string().length(64),
  review_score: z.number().int().min(0).max(100),
});

export const manifestShot = z.object({
  id: shotIdSchema,
  start_s: z.number().min(0),
  seconds: z.number().positive(),
  framing: z.string(),
  camera: z.string(),
  characters: z.array(z.string()),
  location: z.string(),
  action: z.string(),
  emotion: z.string(),
  sound: z.string(),
  dialogue: z.object({ speaker: z.string(), line: z.string(), delivery: z.string() }).nullable(),
  keyframes: z.array(manifestKeyframe).min(1),
});

export const manifest = z.object({
  project: z.string(),
  film: z.object({
    title: z.string(),
    aspect: z.literal("16:9"),
    fps: z.number().int().positive(),
    runtime_s: z.number().positive(),
  }),
  scenes: z.array(
    z.object({
      id: sceneIdSchema,
      name: z.string(),
      time_of_day: z.string(),
      subtitles: z.string().regex(/^subtitles\/S\d{2}\.srt$/),
      shots: z.array(manifestShot).min(1),
    }),
  ),
  library: z.object({
    characters: z.array(z.string()),
    expressions: z.array(z.string()),
    locations: z.array(z.string()),
    environments: z.array(z.string()),
    props: z.array(z.string()),
  }),
  cost_usd_total: z.number().min(0),
  generated_at: z.iso.datetime(),
});
export type Manifest = z.infer<typeof manifest>;
