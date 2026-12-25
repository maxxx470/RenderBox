import { prismaMock } from '@/test-utils/prisma-mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('@/lib/server/rate-limit-db-store', () => ({ enforceUserLimit: vi.fn(async () => null) }));
const getCart = vi.fn();
const credit = vi.fn();
vi.mock('@/lib/server/payments/maketou-shop', () => ({ creditShopCart: credit }));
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

beforeEach(() => vi.resetAllMocks());

describe('POST /api/webhooks/maketou-shop', () => {
  it('settles on the cart Maketou returns, never on what the body claims', async () => {
    const read = { id: CART, status: 'waiting_payment', paymentId: null, meta: {} };
    getCart.mockResolvedValue(read);
    credit.mockResolvedValue('ignored');
    const res = await call(JSON.stringify({ status: 'completed', amount: 36000, cart: CART }));
    expect(res.status).toBe(200);
    expect(credit).toHaveBeenCalledWith(expect.anything(), read);
    expect(prismaMock.webhookLog.upsert).toHaveBeenCalledTimes(1);
  });

  it('ignores a cart of another store and answers no differently', async () => {
    const { MaketouApiError } = await import('@/lib/server/payments/maketou');
    getCart.mockRejectedValue(new MaketouApiError('unknown', 404));
    expect(await (await call(JSON.stringify({ id: CART }))).json()).toEqual({ ok: true });
    expect(credit).not.toHaveBeenCalled();
  });

  it('asks for another delivery when Maketou or the credit failed', async () => {
    getCart.mockRejectedValueOnce(new Error('timeout'));
    expect((await call(JSON.stringify({ id: CART }))).status).toBe(503);
    getCart.mockResolvedValue({ id: CART, status: 'completed', paymentId: 'p', meta: {} });
    credit.mockRejectedValue(new Error('db'));
    expect((await call(JSON.stringify({ id: CART }))).status).toBe(503);
  });

  it('refuses an empty, oversized or unreadable body', async () => {
    for (const body of ['', 'not json', `"${'a'.repeat(21_000)}"`]) {
      expect((await call(body)).status).toBe(400);
    }
    expect(getCart).not.toHaveBeenCalled();
  });
});
