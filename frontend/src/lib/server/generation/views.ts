// « Vues » (owner, 2026-12-10): other images of a project already rendered —
// a close-up of a detail, another angle, the client pack, one object on a
// transparent ground, the image split into layers.
//
// All of them run on Nano Banana 3: the only engine with 8K, a transparent
// ground and layers, and the one that keeps a building the same across views.
//
// No I/O and no `server-only` tag: the page imports the lists and the labels,
// and draws the very frame the server will crop.
import { KIE_PRICES } from '@/lib/provider-cost';
import type { EngineName } from './engines/types';
import type { ResolutionKey } from './resolutions';

export const VIEWS_ENGINE: EngineName = 'nanobanana';

export const VIEW_KINDS = ['closeup', 'angle', 'pack', 'cutout', 'layers'] as const;
export type ViewKind = (typeof VIEW_KINDS)[number];

type Text = { fr: string; en: string };

export const VIEW_KIND_LABELS: Record<ViewKind, { label: Text; hint: Text }> = {
  closeup: {
    label: { fr: 'Gros plan', en: 'Close-up' },
    hint: {
      fr: 'Touchez un détail : il devient une photo nette.',
      en: 'Tap a detail: it becomes a sharp photo.',
    },
  },
  angle: {
    label: { fr: 'Changer d’angle', en: 'Change the angle' },
    hint: {
      fr: 'Le même projet, vu d’un autre côté.',
      en: 'The same project, seen from another side.',
    },
  },
  pack: {
    label: { fr: 'Pack client', en: 'Client pack' },
    hint: {
      fr: '5 images en une fois : jour, nuit, autre angle, deux gros plans.',
      en: '5 images at once: day, night, another angle, two close-ups.',
    },
  },
  cutout: {
    label: { fr: 'Fond transparent', en: 'Transparent background' },
    hint: {
      fr: 'Touchez un meuble ou un arbre : il sort seul, sans son décor.',
      en: 'Tap a piece of furniture or a tree: it comes out alone.',
    },
  },
  layers: {
    label: { fr: 'Calques', en: 'Layers' },
    hint: {
      fr: 'L’image séparée en morceaux, à retoucher un par un.',
      en: 'The image split into pieces, to edit one by one.',
    },
  },
};

/** How much of the image a close-up keeps, on each side, in percent. */
export const ZOOMS = { wide: 50, medium: 35, tight: 22 } as const;
export const ZOOM_KEYS = ['wide', 'medium', 'tight'] as const;
export type ZoomKey = (typeof ZOOM_KEYS)[number];
export const ZOOM_LABELS: Record<ZoomKey, Text> = {
  wide: { fr: 'Large', en: 'Wide' },
  medium: { fr: 'Moyen', en: 'Medium' },
  tight: { fr: 'Serré', en: 'Tight' },
};

/** The close-up's frame around a point, in percent, kept inside the image. */
export function closeupFrame(
  point: { x: number; y: number },
  zoom: ZoomKey,
): { left: number; top: number; size: number } {
  const size = ZOOMS[zoom];
  const place = (v: number) => Math.min(100 - size, Math.max(0, v - size / 2));
  return { left: place(point.x), top: place(point.y), size };
}

export const ANGLE_KEYS = ['front', 'left', 'right', 'street'] as const;
export type AngleKey = (typeof ANGLE_KEYS)[number];
export const ANGLE_LABELS: Record<AngleKey, Text> = {
  front: { fr: 'De face', en: 'Front' },
  left: { fr: 'Côté gauche', en: 'Left side' },
  right: { fr: 'Côté droit', en: 'Right side' },
  street: { fr: 'Vue de la rue', en: 'From the street' },
};

export const PACK_SHOTS = ['day', 'night', 'angle', 'closeup_entrance', 'closeup_detail'] as const;
export type PackShot = (typeof PACK_SHOTS)[number];

export const LAYER_COUNTS = [3, 4, 5, 6] as const;
export const DEFAULT_LAYER_COUNT = 4;

/** RenderNode.editType of each image made here, and what to call it. */
export const VIEW_IMAGE_LABELS = {
  view_closeup: { fr: 'Gros plan', en: 'Close-up' },
  view_angle: { fr: 'Autre angle', en: 'Other angle' },
  view_day: { fr: 'Jour', en: 'Day' },
  view_night: { fr: 'Nuit', en: 'Night' },
  view_cutout: { fr: 'Fond transparent', en: 'Transparent' },
  view_background: { fr: 'Fond', en: 'Background' },
  view_layer: { fr: 'Calque', en: 'Layer' },
} as const satisfies Record<string, Text>;
export type ViewEditType = keyof typeof VIEW_IMAGE_LABELS;

export function isViewEditType(value: string | null): value is ViewEditType {
  return value !== null && Object.hasOwn(VIEW_IMAGE_LABELS, value);
}

/** How many images a request pays for. */
export function viewCount(kind: ViewKind, layers: number): number {
  return kind === 'pack' ? PACK_SHOTS.length : kind === 'layers' ? layers : 1;
}

/** 8K for one photo at a time; several images or a PNG stop at 4K. */
export function viewSize(kind: ViewKind, resolution: ResolutionKey): ResolutionKey {
  return resolution === '8k' && kind !== 'closeup' && kind !== 'angle' ? '4k' : resolution;
}

/**
 * The price in credits. Kie bills a layer, and a transparent image, like any
 * Nano Banana 3 image of that size (kie.ai/pricing, read 2026-12-10).
 */
export function viewPrice(kind: ViewKind, resolution: ResolutionKey, layers: number): number {
  const unit = KIE_PRICES['visio-nb3'][viewSize(kind, resolution)];
  return unit === null ? Number.NaN : unit * viewCount(kind, layers);
}
