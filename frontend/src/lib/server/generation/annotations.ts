// Point-and-comment edits ("annotate"), after ChatGPT's image-edit comments:
// the user clicks a spot on the render, writes what should change there, and
// can drop several such comments before sending them in one pass.
//
// Each annotation is a point in % of the image (0-100 from the top-left) plus
// a comment, and since 2026-12-10 an optional photo of its own. The engine
// receives the source render, a copy of it with the numbered markers drawn on
// (marked-image.ts, on the server, from the stored source: it can no longer be
// left out by an upload check), the photos, and the prompt (edit-prompts.ts),
// which ties each number to its comment, its photo and a coarse region name.
//
// « Ajouter » uses the same points since 2026-12-10: each one says what to add
// there.
//
// Annotate always runs on gpt-image (ChatGPT): it is the engine whose
// image-edit follows localized, multi-instruction requests reliably. The route
// enforces that server-side whatever engine the client sends.
//
// No `server-only` tag: the client imports the limits and the schema shape.
import { z } from 'zod';

export const MAX_ANNOTATIONS = 8;
export const MAX_COMMENT_LENGTH = 500;
/** Photos joined to points in one pass (500 kB each, 4.5 MB per request). */
export const MAX_ANNOTATION_PHOTOS = 4;

/** The engine every annotate edit runs on. */
export const ANNOTATE_ENGINE = 'gpt_image' as const;

export const AnnotationSchema = z.object({
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  comment: z.string().trim().min(1).max(MAX_COMMENT_LENGTH),
  /** Which `photo<n>` file of the request shows this point's material or object. */
  photo: z
    .number()
    .int()
    .min(0)
    .max(MAX_ANNOTATION_PHOTOS - 1)
    .optional(),
});

export const AnnotationsSchema = z.array(AnnotationSchema).min(1).max(MAX_ANNOTATIONS);

export type Annotation = z.infer<typeof AnnotationSchema>;

/** A coarse name for where a point sits — thirds of the frame. */
export function regionOf(x: number, y: number): string {
  const h = x < 100 / 3 ? 'left' : x < 200 / 3 ? 'center' : 'right';
  const v = y < 100 / 3 ? 'top' : y < 200 / 3 ? 'middle' : 'bottom';
  if (h === 'center' && v === 'middle') return 'the center';
  if (v === 'middle') return `the middle-${h}`;
  if (h === 'center') return `the ${v}-center`;
  return `the ${v}-${h}`;
}
