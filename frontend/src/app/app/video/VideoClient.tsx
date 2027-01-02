'use client';

// The video workspace (2026-11-07, rebuilt a second time the same day after
// the owner saw it on screen: « L'élément à droite, la bande verticale
// droite, doit être fixe, bien collée à droite … La commande bar doit être
// bien en bas. Prends comme référence les anciennes pages de génération
// d'images et d'amélioration »).
//
// So it is no longer an AppSurface page — AppSurface is the frame for
// Paramètres, Info and Exemples: a centred 1100px column that scrolls, which
// is why the settings looked like a floating card and the bar sat wherever
// the content happened to end. This page now has the WORKSPACE skeleton, the
// one Améliorer and the image generator use:
//
//   <main>  the stage, scrolling, with the command bar pinned at its bottom
//   <aside> 300px flush against the right edge, full height under the
//           header, square, a hairline on its left — a drawer below 900px.
//
// Image to video only. The source is one of the account's own renders, or an
// image attached with the « + », which is uploaded first and becomes one.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download } from 'react-iconly';
import { AppFrame } from '../AppFrame';
import { showServiceBusy } from '../ServiceBusyDialog';
import type { AppSurfaceProps } from '../AppSurface';
import { MOBILE_NAV_PAD, PHONE_STICKY_BAR } from '../MobileNav';
import type { RecentRenderCardData } from '../GenerationHome';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { api, ApiError } from '@/lib/api';
import { getCsrfTokenForUpload } from '@/lib/csrf-client';
import { fitForUpload } from '../fit-upload';
import { readErrorCode } from '../request-error';
import {
  DEFAULT_VIDEO_MODEL,
  VIDEO_MODELS,
  videoRatioChoicesFor,
  type VideoMode,
  type VideoModelKey,
} from '@/lib/server/generation/video-models';
import {
  defaultVideoDuration,
  maxVideoRequestLength,
  pricedVideoSizes,
  videoDurationFrom,
  videoSizeLabel,
} from '@/lib/video-settings';
import { VideoBar, type VideoBarState } from './VideoBar';
import { VideoSettings } from './VideoSettings';

interface VideoJobRow {
  id: string;
  model: string;
  camera: string;
  duration: number;
  resolution: string;
  status: 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'EXPIRED';
  creditsCharged: number;
  refunded: boolean;
  failCode: string | null;
  createdAt: string;
  sourceNodeId: string | null;
}

/** The first size of this engine that has a verified price. Veo 3.1 lists
 *  720p first but is priced at 1080p only, so a plain « first size » left the
 *  send button greyed with no reason given. */
function pricedResolution(model: VideoModelKey, duration: number): string {
  return pricedVideoSizes(model, duration)[0] ?? '720p';
}

/** While a clip works, ask again. This poll is also the heartbeat that
 *  settles what the callback never closed — see sweep.ts. */
const POLL_MS = 8_000;

const CAPTION =
  'mb-2 block font-[family-name:var(--font-mono)] text-[11px] font-medium uppercase tracking-[0.14em] text-[#8A8896]';

