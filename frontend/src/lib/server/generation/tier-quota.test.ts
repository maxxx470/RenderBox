import { prismaMock } from '@/test-utils/prisma-mock';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  getCreditStatus,
  debitCredits,
  refundCredits,
  activateTier,
  creditRefusalResponse,
} from './tier-quota';

const NOW = new Date('2026-06-15T00:00:00.000Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

const activeUser = (tier: string, creditsBalance: number) =>
  ({
    currentTier: tier,
    tierPeriodStart: new Date('2026-06-01T00:00:00.000Z'),
    creditsBalance,
  }) as never;

describe('credits given without a plan', () => {
  it('shows them and lets them be spent, with no end date', async () => {
    const planless = { currentTier: null, tierPeriodStart: null, creditsBalance: 100 };
    prismaMock.user.findUnique.mockResolvedValueOnce(planless as never);
    const status = await getCreditStatus(prismaMock, 'user-1');
    expect(status).toMatchObject({ tier: null, max: null, remaining: 100, periodEndsAt: null });
    expect(status.reason).toBeUndefined();

    prismaMock.user.findUnique.mockResolvedValueOnce(planless as never);
    prismaMock.user.updateMany.mockResolvedValueOnce({ count: 1 } as never);
    expect(await debitCredits(prismaMock, 'user-1', 50)).toEqual({ ok: true, balance: 50 });
    expect(prismaMock.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-1', creditsBalance: { gte: 50 } },
      data: { creditsBalance: { decrement: 50 } },
    });
  });
});

describe('getCreditStatus', () => {
  it('reports NO_ACTIVE_TIER when the user has never paid', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({
      currentTier: null,
      tierPeriodStart: null,
      creditsBalance: 0,
    } as never);

    expect(await getCreditStatus(prismaMock, 'user-1')).toEqual({
      onboarded: false,
      engineVersions: { nanobanana: 'visio-2-1', gpt_image: 'pixel-2-5' },
      infoSince: null,
      reason: 'NO_ACTIVE_TIER',
      tier: null,
      max: null,
      remaining: null,
      periodEndsAt: null,
    });
  });

  it('counts Info news from the last visit, or from the sign-up when the page was never opened', async () => {
    const createdAt = new Date('2026-10-01T00:00:00.000Z');
    const infoSeenAt = new Date('2026-10-15T09:00:00.000Z');
    prismaMock.user.findUnique.mockResolvedValueOnce({
      currentTier: null,
      createdAt,
      infoSeenAt: null,
    } as never);
    expect((await getCreditStatus(prismaMock, 'user-1')).infoSince).toEqual(createdAt);
    prismaMock.user.findUnique.mockResolvedValueOnce({
      currentTier: null,
      createdAt,
      infoSeenAt,
    } as never);
    expect((await getCreditStatus(prismaMock, 'user-1')).infoSince).toEqual(infoSeenAt);
  });

  it('treats a retired tier id like no tier', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce(activeUser('gold', 500));
    expect((await getCreditStatus(prismaMock, 'user-1')).reason).toBe('NO_ACTIVE_TIER');
  });

  it('never expires: a plan bought a year ago keeps every credit left (2026-12-05)', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({
      currentTier: 'standard',
      tierPeriodStart: new Date('2025-06-01T00:00:00.000Z'), // over a year ago
      creditsBalance: 1200,
    } as never);

    expect(await getCreditStatus(prismaMock, 'user-1')).toEqual({
      onboarded: false,
      engineVersions: { nanobanana: 'visio-2-1', gpt_image: 'pixel-2-5' },
      infoSince: null,
      tier: 'standard',
      max: 1500,
      remaining: 1200,
      periodEndsAt: null,
    });
    // Nothing is wiped.
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it('reports the balance with no end date; the bar scales to a balance bigger than the plan', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce(activeUser('standard', 2350));

    expect(await getCreditStatus(prismaMock, 'user-1')).toEqual({
      onboarded: false,
      engineVersions: { nanobanana: 'visio-2-1', gpt_image: 'pixel-2-5' },
      infoSince: null,
      tier: 'standard',
      max: 2350,
      remaining: 2350,
      periodEndsAt: null,
    });
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });
});

