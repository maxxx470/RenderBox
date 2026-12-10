// « Calques » through Kie: what is asked, every image kept in order.
import { describe, it, expect, vi, afterEach } from 'vitest';
import sharp from 'sharp';
import { splitIntoLayers } from './layers';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('splitIntoLayers', () => {
  it('sends a PNG or JPEG, the count as a number, and returns every layer', async () => {
    vi.stubEnv('KIE_API_KEY', 'k');
    const webp = await sharp({
      create: { width: 8, height: 8, channels: 3, background: '#fff' },
    })
      .webp()
      .toBuffer();
    const urls = ['https://r/0.jpg', 'https://r/1.png', 'https://r/2.png'];
    let task: { model: string; input: Record<string, unknown> } | null = null;
    let uploaded = '';
    const json = (data: unknown) => Response.json({ code: 200, data });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.includes('createTask')) {
          task = JSON.parse(String(init?.body));
          return json({ taskId: 't' });
        }
        if (url.includes('recordInfo')) {
          return json({
            state: 'success',
            resultJson: JSON.stringify({ resultUrls: urls }),
            creditsConsumed: 18,
          });
        }
        if (urls.includes(url)) {
          return new Response(url, {
            headers: { 'content-type': url.endsWith('png') ? 'image/png' : 'image/jpeg' },
          });
        }
        uploaded = ((init?.body as FormData).get('file') as File).type;
        return json({ downloadUrl: 'https://kie/in.png' });
      }),
    );
    const out = await splitIntoLayers({
      source: webp,
      mimeType: 'image/webp',
      prompt: 'p',
      count: 4,
      resolution: '2k',
    });
    expect(uploaded).toBe('image/png');
    expect(task).toMatchObject({
      model: 'nano-banana-3-layer-decomposition',
      input: { image_url: 'https://kie/in.png', resolution: '2K', num_layers: 4 },
    });
    expect(out.images.map((i) => i.imageBuffer.toString())).toEqual(urls);
    expect(out.images.map((i) => i.mimeType)).toEqual(['image/jpeg', 'image/png', 'image/png']);
    expect(out.creditsPerImage).toBe(6);
  }, 30_000);
});
