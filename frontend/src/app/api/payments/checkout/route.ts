// POST /api/payments/checkout — body { tier: "decouverte"|"standard"|"pro" }.
// Creates a PENDING Order for that tier's fixed XOF amount and opens a
// Chariow checkout for it — RenderPro's only payment provider since the
// SasPay and Moneriz code was deleted (2026-12-13).
//
// Chariow needs a first name, a last name and a phone, so the first call
// answers 422 CUSTOMER_DETAILS_REQUIRED with what the account knows; the
// dialog collects them and calls again, then redirects to Chariow's hosted
// page (`paymentUrl`, no `embedUrl`).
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
import { getTierAmount } from '@/lib/server/payments/order-helpers';
import { getPricingTier, type PricingTierId } from '@/lib/pricing-tiers';
import { createLogger } from '@/lib/server/logger';
import {
  chariowCheckout,
  digitsOnly,
  isChariowCertainRefusal,
  isChariowConfigured,
  isCompleteCustomer,
  splitName,
  type ChariowCustomer,
} from '@/lib/server/payments/chariow';
import { makeRequestContext, withRequestContext } from '@/lib/server/observability/request-context';

const log = createLogger();

const ORDER_EXPIRY_MS = 24 * 60 * 60 * 1000; // 24h — matches the order-expiration cron's PENDING sweep

const Body = z.object({
  tier: z.enum(['decouverte', 'standard', 'pro']),
  // Chariow (2026-11-28) requires a first name, a last name and a phone.
  // The dialog sends them once the server has answered
  // CUSTOMER_DETAILS_REQUIRED with what the account already knows.
  customer: z
    .object({
      firstName: z.string().trim().min(1).max(50),
      lastName: z.string().trim().min(1).max(50),
      phone: z.string().trim().min(6).max(30),
      country: z
        .string()
        .trim()
        .regex(/^[A-Za-z]{2}$/),
    })
    .optional(),
});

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

    if (!isChariowConfigured()) {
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

    return chariowCheckoutResponse(req, ctx.requestId, user, tier, parsed.data.customer);
  });
}

/**
 * The Chariow path (2026-11-28). Chariow's checkout is a hosted page: the
 * answer carries `paymentUrl` and no `embedUrl`, which the dialog already
 * reads as « go there ». The customer comes back to /paiement/retour.
 */
async function chariowCheckoutResponse(
  req: NextRequest,
  requestId: string,
  user: { id: string; email: string; name: string | null; phone: string | null },
  tier: PricingTierId,
  given: ChariowCustomer | undefined,
): Promise<NextResponse> {
  const headers = { 'x-request-id': requestId };
  const country = (given?.country ?? req.headers.get('x-vercel-ip-country') ?? 'TG').toUpperCase();
  const known = splitName(user.name);
  const customer: Partial<ChariowCustomer> = given
    ? { ...given, country, phone: digitsOnly(given.phone) }
    : { ...known, phone: digitsOnly(user.phone), country };

  // Asked every time unless the dialog sent them: a phone saved months ago
  // may not be the one that will pay, and the operator prompt goes to it.
  if (!given || !isCompleteCustomer(customer)) {
    return NextResponse.json(
      {
        code: 'CUSTOMER_DETAILS_REQUIRED',
        defaults: {
          firstName: customer.firstName ?? known.firstName,
          lastName: customer.lastName ?? known.lastName,
          phone: customer.phone ?? '',
          country,
        },
      },
      { status: 422, headers },
    );
  }

  const amount = getTierAmount(tier);
  const order = await prisma.order.create({
    data: {
      userId: user.id,
      amount,
      currency: 'XOF',
      status: 'PENDING',
      customerEmail: user.email,
      customerName: `${customer.firstName} ${customer.lastName}`.trim(),
      customerPhone: customer.phone,
      provider: 'chariow',
      metadata: { tier },
      expiresAt: new Date(Date.now() + ORDER_EXPIRY_MS),
    },
    select: { id: true },
  });
  // Remember the phone for next time, never overwriting one already set.
  if (!user.phone) {
    await prisma.user
      .update({ where: { id: user.id }, data: { phone: customer.phone } })
      .catch(() => undefined);
  }

  const appUrl = (process.env.APP_URL ?? req.nextUrl.origin).replace(/\/+$/, '');
  try {
    const result = await chariowCheckout({
      tier,
      email: user.email,
      customer,
      orderId: order.id,
      redirectUrl: `${appUrl}/paiement/retour?orderId=${order.id}`,
    });
    if (result.step === 'already_purchased') {
      log.warn('chariow checkout: already_purchased', { orderId: order.id, tier, requestId });
      await prisma.order.update({ where: { id: order.id }, data: { status: 'FAILED' } });
      return NextResponse.json(
        { code: 'ALREADY_PURCHASED', message: 'Chariow refused a repeat purchase' },
        { status: 409, headers },
      );
    }
    await prisma.order.update({
      where: { id: order.id },
      data: {
        ...(result.saleId ? { providerChargeId: result.saleId } : {}),
        ...(result.step === 'payment' ? { paymentUrl: result.checkoutUrl } : {}),
      },
    });
    const pricing = getPricingTier(tier);
    return NextResponse.json(
      {
        orderId: order.id,
        sessionId: result.saleId,
        embedUrl: null,
        embedToken: null,
        // `completed` never happens for a paid product; the return page
        // verifies the order either way.
        paymentUrl:
          result.step === 'payment'
            ? result.checkoutUrl
            : `${appUrl}/paiement/retour?orderId=${order.id}`,
        integrationMode: 'redirect',
        amount,
        currency: 'XOF',
        credits: pricing?.creditsPerMonth ?? null,
      },
      { status: 201, headers },
    );
  } catch (e) {
    log.warn('chariow checkout failed', { orderId: order.id, err: String(e), requestId });
    if (isChariowCertainRefusal(e)) {
      await prisma.order.update({ where: { id: order.id }, data: { status: 'FAILED' } });
      return NextResponse.json(
        { code: 'PAYMENT_PROVIDER_ERROR', message: 'Could not start checkout' },
        { status: 502, headers },
      );
    }
    return NextResponse.json(
      { code: 'PAYMENT_RESULT_UNKNOWN', message: 'Could not confirm the checkout — please retry' },
      { status: 503, headers },
    );
  }
}
