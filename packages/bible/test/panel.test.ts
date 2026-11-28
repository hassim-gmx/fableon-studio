import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { buildBible, enrichment, type ShotFile } from "../src/bible";
import { panelEditPrompt, panelEditRefSlugs, panelPrompt } from "../src/panel";
import { plannerDoc } from "../src/plan";
import { validatePlan } from "../src/validate";

const load = async (f: string): Promise<unknown> =>
  JSON.parse(await readFile(new URL(`../fixtures/${f}`, import.meta.url), "utf8"));

describe("panel edit prompt (sample)", async () => {
  const plan = plannerDoc.parse(await load("sample-planner.plan.json"));
  const bible = buildBible(plan, enrichment.parse(await load("sample-planner.enrichment.json")), {
    acceptedExtras: validatePlan(plan).suggestedExtras,
  });
  const shot = bible.get("shots/S01_SH01") as ShotFile;

  const prompt = panelEditPrompt(shot, bible, {
    change: "Remove the yellow mark from the grass",
    keep: ["faces and hair match the references", "framing and camera angle"],
    history: ["Put the crook in Theo's right hand"],
    masked: true,
    refCount: 2,
  });

  it("names only the change and does not describe the scene again", () => {
    expect(prompt).toContain("[CHANGE] Remove the yellow mark from the grass");
    expect(prompt).not.toContain(shot.action);
    expect(prompt).not.toContain("[STYLE]");
    expect(prompt.length).toBeLessThan(panelPrompt(shot, bible).length * 2);
  });

  it("keeps what is already right and every earlier fix (memory across versions)", () => {
    expect(prompt).toContain("[ALREADY RIGHT]");
    expect(prompt).toContain("faces and hair match the references");
    expect(prompt).toContain(
      "[EARLIER FIXES] These were fixed in earlier versions and must stay fixed: Put the crook in Theo's right hand.",
    );
    expect(prompt).toContain("Only the transparent area of the mask may change");
  });

  it("uses only character references for edits", () => {
    const slugs = panelEditRefSlugs(
      shot,
      new Set(["style-frame", "theo", "hillside-pasture", "mara"]),
    );
    expect(slugs).not.toContain("style-frame");
    expect(slugs).not.toContain("hillside-pasture");
    expect(slugs.every((s) => shot.cast.some((c) => s.startsWith(c)))).toBe(true);
  });
});
