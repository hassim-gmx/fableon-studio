import { z } from "zod";

/**
 * Overnight lane: OpenAI Batch API files. One JSONL line per request; results are matched back by
 * custom_id because output order is not guaranteed. Submission and polling are wired into the
 * KeyframeRunWorkflow in Phase 6; this module builds and splits the files.
 */

export const BATCH_LIMITS = {
  maxRequests: 50_000,
  maxBytes: 200 * 1024 * 1024,
} as const;

export const batchEndpoint = z.enum([
  "/v1/chat/completions",
  "/v1/images/generations",
  "/v1/images/edits",
  "/v1/responses",
]);
export type BatchEndpoint = z.infer<typeof batchEndpoint>;

export interface BatchRequestLine {
  custom_id: string;
  method: "POST";
  url: BatchEndpoint;
  body: Record<string, unknown>;
}

export class BatchLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BatchLimitError";
  }
}

/** Build a batch input file. Rejects duplicate IDs, mixed endpoints and files over the limits. */
export function buildBatchFile(lines: readonly BatchRequestLine[]): {
  jsonl: string;
  bytes: number;
  count: number;
} {
  if (lines.length === 0) throw new BatchLimitError("A batch needs at least one request");
  if (lines.length > BATCH_LIMITS.maxRequests)
    throw new BatchLimitError(`A batch holds at most ${BATCH_LIMITS.maxRequests} requests`);
  const endpoint = lines[0]?.url;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of lines) {
    if (line.url !== endpoint)
      throw new BatchLimitError("Every request in a batch must use the same endpoint");
    if (seen.has(line.custom_id))
      throw new BatchLimitError(`Duplicate custom_id ${line.custom_id}`);
    seen.add(line.custom_id);
    out.push(JSON.stringify(line));
  }
  const jsonl = out.join("\n") + "\n";
  const bytes = Buffer.byteLength(jsonl);
  if (bytes > BATCH_LIMITS.maxBytes) {
    throw new BatchLimitError(
      `Batch file is ${bytes} bytes; the limit is ${BATCH_LIMITS.maxBytes}. Send references as file IDs or URLs, never inline.`,
    );
  }
  return { jsonl, bytes, count: lines.length };
}

const outputLine = z.object({
  custom_id: z.string(),
  response: z.object({ status_code: z.number(), body: z.unknown() }).nullable(),
  error: z.object({ code: z.string().nullable().optional(), message: z.string() }).nullable(),
});

export interface BatchResults {
  succeeded: Map<string, unknown>;
  failed: Map<string, { status: number | null; message: string }>;
  /** IDs that were submitted but came back in neither file: resubmit only these. */
  missing: string[];
}

/** Split batch output (and error) files by custom_id. */
export function splitBatchResults(
  submittedIds: readonly string[],
  ...files: readonly string[]
): BatchResults {
  const succeeded = new Map<string, unknown>();
  const failed = new Map<string, { status: number | null; message: string }>();
  for (const file of files) {
    for (const raw of file.split("\n")) {
      if (!raw.trim()) continue;
      const parsed = outputLine.safeParse(JSON.parse(raw));
      if (!parsed.success) continue;
      const { custom_id, response, error } = parsed.data;
      if (response && response.status_code >= 200 && response.status_code < 300) {
        succeeded.set(custom_id, response.body);
        failed.delete(custom_id);
      } else if (!succeeded.has(custom_id)) {
        failed.set(custom_id, {
          status: response?.status_code ?? null,
          message: error?.message ?? `HTTP ${response?.status_code ?? "error"}`,
        });
      }
    }
  }
  const missing = submittedIds.filter((id) => !succeeded.has(id) && !failed.has(id));
  return { succeeded, failed, missing };
}
