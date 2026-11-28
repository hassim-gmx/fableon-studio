import { describe, expect, it } from "vitest";
import {
  deriveLessons,
  framingKey,
  lessonSubjects,
  type PanelCheckResult,
  personLesson,
  planFix,
} from "../src/index";

const pass: PanelCheckResult = { verdict: "pass", issue: "", fix: null, region: null };
const bad = (
  issue: string,
  fix: string,
  region: PanelCheckResult["region"] = null,
  verdict: "fail" | "warn" = "fail",
): PanelCheckResult => ({ verdict, issue, fix, region });

describe("planFix: one redraw fixes every selected problem", () => {
  it("returns nothing when no checks are picked or none failed", () => {
    expect(planFix({ identity: pass }, "all")).toBeNull();
    expect(planFix({ identity: bad("x", "y") }, null)).toBeNull();
  });

  it("draws the panel again when a whole-picture check failed, with every fix", () => {
    const plan = planFix(
      {
        framing: bad("Theo is shown head to toe", "Show Theo from the waist up"),
        wardrobe_props: bad("Crook missing", "Put the crook in his right hand", {
          x: 60,
          y: 40,
          w: 10,
          h: 30,
        }),
        identity: pass,
      },
      "all",
    );
    expect(plan?.mode).toBe("redraw");
    // In check order (wardrobe before framing), one instruction per problem.
    expect(plan?.fixes).toEqual(["Put the crook in his right hand", "Show Theo from the waist up"]);
    expect(plan?.failures).toContain("framing and camera angle: Theo is shown head to toe");
    expect(plan?.keep).toEqual(["faces and hair match the references"]);
  });

  it("patches one area when every picked problem is local and has a region", () => {
    const plan = planFix(
      {
        wardrobe_props: bad("Crook missing", "Add the crook", { x: 60, y: 40, w: 10, h: 20 }),
        technical: bad("Extra finger", "Five fingers", { x: 62, y: 55, w: 6, h: 6 }),
      },
      "all",
    );
    expect(plan?.mode).toBe("patch");
    expect(plan?.area).toEqual({ x: 56, y: 36, w: 18, h: 29 });
    expect(plan?.fixes).toHaveLength(2);
  });

  it("touches up the whole frame when a local problem has no region", () => {
    expect(
      planFix({ expression: bad("Too scared", "Softer worry", null, "warn") }, "all")?.mode,
    ).toBe("edit");
  });

  it("fixes only the named checks when the person picks one", () => {
    const plan = planFix(
      {
        framing: bad("Too wide", "Closer"),
        clean_frame: bad("Letters on the sign", "Remove the letters", { x: 5, y: 5, w: 10, h: 5 }),
      },
      ["clean_frame"],
    );
    expect(plan).toMatchObject({ mode: "patch", fixes: ["Remove the letters"] });
  });
});

describe("lessons", () => {
  const cast = [
    { slug: "theo", name: "Theo" },
    { slug: "ben", name: "Ben" },
  ];

  it("files character problems under the character the review names", () => {
    const ls = deriveLessons(
      { wardrobe_props: bad("Theo's crook is missing", "Put the crook in Theo's right hand") },
      { cast, framing: "Medium" },
    );
    expect(ls).toEqual([
      { subject: "theo", check: "wardrobe_props", text: "Put the crook in Theo's right hand" },
    ]);
  });

  it("files framing under the shot size and story rules under the film; skips passes", () => {
    const ls = deriveLessons(
      {
        framing: bad("Too wide", "Waist up."),
        story_rules: bad("Wolf looks monstrous", "Make the wolf natural"),
        identity: pass,
        continuity: bad("Light differs", "Match the dusk light", null, "warn"),
      },
      { cast, framing: "Medium close-up" },
    );
    expect(ls).toContainEqual({
      subject: "framing:medium-close-up",
      check: "framing",
      text: "Waist up",
    });
    expect(ls).toContainEqual({
      subject: "film",
      check: "story_rules",
      text: "Make the wolf natural",
    });
    expect(ls.some((l) => l.check === "identity")).toBe(false);
  });

  it("ignores a warned hard check (only failures teach) but keeps warned soft checks", () => {
    const ls = deriveLessons(
      {
        identity: bad("Hair slightly lighter", "Darker hair", null, "warn"),
        expression: bad("Theo looks terrified", "Theo only worried", null, "warn"),
      },
      { cast, framing: "Close-up" },
    );
    expect(ls).toEqual([{ subject: "theo", check: "expression", text: "Theo only worried" }]);
  });

  it("remembers a person's change for that shot and lists the subjects for a shot", () => {
    expect(personLesson("S01_SH03", "Turn his right hand outward")).toEqual({
      subject: "shot:S01_SH03",
      check: "person",
      text: "Turn his right hand outward",
    });
    expect(personLesson("S01_SH03", "ok")).toBeNull();
    expect(framingKey("Wide (establishing)")).toBe("framing:wide-establishing");
    expect(lessonSubjects({ code: "S01_SH03", cast: ["theo"], framing: "Wide" })).toEqual([
      "theo",
      "framing:wide",
      "shot:S01_SH03",
      "film",
    ]);
  });
});
