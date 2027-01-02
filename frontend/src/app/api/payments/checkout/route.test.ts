import { prismaMock } from '@/test-utils/prisma-mock';
import { mockNextCookies } from '@/test-utils/mock-cookies';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

mockNextCookies();

vi.mock('@/lib/server/auth', () => ({ verifyCsrf: vi.fn() }));
vi.mock('@/lib/server/middleware', () => ({ requireAuth: vi.fn() }));

import { verifyCsrf } from '@/lib/server/auth';
import { requireAuth } from '@/lib/server/middleware';
import { POST } from './route';

const mockVerifyCsrf = vi.mocked(verifyCsrf);
const mockRequireAuth = vi.mocked(requireAuth);

const authedCtx = { user: { sub: 'user-1', email: 'me@example.com' } };

function makeReq(body: unknown = { tier: 'standard' }): NextRequest {
  return new NextRequest('http://test/api/payments/checkout', {
    method: 'POST',
    headers: { 'x-csrf-token': 'x', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function withUserAndOrder() {
  prismaMock.user.findUnique.mockResolvedValueOnce({
    id: 'user-1',
    email: 'me@example.com',
    name: 'Me',
    phone: null,
  } as never);
  prismaMock.order.create.mockResolvedValueOnce({ id: 'order-1' } as never);
  prismaMock.order.update.mockResolvedValueOnce({} as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockVerifyCsrf.mockReturnValue(null);
  mockRequireAuth.mockResolvedValue(authedCtx);
  vi.stubEnv('MAKETOU_API_KEY', 'mk_live_x');
  vi.stubEnv('MAKETOU_PRODUCT_ID', 'prod-doc-1');
  vi.stubEnv('APP_URL', 'https://www.renderpro.app');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('POST /api/payments/checkout — guards', () => {
  it('503 PAYMENT_PROVIDER_UNCONFIGURED without MAKETOU_API_KEY — no Order is created', async () => {
    vi.stubEnv('MAKETOU_API_KEY', '');
    const res = await POST(makeReq());
    expect(res.status).toBe(503);
    expect(((await res.json()) as { code: string }).code).toBe('PAYMENT_PROVIDER_UNCONFIGURED');
    expect(prismaMock.order.create).not.toHaveBeenCalled();
  });

  it('503 too without the Maketou product id', async () => {
    vi.stubEnv('MAKETOU_PRODUCT_ID', '');
    const res = await POST(makeReq());
    expect(res.status).toBe(503);
    expect(prismaMock.order.create).not.toHaveBeenCalled();
  });

  it('503 without Maketou even with Chariow’s keys: it covers a few countries only', async () => {
    vi.stubEnv('MAKETOU_API_KEY', '');
    vi.stubEnv('CHARIOW_API_KEY', 'sk_live_x');
    vi.stubEnv('CHARIOW_WEBHOOK_SECRET', 'whsec_x');
    const res = await POST(makeReq());
    expect(res.status).toBe(503);
    expect(prismaMock.order.create).not.toHaveBeenCalled();
  });

  it('400 VALIDATION_FAILED for an unknown tier', async () => {
    const res = await POST(makeReq({ tier: 'platine' }));
    expect(res.status).toBe(400);
    expect(prismaMock.order.create).not.toHaveBeenCalled();
  });

  it('refuses without CSRF, before anything is created', async () => {
    mockVerifyCsrf.mockReturnValue(NextResponse.json({ error: 'CSRF' }, { status: 403 }));

    const res = await POST(makeReq());
    expect(res.status).toBe(403);
    expect(prismaMock.order.create).not.toHaveBeenCalled();
  });

  it('404 USER_NOT_FOUND if the authed user row is missing', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce(null as never);
    const res = await POST(makeReq());
    expect(res.status).toBe(404);
    expect(prismaMock.order.create).not.toHaveBeenCalled();
  });
});

describe('POST /api/payments/checkout — Maketou', () => {
  const CUSTOMER = { firstName: 'Ama', lastName: 'Koffi', phone: '90 12 34 56', country: 'TG' };

  function cartReply() {
    return new Response(
      JSON.stringify({
        cart: { id: 'cart-1', status: 'waiting_payment', customerInfo: {} },
        redirectUrl: 'https://checkout.example/py_1',
      }),
      { status: 201 },
    );
  }
  function sentBody(fetchMock: ReturnType<typeof vi.fn>, call = 0): Record<string, unknown> {
    const init = (fetchMock.mock.calls[call] as unknown[])[1] as RequestInit;
    return JSON.parse(String(init.body)) as Record<string, unknown>;
  }

  it('asks for the customer details first, prefilled from the account, without an Order', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: 'user-1',
      email: 'me@example.com',
      name: 'Ama Koffi',
      phone: '+22890123456',
    } as never);
    const req = makeReq({ tier: 'standard' });
    req.headers.set('x-vercel-ip-country', 'TG');
    const res = await POST(req);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      code: 'CUSTOMER_DETAILS_REQUIRED',
      defaults: { firstName: 'Ama', lastName: 'Koffi', phone: '90123456', country: 'TG' },
    });
    expect(prismaMock.order.create).not.toHaveBeenCalled();
  });

  it('still accepts the old `mode` / `method` fields and ignores them', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: 'user-1',
      email: 'me@example.com',
      name: 'Ama Koffi',
      phone: null,
    } as never);
    const res = await POST(makeReq({ tier: 'standard', mode: 'redirect', method: 'card' }));
    expect(res.status).toBe(422);
  });

  it('opens a Maketou cart at the plan price and returns its hosted page', async () => {
    withUserAndOrder();
    prismaMock.user.update.mockResolvedValueOnce({} as never);
    const fetchMock = vi.fn(async () => cartReply());
    vi.stubGlobal('fetch', fetchMock);

    const res = await POST(makeReq({ tier: 'standard', customer: CUSTOMER }));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      orderId: 'order-1',
      sessionId: 'cart-1',
      embedUrl: null,
      paymentUrl: 'https://checkout.example/py_1',
      amount: 15000,
      credits: 1500,
    });
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe(
      'https://api.maketou.net/api/v1/stores/cart/checkout',
    );
    const init = (fetchMock.mock.calls[0] as unknown[])[1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer mk_live_x');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(sentBody(fetchMock)).toEqual({
      productDocumentId: 'prod-doc-1',
      email: 'me@example.com',
      firstName: 'Ama',
      lastName: 'Koffi',
      phone: '+22890123456',
      redirectURL: 'https://www.renderpro.app/paiement/retour?orderId=order-1',
      webhookUrl: 'https://www.renderpro.app/api/webhooks/maketou',
      meta: { orderId: 'order-1', tier: 'standard', userId: 'user-1' },
      // One « Prix libre » product: the price is ours, from pricing-tiers.
      customerPrice: 15000,
    });
    expect(prismaMock.order.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ provider: 'maketou', amount: 15000, currency: 'XOF' }),
      }),
    );
    expect(prismaMock.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { providerChargeId: 'cart-1', paymentUrl: 'https://checkout.example/py_1' },
      }),
    );
  });

  it('sends each plan at its own price: 6 000 / 15 000 / 36 000', async () => {
    for (const [tier, price] of [
      ['decouverte', 6000],
      ['standard', 15000],
      ['pro', 36000],
    ] as const) {
      withUserAndOrder();
      prismaMock.user.update.mockResolvedValueOnce({} as never);
      const fetchMock = vi.fn(async () => cartReply());
      vi.stubGlobal('fetch', fetchMock);
      const res = await POST(makeReq({ tier, customer: CUSTOMER }));
      expect(res.status).toBe(201);
      expect(sentBody(fetchMock).customerPrice).toBe(price);
    }
  });

  it('a promo code takes 20 % off a first purchase, on the cart and on the Order', async () => {
    withUserAndOrder();
    prismaMock.user.update.mockResolvedValueOnce({} as never);
    prismaMock.order.count.mockResolvedValueOnce(0 as never);
    const fetchMock = vi.fn(async () => cartReply());
    vi.stubGlobal('fetch', fetchMock);
    const res = await POST(
      makeReq({ tier: 'decouverte', customer: CUSTOMER, promoCode: ' cyrille20 ' }),
    );
    expect(res.status).toBe(201);
    expect(sentBody(fetchMock).customerPrice).toBe(4800);
    expect(prismaMock.order.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          amount: 4800,
          metadata: { tier: 'decouverte', promoCode: 'CYRILLE20', fullAmount: 6000 },
        }),
      }),
    );
  });

  it('refuses the code to an account that already bought — no Order, no cart', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: 'user-1',
      email: 'me@example.com',
      name: 'Me',
      phone: null,
    } as never);
    prismaMock.order.count.mockResolvedValueOnce(1 as never);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const res = await POST(
      makeReq({ tier: 'standard', customer: CUSTOMER, promoCode: 'CYRILLE20' }),
    );
    expect(res.status).toBe(422);
    expect(((await res.json()) as { code: string }).code).toBe('PROMO_NOT_FIRST_PURCHASE');
    expect(prismaMock.order.create).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses an unknown code rather than charge the full price', async () => {
    for (const promoCode of ['NOPE', 'constructor']) {
      prismaMock.user.findUnique.mockResolvedValueOnce({
        id: 'user-1',
        email: 'me@example.com',
        name: 'Me',
        phone: null,
      } as never);
      const res = await POST(makeReq({ tier: 'standard', customer: CUSTOMER, promoCode }));
      expect(res.status).toBe(422);
      expect(((await res.json()) as { code: string }).code).toBe('PROMO_INVALID');
    }
    expect(prismaMock.order.create).not.toHaveBeenCalled();
  });

  it('the phone is optional: none typed, none sent', async () => {
    withUserAndOrder();
    const fetchMock = vi.fn(async () => cartReply());
    vi.stubGlobal('fetch', fetchMock);
    const res = await POST(
      makeReq({ tier: 'standard', customer: { firstName: 'Ama', lastName: 'Koffi', phone: '' } }),
    );
    expect(res.status).toBe(201);
    expect(sentBody(fetchMock)).not.toHaveProperty('phone');
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it('retries once without the phone when Maketou refuses the payload', async () => {
    withUserAndOrder();
    prismaMock.user.update.mockResolvedValueOnce({} as never);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'VALIDATION_ERROR' }), { status: 422 }),
      )
      .mockResolvedValueOnce(cartReply());
    vi.stubGlobal('fetch', fetchMock);
    const res = await POST(makeReq({ tier: 'standard', customer: CUSTOMER }));
    expect(res.status).toBe(201);
    expect(sentBody(fetchMock, 0)).toHaveProperty('phone');
    expect(sentBody(fetchMock, 1)).not.toHaveProperty('phone');
  });

  it('fails the Order at once on a certain refusal (CUSTOMER_PRICE_BELOW_MINIMUM)', async () => {
    withUserAndOrder();
    prismaMock.user.update.mockResolvedValueOnce({} as never);
    prismaMock.order.update.mockResolvedValueOnce({} as never);
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ code: 'CUSTOMER_PRICE_BELOW_MINIMUM' }), { status: 422 }),
      ),
    );
    const res = await POST(makeReq({ tier: 'standard', customer: CUSTOMER }));
    expect(res.status).toBe(502);
    expect(prismaMock.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          status: 'FAILED',
          metadata: {
            tier: 'standard',
            failureReason: 'maketou:checkout_CUSTOMER_PRICE_BELOW_MINIMUM',
          },
        },
      }),
    );
  });

  it('fails the Order at once on INVALID_PRODUCT (400)', async () => {
    withUserAndOrder();
    prismaMock.user.update.mockResolvedValueOnce({} as never);
    prismaMock.order.update.mockResolvedValueOnce({} as never);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ code: 'INVALID_PRODUCT' }), { status: 400 })),
    );
    const res = await POST(makeReq({ tier: 'pro', customer: CUSTOMER }));
    expect(res.status).toBe(502);
  });

  it('leaves the Order payable when the outcome is unknown, instead of declaring it dead', async () => {
    withUserAndOrder();
    prismaMock.user.update.mockResolvedValueOnce({} as never);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network');
      }),
    );
    const res = await POST(makeReq({ tier: 'standard', customer: CUSTOMER }));
    expect(res.status).toBe(503);
    expect(((await res.json()) as { code: string }).code).toBe('PAYMENT_RESULT_UNKNOWN');
    expect(prismaMock.order.update).not.toHaveBeenCalled();
  });
});

