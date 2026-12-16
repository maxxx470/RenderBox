/**
 * Kie's account is empty while a customer still holds credits (2026-12-16,
 * owner). A purchase always credits the whole plan, whatever the stock
 * (admin/stock-alert.ts); the customer spends what the stock allows, and
 * this module speaks when it runs out:
 *
 *   · the customer is told the service is busy, that the credits are intact
 *     and that a notification will follow — never « Kie », never « top-up »;
 *   · every admin is told at once, in the bell and by e-mail;
 *   · once the stock is back, the customer's bell says « C'est reparti ! ».
 *
 * The wait is kept as ONE Notification row per customer, written already
 * read (SERVICE_BUSY: the dialog has just said it), which turns into an
 * unread SERVICE_BACK when Kie can serve again. So there is no new table,
 * and only customers who were really stopped are told it is over. The
 * wording is the bell's (NotificationsBell.tsx, in the interface's
 * language); the French text stored here is the fallback.
 */
import 'server-only';
import { NextResponse } from 'next/server';
import type { Prisma, PrismaClient } from '@prisma/client';
import { createMailer, type Mailer } from '@/lib/server/email';
import { createNotification } from '@/lib/server/notifications';
import { log } from '@/lib/server/observability/log';
import { SITE_URL } from '@/lib/seo';
import { KieError, getKieBalance, isKieConfigured } from './engines/kie';

export const SERVICE_BUSY = 'SERVICE_BUSY';
export const SERVICE_BACK = 'SERVICE_BACK';

/** One admin alert per window: ten stopped customers are one empty account. */
const ALERT_WINDOW_MS = 3 * 60 * 60 * 1000;
/** Under this, Kie can hardly serve anything: not « back » yet. */
const MIN_BACK_CREDITS = 20;

/** Kie's own « no credits left » (402) — not a bad key, not a failed image. */
export function isStockEmpty(err: unknown): boolean {
  return err instanceof KieError && err.code === 402;
}

export function stockEmptyAlert(balance: number | null): { title: string; body: string } {
  const left = balance === null ? '' : ` Il reste ${Math.floor(balance)} crédits chez Kie.`;
  return {
    title: 'Stock Kie épuisé',
    body: `Un client vient d'être bloqué.${left} Rechargez sur kie.ai : il sera prévenu automatiquement.`,
  };
}

function defaultMailer(): Mailer | null {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  return key && from ? createMailer({ RESEND_API_KEY: key, EMAIL_FROM: from }) : null;
}

async function alertAdmins(prisma: PrismaClient, mailer: Mailer | null): Promise<void> {
  const balance = await getKieBalance(AbortSignal.timeout(4_000)).catch(() => null);
  const admins = await prisma.user.findMany({
    where: { role: { in: ['ADMIN', 'SUPERADMIN'] }, deletedAt: null, status: 'ACTIVE' },
    select: { id: true, email: true },
  });
  const { title, body } = stockEmptyAlert(balance);
  const window = Math.floor(Date.now() / ALERT_WINDOW_MS);
  for (const admin of admins) {
    const row = await createNotification(prisma, {
      userId: admin.id,
      type: 'KIE_STOCK_EMPTY',
      title,
      body,
      data: { balance },
      dedupeKey: `kie-stock-empty:${window}:${admin.id}`,
    });
    // The bell's dedupe is the e-mail's too.
    if (!row || !mailer) continue;
    const page = `${SITE_URL}/admin/stock-kie`;
    await mailer
      .send({
        to: admin.email,
        subject: `RenderPro : ${title.toLowerCase()}, un client est bloqué`,
        text: `${body}\n\nStock : ${page}`,
        html: `<p>${body}</p><p><a href="https://kie.ai">Recharger sur kie.ai</a> · <a href="${page}">Voir le stock</a></p>`,
      })
      .catch((err: unknown) =>
        log.error('service busy: admin e-mail failed', { err: String(err) }),
      );
  }
}

