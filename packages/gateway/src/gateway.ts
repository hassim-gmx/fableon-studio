import type { SpendScope } from "@storyforge/db";
import {
  type ImageQuality,
  type Lane,
  type UsageRow,
  usageStep,
  usageTagSchema,
} from "@storyforge/shared";
import { contentKey, hashOf, type ObjectStore } from "@storyforge/server-kit";
import { z } from "zod";
import type { BudgetGuard, BudgetScope, SpendSource } from "./budget";
import type { CacheEntry, ResultCache } from "./cache";
import {
  InvalidOutputError,
  NeedsHumanError,
  NotConfiguredError,
  ProviderFatalError,
} from "./errors";
import type { UsageLedger } from "./ledger";
import { estimateTokens, microsToUsd, type Pricing, usdToMicros } from "./pricing";
import type { ChatContentPart, ChatMessage, OpenAiProvider } from "./providers/openai";
import type { ModalScorer } from "./providers/modal";
import { bucketsFor, type RateLimiter } from "./rate-limit";
import { DEFAULT_TRANSIENT_POLICY, type TransientPolicy, withTransientRetry } from "./retry";
import { toStrictJsonSchema } from "./strict-schema";

/**
 * The Model Gateway: the single entry point for every OpenAI and Modal call (KICKOFF 4.5).
 *
 * Live lane, per call:
 *   attempt cap -> cache lookup -> budget reserve -> rate limit -> call (transient retries)
 *   -> settle budget -> one usage_log row -> validate -> cache store -> return
 *
 * The overnight lane builds Batch files with ./batch and is wired into the keyframe run in Phase 6.
 */

export interface CallContext {
  tenantId: string;
  projectId: string | null;
  /** Shot ID or shared tag (PLAN, STYLE, LIBRARY:theo, BOARD:S01, SMOKE). */
  shotId: string;
  step: string;
  lane: Lane;
  /** 1-based attempt number for this item. Above the cap the gateway refuses (brief Rule 04). */
  attempt?: number;
  jobId?: string | null;
  runId?: string | null;
  note?: string | null;
  budget?: {
    tenantCapUsd?: number | null;
    projectCapUsd?: number | null;
    runCapUsd?: number | null;
  };
  signal?: AbortSignal;
}

export interface CallUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
  images: number;
  gpuSeconds: number;
  costUsd: number;
  cacheHit: boolean;
  requestHash: string;
  budgetWarnings: readonly string[];
}

export interface TextInput<T extends z.ZodType> extends CallContext {
  messages: { role: "system" | "user" | "assistant"; content: string }[];
  schema: T;
  schemaName: string;
  maxOutputTokens?: number;
  /** Change to ask for a fresh sample of otherwise identical input. */
  variant?: number;
}

export interface VisionInput<T extends z.ZodType> extends TextInput<T> {
  /** Object-store keys of the images to inspect, attached to the last user message. */
  images: { key: string; detail?: "low" | "high" | "auto" }[];
}

export interface ImageInput extends CallContext {
  promptSpec: { prompt: string; slots?: Record<string, string> };
  refs: { key: string; role: string }[];
  quality: ImageQuality;
  size: string;
  mask?: { key: string };
  inputFidelity?: "high" | "low";
  variant?: number;
}

export interface ScoreInput extends CallContext {
  image: { key: string };
  refs: { character: string; key: string }[];
}

export interface GatewayConfig {
  textModel: string;
  imageModel: string;
  scorerName: string;
  /** Automatic attempts per item before a person decides. Never above 2. */
  maxAutomaticAttempts: number;
  /** Global cap on the shared model key (BUDGET_CAP_USD). */
  globalCapUsd: number;
  /** Identifies the API key for rate-limit buckets without exposing it. */
  keyId: string;
  transientPolicy?: TransientPolicy;
}

export interface GatewayDeps {
  config: GatewayConfig;
  pricing: Pricing;
  budget: BudgetGuard;
  rateLimiter: RateLimiter;
  cache: ResultCache;
  ledger: UsageLedger;
  store: Pick<ObjectStore, "get" | "put">;
  openai: OpenAiProvider | null;
  scorer: ModalScorer | null;
  now?: () => Date;
  log?: { warn(obj: object, msg: string): void; info(obj: object, msg: string): void };
}

const contextSchema = z.object({
  tenantId: z.uuid(),
  projectId: z.uuid().nullable(),
  shotId: usageTagSchema,
  step: usageStep,
  lane: z.enum(["live", "overnight"]),
  attempt: z.number().int().min(1).optional(),
});

