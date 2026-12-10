// « Calques » (owner, 2026-12-10): Nano Banana 3's layer decomposition, through
// Kie (docs.kie.ai, read that day). One image in; out, the background without
// its elements, then one transparent PNG per element, each at its own place.
// Kie bills every image returned, the background included.
import 'server-only';
import sharp from 'sharp';
import { KIE_PRICES, normalizeKieCredits } from '@/lib/provider-cost';
import { withDeadline } from '@/lib/server/deadline';
import { RESOLUTIONS, type ResolutionKey } from '../resolutions';
import { KieError, fitKieInput, runKieTaskAll, uploadToKie, type KieImage } from './kie';
import { EngineTimeoutError, LONG_DEADLINE_MS } from './types';

/** Stored as the node's engineVersion, so /admin counts what it cost. */
export const LAYERS_VERSION = 'nb3-layers';
const MODEL = 'nano-banana-3-layer-decomposition';

/** The layers and the transparent ground take a PNG or a JPEG, no WebP. */
export async function asPngOrJpeg(
  buffer: Buffer,
  mimeType: string,
): Promise<{ buffer: Buffer; mimeType: string }> {
  if (mimeType === 'image/png' || mimeType === 'image/jpeg') return { buffer, mimeType };
  return { buffer: await sharp(buffer).rotate().png().toBuffer(), mimeType: 'image/png' };
}

export async function splitIntoLayers(input: {
  source: Buffer;
  mimeType: string;
  prompt: string;
  count: number;
  resolution: ResolutionKey;
}): Promise<{ images: KieImage[]; creditsPerImage: number }> {
  const key = process.env.KIE_API_KEY ?? '';
  if (!key) throw new KieError('kie: KIE_API_KEY missing', 401, 'create');
  const source = await fitKieInput(await asPngOrJpeg(input.source, input.mimeType));
  return withDeadline(
    LONG_DEADLINE_MS,
    async (signal) => {
      const url = await uploadToKie(key, source.buffer, source.mimeType, signal);
      const { images, record } = await runKieTaskAll(
        key,
        MODEL,
        {
          image_url: url,
          prompt: input.prompt,
          resolution: RESOLUTIONS[input.resolution].gemini,
          num_layers: input.count,
        },
        signal,
        input.count,
      );
      const unit = KIE_PRICES['visio-nb3'][input.resolution] ?? 0;
      const billed = normalizeKieCredits(Number(record.creditsConsumed), unit * images.length);
      return {
        images,
        creditsPerImage: Number.isFinite(billed) && billed >= 0 ? billed / images.length : unit,
      };
    },
    () => new EngineTimeoutError('nanobanana', LONG_DEADLINE_MS),
  );
}
