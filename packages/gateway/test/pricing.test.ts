import { describe, expect, it } from "vitest";
import { estimateTokens, Pricing, UnknownModelError, usdToMicros } from "../src/pricing";

const p = new Pricing();

describe("pricing", () => {
  it("prices text calls in micro-dollars from token usage", () => {
    // 1,000 uncached in at $1.25/M + 500 out at $10/M = 1250 + 5000 micros
    expect(
      p.textCostMicros("gpt-6.2-sol", {
        inputTokens: 1000,
        cachedInputTokens: 0,
        outputTokens: 500,
      }),
    ).toBe(6250);
  });

  it("charges cached input tokens at the cached rate", () => {
    const full = p.textCostMicros("gpt-6.2-sol", {
      inputTokens: 1000,
      cachedInputTokens: 0,
      outputTokens: 0,
    });
    const cached = p.textCostMicros("gpt-6.2-sol", {
      inputTokens: 1000,
      cachedInputTokens: 800,
      outputTokens: 0,
    });
    expect(cached).toBeLessThan(full);
    expect(cached).toBe(200 * 1.25 + 800 * 0.125);
  });

  it("halves every price on the overnight (batch) lane", () => {
    const live = p.imageCostMicros("gpt-image-2.6-sunburst", {
      textInputTokens: 1200,
      imageInputTokens: 0,
      outputTokens: 1800,
    });
    const batch = p.imageCostMicros(
      "gpt-image-2.6-sunburst",
      { textInputTokens: 1200, imageInputTokens: 0, outputTokens: 1800 },
      true,
    );
    expect(batch).toBe(Math.round(live / 2));
  });

  it("estimates images from the configured per-image rate", () => {
    expect(p.imageEstimateMicros("gpt-image-2.6-sunburst", "low")).toBe(usdToMicros(0.045));
    expect(p.imageEstimateMicros("gpt-image-2.6-sunburst", "high", true)).toBe(usdToMicros(0.125));
  });

  it("refuses unknown models instead of guessing a price", () => {
    expect(() =>
      p.textCostMicros("gpt-unknown", { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1 }),
    ).toThrow(UnknownModelError);
    expect(() => p.image("gpt-6.2-sol")).toThrow(UnknownModelError);
  });

  it("prices GPU seconds", () => {
    expect(p.gpuCostMicros("modal-scorer", 10)).toBe(3060);
  });

  it("estimates tokens conservatively from text length", () => {
    expect(estimateTokens("abcd".repeat(10))).toBe(10);
  });
});
