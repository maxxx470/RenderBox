// POST /api/webhooks/saspay — SasPay says a transaction moved. The webhook is
// created in SasPay's dashboard (app.saspay.me → the RenderPro application →
// Webhooks) with this URL; its signing secret is SASPAY_WEBHOOK_SECRET.
//
// The webhook is only a TRIGGER. Its documented body names the transaction,
// not our checkout session, so the route re-reads every recent SasPay order
// still open through SasPay's API — reconcileSaspayOrder, the one « credit at
// most once » path shared with the return page. A correctly signed body
// cannot by itself move a credit, and a replay costs a few reads, nothing more.
//
// 200 for anything ignored, 401 for a bad or stale signature (SasPay's own
// sample answers 403; either stops nothing on our side), 503 when the API
// check failed so SasPay retries (5 attempts, then a manual resend).
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { prisma } from '@/lib/server/prisma';
import { createLogger } from '@/lib/server/logger';
import { makeRequestContext, withRequestContext } from '@/lib/server/observability/request-context';
import {
  isSaspayWebhookConfigured,
  reconcileSaspayOrder,
  verifySaspaySignature,
} from '@/lib/server/payments/saspay';

const log = createLogger();

const TRANSACTION_EVENTS = new Set([
  'transaction.created',
  'transaction.success',
  'transaction.failed',
  'transaction.cancelled',
]);
/** How far back a webhook looks for an order to re-read. */
const LOOKBACK_MS = 48 * 60 * 60 * 1000;
const MAX_ORDERS = 25;

function isTestEvent(rawBody: string, header: string | null): boolean {
  if (header === 'webhook.test') return true;
  try {
    const p: unknown = JSON.parse(rawBody);
    return !!p && typeof p === 'object' && (p as { event?: unknown }).event === 'webhook.test';
  } catch {
    return false;
  }
}

/** A reachability probe (GET/HEAD) from the dashboard: alive, nothing else. */
export async function GET(): Promise<NextResponse> {
  return NextResponse.json({ ok: true });
}
export const HEAD = GET;

export async function POST(req: NextRequest): Promise<NextResponse> {
  const ctx = makeRequestContext(req.headers);
  return withRequestContext(ctx, async () => {
    const headers = { 'x-request-id': ctx.requestId };

    // Raw body first: the signature covers exactly these bytes.
    const rawBody = await req.text().catch(() => null);
    if (rawBody === null) {
      return NextResponse.json({ error: 'INVALID_BODY' }, { status: 400, headers });
    }
    // SasPay checks the address when the webhook is created, before its
    // secret can be on Vercel: a test event moves nothing, so it is answered
    // 200 whatever its signature (2026-12-09, the dashboard refused the URL).
    if (isTestEvent(rawBody, req.headers.get('x-webhook-event'))) {
      return NextResponse.json({ ok: true, ignored: 'webhook.test' }, { headers });
    }
    if (!isSaspayWebhookConfigured()) {
      // No secret yet means no SasPay checkout was ever opened (it needs both
      // keys), so nothing can be lost: answer 200 so the dashboard accepts
      // the address while the owner creates the webhook (2026-12-09).
      log.warn('saspay webhook: no SASPAY_WEBHOOK_SECRET configured', {
        requestId: ctx.requestId,
      });
      return NextResponse.json({ ok: true, ignored: 'not_configured' }, { headers });
    }
    if (
      !verifySaspaySignature(
        rawBody,
        req.headers.get('x-webhook-signature'),
        req.headers.get('x-webhook-timestamp'),
      )
    ) {
      // 200, not 401 (2026-12-09): SasPay checks the address with the NEW
      // webhook's secret before the owner can put it on Vercel, and refuses
      // the address on anything but a 2xx. An unsigned call acts on nothing.
      log.warn('saspay webhook: bad or stale signature', { requestId: ctx.requestId });
      return NextResponse.json({ ok: true, ignored: 'invalid_signature' }, { headers });
    }

    let event: string | null = req.headers.get('x-webhook-event');
    try {
      const payload: unknown = JSON.parse(rawBody);
      if (payload && typeof payload === 'object' && 'event' in payload) {
        const e = (payload as { event?: unknown }).event;
        if (typeof e === 'string') event = e;
      }
    } catch {
      // The header still names the event.
    }
    if (!event || !TRANSACTION_EVENTS.has(event)) {
      return NextResponse.json({ ok: true, ignored: event ?? 'no_event' }, { headers });
    }

    const orders = await prisma.order.findMany({
      where: {
        provider: 'saspay',
        status: { in: ['PENDING', 'EXPIRED', 'FAILED'] },
        providerChargeId: { not: null },
        createdAt: { gte: new Date(Date.now() - LOOKBACK_MS) },
      },
      orderBy: { createdAt: 'desc' },
      take: MAX_ORDERS,
      select: {
        id: true,
        status: true,
        providerChargeId: true,
        userId: true,
        metadata: true,
        amount: true,
        currency: true,
      },
    });

    let failed = 0;
    const settled: { orderId: string; status: string }[] = [];
    for (const order of orders) {
      try {
        const result = await reconcileSaspayOrder(prisma, order);
        if (result.changed) settled.push({ orderId: order.id, status: result.status });
        if (result.blocked) {
          log.warn('saspay webhook: order blocked', {
            orderId: order.id,
            blocked: result.blocked,
            requestId: ctx.requestId,
          });
        }
      } catch (e) {
        failed++;
        log.warn('saspay webhook: session verification failed', {
          orderId: order.id,
          err: String(e),
          requestId: ctx.requestId,
        });
      }
    }
    log.info('saspay webhook: orders re-read', {
      event,
      looked: orders.length,
      settled,
      failed,
      requestId: ctx.requestId,
    });
    if (failed > 0 && settled.length === 0) {
      return NextResponse.json({ error: 'VERIFY_FAILED' }, { status: 503, headers });
    }
    return NextResponse.json({ ok: true, settled: settled.length }, { headers });
  });
}
