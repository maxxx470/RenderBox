// The prompt of a render with an ambiance, and Ameliorer's prompt.
//
// THE FOURTEEN AMBIANCES ARE DICTATED TEXTS since 2026-10-25 (owner: « les 28
// textes sont DEFINITIFS ... caractere pour caractere »): each one is the
// owner's own prompt in the language the site is being read in, held in
// ambiance-prompts.ts and sent as it is. What stood here before -- the
// specification's locked blocks (TRANSFORM, BASE DESIGN CONSISTENCY, SITE,
// LIGHTING & MOOD, VEGETATION, SPACE, STYLING, CAMERA, RENDER SPECS, NEGATIVE
// PROMPTS) and the defaults the code filled (Abidjan, the flora, the six
// lights' figures) -- is gone from the prompt: the owner's texts carry their
// own light, materials, vegetation and fidelity clause.
//
// The code adds only two things after that text, both in the wording they
// already had here: the materials recorded on the image (with a pasted
// sheet's lines) and the user's own request. See `ambiancePrompt`.
//
// A material is data, never an instruction: its face and its value are each
// put on ONE line (toPromptLine), so a line break typed or detected inside a
// value cannot start a line of its own in the prompt.
//
// Ameliorer's two prompts (`enhancePrompt`) follow the same layout.
// The same text goes to Nano Banana and ChatGPT, with the source image.
import 'server-only';
import type { Locale } from '@/lib/i18n/dictionaries';
import { ambiancePromptText } from './ambiance-prompts';
import type { PresetKey } from './presets';
import { referenceIntro, referenceLock, toPromptLine } from './render-profiles';
import type { EnhancePromptMode } from './enhance';

/** What {materials} says when the image has none recorded: the engine is
 *  then told nothing, since the ambiance's own text names its materials. */
export const EVERY_MATERIAL_AS_SHOWN = 'every material exactly as shown in the reference image';

// ── Placeholders ────────────────────────────────────────────────────────────

/** {materials}: « element: material », separated by semicolons; each value
 *  on one line, so nothing typed can start a line of its own. */
export function materialsText(materials: readonly { face: string; valeur: string }[]): string {
  const recorded = materials
    .map((m) => ({ face: toPromptLine(m.face), valeur: toPromptLine(m.valeur) }))
    .filter((m) => m.face !== '' && m.valeur !== '')
    .map((m) => `${m.face}: ${m.valeur}`);
  return recorded.length > 0 ? recorded.join('; ') : EVERY_MATERIAL_AS_SHOWN;
}

/** The user's own words as one line, or ''. */
export function userText(...parts: (string | undefined)[]): string {
  return parts
    .map((p) => (p ? toPromptLine(p) : ''))
    .filter(Boolean)
    .join(' ');
}

/** The user's words beside an ambiance. Until 2026-12-10 the line forbade any
 *  change of material, so « façade en brique rouge » was asked for and refused
 *  in the same sentence. Now what the user names is changed, and only that. */
function requestLine(text: string): string[] {
  return text
    ? [
        `User request: ${text}. Apply this request: for what it explicitly names, it takes priority over everything above, materials and colors included. Everything it does not name stays exactly as described above: the geometry, the openings, the framing and every other material.`,
      ]
    : [];
}

// -- The prompt of an ambiance --------------------------------------------

/**
 * What the reference images are for (2026-10-25, owner: « ces images-là
 * permettront à ChatGPT et Nano Banana de savoir quel matériau appliquer au
 * nouveau croquis »). Written in the ambiance's own language, so the engine
 * reads one coherent prompt rather than two.
 *
 * It names the three things the owner asked for -- materials, vegetation,
 * sky -- and, every time, the thing it must NOT take: the reference's
 * geometry. A reference is a picture of another building; without that line
 * the engine reshapes the sketch to match it.
 */
/** The one sentence of the old MATERIALS & TEXTURE block that is still sent:
 *  the materials are data about THIS image, so they outlive the texts. */
const KEEP_MATERIALS =
  'Keep every material exactly as identified: same type, same color, same placement. Only enhance realism: true texture depth, natural micro-variation, correct light response. Do not replace, restyle or invent materials.';

