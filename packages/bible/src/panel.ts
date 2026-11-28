import type { CharacterFile, ShotFile } from "./bible";
import { intensityLine } from "./emotion";
import { framingRule } from "./framing";
import { STYLE_SLUG } from "./library";
import { slugOf } from "./plan";

/**
 * Storyboard panel prompts (KICKOFF 6.1): built in code from Bible files, in a fixed slot order.
 * The model never free-writes a prompt; it only supplies fix deltas.
 */

interface LocationJson {
  id: string;
  name: string;
  landmarks: string[];
  lighting: Record<string, string>;
  visualCaption: string | null;
}
interface StyleJson {
  description: string;
  palette: string[];
  texture: string;
}
interface ContinuityJson {
  entries: { subject: string; state: string; fromShot: string; note: string }[];
}

/** Maximum reference images per panel call (ADR-0001: references dominate input cost). */
export const MAX_PANEL_REFS = 6;

export function panelPrompt(
  shot: ShotFile,
  bible: Map<string, unknown>,
  opts: {
    fixDelta?: string | null;
    continuityNote?: string | null;
    hasPrevious?: boolean;
    /** Every fix to make in this draw (a whole-picture redraw fixes all of them at once). */
    fixes?: string[];
    /** Why the version being replaced failed, so this draw does not repeat it. */
    failures?: string[];
    /** Lessons from earlier corrections in this project, for the subjects in this shot. */
    lessons?: string[];
  } = {},
): string {
  const style = bible.get("style") as StyleJson | undefined;
  const loc = bible.get(`locations/${shot.location}`) as LocationJson | undefined;
  const cast = shot.cast
    .map((id) => bible.get(`characters/${id}`) as CharacterFile | undefined)
    .filter((c): c is CharacterFile => Boolean(c));
  const continuity = (bible.get("continuity") as ContinuityJson | undefined)?.entries ?? [];

  const castLine = cast
    .map((c) =>
      c.kind === "extra"
        ? `a few ${c.name.toLowerCase()} matching the attached extras reference`
        : `${c.name} (${c.visualCaption ?? c.look}${c.signatureProps.length ? `; carries ${c.signatureProps.join(", ")}` : ""})`,
    )
    .join("; ");
  const faces = Object.entries(shot.faces)
    .map(([id, key]) => {
      const c = cast.find((x) => x.id === id);
      const e = c?.expressions[key];
      return c && e ? `${c.name}: ${e.label}, ${e.description}` : null;
    })
    .filter(Boolean);
  const relevant = continuity.filter(
    (e) =>
      cast.some((c) => e.subject.toLowerCase().includes(c.name.toLowerCase())) &&
      e.fromShot <= shot.id,
  );

  const lines = [
    `[STYLE] ${style ? `${style.description} Palette: ${style.palette.join(", ")}. ${style.texture}.` : "Warm hand-painted 2D animated film still."} Cinematic 16:9 storyboard panel. Match the attached style frame.`,
    `[LIGHT] ${shot.timeOfDay}${loc?.lighting[shot.timeOfDay] ? `: ${loc.lighting[shot.timeOfDay]}` : ""}`,
    `[PLACE] ${loc?.name ?? shot.location}, same layout as the attached place reference${loc?.landmarks.length ? `: ${loc.landmarks.join(", ")}` : ""}.`,
    cast.length
      ? `[CAST] Exactly these characters, matching their attached references exactly: ${castLine}.`
      : "[CAST] No characters in frame.",
    `[ACTION] ${shot.action}`,
    faces.length ? `[FACE] ${faces.join(" | ")}` : "",
    cast.length ? intensityLine(shot, { maxLevel: maxLevelFor(bible) }) : "",
    `[CAMERA] ${shot.framing}, ${shot.camera}${shot.angle ? `, ${shot.angle}` : ""}. ${framingRule(shot.framing)} Keep the main action inside the centre 16:9 safe area.`,
    relevant.length || opts.continuityNote || opts.hasPrevious
      ? `[CONTINUITY] ${[...relevant.map((e) => `${e.subject}: ${e.state}`), opts.continuityNote ?? "", opts.hasPrevious ? "Keep wardrobe, props and screen direction consistent with the attached earlier panel." : ""].filter(Boolean).join("; ")}`
      : "",
    opts.lessons?.length
      ? `[LEARNED] From earlier corrections in this project: ${opts.lessons.join("; ")}.`
      : "",
    `[NEVER] No text, letters, captions, speech bubbles or watermarks. No extra named characters. Do not change faces, hair or clothing from the references. No exaggerated grimaces, bared teeth or horror faces. ${storyRules(bible)}`,
    opts.failures?.length
      ? `[AVOID] The previous version failed review because: ${opts.failures.join("; ")}. Do not repeat these.`
      : "",
    opts.fixes?.length
      ? `[FIX] Make every one of these changes: ${opts.fixes.map((f, i) => `(${i + 1}) ${f}`).join(" ")}`
      : opts.fixDelta
        ? `[FIX] ${opts.fixDelta}`
        : "",
  ];
  return lines.filter(Boolean).join("\n");
}

