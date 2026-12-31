import { describe, it, expect } from 'vitest';
import {
  canonicalUrl,
  INDEXED_PAGES,
  LAST_MODIFIED,
  OG_IMAGE,
  pageMetadata,
  SEO_COPY,
  SEO_PATHS,
  SITE_URL,
} from './seo';

describe('pageMetadata', () => {
  it('names the page in the language it shows, and both languages as alternates', () => {
    const m = pageMetadata('info', 'fr');
    expect(m.alternates?.languages).toEqual({
      fr: `${SITE_URL}/info?lang=fr`,
      en: `${SITE_URL}/info`,
      'x-default': `${SITE_URL}/info`,
    });
    expect(m.title).toBe(SEO_COPY.info.fr.title);
    expect(m.openGraph).toMatchObject({ locale: 'fr_FR', images: [OG_IMAGE] });
  });

  it('gives the home page its full title, outside the « · RenderPro » template', () => {
    expect(pageMetadata('home', 'en').title).toEqual({ absolute: SEO_COPY.home.en.title });
  });

  it('keeps the sign-in page out of search results, and only it', () => {
    expect(pageMetadata('connexion', 'fr').robots).toEqual({ index: false, follow: true });
    for (const page of INDEXED_PAGES) expect(pageMetadata(page, 'fr').robots).toBeUndefined();
  });

  it('has a title and a description in both languages for every page', () => {
    for (const page of Object.keys(SEO_PATHS) as (keyof typeof SEO_PATHS)[]) {
      for (const locale of ['fr', 'en'] as const) {
        expect(SEO_COPY[page][locale].title.length).toBeGreaterThan(3);
        // Search engines cut descriptions around 160 characters.
        expect(SEO_COPY[page][locale].description.length, page).toBeLessThanOrEqual(165);
      }
    }
  });

  it('shows a title of 50 to 60 characters for every indexed page', () => {
    for (const page of INDEXED_PAGES) {
      for (const locale of ['fr', 'en'] as const) {
        const { title } = SEO_COPY[page][locale];
        // The root layout adds « · RenderPro » to every title but the home's.
        const shown = page === 'home' ? title : `${title} · RenderPro`;
        expect(shown.length, shown).toBeGreaterThanOrEqual(50);
        expect(shown.length, shown).toBeLessThanOrEqual(60);
      }
    }
  });
});

// Two addresses per page are meant to be found (2026-12-31): the bare one,
// which a crawler reads in English, and `?lang=fr`. `?lang=en` is a copy of
// the bare one and says so; Search Console had set all fifteen of them aside
// as « Page en double ».
describe('the canonical address', () => {
  it('is the bare address when the bare address was asked for', () => {
    expect(pageMetadata('home', 'fr').alternates?.canonical).toBe(`${SITE_URL}/`);
    expect(pageMetadata('info', 'en').alternates?.canonical).toBe(`${SITE_URL}/info`);
  });

  it('is the French address when French was asked for', () => {
    expect(pageMetadata('home', 'fr', 'fr').alternates?.canonical).toBe(`${SITE_URL}/?lang=fr`);
    expect(pageMetadata('info', 'fr', 'fr').alternates?.canonical).toBe(`${SITE_URL}/info?lang=fr`);
  });

  it('is the bare address when English was asked for: the two are one page', () => {
    for (const page of INDEXED_PAGES) {
      expect(pageMetadata(page, 'en', 'en').alternates?.canonical).toBe(canonicalUrl(page));
    }
  });

  it('is always one of the addresses the hreflang group names', () => {
    for (const page of INDEXED_PAGES) {
      for (const locale of ['fr', 'en'] as const) {
        const { canonical, languages } = pageMetadata(page, locale, locale).alternates!;
        expect(languages?.[locale]).toBe(canonical);
      }
    }
  });

  it('gives the home page a trailing slash, the address it is linked by', () => {
    expect(canonicalUrl('home')).toBe('https://www.renderpro.app/');
    expect(canonicalUrl('exemple')).toBe('https://www.renderpro.app/exemple');
  });

  it('the language the page shows drives the words, the asked one the address', () => {
    // A French visitor who asked for nothing reads French at the bare address.
    const m = pageMetadata('home', 'fr');
    expect(m.openGraph).toMatchObject({ locale: 'fr_FR' });
    expect(m.alternates?.canonical).toBe(`${SITE_URL}/`);
  });
});

describe('the dates the sitemap publishes', () => {
  it('are real days, not the day of the build', () => {
    for (const [page, date] of Object.entries(LAST_MODIFIED)) {
      expect(date, page).toMatch(/^20\d\d-\d\d-\d\d$/);
      expect(new Date(date).getTime(), page).toBeLessThanOrEqual(Date.now());
    }
  });

  it('cover every indexed page but /info, whose announcements date it', () => {
    const dated = new Set(Object.keys(LAST_MODIFIED));
    for (const page of INDEXED_PAGES) {
      expect(dated.has(page) || page === 'info', page).toBe(true);
    }
  });
});
