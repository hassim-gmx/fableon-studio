import sharp from "sharp";

/**
 * Patch edits: change one area of an image without touching anything else. The image model only
 * ever sees a crop around the area (cheaper: smaller input and output), and its result is pasted
 * back in code with a soft edge, so every pixel outside the area is the original pixel.
 */

export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Image sizes must be divisible by 16; round up so a pixel floor is never undercut. */
const snap16 = (n: number) => Math.max(256, Math.ceil(n / 16) * 16);

/**
 * The image API refuses edits below a minimum pixel budget (it rejected 1024x576 in Dec 2026), and
 * 1024x1024 is the size the library already draws at, so patches are edited at no fewer pixels.
 */
export const PATCH_MIN_PIXELS = 1024 * 1024;
/** The image API accepts aspect ratios up to 3:1; wider crops are grown on their short side. */
export const PATCH_MAX_RATIO = 3;

/**
 * Crop box around an area (percent of the image), with context around it so the model can match
 * the surroundings, and the size to edit the crop at: longest side `editMax`, raised when needed
 * so the edit has at least `minPixels` pixels, both sides divisible by 16.
 */
export function patchBox(
  width: number,
  height: number,
  area: Area,
  opts: { context?: number; editMax?: number; minSide?: number; minPixels?: number } = {},
): { box: Box; editWidth: number; editHeight: number } {
  const context = opts.context ?? 0.6;
  const minSide = opts.minSide ?? 256;
  const minPixels = opts.minPixels ?? PATCH_MIN_PIXELS;
  const ax = (area.x / 100) * width;
  const ay = (area.y / 100) * height;
  const aw = (area.w / 100) * width;
  const ah = (area.h / 100) * height;
  // Grow by `context` of the area's size on each side, never below minSide, clamped to the image.
  let w = Math.min(width, Math.max(minSide, aw * (1 + 2 * context)));
  let h = Math.min(height, Math.max(minSide, ah * (1 + 2 * context)));
  // Keep the crop within the accepted aspect ratio by adding context on its short side.
  if (w / h > PATCH_MAX_RATIO) h = Math.min(height, w / PATCH_MAX_RATIO);
  if (h / w > PATCH_MAX_RATIO) w = Math.min(width, h / PATCH_MAX_RATIO);
  w = Math.round(w);
  h = Math.round(h);
  const cx = ax + aw / 2;
  const cy = ay + ah / 2;
  const left = Math.round(Math.max(0, Math.min(width - w, cx - w / 2)));
  const top = Math.round(Math.max(0, Math.min(height - h, cy - h / 2)));
  const editMax = opts.editMax ?? 1024;
  const s = Math.max(editMax / Math.max(w, h), Math.sqrt(minPixels / (w * h)));
  return {
    box: { left, top, width: w, height: h },
    editWidth: snap16(w * s),
    editHeight: snap16(h * s),
  };
}

/**
 * The crop to send to the model (resized to the edit size) and its mask: opaque everywhere except
 * the area itself, which is transparent (the only part the model should repaint).
 */
export async function patchInput(
  png: Buffer,
  area: Area,
  opts: { context?: number; editMax?: number; minPixels?: number } = {},
): Promise<{ crop: Buffer; mask: Buffer; box: Box; size: string }> {
  const meta = await sharp(png).metadata();
  const { box, editWidth, editHeight } = patchBox(meta.width, meta.height, area, opts);
  const crop = await sharp(png)
    .extract(box)
    .resize(editWidth, editHeight, { fit: "fill" })
    .png()
    .toBuffer();
  const sx = editWidth / box.width;
  const sy = editHeight / box.height;
  const hole = {
    left: Math.max(0, Math.round(((area.x / 100) * meta.width - box.left) * sx)),
    top: Math.max(0, Math.round(((area.y / 100) * meta.height - box.top) * sy)),
    width: 0,
    height: 0,
  };
  hole.width = Math.max(
    1,
    Math.min(editWidth - hole.left, Math.round((area.w / 100) * meta.width * sx)),
  );
  hole.height = Math.max(
    1,
    Math.min(editHeight - hole.top, Math.round((area.h / 100) * meta.height * sy)),
  );
  const holePng = await sharp({
    create: {
      width: hole.width,
      height: hole.height,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
  const mask = await sharp({
    create: {
      width: editWidth,
      height: editHeight,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 1 },
    },
  })
    .composite([{ input: holePng, left: hole.left, top: hole.top, blend: "dest-out" }])
    .png()
    .toBuffer();
  return { crop, mask, box, size: `${editWidth}x${editHeight}` };
}

/**
 * Paste the edited crop back: only the area (plus a soft, feathered edge) comes from the edit;
 * everything else is the original image, pixel for pixel.
 */
export async function patchApply(
  original: Buffer,
  edited: Buffer,
  box: Box,
  area: Area,
  feather = 14,
): Promise<Buffer> {
  const meta = await sharp(original).metadata();
  const piece = await sharp(edited)
    .resize(box.width, box.height, { fit: "fill" })
    .ensureAlpha()
    .raw()
    .toBuffer();
  // Alpha mask in box space: 255 inside the area, fading to 0 over `feather` pixels outside it.
  const ax = Math.round((area.x / 100) * meta.width) - box.left;
  const ay = Math.round((area.y / 100) * meta.height) - box.top;
  const aw = Math.round((area.w / 100) * meta.width);
  const ah = Math.round((area.h / 100) * meta.height);
  for (let y = 0; y < box.height; y++) {
    for (let x = 0; x < box.width; x++) {
      const dx = Math.max(ax - x, 0, x - (ax + aw - 1));
      const dy = Math.max(ay - y, 0, y - (ay + ah - 1));
      const d = Math.hypot(dx, dy);
      const a = d <= 0 ? 255 : d >= feather ? 0 : Math.round(255 * (1 - d / feather));
      piece[(y * box.width + x) * 4 + 3] = a;
    }
  }
  const overlay = await sharp(piece, { raw: { width: box.width, height: box.height, channels: 4 } })
    .png()
    .toBuffer();
  return sharp(original)
    .composite([{ input: overlay, left: box.left, top: box.top }])
    .png()
    .toBuffer();
}
