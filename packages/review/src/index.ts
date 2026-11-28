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

// ---------------------------------------------------------------------------------------------
// Storyboard panels: one review call per board, structured per panel (KICKOFF 6.2).
// ---------------------------------------------------------------------------------------------

export const PANEL_CHECKS = [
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
export type PanelCheck = (typeof PANEL_CHECKS)[number];

/** Hard checks fail a panel; expression and continuity only warn (doc 01, section 6b). */
export const SOFT_CHECKS: readonly PanelCheck[] = ["expression", "continuity"];

/** One check with what is wrong and how to fix it, so the creator never sees a bare "fail". */
export const panelCheck = z.object({
  verdict,
  /** What exactly is wrong or missing, naming the thing in the frame. Empty when it passes. */
  issue: z.string().max(300),
  /** The smallest change that fixes it, phrased as an instruction. Null when it passes. */
  fix: z.string().max(300).nullable(),
  /**
   * Where the problem is, in percent of the image (0 to 100), so the fix can be limited to that
   * area and nothing else is repainted. Null when it passes or when the problem is the whole frame.
   */
  region: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).nullable(),
});
export type PanelCheckResult = z.infer<typeof panelCheck>;

export const panelReview = z.object({
  shotId: z.string(),
  verdict,
  score: z.number().int().min(0).max(100),
  checks: z.object(
    Object.fromEntries(PANEL_CHECKS.map((c) => [c, panelCheck])) as Record<
      PanelCheck,
      typeof panelCheck
    >,
  ),
  note: z.string().max(400),
  fixDelta: z.string().max(600).nullable(),
  /** Up to three ready-to-use redraw instructions; the first fixes every failed or warned check. */
  suggestions: z.array(z.string().max(240)).max(3),
});
export type PanelReview = z.infer<typeof panelReview>;

/** Plain names for panel checks, used in prompts ("keep these right") and on screen. */
export const PANEL_CHECK_LABELS: Record<PanelCheck, string> = {
  needed: "the shot's story beat",
  characters: "exactly the right characters",
  identity: "faces and hair match the references",
  wardrobe_props: "clothing and props",
  expression: "the expressions",
  framing: "framing and camera angle",
  location_time: "the place and time of day",
  continuity: "continuity with the neighbouring panels",
  technical: "anatomy and clean drawing",
  story_rules: "the story rules",
  clean_frame: "no text or marks in the image",
};

interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * One edit area covering every problem region, padded a little. Null when any problem has no
 * region (it may be anywhere) or when the union covers most of the frame (a mask would not help).
 */
export function problemArea(regions: (Region | null)[], pad = 4): Region | null {
  if (regions.length === 0 || regions.some((r) => r === null)) return null;
  const rs = regions as Region[];
  const clamp = (v: number) => Math.max(0, Math.min(100, v));
  const x0 = clamp(Math.min(...rs.map((r) => r.x)) - pad);
  const y0 = clamp(Math.min(...rs.map((r) => r.y)) - pad);
  const x1 = clamp(Math.max(...rs.map((r) => r.x + r.w)) + pad);
  const y1 = clamp(Math.max(...rs.map((r) => r.y + r.h)) + pad);
  const area = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  if (area.w < 2 || area.h < 2 || area.w * area.h > 6000) return null;
  return area;
}

export const boardReview = z.object({
  panels: z.array(panelReview),
  boardNote: z.string().max(400),
});
export type BoardReview = z.infer<typeof boardReview>;

export function panelPasses(r: PanelReview, passScore = PASS_SCORE): PassDecision {
  const reasons: string[] = [];
  const warnings: string[] = [];
  if (r.score < passScore) reasons.push(`Score ${r.score} is below ${passScore}`);
  for (const c of PANEL_CHECKS) {
    const v = r.checks[c].verdict;
    if (v === "fail" && !SOFT_CHECKS.includes(c)) reasons.push(`Failed: ${c.replace("_", " ")}`);
    else if (v !== "pass") warnings.push(c.replace("_", " "));
  }
  return { pass: reasons.length === 0, reasons, warnings };
}

/** Where a requested change belongs in a panel, so only that area is edited (a cheap call). */
export const locateChange = z.object({
  region: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).nullable(),
  /** True only when the change truly affects most of the frame (composition, camera, light). */
  wholeFrame: z.boolean(),
});
export type LocateChange = z.infer<typeof locateChange>;
