// Rate-limit counters in PostgreSQL (2026-12-16, security pass). Production
// has no Redis, and memory is per instance on Vercel, so an attacker only had
// to spread the requests. One atomic upsert per hit; the key is hashed, so no
// e-mail address or IP is stored. Same interface as the Redis store.
import 'server-only';
import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { prisma } from './prisma';
import { log } from './observability/log';
import {
  MemoryRateLimitStore,
  type IncrementResponse,
  type RateLimitStore,
} from './rate-limit-store';

export class DbRateLimitStore implements RateLimitStore {
  private readonly prefix: string;
  private readonly windowMs: number;
  /** Used only while the database does not answer: a limiter never takes the
   *  sign-in page down with it. */
  private readonly memory: MemoryRateLimitStore;

  constructor(options: { prefix: string; windowMs: number }) {
    this.prefix = options.prefix;
    this.windowMs = options.windowMs;
    this.memory = new MemoryRateLimitStore({ windowMs: options.windowMs });
  }

  private k(key: string): string {
    return createHash('sha256').update(`${this.prefix}${key}`).digest('hex');
  }

  async increment(key: string, by = 1): Promise<IncrementResponse> {
    const k = this.k(key);
    const now = new Date();
    const resetAt = new Date(now.getTime() + this.windowMs);
    try {
      const rows = await prisma.$queryRaw<{ hits: number; resetAt: Date }[]>`
        INSERT INTO "RateLimitCounter" ("key", "hits", "resetAt")
        VALUES (${k}, ${by}, ${resetAt})
        ON CONFLICT ("key") DO UPDATE SET
          "hits" = CASE WHEN "RateLimitCounter"."resetAt" <= ${now}
                        THEN ${by} ELSE "RateLimitCounter"."hits" + ${by} END,
          "resetAt" = CASE WHEN "RateLimitCounter"."resetAt" <= ${now}
                           THEN ${resetAt} ELSE "RateLimitCounter"."resetAt" END
        RETURNING "hits", "resetAt"`;
      const row = rows[0];
      if (!row) throw new Error('no counter row returned');
      return { totalHits: Number(row.hits), resetTime: row.resetAt };
    } catch (err) {
      log.warn('rate-limit: database counter unavailable, counting in memory', {
        err: err instanceof Error ? err.message.slice(0, 200) : String(err),
      });
      let result = await this.memory.increment(k);
      for (let i = 1; i < by; i++) result = await this.memory.increment(k);
      return result;
    }
  }

  async decrement(key: string, by = 1): Promise<void> {
    await prisma.rateLimitCounter
      .updateMany({
        where: { key: this.k(key), hits: { gte: by } },
        data: { hits: { decrement: by } },
      })
      .catch(() => undefined);
  }

  async resetKey(key: string): Promise<void> {
    await prisma.rateLimitCounter
      .deleteMany({ where: { key: this.k(key) } })
      .catch(() => undefined);
  }
}

/** Expired counters, removed by a daily cron. */
export async function purgeExpiredCounters(now: Date = new Date()): Promise<number> {
  const { count } = await prisma.rateLimitCounter.deleteMany({ where: { resetAt: { lt: now } } });
  return count;
}

/** A per-account cap on one action, shared by every instance. Off outside
 *  production, like the other limiters. Returns the 429, or null. */
export async function enforceUserLimit(
  action: string,
  userId: string,
  limit: { max: number; windowMs: number },
): Promise<NextResponse | null> {
  if (process.env.NODE_ENV !== 'production') return null;
  const store = new DbRateLimitStore({ prefix: `rl:${action}:`, windowMs: limit.windowMs });
  const { totalHits, resetTime } = await store.increment(userId);
  if (totalHits <= limit.max) return null;
  const retryAfter = Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000));
  return NextResponse.json(
    { error: 'RATE_LIMITED', message: 'Too many requests. Try again later.' },
    { status: 429, headers: { 'Retry-After': String(retryAfter) } },
  );
}
