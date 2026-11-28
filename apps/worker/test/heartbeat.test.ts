import { describe, expect, it } from "vitest";
import { withHeartbeats } from "../src/heartbeat";

describe("activity heartbeats", () => {
  it("keeps every activity's name and result, and runs outside an activity too", async () => {
    const acts = withHeartbeats({
      add: (a: number, b: number) => Promise.resolve(a + b),
      label: "x",
    });
    expect(Object.keys(acts)).toEqual(["add", "label"]);
    await expect(acts.add(2, 3)).resolves.toBe(5);
  });
});
