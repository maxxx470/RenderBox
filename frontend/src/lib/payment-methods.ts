/**
 * What we are allowed to SAY about how a customer can pay.
 *
 * The checkout deliberately named no payment method until 2026-11-03: Moneriz's
 * own page decides what it offers, and promising a bank card that is not
 * activated would have been a lie on our side. Mobile money is now proven —
 * a real test payment went through on Togolese operators on 2026-11-03 — so
 * the pricing surfaces say so (owner: « maintenant qu'on est sûr que le mobile
 * money fonctionne, tu dois mettre ça »).
 *
 * The card is NOT proven. It runs through Stripe, is OFF by default on every
 * new Moneriz account, and is granted only after Moneriz reviews the business.
 * The request was sent on 2026-11-03 and the decision is theirs.
 *
 * **This file is the one line to change when that decision lands** (owner:
 * « il suffit juste qu'on nous confirme »). It is a constant and not an env
 * var on purpose: the copy it switches is a public claim about what the
 * product accepts, so it belongs in the repo, in a commit, reviewable — not
 * in a dashboard where it could be flipped without the wording being re-read.
 * Never name it `NEXT_PUBLIC_MONERIZ_*` either: no Moneriz value should ever
 * carry a public prefix, even a harmless one.
 */

/**
 * Turned on 2026-11-03, the day Moneriz approved the identity file and then
 * the card activation (owner: « maintenant la carte fonctionne »). Set it
 * back to `false` and redeploy if the card ever stops being offered — the
 * copy must never promise a method Moneriz's own page does not show.
 */
// Off from 2026-12-13 morning while Chariow's card checkout was blocked; ON
// again the same day when the checkout moved to Maketou (owner), whose hosted
// page offers Visa / Mastercard (XOF, USD, EUR), mobile money and crypto
// (USDT / USDC) — checked by hand on the real page. The sentence it picks
// also says that the payment page may add 2 % of provider fees (owner asked
// for it to be stated). Set it back to `false` if Maketou's page ever stops
// offering the card.
export const CARD_PAYMENTS_ENABLED = true;

/**
 * The six countries Moneriz covered for mobile money, in XOF only (Moneriz's
 * code was deleted on 2026-12-13; the list stays as the base of Chariow's).
 *
 * We name the COUNTRIES and never the operators: the operators differ per
 * country, Moneriz syncs its catalogue every 72 h, and its own page lists
 * whatever is actually available at that moment. Printing « Moov Money,
 * Wave… » here would be a claim we cannot keep true.
 */
export const MOBILE_MONEY_COUNTRIES = ['BJ', 'BF', 'CI', 'ML', 'SN', 'TG'] as const;

/**
 * The countries whose visitors pay on CHARIOW, by mobile money (2026-12-09,
 * owner: « on doit d'abord faire la liste des pays qui n'ont pas accès à
 * Mobile Money »). Read on the owner's own Chariow stores, 1 152 paid sales
 * from September to December 2026: mobile money succeeded in CI, BJ, TG, CM,
 * BF, CD and SN (8 sales or more each), GA, GN and ML (a few), and NE and CG
 * have paid sales too. Until that day only Moneriz's six were kept on
 * Chariow, so a Cameroonian — 102 mobile-money sales on those stores — was
 * sent to a card checkout that did not work. Nigeria, Liberia, Ethiopia and
 * Cape Verde showed one sale each, too little to move them. Since 2026-12-13
 * every new checkout goes to Maketou and the pricing copy no longer names
 * countries (Maketou's own page lists what it offers); the list is kept as
 * the record of where mobile money was proven on Chariow.
 */
export const CHARIOW_MOBILE_MONEY_COUNTRIES = [
  ...MOBILE_MONEY_COUNTRIES,
  'CM',
  'CD',
  'CG',
  'GA',
  'GN',
  'NE',
] as const;

/**
 * The countries whose checkout opens on CHARIOW instead of Maketou
 * (2027-01-02, owner: « remettre le code, mais seulement couvrir les pays qui
 * sont mal couverts par Maketou »). Read that day on both providers' real
 * pages: Maketou offers only the card and crypto in all nine. Chariow
 * offers Cash Plus (MA), Airtel and Moov (TD), Orange (CF, GW), MVola, Orange,
 * Airtel and the card (MG), M-Pesa (ET, LS), Afri Money (GM), the card and a
 * bank transfer (ZA). Chariow shows NO card outside MG and ZA.
 * ET, GM, GW, LS and ZA were added the same day after a reading of every
 * African country on both pages; elsewhere either Maketou has mobile money or
 * neither has (DZ, TN, EG, MR, KM, DJ, BI, AO, LR…: the card stays).
 * The customer never sees the choice: same button, same form.
 */
export const CHARIOW_COUNTRIES = ['MA', 'TD', 'CF', 'MG', 'ET', 'GM', 'GW', 'LS', 'ZA'] as const;

/** Chariow requires a phone; a promo code stays on Maketou, whose price is
 *  ours to send (a Chariow product has one fixed price). */
export function paysOnChariow(country: string, promoCode?: string): boolean {
  return (
    !promoCode?.trim() &&
    (CHARIOW_COUNTRIES as readonly string[]).includes(country.trim().toUpperCase())
  );
}

/** Which sentence the pricing surfaces show, given the card's real state. */
export function paymentMethodsNoteKey(): 'tarifs.methodsNote' | 'tarifs.methodsNoteWithCard' {
  return CARD_PAYMENTS_ENABLED ? 'tarifs.methodsNoteWithCard' : 'tarifs.methodsNote';
}

/**
 * The landing hero's own pill, the red « Paiement » badge under the title.
 *
 * It reads « Pas de carte bancaire ? Le mobile money suffit » — reassuring
 * while the card is off, and FALSE the day it is on, because it tells a
 * reader there is no card. It follows the same constant so the two can never
 * disagree: a landing that offers a card and a pill that denies it is worse
 * than either alone.
 */
export function heroPaymentPillKey(): 'landing.heroNoCard' | 'landing.heroWithCard' {
  return CARD_PAYMENTS_ENABLED ? 'landing.heroWithCard' : 'landing.heroNoCard';
}
