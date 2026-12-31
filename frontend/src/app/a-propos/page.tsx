import type { Metadata } from 'next';
import { requestLocale } from '@/lib/i18n/request-locale';
import { LAST_MODIFIED, pageMetadata, SEO_COPY } from '@/lib/seo';
import { breadcrumbList, graph, webPage } from '@/lib/structured-data';
import { JsonLd } from '@/components/JsonLd';
import { AboutClient } from './AboutClient';
import { ABOUT } from './copy';

// /a-propos (2026-12-31): who publishes the site, with which engines, and
// what an AI render does not guarantee.
export async function generateMetadata(): Promise<Metadata> {
  const { locale, explicitLang } = await requestLocale();
  return pageMetadata('apropos', locale, explicitLang);
}

export default async function AboutPage() {
  const { locale } = await requestLocale();
  return (
    <>
      <JsonLd
        data={graph(
          breadcrumbList(locale, [{ name: ABOUT.h1[locale] }]),
          webPage(
            {
              type: 'AboutPage',
              path: '/a-propos',
              ...SEO_COPY.apropos[locale],
              dateModified: LAST_MODIFIED.apropos,
            },
            locale,
          ),
        )}
      />
      <AboutClient />
    </>
  );
}
