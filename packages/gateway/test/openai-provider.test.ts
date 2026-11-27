import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ProviderCallError } from "../src/errors";
import { createOpenAiProvider } from "../src/providers/openai";

// A non-routable base URL guarantees no test can ever reach the real API.
const BASE = "https://api.openai.test/v1";
const server = setupServer();
let provider: ReturnType<typeof createOpenAiProvider>;
beforeAll(() => {
  server.listen({ onUnhandledRequest: "error" });
  // Created after MSW patches fetch, so the SDK's requests are intercepted.
  provider = createOpenAiProvider({ apiKey: "sk-test-not-real", baseURL: BASE });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const req = {
  model: "gpt-6.2-sol",
  messages: [{ role: "user" as const, content: "hi" }],
  schemaName: "ok",
  jsonSchema: { type: "object" },
  maxOutputTokens: 100,
};

describe("OpenAI provider (MSW)", () => {
  it("sends strict structured output and reads usage", async () => {
    let body: Record<string, unknown> = {};
    server.use(
      http.post(`${BASE}/chat/completions`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          id: "c",
          object: "chat.completion",
          created: 0,
          model: "gpt-6.2-sol",
          choices: [
            {
              index: 0,
              finish_reason: "stop",
              message: { role: "assistant", content: '{"ok":true}', refusal: null },
            },
          ],
          usage: {
            prompt_tokens: 12,
            completion_tokens: 4,
            total_tokens: 16,
            prompt_tokens_details: { cached_tokens: 2 },
          },
        });
      }),
    );
    const res = await provider.chat(req);
    expect(res.text).toBe('{"ok":true}');
    expect(res.usage).toEqual({ inputTokens: 12, cachedInputTokens: 2, outputTokens: 4 });
    expect(body.response_format).toMatchObject({
      type: "json_schema",
      json_schema: { name: "ok", strict: true },
    });
    expect(body.max_completion_tokens).toBe(100);
  });

  it("maps 429 to rate_limited with the retry-after hint", async () => {
    server.use(
      http.post(`${BASE}/chat/completions`, () =>
        HttpResponse.json(
          { error: { message: "slow down", type: "rate_limit", code: "rate_limit_exceeded" } },
          { status: 429, headers: { "retry-after-ms": "1500" } },
        ),
      ),
    );
    await expect(provider.chat(req)).rejects.toMatchObject({
      kind: "rate_limited",
      status: 429,
      retryAfterMs: 1500,
    });
  });

  it("treats exhausted quota as fatal, not as a rate limit", async () => {
    server.use(
      http.post(`${BASE}/chat/completions`, () =>
        HttpResponse.json(
          { error: { message: "quota", type: "insufficient_quota", code: "insufficient_quota" } },
          { status: 429 },
        ),
      ),
    );
    await expect(provider.chat(req)).rejects.toMatchObject({ kind: "fatal" });
  });

  it("maps 5xx to transient and 400 to fatal", async () => {
    server.use(
      http.post(`${BASE}/chat/completions`, () =>
        HttpResponse.json({ error: { message: "boom" } }, { status: 502 }),
      ),
    );
    await expect(provider.chat(req)).rejects.toMatchObject({ kind: "transient", status: 502 });
    server.use(
      http.post(`${BASE}/chat/completions`, () =>
        HttpResponse.json({ error: { message: "bad" } }, { status: 400 }),
      ),
    );
    const err = await provider.chat(req).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderCallError);
    expect(err).toMatchObject({ kind: "fatal", status: 400 });
  });

  it("generates an image without references and decodes it", async () => {
    server.use(
      http.post(`${BASE}/images/generations`, () =>
        HttpResponse.json({
          created: 0,
          data: [{ b64_json: Buffer.from("png-bytes").toString("base64") }],
          usage: {
            input_tokens: 10,
            output_tokens: 20,
            total_tokens: 30,
            input_tokens_details: { text_tokens: 10, image_tokens: 0 },
          },
        }),
      ),
    );
    const res = await provider.image({
      model: "gpt-image-2.6-sunburst",
      prompt: "p",
      size: "1536x1024",
      quality: "low",
      refs: [],
    });
    expect(res.bytes.toString()).toBe("png-bytes");
    expect(res.usage).toEqual({ textInputTokens: 10, imageInputTokens: 0, outputTokens: 20 });
  });
});
