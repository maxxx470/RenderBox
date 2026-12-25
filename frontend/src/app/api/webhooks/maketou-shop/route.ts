// POST /api/webhooks/maketou-shop — Maketou's store « Pulse » (dashboard →
// Automatisation), the only thing that tells us about a purchase made on the
// PUBLIC shop page, outside our checkout (2026-12-25: a customer paid there
// after ten failed tries on the site, and nothing credited the account).
//
// Maketou documents neither the Pulse's body nor any signature for it, so the
// body is only searched for cart ids: each one is re-read with our key, and
// creditShopCart acts on that reading alone (see payments/maketou-shop.ts).
// What arrived is kept in WebhookLog, purged with the others. The answer
// never says what was found: the route is public.
//
// 503 when Maketou could not be asked, so a delivery may be tried again.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

import 'server-only';
import { createHash } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/server/prisma';
import { createLogger } from '@/lib/server/logger';
import { makeRequestContext, withRequestContext } from '@/lib/server/observability/request-context';
import { enforceUserLimit } from '@/lib/server/rate-limit-db-store';
import {
  isMaketouApiConfigured,
  MaketouApiError,
  maketouGetCart,
} from '@/lib/server/payments/maketou';
import { creditShopCart } from '@/lib/server/payments/maketou-shop';

const log = createLogger();
const MAX_BODY_CHARS = 20_000;
const MAX_IDS = 4;
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export async function POST(req: NextRequest): Promise<NextResponse> {
  const ctx = makeRequestContext(req.headers);
  return withRequestContext(ctx, async () => {
    const headers = { 'x-request-id': ctx.requestId };
    const limited = await enforceUserLimit('maketou-shop', 'all', {
      max: 300,
      windowMs: 60 * 60 * 1000,
    });
    if (limited) return limited;

    const raw = await req.text().catch(() => '');
    if (!raw || raw.length > MAX_BODY_CHARS) {
      return NextResponse.json({ error: 'INVALID_BODY' }, { status: 400, headers });
    }
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return NextResponse.json({ error: 'INVALID_BODY' }, { status: 400, headers });
    }

    const reads: Record<string, string> = {};
    let retry = false;
    if (isMaketouApiConfigured()) {
      const ids = [...new Set((raw.match(UUID_RE) ?? []).map((id) => id.toLowerCase()))];
      for (const id of ids.slice(0, MAX_IDS)) {
        try {
          const cart = await maketouGetCart(id);
          reads[id] = `${cart.status ?? 'unknown'}: ${await creditShopCart(prisma, cart)}`;
        } catch (e) {
          reads[id] = e instanceof MaketouApiError ? `refused ${e.status}` : 'failed';
          // 404: not a cart of this store (a product or sale id, or a forgery).
          if (!(e instanceof MaketouApiError) || e.status === 429 || e.status >= 500) retry = true;
          if (!(e instanceof MaketouApiError)) {
            log.error('maketou shop pulse: not settled', { err: String(e), cartId: id });
          }
        }
      }
    }
    const names = [...req.headers.keys()].filter((h) => !/forwarded|vercel|ip|cookie/i.test(h));

    const externalId = createHash('sha256').update(raw).digest('hex');
    await prisma.webhookLog.upsert({
      where: { externalId_eventType: { externalId, eventType: 'maketou.pulse' } },
      create: {
        provider: 'maketou',
        externalId,
        eventType: 'maketou.pulse',
        payload: { body, reads, headers: names } as Prisma.InputJsonValue,
      },
      update: { payload: { body, reads, headers: names } as Prisma.InputJsonValue },
    });
    log.info('maketou shop pulse recorded', { reads, requestId: ctx.requestId });
    if (retry) return NextResponse.json({ error: 'TRY_AGAIN' }, { status: 503, headers });
    return NextResponse.json({ ok: true }, { headers });
  });
}
