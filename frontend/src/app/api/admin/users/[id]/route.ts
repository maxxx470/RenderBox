// ADMIN-01 — GET /api/admin/users/[id] (detail); Phase 6 — DELETE (soft-delete).
//
// GET sequence: makeRequestContext → withRequestContext → requireAdmin('ADMIN')
// → enforceAdminRateLimit → prisma.user.findUnique with the same PII-safe
// USER_SELECT shape as the list endpoint. 404 on miss with stable code
// USER_NOT_FOUND.
//
// DELETE is a reversible soft-delete (sets User.deletedAt), NOT a real row
// delete — see lib/server/users/soft-delete.ts for the hard-delete purge
// cron. Idempotent (re-DELETE on an already-deleted user is a no-op, no
// duplicate AdminAction row, mirroring the status route's same-value
// no-op). Mirrors user.role_change's last-SUPERADMIN guard: refusing to
// delete the last SUPERADMIN would otherwise lock the back-office out.
export const runtime = 'nodejs';

import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import type { Prisma } from '@prisma/client';
import { verifyCsrf } from '@/lib/server/auth';
import { requireAdmin } from '@/lib/server/middleware';
import { prisma } from '@/lib/server/prisma';
import { logAdminAction } from '@/lib/server/admin/audit';
import { auditRequestInfo } from '@/lib/server/admin/request-info';
import { enforceAdminRateLimit } from '@/lib/server/middleware/rate-limit-by-userid';
import { makeRequestContext, withRequestContext } from '@/lib/server/observability/request-context';
import { gatherReengagementFacts } from '@/lib/server/reengagement/facts';
import { reengagementProgress } from '@/lib/server/reengagement/schedule';

const USER_SELECT = {
  id: true,
  email: true,
  name: true,
  avatarUrl: true,
  role: true,
  status: true,
  emailVerifiedAt: true,
  createdAt: true,
  deletedAt: true,
  // RenderPro (2026-10-15): the user's file in the back-office — plan,
  // credits, and everything the onboarding asked.
  currentTier: true,
  tierPeriodStart: true,
  creditsBalance: true,
  defaultEngine: true,
  phone: true,
  profession: true,
  company: true,
  teamSize: true,
  projectTypes: true,
  mainUse: true,
  country: true,
  city: true,
  referralSource: true,
  onboardedAt: true,
} as const satisfies Prisma.UserSelect;

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const reqCtx = makeRequestContext(req.headers);
  return withRequestContext(reqCtx, async () => {
    const auth = await requireAdmin('ADMIN');
    if (auth instanceof NextResponse) return auth;

    const limited = await enforceAdminRateLimit(auth.admin.id);
    if (limited) return limited;

    const { id } = await ctx.params;
    const user = await prisma.user.findUnique({
      where: { id },
      select: USER_SELECT,
    });
    if (!user) {
      return NextResponse.json(
        { error: 'USER_NOT_FOUND', message: 'User not found' },
        { status: 404, headers: { 'x-request-id': reqCtx.requestId } },
      );
    }

    // Phase 6 — the detail page needs a drill-down into this user's
    // projects/generations/payments. A single user's history is small
    // enough to embed directly (no separate pagination endpoint needed).
    const [projectsRaw, ordersRaw, rendersRaw] = await Promise.all([
      prisma.project.findMany({
        where: { userId: id },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          createdAt: true,
          _count: { select: { renderNodes: true } },
        },
      }),
      prisma.order.findMany({
        where: { userId: id },
        orderBy: { createdAt: 'desc' },
        select: { id: true, amount: true, currency: true, status: true, createdAt: true },
      }),
      // The latest images, for the file's gallery (pictures through the
      // admin image route).
      prisma.renderNode.findMany({
        where: { kind: 'GENERATED', project: { userId: id } },
        orderBy: { createdAt: 'desc' },
        take: 12,
        select: { id: true, engine: true, createdAt: true },
      }),
    ]);
    const projects = projectsRaw ?? [];
    const orders = ordersRaw ?? [];
    const renders = rendersRaw ?? [];

    // RenderPro (2026-11-01) — the relances this account has received, each
    // with its date, plus where it stands in its sequence. The table says
    // « 1 / 4 »; here the owner reads WHICH one went out and WHEN.
    const now = new Date();
    const { facts, history } = await gatherReengagementFacts(prisma, [id], now);
    const f = facts.get(id);
    const progress = f ? reengagementProgress(f, now) : null;

    return NextResponse.json(
      {
        user,
        projects: projects.map((p) => ({
          id: p.id,
          name: p.name,
          createdAt: p.createdAt,
          generationsCount: p._count.renderNodes,
        })),
        orders,
        renders,
        reengagement: progress
          ? {
              stage: progress.stage,
              sent: progress.sent,
              total: progress.total,
              lifetimeSent: progress.lifetimeSent,
              lastSentAt: progress.lastSentAt?.toISOString() ?? null,
              stopped: progress.stopped,
              history: (history.get(id) ?? []).map((r) => ({
                kind: r.kind,
                sentAt: r.sentAt.toISOString(),
              })),
            }
          : null,
      },
      { headers: { 'x-request-id': reqCtx.requestId } },
    );
  });
}

