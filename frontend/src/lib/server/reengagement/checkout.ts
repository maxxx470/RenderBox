/**
 * Relances after a purchase attempt that did not end in a payment
 * (2026-12-09, owner: « une relance pour ceux qui ont tenté d'acheter depuis
 * le début et qui n'ont pas acheté », then « une différenciation : expiré,
 * abandon, échec … si c'est pour un problème spécifique qui a été réglé, tu
 * pourras lui faire savoir »).
 *
 * Six e-mails, decided by one pure function (`pickCheckoutRelance`):
 *
 *  - ANNOUNCE — once, to everyone whose attempts all predate
 *    `CHECKOUT_RELANCE_SINCE`: « every payment works now, card or mobile
 *    money ». Those attempts failed on the providers we have since left
 *    (Maketou, Moneriz, Chariow's blocked cards), and on 2026-12-09 every
 *    real one of them came from a card-only country.
 *  - For an attempt made after that date, one e-mail about THAT attempt,
 *    at least an hour after it (the next daily pass): EXPIRED, ABANDONED
 *    (left the payment page), FAILED_FIXED (failed for a reason listed in
 *    `FIXED_FAILURE_REASONS`, i.e. ours and repaired) or FAILED (anything
 *    else — the bank, the balance, a code not confirmed in time).
 *  - REMINDER — one, three days later, if still nothing was paid.
 *
 * Every e-mail names the plan they had chosen and offers Découverte to
 * simply try (owner). No price figure: those live in pricing-tiers.ts.
 *
 * ON since 2026-12-13 (owner: « active-les »), once the SasPay and Moneriz
 * code was deleted: they waited for SasPay's card, which will not come. The
 * same day every mention of the bank card left the texts (Chariow, the only
 * provider, is sold as mobile money), and the ANNOUNCE e-mail was held back
 * (`CHECKOUT_ANNOUNCE_ENABLED`): it told the backlog « every payment works
 * now, card or mobile money », and that backlog came from card-only
 * countries, which still cannot pay. The same `REENGAGEMENT_ENABLED` switch
 * and Resend keys as the other relances also apply (the cron route checks
 * them first).
 */
import 'server-only';
import type { PrismaClient } from '@prisma/client';
import type { Mailer } from '@/lib/server/email';
import { createLogger } from '@/lib/server/logger';
import { localeForCountryText } from '@/lib/i18n/geo-locale';
import { SITE_URL } from '@/lib/seo';
import type { Locale } from '@/lib/i18n/dictionaries';
import { renderRelanceBody, type RelanceBody, type RelanceEmail } from './emails';
import { unsubscribeUrl } from './unsubscribe-token';
import { isDeliverableAddress } from './deliverable';

const log = createLogger();

/** On since 2026-12-13 (owner: « active-les »). */
export const CHECKOUT_RELANCES_ENABLED = true;

/**
 * The one-off « every payment works now » e-mail to the attempts made before
 * `CHECKOUT_RELANCE_SINCE`. ON on 2026-12-13 evening, the owner having
 * approved its text (crypto + mobile money listed, card « en maintenance »);
 * OFF again the same night, once it had gone out and the checkout moved to
 * Maketou: it is one-off (deduped anyway) and its « card en maintenance »
 * wording no longer matches the checkout, so it must not go again.
 */
export const CHECKOUT_ANNOUNCE_ENABLED = false;

/**
 * « The card works again » (2026-12-14, owner: « on va prévenir maintenant
 * les 9 personnes que le paiement par carte a été corrigé »): the
 * announcement of 2026-12-13 told its readers the card was « en maintenance »
 * and promised to tell them when it came back — it did, with Maketou. Sent
 * once to every account that received `checkout_announce` and has still not
 * paid, from this instant on (10:00 in Lomé, the owner's chosen time), so the
 * 09:10 daily pass does not send it early. It ignores the 24 h gap between
 * relances (the announcement went out the evening before) and stands in for
 * the announcement's reminder.
 */
export const CARD_BACK_SEND_AFTER = new Date('2026-12-14T10:00:00Z');

/** Attempts before this get the one-off announcement, after it the per-case e-mail. */
export const CHECKOUT_RELANCE_SINCE = new Date('2026-12-10T00:00:00Z');

/**
 * Failure reasons (`Order.metadata.failureReason`, written by the
 * reconcilers) whose cause is on our side AND repaired. Add a reason here,
 * in a commit, the day its cause is fixed: those customers are then told
 * « the problem is solved, you can try again ».
 */
