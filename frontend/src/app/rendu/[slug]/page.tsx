import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getAuthCta } from '@/lib/server/auth-disabled';
import { requestLocale } from '@/lib/i18n/request-locale';
import { documentMetadata, SITE_URL } from '@/lib/seo';
import { breadcrumbList, graph, webPage } from '@/lib/structured-data';
import { imageAlt } from '@/lib/image-alts';
import { JsonLd } from '@/components/JsonLd';
import { getUseCase, USE_CASES, useCasePath } from '../use-cases';
import { UseCaseClient } from '../UseCaseClient';
import { UC } from '../copy';

// A use-case page, /rendu/<slug> (2026-10-28). Server wrapper: the metadata
// and the structured data are built here, where the request's language and
// its `?lang=` are known; the page itself is the Client Component beside it,
// so switching language needs no reload.

/** Every slug is known at build time — these pages are static. */
export function generateStaticParams(): { slug: string }[] {
  return USE_CASES.map((u) => ({ slug: u.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const uc = getUseCase(slug);
  if (!uc) return {};
  const { locale, explicitLang } = await requestLocale();
  return documentMetadata(
    { path: useCasePath(slug), ...uc.seo[locale], index: true },
    locale,
    explicitLang,
  );
}

export default async function UseCasePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const uc = getUseCase(slug);
  if (!uc) notFound();
  const { locale } = await requestLocale();

  // The trail back to the hub, and the page's own questions — the same ones
  // the page shows, so the answers published here stay true by construction.
  const path = useCasePath(slug);
  const data = graph(
    breadcrumbList(locale, [
      { name: UC.backToHub[locale], path: '/rendu' },
      { name: uc.h1[locale] },
    ]),
    webPage({ path, ...uc.seo[locale], dateModified: uc.lastModified }, locale, {
      primaryImageOfPage: {
        '@type': 'ImageObject',
        url: `${SITE_URL}${uc.hero.after.src}`,
        width: uc.hero.after.w,
        height: uc.hero.after.h,
        caption: imageAlt(uc.hero.after.src, locale, uc.h1[locale]),
      },
    }),
    {
      '@type': 'FAQPage',
      inLanguage: locale,
      mainEntity: uc.faq.map((item) => ({
        '@type': 'Question',
        name: item.q[locale],
        acceptedAnswer: { '@type': 'Answer', text: item.a[locale] },
      })),
    },
  );

  return (
    <>
      <JsonLd data={data} />
      <UseCaseClient slug={slug} ctaHref={getAuthCta()} />
    </>
  );
}
