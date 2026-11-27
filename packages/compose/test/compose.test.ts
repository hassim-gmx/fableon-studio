import { readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  areaMask,
  boardGrid,
  captionLine,
  composeBoard,
  imageSize,
  shortAction,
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
