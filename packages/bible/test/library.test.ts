import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { buildBible, enrichment } from "../src/bible";
import {
  assetPrompt,
  assetRefSlugs,
  libraryImageCount,
  libraryPlan,
  STYLE_SLUG,
} from "../src/library";
import { plannerDoc } from "../src/plan";
import { validatePlan } from "../src/validate";

const load = async (f: string): Promise<unknown> =>
  JSON.parse(await readFile(new URL(`../fixtures/${f}`, import.meta.url), "utf8"));

describe("library plan (sample)", async () => {
  const plan = plannerDoc.parse(await load("sample-planner.plan.json"));
  const report = validatePlan(plan);
  const bible = buildBible(plan, enrichment.parse(await load("sample-planner.enrichment.json")), {
    acceptedExtras: report.suggestedExtras,
  });
  const specs = libraryPlan(bible);
  const byKind = (k: string) => specs.filter((s) => s.kind === k);

  it("plans every category the mockup shows", () => {
    expect(byKind("style")).toHaveLength(1);
    expect(byKind("character").map((s) => s.slug)).toEqual(["theo", "mara", "ben", "wolf"]);
    expect(byKind("extra").map((s) => s.slug)).toEqual(["villagers"]);
    expect(byKind("expression_sheet")).toHaveLength(14);
    expect(byKind("location").map((s) => s.slug)).toEqual([
      "hillside-pasture",
      "village-square",
      "forest-edge",
    ]);
    expect(byKind("environment").length).toBeGreaterThanOrEqual(6);
    expect(byKind("prop").length).toBeGreaterThanOrEqual(3);
  });

  it("orders work: style first, faces after their character, environments after their location", () => {
    expect(byKind("character").every((s) => s.dependsOn.includes(STYLE_SLUG))).toBe(true);
    expect(
      byKind("expression_sheet").every(
        (s) =>
          s.dependsOn.length === 1 && byKind("character").some((c) => c.slug === s.dependsOn[0]),
      ),
    ).toBe(true);
    expect(
      byKind("environment").every((s) => byKind("location").some((l) => l.slug === s.dependsOn[0])),
    ).toBe(true);
  });

  it("builds prompts from the Bible with no text and the right references", () => {
    const theo = specs.find((s) => s.slug === "theo");
    if (!theo) throw new Error("no theo");
    const p = assetPrompt(theo, bible, null);
    expect(p).toContain("mustard-yellow");
    expect(p).toContain("exactly one figure");
    expect(p).toContain("No text");
    expect(assetPrompt(theo, bible, "Make the apron brown")).toContain(
      "[FIX] Make the apron brown",
    );
    expect(assetRefSlugs(theo)).toEqual([STYLE_SLUG]);
    const face = byKind("expression_sheet")[0];
    if (!face) throw new Error("no face");
    expect(assetRefSlugs(face)[0]).toBe(face.detail.character);
  });

  it("counts images for the pre-click estimate", () => {
    const c = libraryImageCount(specs);
    expect(c.high).toBe(1 + 5 + 3);
    expect(c.low).toBe(
      3 +
        10 +
        6 +
        byKind("expression_sheet").length +
        byKind("environment").length +
        byKind("prop").length,
    );
  });
});
