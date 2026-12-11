import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { detectPrompt, MAX_OBJECTS, parseObjects } from './detect-objects';
import { buildAnnotationPrompt } from './edit-prompts';

describe('parseObjects', () => {
  it('turns Gemini boxes [ymin, xmin, ymax, xmax] on 0-1000 into % boxes', () => {
    const out = parseObjects(
      'Voici :\n```json\n[{"label":"Arbre","box_2d":[300,100,700,250]}]\n```',
    );
    expect(out).toEqual([{ label: 'arbre', x: 10, y: 30, width: 15, height: 40 }]);
  });

  it('skips malformed items, tiny boxes and the whole frame', () => {
    const out = parseObjects(
      JSON.stringify([
        { label: 'ok', box_2d: [0, 0, 500, 500] },
        { label: 'tiny', box_2d: [10, 10, 12, 12] },
        { label: 'all', box_2d: [0, 0, 1000, 1000] },
        { label: '', box_2d: [0, 0, 500, 500] },
        { box_2d: [0, 0, 500, 500] },
        { label: 'bad', box_2d: [1, 2] },
      ]),
    );
    expect(out.map((o) => o.label)).toEqual(['ok']);
  });

  it('answers nothing when there is no JSON array', () => {
    expect(parseObjects('sorry')).toEqual([]);
    expect(parseObjects('[not json]')).toEqual([]);
  });

  it(`keeps at most ${MAX_OBJECTS} objects`, () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      label: `o${i}`,
      box_2d: [0, 0, 300, 300],
    }));
    expect(parseObjects(JSON.stringify(many))).toHaveLength(MAX_OBJECTS);
  });

  it('asks the labels in the visitor language', () => {
    expect(detectPrompt('fr')).toContain('in French');
    expect(detectPrompt('en')).toContain('in English');
  });
});

describe('a picked object in the Commenter prompt', () => {
  it('names the object and its box, and keeps the rest unchanged', () => {
    const prompt = buildAnnotationPrompt({
      engine: 'nanobanana',
      withMarkedImage: true,
      annotations: [
        {
          x: 17.5,
          y: 50,
          comment: 'Supprimer cet élément',
          object: { label: 'arbre', x: 10, y: 30, width: 15, height: 40 },
        },
      ],
    });
    expect(prompt).toContain('on the arbre only');
    expect(prompt).toContain('from 10% to 25% from the left and 30% to 70% from the top');
  });
});
