// When a relance goes out — and above all when we STOP (2026-10-31, owner).
//
// The rules are worth more than the texts: an e-mail too many costs a spam
// complaint on the domain the sign-in codes leave from. Every stop rule the
// owner asked for has a test here.
import { describe, expect, it } from 'vitest';
import {
  pickReengagement,
  reengagementProgress,
  REENGAGEMENT_BACKFILL_BEFORE,
  type ReengagementFacts,
  type ReengagementKind,
  type SentRelance,
} from './schedule';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-11-01T09:00:00.000Z');
const U = 'user_1';

function daysAgo(n: number): Date {
  return new Date(NOW.getTime() - n * DAY);
}

function facts(over: Partial<ReengagementFacts> = {}): ReengagementFacts {
  return {
    createdAt: daysAgo(1),
    hasPaid: false,
    tierPeriodStart: null,
    creditsBalance: 0,
    cheapestRenderCost: 4,
    lastRenderAt: null,
    lastSupportMessageAt: null,
    marketingUnsubscribedAt: null,
    emailBouncedAt: null,
    suspended: false,
    deleted: false,
    sent: [],
    ...over,
  };
}

function sent(kind: SentRelance['kind'], when: Date): SentRelance {
  return { kind, sentAt: when };
}

describe('a prospect gets four relances, then silence for ever', () => {
  it('nothing on the day of the sign-up', () => {
    expect(pickReengagement(facts({ createdAt: daysAgo(0) }), NOW, U)).toBeNull();
  });

  it('day 1, 4, 10 and 18 each fire in turn', () => {
    const steps: [number, string][] = [
      [1, 'prospect_day1'],
      [4, 'prospect_day4'],
      [10, 'prospect_day10'],
      [18, 'prospect_day18'],
    ];
    const history: SentRelance[] = [];
    for (const [day, kind] of steps) {
      const pick = pickReengagement(
        facts({ createdAt: daysAgo(30), sent: [...history] }),
        new Date(daysAgo(30).getTime() + day * DAY),
        U,
      );
      expect(pick?.kind, `day ${day}`).toBe(kind);
      history.push(sent(kind as SentRelance['kind'], new Date(daysAgo(30).getTime() + day * DAY)));
    }
  });

  // These two describe the ORDINARY rule, so their accounts are created
  // after REENGAGEMENT_BACKFILL_BEFORE. An account older than that cutoff
  // is in the one-off catch-up cohort and walks the four steps forward
  // instead — its own tests are at the bottom of this file.
  const AFTER_CUTOFF = new Date(REENGAGEMENT_BACKFILL_BEFORE.getTime() + DAY);
  const laterThan = (days: number) => new Date(AFTER_CUTOFF.getTime() + days * DAY);

  it('after the fourth, nothing — not on day 19, not on day 400', () => {
    const now = laterThan(23);
    const history = [sent('prospect_day18', new Date(now.getTime() - 5 * DAY))];
    expect(pickReengagement(facts({ createdAt: AFTER_CUTOFF, sent: history }), now, U)).toBeNull();
    const old = new Date(now.getTime() + 400 * DAY);
    expect(pickReengagement(facts({ createdAt: AFTER_CUTOFF, sent: history }), old, U)).toBeNull();
  });

  it('an account already old on the first pass gets the LAST CALL alone', () => {
    // Nobody receives four e-mails in twelve days because the feature
    // shipped after they signed up.
    const pick = pickReengagement(facts({ createdAt: AFTER_CUTOFF }), laterThan(40), U);
    expect(pick?.kind).toBe('prospect_day18');
  });

  it('never two relances inside 72 h', () => {
    const pick = pickReengagement(
      facts({ createdAt: daysAgo(10), sent: [sent('prospect_day4', daysAgo(1))] }),
      NOW,
      U,
    );
    expect(pick).toBeNull();
  });
});

describe('the first payment ends the prospect sequence (the owner’s rule)', () => {
  it('someone who has paid never gets a prospect relance', () => {
    for (const age of [1, 4, 10, 18, 60]) {
      const pick = pickReengagement(facts({ createdAt: daysAgo(age), hasPaid: true }), NOW, U);
      expect(String(pick?.kind ?? ''), `age ${age}`).not.toMatch(/^prospect_/);
    }
  });

  it('and not even long after their last purchase', () => {
    const pick = pickReengagement(
      facts({
        createdAt: daysAgo(90),
        hasPaid: true,
        tierPeriodStart: daysAgo(45),
        sent: [sent('credits_low', daysAgo(8))],
      }),
      NOW,
      U,
    );
    expect(String(pick?.kind ?? '')).not.toMatch(/^prospect_/);
  });
});

