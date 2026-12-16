import { prismaMock } from '@/test-utils/prisma-mock';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('./engines/kie', async (orig) => ({
  ...(await orig<typeof import('./engines/kie')>()),
  getKieBalance: vi.fn(async () => 3.4),
}));

import { KieError } from './engines/kie';
import { announceServiceBack, isStockEmpty, reportServiceBusy } from './service-busy';

const input = { userId: 'u1', needed: 18, requestId: 'r1' };
const send = vi.fn(async () => ({ id: 'm' }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('KIE_API_KEY', 'test');
  prismaMock.user.findMany.mockResolvedValue([{ id: 'a1', email: 'admin@example.com' }] as never);
  prismaMock.notification.create.mockResolvedValue({ id: 'n' } as never);
});
afterEach(() => vi.unstubAllEnvs());

describe('isStockEmpty', () => {
  it('is only Kie saying « no credits left »', () => {
    expect(isStockEmpty(new KieError('no credits', 402, 'create'))).toBe(true);
    expect(isStockEmpty(new KieError('bad key', 401, 'create'))).toBe(false);
    expect(isStockEmpty(new Error('402'))).toBe(false);
  });
});

describe('reportServiceBusy', () => {
  it('keeps the wait as a read notification, and tells the admins in the bell and by e-mail', async () => {
    prismaMock.notification.findFirst.mockResolvedValue(null);
    await reportServiceBusy(prismaMock as never, input, { send });
    const rows = prismaMock.notification.create.mock.calls.map((c) => c[0].data);
    const customer = rows.find((r) => r.type === 'SERVICE_BUSY');
    expect(customer?.readAt).toBeInstanceOf(Date);
    expect(`${customer?.title} ${customer?.body}`).not.toMatch(/kie|recharg/i);
    expect(rows.find((r) => r.type === 'KIE_STOCK_EMPTY')?.body).toContain('3 crédits');
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: 'admin@example.com' }));
  });

  it('sends no second e-mail while the alert is already in the bell', async () => {
    prismaMock.notification.findFirst.mockResolvedValue(null);
    prismaMock.notification.create.mockRejectedValue({ code: 'P2002' });
    await reportServiceBusy(prismaMock as never, input, { send });
    expect(send).not.toHaveBeenCalled();
  });

  it('never throws: the refund comes after it', async () => {
    prismaMock.notification.findFirst.mockRejectedValue(new Error('db'));
    prismaMock.user.findMany.mockRejectedValue(new Error('db'));
    await expect(reportServiceBusy(prismaMock as never, input, { send })).resolves.toBeUndefined();
  });
});

describe('announceServiceBack', () => {
  const open = { id: 'n1', data: { needed: 50 } };

  it('asks Kie nothing for a customer who was never stopped', async () => {
    prismaMock.notification.findFirst.mockResolvedValue(null);
    const read = vi.fn(async () => 9999);
    expect(await announceServiceBack(prismaMock as never, 'u1', read)).toBe(false);
    expect(read).not.toHaveBeenCalled();
  });

  it('waits while Kie cannot serve what was refused, or does not answer', async () => {
    prismaMock.notification.findFirst.mockResolvedValue(open as never);
    expect(await announceServiceBack(prismaMock as never, 'u1', async () => 49)).toBe(false);
    expect(await announceServiceBack(prismaMock as never, 'u1', async () => null)).toBe(false);
    expect(prismaMock.notification.updateMany).not.toHaveBeenCalled();
  });

  it('turns the wait into an unread « C’est reparti ! » with the balance', async () => {
    prismaMock.notification.findFirst.mockResolvedValue(open as never);
    prismaMock.user.findUnique.mockResolvedValue({ creditsBalance: 1100 } as never);
    prismaMock.notification.updateMany.mockResolvedValue({ count: 1 });
    expect(await announceServiceBack(prismaMock as never, 'u1', async () => 1000)).toBe(true);
    const arg = prismaMock.notification.updateMany.mock.calls[0]?.[0];
    expect(arg?.where).toEqual({ id: 'n1', type: 'SERVICE_BUSY' });
    expect(arg?.data).toMatchObject({
      type: 'SERVICE_BACK',
      readAt: null,
      data: { credits: 1100 },
    });
  });
});
