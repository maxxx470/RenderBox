// POST /api/payments/promo — body { tier, code }. Tells the payment dialog
// what a promo code gives on this plan, before the customer leaves for the
// payment page. Reserves nothing: /api/payments/checkout checks the code
// again and computes the amount itself.
export const runtime = 'nodejs';

import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { verifyCsrf } from '@/lib/server/auth';
import { requireAuth } from '@/lib/server/middleware';
import { prisma } from '@/lib/server/prisma';
import { enforceUserLimit } from '@/lib/server/rate-limit-db-store';
import { applyPromo } from '@/lib/server/payments/promo';
import { makeRequestContext, withRequestContext } from '@/lib/server/observability/request-context';

const Body = z.object({
  tier: z.enum(['decouverte', 'standard', 'pro']),
  code: z.string().trim().min(1).max(40),
});

export async function POST(req: NextRequest): Promise<NextResponse> {
  const ctx = makeRequestContext(req.headers);
  return withRequestContext(ctx, async () => {
    const headers = { 'x-request-id': ctx.requestId };
    const csrfFail = verifyCsrf(req);
    if (csrfFail) return csrfFail;

    const auth = await requireAuth(req.headers.get('authorization'));
    if (auth instanceof NextResponse) return auth;

    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'VALIDATION_FAILED', issues: parsed.error.issues },
        { status: 400, headers },
      );
    }

    const limited = await enforceUserLimit('promo', auth.user.sub, {
      max: 20,
      windowMs: 60 * 60 * 1000,
    });
    if (limited) return limited;

    const promo = await applyPromo(prisma, auth.user.sub, parsed.data.tier, parsed.data.code);
    if (!promo.ok) {
      return NextResponse.json(
        { code: promo.reason, message: 'Promo code refused' },
        { status: 422, headers },
      );
    }
    return NextResponse.json(
      { percent: promo.percent, fullAmount: promo.fullAmount, amount: promo.amount },
      { headers },
    );
  });
}
