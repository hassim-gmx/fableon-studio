import { usageTagSchema } from "@storyforge/shared";
import { describe, expect, it } from "vitest";
import { runUsageTag } from "../src/run-activities";

describe("run usage tags", () => {
  it("are accepted by the gateway's usage log rule", () => {
    for (const tag of [runUsageTag.keyframe("S01_SH03"), runUsageTag.review("S01_SH03")])
      expect(usageTagSchema.safeParse(tag).success).toBe(true);
    expect(runUsageTag.review("S03_SH05")).toBe("S03");
  });
});
