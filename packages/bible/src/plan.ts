import { z } from "zod";

/**
 * The structured Shot Planner. The model fills this from the PDF text; every field is the
 * planner's own wording (no invention). Optional facts are nullable, never omitted, so the
 * schema works with strict structured outputs.
 */
export const plannerDialogue = z.object({
  speaker: z.string().min(1),
  line: z.string().min(1),
  delivery: z.string(),
});

export const plannerShot = z.object({
  id: z.string().regex(/^S\d{2}_SH\d{2}$/),
  seconds: z.number().positive(),
  framing: z.string().min(1),
  camera: z.string().min(1),
  cast: z.array(z.string().min(1)),
  location: z.string().min(1),
  action: z.string().min(1),
  dialogue: plannerDialogue.nullable(),
  emotion: z.string(),
  sound: z.string(),
});
export type PlannerShot = z.infer<typeof plannerShot>;

export const plannerScene = z.object({
  id: z.string().regex(/^S\d{2}$/),
  name: z.string().min(1),
  /** As written in the scene header, for example "Hillside pasture and village square". */
  setting: z.string(),
  timeOfDay: z.string().min(1),
  shots: z.array(plannerShot).min(1),
});
export type PlannerScene = z.infer<typeof plannerScene>;

export const plannerCharacter = z.object({
  name: z.string().min(1),
  role: z.string(),
  look: z.string(),
  personality: z.string(),
});
export type PlannerCharacter = z.infer<typeof plannerCharacter>;

export const plannerLocation = z.object({
  name: z.string().min(1),
  description: z.string(),
});

export const plannerDoc = z.object({
  title: z.string().min(1),
  logline: z.string(),
  intent: z.string(),
  header: z.object({
    scenes: z.number().int().nullable(),
    shots: z.number().int().nullable(),
    dialogueLines: z.number().int().nullable(),
    runtimeSeconds: z.number().nullable(),
    aspect: z.string().nullable(),
    fps: z.number().nullable(),
  }),
  characters: z.array(plannerCharacter),
  locations: z.array(plannerLocation),
  scenes: z.array(plannerScene).min(1),
});
export type PlannerDoc = z.infer<typeof plannerDoc>;

/** Stable IDs: "The wolf" -> "wolf", "Hillside pasture" -> "hillside-pasture". */
export function slugOf(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/^the\s+/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

/**
 * Finds the table entry a short name refers to. Planners often write the full name in the cast or
 * location table ("Ren Takeda") and a short form in the shot tables ("Ren", "REN"). A short name
 * matches when every word of it is a whole word of exactly one table name; an ambiguous or unknown
 * name is returned unchanged, so the checks still flag it.
 */
export function matchName(name: string, tableNames: readonly string[]): string {
  const id = slugOf(name);
  if (!id) return name;
  const exact = tableNames.find((n) => slugOf(n) === id);
  if (exact) return exact;
  const words = id.split("-");
  const hits = tableNames.filter((n) => {
    const tw = slugOf(n).split("-");
    return words.every((w) => tw.includes(w));
  });
  return hits.length === 1 && hits[0] ? hits[0] : name;
}

/**
 * The plan with every shot's cast, speaker and location written as in the tables, so the checks
 * and the Production Bible see one name per character and place. Idempotent.
 */
export function resolveNames(plan: PlannerDoc): PlannerDoc {
  const cast = plan.characters.map((c) => c.name);
  const places = plan.locations.map((l) => l.name);
  return {
    ...plan,
    scenes: plan.scenes.map((scene) => ({
      ...scene,
      shots: scene.shots.map((shot) => ({
        ...shot,
        cast: [...new Set(shot.cast.map((n) => matchName(n, cast)))],
        location: matchName(shot.location, places),
        dialogue: shot.dialogue
          ? { ...shot.dialogue, speaker: matchName(shot.dialogue.speaker, cast) }
          : null,
      })),
    })),
  };
}
