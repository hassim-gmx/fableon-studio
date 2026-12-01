import { readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  areaMask,
  boardGrid,
  captionLine,
  composeBoard,
  imageSize,
  patchApply,
  PATCH_MAX_RATIO,
  PATCH_MIN_PIXELS,
  patchBox,
  patchInput,
  clock,
  sceneSrt,
  shortAction,
  timeline,
} from "../src/index";

describe("board layout (KICKOFF 6.3)", () => {
  it.each([
    [4, "2x2"],
    [6, "3x2"],
    [7, "3x3"],
    [9, "3x3"],
    [10, "4x3"],
  ])("%i panels use %s", (n, grid) => {
    const g = boardGrid(n);
    expect(`${g.cols}x${g.rows}`).toBe(grid);
  });

  it("composes a 6-panel board with captions, no model involved", async () => {
    const img = await readFile(
      new URL("../../../docs/brief/sample-output/keyframes/S03_SH03.png", import.meta.url),
    );
    const panels = Array.from({ length: 6 }, (_, i) => ({
      image: img,
      shotId: `S03_SH0${i + 1}`,
      framing: "Wide",
      action: shortAction(
        "Dusk. Theo slumps on the wall, chin in hand; long shadows, the oak and village behind.",
      ),
      line:
        i % 2
          ? captionLine(null, "a twig snaps")
          : captionLine({ speaker: "Theo", line: "Nothing ever happens up here." }, ""),
    }));
    const board = await composeBoard({
      filmTitle: "The Boy Who Cried Wolf",
      sceneNumber: 3,
      sceneName: "The real wolf",
      panels,
    });
    expect(board.layout).toBe("3x2");
    expect(await imageSize(board.png)).toEqual({ width: board.width, height: board.height });
    if (process.env.WRITE_BOARD) await writeFile(process.env.WRITE_BOARD, board.png);
  });
});

describe("captions", () => {
  it("matches the sample caption style", () => {
    expect(captionLine({ speaker: "Ben", line: "Not again. Back to work." }, "")).toBe(
      "BEN: “Not again. Back to work.”",
    );
    expect(captionLine(null, "A twig snaps")).toBe("(No dialogue. A twig snaps.)");
    expect(
      shortAction("A lean grey wolf slips out of the forest; Theo freezes, crook in hand."),
    ).toBe("A lean grey wolf slips out of the forest");
  });
});

describe("area mask", () => {
  it("is transparent only inside the selected area", async () => {
    const mask = await areaMask(160, 90, { x: 50, y: 50, w: 25, h: 50 });
    const { data, info } = await sharp(mask).raw().toBuffer({ resolveWithObject: true });
    const alpha = (x: number, y: number) => data[(y * info.width + x) * info.channels + 3];
    expect(info.width).toBe(160);
    expect(alpha(10, 10)).toBe(255);
    expect(alpha(100, 60)).toBe(0);
  });
});

