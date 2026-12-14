// The movements, the moving things and the intensities — the part of the
// preservation engine the BROWSER needs (2026-11-07).
//
// Split out of video-prompt.ts, which is `server-only`, for the same reason
// ambiance-text.ts is client-safe: the command bar shows these names and
// prices the request before the click. The English sentences travel with
// their labels on purpose — what the user picks and what the engine is told
// must be one object, so a renamed label can never drift from the
// instruction it sends.
//
// buildVideoPrompt stays server-side: the browser chooses keys, never a
// prompt. The server assembles the preservation block, the camera, the
// environment and the user's words in the order that matters.

/**
 * The twelve camera movements of the owner's brief.
 *
 * The brief is explicit that these are not controls: « Ces mouvements
 * doivent être traduits en instructions adaptées au modèle sélectionné. Ils
 * ne doivent pas être présentés comme des contrôles physiques garantis. »
 * So the interface says the movement is asked for, never that it is applied.
 */
export const CAMERA_MOVES = {
  // « Aucun mouvement », first and chosen by default (owner, 2026-12-14: an
  // image with people on it, where only the people should move). It is the
  // former « Caméra fixe », renamed — same key, same instruction.
  static: {
    fr: 'Aucun mouvement',
    en: 'No movement',
    shortFr: 'Aucun',
    shortEn: 'None',
    prompt:
      'The camera remains completely static, locked on a tripod. No pan, tilt, zoom, travel or shake at all; only the elements of the scene may move.',
  },
  push_in: {
    fr: 'Avancée lente',
    en: 'Slow push in',
    shortFr: 'Avancée',
    shortEn: 'Push in',
    prompt:
      'The camera slowly moves straight forward towards the building on a dolly track, keeping its viewing direction fixed. Natural parallax between foreground and background. No rotation, no zoom, constant height.',
  },
  pull_out: {
    fr: 'Recul lent',
    en: 'Slow pull out',
    shortFr: 'Recul',
    shortEn: 'Pull out',
    prompt:
      'The camera slowly moves straight backward away from the building on a dolly track, keeping its viewing direction fixed and gradually revealing the full scene. Natural parallax. No rotation, no zoom, constant height.',
  },
  pan_left: {
    fr: 'Panoramique gauche',
    en: 'Pan left',
    shortFr: 'Pano. gauche',
    shortEn: 'Pan left',
    prompt:
      'The camera pans slowly to the left from a locked position, rotating only on its vertical axis to reveal more of the scene. No travel, tilt or zoom.',
  },
  pan_right: {
    fr: 'Panoramique droite',
    en: 'Pan right',
    shortFr: 'Pano. droite',
    shortEn: 'Pan right',
    prompt:
      'The camera pans slowly to the right from a locked position, rotating only on its vertical axis to reveal more of the scene. No travel, tilt or zoom.',
  },
  tilt_up: {
    fr: 'Inclinaison vers le haut',
    en: 'Tilt up',
    shortFr: 'Vers le haut',
    shortEn: 'Tilt up',
    prompt:
      'The camera slowly angles upward from a locked position, following the height of the building and revealing more of the scene above. No travel or zoom.',
  },
  tilt_down: {
    fr: 'Inclinaison vers le bas',
    en: 'Tilt down',
    shortFr: 'Vers le bas',
    shortEn: 'Tilt down',
    prompt:
      'The camera slowly angles downward from a locked position, revealing more of the scene below towards ground level. No travel or zoom.',
  },
  rise: {
    fr: 'Élévation verticale',
    en: 'Vertical rise',
    shortFr: 'Élévation',
    shortEn: 'Rise',
    prompt:
      'The camera slowly moves straight upward, like a crane or pedestal, keeping its viewing direction fixed and level. Natural parallax as the viewpoint rises. No rotation, tilt or zoom.',
  },
  orbit_left: {
    fr: 'Orbite vers la gauche',
    en: 'Orbit left',
    shortFr: 'Orbite gauche',
    shortEn: 'Orbit left',
    prompt:
      'The camera slowly arcs to the left around the building, keeping it centred in frame. Maintain a constant height and distance, with smooth, steady motion.',
  },
  orbit_right: {
    fr: 'Orbite vers la droite',
    en: 'Orbit right',
    shortFr: 'Orbite droite',
    shortEn: 'Orbit right',
    prompt:
      'The camera slowly arcs to the right around the building, keeping it centred in frame. Maintain a constant height and distance, with smooth, steady motion.',
  },
  drone: {
    fr: 'Survol en drone',
    en: 'Drone flyover',
    shortFr: 'Drone',
    shortEn: 'Drone',
    prompt:
      'A smooth aerial drone shot rising steadily while staying centred on the building, revealing the site and its wider surroundings. Cinematic aerial motion, no sudden turns.',
  },
  dolly: {
    fr: 'Travelling cinématique',
    en: 'Cinematic dolly',
    shortFr: 'Travelling',
    shortEn: 'Dolly',
    prompt:
      'A slow cinematic dolly slide sideways along the building, keeping the viewing direction fixed. Natural parallax between foreground and background, constant height, no rotation, in the style of an architectural film.',
  },
  walkthrough: {
    fr: 'Visite architecturale',
    en: 'Architectural walkthrough',
    shortFr: 'Visite',
    shortEn: 'Walkthrough',
    prompt:
      'A first-person camera moving forward through the architectural space at eye level, with a gentle natural walking rhythm and an occasional slow look left and right. Smooth, natural movement. No visible body, hands or arms.',
  },
  focus: {
    fr: 'Mise au point',
    en: 'Focus pull',
    shortFr: 'Mise au point',
    shortEn: 'Focus',
    prompt:
      'A slow cinematic camera move with a very shallow depth of field and a smooth focus pull, gradually shifting focus between a foreground detail and the building behind it, with soft, realistic lens bokeh. The building stays sharp once in focus.',
  },
} as const;

