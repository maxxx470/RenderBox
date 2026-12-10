'use client';

// « Vues » (owner, 2026-12-10): one render in, other images of the same
// project out. Améliorer's layout: the image on the stage, a short command bar
// under it, the choices in the right column. A close-up and a cut-out are
// asked by tapping the image; the frame drawn is the one the server crops
// (closeupFrame).
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Camera, Category, Download } from 'react-iconly';
import { useToast } from '@/contexts/ToastContext';
import { useLocale, useTranslations } from '@/lib/i18n/LocaleContext';
import { api } from '@/lib/api';
import { getCsrfTokenForUpload } from '@/lib/csrf-client';
import {
  DEFAULT_RESOLUTION,
  RESOLUTIONS,
  type ResolutionKey,
} from '@/lib/server/generation/resolutions';
import {
  ANGLE_KEYS,
  ANGLE_LABELS,
  closeupFrame,
  DEFAULT_LAYER_COUNT,
  LAYER_COUNTS,
  VIEW_IMAGE_LABELS,
  VIEW_KIND_LABELS,
  VIEW_KINDS,
  viewPrice,
  VIEWS_ENGINE,
  viewSize,
  ZOOM_KEYS,
  ZOOM_LABELS,
  type AngleKey,
  type ViewEditType,
  type ViewKind,
  type ZoomKey,
} from '@/lib/server/generation/views';
import { AppFrame } from '../AppFrame';
import { useAppChrome } from '../AppChrome';
import type { AppSurfaceProps } from '../AppSurface';
import { EnhanceBar } from '../enhance/EnhanceBar';
import { fitForUpload, UPLOAD_FIT } from '../fit-upload';
import { creditsChanged, useSyncedCredits } from '../fresh-credits';
import type { RecentRenderCardData } from '../GenerationHome';
import { MOBILE_NAV_PAD, PHONE_STICKY_BAR } from '../MobileNav';
import { RecentImages, recentImageLabel, useFreshRecent } from '../RecentImages';
import {
  creditDetailOf,
  creditErrorKey,
  isGenerationTimeout,
  isServiceNotConfigured,
  notConfiguredKey,
  plansReasonFor,
  readErrorCode,
  RequestError,
} from '../request-error';
import { SourceResultStage } from '../SourceResultStage';
import { ACCEPTED_UPLOAD_TYPES } from '../upload-types';
import { useObjectUrl } from '../use-object-url';
import { zipFiles } from '../zip';

const HEADING =
  'font-[family-name:var(--font-display)] text-[11px] uppercase tracking-wide text-[#8A8896]';
const PRIMARY =
  'rounded-lg bg-gradient-to-br from-[#435CFE] via-[#2948FC] to-[#1E36D6] px-3 py-1.5 text-[12px] font-semibold text-white transition-[filter] hover:brightness-110 disabled:opacity-50';
const SECONDARY =
  'rounded-lg bg-[#F2F2F5] px-3 py-1.5 text-[12px] font-semibold text-[#3D3B49] transition-colors hover:bg-[#E9E9EE] disabled:opacity-50';
/** The usual squares behind a transparent image. */
const CHECKER =
  'bg-[repeating-conic-gradient(#E3E3EA_0%_25%,#ffffff_0%_50%)] bg-[length:20px_20px]';

interface Session {
  projectId: string;
  sourceNodeId: string;
}

interface ViewImage {
  id: string;
  editType: ViewEditType;
}

const shown = (id: string) => `/api/render-nodes/${id}/image?size=view`;
const file = (id: string) => `/api/render-nodes/${id}/image`;
const isTransparent = (image: ViewImage) =>
  image.editType === 'view_cutout' || image.editType === 'view_layer';

