// What the site is allowed to CLAIM about paying.
//
// This is a published promise, not a label: a customer who reads « carte
// bancaire » and cannot pay by card has been lied to. Since 2026-12-13 the
// checkout is Maketou's hosted page, which offers the card (checked by hand
// that day), so these tests pin the copy to that real state rather than to
// whoever edited the dictionary last.
import { describe, it, expect } from 'vitest';
import {
  CARD_PAYMENTS_ENABLED,
  CHARIOW_MOBILE_MONEY_COUNTRIES,
  MOBILE_MONEY_COUNTRIES,
  heroPaymentPillKey,
  paymentMethodsNoteKey,
} from './payment-methods';
import fr from './i18n/dictionaries/fr';
import en from './i18n/dictionaries/en';

describe('the payment-methods copy', () => {
  it('names a card only in the sentence meant for an activated card', () => {
    // The default sentence must never promise the card.
    expect(fr['tarifs.methodsNote']).not.toMatch(/par carte/i);
    expect(en['tarifs.methodsNote']).not.toMatch(/by bank card|by card/i);
    // ...and must say plainly that it is missing, rather than stay silent.
    expect(fr['tarifs.methodsNote']).toMatch(/carte bancaire n’est pas encore/i);
    expect(en['tarifs.methodsNote']).toMatch(/not available yet/i);
    // The other one is the one to switch to once Moneriz confirms.
    expect(fr['tarifs.methodsNoteWithCard']).toMatch(/carte bancaire/i);
    expect(en['tarifs.methodsNoteWithCard']).toMatch(/bank card/i);
  });

  it('shows the card sentence since Maketou (2026-12-13), the no-card one only if it goes off', () => {
    expect(CARD_PAYMENTS_ENABLED).toBe(true);
    expect(paymentMethodsNoteKey()).toBe(
      CARD_PAYMENTS_ENABLED ? 'tarifs.methodsNoteWithCard' : 'tarifs.methodsNote',
    );
  });

  it('names card, mobile money and crypto, and the 2 % provider fee (owner, 2026-12-13)', () => {
    expect(fr['tarifs.methodsNoteWithCard']).toMatch(/Visa, Mastercard/);
    expect(en['tarifs.methodsNoteWithCard']).toMatch(/Visa, Mastercard/);
    for (const d of [fr, en]) {
      for (const sentence of [d['tarifs.methodsNote'], d['tarifs.methodsNoteWithCard']]) {
        expect(sentence).toMatch(/Mobile Money/);
        expect(sentence).toMatch(/crypto/i);
        expect(sentence).toMatch(/2 ?%/);
      }
    }
    // The shown sentence never says the card is missing.
    expect(fr[paymentMethodsNoteKey()]).not.toMatch(/pas encore disponible/i);
    expect(en[paymentMethodsNoteKey()]).not.toMatch(/not available yet/i);
  });

  it('never names an operator', () => {
    for (const d of [fr, en]) {
      for (const sentence of [d['tarifs.methodsNote'], d['tarifs.methodsNoteWithCard']]) {
        // Moneriz syncs its operator catalogue every 72 h and its own page
        // lists what is really available: naming one here would be a claim
        // we cannot keep true.
        expect(sentence).not.toMatch(/moov|wave|orange money|mixx|mtn|chariow|maketou|paystral/i);
      }
    }
    expect(MOBILE_MONEY_COUNTRIES).toHaveLength(6);
    expect([...MOBILE_MONEY_COUNTRIES].sort()).toEqual(['BF', 'BJ', 'CI', 'ML', 'SN', 'TG']);
    // Chariow's own list (2026-12-09), kept as a record.
    expect([...CHARIOW_MOBILE_MONEY_COUNTRIES].sort()).toEqual([
      'BF',
      'BJ',
      'CD',
      'CG',
      'CI',
      'CM',
      'GA',
      'GN',
      'ML',
      'NE',
      'SN',
      'TG',
    ]);
  });
});

describe('the landing hero pill', () => {
  it('denies the card only while the card is really off', () => {
    // « Pas de carte bancaire ? Le mobile money suffit » reassures a reader
    // today and lies the day the card is activated, so it must follow the
    // same constant as the pricing copy — a landing that offers a card and a
    // pill that denies it is worse than either alone.
    expect(heroPaymentPillKey()).toBe(
      CARD_PAYMENTS_ENABLED ? 'landing.heroWithCard' : 'landing.heroNoCard',
    );
    expect(fr['landing.heroNoCard']).toMatch(/pas de carte/i);
    expect(en['landing.heroNoCard']).toMatch(/no bank card/i);
    expect(fr['landing.heroWithCard']).toMatch(/carte bancaire/i);
    expect(fr['landing.heroWithCard']).not.toMatch(/pas de carte/i);
    expect(en['landing.heroWithCard']).toMatch(/bank card/i);
    expect(en['landing.heroWithCard']).not.toMatch(/no bank card/i);
    // On since Maketou: the landing must not deny the card.
    expect(heroPaymentPillKey()).toBe('landing.heroWithCard');
  });
});
