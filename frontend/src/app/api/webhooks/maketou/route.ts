// POST /api/webhooks/maketou — Maketou says a cart turned `completed` or
// `payment_failed` (every cart we create carries this URL as its webhookUrl;
// `abandoned` is never notified — the order-expiration cron closes those).
//
// The body is the cart itself, Ed25519-signed over its CANONICAL JSON (see
// maketou-webhook.ts): the raw text is read, parsed, and the PARSED value is
// what the signature is checked against.
//
// Even with a valid signature the notification is only a TRIGGER: the order
// is settled by reconcileMaketouOrder, which re-reads the cart through
// Maketou's API — the same single « credit at most once » path as the return
// page. A signed body cannot by itself move a credit.
//
// 200 for anything ignored (unknown cart, nothing to do) so Maketou stops
// retrying; 401 for a bad or stale signature; 503 when the API re-read
// failed, so Maketou retries (twice, ~30 s then ~60 s).
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { prisma } from '@/lib/server/prisma';
import { createLogger } from '@/lib/server/logger';
import { makeRequestContext, withRequestContext } from '@/lib/server/observability/request-context';
import { isMaketouApiConfigured, reconcileMaketouOrder } from '@/lib/server/payments/maketou';
import { verifyMaketouSignature } from '@/lib/server/payments/maketou-webhook';

const log = createLogger();

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const ctx = makeRequestContext(req.headers);
  return withRequestContext(ctx, async () => {
    const headers = { 'x-request-id': ctx.requestId };

    // Raw text first, then JSON.parse (not the request’s own JSON reader), so a malformed
    // body is answered here rather than thrown.
    const rawBody = await req.text().catch(() => null);
    let body: Record<string, unknown> | null = null;
    try {
      body = rawBody === null ? null : obj(JSON.parse(rawBody));
    } catch {
      body = null;
    }
    if (!body) {
      return NextResponse.json({ error: 'INVALID_BODY' }, { status: 400, headers });
    }
    if (!(await verifyMaketouSignature(body, req.headers.get('x-cart-signature')))) {
      log.warn('maketou webhook: bad or stale signature', { requestId: ctx.requestId });
      return NextResponse.json({ error: 'INVALID_SIGNATURE' }, { status: 401, headers });
    }
    if (!isMaketouApiConfigured()) {
      log.warn('maketou webhook: MAKETOU_API_KEY missing, cannot re-read the cart', {
        requestId: ctx.requestId,
      });
      return NextResponse.json({ error: 'PROVIDER_NOT_CONFIGURED' }, { status: 503, headers });
    }

    const cartId = typeof body.id === 'string' && body.id ? body.id : null;
    const meta = obj(body.meta);
    const orderId = typeof meta?.orderId === 'string' && meta.orderId ? meta.orderId : null;
    if (!cartId) {
      return NextResponse.json({ ok: true, ignored: 'no_cart_id' }, { headers });
    }

    const order = await prisma.order.findFirst({
      where: {
        provider: 'maketou',
        OR: [{ providerChargeId: cartId }, ...(orderId ? [{ id: orderId }] : [])],
      },
      select: { id: true, status: true, providerChargeId: true, userId: true, metadata: true },
    });
    if (!order) {
      log.warn('maketou webhook: unknown cart', { cartId, orderId, requestId: ctx.requestId });
      return NextResponse.json({ ok: true, ignored: 'unknown_cart' }, { headers });
    }
    // Found by meta.orderId while it already names another cart: not ours.
    if (order.providerChargeId && order.providerChargeId !== cartId) {
      log.warn('maketou webhook: cart does not match the order', {
        cartId,
        orderId: order.id,
        requestId: ctx.requestId,
      });
      return NextResponse.json({ ok: true, ignored: 'cart_mismatch' }, { headers });
    }
    // The checkout normally stores the cart id; if that write was lost, the
    // notification is where we learn it (the reconcile still checks that
    // the cart's meta.orderId names this order before paying it).
    if (!order.providerChargeId) {
      // A FAILED order without a cart was refused at checkout: no cart was
      // ever opened for it, so whichever this one is, it is not ours.
      if (order.status === 'FAILED') {
        log.warn('maketou webhook: cart for an order refused at checkout — ignored', {
          cartId,
          orderId: order.id,
          requestId: ctx.requestId,
        });
        return NextResponse.json({ ok: true, ignored: 'cart_mismatch' }, { headers });
      }
      await prisma.order.update({ where: { id: order.id }, data: { providerChargeId: cartId } });
      order.providerChargeId = cartId;
    }

    try {
      const result = await reconcileMaketouOrder(prisma, order);
      log.info('maketou webhook: order reconciled', {
        orderId: order.id,
        notified: typeof body.status === 'string' ? body.status : null,
        previousStatus: order.status,
        changed: result.changed,
        status: result.status,
        ...(result.blocked ? { blocked: result.blocked } : {}),
        requestId: ctx.requestId,
      });
      return NextResponse.json({ ok: true, status: result.status }, { headers });
    } catch (e) {
      log.warn('maketou webhook: cart verification failed', {
        orderId: order.id,
        err: String(e),
        requestId: ctx.requestId,
      });
      return NextResponse.json({ error: 'VERIFY_FAILED' }, { status: 503, headers });
    }
  });
}
