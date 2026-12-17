// POST /api/auth/logout — AUTH-05.
//
// Source: RESEARCH.md Pattern 13.
//
// Mutating route — CSRF-gated per D-02 (T-1-03 mitigation: prevents
// attacker-forced logout via CSRF). verifyCsrf returns null if header+cookie
// match (or for safe methods); a NextResponse 403 to short-circuit otherwise.
export const runtime = 'nodejs';

import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import {
  clearAuthCookies,
  clearCsrfCookie,
  REFRESH_COOKIE_NAME,
  verifyCsrf,
  verifyRefreshToken,
} from '@/lib/server/auth';
import { prisma } from '@/lib/server/prisma';
import { log } from '@/lib/server/observability/log';
import { makeRequestContext, withRequestContext } from '@/lib/server/observability/request-context';

export async function POST(req: NextRequest): Promise<NextResponse> {
  const ctx = makeRequestContext(req.headers);
  return withRequestContext(ctx, async () => {
    const csrfFail = verifyCsrf(req);
    if (csrfFail) {
      csrfFail.headers.set('x-request-id', ctx.requestId);
      return csrfFail;
    }

    // The tokens themselves end, not only this browser's copy (2026-12-16):
    // signing out signs the account out everywhere, so a stolen session can be
    // closed. Never blocks the sign-out.
    const refresh = req.cookies.get(REFRESH_COOKIE_NAME)?.value;
    if (refresh) {
      try {
        const payload = await verifyRefreshToken(refresh);
        if (payload) {
          await prisma.user.updateMany({
            where: { id: payload.sub, tokenVersion: payload.tokenVersion },
            data: { tokenVersion: { increment: 1 } },
          });
        }
      } catch (err) {
        log.warn('logout: the sessions could not be revoked', { err: String(err) });
      }
    }

    await clearAuthCookies();
    await clearCsrfCookie();

    return NextResponse.json(
      { ok: true },
      { status: 200, headers: { 'x-request-id': ctx.requestId } },
    );
  });
}
