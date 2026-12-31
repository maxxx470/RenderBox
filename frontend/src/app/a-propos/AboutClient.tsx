'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from '@/lib/i18n/LocaleContext';
import { usePublicHref } from '@/lib/public-href';
import { Breadcrumbs } from '@/components/Breadcrumbs';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';
import { ABOUT } from './copy';

const DISPLAY = 'font-[family-name:var(--font-display)]';

export function AboutClient() {
  const t = useTranslations();
  const { locale } = useLocale();
  const to = usePublicHref();

  return (
    <main className="min-h-screen bg-white">
      <SiteHeader links cta={{ href: '/app', label: t('landing.navStart') }} />
      <div className="mx-auto max-w-[760px] px-6 py-10 min-[640px]:py-14">
        <Breadcrumbs trail={[{ label: ABOUT.h1[locale] }]} />
        <h1
          className={`${DISPLAY} text-[32px] font-black leading-[1.1] tracking-[-0.8px] text-[#17161F] min-[640px]:text-[40px]`}
        >
          {ABOUT.h1[locale]}
        </h1>
        <p className="mt-4 text-[16px] leading-[1.6] text-[#3D3B49]">{ABOUT.lede[locale]}</p>
        <div className="mt-10 flex flex-col gap-9">
          {ABOUT.sections.map((s) => (
            <section key={s.heading.en}>
              <h2 className={`${DISPLAY} text-[22px] font-bold leading-[1.25] text-[#17161F]`}>
                {s.heading[locale]}
              </h2>
              <p className="mt-3 text-[15.5px] leading-[1.65] text-[#3D3B49]">{s.body[locale]}</p>
              {s.link && (
                <Link
                  href={to(s.link.href)}
                  className="mt-3 inline-block text-[14px] font-semibold text-[#2948FC]"
                >
                  {s.link.label[locale]} →
                </Link>
              )}
            </section>
          ))}
        </div>
      </div>
      <SiteFooter />
    </main>
  );
}