async function rememberCustomer(
  prisma: PrismaClient,
  userId: string,
  needed: number,
  requestId: string,
): Promise<void> {
  const open = await prisma.notification.findFirst({
    where: { userId, type: SERVICE_BUSY },
    select: { id: true, data: true },
  });
  if (open) {
    // The cheapest thing refused is what « you can go on » has to cover.
    const known = neededOf(open.data);
    if (needed < known) {
      await prisma.notification.updateMany({
        where: { id: open.id, type: SERVICE_BUSY },
        data: { data: { needed } },
      });
    }
    return;
  }
  await createNotification(prisma, {
    userId,
    type: SERVICE_BUSY,
    title: 'Service momentanément très demandé',
    body: 'Vos crédits sont intacts. Vous serez prévenu ici dès que vous pourrez continuer.',
    data: { needed },
    dedupeKey: `service-busy:${userId}:${requestId}`,
    read: true,
  });
}

function neededOf(data: Prisma.JsonValue | null): number {
  const n =
    data && typeof data === 'object' && !Array.isArray(data) ? Number(data['needed']) : Number.NaN;
  return Number.isFinite(n) ? n : 0;
}

/** Remembers the customer and warns the admins. Never throws: the refusal
 *  and the refund matter more than the messages. */
export async function reportServiceBusy(
  prisma: PrismaClient,
  input: { userId: string; needed: number; requestId: string },
  mailer: Mailer | null = defaultMailer(),
): Promise<void> {
  log.error('kie: no credits left, a customer was stopped', { needed: input.needed });
  const results = await Promise.allSettled([
    rememberCustomer(prisma, input.userId, input.needed, input.requestId),
    alertAdmins(prisma, mailer),
  ]);
  for (const r of results) {
    if (r.status === 'rejected') log.error('service busy: not recorded', { err: String(r.reason) });
  }
}

/** The answer of an image route stopped by an empty stock. */
export async function serviceBusyResponse(
  prisma: PrismaClient,
  input: { userId: string; needed: number; requestId: string },
): Promise<NextResponse> {
  await reportServiceBusy(prisma, input);
  return NextResponse.json(
    { error: SERVICE_BUSY, message: 'The service is busy, the credits are given back' },
    { status: 503, headers: { 'x-request-id': input.requestId } },
  );
}

// Kie is asked at most once a minute per instance, and only for a customer
// who is waiting.
let cached: { at: number; balance: number | null } | null = null;
async function recentBalance(): Promise<number | null> {
  if (cached && Date.now() - cached.at < 60_000) return cached.balance;
  const balance = await getKieBalance(AbortSignal.timeout(4_000)).catch(() => null);
  cached = { at: Date.now(), balance };
  return balance;
}

/**
 * Called by the bell's count: turns the customer's wait into « C'est
 * reparti ! » once Kie can serve what was refused. Never throws.
 */
export async function announceServiceBack(
  prisma: PrismaClient,
  userId: string,
  readBalance: () => Promise<number | null> = recentBalance,
): Promise<boolean> {
  try {
    const open = await prisma.notification.findFirst({
      where: { userId, type: SERVICE_BUSY },
      select: { id: true, data: true },
    });
    if (!open || !isKieConfigured()) return false;
    const balance = await readBalance();
    if (balance === null || balance < Math.max(MIN_BACK_CREDITS, neededOf(open.data))) return false;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { creditsBalance: true },
    });
    const credits = user?.creditsBalance ?? 0;
    // Compare-and-swap on the type: two tabs announce it once.
    const { count } = await prisma.notification.updateMany({
      where: { id: open.id, type: SERVICE_BUSY },
      data: {
        type: SERVICE_BACK,
        title: "C'est reparti !",
        body: `Vous pouvez de nouveau créer vos rendus. Votre solde : ${credits} crédits.`,
        data: { credits },
        readAt: null,
        createdAt: new Date(),
      },
    });
    return count === 1;
  } catch (err) {
    log.warn('service back: not announced', { err: String(err) });
    return false;
  }
}
