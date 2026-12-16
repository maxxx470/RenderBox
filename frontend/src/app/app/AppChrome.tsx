'use client';

// The app's chrome — header bar, rail, bottom bar — mounted ONCE by the app
// layout (app/app/layout.tsx, and parametres/layout.tsx) and kept across
// navigations, as Metrio's AppLayout is.
//
// It used to be rendered by every page (each page wrapped itself in
// AppFrame). Changing page therefore unmounted and rebuilt the whole frame:
// the rail re-read its folded state after mount and visibly unfolded then
// folded again on every click, and nothing on screen answered the click until
// the next page's data had arrived. Now only the page under the chrome
// changes; the rail and the header never move, and the entry you clicked is
// marked at once.
//
// Pages still describe what the chrome should show — their title, the plan
// figures they fetched, a project's render tree — through AppFrame, which
// registers it here (see AppFrame.tsx).
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from 'react';
import { usePathname } from 'next/navigation';
import { useTranslations } from '@/lib/i18n/LocaleContext';
import type { TranslationKey } from '@/lib/i18n/dictionaries';
import type { PricingTierId } from '@/lib/pricing-tiers';
import { AppTopbar } from './AppTopbar';
import { HomeSidebar, type RailPage } from './HomeSidebar';
import { MobileNav } from './MobileNav';
import { PlansDialog, type PlansReason, type PlansDetail } from './PlansDialog';
import { ServiceBusyDialog } from './ServiceBusyDialog';
import { isPlaceholderAccount } from '@/lib/account-label';
import type { AppMode } from './CommandBar';
import { SIDEBAR_COOKIE } from './sidebar-cookie';
import type { EngineName } from '@/lib/server/generation/engines/types';
import {
  DEFAULT_ENGINE_VERSION,
  type EngineVersionKey,
} from '@/lib/server/generation/engine-versions';
import { api } from '@/lib/api';
import { useCreditsWatcher } from './fresh-credits';

export interface ChromeQuota {
  tier: PricingTierId | null;
  max: number | null;
  remaining: number | null;
}

/** What the page under the chrome tells it. */
export interface PageRegistration {
  title: string;
  /** What the header shows on a phone when the title is too long. */
  shortTitle?: string | undefined;
  quota: ChromeQuota;
  hasModeChange: boolean;
  hasTree: boolean;
  treeOpen: boolean;
}

export interface PageHandlers {
  onModeChange?: ((mode: AppMode) => void) | undefined;
  onTreeClose?: (() => void) | undefined;
}

interface ChromeContext {
  register: (page: PageRegistration | null) => void;
  handlers: MutableRefObject<PageHandlers>;
  /** Where a project's render tree is portalled into the rail. */
  treeSlot: HTMLElement | null;
  /** Opens « Choisissez une formule » over the page (PlansDialog). */
  openPlans: (reason: PlansReason, detail?: PlansDetail) => void;
  /** The engines' versions run (Kie configured): the bars show their chip. */
  versionsEnabled: boolean;
  /** The version chosen for each engine, kept across pages and visits. */
  versions: Record<EngineName, EngineVersionKey>;
  setVersion: (engine: EngineName, version: EngineVersionKey) => void;
}

const Ctx = createContext<ChromeContext | null>(null);

export function useAppChrome(): ChromeContext | null {
  return useContext(Ctx);
}

/**
 * Which rail entry a URL belongs to. An open project sits under Image, where
 * images are made — Mes images is the list, not a kind of generation
 * (owner, 2026-10-08). An Enhance project never reaches here: /app/[projet]
 * redirects it to /app/enhance.
 */
export function railPageFor(pathname: string): RailPage {
  if (pathname === '/app') return 'dashboard';
  if (pathname.startsWith('/app/images')) return 'images';
  if (pathname.startsWith('/app/generer')) return 'generate';
  if (pathname.startsWith('/app/enhance')) return 'enhance';
  if (pathname.startsWith('/app/video')) return 'video';
  if (pathname.startsWith('/app/tarifs')) return 'pricing';
  if (pathname.startsWith('/app/info')) return 'info';
  if (pathname.startsWith('/parametres')) return 'settings';
  return 'generate';
}

const TITLE_KEY: Record<RailPage, TranslationKey> = {
  dashboard: 'dashboard.title',
  images: 'app.railImages',
  generate: 'app.genHomeTitle',
  enhance: 'enhance.title',
  video: 'video.title',
  pricing: 'tarifs.title',
  info: 'app.railInfo',
  settings: 'parametres.title',
  // /admin has its own layout; never reached inside the app chrome.
  admin: 'app.railAdmin',
};

