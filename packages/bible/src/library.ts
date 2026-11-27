import type { AssetKind, ImageQuality } from "@storyforge/shared";
import type { CharacterFile } from "./bible";
import { slugOf } from "./plan";

/**
 * Library plan and prompts. Which reference images the library needs is derived from the Bible;
 * every prompt is built in code from Bible files (the model never free-writes a prompt).
 */

export interface AssetSpec {
  kind: AssetKind;
  slug: string;
  name: string;
  biblePath: string;
  /** Asset slugs that must be approved (locked) before this one is drawn. */
  dependsOn: string[];
  candidates: number;
  size: string;
  /** Lock at high quality on approval (the references every later image uses). */
  lock: boolean;
  /** Single-subject references; groups and places are judged differently. */
  singleSubject: boolean;
  /** Extra data for the prompt (expression key, time of day, prop name). */
  detail: Record<string, string>;
}

interface LocationJson {
  id: string;
  name: string;
  description: string;
  landmarks: string[];
  layout: string;
  lighting: Record<string, string>;
  timesOfDay: string[];
}
interface StyleJson {
  description: string;
  palette: string[];
  texture: string;
  lineWeight: string;
  lighting: string;
}

export const STYLE_SLUG = "style-frame";
export const PORTRAIT = "1024x1536";
export const LANDSCAPE = "1536x864";
export const SQUARE = "1024x1024";

export function libraryPlan(bible: Map<string, unknown>): AssetSpec[] {
  const specs: AssetSpec[] = [
    {
      kind: "style",
      slug: STYLE_SLUG,
      name: "Style frame",
      biblePath: "style",
      dependsOn: [],
      candidates: 3,
      size: LANDSCAPE,
      lock: true,
      singleSubject: false,
      detail: {},
    },
  ];
  const characters = [...bible]
    .filter(([p]) => p.startsWith("characters/"))
    .map(([, j]) => j as CharacterFile);
  const locations = [...bible]
    .filter(([p]) => p.startsWith("locations/"))
    .map(([, j]) => j as LocationJson);

  for (const c of characters) {
    specs.push({
      kind: c.kind === "extra" ? "extra" : "character",
      slug: c.id,
      name: c.name,
      biblePath: `characters/${c.id}`,
      dependsOn: [STYLE_SLUG],
      candidates: 2,
      size: c.kind === "extra" ? LANDSCAPE : PORTRAIT,
      lock: true,
      singleSubject: c.kind !== "extra",
      detail: {},
    });
    for (const [key, e] of Object.entries(c.expressions)) {
      specs.push({
        kind: "expression_sheet",
        slug: `${c.id}--${key}`,
        name: `${c.name}: ${e.label}`,
        biblePath: `characters/${c.id}`,
        dependsOn: [c.id],
        candidates: 1,
        size: SQUARE,
        lock: false,
        singleSubject: true,
        detail: { character: c.id, key, label: e.label, description: e.description },
      });
    }
    for (const prop of c.signatureProps) {
      const slug = `prop-${slugOf(prop)}`;
      if (specs.some((s) => s.slug === slug)) continue;
      specs.push({
        kind: "prop",
        slug,
        name: prop,
        biblePath: `characters/${c.id}`,
        dependsOn: [STYLE_SLUG],
        candidates: 1,
        size: SQUARE,
        lock: false,
        singleSubject: true,
        detail: { prop, owner: c.name },
      });
    }
  }
  for (const l of locations) {
    specs.push({
      kind: "location",
      slug: l.id,
      name: l.name,
      biblePath: `locations/${l.id}`,
      dependsOn: [STYLE_SLUG],
      candidates: 2,
      size: LANDSCAPE,
      lock: true,
      singleSubject: false,
      detail: {},
    });
    for (const tod of l.timesOfDay) {
      specs.push({
        kind: "environment",
        slug: `${l.id}--${slugOf(tod)}`,
        name: `${l.name}, ${tod}`,
        biblePath: `locations/${l.id}`,
        dependsOn: [l.id],
        candidates: 1,
        size: LANDSCAPE,
        lock: false,
        singleSubject: false,
        detail: { timeOfDay: tod, lighting: l.lighting[tod] ?? "" },
      });
    }
  }
  return specs;
}

const NEVER = "No text, letters, captions, labels or watermarks anywhere in the image.";

function styleLine(style: StyleJson | undefined): string {
  if (!style) return "Warm hand-painted 2D animated film still, soft painterly texture.";
  return `${style.description} Palette: ${style.palette.join(", ")}. Texture: ${style.texture}. Line: ${style.lineWeight}. Lighting language: ${style.lighting}.`;
}

