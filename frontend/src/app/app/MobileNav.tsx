'use client';

// The app's navigation below 900px, after the owner's Metrio reference
// (Metrio 4.0, src/layouts/MobileNav.tsx): a white floating bar at the
// bottom of the screen with the four main entries and a "Plus" button whose
// menu holds the rest — FR / EN included, which left the crowded header.
// It replaces the old off-canvas rail, which hid the whole app behind a small
// menu button. Since 2026-10-15 (owner, mobile simplification) the Gallery is
// one of the four and the blue "+" beside the bar is gone: it did what
// "Générer" does.
//
// The pages that mount it reserve the room it takes with MOBILE_NAV_PAD.
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Chat, Logout, MoreCircle } from 'react-iconly';
import { useAuth } from '@/contexts/AuthContext';
import { useTranslations } from '@/lib/i18n/LocaleContext';
import { LanguageInlineSwitch } from '@/components/LanguageToggle';
import { WHATSAPP_CHANNEL } from '@/lib/community-links';
import { RailIcon, type RailIconName } from './RailIcon';
import { INFO_BADGE, type RailPage } from './HomeSidebar';
import { AssistantWidget, openAssistant } from './AssistantWidget';

/** Bottom padding for a page that mounts MobileNav: the pill (64px) plus its
 *  margins and the phone's safe area. Nothing from 900px up. */
export const MOBILE_NAV_PAD = 'pb-[calc(104px+env(safe-area-inset-bottom))] min-[900px]:pb-0';
/** A command bar on a page that scrolls below 900px: pinned just above the
 *  bottom menu — the page's MOBILE_NAV_PAD already keeps the menu's room, and
 *  a sticky element stops at the scroller's padding, so bottom-0 is right. */
export const PHONE_STICKY_BAR = 'max-[899px]:sticky max-[899px]:bottom-0 max-[899px]:z-20';

// « Vidéo » is here and not in the bar because the bar is full: five tap
// targets of 58px are what a 360px phone holds, and the four that are there
// are the ones a session starts from. But it has to be reachable SOMEWHERE on
// a phone — it shipped on 2026-11-07 with a rail entry and nothing at all
// below 900px, so the page existed and no phone could open it, while the
// relance e-mails tell the reader to go to the « Vidéo » tab.
const MORE_PAGES: RailPage[] = ['views', 'video', 'info', 'settings', 'pricing', 'admin'];

