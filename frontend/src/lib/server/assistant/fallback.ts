// Keyword answers for when no language model is reachable (no key, or the
// call failed) — the assistant still answers the questions people actually
// ask instead of showing an error. Same idea as Metrio's rule-based fallback.
//
// Topics are checked in order; the first whose keywords appear in the last
// user message wins. Keep the answers in step with knowledge.ts.
import 'server-only';
import { MAX_ANNOTATIONS } from '@/lib/server/generation/annotations';
import { PRICING_TIERS } from '@/lib/pricing-tiers';
import { describePrices } from '@/lib/provider-cost';

type Locale = 'fr' | 'en';

const creditsFr = PRICING_TIERS.map((t) => t.creditsPerMonth.toLocaleString('fr-FR')).join(' / ');
const creditsEn = PRICING_TIERS.map((t) => t.creditsPerMonth.toLocaleString('en-US')).join(' / ');

const TOPICS: { keys: string[]; fr: string; en: string }[] = [
  {
    // Not a bare 'comment': it would catch every French « Comment … ? ».
    keys: [
      'commenter',
      'commentaire',
      'comment on',
      'comments',
      'pointer',
      'pastille',
      'bulle',
      'modifier',
      'retouch',
      'edit',
      'pin ',
    ],
    fr: `Pour modifier une partie d'un rendu : ouvrez le projet, choisissez le mode « Commenter », cliquez sur le rendu à l'endroit à changer et écrivez le changement dans la bulle (Entrée pour valider). Jusqu'à ${MAX_ANNOTATIONS} commentaires, puis « Appliquer ». Ce mode utilise toujours ChatGPT, et le résultat devient une nouvelle branche de l'arbre : l'original reste disponible.`,
    en: `To change part of a render: open the project, pick the "Comment" mode, click the render where it should change and type the change in the bubble (Enter to save). Up to ${MAX_ANNOTATIONS} comments, then "Apply". This mode always uses ChatGPT, and the result becomes a new branch of the tree: the original stays available.`,
  },
  {
    keys: [
      'enhance',
      'amélior',
      'ameliore',
      'netteté',
      'nettete',
      'qualité',
      'qualite',
      'improve',
      'sharp',
      'upscale',
    ],
    fr: "La page Enhance améliore un rendu existant sans changer le cadrage ni le bâtiment : joignez l'image avec le trombone de la barre, cochez ce qu'il faut améliorer (netteté, détails, lumière — avec l’option « Pièce sombre » —, matériaux, ciel, végétation, vie et éléments de scène, ambiance) ou décrivez-le vous-même dans la barre, choisissez l'intensité Léger, Moyen ou Fort, puis lancez.",
    en: 'The Enhance page improves an existing render without changing the framing or the building: attach the image with the paperclip in the bar, tick what to improve (sharpness, details, lighting — with its "Dark room" option —, materials, sky, planting, life and scene elements, atmosphere) or describe it yourself in the bar, pick Subtle, Medium or Strong, then run it.',
  },
  {
    keys: ['moteur', 'engine', 'rouge', 'jaune', 'red', 'yellow'],
    fr: "RenderPro a deux moteurs. Nano Banana (pastille rouge) : rend directement à la taille choisie, jusqu’en 4K, avec le plus de détail. ChatGPT (pastille jaune) : meilleur suivi d'instructions précises. Vous choisissez le moteur à chaque rendu dans la barre de commande ; le moteur par défaut se règle dans Paramètres. Les deux partagent les matériaux et l'historique du projet.",
    en: 'RenderPro has two engines. Nano Banana (red dot): renders straight at the chosen size, up to 4K, with the most detail. ChatGPT (yellow dot): best at following precise instructions. Pick the engine for each render in the command bar; set the default one in Settings. Both share the project’s materials and history.',
  },
  {
    keys: [
      'arbre',
      'variante',
      'branche',
      'historique',
      'version',
      'tree',
      'variant',
      'branch',
      'history',
    ],
    fr: "Dans un projet, l'« Arbre du projet » garde tous vos rendus. Cliquez sur n'importe lequel pour le rouvrir et en faire le point de départ d'une nouvelle variante (autre ambiance, autre moteur, commentaire…). Rien ne se perd. Sur téléphone, l'arbre s'ouvre avec le bouton en haut à droite.",
    en: 'Inside a project, the "Project tree" keeps every render. Click any of them to reopen it and use it as the starting point of a new variant (another ambiance, another engine, a comment…). Nothing gets lost. On a phone, open the tree with the button at the top left.',
  },
  {
    keys: ['matériau', 'materiau', 'material', 'mémoire', 'memoire', 'memory'],
    fr: 'Chaque image a ses propres matériaux (façades, toiture, menuiseries, sol…), en haut de la colonne de droite d’un projet : ce sont eux qui sont transmis au moteur pour un rendu fait à partir de cette image. Ajoutez une face, modifiez-la, masquez-la ou revenez à la détection ; une correction ne change que l’image où elle est faite. L’ancienne fiche du projet n’est plus appliquée automatiquement : pour réutiliser une de ses lignes, rattachez-la explicitement à une image (« Rattacher des lignes à cette image ») ; une ligne ne vaut que pour une seule image.',
    en: 'Each image has its own materials (façades, roof, joinery, floor…), at the top of a project’s right-hand column: they are what is sent to the engine for a render made from that image. Add a face, edit it, hide it or go back to the detection; a correction only changes the image it is made on. The old project sheet is no longer applied automatically: to reuse one of its rows, attach it explicitly to an image ("Attach rows to this image"); a row applies to one image only.',
  },
  {
    keys: [
      'abonnement',
      'tarif',
      'prix',
      'quota',
      'génération',
      'generation',
      'restant',
      'payer',
      'plan',
      'price',
      'subscription',
      'pay',
    ],
    fr: `Trois formules : Découverte, Standard et Pro (${creditsFr} crédits, qui n’expirent jamais). Chaque image produite — rendu, Commenter, Ajouter ou Améliorer — coûte exactement le prix du moteur à la taille choisie : ${describePrices('fr')}. Votre solde est dans la pastille bleue de l'en-tête et sur l'Accueil ; rechargez depuis la page Abonnement : chaque achat s’ajoute à votre solde.`,
    en: `Three plans: Discovery, Standard and Pro (${creditsEn} credits that never expire). Every image produced — a render, Comment, Add or Enhance — costs exactly the engine's price at the size chosen: ${describePrices('en')}. Your balance is in the blue pill of the header and on Home; top up from the Subscription page: every purchase is added to your balance.`,
  },
  {
    keys: ['ajout', 'ajouter', 'personnage', 'mobilier', 'add', 'person', 'furniture'],
    fr: "Pour ajouter un élément (personnage, mobilier, végétation…) : dans le projet, mode « Ajouter », décrivez où et comment, joignez si besoin une image de référence de l'élément, choisissez le nombre de variantes, puis générez.",
    en: 'To add an element (a person, furniture, planting…): in the project, "Add" mode, describe where and how, attach a reference image of the element if needed, choose how many variants, then generate.',
  },
  {
    keys: ['télécharg', 'telecharg', 'export', 'download'],
    fr: 'Pour télécharger un rendu : dans la Galerie, survolez l’image et utilisez le bouton de téléchargement ; ou ouvrez-la, sélectionnez-la dans l’arbre et utilisez le bouton de téléchargement.',
    en: 'To download a render: open the project, select the render in the tree and use the download button.',
  },
  {
    keys: [
      'ambiance',
      'nuit',
      'jour',
      'esquisse',
      'intérieur',
      'interieur',
      'night',
      'day',
      'sketch',
      'interior',
      'preset',
      'axonométrie',
      'maquette',
      'planche',
      'isométrique',
    ],
    fr: 'Dans la barre de commande, le menu Ambiance propose Plan 3D aménagé, Axonométrie éclatée, Planche d’analyse, Maquette isométrique, Schéma d’accès (un schéma blanc légendé) et Esquisse (un croquis au crayon) ; par défaut, aucune ambiance n’est choisie et vous obtenez un rendu photo fidèle à votre image ; pour retirer une ambiance, cliquez à nouveau dessus. Les lumières Jour extérieur, Jour intérieur, Nuit extérieur et Nuit intérieur sont des modèles de la page Générateur d’images : survolez-en un et cliquez sur « Utiliser ce modèle ».',
    en: 'In the command bar, the Ambiance menu offers Furnished 3D plan, Exploded axonometric, Concept board, Isometric model, Access diagram (a labelled white diagram) and Sketch (a pencil sketch); by default no ambiance is chosen and you get a faithful photo render of your image; to remove one, click it again. The Exterior day, Interior day, Exterior night and Interior night lights are templates on the Image generator page: hover one and click "Use this template".',
  },
  {
    keys: [
      'commencer',
      'premier',
      'photo',
      'croquis',
      'importer',
      'upload',
      'start',
      'first',
      'nouveau',
      'new',
      'rendu',
      'render',
    ],
    fr: 'Pour un premier rendu : page Image (ou le bouton « + »), joignez une photo ou un croquis avec le trombone de la barre de commande, choisissez une ambiance et un moteur, ajoutez une description si vous voulez, puis « Générer ». Un projet est créé automatiquement.',
    en: 'For a first render: the Image page (or the "+" button), attach a photo or a sketch with the paperclip in the command bar, pick an ambiance and an engine, add a description if you like, then "Generate". A project is created automatically.',
  },
];

const DEFAULT = {
  fr: "Je suis l'assistant RenderPro. Je peux vous aider à générer un rendu, choisir un moteur ou une ambiance, modifier un rendu en le commentant, utiliser Enhance, naviguer dans l'arbre du projet ou comprendre votre abonnement. Que voulez-vous faire ?",
  en: 'I am the RenderPro assistant. I can help you generate a render, pick an engine or an ambiance, change a render by commenting on it, use Enhance, find your way in the project tree or understand your plan. What would you like to do?',
};

export function fallbackReply(lastUserMessage: string, locale: Locale): string {
  const text = lastUserMessage.toLowerCase();
  const topic = TOPICS.find((t) => t.keys.some((k) => text.includes(k)));
  return topic ? topic[locale] : DEFAULT[locale];
}
