import { describe, it, expect } from 'vitest';
import { closeupFrame, VIEW_KINDS, viewPrice, viewSize, ZOOM_KEYS } from './views';

describe('views', () => {
  it('the close-up frame never leaves the image', () => {
    for (const zoom of ZOOM_KEYS) {
      for (const x of [0, 3, 50, 97, 100]) {
        const f = closeupFrame({ x, y: 100 - x }, zoom);
        expect(f.left).toBeGreaterThanOrEqual(0);
        expect(f.top).toBeGreaterThanOrEqual(0);
        expect(f.left + f.size).toBeLessThanOrEqual(100);
        expect(f.top + f.size).toBeLessThanOrEqual(100);
      }
    }
    expect(closeupFrame({ x: 50, y: 50 }, 'wide')).toEqual({ left: 25, top: 25, size: 50 });
  });

  it('the prices told to the owner: pack 30 credits at 2K, 8K 18, six layers 36 at 2K', () => {
    expect(viewPrice('pack', '2k', 4)).toBe(30);
    expect(viewPrice('angle', '8k', 4)).toBe(18);
    expect(viewPrice('layers', '2k', 6)).toBe(36);
    expect(viewPrice('cutout', '1k', 4)).toBe(4);
  });

  it('only one photo at a time goes to 8K', () => {
    expect(VIEW_KINDS.filter((k) => viewSize(k, '8k') === '8k')).toEqual(['closeup', 'angle']);
  });
});
