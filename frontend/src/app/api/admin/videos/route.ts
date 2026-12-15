// GET /api/admin/videos — every video the users launched, newest first
// (2026-12-15, owner: without them an account's balance looked short for no
// visible reason). Failed ones are listed too, with what was charged and
// whether it was given back. ?userId=…, cursor pagination. The clips load
// through /api/admin/videos/[id]/file: the stored location is never sent.
export const runtime = 'nodejs';

import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import type { Prisma } from '@prisma/client';
import { requireAdmin } from '@/lib/server/middleware';
import { prisma } from '@/lib/server/prisma';
import { clampLimit, cursorWhere, buildPage, decodeCursor } from '@/lib/server/pagination/paginate';
import { enforceAdminRateLimit } from '@/lib/server/middleware/rate-limit-by-userid';
import { makeRequestContext, withRequestContext } from '@/lib/server/observability/request-context';

export async function GET(req: NextRequest): Promise<NextResponse> {
  const ctx = makeRequestContext(req.headers);
  return withRequestContext(ctx, async () => {
    const auth = await requireAdmin('ADMIN');
    if (auth instanceof NextResponse) return auth;
    const limited = await enforceAdminRateLimit(auth.admin.id);
    if (limited) return limited;

    const url = req.nextUrl;
    const limit = clampLimit(url.searchParams.get('limit'));
    const userId = url.searchParams.get('userId');
    const where: Prisma.VideoJobWhereInput = {
      ...(userId ? { userId } : {}),
      ...cursorWhere(decodeCursor(url.searchParams.get('cursor'))),
    };
    const rows = await prisma.videoJob.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true,
        createdAt: true,
        model: true,
        duration: true,
        resolution: true,
        status: true,
        creditsCharged: true,
        refundedAt: true,
        sourceNodeId: true,
        blobUrl: true,
        user: { select: { id: true, name: true, email: true } },
      },
    });
    const page = buildPage(rows ?? [], limit);
    return NextResponse.json(
      {
        ...page,
        items: page.items.map(({ blobUrl, refundedAt, ...v }) => ({
          ...v,
          refunded: refundedAt !== null,
          hasFile: v.status === 'SUCCEEDED' && blobUrl !== null,
        })),
      },
      { headers: { 'x-request-id': ctx.requestId } },
    );
  });
}
