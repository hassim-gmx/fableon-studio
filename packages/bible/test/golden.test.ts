import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  bibleSummary,
  buildBible,
  type CharacterFile,
  enrichment,
  isMovingCamera,
  schemaFor,
  type ShotFile,
} from "../src/bible";
import { extractPdfText } from "../src/pdf";
import { plannerDoc } from "../src/plan";
import { validatePlan } from "../src/validate";

/**
 * Golden test (Phase 2 acceptance): the sample planner, through recorded model output
 * (scripts/record-intake-fixture.ts), must give 3 scenes, 17 shots, 13 dialogue lines, 73 s,
 * 4 characters + villagers suggested, 3 locations and 14 expressions.
 */
const load = async (name: string): Promise<unknown> =>
  JSON.parse(await readFile(new URL(`../fixtures/${name}`, import.meta.url), "utf8"));

describe("sample planner (golden)", async () => {
  const plan = plannerDoc.parse(await load("sample-planner.plan.json"));
  const extra = enrichment.parse(await load("sample-planner.enrichment.json"));
  const report = validatePlan(plan);
  const files = buildBible(plan, extra, { acceptedExtras: report.suggestedExtras });

  it("matches the planner header counts", () => {
    expect(report.counts.map((c) => [c.key, c.found, c.ok])).toEqual([
      ["scenes", 3, true],
      ["shots", 17, true],
      ["dialogueLines", 13, true],
      ["runtimeSeconds", 73, true],
    ]);
    expect(report.ok).toBe(true);
  });

  it("finds 4 characters, 3 locations and suggests villagers as extras", () => {
    expect(plan.characters.map((c) => c.name)).toEqual(["Theo", "Mara", "Ben", "The wolf"]);
    expect(plan.locations.map((l) => l.name)).toEqual([
      "Hillside pasture",
      "Village square",
      "Forest edge",
    ]);
    expect(report.suggestedExtras).toEqual([
      {
        id: "villagers",
        name: "Villagers",
        shots: ["S01_SH05", "S01_SH06", "S02_SH03", "S03_SH04"],
      },
    ]);
  });

  it("derives 14 expressions: Theo 7, Mara 3, Ben 4, none for the wolf or extras", () => {
    const count = (id: string) =>
      Object.keys((files.get(`characters/${id}`) as CharacterFile).expressions).length;
    expect([count("theo"), count("mara"), count("ben"), count("wolf"), count("villagers")]).toEqual(
      [7, 3, 4, 0, 0],
    );
    expect(bibleSummary(files)).toMatchObject({
      characters: 4,
      extras: 1,
      locations: 3,
      expressions: 14,
    });
  });

  it("plans 19 keyframes: end frames only for the two moving shots", () => {
    const ends = [...files.entries()]
      .filter(
        ([p, f]) => p.startsWith("shots/") && (f as ShotFile).keyframePlan.slots.includes("end"),
      )
      .map(([p]) => p);
    expect(ends).toEqual(["shots/S01_SH03", "shots/S03_SH05"]);
    expect(bibleSummary(files).keyframes).toBe(19);
  });

  it("keeps planner text verbatim and times shots from the planner", () => {
    const theo = files.get("characters/theo") as CharacterFile;
    expect(theo.look).toContain("mustard-yellow");
    expect(theo.shots).toHaveLength(13);
    const last = files.get("shots/S03_SH06") as ShotFile;
    expect(last).toMatchObject({
      startSeconds: 67,
      seconds: 6,
      timeOfDay: "night",
      cast: ["theo", "mara"],
    });
    expect(last.dialogue?.speaker).toBe("Mara");
  });

  it("writes every file in a valid shape", () => {
    expect(files.size).toBe(1 + 1 + 5 + 3 + 3 + 17 + 1);
    for (const [path, json] of files)
      expect(schemaFor(path).safeParse(json).success, path).toBe(true);
  });
});

describe("validation", () => {
  it("flags a header mismatch and an unknown character", async () => {
    const plan = plannerDoc.parse(await load("sample-planner.plan.json"));
    const broken = structuredClone(plan);
    broken.header.shots = 18;
    broken.scenes[0]?.shots[0]?.cast.push("Pirate");
    const r = validatePlan(broken);
    expect(r.ok).toBe(false);
    expect(r.counts.find((c) => c.key === "shots")).toMatchObject({
      found: 17,
      expected: 18,
      ok: false,
    });
    expect(r.issues).toContainEqual({
      shotId: "S01_SH01",
      kind: "unknown_character",
      name: "Pirate",
    });
  });

  it("reads camera moves", () => {
    expect(["Slow push-in", "Tracking left", "Pan right"].map(isMovingCamera)).toEqual([
      true,
      true,
      true,
    ]);
    expect(["Static", "Static, low angle", "Static, behind the flock"].map(isMovingCamera)).toEqual(
      [false, false, false],
    );
  });
});

describe("PDF text", () => {
  it("reads all 4 pages of the sample planner with the table separators", async () => {
    const bytes = await readFile(
      new URL("../../../docs/brief/Shot-Planner_The-Boy-Who-Cried-Wolf.pdf", import.meta.url),
    );
    const r = await extractPdfText(bytes);
    expect(r.pageCount).toBe(4);
    expect(r.pages.join("\n")).toContain("S03_SH06 | 6 | Close-up");
  });
});
