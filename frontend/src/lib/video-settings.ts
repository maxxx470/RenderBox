// What the video bar offers for each engine, worked out from the catalogue
// (video-models.ts) and the price grid (provider-cost.ts) — 2027-01-02, owner:
// « que les utilisateurs puissent bien choisir les durées par modèle … il
// faudrait que tout soit bien détaillé ». Pure, shared by the page and its
// tests; the server keeps its own checks.
import { VIDEO_PRICES, videoPrice } from '@/lib/provider-cost';
import {
  VIDEO_MODELS,
  videoDurationsFor,
  videoResolutionsFor,
  type VideoMode,
  type VideoModelKey,
} from '@/lib/server/generation/video-models';

/** The sizes that can really be bought at this duration. One without a
 *  verified price only greyed the send button, with no reason given. */
export function pricedVideoSizes(model: VideoModelKey, duration: number): readonly string[] {
  return videoResolutionsFor(model, duration).filter(
    (r) => videoPrice(model, duration, r) !== null,
  );
}

/** Kling calls its sizes std / pro; its page says what they are. */
export function videoSizeLabel(size: string): string {
  return size === 'std' ? '720p' : size === 'pro' ? '1080p' : size;
}

/**
 * The duration an engine starts on. Billed per video, the longest clip among
 * the cheapest: Veo sells 4 s and 8 s at the same price. Billed per second,
 * 5 s.
 */
export function defaultVideoDuration(model: VideoModelKey): number {
  const { durations } = VIDEO_MODELS[model].capabilities;
  if (VIDEO_PRICES[model]?.unit === 'second' && durations.includes(5)) return 5;
  let best = durations[0] ?? 5;
  let bestPrice = Infinity;
  for (const d of durations) {
    const price = cheapestVideoPrice(model, d);
    if (price !== null && price <= bestPrice) {
      best = d;
      bestPrice = price;
    }
  }
  return best;
}

/**
 * The duration to use on this engine and mode, given the one the user chose
 * themselves (null = none). Theirs when the engine takes it, else the longest
 * it takes below it, else the engine's own start.
 */
export function videoDurationFrom(
  model: VideoModelKey,
  mode: VideoMode,
  picked: number | null,
): number {
  if (picked === null) return defaultVideoDuration(model);
  const below = videoDurationsFor(model, mode).filter((d) => d <= picked);
  return below[below.length - 1] ?? defaultVideoDuration(model);
}

/** The lowest price of a clip, at one duration or over all of them. Silent
 *  where the sound is an option, since that is the cheaper clip. */
export function cheapestVideoPrice(model: VideoModelKey, duration?: number): number | null {
  const { capabilities } = VIDEO_MODELS[model];
  const prices = (duration === undefined ? capabilities.durations : [duration]).flatMap((d) =>
    pricedVideoSizes(model, d).map((r) => videoPrice(model, d, r, capabilities.audio === 'always')),
  );
  const known = prices.filter((p): p is number => p !== null);
  return known.length > 0 ? Math.min(...known) : null;
}

/** Does every duration cost the same at this size? */
export function isFlatVideoPrice(model: VideoModelKey, size: string, audio: boolean): boolean {
  const prices = VIDEO_MODELS[model].capabilities.durations.map((d) =>
    videoPrice(model, d, size, audio),
  );
  return prices.length > 1 && prices[0] !== null && prices.every((p) => p === prices[0]);
}

/** An engine that takes every whole second reads as a range (« 2 à 15 »), the
 *  others as their own short list (« 4, 6 ou 8 »). */
export function videoDurationWords(
  model: VideoModelKey,
  lang: 'fr' | 'en',
  mode?: VideoMode,
): string {
  const durations = videoDurationsFor(model, mode);
  const first = durations[0] ?? 0;
  const last = durations[durations.length - 1] ?? first;
  if (durations.length > 2 && last - first === durations.length - 1) {
    return `${first} ${lang === 'fr' ? 'à' : 'to'} ${last}`;
  }
  if (durations.length < 2) return String(first);
  return `${durations.slice(0, -1).join(', ')} ${lang === 'fr' ? 'ou' : 'or'} ${last}`;
}

/**
 * How long the user's own words may be. Kling takes 2,500 characters in all
 * and the preservation block, which is never shortened, uses up to 2,040 of
 * them; past that Kie refused the clip.
 */
export function maxVideoRequestLength(model: VideoModelKey): number {
  return model === 'kling-3-0' ? 400 : 2000;
}
