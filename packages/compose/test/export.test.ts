import { describe, expect, it } from "vitest";
import {
  costPerShot,
  costPerShotCsv,
  type ShotInfo,
  shotsServed,
  usageLogCsv,
  type UsageRow,
} from "../src/report";
import { reviewNotesPdf } from "../src/review-pdf";
import { ZipWriter } from "../src/zip";

const shots: ShotInfo[] = [
  {
    code: "S01_SH01",
    cast: ["theo"],
    location: "hillside-pasture",
    faces: { theo: "bored" },
    timeOfDay: "morning",
  },
  {
    code: "S01_SH02",
    cast: ["theo", "mara"],
    location: "village-square",
    faces: {},
    timeOfDay: "morning",
  },
  {
    code: "S02_SH01",
    cast: ["ben"],
    location: "village-square",
    faces: {},
    timeOfDay: "afternoon",
  },
];

const row = (shotId: string, step: string, costMicros: number, attempt = 1): UsageRow => ({
  time: new Date("2026-11-28T10:00:00Z"),
  shotId,
  step,
  model: "gpt-image-2.6-sunburst",
  inputTokens: 100,
  outputTokens: 50,
  images: 1,
  gpuSeconds: 0,
  costMicros,
  attempt,
  cacheHit: false,
  lane: "live",
});

describe("zip writer", () => {
  it("writes a valid archive with stored images and deflated text", async () => {
    const parts: Buffer[] = [];
    const zip = new ZipWriter((c) => {
      parts.push(c);
      return Promise.resolve();
    });
    await zip.add("keyframes/S01_SH01.png", Buffer.from("PNGDATA"));
    await zip.add("manifest.json", Buffer.from(JSON.stringify({ a: "x".repeat(200) })));
    const size = await zip.finish();
    const buf = Buffer.concat(parts);
    expect(buf.length).toBe(size);
    expect(buf.readUInt32LE(0)).toBe(0x04034b50);
    const end = buf.subarray(buf.length - 22);
    expect(end.readUInt32LE(0)).toBe(0x06054b50);
    expect(end.readUInt16LE(10)).toBe(2);
    expect(buf.includes(Buffer.from("keyframes/S01_SH01.png"))).toBe(true);
  });
});

describe("review notes pdf", () => {
  it("renders a one-page PDF", async () => {
    const pdf = await reviewNotesPdf({
      filmTitle: "The Boy Who Cried Wolf",
      sceneNumber: 3,
      sceneName: "The real wolf",
      rows: [{ shotId: "S03_SH01", verdict: "APPROVE", note: "Theo on the wall at dusk." }],
      across: ["Theo is consistent in all panels."],
      result: "board approved.",
    });
    expect(pdf.subarray(0, 8).toString("latin1")).toBe("%PDF-1.4");
    expect(pdf.subarray(-6).toString("latin1")).toBe("%%EOF\n");
  });
});

describe("cost reports", () => {
  it("writes the usage log in the brief's exact columns", () => {
    const csv = usageLogCsv([row("S01_SH01", "keyframe", 74_000, 2)]);
    expect(csv.split("\n")[0]).toBe(
      "time,shot_id,step,model,input_tokens,output_tokens,images,gpu_seconds,cost_usd,note",
    );
    expect(csv.split("\n")[1]).toBe(
      "2026-11-28T10:00:00.000Z,S01_SH01,keyframe,gpt-image-2.6-sunburst,100,50,1,0,0.074000,attempt 2",
    );
  });

  it("allocates shared calls to the shots they serve", () => {
    expect(shotsServed("LIBRARY:theo", shots)).toEqual(["S01_SH01", "S01_SH02"]);
    expect(shotsServed("LIBRARY:village-square", shots)).toEqual(["S01_SH02", "S02_SH01"]);
    expect(shotsServed("LIBRARY:theo--bored", shots)).toEqual(["S01_SH01"]);
    expect(shotsServed("BOARD:S01", shots)).toEqual(["S01_SH01", "S01_SH02"]);
    expect(shotsServed("S02", shots)).toEqual(["S02_SH01"]);
    expect(shotsServed("PLAN", shots)).toHaveLength(3);
  });

  it("per-shot totals add up to the ledger to the micro-dollar", () => {
    const rows = [
      row("PLAN", "plan parse", 30_001),
      row("LIBRARY:theo", "library draft", 40_003),
      row("BOARD:S01", "storyboard review", 12_345),
      row("S01_SH01", "storyboard panel", 64_000),
      row("S01_SH01", "keyframe", 74_000),
      row("S01_SH01", "keyframe fix", 58_000, 2),
    ];
    const costs = costPerShot(rows, shots);
    const total = costs.reduce((n, c) => n + c.totalMicros, 0);
    expect(total).toBe(rows.reduce((n, r) => n + r.costMicros, 0));
    const sh1 = costs.find((c) => c.shotId === "S01_SH01");
    expect(sh1).toMatchObject({ keyframeMicros: 132_000, retries: 1 });
    expect(costPerShotCsv(costs).split("\n")[0]).toBe(
      "shot_id,storyboard_usd,keyframe_usd,shared_usd,retries,total_usd",
    );
  });
});
