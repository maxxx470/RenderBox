/**
 * Maketou provider — RenderPro's checkout for every NEW order since
 * 2026-12-13 (owner: the whole checkout moves from Chariow to Maketou, whose
 * hosted page now offers bank cards — Visa / Mastercard in XOF, USD, EUR —,
 * mobile money and crypto — USDT / USDC —, checked by hand on the real page
 * that day). Chariow stays in chariow.ts only so the orders already opened
 * there can still settle.
 *
 * Maketou was already the provider from 2026-10-16 to 2026-11-02 and was
 * deleted on 2026-11-03; this is a rewrite against the CURRENT API
 * (docs-api.maketou.com/llms-full.txt, read 2026-12-13), not a restore.
 *
 * The contract:
 *   1. POST https://api.maketou.net/api/v1/stores/cart/checkout
 *      `Authorization: Bearer <MAKETOU_API_KEY>`
 *      { productDocumentId, email, firstName, lastName, phone?, redirectURL,
 *        webhookUrl, meta, customerPrice }
 *      → { cart: { id, status: 'waiting_payment', customerInfo, … }, redirectUrl }
 *      400 INVALID_PRODUCT / 401 INVALID_API_KEY / 422 VALIDATION_ERROR |
 *      CUSTOMER_PRICE_BELOW_MINIMUM. Not rate limited.
 *   2. The customer pays on Maketou's hosted page (no iframe) and comes back
 *      to redirectURL, to which Maketou appends `cartId`.
 *   3. GET /api/v1/stores/cart/{cartId} → { id, createdAt, updatedAt,
 *      paymentId, status, customerInfo, meta }. waiting_payment | completed
 *      | abandoned | payment_failed — ONLY `completed` is paid. Rate limited
 *      (429 RATE_LIMITED + Retry-After).
 *   4. Maketou POSTs the same body, Ed25519-signed, to the cart's webhookUrl
 *      on `completed` and `payment_failed` (see maketou-webhook.ts and
 *      app/api/webhooks/maketou). The webhook is only a TRIGGER: the order
 *      is settled by re-reading the cart here.
 *
 * ONE product for the three plans (owner, 2026-12-13): a « Prix libre »
 * product whose minimum is below the cheapest plan, so the amount is OURS —
 * `customerPrice` = the plan's `priceXof` from pricing-tiers.ts on every
 * cart. The cart read back carries NO amount and NO product, so the
 * reconcile cannot check what was charged: it trusts that the cart was
 * created by us, for this order (meta.orderId must match), and reads the
 * plan from OUR Order row, never from the cart.
 *
 * Fees: Maketou takes 8 % of every cart created through the API
 * (MAKETOU_FEE_RATE in provider-cost.ts); the payment page (Paystral) adds
 * about 2 % on top, paid by the customer (6 000 shown → 6 120 asked).
 */
import 'server-only';
import type { Order, PrismaClient } from '@prisma/client';
import { getOrderMetadataTier, getPricingTier, type PricingTierId } from '@/lib/pricing-tiers';
import { activateTier } from '@/lib/server/generation/tier-quota';
import { log } from '@/lib/server/observability/log';
import { alertAdminsIfStockShort, getTierAmount, withFailureReason } from './order-helpers';

export const MAKETOU_BASE_URL = 'https://api.maketou.net';
/** Every Maketou call gives up after 8 s rather than hold a customer on a spinner. */
export const MAKETOU_TIMEOUT_MS = 8_000;

export class MaketouNotConfiguredError extends Error {
  constructor() {
    super('Maketou is not configured (MAKETOU_API_KEY / MAKETOU_PRODUCT_ID missing)');
    this.name = 'MaketouNotConfiguredError';
  }
}

export class MaketouApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    /** Maketou's own error code when it sent one (INVALID_PRODUCT, …). */
    public readonly code: string | null = null,
  ) {
    super(message);
    this.name = 'MaketouApiError';
  }
}

function apiKey(): string | null {
  return process.env.MAKETOU_API_KEY?.trim() || null;
}

/**
 * The single « Prix libre » product sold for every plan — its
 * productDocumentId (dashboard: product → Partager → Identifiant public du
 * produit). Its minimum price must stay below the cheapest plan, or every
 * checkout fails with CUSTOMER_PRICE_BELOW_MINIMUM.
 */
export function maketouProductId(): string | null {
  return process.env.MAKETOU_PRODUCT_ID?.trim() || null;
}

/** The API key alone: enough to re-read carts already created. */
export function isMaketouApiConfigured(): boolean {
  return apiKey() !== null;
}

/** What a NEW checkout needs: the key and the product. */
export function isMaketouConfigured(): boolean {
  return apiKey() !== null && maketouProductId() !== null;
}

// ───────────────────────────────────────────────────────────────────────
// Customer details — Maketou needs a first and a last name; phone optional
// ───────────────────────────────────────────────────────────────────────

