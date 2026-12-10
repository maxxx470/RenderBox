// Single source of truth for the output resolution offered in the command
// bar — the "1K / 2K / 4K" control, with the rough time each one costs.
//
// Like ratios.ts this is deliberately NOT `server-only`: the command bar is a
// client component and enumerates these to build its selector.
//
// Every size is available on both engines since 2026-10-08 (owner: there is
// no free mode, a paying user gets everything):
//   • Nano Banana runs on Gemini's Pro image model, which takes an `imageSize` of
//     1K / 2K / 4K and renders at that size (see engines/nanobanana.ts);
//   • ChatGPT (gpt-image-1) tops out around 1536px, so its image is enlarged
//     to the size asked for afterwards (see output-shape.ts) — the same
//     happens to Nano Banana if the Pro model is ever unavailable and the call falls
//     back to the Flash one.
//
// 8K (owner, 2026-12-10) is for large prints and belongs to Nano Banana 3
// alone: it is offered only where provider-cost.ts prices it, never enlarged
// from something smaller.

export const RESOLUTION_KEYS = ['1k', '2k', '4k', '8k'] as const;

export type ResolutionKey = (typeof RESOLUTION_KEYS)[number];

export type ImageSize = '1K' | '2K' | '4K' | '8K';

export interface ResolutionSpec {
  /** Shown as-is — "1K" needs no translation. */
  label: string;
  /** Roughly how long a generation at this size takes, in seconds. */
  etaSeconds: number;
  /** `imageConfig.imageSize` for Gemini's Pro image model. */
  gemini: ImageSize;
  /** The long edge, in pixels, the delivered image must reach. */
  longEdge: number;
}

export const RESOLUTIONS: Record<ResolutionKey, ResolutionSpec> = {
  '1k': { label: '1K', etaSeconds: 25, gemini: '1K', longEdge: 1024 },
  '2k': { label: '2K', etaSeconds: 35, gemini: '2K', longEdge: 2048 },
  '4k': { label: '4K', etaSeconds: 50, gemini: '4K', longEdge: 4096 },
  '8k': { label: '8K', etaSeconds: 120, gemini: '8K', longEdge: 8192 },
};

export const DEFAULT_RESOLUTION: ResolutionKey = '1k';

export function isResolutionKey(value: string): value is ResolutionKey {
  return (RESOLUTION_KEYS as readonly string[]).includes(value);
}