export function MobileNav({
  current,
  infoNew = 0,
}: {
  current: RailPage;
  /** Films published on the Info page since the account last opened it:
   *  the badge on « Plus » and on « Info » inside it (owner, 2026-10-17). */
  infoNew?: number;
}) {
  const t = useTranslations();
  const { logout, loggingOut, user } = useAuth();
  const isAdmin = user?.role === 'ADMIN' || user?.role === 'SUPERADMIN';
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (e: PointerEvent) => {
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);

  // `short` is what fits under the glyph (56px); the full name stays the
  // accessible one ("Générateur d'images" does not fit, owner 2026-10-10).
  const main: {
    page: RailPage;
    href: string;
    label: string;
    short?: string;
    icon: RailIconName;
  }[] = [
    { page: 'dashboard', href: '/app', label: t('app.railHome'), icon: 'dashboard' },
    {
      page: 'generate',
      href: '/app/generer',
      label: t('app.modeGenerate'),
      short: t('app.navGenerateShort'),
      icon: 'image',
    },
    { page: 'enhance', href: '/app/enhance', label: t('app.railEnhance'), icon: 'enhance' },
    { page: 'images', href: '/app/images', label: t('app.railImages'), icon: 'projects' },
  ];
  const more: { page: RailPage; href: string; label: string; icon: RailIconName }[] = [
    { page: 'views', href: '/app/vues', label: t('app.railViews'), icon: 'views' },
    { page: 'video', href: '/app/video', label: t('app.railVideo'), icon: 'video' },
    { page: 'info', href: '/app/info', label: t('app.railInfo'), icon: 'info' },
    { page: 'settings', href: '/parametres', label: t('parametres.title'), icon: 'settings' },
    { page: 'pricing', href: '/app/tarifs', label: t('app.railPricing'), icon: 'pricing' },
    ...(isAdmin
      ? [
          {
            page: 'admin' as const,
            href: '/admin',
            label: t('app.railAdmin'),
            icon: 'admin' as const,
          },
        ]
      : []),
  ];
  const moreActive = moreOpen || MORE_PAGES.includes(current);

  // One tap target: 58×52 (five fit a 360px phone), label under the glyph,
  // the current one on the tint.
  const item = (active: boolean) =>
    `flex h-[52px] w-[58px] flex-col items-center justify-center gap-0.5 rounded-2xl text-[10.5px] font-medium transition-colors duration-150 ${
      active ? 'bg-[#EEF1FF] text-[#1E36D6]' : 'text-[#3D3B49]'
    }`;

  return (
    <>
      <nav
        aria-label={t('app.railNavigation')}
        className="pointer-events-none fixed inset-x-0 bottom-0 z-40 min-[900px]:hidden"
      >
        <div className="pointer-events-auto flex items-end justify-center px-4 pb-[calc(20px+env(safe-area-inset-bottom))] pt-3">
          <div className="flex items-center gap-1 rounded-2xl bg-white/95 p-1.5 shadow-[0_8px_30px_rgba(23,22,31,0.10)] backdrop-blur-md">
            {main.map((m) => {
              const active = current === m.page;
              return (
                <Link
                  key={m.page}
                  href={m.href}
                  aria-label={m.label}
                  {...(active ? { 'aria-current': 'page' as const } : {})}
                  className={item(active)}
                >
                  <RailIcon name={m.icon} />
                  <span>{m.short ?? m.label}</span>
                </Link>
              );
            })}

            <div className="relative" ref={moreRef}>
              <button
                type="button"
                onClick={() => setMoreOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={moreOpen}
                {...(infoNew > 0
                  ? {
                      'aria-label': `${t('app.mobileMore')}, ${t('app.infoNewCount', { n: String(infoNew) })}`,
                    }
                  : {})}
                className={`relative ${item(moreActive)}`}
              >
                {infoNew > 0 && (
                  <span aria-hidden className={`absolute right-2 top-1 ${INFO_BADGE}`}>
                    {infoNew > 99 ? '99+' : infoNew}
                  </span>
                )}
                <MoreCircle set="curved" size={20} primaryColor="#2948FC" />
                <span>{t('app.mobileMore')}</span>
              </button>

              {moreOpen && (
                <div
                  role="menu"
                  className="rb-pop-up absolute bottom-full right-0 mb-3 w-60 rounded-2xl bg-white p-2 shadow-[0_12px_32px_rgba(23,22,31,0.14)]"
                >
                  {more.map((m) => {
                    const active = current === m.page;
                    return (
                      <Link
                        key={m.page}
                        href={m.href}
                        role="menuitem"
                        onClick={() => setMoreOpen(false)}
                        {...(active ? { 'aria-current': 'page' as const } : {})}
                        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] font-medium transition-colors ${
                          active
                            ? 'bg-[#EEF1FF] text-[#1E36D6]'
                            : 'text-[#3D3B49] hover:bg-[#F7F7FA]'
                        }`}
                      >
                        <RailIcon name={m.icon} />
                        {m.label}
                        {m.page === 'info' && infoNew > 0 && (
                          <span aria-hidden className={`ml-auto ${INFO_BADGE}`}>
                            {infoNew > 99 ? '99+' : infoNew}
                          </span>
                        )}
                      </Link>
                    );
                  })}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreOpen(false);
                      openAssistant();
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] font-semibold text-[#1E36D6] transition-colors hover:bg-[#EEF1FF]"
                  >
                    <Chat set="curved" size={18} primaryColor="#2948FC" />
                    {t('app.assistant')}
                  </button>
                  <a
                    href={WHATSAPP_CHANNEL}
                    target="_blank"
                    rel="noopener noreferrer"
                    role="menuitem"
                    onClick={() => setMoreOpen(false)}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] font-semibold text-[#128C3E] transition-colors hover:bg-[#EAF8EF]"
                  >
                    <img
                      src="/rail/whatsapp.webp"
                      alt=""
                      aria-hidden
                      width={20}
                      height={20}
                      className="h-5 w-5 rounded-[6px]"
                    />
                    {t('app.whatsappJoin')}
                  </a>
                  <div className="my-1 h-px bg-[#ECECF2]" />
                  <div className="flex items-center justify-between px-3 py-2 text-[14px] font-medium text-[#3D3B49]">
                    {t('app.mobileLanguage')}
                    <LanguageInlineSwitch className="rounded-lg bg-[#F2F2F5] px-2.5 py-1.5" />
                  </div>
                  <div className="my-1 h-px bg-[#ECECF2]" />
                  <button
                    type="button"
                    role="menuitem"
                    disabled={loggingOut}
                    onClick={async () => {
                      setMoreOpen(false);
                      await logout();
                      // Out of the site, onto the landing (owner, 2026-10-08).
                      window.location.assign('/');
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] font-medium text-[#C2361F] transition-colors hover:bg-[#FCEDEA] disabled:opacity-60"
                  >
                    <Logout set="curved" size={18} primaryColor="#D6432A" />
                    {t('parametres.logoutButton')}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </nav>
      {/* The help chat, opened from the rail or the menu above. Outside the
        nav, which is hidden from 900px. */}
      <AssistantWidget />
    </>
  );
}
