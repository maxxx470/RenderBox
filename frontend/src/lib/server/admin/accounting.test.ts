import { prismaMock } from '@/test-utils/prisma-mock';
import { describe, it, expect } from 'vitest';
import {
  CHARIOW_FEE_RATE,
  KIE_PURCHASES_BEFORE_TRACKING,
  MAKETOU_FEE_RATE,
  MONERIZ_FEE_RATE,
  XOF_PER_USD,
  computeAccounting,
  orderFeeXof,
} from './accounting';

const NOW = new Date('2026-12-20T12:00:00.000Z');
const order = (
  iso: string,
  amount: number,
  provider = 'chariow',
  commissionAmount: number | null = null,
) => ({
  amount,
  provider,
  commissionAmount,
  paidAt: new Date(iso),
  createdAt: new Date(iso),
});
const node = (iso: string, engineVersion: string | null, providerCredits: number | null) => ({
  createdAt: new Date(iso),
  engine: 'nanobanana',
  engineVersion,
  providerCredits,
});
const topUp = (iso: string, amountUsd = 5) => ({ amountUsd, createdAt: new Date(iso) });
/** The three 5 $ purchases the owner declared, in FCFA: 9 000. */
const BEFORE_XOF = 3 * 5 * XOF_PER_USD;

describe('orderFeeXof — what the payment provider really keeps', () => {
  it('Chariow keeps 15 % on its Starter plan: 8 % payment fee + 7 % service fee', () => {
    expect(CHARIOW_FEE_RATE).toBe(0.15);
    // A 3 000 FCFA sale: 240 + 210 kept, 2 550 paid out.
    expect(orderFeeXof({ amount: 3000, provider: 'chariow', commissionAmount: null })).toBe(450);
    // The order recorded only the 8 % payment fee: the 7 % is still due.
    expect(orderFeeXof({ amount: 6000, provider: 'chariow', commissionAmount: 480 })).toBe(900);
  });

  it('Maketou keeps 8 % of every API cart (since 2026-12-13)', () => {
    expect(MAKETOU_FEE_RATE).toBe(0.08);
    expect(orderFeeXof({ amount: 6000, provider: 'maketou', commissionAmount: null })).toBe(480);
    expect(orderFeeXof({ amount: 36000, provider: 'maketou', commissionAmount: null })).toBe(2880);
  });

  it('Moneriz keeps 5 %; an unknown provider only what it recorded', () => {
    expect(orderFeeXof({ amount: 6000, provider: 'moneriz', commissionAmount: null })).toBe(
      6000 * MONERIZ_FEE_RATE,
    );
    expect(orderFeeXof({ amount: 6000, provider: 'bictorys', commissionAmount: null })).toBe(0);
    expect(orderFeeXof({ amount: 6000, provider: 'bictorys', commissionAmount: 120 })).toBe(120);
  });
});

describe('computeAccounting — the accounts in /admin', () => {
  it('books the money paid to Kie, not the credits the images used', async () => {
    prismaMock.order.findMany.mockResolvedValueOnce([
      order('2026-12-02T10:00:00Z', 6_000, 'chariow', 480),
      order('2026-12-15T10:00:00Z', 15_000),
      order('2026-11-20T10:00:00Z', 36_000, 'moneriz'),
    ] as never);
    prismaMock.renderNode.findMany.mockResolvedValueOnce([
      node('2026-12-17T19:00:00Z', 'visio-2-1', 4),
      node('2026-12-17T19:02:00Z', 'pixel-2-5', 6),
      node('2026-12-05T10:00:00Z', null, null), // direct engine: cost not recorded
    ] as never);
    prismaMock.kieTopUp.findMany.mockResolvedValueOnce([
      topUp('2026-12-12T09:00:00Z'), // a fourth purchase, after the three declared
    ] as never);

    const a = await computeAccounting(prismaMock, NOW, []);

    const fee = 900 + 2_250; // 15 % of 6 000 and of 15 000
    const kie = 5 * XOF_PER_USD; // the purchase of this month: 3 000 FCFA
    expect(a.periods.month).toMatchObject({
      revenueXof: 21_000,
      orders: 2,
      providerFeeXof: fee,
      kieXof: kie,
      kiePurchases: 1,
      // The 10 credits used are shown, worth 30 FCFA, and NOT added to the expenses.
      kieCredits: 10,
      kieUsedXof: 30,
      kieImages: 2,
      directImages: 1,
      expensesXof: fee + kie,
      resultXof: 21_000 - fee - kie,
    });
    expect(a.periods.lastMonth).toMatchObject({
      revenueXof: 36_000,
      providerFeeXof: 36_000 * MONERIZ_FEE_RATE,
      kieXof: 0,
    });
    // The three purchases made before they were recorded count in the year
    // and since the start, never in a month.
    expect(a.periods.year).toMatchObject({
      revenueXof: 57_000,
      kieXof: kie + BEFORE_XOF,
      kiePurchases: 4,
    });
    expect(a.periods.all.kieXof).toBe(kie + BEFORE_XOF);
    expect(a.periods.all.resultXof).toBe(57_000 - fee - 1_800 - kie - BEFORE_XOF);
    expect(a.kieBeforeTracking).toEqual({ count: 3, usd: 15, xof: BEFORE_XOF });
    expect(a.kiePack).toEqual({ usd: 5, credits: 1000, xof: 3000 });
    expect(a.feeRate).toBe(MAKETOU_FEE_RATE);
    expect(a.months).toHaveLength(12);
    expect(a.months[0]?.key).toBe('2026-01');
    expect(a.months.at(-1)).toMatchObject({ key: '2026-12', revenueXof: 21_000, kieXof: kie });
  });

  it('a purchase recorded before the cut-off is one of the three, not a fourth', async () => {
    prismaMock.order.findMany.mockResolvedValueOnce([] as never);
    prismaMock.renderNode.findMany.mockResolvedValueOnce([] as never);
    prismaMock.kieTopUp.findMany.mockResolvedValueOnce([topUp('2026-11-05T09:00:00Z')] as never);

    const a = await computeAccounting(prismaMock, NOW, []);

    expect(KIE_PURCHASES_BEFORE_TRACKING.count).toBe(3);
    expect(a.periods.all).toMatchObject({ kieXof: BEFORE_XOF, kiePurchases: 3 });
    expect(a.kieBeforeTracking.count).toBe(2);
    expect(a.periods.lastMonth.kieXof).toBe(5 * XOF_PER_USD);
  });

  it('counts the fixed costs every month from their start, and shows a loss', async () => {
    prismaMock.order.findMany.mockResolvedValueOnce([] as never);
    prismaMock.renderNode.findMany.mockResolvedValueOnce([] as never);
    prismaMock.kieTopUp.findMany.mockResolvedValueOnce([] as never);

    const a = await computeAccounting(prismaMock, NOW, [
      { label: 'Domaine', usdPerMonth: 10, since: '2026-11' },
    ]);
    const monthly = Math.round(10 * XOF_PER_USD);

    expect(a.periods.month.fixedXof).toBe(monthly);
    expect(a.periods.month.resultXof).toBe(-monthly);
    expect(a.periods.all.fixedXof).toBe(2 * monthly);
    expect(a.periods.all.resultXof).toBe(-2 * monthly - BEFORE_XOF);
    expect(a.months.at(-3)?.fixedXof).toBe(0); // October: before it started
    expect(a.fixedCosts).toEqual([{ label: 'Domaine', xofPerMonth: monthly }]);
  });
});
