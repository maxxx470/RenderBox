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
export const CARD_PAYMENTS_ENABLED = true;

/**
 * The six countries Moneriz covers for mobile money, in XOF only — the same
 * list as MONERIZ_COUNTRIES in lib/server/payments/moneriz.ts, repeated here
 * because this file is client-safe and that one is `server-only`. A test
 * pins the two together so they cannot drift.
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
 * sent to a card checkout that did not work. Every other country gets the
 * card checkout (SasPay, else Moneriz). Nigeria, Liberia, Ethiopia and Cape
 * Verde showed one sale each, too little to move them.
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
 * SasPay's bank card (2026-12-09): its hosted page showed the card greyed
 * « Contactez-nous pour activer ce moyen de paiement » on the first real
 * session, crypto only. The « Payer par carte bancaire » button stays hidden
 * until SasPay activates the card — flip to true then, and redeploy.
 */
export const SASPAY_CARD_ENABLED = true; // owner: keep the button while SasPay activates the card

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
