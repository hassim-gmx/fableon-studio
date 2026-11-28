import { describe, expect, it } from "vitest";
import {
  type AssetReview,
  assetPasses,
  boardReview,
  PANEL_CHECKS,
  type PanelReview,
  panelPasses,
} from "../src/index";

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

describe("panel pass rule", () => {
  const ok = { verdict: "pass" as const, issue: "", fix: null };
  const bad = (verdict: "warn" | "fail") => ({
    verdict,
    issue: "Apron is grey",
    fix: "Make the apron brown",
  });
  const checks = Object.fromEntries(PANEL_CHECKS.map((c) => [c, ok])) as PanelReview["checks"];
  const panel: PanelReview = {
    shotId: "S01_SH01",
    verdict: "pass",
    score: 90,
    checks,
    note: "",
    fixDelta: null,
    suggestions: [],
  };

  it("passes a clean panel", () => {
    expect(panelPasses(panel, 85)).toEqual({ pass: true, reasons: [], warnings: [] });
  });
  it("fails on a hard check or a low score", () => {
    expect(
      panelPasses({ ...panel, checks: { ...checks, identity: bad("fail") } }, 85).reasons,
    ).toEqual(["Failed: identity"]);
    expect(panelPasses({ ...panel, score: 70 }, 85).pass).toBe(false);
  });
  it("only warns on expression and continuity", () => {
    const r = panelPasses(
      { ...panel, checks: { ...checks, expression: bad("fail"), continuity: bad("warn") } },
      85,
    );
    expect(r).toEqual({ pass: true, reasons: [], warnings: ["expression", "continuity"] });
  });
  it("parses a board review with every check", () => {
    expect(boardReview.parse({ panels: [panel], boardNote: "" }).panels).toHaveLength(1);
    expect(() =>
      boardReview.parse({ panels: [{ ...panel, checks: {} }], boardNote: "" }),
    ).toThrow();
  });
});
