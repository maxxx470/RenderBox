// One sentence per batch of /exemple, and the use-case page it leads to
// (2026-12-31): the page was thirty-two pictures and almost no words.
import type { Locale } from '@/lib/i18n/dictionaries';
import type { GalleryBatch } from './gallery';

export const BATCH_COPY: Partial<
  Record<GalleryBatch['key'], { text: Record<Locale, string>; slug: string }>
> = {
  plan_3d: {
    slug: 'plan-2d-en-3d',
    text: {
      fr: 'Un plan de niveau devient une vue de dessus meublée. Le client lit les pièces et les circulations sans savoir lire un plan.',
      en: 'A floor plan becomes a furnished top view. The client reads the rooms and the circulation without knowing how to read a plan.',
    },
  },
  eclate: {
    slug: 'axonometrie-eclatee',
    text: {
      fr: 'Le bâtiment est séparé en couches, des fondations à la toiture, avec le nom de chaque partie. Utile pour expliquer une structure ou un mode constructif.',
      en: 'The building is split into layers, from foundations to roof, with each part named. Useful to explain a structure or a building method.',
    },
  },
  analyse: {
    slug: 'planche-analyse',
    text: {
      fr: 'Une seule planche réunit la perspective, les étapes du volume, le plan, la coupe et les matériaux. Elle sert de base à un dossier de concours ou à un rendu d’école.',
      en: 'A single board brings together the perspective, the massing steps, the plan, the section and the materials. A base for a competition file or a studio submission.',
    },
  },
  isometrie: {
    slug: 'maquette-isometrique',
    text: {
      fr: 'Le projet est montré comme une maquette posée sur une table, en bois et en blanc. Les volumes et les niveaux se lisent d’un coup d’œil.',
      en: 'The project is shown like a model on a table, in timber and white. Volumes and levels read at a glance.',
    },
  },
  esquisse: {
    slug: 'schema-acces',
    text: {
      fr: 'Des volumes blancs et des flèches annotées : entrée principale, entrée des voitures, accès depuis la rue. Le bon format quand il est trop tôt pour parler de matériaux.',
      en: 'White volumes and annotated arrows: main entrance, car entrance, access from the street. The right format when it is too early to talk about materials.',
    },
  },
  croquis: {
    slug: 'croquis-en-rendu',
    text: {
      fr: 'À gauche le dessin de départ, à droite le rendu. Les murs, les ouvertures et le cadrage du croquis sont gardés ; l’IA ajoute la matière et la lumière.',
      en: 'The starting drawing on the left, the render on the right. The sketch’s walls, openings and framing are kept; the AI adds material and light.',
    },
  },
  jour_ext: {
    slug: 'rendu-exterieur-jour',
    text: {
      fr: 'Façades en lumière de jour, avec ciel, ombres et végétation : immeuble, maison en pierre, terrasse couverte.',
      en: 'Façades in daylight, with sky, shadows and planting: apartment building, stone house, covered terrace.',
    },
  },
  jour_int: {
    slug: 'rendu-interieur',
    text: {
      fr: 'Des pièces éclairées par leurs fenêtres, du petit coin repos au grand atrium sous verrière.',
      en: 'Rooms lit by their windows, from a small resting nook to a large atrium under a glass roof.',
    },
  },
  nuit_ext: {
    slug: 'rendu-nuit',
    text: {
      fr: 'Le bâtiment au crépuscule ou de nuit : fenêtres allumées, éclairage des murs et reflets dans l’eau.',
      en: 'The building at dusk or by night: lit windows, wall lighting and reflections in the water.',
    },
  },
  nuit_int: {
    slug: 'rendu-interieur',
    text: {
      fr: 'Bar, hall d’accueil, salon et chambre, éclairés seulement par leurs lampes.',
      en: 'Bar, reception lobby, lounge and bedroom, lit only by their own lamps.',
    },
  },
};
