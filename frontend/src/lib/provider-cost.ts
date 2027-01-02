// THE cost grid of RenderPro (2026-10-22, owner — « Phase 2 : les crédits du
// site deviennent de VRAIS crédits Kie »): one site credit is one Kie credit,
// no conversion. Every paid action debits exactly what Kie charges for the
// engine VERSION and the size used — no rounding, no minimum, no tier, the same
// price for everyone, administrators included. The debit (the routes), the
// send buttons, the plan cards, the assistant, /llms.txt and the admin read
// this file and nothing else; no cost constant lives anywhere else.
//
// Not `server-only`: the command bar shows the price before the click. The
// server still prices every request itself, from the engine, version and size
// it validated — never from a figure the client sends.
import type { PricingTier } from '@/lib/pricing-tiers';
import {
  DEFAULT_ENGINE_VERSION,
  type EngineVersionKey,
} from '@/lib/server/generation/engine-versions';
import { ENGINE_LABELS } from '@/lib/server/generation/engine-labels';
import type { EngineName } from '@/lib/server/generation/engines/types';
import {
  DEFAULT_RESOLUTION,
  RESOLUTION_KEYS,
  type ResolutionKey,
} from '@/lib/server/generation/resolutions';

// ── Configurable constants (owner, 2026-10-22) ──────────────────────────────
/** What one Kie credit costs: 200 credits for 1 $ (kie.ai/pricing). */
export const KIE_USD_PER_CREDIT = 0.005;
/** The dollar in FCFA, fixed by the owner for the accounts. */
export const XOF_PER_USD = 600;
/** One credit in FCFA (0.005 $ × 600 = 3 FCFA). */
export const XOF_PER_CREDIT = KIE_USD_PER_CREDIT * XOF_PER_USD;
/**
 * Moneriz's commission, the only provider since 2026-11-02: 5 % deducted
 * from the payout (6 000 in, 300 of fee, 5 700 to the wallet), where the
 * previous provider's 8 % was ADDED to the customer's total. So the plans
 * gained three points of net margin and the customer pays the advertised
 * price.
 */
export const MONERIZ_FEE_RATE = 0.05;
/**
 * Chariow's cut on every sale, the provider since 2026-11-28 (mobile money):
 * 15 % on its Starter plan, which a store keeps until it has sold 5 000 $ in
 * all — then 10 % (Growth), down to 9 % past 15 000 $ (Scale). Chariow's own
 * help, « Quelle est la tarification appliquée sur Chariow ? », read
 * 2026-12-09, and the owner's real sales agree: 8 % of payment fee
 * (`payment.fee`) plus the service fee (`settlement.service_fee`), 7 % on a
 * Starter store (3 000 sold → 2 550 paid out), 2 % on one past 5 000 $. The
 * RenderPro store is far from 5 000 $: 15 %, as the owner said. Each order now
 * records its real cut (chariow.ts), so the rate is only the fallback.
 */
export const CHARIOW_FEE_RATE = 0.15;
/**
 * Maketou's cut, the provider of every new checkout since 2026-12-13: 8 % of
 * the transaction on carts created through its API (docs-api.maketou.com,
 * « Tarification », read that day). Its payment page (Paystral) also adds
 * about 2 % ON TOP, paid by the customer (6 000 shown → 6 120 asked), which
 * is not ours to book. Kept beside CHARIOW_FEE_RATE, which still prices the
 * Chariow orders.
 */
export const MAKETOU_FEE_RATE = 0.08;
/** The commission of the provider now in use — what `planMargin` charges a
 *  plan against. Maketou since 2026-12-13 (Chariow from 2026-11-28). One
 *  line to change if the provider ever changes again. */
export const PROVIDER_FEE_RATE = MAKETOU_FEE_RATE;
/** One Kie purchase: the owner always buys 5 $, which is 1 000 credits
 *  (owner, 2026-12-09: « c'est toujours à 5 $ que j'ai acheté »). */
export const KIE_PACK_USD = 5;
export const KIE_PACK_CREDITS = KIE_PACK_USD / KIE_USD_PER_CREDIT;
/** What the materials-sheet analysis cost (2026-10-19 → 23). The analysis is gone
 *  (2026-10-23): only used to refund one that was started and never finished. */
export const SHEET_COST = 2;
/** A message to the team (the assistant panel). */
export const ASSISTANT_COST: number = 0;

