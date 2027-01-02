import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

vi.mock('@/lib/server/cron/auth', () => ({ verifyCronSecret: vi.fn(() => null) }));
vi.mock('@/lib/server/leader-lease', () => ({
  withLease: vi.fn(async (_r: unknown, _n: string, _t: number, fn: () => Promise<void>) => fn()),
}));
vi.mock('@/lib/server/redis', () => ({ redis: null }));
const findMany = vi.fn();
vi.mock('@/lib/server/prisma', () => ({ prisma: { order: { findMany } } }));
const reconcile = vi.fn();
vi.mock('@/lib/server/payments/maketou', async () => ({
  ...(await vi.importActual<typeof import('@/lib/server/payments/maketou')>(
    '@/lib/server/payments/maketou',
  )),
  reconcileMaketouOrder: reconcile,
}));
const reconcileChariow = vi.fn();
vi.mock('@/lib/server/payments/chariow', async () => ({
  ...(await vi.importActual<typeof import('@/lib/server/payments/chariow')>(
    '@/lib/server/payments/chariow',
  )),
  reconcileChariowOrder: reconcileChariow,
}));

const order = (id: string, status = 'PENDING') => ({
  id,
  status,
  providerChargeId: `cart-${id}`,
  userId: 'u1',
  metadata: { tier: 'decouverte', promoCode: 'CYRILLE20', fullAmount: 6000 },
});

const call = async () => {
  const { POST } = await import('./route');
  return POST(new NextRequest('http://localhost/api/cron/maketou-reconcile', { method: 'POST' }));
};

beforeEach(() => vi.stubEnv('MAKETOU_API_KEY', 'k'));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe('POST /api/cron/maketou-reconcile', () => {
  it('refuses a caller without the cron secret', async () => {
    const { verifyCronSecret } = await import('@/lib/server/cron/auth');
    (verifyCronSecret as Mock).mockReturnValueOnce(NextResponse.json({}, { status: 401 }));
    expect((await call()).status).toBe(401);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('re-reads pending, failed and expired orders and counts the ones credited', async () => {
    findMany.mockResolvedValue([order('a'), order('b', 'FAILED'), order('c', 'EXPIRED')]);
    reconcile
      .mockResolvedValueOnce({ changed: false, status: 'PENDING' })
      .mockResolvedValueOnce({ changed: true, status: 'PAID' })
      .mockResolvedValueOnce({ changed: false, status: 'EXPIRED' });
    const res = await call();
    expect(await res.json()).toEqual({ ok: true, checked: 3, paid: 1 });
    const where = findMany.mock.calls[0]![0].where;
    expect(where.provider).toBe('maketou');
    expect(where.status.in).toEqual(['PENDING', 'FAILED', 'EXPIRED']);
  });

  it('goes on after one unreadable cart, stops when Maketou rate limits', async () => {
    const { MaketouApiError } = await import('@/lib/server/payments/maketou');
    findMany.mockResolvedValue([order('a'), order('b'), order('c'), order('d')]);
    reconcile
      .mockRejectedValueOnce(new MaketouApiError('down', 502))
      .mockResolvedValueOnce({ changed: false, status: 'PENDING' })
      .mockRejectedValueOnce(new MaketouApiError('slow down', 429));
    expect(await (await call()).json()).toEqual({ ok: true, checked: 1, paid: 0 });
    expect(reconcile).toHaveBeenCalledTimes(3);
  });

  it('reaches every order over successive ticks when there are more than one batch', async () => {
    vi.useFakeTimers();
    findMany.mockResolvedValue(Array.from({ length: 45 }, (_, i) => order(String(i))));
    reconcile.mockResolvedValue({ changed: false, status: 'PENDING' });
    for (let tick = 0; tick < 3; tick++) {
      vi.setSystemTime(tick * 5 * 60 * 1000);
      await call();
    }
    expect(new Set(reconcile.mock.calls.map((c) => c[1].id)).size).toBe(45);
  });

  it('re-reads the Chariow sales too, and credits the one paid later at an agency', async () => {
    vi.stubEnv('CHARIOW_API_KEY', 'sk');
    vi.stubEnv('CHARIOW_WEBHOOK_SECRET', 'whsec');
    findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([order('x'), order('y', 'EXPIRED')]);
    reconcileChariow
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce({ changed: true, status: 'PAID' });
    expect(await (await call()).json()).toEqual({ ok: true, checked: 1, paid: 1 });
    expect(findMany.mock.calls[1]![0].where.provider).toBe('chariow');
    expect(reconcile).not.toHaveBeenCalled();
  });

  it('checks nothing without the Maketou key', async () => {
    vi.stubEnv('MAKETOU_API_KEY', '');
    expect(await (await call()).json()).toEqual({ ok: true, checked: 0, paid: 0 });
    expect(findMany).not.toHaveBeenCalled();
  });
});
