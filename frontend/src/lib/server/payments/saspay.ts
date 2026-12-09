// SasPay — the card checkout for the countries without mobile money
// (2026-12-09, owner: « SasPay va s'afficher seulement pour les pays qui ne
// sont pas éligibles à Mobile Money … comme ça, on pourra encaisser les
// paiements par carte bancaire »). Chariow keeps every mobile-money country
// (CHARIOW_MOBILE_MONEY_COUNTRIES); a visitor from anywhere else gets SasPay's
// hosted page as soon as both keys are on Vercel:
//   - SASPAY_SECRET_KEY      sk_live_… (scope PAYIN or BOTH), app.saspay.me →
//                            the RenderPro application → API keys;
//   - SASPAY_WEBHOOK_SECRET  the signing secret of the webhook pointed at
//                            https://www.renderpro.app/api/webhooks/saspay
//                            (shown ONCE, when the webhook is created).
// Without both, nothing changes: those visitors stay where they were.
//
// The contract (docs.saspay.me, read 2026-12-09 — the OpenAPI is the
// authority there):
//   POST /checkout-sessions/ {amount "6000.00", currency, customer_email,
//     customer_name, description, country?, return_url, metadata} → 201
//     {id, checkout_url, status PENDING, …}. Hosted page only, no iframe.
//     NO Idempotency-Key on this endpoint: a retry opens a second session,
//     which is harmless (no money moves until one is paid, and each Order
//     settles at most once).
//   GET /checkout-sessions/{id}/ → the session (amount, currency, status
//     PENDING | PAID | EXPIRED | CANCELLED).
//   GET /checkout-sessions/{id}/status/ → {status, transaction_id,
//     transaction_status} — SasPay re-asks its gateway before answering.
//   GET /payments/{transaction_id}/verify/ → the payment, with
//     requested_amount and net_amount (what we receive): their difference is
//     SasPay's cut when its fees are DEDUCTED.
//   Webhooks: X-Webhook-Signature = hex HMAC-SHA256 of
//     "{X-Webhook-Timestamp}.{raw body}", timestamp in SECONDS, 5-minute
//     window. The documented body carries the transaction, not the session,
//     so a webhook is only a TRIGGER: the route re-reads the recent SasPay
//     orders through the API, exactly as Chariow's Pulse does.
//
// What the docs do NOT say, and the owner was told (2026-12-09): which card
// countries and networks SasPay accepts, in what currency a foreign card is
// charged, and who processes the cards. Nothing here promises more than the
// hosted page will show.
import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Order, Prisma, PrismaClient } from '@prisma/client';
import { getOrderMetadataTier, getPricingTier } from '@/lib/pricing-tiers';
import { activateTier } from '@/lib/server/generation/tier-quota';
import { log } from '@/lib/server/observability/log';
import { alertAdminsIfStockShort } from './moneriz-reconcile';

const DEFAULT_BASE_URL = 'https://api.saspay.me/api/v1';
const TIMEOUT_MS = 15_000;
/** SasPay's own tolerance for a webhook's timestamp. */
export const SASPAY_WEBHOOK_TOLERANCE_S = 300;

function env(name: string): string | null {
  const v = process.env[name]?.trim();
  return v ? v : null;
}
const apiKey = () => env('SASPAY_SECRET_KEY');
const webhookSecret = () => env('SASPAY_WEBHOOK_SECRET');
/** `SASPAY_API_URL` points at the sandbox (https://sandbox-api.saspay.me/api/v1)
 *  for a test with an sk_test_ key; production leaves it unset. */
const baseUrl = () => (env('SASPAY_API_URL') ?? DEFAULT_BASE_URL).replace(/\/+$/, '');

/** Both keys, or SasPay is not offered at all — a checkout whose payment
 *  could never be confirmed is worse than no checkout. */
export function isSaspayConfigured(): boolean {
  return apiKey() !== null && webhookSecret() !== null;
}
export function isSaspayWebhookConfigured(): boolean {
  return webhookSecret() !== null;
}

export class SaspayNotConfiguredError extends Error {
  constructor() {
    super('SasPay is not configured (SASPAY_SECRET_KEY)');
  }
}
export class SaspayApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null = null,
  ) {
    super(message);
  }
}

/** A refusal that proves no session exists: a 4xx SasPay answered on its own
 *  terms. Anything else (timeout, 5xx, unreadable) leaves the outcome unknown. */
