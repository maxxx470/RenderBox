'use client';

// Point-and-comment layer for the "Commenter" mode, after ChatGPT's image-edit
// comments: click a spot on the render, a bubble opens, write what should
// change there. Several numbered pins can sit on one image; they are sent
// together in one pass (see lib/server/generation/annotations.ts).
//
// Since 2026-12-10 "Ajouter" uses the same points (blue instead of red): each
// says what to add there. A bubble also offers ready-made texts and takes a
// photo of the material or the object.
//
// The layer is laid over the IMAGE, not the canvas: the render is
// object-contain inside a larger box, so canvas-relative percentages would
// point at the letterboxing. The image's own box is read from the <img>
// (offsetLeft/Top/Width/Height — the canvas is its offset parent) and kept
// current with a ResizeObserver.
import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useLocale } from '@/lib/i18n/LocaleContext';
import {
  MAX_ANNOTATION_PHOTOS,
  MAX_ANNOTATIONS,
  MAX_COMMENT_LENGTH,
} from '@/lib/server/generation/annotations';
import { Glyph } from './RailIcon';
import { ACCEPTED_UPLOAD_TYPES } from './upload-types';
import { photoCount, QUICK_TEXTS, type PickedObject, type Pin, type PinMode } from './pins';
import { api } from '@/lib/api';
import { useObjectUrl } from './use-object-url';

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

function useImageBox(imgRef: RefObject<HTMLImageElement | null>): Box | null {
  const [box, setBox] = useState<Box | null>(null);
  useEffect(() => {
    const img = imgRef.current;
    if (!img) return;
    const read = () =>
      setBox(
        img.offsetWidth > 0
          ? {
              left: img.offsetLeft,
              top: img.offsetTop,
              width: img.offsetWidth,
              height: img.offsetHeight,
            }
          : null,
      );
    read();
    img.addEventListener('load', read);
    const ro = new ResizeObserver(read);
    ro.observe(img);
    if (img.parentElement) ro.observe(img.parentElement);
    return () => {
      img.removeEventListener('load', read);
      ro.disconnect();
    };
  }, [imgRef]);
  return box;
}

/** Same width as the phone navigation (MobileNav). */
const PHONE_QUERY = '(max-width: 899px)';

const PIN_COLOR: Record<PinMode, { on: string; off: string }> = {
  retouch: { on: 'bg-[#B91C1C]', off: 'bg-[#DC2626]' },
  add: { on: 'bg-[#1E36D6]', off: 'bg-[#2948FC]' },
};
/**
 * The objects of the image, asked once per image (Commenter only): hovering
 * one frames it with its name, a click picks it (2026-12-11, after Flow's
 * Nano Banana 3 editor). Nothing is shown while they load or if the
 * detection fails — the layer then works by plain points, as before.
 */
