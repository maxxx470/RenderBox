// The 404 page (2026-12-31): Next's own said « This page could not be found »
// in English and led nowhere. It answers 404, so no search engine keeps it.
import type { Metadata } from 'next';
import Link from 'next/link';
import { requestLocale } from '@/lib/i18n/request-locale';
import { indexPath } from '@/lib/seo';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await requestLocale();
  return { title: locale === 'fr' ? 'Page introuvable' : 'Page not found' };
}

export default async function NotFound() {
  const { locale } = await requestLocale();
  const fr = locale === 'fr';
  const links = [
    { href: '/', label: fr ? 'Accueil' : 'Home' },
    { href: '/rendu', label: fr ? 'Tous les cas d’usage' : 'All use cases' },
    { href: '/exemple', label: fr ? 'Exemples de rendus' : 'Render examples' },
  ];
  return (
    <main className="min-h-screen bg-white">
      <SiteHeader links cta={{ href: '/app', label: fr ? 'Commencer' : 'Get started' }} />
      <div className="mx-auto max-w-[720px] px-6 py-20 text-center">
        <h1 className="font-[family-name:var(--font-display)] text-[30px] font-bold text-[#17161F]">
          {fr ? 'Cette page n’existe pas' : 'This page does not exist'}
        </h1>
        <p className="mt-3 text-[15px] leading-[1.6] text-[#6B6878]">
          {fr
            ? 'L’adresse est peut-être mal écrite, ou la page a été retirée.'
            : 'The address may be misspelt, or the page has been removed.'}
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          {links.map((l) => (
            <Link
              key={l.href}
              href={indexPath(l.href, locale)}
              className="rounded-xl bg-[#F2F2F5] px-4 py-2.5 text-[13.5px] font-medium text-[#3D3B49] transition-colors hover:bg-[#EEF1FF] hover:text-[#1E36D6]"
            >
              {l.label}
            </Link>
          ))}
        </div>
      </div>
      <SiteFooter />
    </main>
  );
}
