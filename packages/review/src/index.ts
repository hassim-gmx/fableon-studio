import { z } from "zod";

/**
 * Review contracts and pass rules (KICKOFF 2.7). The vision model returns structured JSON; the
 * pass decision is made here, in code, so it is the same everywhere and testable.
 */

export const PASS_SCORE = 85;

export const verdict = z.enum(["pass", "warn", "fail"]);

/** Library asset review: graded attribute by attribute against the asset's Bible file. */
export const assetReview = z.object({
  verdict,
  score: z.number().int().min(0).max(100),
  attributes: z.array(z.object({ name: z.string(), verdict, note: z.string() })),
  oneSubject: z.boolean(),
  cleanFrame: z.boolean(),
  matchesStyle: z.boolean(),
  note: z.string().max(400),
  fixDelta: z.string().max(600).nullable(),
});
export type AssetReview = z.infer<typeof assetReview>;

export interface PassDecision {
  pass: boolean;
  reasons: string[];
  warnings: string[];
}

/**
 * An asset passes when the score is at least 85, no checklist attribute fails, the frame has no
 * text and (for single-subject references) there is one subject. Style match is reported as a
 * warning, not a failure: a character on a plain background never looks exactly like a
 * landscape style frame, and failing on that wastes automatic fixes.
 */
export function assetPasses(
  r: AssetReview,
  opts: { singleSubject: boolean; passScore?: number },
): PassDecision {
  const reasons: string[] = [];
  const min = opts.passScore ?? PASS_SCORE;
  if (r.score < min) reasons.push(`Score ${r.score} is below ${min}`);
  const failed = r.attributes.filter((a) => a.verdict === "fail").map((a) => a.name);
  if (failed.length > 0) reasons.push(`Failed: ${failed.join(", ")}`);
  if (!r.cleanFrame) reasons.push("Text or watermark in the image");
  if (opts.singleSubject && !r.oneSubject) reasons.push("More than one subject");
  return {
    pass: reasons.length === 0,
    reasons,
    warnings: r.matchesStyle ? [] : ["Style differs from the style frame"],
  };
}

/** Best candidate: passing ones first, then by score. */
export function pickBest<T extends { review: AssetReview; pass: boolean }>(
  candidates: T[],
): T | null {
  return (
    [...candidates].sort(
      (a, b) => Number(b.pass) - Number(a.pass) || b.review.score - a.review.score,
    )[0] ?? null
  );
}

/** Caption written back into the Bible after approval, so prompts describe the image that exists. */
export const visualCaption = z.object({ caption: z.string().min(20).max(1200) });
