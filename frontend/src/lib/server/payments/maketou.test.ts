import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/server/generation/tier-quota', () => ({ activateTier: vi.fn() }));
vi.mock('./order-helpers', async () => ({
  ...(await vi.importActual<typeof import('./order-helpers')>('./order-helpers')),
  alertAdminsIfStockShort: vi.fn(async () => {}),
}));

import {
  decideMaketouStatus,
  isMaketouApiConfigured,
  isMaketouCertainRefusal,
  isMaketouConfigured,
  MaketouApiError,
  maketouCheckoutBody,
  maketouGetCart,
  parseMaketouCart,
  reconcileMaketouOrder,
  splitAccountName,
  type MaketouCart,
} from './maketou';
import { activateTier } from '@/lib/server/generation/tier-quota';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const cart = (over: Partial<MaketouCart> = {}): MaketouCart => ({
  id: 'cart-1',
  status: 'completed',
  paymentId: 'pay-1',
  meta: { orderId: 'ord_1', tier: 'decouverte', userId: 'u1' },
  ...over,
});

/** A client whose transaction runs on itself. */
const db = (updateMany: unknown) => {
  const client = {
    order: { updateMany },
    $transaction: (cb: (tx: unknown) => unknown) => cb(client),
  };
  return client as never;
};

describe('configuration', () => {
  it('a new checkout needs both the API key and the product; a re-read only the key', () => {
    vi.stubEnv('MAKETOU_API_KEY', '');
    vi.stubEnv('MAKETOU_PRODUCT_ID', '');
    expect(isMaketouConfigured()).toBe(false);
    expect(isMaketouApiConfigured()).toBe(false);
    vi.stubEnv('MAKETOU_API_KEY', 'k');
    expect(isMaketouApiConfigured()).toBe(true);
    expect(isMaketouConfigured()).toBe(false);
    vi.stubEnv('MAKETOU_PRODUCT_ID', 'p');
    expect(isMaketouConfigured()).toBe(true);
  });
});

describe('maketouCheckoutBody', () => {
  it('carries the plan price as customerPrice, our meta, and no phone when none was given', () => {
    const body = maketouCheckoutBody(
      {
        tier: 'pro',
        email: 'a@b.c',
        customer: { firstName: ' Ama ', lastName: 'Koffi' },
        orderId: 'ord_1',
        userId: 'u1',
        redirectUrl: 'https://x/paiement/retour?orderId=ord_1',
        webhookUrl: 'https://x/api/webhooks/maketou',
      },
      'prod-1',
    );
    expect(body).toEqual({
      productDocumentId: 'prod-1',
      email: 'a@b.c',
      firstName: 'Ama',
      lastName: 'Koffi',
      redirectURL: 'https://x/paiement/retour?orderId=ord_1',
      webhookUrl: 'https://x/api/webhooks/maketou',
      meta: { orderId: 'ord_1', tier: 'pro', userId: 'u1' },
      customerPrice: 36000,
    });
  });

  it('splits an account name', () => {
    expect(splitAccountName('Ama Kossi Koffi')).toEqual({
      firstName: 'Ama',
      lastName: 'Kossi Koffi',
    });
    expect(splitAccountName(null)).toEqual({ firstName: '', lastName: '' });
  });
});

describe('isMaketouCertainRefusal', () => {
  it('a 4xx created no cart; anything else proves nothing', () => {
    expect(isMaketouCertainRefusal(new MaketouApiError('x', 422, 'VALIDATION_ERROR'))).toBe(true);
    expect(isMaketouCertainRefusal(new MaketouApiError('x', 400, 'INVALID_PRODUCT'))).toBe(true);
    expect(isMaketouCertainRefusal(new MaketouApiError('x', 502))).toBe(false);
    expect(isMaketouCertainRefusal(new Error('network'))).toBe(false);
  });
});

describe('parseMaketouCart', () => {
  it('reads the documented shape', () => {
    expect(
      parseMaketouCart({
        id: 'fd2d',
        createdAt: '2025-11-28T14:27:00.805Z',
        updatedAt: '2025-11-28T14:29:12.341Z',
        paymentId: '4d72',
        status: 'completed',
        customerInfo: { lang: 'fr-FR' },
        meta: { orderId: 'o1' },
      }),
    ).toEqual({
      id: 'fd2d',
      status: 'completed',
      paymentId: '4d72',
      email: null,
      meta: { orderId: 'o1' },
    });
  });

  it('an unknown status reads as null (waits), a missing id as unreadable', () => {
    expect(parseMaketouCart({ id: 'c', status: 'paid' })?.status).toBeNull();
    expect(parseMaketouCart({ status: 'completed' })).toBeNull();
  });
});

describe('maketouGetCart', () => {
  it('calls the documented endpoint with the key and a timeout', async () => {
    vi.stubEnv('MAKETOU_API_KEY', 'k');
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ id: 'cart-1', status: 'waiting_payment' })),
    );
    vi.stubGlobal('fetch', fetchMock);
    expect((await maketouGetCart('cart-1')).status).toBe('waiting_payment');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.maketou.net/api/v1/stores/cart/cart-1');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer k');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('a 429 is an API error carrying RATE_LIMITED', async () => {
    vi.stubEnv('MAKETOU_API_KEY', 'k');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ code: 'RATE_LIMITED' }), { status: 429 })),
    );
    await expect(maketouGetCart('cart-1')).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
    });
  });
});

