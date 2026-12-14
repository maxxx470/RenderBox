import { prismaMock } from '@/test-utils/prisma-mock';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextRequest } from 'next/server';

vi.mock('@/lib/server/payments/maketou-webhook', () => ({ verifyMaketouSignature: vi.fn() }));
vi.mock('@/lib/server/payments/maketou', () => ({
  isMaketouApiConfigured: vi.fn(() => true),
  reconcileMaketouOrder: vi.fn(),
}));

import { verifyMaketouSignature } from '@/lib/server/payments/maketou-webhook';
import { isMaketouApiConfigured, reconcileMaketouOrder } from '@/lib/server/payments/maketou';
import { POST } from './route';

const mockVerify = vi.mocked(verifyMaketouSignature);
const mockReconcile = vi.mocked(reconcileMaketouOrder);
const mockConfigured = vi.mocked(isMaketouApiConfigured);

const ORDER = {
  id: 'order-1',
  status: 'PENDING',
  providerChargeId: 'cart-1',
  userId: 'user-1',
  metadata: { tier: 'standard' },
};

function makeReq(
  body: unknown = { id: 'cart-1', status: 'completed', meta: { orderId: 'order-1' } },
): NextRequest {
  return new NextRequest('http://test/api/webhooks/maketou', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-cart-signature': 't=1,v1=x' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockVerify.mockResolvedValue(true);
  mockConfigured.mockReturnValue(true);
});

describe('POST /api/webhooks/maketou', () => {
  it('declares the nodejs runtime and reads the raw text before parsing', () => {
    const src = readFileSync(join(__dirname, 'route.ts'), 'utf8');
    expect(src).toMatch(/export const runtime = 'nodejs'/);
    expect(src).toMatch(/req\.text\(\)/);
    expect(src).not.toMatch(/req\.json\(\)/);
  });

  it('verifies the signature over the PARSED body, then re-reads the cart', async () => {
    prismaMock.order.findFirst.mockResolvedValueOnce(ORDER as never);
    mockReconcile.mockResolvedValueOnce({ changed: true, status: 'PAID' });
    const res = await POST(makeReq());
    expect(res.status).toBe(200);
    expect(mockVerify).toHaveBeenCalledWith(
      { id: 'cart-1', status: 'completed', meta: { orderId: 'order-1' } },
      't=1,v1=x',
    );
    expect(mockReconcile).toHaveBeenCalledWith(expect.anything(), ORDER);
    expect(prismaMock.order.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          provider: 'maketou',
          OR: [{ providerChargeId: 'cart-1' }, { id: 'order-1' }],
        },
      }),
    );
  });

  it('refuses a bad signature with 401 and touches nothing', async () => {
    mockVerify.mockResolvedValue(false);
    const res = await POST(makeReq());
    expect(res.status).toBe(401);
    expect(prismaMock.order.findFirst).not.toHaveBeenCalled();
    expect(mockReconcile).not.toHaveBeenCalled();
  });

  it('acknowledges an unknown cart with 200 so Maketou stops retrying', async () => {
    prismaMock.order.findFirst.mockResolvedValueOnce(null);
    const res = await POST(makeReq());
    expect(res.status).toBe(200);
    expect(mockReconcile).not.toHaveBeenCalled();
  });

  it('ignores a cart whose meta points at an order holding another cart', async () => {
    prismaMock.order.findFirst.mockResolvedValueOnce({
      ...ORDER,
      providerChargeId: 'cart-OTHER',
    } as never);
    const res = await POST(makeReq());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ignored: 'cart_mismatch' });
    expect(mockReconcile).not.toHaveBeenCalled();
  });

  it('learns the cart id when the checkout could not store it', async () => {
    prismaMock.order.findFirst.mockResolvedValueOnce({ ...ORDER, providerChargeId: null } as never);
    prismaMock.order.update.mockResolvedValueOnce({} as never);
    mockReconcile.mockResolvedValueOnce({ changed: false, status: 'PENDING' });
    await POST(makeReq());
    expect(prismaMock.order.update).toHaveBeenCalledWith({
      where: { id: 'order-1' },
      data: { providerChargeId: 'cart-1' },
    });
    expect(mockReconcile).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ providerChargeId: 'cart-1' }),
    );
  });

  it('answers 503 when the API check fails, so Maketou retries', async () => {
    prismaMock.order.findFirst.mockResolvedValueOnce(ORDER as never);
    mockReconcile.mockRejectedValueOnce(new Error('maketou down'));
    const res = await POST(makeReq());
    expect(res.status).toBe(503);
  });

  it('answers 503 without the API key: nothing can be re-read', async () => {
    mockConfigured.mockReturnValue(false);
    const res = await POST(makeReq());
    expect(res.status).toBe(503);
    expect(prismaMock.order.findFirst).not.toHaveBeenCalled();
  });

  it('refuses a body that is not a JSON object', async () => {
    expect((await POST(makeReq([1, 2]))).status).toBe(400);
    expect((await POST(makeReq('{not json'))).status).toBe(400);
    expect(mockVerify).not.toHaveBeenCalled();
  });
});
