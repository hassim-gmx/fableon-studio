"use client";

import { ChevronDown } from "lucide-react";
import type { Area, KeyframeCheck } from "../lib/queries";

export const CHECK_LABEL: Record<string, string> = {
  needed: "Shot is needed",
  characters: "Right characters",
  identity: "Faces match references",
  wardrobe_props: "Wardrobe and props",
  expression: "Expression",
  framing: "Framing and camera",
  location_time: "Place and time of day",
  continuity: "Continuity",
  technical: "Anatomy and artefacts",
  story_rules: "Story rules",
  clean_frame: "No text in the image",
};

export const verdictTone = (v: string) => (v === "pass" ? "pass" : v === "fail" ? "fail" : "warn");
export const verdictLabel = (v: string) => (v === "pass" ? "Pass" : v === "warn" ? "Warn" : "Fail");

/**
 * The AI review as an accordion: every check with what is wrong and the suggested change, failed
 * ones open. Hovering a check shows its problem area on the image.
 */
export function ReviewChecks({
  checks,
  canFix,
  onUse,
  onHover,
}: {
  checks: KeyframeCheck[];
  canFix: boolean;
  /** Use one check's fix; the check name lets the redraw pick the right way to fix it. */
  onUse: (fix: string, region: Area | null, check: string) => void;
  onHover: (region: Area | null) => void;
}) {
  return (
    <div className="acc-list">
      {checks.map((c) => (
        <details
          key={c.name}
          className="acc"
          open={c.verdict === "fail"}
          onMouseEnter={() => onHover(c.region)}
          onMouseLeave={() => onHover(null)}
        >
          <summary>
            <span className="grow">{CHECK_LABEL[c.name] ?? c.name}</span>
            <span className={`chip ${verdictTone(c.verdict)}`}>{verdictLabel(c.verdict)}</span>
            <ChevronDown size={14} className="acc-arrow" aria-hidden />
          </summary>
          <div className="acc-body small">
            {c.verdict === "pass" ? (
              <span className="muted">Looks right. Nothing to change.</span>
            ) : (
              <>
                <div>
                  <span className="acc-k">What is wrong</span>
                  {c.issue ||
                    "This review did not itemise the check. The summary above describes it."}
                </div>
                {c.fix ? (
                  <div>
                    <span className="acc-k">Suggested change</span>
                    {c.fix}
                    {canFix ? (
                      <button
                        className="btn ghost sm"
                        type="button"
                        style={{ marginTop: 6 }}
                        onClick={() => c.fix && onUse(c.fix, c.region, c.name)}
                      >
                        Use this change
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </>
            )}
          </div>
        </details>
      ))}
    </div>
  );
}
