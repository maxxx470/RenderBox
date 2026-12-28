import 'server-only';
import type { PrismaClient } from '@prisma/client';
import { KIE_PACK_CREDITS, KIE_PACK_USD } from '@/lib/provider-cost';
import { getKieBalance } from '@/lib/server/generation/engines/kie';
import { log } from '@/lib/server/observability/log';

// The Kie purchases, found without anyone typing them (2026-12-28, owner:
// « à chaque recharge, ça se calcule automatiquement »).
//
// Kie publishes no purchase history and sends no notification: its API only
// tells the balance. But a balance only goes up when credits are bought, so
// the last balance read is kept, and the next one compared with it:
//
//   bought = balance now − balance then + what the site used in between
//
// The balance is read whenever the admin opens the accounts or the Kie stock,
// and once a day by the webhook-log-purge cron.
//
// The last reading is ONE row of WebhookLog (no migration needed), whose
// createdAt is the moment it was read — refreshed every time, so the purge of
// old logs never takes it.

const READING = { externalId: 'kie-balance', eventType: 'balance.reading' } as const;

/** Written on the purchases found this way; shown in the history. */
export const AUTO_NOTE = 'Repérée automatiquement';

/** Under this rise nothing was bought: Kie gives credits back when a video
 *  fails, and the smallest pack is 1 000. */
const MIN_RISE = 500;
/** A task counted on both sides of a reading must not add a pack. */
const TOLERANCE = 300;
/** Kie's packs above the 1 000 one, in credits (kie.ai/pricing, 2026-12-28). */
const LARGE_PACKS = [5_000, 10_000, 105_000, 275_000] as const;

/**
 * Credits bought between two readings, in whole packs. Credits spent outside
 * the site (kie.ai itself, another tool on the same account) lower the rise,
 * so a rise just short of a large pack is that pack, and any other is rounded
 * UP to the next 1 000.
 */
export function creditsBought(input: {
  before: number;
  now: number;
  used: number;
  /** Already recorded by hand since the last reading. */
  recorded: number;
}): number {
  const rise = input.now - input.before + input.used - input.recorded;
  if (rise < MIN_RISE) return 0;
  const large = LARGE_PACKS.find((p) => rise > p * 0.9 && rise <= p + TOLERANCE);
  if (large) return large;
  return Math.max(1, Math.ceil((rise - TOLERANCE) / KIE_PACK_CREDITS)) * KIE_PACK_CREDITS;
}

/** What Kie charges for that many credits: 0,005 $ each, less the bonus of its
 *  two largest packs (105 000 for 500 $, 275 000 for 1 250 $). */
export function usdForCredits(credits: number): number {
  if (credits === 105_000) return 500;
  if (credits === 275_000) return 1_250;
  return (credits / KIE_PACK_CREDITS) * KIE_PACK_USD;
}

/** Compares a fresh balance with the last one, records what was bought, and
 *  keeps the fresh one. Returns the credits recorded (0 when none). */
export async function observeKieBalance(
  prisma: PrismaClient,
  balance: number,
  now: Date = new Date(),
): Promise<number> {
  const last = await prisma.webhookLog.findUnique({ where: { externalId_eventType: READING } });
  if (!last) {
    // First reading ever: nothing to compare with yet.
    await prisma.webhookLog.create({
      data: { ...READING, provider: 'kie', payload: { balance }, processedAt: now, createdAt: now },
    });
    return 0;
  }
  const before = (last.payload as { balance?: unknown } | null)?.balance;
  // Strictly after: a purchase recorded by the last reading carries its very
  // moment and is already in that balance.
  const since = { gt: last.createdAt, lt: now };

  let bought = 0;
  if (typeof before === 'number') {
    const [images, videos, typed] = await Promise.all([
      prisma.renderNode.aggregate({
        where: { createdAt: since },
        _sum: { providerCredits: true },
      }),
      prisma.videoJob.aggregate({ where: { createdAt: since }, _sum: { providerCredits: true } }),
      prisma.kieTopUp.aggregate({ where: { createdAt: since }, _sum: { credits: true } }),
    ]);
    bought = creditsBought({
      before,
      now: balance,
      used: (images._sum.providerCredits ?? 0) + (videos._sum.providerCredits ?? 0),
      recorded: typed._sum.credits ?? 0,
    });
  }

  return prisma.$transaction(async (tx) => {
    // Two pages opened together read the same rise: only the one that still
    // finds the previous reading in place records it.
    const mine = await tx.webhookLog.updateMany({
      where: { id: last.id, createdAt: last.createdAt },
      data: { payload: { balance }, processedAt: now, createdAt: now },
    });
    if (mine.count !== 1 || bought === 0) return 0;
    await tx.kieTopUp.create({
      data: {
        amountUsd: usdForCredits(bought),
        credits: bought,
        note: AUTO_NOTE,
        createdAt: now,
      },
    });
    return bought;
  });
}

/** Kie's live balance, recording on the way a purchase made since the last
 *  reading. A failure of that record never hides the balance. */
export async function readKieBalance(
  prisma: PrismaClient,
  timeoutMs = 10_000,
): Promise<number | null> {
  const balance = await getKieBalance(AbortSignal.timeout(timeoutMs));
  if (balance === null) return null;
  try {
    const bought = await observeKieBalance(prisma, balance);
    if (bought > 0) log.info('kie purchase found', { credits: bought, balance });
  } catch (err) {
    log.error('kie purchase watch failed', {
      error: err instanceof Error ? err.message : String(err),
    });
  }
  return balance;
}
