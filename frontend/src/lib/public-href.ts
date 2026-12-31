'use client';

// The address of a public page, in the language being read (2026-12-31).
//
// A crawler carries no cookie: on `/rendu?lang=fr`, a link to the bare
// `/rendu/rendu-nuit` led it back to the English version, so no French page
// was linked from another French page. French links now name their language;
// English is the bare address (lib/seo.ts, indexPath).
import { useLocale } from '@/lib/i18n/LocaleContext';
import { indexPath } from '@/lib/seo';

export function usePublicHref(): (path: string) => string {
  const { locale } = useLocale();
  return (path) => {
    const [bare = '/', hash] = path.split('#');
    return `${indexPath(bare, locale)}${hash ? `#${hash}` : ''}`;
  };
}
