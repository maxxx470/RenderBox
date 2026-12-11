// The prompts of the edits — Ajouter, the zone retouch and Commenter — built
// on the server from structured fields (2026-10-19, the owner's prompt
// audit). Each is a PromptSpec (render-profiles.ts): the geometry lock first,
// then the one change asked for, then what stays, laid out for the engine.
//
// An edit keeps the image's own light. Until then an Ajouter on a render made
// with a light re-sent that light's short text and lost "keep everything
// else" on the way; without one, it kept it. One path now, the same
// protections whatever the source, and the light of a version never drifts
// from the one before (audit R6, R7).
//
// Commenter runs on either engine since 2026-12-11 (annotations.ts).
import 'server-only';
import type { EngineName } from './engines/types';
import { regionOf, type Annotation } from './annotations';
import { describeZone, type EditZone } from './describe-zone';
import {
  BASE_CHECK,
  GEOMETRY_LOCK,
  checkFor,
  formatPrompt,
  projectMaterialLines,
  toPromptLine,
  type PromptSection,
} from './render-profiles';

const KEEP_LIGHT: PromptSection = {
  title: 'LIGHT',
  visio:
    "Light: keep the image's existing light, time of day and color balance unchanged; light the change with that same light, with matching shadows and reflections.",
  pixel: [
    '- Keep the existing light, time of day and color balance unchanged.',
    '- Light the change with that same light, with matching shadows and reflections.',
  ],
};

const KEEP_MATERIALS =
  'Keep every other material, color and finish exactly as in the source image.';

function materialsSection(materials: readonly { face: string; valeur: string }[]): PromptSection {
  const lines = [KEEP_MATERIALS, ...projectMaterialLines(materials)];
  return { title: 'MATERIALS', visio: lines.join('\n'), pixel: lines };
}

/** What makes an added element look photographed with the scene instead of
 *  pasted on it (2026-12-10, after the owner's VizMaker prompts). */
const INTEGRATION_LINES = [
  '- Scale: real-world size, read from the doors, steps, railings and furniture nearby, and from its distance to the camera.',
  '- Contact: it rests fully on the surface that carries it, with a soft dark contact shadow exactly where it touches; soft surfaces give way slightly under its weight.',
  '- Light: the same direction, color and softness as the scene; it casts its shadow the same way as the existing shadows and appears in reflective surfaces nearby.',
  '- Depth: whatever stands in front of it hides it; it never hides an entrance or the main lines of the architecture unless its place requires it.',
  '- Finish: the same sharpness, grain, contrast and color balance as the source image, as if it had been there when the photograph was taken.',
];

const INTEGRATION: PromptSection = {
  title: 'INTEGRATION',
  visio: ['Integration:', ...INTEGRATION_LINES].join('\n'),
  pixel: INTEGRATION_LINES,
};

/** The images an edit sends after the source (image 1), in this order: the
 *  marked copy, the bar's reference, then the photos joined to points. */
export interface EditImages {
  marked?: boolean | undefined;
  reference?: boolean | undefined;
}

/** "- Marker 1, at 20% from the left…: comment", with its photo's number. */
function markerLines(
  annotations: readonly Annotation[],
  images: EditImages,
  photoUse: string,
): string[] {
  const firstPhoto = 2 + (images.marked ? 1 : 0) + (images.reference ? 1 : 0);
  return annotations.map((a, i) => {
    const photo = a.photo === undefined ? '' : ` (${photoUse} image ${firstPhoto + a.photo})`;
    const o = a.object;
    const target = o
      ? ` on the ${toPromptLine(o.label)} only (the object inside the box from ${Math.round(o.x)}% to ${Math.round(o.x + o.width)}% from the left and ${Math.round(o.y)}% to ${Math.round(o.y + o.height)}% from the top; leave everything outside it unchanged)`
      : '';
    return `- Marker ${i + 1}, at ${Math.round(a.x)}% from the left, ${Math.round(a.y)}% from the top (${regionOf(a.x, a.y)})${target}: ${toPromptLine(a.comment)}${photo}`;
  });
}

const MARKED_COPY =
  'Image 2 is the same picture with numbered markers drawn on it: each number shows exactly where the matching line applies. Do not reproduce the markers in the result.';
const BY_COORDINATES =
  'Each line is anchored to a point given in percent from the top-left corner of the image.';
const PHOTO_RULE =
  'A photo named beside a line shows appearance only: never copy its background, framing, light or any other object.';

/**
 * Ajouter: the element described in the bar, or one element per point placed
 * on the image (2026-12-10), each with an optional photo.
 */
