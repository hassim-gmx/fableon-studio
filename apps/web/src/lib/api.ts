"use client";

import { useAuth } from "@clerk/nextjs";
import { useCallback } from "react";
import { publicEnv } from "./env";

/** Error carrying the API's problem+json detail, written for people. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type Request = <T>(
  path: string,
  init?: { method?: string; body?: unknown; idempotent?: boolean; text?: boolean },
) => Promise<T>;

/** Authenticated fetch to the API. Mutations carry an Idempotency-Key so retries are safe. */
export function useApi(): Request {
  const { getToken } = useAuth();
  return useCallback(
    async <T>(
      path: string,
      init: { method?: string; body?: unknown; idempotent?: boolean; text?: boolean } = {},
    ) => {
      const method = init.method ?? "GET";
      const idempotencyKey = crypto.randomUUID();
      const res = await send(await getToken());
      // A session token can expire between fetching it and the request arriving: refresh once.
      if (res.status !== 401) return read<T>(res);
      return read<T>(await send(await getToken({ skipCache: true })));

      async function send(token: string | null): Promise<Response> {
        const headers: Record<string, string> = {
          Accept: init.text ? "text/plain, */*" : "application/json",
        };
        if (token) headers.Authorization = `Bearer ${token}`;
        if (init.body !== undefined) headers["Content-Type"] = "application/json";
        if (init.idempotent ?? method !== "GET") headers["Idempotency-Key"] = idempotencyKey;
        return fetch(`${publicEnv.NEXT_PUBLIC_API_URL}${path}`, {
          method,
          headers,
          ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        });
      }

      async function read<R>(res: Response): Promise<R> {
        if (!res.ok) {
          const problem = (await res.json().catch(() => null)) as { detail?: string } | null;
          throw new ApiError(res.status, problem?.detail ?? "Something went wrong. Try again.");
        }
        if (init.text) return (await res.text()) as R;
        return (res.status === 204 ? undefined : await res.json()) as R;
      }
    },
    [getToken],
  );
}
