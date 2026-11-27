import pino, { type Logger } from "pino";

export type { Logger };

/**
 * Paths redacted from every log line. Keys and tokens must never reach logs (KICKOFF 0.5).
 * Add a path here whenever a new secret-bearing field appears.
 */
export const REDACT_PATHS = [
  "*.apiKey",
  "*.api_key",
  "*.authorization",
  "*.Authorization",
  "*.password",
  "*.secret",
  "*.secretAccessKey",
  "*.token",
  "*.cookie",
  "headers.authorization",
  "headers.cookie",
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-api-key"]',
  "env",
  "OPENAI_API_KEY",
  "R2_SECRET_ACCESS_KEY",
  "CLERK_SECRET_KEY",
  "MODAL_SCORER_SECRET",
  "TEMPORAL_API_KEY",
];

export function createLogger(service: string, level = "info"): Logger {
  return pino({
    name: service,
    level,
    base: { service },
    redact: { paths: REDACT_PATHS, censor: "[redacted]" },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
  });
}
