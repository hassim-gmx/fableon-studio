import OpenAI, { APIConnectionError, APIConnectionTimeoutError, APIError, toFile } from "openai";
import type { ImageQuality } from "@storyforge/shared";
import { ProviderCallError } from "../errors";

/**
 * The only module in the codebase that talks to OpenAI. Everything above it (the gateway) deals in
 * plain inputs and normalised usage; nothing outside packages/gateway may import the SDK (ESLint).
 */

export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image"; dataUrl: string; detail: "low" | "high" | "auto" };

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | ChatContentPart[];
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  schemaName: string;
  jsonSchema: Record<string, unknown>;
  maxOutputTokens: number;
}

export interface ChatResult {
  text: string;
  usage: { inputTokens: number; cachedInputTokens: number; outputTokens: number } | null;
  finishReason: string | null;
}

export interface ImageRequest {
  model: string;
  prompt: string;
  size: string;
  quality: ImageQuality;
  /** Reference images (style frame, cast, location, previous panel). Empty means text-to-image. */
  refs: { name: string; bytes: Buffer; mime: string }[];
  /** PNG mask: transparent pixels mark the area to redraw (masked edit). */
  mask?: { bytes: Buffer; mime: string };
  inputFidelity?: "high" | "low";
}

export interface ImageResult {
  bytes: Buffer;
  usage: { textInputTokens: number; imageInputTokens: number; outputTokens: number } | null;
}

export interface BatchStatus {
  id: string;
  status: string;
  errors: string[];
  outputFileId: string | null;
  errorFileId: string | null;
}

export interface OpenAiProvider {
  chat(req: ChatRequest, signal?: AbortSignal): Promise<ChatResult>;
  image(req: ImageRequest, signal?: AbortSignal): Promise<ImageResult>;
  listModels(): Promise<string[]>;
  /** Overnight lane: upload a JSONL file and create a batch (24h window). */
  submitBatch(jsonl: string, endpoint: string): Promise<BatchStatus>;
  getBatch(id: string): Promise<BatchStatus>;
  cancelBatch(id: string): Promise<BatchStatus>;
}

export interface OpenAiProviderOptions {
  apiKey: string;
  project?: string;
  baseURL?: string;
  timeoutMs?: number;
}

export function createOpenAiProvider(opts: OpenAiProviderOptions): OpenAiProvider {
  const client = new OpenAI({
    apiKey: opts.apiKey,
    ...(opts.project ? { project: opts.project } : {}),
    ...(opts.baseURL ? { baseURL: opts.baseURL } : {}),
    // The gateway owns retries, so the SDK must not retry on its own (no double counting).
    maxRetries: 0,
    timeout: opts.timeoutMs ?? 180_000,
  });

  return {
    async chat(req, signal) {
      try {
        const res = await client.chat.completions.create(
          {
            model: req.model,
            messages: req.messages.map(toSdkMessage),
            max_completion_tokens: req.maxOutputTokens,
            response_format: {
              type: "json_schema",
              json_schema: { name: req.schemaName, schema: req.jsonSchema, strict: true },
            },
          },
          signal ? { signal } : undefined,
        );
        const choice = res.choices[0];
        return {
          text: choice?.message.content ?? "",
          finishReason: choice?.finish_reason ?? null,
          usage: res.usage
            ? {
                inputTokens: res.usage.prompt_tokens,
                cachedInputTokens: res.usage.prompt_tokens_details?.cached_tokens ?? 0,
                outputTokens: res.usage.completion_tokens,
              }
            : null,
        };
      } catch (err) {
        throw normaliseError(err);
      }
    },

    async image(req, signal) {
      try {
        const common = {
          model: req.model,
          prompt: req.prompt,
          size: req.size,
          quality: req.quality,
          n: 1,
        } as const;
        const res =
          req.refs.length === 0
            ? await client.images.generate(common, signal ? { signal } : undefined)
            : await client.images.edit(
                {
                  ...common,
                  image: await Promise.all(
                    req.refs.map((r) => toFile(r.bytes, r.name, { type: r.mime })),
                  ),
                  ...(req.mask
                    ? { mask: await toFile(req.mask.bytes, "mask.png", { type: req.mask.mime }) }
                    : {}),
                  ...(req.inputFidelity ? { input_fidelity: req.inputFidelity } : {}),
                },
                signal ? { signal } : undefined,
              );
        const b64 = res.data?.[0]?.b64_json;
        if (!b64) throw new ProviderCallError("Image response had no image data", "fatal", null);
        const u = res.usage;
        return {
          bytes: Buffer.from(b64, "base64"),
          usage: u
            ? {
                textInputTokens: u.input_tokens_details.text_tokens,
                imageInputTokens: u.input_tokens_details.image_tokens,
                outputTokens: u.output_tokens,
              }
            : null,
        };
      } catch (err) {
        throw normaliseError(err);
      }
    },

    async submitBatch(jsonl, endpoint) {
      try {
        const file = await client.files.create({
          file: await toFile(Buffer.from(jsonl), "batch.jsonl", { type: "application/jsonl" }),
          purpose: "batch",
        });
        const batch = await client.batches.create({
          input_file_id: file.id,
          endpoint: endpoint as Parameters<typeof client.batches.create>[0]["endpoint"],
          completion_window: "24h",
        });
        return toBatchStatus(batch);
      } catch (err) {
        throw normaliseError(err);
      }
    },

    async getBatch(id) {
      try {
        return toBatchStatus(await client.batches.retrieve(id));
      } catch (err) {
        throw normaliseError(err);
      }
    },

    async cancelBatch(id) {
      try {
        return toBatchStatus(await client.batches.cancel(id));
      } catch (err) {
        throw normaliseError(err);
      }
    },

    async listModels() {
      try {
        const ids: string[] = [];
        for await (const m of client.models.list()) ids.push(m.id);
        return ids;
      } catch (err) {
        throw normaliseError(err);
      }
    },
  };
}

