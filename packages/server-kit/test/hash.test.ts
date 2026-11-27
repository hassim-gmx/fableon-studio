import { describe, expect, it } from "vitest";
import { canonicalJson, hashOf } from "../src/hash";

describe("canonical hashing", () => {
  it("ignores key order and undefined fields", () => {
    expect(canonicalJson({ b: 1, a: { d: [1, 2], c: undefined } })).toBe('{"a":{"d":[1,2]},"b":1}');
    expect(hashOf({ x: 1, y: 2 })).toBe(hashOf({ y: 2, x: 1 }));
  });

  it("changes when any input changes", () => {
    expect(hashOf({ prompt: "a", refs: ["k1"] })).not.toBe(hashOf({ prompt: "a", refs: ["k2"] }));
  });

  it("refuses values that cannot round-trip", () => {
    expect(() => canonicalJson({ n: Number.NaN })).toThrow();
  });
});
