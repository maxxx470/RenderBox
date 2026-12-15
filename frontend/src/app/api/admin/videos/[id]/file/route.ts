// GET /api/admin/videos/[id]/file — any finished clip, for the back-office's
// Rendus page (ADMIN and up). The owner-only door
// (/api/video/jobs/[id]/file) stays as it is; this one serves the clip the
// same way: a short presigned R2 link, or the bytes streamed from Blob.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { requireAdmin } from '@/lib/server/middleware';
import { prisma } from '@/lib/server/prisma';
import { r2KeyFrom, signedVideoUrl, VIDEO_URL_TTL_SECONDS } from '@/lib/server/video/r2';

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse | Response> {
  const auth = await requireAdmin('ADMIN');
  if (auth instanceof NextResponse) return auth;

  const { id } = await ctx.params;
  const job = await prisma.videoJob.findUnique({
    where: { id },
    select: { blobUrl: true, mimeType: true, status: true },
  });
  if (!job || job.status !== 'SUCCEEDED' || !job.blobUrl) {
    return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
  }

  const key = r2KeyFrom(job.blobUrl);
  if (key) {
    return NextResponse.redirect(await signedVideoUrl(key), {
      status: 302,
      headers: { 'Cache-Control': `private, max-age=${VIDEO_URL_TTL_SECONDS - 300}` },
    });
  }
  const upstream = await fetch(job.blobUrl);
  if (!upstream.ok || !upstream.body) {
    return NextResponse.json({ error: 'VIDEO_FETCH_FAILED' }, { status: 502 });
  }
  return new Response(upstream.body, {
    status: 200,
    headers: {
      'Content-Type': job.mimeType ?? 'video/mp4',
      'Cache-Control': 'private, max-age=86400',
    },
  });
}
