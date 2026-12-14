import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateKeyPairSync, sign } from 'node:crypto';

vi.mock('server-only', () => ({}));

import {
  canonicalJson,
  MAKETOU_PINNED_PUBLIC_KEY_PEM,
  resetMaketouKeyCache,
  verifyMaketouSignature,
} from './maketou-webhook';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const PEM = publicKey.export({ type: 'spki', format: 'pem' }).toString();

// The documented body (GET cart = webhook body), in Maketou's own key order.
const CART = {
  id: 'fd2d91d7-20d2-4b86-b067-d474fb0d1e60',
  createdAt: '2025-11-28T14:27:00.805Z',
  updatedAt: '2025-11-28T14:29:12.341Z',
  paymentId: '4d729bf5-ef1e-4f7f-bf10-e63bd3db9b04',
  status: 'completed',
  customerInfo: {
    lang: 'fr-FR',
    email: 'customer@example.com',
    phone: '+33612345678',
    lastName: 'Doe',
    firstName: 'John',
  },
  meta: { orderId: 'o1', tier: 'standard', userId: 'u1' },
};
const NOW = 1_760_004_300_000;

function header(body: unknown, t = NOW / 1000): string {
  const sig = sign(null, Buffer.from(`${t}.${canonicalJson(body)}`), privateKey);
  return `t=${t},v1=${sig.toString('base64')}`;
}

beforeEach(() => {
  resetMaketouKeyCache();
  vi.stubEnv('MAKETOU_WEBHOOK_PUBLIC_KEY', PEM);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('canonicalJson', () => {
  it('sorts keys at every level, drops undefined, keeps array order, no whitespace', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, 1], c: 'x' }, z: undefined })).toBe(
      '{"a":{"c":"x","d":[3,1]},"b":1}',
    );
  });

  it('for a cart’s keys, localeCompare (Maketou’s sample) and a code-point sort agree', () => {
    const codePoint = (v: unknown): string => {
      if (v === null || typeof v !== 'object') return JSON.stringify(v);
      const e = Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
        a < b ? -1 : a > b ? 1 : 0,
      );
      return `{${e.map(([k, x]) => `${JSON.stringify(k)}:${codePoint(x)}`).join(',')}}`;
    };
    expect(canonicalJson(CART)).toBe(codePoint(CART));
    expect(canonicalJson(CART)).toMatch(/^\{"createdAt":.*,"customerInfo":\{"email":/);
  });
});

describe('verifyMaketouSignature', () => {
  it('accepts a fresh signature of the same body, whatever its key order', async () => {
    const reordered = JSON.parse(JSON.stringify({ ...CART, id: CART.id })) as unknown;
    expect(await verifyMaketouSignature(reordered, header(CART), NOW)).toBe(true);
  });

  it('refuses a body changed after signing', async () => {
    expect(await verifyMaketouSignature({ ...CART, status: 'completed ' }, header(CART), NOW)).toBe(
      false,
    );
  });

  it('refuses a notification older than five minutes (t in SECONDS)', async () => {
    expect(await verifyMaketouSignature(CART, header(CART, NOW / 1000 - 301), NOW)).toBe(false);
    expect(await verifyMaketouSignature(CART, header(CART, NOW / 1000 - 299), NOW)).toBe(true);
    // A millisecond timestamp is not a fresh one.
    expect(await verifyMaketouSignature(CART, header(CART, NOW), NOW)).toBe(false);
  });

  it('refuses a missing, malformed or duplicated header', async () => {
    expect(await verifyMaketouSignature(CART, null, NOW)).toBe(false);
    expect(await verifyMaketouSignature(CART, 'v1=abc', NOW)).toBe(false);
    expect(await verifyMaketouSignature(CART, `t=${NOW / 1000},v1=bm9wZQ==`, NOW)).toBe(false);
    expect(await verifyMaketouSignature(CART, `${header(CART)},t=${NOW / 1000}`, NOW)).toBe(false);
  });

  it('without an override, uses the key served by Maketou and caches it', async () => {
    vi.stubEnv('MAKETOU_WEBHOOK_PUBLIC_KEY', '');
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ publicKey: PEM, algorithm: 'ed25519' })),
    );
    vi.stubGlobal('fetch', fetchMock);
    expect(await verifyMaketouSignature(CART, header(CART), NOW)).toBe(true);
    expect(await verifyMaketouSignature(CART, header(CART), NOW)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe(
      'https://api.maketou.net/api/v1/stores/cart/webhook-signing-key',
    );
  });

  it("falls back to Maketou's pinned key when the endpoint fails — which refuses our test key", async () => {
    vi.stubEnv('MAKETOU_WEBHOOK_PUBLIC_KEY', '');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('down');
      }),
    );
    expect(MAKETOU_PINNED_PUBLIC_KEY_PEM).toMatch(/^-----BEGIN PUBLIC KEY-----/);
    expect(await verifyMaketouSignature(CART, header(CART), NOW)).toBe(false);
  });
});
