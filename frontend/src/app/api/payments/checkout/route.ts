// POST /api/payments/checkout — body { tier: "decouverte"|"standard"|"pro" }.
// Creates a PENDING Order for that tier's fixed XOF amount and opens a
// MAKETOU cart for it — every new checkout since 2026-12-13 (owner: the
// whole checkout moves from Chariow to Maketou, whose hosted page offers
// bank cards, mobile money and crypto).
//
// Except in the few countries Maketou covers badly (CHARIOW_COUNTRIES,
// 2027-01-02): there the same click opens CHARIOW's page. Anything Chariow
// cannot take — no phone, a refusal, a repeat purchase, missing
// keys — falls back to Maketou, so nobody is left without a payment page.
//
// Maketou needs a first and a last name (the phone is optional), so the
// first call answers 422 CUSTOMER_DETAILS_REQUIRED with what the account
// knows; the dialog collects them and calls again, then redirects to
// Maketou's hosted page (`paymentUrl`, no `embedUrl`).
//
// No Idempotency-Key header is required of our client — this is a "buy now"
// click from /app/tarifs or the plans dialog, not a retryable API.
export const runtime = 'nodejs';

import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { verifyCsrf } from '@/lib/server/auth';
import { requireAuth } from '@/lib/server/middleware';
import { prisma } from '@/lib/server/prisma';
import { enforceUserLimit } from '@/lib/server/rate-limit-db-store';
import { getTierAmount, withFailureReason } from '@/lib/server/payments/order-helpers';
import { applyPromo } from '@/lib/server/payments/promo';
import { getPricingTier, type PricingTierId } from '@/lib/pricing-tiers';
import { createLogger } from '@/lib/server/logger';
import {
  chariowCheckout,
  isChariowCertainRefusal,
  isChariowConfigured,
  isCompleteCustomer,
} from '@/lib/server/payments/chariow';
import { paysOnChariow } from '@/lib/payment-methods';
import {
  isMaketouCertainRefusal,
  isMaketouConfigured,
  maketouCheckout,
  splitAccountName,
  type MaketouApiError,
} from '@/lib/server/payments/maketou';
import { internationalPhone, localPhone } from '@/lib/phone-countries';
import { makeRequestContext, withRequestContext } from '@/lib/server/observability/request-context';

const log = createLogger();

const ORDER_EXPIRY_MS = 24 * 60 * 60 * 1000; // 24h — matches the order-expiration cron's PENDING sweep

/** Where Maketou is told to notify each cart (per-cart webhookUrl). */
const DEFAULT_APP_URL = 'https://www.renderpro.app';

const Body = z.object({
  tier: z.enum(['decouverte', 'standard', 'pro']),
  promoCode: z.string().trim().max(40).optional(),
  // Sent by the dialog once the server has answered
  // CUSTOMER_DETAILS_REQUIRED with what the account already knows.
  customer: z
    .object({
      firstName: z.string().trim().min(1).max(50),
      lastName: z.string().trim().min(1).max(50),
      // Optional since Maketou (2026-12-13); an empty string means none.
      phone: z.string().trim().max(30).optional(),
      country: z
        .string()
        .trim()
        .regex(/^[A-Za-z]{2}$/)
        .optional(),
    })
    .optional(),
});

type GivenCustomer = NonNullable<z.infer<typeof Body>['customer']>;

export async function POST(req: NextRequest): Promise<NextResponse> {
  const ctx = makeRequestContext(req.headers);
  return withRequestContext(ctx, async () => {
    const csrfFail = verifyCsrf(req);
    if (csrfFail) return csrfFail;

    const auth = await requireAuth(req.headers.get('authorization'));
    if (auth instanceof NextResponse) return auth;

    const json = await req.json().catch(() => null);
    const parsed = Body.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'VALIDATION_FAILED', issues: parsed.error.issues },
        { status: 400, headers: { 'x-request-id': ctx.requestId } },
      );
    }
    const { tier } = parsed.data;

    // Both the API key and the one « Prix libre » product are needed.
    if (!isMaketouConfigured()) {
      return NextResponse.json(
        { code: 'PAYMENT_PROVIDER_UNCONFIGURED', message: 'Payment provider not configured' },
        { status: 503, headers: { 'x-request-id': ctx.requestId } },
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: auth.user.sub },
      select: { id: true, email: true, name: true, phone: true },
    });
    if (!user) {
      return NextResponse.json(
        { error: 'USER_NOT_FOUND', message: 'User not found' },
        { status: 404, headers: { 'x-request-id': ctx.requestId } },
      );
    }

    return maketouCheckoutResponse(
      req,
      ctx.requestId,
      user,
      tier,
      parsed.data.customer,
      parsed.data.promoCode,
    );
  });
}

