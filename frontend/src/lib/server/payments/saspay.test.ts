// SasPay (2026-12-09): the card checkout for the countries without mobile
// money, and for anyone who presses « Payer par carte bancaire ».
import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/server/generation/tier-quota', () => ({ activateTier: vi.fn(async () => {}) }));
vi.mock('./moneriz-reconcile', () => ({ alertAdminsIfStockShort: vi.fn(async () => {}) }));

import {
  decideSaspayStatus,
  isSaspayCertainRefusal,
  isSaspayConfigured,
  reconcileSaspayOrder,
  saspayCheckout,
  saspayCheckoutBody,
  SaspayApiError,
  verifySaspaySignature,
  type SaspaySession,
} from './saspay';
import { activateTier } from '@/lib/server/generation/tier-quota';

const SECRET = 'whsec_saspay_test';

function sign(body: string, ts: string, secret = SECRET): string {
  return createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('isSaspayConfigured', () => {
  it('needs BOTH keys — a checkout whose payment can never be confirmed is not offered', () => {
    vi.stubEnv('SASPAY_SECRET_KEY', 'sk_live_x');
    vi.stubEnv('SASPAY_WEBHOOK_SECRET', '');
    expect(isSaspayConfigured()).toBe(false);
    vi.stubEnv('SASPAY_WEBHOOK_SECRET', SECRET);
    expect(isSaspayConfigured()).toBe(true);
  });
});

describe('verifySaspaySignature', () => {
  const body = '{"event":"transaction.success","data":{"id":"7c1a"}}';
  const now = 1_800_000_000_000;
  const ts = String(now / 1000);

  it('accepts the HMAC of "{timestamp}.{raw body}" inside the 5-minute window', () => {
    vi.stubEnv('SASPAY_WEBHOOK_SECRET', SECRET);
    expect(verifySaspaySignature(body, sign(body, ts), ts, now)).toBe(true);
    expect(verifySaspaySignature(body, sign(body, ts).toUpperCase(), ts, now)).toBe(true);
  });
  it('refuses another body, another secret, a stale or a millisecond timestamp', () => {
    vi.stubEnv('SASPAY_WEBHOOK_SECRET', SECRET);
    expect(verifySaspaySignature(body + ' ', sign(body, ts), ts, now)).toBe(false);
    expect(verifySaspaySignature(body, sign(body, ts, 'other'), ts, now)).toBe(false);
    const old = String(now / 1000 - 301);
    expect(verifySaspaySignature(body, sign(body, old), old, now)).toBe(false);
    const ms = String(now);
    expect(verifySaspaySignature(body, sign(body, ms), ms, now)).toBe(false);
    expect(verifySaspaySignature(body, null, ts, now)).toBe(false);
    expect(verifySaspaySignature(body, 'zz', ts, now)).toBe(false);
  });
  it('refuses everything while no secret is set', () => {
    vi.stubEnv('SASPAY_WEBHOOK_SECRET', '');
    expect(verifySaspaySignature(body, sign(body, ts), ts, now)).toBe(false);
  });
});

describe('saspayCheckout', () => {
  const input = {
    amountXof: 6000,
    orderId: 'ord_1',
    tier: 'decouverte',
    description: 'RenderPro Découverte',
    email: 'a@renderpro.app',
    name: 'Awa Sossou',
    country: 'MM',
    returnUrl: 'https://www.renderpro.app/paiement/retour?orderId=ord_1',
  };

  it('asks for the plan price in XOF as a decimal string, with our order id', () => {
    expect(saspayCheckoutBody(input)).toEqual({
      amount: '6000.00',
      currency: 'XOF',
      description: 'RenderPro Découverte',
      customer_email: 'a@renderpro.app',
      customer_name: 'Awa Sossou',
      country: 'MM',
      return_url: input.returnUrl,
      metadata: { order_id: 'ord_1', tier: 'decouverte' },
    });
    expect(saspayCheckoutBody({ ...input, country: null })).not.toHaveProperty('country');
  });

  it('returns the hosted page and refuses a session for another sum', async () => {
    vi.stubEnv('SASPAY_SECRET_KEY', 'sk_live_x');
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            id: 'c9a1',
            checkout_url: 'https://pay.saspay.me/checkout/k',
            amount: '6000.00',
            status: 'PENDING',
            expires_at: null,
          }),
          { status: 201 },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);
    await expect(saspayCheckout(input)).resolves.toEqual({
      sessionId: 'c9a1',
      checkoutUrl: 'https://pay.saspay.me/checkout/k',
      expiresAt: null,
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.saspay.me/api/v1/checkout-sessions/');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk_live_x');
    await expect(saspayCheckout({ ...input, amountXof: 15000 })).rejects.toThrow(SaspayApiError);
  });

  it('calls a 4xx a certain refusal, a timeout or a 5xx an unknown outcome', () => {
    expect(isSaspayCertainRefusal(new SaspayApiError('x', 403, 'api_key_scope_forbidden'))).toBe(
      true,
    );
    expect(isSaspayCertainRefusal(new SaspayApiError('x', 502))).toBe(false);
    expect(isSaspayCertainRefusal(new Error('timeout'))).toBe(false);
  });
});