describe('POST /api/payments/checkout — Chariow for the countries Maketou covers badly', () => {
  const MOROCCO = {
    firstName: 'Sara',
    lastName: 'Alami',
    phone: '+212 612 345 678',
    country: 'MA',
  };

  const chariowReply = (data: unknown, status = 200) =>
    new Response(JSON.stringify({ data }), { status });
  const PAYMENT = {
    step: 'payment',
    purchase: { id: 'SALE1', status: 'awaiting_payment' },
    payment: { checkout_url: 'https://checkout.example/cs_1' },
  };
  const maketouReply = () =>
    new Response(
      JSON.stringify({
        cart: { id: 'cart-1', status: 'waiting_payment', customerInfo: {} },
        redirectUrl: 'https://checkout.example/py_1',
      }),
      { status: 201 },
    );
  const urls = (f: ReturnType<typeof vi.fn>) =>
    f.mock.calls.map((c) => new URL(String((c as unknown[])[0])).host);

  beforeEach(() => {
    vi.stubEnv('CHARIOW_API_KEY', 'sk_live_x');
    vi.stubEnv('CHARIOW_WEBHOOK_SECRET', 'whsec_x');
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'me@example.com',
      name: 'Me',
      phone: null,
    } as never);
    prismaMock.user.update.mockResolvedValue({} as never);
    prismaMock.order.create.mockResolvedValue({ id: 'order-1' } as never);
    prismaMock.order.update.mockResolvedValue({} as never);
  });

  it('opens Chariow for every country Maketou covers badly', async () => {
    for (const country of ['MA', 'TD', 'CF', 'MG', 'ET', 'GM', 'GW', 'LS', 'ZA']) {
      prismaMock.order.create.mockClear();
      const f = vi.fn(async () => chariowReply(PAYMENT));
      vi.stubGlobal('fetch', f);
      const res = await POST(
        makeReq({ tier: 'decouverte', customer: { ...MOROCCO, phone: '612345678', country } }),
      );
      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({
        orderId: 'order-1',
        sessionId: 'SALE1',
        paymentUrl: 'https://checkout.example/cs_1',
        amount: 6000,
      });
      expect(urls(f)).toEqual(['api.chariow.com']);
      expect(prismaMock.order.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ provider: 'chariow', amount: 6000, currency: 'XOF' }),
        }),
      );
    }
  });

  it('sends the phone without its dial code, and the order id', async () => {
    const f = vi.fn(async () => chariowReply(PAYMENT));
    vi.stubGlobal('fetch', f);
    await POST(makeReq({ tier: 'pro', customer: MOROCCO }));
    const init = (f.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toMatchObject({
      product_id: 'prd_hhzu7a9q',
      phone: { number: '612345678', country_code: 'MA' },
      redirect_url: 'https://www.renderpro.app/paiement/retour?orderId=order-1',
      custom_metadata: { order_id: 'order-1', tier: 'pro' },
    });
  });

  it('every other country stays on Maketou', async () => {
    for (const country of ['TG', 'CM', 'FR', 'NE']) {
      const f = vi.fn(async () => maketouReply());
      vi.stubGlobal('fetch', f);
      await POST(makeReq({ tier: 'standard', customer: { ...MOROCCO, country } }));
      expect(urls(f)).toEqual(['api.maketou.net']);
    }
  });

  it('a promo code works on Chariow too, at the reduced price', async () => {
    prismaMock.order.count.mockResolvedValueOnce(0 as never);
    const f = vi.fn(async () => chariowReply(PAYMENT));
    vi.stubGlobal('fetch', f);
    const res = await POST(
      makeReq({ tier: 'standard', customer: MOROCCO, promoCode: ' cyrille20 ' }),
    );
    expect(await res.json()).toMatchObject({ amount: 12000, sessionId: 'SALE1' });
    expect(urls(f)).toEqual(['api.chariow.com']);
    const init = (f.mock.calls[0] as unknown[])[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toMatchObject({ discount_code: 'CYRILLE20' });
    expect(prismaMock.order.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          provider: 'chariow',
          amount: 12000,
          metadata: { tier: 'standard', promoCode: 'CYRILLE20', fullAmount: 15000 },
        }),
      }),
    );
  });

  it('a promo code Chariow does not know goes to Maketou, still reduced', async () => {
    prismaMock.order.count.mockResolvedValueOnce(0 as never);
    const f = vi.fn(async (u: unknown) =>
      String(u).includes('chariow') ? chariowReply(null, 404) : maketouReply(),
    );
    vi.stubGlobal('fetch', f);
    await POST(makeReq({ tier: 'decouverte', customer: MOROCCO, promoCode: 'CYRILLE20' }));
    expect(urls(f)).toEqual(['api.chariow.com', 'api.maketou.net']);
    const init = (f.mock.calls[1] as unknown[])[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toMatchObject({ customerPrice: 4800 });
  });

  it('a refused promo code opens no payment page at all', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    const res = await POST(makeReq({ tier: 'standard', customer: MOROCCO, promoCode: 'NOPE' }));
    expect(res.status).toBe(422);
    expect(f).not.toHaveBeenCalled();
    expect(prismaMock.order.create).not.toHaveBeenCalled();
  });

  it('goes to Maketou without Chariow’s keys, or without a phone', async () => {
    const f = vi.fn(async () => maketouReply());
    vi.stubGlobal('fetch', f);
    await POST(makeReq({ tier: 'standard', customer: { ...MOROCCO, phone: '' } }));
    vi.stubEnv('CHARIOW_API_KEY', '');
    await POST(makeReq({ tier: 'standard', customer: MOROCCO }));
    expect(urls(f)).toEqual(['api.maketou.net', 'api.maketou.net']);
  });

  it.each([
    ['a refusal', () => chariowReply(null, 422), true],
    ['a repeat purchase', () => chariowReply({ step: 'already_purchased' }), true],
    ['an outage', () => chariowReply(null, 503), false],
  ])('falls back to Maketou on %s', async (_name, reply, closed) => {
    const f = vi.fn().mockImplementationOnce(async () => reply());
    f.mockImplementation(async () => maketouReply());
    vi.stubGlobal('fetch', f);
    const res = await POST(makeReq({ tier: 'standard', customer: MOROCCO }));
    expect(res.status).toBe(201);
    expect(((await res.json()) as { paymentUrl: string }).paymentUrl).toBe(
      'https://checkout.example/py_1',
    );
    expect(urls(f)).toEqual(['api.chariow.com', 'api.maketou.net']);
    const failed = prismaMock.order.update.mock.calls.filter(
      (c) => (c[0] as { data: { status?: string } }).data.status === 'FAILED',
    );
    expect(failed).toHaveLength(closed ? 1 : 0);
  });
});