export function isSaspayCertainRefusal(e: unknown): boolean {
  return e instanceof SaspayApiError && e.status >= 400 && e.status < 500 && e.status !== 408;
}

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}
/** SasPay writes money as decimal strings ("6000.00"). */
export function saspayMoney(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string' || !v.trim()) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** The answer is either the object itself or wrapped in {success, data}. */
function unwrap(body: unknown): Record<string, unknown> | null {
  const o = obj(body);
  if (!o) return null;
  return o.success !== undefined && obj(o.data) ? obj(o.data) : o;
}
function errorCode(body: unknown): string | null {
  const o = obj(body);
  return str(o?.code) ?? str(obj(o?.error)?.code);
}

async function call(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  const key = apiKey();
  if (!key) throw new SaspayNotConfiguredError();
  const res = await fetch(`${baseUrl()}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${key}`,
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    throw new SaspayApiError(`SasPay ${path}: ${res.status}`, res.status, errorCode(body));
  }
  const data = unwrap(body);
  if (!data) throw new SaspayApiError(`SasPay ${path}: unreadable`, 502);
  return data;
}

// ───────────────────────────────────────────────────────────────────────
// Checkout
// ───────────────────────────────────────────────────────────────────────

export interface SaspayCheckoutInput {
  amountXof: number;
  orderId: string;
  tier: string;
  description: string;
  email: string;
  name: string;
  /** ISO alpha-2 from the request (pre-selects the country on the page). */
  country: string | null;
  returnUrl: string;
}

export interface SaspayCheckoutResult {
  sessionId: string;
  checkoutUrl: string;
  expiresAt: string | null;
}

export function saspayCheckoutBody(input: SaspayCheckoutInput): Record<string, unknown> {
  return {
    amount: `${Math.round(input.amountXof)}.00`,
    currency: 'XOF',
    description: input.description,
    customer_email: input.email,
    customer_name: input.name,
    ...(input.country && /^[A-Z]{2}$/.test(input.country) ? { country: input.country } : {}),
    return_url: input.returnUrl,
    metadata: { order_id: input.orderId, tier: input.tier },
  };
}

export async function saspayCheckout(input: SaspayCheckoutInput): Promise<SaspayCheckoutResult> {
  const data = await call('/checkout-sessions/', {
    method: 'POST',
    body: JSON.stringify(saspayCheckoutBody(input)),
  });
  const sessionId = str(data.id);
  const checkoutUrl = str(data.checkout_url);
  if (!sessionId || !checkoutUrl) {
    throw new SaspayApiError('SasPay checkout: no id or checkout_url', 502);
  }
  // The sum SasPay will charge must be the sum we asked: a mis-wired call
  // is caught on the first customer, not on a wrong charge.
  const amount = saspayMoney(data.amount);
  if (amount !== null && Math.round(amount) !== Math.round(input.amountXof)) {
    throw new SaspayApiError(`SasPay checkout: amount ${amount} ≠ ${input.amountXof}`, 502);
  }
  return { sessionId, checkoutUrl, expiresAt: str(data.expires_at) };
}

// ───────────────────────────────────────────────────────────────────────
// Reading a session back
// ───────────────────────────────────────────────────────────────────────

export interface SaspaySession {
  id: string;
  /** PENDING | PAID | EXPIRED | CANCELLED */
  status: string | null;
  amount: number | null;
  currency: string | null;
  transactionId: string | null;
  /** PENDING | SUCCESS | FAILED | CANCELLED */
  transactionStatus: string | null;
  /** What SasPay keeps, when the payment says so (requested − net). */
  fee: number | null;
}

export async function saspayGetSession(sessionId: string): Promise<SaspaySession> {
  const id = encodeURIComponent(sessionId);
  // The status route re-asks the gateway; the session gives amount and currency.
  const [status, session] = await Promise.all([
    call(`/checkout-sessions/${id}/status/`),
    call(`/checkout-sessions/${id}/`),
  ]);
  const transactionId = str(status.transaction_id) ?? str(obj(session.transaction)?.id);
  let fee: number | null = null;
  if (transactionId && str(status.transaction_status)?.toUpperCase() === 'SUCCESS') {
    const payment = await call(`/payments/${encodeURIComponent(transactionId)}/verify/`).catch(
      () => null,
    );
    const requested = saspayMoney(payment?.requested_amount);
    const net = saspayMoney(payment?.net_amount);
    if (requested !== null && net !== null) fee = Math.max(0, requested - net);
  }
  return {
    id: sessionId,
    status: (str(status.status) ?? str(session.status))?.toUpperCase() ?? null,
    amount: saspayMoney(session.amount),
    currency: str(session.currency),
    transactionId,
    transactionStatus: str(status.transaction_status)?.toUpperCase() ?? null,
    fee,
  };
}

// ───────────────────────────────────────────────────────────────────────
// Webhook signature
// ───────────────────────────────────────────────────────────────────────

/**
 * `X-Webhook-Signature` = lowercase hex HMAC-SHA256 of
 * `${X-Webhook-Timestamp}.${raw body}` with the webhook's signing secret;
 * the timestamp is in SECONDS and must be within 5 minutes. The raw bytes,
 * never a re-serialised JSON.
 */
export function verifySaspaySignature(
  rawBody: string,
  signature: string | null,
  timestamp: string | null,
  nowMs: number = Date.now(),
): boolean {
  const secret = webhookSecret();
  if (!secret || !signature || !timestamp) return false;
  if (!/^\d{9,11}$/.test(timestamp.trim())) return false;
  const ts = Number(timestamp.trim());
  if (Math.abs(nowMs / 1000 - ts) > SASPAY_WEBHOOK_TOLERANCE_S) return false;
  const given = signature.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(given)) return false;
  const expected = createHmac('sha256', secret)
    .update(`${timestamp.trim()}.${rawBody}`, 'utf8')
    .digest('hex');
  return timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(expected, 'hex'));
}

