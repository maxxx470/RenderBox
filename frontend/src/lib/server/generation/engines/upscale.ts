// « Agrandir en 4K » (owner, 2026-12-10): a real upscaler, not an engine told
// to redraw the image. Kie's own, `kie/image-upscale` (docs.kie.ai, read that
// day): it multiplies both sides by 1, 2 or 4 and keeps the frame whole.
//
// It bills by the pixels it returns: 4 credits up to 16.78 megapixels, 12
// past that. A 1K render times 4 can land just above the line, so the input is
// first brought down to what fits; the price is then always UPSCALE_COST.
import 'server-only';
import sharp from 'sharp';
import { UPSCALE_COST, normalizeKieCredits } from '@/lib/provider-cost';
import { withDeadline } from '@/lib/server/deadline';
import { KieError, runKieTask, uploadToKie } from './kie';
import { ENGINE_DEADLINE_MS, EngineTimeoutError } from './types';

/** Stored as the node's engineVersion, so /admin counts what it cost. */
export const UPSCALE_VERSION = 'kie-upscale';
const MODEL = 'kie/image-upscale';
/** The 4K tier's ceiling, in pixels out. */
export const MAX_OUTPUT_PIXELS = 4096 * 4096;
/** Kie refuses an input over 20 MB; a margin under it. */
const MAX_INPUT_BYTES = 18_000_000;

/** The factor, and how much the input shrinks first (1: not at all). */
export function upscalePlan(width: number, height: number): { factor: 1 | 2 | 4; scale: number } {
  const pixels = width * height;
  const factor = pixels <= 1_600_000 ? 4 : pixels <= 6_000_000 ? 2 : 1;
  return { factor, scale: Math.min(1, Math.sqrt(MAX_OUTPUT_PIXELS / (pixels * factor * factor))) };
}

export async function upscaleImage(
  source: Buffer,
  mimeType: string,
): Promise<{ imageBuffer: Buffer; mimeType: string; providerCredits: number }> {
  const key = process.env.KIE_API_KEY ?? '';
  if (!key) throw new KieError('kie: KIE_API_KEY missing', 401, 'create');
  // The size as displayed: a phone photo may be stored on its side.
  const { data, info } = await sharp(source)
    .rotate()
    .jpeg({ quality: 95 })
    .toBuffer({ resolveWithObject: true });
  const { factor, scale } = upscalePlan(info.width, info.height);
  const upright = ((await sharp(source).metadata()).orientation ?? 1) === 1;
  let input = { buffer: source, mimeType };
  if (scale < 1) {
    input = {
      buffer: await sharp(source)
        .rotate()
        .resize(Math.floor(info.width * scale), Math.floor(info.height * scale), { fit: 'fill' })
        .jpeg({ quality: 95 })
        .toBuffer(),
      mimeType: 'image/jpeg',
    };
  } else if (!upright || source.length > MAX_INPUT_BYTES) {
    input = { buffer: data, mimeType: 'image/jpeg' };
  }

  return withDeadline(
    ENGINE_DEADLINE_MS,
    async (signal) => {
      const url = await uploadToKie(key, input.buffer, input.mimeType, signal);
      const { image, record } = await runKieTask(
        key,
        MODEL,
        { image_url: url, upscale_factor: String(factor) },
        signal,
      );
      const billed = normalizeKieCredits(Number(record.creditsConsumed), UPSCALE_COST);
      return {
        ...image,
        providerCredits: Number.isFinite(billed) && billed >= 0 ? billed : UPSCALE_COST,
      };
    },
    () => new EngineTimeoutError('nanobanana', ENGINE_DEADLINE_MS),
  );
}
