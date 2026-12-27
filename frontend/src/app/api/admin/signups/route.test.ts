import { describe, it, expect, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { prismaMock } from '@/test-utils/prisma-mock';

const mockRequireAdmin = vi.fn();
vi.mock('@/lib/server/middleware', () => ({ requireAdmin: () => mockRequireAdmin() }));
vi.mock('@/lib/server/middleware/rate-limit-by-userid', () => ({
  enforceAdminRateLimit: async () => null,
}));

import { GET } from './route';

const call = () => GET(new NextRequest('http://localhost/api/admin/signups'));

describe('GET /api/admin/signups', () => {
  it('is for admins only', async () => {
    mockRequireAdmin.mockResolvedValue(NextResponse.json({}, { status: 403 }));
    expect((await call()).status).toBe(403);
    expect(prismaMock.user.findMany).not.toHaveBeenCalled();
  });

  it('answers the days and the people', async () => {
    mockRequireAdmin.mockResolvedValue({ admin: { id: 'a1' } });
    prismaMock.user.findMany.mockResolvedValue([] as never);
    prismaMock.order.findMany.mockResolvedValue([] as never);
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.days).toHaveLength(30);
    expect(body.people).toEqual([]);
  });
});