/**
 * The prompt of a render with an ambiance (the menu's fourteen, the fan's
 * templates): the owner's dictated text for that ambiance (ambiance-prompts.ts),
 * in the language the site is being read in, or the user's own version of it
 * when they changed it in the bar -- the bar shows the prompt, so what they
 * read is what runs.
 *
 * TWO THINGS THE CODE STILL PUTS AFTER THAT TEXT, and nothing else:
 *  - the materials recorded on the image and the lines of a pasted sheet,
 *    which are data about this one image and no fixed text can carry;
 *  - the user's own request, the words they typed beside the ambiance.
 * Both keep the wording they already had in this file. Each is left out when
 * empty, so an ambiance alone is sent exactly as the owner wrote it, with
 * nothing before it and nothing after it.
 */
export function ambiancePrompt(input: {
  preset: PresetKey;
  /** The language the prompt is written in. */
  locale: Locale;
  materials: readonly { face: string; valeur: string }[];
  /** The user's own words, already joined (userText). */
  request: string;
  /** The ambiance's text as the user left it in the bar, when they changed
   *  it: it then replaces the owner's text. */
  text?: string | undefined;
  /** How many reference images the engine is actually being handed. */
  referenceCount?: number | undefined;
}): string {
  const materials = materialsText(input.materials);
  return [
    input.text ?? ambiancePromptText(input.preset, input.locale),
    ...referenceIntro(input.referenceCount ?? 0, input.locale),
    ...(materials === EVERY_MATERIAL_AS_SHOWN ? [] : [`Finishes: ${materials}. ${KEEP_MATERIALS}`]),
    ...requestLine(input.request),
    // Last, deliberately: see referenceLock.
    ...referenceLock(input.referenceCount ?? 0, input.locale),
  ].join('\n\n');
}

// ── Améliorer ───────────────────────────────────────────────────────────────

/** What both buttons keep, first as in the ambiances' texts. */
const ENHANCE_KEEP =
  'Keep the exact content of image 1: the same camera position, angle, perspective and framing, every volume, opening, object, person and plant in its exact place, shape and size, the same time of day. Do not redesign, move, add or remove anything.';

/**
 * Améliorer's two AI buttons (owner, 2026-12-10: three simple buttons, the
 * third, « Agrandir », being an upscaler with no prompt, engines/upscale.ts).
 * Laid out like the ambiances' texts. « Plus net » never touches a material.
 */
const ENHANCE_TEXT: Record<EnhancePromptMode, string> = {
  sharp: `Image 1 is a finished image of my architectural project. This is a restoration of image 1, not a new image. ${ENHANCE_KEEP} Keep every material, colour, light and shadow exactly as it is. SHARPNESS: clean, crisp edges on every line of the architecture, window frames, railings and joints. Bring back the fine texture already present in each surface: the grain of wood, the weave of fabric, the joints of stone and tile, the leaves of plants. Remove blur, noise, compression blocks, jagged edges and moiré patterns. FINISH: natural photographic sharpness from the foreground to the background. No halos, no oversharpening, no invented detail, no change of colour or contrast, no text, no watermark.`,
  realistic: `Image 1 is a finished image of my architectural project. Make it look like a real photograph. ${ENHANCE_KEEP} Keep the type and colour of every material. MATERIALS: render each existing material with its true texture. Plaster with a fine, slightly irregular finish and soft tonal variation. Concrete with fine pores and faint formwork marks. Wood with visible grain and small colour differences between boards. Stone, brick and tile with crisp joints, each piece slightly different in tone. Fabric with visible weave and natural folds. Metal with thin, controlled highlights. Glass with slightly distorted reflections of its surroundings, never a perfect mirror. Plants with varied leaves and natural greens. LIGHT AND SHADOWS: keep the direction, colour and time of the existing light and make it physically believable: soft contact shadows where every object touches a surface, shadows that soften with distance, light bouncing gently between surfaces, detail in the darkest and the brightest areas. CAMERA: full-frame architectural camera, vertical lines perfectly vertical, the whole scene in focus. FINISH: high-end architectural magazine photograph, natural exposure, true-to-life colours, very fine film grain. Remove flat CG shading and plastic-looking surfaces. No HDR look, no oversaturation, no oversharpening, no text, no watermark.`,
};

export function enhancePrompt(input: {
  mode: EnhancePromptMode;
  instruction?: string | undefined;
}): string {
  return [ENHANCE_TEXT[input.mode], ...requestLine(userText(input.instruction))].join('\n\n');
}
