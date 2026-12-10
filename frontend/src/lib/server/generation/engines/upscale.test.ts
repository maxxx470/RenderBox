// « Agrandir en 4K »: the output must stay in the tier sold (16.78 MP, 4
// credits), whatever the size of the image.
import { describe, it, expect } from 'vitest';
import { MAX_OUTPUT_PIXELS, upscalePlan } from './upscale';

describe('upscalePlan', () => {
  it.each([
    [1024, 1024, 4],
    [1264, 848, 4],
    [1376, 768, 4],
    [2048, 2048, 2],
    [2528, 1696, 2],
    [4096, 4096, 1],
    [8000, 6000, 1],
    [400, 300, 4],
  ])('%i x %i is multiplied by %i and stays in the 4-credit tier', (w, h, factor) => {
    const plan = upscalePlan(w, h);
    expect(plan.factor).toBe(factor);
    expect(plan.scale).toBeLessThanOrEqual(1);
    const out = Math.floor(w * plan.scale) * Math.floor(h * plan.scale) * plan.factor ** 2;
    expect(out).toBeLessThanOrEqual(MAX_OUTPUT_PIXELS);
  });

  it('a small image is sent as it is', () => {
    expect(upscalePlan(1024, 1024).scale).toBe(1);
  });
});
