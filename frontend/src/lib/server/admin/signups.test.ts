import { prismaMock } from '@/test-utils/prisma-mock';
import { describe, it, expect } from 'vitest';
import { computeSignups } from './signups';

const NOW = new Date('2026-10-15T12:00:00.000Z');

const user = (id: string, createdAt: string, extra = {}) => ({
  id,
  name: null,
  email: `${id}@example.com`,
  country: null,
  referralSource: null,
  currentTier: null,
  createdAt: new Date(createdAt),
  ...extra,
});
const paid = (id: string, userId: string | null, paidAt: string | null) => ({
  id,
  userId,
  paidAt: paidAt && new Date(paidAt),
  createdAt: new Date('2026-10-13T10:00:00Z'),
});

describe('computeSignups', () => {
  it('counts sign-ups and payers per day, newest first, empty days included', async () => {
    prismaMock.user.findMany.mockResolvedValueOnce([
      user('a', '2026-10-15T00:00:00Z', { country: 'Myanmar (Burma)', referralSource: 'tiktok' }),
      user('b', '2026-10-14T23:59:59Z', { country: '  ' }),
      user('c', '2026-10-14T01:00:00Z'),
    ] as never);
    prismaMock.order.findMany.mockResolvedValueOnce([
      paid('o1', 'u1', '2026-10-14T08:00:00Z'),
      paid('o2', 'u1', '2026-10-14T20:00:00Z'), // same account, same day: once
      paid('o3', 'u2', '2026-10-14T21:00:00Z'),
      paid('o4', null, null), // no paidAt: the day it was created
    ] as never);

    const s = await computeSignups(prismaMock, NOW);

    expect(s.days).toHaveLength(30);
    expect(s.days.slice(0, 4)).toEqual([
      { day: '2026-10-15', signups: 1, payers: 0 },
      { day: '2026-10-14', signups: 2, payers: 2 },
      { day: '2026-10-13', signups: 0, payers: 1 },
      { day: '2026-10-12', signups: 0, payers: 0 },
    ]);
    // The query starts exactly where the oldest day shown starts.
    const where = prismaMock.user.findMany.mock.calls[0]![0]!.where!;
    expect((where.createdAt as { gte: Date }).gte.toISOString()).toBe(
      `${s.days.at(-1)!.day}T00:00:00.000Z`,
    );
    expect(s.people[0]).toMatchObject({ country: 'MM', referral: 'tiktok', day: '2026-10-15' });
    expect(s.people[1]!.country).toBeNull();
  });
});