// ───────────────────────────────────────────────────────────────────────
// Reconcile — the single « credit at most once » path for SasPay orders
// ───────────────────────────────────────────────────────────────────────

type OrderSlice = Pick<
  Order,
  'id' | 'status' | 'providerChargeId' | 'userId' | 'metadata' | 'amount' | 'currency'
>;

export interface SaspayReconcileResult {
  changed: boolean;
  status: string;
  blocked?: 'amount_mismatch' | 'currency_mismatch';
}

/** A success may settle an order that expired or failed in the meantime. */
const SETTLEABLE_AS_PAID: readonly string[] = ['PENDING', 'EXPIRED', 'FAILED'];

export function isSaspayWorthReconciling(status: string): boolean {
  return SETTLEABLE_AS_PAID.includes(status);
}

/** What a session read back through the API means for our Order. Null = stay put. */
export function decideSaspayStatus(
  s: SaspaySession,
  order: Pick<OrderSlice, 'amount' | 'currency'>,
): { status: Order['status'] | null; blocked?: SaspayReconcileResult['blocked'] } {
  const paid = s.status === 'PAID' || s.transactionStatus === 'SUCCESS';
  if (!paid) {
    if (s.status === 'EXPIRED') return { status: 'EXPIRED' };
    if (s.status === 'CANCELLED') return { status: 'FAILED' };
    // A FAILED attempt is not the end: the hosted page offers a retry.
    return { status: null };
  }
  if (s.currency && s.currency.toUpperCase() !== order.currency.toUpperCase()) {
    return { status: null, blocked: 'currency_mismatch' };
  }
  if (s.amount !== null && Math.round(s.amount) < order.amount) {
    return { status: null, blocked: 'amount_mismatch' };
  }
  return { status: 'PAID' };
}

export async function reconcileSaspayOrder(
  prisma: PrismaClient,
  order: OrderSlice,
): Promise<SaspayReconcileResult> {
  if (!isSaspayWorthReconciling(order.status) || !order.providerChargeId) {
    return { changed: false, status: order.status };
  }
  const session = await saspayGetSession(order.providerChargeId);
  const decision = decideSaspayStatus(session, order);
  if (!decision.status || decision.status === order.status) {
    return {
      changed: false,
      status: order.status,
      ...(decision.blocked ? { blocked: decision.blocked } : {}),
    };
  }

  const paid = decision.status === 'PAID';
  const fee = session.fee !== null ? Math.round(session.fee) : null;
  // Compare-and-swap: of two racing callers only one matches the row; a
  // negative outcome only ever moves a row still PENDING.
  const updated = await prisma.order.updateMany({
    where: { id: order.id, status: paid ? { in: [...SETTLEABLE_AS_PAID] } : 'PENDING' },
    data: {
      status: decision.status,
      ...(paid
        ? {
            paidAt: new Date(),
            ...(fee !== null ? { commissionAmount: fee, netAmount: order.amount - fee } : {}),
          }
        : {}),
      // Why it did not end in a payment, for the purchase relances
      // (reengagement/checkout.ts); the plan id in metadata is kept.
      ...(!paid
        ? {
            metadata: withFailureReason(
              order.metadata,
              `saspay:${session.status}:${session.transactionStatus ?? '-'}`,
            ),
          }
        : {}),
    },
  });

  const won = updated.count > 0;
  if (won && paid && order.userId) {
    const tier = getOrderMetadataTier(order.metadata);
    if (tier) {
      await activateTier(prisma, order.userId, tier);
      log.info('saspay: plan activated', {
        orderId: order.id,
        tier,
        credits: getPricingTier(tier)?.creditsPerMonth ?? null,
      });
      await alertAdminsIfStockShort(prisma, order.id, tier).catch((err: unknown) => {
        log.error('stock alert failed after a sale, payment unaffected', {
          orderId: order.id,
          err: String(err),
        });
      });
    }
  }
  return { changed: won, status: won ? decision.status : order.status };
}

/**
 * The order's metadata with why it did not end in a payment (2026-12-09),
 * read by the purchase relances (reengagement/checkout.ts). Keeps every
 * key already there — the plan id above all.
 */
export function withFailureReason(metadata: unknown, reason: string): Prisma.InputJsonValue {
  const base =
    metadata && typeof metadata === 'object' && !Array.isArray(metadata)
      ? (metadata as Record<string, Prisma.InputJsonValue>)
      : {};
  return { ...base, failureReason: reason };
}
