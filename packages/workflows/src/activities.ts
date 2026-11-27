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

/** Error types an activity throws that must never be retried by Temporal. */
export const NON_RETRYABLE = [
  "BudgetExceededError",
  "NeedsHumanError",
  "InvalidOutputError",
  "ProviderFatalError",
  "NotConfiguredError",
  "ZodError",
];