/** The film's own story rules (hard and expression rules) as a prompt sentence. */
function storyRules(bible: Map<string, unknown>): string {
  const rules = (
    (bible.get("film") as { storyRules?: { rule: string; kind: string }[] } | undefined)
      ?.storyRules ?? []
  )
    .filter((r) => r.kind === "hard" || r.kind === "expression")
    .map((r) => r.rule.replace(/\.$/, ""));
  return rules.length
    ? `${rules.join(". ")}.`
    : "The wolf is natural, never monstrous; nobody is harmed.";
}

/** A story rule may allow peak emotion; otherwise a family film tops out at 4 of 5. */
export function maxLevelFor(bible: Map<string, unknown>): number {
  const rules =
    (bible.get("film") as { storyRules?: { rule: string }[] } | undefined)?.storyRules ?? [];
  return rules.some((r) => /peak emotion|full intensity|horror/i.test(r.rule)) ? 5 : 4;
}

/**
 * Reference slugs for a panel, in priority order: style frame, each character in the shot, the
 * place at the shot's time of day (environment if approved, else the location), then the mapped
 * expression face for a close-up. The caller appends an earlier approved panel if room remains.
 */
export function panelRefSlugs(shot: ShotFile, approved: Set<string>): string[] {
  const out: string[] = [];
  const add = (s: string) => {
    if (approved.has(s) && !out.includes(s) && out.length < MAX_PANEL_REFS) out.push(s);
  };
  add(STYLE_SLUG);
  for (const c of shot.cast) add(c);
  const env = `${shot.location}--${slugOf(shot.timeOfDay)}`;
  if (approved.has(env)) add(env);
  else add(shot.location);
  if (/close/i.test(shot.framing))
    for (const [c, key] of Object.entries(shot.faces)) add(`${c}--${key}`);
  return out;
}

/**
 * Prompt for changing an existing panel (a person's change or an automatic fix). Unlike
 * `panelPrompt`, it does not describe the scene again: re-describing it makes the model repaint
 * everything. It names the one change, lists what is already right, and repeats every earlier
 * fix so a redraw never undoes one (the panel's memory across versions).
 */
export function panelEditPrompt(
  shot: ShotFile,
  bible: Map<string, unknown>,
  opts: {
    change: string;
    /** Checks that passed on the version being edited, in plain words. */
    keep: string[];
    /** Changes made in earlier versions of this panel, oldest first. */
    history: string[];
    /** True when a mask limits the change to one area. */
    masked: boolean;
    /** Number of reference images after Image 1. */
    refCount: number;
    /** True when Image 1 is a close crop of the panel (a patch edit). */
    crop?: boolean;
    /** Why the version being edited failed, so the edit does not repeat it. */
    failures?: string[];
    /** Lessons from earlier corrections in this project. */
    lessons?: string[];
  },
): string {
  const cast = shot.cast
    .map((id) => bible.get(`characters/${id}`) as CharacterFile | undefined)
    .filter((c): c is CharacterFile => Boolean(c));
  const lines = [
    opts.crop
      ? "Edit Image 1, a close crop of a storyboard panel. Make only the change below. This is a careful touch-up, not a new drawing. The crop is pasted back into the panel, so its edges must stay exactly as they are."
      : "Edit Image 1, the current storyboard panel. Make only the change below. This is a careful touch-up, not a new drawing.",
    `[CHANGE] ${opts.change}`,
    opts.masked
      ? "[AREA] Only the transparent area of the mask may change. Every pixel outside it stays exactly as in Image 1. Blend the edge so the change is invisible."
      : "",
    "[KEEP] Everything the change does not need stays exactly as in Image 1: the composition and camera, every character's position, pose, face, hair and clothing, every prop, the background, the lighting, the colours and the painting style. Do not move, add, remove or redraw anything else.",
    opts.keep.length
      ? `[ALREADY RIGHT] These were checked and are correct. Do not alter them: ${opts.keep.join("; ")}.`
      : "",
    opts.history.length
      ? `[EARLIER FIXES] These were fixed in earlier versions and must stay fixed: ${opts.history.join("; ")}.`
      : "",
    opts.failures?.length ? `[WRONG NOW] ${opts.failures.join("; ")}.` : "",
    opts.lessons?.length
      ? `[LEARNED] From earlier corrections in this project: ${opts.lessons.join("; ")}.`
      : "",
    cast.length
      ? `[WHO] ${cast.map((c) => (c.kind === "extra" ? c.name.toLowerCase() : c.name)).join(", ")}. Keep each one exactly as drawn in Image 1.`
      : "",
    opts.refCount > 0
      ? `[REFERENCES] Images 2 to ${opts.refCount + 1} are character references only, to keep faces and clothing on model. Do not copy their pose, framing or background.`
      : "",
    "[NEVER] No text, letters, captions, speech bubbles, signatures or watermarks. No new characters. The wolf is natural, never monstrous; nobody is harmed.",
  ];
  return lines.filter(Boolean).join("\n");
}

/**
 * References for an edit: the cast and, for close-ups, their mapped faces. Fewer images than a
 * first draw, so the model copies Image 1 instead of re-composing from the references.
 */
export function panelEditRefSlugs(shot: ShotFile, approved: Set<string>): string[] {
  const out: string[] = [];
  const add = (s: string) => {
    if (approved.has(s) && !out.includes(s) && out.length < 4) out.push(s);
  };
  for (const c of shot.cast) add(c);
  if (/close/i.test(shot.framing))
    for (const [c, key] of Object.entries(shot.faces)) add(`${c}--${key}`);
  return out;
}
