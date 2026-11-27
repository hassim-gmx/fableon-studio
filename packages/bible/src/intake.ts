import type { z } from "zod";
import { type Enrichment, enrichment } from "./bible";
import { type PlannerDoc, plannerDoc, slugOf } from "./plan";
import { ENRICH_SYSTEM, EXTRACT_SYSTEM, enrichUser, extractUser } from "./prompts";
import type { ExtraSuggestion } from "./validate";

/**
 * The two model steps of intake, written against a minimal "structured text call" so this
 * package does not depend on the gateway. In the worker the caller is gateway.text (budget,
 * cache, ledger, retries); in tests it is a fixture.
 */
export type StructuredCall = <T extends z.ZodType>(req: {
  step: string;
  schemaName: string;
  schema: T;
  system: string;
  user: string;
  maxOutputTokens: number;
}) => Promise<z.infer<T>>;

export async function extractPlan(call: StructuredCall, plannerText: string): Promise<PlannerDoc> {
  return call({
    step: "plan parse",
    schemaName: "shot_planner",
    schema: plannerDoc,
    system: EXTRACT_SYSTEM,
    user: extractUser(plannerText),
    maxOutputTokens: 16_000,
  });
}

export async function enrichPlan(
  call: StructuredCall,
  plan: PlannerDoc,
  extras: ExtraSuggestion[],
): Promise<Enrichment> {
  const characters = [
    ...plan.characters.map((c) => ({
      id: slugOf(c.name),
      name: c.name,
      kind: "character" as const,
    })),
    ...extras.map((e) => ({ id: e.id, name: e.name, kind: "extra" as const })),
  ];
  const locations = plan.locations.map((l) => ({ id: slugOf(l.name), name: l.name }));
  return call({
    step: "bible write",
    schemaName: "production_bible",
    schema: enrichment,
    system: ENRICH_SYSTEM,
    user: enrichUser(plan, characters, locations),
    maxOutputTokens: 16_000,
  });
}
