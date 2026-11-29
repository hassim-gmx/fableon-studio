import { describe, expect, it } from "vitest";
import { buildBible, enrichment, type ShotFile } from "../src/bible";
import { matchName, type PlannerDoc, resolveNames } from "../src/plan";
import { validatePlan } from "../src/validate";

const cast = ["Ren Takeda", "Kaito Arakawa", "Kuro"];

describe("short names in shot tables (The Shrine Bridge)", () => {
  it("matches a first name, a speaker in capitals and a full name to the cast table", () => {
    expect(matchName("Ren", cast)).toBe("Ren Takeda");
    expect(matchName("KAITO", cast)).toBe("Kaito Arakawa");
    expect(matchName("Kaito Arakawa", cast)).toBe("Kaito Arakawa");
    expect(matchName("Kuro", cast)).toBe("Kuro");
  });

  it("leaves unknown or ambiguous names alone, so they are still flagged", () => {
    expect(matchName("Mara", cast)).toBe("Mara");
    expect(matchName("Ren", ["Ren Takeda", "Ren Sato"])).toBe("Ren");
    expect(matchName("Villagers", cast)).toBe("Villagers");
  });

  const plan: PlannerDoc = {
    title: "The Shrine Bridge",
    logline: "Two young shinobi meet on a shrine bridge.",
    intent: "Japanese TV-anime look.",
    header: {
      scenes: 1,
      shots: 1,
      dialogueLines: 1,
      runtimeSeconds: 4,
      aspect: "16:9",
      fps: 24,
    },
    characters: cast.map((name) => ({
      name,
      role: "shinobi",
      look: "spiky hair",
      personality: "stubborn",
    })),
    locations: [{ name: "Shrine bridge", description: "An old red bridge." }],
    scenes: [
      {
        id: "S01",
        name: "The meeting",
        setting: "Shrine bridge",
        timeOfDay: "dusk",
        shots: [
          {
            id: "S01_SH02",
            seconds: 4,
            framing: "Close-up",
            camera: "Slow push-in",
            cast: ["Ren"],
            location: "Shrine bridge",
            action: "Rain drips from Ren's hair.",
            dialogue: { speaker: "REN", line: "I want one now.", delivery: "rough" },
            emotion: "Hurt",
            sound: "Rain",
          },
        ],
      },
    ],
  };

  it("raises no cast warnings and keeps Ren in the shot's Bible file", () => {
    expect(validatePlan(plan).issues).toEqual([]);
    const resolved = resolveNames(plan);
    expect(resolved.scenes[0]?.shots[0]?.dialogue?.speaker).toBe("Ren Takeda");
    const bible = buildBible(
      plan,
      enrichment.parse({
        characters: [
          {
            // The enrichment may also use the short name.
            id: "Ren",
            mustHave: ["thin scar across the left cheek"],
            mustNot: [],
            signatureProps: ["red cord bracelet"],
            expressions: [
              { key: "hurt", label: "Hurt", description: "jaw tight", shots: ["S01_SH02"] },
            ],
          },
        ],
        locations: [],
        shots: [
          {
            id: "S01_SH02",
            timeOfDay: "dusk",
            angle: null,
            moving: true,
            endFrame: false,
            faces: [{ character: "Ren", expression: "hurt" }],
          },
        ],
        continuity: [],
        style: { palette: ["teal"], texture: "cel", lineWeight: "bold", lighting: "rain" },
        storyRules: [],
      }),
      { acceptedExtras: [] },
    );
    const shot = bible.get("shots/S01_SH02") as ShotFile;
    expect(shot.cast).toEqual(["ren-takeda"]);
    expect(shot.faces).toEqual({ "ren-takeda": "hurt" });
    const ren = bible.get("characters/ren-takeda") as { signatureProps: string[] };
    expect(ren.signatureProps).toContain("red cord bracelet");
  });
});
