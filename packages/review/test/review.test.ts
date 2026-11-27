import { describe, expect, it } from "vitest";
import { type AssetReview, assetPasses } from "../src/index";

const base: AssetReview = {
  verdict: "pass",
  score: 92,
  attributes: [{ name: "Freckles", verdict: "pass", note: "" }],
  oneSubject: true,
  cleanFrame: true,
  matchesStyle: true,
  note: "Good",
  fixDelta: null,
};

describe("asset pass rule", () => {
  it("passes a clean, on-model reference", () => {
    expect(assetPasses(base, { singleSubject: true })).toEqual({
      pass: true,
      reasons: [],
      warnings: [],
    });
  });
  it.each([
    [{ score: 80 }, "Score 80 is below 85"],
    [
      { attributes: [{ name: "Brown apron", verdict: "fail" as const, note: "grey" }] },
      "Failed: Brown apron",
    ],
    [{ cleanFrame: false }, "Text or watermark in the image"],
    [{ oneSubject: false }, "More than one subject"],
  ])("fails on %o", (patch, reason) => {
    const d = assetPasses({ ...base, ...patch }, { singleSubject: true });
    expect(d.pass).toBe(false);
    expect(d.reasons).toContain(reason);
  });
  it("treats a style difference as a warning, not a failure", () => {
    expect(assetPasses({ ...base, matchesStyle: false }, { singleSubject: true })).toEqual({
      pass: true,
      reasons: [],
      warnings: ["Style differs from the style frame"],
    });
  });
  it("allows groups for extras", () => {
    expect(assetPasses({ ...base, oneSubject: false }, { singleSubject: false }).pass).toBe(true);
  });
});
