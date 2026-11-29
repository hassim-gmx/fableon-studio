import { type PlannerDoc, resolveNames, slugOf } from "./plan";

/**
 * Deterministic checks of the parsed plan against the planner's own header and tables.
 * Nothing here calls a model, so the same plan always gets the same report.
 */
export interface CountCheck {
  key: "scenes" | "shots" | "dialogueLines" | "runtimeSeconds";
  label: string;
  found: number;
  expected: number | null;
  ok: boolean;
}

export interface ReferenceIssue {
  shotId: string;
  kind: "unknown_character" | "unknown_location";
  name: string;
}

export interface ExtraSuggestion {
  id: string;
  name: string;
  shots: string[];
}

export interface ValidationReport {
  ok: boolean;
  counts: CountCheck[];
  issues: ReferenceIssue[];
  /** Groups that appear in shots but not in the cast table, suggested as extras (e.g. villagers). */
  suggestedExtras: ExtraSuggestion[];
  duplicateShotIds: string[];
}

const GROUP_WORDS = /(villagers|crowd|people|children|soldiers|guards|townsfolk|farmers|extras)$/i;

export function validatePlan(input: PlannerDoc): ValidationReport {
  // "Ren" in a shot is "Ren Takeda" from the cast table: short names are not missing characters.
  const plan = resolveNames(input);
  const shots = plan.scenes.flatMap((s) => s.shots);
  const dialogueLines = shots.filter((s) => s.dialogue !== null).length;
  const runtime = Math.round(shots.reduce((a, s) => a + s.seconds, 0) * 100) / 100;

  const count = (key: CountCheck["key"], label: string, found: number): CountCheck => {
    const expected = plan.header[key];
    return {
      key,
      label,
      found,
      expected,
      ok: expected === null || Math.abs(expected - found) < 0.01,
    };
  };
  const counts = [
    count("scenes", "Scenes", plan.scenes.length),
    count("shots", "Shots", shots.length),
    count("dialogueLines", "Dialogue lines", dialogueLines),
    count("runtimeSeconds", "Running time", runtime),
  ];

  const characters = new Set(plan.characters.map((c) => slugOf(c.name)));
  const locations = new Set(plan.locations.map((l) => slugOf(l.name)));
  const issues: ReferenceIssue[] = [];
  const extras = new Map<string, ExtraSuggestion>();

  for (const shot of shots) {
    for (const name of shot.cast) {
      const id = slugOf(name);
      if (characters.has(id)) continue;
      if (GROUP_WORDS.test(name.trim())) {
        const e = extras.get(id) ?? {
          id,
          name: name.trim().replace(/^\w/, (c) => c.toUpperCase()),
          shots: [],
        };
        e.shots.push(shot.id);
        extras.set(id, e);
      } else {
        issues.push({ shotId: shot.id, kind: "unknown_character", name });
      }
    }
    if (!locations.has(slugOf(shot.location)))
      issues.push({ shotId: shot.id, kind: "unknown_location", name: shot.location });
  }

  const seen = new Set<string>();
  const duplicateShotIds = shots
    .map((s) => s.id)
    .filter((id) => (seen.has(id) ? true : (seen.add(id), false)));

  return {
    ok: counts.every((c) => c.ok) && issues.length === 0 && duplicateShotIds.length === 0,
    counts,
    issues,
    suggestedExtras: [...extras.values()],
    duplicateShotIds,
  };
}
