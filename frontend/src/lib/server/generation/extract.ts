// « Fond transparent » and « Calques » under a finished render (owner,
// 2026-12-11: « intègre tout ça », after the « Vues » page was removed the day
// before). Two buttons beside « Télécharger », no page of their own: the
// building alone on a transparent PNG, or the image split into layers (the
// background, then one transparent PNG per element) downloaded as one ZIP.
// Both exist only on Nano Banana 3 through Kie (docs.kie.ai, read
// 2026-12-11): `background: transparent` on nano-banana-3, and
// nano-banana-3-layer-decomposition. Kie bills every image returned.
//
// No `server-only` tag: the client reads the price and the labels.
import { KIE_PRICES } from '@/lib/provider-cost';
import type { ResolutionKey } from './resolutions';

export const EXTRACT_KINDS = ['cutout', 'layers'] as const;
export type ExtractKind = (typeof EXTRACT_KINDS)[number];

/** Background + three elements: enough to edit a render, cheap enough. */
export const LAYER_COUNT = 4;
/** 2K: sharp enough for a board or Photoshop, at 6 credits an image. */
export const EXTRACT_SIZE: ResolutionKey = '2k';

export function extractCount(kind: ExtractKind): number {
  return kind === 'layers' ? LAYER_COUNT : 1;
}

/** The whole price, debited before the engine; what is not made is refunded. */
export function extractPrice(kind: ExtractKind): number {
  const unit = KIE_PRICES['visio-nb3'][EXTRACT_SIZE];
  return unit === null ? Number.NaN : unit * extractCount(kind);
}

/** RenderNode.editType of each image made here, and its name in the gallery. */
export const EXTRACT_IMAGE_LABELS = {
  view_cutout: { fr: 'Fond transparent', en: 'Transparent' },
  view_background: { fr: 'Fond', en: 'Background' },
  view_layer: { fr: 'Calque', en: 'Layer' },
} as const;
export type ExtractEditType = keyof typeof EXTRACT_IMAGE_LABELS;

export function isExtractEditType(v: string | null | undefined): v is ExtractEditType {
  return typeof v === 'string' && v in EXTRACT_IMAGE_LABELS;
}
