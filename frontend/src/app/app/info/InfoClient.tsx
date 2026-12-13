'use client';

import { useLocale } from '@/lib/i18n/LocaleContext';
import { AppSurface, type AppSurfaceProps } from '../AppSurface';
import { MotionFilm } from '@/app/MotionFilm';
import { motionFilm } from '@/app/motion-media';
import { INFO_FILMS, isNewInfoFilm } from './info-films';

/**
 * 2026-10-08 (owner): the films two per row, each introduced by a short
 * title saying what it shows — no paragraph under them and no written
 * changelog below ("les utilisateurs comprendront mieux que du texte
 * écrit"). The changelog still lives on the public /info page.
 */
export function InfoClient({
  surface,
  since,
}: {
  surface: AppSurfaceProps;
  /** Since when a film counts as new for this account (ISO), see info-films.ts. */
  since: string | null;
}) {
  const { t, locale } = useLocale();

  return (
    <AppSurface
      {...surface}
      eyebrow={t('page.infoEyebrow')}
      title={t('app.railInfo')}
      subtitle={t('info.guideTitle')}
    >
      {INFO_FILMS.length === 0 && (
        <p className="rounded-2xl bg-white px-6 py-14 text-center text-[13.5px] text-[#6B6878]">
          {t('info.empty')}
        </p>
      )}
      <div className="grid grid-cols-1 gap-4 min-[900px]:grid-cols-2 min-[900px]:gap-5">
        {INFO_FILMS.map((f) => (
          <figure key={f.id} className="flex flex-col gap-2.5">
            <h2 className="flex items-center gap-2 px-1 font-[family-name:var(--font-display)] text-[16px] font-semibold text-[#17161F]">
              {t(f.title)}
              {/* Published since the last visit (owner, 2026-10-17). */}
              {isNewInfoFilm(f.addedAt, since) && (
                <span className="rounded-md bg-[#FFE4E7] px-1.5 py-0.5 font-[family-name:var(--font-sans)] text-[10.5px] font-bold uppercase tracking-wide text-[#C21F33]">
                  {t('info.filmNew')}
                </span>
              )}
            </h2>
            <MotionFilm
              {...motionFilm(f.id, locale)}
              label={t(f.alt)}
              className="rounded-[18px]"
              expandLabel={t('info.filmExpand')}
            />
          </figure>
        ))}
      </div>
    </AppSurface>
  );
}