export const FIXED_FAILURE_REASONS: readonly string[] = [];

export const CHECKOUT_KINDS = [
  'checkout_announce',
  'checkout_expired',
  'checkout_abandoned',
  'checkout_failed_fixed',
  'checkout_failed',
  'checkout_reminder',
  'checkout_card_back',
] as const;
export type CheckoutKind = (typeof CHECKOUT_KINDS)[number];

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** An attempt younger than this may still be paid: leave it alone. */
export const FIRST_AFTER_MS = HOUR_MS;
/** The one reminder, after the first e-mail. */
export const REMINDER_AFTER_MS = 3 * DAY_MS;
/** A new attempt soon after an e-mail does not earn another one. */
export const QUIET_AFTER_MAIL_MS = 7 * DAY_MS;
/** No two e-mails of any relance kind inside this window. */
export const CHECKOUT_MIN_GAP_MS = DAY_MS;
/** A lifetime ceiling on these e-mails, however many attempts. */
export const CHECKOUT_LIFETIME_MAX = 6;

const FIRST_KINDS: readonly string[] = [
  'checkout_announce',
  'checkout_expired',
  'checkout_abandoned',
  'checkout_failed_fixed',
  'checkout_failed',
];

export interface CheckoutAttempt {
  id: string;
  status: string; // PENDING | EXPIRED | FAILED (PAID never reaches here)
  createdAt: Date;
  tier: string | null;
  failureReason: string | null;
}

export interface CheckoutFacts {
  hasPaid: boolean;
  /** Non-paid attempts, any order. */
  attempts: readonly CheckoutAttempt[];
  /** Every relance already sent to the account, all kinds. */
  sent: readonly { kind: string; sentAt: Date }[];
  lastSupportMessageAt: Date | null;
}

export interface CheckoutPick {
  kind: CheckoutKind;
  dedupeKey: string;
  attempt: CheckoutAttempt;
}

/** Which e-mail an attempt calls for. */
export function classifyAttempt(
  a: CheckoutAttempt,
): Exclude<CheckoutKind, 'checkout_announce' | 'checkout_reminder' | 'checkout_card_back'> {
  if (a.status === 'EXPIRED') return 'checkout_expired';
  if (a.status === 'FAILED') {
    return a.failureReason && FIXED_FAILURE_REASONS.includes(a.failureReason)
      ? 'checkout_failed_fixed'
      : 'checkout_failed';
  }
  return 'checkout_abandoned';
}

export function pickCheckoutRelance(
  facts: CheckoutFacts,
  now: Date,
  userId: string,
  {
    announce = CHECKOUT_ANNOUNCE_ENABLED,
    cardBackAfter = CARD_BACK_SEND_AFTER,
  }: { announce?: boolean; cardBackAfter?: Date | null } = {},
): CheckoutPick | null {
  if (facts.hasPaid || facts.attempts.length === 0) return null;
  const nowMs = now.getTime();
  if (facts.lastSupportMessageAt && nowMs - facts.lastSupportMessageAt.getTime() < 14 * DAY_MS) {
    return null;
  }

  // The promise of the announcement: tell its readers the card is back.
  if (
    cardBackAfter &&
    nowMs >= cardBackAfter.getTime() &&
    facts.sent.some((s) => s.kind === 'checkout_announce') &&
    !facts.sent.some((s) => s.kind === 'checkout_card_back')
  ) {
    const latestAttempt = [...facts.attempts].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    )[0]!;
    return {
      kind: 'checkout_card_back',
      dedupeKey: `${userId}:checkout_card_back`,
      attempt: latestAttempt,
    };
  }
  const lastAny = Math.max(0, ...facts.sent.map((s) => s.sentAt.getTime()));
  if (nowMs - lastAny < CHECKOUT_MIN_GAP_MS) return null;

  const mine = facts.sent.filter((s) => s.kind.startsWith('checkout_'));
  if (mine.length >= CHECKOUT_LIFETIME_MAX) return null;

  const latest = [...facts.attempts].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
  )[0]!;
  const firsts = mine
    .filter((s) => FIRST_KINDS.includes(s.kind))
    .sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime());
  const lastFirst = firsts[0] ?? null;

  // Already written to about this attempt (or a later one): the reminder, once.
  if (lastFirst && lastFirst.sentAt.getTime() >= latest.createdAt.getTime()) {
    const reminded = mine.some(
      (s) =>
        (s.kind === 'checkout_reminder' || s.kind === 'checkout_card_back') &&
        s.sentAt.getTime() > lastFirst.sentAt.getTime(),
    );
    if (reminded || nowMs - lastFirst.sentAt.getTime() < REMINDER_AFTER_MS) return null;
    return {
      kind: 'checkout_reminder',
      dedupeKey: `${userId}:checkout_reminder:${latest.id}`,
      attempt: latest,
    };
  }

  // The backlog: everything before the cut-off gets the announcement, once.
  if (latest.createdAt.getTime() < CHECKOUT_RELANCE_SINCE.getTime()) {
    if (!announce || firsts.length > 0) return null;
    return { kind: 'checkout_announce', dedupeKey: `${userId}:checkout_announce`, attempt: latest };
  }

  // A fresh attempt. Not while it may still be paid, and not again right
  // after an e-mail about an earlier one.
  if (nowMs - latest.createdAt.getTime() < FIRST_AFTER_MS) return null;
  if (lastFirst && nowMs - lastFirst.sentAt.getTime() < QUIET_AFTER_MAIL_MS) return null;
  const kind = classifyAttempt(latest);
  return { kind, dedupeKey: `${userId}:${kind}:${latest.id}`, attempt: latest };
}