describe('decideMaketouStatus', () => {
  const order = { id: 'ord_1' };

  it('only `completed` pays, and only for the order it names', () => {
    expect(decideMaketouStatus(cart(), order)).toEqual({ status: 'PAID' });
    expect(decideMaketouStatus(cart({ meta: { orderId: 'other' } }), order)).toEqual({
      status: null,
      blocked: 'order_mismatch',
    });
    expect(decideMaketouStatus(cart({ meta: {} }), order)).toEqual({
      status: null,
      blocked: 'order_mismatch',
    });
  });

  it('maps payment_failed and abandoned, waits on waiting_payment and unknowns', () => {
    expect(decideMaketouStatus(cart({ status: 'payment_failed' }), order).status).toBe('FAILED');
    expect(decideMaketouStatus(cart({ status: 'abandoned' }), order).status).toBe('EXPIRED');
    expect(decideMaketouStatus(cart({ status: 'waiting_payment' }), order).status).toBeNull();
    expect(decideMaketouStatus(cart({ status: null }), order).status).toBeNull();
  });
});

describe('reconcileMaketouOrder', () => {
  function stubCart(body: unknown) {
    vi.stubEnv('MAKETOU_API_KEY', 'k');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })),
    );
  }
  const row = {
    id: 'ord_1',
    status: 'PENDING' as const,
    providerChargeId: 'cart-1',
    userId: 'u1',
    metadata: { tier: 'decouverte' },
  };
  const completed = {
    id: 'cart-1',
    status: 'completed',
    // The cart's tier is deliberately another plan: the plan must come
    // from OUR order row, never from the cart.
    meta: { orderId: 'ord_1', tier: 'pro', userId: 'u1' },
  };

  it('credits once: only the caller that wins the compare-and-swap activates', async () => {
    stubCart(completed);
    const updateMany = vi
      .fn()
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    const prisma = db(updateMany);

    expect(await reconcileMaketouOrder(prisma, row)).toEqual({ changed: true, status: 'PAID' });
    expect(await reconcileMaketouOrder(prisma, row)).toEqual({ changed: false, status: 'PENDING' });
    expect(activateTier).toHaveBeenCalledTimes(1);
    expect(activateTier).toHaveBeenCalledWith(prisma, 'u1', 'decouverte');
    expect(updateMany.mock.calls[0]?.[0].where).toEqual({
      id: 'ord_1',
      status: { in: ['PENDING', 'EXPIRED', 'FAILED'] },
    });
  });

  it.each(['decouverte', 'standard', 'pro'])(
    'a promo code never changes the plan given: %s',
    async (tier) => {
      stubCart(completed);
      const prisma = db(vi.fn().mockResolvedValue({ count: 1 }));
      const metadata = { tier, promoCode: 'CYRILLE20', fullAmount: 1 };
      await reconcileMaketouOrder(prisma, { ...row, metadata });
      expect(activateTier).toHaveBeenCalledExactlyOnceWith(prisma, 'u1', tier);
    },
  );

  it('a late `completed` still settles a FAILED or EXPIRED order', async () => {
    for (const status of ['FAILED', 'EXPIRED'] as const) {
      stubCart(completed);
      const updateMany = vi.fn().mockResolvedValue({ count: 1 });
      const r = await reconcileMaketouOrder(db(updateMany), {
        ...row,
        status,
      });
      expect(r).toEqual({ changed: true, status: 'PAID' });
    }
    expect(activateTier).toHaveBeenCalledTimes(2);
  });

  it('refuses a completed cart whose meta names another order', async () => {
    stubCart({ ...completed, meta: { orderId: 'ord_2' } });
    const updateMany = vi.fn();
    const r = await reconcileMaketouOrder(db(updateMany), row);
    expect(r).toEqual({ changed: false, status: 'PENDING', blocked: 'order_mismatch' });
    expect(updateMany).not.toHaveBeenCalled();
    expect(activateTier).not.toHaveBeenCalled();
  });

  it('never re-asks for a PAID order', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const prisma = { order: { updateMany: vi.fn() } } as never;
    expect(await reconcileMaketouOrder(prisma, { ...row, status: 'PAID' })).toEqual({
      changed: false,
      status: 'PAID',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a negative outcome only moves a PENDING order, and records why', async () => {
    stubCart({ id: 'cart-1', status: 'payment_failed', meta: { orderId: 'ord_1' } });
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    await reconcileMaketouOrder(db(updateMany), row);
    const arg = updateMany.mock.calls[0]?.[0];
    expect(arg.where).toEqual({ id: 'ord_1', status: 'PENDING' });
    expect(arg.data).toMatchObject({
      status: 'FAILED',
      metadata: { tier: 'decouverte', failureReason: 'maketou:payment_failed' },
    });
    expect(activateTier).not.toHaveBeenCalled();
  });
});
