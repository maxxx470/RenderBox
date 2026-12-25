/**
 * Purchases made on the PUBLIC Maketou shop page, outside our checkout
 * (2026-12-25, owner: a customer paid there after ten failed tries on the
 * site, and nothing credited the account).
 *
 * The store's Pulse tells us a sale happened; its body is undocumented and
 * unsigned, so nothing in it is believed. Each cart id it names is re-read
 * with our key, and that reading is the proof: Maketou answers 404 for a cart
 * of another store (checked 2026-12-25), so a purchase made elsewhere cannot
 * credit anyone here.
 *
 * The cart says who paid (the e-mail) and that it is paid, never HOW MUCH.
 * The product's minimum is the promo price of Découverte, so that plan is
 * always covered and is the only one given; the owner is told of every such
 * sale and completes it by hand if the customer paid for a bigger one.
 *
 * That minimum IS the promo price, and the shop asks for no code. The reduced
 * price is for a first purchase only (promo.ts), so a customer who already
 * bought is not credited here: the owner checks the amount and decides.
 */
import 'server-only';
import { Prisma, type PrismaClient } from '@prisma/client';
import { activateTier } from '@/lib/server/generation/tier-quota';
import { createNotification } from '@/lib/server/notifications';
import { log } from '@/lib/server/observability/log';
import type { MaketouCart } from './maketou';
import { alertAdminsIfStockShort } from './order-helpers';

const SHOP_TIER = 'decouverte' as const;
/** The minimum price of the « Formule RenderPro » product, in FCFA. */
const SHOP_MIN_AMOUNT = 4_800;

export type ShopCartOutcome = 'ignored' | 'already_done' | 'credited' | 'no_account' | 'to_check';

async function tellAdmins(
  prisma: PrismaClient,
  cartId: string,
  title: string,
  body: string,
): Promise<void> {
  const admins = await prisma.user.findMany({
    where: { role: { in: ['ADMIN', 'SUPERADMIN'] }, deletedAt: null, status: 'ACTIVE' },
    select: { id: true },
  });
  for (const admin of admins) {
    await createNotification(prisma, {
      userId: admin.id,
      type: 'SHOP_SALE',
      title,
      body,
      data: { cartId },
      dedupeKey: `shop-sale:${cartId}:${admin.id}`,
    });
  }
}

/** `cart` must come from maketouGetCart, never from a request body. */
export async function creditShopCart(
  prisma: PrismaClient,
  cart: MaketouCart,
): Promise<ShopCartOutcome> {
  // A cart opened by our own checkout carries our order id: the webhook, the
  // return page and the cron settle it, never this path.
  if (cart.status !== 'completed' || 'orderId' in cart.meta) return 'ignored';
  const known = await prisma.order.findUnique({
    where: { providerChargeId: cart.id },
    select: { id: true },
  });
  if (known) return 'already_done';

  const user = cart.email
    ? await prisma.user.findFirst({
        where: { email: { equals: cart.email, mode: 'insensitive' }, deletedAt: null },
        select: { id: true, name: true, email: true },
      })
    : null;
  if (!user) {
    log.warn('maketou shop sale: no account with this e-mail', { cartId: cart.id });
    await tellAdmins(
      prisma,
      cart.id,
      'Vente Maketou sans compte RenderPro',
      `Un client a payé directement dans la boutique Maketou avec l'adresse ${cart.email ?? 'inconnue'}, qui n'a pas de compte RenderPro. Aucun crédit n'a été donné : contactez-le pour connaître son compte.`,
    );
    return 'no_account';
  }

  const bought = await prisma.order.count({
    where: { userId: user.id, status: { in: ['PAID', 'REFUNDED'] } },
  });
  if (bought > 0) {
    log.warn('maketou shop sale: not a first purchase', { cartId: cart.id });
    await tellAdmins(
      prisma,
      cart.id,
      'Vente Maketou à vérifier',
      `${user.name ?? user.email} a payé directement dans la boutique Maketou, mais ce n'est pas son premier achat : le prix réduit ne vaut qu'une fois. Aucun crédit n'a été ajouté. Vérifiez le montant payé dans Maketou, puis ajoutez les crédits à la main.`,
    );
    return 'to_check';
  }

  const now = new Date();
  let orderId: string;
  try {
    // The unique providerChargeId is what makes this happen once: a second
    // delivery of the same sale fails on it and rolls the credits back.
    orderId = await prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          userId: user.id,
          amount: SHOP_MIN_AMOUNT,
          currency: 'XOF',
          status: 'PAID',
          customerEmail: user.email,
          customerName: user.name,
          provider: 'maketou',
          providerChargeId: cart.id,
          metadata: { tier: SHOP_TIER, source: 'boutique_maketou' },
          expiresAt: now,
          paidAt: now,
        },
        select: { id: true },
      });
      await activateTier(tx, user.id, SHOP_TIER);
      return order.id;
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return 'already_done';
    }
    throw e;
  }
  log.info('maketou shop sale credited', { orderId, cartId: cart.id });

  // Best effort, after the credit: an alert can never undo a sale.
  try {
    await tellAdmins(
      prisma,
      cart.id,
      'Vente faite dans la boutique Maketou',
      `${user.name ?? user.email} a payé directement dans la boutique Maketou : 500 crédits et la formule Découverte ont été ajoutés. Vérifiez le montant dans Maketou : s'il correspond à une formule plus grande, complétez les crédits à la main.`,
    );
    await alertAdminsIfStockShort(prisma, orderId, SHOP_TIER);
  } catch (err) {
    log.error('alert failed after a shop sale, credits unaffected', { orderId, err: String(err) });
  }
  return 'credited';
}