/* ─────────────────────────── The texts ─────────────────────────── */

const PLAN_NAMES: Record<string, { fr: string; en: string }> = {
  decouverte: { fr: 'Découverte', en: 'Discovery' },
  standard: { fr: 'Standard', en: 'Standard' },
  pro: { fr: 'Pro', en: 'Pro' },
};

export function planName(tier: string | null, locale: Locale): string {
  const p = PLAN_NAMES[tier ?? 'decouverte'] ?? PLAN_NAMES.decouverte!;
  return locale === 'fr' ? p.fr : p.en;
}

function plansUrl(tier: string | null, locale: Locale): string {
  const plan = tier && PLAN_NAMES[tier] ? `plan=${tier}&` : '';
  return `${SITE_URL}/app/tarifs?${plan}lang=${locale}`;
}

const SIGN_FR = 'L’équipe RenderPro';
const SIGN_EN = 'The RenderPro team';

export function checkoutBody(kind: CheckoutKind, tier: string | null, locale: Locale): RelanceBody {
  const fr = locale === 'fr';
  const plan = planName(tier, locale);
  const disco = planName('decouverte', locale);
  const isDisco = (tier ?? 'decouverte') === 'decouverte';
  const href = plansUrl(tier, locale);
  const tryFr = isDisco
    ? `La formule ${disco} est faite pour essayer RenderPro sur vos propres projets.`
    : `Vous voulez d’abord essayer RenderPro ? La formule ${disco} est faite pour ça.`;
  const tryEn = isDisco
    ? `The ${disco} plan is made for trying RenderPro on your own projects.`
    : `Want to try RenderPro first? The ${disco} plan is made for that.`;
  const choose = fr ? 'Choisir ma formule →' : 'Choose my plan →';

  switch (kind) {
    case 'checkout_announce':
      // Rewritten 2026-12-13 (owner: list every method Chariow offers today,
      // say the card is under maintenance and back shortly, so they wait for
      // it). Read on RenderPro's own Chariow checkout that day: mobile money in
      // the African countries, crypto (USDT, Bitcoin, Ethereum) in every
      // country — the only method shown in Myanmar —, no card.
      return fr
        ? {
            subject: 'Votre formule RenderPro : les moyens de paiement disponibles',
            preheader: 'Crypto et Mobile Money dès maintenant, carte bancaire très bientôt.',
            paragraphs: [
              `Vous aviez essayé de prendre la formule ${plan} sur RenderPro, mais le paiement n’avait pas abouti.`,
              'Voici les moyens de paiement disponibles dès maintenant :',
              '• Cryptomonnaies : Tether (USDT), Bitcoin ou Ethereum, depuis n’importe quel pays',
              'Et le Mobile Money, selon votre pays :',
              '• Orange Money',
              '• MTN Mobile Money',
              '• Moov Money',
              '• Mixx by Yas',
              '• Wave',
              '• Airtel Money',
              '• M-Pesa',
              'Le Mobile Money est accepté au Bénin, au Burkina Faso, au Cameroun, au Congo, en Côte d’Ivoire, au Gabon, en Guinée, au Mali, au Niger, en RD Congo, au Sénégal et au Togo.',
              'Le paiement par carte bancaire est actuellement en maintenance. Tout sera rétabli dans un bref délai, et nous vous préviendrons dès qu’il sera de nouveau disponible.',
              tryFr,
            ],
            cta: { label: choose, href },
            signature: SIGN_FR,
          }
        : {
            subject: 'Your RenderPro plan: the payment methods available',
            preheader: 'Crypto and mobile money right now, bank card very soon.',
            paragraphs: [
              `You tried to get the ${plan} plan on RenderPro, but the payment did not go through.`,
              'Here are the payment methods available right now:',
              '• Cryptocurrency: Tether (USDT), Bitcoin or Ethereum, from any country',
              'And mobile money, depending on your country:',
              '• Orange Money',
              '• MTN Mobile Money',
              '• Moov Money',
              '• Mixx by Yas',
              '• Wave',
              '• Airtel Money',
              '• M-Pesa',
              'Mobile money is accepted in Benin, Burkina Faso, Cameroon, Congo, Côte d’Ivoire, Gabon, Guinea, Mali, Niger, DR Congo, Senegal and Togo.',
              'Card payment is currently under maintenance. Everything will be back shortly, and we will let you know as soon as it is available again.',
              tryEn,
            ],
            cta: { label: choose, href },
            signature: SIGN_EN,
          };

    case 'checkout_card_back':
      // Text approved by the owner on 2026-12-14 (« Oui, à 10 h »).
      return fr
        ? {
            subject: 'Le paiement par carte bancaire est de nouveau disponible sur RenderPro',
            preheader: 'Carte, Mobile Money ou crypto : choisissez votre moyen de paiement.',
            paragraphs: [
              'Comme promis, nous revenons vers vous : le paiement par carte bancaire est de nouveau disponible sur RenderPro.',
              `Vous pouvez maintenant prendre votre formule ${plan} avec le moyen de paiement de votre choix :`,
              '• Carte bancaire : Visa ou Mastercard',
              '• Mobile Money, selon votre pays',
              '• Cryptomonnaies : USDT ou USDC',
              'Des frais du prestataire de paiement de 2 % peuvent s’ajouter au moment du paiement.',
            ],
            cta: { label: choose, href },
            signature: SIGN_FR,
          }
        : {
            subject: 'Card payment is available again on RenderPro',
            preheader: 'Card, mobile money or crypto: choose how you pay.',
            paragraphs: [
              'As promised, we are getting back to you: card payment is available again on RenderPro.',
              `You can now get your ${plan} plan with the payment method of your choice:`,
              '• Bank card: Visa or Mastercard',
              '• Mobile money, depending on your country',
              '• Cryptocurrency: USDT or USDC',
              'A 2% payment provider fee may be added at checkout.',
            ],
            cta: { label: choose, href },
            signature: SIGN_EN,
          };

    case 'checkout_expired':
      return fr
        ? {
            subject: `Votre formule ${plan} vous attend`,
            preheader: 'Le paiement n’a pas été finalisé à temps. Rien n’a été débité.',
            paragraphs: [
              `Vous aviez commencé à prendre la formule ${plan}, mais le paiement n’a pas été finalisé à temps. Rien n’a été débité.`,
              'Vous pouvez reprendre en un clic, par Mobile Money.',
              tryFr,
            ],
            cta: { label: 'Reprendre mon achat →', href },
            signature: SIGN_FR,
          }
        : {
            subject: `Your ${plan} plan is waiting for you`,
            preheader: 'The payment was not completed in time. Nothing was charged.',
            paragraphs: [
              `You started getting the ${plan} plan, but the payment was not completed in time. Nothing was charged.`,
              'You can pick up where you left off in one click, by mobile money.',
              tryEn,
            ],
            cta: { label: 'Resume my purchase →', href },
            signature: SIGN_EN,
          };

    case 'checkout_abandoned':
      return fr
        ? {
            subject: 'Qu’est-ce qui vous a retenu ?',
            preheader: 'Le prix, le moyen de paiement, une question ? Dites-le-nous.',
            paragraphs: [
              `Vous avez quitté la page de paiement de la formule ${plan} avant la fin.`,
              'Quelque chose vous a gêné : le prix, le moyen de paiement, une question sur RenderPro ? Répondez simplement à cet e-mail, ou écrivez-nous depuis le bouton Assistant du site : nous lisons chaque message.',
              tryFr,
            ],
            cta: { label: choose, href },
            signature: SIGN_FR,
          }
        : {
            subject: 'What held you back?',
            preheader: 'The price, the payment method, a question? Tell us.',
            paragraphs: [
              `You left the payment page for the ${plan} plan before the end.`,
              'Did something get in the way: the price, the payment method, a question about RenderPro? Just reply to this email, or write to us from the Assistant button on the site: we read every message.',
              tryEn,
            ],
            cta: { label: choose, href },
            signature: SIGN_EN,
          };

    case 'checkout_failed_fixed':
      return fr
        ? {
            subject: 'Le souci de paiement est réglé',
            preheader: 'Vous pouvez réessayer dès maintenant.',
            paragraphs: [
              `Votre paiement pour la formule ${plan} n’est pas passé à cause d’un problème de notre côté.`,
              'C’est réglé : vous pouvez réessayer dès maintenant.',
            ],
            cta: { label: 'Réessayer →', href },
            signature: SIGN_FR,
          }
        : {
            subject: 'The payment problem is fixed',
            preheader: 'You can try again now.',
            paragraphs: [
              `Your payment for the ${plan} plan did not go through because of a problem on our side.`,
              'That is fixed: you can try again now.',
            ],
            cta: { label: 'Try again →', href },
            signature: SIGN_EN,
          };

    case 'checkout_failed':
      return fr
        ? {
            subject: 'Votre paiement n’est pas passé',
            preheader: 'Rien n’a été débité. Vous pouvez réessayer.',
            paragraphs: [
              `Votre paiement pour la formule ${plan} n’a pas abouti, et rien n’a été débité.`,
              'Les causes les plus fréquentes :',
              '• un solde insuffisant',
              '• un code de confirmation non validé à temps',
              '• un numéro Mobile Money mal saisi',
              'Vous pouvez réessayer, avec le même numéro ou un autre.',
            ],
            cta: { label: 'Réessayer →', href },
            signature: SIGN_FR,
          }
        : {
            subject: 'Your payment did not go through',
            preheader: 'Nothing was charged. You can try again.',
            paragraphs: [
              `Your payment for the ${plan} plan did not go through, and nothing was charged.`,
              'The most common causes:',
              '• not enough balance',
              '• a confirmation code not entered in time',
              '• a mobile money number typed wrong',
              'You can try again, with the same number or another one.',
            ],
            cta: { label: 'Try again →', href },
            signature: SIGN_EN,
          };

    case 'checkout_reminder':
      return fr
        ? {
            subject: 'Toujours partant pour RenderPro ?',
            preheader: `Votre formule ${plan} n’est pas encore activée.`,
            paragraphs: [
              `Votre formule ${plan} n’a pas encore été activée.`,
              `Si vous voulez simplement essayer, la formule ${disco} vous permet de tester RenderPro sur vos propres projets.`,
            ],
            cta: { label: choose, href },
            signature: SIGN_FR,
          }
        : {
            subject: 'Still up for RenderPro?',
            preheader: `Your ${plan} plan is not active yet.`,
            paragraphs: [
              `Your ${plan} plan has not been activated yet.`,
              `If you simply want to try, the ${disco} plan lets you test RenderPro on your own projects.`,
            ],
            cta: { label: choose, href },
            signature: SIGN_EN,
          };
  }
}

