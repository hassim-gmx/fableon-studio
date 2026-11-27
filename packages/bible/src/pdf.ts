import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

/**
 * PDF to text, keeping table layout: text items are grouped into lines by their y position and
 * joined left to right, with " | " where a column gap is wide. The model reads tables far more
 * reliably this way than from a flat stream of words.
 */
export interface PdfText {
  pages: string[];
  pageCount: number;
}

interface Item {
  str: string;
  x: number;
  y: number;
  w: number;
}

export async function extractPdfText(bytes: Uint8Array): Promise<PdfText> {
  const doc = await getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    useSystemFonts: false,
  }).promise;
  try {
    const pages: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const items: Item[] = [];
      for (const it of content.items) {
        if (!("str" in it) || it.str.trim() === "") continue;
        const t = it.transform as number[];
        items.push({ str: it.str, x: t[4] ?? 0, y: t[5] ?? 0, w: it.width });
      }
      // Rows: items within 3 points vertically belong to the same line.
      items.sort((a, b) => b.y - a.y || a.x - b.x);
      const lines: Item[][] = [];
      for (const it of items) {
        const line = lines.at(-1);
        if (line && Math.abs((line[0]?.y ?? 0) - it.y) < 3) line.push(it);
        else lines.push([it]);
      }
      const text = lines
        .map((line) => {
          line.sort((a, b) => a.x - b.x);
          let out = "";
          let end = -Infinity;
          for (const it of line) {
            if (out) out += it.x - end > 18 ? " | " : it.x - end > 1.5 ? " " : "";
            out += it.str;
            end = it.x + it.w;
          }
          return out.trim();
        })
        .join("\n");
      pages.push(text);
      page.cleanup();
    }
    return { pages, pageCount: doc.numPages };
  } finally {
    await doc.destroy();
  }
}
