import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { buildBible, enrichment, type ShotFile } from "../src/bible";
import { emotionIntensity, intensityLine } from "../src/emotion";
import { framingRule } from "../src/framing";
import { panelPrompt } from "../src/panel";
import { plannerDoc } from "../src/plan";
import { validatePlan } from "../src/validate";

const load = async (f: string): Promise<unknown> =>
  JSON.parse(await readFile(new URL(`../fixtures/${f}`, import.meta.url), "utf8"));

describe("emotion strength from the planner (sample)", async () => {
  const plan = plannerDoc.parse(await load("sample-planner.plan.json"));
  const bible = buildBible(plan, enrichment.parse(await load("sample-planner.enrichment.json")), {
    acceptedExtras: validatePlan(plan).suggestedExtras,
  });
  const shot = (code: string) => bible.get(`shots/${code}`) as ShotFile;

  // The planner's own words decide the strength; reviewed by hand against the sample PDF.
  const expected: [string, number, boolean][] = [
    ["S01_SH01", 1, false], // bored
    ["S01_SH02", 1, false], // bored sigh, flat
    ["S01_SH03", 2, false], // mischievous
    ["S01_SH04", 3, true], // fake panic, over-acted: theatrical, not real fear
    ["S01_SH05", 4, false], // alarm, shouted: strong but capped for a family film
    ["S01_SH06", 3, false], // delight, laughing
    ["S01_SH07", 2, false], // disappointed, quiet: softened but still readable
    ["S02_SH04", 3, false], // anger, cold
    ["S03_SH01", 1, false], // muttered, bored
    ["S03_SH03", 4, false], // panic, voice cracking
    ["S03_SH05", 4, false], // fear, shouting
    ["S03_SH06", 2, false], // regret, soft
  ];
  it.each(expected)("%s is %i of 5", (code, level, theatrical) => {
    const i = emotionIntensity(shot(code));
    expect(i.level).toBe(level);
    expect(i.theatrical).toBe(theatrical);
    expect(i.reason.length).toBeGreaterThan(3);
  });

  it("never goes above 4 in a family film, and a story rule can allow 5", () => {
    const loud = { emotion: "Terror", dialogue: { delivery: "screaming" } };
    expect(emotionIntensity(loud).level).toBe(4);
    expect(emotionIntensity(loud, { maxLevel: 5 }).level).toBe(5);
  });

  it("a level set in the Bible wins over the planner's words", () => {
    const i = emotionIntensity({
      emotion: "Panic",
      dialogue: null,
      emotionIntensity: { level: 2, note: "Keep it small" },
    });
    expect(i).toMatchObject({ level: 2, reason: "Keep it small" });
  });

  it("prompts state the strength and forbid exaggerated faces", () => {
    const p = panelPrompt(shot("S01_SH04"), bible);
    expect(p).toContain("[STRENGTH] Playful, pretending at 3 of 5");
    expect(p).toContain("pretending");
    expect(p).toContain("do not exaggerate");
    expect(p).toContain("No exaggerated grimaces, bared teeth or horror faces.");
    expect(intensityLine(shot("S03_SH05"))).toContain("no grimace, no bared teeth");
  });

  it("states concrete framing rules", () => {
    expect(framingRule("Close-up")).toContain("face fills most of the frame");
    expect(framingRule("Medium close-up")).toContain("head and shoulders");
    expect(framingRule("Wide")).toContain("head to toe");
    expect(framingRule("Extreme wide")).toContain("under a fifth");
    expect(framingRule("Over the shoulder")).toContain("Over the shoulder");
    expect(panelPrompt(shot("S01_SH01"), bible)).toMatch(/\[CAMERA\][^\n]+(Wide|Medium|Close)/);
  });

  it("a redraw carries every fix, why the last one failed, and what was learned", () => {
    const p = panelPrompt(shot("S01_SH03"), bible, {
      fixes: ["Show Theo from the waist up", "Put the crook in his right hand"],
      failures: ["framing and camera angle: Theo is shown head to toe"],
      lessons: ["Theo's crook is always in his right hand"],
    });
    expect(p).toContain(
      "[FIX] Make every one of these changes: (1) Show Theo from the waist up (2) Put the crook in his right hand",
    );
    expect(p).toContain("[AVOID] The previous version failed review because: framing");
    expect(p).toContain("[LEARNED] From earlier corrections in this project: Theo's crook");
    // The fix comes last, so it is the freshest instruction.
    expect(p.trim().split("\n").at(-1)).toMatch(/^\[FIX\]/);
  });
});
