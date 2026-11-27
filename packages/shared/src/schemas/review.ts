import { z } from "zod";
import { reviewVerdict } from "../enums";

/** KICKOFF 6.2: the review output contract for panels and keyframes. */
export const reviewCheckNames = [
  "needed",
  "characters",
  "identity",
  "wardrobe_props",
  "expression",
  "framing",
  "location_time",
  "continuity",
  "technical",
  "story_rules",
  "clean_frame",
] as const;
export type ReviewCheckName = (typeof reviewCheckNames)[number];

export const reviewChecks = z.object(
  Object.fromEntries(reviewCheckNames.map((k) => [k, reviewVerdict])) as Record<
    ReviewCheckName,
    typeof reviewVerdict
  >,
);

export const reviewResult = z.object({
  target: z.string().min(1),
  version_id: z.string().min(1),
  verdict: reviewVerdict,
  score: z.number().int().min(0).max(100),
  checks: reviewChecks,
  identity_score: z.number().min(0).max(1).nullable().optional(),
  note: z.string().min(1).max(400),
  fix_delta: z.string().max(600).nullable(),
});
export type ReviewResult = z.infer<typeof reviewResult>;
