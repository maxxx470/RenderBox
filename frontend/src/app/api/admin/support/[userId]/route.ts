// /api/admin/support/[userId] — one user's conversation, seen by an admin
// (2026-10-17). GET reads it (the user's messages become read); POST { body }
// answers (optional { subject } for the e-mail copy): the message is stored, the user is notified in the bell and sees it
// in the Assistant panel, and the answer is audited (`support.reply`).
export const runtime = 'nodejs';

import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { verifyCsrf } from '@/lib/server/auth';
import { requireAdmin } from '@/lib/server/middleware';
import { prisma } from '@/lib/server/prisma';
import { auditRequestInfo } from '@/lib/server/admin/request-info';
import { enforceAdminRateLimit } from '@/lib/server/middleware/rate-limit-by-userid';
import { makeRequestContext, withRequestContext } from '@/lib/server/observability/request-context';
import { SUPPORT_MAX_LENGTH, readThreadAsAdmin, replyAsAdmin } from '@/lib/server/support/messages';
import { SUPPORT_SUBJECT_MAX, emailSupportReply } from '@/lib/server/support/reply-email';
import { createMailer } from '@/lib/server/email';
import { log } from '@/lib/server/observability/log';

const Body = z
  .object({
    body: z.string().trim().min(1).max(SUPPORT_MAX_LENGTH),
    subject: z.string().trim().max(SUPPORT_SUBJECT_MAX).optional(),
  })
  .strict();

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ userId: string }> },
): Promise<NextResponse> {
  const reqCtx = makeRequestContext(req.headers);
  return withRequestContext(reqCtx, async () => {
    const headers = { 'x-request-id': reqCtx.requestId };
    const auth = await requireAdmin('ADMIN');
    if (auth instanceof NextResponse) return auth;
    const limited = await enforceAdminRateLimit(auth.admin.id);
    if (limited) return limited;
    const { userId } = await ctx.params;
    const thread = await readThreadAsAdmin(prisma, userId);
    if (!thread) return NextResponse.json({ error: 'USER_NOT_FOUND' }, { status: 404, headers });
    return NextResponse.json(thread, { headers });
  });
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ userId: string }> },
): Promise<NextResponse> {
  const reqCtx = makeRequestContext(req.headers);
  return withRequestContext(reqCtx, async () => {
    const headers = { 'x-request-id': reqCtx.requestId };
    const csrfFail = verifyCsrf(req);
    if (csrfFail) return csrfFail;
    const auth = await requireAdmin('ADMIN');
    if (auth instanceof NextResponse) return auth;
    const limited = await enforceAdminRateLimit(auth.admin.id);
    if (limited) return limited;

    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: 'VALIDATION_FAILED' }, { status: 400, headers });
    }
    const { userId } = await ctx.params;
    const message = await replyAsAdmin(prisma, {
      adminId: auth.admin.id,
      userId,
      body: parsed.data.body,
      from: auditRequestInfo(req.headers),
    });
    if (!message) return NextResponse.json({ error: 'USER_NOT_FOUND' }, { status: 404, headers });

    // The same answer by e-mail (2026-12-12). The answer is already stored and
    // notified: a mail that does not leave never undoes it, the page says so.
    let emailed = false;
    const key = process.env.RESEND_API_KEY;
    const from = process.env.EMAIL_FROM;
    if (key && from) {
      try {
        emailed = await emailSupportReply(
          prisma,
          createMailer({ RESEND_API_KEY: key, EMAIL_FROM: from }),
          { userId, messageId: message.id, subject: parsed.data.subject },
        );
      } catch (err) {
        log.warn('support reply e-mail failed', {
          userId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return NextResponse.json({ message, emailed }, { status: 201, headers });
  });
}
