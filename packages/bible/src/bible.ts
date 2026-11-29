import { z } from "zod";
import { matchName, type PlannerDoc, resolveNames, slugOf } from "./plan";

/**
 * Enrichment: what the model adds on top of the planner (attribute checklists, landmarks,
 * lighting, expressions, continuity). It may add detail; it never replaces planner text, because
 * the Bible writer copies planner fields verbatim and only merges these additions.
 */
export const enrichment = z.object({
  characters: z.array(
    z.object({
      id: z.string(),
      mustHave: z.array(z.string()).min(1),
      mustNot: z.array(z.string()),
      signatureProps: z.array(z.string()),
      expressions: z.array(
        z.object({
          key: z.string().regex(/^[a-z][a-z0-9-]{0,40}$/),
          label: z.string(),
          description: z.string(),
          shots: z.array(z.string()),
        }),
      ),
    }),
  ),
  locations: z.array(
    z.object({
      id: z.string(),
      landmarks: z.array(z.string()),
      layout: z.string(),
      lighting: z.array(z.object({ timeOfDay: z.string(), description: z.string() })),
    }),
  ),
  shots: z.array(
    z.object({
      id: z.string(),
      timeOfDay: z.string(),
      angle: z.string().nullable(),
      moving: z.boolean(),
      endFrame: z.boolean(),
      faces: z.array(z.object({ character: z.string(), expression: z.string() })),
    }),
  ),
  continuity: z.array(
    z.object({ subject: z.string(), state: z.string(), fromShot: z.string(), note: z.string() }),
  ),
  style: z.object({
    palette: z.array(z.string()),
    texture: z.string(),
    lineWeight: z.string(),
    lighting: z.string(),
  }),
  storyRules: z.array(
    z.object({ rule: z.string(), kind: z.enum(["hard", "style", "expression"]) }),
  ),
});
export type Enrichment = z.infer<typeof enrichment>;

// ---------------------------------------------------------------------------------------------
// Bible file shapes (validated on every write)
// ---------------------------------------------------------------------------------------------

export const filmFile = z.object({
  title: z.string(),
  logline: z.string(),
  intent: z.string(),
  aspect: z.literal("16:9"),
  fps: z.number(),
  runtimeSeconds: z.number(),
  storyRules: z.array(
    z.object({ rule: z.string(), kind: z.enum(["hard", "style", "expression"]) }),
  ),
});

export const styleFile = z.object({
  description: z.string(),
  palette: z.array(z.string()),
  texture: z.string(),
  lineWeight: z.string(),
  lighting: z.string(),
  lockedStyleFrameId: z.string().nullable(),
});

export const characterFile = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(["character", "extra"]),
  role: z.string(),
  look: z.string(),
  personality: z.string(),
  mustHave: z.array(z.string()),
  mustNot: z.array(z.string()),
  signatureProps: z.array(z.string()),
  expressions: z.record(
    z.string(),
    z.object({ label: z.string(), description: z.string(), shots: z.array(z.string()) }),
  ),
  shots: z.array(z.string()),
  refs: z.record(z.string(), z.string()),
  visualCaption: z.string().nullable(),
});
export type CharacterFile = z.infer<typeof characterFile>;

export const locationFile = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  landmarks: z.array(z.string()),
  layout: z.string(),
  lighting: z.record(z.string(), z.string()),
  timesOfDay: z.array(z.string()),
  shots: z.array(z.string()),
  refs: z.record(z.string(), z.string()),
  visualCaption: z.string().nullable(),
});

export const sceneFile = z.object({
  id: z.string(),
  name: z.string(),
  setting: z.string(),
  timeOfDay: z.string(),
  timeline: z.array(z.object({ shotId: z.string(), timeOfDay: z.string() })),
  cast: z.array(z.string()),
  locations: z.array(z.string()),
  shots: z.array(z.string()),
});

export const shotFile = z.object({
  id: z.string(),
  sceneId: z.string(),
  ordinal: z.number().int(),
  startSeconds: z.number(),
  seconds: z.number(),
  framing: z.string(),
  camera: z.string(),
  angle: z.string().nullable(),
  cast: z.array(z.string()),
  location: z.string(),
  timeOfDay: z.string(),
  action: z.string(),
  dialogue: z.object({ speaker: z.string(), line: z.string(), delivery: z.string() }).nullable(),
  emotion: z.string(),
  sound: z.string(),
  faces: z.record(z.string(), z.string()),
  /** Emotion strength set by a person (1 to 5); when missing it is worked out from the planner. */
  emotionIntensity: z
    .object({ level: z.number().int().min(1).max(5), note: z.string().nullable() })
    .optional(),
  keyframePlan: z.object({
    slots: z.array(z.enum(["start", "end"])),
    reason: z.string().nullable(),
  }),
});
export type ShotFile = z.infer<typeof shotFile>;

