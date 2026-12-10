// The numbered copy drawn on the server (2026-12-10).
import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import { drawMarkedImage } from './marked-image';

const grey = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#808080' } })
    .png()
    .toBuffer();

async function pixel(buffer: Buffer, x: number, y: number) {
  const { data, info } = await sharp(buffer).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return [data[i]!, data[i + 1]!, data[i + 2]!] as const;
}

describe('drawMarkedImage', () => {
  it('draws a red marker at each point and leaves the rest alone', async () => {
    const out = await drawMarkedImage(await grey(800, 600), [
      { x: 25, y: 50 },
      { x: 75, y: 50 },
    ]);
    expect(out?.mimeType).toBe('image/jpeg');
    const meta = await sharp(out!.buffer).metadata();
    expect([meta.width, meta.height]).toEqual([800, 600]);
    // Beside the digit, inside the disc.
    for (const cx of [200, 600]) {
      const [r, g] = await pixel(out!.buffer, cx - 10, 300);
      expect(r).toBeGreaterThan(g + 60);
    }
    const [r, g, b] = await pixel(out!.buffer, 400, 100);
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(8);
  });

  it('answers null when the image cannot be read: the coordinates remain', async () => {
    expect(await drawMarkedImage(Buffer.from('not an image'), [{ x: 1, y: 1 }])).toBeNull();
  });
});