describe('decideSaspayStatus', () => {
  const order = { amount: 6000, currency: 'XOF' };
  const base: SaspaySession = {
    id: 's',
    status: 'PENDING',
    amount: 6000,
    currency: 'XOF',
    transactionId: null,
    transactionStatus: null,
    fee: null,
  };
  it('pays on PAID or a SUCCESS transaction, never on a pending or failed attempt', () => {
    expect(decideSaspayStatus({ ...base, status: 'PAID' }, order).status).toBe('PAID');
    expect(decideSaspayStatus({ ...base, transactionStatus: 'SUCCESS' }, order).status).toBe(
      'PAID',
    );
    expect(decideSaspayStatus(base, order).status).toBeNull();
    // A failed card attempt can be retried on the same page.
    expect(decideSaspayStatus({ ...base, transactionStatus: 'FAILED' }, order).status).toBeNull();
    expect(decideSaspayStatus({ ...base, status: 'EXPIRED' }, order).status).toBe('EXPIRED');
    expect(decideSaspayStatus({ ...base, status: 'CANCELLED' }, order).status).toBe('FAILED');
  });
  it('refuses a session cheaper than the order or in another currency', () => {
    expect(decideSaspayStatus({ ...base, status: 'PAID', amount: 5000 }, order)).toEqual({
      status: null,
      blocked: 'amount_mismatch',
    });
    expect(decideSaspayStatus({ ...base, status: 'PAID', currency: 'USD' }, order)).toEqual({
      status: null,
      blocked: 'currency_mismatch',
    });
  });
});

describe('reconcileSaspayOrder', () => {
  const row = {
    id: 'ord_1',
    status: 'PENDING' as const,
    providerChargeId: 'c9a1',
    userId: 'u1',
    metadata: { tier: 'decouverte' },
    amount: 6000,
    currency: 'XOF',
  };
  function stubSaspay(status: Record<string, unknown>, verify?: Record<string, unknown>) {
    vi.stubEnv('SASPAY_SECRET_KEY', 'sk_live_x');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const body = url.endsWith('/status/')
          ? status
          : url.includes('/verify/')
            ? (verify ?? {})
            : { id: 'c9a1', amount: '6000.00', currency: 'XOF', status: status.status };
        return new Response(JSON.stringify(body), { status: 200 });
      }),
    );
  }

  it('credits once, with SasPay’s own cut as the commission', async () => {
    stubSaspay(
      { status: 'PAID', transaction_id: 't1', transaction_status: 'SUCCESS' },
      { requested_amount: '6000.00', net_amount: '5790.00' },
    );
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const prisma = { order: { updateMany } } as never;
    await expect(reconcileSaspayOrder(prisma, row)).resolves.toEqual({
      changed: true,
      status: 'PAID',
    });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'ord_1', status: { in: ['PENDING', 'EXPIRED', 'FAILED'] } },
      data: expect.objectContaining({ status: 'PAID', commissionAmount: 210, netAmount: 5790 }),
    });
    expect(activateTier).toHaveBeenCalledWith(prisma, 'u1', 'decouverte');
  });

  it('does not credit when another caller already settled the row', async () => {
    stubSaspay({ status: 'PAID', transaction_id: 't1', transaction_status: 'SUCCESS' });
    const prisma = { order: { updateMany: vi.fn(async () => ({ count: 0 })) } } as never;
    await expect(reconcileSaspayOrder(prisma, row)).resolves.toEqual({
      changed: false,
      status: 'PENDING',
    });
    expect(activateTier).not.toHaveBeenCalled();
  });

  it('leaves a paid order alone without asking SasPay', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const prisma = { order: { updateMany: vi.fn() } } as never;
    await reconcileSaspayOrder(prisma, { ...row, status: 'PAID' as never });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
