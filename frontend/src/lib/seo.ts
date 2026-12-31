// Search engines and AI assistants (2026-10-18, owner: « il faut qu'on
// travaille sur le SEO et le GEO »). One source for what the public pages
// tell them: the site's address, each page's title and description in both
// languages, and the metadata built from them.
//
// A page speaks the visitor's language on one URL (cookie, else country). A
// crawler would only ever see one language, so each language also has its own
// address, `?lang=fr` / `?lang=en` (the proxy turns it into the locale
// cookie): every page names both as alternates, plus the bare path as
// `x-default`.
//
// (2026-12-31: `?lang=en` is now canonical to the bare address, see indexPath
// below. The paragraph that follows still holds for the bare address and
// `?lang=fr`.)
//
// **A page is canonical to the address it was asked for** (2026-10-26, after
// Search Console reported « Page en double : Google n'a pas choisi la même URL
// canonique que l'utilisateur »). Until then every rendering named a
// `?lang=` address as its canonical, so the bare `/` — the address every link
// points at and the one a crawler fetches — told Google « the canonical is
// somewhere else ». Google kept `/` and recorded the disagreement, and the
// page stayed out of the index. Now `/` is canonical to itself and
// `/?lang=fr` to itself: three addresses, one hreflang group, no
// contradiction. The bare path is the group's `x-default`, and it alone is
// listed in the sitemap.
import type { Metadata } from 'next';
import type { Locale } from '@/lib/i18n/dictionaries';

export const SITE_URL = 'https://www.renderpro.app';
export const SITE_NAME = 'RenderPro';

/** The picture a shared link shows (WhatsApp, LinkedIn, X…): the brand on the
 *  charter's blue beside the owner's sketch-to-render showcase picture. A
 *  JPEG under 100 kB — WhatsApp drops previews much heavier than 300 kB. To
 *  change it, replace public/og/renderpro.jpg (1200 × 630). */
export const OG_IMAGE = {
  url: '/og/renderpro.jpg',
  width: 1200,
  height: 630,
  alt: 'RenderPro — rendus architecturaux photoréalistes par IA',
};

export type SeoPage = 'home' | 'info' | 'legal' | 'exemple' | 'apropos' | 'connexion';

export const SEO_PATHS: Record<SeoPage, string> = {
  home: '/',
  info: '/info',
  legal: '/legal',
  exemple: '/exemple',
  apropos: '/a-propos',
  connexion: '/connexion',
};

/** Pages a search engine should list (the sign-in page is not one). */
export const INDEXED_PAGES: readonly SeoPage[] = ['home', 'info', 'exemple', 'apropos', 'legal'];

export const SEO_COPY: Record<SeoPage, Record<Locale, { title: string; description: string }>> = {
  // The home description names the video animation since 2026-11-07 (owner:
  // « ajoute dans l'index, pour les indexations SEO et GEO, le fait que notre
  // site puisse aussi faire les animations vidéo »). The JSON-LD's
  // SoftwareApplication reads this same string, so the graph and the snippet
  // cannot disagree. The TITLE deliberately stays on the head term: a landing
  // ranks for one thing, and « animer un rendu » is served by its own page
  // under /rendu, which outranks a landing hedging two subjects.
  home: {
    fr: {
      title: 'RenderPro — Rendus architecturaux photoréalistes par IA',
      description:
        'Transformez vos plans, croquis et captures 3D en rendus d’architecture photoréalistes par IA, puis animez-les en vidéo. Formules en FCFA, sans abonnement.',
    },
    en: {
      title: 'RenderPro — Photorealistic AI architectural renders',
      description:
        'Turn plans, sketches and 3D screenshots into photorealistic architectural renders with AI, then animate them into short videos. No subscription.',
    },
  },
  info: {
    fr: {
      title: 'Nouveautés : fonctions de rendu IA ajoutées',
      description:
        'Ce qui a changé dans RenderPro, du plus récent au plus ancien, avec la date de chaque nouveauté : moteurs de rendu, commentaires, amélioration, vidéo.',
    },
    en: {
      title: 'What’s New: AI Rendering Features and Updates',
      description:
        'What changed in RenderPro, newest first, with a date for each update: rendering engines, comments, reference images, enhancement and video.',
    },
  },
  legal: {
    fr: {
      title: 'Mentions légales, conditions, confidentialité',
      description:
        'Les conditions d’utilisation de RenderPro et sa politique de confidentialité : vos images, votre adresse e-mail, la suppression de votre compte.',
    },
    en: {
      title: 'Legal Notice, Terms of Use and Privacy Policy',
      description:
        'RenderPro’s terms of use and privacy policy: what happens to the images you upload, to your e-mail address, and how to delete your account.',
    },
  },
  exemple: {
    fr: {
      title: 'Exemples de rendus d’architecture par IA',
      description:
        'Exemples de rendus par IA : plans 3D, axonométries éclatées, planches d’analyse, maquettes, croquis transformés en rendu, façades et intérieurs, jour et nuit.',
    },
    en: {
      title: 'AI Render Examples: Architecture Gallery',
      description:
        'AI render examples: furnished 3D plans, exploded axonometrics, concept boards, models, sketches turned into renders, façades and interiors, day and night.',
    },
  },
  apropos: {
    fr: {
      title: 'À propos : le rendu d’architecture par IA',
      description:
        'Ce qu’est RenderPro : pour qui le site est fait, quels moteurs d’IA il utilise, ce qu’un rendu par IA ne garantit pas, et comment nous écrire.',
    },
    en: {
      title: 'About Us: AI Rendering for Architecture',
      description:
        'What RenderPro is: who the site is made for, which AI engines it uses, what an AI render does not guarantee, and how to write to the team.',
    },
  },
  connexion: {
    fr: {
      title: 'Connexion',
      description: 'Connectez-vous à RenderPro ou créez votre compte.',
    },
    en: {
      title: 'Sign in',
      description: 'Sign in to RenderPro or create your account.',
    },
  },
};

