// The prompts of « Vues » (views.ts). Nano Banana 3 reads plain sentences, and
// Google's advice for an edit is to say what stays fixed: each prompt names
// what changes (the frame, the camera, the light), then what does not.
import 'server-only';
import { toPromptLine } from './render-profiles';
import type { AngleKey, PackShot } from './views';

const SAME_PROJECT =
  'It is the same project: same volumes, number of floors, roof, openings, proportions, materials, colors, furniture, planting and objects. Nothing is redesigned, added or removed.';
const PHOTO =
  'The result is a real architectural photograph: true materials with their fine texture, natural light and shadows, straight verticals, no text, no watermark, no 3D-software look.';
const GROUND_LEVEL =
  'The camera stands on the ground at eye height, about 1.6 m, where a photographer could stand: never an aerial, drone or bird’s-eye view.';

function note(instruction: string | undefined): string[] {
  const line = instruction ? toPromptLine(instruction) : '';
  return line ? [`The client adds: "${line}".`] : [];
}

/** Image 1 is the crop, image 2 the whole picture. */
export function closeupPrompt(instruction?: string): string {
  return [
    'Image 1 is a detail cropped from image 2, a render of an architectural project. Photograph that detail again from close by, as if the photographer had stepped up to it.',
    'Keep the framing of image 1: the same elements at the same places, seen from the same direction. Image 2 only explains what the detail belongs to; do not show more of it than image 1 does.',
    SAME_PROJECT,
    'Replace blur and pixels with the real detail of each surface: grain, joints, fixings, edges, reflections, leaves. Keep the light, time of day and color balance of image 1.',
    PHOTO,
    ...note(instruction),
  ].join('\n');
}

const ANGLES: Record<AngleKey, string> = {
  front:
    'facing the main facade squarely, the camera on its central axis, the facade parallel to the image. If the image is an interior, face its main wall squarely',
  left: 'from the left: the camera has walked around to the left of where it stood, so that the side on the left of the source image is now clearly visible, the main facade seen at an angle beside it. If the image is an interior, stand on the left of the room and look across it',
  right:
    'from the right: the camera has walked around to the right of where it stood, so that the side on the right of the source image is now clearly visible, the main facade seen at an angle beside it. If the image is an interior, stand on the right of the room and look across it',
  street:
    'from the street: a pedestrian on the opposite pavement, the road and the plot edge in the foreground, the whole building in the frame. If the image is an interior, look at the room from its entrance door',
};

export function anglePrompt(input: {
  angle: AngleKey;
  /** A photo or a plan of that side goes along as image 2. */
  withSide: boolean;
  instruction?: string | undefined;
}): string {
  return [
    `Image 1 is a render of an architectural project. Photograph the same project again ${ANGLES[input.angle]}.`,
    'Only the camera moves; the project and everything in it stay where they are. The whole building is in the frame, not cropped.',
    GROUND_LEVEL,
    SAME_PROJECT,
    input.withSide
      ? 'Image 2 shows what that side really looks like (a photo, a drawing or a plan): follow it for the openings and volumes of that side, with the materials and the light of image 1. Never copy its background or its drawing style.'
      : 'A part that image 1 does not show continues the design logically: same materials, same kind of openings, same alignments, nothing spectacular.',
    'Keep the light, weather, time of day and surroundings of image 1.',
    PHOTO,
    ...note(input.instruction),
  ].join('\n');
}

const SAME_FRAME =
  'Keep exactly the same camera position, framing and perspective as the source image.';

const PACK: Record<Exclude<PackShot, 'angle'>, string[]> = {
  day: [
    'Image 1 is a render of an architectural project. Show the same view in soft natural daylight: a clear, lightly clouded sky, the sun fairly low on one side, gentle shadows, neutral white balance. Only the light and the sky change. For an interior, daylight comes in through the windows and the lamps are off.',
    SAME_FRAME,
  ],
  night: [
    'Image 1 is a render of an architectural project. Show the same view just after sunset: a deep blue sky, warm light (about 2800 K) inside the windows and from the light fittings that exist or that such a building has, soft pools of light on the ground. Only the light and the sky change. The building stays readable, never black.',
    SAME_FRAME,
  ],
  closeup_entrance: [
    'Image 1 is a render of an architectural project. Photograph its main entrance from close by: the door, the threshold, the wall around it and what stands beside it fill the frame. For an interior, photograph its main piece of furniture and what stands around it.',
    'Keep the light and time of day of image 1.',
    GROUND_LEVEL,
  ],
  closeup_detail: [
    'Image 1 is a render of an architectural project. Photograph from close by its finest detail away from the main entrance: where two facade materials meet, a terrace, a balcony or a large window. For an interior, photograph a detail of materials and light: a worktop, a lamp, a wall finish.',
    'Keep the light and time of day of image 1.',
    GROUND_LEVEL,
  ],
};

export function packPrompt(shot: PackShot, instruction?: string): string {
  if (shot === 'angle') {
    return [
      'Image 1 is a render of an architectural project. Photograph the same project again from another side: the camera has walked about 45 degrees around it, towards the side image 1 shows best. For an interior, look at the room from its opposite corner.',
      'Only the camera moves; the project and everything in it stay where they are. The whole building is in the frame, not cropped.',
      GROUND_LEVEL,
      SAME_PROJECT,
      'Keep the light, weather, time of day and surroundings of image 1.',
      PHOTO,
      ...note(instruction),
    ].join('\n');
  }
  return [...PACK[shot], SAME_PROJECT, PHOTO, ...note(instruction)].join('\n');
}

/** Only the subject is described (Kie's advice): a word about the ground, even
 *  to refuse it, tends to be drawn. */
export function cutoutPrompt(input: {
  /** Image 2 is the source with marker 1 on the object. */
  marked: boolean;
  instruction?: string | undefined;
}): string {
  const line = input.instruction ? toPromptLine(input.instruction) : '';
  return [
    input.marked
      ? `Isolate one object of image 1: the whole object under marker 1 in image 2${line ? ` ("${line}")` : ''}. The marker itself is not part of the result.`
      : `Isolate one object of image 1: "${line}".`,
    'Keep it exactly as it is: same shape, proportions, materials, colors, angle and light. If something hides a part of it, complete that part logically.',
    'The object is whole, centered, with clean precise edges, nothing else with it.',
  ].join('\n');
}

export function layersPrompt(instruction?: string): string {
  const line = instruction ? toPromptLine(instruction) : '';
  return [
    'Separate this architectural image into layers that are useful to edit it: the building or the main furniture, the planting, the people and vehicles, the other objects. Keep things of the same kind together.',
    ...(line ? [`Elements the client wants apart: "${line}".`] : []),
  ]
    .join('\n')
    .slice(0, 2000);
}