export const continuityFile = z.object({
  entries: z.array(
    z.object({ subject: z.string(), state: z.string(), fromShot: z.string(), note: z.string() }),
  ),
});

export const BIBLE_SCHEMAS = {
  film: filmFile,
  style: styleFile,
  character: characterFile,
  location: locationFile,
  scene: sceneFile,
  shot: shotFile,
  continuity: continuityFile,
} as const;

/** Which schema a Bible path uses: "characters/theo" -> character. */
export function schemaFor(path: string): z.ZodType {
  if (path === "film") return filmFile;
  if (path === "style") return styleFile;
  if (path === "continuity") return continuityFile;
  if (path.startsWith("characters/")) return characterFile;
  if (path.startsWith("locations/")) return locationFile;
  if (path.startsWith("scenes/")) return sceneFile;
  if (path.startsWith("shots/")) return shotFile;
  throw new Error(`Unknown Bible path ${path}`);
}

/**
 * End keyframes are decided from the planner's camera text, not by the model, so the keyframe
 * count is deterministic and the cost estimate never changes between runs (sample: 17 shots, 19
 * keyframes). The creator can still toggle end frames on the pre-flight screen.
 */
const CAMERA_MOVES =
  /\b(push[- ]?in|pull[- ]?(out|back)|track(ing)?|pan(s|ning)?|dolly|zoom|tilt(s|ing)?|crane|handheld|follow(s|ing)?|orbit|truck(ing)?)\b/i;

export function isMovingCamera(camera: string): boolean {
  return CAMERA_MOVES.test(camera);
}

export interface BuildOptions {
  /** Suggested extras the creator accepted (ids from the validation report). */
  acceptedExtras: { id: string; name: string; shots: string[] }[];
}

/**
 * Write the Production Bible from the planner plus enrichment. Planner fields are copied as
 * written; enrichment only fills fields the planner does not have, and anything it says about
 * unknown characters, locations or shots is dropped.
 */
