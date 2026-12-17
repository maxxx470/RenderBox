// POST /api/admin/users/[id]/email — one plain e-mail from RenderPro to one
// account (2026-12-08, owner: tell a customer whose card payment failed that
// it is fixed, « au nom de RenderPro », through Resend like the relances).
// { subject, text }: the recipient is the account's own address, never one
// from the request. Sent through the same mailer and EMAIL_FROM as every
// other mail of the site. Audited `user.email_send`.
export const runtime = 'nodejs';

import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { verifyCsrf } from '@/lib/server/auth';
import { requireAdmin } from '@/lib/server/middleware';
import { prisma } from '@/lib/server/prisma';
import { logAdminAction } from '@/lib/server/admin/audit';
import { auditRequestInfo } from '@/lib/server/admin/request-info';
import { enforceAdminRateLimit } from '@/lib/server/middleware/rate-limit-by-userid';
import { createMailer } from '@/lib/server/email';
import { makeRequestContext, withRequestContext } from '@/lib/server/observability/request-context';

const Body = z.object({
  subject: z.string().trim().min(3).max(150),
  text: z.string().trim().min(10).max(5_000),
});

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Plain text → simple HTML: paragraphs on blank lines, links clickable. */
function textToHtml(text: string): string {
  const paras = text.split(/\n\s*\n/).map((p) =>
    escapeHtml(p.trim())
      .replace(/(https:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')
      .replace(/\n/g, '<br>'),
  );
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#17161F">${paras
    .map((p) => `<p style="margin:0 0 14px">${p}</p>`)
    .join('')}</div>`;
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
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
      return NextResponse.json(
        { error: 'VALIDATION_FAILED', issues: parsed.error.issues },
        { status: 400, headers },
      );
    }

    const { id } = await ctx.params;
    const user = await prisma.user.findUnique({
      where: { id },
      select: { id: true, email: true, deletedAt: true },
    });
    if (!user || user.deletedAt) {
      return NextResponse.json({ error: 'USER_NOT_FOUND' }, { status: 404, headers });
    }

    const key = process.env.RESEND_API_KEY;
    const from = process.env.EMAIL_FROM;
    if (!key || !from) {
      return NextResponse.json({ error: 'MAILER_NOT_CONFIGURED' }, { status: 503, headers });
    }

    const { subject, text } = parsed.data;
    try {
      await createMailer({ RESEND_API_KEY: key, EMAIL_FROM: from }).send({
        to: user.email,
        subject,
        html: textToHtml(text),
        text,
      });
    } catch (err) {
      return NextResponse.json(
        { error: 'SEND_FAILED', message: err instanceof Error ? err.message : String(err) },
        { status: 502, headers },
      );
    }

    await logAdminAction(prisma, {
      actorId: auth.admin.id,
      ...auditRequestInfo(req.headers),
      action: 'user.email_send',
      targetType: 'user',
      targetId: user.id,
      metadata: { to: user.email, subject },
    });

    return NextResponse.json({ ok: true, to: user.email }, { headers });
  });
}
