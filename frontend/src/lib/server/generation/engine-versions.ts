// The versions of each engine, all reached through Kie (engines/kie.ts):
// the Nano Banana family (plus Seedream 5.0 Pro, which stood in for it from
// 2026-10-19 to 2026-10-20) and the GPT Image family shown as ChatGPT. Since
// 2026-11-14 the owner shows the real model names (« on va garder les vrais
// noms d'origine des IA ») instead of our old ones, Visio and Pixel IA.
//
// Deliberately NOT server-only (same reasoning as engine-labels.ts): the
// command bar lists these. No secret here — only what each Kie model accepts,
// read from docs.kie.ai on 2026-10-15.
import type { ImageSize } from './resolutions';
import type { EngineName } from './engines/types';
import { ENGINE_LABELS } from './engine-labels';

export const ENGINE_VERSION_KEYS = [
  'visio-1',
  'visio-pro',
  'visio-2',
  'visio-2-1',
  'visio-2-lite',
  'visio-3',
  'visio-nb3',
  'pixel-1-5',
  'pixel-2',
  'pixel-2-5',
] as const;

export type EngineVersionKey = (typeof ENGINE_VERSION_KEYS)[number];

export interface EngineVersion {
  engine: EngineName;
  name: { fr: string; en: string };
  description: { fr: string; en: string };
  /** The Kie market model id (image-to-image). */
  kieModel: string;
  /** Where the input image URLs go in the model's `input`. */
  imageField: 'image_input' | 'image_urls' | 'input_urls';
  /** How many input images the model takes (source + references). */
  maxImages: number;
  /** The ratios the model takes; ours outside it go to the nearest one. */
  ratios: readonly string[];
  /** The model refuses a missing ratio and has no 'auto'. */
  ratioRequired: boolean;
  /** The model takes `resolution` (1K / 2K / 4K); otherwise it renders ~1K. */
  resolution: boolean;
  /** Ratios the model refuses at a given size. */
  ratioLimits?: Partial<Record<ImageSize, readonly string[]>>;
  /**
   * The model's `quality` value for each size, when it takes one instead of
   * `resolution` (Seedream: basic = 1K, high = 2K; 4K asks for 2K and
   * output-shape.ts enlarges it).
   */
  quality?: Partial<Record<ImageSize, string>>;
  /** The longest prompt the model accepts. */
  maxPromptChars?: number;
  /** Fixed extra input fields (output format, quality). */
  extra?: Record<string, string>;
}

// Every ratio the command bar offers (ratios.ts) bar 'auto'.
const OUR_RATIOS = ['1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16', '5:4', '4:5', '21:9'];