function useObjects(nodeId: string | null | undefined, on: boolean): PickedObject[] {
  const [objects, setObjects] = useState<PickedObject[]>([]);
  useEffect(() => {
    setObjects([]);
    if (!on || !nodeId) return;
    let alive = true;
    api<{ objects: PickedObject[] }>(`/api/render-nodes/${nodeId}/objects`, { timeoutMs: 95_000 })
      .then((r) => alive && setObjects(r.objects ?? []))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [nodeId, on]);
  return objects;
}

/** The smallest object under a point: a window wins over the facade. */
function objectAt(objects: readonly PickedObject[], x: number, y: number): PickedObject | null {
  let best: PickedObject | null = null;
  for (const o of objects) {
    if (x < o.x || x > o.x + o.width || y < o.y || y > o.y + o.height) continue;
    if (!best || o.width * o.height < best.width * best.height) best = o;
  }
  return best;
}

const PIN =
  'flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-white font-[family-name:var(--font-mono)] text-[12px] font-semibold text-white shadow-[0_6px_16px_-4px_rgba(23,22,31,0.55)]';

export function AnnotationLayer({
  mode,
  imgRef,
  pins,
  onChange,
  disabled,
  nodeId,
}: {
  mode: PinMode;
  imgRef: RefObject<HTMLImageElement | null>;
  pins: Pin[];
  onChange: (pins: Pin[]) => void;
  disabled: boolean;
  /** The stored image under the layer: its objects can be picked. */
  nodeId?: string | null | undefined;
}) {
  const { t, locale } = useLocale();
  const box = useImageBox(imgRef);
  const objects = useObjects(nodeId, mode === 'retouch');
  const [hover, setHover] = useState<PickedObject | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const textRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // What the point said when its bubble opened: Escape goes back to it.
  const before = useRef('');

  const active = pins.find((p) => p.id === activeId) ?? null;
  const photoUrl = useObjectUrl(active?.photo);
  // On a phone the bubble is a sheet at the bottom of the screen: beside the
  // pin it slid under the command bar.
  const [sheet, setSheet] = useState(false);

  useEffect(() => {
    if (!activeId) return;
    const phone = window.matchMedia(PHONE_QUERY).matches;
    setSheet(phone);
    // There the keyboard would hide the ready-made texts: it waits for a tap.
    if (!phone) textRef.current?.focus();
  }, [activeId]);

  function edit(change: Partial<Pin>) {
    onChange(pins.map((p) => (p.id === activeId ? { ...p, ...change } : p)));
  }

  // Written on the point as it is typed: sending with the bubble still open
  // loses nothing.
  function write(text: string) {
    setDraft(text);
    edit({ comment: text });
  }

  // An emptied bubble left open becomes a stray pin with nothing to say.
  function close(save: boolean) {
    if (!active) return;
    const text = (save ? draft : before.current).trim();
    onChange(
      text
        ? pins.map((p) => (p.id === active.id ? { ...p, comment: text } : p))
        : pins.filter((p) => p.id !== active.id),
    );
    setActiveId(null);
  }

  function pointOf(e: React.MouseEvent<HTMLDivElement>): { x: number; y: number } {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100)),
      y: Math.min(100, Math.max(0, ((e.clientY - rect.top) / rect.height) * 100)),
    };
  }

  function handleMove(e: React.MouseEvent<HTMLDivElement>) {
    if (disabled || active || objects.length === 0) return;
    const { x, y } = pointOf(e);
    const o = objectAt(objects, x, y);
    if (o !== hover) setHover(o);
  }

  function handleClick(e: React.MouseEvent<HTMLDivElement>) {
    if (disabled || !box) return;
    if (active) {
      close(true);
      return;
    }
    if (pins.length >= MAX_ANNOTATIONS) return;
    const { x, y } = pointOf(e);
    const object = objectAt(objects, x, y);
    // A picked object puts its point on its own centre.
    const pin: Pin = object
      ? {
          id: `${Date.now()}-${pins.length}`,
          x: object.x + object.width / 2,
          y: object.y + object.height / 2,
          comment: '',
          object,
        }
      : { id: `${Date.now()}-${pins.length}`, x, y, comment: '' };
    setHover(null);
    onChange([...pins, pin]);
    setDraft('');
    before.current = '';
    setActiveId(pin.id);
  }

  if (!box) return null;

  // The bubble opens on the side of the pin with room, in pixels so it also
  // stays inside a phone-width image: 240px at most, never wider than the
  // image allows, clamped 8px from either edge.
  // When neither side has room (a phone), it opens under the pin — or over
  // it, low in the image — so it never covers the pin it belongs to.
  const bubbleW = Math.min(240, box.width - 16);
  const pinX = active ? (active.x / 100) * box.width : 0;
  const pinY = active ? (active.y / 100) * box.height : 0;
  const fitsRight = pinX + 20 + bubbleW <= box.width;
  const fitsLeft = pinX - 20 - bubbleW >= 0;
  const beside = fitsRight || fitsLeft;
  const clampX = (x: number) => Math.max(8, Math.min(box.width - bubbleW - 8, x));
  const bubbleLeft = clampX(
    fitsRight ? pinX + 20 : fitsLeft ? pinX - 20 - bubbleW : pinX - bubbleW / 2,
  );
  const bubbleV: { top?: string | number; bottom?: string | number } = beside
    ? active && active.y > 65
      ? { bottom: `calc(${100 - active.y}% - 14px)` }
      : { top: `calc(${active?.y ?? 0}% - 14px)` }
    : active && active.y > 55
      ? { bottom: box.height - pinY + 22 }
      : { top: pinY + 22 };

  const bubble = active && (
    <div
      onClick={(e) => e.stopPropagation()}
      className={`rounded-2xl bg-white p-2.5 shadow-[0_18px_40px_-16px_rgba(23,22,31,0.45)] ${
        sheet
          ? 'fixed inset-x-3 bottom-[calc(12px+env(safe-area-inset-bottom))] z-[60] cursor-auto'
          : 'absolute z-10'
      }`}
      style={sheet ? undefined : { width: bubbleW, left: bubbleLeft, ...bubbleV }}
    >
      {active.object && (
        <p className="mb-1.5 truncate text-[11px] font-semibold uppercase tracking-[0.08em] text-[#8A8896]">
          {t('annotate.objectPicked', { label: active.object.label })}
        </p>
      )}
      <div className="mb-2 flex flex-wrap gap-1">
        {QUICK_TEXTS[mode].map((q) => (
          <button
            key={q.label.en}
            type="button"
            onClick={() => {
              write(q.text[locale]);
              textRef.current?.focus();
            }}
            className="flex-shrink-0 rounded-lg bg-[#EEF1FF] px-2 py-1 text-[11.5px] font-semibold text-[#1E36D6] hover:bg-[#DFE5FF]"
          >
            {q.label[locale]}
          </button>
        ))}
        {mode === 'retouch' && (
          // 2026-12-11 — Nano Banana 3 matches a colour given as a hex code:
          // the picker writes that exact code into the comment.
          <label
            title={t('annotate.exactColor')}
            className="flex flex-shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-[#EEF1FF] px-2 py-1 text-[11.5px] font-semibold text-[#1E36D6] hover:bg-[#DFE5FF]"
          >
            <input
              type="color"
              defaultValue="#C8A27A"
              onChange={(e) => {
                const hex = e.target.value.toUpperCase();
                write(t('annotate.exactColorText', { hex }));
              }}
              className="h-3.5 w-3.5 cursor-pointer rounded border-0 bg-transparent p-0"
            />
            {t('annotate.exactColor')}
          </label>
        )}
      </div>
      <textarea
        ref={textRef}
        value={draft}
        maxLength={MAX_COMMENT_LENGTH}
        rows={2}
        placeholder={t(mode === 'add' ? 'annotate.placeholderAdd' : 'annotate.placeholder')}
        onChange={(e) => write(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            close(true);
          } else if (e.key === 'Escape') {
            close(false);
          }
        }}
        className="w-full resize-none rounded-xl bg-[#F7F7FA] px-2.5 py-2 text-[13px] text-[#17161F] outline-none placeholder:text-[#8A8896]"
      />
      <input
        ref={fileRef}
        type="file"
        accept={ACCEPTED_UPLOAD_TYPES.join(',')}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) edit({ photo: file });
          e.target.value = '';
        }}
      />
      <div className="mt-1.5 flex items-center gap-2">
        <button
          type="button"
          disabled={!active.photo && photoCount(pins) >= MAX_ANNOTATION_PHOTOS}
          title={t('annotate.photoMax', { n: MAX_ANNOTATION_PHOTOS })}
          onClick={() => fileRef.current?.click()}
          className="flex min-w-0 items-center gap-1.5 rounded-lg px-1.5 py-1 text-[12px] font-medium text-[#3D3B49] hover:bg-[#F2F2F5] disabled:opacity-40"
        >
          {photoUrl ? (
            <img src={photoUrl} alt="" className="h-6 w-6 rounded-md object-cover" />
          ) : (
            <Glyph name="clip" size={13} color="#3D3B49" />
          )}
          {t(active.photo ? 'annotate.photoChange' : 'annotate.photoAdd')}
        </button>
        {active.photo && (
          <button
            type="button"
            onClick={() => edit({ photo: undefined })}
            className="rounded-lg px-1.5 py-1 text-[12px] text-[#8A8896] hover:text-[#E5484D]"
          >
            {t('annotate.photoRemove')}
          </button>
        )}
      </div>
      <div className="mt-1.5 flex items-center justify-between">
        <button
          type="button"
          onClick={() => {
            onChange(pins.filter((p) => p.id !== active.id));
            setActiveId(null);
          }}
          className="rounded-lg px-2.5 py-1 text-[12px] font-medium text-[#E5484D] hover:bg-[#E5484D0F]"
        >
          {t('annotate.remove')}
        </button>
        <button
          type="button"
          onClick={() => close(true)}
          disabled={!draft.trim()}
          className="rounded-lg bg-[#2948FC] px-3.5 py-1 text-[12px] font-semibold text-white disabled:opacity-40"
        >
          {t('annotate.save')}
        </button>
      </div>
    </div>
  );

  return (
    <div
      onClick={handleClick}
      onMouseMove={handleMove}
      onMouseLeave={() => setHover(null)}
      className={`absolute ${disabled ? '' : hover ? 'cursor-pointer' : 'cursor-crosshair'}`}
      style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
    >
      {/* The object under the pointer, framed and named, as in Flow. */}
      {hover && !active && (
        <div
          className="pointer-events-none absolute rounded-xl border-2 border-white/90 bg-white/15 shadow-[0_0_0_1px_rgba(41,72,252,0.55),0_10px_30px_-10px_rgba(23,22,31,0.5)] backdrop-brightness-110"
          style={{
            left: `${hover.x}%`,
            top: `${hover.y}%`,
            width: `${hover.width}%`,
            height: `${hover.height}%`,
          }}
        >
          <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-lg bg-[#17161F]/80 px-2 py-1 text-[12px] font-semibold text-white">
            {hover.label}
          </span>
        </div>
      )}
      {/* Each picked object keeps a thin frame. */}
      {pins.map((p) =>
        p.object ? (
          <div
            key={`box-${p.id}`}
            className={`pointer-events-none absolute rounded-lg border-2 border-dashed ${p.id === activeId ? 'border-white' : 'border-white/70'}`}
            style={{
              left: `${p.object.x}%`,
              top: `${p.object.y}%`,
              width: `${p.object.width}%`,
              height: `${p.object.height}%`,
            }}
          />
        ) : null,
      )}
      {pins.map((p, i) => (
        <button
          key={p.id}
          type="button"
          aria-label={t('annotate.pinLabel', { n: i + 1 })}
          title={p.comment || undefined}
          onClick={(e) => {
            e.stopPropagation();
            if (disabled) return;
            if (active && active.id !== p.id) close(true);
            setDraft(p.comment);
            before.current = p.comment;
            setActiveId(p.id);
          }}
          className={`absolute ${PIN} ${p.id === activeId ? `scale-110 ${PIN_COLOR[mode].on}` : PIN_COLOR[mode].off} transition-transform duration-150 ease-out`}
          style={{ left: `${p.x}%`, top: `${p.y}%` }}
        >
          {i + 1}
        </button>
      ))}

      {sheet && bubble ? createPortal(bubble, document.body) : bubble}
    </div>
  );
}
