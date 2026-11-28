import { describe, expect, it } from "vitest";
import { checkList, suggestionList } from "../src/services/boards";

describe("panel review for the screen", () => {
  it("lists failed checks first with what is wrong and the suggested change", () => {
    const list = checkList({
      framing: { verdict: "pass", issue: "", fix: null },
      identity: {
        verdict: "fail",
        issue: "Theo's hair is black, the reference is red",
        fix: "Make Theo's hair red",
      },
      continuity: { verdict: "warn", issue: "Mara looks upward", fix: "Mara looks down and right" },
    });
    expect(list.map((c) => c.name)).toEqual(["identity", "continuity", "framing"]);
    expect(list[0]).toEqual({
      name: "identity",
      verdict: "fail",
      issue: "Theo's hair is black, the reference is red",
      fix: "Make Theo's hair red",
      region: null,
    });
  });

  it("still reads reviews stored before checks had detail", () => {
    expect(checkList({ identity: "fail", framing: "pass" })).toEqual([
      { name: "identity", verdict: "fail", issue: "", fix: null, region: null },
      { name: "framing", verdict: "pass", issue: "", fix: null, region: null },
    ]);
    expect(checkList(null)).toEqual([]);
  });

  it("offers suggested redraws, falling back to the reviewer's fix", () => {
    expect(suggestionList({ suggestions: ["a", "a", "b", "c", "d"] }, null)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(suggestionList({ reasons: [] }, "Put the crook in his hand")).toEqual([
      "Put the crook in his hand",
    ]);
    expect(suggestionList(null, null)).toEqual([]);
  });

  it("keeps a problem region inside the image and drops it for passing checks", () => {
    const [bad, ok] = checkList({
      clean_frame: {
        verdict: "fail",
        issue: "Mark",
        fix: "Remove it",
        region: { x: 90, y: 80, w: 30, h: 40 },
      },
      framing: { verdict: "pass", issue: "", fix: null, region: { x: 1, y: 1, w: 5, h: 5 } },
    });
    expect(bad?.region).toEqual({ x: 90, y: 80, w: 10, h: 20 });
    expect(ok?.region).toBeNull();
  });
});