function Choice<K extends string | number>({
  label,
  options,
  value,
  onChange,
  disabled,
  columns,
}: {
  label: string;
  options: readonly { key: K; label: string }[];
  value: K;
  onChange: (key: K) => void;
  disabled: boolean;
  columns: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="mt-2.5">
      <p className="mb-1.5 text-[11.5px] font-medium text-[#6B6878]">{label}</p>
      <div className={`grid gap-1 rounded-xl bg-[#F7F7FA] p-1 ${columns}`}>
        {options.map((o) => (
          <button
            key={o.key}
            type="button"
            role="radio"
            aria-checked={o.key === value}
            disabled={disabled}
            onClick={() => onChange(o.key)}
            className={`rounded-lg px-2 py-1.5 text-[12.5px] font-semibold transition-colors ${
              o.key === value ? 'bg-[#2948FC] text-white' : 'text-[#3D3B49] hover:bg-white'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ViewsClient({
  surface,
  initialSession,
  recentRenders,
}: {
  surface: AppSurfaceProps;
  initialSession: Session | null;
  recentRenders: RecentRenderCardData[];
}) {
  const t = useTranslations();
  const { locale } = useLocale();
  const { toast } = useToast();
  const chrome = useAppChrome();

  const [photo, setPhoto] = useState<File | null>(null);
  const [session, setSession] = useState<Session | null>(initialSession);
  const [kind, setKind] = useState<ViewKind>('closeup');
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState<ZoomKey>('medium');
  const [angle, setAngle] = useState<AngleKey>('front');
  const [side, setSide] = useState<File | null>(null);
  const [layers, setLayers] = useState<number>(DEFAULT_LAYER_COUNT);
  const [instruction, setInstruction] = useState('');
  const [chosenSize, setChosenSize] = useState<ResolutionKey>(DEFAULT_RESOLUTION);
  const [results, setResults] = useState<ViewImage[]>([]);
  const [working, setWorking] = useState(false);
  const [zipping, setZipping] = useState(false);
  const [recent, setRecent] = useState<RecentRenderCardData[]>(recentRenders);
  useFreshRecent(setRecent);
  const [remaining, setRemaining] = useState(surface.creditsBalance);
  useSyncedCredits(setRemaining);
  const [panelOpen, setPanelOpen] = useState(false);
  const sideRef = useRef<HTMLInputElement>(null);
  const attachRef = useRef<HTMLInputElement>(null);

  const preview = useObjectUrl(photo);
  const sideUrl = useObjectUrl(side);
  const sourceSrc = session ? shown(session.sourceNodeId) : preview;
  const resolution = viewSize(kind, chosenSize);
  const cost = viewPrice(kind, resolution, layers);
  const pointing = kind === 'closeup' || kind === 'cutout';

  // The image box is the picture itself, as large as the stage allows: the
  // point and the frame are placed in percent of it.
  const stageRef = useRef<HTMLDivElement>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [fit, setFit] = useState<{ w: number; h: number } | null>(null);
  const picking = results.length === 0;
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !natural || !picking) return;
    const read = () => {
      const k = Math.min(
        (stage.clientWidth - 24) / natural.w,
        (stage.clientHeight - 24) / natural.h,
      );
      if (k > 0) setFit({ w: Math.floor(natural.w * k), h: Math.floor(natural.h * k) });
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [natural, picking]);

  function changeSource(next: { photo: File | null; session: Session | null }) {
    if (working) return;
    setPhoto(next.photo);
    setSession(next.session);
    setResults([]);
    setPoint(null);
    setNatural(null);
    setFit(null);
    setPanelOpen(false);
  }

  function changeKind(next: ViewKind) {
    setKind(next);
    setPoint(null);
    setResults([]);
    setInstruction('');
  }

  function place(e: MouseEvent<HTMLButtonElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    // A keyboard press has no position: the middle.
    const fromKeyboard = e.detail === 0;
    const percent = (v: number, size: number) =>
      fromKeyboard ? 50 : Math.min(100, Math.max(0, (v / size) * 100));
    setPoint({
      x: percent(e.clientX - box.left, box.width),
      y: percent(e.clientY - box.top, box.height),
    });
  }

  async function post(url: string, form: FormData): Promise<Response> {
    const csrf = getCsrfTokenForUpload();
    const res = await fetch(url, {
      method: 'POST',
      body: form,
      credentials: 'include',
      headers: csrf ? { 'x-csrf-token': csrf } : {},
    });
    if (!res.ok) throw new RequestError(await readErrorCode(res));
    return res;
  }

  /** A photo attached here goes into a project of its own, once. */
  async function ensureStored(): Promise<Session> {
    if (session) return session;
    if (!photo) throw new RequestError('');
    const project = await api<{ id: string }>('/api/projects', {
      method: 'POST',
      body: {
        name: t('views.projectName', {
          date: new Date().toLocaleDateString(locale === 'fr' ? 'fr-FR' : 'en-US', {
            day: 'numeric',
            month: 'short',
          }),
        }),
      },
    });
    try {
      const form = new FormData();
      form.append('file', await fitForUpload(photo));
      const res = await post(`/api/projects/${project.id}/upload`, form);
      const node = (await res.json()) as { id: string };
      const stored = { projectId: project.id, sourceNodeId: node.id };
      setSession(stored);
      return stored;
    } catch (err) {
      // Created only to hold this photo.
      void api(`/api/projects/${project.id}`, { method: 'DELETE' }).catch(() => undefined);
      throw err;
    }
  }

  const sendHint = !sourceSrc
    ? t('views.needImage')
    : kind === 'closeup' && !point
      ? t('views.needPoint')
      : kind === 'cutout' && !point && !instruction.trim()
        ? t('views.needObject')
        : undefined;

  async function run() {
    if (sendHint || working) return;
    if (!surface.tier && !remaining) return chrome?.openPlans('noTier');
    if (remaining !== null && remaining < cost)
      return chrome?.openPlans('noCredits', { cost, balance: remaining });
    setWorking(true);
    try {
      const source = await ensureStored();
      const form = new FormData();
      form.append('sourceNodeId', source.sourceNodeId);
      form.append('kind', kind);
      form.append('resolution', resolution);
      form.append('instruction', instruction.trim());
      if (pointing && point) {
        form.append('x', String(point.x));
        form.append('y', String(point.y));
      }
      form.append('zoom', zoom);
      form.append('angle', angle);
      form.append('layers', String(layers));
      if (kind === 'angle' && side)
        form.append('sideImage', await fitForUpload(side, UPLOAD_FIT.reference));
      const res = await post(`/api/projects/${source.projectId}/views`, form);
      const data = (await res.json()) as {
        nodes: ViewImage[];
        requestedCount: number;
        creditsBalance: number | null;
      };
      setResults(data.nodes);
      setRemaining(data.creditsBalance);
      // Fewer layers than asked is the engine's reading of the image, not a
      // failure; the credits of the missing ones are given back either way.
      if (data.nodes.length < data.requestedCount) {
        toast(
          t(kind === 'layers' ? 'views.fewerLayers' : 'views.partial', {
            created: data.nodes.length,
            requested: data.requestedCount,
          }),
          kind === 'layers' ? 'success' : 'error',
        );
      }
      setRecent((cur) =>
        [
          ...data.nodes.map((n) => ({
            id: n.id,
            projectId: source.projectId,
            projectName: '',
            preset: null,
            engine: VIEWS_ENGINE,
            editType: n.editType,
          })),
          ...cur,
        ].slice(0, 15),
      );
    } catch (err) {
      // What was not made is given back: read the balance again.
      creditsChanged();
      const creditKey = creditErrorKey(err);
      const plansReason = plansReasonFor(err);
      if (plansReason && chrome) chrome.openPlans(plansReason, creditDetailOf(err));
      else if (creditKey)
        toast(t(creditKey), 'error', { label: t('app.creditsCta'), href: '/app/tarifs' });
      else if (isServiceNotConfigured(err)) toast(t(notConfiguredKey(err)), 'error');
      else toast(t(isGenerationTimeout(err) ? 'app.generationTimeout' : 'views.error'), 'error');
    } finally {
      setWorking(false);
    }
  }

  const nameOf = (image: ViewImage) => VIEW_IMAGE_LABELS[image.editType][locale];

  async function downloadAll() {
    setZipping(true);
    try {
      const files = await Promise.all(
        results.map(async (image, i) => {
          const res = await fetch(file(image.id), { credentials: 'include' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const blob = await res.blob();
          const ext =
            blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
          return {
            name: `${i + 1} - ${nameOf(image)}.${ext}`,
            data: new Uint8Array(await blob.arrayBuffer()),
          };
        }),
      );
      const url = URL.createObjectURL(zipFiles(files));
      const a = document.createElement('a');
      a.href = url;
      a.download = `renderpro-${kind === 'layers' ? 'calques' : 'pack'}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      toast(t('views.downloadError'), 'error');
    } finally {
      setZipping(false);
    }
  }

  const downloadLink = (image: ViewImage) => (
    <a
      href={file(image.id)}
      download={`renderpro-${image.id}.${isTransparent(image) ? 'png' : 'jpg'}`}
      title={t('images.download')}
      aria-label={`${t('images.download')} : ${nameOf(image)}`}
      className="flex h-[30px] w-[30px] flex-shrink-0 items-center justify-center rounded-lg bg-[#F2F2F5] hover:bg-[#E9E9EE]"
    >
      <Download set="curved" size={15} primaryColor="#3D3B49" />
    </a>
  );
  const useAsSource = (image: ViewImage) =>
    session &&
    changeSource({
      photo: null,
      session: { projectId: session.projectId, sourceNodeId: image.id },
    });
  const again = (
    <button type="button" onClick={() => setResults([])} className={SECONDARY}>
      {t('views.again')}
    </button>
  );

  const only = results.length === 1 ? results[0]! : null;
  const frame = kind === 'closeup' && point ? closeupFrame(point, zoom) : null;

  return (
    <AppFrame
      current="views"
      topbar={{
        title: t('views.title'),
        tier: surface.tier,
        creditsMax: surface.creditsMax,
        creditsBalance: remaining,
        userEmail: surface.userEmail,
      }}
    >
      <main
        className={`flex min-w-0 flex-1 flex-col overflow-hidden max-[899px]:overflow-y-auto ${MOBILE_NAV_PAD}`}
      >
        <div className="flex items-center justify-between gap-3 px-3.5 pt-3 min-[900px]:hidden">
          <p className="min-w-0 text-[12.5px] leading-snug text-[#6B6878]">
            {VIEW_KIND_LABELS[kind].hint[locale]}
          </p>
          <button
            type="button"
            onClick={() => setPanelOpen(true)}
            className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-lg bg-[#EEF1FF] px-2.5 py-1.5 text-[12px] font-semibold text-[#1E36D6]"
          >
            <Category set="curved" size={14} primaryColor="#2948FC" />
            {VIEW_KIND_LABELS[kind].label[locale]}
          </button>
        </div>

        <section className="flex min-h-0 flex-1 flex-col overflow-hidden px-2.5 pt-4 max-[899px]:flex-none max-[899px]:overflow-visible min-[640px]:px-5 min-[640px]:pt-5">
          <div className="mb-4 max-[899px]:hidden">
            <h2 className="mb-1 font-[family-name:var(--font-display)] text-base font-semibold text-[#17161F]">
              {t('views.title')}
            </h2>
            <p className="text-[13px] text-[#8A8896]">{t('views.subtitle')}</p>
          </div>

          {!sourceSrc ? (
            <div className="flex min-h-[300px] flex-1 flex-col items-center justify-center gap-3 rounded-2xl bg-[#F7F7FA] px-6 text-center">
              <Camera set="curved" size={34} primaryColor="#2948FC" />
              <p className="max-w-[340px] text-[14px] leading-relaxed text-[#3D3B49]">
                {t('views.empty')}
              </p>
              <input
                ref={attachRef}
                type="file"
                accept={ACCEPTED_UPLOAD_TYPES.join(',')}
                className="hidden"
                onChange={(e) => {
                  const next = e.target.files?.[0];
                  if (next) changeSource({ photo: next, session: null });
                  e.target.value = '';
                }}
              />
              <button type="button" onClick={() => attachRef.current?.click()} className={PRIMARY}>
                {t('views.attach')}
              </button>
            </div>
          ) : only && !isTransparent(only) ? (
            <SourceResultStage
              sourceSrc={sourceSrc}
              resultSrc={shown(only.id)}
              working={working}
              workingText={t('views.working')}
              emptyText=""
              info={`${nameOf(only)} · ${RESOLUTIONS[resolution].label}`}
              actions={
                <>
                  {again}
                  <button type="button" onClick={() => useAsSource(only)} className={PRIMARY}>
                    {t('app.genUseAsSource')}
                  </button>
                  {downloadLink(only)}
                </>
              }
            />
          ) : results.length > 0 ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <ul
                className={`grid min-h-0 flex-1 gap-2.5 overflow-y-auto pb-2 max-[899px]:overflow-visible ${
                  only ? 'grid-cols-1' : 'grid-cols-2 min-[1200px]:grid-cols-3'
                }`}
              >
                {results.map((image) => (
                  <li key={image.id} className="flex min-w-0 flex-col rounded-2xl bg-[#F7F7FA] p-2">
                    <div
                      className={`flex h-[clamp(130px,26vh,300px)] items-center justify-center overflow-hidden rounded-xl ${
                        isTransparent(image) ? CHECKER : ''
                      } ${only ? '!h-auto min-h-[260px] flex-1' : ''}`}
                    >
                      <img
                        src={shown(image.id)}
                        alt={nameOf(image)}
                        className="max-h-full max-w-full object-contain"
                      />
                    </div>
                    <div className="flex items-center gap-1.5 pt-2">
                      <span className="min-w-0 flex-1 truncate px-1 text-[12.5px] font-semibold text-[#17161F]">
                        {nameOf(image)}
                      </span>
                      {downloadLink(image)}
                    </div>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center gap-2 py-2">
                {again}
                {!only && (
                  <button
                    type="button"
                    onClick={() => void downloadAll()}
                    disabled={zipping}
                    className={PRIMARY}
                  >
                    {t(zipping ? 'views.zipping' : 'views.downloadAll')}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div
              ref={stageRef}
              className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-2xl bg-[#F7F7FA] max-[899px]:h-[52svh] max-[899px]:flex-none"
            >
              <div className="relative" style={fit ? { width: fit.w, height: fit.h } : undefined}>
                <img
                  key={sourceSrc}
                  src={sourceSrc}
                  alt=""
                  draggable={false}
                  onLoad={(e) =>
                    setNatural({
                      w: e.currentTarget.naturalWidth,
                      h: e.currentTarget.naturalHeight,
                    })
                  }
                  className={`rounded-lg ${fit ? 'h-full w-full' : 'max-h-[50svh] max-w-full'}`}
                />
                {pointing && (
                  <button
                    type="button"
                    onClick={place}
                    disabled={working}
                    aria-label={t(kind === 'closeup' ? 'views.needPoint' : 'views.needObject')}
                    className="absolute inset-0 cursor-crosshair overflow-hidden rounded-lg"
                  >
                    {frame && (
                      <span
                        className="absolute rounded-md border-2 border-white shadow-[0_0_0_9999px_rgba(23,22,31,0.5)]"
                        style={{
                          left: `${frame.left}%`,
                          top: `${frame.top}%`,
                          width: `${frame.size}%`,
                          height: `${frame.size}%`,
                        }}
                      />
                    )}
                    {kind === 'cutout' && point && (
                      <span
                        className="absolute h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white bg-[#2948FC] shadow-[0_4px_12px_rgba(23,22,31,0.5)]"
                        style={{ left: `${point.x}%`, top: `${point.y}%` }}
                      />
                    )}
                  </button>
                )}
              </div>
              {pointing && !point && !working && (
                <p className="pointer-events-none absolute bottom-4 left-1/2 w-max max-w-[90%] -translate-x-1/2 rounded-lg bg-[#17161F]/85 px-3 py-1.5 text-center text-[12.5px] font-medium text-white">
                  {t(kind === 'closeup' ? 'views.needPoint' : 'views.needObject')}
                </p>
              )}
              {working && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-white/70 backdrop-blur-[2px]">
                  <span className="rb-spin h-8 w-8 rounded-full border-[3px] border-[#D5DCFF] border-t-[#2948FC]" />
                  <p className="px-6 text-center text-[13px] font-medium text-[#3D3B49]">
                    {t('views.working')}
                  </p>
                </div>
              )}
            </div>
          )}
        </section>

        <div className={PHONE_STICKY_BAR}>
          <EnhanceBar
            engine={VIEWS_ENGINE}
            copy={{
              placeholder: t(
                kind === 'cutout'
                  ? 'views.cutoutPlaceholder'
                  : kind === 'layers'
                    ? 'views.layersPlaceholder'
                    : 'enhance.barPlaceholder',
              ),
              attach: t('views.attach'),
              submit: t('views.submit'),
            }}
            max8k={kind === 'closeup' || kind === 'angle'}
            cost={cost}
            instruction={instruction}
            onInstructionChange={setInstruction}
            onAttach={(next) => changeSource({ photo: next, session: null })}
            pinned={
              sourceSrc
                ? {
                    key: 'source',
                    src: sourceSrc,
                    caption: t('app.cmdSourceTag'),
                    onRemove: working
                      ? undefined
                      : () => changeSource({ photo: null, session: null }),
                  }
                : null
            }
            resolution={resolution}
            onResolutionChange={setChosenSize}
            onSubmit={() => void run()}
            sendDisabled={Boolean(sendHint)}
            sendHint={sendHint}
            working={working}
          />
        </div>
      </main>

      {panelOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/30 min-[900px]:hidden"
          onClick={() => setPanelOpen(false)}
          aria-hidden
        />
      )}
      <aside
        className={`${
          panelOpen ? 'flex' : 'hidden'
        } fixed bottom-0 right-0 top-16 z-[35] w-[300px] flex-col overflow-y-auto bg-white px-4 py-4.5 ${MOBILE_NAV_PAD} min-[900px]:static min-[900px]:z-auto min-[900px]:flex min-[900px]:flex-shrink-0 min-[900px]:border-l min-[900px]:border-[#ECECF2]`}
      >
        <h3 className={`${HEADING} mb-2.5`}>{t('views.kindHeading')}</h3>
        <div className="flex flex-col gap-1.5">
          {VIEW_KINDS.map((k) => {
            const on = k === kind;
            return (
              <div
                key={k}
                className={`rounded-xl transition-colors ${
                  on
                    ? 'bg-[#EEF1FF] shadow-[inset_0_0_0_1.5px_#2948FC]'
                    : 'bg-[#F7F7FA] hover:bg-[#F2F2F5]'
                }`}
              >
                <button
                  type="button"
                  aria-pressed={on}
                  disabled={working}
                  onClick={() => changeKind(k)}
                  className="w-full px-3 py-2.5 text-left disabled:cursor-not-allowed"
                >
                  <span
                    className={`block text-[13.5px] font-semibold leading-tight ${
                      on ? 'text-[#1E36D6]' : 'text-[#17161F]'
                    }`}
                  >
                    {VIEW_KIND_LABELS[k].label[locale]}
                  </span>
                  <span className="mt-0.5 block text-[11.5px] leading-snug text-[#6B6878]">
                    {VIEW_KIND_LABELS[k].hint[locale]}
                  </span>
                </button>
                {on && k !== 'pack' && k !== 'cutout' && (
                  <div className="-mt-1 px-3 pb-3">
                    {k === 'closeup' && (
                      <Choice
                        label={t('views.zoom')}
                        options={ZOOM_KEYS.map((z) => ({ key: z, label: ZOOM_LABELS[z][locale] }))}
                        value={zoom}
                        onChange={setZoom}
                        disabled={working}
                        columns="grid-cols-3"
                      />
                    )}
                    {k === 'angle' && (
                      <>
                        <Choice
                          label={t('views.angle')}
                          options={ANGLE_KEYS.map((a) => ({
                            key: a,
                            label: ANGLE_LABELS[a][locale],
                          }))}
                          value={angle}
                          onChange={setAngle}
                          disabled={working}
                          columns="grid-cols-2"
                        />
                        <input
                          ref={sideRef}
                          type="file"
                          accept={ACCEPTED_UPLOAD_TYPES.join(',')}
                          className="hidden"
                          onChange={(e) => {
                            const next = e.target.files?.[0];
                            if (next) setSide(next);
                            e.target.value = '';
                          }}
                        />
                        <div className="mt-2.5 flex items-center gap-2">
                          {sideUrl && (
                            <img
                              src={sideUrl}
                              alt=""
                              className="h-9 w-9 flex-shrink-0 rounded-lg object-cover"
                            />
                          )}
                          <button
                            type="button"
                            disabled={working}
                            onClick={() => (side ? setSide(null) : sideRef.current?.click())}
                            className="rounded-lg bg-white px-2.5 py-1.5 text-left text-[12px] font-semibold text-[#1E36D6] hover:bg-[#F4F6FF]"
                          >
                            {t(side ? 'views.sideRemove' : 'views.sideAdd')}
                          </button>
                        </div>
                        <p className="mt-2 text-[11.5px] leading-snug text-[#6B6878]">
                          {t('views.angleNote')}
                        </p>
                      </>
                    )}
                    {k === 'layers' && (
                      <Choice
                        label={t('views.layerCount')}
                        options={LAYER_COUNTS.map((n) => ({ key: n as number, label: String(n) }))}
                        value={layers}
                        onChange={setLayers}
                        disabled={working}
                        columns="grid-cols-4"
                      />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <h3 className={`${HEADING} mb-2.5 mt-5`}>{t('app.recentTitle')}</h3>
        <RecentImages
          images={recent}
          selectedId={session && !photo ? session.sourceNodeId : null}
          disabled={working}
          columns={4}
          onPick={(r) =>
            changeSource({ photo: null, session: { projectId: r.projectId, sourceNodeId: r.id } })
          }
          labelFor={(r) => recentImageLabel(r, locale)}
        />

        <p className="mt-auto pt-3 text-center text-[11.5px] text-[#6B6878]">
          {t('views.costNote', { cost })}
        </p>
      </aside>
    </AppFrame>
  );
}
