import { describe, expect, it, vi } from "vitest";
import { ProviderCallError, ProviderFatalError, ProviderUnavailableError } from "../src/errors";
import { backoffDelay, withTransientRetry } from "../src/retry";

const policy = { maxRetries: 3, baseDelayMs: 100, maxDelayMs: 1000 };
const hooks = { sleep: () => Promise.resolve(), random: () => 0.5 };

describe("transient retry", () => {
  it("retries rate limits and server errors, then succeeds", async () => {
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new ProviderCallError("429", "rate_limited", 429))
      .mockRejectedValueOnce(new ProviderCallError("503", "transient", 503))
      .mockResolvedValue("ok");
    await expect(withTransientRetry(fn, policy, hooks)).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("does not retry fatal errors", async () => {
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValue(new ProviderCallError("400", "fatal", 400));
    await expect(withTransientRetry(fn, policy, hooks)).rejects.toBeInstanceOf(ProviderFatalError);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("gives up after the transient budget", async () => {
    const fn = vi
      .fn<() => Promise<string>>()
      .mockRejectedValue(new ProviderCallError("429", "rate_limited", 429));
    await expect(withTransientRetry(fn, policy, hooks)).rejects.toBeInstanceOf(
      ProviderUnavailableError,
    );
    expect(fn).toHaveBeenCalledTimes(4);
  });

  it("passes other errors straight through", async () => {
    const fn = vi.fn<() => Promise<string>>().mockRejectedValue(new TypeError("bug"));
    await expect(withTransientRetry(fn, policy, hooks)).rejects.toBeInstanceOf(TypeError);
  });

  it("backs off exponentially, honours retry-after and stays under the max", () => {
    expect(backoffDelay(0, policy, () => 0.5, null)).toBe(75);
    expect(backoffDelay(2, policy, () => 0.5, null)).toBe(300);
    expect(backoffDelay(0, policy, () => 0.5, 800)).toBe(800);
    expect(backoffDelay(10, policy, () => 1, 5000)).toBe(1000);
  });
});
