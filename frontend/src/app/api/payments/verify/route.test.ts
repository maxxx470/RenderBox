// GET /api/payments/verify — the return page's way of settling an order.
// It accepts a cart id as well as an orderId, because a provider may redirect
// to the fallback URL set in its own dashboard rather than the one we handed
// it — and then nothing of ours is on the URL.
import { prismaMock } from '@/test-utils/prisma-mock';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

vi.mock('@/lib/server/middleware', () => ({ requireAuth: vi.fn() }));
vi.mock('@/lib/server/payments/chariow', async () => ({
  ...(await vi.importActual<typeof import('@/lib/server/payments/chariow')>(
    '@/lib/server/payments/chariow',
  )),
  reconcileChariowOrder: vi.fn(),
}));
vi.mock('@/lib/server/payments/maketou', async () => ({
  ...(await vi.importActual<typeof import('@/lib/server/payments/maketou')>(
    '@/lib/server/payments/maketou',
  )),
  reconcileMaketouOrder: vi.fn(),
}));

import { requireAuth } from '@/lib/server/middleware';
import {
  ChariowApiError,
  ChariowNotConfiguredError,
  reconcileChariowOrder,
} from '@/lib/server/payments/chariow';
import { MaketouApiError, reconcileMaketouOrder } from '@/lib/server/payments/maketou';
import { GET } from './route';

const mockRequireAuth = vi.mocked(requireAuth);
const mockReconcile = vi.mocked(reconcileChariowOrder);
const mockReconcileMaketou = vi.mocked(reconcileMaketouOrder);
const authedCtx = { user: { sub: 'user-1', email: 'me@example.com' } };

const ORDER = {
  id: 'o1',
  userId: 'user-1',
  status: 'PENDING',
  providerChargeId: 'sal_1',
  provider: 'chariow',
  metadata: { tier: 'standard' },
  amount: 15000,
  currency: 'XOF',
};

function makeReq(query?: string): NextRequest {
  return new NextRequest(
    query ? `http://test/api/payments/verify?${query}` : 'http://test/api/payments/verify',
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockRequireAuth.mockResolvedValue(authedCtx);
});

describe('GET /api/payments/verify', () => {
  it("returns the reconciled status for the caller's own order", async () => {
    prismaMock.order.findFirst.mockResolvedValueOnce(ORDER as never);
    mockReconcile.mockResolvedValueOnce({ changed: true, status: 'PAID' });

    const res = await GET(makeReq('orderId=o1'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'PAID' });
  });

  it('400 when neither an orderId nor a token is given', async () => {
    const res = await GET(makeReq());
    expect(res.status).toBe(400);
    expect(prismaMock.order.findFirst).not.toHaveBeenCalled();
  });

  it("404 when the order doesn't exist or belongs to another user", async () => {
    prismaMock.order.findFirst.mockResolvedValueOnce({
      ...ORDER,
      userId: 'someone-else',
    } as never);
    const res = await GET(makeReq('orderId=o1'));
    expect(res.status).toBe(404);
  });

  it('propagates 401 from requireAuth without a DB hit', async () => {
    mockRequireAuth.mockResolvedValueOnce(
      NextResponse.json({ error: 'Missing token' }, { status: 401 }),
    );
    const res = await GET(makeReq('orderId=o1'));
    expect(res.status).toBe(401);
    expect(prismaMock.order.findFirst).not.toHaveBeenCalled();
  });
});

