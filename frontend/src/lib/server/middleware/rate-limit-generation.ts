// Per-user daily cap on AI generation calls — guards real per-call spend
// (Gemini pricing), distinct from the auth rate limiters which guard abuse.
// Without Redis in production (no Upstash on Vercel) it counts the ATTEMPTS
// in the database since 2026-12-16 (RateLimitCounter). Until then it counted
// the renders still there, so deleting the project during a render — Kie
// paid, the customer refunded — never used up the day, and parallel requests
// each passed. A render the engine refused gives its units back
// (`releaseGenerationUnits`): an outage at Kie does not cost anyone their day.
// Without Redis in development the cap is off, as before.
import 'server-only';
import { NextResponse } from 'next/server';
import { redis } from '@/lib/server/redis';
import { RedisRateLimitStore } from '@/lib/server/rate-limit-store';
import { DbRateLimitStore } from '@/lib/server/rate-limit-db-store';

const PREFIX = 'rl:generation:userid:';
const WINDOW_MS = 24 * 60 * 60 * 1000;
const dbStore = new DbRateLimitStore({ prefix: PREFIX, windowMs: WINDOW_MS });

/** No daily cap before this date (owner, 2026-12-27: « on va enlever la limite,
 *  mais la limite ne sera active qu'à partir du 1er »). Credits are still
 *  debited as usual. Midnight UTC is midnight in Lomé. */
export const DAILY_CAP_STARTS_AT = Date.UTC(2027, 0, 1);

const capIsOff = (): boolean => Date.now() < DAILY_CAP_STARTS_AT;

/** Gives back the units of a render the engine did not make. Database only:
 *  with Redis an attempt counts whatever happens, as before. */
export async function releaseGenerationUnits(userId: string, count = 1): Promise<void> {
  if (capIsOff()) return;
  if (redis || process.env.NODE_ENV !== 'production' || count <= 0) return;
  await dbStore.decrement(userId, count);
}

/**
 * @param count Number of generation "units" this request will consume
 *   (Phase 5: a multi-variant edit consumes `variantCount`, not 1 — each
 *   variant is a distinct AI call and a distinct cost). Defaults to 1 for
 *   the standard single-render /generate route. Rejecting never leaves a
 *   partial charge behind: if adding `count` would exceed the daily max,
 *   every increment made in this call is rolled back before returning 429.
 */
export async function enforceGenerationRateLimit(
  userId: string,
  count = 1,
): Promise<NextResponse | null> {
  if (capIsOff()) return null;
  const max = Number(process.env.GENERATION_RATE_LIMIT_MAX_PER_DAY ?? 20);

  if (!redis) {
    if (process.env.NODE_ENV !== 'production') return null;
    const { totalHits, resetTime } = await dbStore.increment(userId, count);
    if (totalHits <= max) return null;
    await dbStore.decrement(userId, count);
    return dailyLimitReached(
      max,
      Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000)),
    );
  }

  const store = new RedisRateLimitStore({ redis, prefix: '', windowMs: WINDOW_MS });
  const key = `${PREFIX}${userId}`;

  let totalHits = 0;
  let resetTime = new Date();
  for (let i = 0; i < count; i++) {
    const result = await store.increment(key);
    totalHits = result.totalHits;
    resetTime = result.resetTime;
    if (totalHits > max) {
      // Roll back every increment made in this call — a rejected request
      // must never leave a partial charge behind.
      for (let j = 0; j <= i; j++) {
        await store.decrement(key);
      }
      const retryAfter = Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000));
      return dailyLimitReached(max, retryAfter);
    }
  }
  return null;
}

function dailyLimitReached(max: number, retryAfter: number): NextResponse {
  return NextResponse.json(
    {
      error: 'GENERATION_DAILY_LIMIT_EXCEEDED',
      message: 'Daily generation limit reached. Try again tomorrow.',
    },
    {
      status: 429,
      headers: {
        'Retry-After': String(retryAfter),
        'X-RateLimit-Limit': String(max),
        'X-RateLimit-Remaining': '0',
      },
    },
  );
}