export function AppChrome({
  userEmail,
  initialQuota,
  initialCollapsed,
  versionsEnabled = false,
  initialVersions = DEFAULT_ENGINE_VERSION,
  initialInfoNew = 0,
  children,
}: {
  userEmail: string;
  initialQuota: ChromeQuota;
  initialCollapsed: boolean;
  versionsEnabled?: boolean;
  /** The account's chosen versions (User.engineVersions), read by the layout. */
  initialVersions?: Record<EngineName, EngineVersionKey>;
  /** Films published on the Info page since the account last opened it. */
  initialInfoNew?: number;
  children: ReactNode;
}) {
  const t = useTranslations();
  const pathname = usePathname() ?? '/app';
  const [page, setPage] = useState<PageRegistration | null>(null);
  // The freshest figures any page has reported: a page that just spent a
  // render knows the new count before the layout (which never re-renders on
  // a client navigation) could.
  const [quota, setQuota] = useState<ChromeQuota>(initialQuota);
  // The balance stays right without a reload (see fresh-credits.ts).
  const onFreshCredits = useCallback(
    (remaining: number) => setQuota((q) => (q.remaining === remaining ? q : { ...q, remaining })),
    [],
  );
  useCreditsWatcher(onFreshCredits);
  const handlers = useRef<PageHandlers>({});
  const [treeSlot, setTreeSlot] = useState<HTMLElement | null>(null);
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  // The rail entry just clicked, shown as current before the page arrives.
  const [pendingPage, setPendingPage] = useState<RailPage | null>(null);
  const [plans, setPlans] = useState<{ reason: PlansReason; detail?: PlansDetail } | null>(null);
  const openPlans = useCallback(
    (reason: PlansReason, detail?: PlansDetail) =>
      setPlans(detail ? { reason, detail } : { reason }),
    [],
  );
  const closePlans = useCallback(() => setPlans(null), []);
  // Kept on the account since 2026-10-16 (owner: « liée au compte »), so the
  // choice follows the user to every device; the browser's localStorage held
  // it before. The bar switches at once; the save runs behind it.
  const [versions, setVersions] = useState(initialVersions);
  const setVersion = useCallback((engine: EngineName, version: EngineVersionKey) => {
    setVersions((prev) => ({ ...prev, [engine]: version }));
    api('/api/users/me', { method: 'PATCH', body: { engineVersion: version } }).catch(() => {
      // Non-fatal — this page keeps the choice; the next visit reads the
      // account's last saved one.
    });
  }, []);

  useEffect(() => {
    setPendingPage(null);
  }, [pathname]);

  // The badge on « Info » (owner, 2026-10-17): the films published there
  // since the account last opened the page. Opening it clears the badge at
  // once and records the visit on the account (« lié au compte »), so the
  // other devices lose it too; the page itself has already been read, so its
  // « Nouveau » tags stay for this visit. Free access saves nothing.
  const [infoNew, setInfoNew] = useState(initialInfoNew);
  useEffect(() => {
    if (infoNew === 0 || railPageFor(pathname) !== 'info') return;
    setInfoNew(0);
    if (isPlaceholderAccount(userEmail)) return;
    api('/api/users/me', { method: 'PATCH', body: { infoSeen: true } }).catch(() => {
      // Non-fatal — the badge comes back on the next load and clears again.
    });
  }, [pathname, infoNew, userEmail]);

  const register = useCallback((next: PageRegistration | null) => {
    setPage(next);
    if (next) setQuota(next.quota);
  }, []);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        document.cookie = `${SIDEBAR_COOKIE}=${next ? '1' : '0'}; path=/; max-age=31536000; samesite=lax`;
      } catch {
        // Non-fatal — the choice just won't survive a reload.
      }
      return next;
    });
  }, []);

  const ctx = useMemo<ChromeContext>(
    () => ({ register, handlers, treeSlot, openPlans, versionsEnabled, versions, setVersion }),
    [register, treeSlot, openPlans, versionsEnabled, versions, setVersion],
  );

  const current = pendingPage ?? railPageFor(pathname);
  const title = page?.title || t(TITLE_KEY[railPageFor(pathname)]);

  return (
    <Ctx.Provider value={ctx}>
      {/* The rail runs the full height against the left edge; the header and
          the page sit in the column beside it, the header touching the rail,
          the top and the right edge (owner, 2026-10-13; floating rounded
          cards on the grey ground from 2026-10-08). */}
      <div className="flex h-dvh overflow-hidden bg-[#EEEEF1]">
        <HomeSidebar
          current={current}
          userEmail={userEmail}
          infoNew={infoNew}
          collapsed={collapsed}
          onToggleCollapsed={toggleCollapsed}
          onNavigateTo={(p) => {
            if (p !== railPageFor(pathname)) setPendingPage(p);
          }}
          mobileOpen={page?.treeOpen ?? false}
          onMobileClose={() => handlers.current.onTreeClose?.()}
          {...(page?.hasModeChange
            ? { onModeChange: (m: AppMode) => handlers.current.onModeChange?.(m) }
            : {})}
          treeSlotRef={page?.hasTree ? setTreeSlot : null}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <AppTopbar
            title={title}
            shortTitle={page?.shortTitle ?? title}
            tier={quota.tier}
            creditsMax={quota.max}
            creditsBalance={quota.remaining}
            userEmail={userEmail}
          />
          <div className="relative flex min-h-0 flex-1">{children}</div>
        </div>
        <MobileNav current={current} infoNew={infoNew} />
      </div>
      {plans && (
        <PlansDialog
          reason={plans.reason}
          detail={plans.detail}
          currentTier={quota.tier}
          demo={isPlaceholderAccount(userEmail)}
          onClose={closePlans}
        />
      )}
      <ServiceBusyDialog credits={quota.remaining} />
    </Ctx.Provider>
  );
}
