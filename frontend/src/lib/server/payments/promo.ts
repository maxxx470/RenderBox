/**
 * Promo codes on the plans (2026-12-24, owner: the code given in the YouTube
 * tutorial). One rule for all of them: once per account, on its FIRST
 * purchase only. The list lives here, server-side, so no code is ever
 * shipped to the browser; the reduced amount is computed here too, never
 * read from what the client sent.
 *
 * Every plan's price less the reduction must stay at or above the minimum of
 * the Maketou « Prix libre » product, or the cart is refused with
 * CUSTOMER_PRICE_BELOW_MINIMUM (20 % off the cheapest plan = 4 800 FCFA).
 */
import 'server-only';
import type { PrismaClient } from '@prisma/client';
import type { PricingTierId } from '@/lib/pricing-tiers';
import { getTierAmount } from './order-helpers';

const PROMO_CODES: Readonly<Record<string, { percent: number }>> = {
  CYRILLE20: { percent: 20 },
};

export type PromoRefusal = 'PROMO_INVALID' | 'PROMO_NOT_FIRST_PURCHASE';

export type PromoResult =
  | { ok: true; code: string; percent: number; fullAmount: number; amount: number }
  | { ok: false; reason: PromoRefusal };

export async function applyPromo(
  prisma: Pick<PrismaClient, 'order'>,
  userId: string,
  tier: PricingTierId,
  typed: string,
): Promise<PromoResult> {
  const code = typed.replace(/\s+/g, '').toUpperCase();
  const promo = Object.hasOwn(PROMO_CODES, code) ? PROMO_CODES[code] : undefined;
  if (!promo) return { ok: false, reason: 'PROMO_INVALID' };

  // A refunded purchase was still a first purchase.
  const bought = await prisma.order.count({
    where: { userId, status: { in: ['PAID', 'REFUNDED'] } },
  });
  if (bought > 0) return { ok: false, reason: 'PROMO_NOT_FIRST_PURCHASE' };

  const fullAmount = getTierAmount(tier);
  return {
    ok: true,
    code,
    percent: promo.percent,
    fullAmount,
    amount: Math.round((fullAmount * (100 - promo.percent)) / 100),
  };
}