/**
 * Kie credits per image, for every engine version × size. `null` = no
 * verified price: that combination is refused (409 PRICE_NOT_VERIFIED) until
 * the owner confirms a price. Where each figure comes from:
 *  - visio-nb3 (Nano Banana 3, the default since 2026-12-10):
 *    kie.ai/nano-banana-3, read that day (4 / 6 / 9, the price of 2.1, and 18 at 8K, its own size);
 *  - visio-2-1 (Nano Banana 2.1, the default until then): kie.ai/nano-banana-2-1, read on
 *    2026-10-22 (4 / 6 / 9), and 4 billed for a 1K render on 2026-10-21;
 *  - pixel-2-5 (GPT Image 2.5 Sunburst, ChatGPT today): billed in the paid
 *    tests of 2026-10-17 (6 / 10 / 16), 6 and 16 seen again on the renders;
 *  - visio-pro (Nano Banana Pro, the default until 2026-10-19): billed 2026-10-17
 *    (18 / 18 / 24);
 *  - visio-3 (Seedream 5.0 Pro, Nano Banana 2026-10-19 → 20): kie.ai's price and the
 *    renders, 7 at 1K, 14 at 2K; 4K asks Kie for a 2K render (enlarged after).
 * The other versions are no longer offered (resolveEngineVersion only runs
 * each engine's default) and have no verified price.
 */
export const KIE_PRICES: Record<EngineVersionKey, Record<ResolutionKey, number | null>> = {
  'visio-1': { '1k': null, '2k': null, '4k': null, '8k': null },
  'visio-pro': { '1k': 18, '2k': 18, '4k': 24, '8k': null },
  'visio-2': { '1k': null, '2k': null, '4k': null, '8k': null },
  'visio-2-1': { '1k': 4, '2k': 6, '4k': 9, '8k': null },
  'visio-2-lite': { '1k': null, '2k': null, '4k': null, '8k': null },
  'visio-3': { '1k': 7, '2k': 14, '4k': 14, '8k': null },
  'visio-nb3': { '1k': 4, '2k': 6, '4k': 9, '8k': 18 },
  'pixel-1-5': { '1k': null, '2k': null, '4k': null, '8k': null },
  'pixel-2': { '1k': null, '2k': null, '4k': null, '8k': null },
  'pixel-2-5': { '1k': 6, '2k': 10, '4k': 16, '8k': null },
};

/**
 * « Agrandir en 4K » (2026-12-10): Kie's own upscaler, kie.ai/image-upscaler
 * read that day: 4 credits up to 16.78 megapixels out. engines/upscale.ts
 * never asks for more, so this is always the tier billed.
 */
export const UPSCALE_COST = 4;

/** The version a request runs on: the one resolved, else the engine's default
 *  (the direct engines, without Kie, are priced like it). */
export function priceVersion(engine: EngineName, version?: EngineVersionKey | null) {
  return version ?? DEFAULT_ENGINE_VERSION[engine];
}

/**
 * What `count` images cost, in credits — or null when that version × size has
 * no verified price. Exactly the grid times the count.
 */
export function requestPrice(
  engine: EngineName,
  resolution: ResolutionKey | null | undefined,
  count = 1,
  version?: EngineVersionKey | null,
): number | null {
  const unit = KIE_PRICES[priceVersion(engine, version)][resolution ?? DEFAULT_RESOLUTION];
  return unit === null ? null : unit * Math.max(0, count);
}

/** One combination the interface offers: each engine's default version. */
export interface OfferedPrice {
  engine: EngineName;
  version: EngineVersionKey;
  resolution: ResolutionKey;
  credits: number;
}

/** Every engine × size the command bar offers, with its price. */
export function offeredPrices(): OfferedPrice[] {
  const out: OfferedPrice[] = [];
  for (const engine of Object.keys(DEFAULT_ENGINE_VERSION) as EngineName[]) {
    const version = DEFAULT_ENGINE_VERSION[engine];
    for (const resolution of RESOLUTION_KEYS) {
      const credits = KIE_PRICES[version][resolution];
      if (credits !== null) out.push({ engine, version, resolution, credits });
    }
  }
  return out;
}

/** Whether an engine renders at that size (8K: Nano Banana only). */
export function isSizeOffered(engine: EngineName, resolution: ResolutionKey): boolean {
  return KIE_PRICES[DEFAULT_ENGINE_VERSION[engine]][resolution] !== null;
}

/** The size chosen, or 4K when this engine does not go that far. */
export function sizeFor(engine: EngineName, resolution: ResolutionKey): ResolutionKey {
  return isSizeOffered(engine, resolution) ? resolution : '4k';
}

