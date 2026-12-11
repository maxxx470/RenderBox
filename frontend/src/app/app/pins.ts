// The points placed on an image in Commenter and Ajouter: what one holds, the
// ready-made texts offered in its bubble, and how the set is sent.
import { MAX_ANNOTATION_PHOTOS } from '@/lib/server/generation/annotations';
import { fitForUpload, UPLOAD_FIT } from './fit-upload';

export interface Pin {
  id: string;
  x: number;
  y: number;
  comment: string;
  /** A photo of the material or the object, for this point only. */
  photo?: File | undefined;
  /** The object picked by hovering it (Nano Banana 3 selection, 2026-12-11). */
  object?: PickedObject | undefined;
}

/** An object found on the image: its name and its box in % of the image. */
export interface PickedObject {
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type PinMode = 'retouch' | 'add';

interface QuickText {
  label: { fr: string; en: string };
  /** What lands in the bubble; one ending with a space waits for a word. */
  text: { fr: string; en: string };
}

/** Commenter's shortcuts, then Ajouter's ready elements (2026-12-10). */
export const QUICK_TEXTS: Record<PinMode, readonly QuickText[]> = {
  retouch: [
    {
      label: { fr: 'Supprimer', en: 'Remove' },
      text: { fr: 'Supprimer cet élément', en: 'Remove this element' },
    },
    {
      label: { fr: 'Matériau', en: 'Material' },
      text: { fr: 'Remplacer le matériau par ', en: 'Replace the material with ' },
    },
    {
      label: { fr: 'Couleur', en: 'Colour' },
      text: { fr: 'Changer la couleur en ', en: 'Change the colour to ' },
    },
    // 2026-12-11 — Nano Banana 3 (owner: « intègre tout ça »): move an object,
    // write or restyle a text by naming its font.
    {
      label: { fr: 'Déplacer', en: 'Move' },
      text: { fr: 'Déplacer cet élément vers ', en: 'Move this element to ' },
    },
    {
      label: { fr: 'Texte', en: 'Text' },
      text: {
        fr: 'Écrire le texte « » en police ',
        en: 'Write the text "" in the font ',
      },
    },
  ],
  add: [
    {
      label: { fr: 'Femme', en: 'Woman' },
      text: {
        fr: 'Une femme noire élégante qui marche naturellement',
        en: 'An elegant Black woman walking naturally',
      },
    },
    {
      label: { fr: 'Homme', en: 'Man' },
      text: {
        fr: 'Un homme noir en tenue de ville, debout, détendu',
        en: 'A Black man in smart casual clothes, standing, relaxed',
      },
    },
    {
      label: { fr: 'Famille', en: 'Family' },
      text: {
        fr: 'Une famille noire, deux parents et un enfant, qui marchent ensemble',
        en: 'A Black family, two parents and a child, walking together',
      },
    },
    {
      label: { fr: 'Voiture', en: 'Car' },
      text: {
        fr: 'Une berline moderne gris foncé, garée',
        en: 'A modern dark grey saloon, parked',
      },
    },
    {
      label: { fr: 'Palmier', en: 'Palm tree' },
      text: { fr: 'Un grand palmier royal', en: 'A tall royal palm' },
    },
    {
      label: { fr: 'Arbre', en: 'Tree' },
      text: { fr: 'Un arbre adulte au feuillage dense', en: 'A mature tree with dense foliage' },
    },
    {
      label: { fr: 'Plante', en: 'Plant' },
      text: {
        fr: 'Une grande plante tropicale dans un pot en béton',
        en: 'A large tropical plant in a concrete pot',
      },
    },
    {
      label: { fr: 'Canapé', en: 'Sofa' },
      text: {
        fr: 'Un canapé contemporain en tissu beige',
        en: 'A contemporary sofa in beige fabric',
      },
    },
    {
      label: { fr: 'Table', en: 'Table' },
      text: {
        fr: 'Une table en bois clair avec quatre chaises',
        en: 'A light wood table with four chairs',
      },
    },
    {
      label: { fr: 'Lampe', en: 'Lamp' },
      text: { fr: 'Un lampadaire design allumé', en: 'A designer floor lamp, switched on' },
    },
  ],
};

/** The points that say something: the ones sent. */
export function writtenPins(pins: readonly Pin[]): Pin[] {
  return pins.filter((p) => p.comment.trim());
}

export function photoCount(pins: readonly Pin[]): number {
  return pins.filter((p) => p.photo).length;
}

/**
 * The points and their photos, as the edit route reads them: `annotations`,
 * then photo0, photo1… in the order the points name them. The server draws
 * the numbered copy itself (generation/marked-image.ts).
 */
export async function appendPins(form: FormData, pins: readonly Pin[]): Promise<void> {
  const written = writtenPins(pins);
  if (written.length === 0) return;
  const photos: File[] = [];
  const annotations = written.map((p) => {
    const point = {
      x: p.x,
      y: p.y,
      comment: p.comment.trim(),
      ...(p.object ? { object: p.object } : {}),
    };
    if (!p.photo || photos.length >= MAX_ANNOTATION_PHOTOS) return point;
    photos.push(p.photo);
    return { ...point, photo: photos.length - 1 };
  });
  form.append('annotations', JSON.stringify(annotations));
  for (const [i, photo] of photos.entries()) {
    form.append(`photo${i}`, await fitForUpload(photo, UPLOAD_FIT.reference));
  }
}
