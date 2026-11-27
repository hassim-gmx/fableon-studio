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
}

/**
 * An asset passes when the model says pass, the score is at least 85, no attribute fails, the
 * frame has no text and the style matches. Group references (extras, environments) do not need a
 * single subject.
 */
export function assetPasses(
  r: AssetReview,
  opts: { singleSubject: boolean; passScore?: number },
): PassDecision {
  const reasons: string[] = [];
  const min = opts.passScore ?? PASS_SCORE;
  if (r.verdict === "fail") reasons.push("Reviewer verdict is fail");
  if (r.score < min) reasons.push(`Score ${r.score} is below ${min}`);
  const failed = r.attributes.filter((a) => a.verdict === "fail").map((a) => a.name);
  if (failed.length > 0) reasons.push(`Failed: ${failed.join(", ")}`);
  if (!r.cleanFrame) reasons.push("Text or watermark in the image");
  if (!r.matchesStyle) reasons.push("Does not match the style frame");
  if (opts.singleSubject && !r.oneSubject) reasons.push("More than one subject");
  return { pass: reasons.length === 0, reasons };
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
