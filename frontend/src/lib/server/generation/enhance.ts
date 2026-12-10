// Améliorer: improve an existing render without redesigning it.
//
// Three buttons since 2026-12-10 (owner: eight boxes and three intensities
// were too many): « Plus net », « Plus réaliste », « Agrandir en 4K ». The
// first two run on the engine with a prompt of their own (spec-prompts.ts);
// the third is an upscaler (engines/upscale.ts) that leaves the design alone
// and takes no prompt, ratio, size or engine.
//
// No I/O and no `server-only` tag: the page imports the list and the labels,
// like presets.ts.
export const ENHANCE_MODES = ['sharp', 'realistic', 'upscale'] as const;
export type EnhanceMode = (typeof ENHANCE_MODES)[number];
/** The modes that go through an engine. */
export type EnhancePromptMode = Exclude<EnhanceMode, 'upscale'>;
export const DEFAULT_ENHANCE_MODE: EnhanceMode = 'realistic';

export const ENHANCE_MODE_LABELS: Record<
  EnhanceMode,
  { label: { fr: string; en: string }; hint: { fr: string; en: string } }
> = {
  sharp: {
    label: { fr: 'Plus net', en: 'Sharper' },
    hint: {
      fr: 'Enlève le flou et le bruit. Couleurs et lumière ne changent pas.',
      en: 'Removes blur and noise. Colours and light stay the same.',
    },
  },
  realistic: {
    label: { fr: 'Plus réaliste', en: 'More realistic' },
    hint: {
      fr: 'Vraies matières, vraies ombres, comme une photo.',
      en: 'True materials and shadows, like a photograph.',
    },
  },
  upscale: {
    label: { fr: 'Agrandir en 4K', en: 'Upscale to 4K' },
    hint: {
      fr: 'Même image, en grand, pour imprimer ou présenter.',
      en: 'The same image, larger, to print or present.',
    },
  },
};
