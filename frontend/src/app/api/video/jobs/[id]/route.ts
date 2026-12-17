// DELETE /api/video/jobs/[id] — the owner removes one of their finished clips
// (2026-12-16; until then nothing could). The file goes for good and so do
// the words of the request; the row stays, without a file, because the Kie
// credits it records are what the admin's accounting adds up. The list no
// longer returns it. Nothing is refunded.
export const runtime = 'nodejs';

import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { verifyCsrf } from '@/lib/server/auth';
import { requireAuth } from '@/lib/server/middleware';
import { prisma } from '@/lib/server/prisma';
import { log } from '@/lib/server/observability/log';
import { deleteBlobs } from '@/lib/server/upload/vercel-blob-client';

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const csrf = verifyCsrf(req);
  if (csrf) return csrf;
  const auth = await requireAuth(req.headers.get('authorization'));
  if (auth instanceof NextResponse) return auth;

  const { id } = await ctx.params;
  const job = await prisma.videoJob.findFirst({
    where: { id, userId: auth.user.sub },
    select: { status: true, blobUrl: true },
  });
  if (!job || job.status !== 'SUCCEEDED' || !job.blobUrl) {
    return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
  }

  // File first: the row is the only record of where it is.
  try {
    await deleteBlobs([job.blobUrl]);
  } catch (err) {
    log.error('video.delete.file_failed', { jobId: id, err: String(err) });
    return NextResponse.json({ error: 'STORAGE_CLEANUP_FAILED' }, { status: 502 });
  }
  await prisma.videoJob.updateMany({
    where: { id, userId: auth.user.sub },
    data: { blobUrl: null, sizeBytes: null, prompt: '' },
  });
  return NextResponse.json({ ok: true });
}
