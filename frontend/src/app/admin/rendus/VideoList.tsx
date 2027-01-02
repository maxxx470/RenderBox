'use client';

// The « Vidéos » half of /admin/rendus (2026-12-15, owner): every clip the
// users launched, with its price — and the failed ones, marked as refunded,
// so that a balance can be explained from this page.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { VIDEO_MODELS, type VideoModelKey } from '@/lib/server/generation/video-models';

interface VideoRow {
  id: string;
  createdAt: string;
  model: string;
  duration: number;
  resolution: string;
  status: string;
  creditsCharged: number;
  refunded: boolean;
  hasFile: boolean;
  sourceNodeId: string | null;
  user: { id: string; name: string | null; email: string };
}

export function VideoList({ userId }: { userId: string | null }) {
  const { t, locale } = useLocale();
  const intl = locale === 'fr' ? 'fr-FR' : 'en-US';
  const [items, setItems] = useState<VideoRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = useCallback(
    async (cursor?: string) => {
      setLoading(true);
      setError(false);
      try {
        const params = new URLSearchParams({ limit: '24' });
        if (userId) params.set('userId', userId);
        if (cursor) params.set('cursor', cursor);
        const res = await api<{ items: VideoRow[]; nextCursor: string | null }>(
          `/api/admin/videos?${params.toString()}`,
        );
        setItems((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setNextCursor(res.nextCursor);
      } catch {
        setError(true);
      } finally {
        setLoading(false);
      }
    },
    [userId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  if (error) return <p className="text-sm text-[#B8710B]">{t('admin.renders.videoLoadError')}</p>;
  if (!loading && items.length === 0) {
    return (
      <p className="rounded-[18px] bg-white p-6 text-sm text-[#8A8896]">
        {t('admin.renders.videoEmpty')}
      </p>
    );
  }

  return (
    <>
      <div className="grid grid-cols-1 gap-3 min-[640px]:grid-cols-2 min-[1100px]:grid-cols-3">
        {items.map((v) => {
          const model = VIDEO_MODELS[v.model as VideoModelKey];
          const failed = v.status === 'FAILED' || v.status === 'EXPIRED';
          // A finished clip can get a part of its price back (the gap with what
          // Kie really billed); only a failed one is refunded whole.
          const refunded = v.refunded && failed;
          const poster = v.sourceNodeId
            ? `/api/admin/render-nodes/${v.sourceNodeId}/image`
            : undefined;
          return (
            <figure key={v.id} className="overflow-hidden rounded-[18px] bg-white">
              <div className="flex aspect-video items-center justify-center bg-[#F7F7FA]">
                {v.hasFile ? (
                  <video
                    src={`/api/admin/videos/${v.id}/file`}
                    poster={poster}
                    controls
                    playsInline
                    preload={poster ? 'none' : 'metadata'}
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <span
                    className={`text-[13px] font-semibold ${failed ? 'text-[#E5484D]' : 'text-[#6B6878]'}`}
                  >
                    {t(
                      failed
                        ? 'admin.renders.videoFailed'
                        : v.status === 'SUCCEEDED'
                          ? 'admin.renders.videoDeleted'
                          : 'admin.renders.videoRunning',
                    )}
                  </span>
                )}
              </div>
              <figcaption className="flex flex-col gap-1 p-3">
                <span className="flex items-center justify-between gap-2">
                  <Link
                    href={`/admin/utilisateurs/${v.user.id}`}
                    className="truncate text-[13px] font-medium text-[#17161F] hover:underline"
                  >
                    {v.user.name || v.user.email}
                  </Link>
                  <span
                    className={`shrink-0 text-[12px] font-semibold ${refunded ? 'text-[#1E7A3D]' : 'text-[#17161F]'}`}
                  >
                    {t(refunded ? 'admin.renders.videoRefunded' : 'admin.renders.credits', {
                      n: v.creditsCharged,
                    })}
                  </span>
                </span>
                <span className="flex items-center justify-between gap-2 text-[11.5px] text-[#6B6878]">
                  <span className="truncate">
                    {model?.label ?? v.model} · {v.duration} s · {v.resolution}
                  </span>
                  <span className="shrink-0 font-[family-name:var(--font-mono)] text-[10.5px]">
                    {new Date(v.createdAt).toLocaleString(intl, {
                      day: 'numeric',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </span>
              </figcaption>
            </figure>
          );
        })}
      </div>
      {nextCursor && (
        <button
          type="button"
          disabled={loading}
          onClick={() => void load(nextCursor)}
          className="mt-4 rounded-xl bg-white px-4 py-2 text-[13px] font-medium text-[#17161F] hover:bg-[#F2F2F5] disabled:opacity-50"
        >
          {t('admin.users.loadMore')}
        </button>
      )}
    </>
  );
}
