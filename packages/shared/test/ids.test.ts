import { describe, expect, it } from "vitest";
import { keyframeCustomId, keyframeFileName, usageTagSchema } from "../src/ids";

describe("usage tags", () => {
  it.each([
    "S03_SH03",
    "S03",
    "PLAN",
    "STYLE",
    "SMOKE",
    "LIBRARY:theo",
    "LIBRARY:hillside-pasture",
    "BOARD:S01",
  ])("accepts %s", (tag) => expect(usageTagSchema.safeParse(tag).success).toBe(true));
  it.each(["", "S3_SH3", "library:theo", "BOARD:scene", "LIBRARY:", "DROP TABLE"])(
    "rejects %s",
    (tag) => expect(usageTagSchema.safeParse(tag).success).toBe(false),
  );
});

describe("keyframe naming", () => {
  it("names start and end frames for the export", () => {
    expect(keyframeFileName("S03_SH05", "start")).toBe("S03_SH05.png");
    expect(keyframeFileName("S03_SH05", "end")).toBe("S03_SH05_end.png");
    expect(keyframeCustomId("S03_SH05", "end")).toBe("S03_SH05:end");
  });
});
