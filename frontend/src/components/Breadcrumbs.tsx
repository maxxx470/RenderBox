'use client';

// The trail at the top of every public page but the landing (2026-12-31).
// The same trail goes out as BreadcrumbList data: lib/structured-data.ts.
import Link from 'next/link';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { usePublicHref } from '@/lib/public-href';

export interface Crumb {
  label: string;
  /** Absent on the last one: the page itself. */
  href?: string;
}

export function Breadcrumbs({ trail }: { trail: readonly Crumb[] }) {
  const { locale } = useLocale();
  const to = usePublicHref();
  const all: Crumb[] = [{ label: locale === 'fr' ? 'Accueil' : 'Home', href: '/' }, ...trail];

  return (
    <nav
      aria-label={locale === 'fr' ? 'Fil d’Ariane' : 'Breadcrumb'}
      className="mb-6 font-[family-name:var(--font-mono)] text-[11.5px] uppercase tracking-wide text-[#6B6878]"
    >
      <ol className="flex flex-wrap items-center gap-1.5">
        {all.map((crumb, i) => (
          <li key={crumb.label} className="flex items-center gap-1.5">
            {i > 0 && <span aria-hidden>/</span>}
            {crumb.href ? (
              <Link href={to(crumb.href)} className="transition-colors hover:text-[#2948FC]">
                {crumb.label}
              </Link>
            ) : (
              <span aria-current="page" className="text-[#17161F]">
                {crumb.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