/** Deterministic prompt for one library asset, from Bible files only. */
export function assetPrompt(
  spec: AssetSpec,
  bible: Map<string, unknown>,
  fixDelta: string | null,
): string {
  const style = bible.get("style") as StyleJson | undefined;
  const parts: string[] = [];
  const s = styleLine(style);
  if (spec.kind === "style") {
    const loc = [...bible].find(([p]) => p.startsWith("locations/"))?.[1] as
      LocationJson | undefined;
    parts.push(
      `[STYLE] ${s}`,
      `[SUBJECT] A style frame for the film: a wide, empty establishing view of ${loc ? `${loc.name}: ${loc.description}` : "the main location"}, no characters.`,
      "[PURPOSE] This image fixes the look every later image must match: brushwork, palette, light.",
    );
  } else if (spec.kind === "character" || spec.kind === "extra") {
    const c = bible.get(spec.biblePath) as CharacterFile;
    parts.push(`[STYLE] ${s} Match the attached style frame.`);
    if (spec.kind === "character") {
      parts.push(
        `[SUBJECT] Character reference: exactly one figure, ${c.name}${c.role ? ` (${c.role})` : ""}, full body, three-quarter front view, neutral expression, standing, on a plain warm-grey background.`,
        `[LOOK] ${c.look}`,
        `[MUST HAVE] ${c.mustHave.join("; ")}`,
        c.signatureProps.length
          ? `[PROPS] Holding or wearing: ${c.signatureProps.join(", ")}.`
          : "",
        c.mustNot.length ? `[MUST NOT] ${c.mustNot.join("; ")}` : "",
      );
    } else {
      parts.push(
        `[SUBJECT] Extras reference: a small group of 4 to 5 ${c.name.toLowerCase()} standing side by side, full body, plain warm-grey background, each person distinct and easy to reuse.`,
        `[MUST HAVE] ${c.mustHave.join("; ")}`,
        c.mustNot.length ? `[MUST NOT] ${c.mustNot.join("; ")}` : "",
      );
    }
  } else if (spec.kind === "location") {
    const l = bible.get(spec.biblePath) as LocationJson;
    parts.push(
      `[STYLE] ${s} Match the attached style frame.`,
      `[SUBJECT] Empty establishing shot of ${l.name}, neutral daylight, no people or animals in focus: ${l.description}`,
      l.landmarks.length
        ? `[LANDMARKS] Clearly placed and fully visible: ${l.landmarks.join("; ")}.`
        : "",
      l.layout ? `[LAYOUT] ${l.layout}` : "",
    );
  } else if (spec.kind === "environment") {
    const l = bible.get(spec.biblePath) as LocationJson;
    parts.push(
      `[STYLE] ${s} Match the attached style frame.`,
      `[SUBJECT] The same place as the attached location reference, ${l.name}, with the identical layout and landmarks, empty of people.`,
      `[LIGHT] ${spec.detail.timeOfDay ?? ""}: ${spec.detail.lighting ?? ""}`,
    );
  } else if (spec.kind === "expression_sheet") {
    const c = bible.get(spec.biblePath) as CharacterFile;
    parts.push(
      `[STYLE] ${s} Match the attached references.`,
      `[SUBJECT] Head-and-shoulders close-up of ${c.name}, exactly the face, hair and clothes of the attached character reference, plain warm-grey background.`,
      `[FACE] ${spec.detail.label ?? ""}: ${spec.detail.description ?? ""}`,
    );
  } else {
    parts.push(
      `[STYLE] ${s} Match the attached style frame.`,
      `[SUBJECT] A single prop on a plain warm-grey background, centred, nothing else in frame: ${spec.detail.prop ?? spec.name}, as carried by ${spec.detail.owner ?? "the character"}.`,
    );
  }
  if (fixDelta) parts.push(`[FIX] ${fixDelta}`);
  parts.push(`[NEVER] ${NEVER}`);
  return parts.filter(Boolean).join("\n");
}

/** Reference images, in priority order, for one asset: slugs of locked assets to attach. */
export function assetRefSlugs(spec: AssetSpec): string[] {
  if (spec.kind === "style") return [];
  if (spec.kind === "expression_sheet")
    return [spec.detail.character ?? "", STYLE_SLUG].filter(Boolean);
  if (spec.kind === "environment") return [...spec.dependsOn, STYLE_SLUG];
  return [STYLE_SLUG];
}

/** The checklist the reviewer grades against, from the Bible. */
export function reviewChecklist(spec: AssetSpec, bible: Map<string, unknown>): string[] {
  if (spec.kind === "character" || spec.kind === "extra") {
    const c = bible.get(spec.biblePath) as CharacterFile;
    return [...c.mustHave, ...c.mustNot.map((m) => `Not: ${m}`)];
  }
  if (spec.kind === "location" || spec.kind === "environment") {
    const l = bible.get(spec.biblePath) as LocationJson;
    return [
      ...l.landmarks,
      ...(spec.kind === "environment"
        ? [`Lighting reads as ${spec.detail.timeOfDay ?? ""}`]
        : ["Neutral daylight", "No people in focus"]),
    ];
  }
  if (spec.kind === "expression_sheet")
    return [
      `Expression reads as ${spec.detail.label ?? ""}`,
      "Same face, hair and clothes as the character reference",
    ];
  if (spec.kind === "prop") return [`Shows ${spec.detail.prop ?? spec.name}`, "Single object"];
  return ["Warm, hand-painted animated look", "Soft painterly texture", "Cinematic composition"];
}

/** Pre-click estimate of draft generation (candidates at low) plus locking at high quality. */
export function libraryImageCount(specs: AssetSpec[]): {
  low: number;
  high: number;
  reviews: number;
} {
  const low = specs.reduce((a, s) => a + s.candidates, 0);
  return { low, high: specs.filter((s) => s.lock).length, reviews: low };
}

export type { ImageQuality };
