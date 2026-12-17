// Gate #2 for AI generation — the paid CREDITS (since 2026-10-13; a monthly
// count of renders before). A plan grants its credits (lib/pricing-tiers.ts)
// for 30 days; each action costs exactly Kie's price for the engine version
// and the size used (lib/provider-cost.ts, since 2026-10-22). Fully independent of
// rate-limit-generation.ts's hourly anti-abuse cap: both gates must pass
// before an engine call is made, and neither replaces the other.
//
// The order a route follows:
//   1. debitCredits() BEFORE any engine call — one conditional UPDATE, so two
//      quick clicks can never spend the same credits twice;
//   2. refundCredits() for whatever was debited and not produced (an engine
//      or storage failure, a variant that failed, a request stopped after the
//      debit).
// The cost is always computed by the server from the request it validated
// (requestPrice), never taken from the client.
//
// CREDITS NEVER EXPIRE (2026-12-05, owner: « les crédits ne se réinitialisent
// pas sur une durée … il doit finir totalement ses crédits, même si ça prend
// un an », « comme ça marche sur Kie »). Until then a plan lasted 30 days and
// its unused credits were wiped at the end. Now a purchase ADDS its credits to
// the balance, the balance stays until the customer spends it, and buying
// again — any plan, at any time — tops it up. `currentTier` only says which
// plan was bought last and `tierPeriodStart` when (the relances key on it);
// neither gates a debit any more: the balance alone does.
//
// Credits without a plan (2026-10-17, owner: credits an admin adds must show
// on the user's dashboard and be spendable): an account with no active plan
// but a positive balance — credits given by hand in the back-office — spends
// them like a plan's, with no end date. Without a plan and with nothing left,
// it is NO_ACTIVE_TIER as before.
import 'server-only';
import { NextResponse } from 'next/server';
import type { PrismaClient } from '@prisma/client';
import { getPricingTier, type PricingTierId } from '@/lib/pricing-tiers';
import type { EngineName } from './engines/types';
import { parseEngineVersions, type EngineVersionKey } from './engine-versions';

export type CreditRefusal = 'NO_ACTIVE_TIER' | 'TIER_EXPIRED' | 'INSUFFICIENT_CREDITS';

export interface CreditStatus {
  /** Set when there is no plan to spend from. */
  reason?: 'NO_ACTIVE_TIER' | 'TIER_EXPIRED';
  /** Which tier is active, or null (no active tier). */
  tier: PricingTierId | null;
  /** The bar's full scale: the last plan's credits, or the balance when a
   *  top-up made it bigger; null when there's no plan. */
  max: number | null;
  /** Credits left — the plan's, or credits given without a plan — or null
   *  when there is nothing to spend from (no plan, nothing given). */
  remaining: number | null;
  /**
   * Always null since 2026-12-05: credits no longer expire. Kept in the
   * shape so the pages that showed an end date simply show none.
   */
  periodEndsAt: Date | null;
  /**
   * The onboarding is done (User.onboardedAt set). Read in the same query
   * because the app layout needs both on every page (connection_limit=1:
   * one round trip, not two); /app sends a user who is not onboarded to
   * /bienvenue. False for an unknown account.
   */
  onboarded: boolean;
  /**
   * The version chosen for each engine (User.engineVersions over the
   * defaults) — read here for the same one-round-trip reason: the app layout
   * hands it to the command bar on every page.
   */
  engineVersions: Record<EngineName, EngineVersionKey>;
  /**
   * Since when the in-app Info page counts a film as new for this account:
   * its last visit there (User.infoSeenAt), or its creation date when it
   * never opened it; null for an unknown account. Same one-round-trip reason:
   * the rail shows the « Info » badge on every page.
   */
  infoSince: Date | null;
}

const NONE = { tier: null, max: null, remaining: null, periodEndsAt: null } as const;

/**
 * The user's plan and credits, for display and as the first step of a debit.
 * Nothing expires: the balance is what the customer has left, whenever they
 * bought it.
 */
