"use client";

import { useEffect, useState } from "react";
import { publicEnv } from "../lib/env";

type Ready = { ok: boolean; checks: Record<string, boolean> } | { error: string };

/** Shows whether the API and the services behind it are reachable. */
export function SystemStatus() {
  const [state, setState] = useState<Ready | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`${publicEnv.NEXT_PUBLIC_API_URL}/readyz`, { signal: ctrl.signal })
      .then(async (r) => setState((await r.json()) as Ready))
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted)
          setState({ error: e instanceof Error ? e.message : "Could not reach the API" });
      });
    return () => ctrl.abort();
  }, []);

  if (state === null) return <p className="text-ink-2">Checking services…</p>;
  if ("error" in state)
    return <p className="text-fail">The API is not reachable. Start it with pnpm dev.</p>;

  return (
    <ul className="grid gap-2" aria-label="Service status">
      {Object.entries(state.checks).map(([name, up]) => (
        <li
          key={name}
          className="flex items-center justify-between rounded-lg border border-line bg-surface px-4 py-2"
        >
          <span className="capitalize">{name}</span>
          <span
            className={`rounded-full px-2.5 py-0.5 text-sm ${up ? "bg-pass-bg text-pass" : "bg-fail-bg text-fail"}`}
          >
            {up ? "Ready" : "Down"}
          </span>
        </li>
      ))}
    </ul>
  );
}
