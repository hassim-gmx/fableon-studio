import { z } from "zod";
import { imageQuality, lane } from "../enums";
import { usageTagSchema } from "../ids";

/**
 * The brief's usage-log columns, in order. Exports use exactly these, plus the trailing `note`
 * column the sample output/usage-log_example.csv carries.
 */
export const USAGE_EXPORT_COLUMNS = [
  "time",
  "shot_id",
  "step",
  "model",
  "input_tokens",
  "output_tokens",
  "images",
  "gpu_seconds",
  "cost_usd",
  "note",
] as const;

export const usageStep = z
  .string()
  .regex(
    /^[a-z][a-z0-9 _.-]{1,62}$/,
    "Steps are short lowercase names, for example 'storyboard review'",
  );

/** One row per model or GPU call. Internal columns extend the brief's set (KICKOFF 6.5). */
export const usageRow = z.object({
  time: z.date(),
  tenantId: z.uuid(),
  projectId: z.uuid().nullable(),
  jobId: z.uuid().nullable(),
  runId: z.uuid().nullable(),
  shotId: usageTagSchema,
  step: usageStep,
  model: z.string().min(1),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  images: z.number().int().min(0),
  gpuSeconds: z.number().min(0),
  costUsd: z.number().min(0),
  lane,
  quality: imageQuality.nullable(),
  attempt: z.number().int().min(1),
  cacheHit: z.boolean(),
  requestHash: z.string().length(64),
  note: z.string().max(200).nullable(),
});
export type UsageRow = z.infer<typeof usageRow>;