export const ENGINE_VERSIONS: Record<EngineVersionKey, EngineVersion> = {
  'visio-1': {
    engine: 'nanobanana',
    name: { fr: 'Nano Banana', en: 'Nano Banana' },
    description: { fr: 'Le premier Nano Banana, rapide', en: 'The first Nano Banana, fast' },
    kieModel: 'google/nano-banana-edit',
    imageField: 'image_urls',
    maxImages: 10,
    ratios: [...OUR_RATIOS, 'auto'],
    ratioRequired: false,
    resolution: false,
    extra: { output_format: 'png' },
  },
  'visio-pro': {
    engine: 'nanobanana',
    name: { fr: 'Nano Banana Pro', en: 'Nano Banana Pro' },
    description: { fr: 'Haute définition, jusqu’en 4K', en: 'High definition, up to 4K' },
    kieModel: 'nano-banana-pro',
    imageField: 'image_input',
    maxImages: 8,
    ratios: [...OUR_RATIOS, 'auto'],
    ratioRequired: false,
    resolution: true,
    extra: { output_format: 'png' },
  },
  'visio-2': {
    engine: 'nanobanana',
    name: { fr: 'Nano Banana 2', en: 'Nano Banana 2' },
    description: { fr: 'Nouvelle génération, jusqu’en 4K', en: 'New generation, up to 4K' },
    kieModel: 'nano-banana-2',
    imageField: 'image_input',
    maxImages: 10,
    ratios: [...OUR_RATIOS, 'auto'],
    ratioRequired: false,
    resolution: true,
    extra: { output_format: 'png' },
  },
  'visio-2-1': {
    engine: 'nanobanana',
    name: { fr: 'Nano Banana 2.1', en: 'Nano Banana 2.1' },
    description: { fr: 'Génération précédente, jusqu’en 4K', en: 'Previous generation, up to 4K' },
    kieModel: 'nano-banana-2-1',
    imageField: 'image_input',
    maxImages: 10,
    ratios: [...OUR_RATIOS, 'auto'],
    ratioRequired: false,
    resolution: true,
    extra: { output_format: 'png' },
  },
  'visio-2-lite': {
    engine: 'nanobanana',
    name: { fr: 'Nano Banana 2 Lite', en: 'Nano Banana 2 Lite' },
    description: { fr: 'Léger et rapide', en: 'Light and fast' },
    kieModel: 'nano-banana-2-lite',
    imageField: 'image_urls',
    maxImages: 10,
    ratios: [...OUR_RATIOS, 'auto'],
    // Required by the model, but 'auto' is one of its values.
    ratioRequired: false,
    resolution: false,
  },
  // Seedream 5.0 Pro (ByteDance), Visio's engine since 2026-10-19 (owner:
  // « remplace Nano Banana par Seedream, la dernière version »). Read from
  // docs.kie.ai that day: up to 10 input images in `image_urls`, a ratio
  // required among eight (no 'auto', no 5:4 / 4:5), `quality` basic (1K) or
  // high (2K), a prompt of 5 000 characters at most; 7 / 14 Kie credits.
  'visio-3': {
    engine: 'nanobanana',
    name: { fr: 'Seedream 5.0 Pro', en: 'Seedream 5.0 Pro' },
    description: { fr: 'Autre génération, jusqu’en 2K', en: 'Another generation, up to 2K' },
    kieModel: 'seedream/5-pro-image-to-image',
    imageField: 'image_urls',
    maxImages: 10,
    ratios: ['1:1', '4:3', '3:4', '16:9', '9:16', '2:3', '3:2', '21:9'],
    ratioRequired: true,
    resolution: false,
    quality: { '1K': 'basic', '2K': 'high', '4K': 'high' },
    maxPromptChars: 5000,
    extra: { output_format: 'png' },
  },
  // Nano Banana 3 (owner, 2026-12-10: « on va remplacer Nano Banana 2.1 par
  // 3 »). Read from docs.kie.ai that day: up to 14 input images, 1K to 8K, no
  // `output_format` field (usually a JPEG comes back; kie.ts reads the type).
  'visio-nb3': {
    engine: 'nanobanana',
    name: { fr: 'Nano Banana 3', en: 'Nano Banana 3' },
    description: { fr: 'Le plus récent, jusqu’en 8K', en: 'The latest, up to 8K' },
    kieModel: 'nano-banana-3',
    imageField: 'image_input',
    maxImages: 14,
    ratios: [...OUR_RATIOS, 'auto'],
    ratioRequired: false,
    resolution: true,
    maxPromptChars: 20000,
  },
  'pixel-1-5': {
    engine: 'gpt_image',
    name: { fr: 'GPT Image 1.5', en: 'GPT Image 1.5' },
    description: { fr: 'Suivi précis des instructions', en: 'Follows precise instructions' },
    kieModel: 'gpt-image/1.5-image-to-image',
    imageField: 'input_urls',
    maxImages: 16,
    ratios: ['1:1', '3:2', '2:3'],
    ratioRequired: true,
    resolution: false,
    extra: { quality: 'high' },
  },
  'pixel-2': {
    engine: 'gpt_image',
    name: { fr: 'GPT Image 2', en: 'GPT Image 2' },
    description: { fr: 'Plus de détail, jusqu’en 4K', en: 'More detail, up to 4K' },
    kieModel: 'gpt-image-2-image-to-image',
    imageField: 'input_urls',
    maxImages: 16,
    ratios: [...OUR_RATIOS, 'auto'],
    ratioRequired: false,
    resolution: true,
    ratioLimits: { '2K': ['5:4', '4:5'] },
  },
  'pixel-2-5': {
    engine: 'gpt_image',
    name: { fr: 'GPT Image 2.5', en: 'GPT Image 2.5' },
    description: { fr: 'Le plus récent, jusqu’en 4K', en: 'The latest, up to 4K' },
    // Sunburst, the stronger of GPT Image 2.5's two variants (first on the
    // Arena boards at launch); Flare is `gpt-image-2-5-flare-image-to-image`.
    kieModel: 'gpt-image-2-5-sunburst-image-to-image',
    imageField: 'input_urls',
    maxImages: 16,
    ratios: ['1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16', '21:9', 'auto'],
    ratioRequired: false,
    resolution: true,
  },
};

