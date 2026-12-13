'use client';

// The menu behind every « add an image » button of the command bars
// (2026-12-13, owner: « quand on clique, tu vas proposer à l'utilisateur :
// Galerie, Parcourir sur le PC »). Two ways in, said in words so the user
// understands an image can come from RenderPro itself as well as from the
// computer:
//   - Galerie: a dialog with the account's own generated images; a click
//     pins one, nothing is uploaded again.
//   - Parcourir sur le PC: the bar's own file input, unchanged.
// Without an `onGallery` the trigger opens the file picker directly, as
// before, so a bar where the gallery makes no sense keeps one click.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { useLocale } from '@/lib/i18n/LocaleContext';
import type { RecentRenderCardData } from './GenerationHome';

/** How many of the account's images the picker shows (the route's cap). */
const GALLERY_SIZE = 60;

export function AttachMenu({
  onBrowse,
  onGallery,
  children,
}: {
  /** Opens the computer's file picker (the bar's hidden input). */
  onBrowse: () => void;
  /** Pins one of the account's images; null keeps the direct file picker. */
  onGallery: ((image: RecentRenderCardData) => void) | null;
  /** The trigger, handed the function that opens the menu. */
  children: (open: () => void) => ReactNode;
}) {
  const { t } = useLocale();
  const [menu, setMenu] = useState(false);
  const [gallery, setGallery] = useState(false);
  const box = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!menu) return;
    const outside = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setMenu(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(false);
    };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [menu]);

  const open = () => (onGallery ? setMenu((m) => !m) : onBrowse());

  const ROW =
    'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-[#17161F] hover:bg-[#F4F6FF]';

  return (
    <span ref={box} className="relative inline-flex flex-shrink-0">
      {children(open)}
      {menu && onGallery && (
        <div
          role="menu"
          className="absolute bottom-[calc(100%+8px)] left-0 z-30 w-[220px] rounded-2xl bg-white p-1.5 shadow-[0_12px_32px_rgba(23,22,31,0.16)]"
        >
          <button
            type="button"
            role="menuitem"
            className={ROW}
            onClick={() => {
              setMenu(false);
              setGallery(true);
            }}
          >
            <img src="/rail/images.webp" alt="" aria-hidden className="h-6 w-6 rounded-md" />
            <span>
              <span className="block">{t('attach.gallery')}</span>
              <span className="block text-[11.5px] font-normal text-[#8A8896]">
                {t('attach.galleryHint')}
              </span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            className={ROW}
            onClick={() => {
              setMenu(false);
              onBrowse();
            }}
          >
            <span
              aria-hidden
              className="flex h-6 w-6 items-center justify-center rounded-md bg-[#EEF1FF] text-[14px] text-[#2948FC]"
            >
              ↑
            </span>
            <span>
              <span className="block">{t('attach.computer')}</span>
              <span className="block text-[11.5px] font-normal text-[#8A8896]">
                {t('attach.computerHint')}
              </span>
            </span>
          </button>
        </div>
      )}
      {gallery && onGallery && (
        <GalleryPicker
          onClose={() => setGallery(false)}
          onPick={(image) => {
            setGallery(false);
            onGallery(image);
          }}
        />
      )}
    </span>
  );
}

function GalleryPicker({
  onClose,
  onPick,
}: {
  onClose: () => void;
  onPick: (image: RecentRenderCardData) => void;
}) {
  const { t } = useLocale();
  const [images, setImages] = useState<RecentRenderCardData[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    api<{ images: RecentRenderCardData[] }>(`/api/render-nodes/recent?limit=${GALLERY_SIZE}`)
      .then(({ images }) => alive && setImages(images))
      .catch(() => alive && setFailed(true));
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', escape);
    return () => {
      alive = false;
      document.removeEventListener('keydown', escape);
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40 min-[640px]:items-center"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('attach.gallery')}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[80dvh] w-full max-w-[720px] flex-col rounded-t-[24px] bg-white p-4 min-[640px]:rounded-[24px] min-[640px]:p-5"
      >
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <h2 className="font-[family-name:var(--font-display)] text-base font-semibold text-[#17161F]">
              {t('attach.galleryTitle')}
            </h2>
            <p className="text-[12.5px] text-[#8A8896]">{t('attach.gallerySubtitle')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('attach.close')}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-[#F2F2F5] text-[16px] text-[#3D3B49] hover:bg-[#E9E9EE]"
          >
            ×
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {failed ? (
            <p className="py-10 text-center text-[13px] text-[#C21F33]">
              {t('attach.galleryError')}
            </p>
          ) : images === null ? (
            <div className="flex justify-center py-10">
              <span className="rb-spin h-5 w-5 rounded-full border-2 border-[#D5DCFF] border-t-[#2948FC]" />
            </div>
          ) : images.length === 0 ? (
            <p className="py-10 text-center text-[13px] text-[#8A8896]">
              {t('attach.galleryEmpty')}
            </p>
          ) : (
            <div className="grid grid-cols-3 gap-2 min-[640px]:grid-cols-4">
              {images.map((image) => (
                <button
                  key={image.id}
                  type="button"
                  onClick={() => onPick(image)}
                  title={image.projectName}
                  className="group aspect-square cursor-pointer overflow-hidden rounded-lg bg-[#F7F7FA] ring-1 ring-[#ECECF2] hover:ring-2 hover:ring-[#2948FC]"
                >
                  <img
                    src={`/api/render-nodes/${image.id}/image?size=thumb`}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.04]"
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
