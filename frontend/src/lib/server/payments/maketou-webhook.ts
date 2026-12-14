/**
 * Maketou cart webhook signature (docs-api.maketou.com « Webhooks de panier »,
 * read 2026-12-13). Maketou POSTs the cart — the same body as
 * GET /api/v1/stores/cart/{id} — when it turns `completed` or
 * `payment_failed`, with `X-Cart-Signature: t=<unix SECONDS>,v1=<base64>`:
 * an Ed25519 signature of `<t>.<canonical JSON of the PARSED body>`.
 *
 * Two traps, named here so nobody « fixes » them:
 *  - the message is the RE-SERIALIZED body, not the raw bytes — the route
 *    reads the raw text, JSON.parses it, and passes the parsed value. This is
 *    the opposite of the HMAC-over-raw-bytes verifiers (Chariow, the generic
 *    webhook handler): never copy one verifier from the other.
 *  - `t` is in SECONDS (Moneriz's was milliseconds).
 *
 * No shared secret: one public key for every store, served publicly by
 * GET /api/v1/stores/cart/webhook-signing-key ({ publicKey, algorithm:
 * 'ed25519' }). It is fetched once and cached in memory;
 * MAKETOU_WEBHOOK_PUBLIC_KEY overrides it. If the fetch fails, the key read
 * from that endpoint on 2026-12-13 (identical to the one of 2026-10-15) is
 * used, so a Maketou hiccup on the key endpoint cannot stop a payment
 * notification from being verified.
 */
import 'server-only';
import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { log } from '@/lib/server/observability/log';
import { MAKETOU_BASE_URL, MAKETOU_TIMEOUT_MS } from './maketou';

/** Read from the public endpoint on 2026-12-13 (unchanged since 2026-10-15). */
export const MAKETOU_PINNED_PUBLIC_KEY_PEM =
  '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEA7VnoH/el2DswfrgU3AyS8O7poFxk2WCz1Ah+lKVjZCk=\n-----END PUBLIC KEY-----';

/** Maketou's own sample rejects notifications older than five minutes. */
export const MAKETOU_WEBHOOK_MAX_AGE_S = 300;

let cachedFetched: KeyObject | null = null;
let cachedEnv: { pem: string; key: KeyObject } | null = null;

/** Test hook: forget the key fetched from Maketou. */
export function resetMaketouKeyCache(): void {
  cachedFetched = null;
  cachedEnv = null;
}

async function fetchPublicKey(): Promise<{ key: KeyObject; served: boolean }> {
  try {
    const res = await fetch(`${MAKETOU_BASE_URL}/api/v1/stores/cart/webhook-signing-key`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(MAKETOU_TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => null)) as {
      publicKey?: unknown;
      algorithm?: unknown;
    } | null;
    if (res.ok && typeof body?.publicKey === 'string' && body.algorithm === 'ed25519') {
      const key = createPublicKey(body.publicKey);
      if (body.publicKey.trim() !== MAKETOU_PINNED_PUBLIC_KEY_PEM) {
        log.warn('maketou: webhook signing key differs from the pinned one — using the served key');
      }
      return { key, served: true };
    }
    log.warn('maketou: webhook signing key endpoint answered unexpectedly — using pinned key', {
      status: res.status,
    });
  } catch (err) {
    log.warn('maketou: webhook signing key fetch failed — using pinned key', { err: String(err) });
  }
  // Not cached: the next notification tries the endpoint again.
  return { key: createPublicKey(MAKETOU_PINNED_PUBLIC_KEY_PEM), served: false };
}

export async function maketouPublicKey(): Promise<KeyObject> {
  const override = process.env.MAKETOU_WEBHOOK_PUBLIC_KEY?.trim();
  if (override) {
    const pem = override.replace(/\\n/g, '\n');
    if (cachedEnv?.pem !== pem) cachedEnv = { pem, key: createPublicKey(pem) };
    return cachedEnv.key;
  }
  if (cachedFetched) return cachedFetched;
  const { key, served } = await fetchPublicKey();
  if (served) cachedFetched = key;
  return key;
}

/**
 * Keys of every object sorted with `localeCompare` — exactly Maketou's own
 * sample, which is what signed the message —, `undefined` dropped, arrays in
 * order, no whitespace. For the keys a cart carries (id, createdAt,
 * updatedAt, paymentId, status, customerInfo{lang,email,phone,lastName,
 * firstName}, meta{orderId,tier,userId}) localeCompare and a plain code-point
 * sort give the same order; they would differ only for keys that differ by
 * case alone at the first differing letter (« aB » vs « aa »).
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) {
    return `[${value.map((v) => (v === undefined ? 'null' : canonicalJson(v))).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

function parseHeader(header: string): { t: string; v1: string } | null {
  let t: string | undefined;
  let v1: string | undefined;
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const name = part.slice(0, i).trim();
    const val = part.slice(i + 1).trim();
    // A duplicated field is refused outright: an old signature must not be
    // replayed with a fresh timestamp appended.
    if (name === 't') {
      if (t !== undefined) return null;
      t = val;
    } else if (name === 'v1') {
      if (v1 !== undefined) return null;
      v1 = val;
    }
  }
  return t && v1 ? { t, v1 } : null;
}

/** True when the header signs this (parsed) body and is no older than five minutes. */
export async function verifyMaketouSignature(
  body: unknown,
  header: string | null,
  nowMs: number = Date.now(),
): Promise<boolean> {
  if (!header) return false;
  const parsed = parseHeader(header);
  if (!parsed || !/^\d+$/.test(parsed.t)) return false;
  const age = nowMs / 1000 - Number(parsed.t);
  if (Math.abs(age) > MAKETOU_WEBHOOK_MAX_AGE_S) return false;
  try {
    const key = await maketouPublicKey();
    const message = Buffer.from(`${parsed.t}.${canonicalJson(body)}`, 'utf8');
    return verify(null, message, key, Buffer.from(parsed.v1, 'base64'));
  } catch {
    return false;
  }
}
