// GET /api/support/images/[messageId]/[index] — one picture of a team answer
// (2027-01-02). For the user the answer was written to, and for an admin; the
// stored address never leaves the server, as for renders.
export const runtime = 'nodejs';

import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { requireAdmin, requireAuth } from '@/lib/server/middleware';
import { prisma } from '@/lib/server/prisma';
import { splitImages } from '@/lib/server/support/images';
import { readableUrl } from '@/lib/server/upload/vercel-blob-client';
import { r2KeyFrom } from '@/lib/server/video/r2';

const NOT_FOUND = () => NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ messageId: string; index: string }> },
): Promise<NextResponse | Response> {
  const auth = await requireAuth(req.headers.get('authorization'));
  if (auth instanceof NextResponse) return auth;

  const { messageId, index } = await ctx.params;
  const message = await prisma.supportMessage.findUnique({
    where: { id: messageId },
    select: { userId: true, fromAdmin: true, body: true },
  });
  if (!message) return NOT_FOUND();
  if (message.userId !== auth.user.sub) {
    const admin = await requireAdmin('ADMIN');
    if (admin instanceof NextResponse) return NOT_FOUND();
  }
  const stored = /^\d$/.test(index) ? splitImages(message).stored[Number(index)] : undefined;
  if (!stored) return NOT_FOUND();

  const url = await readableUrl(stored);
  // On R2 the link is signed and short-lived: the bytes do not go through here.
  if (r2KeyFrom(stored) !== null) {
    return NextResponse.redirect(url, {
      status: 302,
      headers: { 'Cache-Control': 'private, no-store' },
    });
  }
  const upstream = await fetch(url);
  if (!upstream.ok || !upstream.body) {
    return NextResponse.json({ error: 'IMAGE_FETCH_FAILED' }, { status: 502 });
  }
  return new Response(upstream.body, {
    headers: {
      'Content-Type': upstream.headers.get('content-type') ?? 'image/jpeg',
      'Cache-Control': 'private, max-age=3600',
    },
  });
}
