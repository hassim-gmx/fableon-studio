import type { ShotFile } from "./bible";

/**
 * Emotion strength (1 to 5) for a shot, worked out in code from the planner's own words: the
 * emotion and the delivery note. Image models push named emotions to the maximum ("scared" comes
 * out as terror), so every prompt and review states the strength the planner actually describes.
 * A value written into the shot's Bible file (emotionIntensity) always wins.
 */

export interface Intensity {
  level: 1 | 2 | 3 | 4 | 5;
  /** Theatrical: the character is pretending (fake panic, mock alarm): big shape, amused eyes. */
  theatrical: boolean;
  /** How the strength was decided, for the Bible and the review. */
  reason: string;
}

/**
 * Base strength by emotion word, strongest first. Unknown words sit at 2 (subtle), never higher.
 * Low-energy feelings (bored, calm, tired) start at 1: their look is a relaxed face.
 */
const BASE: [RegExp, number][] = [
  [/\b(terror|horror|agony|hysteri)/i, 5],
  [/\b(panic|desperat|fear|afraid|scared|frighten|alarm|anguish|grief|sobbing)/i, 4],
  [
    /\b(anger|angry|furious|rage|dread|shock|distress|crying|tears|urgent|delight|joy|excite|laugh)/i,
    3,
  ],
  [
    /\b(sad|regret|worr|nervous|disbelief|doubt|annoy|irritat|frustrat|surprise|skeptic|disappoint|cold|mischiev|playful|smug|amused|curious|proud|happy|relief|comfort|gentle|content)/i,
    2,
  ],
  [/\b(bored|calm|tired|weary|flat|neutral|sleepy)/i, 1],
];

const SOFTER =
  /\b(mutter|soft|gentle|quiet|flat|sigh|whisper|tired|weary|dismissive|restrained|under (his|her) breath)/i;
const STRONGER = /\b(shout|scream|yell|breaking|voice cracking|sobbing|breathless|desperate|wail)/i;
const PRETEND =
  /\b(fake|over-acted|overacted|pretend|pretending|mock|mocking|teasing|crying wolf)\b/i;

/** The most a gentle family film allows, unless a story rule asks for more. */
export const MAX_LEVEL_FAMILY = 4;

/** The parts of a shot the strength is worked out from. */
export interface EmotionSource {
  emotion: string;
  dialogue: { delivery: string } | null;
  emotionIntensity?: { level: number; note: string | null } | undefined;
}

export function emotionIntensity(shot: EmotionSource, opts: { maxLevel?: number } = {}): Intensity {
  const set = shot.emotionIntensity;
  const text = `${shot.emotion} ${shot.dialogue?.delivery ?? ""}`;
  const theatrical = PRETEND.test(text);
  if (set && set.level >= 1 && set.level <= 5)
    return {
      level: set.level as Intensity["level"],
      theatrical,
      reason: set.note ?? "Set in the Bible",
    };
  const base = BASE.find(([re]) => re.test(shot.emotion))?.[1] ?? 2;
  let level = base;
  const notes = [`"${shot.emotion}"`];
  const delivery = shot.dialogue?.delivery ?? "";
  if (SOFTER.test(delivery)) {
    // Softer delivery lowers the strength, but a real feeling never drops to "barely there".
    level = Math.max(base <= 1 ? 1 : 2, level - 1);
    notes.push(`softened by "${delivery}"`);
  } else if (STRONGER.test(delivery)) {
    level += 1;
    notes.push(`raised by "${delivery}"`);
  }
  if (theatrical) {
    // Pretending: a big, clear shape on the outside (3), but nobody is truly afraid.
    level = 3;
    notes.push("pretending, so theatrical rather than real");
  }
  const max = opts.maxLevel ?? MAX_LEVEL_FAMILY;
  level = Math.max(1, Math.min(max, level));
  return { level: level as Intensity["level"], theatrical, reason: notes.join(", ") };
}

/** What each strength looks like on a face, in the language image models follow. */
export const LEVEL_LOOK: Record<Intensity["level"], string> = {
  1: "barely there: a relaxed face with only a hint of the feeling in the eyes",
  2: "subtle: a small change in the brows or mouth, lips mostly closed, no teeth showing",
  3: "clear but natural: easy to read, the mouth may open a little, brows clearly moved",
  4: "strong but still storybook: plainly visible on the face and body, no grimace, no bared teeth, no screaming mouth",
  5: "the strongest the style allows, still never frightening for children",
};

export const LEVEL_WORD: Record<Intensity["level"], string> = {
  1: "barely there",
  2: "subtle",
  3: "clear",
  4: "strong",
  5: "peak",
};

/** One prompt line that sets the strength for every face in the shot. */
export function intensityLine(shot: ShotFile, opts: { maxLevel?: number } = {}): string {
  const i = emotionIntensity(shot, opts);
  return `[STRENGTH] ${shot.emotion} at ${i.level} of 5, ${LEVEL_LOOK[i.level]}.${i.theatrical ? " The character is pretending: a big theatrical expression with amused, sparkling eyes, not real fear." : ""} Match this strength exactly; do not exaggerate. Any attached face reference shows the shape of the expression, not its strength.`;
}
