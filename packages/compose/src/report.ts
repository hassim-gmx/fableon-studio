/**
 * Reports for the export (KICKOFF 6.5): the usage log in the brief's exact columns, and cost per
 * shot with shared calls allocated to the shots they serve. Pure: no images, safe in the API.
 * Money is summed in micro-dollars so the per-shot total equals the ledger to the cent.
 */

export interface UsageRow {
  time: Date;
  shotId: string;
  step: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  images: number;
  gpuSeconds: number;
  costMicros: number;
  attempt: number;
  cacheHit: boolean;
  lane: string;
}

export interface ShotInfo {
  code: string;
  cast: string[];
  location: string;
  /** Expression keys per character for this shot (faces). */
  faces: Record<string, string>;
  timeOfDay: string;
}

const csvCell = (v: string | number): string => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const usd = (micros: number) => (micros / 1_000_000).toFixed(6);

export const USAGE_COLUMNS = [
  "time",
  "shot_id",
  "step",
  "model",
  "input_tokens",
  "output_tokens",
  "images",
  "gpu_seconds",
  "cost_usd",
  "note",
] as const;

/** usage-log.csv in the brief's columns, one row per model call. */
export function usageLogCsv(rows: UsageRow[]): string {
  const lines = [USAGE_COLUMNS.join(",")];
  for (const r of [...rows].sort((a, b) => a.time.getTime() - b.time.getTime())) {
    const note = [
      r.cacheHit ? "cache hit (no charge)" : "",
      r.attempt > 1 ? `attempt ${r.attempt}` : "",
      r.lane !== "live" ? `${r.lane} lane` : "",
    ]
      .filter(Boolean)
      .join("; ");
    lines.push(
      [
        r.time.toISOString(),
        r.shotId,
        r.step,
        r.model,
        r.inputTokens,
        r.outputTokens,
        r.images,
        r.gpuSeconds,
        usd(r.costMicros),
        note,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}

export interface ShotCost {
  shotId: string;
  storyboardMicros: number;
  keyframeMicros: number;
  sharedMicros: number;
  retries: number;
  totalMicros: number;
}

const isKeyframeStep = (step: string) => step.startsWith("keyframe");

/** Which shots a usage tag serves, for allocating shared calls. */
export function shotsServed(tag: string, shots: ShotInfo[]): string[] {
  const all = shots.map((s) => s.code);
  if (/^S\d{2}_SH\d{2}$/.test(tag)) return all.includes(tag) ? [tag] : all;
  const scene = /^(?:BOARD:)?(S\d{2})$/.exec(tag)?.[1];
  if (scene) {
    const mine = all.filter((c) => c.startsWith(`${scene}_`));
    return mine.length ? mine : all;
  }
  const slug = /^LIBRARY:(.+)$/.exec(tag)?.[1];
  if (slug) {
    const [base = "", variant] = slug.split("--");
    const isCharacter = shots.some((s) => s.cast.includes(base));
    let mine: string[];
    if (variant && isCharacter) {
      // Expression face (theo--bored): the shots that use that face, else every shot of theo.
      mine = shots.filter((s) => s.faces[base] === variant).map((s) => s.code);
      if (mine.length === 0) mine = shots.filter((s) => s.cast.includes(base)).map((s) => s.code);
    } else {
      // Character, location, or environment (hillside-pasture--dusk): where it appears.
      mine = shots.filter((s) => s.cast.includes(base) || s.location === base).map((s) => s.code);
    }
    return mine.length ? mine : all;
  }
  return all; // PLAN, STYLE and anything project-wide.
}

/** cost-per-shot.csv rows: every micro-dollar of the ledger lands on exactly one shot. */
export function costPerShot(rows: UsageRow[], shots: ShotInfo[]): ShotCost[] {
  const out = new Map<string, ShotCost>(
    shots.map((s) => [
      s.code,
      {
        shotId: s.code,
        storyboardMicros: 0,
        keyframeMicros: 0,
        sharedMicros: 0,
        retries: 0,
        totalMicros: 0,
      },
    ]),
  );
  for (const r of rows) {
    const served = shotsServed(r.shotId, shots);
    if (served.length === 0) continue;
    const direct = /^S\d{2}_SH\d{2}$/.test(r.shotId) || /^(BOARD:)?S\d{2}$/.test(r.shotId);
    const kind: "storyboardMicros" | "keyframeMicros" | "sharedMicros" = !direct
      ? "sharedMicros"
      : isKeyframeStep(r.step)
        ? "keyframeMicros"
        : "storyboardMicros";
    // Split evenly; the remainder goes to the first shots so nothing is lost to rounding.
    const each = Math.floor(r.costMicros / served.length);
    let rest = r.costMicros - each * served.length;
    for (const code of served) {
      const c = out.get(code);
      if (!c) continue;
      const share = each + (rest > 0 ? 1 : 0);
      if (rest > 0) rest--;
      c[kind] += share;
      c.totalMicros += share;
    }
    if (r.attempt > 1 && /^S\d{2}_SH\d{2}$/.test(r.shotId)) {
      const c = out.get(r.shotId);
      if (c) c.retries++;
    }
  }
  return [...out.values()];
}

export function costPerShotCsv(costs: ShotCost[]): string {
  const lines = ["shot_id,storyboard_usd,keyframe_usd,shared_usd,retries,total_usd"];
  for (const c of costs)
    lines.push(
      [
        c.shotId,
        usd(c.storyboardMicros),
        usd(c.keyframeMicros),
        usd(c.sharedMicros),
        c.retries,
        usd(c.totalMicros),
      ]
        .map(csvCell)
        .join(","),
    );
  return `${lines.join("\n")}\n`;
}
