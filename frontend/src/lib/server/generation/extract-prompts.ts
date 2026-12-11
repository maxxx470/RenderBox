// The words sent for « Fond transparent » and « Calques » (see extract.ts).
import 'server-only';
import { toPromptLine } from './render-profiles';

export function cutoutPrompt(instruction?: string): string {
  const line = instruction ? toPromptLine(instruction) : '';
  return [
    line
      ? `Isolate this from image 1: "${line}".`
      : 'Isolate the main building of image 1 (or the main piece of furniture for an interior), with everything attached to it.',
    'Keep it exactly as it is: same shape, proportions, materials, colors, angle and light. If something hides a part of it, complete that part logically.',
    'It is whole, with clean precise edges, on a fully transparent background, nothing else with it.',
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
