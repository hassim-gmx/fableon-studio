/**
 * Concrete composition rules for shot sizes. "Medium" or "close-up" alone is read loosely by image
 * models (framing was the most failed review check), so prompts state what the frame must contain.
 */
const RULES: [RegExp, string][] = [
  [
    /extreme close|ecu|insert/i,
    "Extreme close-up: one detail (eyes, a hand, an object) fills the frame; no full face edges.",
  ],
  [
    /medium[- ]close|mcu/i,
    "Medium close-up: head and shoulders, the face about half the frame height, eyes on the upper third line.",
  ],
  [
    /close/i,
    "Close-up: the face fills most of the frame from chin to the top of the head; shoulders barely visible; eyes on the upper third line.",
  ],
  [
    /medium[- ]wide|mws|cowboy/i,
    "Medium-wide: characters from the knees up, with the setting clearly around them.",
  ],
  [
    /medium|mid shot|ms\b/i,
    "Medium: characters from the waist up, about half the frame height, with some setting behind.",
  ],
  [
    /extreme wide|establishing|ews/i,
    "Extreme wide: the place dominates; characters are small, under a fifth of the frame height.",
  ],
  [
    /wide|long shot|ws\b|full/i,
    "Wide: characters seen head to toe, about a third of the frame height, the whole place readable.",
  ],
];

export function framingRule(framing: string): string {
  return (
    RULES.find(([re]) => re.test(framing))?.[1] ??
    `${framing}: keep the main subject clearly framed as the planner describes.`
  );
}
