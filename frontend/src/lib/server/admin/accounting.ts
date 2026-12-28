import 'server-only';
import type { PrismaClient } from '@prisma/client';
import {
  CHARIOW_FEE_RATE,
  KIE_PACK_CREDITS,
  KIE_PACK_USD,
  MAKETOU_FEE_RATE,
  MONERIZ_FEE_RATE,
  XOF_PER_CREDIT,
  XOF_PER_USD,
} from '@/lib/provider-cost';

// The accounts of the back-office (2026-10-17, owner: « mon chiffre
// d'affaires, ce que je gagne, tous les détails sur ce que je dépense … si je
// suis en faillite ou si je gagne »): what came in (PAID orders, counted on
// the day they were paid, as in insights.ts) against what went out, month by
// month, in FCFA.
//
// What goes out, since 2026-12-09 (owner: « quand tu achètes sur API, c'est à
// 5 $ … tu ne calcules pas ce que je dépense », « Chariot prend 15 % … fais
// bien les calculs »):
//  - the payment provider's cut on each sale: Maketou 8 % (since 2026-12-13),
//    Chariow 15 % (8 % payment fee + 7 % service fee on a Starter store),
//    Moneriz 5 %;
//  - the MONEY PAID to Kie for credits — each purchase is 5 $ for 1 000
//    credits — not the value of the credits the images used. Until that day
//    the page booked the credits used (credits × 3 FCFA), which hid what the
//    owner actually paid out; the credits used are still shown, as a figure,
//    not as an expense (that would count the same money twice);
//  - the fixed monthly costs listed below.
//
// Not counted, and said on the page: images made on the direct Google /
// OpenAI keys (their price is billed by those accounts, not recorded here).

// The dollar in FCFA (600, fixed by the owner on 2026-10-22), a credit in
// FCFA (3) and the providers' fees live in provider-cost.ts.
export { CHARIOW_FEE_RATE, MAKETOU_FEE_RATE, MONERIZ_FEE_RATE, XOF_PER_USD };

/**
 * Each payment provider's whole cut on a sale. An order whose provider is not
 * listed books what it recorded and nothing more, rather than a guessed figure.
 *
 * A Chariow order records its payment fee plus its service fee in
 * `commissionAmount`, so the fee booked is the larger of what the order
 * recorded and the provider's whole rate: never less than what the provider
 * really keeps. SasPay (2026-12-09) is deliberately NOT listed: its card fee
 * is not published, so a SasPay order books what SasPay itself reported
 * (requested − net, recorded by its reconcile) and nothing guessed.
 */
export const FEE_RATES: Readonly<Record<string, number>> = {
  // Every new checkout since 2026-12-13 (8 % of API carts; Maketou reports
  // no fee on the cart, so this rate is what the accounts book).
  maketou: MAKETOU_FEE_RATE,
  chariow: CHARIOW_FEE_RATE,
  moneriz: MONERIZ_FEE_RATE,
};

/**
 * Every Kie purchase up to 2026-12-27, on its real day, copied from the
 * transactions of kie.ai/billing (owner, 2026-12-27: « tu n'as pas
 * comptabilisé les achats de crédit »): until then the page only knew what
 * was typed in « Stock Kie », and nothing had been since October. The two
 * purchases of March 2026 are left out: older than RenderPro (the owner
 * declared three on 2026-12-09, and these are the first three below).
 */
export const KIE_PURCHASES: readonly { at: string; usd: number; credits: number }[] = [
  ...[
    '2026-10-17T18:58:00.000Z',
    '2026-11-23T18:51:16.000Z',
    '2026-12-04T08:41:01.000Z',
    '2026-12-15T12:10:53.000Z',
    '2026-12-16T12:20:21.000Z',
    '2026-12-16T12:20:31.000Z',
    '2026-12-16T12:20:37.000Z',
  ].map((at) => ({ at, usd: KIE_PACK_USD, credits: KIE_PACK_CREDITS })),
  // Told by the owner the day it was made, just before the purchases started
  // to be found on their own (kie-topup-watch.ts).
  { at: '2026-12-28T15:59:00.000Z', usd: 50, credits: 10_000 },
];

