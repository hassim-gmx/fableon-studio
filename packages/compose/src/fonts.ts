import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

/** Instrument Sans, loaded once per process, for code-typeset boards and documents. */
const require = createRequire(import.meta.url);
const font = (file: string): Buffer =>
  readFileSync(require.resolve(`@fontsource/instrument-sans/files/${file}`));

let fonts:
  { name: string; data: Buffer; weight: 400 | 600 | 700; style: "normal" | "italic" }[] | null =
  null;
export function loadFonts() {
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
