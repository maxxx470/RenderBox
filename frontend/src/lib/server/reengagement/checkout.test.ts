import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import {
  CHECKOUT_ANNOUNCE_ENABLED,
  CHECKOUT_KINDS,
  CHECKOUT_RELANCES_ENABLED,
  CHECKOUT_RELANCE_SINCE,
  checkoutBody,
  checkoutEmail,
  pickCheckoutRelance,
  type CheckoutAttempt,
} from './checkout';

const H = 3600_000;
const D = 24 * H;
const after = (ms: number) => new Date(CHECKOUT_RELANCE_SINCE.getTime() + ms);
const att = (over: Partial<CheckoutAttempt> = {}): CheckoutAttempt => ({
  id: 'o1',
  status: 'PENDING',
  createdAt: after(D),
  tier: 'standard',
  failureReason: null,
  ...over,
});
const facts = (o: Partial<Parameters<typeof pickCheckoutRelance>[0]> = {}) => ({
  hasPaid: false,
  attempts: [att()],
  sent: [],
  lastSupportMessageAt: null,
  ...o,
});

describe('pickCheckoutRelance', () => {
  it('is on since 2026-12-13', () => {
    expect(CHECKOUT_RELANCES_ENABLED).toBe(true);
  });

  it('holds the announcement back by default since it went out (Maketou, 2026-12-13)', () => {
    expect(CHECKOUT_ANNOUNCE_ENABLED).toBe(false);
    const old = att({ createdAt: new Date('2026-11-21T07:25:00Z'), status: 'FAILED' });
    expect(pickCheckoutRelance(facts({ attempts: [old] }), after(2 * D), 'u')).toBeNull();
    expect(
      pickCheckoutRelance(facts({ attempts: [old] }), after(2 * D), 'u', { announce: true })?.kind,
    ).toBe('checkout_announce');
    expect(
      pickCheckoutRelance(facts({ attempts: [old] }), after(2 * D), 'u', { announce: false }),
    ).toBeNull();
  });

  it('sends the announcement once to the backlog when switched on', () => {
    const on = { announce: true };
    const old = att({ createdAt: new Date('2026-11-21T07:25:00Z'), status: 'FAILED' });
    const now = after(2 * D);
    expect(pickCheckoutRelance(facts({ attempts: [old] }), now, 'u', on)?.kind).toBe(
      'checkout_announce',
    );
    const sent = [{ kind: 'checkout_announce', sentAt: after(0) }];
    expect(pickCheckoutRelance(facts({ attempts: [old], sent }), after(D), 'u', on)).toBeNull();
    expect(pickCheckoutRelance(facts({ attempts: [old], sent }), after(4 * D), 'u', on)?.kind).toBe(
      'checkout_reminder',
    );
  });

  it('the announcement lists crypto and the operators, and says the card is in maintenance', () => {
    const fr = JSON.stringify(checkoutBody('checkout_announce', 'standard', 'fr'));
    const en = JSON.stringify(checkoutBody('checkout_announce', 'standard', 'en'));
    for (const op of [
      'Orange Money',
      'MTN Mobile Money',
      'Moov Money',
      'Wave',
      'Airtel Money',
      'M-Pesa',
    ]) {
      expect(fr).toContain(op);
      expect(en).toContain(op);
    }
    expect(fr).toMatch(/carte bancaire est actuellement en maintenance/);
    expect(en).toMatch(/Card payment is currently under maintenance/);
    expect(fr).toMatch(/Tether \(USDT\), Bitcoin ou Ethereum/);
    expect(en).toMatch(/Tether \(USDT\), Bitcoin or Ethereum/);
  });

  it('never mentions a bank card in the other texts', () => {
    for (const kind of CHECKOUT_KINDS.filter(
      (k) => k !== 'checkout_announce' && k !== 'checkout_card_back',
    )) {
      for (const locale of ['fr', 'en'] as const) {
        const text = JSON.stringify(checkoutBody(kind, 'standard', locale)).toLowerCase();
        expect(text).not.toMatch(/carte|card/);
      }
    }
  });

  it('tells the announcement readers the card is back, once, from the set time', () => {
    const old = att({ createdAt: new Date('2026-11-21T07:25:00Z'), status: 'FAILED' });
    const announced = [{ kind: 'checkout_announce', sentAt: new Date('2026-12-13T19:07:00Z') }];
    const at = new Date('2026-12-14T10:00:00Z');
    const opts = { cardBackAfter: at };
    const f = facts({ attempts: [old], sent: announced });
    // Not before the set time (the 09:10 daily pass), despite the 24 h gap.
    expect(pickCheckoutRelance(f, new Date('2026-12-14T09:10:00Z'), 'u', opts)).toBeNull();
    const pick = pickCheckoutRelance(f, at, 'u', opts);
    expect(pick?.kind).toBe('checkout_card_back');
    expect(pick?.dedupeKey).toBe('u:checkout_card_back');
    // Never to one who never got the announcement, nor to one who paid.
    expect(
      pickCheckoutRelance(facts({ attempts: [old] }), at, 'u', { ...opts, announce: false }),
    ).toBeNull();
    expect(pickCheckoutRelance({ ...f, hasPaid: true }, at, 'u', opts)).toBeNull();
    // Once, and it stands in for the announcement's reminder.
    const both = [...announced, { kind: 'checkout_card_back', sentAt: at }];
    expect(
      pickCheckoutRelance(
        facts({ attempts: [old], sent: both }),
        new Date('2026-12-20'),
        'u',
        opts,
      ),
    ).toBeNull();
  });

  it('the card-back e-mail names card, mobile money, crypto and the 2 %', () => {
    const fr = JSON.stringify(checkoutBody('checkout_card_back', 'standard', 'fr'));
    const en = JSON.stringify(checkoutBody('checkout_card_back', 'standard', 'en'));
    expect(fr).toMatch(/Visa ou Mastercard/);
    expect(fr).toMatch(/2 %/);
    expect(en).toMatch(/Visa or Mastercard/);
    expect(en).toMatch(/2%/);
  });

  it('classifies a fresh attempt', () => {
    const now = after(D + 2 * H);
    expect(pickCheckoutRelance(facts(), now, 'u')?.kind).toBe('checkout_abandoned');
    expect(
      pickCheckoutRelance(facts({ attempts: [att({ status: 'EXPIRED' })] }), now, 'u')?.kind,
    ).toBe('checkout_expired');
    expect(
      pickCheckoutRelance(facts({ attempts: [att({ status: 'FAILED' })] }), now, 'u')?.kind,
    ).toBe('checkout_failed');
  });

  it('waits an hour, stops on payment, pauses on support', () => {
    expect(pickCheckoutRelance(facts(), after(D + 10 * 60_000), 'u')).toBeNull();
    expect(pickCheckoutRelance(facts({ hasPaid: true }), after(3 * D), 'u')).toBeNull();
    expect(
      pickCheckoutRelance(facts({ lastSupportMessageAt: after(D) }), after(3 * D), 'u'),
    ).toBeNull();
  });

  it('one reminder only, then silence', () => {
    const sent = [{ kind: 'checkout_abandoned', sentAt: after(2 * D) }];
    expect(pickCheckoutRelance(facts({ sent }), after(4 * D), 'u')).toBeNull();
    expect(pickCheckoutRelance(facts({ sent }), after(6 * D), 'u')?.kind).toBe('checkout_reminder');
    const both = [...sent, { kind: 'checkout_reminder', sentAt: after(6 * D) }];
    expect(pickCheckoutRelance(facts({ sent: both }), after(30 * D), 'u')).toBeNull();
  });

  it('never mails again right after a mail, whatever the retries', () => {
    const sent = [{ kind: 'checkout_failed', sentAt: after(2 * D) }];
    const retry = att({ id: 'o2', createdAt: after(3 * D) });
    expect(pickCheckoutRelance(facts({ attempts: [retry], sent }), after(4 * D), 'u')).toBeNull();
  });
});

describe('checkoutEmail', () => {
  it.each(CHECKOUT_KINDS.flatMap((k) => (['fr', 'en'] as const).map((l) => [k, l] as const)))(
    '%s %s names the plan, links the plans page, carries no price',
    (kind, locale) => {
      const m = checkoutEmail(kind, {
        tier: 'standard',
        firstName: 'Max',
        locale,
        unsubscribeUrl: 'https://x/u',
      });
      expect(m.text).toContain('Standard');
      expect(m.html).toContain('/app/tarifs?plan=standard');
      expect(m.text).not.toMatch(/\d[\d\s]*(FCFA|F CFA|\$|€|crédits|credits)/i);
      if (locale === 'fr') expect(m.text).not.toMatch(/\btu\b|\bton\b|\bta\b/);
    },
  );
});
