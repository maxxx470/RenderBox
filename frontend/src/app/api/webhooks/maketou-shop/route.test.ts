import { prismaMock } from '@/test-utils/prisma-mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/server/rate-limit-db-store', () => ({ enforceUserLimit: vi.fn(async () => null) }));
const getCart = vi.fn();
vi.mock('@/lib/server/payments/maketou', async () => ({
  ...(await vi.importActual<typeof import('@/lib/server/payments/maketou')>(
    '@/lib/server/payments/maketou',
  )),
  isMaketouApiConfigured: () => true,
  maketouGetCart: getCart,
}));

const CART = 'b4094fbd-eb85-45fd-8ac7-08bb781be19e';
const call = async (body: string) => {
  const { POST } = await import('./route');
  return POST(new NextRequest('http://t/api/webhooks/maketou-shop', { method: 'POST', body }));
};

beforeEach(() => vi.clearAllMocks());

describe('POST /api/webhooks/maketou-shop', () => {
  it('records a pulse and credits nobody, whatever the cart says', async () => {
    getCart.mockResolvedValue({ id: CART, status: 'completed', paymentId: 'p', meta: {} });
    const res = await call(JSON.stringify({ event: 'SUCCESSFUL_SALE', cart: { id: CART } }));
    expect(await res.json()).toEqual({ ok: true });
    expect(prismaMock.webhookLog.upsert).toHaveBeenCalledTimes(1);
    expect(prismaMock.user.update).not.toHaveBeenCalled();
    expect(prismaMock.order.create).not.toHaveBeenCalled();
  });

  it('answers the same when the cart cannot be read', async () => {
    getCart.mockRejectedValue(new Error('down'));
    expect(await (await call(JSON.stringify({ id: CART }))).json()).toEqual({ ok: true });
  });

  it('refuses an empty, oversized or unreadable body', async () => {
    for (const body of ['', 'not json', `"${'a'.repeat(21_000)}"`]) {
      expect((await call(body)).status).toBe(400);
    }
    expect(prismaMock.webhookLog.upsert).not.toHaveBeenCalled();
  });
});