/**
 * The price shown before a render (the send button, the check before
 * sending): the default version of the engine, which is what the server runs.
 * Every offered combination is priced (a test checks it), so this is a number.
 */
export function offeredPrice(engine: EngineName, resolution: ResolutionKey, count = 1): number {
  return requestPrice(engine, resolution, count) ?? Number.NaN;
}

/** How many images a number of credits buys: with the dearest offered
 *  combination up to 4K (min) and the cheapest (max). */
export function imageRange(credits: number): { min: number; max: number } {
  const costs = offeredPrices()
    // 8K is a print size, not an everyday render.
    .filter((p) => p.resolution !== '8k')
    .map((p) => p.credits);
  if (costs.length === 0) return { min: 0, max: 0 };
  return {
    min: Math.floor(credits / Math.max(...costs)),
    max: Math.floor(credits / Math.min(...costs)),
  };
}

/** Kie credits in dollars and in FCFA. */
export function creditsValue(credits: number): { usd: number; xof: number } {
  return { usd: credits * KIE_USD_PER_CREDIT, xof: credits * XOF_PER_CREDIT };
}

/**
 * The margin a plan guarantees even if every credit is spent: what its
 * credits cost on Kie against its price, then less the payment provider's
 * commission (`PROVIDER_FEE_RATE`, Maketou's 8 % since 2026-12-13): the
 * owner's fixed gross margins (75 / 70 / 66.7 %) are what the plans are
 * designed around, and the provider's cut comes out of them.
 */
export function planMargin(tier: Pick<PricingTier, 'priceXof' | 'creditsPerMonth'>): {
  kieCostXof: number;
  gross: number;
  net: number;
} {
  const kieCostXof = tier.creditsPerMonth * XOF_PER_CREDIT;
  const gross = 1 - kieCostXof / tier.priceXof;
  return { kieCostXof, gross, net: gross - PROVIDER_FEE_RATE };
}

/**
 * Kie's `creditsConsumed` in Kie credits. It came back in tenths of a credit
 * until 2026-10-19 (60 for a 6-credit image) and in credits on 2026-10-21 (4
 * for a 4-credit image): the unit is read against the grid's price — the
 * reading closer to the expected price wins. Without an expected price the
 * value is kept as is.
 */
export function normalizeKieCredits(raw: number, expected: number | null): number {
  if (!Number.isFinite(raw) || raw < 0) return raw;
  if (expected === null || expected <= 0) return raw;
  const tenths = raw / 10;
  return Math.abs(tenths - expected) < Math.abs(raw - expected) ? tenths : raw;
}

/** The offered prices in one sentence, for the assistant and /llms.txt
 *  (« Nano Banana : 4 crédits en 1K, 6 en 2K, 9 en 4K ; ChatGPT : … »). */
export function describePrices(locale: 'fr' | 'en'): string {
  const byEngine = new Map<EngineName, OfferedPrice[]>();
  for (const p of offeredPrices()) byEngine.set(p.engine, [...(byEngine.get(p.engine) ?? []), p]);
  const unit = locale === 'fr' ? 'crédits' : 'credits';
  const at = locale === 'fr' ? 'en' : 'at';
  return [...byEngine.entries()]
    .map(([engine, prices]) => {
      const parts = prices.map(
        (p, i) => `${p.credits}${i === 0 ? ` ${unit}` : ''} ${at} ${p.resolution.toUpperCase()}`,
      );
      return `${ENGINE_LABELS[engine].name[locale]}${locale === 'fr' ? ' :' : ':'} ${parts.join(', ')}`;
    })
    .join(locale === 'fr' ? ' ; ' : '; ');
}

// ── Video (2026-11-07, owner's « Cahier de référence — AI VIDEO GENERATION »)
// Prices read on kie.ai/pricing and on each model's page the same day. They
// live here and not in video-models.ts because of this file's own rule: no
// cost constant lives anywhere else.
//
// ⚠ NONE of these figures has been billed to our account yet. Kie publishes a
// « from » price — the lowest option of a model, typically its smallest size —
// and the real charge for a 1080p clip can be higher. So two safeguards, and
// they are the reason `videoPrice` can return null:
//   1. only the combinations priced below are sellable; anything else is
//      refused with PRICE_NOT_VERIFIED, exactly as an unverified image
//      version is. The offered resolutions are therefore the cheap ones until
//      a paid test says what the others really cost.
//   2. the debit is an ESTIMATE. Kie returns `creditsConsumed` on the finished
//      task, so the caller reconciles: less than estimated is refunded, more
//      than estimated is recorded and logged — never silently absorbed.
// A per-second engine multiplies by the duration, a per-video engine does not,
// which is why the two shapes are distinct rather than one number with a flag.