/** A purchase recorded before this moment is one of the list above, not one
 *  more; from here on the recorded ones count — found by kie-topup-watch.ts
 *  when Kie's balance rises, or typed in « Stock Kie ». */
export const KIE_PURCHASES_UNTIL = new Date('2026-12-28T15:59:00.000Z');

/** What the owner pays every month whatever the sales (hosting, domain,
 *  tools), in dollars, from the month it started (YYYY-MM). Empty until the
 *  owner lists them — the page says so. */
export const FIXED_COSTS: readonly { label: string; usdPerMonth: number; since: string }[] = [];

export interface Ledger {
  revenueXof: number;
  orders: number;
  providerFeeXof: number;
  /** Money paid to Kie for credits on the period — the Kie expense. */
  kieXof: number;
  /** How many Kie purchases that is. */
  kiePurchases: number;
  /** Value of the credits the images and videos used (credits × 3 FCFA): a figure, not
   *  an expense — the money left when the credits were bought. */
  kieUsedXof: number;
  kieCredits: number;
  kieImages: number;
  /** Images made on the direct Google / OpenAI keys: cost not recorded. */
  directImages: number;
  fixedXof: number;
  expensesXof: number;
  resultXof: number;
}

export type AccountingPeriod = 'month' | 'lastMonth' | 'year' | 'all';

export interface Accounting {
  periods: Record<AccountingPeriod, Ledger>;
  /** The last 12 months, oldest first (YYYY-MM). */
  months: ({ key: string } & Ledger)[];
  xofPerUsd: number;
  /** Chariow's whole cut, for the page's caption. */
  feeRate: number;
  kiePack: { usd: number; credits: number; xof: number };
  fixedCosts: { label: string; xofPerMonth: number }[];
}

const monthKey = (d: Date) => d.toISOString().slice(0, 7);

function emptyLedger(): Ledger {
  return {
    revenueXof: 0,
    orders: 0,
    providerFeeXof: 0,
    kieXof: 0,
    kiePurchases: 0,
    kieUsedXof: 0,
    kieCredits: 0,
    kieImages: 0,
    directImages: 0,
    fixedXof: 0,
    expensesXof: 0,
    resultXof: 0,
  };
}

/** Adds b into a and returns a (the totals are rounded once, at the end). */
function add(a: Ledger, b: Ledger): Ledger {
  for (const k of Object.keys(a) as (keyof Ledger)[]) a[k] += b[k];
  return a;
}

function settle(l: Ledger): Ledger {
  const expenses = l.providerFeeXof + l.kieXof + l.fixedXof;
  return {
    ...l,
    providerFeeXof: Math.round(l.providerFeeXof),
    kieXof: Math.round(l.kieXof),
    kieUsedXof: Math.round(l.kieUsedXof),
    kieCredits: Math.round(l.kieCredits * 100) / 100,
    fixedXof: Math.round(l.fixedXof),
    expensesXof: Math.round(expenses),
    resultXof: Math.round(l.revenueXof - expenses),
  };
}

/** The provider's whole cut on one order (see FEE_RATES). */
export function orderFeeXof(o: {
  amount: number;
  provider: string;
  commissionAmount: number | null;
}): number {
  const recorded = o.commissionAmount !== null && o.commissionAmount > 0 ? o.commissionAmount : 0;
  return Math.max(recorded, o.amount * (FEE_RATES[o.provider] ?? 0));
}

