import { describe, expect, it } from "vitest";
import { reviewResult } from "../src/schemas/review";

const checks = {
  needed: "pass",
  characters: "pass",
  identity: "pass",
  wardrobe_props: "pass",
  expression: "pass",
  framing: "pass",
  location_time: "pass",
  continuity: "warn",
  technical: "pass",
  story_rules: "pass",
  clean_frame: "pass",
};

describe("review schema", () => {
  it("accepts the KICKOFF 6.2 shape", () => {
    const r = reviewResult.parse({
      target: "S03_SH02",
      version_id: "v1",
      verdict: "warn",
      score: 88,
      checks,
      note: "Crook is in his left hand; SH01 and SH03 show it on his right side.",
      fix_delta: "Move the crook to his right hand.",
    });
    expect(r.checks.continuity).toBe("warn");
  });
  it("rejects a missing check", () => {
    const { clean_frame: _c, ...partial } = checks;
    expect(
      reviewResult.safeParse({
        target: "x",
        version_id: "v",
        verdict: "pass",
        score: 90,
        checks: partial,
        note: "ok",
        fix_delta: null,
      }).success,
    ).toBe(false);
  });
});
