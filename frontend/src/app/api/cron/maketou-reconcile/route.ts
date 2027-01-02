// POST /api/cron/maketou-reconcile — every 5 minutes, re-reads the recent
// Maketou carts that are not paid on our side (2026-12-25). The webhook and
// the return page were the only two ways an order could settle: a lost
// notification plus a closed tab left a paid order without its credits, for
// good. FAILED and EXPIRED orders are re-read too, because Maketou documents
// that a `payment_failed` cart can still turn `completed` late.
//
// It credits nothing itself: reconcileMaketouOrder is the single « credit at
// most once » path, shared with the webhook and the return page.
//
// Since 2027-01-02 it re-reads the Chariow sales too (CHARIOW_COUNTRIES):
// Cash Plus is often paid at an agency, long after the tab was closed.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { verifyCronSecret } from '@/lib/server/cron/auth';
import { withLease } from '@/lib/server/leader-lease';
import { isChariowConfigured, reconcileChariowOrder } from '@/lib/server/payments/chariow';
import {
  isMaketouApiConfigured,
  MaketouApiError,
  reconcileMaketouOrder,
} from '@/lib/server/payments/maketou';
import { prisma } from '@/lib/server/prisma';
import { redis } from '@/lib/server/redis';
import { createLogger } from '@/lib/server/logger';
import { makeRequestContext, withRequestContext } from '@/lib/server/observability/request-context';

const log = createLogger();
const LEASE_TTL_MS = 60_000;
const TICK_MS = 5 * 60 * 1000;
/** How long an unpaid order is still worth asking about. */
const LOOKBACK_MS = 3 * 24 * 60 * 60 * 1000;
/** Carts read per tick: reading a cart is rate limited by Maketou. */
const BATCH_SIZE = 20;
/** Stop starting new reads here, well before maxDuration (a read may take 8 s). */
const TIME_BUDGET_MS = 18_000;
const CHARIOW_BUDGET_MS = 12_000;

export async function POST(req: NextRequest): Promise<NextResponse> {
  const fail = verifyCronSecret(req);
  if (fail) return fail;

  const ctx = makeRequestContext(req.headers);
  return withRequestContext(ctx, async () => {
    const headers = { 'x-request-id': ctx.requestId };
    if (!isMaketouApiConfigured()) {
      log.warn('maketou-reconcile: MAKETOU_API_KEY missing, nothing checked', {
        requestId: ctx.requestId,
      });
      return NextResponse.json({ ok: true, checked: 0, paid: 0 }, { headers });
    }

    let checked = 0;
    let paid = 0;
    await withLease(redis ?? undefined, 'maketou-reconcile', LEASE_TTL_MS, async () => {
      const startedAt = Date.now();
      const open = await prisma.order.findMany({
        where: {
          provider: 'maketou',
          status: { in: ['PENDING', 'FAILED', 'EXPIRED'] },
          providerChargeId: { not: null },
          createdAt: { gte: new Date(startedAt - LOOKBACK_MS) },
        },
        orderBy: { createdAt: 'desc' },
        take: 500,
        select: { id: true, status: true, providerChargeId: true, userId: true, metadata: true },
      });
      // More open orders than one tick can read: each tick starts further
      // along the list, so none is left out for good.
      const batches = Math.max(1, Math.ceil(open.length / BATCH_SIZE));
      const first = (Math.floor(startedAt / TICK_MS) % batches) * BATCH_SIZE;

      for (const order of open.slice(first, first + BATCH_SIZE)) {
        if (Date.now() - startedAt > TIME_BUDGET_MS) break;
        try {
          const result = await reconcileMaketouOrder(prisma, order);
          checked++;
          if (result.changed && result.status === 'PAID') {
            paid++;
            log.warn('maketou-reconcile: payment missed by the webhook, now credited', {
              orderId: order.id,
              previousStatus: order.status,
              requestId: ctx.requestId,
            });
          }
        } catch (e) {
          log.warn('maketou-reconcile: cart not read, next tick asks again', {
            orderId: order.id,
            err: String(e),
            requestId: ctx.requestId,
          });
          // Rate limited: every further read this tick would be refused too.
          if (e instanceof MaketouApiError && e.status === 429) break;
        }
      }

      // Chariow: a handful of countries, so one short batch, newest first.
      if (isChariowConfigured()) {
        const sales = await prisma.order.findMany({
          where: {
            provider: 'chariow',
            status: { in: ['PENDING', 'FAILED', 'EXPIRED'] },
            providerChargeId: { not: null },
            createdAt: { gte: new Date(startedAt - LOOKBACK_MS) },
          },
          orderBy: { createdAt: 'desc' },
          take: BATCH_SIZE,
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
        for (const order of sales) {
          // Chariow's timeout is 15 s: never start a read past 12 s.
          if (Date.now() - startedAt > CHARIOW_BUDGET_MS) break;
          try {
            const result = await reconcileChariowOrder(prisma, order);
            checked++;
            if (result.changed && result.status === 'PAID') {
              paid++;
              log.warn('maketou-reconcile: Chariow payment missed by the Pulse, now credited', {
                orderId: order.id,
                previousStatus: order.status,
                requestId: ctx.requestId,
              });
            }
          } catch (e) {
            log.warn('maketou-reconcile: Chariow sale not read, next tick asks again', {
              orderId: order.id,
              err: String(e),
              requestId: ctx.requestId,
            });
          }
        }
      }
      log.info('maketou-reconcile tick', {
        open: open.length,
        checked,
        paid,
        requestId: ctx.requestId,
      });
    });

    return NextResponse.json({ ok: true, checked, paid }, { headers });
  });
}
