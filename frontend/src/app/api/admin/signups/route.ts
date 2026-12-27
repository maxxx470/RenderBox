// GET /api/admin/signups — the sign-ups of the last 30 days, day by day, and
// where the new accounts come from (lib/server/admin/signups.ts). ADMIN and up.
export const runtime = 'nodejs';

import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { requireAdmin } from '@/lib/server/middleware';
import { prisma } from '@/lib/server/prisma';
import { enforceAdminRateLimit } from '@/lib/server/middleware/rate-limit-by-userid';
import { makeRequestContext, withRequestContext } from '@/lib/server/observability/request-context';
import { computeSignups } from '@/lib/server/admin/signups';

export async function GET(req: NextRequest): Promise<NextResponse> {
  const ctx = makeRequestContext(req.headers);
  return withRequestContext(ctx, async () => {
    const auth = await requireAdmin('ADMIN');
    if (auth instanceof NextResponse) return auth;
    const limited = await enforceAdminRateLimit(auth.admin.id);
    if (limited) return limited;

    const signups = await computeSignups(prisma);
    return NextResponse.json(signups, { headers: { 'x-request-id': ctx.requestId } });
  });
}
