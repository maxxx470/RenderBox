import { prismaMock } from '@/test-utils/prisma-mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockBalance } = vi.hoisted(() => ({ mockBalance: vi.fn() }));
vi.mock('@/lib/server/generation/engines/kie', () => ({ getKieBalance: mockBalance }));

import {
  AUTO_NOTE,
  creditsBought,
  observeKieBalance,
  readKieBalance,
  usdForCredits,
} from './kie-topup-watch';

const THEN = new Date('2026-12-29T09:00:00.000Z');
const NOW = new Date('2026-12-29T18:00:00.000Z');

describe('creditsBought', () => {
  const at = (before: number, now: number, used = 0, recorded = 0) =>
    creditsBought({ before, now, used, recorded });

  it('finds a purchase, with what the site used in between', () => {
    expect(at(200, 10_200)).toBe(10_000);
    expect(at(1_200, 10_400, 800)).toBe(10_000);
    expect(at(50, 1_050)).toBe(1_000);
  });
  it('rounds up when credits were also spent outside the site', () => {
    expect(at(200, 9_400)).toBe(10_000);
    expect(at(200, 2_800)).toBe(3_000);
  });
  it('a task counted on both sides of a reading adds no pack', () => {
    expect(at(200, 10_200, 120)).toBe(10_000);
  });
  it('spending, a refund or no change is not a purchase', () => {
    expect(at(1_000, 700, 300)).toBe(0);
    expect(at(1_000, 600)).toBe(0);
    expect(at(1_000, 1_250)).toBe(0);
  });
  it('a purchase already typed by hand is not found again', () => {
    expect(at(200, 10_200, 0, 10_000)).toBe(0);
  });
});

it('prices the credits as Kie sells them', () => {
  expect(usdForCredits(1_000)).toBe(5);
  expect(usdForCredits(10_000)).toBe(50);
  expect(usdForCredits(105_000)).toBe(500);
  expect(usdForCredits(275_000)).toBe(1_250);
});

describe('observeKieBalance', () => {
  beforeEach(() => {
    prismaMock.$transaction.mockImplementation((async (fn: (tx: unknown) => unknown) =>
      fn(prismaMock)) as never);
    prismaMock.webhookLog.findUnique.mockResolvedValue({
      id: 'w1',
      payload: { balance: 300 },
      createdAt: THEN,
    } as never);
    prismaMock.webhookLog.updateMany.mockResolvedValue({ count: 1 });
    prismaMock.renderNode.aggregate.mockResolvedValue({ _sum: { providerCredits: 40 } } as never);
    prismaMock.videoJob.aggregate.mockResolvedValue({ _sum: { providerCredits: null } } as never);
    prismaMock.kieTopUp.aggregate.mockResolvedValue({ _sum: { credits: null } } as never);
  });

  it('the first reading only keeps the balance', async () => {
    prismaMock.webhookLog.findUnique.mockResolvedValue(null);
    expect(await observeKieBalance(prismaMock, 10_300, NOW)).toBe(0);
    expect(prismaMock.webhookLog.create).toHaveBeenCalledOnce();
    expect(prismaMock.kieTopUp.create).not.toHaveBeenCalled();
  });

  it('records a purchase and keeps the new balance', async () => {
    expect(await observeKieBalance(prismaMock, 10_260, NOW)).toBe(10_000);
    expect(prismaMock.kieTopUp.create).toHaveBeenCalledWith({
      data: { amountUsd: 50, credits: 10_000, note: AUTO_NOTE, createdAt: NOW },
    });
    // Strictly after the last reading, so what it recorded is not subtracted.
    expect(prismaMock.kieTopUp.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({ where: { createdAt: { gt: THEN, lt: NOW } } }),
    );
    expect(prismaMock.webhookLog.updateMany).toHaveBeenCalledWith({
      where: { id: 'w1', createdAt: THEN },
      data: { payload: { balance: 10_260 }, processedAt: NOW, createdAt: NOW },
    });
  });

  it('two pages opened together record it once', async () => {
    prismaMock.webhookLog.updateMany.mockResolvedValue({ count: 0 });
    expect(await observeKieBalance(prismaMock, 10_260, NOW)).toBe(0);
    expect(prismaMock.kieTopUp.create).not.toHaveBeenCalled();
  });

  it('a failure of the record never hides the balance', async () => {
    mockBalance.mockResolvedValue(10_260);
    prismaMock.webhookLog.findUnique.mockRejectedValue(new Error('down'));
    expect(await readKieBalance(prismaMock)).toBe(10_260);
  });
});
