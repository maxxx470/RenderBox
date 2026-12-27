'use client';

// /admin/utilisateurs/inscrits — opened by the overview's « Utilisateurs »
// card (owner, 2026-12-27: « rendre la carte comme un bouton … les inscrits
// par jour, d'où ils viennent »). Four periods as buttons, then a line per
// day; the period or the day chosen drives where the new accounts come from
// and who they are. Data: GET /api/admin/signups (lib/server/admin/signups.ts).
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useLocale } from '@/lib/i18n/LocaleContext';
import type { TranslationKey } from '@/lib/i18n/dictionaries';
import type { PricingTierId } from '@/lib/pricing-tiers';
import type { Signups } from '@/lib/server/admin/signups';
import { TIER_NAME_KEY } from '@/app/PricingCard';

const CARD = 'rounded-[18px] bg-white p-4 min-[640px]:p-5';
const H2 =
  'font-[family-name:var(--font-display)] text-[15px] font-semibold text-[#17161F] first-letter:uppercase';
const LINK = 'text-[13px] font-semibold text-[#2948FC] hover:underline';

/** Rows of `days` (newest first) each period covers. */
const PERIODS = [
  { label: 'admin.signups.today', from: 0, to: 1 },
  { label: 'admin.signups.yesterday', from: 1, to: 2 },
  { label: 'admin.signups.last7', from: 0, to: 7 },
  { label: 'admin.signups.last30', from: 0, to: 30 },
] as const satisfies readonly { label: TranslationKey; from: number; to: number }[];

