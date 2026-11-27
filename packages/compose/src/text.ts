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