describe('debitCredits', () => {
  it('debits atomically: one conditional UPDATE that only passes if the balance covers the cost', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce(activeUser('decouverte', 500));
    prismaMock.user.updateMany.mockResolvedValueOnce({ count: 1 });

    expect(await debitCredits(prismaMock, 'user-1', 6)).toEqual({ ok: true, balance: 494 });
    expect(prismaMock.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-1', creditsBalance: { gte: 6 } },
      data: { creditsBalance: { decrement: 6 } },
    });
    // Never a read-then-write: no plain update of the balance.
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });

  it('debits exactly the amount it is given, no rounding and no minimum (ChatGPT 4K: 16)', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce(activeUser('pro', 4000));
    prismaMock.user.updateMany.mockResolvedValueOnce({ count: 1 });

    expect(await debitCredits(prismaMock, 'user-1', 16)).toEqual({ ok: true, balance: 3984 });
    expect(prismaMock.user.updateMany.mock.calls[0]?.[0]?.data).toEqual({
      creditsBalance: { decrement: 16 },
    });
  });

  it('refuses with INSUFFICIENT_CREDITS when the conditional UPDATE matches no row (balance too low)', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce(activeUser('decouverte', 40));
    prismaMock.user.updateMany.mockResolvedValueOnce({ count: 0 });

    expect(await debitCredits(prismaMock, 'user-1', 50)).toEqual({
      ok: false,
      reason: 'INSUFFICIENT_CREDITS',
      balance: 40,
    });
  });

  it('of two quick clicks with credits for one, the second is refused (the database arbitrates)', async () => {
    // Both read 50 left; PostgreSQL applies the first UPDATE, then re-checks
    // "creditsBalance >= 50" for the second against the new row: 0 rows.
    prismaMock.user.findUnique
      .mockResolvedValueOnce(activeUser('decouverte', 50))
      .mockResolvedValueOnce(activeUser('decouverte', 50));
    prismaMock.user.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    const [a, b] = await Promise.all([
      debitCredits(prismaMock, 'user-1', 50),
      debitCredits(prismaMock, 'user-1', 50),
    ]);
    expect([a.ok, b.ok]).toEqual([true, false]);
    expect(b).toMatchObject({ reason: 'INSUFFICIENT_CREDITS' });
  });

  it('refuses with NO_ACTIVE_TIER without touching the balance; an old plan still spends', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce({
      currentTier: null,
      tierPeriodStart: null,
      creditsBalance: 0,
    } as never);
    expect(await debitCredits(prismaMock, 'user-1', 50)).toEqual({
      ok: false,
      reason: 'NO_ACTIVE_TIER',
      balance: null,
    });
    expect(prismaMock.user.updateMany).not.toHaveBeenCalled();

    prismaMock.user.findUnique.mockResolvedValueOnce({
      currentTier: 'pro',
      tierPeriodStart: new Date('2026-01-01T00:00:00.000Z'),
      creditsBalance: 5000,
    } as never);
    prismaMock.user.updateMany.mockResolvedValueOnce({ count: 1 } as never);
    expect(await debitCredits(prismaMock, 'user-1', 50)).toEqual({ ok: true, balance: 4950 });
  });

  it('a zero cost (the free assistant) debits nothing but still needs a plan', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce(activeUser('standard', 300));
    expect(await debitCredits(prismaMock, 'user-1', 0)).toEqual({ ok: true, balance: 300 });
    expect(prismaMock.user.updateMany).not.toHaveBeenCalled();
  });
});

describe('refundCredits', () => {
  it('gives the credits back', async () => {
    prismaMock.user.update.mockResolvedValueOnce({} as never);
    await refundCredits(prismaMock, 'user-1', 150);
    expect(prismaMock.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { creditsBalance: { increment: 150 } },
    });
  });

  it('is a no-op for nothing owed', async () => {
    await refundCredits(prismaMock, 'user-1', 0);
    expect(prismaMock.user.update).not.toHaveBeenCalled();
  });
});

describe('creditRefusalResponse', () => {
  it('402 for missing credits, with the cost and the balance', async () => {
    const res = creditRefusalResponse(
      { ok: false, reason: 'INSUFFICIENT_CREDITS', balance: 40 },
      70,
      'req-1',
    );
    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({
      error: 'INSUFFICIENT_CREDITS',
      cost: 70,
      balance: 40,
    });
  });

  it('403 without a plan', async () => {
    const res = creditRefusalResponse(
      { ok: false, reason: 'NO_ACTIVE_TIER', balance: null },
      50,
      'r',
    );
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('NO_ACTIVE_TIER');
  });
});

describe('activateTier', () => {
  it.each([
    ['decouverte', 500],
    ['standard', 1500],
    ['pro', 4000],
  ] as const)(
    'buying %s ADDS %i credits to what is left, whatever was bought before',
    async (tier, credits) => {
      prismaMock.user.update.mockResolvedValueOnce({} as never);
      await activateTier(prismaMock, 'user-1', tier);
      expect(prismaMock.user.update).toHaveBeenLastCalledWith({
        where: { id: 'user-1' },
        data: { currentTier: tier, tierPeriodStart: NOW, creditsBalance: { increment: credits } },
      });
      // Never a SET of the balance: no reset, ever.
      expect(prismaMock.user.updateMany).not.toHaveBeenCalled();
    },
  );
});