export function buildBible(
  input: PlannerDoc,
  extra: Enrichment,
  opts: BuildOptions,
): Map<string, unknown> {
  // Short names in shots ("Ren") resolve to the cast table ("Ren Takeda"), or they would be dropped.
  const plan = resolveNames(input);
  const castNames = plan.characters.map((c) => c.name);
  const files = new Map<string, unknown>();
  const shots = plan.scenes.flatMap((s) => s.shots.map((shot) => ({ scene: s, shot })));
  const shotIds = new Set(shots.map((s) => s.shot.id));
  const enrichShot = new Map(extra.shots.map((s) => [s.id, s]));
  const characterIds = new Set([
    ...plan.characters.map((c) => slugOf(c.name)),
    ...opts.acceptedExtras.map((e) => e.id),
  ]);

  const appearsIn = (id: string) =>
    shots.filter(({ shot }) => shot.cast.some((n) => slugOf(n) === id)).map(({ shot }) => shot.id);

  files.set(
    "film",
    filmFile.parse({
      title: plan.title,
      logline: plan.logline,
      intent: plan.intent,
      aspect: "16:9",
      fps: plan.header.fps ?? 24,
      runtimeSeconds: shots.reduce((a, s) => a + s.shot.seconds, 0),
      storyRules: [
        ...extra.storyRules,
        {
          rule: "No text, letters, captions or watermarks inside any image",
          kind: "hard" as const,
        },
      ].filter(
        (r, i, all) => all.findIndex((x) => x.rule.toLowerCase() === r.rule.toLowerCase()) === i,
      ),
    }),
  );

  files.set(
    "style",
    styleFile.parse({
      description: plan.intent,
      palette: extra.style.palette,
      texture: extra.style.texture,
      lineWeight: extra.style.lineWeight,
      lighting: extra.style.lighting,
      lockedStyleFrameId: null,
    }),
  );

  const enrichChar = new Map(extra.characters.map((c) => [slugOf(matchName(c.id, castNames)), c]));
  const characters = [
    ...plan.characters.map((c) => ({
      id: slugOf(c.name),
      name: c.name,
      kind: "character" as const,
      role: c.role,
      look: c.look,
      personality: c.personality,
    })),
    ...opts.acceptedExtras.map((e) => ({
      id: e.id,
      name: e.name,
      kind: "extra" as const,
      role: "Extras",
      look: "",
      personality: "",
    })),
  ];
  for (const c of characters) {
    const e = enrichChar.get(c.id);
    const expressions: Record<string, { label: string; description: string; shots: string[] }> = {};
    for (const x of e?.expressions ?? []) {
      const valid = x.shots.filter((s) => shotIds.has(s));
      if (valid.length > 0)
        expressions[x.key] = { label: x.label, description: x.description, shots: valid };
    }
    files.set(
      `characters/${c.id}`,
      characterFile.parse({
        ...c,
        mustHave: e?.mustHave ?? (c.look ? [c.look] : []),
        mustNot: e?.mustNot ?? [],
        signatureProps: e?.signatureProps ?? [],
        expressions,
        shots: appearsIn(c.id),
        refs: {},
        visualCaption: null,
      }),
    );
  }

  const placeNames = plan.locations.map((l) => l.name);
  const enrichLoc = new Map(extra.locations.map((l) => [slugOf(matchName(l.id, placeNames)), l]));
  for (const l of plan.locations) {
    const id = slugOf(l.name);
    const e = enrichLoc.get(id);
    const inLoc = shots.filter(({ shot }) => slugOf(shot.location) === id);
    const times = [
      ...new Set(
        inLoc.map(({ shot, scene }) => enrichShot.get(shot.id)?.timeOfDay ?? scene.timeOfDay),
      ),
    ];
    files.set(
      `locations/${id}`,
      locationFile.parse({
        id,
        name: l.name,
        description: l.description,
        landmarks: e?.landmarks ?? [],
        layout: e?.layout ?? "",
        lighting: Object.fromEntries((e?.lighting ?? []).map((x) => [x.timeOfDay, x.description])),
        timesOfDay: times,
        shots: inLoc.map(({ shot }) => shot.id),
        refs: {},
        visualCaption: null,
      }),
    );
  }

  let clock = 0;
  for (const scene of plan.scenes) {
    const timeline = scene.shots.map((s) => ({
      shotId: s.id,
      timeOfDay: enrichShot.get(s.id)?.timeOfDay ?? scene.timeOfDay,
    }));
    files.set(
      `scenes/${scene.id}`,
      sceneFile.parse({
        id: scene.id,
        name: scene.name,
        setting: scene.setting,
        timeOfDay: scene.timeOfDay,
        timeline,
        cast: [
          ...new Set(
            scene.shots.flatMap((s) => s.cast.map(slugOf)).filter((id) => characterIds.has(id)),
          ),
        ],
        locations: [...new Set(scene.shots.map((s) => slugOf(s.location)))],
        shots: scene.shots.map((s) => s.id),
      }),
    );
    scene.shots.forEach((shot, i) => {
      const e = enrichShot.get(shot.id);
      const cast = shot.cast.map(slugOf).filter((id) => characterIds.has(id));
      const faces: Record<string, string> = {};
      for (const f of e?.faces ?? []) {
        const c = slugOf(matchName(f.character, castNames));
        if (cast.includes(c)) faces[c] = f.expression;
      }
      files.set(
        `shots/${shot.id}`,
        shotFile.parse({
          id: shot.id,
          sceneId: scene.id,
          ordinal: i + 1,
          startSeconds: clock,
          seconds: shot.seconds,
          framing: shot.framing,
          camera: shot.camera,
          angle: e?.angle ?? null,
          cast,
          location: slugOf(shot.location),
          timeOfDay: e?.timeOfDay ?? scene.timeOfDay,
          action: shot.action,
          dialogue: shot.dialogue,
          emotion: shot.emotion,
          sound: shot.sound,
          faces,
          keyframePlan: isMovingCamera(shot.camera)
            ? { slots: ["start", "end"], reason: `Camera move: ${shot.camera}` }
            : { slots: ["start"], reason: null },
        }),
      );
      clock += shot.seconds;
    });
  }

  files.set(
    "continuity",
    continuityFile.parse({ entries: extra.continuity.filter((c) => shotIds.has(c.fromShot)) }),
  );
  return files;
}

/** Totals the Import screen shows next to the header checks. */
export function bibleSummary(files: Map<string, unknown>): {
  characters: number;
  extras: number;
  locations: number;
  expressions: number;
  keyframes: number;
} {
  let characters = 0;
  let extras = 0;
  let locations = 0;
  let expressions = 0;
  let keyframes = 0;
  for (const [path, json] of files) {
    if (path.startsWith("characters/")) {
      const c = json as CharacterFile;
      if (c.kind === "extra") extras++;
      else characters++;
      expressions += Object.keys(c.expressions).length;
    } else if (path.startsWith("locations/")) locations++;
    else if (path.startsWith("shots/")) keyframes += (json as ShotFile).keyframePlan.slots.length;
  }
  return { characters, extras, locations, expressions, keyframes };
}
