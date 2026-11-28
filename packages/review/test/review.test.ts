import { describe, expect, it } from "vitest";
import {
  problemArea,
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
  const ok = { verdict: "pass" as const, issue: "", fix: null, region: null };
  const bad = (verdict: "warn" | "fail") => ({
    verdict,
    issue: "Apron is grey",
    fix: "Make the apron brown",
    region: { x: 40, y: 50, w: 10, h: 20 },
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

describe("problem area for a masked fix", () => {
  it("covers every problem region with a little padding", () => {
    expect(
      problemArea([
        { x: 10, y: 10, w: 10, h: 10 },
        { x: 30, y: 20, w: 5, h: 5 },
      ]),
    ).toEqual({ x: 6, y: 6, w: 33, h: 23 });
  });
  it("gives up when a problem could be anywhere or covers most of the frame", () => {
    expect(problemArea([{ x: 10, y: 10, w: 10, h: 10 }, null])).toBeNull();
    expect(problemArea([{ x: 0, y: 0, w: 90, h: 90 }])).toBeNull();
    expect(problemArea([])).toBeNull();
  });
});
