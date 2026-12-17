// A suspended or deleted account is refused at once, with a session that is
// still perfectly valid (2026-12-16) — not only at its next sign-in.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';
import { prismaMock } from '@/test-utils/prisma-mock';
import { mockNextCookies } from '@/test-utils/mock-cookies';

mockNextCookies();

vi.mock('@/lib/server/auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/server/auth')>('@/lib/server/auth');
  return { ...actual, verifyToken: vi.fn() };
});

import { verifyToken } from '@/lib/server/auth';
import { optionalAuth, requireAdmin, requireAuth } from './index';

const account = {
  id: 'u1',
  email: 'a@x.com',
  tokenVersion: 0,
  role: 'SUPERADMIN',
  status: 'ACTIVE',
  deletedAt: null,
};

beforeEach(() => {
  vi.mocked(verifyToken).mockResolvedValue({ sub: 'u1', email: 'a@x.com', tokenVersion: 0 });
});

describe('account status', () => {
  it('lets an active account through', async () => {
    prismaMock.user.findUnique.mockResolvedValue(account as never);
    expect(await requireAuth('Bearer t')).toMatchObject({ user: { sub: 'u1' } });
  });

  it.each([
    [{ status: 'SUSPENDED' }, 'ACCOUNT_SUSPENDED'],
    [{ deletedAt: new Date() }, 'ACCOUNT_DELETED'],
  ])('refuses %o on every guard', async (state, code) => {
    prismaMock.user.findUnique.mockResolvedValue({ ...account, ...state } as never);
    const refused = await requireAuth('Bearer t');
    expect(refused).toBeInstanceOf(NextResponse);
    expect((refused as NextResponse).status).toBe(403);
    expect((await (refused as NextResponse).json()).error).toBe(code);
    expect(await requireAdmin('ADMIN', 'Bearer t')).toBeInstanceOf(NextResponse);
    expect(await optionalAuth('Bearer t')).toBeNull();
  });
});
