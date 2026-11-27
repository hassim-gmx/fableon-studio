import { ProviderCallError, ProviderFatalError, ProviderUnavailableError } from "./errors";

/**
 * Transient retry policy for one provider call.
 *
 * Rate limits (429) and server or network errors back off and retry here. They do not count as
 * attempts, because the model never produced an output (KICKOFF 4.5). A bad output is not handled
 * here: the gateway raises InvalidOutputError, which counts as an attempt.
 */
export interface TransientPolicy {
  maxRetries: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_TRANSIENT_POLICY: TransientPolicy = {
  maxRetries: 5,
  baseDelayMs: 500,
  maxDelayMs: 30_000,
};

export interface RetryHooks {
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  onRetry?: (info: { retry: number; delayMs: number; kind: string; status: number | null }) => void;
}

export function backoffDelay(
  retry: number,
  policy: TransientPolicy,
  random: () => number,
  retryAfterMs: number | null,
): number {
  const exp = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** retry);
  const jittered = Math.floor(exp / 2 + random() * (exp / 2));
  return Math.min(policy.maxDelayMs, Math.max(jittered, retryAfterMs ?? 0));
}

export async function withTransientRetry<T>(
  fn: () => Promise<T>,
  policy: TransientPolicy = DEFAULT_TRANSIENT_POLICY,
  hooks: RetryHooks = {},
): Promise<T> {
  const sleep = hooks.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = hooks.random ?? Math.random;
  for (let retry = 0; ; retry++) {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof ProviderCallError)) throw err;
      if (err.kind === "fatal") throw new ProviderFatalError(err.message, err.status);
      if (retry >= policy.maxRetries) {
        throw new ProviderUnavailableError(
          `${err.message} (gave up after ${policy.maxRetries} retries)`,
        );
      }
      const delayMs = backoffDelay(retry, policy, random, err.retryAfterMs);
      hooks.onRetry?.({ retry: retry + 1, delayMs, kind: err.kind, status: err.status });
      await sleep(delayMs);
    }
  }
}