// A provider that redirects to the URL set in ITS dashboard sends no orderId
// of ours. Without this the customer's own payment could not be found.
describe('finding the order by payment token', () => {
  it('looks the order up by providerChargeId when only a cart id is given', async () => {
    prismaMock.order.findFirst.mockResolvedValueOnce(ORDER as never);
    mockReconcile.mockResolvedValueOnce({ changed: true, status: 'PAID' });

    const res = await GET(makeReq('token=sal_1'));

    expect(res.status).toBe(200);
    const where = prismaMock.order.findFirst.mock.calls[0]?.[0]?.where as Record<string, unknown>;
    expect(where).toEqual({ providerChargeId: 'sal_1' });
  });

  it('still refuses another account’s order found by token', async () => {
    prismaMock.order.findFirst.mockResolvedValueOnce({
      ...ORDER,
      userId: 'someone-else',
    } as never);

    const res = await GET(makeReq('token=sal_1'));

    // The token is not a credential: the order is still checked against the
    // signed-in account, so knowing a token grants nothing.
    expect(res.status).toBe(404);
    expect(mockReconcile).not.toHaveBeenCalled();
  });

  it('prefers the orderId when both are given', async () => {
    prismaMock.order.findFirst.mockResolvedValueOnce(ORDER as never);
    mockReconcile.mockResolvedValueOnce({ changed: false, status: 'PENDING' });

    await GET(makeReq('orderId=o1&token=sal_1'));

    const where = prismaMock.order.findFirst.mock.calls[0]?.[0]?.where as Record<string, unknown>;
    expect(where).toEqual({ id: 'o1' });
  });
});

describe('when Chariow itself is unreachable', () => {
  it('falls back to the last-known local status on a transient ChariowApiError', async () => {
    prismaMock.order.findFirst.mockResolvedValueOnce(ORDER as never);
    mockReconcile.mockRejectedValueOnce(new ChariowApiError('boom', 502));

    const res = await GET(makeReq('orderId=o1'));

    // Never 502 the customer's return page over a provider hiccup: the cron
    // reconciles anyway.
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'PENDING' });
  });

  it('503 when Chariow is not configured', async () => {
    prismaMock.order.findFirst.mockResolvedValueOnce(ORDER as never);
    mockReconcile.mockRejectedValueOnce(new ChariowNotConfiguredError());

    const res = await GET(makeReq('orderId=o1'));

    expect(res.status).toBe(503);
  });

  it('404 for an order from a removed provider — nothing of its can settle any more', async () => {
    for (const provider of ['moneriz', 'saspay']) {
      prismaMock.order.findFirst.mockResolvedValueOnce({ ...ORDER, provider } as never);
      const res = await GET(makeReq('orderId=o1'));
      expect(res.status).toBe(404);
    }
    expect(mockReconcile).not.toHaveBeenCalled();
  });
});

// Maketou is the checkout of every new order since 2026-12-13. It appends
// `cartId` to the return URL; the return page passes it on as `token`.
describe('Maketou orders', () => {
  const MK = { ...ORDER, provider: 'maketou', providerChargeId: 'cart-1' };

  it('re-verifies a Maketou order through the Maketou reconcile, not Chariow’s', async () => {
    prismaMock.order.findFirst.mockResolvedValueOnce(MK as never);
    mockReconcileMaketou.mockResolvedValueOnce({ changed: true, status: 'PAID' });

    const res = await GET(makeReq('orderId=o1'));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'PAID' });
    expect(mockReconcileMaketou).toHaveBeenCalledTimes(1);
    expect(mockReconcile).not.toHaveBeenCalled();
  });

  it('finds the order by the cartId Maketou appends, still checked against the account', async () => {
    prismaMock.order.findFirst.mockResolvedValueOnce(MK as never);
    mockReconcileMaketou.mockResolvedValueOnce({ changed: false, status: 'PENDING' });
    await GET(makeReq('cartId=cart-1'));
    const where = prismaMock.order.findFirst.mock.calls[0]?.[0]?.where as Record<string, unknown>;
    expect(where).toEqual({ providerChargeId: 'cart-1' });

    prismaMock.order.findFirst.mockResolvedValueOnce({ ...MK, userId: 'someone-else' } as never);
    const res = await GET(makeReq('cartId=cart-1'));
    expect(res.status).toBe(404);
    expect(mockReconcileMaketou).toHaveBeenCalledTimes(1);
  });

  it('a Maketou 429 answers the last-known status instead of failing the page', async () => {
    prismaMock.order.findFirst.mockResolvedValueOnce(MK as never);
    mockReconcileMaketou.mockRejectedValueOnce(new MaketouApiError('rate', 429, 'RATE_LIMITED'));
    const res = await GET(makeReq('orderId=o1'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'PENDING' });
  });
});