export function VideoClient({
  surface,
  recentRenders,
}: {
  surface: AppSurfaceProps;
  recentRenders: RecentRenderCardData[];
}) {
  const { t, locale } = useLocale();

  const firstCaps = VIDEO_MODELS[DEFAULT_VIDEO_MODEL].capabilities;
  const [state, setState] = useState<VideoBarState>({
    model: DEFAULT_VIDEO_MODEL,
    // « Aucun mouvement » by default (owner, 2026-12-14).
    camera: 'static',
    environment: ['trees', 'clouds'],
    intensity: 'natural',
    duration: defaultVideoDuration(DEFAULT_VIDEO_MODEL),
    resolution: pricedResolution(DEFAULT_VIDEO_MODEL, defaultVideoDuration(DEFAULT_VIDEO_MODEL)),
    // Nothing chosen = the clip keeps the render's own framing. A default of
    // 16:9 would silently recrop a portrait render.
    ratio: null,
    audio: firstCaps.audio === 'always',
    note: '',
  });
  /** The duration the user chose themselves, kept from one engine to the next
   *  as far as the new one allows — see videoDurationFrom. */
  const [pickedDuration, setPickedDuration] = useState<number | null>(null);
  // NOTHING is pinned on arrival (owner: « C'est l'utilisateur lui-même qui
  // décide de mettre une image ou pas »). Pre-selecting the latest render
  // also made the send button look ready to spend credits on an image
  // nobody had chosen.
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [endId, setEndId] = useState<string | null>(null);
  /** The settings column, a drawer below 900px. */
  const [panelOpen, setPanelOpen] = useState(false);
  const [recent, setRecent] = useState(recentRenders);
  const [jobs, setJobs] = useState<VideoJobRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The clip shown under « Vidéo ». NOTHING on arrival (owner, 2026-12-13:
   *  « la dernière vidéo générée est persistante … c'est pas normal »): it is
   *  the clip launched in this visit, or one picked in « Vidéos récentes ».
   *  Until then the stage showed the account's latest finished clip, forever. */
  const [shownJobId, setShownJobId] = useState<string | null>(null);

  const caps = VIDEO_MODELS[state.model].capabilities;

  // Changing engine can leave an impossible duration, size or end frame
  // behind. The settings snap to what the new engine really offers, rather
  // than letting the request be refused later.
  useEffect(() => {
    setState((s) => {
      const next = VIDEO_MODELS[s.model].capabilities;
      const withEnd = endId !== null && next.modes.includes('first_last');
      const duration = videoDurationFrom(
        s.model,
        withEnd ? 'first_last' : (next.modes[0] ?? 'first'),
        pickedDuration,
      );
      return {
        ...s,
        duration,
        resolution: pricedVideoSizes(s.model, duration).includes(s.resolution)
          ? s.resolution
          : pricedResolution(s.model, duration),
        // Engines do not spell their frames the same way (Kling has no 4:3,
        // Wan has no ratio at all), so one the new engine cannot take falls
        // back to « follow the image » rather than to a refusal after the
        // click.
        ratio: s.ratio && videoRatioChoicesFor(s.model).includes(s.ratio) ? s.ratio : null,
        audio: next.audio === 'toggle' ? s.audio : next.audio === 'always',
      };
    });
  }, [state.model, pickedDuration, endId]);

  useEffect(() => {
    if (!caps.modes.includes('first_last')) setEndId(null);
  }, [caps]);

  const mode: VideoMode = caps.modes.includes('first')
    ? endId && caps.modes.includes('first_last')
      ? 'first_last'
      : 'first'
    : 'reference';

  const load = useCallback(async () => {
    try {
      const data = await api<{ jobs: VideoJobRow[] }>('/api/video/jobs');
      setJobs(data.jobs);
    } catch {
      // A failed poll is not worth a message: the next one is 8 s away.
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const working = jobs.some((j) => j.status === 'PENDING' || j.status === 'RUNNING');
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [working, load]);

  /**
   * An image from the computer (owner: « en cliquant sur le +, il doit aussi
   * pouvoir ajouter des images extérieures au site »). The video route only
   * accepts a node this account owns, so the file goes up through the SAME
   * route a source photo takes — magic bytes checked server-side — and the
   * node it creates becomes the source like any other.
   */
  async function attach(file: File, slot: 'source' | 'end') {
    if (uploading || busy) return;
    setUploading(true);
    setError(null);
    try {
      const project = await api<{ id: string }>('/api/projects', {
        method: 'POST',
        body: {
          name: t('video.projectName', {
            date: new Date().toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'en-US', {
              day: 'numeric',
              month: 'short',
            }),
          }),
        },
      });
      const form = new FormData();
      form.append('file', await fitForUpload(file));
      const csrf = getCsrfTokenForUpload();
      const res = await fetch(`/api/projects/${project.id}/upload`, {
        method: 'POST',
        body: form,
        credentials: 'include',
        headers: csrf ? { 'x-csrf-token': csrf } : {},
      });
      if (!res.ok) {
        // Created only to hold this image; it has nothing else in it.
        void api(`/api/projects/${project.id}`, { method: 'DELETE' }).catch(() => undefined);
        setError(await readErrorCode(res));
        return;
      }
      const node = (await res.json()) as { id: string };
      if (slot === 'end') setEndId(node.id);
      else setSourceId(node.id);
      // It is one of the account's images now, so it joins the strip.
      setRecent((list) => [
        {
          id: node.id,
          projectId: project.id,
          projectName: '',
          preset: null,
          engine: null,
          editType: null,
        },
        ...list,
      ]);
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.code : 'UPLOAD_FAILED');
    } finally {
      setUploading(false);
    }
  }

  async function send() {
    if (!sourceId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const started = await api<{ jobId: string }>('/api/video/jobs', {
        method: 'POST',
        // api() serialises the body itself: stringifying here sent a JSON
        // STRING, which the route's zod parse refused as INVALID_REQUEST —
        // no clip could ever start (found 2026-11-24).
        body: {
          model: state.model,
          mode,
          ...(mode === 'reference' ? { referenceNodeIds: [sourceId] } : { sourceNodeId: sourceId }),
          ...(mode === 'first_last' && endId ? { endNodeId: endId } : {}),
          camera: state.camera,
          environment: state.environment,
          intensity: state.intensity,
          duration: state.duration,
          resolution: state.resolution,
          ...(state.ratio ? { ratio: state.ratio } : {}),
          audio: state.audio,
          ...(state.note.trim() ? { request: state.note.trim() } : {}),
        },
      });
      setState((s) => ({ ...s, note: '' }));
      setShownJobId(started.jobId);
      await load();
    } catch (err: unknown) {
      if (!showServiceBusy(err)) setError(err instanceof ApiError ? err.code : 'UNKNOWN');
    } finally {
      setBusy(false);
    }
  }

  const statusLabel = useMemo(
    () => ({
      PENDING: t('video.statusPending'),
      RUNNING: t('video.statusRunning'),
      SUCCEEDED: t('video.statusReady'),
      FAILED: t('video.statusFailed'),
      EXPIRED: t('video.statusFailed'),
    }),
    [t],
  );

  const shown = shownJobId ? (jobs.find((j) => j.id === shownJobId) ?? null) : null;
  const shownReady = shown?.status === 'SUCCEEDED' ? shown : null;
  const shownWorking = shown?.status === 'PENDING' || shown?.status === 'RUNNING';
  const shownFailed = shown?.status === 'FAILED' || shown?.status === 'EXPIRED';

  return (
    <AppFrame
      current="video"
      topbar={{
        title: t('video.title'),
        tier: surface.tier,
        creditsMax: surface.creditsMax,
        creditsBalance: surface.creditsBalance,
        userEmail: surface.userEmail,
      }}
    >
      {/* Below 900px the page scrolls and the bar stays pinned above the
          bottom menu — the arrangement Améliorer has used since the owner
          found the phone layout broken (2026-10-22). */}
      <main
        className={`flex min-w-0 flex-1 flex-col overflow-hidden max-[899px]:overflow-y-auto ${MOBILE_NAV_PAD}`}
      >
        <div className="flex items-center justify-between gap-3 px-3.5 pt-3 min-[900px]:hidden">
          <p className="min-w-0 text-[12.5px] leading-snug text-[#8A8896]">{t('video.subtitle')}</p>
          <button
            type="button"
            onClick={() => setPanelOpen(true)}
            className="inline-flex flex-shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-[#EEF1FF] px-2.5 py-1.5 text-[12px] font-semibold text-[#1E36D6]"
          >
            {t('video.settings')}
          </button>
        </div>

        <section className="min-h-0 flex-1 overflow-y-auto px-2.5 pt-4 min-[640px]:px-5 min-[640px]:pt-5">
          {/* On a phone the header already names the page (owner,
              2026-10-15), so this title is desktop-only — the same block
              the image generator opens with. */}
          <div className="mb-4 max-[899px]:hidden">
            <h2 className="mb-1 font-[family-name:var(--font-display)] text-base font-semibold text-[#17161F]">
              {t('video.title')}
            </h2>
            <p className="text-[13px] text-[#8A8896]">{t('video.subtitle')}</p>
          </div>
          {/* The stage fills the height it is given and centres what
              is in it, as the generator's fan does — otherwise a short
              empty state sits at the top of a grey void. */}
          <div className="mx-auto flex min-h-full max-w-[920px] flex-col justify-center gap-4 pb-2">
            {recent.length === 0 && !sourceId ? (
              <p className="rounded-2xl bg-white px-6 py-14 text-center text-[13.5px] text-[#6B6878]">
                {t('video.noRender')}
              </p>
            ) : (
              <div className="grid gap-4 min-[860px]:grid-cols-2">
                <figure className="m-0">
                  <figcaption className={CAPTION}>{t('video.source')}</figcaption>
                  {sourceId ? (
                    <img
                      src={`/api/render-nodes/${sourceId}/image`}
                      alt=""
                      className="w-full rounded-xl bg-white object-contain"
                    />
                  ) : (
                    // The same shape as the video card beside it (owner,
                    // 2026-11-07: « j'aime le logo que tu as mis dans "Votre
                    // vidéo apparaîtra ici" … de l'autre côté aussi on peut
                    // faire un truc comme ça »). The mark is the Galerie
                    // tile, because what the card asks for is one of the
                    // account's own images — not a new render.
                    <div className="flex h-44 flex-col items-center justify-center gap-2 rounded-xl bg-white px-4 text-center text-[13px] text-[#8A8896]">
                      <img
                        src="/rail/images.webp"
                        alt=""
                        aria-hidden
                        width={36}
                        height={36}
                        className="h-9 w-9 rounded-lg bg-white opacity-80"
                      />
                      {t('video.pickSource')}
                    </div>
                  )}
                </figure>
                <figure className="m-0">
                  <figcaption className={CAPTION}>{t('video.result')}</figcaption>
                  {shownReady ? (
                    <video
                      key={shownReady.id}
                      src={`/api/video/jobs/${shownReady.id}/file`}
                      controls
                      playsInline
                      preload="none"
                      {...(shownReady.sourceNodeId
                        ? { poster: `/api/render-nodes/${shownReady.sourceNodeId}/image` }
                        : {})}
                      className="w-full rounded-xl bg-black"
                    />
                  ) : null}
                  {shownReady ? (
                    // The same blue button as under an image render (owner,
                    // 2026-12-13: « un peu comme sur la page de génération
                    // d'images »).
                    <div className="mt-2 flex">
                      <a
                        href={`/api/video/jobs/${shownReady.id}/file?download=1`}
                        download={`renderpro-${shownReady.id}.mp4`}
                        className="flex h-[30px] items-center gap-1.5 rounded-lg bg-[#2948FC] px-3 text-[12px] font-semibold text-white transition-colors hover:bg-[#1E36D6]"
                      >
                        <Download set="curved" size={15} primaryColor="#ffffff" />
                        {t('images.download')}
                      </a>
                    </div>
                  ) : (
                    <div className="flex h-44 flex-col items-center justify-center gap-2 rounded-xl bg-white px-4 text-center text-[13px] text-[#8A8896]">
                      {/* The module's own mark — the engine cards wear their
                        vendor's logo, so this one speaks for the module. */}
                      <img
                        src="/engines/video.webp"
                        alt=""
                        aria-hidden
                        width={36}
                        height={36}
                        className="h-9 w-9 rounded-lg bg-white opacity-80"
                      />
                      {shownWorking
                        ? t('video.statusRunning')
                        : shownFailed
                          ? t('video.statusFailed')
                          : t('video.resultEmpty')}
                      {shownFailed && shown?.refunded && <span>{t('video.refunded')}</span>}
                    </div>
                  )}
                </figure>
              </div>
            )}

            {error && (
              <p className="mt-4 rounded-xl bg-[#FFE4E7] px-4 py-3 text-[13px] text-[#C21F33]">
                {error === 'INSUFFICIENT_CREDITS' || error === 'NO_ACTIVE_TIER'
                  ? t('video.errorCredits')
                  : error === 'PRICE_NOT_VERIFIED'
                    ? t('video.priceUnknown')
                    : error === 'RATE_LIMITED'
                      ? t('video.errorTooMany')
                      : error === 'REQUEST_TOO_LONG'
                        ? t('video.errorTooLong', { max: maxVideoRequestLength(state.model) })
                        : t('video.errorGeneric')}
              </p>
            )}
          </div>
        </section>

        {/* The command bar, at the bottom of the page area. */}
        <div className={PHONE_STICKY_BAR}>
          <VideoBar
            state={state}
            onChange={(next) => {
              if (next.duration !== undefined) setPickedDuration(next.duration);
              // A new engine starts on its base size: the one left from the
              // engine before may be a dearer one here (Wan at 1080p).
              const size = next.model
                ? { resolution: pricedResolution(next.model, defaultVideoDuration(next.model)) }
                : {};
              setState((s) => ({ ...s, ...next, ...size }));
            }}
            sourceThumbId={sourceId}
            endThumbId={endId}
            onAttach={(file, slot) => void attach(file, slot)}
            onGallery={(nodeId, slot) => {
              if (slot === 'end') setEndId(nodeId);
              else setSourceId(nodeId);
            }}
            onClearSource={() => {
              setSourceId(null);
              setEndId(null);
            }}
            onClearEnd={() => setEndId(null)}
            onSend={() => void send()}
            busy={busy || uploading}
          />
        </div>
      </main>

      <>
        {panelOpen && (
          <div
            className="fixed inset-0 z-30 bg-black/30 min-[900px]:hidden"
            onClick={() => setPanelOpen(false)}
            aria-hidden
          />
        )}
        {/* The shot settings — the full-height right column, flush against
            the edge, as the materials sheet and the tree are on a project. */}
        <aside
          className={`${
            panelOpen ? 'flex' : 'hidden'
          } fixed bottom-0 right-0 top-16 z-[35] w-[300px] flex-col overflow-hidden bg-white px-4 py-4.5 ${MOBILE_NAV_PAD} min-[900px]:static min-[900px]:z-auto min-[900px]:flex min-[900px]:flex-shrink-0 min-[900px]:border-l min-[900px]:border-[#ECECF2]`}
        >
          <VideoSettings
            camera={state.camera}
            environment={state.environment}
            intensity={state.intensity}
            onChange={(next) => setState((s) => ({ ...s, ...next }))}
            videos={jobs.map((j) => ({
              id: j.id,
              sourceNodeId: j.sourceNodeId,
              status: j.status,
              title: `${VIDEO_MODELS[j.model as VideoModelKey]?.label ?? j.model} · ${j.duration} s · ${videoSizeLabel(j.resolution)}`,
              statusLabel: statusLabel[j.status],
            }))}
            shownVideoId={shownJobId}
            onPickVideo={(id) => {
              setShownJobId(id);
              setPanelOpen(false);
            }}
          />
        </aside>
      </>
    </AppFrame>
  );
}
