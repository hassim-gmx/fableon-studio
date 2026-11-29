import type { StaticImageData } from "next/image";
import horizontalOnDarkSvg from "../../assets/brand/fableon-logo-horizontal-on-dark.svg";
import horizontalOnLightSvg from "../../assets/brand/fableon-logo-horizontal-on-light.svg";
import markOnDarkSvg from "../../assets/brand/fableon-mark-on-dark.svg";
import markOnLightSvg from "../../assets/brand/fableon-mark-on-light.svg";
import stackedOnDarkSvg from "../../assets/brand/fableon-logo-stacked-tagline-on-dark.svg";
import stackedOnLightSvg from "../../assets/brand/fableon-logo-stacked-tagline-on-light.svg";

/**
 * The only place the UI gets the Fableon logo from. The SVGs are imported, so the bundler
 * fingerprints them under /_next/static (cached for a year, immutable). Width comes from each
 * file's viewBox, so the logo never shifts the layout while it loads.
 */

type Variant = "horizontal" | "stacked" | "mark";
/** The background the logo sits on. "auto" follows the app's light or dark theme. */
type Theme = "dark" | "light" | "auto";

const src = (asset: unknown): string => (asset as StaticImageData).src;

const FILES: Record<Variant, { dark: string; light: string; ratio: number }> = {
  horizontal: { dark: src(horizontalOnDarkSvg), light: src(horizontalOnLightSvg), ratio: 381 / 80 },
  stacked: { dark: src(stackedOnDarkSvg), light: src(stackedOnLightSvg), ratio: 211 / 161 },
  mark: { dark: src(markOnDarkSvg), light: src(markOnLightSvg), ratio: 1 },
};

export function FableonLogo({
  variant = "horizontal",
  theme = "dark",
  height = 28,
  loading = "lazy",
  className,
}: {
  variant?: Variant;
  theme?: Theme;
  height?: number;
  /** "eager" for a logo that is visible on first paint (a header). */
  loading?: "eager" | "lazy";
  className?: string;
}) {
  const f = FILES[variant];
  const width = Math.round(height * f.ratio);
  const img = (on: "dark" | "light", extra = "") => (
    <img
      src={f[on]}
      alt="Fableon"
      width={width}
      height={height}
      decoding="async"
      loading={loading}
      className={`fableon-logo ${extra} ${className ?? ""}`.trim()}
    />
  );
  if (theme !== "auto") return img(theme);
  // Both files are tiny SVGs; CSS shows the one for the active theme (no filters, no flash).
  return (
    <>
      {img("light", "for-light")}
      {img("dark", "for-dark")}
    </>
  );
}

/** Inline mark whose colour follows the text colour, for loaders and small UI spots. */
export function FableonMark({
  size = 24,
  fg = "currentColor",
  accent = "#8E82D6",
  title = "Fableon",
}: {
  size?: number;
  fg?: string;
  /** Pass "#7365C4" on light backgrounds. */
  accent?: string;
  title?: string;
}) {
  return (
    <svg width={size} height={size} viewBox="16 16 88 88" role="img" aria-label={title}>
      <rect x="23" y="20" width="24" height="80" rx="3" fill={fg} />
      <rect x="53" y="20" width="44" height="24" rx="3" fill={fg} />
      <rect x="53" y="50" width="31" height="17" rx="3" fill={accent} />
    </svg>
  );
}
