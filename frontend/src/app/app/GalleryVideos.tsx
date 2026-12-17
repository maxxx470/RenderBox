'use client';

// The Galerie's « Vidéos » filter (owner, 2026-12-14: « l'utilisateur peut
// retrouver ses vidéos générées aussi dans la page Galerie »). The account's
// finished clips, newest first, read from the same GET /api/video/jobs as the
// Vidéo page — the clip itself through /api/video/jobs/[id]/file, which
// checks ownership; its source render serves as the poster, so nothing of a
// clip is downloaded before a click on play.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Delete, Download, Video } from 'react-iconly';
import { Modal } from './GalleryModal';
import { useToast } from '@/contexts/ToastContext';
import { api } from '@/lib/api';
import { useTranslations } from '@/lib/i18n/LocaleContext';

export interface GalleryVideo {
  id: string;
  status: string;
  createdAt: string;
  duration: number;
  sourceNodeId: string | null;
}

/** The finished clips of the account; null while loading. */
export function useGalleryVideos(enabled = true): GalleryVideo[] | null {
  const [videos, setVideos] = useState<GalleryVideo[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    api<{ jobs: GalleryVideo[] }>('/api/video/jobs')
      .then((d) => {
        if (alive) setVideos(d.jobs.filter((j) => j.status === 'SUCCEEDED'));
      })
      .catch(() => {
        if (alive) setVideos([]);
      });
    return () => {
      alive = false;
    };
  }, [enabled]);
  return videos;
}

export function GalleryVideos({ videos }: { videos: GalleryVideo[] | null }) {
  const t = useTranslations();
  const { toast } = useToast();
  const [deleted, setDeleted] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function remove(id: string) {
    setBusy(true);
    try {
      await api(`/api/video/jobs/${id}`, { method: 'DELETE' });
      setDeleted((cur) => new Set(cur).add(id));
    } catch {
      toast(t('images.videoDeleteError'), 'error');
    } finally {
      setPending(null);
      setBusy(false);
    }
  }

  const shown = videos?.filter((v) => !deleted.has(v.id)) ?? null;
  if (shown === null) {
    return <p className="py-16 text-center text-[13px] text-[#8A8896]">…</p>;
  }
  if (shown.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-[#DEDEE8] bg-[#F7F7FA] p-10 text-center">
        <div className="mb-2 flex justify-center">
          <Video set="curved" size={32} primaryColor="#2948FC" />
        </div>
        <h3 className="font-[family-name:var(--font-display)] text-[14px] font-bold text-[#17161F]">
          {t('images.videosEmptyTitle')}
        </h3>
        <Link
          href="/app/video"
          className="mt-3 inline-block text-[13px] font-medium text-[#2948FC] underline underline-offset-4 hover:opacity-70"
        >
          {t('images.videosEmptyCta')}
        </Link>
      </div>
    );
  }
  return (
    <div className="grid grid-cols-1 gap-3.5 min-[640px]:grid-cols-2 min-[1000px]:grid-cols-3">
      {shown.map((v) => (
        <figure key={v.id} className="m-0 overflow-hidden rounded-2xl bg-white">
          <video
            src={`/api/video/jobs/${v.id}/file`}
            poster={v.sourceNodeId ? `/api/render-nodes/${v.sourceNodeId}/image` : undefined}
            controls
            playsInline
            preload="none"
            className="aspect-video w-full bg-black object-contain"
          />
          <figcaption className="flex items-center justify-between gap-2 px-3 py-2.5">
            <span className="font-[family-name:var(--font-mono)] text-[11px] text-[#6B6878]">
              {new Date(v.createdAt).toLocaleDateString()} · {v.duration} s
            </span>
            <button
              type="button"
              onClick={() => setPending(v.id)}
              aria-label={t('images.delete')}
              title={t('images.delete')}
              className="ml-auto flex h-[28px] w-[28px] items-center justify-center rounded-lg bg-[#F7F7FA] transition-colors hover:bg-[#FDECEC]"
            >
              <Delete set="curved" size={14} primaryColor="#E5484D" />
            </button>
            <a
              href={`/api/video/jobs/${v.id}/file?download=1`}
              download={`renderpro-${v.id}.mp4`}
              className="flex h-[28px] items-center gap-1.5 rounded-lg bg-[#2948FC] px-2.5 text-[11.5px] font-semibold text-white transition-colors hover:bg-[#1E36D6]"
            >
              <Download set="curved" size={14} primaryColor="#ffffff" />
              {t('images.download')}
            </a>
          </figcaption>
        </figure>
      ))}
      {pending && (
        <Modal onClose={() => !busy && setPending(null)}>
          <h2 className="mb-2 font-[family-name:var(--font-display)] text-[15px] font-semibold text-[#17161F]">
            {t('images.videoDeleteTitle')}
          </h2>
          <p className="mb-4 text-[13px] leading-relaxed text-[#8A8896]">
            {t('images.videoDeleteBody')}
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setPending(null)}
              className="rounded-xl px-3.5 py-2 text-[13px] text-[#8A8896] hover:text-[#17161F]"
            >
              {t('projects.dialogCancel')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void remove(pending)}
              className="rounded-xl bg-[#E5484D] px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-50"
            >
              {t('projects.deleteConfirm')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