export type CameraMoveKey = keyof typeof CAMERA_MOVES;

/** The caption under a movement's tile — the full name does not fit a
 *  300px column split in three (« Travelling cinématique »). The full one
 *  stays as the tile's title attribute. */
export function cameraShort(key: CameraMoveKey, locale: 'fr' | 'en'): string {
  return locale === 'fr' ? CAMERA_MOVES[key].shortFr : CAMERA_MOVES[key].shortEn;
}

/** Where a movement's icon lives. Missing files are handled by the tile,
 *  which falls back to the caption alone rather than a broken image. */
export function cameraIcon(key: CameraMoveKey): string {
  return `/video/camera/${key.replace(/_/g, '-')}.svg`;
}

/** The caption under an element's tile: four to a 300px row leaves about
 *  nine characters, so « Lumière et atmosphère » is cut to « Lumière » and
 *  the full name stays in the tile's title attribute. */
export function environmentShort(key: EnvironmentKey, locale: 'fr' | 'en'): string {
  return locale === 'fr' ? ENVIRONMENT_ELEMENTS[key].shortFr : ENVIRONMENT_ELEMENTS[key].shortEn;
}

export function environmentIcon(key: EnvironmentKey): string {
  return `/video/env/${key}.svg`;
}
export const CAMERA_MOVE_KEYS = Object.keys(CAMERA_MOVES) as CameraMoveKey[];

/**
 * What the engine is allowed to move besides the camera. Everything here is
 * OUTSIDE the building: the whole point is that the architecture stays still
 * while the world around it does not.
 */
export const ENVIRONMENT_ELEMENTS = {
  trees: {
    fr: 'Arbres',
    en: 'Trees',
    shortFr: 'Arbres',
    shortEn: 'Trees',
    prompt: 'tree branches swaying gently in the wind',
  },
  leaves: {
    fr: 'Feuillage',
    en: 'Leaves',
    shortFr: 'Feuillage',
    shortEn: 'Leaves',
    prompt: 'leaves rustling and a few drifting through the air',
  },
  grass: {
    fr: 'Herbe',
    en: 'Grass',
    shortFr: 'Herbe',
    shortEn: 'Grass',
    prompt: 'grass moving softly in the breeze',
  },
  clouds: {
    fr: 'Nuages',
    en: 'Clouds',
    shortFr: 'Nuages',
    shortEn: 'Clouds',
    prompt: 'clouds drifting slowly across the sky',
  },
  sky: {
    fr: 'Ciel dynamique',
    en: 'Dynamic sky',
    shortFr: 'Ciel',
    shortEn: 'Sky',
    prompt: 'subtle changes of light in the sky',
  },
  water: {
    fr: 'Eau et piscine',
    en: 'Water and pool',
    shortFr: 'Eau',
    shortEn: 'Water',
    prompt: 'water surfaces rippling, pool water moving gently',
  },
  reflections: {
    fr: 'Reflets',
    en: 'Reflections',
    shortFr: 'Reflets',
    shortEn: 'Reflects',
    prompt: 'natural reflections shifting on glass and water',
  },
  people: {
    fr: 'Personnes',
    en: 'People',
    shortFr: 'Personnes',
    shortEn: 'People',
    prompt: 'a few people walking naturally at a distance',
  },
  vehicles: {
    fr: 'Véhicules',
    en: 'Vehicles',
    shortFr: 'Véhicules',
    shortEn: 'Vehicles',
    prompt: 'vehicles moving slowly along the road',
  },
  curtains: {
    fr: 'Rideaux',
    en: 'Curtains',
    shortFr: 'Rideaux',
    shortEn: 'Curtains',
    prompt: 'curtains breathing slightly near open windows',
  },
  atmosphere: {
    fr: 'Lumière et atmosphère',
    en: 'Light and atmosphere',
    shortFr: 'Lumière',
    shortEn: 'Light',
    prompt: 'soft atmospheric light and haze',
  },
} as const;

export type EnvironmentKey = keyof typeof ENVIRONMENT_ELEMENTS;
export const ENVIRONMENT_KEYS = Object.keys(ENVIRONMENT_ELEMENTS) as EnvironmentKey[];

/** How much anything may move. Three named steps, never a 0–100 slider —
 *  the same choice the Enhance page already makes for its intensity. */
export const ANIMATION_INTENSITY = {
  subtle: {
    fr: 'Subtile',
    en: 'Subtle',
    prompt: 'Keep all motion extremely subtle and restrained.',
  },
  natural: {
    fr: 'Naturelle',
    en: 'Natural',
    prompt: 'Keep all motion natural and realistic in speed.',
  },
  dynamic: {
    fr: 'Marquée',
    en: 'Dynamic',
    prompt: 'Allow more pronounced motion, while keeping it physically believable.',
  },
} as const;

export type IntensityKey = keyof typeof ANIMATION_INTENSITY;
export const INTENSITY_KEYS = Object.keys(ANIMATION_INTENSITY) as IntensityKey[];
