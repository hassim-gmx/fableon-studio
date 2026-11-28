/** Caption text helpers. Pure: safe to import where sharp and fonts are not installed (the API). */

/** Short caption action from the planner's action text (first clause, about 48 characters). */
export function shortAction(action: string): string {
  const first = action.split(/[;:]/)[0]?.trim() ?? action;
  const clean = first.replace(/\.$/, "");
  if (clean.length <= 52) return clean;
  const cut = clean.slice(0, 50);
  return `${cut.slice(0, cut.lastIndexOf(" "))}…`;
}

/** Caption second line: SPEAKER: “line”, or (No dialogue. {sound}.) as in the sample board. */
export function captionLine(
  dialogue: { speaker: string; line: string } | null,
  sound: string,
): string {
  if (dialogue) return `${dialogue.speaker.toUpperCase()}: “${dialogue.line}”`;
  const s = sound.trim().replace(/\.$/, "");
  return `(No dialogue. ${s ? s.charAt(0).toUpperCase() + s.slice(1) : "Silence"}.)`;
}

// --- Animatic timing and subtitles (KICKOFF 2.4 step 11) ----------------------------------------

export interface TimedShot {
  code: string;
  seconds: number;
  dialogue: { speaker: string; line: string } | null;
  sound: string;
}

export interface TimelineShot extends TimedShot {
  /** Seconds from the start of what is playing (the film or one scene). */
  start: number;
  end: number;
  /** Subtitle text: "THEO: line", or the sound cue in brackets when nobody speaks. */
  subtitle: string;
}

/** Shot timing at the planner's durations, in shot order. */
export function timeline(shots: TimedShot[]): TimelineShot[] {
  let t = 0;
  return shots.map((s) => {
    const start = t;
    t += s.seconds;
    return { ...s, start, end: t, subtitle: subtitleText(s) };
  });
}

export function subtitleText(s: {
  dialogue: { speaker: string; line: string } | null;
  sound: string;
}): string {
  if (s.dialogue)
    return `${s.dialogue.speaker.toUpperCase()}: ${s.dialogue.line.replace(/^[“"]|[”"]$/g, "")}`;
  const sound = s.sound.trim().replace(/\.$/, "");
  return sound ? `[${sound.charAt(0).toUpperCase()}${sound.slice(1)}]` : "";
}

const stamp = (sec: number): string => {
  const ms = Math.round(sec * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const r = ms % 1000;
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)},${p(r, 3)}`;
};

/** One scene's subtitles as SRT, timed from the start of that scene. */
export function sceneSrt(shots: TimedShot[]): string {
  return timeline(shots)
    .filter((s) => s.subtitle)
    .map((s, i) => `${i + 1}\n${stamp(s.start)} --> ${stamp(s.end)}\n${s.subtitle}\n`)
    .join("\n");
}

/** "0:50" style time for the player and comments. */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
