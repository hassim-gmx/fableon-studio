import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { buildBible, enrichment, type ShotFile } from "../src/bible";
import { keyframeCount, keyframePrompt, runEstimate, runPlan } from "../src/keyframe";
import { plannerDoc } from "../src/plan";
import { validatePlan } from "../src/validate";

const load = async (f: string): Promise<unknown> =>
  JSON.parse(await readFile(new URL(`../fixtures/${f}`, import.meta.url), "utf8"));

describe("keyframe run plan (sample)", async () => {
  const plan = plannerDoc.parse(await load("sample-planner.plan.json"));
  const bible = buildBible(plan, enrichment.parse(await load("sample-planner.enrichment.json")), {
    acceptedExtras: validatePlan(plan).suggestedExtras,
  });

  it("has 19 keyframes with end frames, 17 without (KICKOFF 2.8)", () => {
    expect(keyframeCount(runPlan(bible, ["S01", "S02", "S03"], { endFrames: true }))).toBe(19);
    expect(keyframeCount(runPlan(bible, ["S01", "S02", "S03"], { endFrames: false }))).toBe(17);
  });

  it("keeps the chosen scene order and leaves out unticked scenes", () => {
    const p = runPlan(bible, ["S03", "S01"], { endFrames: true });
    expect(p.map((s) => s.code)).toEqual(["S03", "S01"]);
    expect(p[0]?.shots.every((s) => s.code.startsWith("S03_"))).toBe(true);
  });

  it("builds start prompts from the approved panel and end prompts from the start keyframe", () => {
    const shot = bible.get("shots/S01_SH03") as ShotFile;
    expect(keyframePrompt(shot, bible, "start")).toContain("approved storyboard panel");
    expect(keyframePrompt(shot, bible, "end")).toContain("after the camera move");
    expect(keyframePrompt(shot, bible, "start")).toContain("[NEVER]");
  });

  it("estimates cost with retries, and halves it overnight", () => {
    const p = runPlan(bible, ["S01", "S02", "S03"], { endFrames: true });
    const live = runEstimate(p, {
      perImageUsd: 0.06,
      reviewPerSceneUsd: 0.03,
      retries: 1,
      lane: "live",
    });
    const night = runEstimate(p, {
      perImageUsd: 0.06,
      reviewPerSceneUsd: 0.03,
      retries: 1,
      lane: "overnight",
    });
    expect(live.keyframes).toBe(19);
    expect(live.usd).toBeGreaterThan(1.5);
    expect(night.usd).toBeCloseTo(live.usd / 2, 1);
  });
});