export async function computeAccounting(
  prisma: PrismaClient,
  now: Date = new Date(),
  fixedCosts: readonly { label: string; usdPerMonth: number; since: string }[] = FIXED_COSTS,
): Promise<Accounting> {
  const [orders, nodes, topUps, videos] = await Promise.all([
    prisma.order.findMany({
      where: { status: 'PAID', currency: 'XOF' },
      select: {
        amount: true,
        provider: true,
        commissionAmount: true,
        paidAt: true,
        createdAt: true,
      },
    }),
    prisma.renderNode.findMany({
      where: {
        kind: 'GENERATED',
        OR: [{ providerCredits: { not: null } }, { engineVersion: null }],
      },
      select: { createdAt: true, engine: true, engineVersion: true, providerCredits: true },
    }),
    prisma.kieTopUp.findMany({ select: { amountUsd: true, createdAt: true } }),
    prisma.videoJob.findMany({
      where: { providerCredits: { not: null } },
      select: { createdAt: true, providerCredits: true },
    }),
  ]);

  const byMonth = new Map<string, Ledger>();
  const at = (key: string) => {
    let l = byMonth.get(key);
    if (!l) byMonth.set(key, (l = emptyLedger()));
    return l;
  };

  for (const o of orders) {
    const l = at(monthKey(o.paidAt ?? o.createdAt));
    l.revenueXof += o.amount;
    l.orders++;
    l.providerFeeXof += orderFeeXof(o);
  }
  for (const n of nodes) {
    const l = at(monthKey(n.createdAt));
    if (n.providerCredits !== null) {
      l.kieCredits += n.providerCredits;
      l.kieUsedXof += n.providerCredits * XOF_PER_CREDIT;
      l.kieImages++;
    } else if (!n.engineVersion && n.engine) {
      l.directImages++;
    }
  }
  for (const v of videos ?? []) {
    if (v.providerCredits === null) continue;
    const l = at(monthKey(v.createdAt));
    l.kieCredits += v.providerCredits;
    l.kieUsedXof += v.providerCredits * XOF_PER_CREDIT;
  }

  // The Kie purchases, on the day they were made: the known ones, then what
  // « Stock Kie » recorded since.
  const purchases = [
    ...KIE_PURCHASES.map((p) => ({ at: new Date(p.at), usd: p.usd })),
    ...(topUps ?? [])
      .filter((t) => t.createdAt >= KIE_PURCHASES_UNTIL)
      .map((t) => ({ at: t.createdAt, usd: t.amountUsd })),
  ];
  for (const p of purchases) {
    const l = at(monthKey(p.at));
    l.kieXof += p.usd * XOF_PER_USD;
    l.kiePurchases++;
  }

  // The last 12 months always exist, even empty, for the chart.
  const thisMonth = monthKey(now);
  const chartKeys: string[] = [];
  for (let i = 11; i >= 0; i--) {
    chartKeys.push(monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))));
  }
  for (const k of chartKeys) at(k);

  // Fixed costs: every month from their start up to this one.
  for (const c of fixedCosts) {
    const [y, m] = c.since.split('-').map(Number);
    for (let d = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, 1)); monthKey(d) <= thisMonth; ) {
      at(monthKey(d)).fixedXof += c.usdPerMonth * XOF_PER_USD;
      d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    }
  }

  const lastMonth = chartKeys[10] ?? thisMonth;
  const year = thisMonth.slice(0, 4);
  const sum = (keep: (k: string) => boolean) => {
    const total = emptyLedger();
    for (const [k, l] of byMonth) if (k <= thisMonth && keep(k)) add(total, l);
    return settle(total);
  };

  return {
    periods: {
      month: sum((k) => k === thisMonth),
      lastMonth: sum((k) => k === lastMonth),
      year: sum((k) => k.startsWith(year)),
      all: sum(() => true),
    },
    months: chartKeys.map((key) => ({ key, ...settle({ ...at(key) }) })),
    xofPerUsd: Math.round(XOF_PER_USD * 100) / 100,
    // The provider of new sales (Maketou since 2026-12-13), shown on the
    // fee line; each order is still priced at its own provider's rate.
    feeRate: MAKETOU_FEE_RATE,
    kiePack: {
      usd: KIE_PACK_USD,
      credits: KIE_PACK_CREDITS,
      xof: Math.round(KIE_PACK_USD * XOF_PER_USD),
    },
    fixedCosts: fixedCosts.map((c) => ({
      label: c.label,
      xofPerMonth: Math.round(c.usdPerMonth * XOF_PER_USD),
    })),
  };
}
