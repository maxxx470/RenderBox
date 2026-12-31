'use client';

import { useState } from 'react';
import { useTranslations } from '@/lib/i18n/LocaleContext';
import { SiteHeader } from '@/components/SiteHeader';
import { Breadcrumbs } from '@/components/Breadcrumbs';
import { SiteFooter } from '@/components/SiteFooter';

type Tab = 'terms' | 'privacy';

export default function LegalPage() {
  const t = useTranslations();
  const [tab, setTab] = useState<Tab>('terms');

  return (
    <main className="min-h-screen">
      <SiteHeader links cta={{ href: '/app', label: t('landing.navStart') }} />
      <div className="mx-auto max-w-2xl px-6 py-12">
        <Breadcrumbs trail={[{ label: t('legal.title') }]} />
        <h1 className="mb-6 font-[family-name:var(--font-display)] text-2xl font-bold text-[#17161F]">
          {t('legal.title')}
        </h1>

        <div className="mb-6 flex gap-1 border-b border-[#ECECF2]">
          {(['terms', 'privacy'] as const).map((key) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`px-4 py-2.5 text-[13px] font-medium ${
                tab === key
                  ? 'border-b-2 border-[#2948FC] text-[#2948FC]'
                  : 'text-[#8A8896] hover:text-[#17161F]'
              }`}
            >
              {key === 'terms' ? t('legal.tabTerms') : t('legal.tabPrivacy')}
            </button>
          ))}
        </div>

        {/* Both texts are in the page, the closed one hidden: a crawler does
            not press the second tab (2026-12-31). */}
        {(['terms', 'privacy'] as const).map((key) => (
          <section key={key} hidden={tab !== key}>
            <h2 className="mb-3 font-[family-name:var(--font-display)] text-[18px] font-bold text-[#17161F]">
              {key === 'terms' ? t('legal.tabTerms') : t('legal.tabPrivacy')}
            </h2>
            <p className="whitespace-pre-line text-[14px] leading-relaxed text-[#17161F]">
              {key === 'terms' ? t('legal.termsBody') : t('legal.privacyBody')}
            </p>
          </section>
        ))}
      </div>
      <SiteFooter />
    </main>
  );
}
