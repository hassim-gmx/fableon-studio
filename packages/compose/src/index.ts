import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Resvg } from "@resvg/resvg-js";
import satori from "satori";
import sharp from "sharp";

/**
 * Code-composed outputs (KICKOFF 2.6, 6.3): storyboard boards with typeset captions, and masks for
 * area edits. Text never comes from the image model; it is laid out here, so a board recomposes
 * at zero model cost whenever one panel changes.
 */

const require = createRequire(import.meta.url);
const font = (file: string): Buffer =>
  readFileSync(require.resolve(`@fontsource/instrument-sans/files/${file}`));

let fonts:
  { name: string; data: Buffer; weight: 400 | 600 | 700; style: "normal" | "italic" }[] | null =
  null;
function loadFonts() {
  fonts ??= [
    {
      name: "Instrument Sans",
      data: font("instrument-sans-latin-400-normal.woff"),
      weight: 400,
      style: "normal",
    },
    {
      name: "Instrument Sans",
      data: font("instrument-sans-latin-400-italic.woff"),
      weight: 400,
      style: "italic",
    },
    {
      name: "Instrument Sans",
      data: font("instrument-sans-latin-700-normal.woff"),
      weight: 700,
      style: "normal",
    },
  ];
  return fonts;
}

/** Grid by panel count (6.3): 4 = 2x2, 6 = 3x2, 7 to 9 = 3x3, 10 = 4x3. */
export function boardGrid(count: number): { cols: number; rows: number } {
  if (count <= 1) return { cols: 1, rows: 1 };
  if (count <= 2) return { cols: 2, rows: 1 };
  if (count <= 4) return { cols: 2, rows: 2 };
  if (count <= 6) return { cols: 3, rows: 2 };
  if (count <= 9) return { cols: 3, rows: 3 };
  if (count <= 12) return { cols: 4, rows: 3 };
  return { cols: 4, rows: Math.ceil(count / 4) };
}

export interface BoardPanel {
  image: Buffer;
  shotId: string;
  framing: string;
  action: string;
  /** "THEO: “Nothing ever happens up here.”" or "(No dialogue. A twig snaps.)" */
  line: string;
}

export interface BoardInput {
  filmTitle: string;
  sceneNumber: number;
  sceneName: string;
  panels: BoardPanel[];
  panelWidth?: number;
}

const PAD = 28;
const GAP = 22;
const TITLE_H = 88;
const CAPTION_H = 64;
const INK = "#2A2724";
const PAPER = "#F6EFE6";

/** Compose a storyboard board PNG like the brief's sample (no status chips in the export). */
export async function composeBoard(
  input: BoardInput,
): Promise<{ png: Buffer; width: number; height: number; layout: string }> {
  const pw = input.panelWidth ?? 640;
  const ph = Math.round((pw * 9) / 16);
  const { cols, rows } = boardGrid(input.panels.length);
  const width = PAD * 2 + cols * pw + (cols - 1) * GAP;
  const cellH = ph + CAPTION_H;
  const height = TITLE_H + rows * cellH + (rows - 1) * GAP + PAD;
  const title = `${input.filmTitle.toUpperCase()}   ·   SCENE ${input.sceneNumber}   ·   ${input.sceneName.toUpperCase()}`;

  const cells = input.panels.map((p, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    return { p, x: PAD + col * (pw + GAP), y: TITLE_H + row * (cellH + GAP) };
  });

  // Text layer: title and captions, typeset with satori and rasterised with resvg.
  const node = {
    type: "div",
    props: {
      style: {
        width,
        height,
        display: "flex",
        position: "relative",
        background: PAPER,
        fontFamily: "Instrument Sans",
        color: INK,
      },
      children: [
        {
          type: "div",
          props: {
            style: {
              position: "absolute",
              left: 0,
              top: 0,
              width,
              height: TITLE_H,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 26,
              fontWeight: 700,
              letterSpacing: 2,
            },
            children: title,
          },
        },
        ...cells.map(({ p, x, y }) => ({
          type: "div",
          props: {
            style: {
              position: "absolute",
              left: x,
              top: y + ph + 8,
              width: pw,
              display: "flex",
              flexDirection: "column",
              fontSize: 17,
              lineHeight: 1.35,
            },
            children: [
              {
                type: "div",
                props: {
                  style: {
                    display: "flex",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  },
                  children: [
                    {
                      type: "span",
                      props: { style: { fontWeight: 700, marginRight: 8 }, children: p.shotId },
                    },
                    { type: "span", props: { children: `${p.framing} · ${p.action}` } },
                  ],
                },
              },
              {
                type: "div",
                props: {
                  style: {
                    fontStyle: "italic",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  },
                  children: p.line,
                },
              },
            ],
          },
        })),
      ],
    },
  };
  const svg = await satori(node as never, { width, height, fonts: loadFonts() });
  const base = new Resvg(svg, { fitTo: { mode: "width", value: width } }).render().asPng();

  const tiles = await Promise.all(
    cells.map(async ({ p, x, y }) => ({
      input: await sharp(p.image)
        .resize(pw, ph, { fit: "cover", position: "centre" })
        .png()
        .toBuffer(),
      left: x,
      top: y,
    })),
  );
  const borders = cells.map(({ x, y }) => ({
    input: Buffer.from(
      `<svg width="${pw}" height="${ph}"><rect x="0.75" y="0.75" width="${pw - 1.5}" height="${ph - 1.5}" fill="none" stroke="${INK}" stroke-width="1.5"/></svg>`,
    ),
    left: x,
    top: y,
  }));
  const png = await sharp(base)
    .composite([...tiles, ...borders])
    .png({ compressionLevel: 9 })
    .toBuffer();
  return { png, width, height, layout: `${cols}x${rows}` };
}

/**
 * Mask for an area edit: same size as the image, opaque everywhere except the selected rectangle,
 * which is transparent (the part the model may redraw). Area values are fractions of 0 to 100.
 */
export async function areaMask(
  width: number,
  height: number,
  area: { x: number; y: number; w: number; h: number },
): Promise<Buffer> {
  const clamp = (v: number) => Math.max(0, Math.min(100, v));
  const left = Math.round((clamp(area.x) / 100) * width);
  const top = Math.round((clamp(area.y) / 100) * height);
  const w = Math.max(1, Math.min(width - left, Math.round((clamp(area.w) / 100) * width)));
  const h = Math.max(1, Math.min(height - top, Math.round((clamp(area.h) / 100) * height)));
  // dest-out erases the base wherever the overlay is opaque, leaving the hole transparent.
  const hole = await sharp({
    create: { width: w, height: h, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } },
  })
    .png()
    .toBuffer();
  return sharp({
    create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } },
  })
    .composite([{ input: hole, left, top, blend: "dest-out" }])
    .png()
    .toBuffer();
}

export async function imageSize(png: Buffer): Promise<{ width: number; height: number }> {
  const m = await sharp(png).metadata();
  return { width: m.width, height: m.height };
}

export {
  captionLine,
  clock,
  sceneSrt,
  shortAction,
  subtitleText,
  timeline,
  type TimedShot,
  type TimelineShot,
} from "./text";
export { type Area as PatchArea, type Box, patchApply, patchBox, patchInput } from "./patch";