/**
 * The Maketou path (2026-12-13). A hosted page: the answer carries
 * `paymentUrl` and no `embedUrl`, which the dialog reads as « go there ».
 * The customer comes back to /paiement/retour?orderId=…&cartId=….
 */
async function maketouCheckoutResponse(
  req: NextRequest,
  requestId: string,
  user: { id: string; email: string; name: string | null; phone: string | null },
  tier: PricingTierId,
  given: GivenCustomer | undefined,
  promoCode: string | undefined,
): Promise<NextResponse> {
  const headers = { 'x-request-id': requestId };
  const country = (given?.country ?? req.headers.get('x-vercel-ip-country') ?? 'TG').toUpperCase();
  const known = splitAccountName(user.name);

  // Asked every time unless the dialog sent them, prefilled from the account.
  if (!given) {
    return NextResponse.json(
      {
        code: 'CUSTOMER_DETAILS_REQUIRED',
        defaults: {
          firstName: known.firstName,
          lastName: known.lastName,
          phone: localPhone(user.phone ?? '', country),
          country,
        },
      },
      { status: 422, headers },
    );
  }

  const limited = await enforceUserLimit('checkout', user.id, {
    max: 20,
    windowMs: 60 * 60 * 1000,
  });
  if (limited) return limited;

  const local = localPhone(given.phone ?? '', country);
  const phone = local ? internationalPhone(local, country) : null;
  const customer = {
    firstName: given.firstName,
    lastName: given.lastName,
    ...(phone ? { phone } : {}),
  };

  // Checked here again, whatever the dialog showed: a refused code stops the
  // checkout rather than silently charge the full price.
  const promo = promoCode ? await applyPromo(prisma, user.id, tier, promoCode) : null;
  if (promo && !promo.ok) {
    return NextResponse.json(
      { code: promo.reason, message: 'Promo code refused' },
      { status: 422, headers },
    );
  }
  const amount = promo ? promo.amount : getTierAmount(tier);
  const metadata = {
    tier,
    ...(promo ? { promoCode: promo.code, fullAmount: promo.fullAmount } : {}),
  };

  if (paysOnChariow(country) && isChariowConfigured()) {
    const chariow = await chariowCheckoutResponse(
      req,
      requestId,
      user,
      tier,
      { firstName: given.firstName, lastName: given.lastName, phone: local, country },
      { amount, metadata, discountCode: promo?.code ?? null },
    );
    if (chariow) return chariow;
  }

  const order = await prisma.order.create({
    data: {
      userId: user.id,
      amount,
      currency: 'XOF',
      status: 'PENDING',
      customerEmail: user.email,
      customerName: `${customer.firstName} ${customer.lastName}`.trim(),
      ...(phone ? { customerPhone: phone } : {}),
      provider: 'maketou',
      metadata,
      expiresAt: new Date(Date.now() + ORDER_EXPIRY_MS),
    },
    select: { id: true },
  });
  // Remember the phone for next time, never overwriting one already set.
  if (!user.phone && phone) {
    await prisma.user.update({ where: { id: user.id }, data: { phone } }).catch(() => undefined);
  }

  const appUrl = (process.env.APP_URL ?? req.nextUrl.origin).replace(/\/+$/, '');
  const webhookBase = (process.env.APP_URL ?? DEFAULT_APP_URL).replace(/\/+$/, '');
  try {
    const result = await maketouCheckout({
      tier,
      amount,
      email: user.email,
      customer,
      orderId: order.id,
      userId: user.id,
      // Maketou appends `cartId` to it.
      redirectUrl: `${appUrl}/paiement/retour?orderId=${order.id}`,
      webhookUrl: `${webhookBase}/api/webhooks/maketou`,
    });
    await prisma.order.update({
      where: { id: order.id },
      data: { providerChargeId: result.cartId, paymentUrl: result.redirectUrl },
    });
    const pricing = getPricingTier(tier);
    return NextResponse.json(
      {
        orderId: order.id,
        sessionId: result.cartId,
        embedUrl: null,
        embedToken: null,
        paymentUrl: result.redirectUrl,
        integrationMode: 'redirect',
        amount,
        currency: 'XOF',
        credits: pricing?.creditsPerMonth ?? null,
      },
      { status: 201, headers },
    );
  } catch (e) {
    log.warn('maketou checkout failed', {
      orderId: order.id,
      err: String(e),
      code: (e as Partial<MaketouApiError>)?.code ?? null,
      requestId,
    });
    // A 4xx (INVALID_PRODUCT, INVALID_API_KEY, VALIDATION_ERROR,
    // CUSTOMER_PRICE_BELOW_MINIMUM) created no cart: fail the order now.
    if (isMaketouCertainRefusal(e)) {
      await prisma.order.update({
        where: { id: order.id },
        data: {
          status: 'FAILED',
          metadata: withFailureReason(
            metadata,
            `maketou:checkout_${(e as MaketouApiError).code ?? (e as MaketouApiError).status}`,
          ),
        },
      });
      return NextResponse.json(
        { code: 'PAYMENT_PROVIDER_ERROR', message: 'Could not start checkout' },
        { status: 502, headers },
      );
    }
    // A timeout, a network error, a 5xx: a cart may exist. Leave the order
    // PENDING (a late webhook can still settle it) and let it expire.
    return NextResponse.json(
      { code: 'PAYMENT_RESULT_UNKNOWN', message: 'Could not confirm the checkout — please retry' },
      { status: 503, headers },
    );
  }
}

