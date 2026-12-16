'use client';

// « Service momentanément très demandé » (2026-12-16, owner, mock-up
// approved): the provider's stock ran out while the customer still holds
// credits. A window rather than a toast, which goes before it is read. It
// says three things: nothing was lost, the balance, and that the bell will
// tell. Never the provider, never a top-up.
//
// Mounted once by the app chrome. Any page hands its error to
// `showServiceBusy(err)`; true means it was that refusal and is dealt with.
import { useCallback, useEffect, useRef, useState } from 'react';
import { TickSquare, TimeCircle } from 'react-iconly';
import { ApiError } from '@/lib/api';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { creditsChanged } from './fresh-credits';
import { refreshNotifications } from './NotificationsBell';
import { RequestError } from './request-error';

const EVENT = 'rp:service-busy';
/** While a stopped customer stays on the site, the bell counts again. */
const RECHECK_MS = 2 * 60 * 1000;

export function showServiceBusy(err: unknown): boolean {
  const code = err instanceof RequestError || err instanceof ApiError ? err.code : '';
  if (code !== 'SERVICE_BUSY') return false;
  // The credits were given back: the window shows the balance after that.
  creditsChanged();
  window.dispatchEvent(new Event(EVENT));
  return true;
}

export function ServiceBusyDialog({ credits }: { credits: number | null }) {
  const { t, locale } = useLocale();
  const [open, setOpen] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    const on = () => {
      setOpen(true);
      setWaiting(true);
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);

  useEffect(() => {
    if (!waiting) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') refreshNotifications();
    }, RECHECK_MS);
    return () => window.clearInterval(id);
  }, [waiting]);

  useEffect(() => {
    if (!open) return;
    button.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, close]);

  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="busy-title"
      aria-describedby="busy-body"
      className="fixed inset-0 z-[80] flex items-end justify-center bg-[#17161F]/45 backdrop-blur-[2px] min-[640px]:items-center min-[640px]:p-6"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="rb-pop-up w-full max-w-[420px] rounded-t-[24px] bg-white px-6 pb-6 pt-7 text-center max-[639px]:max-w-none min-[640px]:rounded-[24px]">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#EEF1FF]">
          <TimeCircle set="curved" size={24} primaryColor="#2948FC" />
        </span>
        <h2
          id="busy-title"
          className="mt-4 font-[family-name:var(--font-display)] text-[19px] font-semibold text-[#17161F]"
        >
          {t('busy.title')}
        </h2>
        <p id="busy-body" className="mt-2 text-[14px] leading-relaxed text-[#6B6878]">
          {t('busy.body')}
        </p>
        <p className="mt-4 flex items-center justify-center gap-2 rounded-xl bg-[#E6F4EA] px-3 py-2.5 text-[13.5px] font-medium text-[#1E7A3D]">
          <TickSquare set="curved" size={18} primaryColor="#1E7A3D" />
          {credits === null
            ? t('busy.creditsSafe')
            : t('busy.creditsSafeCount', {
                credits: credits.toLocaleString(locale === 'fr' ? 'fr-FR' : 'en-US'),
              })}
        </p>
        <button
          ref={button}
          type="button"
          onClick={close}
          className="mt-4 h-11 w-full rounded-xl bg-[#2948FC] text-[14px] font-semibold text-white transition-colors hover:bg-[#1E36D6]"
        >
          {t('busy.ok')}
        </button>
      </div>
    </div>
  );
}
