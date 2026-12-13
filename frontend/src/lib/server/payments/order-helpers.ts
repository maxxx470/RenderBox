/**
 * Order helpers shared by the checkout route and the Chariow reconcile.
 *
 * They lived in the Moneriz and SasPay modules until those were deleted
 * (2026-12-13, owner: « supprime l'ancien code SasPay et Moneriz »); moved
 * here unchanged in behaviour.
 */
import 'server-only';
import type { Prisma, PrismaClient } from '@prisma/client';
import { getPricingTier, type PricingTierId } from '@/lib/pricing-tiers';
import { readStockBalance } from '@/lib/server/admin/kie-stock';
import { saleStockAlert, notifyAdminsOfSaleStock } from '@/lib/server/admin/stock-alert';
import { getKieBalance, isKieConfigured } from '@/lib/server/generation/engines/kie';
import { log } from '@/lib/server/observability/log';

/** Fixed price for a tier, in XOF (no decimals) — see lib/pricing-tiers.ts. */
export function getTierAmount(tier: PricingTierId): number {
  const pricingTier = getPricingTier(tier);
  if (!pricingTier) throw new Error(`Unknown pricing tier: ${tier}`);
  return pricingTier.priceXof;
}

/**
 * The order's metadata with why it did not end in a payment (2026-12-09),
 * read by the purchase relances (reengagement/checkout.ts). Keeps every
 * key already there — the plan id above all.
 */
export function withFailureReason(metadata: unknown, reason: string): Prisma.InputJsonValue {
  const base =
    metadata && typeof metadata === 'object' && !Array.isArray(metadata)
      ? (metadata as Record<string, Prisma.InputJsonValue>)
      : {};
  return { ...base, failureReason: reason };
}

/**
 * Warn the admins when a sale leaves the Kie stock short (2026-11-05).
 *
 * Read-only on Kie, and deliberately best-effort: a sale is never held
 * back and never fails because this could not run. The circulation is
 * read AFTER the activation, so the credits just sold are counted — the
 * question being « can the stock cover what the accounts now hold », not
 * what they held a second ago.
 */
export async function alertAdminsIfStockShort(
  prisma: PrismaClient,
  orderId: string,
  tier: PricingTierId,
): Promise<void> {
  const pricing = getPricingTier(tier);
  if (!pricing) return;

  const stock = await readStockBalance(isKieConfigured(), () => getKieBalance());
  if (stock.kind !== 'known') return;

  const agg = await prisma.user.aggregate({
    _sum: { creditsBalance: true },
    where: { deletedAt: null },
  });

  const alert = saleStockAlert({
    stock,
    circulation: agg._sum.creditsBalance ?? 0,
    soldCredits: pricing.creditsPerMonth,
  });
  if (!alert) return;

  const sent = await notifyAdminsOfSaleStock(prisma, orderId, alert);
  log.warn('kie stock short after a sale', {
    orderId,
    level: alert.level,
    balance: alert.balance,
    circulation: alert.circulation,
    missing: alert.missing,
    adminsNotified: sent,
  });
}