function toBatchStatus(b: OpenAI.Batches.Batch): BatchStatus {
  return {
    id: b.id,
    status: b.status,
    errors: (b.errors?.data ?? []).map((e) => `${e.code ?? "error"}: ${e.message ?? ""}`),
    outputFileId: b.output_file_id ?? null,
    errorFileId: b.error_file_id ?? null,
  };
}

function toSdkMessage(m: ChatMessage): OpenAI.Chat.Completions.ChatCompletionMessageParam {
  if (typeof m.content === "string" || m.role !== "user") {
    const text =
      typeof m.content === "string"
        ? m.content
        : m.content.map((p) => (p.type === "text" ? p.text : "")).join("\n");
    return { role: m.role, content: text };
  }
  return {
    role: "user",
    content: m.content.map((p) =>
      p.type === "text"
        ? { type: "text" as const, text: p.text }
        : { type: "image_url" as const, image_url: { url: p.dataUrl, detail: p.detail } },
    ),
  };
}

/** Map SDK errors to rate_limited / transient / fatal. Messages never include request bodies. */
export function normaliseError(err: unknown): ProviderCallError {
  if (err instanceof ProviderCallError) return err;
  if (err instanceof APIConnectionTimeoutError || err instanceof APIConnectionError) {
    return new ProviderCallError(`OpenAI connection failed: ${err.message}`, "transient", null);
  }
  if (err instanceof APIError) {
    const status = typeof err.status === "number" ? err.status : null;
    const retryAfter = parseRetryAfter(err.headers as Headers | undefined);
    if (status === 429) {
      // insufficient_quota is a hard stop, not a rate limit.
      const kind = err.code === "insufficient_quota" ? "fatal" : "rate_limited";
      return new ProviderCallError(`OpenAI ${status}: ${err.message}`, kind, status, retryAfter);
    }
    if (status !== null && (status >= 500 || status === 408 || status === 409)) {
      return new ProviderCallError(
        `OpenAI ${status}: ${err.message}`,
        "transient",
        status,
        retryAfter,
      );
    }
    return new ProviderCallError(`OpenAI ${status ?? "error"}: ${err.message}`, "fatal", status);
  }
  if (err instanceof Error && err.name === "AbortError")
    return new ProviderCallError("Request aborted", "fatal", null);
  return new ProviderCallError(
    err instanceof Error ? err.message : "Unknown OpenAI error",
    "transient",
    null,
  );
}

function parseRetryAfter(headers: Headers | undefined): number | null {
  if (!headers) return null;
  const ms = headers.get("retry-after-ms");
  if (ms !== null && !Number.isNaN(Number(ms))) return Number(ms);
  const s = headers.get("retry-after");
  if (s !== null && !Number.isNaN(Number(s))) return Number(s) * 1000;
  return null;
}