/**
 * The Chariow path, for CHARIOW_COUNTRIES only. Returns null when Chariow
 * certainly opened nothing payable: its Order is closed and the caller goes
 * on with Maketou.
 */
async function chariowCheckoutResponse(
  req: NextRequest,
  requestId: string,
  user: { id: string; email: string; phone: string | null },
  tier: PricingTierId,
  customer: { firstName: string; lastName: string; phone: string; country: string },
  price: { amount: number; metadata: Record<string, string | number>; discountCode: string | null },
): Promise<NextResponse | null> {
  if (!isCompleteCustomer(customer)) return null;
  const headers = { 'x-request-id': requestId };
  const { amount, metadata } = price;
  const phone = internationalPhone(customer.phone, customer.country) ?? customer.phone;
  const order = await prisma.order.create({
    data: {
      userId: user.id,
      amount,
      currency: 'XOF',
      status: 'PENDING',
      customerEmail: user.email,
      customerName: `${customer.firstName} ${customer.lastName}`.trim(),
      customerPhone: phone,
      provider: 'chariow',
      metadata,
      expiresAt: new Date(Date.now() + ORDER_EXPIRY_MS),
    },
    select: { id: true },
  });
  if (!user.phone) {
    await prisma.user.update({ where: { id: user.id }, data: { phone } }).catch(() => undefined);
  }
  const giveUp = async (reason: string): Promise<null> => {
    await prisma.order.update({
      where: { id: order.id },
      data: { status: 'FAILED', metadata: withFailureReason(metadata, reason) },
    });
    return null;
  };

  const appUrl = (process.env.APP_URL ?? req.nextUrl.origin).replace(/\/+$/, '');
  const returnUrl = `${appUrl}/paiement/retour?orderId=${order.id}`;
  try {
    const result = await chariowCheckout({
      tier,
      email: user.email,
      customer,
      orderId: order.id,
      redirectUrl: returnUrl,
      ...(price.discountCode ? { discountCode: price.discountCode } : {}),
    });
    if (result.step === 'already_purchased') {
      log.warn('chariow checkout: already_purchased, going to Maketou', {
        orderId: order.id,
        tier,
        requestId,
      });
      return await giveUp('chariow:checkout_already_purchased');
    }
    // `completed` never happens for a paid product; the return page verifies
    // the order either way.
    const paymentUrl = result.step === 'payment' ? result.checkoutUrl : returnUrl;
    await prisma.order.update({
      where: { id: order.id },
      data: { paymentUrl, ...(result.saleId ? { providerChargeId: result.saleId } : {}) },
    });
    return NextResponse.json(
      {
        orderId: order.id,
        sessionId: result.saleId,
        embedUrl: null,
        embedToken: null,
        paymentUrl,
        integrationMode: 'redirect',
        amount,
        currency: 'XOF',
        credits: getPricingTier(tier)?.creditsPerMonth ?? null,
      },
      { status: 201, headers },
    );
  } catch (e) {
    log.warn('chariow checkout failed', {
      orderId: order.id,
      country: customer.country,
      err: String(e),
      requestId,
    });
    if (isChariowCertainRefusal(e)) return await giveUp('chariow:checkout_refused');
    // A timeout, a network error, a 5xx: no page was given to the customer, so
    // nothing can be paid on it. The Order stays PENDING and expires; the
    // customer goes on with Maketou rather than see an error.
    return null;
  }
}
