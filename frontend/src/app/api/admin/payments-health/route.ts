// GET /api/admin/payments-health — is the payment provider really wired in
// production? (2026-12-08, owner). Says which keys are present (never their
// values). Read-only, creates nothing, costs nothing. Maketou takes every new
// checkout since 2026-12-13; Chariow's keys only matter for its older orders.
export const runtime = 'nodejs';

import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { requireAdmin } from '@/lib/server/middleware';
import { enforceAdminRateLimit } from '@/lib/server/middleware/rate-limit-by-userid';
import { isChariowConfigured, isChariowWebhookConfigured } from '@/lib/server/payments/chariow';
import {
  isMaketouApiConfigured,
  isMaketouConfigured,
  maketouProductId,
} from '@/lib/server/payments/maketou';
import { makeRequestContext, withRequestContext } from '@/lib/server/observability/request-context';

export async function GET(req: NextRequest): Promise<NextResponse> {
  const ctx = makeRequestContext(req.headers);
  return withRequestContext(ctx, async () => {
    const auth = await requireAdmin('ADMIN');
    if (auth instanceof NextResponse) return auth;
    const limited = await enforceAdminRateLimit(auth.admin.id);
    if (limited) return limited;

    return NextResponse.json(
      {
        checkoutProvider: 'maketou',
        // New checkouts need both; the webhook and the return page only the key.
        maketouConfigured: isMaketouConfigured(),
        maketouApiKey: isMaketouApiConfigured(),
        maketouProductId: maketouProductId() !== null,
        maketouWebhookPublicKeyOverride: !!process.env.MAKETOU_WEBHOOK_PUBLIC_KEY?.trim(),
        chariowConfigured: isChariowConfigured(),
        chariowWebhookSecret: isChariowWebhookConfigured(),
        visitorCountry: req.headers.get('x-vercel-ip-country'),
      },
      { headers: { 'cache-control': 'no-store', 'x-request-id': ctx.requestId } },
    );
  });
}
