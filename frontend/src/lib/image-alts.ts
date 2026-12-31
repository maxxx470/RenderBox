// What each public picture shows, for search engines and screen readers
// (2026-12-31). Written by LOOKING at every file: replace a picture and its
// line has to be rewritten. A picture without a line falls back to the text
// the page gives it.
import type { Locale } from '@/lib/i18n/dictionaries';

const ALTS: Record<string, Record<Locale, string>> = {
  // /galerie
  '/galerie/plan-3d-1.webp': {
    fr: 'Plan 3D d’un appartement meublé vu de dessus : trois chambres, séjour, cuisine et balcon',
    en: '3D floor plan of a furnished apartment from above: three bedrooms, living room, kitchen and balcony',
  },
  '/galerie/plan-3d-2.webp': {
    fr: 'Plan 3D d’une maison de plain-pied avec terrasse, piscine et jardin',
    en: '3D floor plan of a single-storey house with terrace, pool and garden',
  },
  '/galerie/eclate-1.webp': {
    fr: 'Axonométrie éclatée d’une maison : toiture, charpente, vitrages, étage, rez-de-chaussée et fondations',
    en: 'Exploded axonometric of a house: roof, roof structure, glazing, first floor, ground floor and foundations',
  },
  '/galerie/eclate-2.webp': {
    fr: 'Axonométrie éclatée d’une maison en bois : toit, isolation, bardage, ossature, terrasse et fondations',
    en: 'Exploded axonometric of a timber house: roof, insulation, cladding, timber frame, deck and foundations',
  },
  '/galerie/analyse-1.webp': {
    fr: 'Planche d’analyse d’une maison en bord de mer : perspective, volumes, plan, coupe et matériaux',
    en: 'Concept analysis board of a coastal house: perspective, massing steps, plan, section and materials',
  },
  '/galerie/analyse-2.webp': {
    fr: 'Planche d’analyse d’une bibliothèque en brique : plan, coupe, étapes du volume et matériaux',
    en: 'Concept analysis board of a brick library: plan, section, massing steps and materials',
  },
  '/galerie/isometrie-1.webp': {
    fr: 'Maquette isométrique de logements en gradins, en bois et béton, avec un grand escalier',
    en: 'Isometric model of stepped housing in timber and concrete, with a long stair',
  },
  '/galerie/isometrie-2.webp': {
    fr: 'Maquette isométrique d’un équipement public en bois autour d’une cour en gradins',
    en: 'Isometric model of a timber public building around a stepped courtyard',
  },
  '/galerie/esquisse-1.webp': {
    fr: 'Schéma d’accès d’un immeuble en volumes blancs : entrée principale, entrée des voitures et accès rue',
    en: 'Access diagram of a building in white volumes: main entrance, car entrance and street access',
  },
  '/galerie/esquisse-2.webp': {
    fr: 'Schéma d’accès annoté en vue verticale : jardin en toiture, entrée arrière et entrée des voitures',
    en: 'Annotated access diagram in a vertical view: roof garden, back yard entrance and car entrance',
  },
  '/galerie/croquis-maison.webp': {
    fr: 'Croquis à la main d’une maison à étage en bois, en porte-à-faux au-dessus d’une piscine',
    en: 'Hand sketch of a two-storey timber house cantilevered above a pool',
  },
  '/galerie/rendu-maison.webp': {
    fr: 'Rendu photoréaliste au crépuscule de la maison en bois du croquis, avec sa piscine',
    en: 'Photorealistic dusk render of the sketched timber house, with its pool',
  },
  '/galerie/croquis-salon.webp': {
    fr: 'Croquis au trait d’un salon avec poutres, bibliothèque et baie vitrée sur le jardin',
    en: 'Line sketch of a living room with beams, bookshelves and a glazed door to the garden',
  },
  '/galerie/rendu-salon.webp': {
    fr: 'Rendu photoréaliste du salon du croquis : poutres en bois, bibliothèque et lumière du jour',
    en: 'Photorealistic render of the sketched living room: timber beams, bookshelves and daylight',
  },
  '/galerie/jour-ext-1.webp': {
    fr: 'Rendu extérieur de jour d’un immeuble de logements aux balcons plantés',
    en: 'Daytime exterior render of an apartment building with planted balconies',
  },
  '/galerie/jour-ext-2.webp': {
    fr: 'Rendu extérieur de jour d’une maison en pierre avec piscine, au milieu des oliviers face à la mer',
    en: 'Daytime exterior render of a stone house with a pool among olive trees, facing the sea',
  },
  '/galerie/jour-ext-3.webp': {
    fr: 'Vue de dessus de maisons en terre aux toits plantés, au bord d’une crique',
    en: 'Top view of earth-coloured houses with planted roofs beside a cove',
  },
  '/galerie/jour-ext-4.webp': {
    fr: 'Rendu extérieur d’une terrasse couverte en bois le long d’une piscine et d’une forêt',
    en: 'Exterior render of a covered timber terrace along a pool and a forest',
  },
  '/galerie/jour-int-1.webp': {
    fr: 'Rendu intérieur de jour d’un salon avec canapé vert et grande baie sur le jardin',
    en: 'Daytime interior render of a living room with a green sofa and a large window to the garden',
  },
  '/galerie/jour-int-2.webp': {
    fr: 'Rendu intérieur d’un coin repos en enduit clair, avec une fenêtre sur la mer',
    en: 'Interior render of a pale plaster resting nook with a window to the sea',
  },
  '/galerie/jour-int-3.webp': {
    fr: 'Rendu intérieur d’un atrium blanc sous verrière, avec un arbre en fleurs au centre',
    en: 'Interior render of a white atrium under a glass roof, with a blossoming tree in the middle',
  },
  '/galerie/jour-int-4.webp': {
    fr: 'Rendu intérieur d’un pavillon vitré au sol rouge, avec un salon encastré face à des arches en pierre',
    en: 'Interior render of a glass pavilion with a red floor and a sunken lounge facing stone arches',
  },
  '/galerie/nuit-ext-1.webp': {
    fr: 'Rendu de nuit, vu de dessus, de maisons éclairées au bord d’une crique',
    en: 'Night render from above of lit houses beside a cove',
  },
  '/galerie/nuit-ext-2.webp': {
    fr: 'Rendu au crépuscule d’une maison en terre aux fenêtres allumées, sur des murs en pierre',
    en: 'Dusk render of an earth house with lit windows, set on stone walls',
  },
  '/galerie/nuit-ext-3.webp': {
    fr: 'Rendu au coucher du soleil d’un long bassin sous un auvent, bordé de transats et de palmiers',
    en: 'Sunset render of a long pool under a canopy, lined with loungers and palm trees',
  },
  '/galerie/nuit-ext-4.webp': {
    fr: 'Rendu de nuit d’un immeuble étroit à façade végétalisée entre deux bâtiments anciens',
    en: 'Night render of a narrow building with a planted façade between two older buildings',
  },
  '/galerie/nuit-int-1.webp': {
    fr: 'Rendu intérieur de nuit d’un bar d’hôtel avec comptoir éclairé et fauteuils',
    en: 'Night interior render of a hotel bar with a lit counter and lounge seats',
  },
  '/galerie/nuit-int-2.webp': {
    fr: 'Rendu intérieur au crépuscule d’un grand salon à colonnes ouvert sur la mer',
    en: 'Dusk interior render of a tall columned lounge open to the sea',
  },
  '/galerie/nuit-int-3.webp': {
    fr: 'Rendu intérieur de nuit d’un hall d’accueil en bois sombre et marbre',
    en: 'Night interior render of a reception lobby in dark timber and marble',
  },
  '/galerie/nuit-int-4.webp': {
    fr: 'Rendu intérieur de nuit d’une chambre sombre avec tête de lit éclairée',
    en: 'Night interior render of a dark bedroom with a lit headboard',
  },
  // /vitrine
  '/vitrine/ameliorer.webp': {
    fr: 'Même maison avant et après amélioration : rendu terne à gauche, lumière et matières réalistes à droite',
    en: 'The same house before and after enhancement: flat render on the left, realistic light and materials on the right',
  },
  '/vitrine/esquisse-rendu.webp': {
    fr: 'Villa contemporaine moitié dessin au trait, moitié rendu photoréaliste',
    en: 'Contemporary villa, half line drawing and half photorealistic render',
  },
  '/vitrine/immeuble-nuit.webp': {
    fr: 'Rendu de nuit d’un immeuble de logements aux balcons et fenêtres éclairés',
    en: 'Night render of an apartment building with lit balconies and windows',
  },
  '/vitrine/plan-3d.webp': {
    fr: 'Plan 3D aménagé d’un appartement de deux chambres avec terrasse plantée',
    en: 'Furnished 3D floor plan of a two-bedroom apartment with a planted terrace',
  },
  '/vitrine/residence-abidjan.webp': {
    fr: 'Rendu extérieur d’une résidence à trois niveaux avec balcons plantés, palmiers et piscine',
    en: 'Exterior render of a three-level residence with planted balconies, palm trees and a pool',
  },
  '/vitrine/sejour-lin.webp': {
    fr: 'Rendu intérieur d’un séjour clair avec canapé en lin et grandes baies vitrées',
    en: 'Interior render of a bright living room with a linen sofa and tall windows',
  },
  // /avant-apres
  '/avant-apres/exterieur-croquis-v2.webp': {
    fr: 'Croquis à la main d’une villa de plain-pied avec abri de voiture et palmiers',
    en: 'Hand sketch of a single-storey villa with a carport and palm trees',
  },
  '/avant-apres/exterieur-croquis-rendu-v2.webp': {
    fr: 'Rendu photoréaliste de la villa du croquis : mêmes volumes, pierre, bois et palmiers',
    en: 'Photorealistic render of the sketched villa: same volumes, stone, timber and palm trees',
  },
  '/avant-apres/exterieur-maquette-v2.webp': {
    fr: 'Capture d’une maquette 3D de villa avec piscine et pergola, avant le rendu',
    en: 'Screenshot of a 3D villa model with pool and pergola, before rendering',
  },
  '/avant-apres/exterieur-rendu-v2.webp': {
    fr: 'Rendu photoréaliste de la même villa, avec piscine, pergola en bois et oliviers',
    en: 'Photorealistic render of the same villa, with pool, timber pergola and olive trees',
  },
  '/avant-apres/interieur-croquis.webp': {
    fr: 'Croquis à la main d’un salon avec poutres, bibliothèque et cuisine ouverte',
    en: 'Hand sketch of a living room with beams, bookshelves and an open kitchen',
  },
  '/avant-apres/interieur-rendu.webp': {
    fr: 'Rendu photoréaliste du même salon : bois clair, tapis, fauteuil en cuir et lumière du jour',
    en: 'Photorealistic render of the same living room: pale timber, rug, leather armchair and daylight',
  },
  // /hero (the landing's first cards)
  '/hero/jour-exterieur.webp': {
    fr: 'Rendu extérieur de jour d’une villa avec piscine',
    en: 'Daytime exterior render of a villa with a pool',
  },
  '/hero/jour-interieur.webp': {
    fr: 'Rendu intérieur de jour d’une chambre traversée par le soleil',
    en: 'Daytime interior render of a sunlit bedroom',
  },
  '/hero/nuit-exterieur.webp': {
    fr: 'Rendu de nuit d’une façade sur rue aux fenêtres allumées',
    en: 'Night render of a street façade with lit windows',
  },
  '/hero/nuit-interieur.webp': {
    fr: 'Rendu intérieur de nuit d’une chambre éclairée par une applique',
    en: 'Night interior render of a bedroom lit by a wall lamp',
  },
  '/hero/esquisse.webp': {
    fr: 'Schéma blanc annoté d’un bâtiment en volumes simples',
    en: 'Annotated white diagram of a building in simple volumes',
  },
  // /metiers
  '/metiers/architectes.webp': {
    fr: 'Trois variantes du même volume, en bois, en béton et en blanc',
    en: 'Three variants of the same volume, in timber, concrete and white',
  },
  '/metiers/ingenieurs.webp': {
    fr: 'Structure d’un immeuble : poteaux et dalles d’un côté, façade vitrée de l’autre',
    en: 'Building structure: columns and slabs on one side, glazed façade on the other',
  },
  '/metiers/dessinateurs.webp': {
    fr: 'Plan dessiné au crayon d’où sort le volume d’une maison',
    en: 'Pencil plan with the volume of a house rising from it',
  },
  '/metiers/promoteurs.webp': {
    fr: 'Immeuble en maquette au-dessus d’un terrain vide borné',
    en: 'Model building floating above an empty staked plot',
  },
  // /vitrine/possibles-v2 (the landing's carousel)
  ...Object.fromEntries(
    (
      [
        [
          '01',
          'Coupe en perspective d’une maison à trois niveaux, de nuit',
          'Perspective section of a three-level house at night',
        ],
        [
          '02',
          'Coupe technique cotée d’une maison à étage',
          'Dimensioned technical section of a two-storey house',
        ],
        [
          '03',
          'Planche de style d’un salon terracotta : palette, matériaux et meubles',
          'Style board of a terracotta living room: palette, materials and furniture',
        ],
        [
          '04',
          'Même cuisine sous six lumières, du matin au soir',
          'The same kitchen in six lights, from morning to evening',
        ],
        [
          '05',
          'Planche d’étude de la lumière d’une chambre au coucher du soleil',
          'Lighting analysis board of a bedroom at sunset',
        ],
        [
          '06',
          'Axonométrie éclatée d’une maison avec toit végétalisé et piscine',
          'Exploded axonometric of a house with a green roof and a pool',
        ],
        [
          '07',
          'Quatre gros plans après la pluie : voiture, herbe, feuille et brique',
          'Four close-ups after the rain: car, grass, leaf and brick',
        ],
        [
          '08',
          'Plan 3D aménagé d’un appartement de trois chambres',
          'Furnished 3D floor plan of a three-bedroom apartment',
        ],
        [
          '09',
          'Rendu d’une villa à toit débordant par grand soleil',
          'Render of a villa with an overhanging roof in full sun',
        ],
        [
          '10',
          'La même villa sous la pluie, avec les lumières allumées',
          'The same villa in the rain, with the lights on',
        ],
        [
          '11',
          'Planche de matériaux d’une chambre : enduit, chêne, lin et rotin',
          'Material board of a bedroom: plaster, oak, linen and rattan',
        ],
        [
          '12',
          'Quatre détails intérieurs : vasque, lin, feuille et terre cuite',
          'Four interior details: basin, linen, leaf and terracotta',
        ],
        [
          '13',
          'Planche de cadrages d’une salle à manger contemporaine',
          'Composition study board of a contemporary dining room',
        ],
        [
          '14',
          'Coupe isométrique d’une maison de ville avec toit-terrasse',
          'Isometric cutaway of a townhouse with a roof terrace',
        ],
        [
          '15',
          'Rendu d’une villa tropicale avec piscine au coucher du soleil',
          'Render of a tropical villa with a pool at sunset',
        ],
        [
          '16',
          'Deux variantes de plan coté pour la même maison',
          'Two dimensioned plan variants for the same house',
        ],
        [
          '17-fr',
          'Terrain vide, bâtiment seul, puis bâtiment intégré dans la rue',
          'Empty plot, building alone, then the building set in its street',
        ],
        [
          '17-en',
          'Terrain vide, bâtiment seul, puis bâtiment intégré dans la rue',
          'Empty plot, building alone, then the building set in its street',
        ],
        [
          '18',
          'Rendu intérieur de nuit d’un salon en bois avec cheminée',
          'Night interior render of a timber living room with a fireplace',
        ],
        [
          '19',
          'Vue aérienne d’un ensemble de villas autour d’une piscine',
          'Aerial view of a group of villas around a pool',
        ],
        [
          '20',
          'Rendu intérieur d’une chambre claire aux grands rideaux',
          'Interior render of a bright bedroom with tall curtains',
        ],
      ] as const
    ).map(([n, fr, en]) => [`/vitrine/possibles-v2/rendu-${n}.webp`, { fr, en }]),
  ),
};

export function imageAlt(src: string, locale: Locale, fallback: string): string {
  return ALTS[src]?.[locale] ?? fallback;
}