// Two deletions at once cannot both see the other account still in place.
const SERIALIZABLE = { isolationLevel: 'Serializable' } as const;

type DeleteDiscriminator =
  | { kind: 'NOT_FOUND' }
  | { kind: 'LAST_SUPERADMIN' }
  | { kind: 'DELETE_REQUIRES_SUPERADMIN' }
  | { kind: 'OK'; user: { id: string; deletedAt: Date | null } };

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const reqCtx = makeRequestContext(req.headers);
  return withRequestContext(reqCtx, async () => {
    const csrfFail = verifyCsrf(req);
    if (csrfFail) return csrfFail;

    const auth = await requireAdmin('ADMIN');
    if (auth instanceof NextResponse) return auth;

    const limited = await enforceAdminRateLimit(auth.admin.id);
    if (limited) return limited;

    const { id } = await ctx.params;

    const result: DeleteDiscriminator = await prisma.$transaction(async (tx) => {
      const target = await tx.user.findUnique({
        where: { id },
        select: { id: true, role: true, deletedAt: true },
      });
      if (!target) return { kind: 'NOT_FOUND' as const };

      // Idempotent no-op: already deleted → return without writing AdminAction.
      if (target.deletedAt) {
        return { kind: 'OK' as const, user: { id: target.id, deletedAt: target.deletedAt } };
      }

      if (target.role === 'SUPERADMIN' && auth.admin.role !== 'SUPERADMIN') {
        return { kind: 'DELETE_REQUIRES_SUPERADMIN' as const };
      }
      if (target.role === 'SUPERADMIN') {
        const superadminCount = await tx.user.count({
          where: { role: 'SUPERADMIN', status: 'ACTIVE', deletedAt: null, id: { not: id } },
        });
        if (superadminCount === 0) return { kind: 'LAST_SUPERADMIN' as const };
      }

      const updated = await tx.user.update({
        where: { id },
        data: { deletedAt: new Date() },
        select: { id: true, deletedAt: true },
      });

      await logAdminAction(tx, {
        actorId: auth.admin.id,
        ...auditRequestInfo(req.headers),
        action: 'user.soft_delete',
        targetType: 'User',
        targetId: id,
      });

      return { kind: 'OK' as const, user: updated };
    }, SERIALIZABLE);

    if (result.kind === 'NOT_FOUND') {
      return NextResponse.json(
        { error: 'USER_NOT_FOUND', message: 'User not found' },
        { status: 404, headers: { 'x-request-id': reqCtx.requestId } },
      );
    }
    if (result.kind === 'LAST_SUPERADMIN') {
      return NextResponse.json(
        { error: 'LAST_SUPERADMIN', message: 'Refuse to delete the last SUPERADMIN.' },
        { status: 409, headers: { 'x-request-id': reqCtx.requestId } },
      );
    }
    if (result.kind === 'DELETE_REQUIRES_SUPERADMIN') {
      return NextResponse.json(
        {
          error: 'DELETE_REQUIRES_SUPERADMIN',
          message: 'Only a SUPERADMIN can delete a SUPERADMIN account.',
        },
        { status: 403, headers: { 'x-request-id': reqCtx.requestId } },
      );
    }
    return NextResponse.json(
      { user: result.user },
      { status: 200, headers: { 'x-request-id': reqCtx.requestId } },
    );
  });
}
