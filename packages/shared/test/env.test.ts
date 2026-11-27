import { describe, expect, it } from "vitest";
import { apiEnvSchema, EnvError, parseEnv, workerEnvSchema } from "../src/env";

const core = {
  APP_ENV: "development",
  DATABASE_URL: "postgresql://storyforge_app:x@localhost:5432/storyforge",
  REDIS_URL: "redis://localhost:6379",
  R2_ACCESS_KEY_ID: "key",
  R2_SECRET_ACCESS_KEY: "super-secret-value",
  R2_BUCKET: "storyforge-dev",
  R2_ENDPOINT: "http://localhost:9000",
  TEMPORAL_ADDRESS: "localhost:7233",
  TEMPORAL_NAMESPACE: "default",
};

describe("parseEnv", () => {
  it("parses a complete worker env and applies defaults", () => {
    const env = parseEnv("worker", workerEnvSchema, { ...core });
    expect(env.AUTO_RETRY_MAX).toBe(2);
    expect(env.BUDGET_CAP_USD).toBe(50);
    expect(env.WORKER_QUEUES).toEqual([
      "workflows",
      "text",
      "vision",
      "image",
      "compose",
      "notify",
    ]);
    expect(env.TEMPORAL_TLS).toBe(false);
  });

  it("refuses to boot and names every missing variable", () => {
    const { DATABASE_URL: _a, REDIS_URL: _b, ...rest } = core;
    expect(() => parseEnv("worker", workerEnvSchema, rest)).toThrowError(EnvError);
    try {
      parseEnv("worker", workerEnvSchema, rest);
    } catch (e) {
      const err = e as EnvError;
      expect(err.problems).toEqual(
        expect.arrayContaining(["DATABASE_URL: missing", "REDIS_URL: missing"]),
      );
    }
  });

  it("treats blank values as missing", () => {
    expect(() => parseEnv("worker", workerEnvSchema, { ...core, REDIS_URL: "  " })).toThrow(
      /REDIS_URL: missing/,
    );
  });

  it("never puts a value in the error message", () => {
    try {
      parseEnv("worker", workerEnvSchema, { ...core, R2_ENDPOINT: "not a url super-secret-value" });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).not.toContain("super-secret-value");
    }
  });

  it("caps automatic attempts at 2 (brief rule 04)", () => {
    expect(() => parseEnv("worker", workerEnvSchema, { ...core, AUTO_RETRY_MAX: "3" })).toThrow(
      /AUTO_RETRY_MAX/,
    );
  });

  it("requires the OpenAI key in production", () => {
    expect(() => parseEnv("worker", workerEnvSchema, { ...core, APP_ENV: "production" })).toThrow(
      /OPENAI_API_KEY/,
    );
  });

  it("refuses dev auth outside development", () => {
    const api = {
      ...core,
      API_PUBLIC_URL: "http://localhost:4000",
      WEB_APP_URL: "http://localhost:3000",
      AUTH_MODE: "dev",
    };
    expect(() => parseEnv("api", apiEnvSchema, api)).not.toThrow();
    expect(() => parseEnv("api", apiEnvSchema, { ...api, APP_ENV: "production" })).toThrow(
      /AUTH_MODE/,
    );
  });

  it("rejects a warn threshold above the hard stop", () => {
    expect(() => parseEnv("worker", workerEnvSchema, { ...core, BUDGET_WARN_PCT: "95" })).toThrow(
      /BUDGET_WARN_PCT/,
    );
  });
});