/** The address of ANY public page in one language. Every page of the site
 *  takes this shape, the five fixed ones and the use-case pages under
 *  /rendu alike (see app/rendu/use-cases.ts). */
export function langPath(path: string, locale: Locale): string {
  return `${path}?lang=${locale}`;
}

/**
 * The address search engines should keep for a page in one language
 * (2026-12-31). French has its own, `?lang=fr`; ENGLISH IS THE BARE ADDRESS.
 *
 * Why: Google crawls from the United States with no cookie, so the bare
 * address answers it in English, word for word the `?lang=en` page. Search
 * Console listed all fifteen `?lang=en` addresses it knew under « Page en
 * double : Google n'a pas choisi la même URL canonique »: it kept the bare
 * one each time. We now say what it had already decided. `?lang=en` still
 * works, for people and shared links; it names the bare address as canonical.
 */
export function indexPath(path: string, locale: Locale): string {
  return locale === 'fr' ? langPath(path, 'fr') : path;
}

export function indexUrl(path: string, locale: Locale): string {
  return `${SITE_URL}${indexPath(path, locale)}`;
}

/** The address of a page in one language. */
export function localizedPath(page: SeoPage, locale: Locale): string {
  return langPath(SEO_PATHS[page], locale);
}

/** The bare address of any path, the group's `x-default` — absolute, because
 *  a relative `/` resolves against metadataBase to an origin with no
 *  trailing slash, which is not the address anyone links to. */
export function canonicalFor(path: string): string {
  return `${SITE_URL}${path}`;
}

export function canonicalUrl(page: SeoPage): string {
  return canonicalFor(SEO_PATHS[page]);
}

/** When each page's content last really changed, by hand — the sitemap used
 *  to stamp every page with the build's own date, which says « everything
 *  changed » at every deploy and is worth nothing to a crawler. Update the
 *  date of a page when you change what it says; `info` carries no date here,
 *  its newest announcement being the real one (see sitemap.ts). */
export const LAST_MODIFIED: Record<Exclude<SeoPage, 'info' | 'connexion'>, string> = {
  home: '2026-12-31',
  exemple: '2026-12-31',
  apropos: '2026-12-31',
  legal: '2026-10-13',
};

/** Any public address, described for search engines. The five fixed pages go
 *  through pageMetadata below; the use-case pages under /rendu build one of
 *  these from their own copy. */
export interface SeoDocument {
  /** The bare path from the site root, e.g. `/` or `/rendu/croquis-en-rendu`. */
  path: string;
  title: string;
  description: string;
  /** false puts a `noindex` on the page (it stays crawlable: a blocked page
   *  can never be read, so its noindex would never be seen). */
  index: boolean;
  /** true sends the title exactly as written, without the root layout's
   *  « %s · RenderPro » template — for a title that already carries the name. */
  absoluteTitle?: boolean;
}

/**
 * What a public page tells search engines, in the language it shows.
 *
 * `explicitLang` is the `?lang=` the visitor actually asked for, or null when
 * the bare address was fetched (the proxy reports it — see request-locale.ts).
 * `?lang=fr` is canonical to itself; the bare address and `?lang=en` to the
 * bare address (see indexPath).
 */
export function documentMetadata(
  doc: SeoDocument,
  locale: Locale,
  explicitLang: Locale | null = null,
): Metadata {
  const { path, title, description } = doc;
  const url = indexUrl(path, explicitLang ?? 'en');
  return {
    title: doc.absoluteTitle ? { absolute: title } : title,
    description,
    alternates: {
      canonical: url,
      languages: {
        fr: indexUrl(path, 'fr'),
        en: indexUrl(path, 'en'),
        'x-default': canonicalFor(path),
      },
    },
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      url,
      title: doc.absoluteTitle ? title : `${title} · ${SITE_NAME}`,
      description,
      locale: locale === 'fr' ? 'fr_FR' : 'en_US',
      alternateLocale: locale === 'fr' ? 'en_US' : 'fr_FR',
      images: [OG_IMAGE],
    },
    twitter: { card: 'summary_large_image', title, description, images: [OG_IMAGE.url] },
    ...(doc.index ? {} : { robots: { index: false, follow: true } }),
  };
}

export function pageMetadata(
  page: SeoPage,
  locale: Locale,
  explicitLang: Locale | null = null,
): Metadata {
  return documentMetadata(
    {
      path: SEO_PATHS[page],
      ...SEO_COPY[page][locale],
      index: INDEXED_PAGES.includes(page),
      // The home title already carries the name; the others get « · RenderPro ».
      absoluteTitle: page === 'home',
    },
    locale,
    explicitLang,
  );
}
