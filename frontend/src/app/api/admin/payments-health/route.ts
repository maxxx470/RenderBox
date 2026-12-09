// GET /api/admin/payments-health — are the payment providers really wired in
// production? (2026-12-08, owner: « tu es sûr que Moneriz fonctionne ? »).
// Says which keys are present (never their values) and asks Moneriz for a
// session that cannot exist: 404 proves the key is accepted, 401/403 that it
// is refused. Read-only, creates nothing, costs nothing.
export const runtime = 'nodejs';

import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { requireAdmin } from '@/lib/server/middleware';
import { enforceAdminRateLimit } from '@/lib/server/middleware/rate-limit-by-userid';
import { isChariowConfigured, checkoutProviderFor } from '@/lib/server/payments/chariow';
import { isSaspayConfigured } from '@/lib/server/payments/saspay';
import { isMonerizConfigured } from '@/lib/server/payments/moneriz';
import { makeRequestContext, withRequestContext } from '@/lib/server/observability/request-context';

async function monerizKeyCheck(): Promise<number | string | null> {
  const key = process.env.MONERIZ_SECRET_KEY?.trim();
  if (!key) return null;
  const base = (process.env.MONERIZ_API_BASE_URL?.trim() || 'https://api.moneriz.com/v1').replace(
    /\/+$/,
    '',
  );
  try {
    const res = await fetch(`${base}/checkout-sessions/cs_healthcheck0000000`, {
      headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(8_000),
    });
    return res.status;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const ctx = makeRequestContext(req.headers);
  return withRequestContext(ctx, async () => {
    const auth = await requireAdmin('ADMIN');
    if (auth instanceof NextResponse) return auth;
    const limited = await enforceAdminRateLimit(auth.admin.id);
    if (limited) return limited;

    const key = process.env.MONERIZ_SECRET_KEY?.trim() ?? '';
    const status = await monerizKeyCheck();
    return NextResponse.json(
      {
        chariowConfigured: isChariowConfigured(),
        monerizConfigured: isMonerizConfigured(),
        // SasPay (2026-12-09): the card checkout. Live once both keys exist.
        saspayConfigured: isSaspayConfigured(),
        saspayKeyMode: (() => {
          const k = process.env.SASPAY_SECRET_KEY?.trim() ?? '';
          return k.startsWith('sk_live_')
            ? 'live'
            : k.startsWith('sk_test_')
              ? 'test'
              : k
                ? 'unknown'
                : null;
        })(),
        saspayWebhookSecret: Boolean(process.env.SASPAY_WEBHOOK_SECRET?.trim()),
        monerizKeyMode: key.startsWith('izp_live_')
          ? 'live'
          : key.startsWith('izp_test_')
            ? 'test'
            : key
              ? 'unknown'
              : null,
        monerizWebhookSecret: Boolean(process.env.MONERIZ_WEBHOOK_SECRET?.trim()),
        monerizApiStatus: status,
        paymentProviderOverride: process.env.PAYMENT_PROVIDER?.trim() || null,
        routing: {
          TG: checkoutProviderFor('TG'),
          MM: checkoutProviderFor('MM'),
          FR: checkoutProviderFor('FR'),
          CM: checkoutProviderFor('CM'),
        },
        visitorCountry: req.headers.get('x-vercel-ip-country'),
      },
      { headers: { 'cache-control': 'no-store', 'x-request-id': ctx.requestId } },
    );
  });
}
