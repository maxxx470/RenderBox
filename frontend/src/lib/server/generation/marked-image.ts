// The source image with its numbered markers drawn on, for Commenter and
// Ajouter (2026-12-10). Until then the browser drew it and sent it as an
// upload, which production left out: the engine only ever got coordinates.
// Drawn here from the stored source, it always goes.
//
// The digits are strokes, not text: a server has no font to rely on.
import 'server-only';
import sharp from 'sharp';
import { log } from '@/lib/server/observability/log';

/** Each digit in a 10 x 16 box. */
const DIGITS: Record<string, string> = {
  '0': 'M5 0C2 0 0 3 0 8s2 8 5 8 5-3 5-8-2-8-5-8z',
  '1': 'M1 4L6 0V16',
  '2': 'M0 4C0 1 3 0 5 0s5 1 5 4.5C10 8 0 12 0 16H10',
  '3': 'M0 1.5C5-2 10 1 9 5 8 8 4 8 4 8s6 0 6 4-6 5-10 2.5',
  '4': 'M7 16V0L0 11H10',
  '5': 'M9 0H1V7c4-2 9 0 9 4.5S4 17 0 14',
  '6': 'M8 0C3 2 0 6 0 11c0 3 2 5 5 5s5-2 5-5-2-4.5-5-4.5S0 8 0 11',
  '7': 'M0 0H10L4 16',
  '8': 'M5 7.5C2 7.5 1 5.5 1 4s1-4 4-4 4 2.5 4 4-1 3.5-4 3.5zM5 7.5c-3 0-5 2-5 4.2S2 16 5 16s5-2 5-4.3-2-4.2-5-4.2z',
  '9': 'M2 16c5-2 8-6 8-11 0-3-2-5-5-5S0 2 0 5s2 4.5 5 4.5S10 8 10 5',
};
/** Enough for the engine to read; keeps the request light. */
const MAX_EDGE = 2048;

export async function drawMarkedImage(
  source: Buffer,
  points: readonly { x: number; y: number }[],
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  try {
    // Upright, as the browser showed it when the points were placed.
    const { data, info } = await sharp(source)
      .rotate()
      .resize(MAX_EDGE, MAX_EDGE, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 92 })
      .toBuffer({ resolveWithObject: true });
    const r = Math.max(14, Math.round(Math.min(info.width, info.height) * 0.025));
    const k = (r * 1.05) / 16;
    const markers = points.map((p, i) => {
      const cx = (p.x / 100) * info.width;
      const cy = (p.y / 100) * info.height;
      const digits = [...String(i + 1)];
      const width = digits.length * 10 + (digits.length - 1) * 4;
      const glyphs = digits
        .map((d, n) => `<path transform="translate(${n * 14} 0)" d="${DIGITS[d]}"/>`)
        .join('');
      return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#E5484D" stroke="#fff" stroke-width="${Math.max(3, r * 0.18)}"/><g transform="translate(${cx - (width * k) / 2} ${cy - 8 * k}) scale(${k})" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">${glyphs}</g>`;
    });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${info.width}" height="${info.height}">${markers.join('')}</svg>`;
    return {
      buffer: await sharp(data)
        .composite([{ input: Buffer.from(svg) }])
        .jpeg({ quality: 88 })
        .toBuffer(),
      mimeType: 'image/jpeg',
    };
  } catch (e) {
    // The prompt still places every point by its coordinates.
    log.warn('edit: the markers could not be drawn', { err: String(e) });
    return null;
  }
}
