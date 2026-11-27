import { z } from "zod";
import { ProviderCallError } from "../errors";

/** Client for the Modal identity scorer (OWLv2 crops + DINOv2 similarity). */

export const scoreResponse = z.object({
  identity: z.number().min(0).max(1),
  quality: z.number().min(0).max(1),
  gpu_seconds: z.number().min(0),
  per_character: z.record(z.string(), z.number().min(0).max(1)).optional(),
});
export type ScoreResponse = z.infer<typeof scoreResponse>;

export interface ScorerRequest {
  imageBase64: string;
  refs: { character: string; imageBase64: string }[];
}

export interface ModalScorer {
  score(req: ScorerRequest, signal?: AbortSignal): Promise<ScoreResponse>;
  health(): Promise<{ ok: boolean; status: number }>;
}

export function createModalScorer(
  baseUrl: string,
  secret: string,
  timeoutMs = 120_000,
): ModalScorer {
  const root = baseUrl.replace(/\/+$/, "");
  const headers = { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" };

  return {
    async score(req, signal) {
      let res: Response;
      try {
        res = await fetch(`${root}/score`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            image: req.imageBase64,
            refs: req.refs.map((r) => ({ character: r.character, image: r.imageBase64 })),
          }),
          signal: signal ?? AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        throw new ProviderCallError(
          `Scorer unreachable: ${(err as Error).message}`,
          "transient",
          null,
        );
      }
      if (res.status === 429)
        throw new ProviderCallError("Scorer rate limited", "rate_limited", 429);
      if (res.status >= 500)
        throw new ProviderCallError(`Scorer ${res.status}`, "transient", res.status);
      if (!res.ok)
        throw new ProviderCallError(
          `Scorer refused the request (${res.status})`,
          "fatal",
          res.status,
        );
      const parsed = scoreResponse.safeParse(await res.json());
      if (!parsed.success)
        throw new ProviderCallError("Scorer returned an unexpected body", "fatal", res.status);
      return parsed.data;
    },

    async health() {
      const res = await fetch(`${root}/health`, { headers, signal: AbortSignal.timeout(30_000) });
      return { ok: res.ok, status: res.status };
    },
  };
}