export interface Gateway {
  text<T extends z.ZodType>(input: TextInput<T>): Promise<{ json: z.infer<T>; usage: CallUsage }>;
  vision<T extends z.ZodType>(
    input: VisionInput<T>,
  ): Promise<{ json: z.infer<T>; usage: CallUsage }>;
  image(
    input: ImageInput,
  ): Promise<{ imageKey: string; width: number | null; height: number | null; usage: CallUsage }>;
  score(
    input: ScoreInput,
  ): Promise<{ identity: number; quality: number; gpuSeconds: number; usage: CallUsage }>;
  /**
   * Kick-off spike only: does the Batch API accept this endpoint and model? Submits a one-line
   * batch, waits briefly and cancels it if still running. Logged in usage_log like any call.
   */
  probeBatch(
    input: CallContext & { endpoint: string; body: Record<string, unknown>; waitMs?: number },
  ): Promise<{ accepted: boolean; status: string; errors: string[] }>;
}

export function createGateway(deps: GatewayDeps): Gateway {
  const { config, pricing, budget, rateLimiter, cache, ledger, store } = deps;
  const now = deps.now ?? (() => new Date());
  const policy = config.transientPolicy ?? DEFAULT_TRANSIENT_POLICY;

  function checkContext(ctx: CallContext): number {
    contextSchema.parse(ctx);
    if (ctx.lane === "overnight") {
      throw new NotConfiguredError(
        "The overnight lane for single calls (Batch submission arrives with the keyframe run in Phase 6)",
      );
    }
    const attempt = ctx.attempt ?? 1;
    if (attempt > config.maxAutomaticAttempts)
      throw new NeedsHumanError(attempt, config.maxAutomaticAttempts);
    return attempt;
  }

  function scopesFor(ctx: CallContext): BudgetScope[] {
    const cap = (usd: number | null | undefined) =>
      usd === null || usd === undefined ? null : usdToMicros(usd);
    const scopes: BudgetScope[] = [
      { key: "global", capMicros: usdToMicros(config.globalCapUsd) },
      { key: `tenant:${ctx.tenantId}`, capMicros: cap(ctx.budget?.tenantCapUsd) },
    ];
    if (ctx.projectId)
      scopes.push({
        key: `project:${ctx.tenantId}:${ctx.projectId}`,
        capMicros: cap(ctx.budget?.projectCapUsd),
      });
    if (ctx.runId)
      scopes.push({
        key: `run:${ctx.tenantId}:${ctx.runId}`,
        capMicros: cap(ctx.budget?.runCapUsd),
      });
    return scopes;
  }

  async function writeRow(
    ctx: CallContext,
    attempt: number,
    requestHash: string,
    model: string,
    u: {
      inputTokens: number;
      outputTokens: number;
      images: number;
      gpuSeconds: number;
      costMicros: number;
      cacheHit: boolean;
      quality: ImageQuality | null;
    },
  ): Promise<void> {
    const row: UsageRow = {
      time: now(),
      tenantId: ctx.tenantId,
      projectId: ctx.projectId,
      jobId: ctx.jobId ?? null,
      runId: ctx.runId ?? null,
      shotId: ctx.shotId,
      step: ctx.step,
      model,
      inputTokens: u.inputTokens,
      outputTokens: u.outputTokens,
      images: u.images,
      gpuSeconds: u.gpuSeconds,
      costUsd: microsToUsd(u.costMicros),
      lane: ctx.lane,
      quality: u.quality,
      attempt,
      cacheHit: u.cacheHit,
      requestHash,
      note: ctx.note ?? null,
    };
    await ledger.record(row);
  }

  /**
   * Shared live-lane pipeline. `call` performs one provider request and reports usage and cost;
   * `finish` validates and stores the result (a validation failure is still billed and logged).
   */
  async function live<R, Out>(args: {
    ctx: CallContext;
    model: string;
    requestHash: string;
    estimateMicros: number;
    quality: ImageQuality | null;
    fromCache: (entry: CacheEntry) => Out | null;
    call: () => Promise<{
      raw: R;
      inputTokens: number;
      outputTokens: number;
      images: number;
      gpuSeconds: number;
      costMicros: number;
    }>;
    finish: (raw: R) => Promise<{ out: Out; entry: CacheEntry }>;
  }): Promise<{ out: Out; usage: CallUsage }> {
    const { ctx, model, requestHash } = args;
    const attempt = checkContext(ctx);

    const cached = await cache.get(ctx.tenantId, requestHash);
    if (cached) {
      const out = args.fromCache(cached);
      if (out !== null) {
        await writeRow(ctx, attempt, requestHash, model, {
          inputTokens: 0,
          outputTokens: 0,
          images: 0,
          gpuSeconds: 0,
          costMicros: 0,
          cacheHit: true,
          quality: args.quality,
        });
        return {
          out,
          usage: {
            model,
            inputTokens: 0,
            outputTokens: 0,
            images: 0,
            gpuSeconds: 0,
            costUsd: 0,
            cacheHit: true,
            requestHash,
            budgetWarnings: [],
          },
        };
      }
    }

    const reservation = await budget.reserve(
      `${requestHash}:${attempt}:${crypto.randomUUID()}`,
      scopesFor(ctx),
      args.estimateMicros,
    );
    if (reservation.warnings.length > 0)
      deps.log?.warn({ scopes: reservation.warnings }, "Budget warning threshold reached");

    const limits = pricing.limitsFor(model);
    let result: Awaited<ReturnType<typeof args.call>>;
    try {
      result = await withTransientRetry(
        async () => {
          await rateLimiter.acquire(
            bucketsFor(
              model,
              config.keyId,
              ctx.tenantId,
              limits.requestsPerMinute,
              limits.tenantSharePct,
            ),
          );
          return args.call();
        },
        policy,
        {
          onRetry: (info) =>
            deps.log?.warn(
              { ...info, model, step: ctx.step },
              "Transient provider error; retrying (not an attempt)",
            ),
        },
      );
    } catch (err) {
      await budget.release(reservation);
      throw err;
    }

    await budget.settle(reservation, result.costMicros);
    await writeRow(ctx, attempt, requestHash, model, {
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      images: result.images,
      gpuSeconds: result.gpuSeconds,
      costMicros: result.costMicros,
      cacheHit: false,
      quality: args.quality,
    });

    const { out, entry } = await args.finish(result.raw);
    await cache.set(ctx.tenantId, requestHash, entry);
    return {
      out,
      usage: {
        model,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        images: result.images,
        gpuSeconds: result.gpuSeconds,
        costUsd: microsToUsd(result.costMicros),
        cacheHit: false,
        requestHash,
        budgetWarnings: reservation.warnings,
      },
    };
  }

  function requireOpenAi(): OpenAiProvider {
    if (!deps.openai) throw new NotConfiguredError("OPENAI_API_KEY");
    return deps.openai;
  }

  async function structured<T extends z.ZodType>(
    input: TextInput<T>,
    images: VisionInput<T>["images"],
  ) {
    const openai = requireOpenAi();
    const model = config.textModel;
    const jsonSchema = toStrictJsonSchema(input.schema);
    const maxOutputTokens = input.maxOutputTokens ?? 2000;
    const requestHash = hashOf({
      op: "structured",
      v: 1,
      tenantId: input.tenantId,
      model,
      messages: input.messages,
      images,
      schemaName: input.schemaName,
      jsonSchema,
      maxOutputTokens,
      variant: input.variant ?? 0,
    });

    const inputChars = input.messages.reduce((n, m) => n + m.content.length, 0);
    // Low-detail images cost a small fixed number of tokens; high detail is estimated generously.
    const imageTokens = images.reduce((n, i) => n + (i.detail === "low" ? 100 : 1500), 0);
    const estimateMicros = pricing.textEstimateMicros(
      model,
      estimateTokens(" ".repeat(inputChars)) + imageTokens,
      maxOutputTokens,
    );

    const { out, usage } = await live({
      ctx: input,
      model,
      requestHash,
      estimateMicros,
      quality: null,
      fromCache: (e) => {
        if (e.kind !== "json") return null;
        const ok = input.schema.safeParse(e.json);
        return ok.success ? ok.data : null;
      },
      call: async () => {
        const messages = await buildMessages(input.messages, images);
        const res = await openai.chat(
          { model, messages, schemaName: input.schemaName, jsonSchema, maxOutputTokens },
          input.signal,
        );
        const u = res.usage ?? { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };
        const costMicros = res.usage ? pricing.textCostMicros(model, u) : estimateMicros;
        return {
          raw: res.text,
          inputTokens: u.inputTokens,
          outputTokens: u.outputTokens,
          images: 0,
          gpuSeconds: 0,
          costMicros,
        };
      },
      finish: (text: string) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          return Promise.reject(new InvalidOutputError("response was not JSON"));
        }
        const checked = input.schema.safeParse(parsed);
        if (!checked.success) {
          return Promise.reject(
            new InvalidOutputError(
              checked.error.issues
                .map((i) => `${i.path.join(".")}: ${i.message}`)
                .slice(0, 5)
                .join("; "),
            ),
          );
        }
        return Promise.resolve({
          out: checked.data,
          entry: { kind: "json" as const, json: checked.data, model },
        });
      },
    });
    return { json: out, usage };
  }

  async function buildMessages(
    messages: TextInput<z.ZodType>["messages"],
    images: VisionInput<z.ZodType>["images"],
  ): Promise<ChatMessage[]> {
    if (images.length === 0) return messages;
    const lastUser = messages.map((m) => m.role).lastIndexOf("user");
    if (lastUser < 0)
      throw new ProviderFatalError("A vision call needs a user message to attach images to", null);
    const parts: ChatContentPart[] = [];
    for (const img of images) {
      const bytes = await store.get(img.key);
      if (!bytes) throw new ProviderFatalError(`Image not found in storage: ${img.key}`, null);
      parts.push({
        type: "image",
        dataUrl: `data:${mimeFor(img.key)};base64,${bytes.toString("base64")}`,
        detail: img.detail ?? "low",
      });
    }
    return messages.map((m, i) =>
      i === lastUser ? { role: "user", content: [{ type: "text", text: m.content }, ...parts] } : m,
    );
  }

  return {
    text: (input) => structured(input, []),
    vision: (input) => structured(input, input.images),

    async image(input) {
      const openai = requireOpenAi();
      const model = config.imageModel;
      const requestHash = hashOf({
        op: "image",
        v: 1,
        tenantId: input.tenantId,
        model,
        promptSpec: input.promptSpec,
        refs: input.refs,
        quality: input.quality,
        size: input.size,
        mask: input.mask ?? null,
        inputFidelity: input.inputFidelity ?? null,
        variant: input.variant ?? 0,
      });
      const imageKey = contentKey(input.tenantId, "images", requestHash, "png");
      const estimateMicros = pricing.imageEstimateMicros(model, input.quality);

      const { out, usage } = await live({
        ctx: input,
        model,
        requestHash,
        estimateMicros,
        quality: input.quality,
        fromCache: (e) =>
          e.kind === "image" ? { imageKey: e.imageKey, width: e.width, height: e.height } : null,
        call: async () => {
          const refs = await Promise.all(
            input.refs.map(async (r, i) => {
              const bytes = await store.get(r.key);
              if (!bytes)
                throw new ProviderFatalError(`Reference not found in storage: ${r.key}`, null);
              return { name: `ref-${i}-${r.role}.${extFor(r.key)}`, bytes, mime: mimeFor(r.key) };
            }),
          );
          let mask: { bytes: Buffer; mime: string } | undefined;
          if (input.mask) {
            const bytes = await store.get(input.mask.key);
            if (!bytes)
              throw new ProviderFatalError(`Mask not found in storage: ${input.mask.key}`, null);
            mask = { bytes, mime: "image/png" };
          }
          const res = await openai.image(
            {
              model,
              prompt: input.promptSpec.prompt,
              size: input.size,
              quality: input.quality,
              refs,
              ...(mask ? { mask } : {}),
              ...(input.inputFidelity ? { inputFidelity: input.inputFidelity } : {}),
            },
            input.signal,
          );
          const u = res.usage;
          const costMicros = u ? pricing.imageCostMicros(model, u) : estimateMicros;
          return {
            raw: res.bytes,
            inputTokens: u ? u.textInputTokens + u.imageInputTokens : 0,
            outputTokens: u?.outputTokens ?? 0,
            images: 1,
            gpuSeconds: 0,
            costMicros,
          };
        },
        finish: async (bytes: Buffer) => {
          const dims = pngSize(bytes);
          if (!dims) throw new InvalidOutputError("image was not a readable PNG");
          // The image is paid for: retry the save so a storage blip never costs a second image.
          await putWithRetry(store, imageKey, bytes, requestHash);
          return {
            out: { imageKey, width: dims.width, height: dims.height },
            entry: { kind: "image", imageKey, model, width: dims.width, height: dims.height },
          };
        },
      });
      return { ...out, usage };
    },

    async probeBatch(input) {
      const openai = requireOpenAi();
      const attempt = checkContext({ ...input, lane: "live" });
      const model = typeof input.body.model === "string" ? input.body.model : "unknown";
      const requestHash = hashOf({
        op: "batch-probe",
        v: 1,
        tenantId: input.tenantId,
        endpoint: input.endpoint,
        body: input.body,
      });
      const line = {
        custom_id: "probe-1",
        method: "POST" as const,
        url: input.endpoint,
        body: input.body,
      };
      let status = await openai.submitBatch(JSON.stringify(line) + "\n", input.endpoint);
      const deadline = Date.now() + (input.waitMs ?? 45_000);
      while (["validating"].includes(status.status) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 3000));
        status = await openai.getBatch(status.id);
      }
      const accepted = !["failed", "expired"].includes(status.status);
      if (["validating", "in_progress", "finalizing"].includes(status.status))
        status = await openai.cancelBatch(status.id);
      // A cancelled one-line probe is not billed; a completed one is priced at the batch estimate.
      const completed = status.status === "completed";
      const costMicros =
        completed &&
        model in pricing.config.models &&
        pricing.config.models[model]?.kind === "image"
          ? pricing.imageEstimateMicros(model, "low", true)
          : 0;
      await writeRow({ ...input, lane: "overnight" }, attempt, requestHash, model, {
        inputTokens: 0,
        outputTokens: 0,
        images: completed ? 1 : 0,
        gpuSeconds: 0,
        costMicros,
        cacheHit: false,
        quality: null,
      });
      return { accepted, status: status.status, errors: status.errors };
    },

    async score(input) {
      if (!deps.scorer) throw new NotConfiguredError("MODAL_SCORER_URL and MODAL_SCORER_SECRET");
      const scorer = deps.scorer;
      const model = config.scorerName;
      const requestHash = hashOf({
        op: "score",
        v: 1,
        tenantId: input.tenantId,
        image: input.image.key,
        refs: input.refs,
      });
      // Reserve for two minutes of GPU; settle on real seconds.
      const estimateMicros = pricing.gpuCostMicros(model, 120);

      const { out, usage } = await live({
        ctx: input,
        model,
        requestHash,
        estimateMicros,
        quality: null,
        fromCache: (e) =>
          e.kind === "score" ? { identity: e.identity, quality: e.quality, gpuSeconds: 0 } : null,
        call: async () => {
          const load = async (key: string) => {
            const b = await store.get(key);
            if (!b) throw new ProviderFatalError(`Image not found in storage: ${key}`, null);
            return b.toString("base64");
          };
          const res = await scorer.score(
            {
              imageBase64: await load(input.image.key),
              refs: await Promise.all(
                input.refs.map(async (r) => ({
                  character: r.character,
                  imageBase64: await load(r.key),
                })),
              ),
            },
            input.signal,
          );
          return {
            raw: res,
            inputTokens: 0,
            outputTokens: 0,
            images: 0,
            gpuSeconds: res.gpu_seconds,
            costMicros: pricing.gpuCostMicros(model, res.gpu_seconds),
          };
        },
        finish: (res) =>
          Promise.resolve({
            out: { identity: res.identity, quality: res.quality, gpuSeconds: res.gpu_seconds },
            entry: { kind: "score", identity: res.identity, quality: res.quality, model },
          }),
      });
      return { ...out, usage };
    },
  };
}

