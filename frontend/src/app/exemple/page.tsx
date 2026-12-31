'use client';

// Phase 6 — read-only static demo, no DB/API calls (D-06 spec 3: "aucune
// tentative de créer un vrai projet depuis cette page").
//
// The four CSS gradient placeholders are gone: this page is the one a visitor
// reaches from "Voir un exemple", and it showed no render at all. It now shows
// real ones, grouped into one batch per kind of render so the batch title says
// what it is — see gallery.ts for how each image was classified.
import type { CSSProperties } from 'react';
import Link from 'next/link';
import { useTranslations } from '@/lib/i18n/LocaleContext';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';
import { PRESETS } from '@/lib/server/generation/presets';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { Breadcrumbs } from '@/components/Breadcrumbs';
import { usePublicHref } from '@/lib/public-href';
import { responsive } from '@/lib/responsive-image';
import { imageAlt } from '@/lib/image-alts';
import { useCasePath } from '@/app/rendu/use-cases';
import { BATCH_COPY } from './copy';
import { GALLERY, rowColumns } from './gallery';

const MONO = 'font-[family-name:var(--font-mono)]';

export default function ExemplePage() {
  const t = useTranslations();
  const { locale } = useLocale();
  const to = usePublicHref();

  return (
    <main className="min-h-screen bg-white">
      <SiteHeader links cta={{ href: '/app', label: t('landing.navStart') }} />

      <div className="mx-auto max-w-[1100px] px-6 py-12">
        <Breadcrumbs trail={[{ label: t('exemple.title') }]} />
        <h1 className="font-[family-name:var(--font-display)] text-[30px] font-bold tracking-[-0.5px] text-[#17161F]">
          {t('exemple.title')}
        </h1>
        <p className="mt-2.5 max-w-[62ch] text-[15px] leading-[1.55] text-[#6B6878]">
          {t('exemple.subtitle')}
        </p>

        {/* One batch per kind of render. A preset's heading is its own name,
            taken from presets.ts rather than retyped, so the page can never
            drift from the vocabulary the app itself uses. */}
        {GALLERY.map((batch, batchIndex) => {
          const count = batch.rows.reduce((n, row) => n + row.length, 0);
          const title =
            batch.key === 'croquis' ? batch.label?.[locale] : PRESETS[batch.key].label[locale];
          const copy = BATCH_COPY[batch.key];
          return (
            <section key={batch.key} className="mt-12">
              <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2 border-b border-[#ECECF2] pb-2.5">
                <h2 className="font-[family-name:var(--font-display)] text-[19px] font-bold text-[#17161F]">
                  {title}
                </h2>
                <span className={`text-[11px] uppercase tracking-wide text-[#6B6878] ${MONO}`}>
                  {count === 1
                    ? t('exemple.batchCountOne')
                    : t('exemple.batchCount', { n: String(count) })}
                </span>
              </div>
              {copy && (
                <p className="mb-5 max-w-[68ch] text-[14.5px] leading-[1.6] text-[#3D3B49]">
                  {copy.text[locale]}{' '}
                  <Link
                    href={to(useCasePath(copy.slug))}
                    className="font-semibold text-[#2948FC] underline-offset-2 hover:underline"
                  >
                    {locale === 'fr' ? 'Comment faire' : 'How it works'} : {title}
                  </Link>
                </p>
              )}
              <div className="flex flex-col gap-3.5">
                {batch.rows.map((row, rowIndex) => (
                  // One row, one height: each column is as wide as its image's
                  // ratio (rowColumns), so every image shows whole, uncropped.
                  // On a phone they stack, each at its own shape.
                  <div
                    key={rowIndex}
                    className="grid grid-cols-1 gap-3.5 min-[560px]:[grid-template-columns:var(--row-cols)]"
                    style={{ '--row-cols': rowColumns(row) } as CSSProperties}
                  >
                    {row.map((img) => (
                      <div
                        key={img.src}
                        className="overflow-hidden rounded-[14px] bg-[#F7F7FA]"
                        style={{ aspectRatio: `${img.w} / ${img.h}` }}
                      >
                        <img
                          src={img.src}
                          {...responsive(
                            img.src,
                            row.length > 2
                              ? '(min-width: 560px) 25vw, 90vw'
                              : '(min-width: 560px) 50vw, 90vw',
                          )}
                          alt={imageAlt(img.src, locale, title ?? '')}
                          width={img.w}
                          height={img.h}
                          // Only the first batch is above the fold; the rest cost
                          // nothing until scrolled to. Without this the page would
                          // pull every image on load.
                          loading={batchIndex === 0 && rowIndex === 0 ? 'eager' : 'lazy'}
                          fetchPriority={batchIndex === 0 ? 'high' : 'auto'}
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </section>
          );
        })}

        <section className="mt-14 rounded-[20px] bg-[linear-gradient(135deg,#435CFE_0%,#2948FC_48%,#1E36D6_100%)] px-6 py-10 text-center">
          <h2 className="mb-5 font-[family-name:var(--font-display)] text-[20px] font-semibold text-white">
            {t('exemple.ctaTitle')}
          </h2>
          <Link
            href="/connexion"
            className="inline-block rounded-xl bg-white px-6 py-3 text-[13.5px] font-semibold text-[#17161F] transition-transform duration-150 ease-out hover:-translate-y-0.5 active:scale-[0.97]"
          >
            {t('exemple.ctaButton')}
          </Link>
        </section>
      </div>

      <SiteFooter />
    </main>
  );
}
