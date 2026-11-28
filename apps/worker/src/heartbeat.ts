import { Context } from "@temporalio/activity";

/** How often a running activity tells Temporal it is alive. */
export const HEARTBEAT_EVERY_MS = 10_000;

/**
 * Wrap every activity so it heartbeats while it runs. Workflows set a heartbeat timeout (45 s), so
 * a crashed or replaced worker is noticed within a minute and the activity retries elsewhere,
 * instead of waiting out its full start-to-close timeout (10 minutes for image work). Long model
 * calls keep heartbeating, so they are never cut short.
 */
export function withHeartbeats<T extends object>(activities: T, every = HEARTBEAT_EVERY_MS): T {
  const out: Record<string, unknown> = {};
  for (const [name, fn] of Object.entries(activities)) {
    if (typeof fn !== "function") {
      out[name] = fn;
      continue;
    }
    out[name] = async (...args: unknown[]): Promise<unknown> => {
      let ctx: Context | null = null;
      try {
        ctx = Context.current();
      } catch {
        // Called outside an activity (tests): run as is.
      }
      const live = ctx;
      const timer = live ? setInterval(() => live.heartbeat(), every) : null;
      try {
        return await (fn as (...a: unknown[]) => Promise<unknown>)(...args);
      } finally {
        if (timer) clearInterval(timer);
      }
    };
  }
  return out as T;
}