/**
 * The one version each engine runs on (owner, 2026-10-17: « garde la dernière
 * version la plus performante de chaque modèle », no choice offered). Checked
 * that day: GPT Image 2.5 Sunburst leads LMArena's image editing and changes
 * only what is asked. Visio ran on Nano Banana Pro until 2026-10-19, then on
 * Seedream 5.0 Pro, and since 2026-10-20 on the latest Nano Banana, 2.1
 * (owner: « la dernière version de Nano Banana remplace Seedream »), then 3
 * since 2026-12-10. The other
 * versions stay in the catalogue for the renders already made.
 */
export const DEFAULT_ENGINE_VERSION: Record<EngineName, EngineVersionKey> = {
  nanobanana: 'visio-nb3',
  gpt_image: 'pixel-2-5',
};

/** One engine's versions, newest last, as the menu lists them. */
export function versionsOf(engine: EngineName): EngineVersionKey[] {
  return ENGINE_VERSION_KEYS.filter((k) => ENGINE_VERSIONS[k].engine === engine);
}

export function isEngineVersionKey(value: unknown): value is EngineVersionKey {
  return typeof value === 'string' && (ENGINE_VERSION_KEYS as readonly string[]).includes(value);
}

/**
 * The account's chosen versions (User.engineVersions, JSON) over the
 * defaults: anything unknown, or a version of another engine, is ignored.
 */
export function parseEngineVersions(raw: unknown): Record<EngineName, EngineVersionKey> {
  const next = { ...DEFAULT_ENGINE_VERSION };
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const engine of Object.keys(next) as EngineName[]) {
      const v = (raw as Record<string, unknown>)[engine];
      if (isEngineVersionKey(v) && ENGINE_VERSIONS[v].engine === engine) next[engine] = v;
    }
  }
  return next;
}

/**
 * What to call the engine that made an image: the engine alone (« Nano
 * Banana », « ChatGPT ») since versions are no longer shown (2026-10-17). An unknown
 * engine reads as Nano Banana, as the canvas badge always did.
 */
export function engineDisplayName(
  engine: string | null | undefined,
  _version: string | null | undefined,
  locale: 'fr' | 'en',
): string {
  const label = ENGINE_LABELS[(engine as EngineName) || 'nanobanana'] ?? ENGINE_LABELS.nanobanana;
  return label.name[locale];
}

function ratioValue(r: string): number {
  const [w, h] = r.split(':').map(Number) as [number, number];
  return w / h;
}

/**
 * The ratio to send a version. `asked` is the command bar's ratio (undefined
 * = auto), `sourceAspect` the source image's width / height. A ratio the model
 * does not take (or not at that size) goes to the nearest one it does — the
 * image is cropped to the exact ratio afterwards (output-shape.ts). Returns
 * undefined to send none. On auto, a known `sourceAspect` pins the nearest
 * ratio to the source: kie.ts gives it when reference images go with the
 * source, since left on 'auto' Visio framed an Ajouter on the portrait
 * reference instead of the landscape render (paid test, 2026-10-17).
 */
export function kieRatioFor(
  version: EngineVersion,
  asked: string | undefined,
  sourceAspect: number | null,
  size: ImageSize | undefined,
): string | undefined {
  const refused = (size && version.ratioLimits?.[size]) || [];
  const usable = version.ratios.filter((r) => r !== 'auto' && !refused.includes(r));
  const nearest = (target: number) =>
    usable.reduce((best, r) =>
      Math.abs(Math.log(ratioValue(r) / target)) < Math.abs(Math.log(ratioValue(best) / target))
        ? r
        : best,
    );

  if (!asked || asked === 'auto') {
    if (sourceAspect && sourceAspect > 0) return nearest(sourceAspect);
    if (!version.ratioRequired) return version.ratios.includes('auto') ? 'auto' : undefined;
    return nearest(1);
  }
  if (usable.includes(asked)) return asked;
  return nearest(ratioValue(asked));
}