export function checkoutEmail(
  kind: CheckoutKind,
  ctx: { tier: string | null; firstName: string | null; locale: Locale; unsubscribeUrl: string },
): RelanceEmail {
  return renderRelanceBody(checkoutBody(kind, ctx.tier, ctx.locale), ctx);
}

/* ─────────────────────────── The pass ─────────────────────────── */

export interface RunCheckoutResult {
  looked: number;
  sent: number;
  failed: number;
  byKind: Record<string, number>;
  wouldSend?: { total: number; byKind: Record<string, number> };
  /** Dry runs only: who would get the « card is back » e-mail if its time
   *  had come — so the owner sees the count before 10:00 (2026-12-14). */
  cardBackPreview?: number;
}

function metaString(meta: unknown, key: string): string | null {
  if (meta && typeof meta === 'object' && key in meta) {
    const v = (meta as Record<string, unknown>)[key];
    return typeof v === 'string' ? v : null;
  }
  return null;
}

export async function runCheckoutRelances(input: {
  prisma: PrismaClient;
  mailer: Mailer;
  secret: string;
  now?: Date;
  sendLimit?: number;
  dryRun?: boolean;
  requestId?: string;
}): Promise<RunCheckoutResult> {
  const { prisma, mailer, secret } = input;
  const now = input.now ?? new Date();
  const sendLimit = input.sendLimit ?? 50;
  const result: RunCheckoutResult = { looked: 0, sent: 0, failed: 0, byKind: {} };

  const orders = await prisma.order.findMany({
    where: {
      userId: { not: null },
      user: {
        deletedAt: null,
        status: 'ACTIVE',
        marketingUnsubscribedAt: null,
        emailBouncedAt: null,
      },
    },
    select: {
      id: true,
      userId: true,
      status: true,
      createdAt: true,
      metadata: true,
      user: { select: { email: true, name: true, country: true } },
    },
    take: 5000,
  });

  const byUser = new Map<
    string,
    {
      user: { email: string; name: string | null; country: string | null };
      paid: boolean;
      attempts: CheckoutAttempt[];
    }
  >();
  for (const o of orders) {
    if (!o.userId || !o.user) continue;
    const e = byUser.get(o.userId) ?? { user: o.user, paid: false, attempts: [] };
    if (o.status === 'PAID') e.paid = true;
    else if (o.status === 'PENDING' || o.status === 'EXPIRED' || o.status === 'FAILED') {
      e.attempts.push({
        id: o.id,
        status: o.status,
        createdAt: o.createdAt,
        tier: metaString(o.metadata, 'tier'),
        failureReason: metaString(o.metadata, 'failureReason'),
      });
    }
    byUser.set(o.userId, e);
  }
  const ids = [...byUser.entries()]
    .filter(([, e]) => !e.paid && e.attempts.length > 0 && isDeliverableAddress(e.user.email))
    .map(([id]) => id);
  result.looked = ids.length;
  if (ids.length === 0) return result;

  const [sentRows, supportRows] = await Promise.all([
    prisma.reengagementEmail.findMany({
      where: { userId: { in: ids } },
      select: { userId: true, kind: true, sentAt: true },
    }),
    prisma.supportMessage.groupBy({
      by: ['userId'],
      where: { userId: { in: ids }, fromAdmin: false },
      _max: { createdAt: true },
    }),
  ]);
  const sentBy = new Map<string, { kind: string; sentAt: Date }[]>();
  for (const r of sentRows) {
    const l = sentBy.get(r.userId) ?? [];
    l.push({ kind: r.kind, sentAt: r.sentAt });
    sentBy.set(r.userId, l);
  }
  const support = new Map<string, Date>();
  for (const r of supportRows) if (r._max.createdAt) support.set(r.userId, r._max.createdAt);

  for (const id of ids) {
    const done = input.dryRun ? (result.wouldSend?.total ?? 0) : result.sent;
    if (done >= sendLimit) break;
    const e = byUser.get(id)!;
    const pick = pickCheckoutRelance(
      {
        hasPaid: false,
        attempts: e.attempts,
        sent: sentBy.get(id) ?? [],
        lastSupportMessageAt: support.get(id) ?? null,
      },
      now,
      id,
    );

    if (input.dryRun) {
      const preview = pickCheckoutRelance(
        {
          hasPaid: false,
          attempts: e.attempts,
          sent: sentBy.get(id) ?? [],
          lastSupportMessageAt: support.get(id) ?? null,
        },
        now,
        id,
        { cardBackAfter: new Date(0) },
      );
      if (preview?.kind === 'checkout_card_back') {
        result.cardBackPreview = (result.cardBackPreview ?? 0) + 1;
      }
    }
    if (!pick) continue;

    if (input.dryRun) {
      const w = (result.wouldSend ??= { total: 0, byKind: {} });
      w.total++;
      w.byKind[pick.kind] = (w.byKind[pick.kind] ?? 0) + 1;
      continue;
    }

    // Reserved before the send: at most once, as for every relance.
    try {
      await prisma.reengagementEmail.create({
        data: { userId: id, kind: pick.kind, dedupeKey: pick.dedupeKey, sentAt: now },
      });
    } catch {
      continue;
    }

    const locale = localeForCountryText(e.user.country);
    const first = e.user.name?.trim().split(/\s+/)[0] ?? null;
    const unsub = unsubscribeUrl(id, secret, locale);
    const mail = checkoutEmail(pick.kind, {
      tier: pick.attempt.tier,
      firstName: first && first.length > 0 ? first : null,
      locale,
      unsubscribeUrl: unsub,
    });
    try {
      await mailer.send({
        to: e.user.email,
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        listUnsubscribe: { url: unsub },
      });
      result.sent++;
      result.byKind[pick.kind] = (result.byKind[pick.kind] ?? 0) + 1;
    } catch (err) {
      result.failed++;
      log.error('checkout relance: send failed, skipped', {
        kind: pick.kind,
        userId: id,
        requestId: input.requestId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return result;
}
