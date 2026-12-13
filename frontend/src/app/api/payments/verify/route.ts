// GET /api/payments/verify?orderId=<id> — called by /paiement/retour when the
// customer comes back from a hosted checkout, and by the payment dialog once
// the framed checkout reports a result. Either way it re-asks the provider
// itself and delegates the crediting to that provider's reconcile helper,
// the same one the webhook and the cron use, so « credit at most once » has
// a single implementation per provider.
//
// Chariow only (since 2026-12-13, when the SasPay and Moneriz code was
// deleted — their keys had left Vercel, so none of their orders could be
// re-verified any more). Orders carrying any other provider are refused
// rather than guessed at, as Maketou's were from 2026-11-03.
export const runtime = 'nodejs';

import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { requireAuth } from '@/lib/server/middleware';
import { prisma } from '@/lib/server/prisma';
import {
  ChariowApiError,
  ChariowNotConfiguredError,
  reconcileChariowOrder,
} from '@/lib/server/payments/chariow';
import { makeRequestContext, withRequestContext } from '@/lib/server/observability/request-context';

/** The one provider this route knows how to re-verify. */
const SUPPORTED = new Set(['chariow']);

export async function GET(req: NextRequest): Promise<NextResponse> {
  const ctx = makeRequestContext(req.headers);
  return withRequestContext(ctx, async () => {
    const auth = await requireAuth(req.headers.get('authorization'));
    if (auth instanceof NextResponse) return auth;

    // Normally the return URL we handed the provider carries ?orderId=. But a
    // provider may redirect to the fallback URL set in ITS dashboard instead,
    // which has none of ours on it — so a session / cart id is accepted too.
    // Either way the order is still checked against the signed-in account
    // below, so neither parameter grants access to anything.
    const orderId = req.nextUrl.searchParams.get('orderId');
    const token =
      req.nextUrl.searchParams.get('token') ??
      req.nextUrl.searchParams.get('sessionId') ??
      req.nextUrl.searchParams.get('cartId');
    if (!orderId && !token) {
      return NextResponse.json(
        { error: 'ORDER_ID_REQUIRED', message: 'orderId or token query param is required' },
        { status: 400, headers: { 'x-request-id': ctx.requestId } },
      );
    }

    const order = await prisma.order.findFirst({
      where: orderId ? { id: orderId } : { providerChargeId: token },
      select: {
        id: true,
        userId: true,
        status: true,
        providerChargeId: true,
        provider: true,
        metadata: true,
        amount: true,
        currency: true,
      },
    });
    if (!order || order.userId !== auth.user.sub || !SUPPORTED.has(order.provider)) {
      return NextResponse.json(
        { error: 'ORDER_NOT_FOUND', message: 'Order not found' },
        { status: 404, headers: { 'x-request-id': ctx.requestId } },
      );
    }

    try {
      const result = await reconcileChariowOrder(prisma, order);
      return NextResponse.json(
        { status: result.status },
        { headers: { 'x-request-id': ctx.requestId } },
      );
    } catch (e) {
      if (e instanceof ChariowNotConfiguredError) {
        return NextResponse.json(
          { code: 'PAYMENT_PROVIDER_UNCONFIGURED', message: 'Payment provider not configured' },
          { status: 503, headers: { 'x-request-id': ctx.requestId } },
        );
      }
      if (e instanceof ChariowApiError) {
        // Transient provider-side hiccup — the webhook and the reconcile
        // cron will retry. Report the order's last-known local status rather
        // than 502ing the customer's return page.
        return NextResponse.json(
          { status: order.status },
          { headers: { 'x-request-id': ctx.requestId } },
        );
      }
      throw e;
    }
  });
}
