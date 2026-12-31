import type { Metadata } from 'next';
import { getAuthCta } from '@/lib/server/auth-disabled';
import { requestLocale } from '@/lib/i18n/request-locale';
import { documentMetadata, indexUrl } from '@/lib/seo';
import { breadcrumbList, graph, webPage } from '@/lib/structured-data';
import { JsonLd } from '@/components/JsonLd';
import { HUB } from './copy';
import { USE_CASES, useCasePath } from './use-cases';
import { HubClient } from './HubClient';

// /rendu (2026-10-28) — the hub of the use-case pages. Server wrapper for the
// metadata and the structured data; the page is the Client Component beside.

export async function generateMetadata(): Promise<Metadata> {
  const { locale, explicitLang } = await requestLocale();
  return documentMetadata(
    { path: '/rendu', ...HUB.seo[locale], index: true },
    locale,
    explicitLang,
  );
}

export default async function RenduHubPage() {
  const { locale } = await requestLocale();

  // An ItemList tells a crawler these addresses are one set, which is
  // what the page is: a hub, not a pile of links.
  const data = graph(
    breadcrumbList(locale, [{ name: HUB.h1[locale] }]),
    webPage({ type: 'CollectionPage', path: '/rendu', ...HUB.seo[locale] }, locale, {
      mainEntity: {
        '@type': 'ItemList',
        numberOfItems: USE_CASES.length,
        itemListElement: USE_CASES.map((uc, i) => ({
          '@type': 'ListItem',
          position: i + 1,
          name: uc.h1[locale],
          url: indexUrl(useCasePath(uc.slug), locale),
        })),
      },
    }),
  );

  return (
    <>
      <JsonLd data={data} />
      <HubClient ctaHref={getAuthCta()} />
    </>
  );
}
