// Where to go after signing in: a page of ours, never another site.
import { SITE_URL } from '@/lib/seo';

/** `raw` when it is a path of this site, `fallback` otherwise. Resolved the
 *  way a browser does: it drops tabs and line breaks and reads `\` as `/`, so
 *  « /<tab>/site.com » is another site (2026-12-16). */
export function safeNextPath(
  raw: string | null | undefined,
  fallback: string,
  maxLength = 500,
): string {
  if (!raw || !raw.startsWith('/') || raw.length > maxLength) return fallback;
  try {
    const url = new URL(raw, SITE_URL);
    const path = url.pathname + url.search + url.hash;
    return url.origin === new URL(SITE_URL).origin && !path.startsWith('//') ? path : fallback;
  } catch {
    return fallback;
  }
}
