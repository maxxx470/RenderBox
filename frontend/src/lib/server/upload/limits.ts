// Size guards on what is decoded or downloaded (2026-12-16).
import 'server-only';
import sharp from 'sharp';

/** A few hundred kB can decode to gigabytes. Our own 8K render, the largest
 *  picture a customer may legitimately send back, is 66 megapixels. */
export const MAX_PIXELS = 100_000_000;

/** True when the header declares more pixels than we accept to decode. Reads
 *  the header only. A file sharp cannot read is left to the next step. */
export async function hasTooManyPixels(buffer: Buffer): Promise<boolean> {
  try {
    const { width, height, pages } = await sharp(buffer, { limitInputPixels: false }).metadata();
    return (width ?? 0) * (height ?? 0) * (pages && pages > 1 ? pages : 1) > MAX_PIXELS;
  } catch {
    return false;
  }
}

/** The body of a download, refused past `maxBytes` instead of filling the
 *  function's memory. */
export async function readCapped(res: Response, maxBytes: number): Promise<Buffer> {
  const tooLarge = () => new Error(`download larger than ${maxBytes} bytes`);
  if (Number(res.headers.get('content-length') ?? 0) > maxBytes) throw tooLarge();
  if (!res.body) {
    const whole = Buffer.from(await res.arrayBuffer());
    if (whole.length > maxBytes) throw tooLarge();
    return whole;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