export interface MaketouCustomer {
  firstName: string;
  lastName: string;
  /** International form (+228…), or absent. */
  phone?: string | undefined;
}

/** Splits an account name into a first name and the rest (each ≤ 50 chars). */
export function splitAccountName(name: string | null | undefined): {
  firstName: string;
  lastName: string;
} {
  const [first = '', ...rest] = (name ?? '').trim().split(/\s+/).filter(Boolean);
  return { firstName: first.slice(0, 50), lastName: rest.join(' ').slice(0, 50) };
}

// ───────────────────────────────────────────────────────────────────────
// Checkout
// ───────────────────────────────────────────────────────────────────────

export interface MaketouCheckoutInput {
  tier: PricingTierId;
  /** The reduced price of a promo code (promo.ts); the plan's price without it. */
  amount?: number;
  email: string;
  customer: MaketouCustomer;
  orderId: string;
  userId: string;
  redirectUrl: string;
  webhookUrl: string;
}

export interface MaketouCheckoutResult {
  cartId: string;
  redirectUrl: string;
}

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

/** The body of a cart creation — pure, so a test can pin every field. */
export function maketouCheckoutBody(
  input: MaketouCheckoutInput,
  productId: string,
): Record<string, unknown> {
  return {
    productDocumentId: productId,
    email: input.email,
    firstName: input.customer.firstName.trim().slice(0, 50),
    lastName: input.customer.lastName.trim().slice(0, 50),
    ...(input.customer.phone ? { phone: input.customer.phone } : {}),
    redirectURL: input.redirectUrl,
    webhookUrl: input.webhookUrl,
    meta: { orderId: input.orderId, tier: input.tier, userId: input.userId },
    // The one product is « Prix libre »: the plan's price is set here, from
    // pricing-tiers.ts (less a promo code checked by our server), never from
    // anything the client sent.
    customerPrice: input.amount ?? getTierAmount(input.tier),
  };
}

async function postCart(key: string, body: Record<string, unknown>): Promise<Response> {
  return fetch(`${MAKETOU_BASE_URL}/api/v1/stores/cart/checkout`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(MAKETOU_TIMEOUT_MS),
  });
}

export async function maketouCheckout(input: MaketouCheckoutInput): Promise<MaketouCheckoutResult> {
  const key = apiKey();
  const productId = maketouProductId();
  if (!key || !productId) throw new MaketouNotConfiguredError();

  const body = maketouCheckoutBody(input, productId);
  let res = await postCart(key, body);
  let data = obj(await res.json().catch(() => null));
  // The phone is optional and its accepted format is not documented beyond
  // « +33612345678 »: if Maketou refuses the payload while it carries one,
  // try once without it rather than lose the sale on a field it does not need.
  if (res.status === 422 && str(data?.code) === 'VALIDATION_ERROR' && 'phone' in body) {
    const withoutPhone = { ...body };
    delete withoutPhone.phone;
    res = await postCart(key, withoutPhone);
    data = obj(await res.json().catch(() => null));
  }
  if (!res.ok) {
    throw new MaketouApiError(
      `Maketou checkout failed (${res.status}): ${str(data?.code) ?? 'no code'}`,
      res.status,
      str(data?.code),
    );
  }
  const cartId = str(obj(data?.cart)?.id);
  const redirectUrl = str(data?.redirectUrl);
  if (!cartId || !redirectUrl) {
    throw new MaketouApiError('Maketou checkout: unexpected response shape', 502);
  }
  return { cartId, redirectUrl };
}

/**
 * A 4xx means Maketou refused on its own terms and created no cart
 * (INVALID_PRODUCT, INVALID_API_KEY, VALIDATION_ERROR,
 * CUSTOMER_PRICE_BELOW_MINIMUM): the order can be failed at once. Anything
 * else — timeout, network, 5xx, an unreadable reply — proves nothing.
 */
export function isMaketouCertainRefusal(e: unknown): boolean {
  return e instanceof MaketouApiError && e.status >= 400 && e.status < 500;
}

// ───────────────────────────────────────────────────────────────────────
// Reading a cart back
// ───────────────────────────────────────────────────────────────────────

export type MaketouCartStatus = 'waiting_payment' | 'completed' | 'abandoned' | 'payment_failed';

export interface MaketouCart {
  id: string;
  status: MaketouCartStatus | null;
  paymentId: string | null;
  /** The buyer's e-mail as typed on Maketou, lower case. */
  email?: string | null;
  meta: Record<string, unknown>;
}

const STATUSES: readonly string[] = ['waiting_payment', 'completed', 'abandoned', 'payment_failed'];

/** The documented cart shape (GET cart and the webhook body are the same). */
export function parseMaketouCart(raw: unknown): MaketouCart | null {
  const c = obj(raw);
  const id = str(c?.id);
  if (!c || !id) return null;
  const status = str(c.status);
  return {
    id,
    status: status && STATUSES.includes(status) ? (status as MaketouCartStatus) : null,
    paymentId: str(c.paymentId),
    email: str(obj(c.customerInfo)?.email)?.trim().toLowerCase() ?? null,
    meta: obj(c.meta) ?? {},
  };
}