/** How an engine bills. `second` × the clip's length, `video` as a flat sum
 *  looked up by `${duration}|${resolution}`. */
export type VideoBilling =
  | {
      unit: 'second';
      creditsPerSecond: number;
      /** The rate with the soundtrack on, for an engine that bills it apart. */
      creditsPerSecondWithAudio?: number;
      /** The rate of a size that costs more than the base one. */
      creditsPerSecondAt?: Readonly<Record<string, number>>;
      resolutions: readonly string[];
    }
  | { unit: 'video'; credits: Readonly<Record<string, number>> };

/**
 * The grid. A combination absent from it has no verified price and is refused.
 *  - veo-3-1: per video, the Lite tier at 1080p, 35 credits (kie.ai/veo-3-1,
 *    read 2026-12-15). Kie retired Fast (65) and Quality on 2026-12-09.
 *  - seedance-2-5 / kling-3-0: per second, at the base size only.
 *  - wan-2-7: per second, 16 at 720p and 24 at 1080p (kie.ai/pricing, read
 *    2027-01-02).
 *  - kling-3-0: the sound is billed apart, 15.1 a second without it and 22.7
 *    with it (kie.ai/kling-3-0, and 68.1 really billed for 3 s on 2026-12-12).
 *  - gemini-omni-1-2: per second, 9 at 720p and 10 at 1080p (kie.ai/pricing,
 *    read 2027-01-02). 4k (22) is left out until a real clip has been made.
 *  - hailuo-2-3: per video, the Standard tier's three real pairs (10 s does
 *    not exist at 1080P, which is why that key is absent rather than null).
 *  - gemini-omni: per video, flat.
 */
export const VIDEO_PRICES: Readonly<Record<string, VideoBilling>> = {
  'veo-3-1': { unit: 'video', credits: { '4|1080p': 35, '6|1080p': 35, '8|1080p': 35 } },
  'seedance-2-5': { unit: 'second', creditsPerSecond: 17, resolutions: ['720p'] },
  'kling-3-0': {
    unit: 'second',
    creditsPerSecond: 15.1,
    creditsPerSecondWithAudio: 22.7,
    resolutions: ['std'],
  },
  'wan-2-7': {
    unit: 'second',
    creditsPerSecond: 16,
    creditsPerSecondAt: { '1080p': 24 },
    resolutions: ['720p', '1080p'],
  },
  'gemini-omni-1-2': {
    unit: 'second',
    creditsPerSecond: 9,
    creditsPerSecondAt: { '1080p': 10 },
    resolutions: ['720p', '1080p'],
  },
  'hailuo-2-3': {
    unit: 'video',
    credits: { '6|768P': 30, '10|768P': 50, '6|1080P': 50 },
  },
  'gemini-omni': {
    unit: 'video',
    credits: { '4|720p': 63, '6|720p': 63, '8|720p': 63, '10|720p': 63 },
  },
};

/**
 * What one clip costs, in credits — or null when that engine × duration ×
 * size has no verified price, which the route turns into 409
 * PRICE_NOT_VERIFIED. Rounded UP: a fraction of a credit charged to us must
 * never be a fraction we failed to charge (Kling bills 15.1 a second).
 * `audio` defaults to on, the dearer rate: a caller that forgets it can only
 * over-estimate, never sell a clip under its cost.
 */
export function videoPrice(
  model: string,
  duration: number,
  resolution: string,
  audio = true,
): number | null {
  const billing = VIDEO_PRICES[model];
  if (!billing) return null;
  if (billing.unit === 'video') {
    return billing.credits[`${duration}|${resolution}`] ?? null;
  }
  if (!billing.resolutions.includes(resolution)) return null;
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const base = billing.creditsPerSecondAt?.[resolution] ?? billing.creditsPerSecond;
  const rate = audio ? (billing.creditsPerSecondWithAudio ?? base) : base;
  return Math.ceil(rate * duration);
}

/**
 * The gap between what we charged the user and what Kie really charged us.
 * Positive = we over-estimated and owe a refund; negative = the clip cost
 * more than we sold it for, which the admin must see rather than discover in
 * the monthly accounts.
 */
export function videoPriceGap(estimated: number, actual: number | null): number {
  if (actual === null || !Number.isFinite(actual) || actual < 0) return 0;
  return estimated - actual;
}