export async function getCreditStatus(
  prisma: Pick<PrismaClient, 'user'>,
  userId: string,
): Promise<CreditStatus> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      currentTier: true,
      tierPeriodStart: true,
      creditsBalance: true,
      onboardedAt: true,
      engineVersions: true,
      infoSeenAt: true,
      createdAt: true,
    },
  });

  // A currentTier pricing-tiers.ts no longer recognizes (a retired id) is
  // treated exactly like no active tier.
  const tier = user?.currentTier ? getPricingTier(user.currentTier) : undefined;
  const onboarded = Boolean(user?.onboardedAt);
  const engineVersions = parseEngineVersions(user?.engineVersions);
  const infoSince = user?.infoSeenAt ?? user?.createdAt ?? null;
  if (!user || !tier) {
    // Credits given by hand without a plan are spendable (header above).
    if (user && !user.currentTier && user.creditsBalance > 0) {
      return {
        ...NONE,
        remaining: user.creditsBalance,
        onboarded,
        engineVersions,
        infoSince,
      };
    }
    return { reason: 'NO_ACTIVE_TIER', ...NONE, onboarded, engineVersions, infoSince };
  }

  const remaining = Math.max(0, user.creditsBalance);
  return {
    onboarded,
    engineVersions,
    infoSince,
    tier: tier.id,
    max: Math.max(tier.creditsPerMonth, remaining),
    remaining,
    periodEndsAt: null,
  };
}

export type DebitResult =
  | { ok: true; balance: number }
  | { ok: false; reason: CreditRefusal; balance: number | null };

/**
 * Takes `cost` credits, or nothing. The debit is ONE conditional UPDATE —
 * "subtract cost where the plan is still valid and the balance covers it" —
 * which PostgreSQL runs atomically: of two simultaneous requests the second
 * re-reads the row the first changed, and is refused if what is left no
 * longer covers it. No read-then-write window, so no double spend.
 */
export async function debitCredits(
  prisma: Pick<PrismaClient, 'user'>,
  userId: string,
  cost: number,
): Promise<DebitResult> {
  const status = await getCreditStatus(prisma, userId);
  if (status.reason || status.remaining === null) {
    return { ok: false, reason: status.reason ?? 'NO_ACTIVE_TIER', balance: null };
  }
  if (cost <= 0) return { ok: true, balance: status.remaining };

  // The balance alone decides (credits never expire).
  const { count } = await prisma.user.updateMany({
    where: { id: userId, creditsBalance: { gte: cost } },
    data: { creditsBalance: { decrement: cost } },
  });
  if (count === 0) {
    return { ok: false, reason: 'INSUFFICIENT_CREDITS', balance: status.remaining };
  }
  return { ok: true, balance: Math.max(0, status.remaining - cost) };
}

/** Gives back credits debited for images that were not produced. */
export async function refundCredits(
  prisma: PrismaClient,
  userId: string,
  amount: number,
): Promise<void> {
  if (amount <= 0) return;
  await prisma.user.update({
    where: { id: userId },
    data: { creditsBalance: { increment: amount } },
  });
}

/**
 * The answer to a refused debit. `error` (not `code`) is the field
 * lib/api.ts's ApiError.code reads — the frontend switches on it to tell "no
 * plan" apart from "not enough credits" apart from the hourly rate limit, and
 * shows the matching message with a link to the Abonnement page.
 */
export function creditRefusalResponse(
  refusal: Extract<DebitResult, { ok: false }>,
  cost: number,
  requestId: string,
): NextResponse {
  return NextResponse.json(
    {
      error: refusal.reason,
      message:
        refusal.reason === 'INSUFFICIENT_CREDITS'
          ? 'Not enough credits for this request'
          : 'No active plan',
      cost,
      balance: refusal.balance,
    },
    {
      status: refusal.reason === 'INSUFFICIENT_CREDITS' ? 402 : 403,
      headers: { 'x-request-id': requestId },
    },
  );
}

/**
 * A version × size the grid has no verified price for (provider-cost.ts): the
 * request is refused before anything is debited, until the owner confirms it.
 */
export function priceNotVerifiedResponse(requestId: string): NextResponse {
  return NextResponse.json(
    { error: 'PRICE_NOT_VERIFIED', message: 'No verified price for this engine version and size' },
    { status: 409, headers: { 'x-request-id': requestId } },
  );
}

/**
 * Records a paid plan — called once an Order actually transitions to PAID
 * (reconcileMaketouOrder in payments/maketou.ts, reconcileChariowOrder in
 * payments/chariow.ts for older orders). Since 2026-12-05 the plan's
 * credits are ADDED to whatever is left (credits never expire, a purchase is
 * a top-up, as on Kie); `currentTier` becomes the plan just bought and
 * `tierPeriodStart` the purchase date. One atomic increment, so two
 * reconciles of different orders can never overwrite each other.
 */
export async function activateTier(
  prisma: Pick<PrismaClient, 'user'>,
  userId: string,
  tierId: PricingTierId,
): Promise<void> {
  const tier = getPricingTier(tierId);
  if (!tier) throw new Error(`activateTier: unknown tier ${tierId}`);
  await prisma.user.update({
    where: { id: userId },
    data: {
      currentTier: tier.id,
      tierPeriodStart: new Date(),
      creditsBalance: { increment: tier.creditsPerMonth },
    },
  });
}
