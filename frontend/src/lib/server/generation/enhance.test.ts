// Améliorer's three buttons (owner, 2026-12-10). Their prompts are tested in
// spec-prompts.test.ts, the upscaler in engines/upscale.test.ts.
import { describe, it, expect } from 'vitest';
import { DEFAULT_ENHANCE_MODE, ENHANCE_MODE_LABELS, ENHANCE_MODES } from './enhance';

describe('What the page offers', () => {
  it('three buttons, « Plus réaliste » picked at first', () => {
    expect(ENHANCE_MODES.map((m) => ENHANCE_MODE_LABELS[m].label.fr)).toEqual([
      'Plus net',
      'Plus réaliste',
      'Agrandir en 4K',
    ]);
    expect(DEFAULT_ENHANCE_MODE).toBe('realistic');
  });
});
