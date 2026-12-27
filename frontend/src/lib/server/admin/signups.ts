// Who signed up, day by day (owner, 2026-12-27: « quand on clique, on a plus
// d'informations sur les inscrits par jour … d'où ils viennent »). The last 30
// UTC days, today included: the accounts created and the accounts that paid
// each day, plus the new accounts themselves, so the page can tell where they
// come from over any period it shows.
import 'server-only';
import type { PrismaClient } from '@prisma/client';
import { countryKey } from './country';

const DAY = 24 * 60 * 60 * 1000;
export const SIGNUP_DAYS = 30;

export interface SignupDay {
  /** ISO date, UTC. */
  day: string;
  signups: number;
  /** Accounts that paid at least once that day, whenever they signed up. */
  payers: number;
}

export interface SignupPerson {
  id: string;
  name: string | null;
  email: string;
  /** ISO code, or the text as typed when it is not recognised. */
  country: string | null;
  referral: string | null;
  currentTier: string | null;
  day: string;
}

export interface Signups {
  /** Newest first. */
  days: SignupDay[];
  people: SignupPerson[];
}

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

export async function computeSignups(prisma: PrismaClient, now = new Date()): Promise<Signups> {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const since = new Date(today - (SIGNUP_DAYS - 1) * DAY);

  const [users, orders] = await Promise.all([
    prisma.user.findMany({
      where: { deletedAt: null, createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        email: true,
        country: true,
        referralSource: true,
        currentTier: true,
        createdAt: true,
      },
    }),
    // A payment counts on the day it was paid (createdAt for the rare older row without paidAt).
    prisma.order.findMany({
      where: {
        status: 'PAID',
        OR: [{ paidAt: { gte: since } }, { paidAt: null, createdAt: { gte: since } }],
      },
      select: { id: true, userId: true, paidAt: true, createdAt: true },
    }),
  ]);

  const days = new Map<string, { signups: number; payers: Set<string> }>();
  for (let i = 0; i < SIGNUP_DAYS; i++) {
    days.set(dayOf(new Date(today - i * DAY)), { signups: 0, payers: new Set() });
  }
  for (const u of users) {
    const d = days.get(dayOf(u.createdAt));
    if (d) d.signups++;
  }
  // The same account paying twice in one day counts once.
  for (const o of orders) days.get(dayOf(o.paidAt ?? o.createdAt))?.payers.add(o.userId ?? o.id);

  return {
    days: [...days].map(([day, d]) => ({ day, signups: d.signups, payers: d.payers.size })),
    people: users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      country: u.country?.trim() ? countryKey(u.country.trim()) : null,
      referral: u.referralSource?.trim() || null,
      currentTier: u.currentTier,
      day: dayOf(u.createdAt),
    })),
  };
}