describe('a subscriber whose plan is running', () => {
  const running = { hasPaid: true, tierPeriodStart: daysAgo(5) };

  it('is told when the balance can no longer pay for a render', () => {
    const pick = pickReengagement(
      facts({ ...running, creditsBalance: 3, cheapestRenderCost: 4 }),
      NOW,
      U,
    );
    expect(pick?.kind).toBe('credits_low');
  });

  it('is not told while the balance still buys one', () => {
    const pick = pickReengagement(
      facts({ ...running, creditsBalance: 4, cheapestRenderCost: 4, lastRenderAt: daysAgo(1) }),
      NOW,
      U,
    );
    expect(pick).toBeNull();
  });

  it('hears once per purchase, not twice', () => {
    const pick = pickReengagement(
      facts({
        ...running,
        creditsBalance: 0,
        sent: [sent('credits_low', daysAgo(4))],
      }),
      NOW,
      U,
    );
    expect(pick).toBeNull();
  });

  it('is nudged after a fortnight with nothing rendered', () => {
    const pick = pickReengagement(
      facts({
        hasPaid: true,
        tierPeriodStart: daysAgo(20),
        creditsBalance: 500,
        lastRenderAt: daysAgo(15),
      }),
      NOW,
      U,
    );
    expect(pick?.kind).toBe('idle_subscriber');
  });

  it('is left alone when they rendered yesterday', () => {
    const pick = pickReengagement(
      facts({ ...running, creditsBalance: 500, lastRenderAt: daysAgo(1) }),
      NOW,
      U,
    );
    expect(pick).toBeNull();
  });
});

describe('credits never expire (2026-12-05): no « plan ended » relance', () => {
  it('a customer who bought 40 days ago with credits left is never told the plan ended', () => {
    for (const age of [33, 40, 65, 90, 400]) {
      const pick = pickReengagement(
        facts({
          hasPaid: true,
          tierPeriodStart: daysAgo(age),
          creditsBalance: 500,
          lastRenderAt: daysAgo(1),
        }),
        NOW,
        U,
      );
      expect(pick, `bought ${age} days ago`).toBeNull();
    }
  });

  it('lapsed_day7 and lapsed_day30 are never picked, whatever the dates', () => {
    for (const age of [37, 60, 120]) {
      for (const balance of [0, 500]) {
        const pick = pickReengagement(
          facts({ hasPaid: true, tierPeriodStart: daysAgo(age), creditsBalance: balance }),
          NOW,
          U,
        );
        expect(String(pick?.kind ?? '')).not.toMatch(/^lapsed_/);
      }
    }
  });

  it('a new purchase reopens credits_low', () => {
    const pick = pickReengagement(
      facts({
        hasPaid: true,
        tierPeriodStart: daysAgo(10),
        creditsBalance: 0,
        sent: [sent('credits_low', daysAgo(40))],
      }),
      NOW,
      U,
    );
    expect(pick?.kind).toBe('credits_low');
  });
});

describe('the long-dormant customer: out of credits, idle for a season, once a semester', () => {
  const dormant = {
    hasPaid: true,
    tierPeriodStart: daysAgo(200),
    creditsBalance: 0,
    lastRenderAt: daysAgo(100),
    sent: [sent('credits_low', daysAgo(100))],
  };

  it('is invited back after 90 days without a render', () => {
    expect(pickReengagement(facts(dormant), NOW, U)?.kind).toBe('winback');
  });

  it('not while credits are left (they are still theirs)', () => {
    const pick = pickReengagement(
      facts({
        ...dormant,
        creditsBalance: 500,
        sent: [...dormant.sent, sent('idle_subscriber', daysAgo(80))],
      }),
      NOW,
      U,
    );
    expect(pick).toBeNull();
  });

  it('and not again within 180 days', () => {
    const pick = pickReengagement(
      facts({ ...dormant, sent: [...dormant.sent, sent('winback', daysAgo(90))] }),
      NOW,
      U,
    );
    expect(pick).toBeNull();
  });

  it('but again after 180 days', () => {
    const pick = pickReengagement(
      facts({ ...dormant, sent: [...dormant.sent, sent('winback', daysAgo(200))] }),
      NOW,
      U,
    );
    expect(pick?.kind).toBe('winback');
  });
});