describe("patch edits (change one area, keep every other pixel)", () => {
  it("crops around the area with context, at an edit size divisible by 16", () => {
    const { box, editWidth, editHeight } = patchBox(1536, 864, { x: 40, y: 20, w: 10, h: 15 });
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.left + box.width).toBeLessThanOrEqual(1536);
    expect(box.top + box.height).toBeLessThanOrEqual(864);
    expect(editWidth % 16).toBe(0);
    expect(editHeight % 16).toBe(0);
    expect(Math.max(editWidth, editHeight)).toBeGreaterThanOrEqual(1024);
    expect(editWidth * editHeight).toBeGreaterThanOrEqual(PATCH_MIN_PIXELS);
  });

  // Areas like the live ones the image API refused as below its pixel budget (1024x448/560/576).
  it.each([
    [{ x: 37, y: 5, w: 34, h: 74 }],
    [{ x: 36, y: 32, w: 46, h: 63 }],
    [{ x: 10, y: 40, w: 80, h: 12 }],
    [{ x: 0, y: 0, w: 100, h: 100 }],
    [{ x: 41.6, y: 7.9, w: 14, h: 26.4 }],
    [{ x: 45, y: 0, w: 3, h: 100 }],
  ])("edits %o at no fewer pixels than the budget, within 3:1", (area) => {
    const { box, editWidth, editHeight } = patchBox(1536, 864, area);
    expect(editWidth * editHeight).toBeGreaterThanOrEqual(PATCH_MIN_PIXELS);
    expect(editWidth % 16).toBe(0);
    expect(editHeight % 16).toBe(0);
    expect(Math.max(editWidth, editHeight) / Math.min(editWidth, editHeight)).toBeLessThanOrEqual(
      PATCH_MAX_RATIO + 0.05,
    );
    expect(Math.max(box.width, box.height) / Math.min(box.width, box.height)).toBeLessThanOrEqual(
      PATCH_MAX_RATIO + 0.01,
    );
    expect(box.left + box.width).toBeLessThanOrEqual(1536);
    expect(box.top + box.height).toBeLessThanOrEqual(864);
  });

  it("pastes back only the area: pixels outside it are untouched", async () => {
    const solid = (r: number, g: number, b: number, w = 400, h = 200) =>
      sharp({ create: { width: w, height: h, channels: 3, background: { r, g, b } } })
        .png()
        .toBuffer();
    const original = await solid(10, 120, 10);
    const area = { x: 40, y: 40, w: 20, h: 20 };
    const { crop, mask, box, size } = await patchInput(original, area);
    expect((await sharp(crop).metadata()).width).toBe(Number(size.split("x")[0]));
    expect((await sharp(mask).metadata()).hasAlpha).toBe(true);
    const [ew, eh] = size.split("x").map(Number);
    const edited = await solid(250, 0, 0, ew, eh);
    const out = await patchApply(original, edited, box, area);
    const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
    const px = (x: number, y: number) => {
      const i = (y * info.width + x) * info.channels;
      return [data[i], data[i + 1], data[i + 2]];
    };
    expect(px(200, 100)).toEqual([250, 0, 0]); // centre of the area: edited
    expect(px(5, 5)).toEqual([10, 120, 10]); // far outside: original
    expect(px(395, 195)).toEqual([10, 120, 10]);
  });
});

describe("animatic timing and subtitles (sample S03)", () => {
  const S03 = [
    {
      code: "S03_SH01",
      seconds: 5,
      dialogue: { speaker: "Theo", line: "Nothing ever happens up here." },
      sound: "Evening crickets",
    },
    { code: "S03_SH02", seconds: 4, dialogue: null, sound: "A twig snaps" },
    {
      code: "S03_SH03",
      seconds: 4,
      dialogue: { speaker: "Theo", line: "Wolf! Please, this time it's real!" },
      sound: "Echo, wind",
    },
    {
      code: "S03_SH04",
      seconds: 4,
      dialogue: { speaker: "Ben", line: "Not again. Back to work." },
      sound: "Hammer on anvil",
    },
    {
      code: "S03_SH05",
      seconds: 5,
      dialogue: { speaker: "Theo", line: "Help! Somebody, help!" },
      sound: "Bleating, running",
    },
    {
      code: "S03_SH06",
      seconds: 6,
      dialogue: { speaker: "Mara", line: "Nobody believes a liar, even when he tells the truth." },
      sound: "Crickets",
    },
  ];

  it("plays each shot for its planned duration (S03 is 28 s)", () => {
    const t = timeline(S03);
    expect(t.map((s) => [s.start, s.end])).toEqual([
      [0, 5],
      [5, 9],
      [9, 13],
      [13, 17],
      [17, 22],
      [22, 28],
    ]);
  });

  it("writes S03.srt with speakers, and the sound cue in brackets when nobody speaks", () => {
    const srt = sceneSrt(S03);
    expect(
      srt.startsWith("1\n00:00:00,000 --> 00:00:05,000\nTHEO: Nothing ever happens up here.\n"),
    ).toBe(true);
    expect(srt).toContain("2\n00:00:05,000 --> 00:00:09,000\n[A twig snaps]\n");
    expect(srt).toContain(
      "6\n00:00:22,000 --> 00:00:28,000\nMARA: Nobody believes a liar, even when he tells the truth.\n",
    );
    expect(clock(50)).toBe("0:50");
  });
});
