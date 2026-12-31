// The smaller copies of a public picture, as `srcSet` + `sizes` (2026-12-31).
// The copies and the list are written by scripts/make-image-variants.mjs; a
// picture that is not in the list simply keeps its single file.
import variants from './image-variants.json';

interface Variant {
  w: number;
  h: number;
  widths: number[];
}

const VARIANTS: Record<string, Variant | undefined> = variants;

export function responsive(
  src: string,
  /** How wide the picture shows, in CSS terms — the browser picks from it. */
  sizes: string,
): { srcSet?: string; sizes?: string } {
  const v = VARIANTS[src];
  if (!v || v.widths.length === 0) return {};
  const base = src.replace(/\.\w+$/, '');
  return {
    srcSet: [...v.widths.map((w) => `${base}-${w}.webp ${w}w`), `${src} ${v.w}w`].join(', '),
    sizes,
  };
}

/** The real pixel size, so the browser keeps the room before the file is in. */
export function pixelSize(src: string): { width?: number; height?: number } {
  const v = VARIANTS[src];
  return v ? { width: v.w, height: v.h } : {};
}
