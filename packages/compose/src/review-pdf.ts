import { deflateSync } from "node:zlib";
import { Resvg } from "@resvg/resvg-js";
import satori from "satori";
import sharp from "sharp";
import { loadFonts } from "./fonts";

/**
 * Storyboard review notes as a one-page PDF, laid out like the brief's sample
 * (S03_storyboard_review.pdf): a row per panel with verdict and notes, then notes across the board
 * and the result. The page is typeset in code and embedded as an image in a minimal PDF, so no
 * PDF library is needed. The same text ships in review-notes.json for search and reuse.
 */

export interface ReviewNotesInput {
  filmTitle: string;
  sceneNumber: number;
  sceneName: string;
  rows: { shotId: string; verdict: string; note: string }[];
  across: string[];
  result: string;
}

const W = 1240; // A4 at 150 dpi
/** Text width inside the page margins: explicit, so every line wraps instead of running off. */
const CW = W - 180;
const H = 1754;
const INK = "#2A2724";
const MUTED = "#6B645C";

export async function reviewNotesPdf(input: ReviewNotesInput): Promise<Buffer> {
  const label = (t: string) => ({
    type: "div",
    props: {
      style: { fontSize: 18, letterSpacing: 4, color: MUTED, fontWeight: 700 },
      children: t,
    },
  });
  const node = {
    type: "div",
    props: {
      style: {
        width: W,
        height: H,
        display: "flex",
        flexDirection: "column",
        padding: 90,
        background: "#FFFFFF",
        color: INK,
        fontFamily: "Instrument Sans",
        fontSize: 22,
        lineHeight: 1.45,
      },
      children: [
        label(`${input.filmTitle.toUpperCase()}  ·  AI REVIEW`),
        {
          type: "div",
          props: {
            style: { fontSize: 44, fontWeight: 700, marginTop: 14 },
            children: `Storyboard review: Scene ${input.sceneNumber}`,
          },
        },
        {
          type: "div",
          props: {
            style: { color: MUTED, marginTop: 8, width: CW },
            children: `${input.sceneName}. Notes from the vision review, checked panel by panel against the Shot Planner and the library references.`,
          },
        },
        {
          type: "div",
          props: {
            style: {
              display: "flex",
              marginTop: 44,
              width: CW,
              paddingBottom: 10,
              borderBottom: `2px solid ${INK}`,
            },
            children: [
              {
                type: "div",
                props: { style: { width: 190, display: "flex" }, children: [label("PANEL")] },
              },
              {
                type: "div",
                props: { style: { width: 220, display: "flex" }, children: [label("VERDICT")] },
              },
              {
                type: "div",
                props: { style: { flex: 1, display: "flex" }, children: [label("NOTES")] },
              },
            ],
          },
        },
        ...input.rows.map((r) => ({
          type: "div",
          props: {
            style: {
              display: "flex",
              padding: "16px 0",
              borderBottom: "1px solid #E4DED6",
              width: CW,
            },
            children: [
              {
                type: "div",
                props: { style: { width: 190, fontWeight: 700 }, children: r.shotId },
              },
              {
                type: "div",
                props: {
                  style: {
                    width: 220,
                    fontWeight: 700,
                    color: r.verdict === "APPROVE" ? "#3E7F4B" : "#9A6A12",
                  },
                  children: r.verdict,
                },
              },
              {
                type: "div",
                props: { style: { width: CW - 410 }, children: r.note || "No notes." },
              },
            ],
          },
        })),
        {
          type: "div",
          props: {
            style: { fontSize: 28, fontWeight: 700, marginTop: 44 },
            children: "Across the board",
          },
        },
        ...input.across.map((t) => ({
          type: "div",
          props: { style: { marginTop: 8, width: CW }, children: `·  ${t}` },
        })),
        {
          type: "div",
          props: {
            style: { marginTop: 28, fontWeight: 700, width: CW },
            children: `Result: ${input.result}`,
          },
        },
      ],
    },
  };
  const svg = await satori(node as never, { width: W, height: H, fonts: loadFonts() });
  const png = new Resvg(svg, { fitTo: { mode: "width", value: W } }).render().asPng();
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return imagePdf(
    deflateSync(data),
    info.width,
    info.height,
    `Storyboard review: Scene ${input.sceneNumber}`,
  );
}

/** A one-page A4 PDF showing one Flate-compressed RGB image across the page. */
function imagePdf(pixels: Buffer, w: number, h: number, title: string): Buffer {
  const chunks: Buffer[] = [];
  const offsets: number[] = [];
  let size = 0;
  const push = (b: Buffer | string) => {
    const buf = typeof b === "string" ? Buffer.from(b, "latin1") : b;
    chunks.push(buf);
    size += buf.length;
  };
  const obj = (n: number, body: () => void) => {
    offsets[n] = size;
    push(`${n} 0 obj\n`);
    body();
    push("\nendobj\n");
  };
  const safeTitle = title.replace(/[()\\]/g, "");
  const content = "q 595.28 0 0 841.89 0 0 cm /Im0 Do Q";
  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  obj(1, () => push("<< /Type /Catalog /Pages 2 0 R >>"));
  obj(2, () => push("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"));
  obj(3, () =>
    push(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>",
    ),
  );
  obj(4, () => {
    push(
      `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${pixels.length} >>\nstream\n`,
    );
    push(pixels);
    push("\nendstream");
  });
  obj(5, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
  obj(6, () => push(`<< /Title (${safeTitle}) /Producer (StoryForge) >>`));
  const xref = size;
  push(`xref\n0 7\n0000000000 65535 f \n`);
  for (let i = 1; i <= 6; i++) push(`${String(offsets[i] ?? 0).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(chunks);
}
