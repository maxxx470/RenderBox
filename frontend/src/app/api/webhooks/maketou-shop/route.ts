// POST /api/webhooks/maketou-shop — Maketou's store « Pulse » (dashboard →
// Automatisation), the only thing that tells us about a purchase made on the
// PUBLIC shop page, outside our checkout (2026-12-25: a customer paid there
// after ten failed tries on the site, and nothing credited the account).
//
// Step one, on purpose: Maketou documents neither the Pulse's body nor any
// signature for it, so this route only RECORDS what arrives (WebhookLog,
// purged with the others) and says whether the carts it names can be re-read
// with our key. It never credits anything. The answer never says what was
// found: the route is public.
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

const log = createLogger();
const MAX_BODY_CHARS = 20_000;
const MAX_IDS = 4;
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export async function POST(req: NextRequest): Promise<NextResponse> {
  const ctx = makeRequestContext(req.headers);
  return withRequestContext(ctx, async () => {
    const headers = { 'x-request-id': ctx.requestId };
    const limited = await enforceUserLimit('maketou-shop', 'all', {
      max: 60,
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
    if (isMaketouApiConfigured()) {
      const ids = [...new Set((raw.match(UUID_RE) ?? []).map((id) => id.toLowerCase()))];
      for (const id of ids.slice(0, MAX_IDS)) {
        try {
          const cart = await maketouGetCart(id);
          reads[id] = `${cart.status ?? 'unknown'}; ours: ${typeof cart.meta.orderId === 'string'}`;
        } catch (e) {
          reads[id] = e instanceof MaketouApiError ? `refused ${e.status}` : 'unreachable';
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
      update: {},
    });
    log.info('maketou shop pulse recorded', { reads, requestId: ctx.requestId });
    return NextResponse.json({ ok: true }, { headers });
  });
}