export function buildAddElementPrompt(input: {
  engine: EngineName;
  instruction: string;
  materials: readonly { face: string; valeur: string }[];
  annotations?: readonly Annotation[] | undefined;
  images?: EditImages | undefined;
}): string {
  const images = input.images ?? {};
  const points = input.annotations ?? [];
  const text = toPromptLine(input.instruction);
  const referenceNumber = images.marked ? 3 : 2;
  const request: string[] = [];
  const sections: PromptSection[] = [];
  if (points.length > 0) {
    request.push(
      'Only add the numbered elements below, one per line, each at its own point: the point is where the element stands or is fixed.',
      images.marked ? MARKED_COPY : BY_COORDINATES,
    );
    const lines = markerLines(points, images, 'it looks like');
    if (text) lines.push(`- For all of them: ${text}`);
    if (images.reference) {
      lines.push(
        `- Image ${referenceNumber} shows the appearance of the elements that have no photo of their own.`,
      );
    }
    if (images.reference || points.some((p) => p.photo !== undefined)) request.push(PHOTO_RULE);
    sections.push({
      title: 'ELEMENTS',
      visio: ['Elements to add:', ...lines].join('\n'),
      pixel: lines,
    });
  } else {
    request.push(`Only add: ${text}.`);
    if (images.reference) {
      request.push(
        `Image ${referenceNumber} is a reference for that element's appearance only: never copy its background, framing, light or any other object.`,
      );
    }
    request.push('Place it where the request says, or else at a believable position.');
  }
  request.push('Everything else must remain faithful to the source image.');
  return formatPrompt(input.engine, {
    kind: 'edit',
    lock: GEOMETRY_LOCK,
    request,
    sections: [...sections, INTEGRATION, KEEP_LIGHT, materialsSection(input.materials)],
    avoid:
      "a pasted or floating look, a wrong scale, copying a reference image's background or light, changing the framing, relighting the scene, adding anything else",
    check: `geometry unchanged, openings unchanged, materials unchanged, nothing new except the requested element${points.length > 1 ? 's' : ''}${images.marked ? ', no marker drawn in the result' : ''}`,
  });
}

/** The zone retouch (no longer offered in the interface; the route keeps it). */
export function buildZonePrompt(input: {
  engine: EngineName;
  zone: EditZone;
  instruction: string;
  materials: readonly { face: string; valeur: string }[];
}): string {
  const change = toPromptLine(input.instruction);
  return formatPrompt(input.engine, {
    kind: 'edit',
    lock: GEOMETRY_LOCK,
    request: [
      describeZone(input.zone),
      `Requested change there: "${change}". Words such as improve, modernise or make it nicer are not permission to change the design.`,
    ],
    sections: [KEEP_LIGHT, materialsSection(input.materials)],
    check: checkFor(BASE_CHECK, true),
  });
}

/**
 * Commenter's own lock (2026-12-10). GEOMETRY_LOCK forbade any new opening or
 * volume, and so fought a comment such as « ajoute une fenêtre ici ».
 */
export const COMMENT_LOCK =
  'Each numbered change below is an explicit instruction: apply it fully, even when it adds, removes or reshapes an architectural element, changes an opening or replaces a material. Everything the changes do not name is preserved exactly: geometry, proportions, openings, roof shape, camera angle, framing and perspective, furniture, objects, light and every other material. Keep vertical lines straight.';

/**
 * Commenter: numbered points, each tied to its comment, its photo if it has
 * one, and a coarse region name so the edit lands without the marked copy.
 */
export function buildAnnotationPrompt(input: {
  engine: EngineName;
  annotations: readonly Annotation[];
  /** Optional note that applies to the whole set (the command-bar text). */
  instruction?: string | undefined;
  /** True when the marked copy is attached as the second image. */
  withMarkedImage: boolean;
}): string {
  const changes = markerLines(
    input.annotations,
    { marked: input.withMarkedImage },
    'use the material or object shown in',
  );
  const note = input.instruction ? toPromptLine(input.instruction) : '';
  if (note) changes.push(`- Overall note: ${note}`);
  const fit = [
    '- A change covers the whole element its marker points at (the whole wall, the whole roof, the whole object), unless the comment limits it.',
    '- A new material follows the perspective of its surface, at its real scale, with its joints aligned to the edges.',
    '- Whatever is removed leaves the surface behind it complete, with no trace or shadow of it.',
    '- Whatever changes takes the existing light, with matching shadows, reflections, sharpness and grain.',
    '- A colour given as a hex code (#RRGGBB) is matched exactly; a text is written with the exact words, spelling and font asked for, following the perspective of its surface.',
    '- An element that is moved leaves its old place complete, and takes the light of its new place.',
  ];
  return formatPrompt(input.engine, {
    kind: 'edit',
    lock: COMMENT_LOCK,
    request: [
      'Apply only the numbered changes below, each one at its own place.',
      input.withMarkedImage ? MARKED_COPY : BY_COORDINATES,
      ...(input.annotations.some((a) => a.photo !== undefined) ? [PHOTO_RULE] : []),
    ],
    sections: [
      { title: 'CHANGES', visio: changes.join('\n'), pixel: changes },
      { title: 'INTEGRATION', visio: fit.join('\n'), pixel: fit },
    ],
    check:
      'every numbered change is applied at its marker; geometry, openings, materials, objects, light and framing are unchanged everywhere else; no marker drawn in the result',
  });
}