describe('the guards have no exception', () => {
  const due = { createdAt: daysAgo(2) }; // day-1 relance is due

  it('an unsubscribe is final', () => {
    expect(
      pickReengagement(facts({ ...due, marketingUnsubscribedAt: daysAgo(10) }), NOW, U),
    ).toBeNull();
  });

  it('a hard bounce stops everything', () => {
    expect(pickReengagement(facts({ ...due, emailBouncedAt: daysAgo(3) }), NOW, U)).toBeNull();
  });

  it('nothing goes to a suspended or deleted account', () => {
    expect(pickReengagement(facts({ ...due, suspended: true }), NOW, U)).toBeNull();
    expect(pickReengagement(facts({ ...due, deleted: true }), NOW, U)).toBeNull();
  });

  it('a live support conversation pauses the lot', () => {
    expect(
      pickReengagement(facts({ ...due, lastSupportMessageAt: daysAgo(3) }), NOW, U),
    ).toBeNull();
    // …and stops pausing once it is a fortnight old.
    expect(
      pickReengagement(facts({ ...due, lastSupportMessageAt: daysAgo(20) }), NOW, U)?.kind,
    ).toBe('prospect_day1');
  });
});

describe('the dedupe key', () => {
  it('names the account and the relance', () => {
    const pick = pickReengagement(facts({ createdAt: daysAgo(2) }), NOW, U);
    expect(pick?.dedupeKey).toBe('user_1:prospect_day1');
  });

  it('carries the paid period for the relances that may come back', () => {
    const pick = pickReengagement(
      facts({ hasPaid: true, tierPeriodStart: new Date('2026-09-22T00:00:00.000Z') }),
      NOW,
      U,
    );
    expect(pick?.dedupeKey).toContain('2026-09-22');
  });
});

describe('the one-off catch-up cohort (2026-11-05)', () => {
  // The owner's rule: everyone already signed up before the first relance
  // ever left receives all four, in order, however old the account is.
  // Anyone who signs up after the cutoff keeps the ordinary schedule.
  const before = new Date(REENGAGEMENT_BACKFILL_BEFORE.getTime() - 60 * DAY);
  const after = new Date(REENGAGEMENT_BACKFILL_BEFORE.getTime() + DAY);
  const later = new Date(REENGAGEMENT_BACKFILL_BEFORE.getTime() + 90 * DAY);

  it('walks an old account through all four, in order', () => {
    const sent: { kind: ReengagementKind; sentAt: Date }[] = [];
    const seen: ReengagementKind[] = [];
    let now = new Date(REENGAGEMENT_BACKFILL_BEFORE.getTime() + DAY);

    for (let pass = 0; pass < 40; pass++) {
      const pick = pickReengagement(facts({ createdAt: before, sent: [...sent] }), now, 'u1');
      if (pick) {
        seen.push(pick.kind);
        sent.push({ kind: pick.kind, sentAt: now });
      }
      now = new Date(now.getTime() + DAY);
    }

    expect(seen).toEqual(['prospect_day1', 'prospect_day4', 'prospect_day10', 'prospect_day18']);
  });

  it('never sends two inside the 72 h gap, so the four are not a burst', () => {
    const sent = [{ kind: 'prospect_day1' as ReengagementKind, sentAt: new Date(after) }];
    const pick = pickReengagement(
      facts({ createdAt: before, sent }),
      new Date(after.getTime() + DAY),
      'u1',
    );
    expect(pick).toBeNull();
  });

  it('leaves an account created after the cutoff on the ordinary rule', () => {
    // Old enough that every step is due: the normal schedule gives it the
    // last call ALONE, and nothing before it.
    const pick = pickReengagement(facts({ createdAt: after, sent: [] }), later, 'u2');
    expect(pick?.kind).toBe('prospect_day18');
  });

  it('counts the cohort out of four, not out of one', () => {
    // stepProgress would print « 0 / 1 » for a 60-day-old account and hide
    // the three relances still coming.
    const p = reengagementProgress(facts({ createdAt: before, sent: [] }), later);
    expect(p.total).toBe(4);
    expect(p.sent).toBe(0);
  });

  it('still stops dead on the first payment', () => {
    const pick = pickReengagement(
      facts({ createdAt: before, hasPaid: true, sent: [] }),
      later,
      'u1',
    );
    expect(pick).toBeNull();
  });

  it('still obeys an unsubscribe', () => {
    const pick = pickReengagement(
      facts({ createdAt: before, marketingUnsubscribedAt: new Date(before), sent: [] }),
      later,
      'u1',
    );
    expect(pick).toBeNull();
  });
});
