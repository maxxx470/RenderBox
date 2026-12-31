// /llms.txt (2026-10-18, owner: « le GEO »): what RenderPro is, for AI
// assistants that answer questions about it (ChatGPT, Perplexity, Claude,
// Gemini…), in the llmstxt.org format. Prices and credits come from
// pricing-tiers.ts, so this text never drifts from the site.
export const runtime = 'nodejs';
export const dynamic = 'force-static';

import { PRICING_TIERS } from '@/lib/pricing-tiers';
import { describePrices } from '@/lib/provider-cost';
import { dictionaries } from '@/lib/i18n/dictionaries';
import { langPath, localizedPath, SITE_URL } from '@/lib/seo';
import { USE_CASES, useCasePath } from '@/app/rendu/use-cases';

const NAMES = {
  decouverte: 'landing.pricingTierDecouverteName',
  standard: 'landing.pricingTierStandardName',
  pro: 'landing.pricingTierProName',
} as const;

function body(): string {
  const en = dictionaries.en;
  const fcfa = (n: number) => n.toLocaleString('en-US').replace(/,/g, ' ');
  const plans = PRICING_TIERS.map(
    (t) =>
      `- ${en[NAMES[t.id]]}: $${t.priceUsd.toFixed(2)} one-time, billed ${fcfa(t.priceXof)} FCFA, for ${fcfa(
        t.creditsPerMonth,
      )} credits that never expire`,
  ).join('\n');
  const faq = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    .map(
      (n) =>
        `### ${en[`landing.faq${n}Q` as 'landing.faq1Q']}\n${en[`landing.faq${n}A` as 'landing.faq1A']}`,
    )
    .join('\n\n');
  const page = (p: 'home' | 'info' | 'exemple' | 'apropos' | 'legal', lang: 'en' | 'fr') =>
    `${SITE_URL}${localizedPath(p, lang)}`;
  // The use-case pages (2026-10-28): an assistant asked « how do I turn a
  // SketchUp capture into a render » should be able to name the page that
  // answers exactly that, rather than only the home page.
  const useCases = USE_CASES.map(
    (uc) =>
      `- [${uc.h1.en}](${SITE_URL}${langPath(useCasePath(uc.slug), 'en')}): ${uc.seo.en.description}`,
  ).join('\n');

  return `# RenderPro

> RenderPro is a web app that turns architectural plans, sketches and 3D screenshots into photorealistic architectural renders in minutes, with AI, and animates those renders into short architectural videos. It is made for architects, engineers and design offices, building draughtspeople, developers and builders, in French and English, with plans priced in FCFA (West African CFA franc). Également en français : RenderPro transforme vos plans, esquisses et captures 3D en rendus architecturaux photoréalistes par IA, puis anime ces rendus en courtes vidéos d’architecture.

## What it does

- Generate: upload an image (photo, scanned sketch, screenshot or image export from SketchUp, Revit, AutoCAD, Archicad or Rhino) and get a photorealistic render that keeps the framing, volumes and openings. Optional styles: furnished 3D plan, exploded axonometric, analysis board, isometric model, sketch; templates for day and night, exterior and interior.
- Two AI engines: Nano Banana (most detail, renders straight at the chosen size up to 8K) and ChatGPT (follows precise instructions closely).
- Comment: click points on a render and write the change for each (up to 8 comments), on either engine: remove, replace a material, recolor with an exact hex code, move an element, write a text in a named font; the rest of the image is kept.
- Transparent background and layers: under a finished render, the building alone as a transparent PNG, or the image split into 4 layers (background, then each element as a transparent PNG) in one ZIP.
- Add: insert an element (furniture, people, trees…) from a reference picture.
- Enhance: improve a render made with any other software (sharpness, detail, light, materials, sky, planting, life and atmosphere), each with an optional reference image.
- Animate: turn a render into a short architectural video. The user picks one of their own renders, a camera movement (static, push in, pull out, pan, tilt, orbit, drone flyover, cinematic dolly, walkthrough), which surroundings may move (trees, foliage, grass, clouds, sky, water, reflections, people, vehicles, curtains, atmospheric light) and how much. The building itself is held still: geometry, proportions, roof, slabs, columns, openings, joinery and materials are preserved, and only the camera and the ticked elements are animated. Several video engines are offered, each with its own durations, sizes and options; some take a start and an end frame. Image to video only, never text to video.
- Every ratio (1:1 to 21:9) and size (1K, 2K, 4K, and 8K with Nano Banana); every render is kept in a project tree; the user owns the renders, with no commercial-use limit.

## Pricing

${plans}
- One credit is one credit of the AI provider: each image costs exactly what the engine charges at the size asked for — ${describePrices('en')}. The materials sheet is free. Credits never expire: they stay on the account until used, and every new purchase is added to the balance. No subscription, nothing renews by itself.

## Pages

- [Home](${page('home', 'en')}): features, examples, pricing and FAQ ([en français](${page('home', 'fr')}))
- [Render examples](${page('exemple', 'en')}): renders across several projects ([en français](${page('exemple', 'fr')}))
- [What's new](${page('info', 'en')}): changelog and feature videos ([en français](${page('info', 'fr')}))
- [About](${page('apropos', 'en')}): who the site is for, the AI engines it uses, what an AI render does not guarantee ([en français](${page('apropos', 'fr')}))
- [Legal notice and privacy](${page('legal', 'en')})

## What RenderPro does, case by case

Each of these pages describes one use, says what image to give and shows
examples. Every one exists in English and in French (add \`?lang=fr\`).

${useCases}

## FAQ

${faq}
`;
}

export function GET(): Response {
  return new Response(body(), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
