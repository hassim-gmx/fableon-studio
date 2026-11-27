import { reviewResult } from "@storyforge/shared";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { toStrictJsonSchema } from "../src/strict-schema";

describe("strict JSON schema", () => {
  it("closes every object and requires every property", () => {
    const s = toStrictJsonSchema(
      z.object({ a: z.string(), b: z.object({ c: z.number().nullable() }) }),
    );
    expect(s.additionalProperties).toBe(false);
    expect(s.required).toEqual(["a", "b"]);
    const b = (s.properties as Record<string, Record<string, unknown>>).b;
    expect(b?.additionalProperties).toBe(false);
    expect(b?.required).toEqual(["c"]);
  });

  it("converts the review contract", () => {
    const s = toStrictJsonSchema(reviewResult);
    expect(s.required).toContain("checks");
    expect(s.$schema).toBeUndefined();
  });
});
