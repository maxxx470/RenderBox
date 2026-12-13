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
  vi.stubEnv('CHARIOW_API_KEY', 'sk_live_x');
  vi.stubEnv('CHARIOW_WEBHOOK_SECRET', 'whsec_x');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('POST /api/payments/checkout — guards', () => {
  it('503 PAYMENT_PROVIDER_UNCONFIGURED without the Chariow keys — no Order is created', async () => {
    vi.stubEnv('CHARIOW_WEBHOOK_SECRET', '');
    const res = await POST(makeReq());
    expect(res.status).toBe(503);
    expect(((await res.json()) as { code: string }).code).toBe('PAYMENT_PROVIDER_UNCONFIGURED');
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

describe('POST /api/payments/checkout — Chariow', () => {
  const CUSTOMER = { firstName: 'Ama', lastName: 'Koffi', phone: '90 12 34 56', country: 'TG' };

  it('sends every country to Chariow, a card-only one (Myanmar) included', async () => {
    for (const country of ['TG', 'MM']) {
      prismaMock.user.findUnique.mockResolvedValueOnce({
        id: 'user-1',
        email: 'me@example.com',
        name: 'Ama Koffi',
        phone: null,
      } as never);
      const req = makeReq({ tier: 'standard' });
      req.headers.set('x-vercel-ip-country', country);
      const res = await POST(req);
      expect(res.status).toBe(422);
      expect(((await res.json()) as { defaults: { country: string } }).defaults.country).toBe(
        country,
      );
    }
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
    expect(await res.json()).not.toHaveProperty('cardAvailable');
  });

  it('asks for the customer details first, prefilled from the account, without an Order', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: 'user-1',
      email: 'me@example.com',
      name: 'Ama Koffi',
      phone: '+22890123456',
    } as never);
    const res = await POST(makeReq({ tier: 'standard' }));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      code: 'CUSTOMER_DETAILS_REQUIRED',
      defaults: { firstName: 'Ama', lastName: 'Koffi', phone: '22890123456' },
    });
    expect(prismaMock.order.create).not.toHaveBeenCalled();
  });

  it('opens Chariow for the plan product and returns its hosted page', async () => {
    withUserAndOrder();
    prismaMock.user.update.mockResolvedValueOnce({} as never);
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: {
              step: 'payment',
              purchase: { id: 'sal_1', status: 'awaiting_payment' },
              payment: { checkout_url: 'https://pay.chariow.com/c/1' },
            },
          }),
          { status: 200 },
        ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const res = await POST(makeReq({ tier: 'standard', customer: CUSTOMER }));
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      orderId: 'order-1',
      embedUrl: null,
      paymentUrl: 'https://pay.chariow.com/c/1',
    });
    const sent = JSON.parse(
      String(
        (fetchMock.mock.calls[0] as unknown[])[1] &&
          ((fetchMock.mock.calls[0] as unknown[])[1] as RequestInit).body,
      ),
    );
    expect(sent).toMatchObject({
      product_id: 'prd_qlo7a0kw',
      first_name: 'Ama',
      last_name: 'Koffi',
      phone: { number: '90123456', country_code: 'TG' },
      custom_metadata: { order_id: 'order-1', tier: 'standard' },
    });
    expect(sent.redirect_url).toContain('/paiement/retour?orderId=order-1');
    expect(prismaMock.order.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ provider: 'chariow' }) }),
    );
    expect(prismaMock.order.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ providerChargeId: 'sal_1' }),
      }),
    );
  });

  it('fails the Order at once when Chariow refuses (4xx)', async () => {
    withUserAndOrder();
    prismaMock.user.update.mockResolvedValueOnce({} as never);
    prismaMock.order.update.mockResolvedValueOnce({} as never);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ message: 'bad phone' }), { status: 422 })),
    );
    const res = await POST(makeReq({ tier: 'standard', customer: CUSTOMER }));
    expect(res.status).toBe(502);
    expect(prismaMock.order.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'FAILED' } }),
    );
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

  it('answers 409 and fails the Order on already_purchased', async () => {
    withUserAndOrder();
    prismaMock.user.update.mockResolvedValueOnce({} as never);
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ data: { step: 'already_purchased' } }), { status: 200 }),
      ),
    );
    const res = await POST(makeReq({ tier: 'standard', customer: CUSTOMER }));
    expect(res.status).toBe(409);
    expect(prismaMock.order.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'FAILED' } }),
    );
  });
});