export default function AdminSignupsPage() {
  const { t, locale } = useLocale();
  const intl = locale === 'fr' ? 'fr-FR' : 'en-US';
  const num = (n: number) => n.toLocaleString(intl);
  const [data, setData] = useState<Signups | null>(null);
  const [error, setError] = useState(false);
  /** A period's index, or a day (ISO date). */
  const [chosen, setChosen] = useState<number | string>(2);
  const originRef = useRef<HTMLElement>(null);
  const [allDays, setAllDays] = useState(false);
  const [allPeople, setAllPeople] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api<Signups>('/api/admin/signups')
      .then((res) => !cancelled && setData(res))
      .catch(() => !cancelled && setError(true));
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) return <p className="text-sm text-[#B8710B]">{t('admin.overview.loadError')}</p>;
  if (!data) return <p className="text-[13px] text-[#6B6878]">{t('admin.signups.loading')}</p>;

  const choose = (c: number | string) => {
    setChosen(c);
    setAllPeople(false);
  };
  const dayName = (day: string, weekday: 'long' | 'short' = 'long') =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString(intl, {
      weekday,
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    });
  const countryName = (key: string) =>
    /^[A-Z]{2}$/.test(key)
      ? (new Intl.DisplayNames([locale], { type: 'region' }).of(key) ?? key).replace(/ \(.*\)$/, '')
      : key;
  const referralName = (key: string) => {
    const k = `onboarding.referral.${key}` as TranslationKey;
    const s = t(k);
    return s === k ? key : s;
  };

  const period = typeof chosen === 'number' ? PERIODS[chosen] : undefined;
  const inPeriod = new Set(
    period ? data.days.slice(period.from, period.to).map((d) => d.day) : [String(chosen)],
  );
  const people = data.people.filter((p) => inPeriod.has(p.day));
  const title = period ? t(period.label) : dayName(String(chosen));
  const max = Math.max(...data.days.map((d) => d.signups), 1);

  return (
    <div className="flex flex-col gap-5">
      <Link href="/admin" className={`${LINK} self-start py-1`}>
        ← {t('admin.signups.back')}
      </Link>

      <div className="grid grid-cols-2 gap-3 min-[900px]:grid-cols-4">
        {PERIODS.map((p, i) => {
          const rows = data.days.slice(p.from, p.to);
          const on = chosen === i;
          return (
            <button
              key={p.label}
              type="button"
              aria-pressed={on}
              onClick={() => choose(i)}
              className={`rounded-[18px] p-4 text-left transition-colors min-[640px]:p-5 ${
                on ? 'bg-[#2948FC] text-white' : 'bg-white text-[#17161F] hover:bg-[#F7F7FA]'
              }`}
            >
              <span className={`block text-[12px] ${on ? 'text-white/85' : 'text-[#6B6878]'}`}>
                {t(p.label)}
              </span>
              <span className="mt-1 block font-[family-name:var(--font-display)] text-[26px] font-semibold leading-tight">
                {num(rows.reduce((s, d) => s + d.signups, 0))}
              </span>
              <span className={`block text-[12px] ${on ? 'text-white/85' : 'text-[#6B6878]'}`}>
                {t('admin.signups.signedUp')}
              </span>
            </button>
          );
        })}
      </div>

      <section className={CARD}>
        <h2 className={H2}>{t('admin.signups.perDay')}</h2>
        <p className="mt-1 text-[12.5px] text-[#6B6878]">{t('admin.signups.perDayHint')}</p>
        <div className="mt-3 grid grid-cols-[1fr_64px_72px] gap-x-3 border-b border-[#ECECF2] px-2 pb-2 text-[12px] text-[#6B6878]">
          <span>{t('admin.signups.day')}</span>
          <span className="text-right">{t('admin.signups.colSignups')}</span>
          <span className="text-right">{t('admin.signups.colPayers')}</span>
        </div>
        <ul className="divide-y divide-[#ECECF2]">
          {data.days.slice(0, allDays ? data.days.length : 7).map((d) => (
            <li key={d.day}>
              <button
                type="button"
                aria-pressed={chosen === d.day}
                onClick={() => {
                  choose(d.day);
                  // The answer is the card below, out of sight on a phone.
                  originRef.current?.scrollIntoView({ behavior: 'smooth' });
                }}
                className={`grid w-full grid-cols-[1fr_64px_72px] items-center gap-x-3 px-2 py-2.5 text-left text-[13.5px] text-[#17161F] transition-colors ${
                  chosen === d.day ? 'bg-[#EEF1FF]' : 'hover:bg-[#F7F7FA]'
                }`}
              >
                <span className="min-w-0">
                  <span className="block truncate first-letter:uppercase">
                    {dayName(d.day, 'short')}
                  </span>
                  <span className="mt-1.5 block h-1.5 rounded-full bg-[#F2F2F5]">
                    <span
                      className="block h-1.5 rounded-full bg-[#2948FC]"
                      style={{ width: `${(d.signups / max) * 100}%` }}
                    />
                  </span>
                </span>
                <span className="text-right font-semibold tabular-nums">{num(d.signups)}</span>
                <span className="text-right font-semibold tabular-nums">{num(d.payers)}</span>
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          aria-expanded={allDays}
          onClick={() => setAllDays(!allDays)}
          className={`${LINK} mt-2 py-1.5`}
        >
          {t(allDays ? 'admin.ov.less' : 'admin.signups.all30')}
        </button>
      </section>

      <section ref={originRef} className={`${CARD} scroll-mt-5`}>
        <h2 className={H2}>{t('admin.signups.from', { period: title })}</h2>
        {people.length === 0 ? (
          <p className="mt-3 text-[13px] text-[#6B6878]">{t('admin.signups.nobody')}</p>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-6 min-[760px]:grid-cols-2 min-[760px]:gap-10">
            <Origins
              title={t('admin.signups.countries')}
              values={people.map((p) => p.country && countryName(p.country))}
              unknown={t('admin.signups.unknown')}
            />
            <Origins
              title={t('admin.signups.heard')}
              values={people.map((p) => p.referral && referralName(p.referral))}
              unknown={t('admin.signups.unknown')}
            />
          </div>
        )}
      </section>

      <section className={CARD}>
        <h2 className={H2}>{t('admin.signups.who', { period: title, n: num(people.length) })}</h2>
        {people.length === 0 && (
          <p className="mt-3 text-[13px] text-[#6B6878]">{t('admin.signups.nobody')}</p>
        )}
        <ul className="mt-2 divide-y divide-[#ECECF2]">
          {people.slice(0, allPeople ? people.length : 10).map((p) => (
            <li key={p.id}>
              <Link
                href={`/admin/utilisateurs/${p.id}`}
                className="flex items-center gap-3 py-2.5 transition-colors hover:bg-[#F7F7FA]"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium text-[#17161F]">
                    {p.name || p.email}
                  </span>
                  <span className="block truncate text-[12px] text-[#6B6878]">
                    {[p.country && countryName(p.country), p.referral && referralName(p.referral)]
                      .filter(Boolean)
                      .join(' · ') || t('admin.signups.unknown')}
                  </span>
                </span>
                {p.currentTier && (
                  <span className="rounded-md bg-[#EEF1FF] px-2 py-0.5 text-[11px] font-semibold text-[#1E36D6]">
                    {p.currentTier in TIER_NAME_KEY
                      ? t(TIER_NAME_KEY[p.currentTier as PricingTierId])
                      : p.currentTier}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
        {people.length > 10 && (
          <button
            type="button"
            aria-expanded={allPeople}
            onClick={() => setAllPeople(!allPeople)}
            className={`${LINK} mt-1 py-1.5`}
          >
            {allPeople ? t('admin.ov.less') : t('admin.ov.more', { n: num(people.length - 10) })}
          </button>
        )}
      </section>
    </div>
  );
}

/** One question, its answers from the most given, those who skipped it last. */
function Origins({
  title,
  values,
  unknown,
}: {
  title: string;
  values: (string | null)[];
  unknown: string;
}) {
  const sums = new Map<string, number>();
  let skipped = 0;
  for (const v of values) {
    if (v) sums.set(v, (sums.get(v) ?? 0) + 1);
    else skipped++;
  }
  const rows = [...sums].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (skipped) rows.push([unknown, skipped]);
  return (
    <div>
      <h3 className="mb-1 text-[12.5px] text-[#6B6878]">{title}</h3>
      <ul className="divide-y divide-[#ECECF2]">
        {rows.map(([label, n]) => (
          <li
            key={label}
            className="flex items-baseline justify-between gap-3 py-2 text-[14px] text-[#17161F]"
          >
            <span className="min-w-0 truncate">{label}</span>
            <span className="flex-shrink-0 tabular-nums">
              <strong className="font-semibold">{n}</strong>
              <span className="ml-2 text-[12px] text-[#6B6878]">
                {Math.round((n / values.length) * 100)}&nbsp;%
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
