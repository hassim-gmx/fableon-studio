/** Errors the gateway raises. Workflows map them to retry or hand-off decisions. */

export class GatewayError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

/** The call would push a budget scope past its hard stop. Nothing was spent. */
export class BudgetExceededError extends GatewayError {
  constructor(
    readonly scope: string,
    readonly committedUsd: number,
    readonly capUsd: number,
  ) {
    super(
      `Budget hard stop reached for ${scope}: $${committedUsd.toFixed(2)} committed against a $${capUsd.toFixed(2)} cap.`,
      "budget_exceeded",
    );
  }
}

/** The item already used its automatic attempts (brief Rule 04). A person must decide. */
export class NeedsHumanError extends GatewayError {
  constructor(
    readonly attempt: number,
    readonly maxAttempts: number,
  ) {
    super(
      `Attempt ${attempt} is over the automatic limit of ${maxAttempts}. Hand this item to a person.`,
      "needs_human",
    );
  }
}

/** The model answered, but the answer failed validation. Counts as an attempt; the cost is logged. */
export class InvalidOutputError extends GatewayError {
  constructor(readonly detail: string) {
    super(`Model output failed validation: ${detail}`, "invalid_output");
  }
}

/** The provider refused the request (bad request, auth, policy). Retrying will not help. */
export class ProviderFatalError extends GatewayError {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message, "provider_fatal");
  }
}

/** Rate limits or server errors outlasted the transient retry budget. Not an attempt. */
export class ProviderUnavailableError extends GatewayError {
  constructor(message: string) {
    super(message, "provider_unavailable");
  }
}

export class NotConfiguredError extends GatewayError {
  constructor(what: string) {
    super(`${what} is not configured.`, "not_configured");
  }
}

/** Provider-normalised failure used inside the transient retry loop. */
export class ProviderCallError extends Error {
  constructor(
    message: string,
    readonly kind: "rate_limited" | "transient" | "fatal",
    readonly status: number | null,
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = "ProviderCallError";
  }
}

/** Error class names Temporal activities must not retry automatically. */
export const NON_RETRYABLE_ERROR_TYPES = [
  "BudgetExceededError",
  "NeedsHumanError",
  "InvalidOutputError",
  "ProviderFatalError",
  "NotConfiguredError",
] as const;
