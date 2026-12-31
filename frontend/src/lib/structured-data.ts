// The schema.org pieces the public pages share (2026-12-31). Nothing here
// may say more than the page does: no rating, no author who does not exist.
import type { Locale } from '@/lib/i18n/dictionaries';
import { indexUrl, SITE_NAME, SITE_URL } from '@/lib/seo';

/** Named in full on every page: a page is often read alone. */
export const ORGANIZATION = {
  '@type': 'Organization',
  '@id': `${SITE_URL}/#organization`,
  name: SITE_NAME,
  url: `${SITE_URL}/`,
  logo: `${SITE_URL}/brand/mark-1024.png`,
};

/** The data twin of components/Breadcrumbs. The last item has no address. */
export function breadcrumbList(
  locale: Locale,
  trail: readonly { name: string; path?: string }[],
): object {
  const all = [{ name: locale === 'fr' ? 'Accueil' : 'Home', path: '/' }, ...trail];
  return {
    '@type': 'BreadcrumbList',
    itemListElement: all.map((c, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: c.name,
      ...(c.path ? { item: indexUrl(c.path, locale) } : {}),
    })),
  };
}

export function webPage(
  doc: {
    type?: 'WebPage' | 'AboutPage' | 'CollectionPage';
    path: string;
    title: string;
    description: string;
    dateModified?: string | undefined;
  },
  locale: Locale,
  extra: object = {},
): object {
  const url = indexUrl(doc.path, locale);
  return {
    '@type': doc.type ?? 'WebPage',
    '@id': url,
    url,
    name: doc.title,
    description: doc.description,
    inLanguage: locale,
    ...(doc.dateModified ? { dateModified: doc.dateModified } : {}),
    isPartOf: {
      '@type': 'WebSite',
      '@id': `${SITE_URL}/#website`,
      name: SITE_NAME,
      url: `${SITE_URL}/`,
    },
    publisher: ORGANIZATION,
    ...extra,
  };
}

export function graph(...nodes: object[]): object {
  return { '@context': 'https://schema.org', '@graph': nodes };
}
