import { prismaMock } from '@/test-utils/prisma-mock';
import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/server/generation/tier-quota', () => ({ activateTier: vi.fn() }));
vi.mock('@/lib/server/notifications', () => ({ createNotification: vi.fn() }));
vi.mock('./order-helpers', () => ({ alertAdminsIfStockShort: vi.fn() }));

import { activateTier } from '@/lib/server/generation/tier-quota';
import { createNotification } from '@/lib/server/notifications';
import { creditShopCart } from './maketou-shop';
import { parseMaketouCart, type MaketouCart } from './maketou';

const cart = (over: Partial<MaketouCart> = {}): MaketouCart => ({
  id: 'cart-9',
  status: 'completed',
  paymentId: 'pay-9',
  email: 'ama@b.c',
  meta: {},
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.$transaction.mockImplementation(((cb: (tx: unknown) => unknown) =>
    cb(prismaMock)) as never);
  prismaMock.order.findUnique.mockResolvedValue(null);
  prismaMock.order.count.mockResolvedValue(0);
  prismaMock.user.findFirst.mockResolvedValue({ id: 'u1', name: 'Ama', email: 'Ama@b.c' } as never);
  prismaMock.user.findMany.mockResolvedValue([{ id: 'admin' }] as never);
  prismaMock.order.create.mockResolvedValue({ id: 'ord-9' } as never);
});

describe('creditShopCart', () => {
  it('gives Découverte to the account of the buyer, records the sale, tells the owner', async () => {
    expect(await creditShopCart(prismaMock as never, cart())).toBe('credited');
    expect(activateTier).toHaveBeenCalledWith(prismaMock, 'u1', 'decouverte');
    const data = prismaMock.order.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({ status: 'PAID', providerChargeId: 'cart-9', userId: 'u1' });
    expect(createNotification).toHaveBeenCalledTimes(1);
  });

  it('never touches a cart that is not paid, or that our own checkout opened', async () => {
    for (const c of [
      cart({ status: 'waiting_payment' }),
      cart({ status: 'payment_failed' }),
      cart({ status: null }),
      cart({ meta: { orderId: 'ord_1' } }),
    ]) {
      expect(await creditShopCart(prismaMock as never, c)).toBe('ignored');
    }
    expect(activateTier).not.toHaveBeenCalled();
  });

  it('credits a sale once, even when two deliveries race', async () => {
    prismaMock.order.findUnique.mockResolvedValueOnce({ id: 'ord-9' } as never);
    expect(await creditShopCart(prismaMock as never, cart())).toBe('already_done');
    prismaMock.order.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }),
    );
    expect(await creditShopCart(prismaMock as never, cart())).toBe('already_done');
    expect(activateTier).not.toHaveBeenCalled();
  });

  it('gives the reduced price once: a second purchase waits for the owner', async () => {
    prismaMock.order.count.mockResolvedValue(1);
    expect(await creditShopCart(prismaMock as never, cart())).toBe('to_check');
    expect(activateTier).not.toHaveBeenCalled();
    expect(prismaMock.order.create).not.toHaveBeenCalled();
    expect(createNotification).toHaveBeenCalledTimes(1);
  });

  it('gives nothing without a matching account, and tells the owner', async () => {
    prismaMock.user.findFirst.mockResolvedValue(null);
    expect(await creditShopCart(prismaMock as never, cart())).toBe('no_account');
    expect(await creditShopCart(prismaMock as never, cart({ email: null }))).toBe('no_account');
    expect(activateTier).not.toHaveBeenCalled();
    expect(createNotification).toHaveBeenCalledTimes(2);
  });

  it('keeps the credits when the alert fails', async () => {
    vi.mocked(createNotification).mockRejectedValueOnce(new Error('down'));
    expect(await creditShopCart(prismaMock as never, cart())).toBe('credited');
  });
});

it('reads the buyer e-mail from the cart, lower case', () => {
  const read = parseMaketouCart({ id: 'c', customerInfo: { email: ' Ama@B.C ' } });
  expect(read?.email).toBe('ama@b.c');
  expect(parseMaketouCart({ id: 'c' })?.email).toBeNull();
});
