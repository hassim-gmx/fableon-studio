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
    });
  });

  it("still reads reviews stored before checks had detail", () => {
    expect(checkList({ identity: "fail", framing: "pass" })).toEqual([
      { name: "identity", verdict: "fail", issue: "", fix: null },
      { name: "framing", verdict: "pass", issue: "", fix: null },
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
});
