/**
 * Activity contracts. Workflows import only these types; implementations live in apps/worker so
 * workflow code stays deterministic and free of I/O.
 */
export interface HelloInput {
  tenantId: string;
  projectId: string;
  name: string;
  workflowId: string;
}

export interface SmokeImageInput {
  tenantId: string;
  projectId: string | null;
}

export interface SmokeImageResult {
  imageKey: string;
  width: number | null;
  height: number | null;
  costUsd: number;
  cacheHit: boolean;
  requestHash: string;
}

export interface TextActivities {
  hello(input: HelloInput): Promise<string>;
}

export interface ImageActivities {
  smokeImage(input: SmokeImageInput): Promise<SmokeImageResult>;
}

export interface IntakeRef {
  tenantId: string;
  projectId: string;
  planVersion: number;
}

export interface IntakeActivities {
  /** PDF text, model extraction, validation. Saves the parsed plan on the plan row. */
  intakeParse(input: IntakeRef & { attempt: number }): Promise<void>;
  /** Enrichment and the versioned Production Bible; marks the plan parsed (ready for review). */
  intakeBible(input: IntakeRef & { attempt: number }): Promise<void>;
  intakeFailed(input: IntakeRef & { reason: string }): Promise<void>;
  intakeApprove(input: IntakeRef & { memberId: string }): Promise<void>;
}

/** Error types an activity throws that must never be retried by Temporal. */
export const NON_RETRYABLE = [
  "BudgetExceededError",
  "NeedsHumanError",
  "InvalidOutputError",
  "ProviderFatalError",
  "NotConfiguredError",
  "ZodError",
];