export async function maketouGetCart(cartId: string): Promise<MaketouCart> {
  const key = apiKey();
  if (!key) throw new MaketouNotConfiguredError();
  const res = await fetch(`${MAKETOU_BASE_URL}/api/v1/stores/cart/${encodeURIComponent(cartId)}`, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(MAKETOU_TIMEOUT_MS),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // 429 RATE_LIMITED included: the caller reports the last known status
    // and the webhook / return page asks again later.
    throw new MaketouApiError(
      `Maketou cart ${cartId}: ${res.status}`,
      res.status,
      str(obj(data)?.code),
    );
  }
  const cart = parseMaketouCart(data);
  if (!cart) throw new MaketouApiError(`Maketou cart ${cartId}: unreadable`, 502);
  return cart;
}

// ───────────────────────────────────────────────────────────────────────
// Reconcile — the single « credit at most once » path for Maketou orders
// ───────────────────────────────────────────────────────────────────────

type OrderSlice = Pick<Order, 'id' | 'status' | 'providerChargeId' | 'userId' | 'metadata'>;

export interface MaketouReconcileResult {
  changed: boolean;
  status: string;
  blocked?: 'order_mismatch';
}

/** A late `completed` may settle an order that failed or expired earlier —
 *  Maketou documents that a `payment_failed` cart can turn `completed`
 *  when the payment provider confirms late. A negative outcome only ever
 *  moves an order still PENDING. */
const SETTLEABLE_AS_PAID: readonly string[] = ['PENDING', 'EXPIRED', 'FAILED'];

export function isMaketouWorthReconciling(status: string): boolean {
  return SETTLEABLE_AS_PAID.includes(status);
}

/**
 * What a verified cart means for our Order, with no database access.
 * Returns null to stay put — always safe, the webhook or the return page
 * asks again.
 *
 * The cart has no amount and no product, so the only thing to check on a
 * `completed` cart is that it is the cart WE opened for THIS order: its
 * meta.orderId must be the order's id. A cart without it, or naming another
 * order, never pays this one.
 */
export function decideMaketouStatus(
  cart: MaketouCart,
  order: Pick<OrderSlice, 'id'>,
): { status: Order['status'] | null; blocked?: MaketouReconcileResult['blocked'] } {
  switch (cart.status) {
    case 'completed':
      return cart.meta.orderId === order.id
        ? { status: 'PAID' }
        : { status: null, blocked: 'order_mismatch' };
    case 'payment_failed':
      return { status: 'FAILED' };
    case 'abandoned':
      return { status: 'EXPIRED' };
    default:
      return { status: null };
  }
}

export async function reconcileMaketouOrder(
  prisma: PrismaClient,
  order: OrderSlice,
): Promise<MaketouReconcileResult> {
  if (!isMaketouWorthReconciling(order.status) || !order.providerChargeId) {
    return { changed: false, status: order.status };
  }
  const cart = await maketouGetCart(order.providerChargeId);
  const decision = decideMaketouStatus(cart, order);
  if (decision.blocked) {
    log.warn('maketou: completed cart does not belong to this order — refused', {
      orderId: order.id,
      cartId: cart.id,
    });
  }
  if (!decision.status || decision.status === order.status) {
    return {
      changed: false,
      status: order.status,
      ...(decision.blocked ? { blocked: decision.blocked } : {}),
    };
  }

  const { status } = decision;
  const paid = status === 'PAID';
  // Compare-and-swap: of two racing callers only one matches the row.
  // The credits are given in the same transaction (2026-12-16): a failure
  // between the two used to leave an order PAID with no credits, for good.
  // The plan comes from OUR order row, never from the cart's meta.
  const tier = paid ? getOrderMetadataTier(order.metadata) : null;
  const won = await prisma.$transaction(async (tx) => {
    const updated = await tx.order.updateMany({
      where: { id: order.id, status: paid ? { in: [...SETTLEABLE_AS_PAID] } : 'PENDING' },
      data: {
        status,
        ...(paid ? { paidAt: new Date() } : {}),
        // Why it did not end in a payment, for the purchase relances
        // (reengagement/checkout.ts); the plan id in metadata is kept.
        ...(!paid ? { metadata: withFailureReason(order.metadata, `maketou:${cart.status}`) } : {}),
      },
    });
    if (updated.count === 0) return false;
    if (tier && order.userId) await activateTier(tx, order.userId, tier);
    return true;
  });

  if (won && paid && order.userId) {
    if (tier) {
      log.info('maketou: plan activated', {
        orderId: order.id,
        tier,
        credits: getPricingTier(tier)?.creditsPerMonth ?? null,
      });
      // Best effort, after the credit: an alert can never fail a sale.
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
