import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { requestLocale } from '@/lib/i18n/request-locale';
import { dictionaries } from '@/lib/i18n/dictionaries';
import { pageMetadata, SEO_COPY } from '@/lib/seo';
import { breadcrumbList, graph, webPage } from '@/lib/structured-data';
import { JsonLd } from '@/components/JsonLd';

// The page is a Client Component: its title, address and languages for
// search engines are said here (lib/seo.ts).
export async function generateMetadata(): Promise<Metadata> {
  const { locale, explicitLang } = await requestLocale();
  return pageMetadata('info', locale, explicitLang);
}

export default async function Layout({ children }: { children: ReactNode }) {
  const { locale } = await requestLocale();
  return (
    <>
      <JsonLd
        data={graph(
          breadcrumbList(locale, [{ name: dictionaries[locale]['info.title'] }]),
          webPage(
            {
              type: 'WebPage',
              path: '/info',
              ...SEO_COPY.info[locale],
            },
            locale,
          ),
        )}
      />
      {children}
    </>
  );
}