/** Maps budget scope keys back to ledger queries, so counters hydrate from Postgres. */
export function ledgerSpendSource(repo: {
  settledMicros(scope: SpendScope): Promise<number>;
}): SpendSource {
  return {
    settledMicros(scopeKey) {
      const [kind, tenantId, id] = scopeKey.split(":");
      if (kind === "global") return repo.settledMicros({ kind: "global" });
      if (kind === "tenant" && tenantId) return repo.settledMicros({ kind: "tenant", tenantId });
      if (kind === "project" && tenantId && id)
        return repo.settledMicros({ kind: "project", tenantId, projectId: id });
      if (kind === "run" && tenantId && id)
        return repo.settledMicros({ kind: "run", tenantId, runId: id });
      return Promise.reject(new Error(`Unknown budget scope ${scopeKey}`));
    },
  };
}

function extFor(key: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(key);
  return (m?.[1] ?? "png").toLowerCase();
}

function mimeFor(key: string): string {
  const ext = extFor(key);
  return ext === "jpg" || ext === "jpeg"
    ? "image/jpeg"
    : ext === "webp"
      ? "image/webp"
      : "image/png";
}

/** Width and height from a PNG header, or null when the bytes are not a PNG. */
export function pngSize(bytes: Buffer): { width: number; height: number } | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || !sig.every((b, i) => bytes[i] === b)) return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

async function putWithRetry(
  store: Pick<ObjectStore, "put">,
  key: string,
  bytes: Buffer,
  requestHash: string,
): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await store.put(key, bytes, "image/png", { "request-hash": requestHash });
      return;
    } catch (err) {
      if (i >= 4) throw err;
      await new Promise((r) => setTimeout(r, 500 * 2 ** i));
    }
  }
}
