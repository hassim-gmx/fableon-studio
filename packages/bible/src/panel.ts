import type { CharacterFile, ShotFile } from "./bible";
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
  opts: { fixDelta?: string | null; continuityNote?: string | null; hasPrevious?: boolean } = {},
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
    `[CAMERA] ${shot.framing}, ${shot.camera}${shot.angle ? `, ${shot.angle}` : ""}; keep the main action inside the centre 16:9 safe area.`,
    relevant.length || opts.continuityNote || opts.hasPrevious
      ? `[CONTINUITY] ${[...relevant.map((e) => `${e.subject}: ${e.state}`), opts.continuityNote ?? "", opts.hasPrevious ? "Keep wardrobe, props and screen direction consistent with the attached earlier panel." : ""].filter(Boolean).join("; ")}`
      : "",
    "[NEVER] No text, letters, captions, speech bubbles or watermarks. No extra named characters. Do not change faces, hair or clothing from the references. The wolf is natural, never monstrous; nobody is harmed.",
    opts.fixDelta ? `[FIX] ${opts.fixDelta}` : "",
  ];
  return lines.filter(Boolean).join("\n");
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
