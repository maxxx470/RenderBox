import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { requestLocale } from '@/lib/i18n/request-locale';
import { dictionaries } from '@/lib/i18n/dictionaries';
import { LAST_MODIFIED, pageMetadata, SEO_COPY, SITE_NAME, SITE_URL } from '@/lib/seo';
import { breadcrumbList, graph, webPage } from '@/lib/structured-data';
import { JsonLd } from '@/components/JsonLd';
import { imageAlt } from '@/lib/image-alts';
import { GALLERY_IMAGES } from './gallery';

// The page is a Client Component: its title, address and languages for
// search engines are said here (lib/seo.ts).
export async function generateMetadata(): Promise<Metadata> {
  const { locale, explicitLang } = await requestLocale();
  return pageMetadata('exemple', locale, explicitLang);
}

export default async function Layout({ children }: { children: ReactNode }) {
  const { locale } = await requestLocale();
  return (
    <>
      <JsonLd
        data={graph(
          breadcrumbList(locale, [{ name: dictionaries[locale]['exemple.title'] }]),
          webPage(
            {
              type: 'CollectionPage',
              path: '/exemple',
              ...SEO_COPY.exemple[locale],
              dateModified: LAST_MODIFIED.exemple,
            },
            locale,
            {
              mainEntity: {
                '@type': 'ImageGallery',
                image: GALLERY_IMAGES.map((src) => ({
                  '@type': 'ImageObject',
                  contentUrl: `${SITE_URL}${src}`,
                  caption: imageAlt(src, locale, SITE_NAME),
                })),
              },
            },
          ),
        )}
      />
      {children}
    </>
  );
}
