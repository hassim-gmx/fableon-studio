import { z } from "zod";
import type { ImageQuality } from "@storyforge/shared";
import modelsJson from "../config/models.json" with { type: "json" };

const limits = z.object({
  requestsPerMinute: z.number().int().positive(),
  /** Max share of a model's rate one tenant may take, so one project cannot starve the rest. */
  tenantSharePct: z.number().int().min(1).max(100),
});
export type ModelLimits = z.infer<typeof limits>;

const textModel = z.object({
  kind: z.literal("text"),
  inputPer1M: z.number().nonnegative(),
  cachedInputPer1M: z.number().nonnegative(),
  outputPer1M: z.number().nonnegative(),
  limits,
});

const imageModel = z.object({
  kind: z.literal("image"),
  textInputPer1M: z.number().nonnegative(),
  imageInputPer1M: z.number().nonnegative(),
  outputPer1M: z.number().nonnegative(),
  perImageEstimate: z.object({
    low: z.number().positive(),
    medium: z.number().positive(),
    high: z.number().positive(),
  }),
  limits,
});

export const modelsConfigSchema = z.object({
  version: z.string(),
  confirmed: z.boolean(),
  batchDiscount: z.number().min(0).max(1),
  models: z.record(z.string(), z.discriminatedUnion("kind", [textModel, imageModel])),
  gpu: z.record(z.string(), z.object({ perSecond: z.number().nonnegative(), limits })),
});
export type ModelsConfig = z.infer<typeof modelsConfigSchema>;
export type TextModelPrice = z.infer<typeof textModel>;
export type ImageModelPrice = z.infer<typeof imageModel>;

export const defaultModelsConfig: ModelsConfig = modelsConfigSchema.parse(modelsJson);

export class UnknownModelError extends Error {
  constructor(model: string) {
    super(
      `No price configured for model "${model}". Add it to packages/gateway/config/models.json.`,
    );
    this.name = "UnknownModelError";
  }
}

/** All arithmetic is in integer micro-dollars (1 USD = 1,000,000) so totals never drift. */
export const usdToMicros = (usd: number): number => Math.round(usd * 1_000_000);
export const microsToUsd = (micros: number): number => micros / 1_000_000;

export interface TextUsage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
}

export interface ImageUsage {
  textInputTokens: number;
  imageInputTokens: number;
  outputTokens: number;
}

export class Pricing {
  constructor(readonly config: ModelsConfig = defaultModelsConfig) {}

  text(model: string): TextModelPrice {
    const m = this.config.models[model];
    if (m?.kind !== "text") throw new UnknownModelError(model);
    return m;
  }

  image(model: string): ImageModelPrice {
    const m = this.config.models[model];
    if (m?.kind !== "image") throw new UnknownModelError(model);
    return m;
  }

  limitsFor(model: string): ModelLimits {
    const m = this.config.models[model] ?? this.config.gpu[model];
    if (!m) throw new UnknownModelError(model);
    return m.limits;
  }

  private factor(batch: boolean): number {
    return batch ? 1 - this.config.batchDiscount : 1;
  }

  /** Cost of a finished text or vision call. Tokens x price-per-1M equals micro-dollars. */
  textCostMicros(model: string, u: TextUsage, batch = false): number {
    const p = this.text(model);
    const uncached = Math.max(0, u.inputTokens - u.cachedInputTokens);
    const raw =
      uncached * p.inputPer1M +
      u.cachedInputTokens * p.cachedInputPer1M +
      u.outputTokens * p.outputPer1M;
    return Math.round(raw * this.factor(batch));
  }

  /** Upper bound reserved before a text call: every input token uncached, the full output budget. */
  textEstimateMicros(
    model: string,
    inputTokens: number,
    maxOutputTokens: number,
    batch = false,
  ): number {
    return this.textCostMicros(
      model,
      { inputTokens, cachedInputTokens: 0, outputTokens: maxOutputTokens },
      batch,
    );
  }

  imageCostMicros(model: string, u: ImageUsage, batch = false): number {
    const p = this.image(model);
    const raw =
      u.textInputTokens * p.textInputPer1M +
      u.imageInputTokens * p.imageInputPer1M +
      u.outputTokens * p.outputPer1M;
    return Math.round(raw * this.factor(batch));
  }

  /** Estimate per image: used for reservations, and when a response carries no usage block. */
  imageEstimateMicros(model: string, quality: ImageQuality, batch = false): number {
    return Math.round(
      usdToMicros(this.image(model).perImageEstimate[quality]) * this.factor(batch),
    );
  }

  gpuCostMicros(name: string, seconds: number): number {
    const g = this.config.gpu[name];
    if (!g) throw new UnknownModelError(name);
    return Math.round(usdToMicros(g.perSecond * seconds));
  }
}

/** Rough token count for reservations only (about 4 characters per token). Billing uses real usage. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}
