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
  init?: { method?: string; body?: unknown; idempotent?: boolean },
) => Promise<T>;

/** Authenticated fetch to the API. Mutations carry an Idempotency-Key so retries are safe. */
export function useApi(): Request {
  const { getToken } = useAuth();
  return useCallback(
    async <T>(
      path: string,
      init: { method?: string; body?: unknown; idempotent?: boolean } = {},
    ) => {
      const token = await getToken();
      const method = init.method ?? "GET";
      const headers: Record<string, string> = { Accept: "application/json" };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (init.body !== undefined) headers["Content-Type"] = "application/json";
      if (init.idempotent ?? method !== "GET") headers["Idempotency-Key"] = crypto.randomUUID();
      const res = await fetch(`${publicEnv.NEXT_PUBLIC_API_URL}${path}`, {
        method,
        headers,
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      });
      if (!res.ok) {
        const problem = (await res.json().catch(() => null)) as { detail?: string } | null;
        throw new ApiError(res.status, problem?.detail ?? "Something went wrong. Try again.");
      }
      return (res.status === 204 ? undefined : await res.json()) as T;
    },
    [getToken],
  );
}
